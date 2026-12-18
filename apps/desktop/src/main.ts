import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  screen,
  safeStorage,
  shell,
} from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, isAbsolute, join } from "node:path";
import { desktopScaleOptions, desktopWindowSize, desktopZoomFactor, parseDesktopScale, type DesktopScale } from "./display-scale.js";
import { installImmutableProductImageCache, productImageCacheScheme } from "./product-image-cache.js";
import { DesktopGateway } from "./gateway.js";
import { isDesktopPanelOrigin, offlineShellUrl, shouldRecoverDesktopNavigation, type DesktopPanelFailure } from "./offline-shell.js";
import { DesktopStore } from "./store.js";
import {
  DesktopPrintWorker,
  type PrintableReceipt,
  type SystemPrinterTarget,
} from "./print-worker.js";
import {
  normalizeWindowsPaperSettings,
  printableReceiptHtml,
  windowsPrintPageSize,
} from "./receipt-renderer.js";
import { resolveInstalledPrintQueue } from "./windows-print-queue.js";
import {
  defaultReceiptPrintProfile,
  migrateStoredReceiptPrintProfile,
  normalizeReceiptPrintProfile,
  receiptKinds,
  type ReceiptKind,
} from "./receipt-profile.js";
import { PrintOutcomeUnknownError, withTimeout } from "./print-errors.js";
import { PrintDiagnostics } from "./print-diagnostics.js";
import { preparePrintDocument, printWindowOptions } from "./print-document.js";
import { PrintPoller } from "./print-poller.js";
import { realtimeSocketOrigin } from "./realtime-origin.js";
import { resolveDesktopUpdateFeed } from "./update-feed.js";
import {
  formatDesktopApiError,
  type DesktopApiError,
} from "./api-error-reference.js";
import {
  parseSavedDesktopCredentials,
  resolveDesktopLoginPassword,
  removeSavedDesktopCredential,
  shouldOfferDesktopCredentialSave,
  upsertSavedDesktopCredential,
  type SavedDesktopCredential,
} from "./saved-credentials.js";

