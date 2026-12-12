import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";
import { withTimeout } from "./print-errors.js";
import type { WindowsPaperSettings } from "./receipt-renderer.js";

export function printWindowOptions(paper: WindowsPaperSettings): BrowserWindowConstructorOptions {
  const width = paper.paperWidthMm === 210
    ? 900
    : Math.min(1_600, Math.max(420, Math.round(paper.paperWidthMm * 4.25 + 80)));
  const height = paper.paperFormat === "LABEL"
    ? Math.max(300, Math.round((paper.paperHeightMm ?? 80) * 4.25 + 80))
    : 800;
  return {
    show: false,
    width,
    height,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Readiness waits for paint frames, including when this window is hidden.
      backgroundThrottling: false,
    },
  };
}

const waitForPrintLayout = `new Promise((resolve, reject) => {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!document.body || !document.body.innerText.trim()) {
      reject(new Error("Chek oynasi bo'sh render bo'ldi"));
      return;
    }
    resolve();
  }));
})`;

type PrintDocumentWindow = Pick<BrowserWindow, "loadURL"> & {
  webContents: Pick<BrowserWindow["webContents"], "executeJavaScript">;
};

export async function preparePrintDocument(window: PrintDocumentWindow, html: string): Promise<void> {
  await withTimeout(
    window.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)),
    10_000,
    () => new Error("Chek oynasi 10 soniyada tayyor bo'lmadi"),
  );
  // Some drivers print a blank page if called before the document is painted.
  await withTimeout(
    window.webContents.executeJavaScript(waitForPrintLayout),
    8_000,
    () => new Error("Chek maketi 8 soniyada chizilmadi"),
  );
}
