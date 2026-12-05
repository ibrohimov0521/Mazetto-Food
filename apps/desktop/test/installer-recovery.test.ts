import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const installer = readFileSync(
  new URL("../resources/installer.nsh", import.meta.url),
  "utf8",
);

test("failed old uninstall offers a same-volume retry", () => {
  assert.ok(
    installer.includes("!macro retryFailedUninstall INSTALL_DIR RETRY_LABEL"),
  );
  assert.ok(installer.includes("mazetto_retry_shell_user"));
  assert.ok(installer.includes("mazetto_retry_shell_machine"));
  assert.ok(
    installer.includes(
      'GetFullPathName $R2 "$R1\.."',
    ),
  );
  assert.ok(
    installer.includes('SetEnvironmentVariableW(w "TEMP", w "$R2")'),
  );
  assert.ok(
    installer.includes('SetEnvironmentVariableW(w "TMP", w "$R2")'),
  );
  assert.ok(
    installer.includes('old-uninstaller.exe" /S /KEEP_APP_DATA $0 _?=$R1'),
  );
});

test("retry restores the installer TEMP values and stops on failure", () => {
  const start = installer.indexOf("!macro retryFailedUninstall");
  const retry = installer.slice(start, installer.indexOf("!macroend", start));
  const execPosition = retry.indexOf("ExecWait");
  const restorePosition = retry.indexOf(
    'SetEnvironmentVariableW(w "TEMP", w "$R3")',
  );
  const failedRetryPosition = retry.indexOf(
    "Same-volume uninstall retry failed",
  );
  assert.ok(execPosition >= 0);
  assert.ok(restorePosition > execPosition);
  assert.ok(failedRetryPosition > restorePosition);
  assert.ok(retry.slice(failedRetryPosition).includes("SetErrorLevel 2"));
  assert.ok(retry.slice(failedRetryPosition).includes("Quit"));
});

test("retry hooks cover selected installs and a separate current-user install", () => {
  assert.ok(installer.includes("!macro customUnInstallCheck"));
  assert.ok(
    installer.includes("!macro customUnInstallCheckCurrentUser"),
  );
  assert.ok(
    installer.includes(
      'ReadRegStr $MAZETTO_USER_INSTALL_DIR HKCU "${INSTALL_REGISTRY_KEY}"',
    ),
  );
  assert.ok(
    installer.includes(
      'ReadRegStr $MAZETTO_MACHINE_INSTALL_DIR HKLM "${INSTALL_REGISTRY_KEY}"',
    ),
  );
});

test("the existing legacy-version preservation remains in place", () => {
  assert.ok(installer.includes('R7 == "0.1.115"'));
  assert.ok(installer.includes('R7 == "0.1.121"'));
  assert.ok(installer.includes("Windows link"));
});