protocol.registerSchemesAsPrivileged([{
  scheme: productImageCacheScheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

const require = createRequire(import.meta.url);
const { autoUpdater } =
  require("electron-updater") as typeof import("electron-updater");

const GATEWAY_PORT = 7359;
const BUNDLED_UI_ORIGIN = "http://127.0.0.1:7360";
const SAVED_LOGIN_CREDENTIALS_KEY = "saved_login_credentials_encrypted";
const UPSTREAM_API_URL =
  process.env.MAZETTO_API_URL?.trim() || "https://api.mazettofood.uz/api/v1";
const LOCAL_GATEWAY_API_URL = `http://127.0.0.1:${GATEWAY_PORT}/api/v1`;
const DESKTOP_RELEASE_URL = "https://github.com/ibrohimov0521/Mazetto-Food/releases/latest";
const DESKTOP_UPDATE_URL =
  process.env.MAZETTO_DESKTOP_UPDATE_URL?.trim() ||
  "https://github.com/ibrohimov0521/Mazetto-Food/releases/latest/download/";

let mainWindow: BrowserWindow | null = null;
let gateway: DesktopGateway | null = null;
let store: DesktopStore | null = null;
let uiProcess: ChildProcess | null = null;
let printWorker: DesktopPrintWorker | null = null;
let deviceAuthToken: string | null = null;
let printPoller: PrintPoller | null = null;
const printDiagnostics = new PrintDiagnostics();
let receiptLogoDataUrl: string | null | undefined;
let shutdownStarted = false;
let reopenRequested = false;

type UpdateStatus = {
  state:
    | "disabled"
    | "idle"
    | "checking"
    | "available"
    | "downloading"
    | "downloaded"
    | "up-to-date"
    | "error";
  version: string | null;
  percent: number | null;
  message: string | null;
  checkedAt: string | null;
};

let updateStatus: UpdateStatus = {
  state: "disabled",
  version: null,
  percent: null,
  message: null,
  checkedAt: null,
};
let updateTimer: NodeJS.Timeout | null = null;
let downloadedInstaller: string | null = null;
let requestedInstaller: string | null = null;

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.exit(0);
} else {
  app.on("second-instance", () => {
    if (shutdownStarted) {
      if (!requestedInstaller) reopenRequested = true;
      return;
    }
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  void app
    .whenReady()
    .then(startDesktop)
    .catch((error) => {
      console.error("[desktop] startup failed", error);
      beginDesktopShutdown(1);
      dialog.showErrorBox("MAZETTO Desktop ochilmadi", "Ilovani qayta oching. Xato takrorlansa, texnik yordamga murojaat qiling.");
    });
}

// Windows shuts down when the main window closes, even if printing still owns
// a hidden window. On macOS, closing the last window keeps the app available.
app.on("window-all-closed", () => {});

app.on("activate", () => {
  if (!mainWindow && !shutdownStarted) {
    void createWindow().catch((error) => {
      console.error("[desktop] window recreation failed", error);
    });
  }
});

// This also handles OS quit requests. "will-quit" only fires after the
// renderer has had the opportunity to keep an unsaved transaction open.
app.on("will-quit", (event) => {
  event.preventDefault();
  beginDesktopShutdown();
});

function beginDesktopShutdown(exitCode = 0): void {
  if (shutdownStarted) return;
  shutdownStarted = true;
  void shutdownDesktop()
    .catch((error: unknown) => {
      console.error("[desktop] graceful shutdown failed", error);
    })
    .finally(async () => {
      const installer = requestedInstaller;
      try {
        if (installer) await openUpdateInstaller(installer);
        else if (reopenRequested) app.relaunch();
      } catch (error) {
        console.error("[desktop] final handoff failed", error);
      } finally {
        // Starting app.quit() again here can leave Electron in its cancelled
        // quit state. Exit once writes, printing and the local server drain.
        app.exit(exitCode);
      }
    });
}

async function shutdownDesktop(): Promise<void> {
  printPoller?.stop();
  printPoller = null;
  if (updateTimer) {
    clearInterval(updateTimer);
    updateTimer = null;
  }

  const activeUi = uiProcess;
  uiProcess = null;
  const uiStopped = activeUi && activeUi.exitCode === null && activeUi.signalCode === null
    ? withTimeout(once(activeUi, "exit"), 5_000, () => new Error("Bundled UI did not exit"))
    : undefined;
  activeUi?.kill();
  const activeGateway = gateway;
  const activePrintWorker = printWorker;
  printWorker = null;

  const results = await Promise.allSettled([
    activeGateway?.stop(),
    activePrintWorker?.stop(),
    uiStopped,
  ]);
  for (const result of results) {
    if (result.status === "rejected") {
      console.error("[desktop] runtime shutdown task failed", result.reason);
    }
  }

  gateway = null;
  try {
    store?.close();
  } catch (error) {
    console.error("[desktop] local database close failed", error);
  }
  store = null;
}

async function startDesktop(): Promise<void> {
  const dataDirectory = join(app.getPath("userData"), "runtime");
  await mkdir(dataDirectory, { recursive: true });
  store = new DesktopStore(join(dataDirectory, "mazetto-desktop.sqlite"));
  deviceAuthToken = readProtectedDeviceToken();
  printWorker = new DesktopPrintWorker({
    diagnostics: printDiagnostics,
    apiUrl: UPSTREAM_API_URL,
    printerHost:
      store.getSetting("printer_host") ||
      process.env.MAZETTO_PRINTER_HOST?.trim() ||
      null,
    printerPort: Number(
      store.getSetting("printer_port") ||
        process.env.MAZETTO_PRINTER_PORT ||
        9100,
    ),
    agentId: `desktop-${store.deviceId()}`,
    deviceId: store.deviceId(),
    deviceToken: deviceAuthToken,
    systemPrinters: readSystemPrinterTargets(),
    printSystem: silentPrintReceipt,
    localQueue: {
      claim: (documentTypes) =>
        store?.claimLocalPrintJob(documentTypes) ?? null,
      markPrinting: (id) => store?.markLocalPrintJobPrinting(id) ?? false,
      complete: (id, attemptId) => store?.completeLocalPrintJob(id, attemptId),
      fail: (id, error, ambiguous, attemptId) =>
        store?.failLocalPrintJob(id, error, new Date(), ambiguous, attemptId),
      findLocalJobForDocument: (orderId, documentType) =>
        store?.findLocalPrintJobForDocument(orderId, documentType) ?? null,
      wasPrinted: (orderId, documentType, printerName) =>
        store?.wasLocalDocumentPrinted(orderId, documentType, printerName) ??
        false,
      wasAmbiguousLocallyOn: (orderId, documentType, printerName) =>
        store?.wasLocalDocumentAmbiguous(orderId, documentType, printerName) ??
        false,
      wasTargetPrinted: (scope, jobId, printerName) =>
        store?.wasPrintTargetPrinted(scope, jobId, printerName) ?? false,
      wasTargetAmbiguous: (scope, jobId, printerName) =>
        store?.wasPrintTargetAmbiguous(scope, jobId, printerName) ?? false,
      markTargetPrinted: (scope, jobId, printerName) =>
        store?.recordPrintTarget(scope, jobId, printerName, "printed"),
      markTargetAmbiguous: (scope, jobId, printerName) =>
        store?.recordPrintTarget(scope, jobId, printerName, "ambiguous"),
      clearTargetAmbiguous: (scope, jobId, printerName) =>
        store?.clearAmbiguousPrintTarget(scope, jobId, printerName),
    },
    onError: (error) =>
      console.error("[desktop] print worker polling failed", error),
  });
  gateway = new DesktopGateway({
    host: "127.0.0.1",
    port: GATEWAY_PORT,
    upstreamApiUrl: UPSTREAM_API_URL,
    store,
    onAuthorization: (authorization) =>
      printWorker?.setAuthorization(authorization),
    onPrintJobsAvailable: () => printPoller?.wake(),
    getDeviceToken: () => deviceAuthToken,
  });
  setupPrinterControls();
  setupDeviceEnrollment();
  setupAuthControls();
  setupApiControls();
  setupSessionControls();
  setupSyncControls();
  setupSupportControls();
  await gateway.start();
  const worker = printWorker;
  printPoller = new PrintPoller(
    () => worker.poll(),
    (error) => console.error("[desktop] print worker tick failed", error),
  );
  printPoller.wake();
  setupAutoUpdater();
  const uiUrl = await resolveUiUrl();
  await createWindow(uiUrl);
}

async function createWindow(uiUrl?: string): Promise<void> {
  if (mainWindow) {
    return;
  }

  const targetUiUrl = uiUrl ?? (await resolveUiUrl());
  const icon = join(
    app.getAppPath(),
    "..",
    "pos-web",
    "public",
    "brand",
    "mazetto-m-icon-192-v2.png",
  );
  mainWindow = new BrowserWindow({
    ...desktopWindowSize(screen.getPrimaryDisplay().workAreaSize),
    backgroundColor: "#f3f8f6",
    show: false,
    icon,
    title: "MAZETTO Desktop",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
      preload: join(app.getAppPath(), "dist", "preload.cjs"),
    },
  });

  if (process.platform === "win32") Menu.setApplicationMenu(null);
  const rendererOrigin = new URL(targetUiUrl).origin;
  installDisplayControls(mainWindow, rendererOrigin);
  if (uiProcess && rendererOrigin === BUNDLED_UI_ORIGIN) {
    installImmutableProductImageCache(mainWindow.webContents, rendererOrigin);
  }
  mainWindow.webContents.setUserAgent(
    `${mainWindow.webContents.getUserAgent()} MAZETTO-Desktop/${app.getVersion()}`,
  );
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) {
      openExternalLink(url);
    }
    return { action: "deny" };
  });
  const window = mainWindow;
  window.webContents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: "warning",
      title: "Saqlanmagan o‘zgarishlar",
      message: "Savdo yoki tahrir hali yakunlanmagan. Ilovani yopasizmi?",
      buttons: ["Ishga qaytish", "Ilovani yopish"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice === 1) event.preventDefault();
    else requestedInstaller = null;
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const target = new URL(url);
    const allowed = target.origin === new URL(targetUiUrl).origin;
    if (!allowed) {
      event.preventDefault();
      if (target.protocol === "https:") {
        openExternalLink(url);
      }
    }
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
    if (process.platform !== "darwin" || requestedInstaller) beginDesktopShutdown();
  });

  let navigationReady = false;
  let showingRecovery = false;
  const showRecovery = async (failure: DesktopPanelFailure) => {
    if (showingRecovery || shutdownStarted || window !== mainWindow || window.isDestroyed() || window.webContents.isDestroyed()) return;
    showingRecovery = true;
    await window.loadURL(offlineShellUrl(targetUiUrl, `http://127.0.0.1:${GATEWAY_PORT}/desktop/status`, failure));
    if (!window.isDestroyed()) window.show();
  };
  const scheduleRecovery = (failure: DesktopPanelFailure) => {
    // Electron may still be finishing renderer teardown inside the event.
    setImmediate(() => {
      void showRecovery(failure).catch(() => console.error("[desktop] panel recovery view could not load", failure));
    });
  };
  window.webContents.on("did-finish-load", () => {
    if (isDesktopPanelOrigin(window.webContents.getURL(), rendererOrigin)) showingRecovery = false;
  });
  window.webContents.on("did-fail-load", (_event, code, _description, url, mainFrame) => {
    if (!navigationReady || !shouldRecoverDesktopNavigation(mainFrame, code, url, rendererOrigin)) return;
    // Let a cashier retry the initial panel explicitly after a network failure.
    showingRecovery = false;
    scheduleRecovery("navigation");
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    if (navigationReady && details.reason !== "clean-exit") scheduleRecovery("renderer");
  });

  try {
    await window.loadURL(targetUiUrl);
  } catch {
    await showRecovery("startup");
  } finally {
    navigationReady = true;
  }
}

