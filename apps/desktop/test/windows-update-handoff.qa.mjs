/* global window */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { _electron } from "playwright";
import { seedUpgradeFixture } from "./windows-upgrade-fixture.mjs";

const [installedExe, candidate, version, userData] = process.argv.slice(2);
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const installerName = basename(candidate);
const assets = new Map([
  ["/updates/latest.yml", join(dirname(candidate), "latest.yml")],
  ["/updates/" + installerName, candidate],
]);
const downloads = new Set();
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  const file = assets.get(path);
  if (file) {
    const { size } = await stat(file);
    downloads.add(path);
    res.writeHead(200, { "Content-Length": size });
    createReadStream(file).pipe(res);
  } else {
    res.writeHead(404).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");

let desktop;
let desktopProcess;
try {
  const endpoint = "http://127.0.0.1:" + server.address().port;
  desktop = await _electron.launch({
    executablePath: installedExe,
    args: ["--user-data-dir=" + userData],
    timeout: 25_000,
    env: {
      ...process.env,
      MAZETTO_DESKTOP_UI_URL: "",
      MAZETTO_API_URL: endpoint + "/api/v1",
      MAZETTO_DESKTOP_UPDATE_URL: endpoint + "/updates/",
    },
  });
  desktopProcess = desktop.process();
  const page = await desktop.firstWindow();
  await page.waitForURL("http://127.0.0.1:7360/login", { timeout: 45_000 });
  seedUpgradeFixture(userData);
  const update = await page.evaluate(() => window.mazettoDesktop.updates.check());
  assert.equal(update.state, "available", JSON.stringify(update));
  assert.equal(update.version, version);
  const download = await page.evaluate(() => window.mazettoDesktop.updates.download());
  assert.equal(download.state, "downloaded", JSON.stringify(download));
  assert.ok(downloads.has("/updates/" + installerName));

  // Capture the Windows launch at the shell boundary, then run the same
  // verified download silently so the runner can observe its exit code.
  const receipt = join(userData, "ci-installer-handoff.txt");
  await desktop.evaluate(({ shell }, path) => {
    shell.openPath = async (installer) => {
      await process.getBuiltinModule("node:fs/promises").writeFile(path, installer, "utf8");
      return "";
    };
  }, receipt);
  const electronExit = once(desktopProcess, "exit");
  await page.evaluate(() => window.mazettoDesktop.updates.install());
  const exited = await Promise.race([electronExit, delay(35_000, null, { ref: false })]);
  assert.deepEqual(exited, [0, null], "Desktop did not exit after the installer handoff");
  const downloadedInstaller = await readFile(receipt, "utf8");
  assert.equal(basename(downloadedInstaller), installerName);
  const result = spawn(downloadedInstaller, ["/S", "/currentuser"], {
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, MAZETTO_INSTALLER_DIAGNOSTICS: "1" },
    signal: AbortSignal.timeout(150_000),
  });
  const status = await once(result, "exit");
  const trace = await readFile(join(tmpdir(), "mazetto-desktop-installer-ci.log"), "utf8")
    .catch(error => "Installer trace unavailable: " + error.code);
  console.log("Installer trace:", trace.trim());
  assert.deepEqual(status, [0, null], "Downloaded installer failed");
  console.log("Installed a real update from the packaged Desktop download and handoff.");
} finally {
  if (desktopProcess && desktopProcess.exitCode === null && desktopProcess.signalCode === null) {
    await desktop.close();
  }
  server.closeAllConnections();
  server.close();
}