function installDisplayControls(window: BrowserWindow, rendererOrigin: string): void {
  let scale = parseDesktopScale(store?.getSetting("display_scale"));
  const apply = () => {
    if (window.isDestroyed()) return;
    const { width, height } = window.getContentBounds();
    const zoom = desktopZoomFactor(scale, width, height);
    if (Math.abs(window.webContents.getZoomFactor() - zoom) > 0.001) {
      window.webContents.setZoomFactor(zoom);
    }
  };
  const choose = (value: DesktopScale) => {
    scale = value;
    try {
      store?.setSetting("display_scale", String(value));
    } catch (error) {
      console.error("[desktop] display preference could not be saved", error);
    }
    apply();
  };
  if (process.platform === "win32") {
    const checkSender = (event: Electron.IpcMainInvokeEvent) => {
      const frame = event.senderFrame;
      if (window.isDestroyed() || event.sender !== window.webContents
        || !frame || frame !== window.webContents.mainFrame
        || new URL(frame.url).origin !== rendererOrigin) {
        throw new Error("Desktop scale is only available in the Mazetto window");
      }
    };
    const status = () => ({
      value: scale,
      options: ["auto", ...desktopScaleOptions],
    });
    ipcMain.handle("desktop:display:status", (event) => {
      checkSender(event);
      return status();
    });
    ipcMain.handle("desktop:display:set", (event, value: unknown) => {
      checkSender(event);
      if (value !== "auto" && !desktopScaleOptions.some((option) => option === value)) {
        throw new RangeError("Invalid desktop scale");
      }
      choose(value as DesktopScale);
      return status();
    });
  }
  window.on("resize", apply);
  screen.on("display-metrics-changed", apply);
  window.once("closed", () => {
    screen.removeListener("display-metrics-changed", apply);
    if (process.platform === "win32") {
      ipcMain.removeHandler("desktop:display:status");
      ipcMain.removeHandler("desktop:display:set");
    }
  });
  window.webContents.on("did-finish-load", apply);
  apply();
}

function openExternalLink(url: string): void {
  void shell.openExternal(url).catch((error) => {
    console.error("[desktop] external link failed", error);
  });
}

function setupAutoUpdater(): void {
  const feedUrl = DESKTOP_UPDATE_URL;

  ipcMain.removeHandler("desktop:updates:status");
  ipcMain.removeHandler("desktop:updates:check");
  ipcMain.removeHandler("desktop:updates:download");
  ipcMain.removeHandler("desktop:updates:install");
  ipcMain.handle("desktop:updates:status", () => updateStatus);
  ipcMain.handle("desktop:updates:check", async () => {
    await checkForUpdates(feedUrl);
    return updateStatus;
  });
  ipcMain.handle("desktop:updates:download", async () => {
    if (updateStatus.state === "available") {
      await autoUpdater.downloadUpdate();
    }
    return updateStatus;
  });
  ipcMain.handle("desktop:updates:install", () => {
    if (updateStatus.state !== "downloaded" || shutdownStarted || requestedInstaller) {
      return updateStatus;
    }
    if (!downloadedInstaller || !isAbsolute(downloadedInstaller) || extname(downloadedInstaller).toLowerCase() !== ".exe") {
      setUpdateStatus({
        state: "error",
        message: "Yuklangan o‘rnatgich topilmadi. Yangilanishni qayta yuklang.",
      });
      return updateStatus;
    }

    requestedInstaller = downloadedInstaller;
    setImmediate(() => {
      if (mainWindow) mainWindow.close();
      else beginDesktopShutdown();
    });
    return updateStatus;
  });

  if (!app.isPackaged || !feedUrl) {
    setUpdateStatus({
      state: "disabled",
      message: app.isPackaged
        ? "Yangilanish serveri sozlanmagan."
        : "Development rejimida avtomatik yangilanish o'chirilgan.",
    });
    return;
  }

  autoUpdater.autoDownload = false;
  // The user can close Desktop normally without starting an unattended installer.
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.setFeedURL(resolveDesktopUpdateFeed(feedUrl));
  autoUpdater.on("checking-for-update", () =>
    setUpdateStatus({ state: "checking", message: null }),
  );
  autoUpdater.on("update-available", (info) =>
    setUpdateStatus({
      state: "available",
      version: info.version,
      percent: null,
      message: null,
    }),
  );
  autoUpdater.on("update-not-available", () =>
    setUpdateStatus({
      state: "up-to-date",
      version: app.getVersion(),
      percent: null,
      message: null,
    }),
  );
  autoUpdater.on("download-progress", (progress) =>
    setUpdateStatus({
      state: "downloading",
      percent: Math.round(progress.percent),
      message: null,
    }),
  );
  autoUpdater.on("update-downloaded", (info) => {
    downloadedInstaller = info.downloadedFile;
    setUpdateStatus({
      state: "downloaded",
      version: info.version,
      percent: 100,
      message: null,
    });
  });
  autoUpdater.on("error", (error) =>
    setUpdateStatus({ state: "error", message: error.message }),
  );

  updateTimer = setInterval(
    () => void checkForUpdates(feedUrl),
    6 * 60 * 60 * 1000,
  );
  updateTimer.unref();
  void checkForUpdates(feedUrl);
}

async function openUpdateInstaller(installer: string): Promise<void> {
  // The updater already verified this file during download. Open the normal
  // Windows installer so the user can see progress and any error messages.
  let error: string;
  try {
    error = await shell.openPath(installer);
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  if (!error) return;

  console.error("[desktop] update installer did not start", error);
  const { response } = await dialog.showMessageBox({
    type: "error",
    title: "MAZETTO Desktop yangilanishi",
    message: "Yangilanish o‘rnatgichi ochilmadi.",
    detail: "O‘rnatgichni rasmiy sahifadan yuklab olib ishga tushirishingiz mumkin.",
    buttons: ["Yuklab olish sahifasi", "Yopish"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) await shell.openExternal(DESKTOP_RELEASE_URL);
}

async function checkForUpdates(feedUrl: string | undefined): Promise<void> {
  if (!app.isPackaged || !feedUrl) {
    return;
  }

  try {
    await autoUpdater.checkForUpdates();
    updateStatus = { ...updateStatus, checkedAt: new Date().toISOString() };
    broadcastUpdateStatus();
  } catch (error) {
    setUpdateStatus({
      state: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

function setUpdateStatus(next: Partial<UpdateStatus>): void {
  updateStatus = {
    ...updateStatus,
    ...next,
    checkedAt: new Date().toISOString(),
  };
  broadcastUpdateStatus();
}

function broadcastUpdateStatus(): void {
  mainWindow?.webContents.send("desktop:updates:status", updateStatus);
}

async function resolveUiUrl(): Promise<string> {
  const configured = process.env.MAZETTO_DESKTOP_UI_URL?.trim();
  if (configured) {
    return configured;
  }

  const useBundledUi = app.isPackaged || process.argv.includes("--bundled-ui");
  if (!useBundledUi) {
    return "http://127.0.0.1:3001";
  }

  const packagedUiDirectory = join(process.resourcesPath, "ui");
  const developmentUiDirectory = join(app.getAppPath(), "runtime", "pos-web");
  const uiDirectory = existsSync(packagedUiDirectory)
    ? packagedUiDirectory
    : developmentUiDirectory;
  const serverEntry = join(uiDirectory, "apps", "pos-web", "server.js");
  const nodeExecutable = existsSync(join(uiDirectory, "node.exe"))
    ? join(uiDirectory, "node.exe")
    : process.execPath;
  console.error("[desktop] starting bundled UI", {
    nodeExecutable,
    serverEntry,
    uiDirectory,
  });
  uiProcess = spawn(nodeExecutable, [serverEntry], {
    cwd: join(uiDirectory, "apps", "pos-web"),
    env: {
      ...process.env,
      HOSTNAME: "127.0.0.1",
      PORT: "7360",
    },
    stdio: app.isPackaged ? "ignore" : "inherit",
    windowsHide: true,
  });
  uiProcess.once("error", (error) =>
    console.error("[desktop] bundled UI process error", error),
  );
  uiProcess.once("exit", (code, signal) =>
    console.error("[desktop] bundled UI process exited", { code, signal }),
  );

  await waitForUi(`${BUNDLED_UI_ORIGIN}/api/health`, 30_000);
  return BUNDLED_UI_ORIGIN;
}

async function waitForUi(healthUrl: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (uiProcess?.exitCode !== null) {
      throw new Error(
        `Bundled UI exited with code ${uiProcess?.exitCode ?? "unknown"}`,
      );
    }

    try {
      const response = await fetch(healthUrl, {
        signal: AbortSignal.timeout(1_500),
      });
      if (response.ok) {
        return;
      }
    } catch {
      // The local server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error("Bundled UI did not start within 30 seconds");
}

function setupDeviceEnrollment(): void {
  ipcMain.removeHandler("desktop:device:enroll");
  ipcMain.handle(
    "desktop:device:enroll",
    async (_event, input: { deviceId?: unknown; enrollmentCode?: unknown }) => {
      const deviceId =
        typeof input?.deviceId === "string" ? input.deviceId.trim() : "";
      const enrollmentCode =
        typeof input?.enrollmentCode === "string"
          ? input.enrollmentCode.trim().toUpperCase()
          : "";
      if (!deviceId || !enrollmentCode)
        throw new Error("Qurilma ID va ulanish kodini kiriting");
      const response = await fetch(UPSTREAM_API_URL + "/devices/enroll", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          deviceId,
          enrollmentCode,
          softwareVersion: app.getVersion(),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const payload = (await response.json().catch(() => null)) as {
        data?: unknown;
        error?: { message?: string | string[] };
      } | null;
      const message = payload?.error?.message;
      if (!response.ok)
        throw new Error(
          Array.isArray(message)
            ? message.join(", ")
            : message ||
              "Qurilmani ulashda server xatosi (" + response.status + ")",
        );
      const result = (payload?.data ?? payload) as Record<
        string,
        unknown
      > | null;
      if (!result) throw new Error("Server qurilma ma'lumotini qaytarmadi");
      const deviceToken =
        typeof result?.deviceToken === "string" ? result.deviceToken : "";
      if (!deviceToken)
        throw new Error("Server qurilma maxfiy kalitini qaytarmadi");
      saveProtectedDeviceToken(deviceToken);
      deviceAuthToken = deviceToken;
      printWorker?.setDeviceToken(deviceToken);
      const safeResult = { ...result };
      delete safeResult.deviceToken;
      return safeResult;
    },
  );
}

function setupPrinterControls(): void {
  ipcMain.removeHandler("desktop:printer:status");
  ipcMain.removeHandler("desktop:printer:save");
  ipcMain.removeHandler("desktop:printer:test");
  ipcMain.removeHandler("desktop:printer:list-system");
  ipcMain.removeHandler("desktop:printer:save-system");
  ipcMain.removeHandler("desktop:printer:test-system");
  ipcMain.removeHandler("desktop:receipt-profiles:load");
  ipcMain.removeHandler("desktop:receipt-profiles:save");
  ipcMain.removeHandler("desktop:receipt-profiles:reset");
  ipcMain.removeHandler("desktop:receipt-profiles:preview");
  ipcMain.handle(
    "desktop:printer:status",
    () =>
      printWorker?.status() ?? {
        configured: false,
        host: null,
        port: 9100,
        managedPrinters: 0,
        managedPrinterDetails: [],
      },
  );
  ipcMain.handle(
    "desktop:printer:save",
    async (_event, input: { host?: unknown; port?: unknown }) => {
      const host = typeof input?.host === "string" ? input.host.trim() : "";
      const port = Number(input?.port);
      if (!host || host.length > 253 || !/^[a-zA-Z0-9.-]+$/.test(host))
        throw new Error("Printer manzilini to‘g‘ri kiriting");
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("Printer porti 1–65535 oralig‘ida bo‘lishi kerak");
      store?.setSetting("printer_host", host);
      store?.setSetting("printer_port", String(port));
      printWorker?.configure(host, port);
      return printWorker?.status();
    },
  );
  ipcMain.handle("desktop:printer:test", () => printWorker?.testConnection());
  ipcMain.removeHandler("desktop:printer:test-managed");
  ipcMain.handle("desktop:printer:test-managed", () =>
    printWorker?.testManagedConnections(),
  );
  ipcMain.handle("desktop:printer:list-system", async () => {
    if (!mainWindow) return [];
    const printers = await mainWindow.webContents.getPrintersAsync();
    return printers.map((printer) => {
      const extended = printer as typeof printer & {
        status?: number;
        isDefault?: boolean;
      };
      return {
        name: printer.name,
        displayName: printer.displayName || printer.name,
        description: printer.description || null,
        status: extended.status ?? 0,
        isDefault: extended.isDefault ?? false,
      };
    });
  });
  ipcMain.handle(
    "desktop:printer:save-system",
    async (_event, input: { printers?: unknown }) => {
      const printers = normalizeSystemPrinterTargets(input?.printers);
      store?.setSetting("system_printers", JSON.stringify(printers));
      printWorker?.configureSystemPrinters(printers);
      return printWorker?.status();
    },
  );
  ipcMain.handle(
    "desktop:printer:test-system",
    async (
      _event,
      input: {
        name?: unknown;
        role?: unknown;
        paperFormat?: unknown;
        paperWidthMm?: unknown;
        paperHeightMm?: unknown;
      },
    ) => {
      const name = typeof input?.name === "string" ? input.name.trim() : "";
      if (!name) throw new Error("Windows printerini tanlang");
      const role = typeof input?.role === "string" ? input.role : "RECEIPT";
      const paperSettings = normalizeWindowsPaperSettings(input, name);
      await silentPrintReceipt(
        name,
        {
          receiptNumber: "TEST",
          documentType: role,
          content: {
            documentType: role,
            statusLabel:
              role === "KITCHEN" ? "OSHXONA TEST CHEKI" : "PRINTER TEST CHEKI",
            branchName: "MAZETTO FOOD",
            orderNumber: "TEST-001",
            displayOrderNumber: "TEST-001",
            items: [
              {
                productName: "Test mahsulot",
                quantity: "1",
                totalPrice: "1000",
              },
            ],
            payments: [{ method: "CASH", amount: "1000" }],
            total: "1000",
            dateTime: new Date().toISOString(),
          },
        },
        paperSettings,
      );
      return { ok: true };
    },
  );
  ipcMain.handle("desktop:receipt-profiles:load", () =>
    loadReceiptPrintProfile(),
  );
  ipcMain.handle("desktop:receipt-profiles:save", (_event, input: unknown) => {
    if (!store) throw new Error("Desktop ma'lumotlar bazasi tayyor emas");
    const profile = normalizeReceiptPrintProfile(input);
    store.setSetting("receipt_print_profiles", JSON.stringify(profile));
    return profile;
  });
  ipcMain.handle("desktop:receipt-profiles:reset", () => {
    if (!store) throw new Error("Desktop ma'lumotlar bazasi tayyor emas");
    const profile = defaultReceiptPrintProfile();
    store.setSetting("receipt_print_profiles", JSON.stringify(profile));
    return profile;
  });
  ipcMain.handle(
    "desktop:receipt-profiles:preview",
    async (
      _event,
      input: { kind?: unknown; profile?: unknown; paperWidthMm?: unknown },
    ) => {
      const kind = receiptKinds.includes(input?.kind as ReceiptKind)
        ? (input.kind as ReceiptKind)
        : "RECEIPT";
      const width = Number(input?.paperWidthMm);
      const paperInput =
        width === 210
          ? { paperFormat: "A4", paperWidthMm: 210 }
          : { paperFormat: "ROLL", paperWidthMm: width };
      const sample = sampleReceipt(kind);
      return printableReceiptHtml(
        sample,
        paperInput,
        normalizeReceiptPrintProfile(input?.profile),
        await loadReceiptLogoDataUrl(),
      );
    },
  );
}

function loadReceiptPrintProfile() {
  const serialized = store?.getSetting("receipt_print_profiles");
  if (!serialized) return defaultReceiptPrintProfile();
  try {
    const saved = JSON.parse(serialized) as Record<string, unknown>;
    const profile = migrateStoredReceiptPrintProfile(saved);
    if (saved.schemaVersion !== profile.schemaVersion) {
      try {
        store?.setSetting("receipt_print_profiles", JSON.stringify(profile));
      } catch (error) {
        console.warn("Could not persist migrated receipt print profile", error);
      }
    }
    return profile;
  } catch {
    return defaultReceiptPrintProfile();
  }
}

async function loadReceiptLogoDataUrl(): Promise<string | null> {
  if (receiptLogoDataUrl !== undefined) return receiptLogoDataUrl;
  const logoPath = app.isPackaged
    ? join(process.resourcesPath, "assets", "header-logo.webp")
    : join(
        app.getAppPath(),
        "..",
        "pos-web",
        "public",
        "brand",
        "header-logo.webp",
      );
  try {
    const image = await readFile(logoPath);
    receiptLogoDataUrl = `data:image/webp;base64,${image.toString("base64")}`;
  } catch {
    receiptLogoDataUrl = null;
  }
  return receiptLogoDataUrl;
}

function sampleReceipt(kind: ReceiptKind): PrintableReceipt {
  const headings: Record<ReceiptKind, string> = {
    RECEIPT: "MIJOZ CHEKI",
    KITCHEN: "OSHXONA BUYURTMASI",
    CANCELLATION: "BUYURTMA BEKOR QILINDI",
    REFUND: "TO'LOV QAYTARILDI",
  };
  return {
    receiptNumber: "SAMPLE-104",
    documentType: kind,
    content: {
      documentType: kind,
      statusLabel: headings[kind],
      branchName: "Sergeli filiali",
      orderNumber: "M-104",
      displayOrderNumber: "M-104",
      orderType: "Olib ketish",
      dateTime: new Date().toLocaleString("uz-UZ"),
      customerName: "Javohir Ibrohimov",
      customerPhone: "+998 90 000 00 00",
      address: "Sergeli tumani",
      orderNotes: "Namunaviy buyurtma izohi",
      cancellationReason: "Mijoz so'rovi",
      refundReason: "To'lov qaytarildi",
      items: [
        {
          name: "Katta lavash",
          quantity: 2,
          total: "72 000 so'm",
          notes: "Achchiq bo'lsin",
          modifiers: [{ name: "Qo'shimcha pishloq" }],
        },
      ],
      payments: [{ method: "Naqd", amount: "72 000 so'm" }],
      total: "72 000 so'm",
    },
  };
}

function setupAuthControls(): void {
  ipcMain.removeHandler("desktop:auth:credentials:list");
  ipcMain.removeHandler("desktop:auth:credentials:remove");
  ipcMain.handle("desktop:auth:credentials:list", () =>
    readSavedDesktopCredentials().map(({ identifier }) => identifier),
  );
  ipcMain.handle(
    "desktop:auth:credentials:remove",
    (_event, value: unknown) => {
      if (typeof value !== "string") {
        throw new Error("O'chiriladigan login ma'lumoti noto'g'ri");
      }
      const credentials = removeSavedDesktopCredential(
        readSavedDesktopCredentials(),
        value,
      );
      saveProtectedSetting(
        SAVED_LOGIN_CREDENTIALS_KEY,
        JSON.stringify(credentials),
      );
      return credentials.map(({ identifier }) => identifier);
    },
  );

  ipcMain.removeHandler("desktop:auth:login");
  ipcMain.handle(
    "desktop:auth:login",
    async (
      _event,
      input: {
        identifier?: unknown;
        password?: unknown;
        useSavedCredential?: unknown;
      },
    ) => {
      const identifier =
        typeof input?.identifier === "string" ? input.identifier.trim() : "";
      if (!identifier) throw new Error("Loginni kiriting");
      const enteredPassword =
        typeof input?.password === "string" ? input.password : "";
      const password = resolveDesktopLoginPassword(
        readSavedDesktopCredentials(),
        identifier,
        enteredPassword,
        input?.useSavedCredential === true,
      );
      if (!password) throw new Error("Login va parolni kiriting");

      const requestLogin = async (sessionTakeoverToken?: string) => {
        const response = await fetch(`${UPSTREAM_API_URL}/auth/login`, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "User-Agent": `MAZETTO-Desktop/${app.getVersion()}`,
            "x-mazetto-device-id": store?.deviceId() ?? "",
            ...(deviceAuthToken
              ? { "x-mazetto-device-token": deviceAuthToken }
              : {}),
          },
          body: JSON.stringify({ identifier, password, ...(sessionTakeoverToken ? { sessionTakeoverToken } : {}) }),
          signal: AbortSignal.timeout(15_000),
        });
        const payload = (await response.json().catch(() => null)) as {
          success?: boolean;
          data?: { tokens?: { accessToken?: string; tokenType?: string } };
          error?: DesktopApiError & {
            code?: string;
            details?: { sessionTakeoverToken?: unknown; deviceLabel?: unknown; signedInAt?: unknown };
          };
        } | null;
        return { response, payload };
      };

      let { response, payload } = await requestLogin();
      while (response.status === 409 && payload?.error?.code === "STAFF_SESSION_ALREADY_ACTIVE") {
        const details = payload.error.details;
        const token = details?.sessionTakeoverToken;
        if (!mainWindow || typeof token !== "string" || !/^\d{10}\.[a-f0-9]{64}$/.test(token)) break;
        const label = typeof details?.deviceLabel === "string" && details.deviceLabel
          ? details.deviceLabel
          : "Nomi aniqlanmagan";
        const date = typeof details?.signedInAt === "string" ? new Date(details.signedInAt) : null;
        const signedInAt = date && Number.isFinite(date.getTime())
          ? `\nKirilgan vaqt: ${date.toLocaleString("uz-UZ", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tashkent" })}`
          : "";
        const choice = await dialog.showMessageBox(mainWindow, {
          type: "question",
          title: "Faol qurilmani almashtirish",
          message: "Bu hisob boshqa qurilmada ochiq",
          detail: `Faol qurilma: ${label}${signedInAt}\n\nEski qurilmadan chiqib, shu qurilmada hisobga kirmoqchimisiz?`,
          buttons: ["Bekor qilish", "OK"],
          defaultId: 0,
          cancelId: 0,
        });
        if (choice.response !== 1) throw new Error("Kirish bekor qilindi. Eski qurilma faol qoladi.");
        ({ response, payload } = await requestLogin(token));
      }
      if (
        !response.ok ||
        !payload?.success ||
        !payload.data?.tokens?.accessToken
      ) {
        throw new Error(
          formatDesktopApiError(
            payload?.error,
            response.status,
            "Login amalga oshmadi",
          ),
        );
      }

      // Login session must reach the renderer so an unapproved desktop can be
      // enrolled there. The renderer checks heartbeat and routes to enrollment.
      printWorker?.setAuthorization(
        `${payload.data.tokens.tokenType ?? "Bearer"} ${payload.data.tokens.accessToken}`,
      );
      try {
        await offerSaveDesktopCredentials(identifier, password);
      } catch {
        console.warn("[desktop] credential save prompt failed");
      }
      return payload.data;
    },
  );
}

function setupApiControls(): void {
  ipcMain.removeHandler("desktop:api:request");
  ipcMain.handle(
    "desktop:api:request",
    async (
      _event,
      input: {
        path?: unknown;
        method?: unknown;
        body?: unknown;
        headers?: unknown;
      },
    ) => {
      const path = typeof input?.path === "string" ? input.path : "";
      const method =
        typeof input?.method === "string" ? input.method.toUpperCase() : "GET";
      const body = typeof input?.body === "string" ? input.body : undefined;
      if (
        !path.startsWith("/") ||
        path.startsWith("//") ||
        !/^[A-Z]+$/.test(method)
      ) {
        throw new Error("Desktop API so'rovi noto'g'ri");
      }

      const requestHeaders = new Headers({ Accept: "application/json" });
      if (input?.headers && typeof input.headers === "object") {
        for (const [name, value] of Object.entries(
          input.headers as Record<string, unknown>,
        )) {
          if (
            typeof value === "string" &&
            /^(authorization|content-type|idempotency-key)$/i.test(name)
          ) {
            requestHeaders.set(name, value);
          }
        }
      }
      requestHeaders.set("x-mazetto-device-id", store?.deviceId() ?? "");
      if (deviceAuthToken)
        requestHeaders.set("x-mazetto-device-token", deviceAuthToken);

      /*
       * The renderer already talks to the local gateway in desktop mode, but
       * apiFetch falls back to this native bridge when browser fetch fails.
       * Keep the fallback on the same gateway too; otherwise an offline sale
       * bypasses the outbox/local-print logic and becomes a raw `fetch failed`.
       */
      const response = await fetch(`${LOCAL_GATEWAY_API_URL}${path}`, {
        method,
        headers: requestHeaders,
        ...(body ? { body } : {}),
        signal: AbortSignal.timeout(15_000),
      });
      return {
        body: await response.text(),
        contentType:
          response.headers.get("content-type") ??
          "application/json; charset=utf-8",
        status: response.status,
        desktopSource: response.headers.get("X-Mazetto-Desktop"),
        cachedAt: response.headers.get("X-Mazetto-Cached-At"),
      };
    },
  );
}

function readSystemPrinterTargets(): SystemPrinterTarget[] {
  const source = store?.getSetting("system_printers");
  if (!source) return [];
  try {
    return normalizeSystemPrinterTargets(JSON.parse(source));
  } catch {
    return [];
  }
}

function normalizeSystemPrinterTargets(value: unknown): SystemPrinterTarget[] {
  if (!Array.isArray(value)) return [];
  const validRoles = new Set([
    "RECEIPT",
    "KITCHEN",
    "CANCELLATION",
    "REFUND",
    "BAR",
    "SHIFT_REPORT",
  ]);
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name || name.length > 260) return [];
    const displayName =
      typeof record.displayName === "string" && record.displayName.trim()
        ? record.displayName.trim()
        : name;
    const roles = Array.isArray(record.roles)
      ? [
          ...new Set(
            record.roles.filter(
              (role): role is string =>
                typeof role === "string" && validRoles.has(role),
            ),
          ),
        ]
      : [];
    const paperSettings = normalizeWindowsPaperSettings(record, name);
    return roles.length > 0
      ? [{ name, displayName, roles, ...paperSettings }]
      : [];
  });
}

async function silentPrintReceipt(
  deviceName: string,
  receipt: PrintableReceipt,
  selectedPaperInput?: unknown,
): Promise<void> {
  const paper = normalizeWindowsPaperSettings(selectedPaperInput, deviceName);
  const profile = loadReceiptPrintProfile();
  const logo = await loadReceiptLogoDataUrl();
  const window = new BrowserWindow(printWindowOptions(paper));
  if (process.platform !== "darwin") window.removeMenu();
  try {
    const installedQueue = await printDiagnostics.measure("windowsQueueLookup", async () => {
      const installed = await withTimeout(
        window.webContents.getPrintersAsync(),
        5_000,
        () => new Error("Windows printerlari ro‘yxati ochilmadi"),
      );
      return resolveInstalledPrintQueue(deviceName, installed);
    });
    await printDiagnostics.measure("windowsDocumentLayout", () =>
      preparePrintDocument(window, printableReceiptHtml(receipt, paper, profile, logo)),
    );
    await printDiagnostics.measure("windowsDriverCallback", () =>
      withTimeout(
        new Promise<void>((resolve, reject) => {
          window.webContents.print(
            {
              silent: true,
              deviceName: installedQueue,
              printBackground: true,
              ...windowsPrintPageSize(paper),
              margins: { marginType: "none" },
            },
            (success, failureReason) =>
              success
                ? resolve()
                : reject(
                    new Error(failureReason || "Printer chop etishni rad etdi"),
                  ),
          );
        }),
        30_000,
        () =>
          new PrintOutcomeUnknownError(
            `"${deviceName}" printerining drayveri 30 soniyada javob bermadi; qog'ozni tekshiring.`,
          ),
      ),
    );
  } finally {
    window.destroy();
  }
}

function setupSupportControls(): void {
  ipcMain.removeHandler("desktop:support:export");
  ipcMain.handle("desktop:support:export", async () => {
    if (!store) throw new Error("Desktop ma'lumotlar bazasi tayyor emas");
    const generatedAt = new Date();
    const defaultName = `mazetto-support-${generatedAt.toISOString().replace(/[:.]/g, "-")}.json`;
    const dialogOptions = {
      title: "Diagnostika faylini saqlash",
      defaultPath: join(app.getPath("downloads"), defaultName),
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    const selected = mainWindow
      ? await dialog.showSaveDialog(mainWindow, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);
    if (selected.canceled || !selected.filePath) return null;

    const bundle = {
      schemaVersion: 1,
      generatedAt: generatedAt.toISOString(),
      application: {
        name: app.getName(),
        version: app.getVersion(),
        packaged: app.isPackaged,
        platform: process.platform,
        architecture: process.arch,
      },
      device: {
        id: store.deviceId(),
        enrolledCredentialPresent: Boolean(deviceAuthToken),
      },
      connectivity: gateway?.status() ?? null,
      printers: printWorker?.status() ?? null,
      printTimings: {
        unit: "milliseconds",
        note: "Windows driver callbacks and server acknowledgements do not measure paper output.",
        phases: printDiagnostics.snapshot(),
      },
      updates: updateStatus,
      upstreamOrigin: new URL(UPSTREAM_API_URL).origin,
    };
    await writeFile(
      selected.filePath,
      `${JSON.stringify(bundle, null, 2)}\n`,
      "utf8",
    );
    shell.showItemInFolder(selected.filePath);
    return { path: selected.filePath };
  });
}

function setupSessionControls(): void {
  ipcMain.removeHandler("desktop:session:load");
  ipcMain.removeHandler("desktop:session:save");
  ipcMain.removeHandler("desktop:session:clear");
  ipcMain.handle("desktop:session:load", () => {
    const serialized = readProtectedSetting("staff_auth_session_encrypted");
    syncPrinterAuthorization(serialized);
    return serialized;
  });
  ipcMain.handle("desktop:session:save", (_event, serialized: unknown) => {
    if (typeof serialized !== "string" || serialized.length > 100_000) {
      throw new Error("Sessiya ma'lumoti noto'g'ri");
    }
    saveProtectedSetting("staff_auth_session_encrypted", serialized);
    syncPrinterAuthorization(serialized);
  });
  ipcMain.handle("desktop:session:clear", () => {
    store?.setSetting("staff_auth_session_encrypted", "");
    printWorker?.setAuthorization(undefined);
  });
}

function setupSyncControls(): void {
  ipcMain.removeHandler("desktop:sync:realtime:origin");
  ipcMain.handle("desktop:sync:realtime:origin", () =>
    realtimeSocketOrigin(UPSTREAM_API_URL),
  );
  ipcMain.removeHandler("desktop:sync:cursor:load");
  ipcMain.removeHandler("desktop:sync:cursor:save");
  ipcMain.handle("desktop:sync:cursor:load", (_event, stream: unknown) => {
    const cursorStream = validateRealtimeCursorStream(stream);
    return store?.getSyncCursor(cursorStream) ?? null;
  });
  ipcMain.handle("desktop:sync:cursor:save", (_event, input: unknown) => {
    if (!input || typeof input !== "object") {
      throw new Error("Realtime cursor ma'lumoti noto'g'ri");
    }
    const value = input as Record<string, unknown>;
    const cursorStream = validateRealtimeCursorStream(value.stream);
    const cursor = value.cursor;
    if (
      typeof cursor !== "string" ||
      cursor.length > 65_536 ||
      !/^[A-Za-z0-9_-]+$/.test(cursor)
    ) {
      throw new Error("Realtime cursor noto'g'ri");
    }
    store?.setSyncCursor(cursorStream, cursor);
  });
}

function validateRealtimeCursorStream(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("mazetto.staff.realtime.cursor.") ||
    value.length > 512
  ) {
    throw new Error("Realtime cursor oqimi noto'g'ri");
  }
  return value;
}

function syncPrinterAuthorization(serialized: string | null): void {
  if (!serialized) {
    printWorker?.setAuthorization(undefined);
    return;
  }
  try {
    const value = JSON.parse(serialized) as {
      tokens?: { tokenType?: unknown; accessToken?: unknown };
    };
    const accessToken = value.tokens?.accessToken;
    if (typeof accessToken !== "string" || !accessToken.trim()) {
      printWorker?.setAuthorization(undefined);
      return;
    }
    const tokenType =
      typeof value.tokens?.tokenType === "string"
        ? value.tokens.tokenType
        : "Bearer";
    printWorker?.setAuthorization(`${tokenType} ${accessToken}`);
  } catch {
    printWorker?.setAuthorization(undefined);
  }
}

function readProtectedDeviceToken(): string | null {
  return readProtectedSetting("device_auth_token_encrypted");
}

function readSavedDesktopCredentials(): SavedDesktopCredential[] {
  return parseSavedDesktopCredentials(
    readProtectedSetting(SAVED_LOGIN_CREDENTIALS_KEY),
  );
}

function readProtectedSetting(key: string): string | null {
  const encrypted = store?.getSetting(key);
  if (!encrypted || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(encrypted, "base64"));
  } catch {
    return null;
  }
}

function saveProtectedDeviceToken(token: string): void {
  saveProtectedSetting("device_auth_token_encrypted", token);
}

function saveProtectedSetting(key: string, value: string): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Windows xavfsiz saqlash xizmati mavjud emas");
  }
  const encrypted = safeStorage.encryptString(value).toString("base64");
  store?.setSetting(key, encrypted);
}

async function offerSaveDesktopCredentials(
  identifier: string,
  password: string,
): Promise<void> {
  if (
    !mainWindow ||
    !shouldOfferDesktopCredentialSave(
      readSavedDesktopCredentials(),
      identifier,
      password,
    )
  ) {
    return;
  }

  if (!safeStorage.isEncryptionAvailable()) {
    await dialog.showMessageBox(mainWindow, {
      type: "warning",
      buttons: ["Tushunarli"],
      defaultId: 0,
      title: "Login saqlanmadi",
      message: "Bu qurilmada xavfsiz saqlash xizmati mavjud emas.",
      detail: "Login muvaffaqiyatli. Parol ushbu qurilmada saqlanmadi.",
    });
    return;
  }

  const choice = await dialog.showMessageBox(mainWindow, {
    type: "question",
    buttons: ["Eslab qolish", "Hozir emas"],
    defaultId: 0,
    cancelId: 1,
    title: "Login ma'lumotlarini eslab qolish",
    message: "Keyingi safar tez kirish uchun login va parol eslab qolinsinmi?",
    detail: "Parol Windows xavfsiz saqlash xizmatida shifrlanadi.",
  });
  if (choice.response !== 0) return;

  try {
    const credentials = upsertSavedDesktopCredential(
      readSavedDesktopCredentials(),
      identifier,
      password,
    );
    saveProtectedSetting(
      SAVED_LOGIN_CREDENTIALS_KEY,
      JSON.stringify(credentials),
    );
  } catch {
    await dialog.showMessageBox(mainWindow, {
      type: "warning",
      buttons: ["Tushunarli"],
      defaultId: 0,
      title: "Login saqlanmadi",
      message: "Login muvaffaqiyatli, ammo ma'lumotni eslab qolib bo'lmadi.",
      detail: "Ilovada parol saqlanmadi. Keyinroq qayta urinib ko'ring.",
    });
  }
}
