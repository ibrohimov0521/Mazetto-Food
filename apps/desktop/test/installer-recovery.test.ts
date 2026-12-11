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
  assert.ok(installer.includes("mazetto_retry_same_volume"));
  assert.ok(
    installer.includes(String.raw`GetFullPathName $R2 "$R1\.."`),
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

test("retry restores TEMP and TMP and stops safely on failure", () => {
  const start = installer.indexOf("!macro retryFailedUninstall");
  const retry = installer.slice(start, installer.indexOf("!macroend", start));
  const execPosition = retry.indexOf("ExecWait");
  const restoreTempPosition = retry.indexOf(
    'SetEnvironmentVariableW(w "TEMP", w "$R3")',
    execPosition,
  );
  const restoreTmpPosition = retry.indexOf(
    'SetEnvironmentVariableW(w "TMP", w "$R4")',
    execPosition,
  );
  const failedRetryPosition = retry.indexOf(
    "Same-volume uninstall retry failed",
  );

  assert.ok(execPosition >= 0);
  assert.ok(restoreTempPosition > execPosition);
  assert.ok(restoreTmpPosition > execPosition);
  assert.ok(failedRetryPosition > restoreTempPosition);
  assert.ok(retry.slice(failedRetryPosition).includes("SetErrorLevel 2"));
  assert.ok(retry.slice(failedRetryPosition).includes("Quit"));
});

test("retry uses the selected install location and preserves app data", () => {
  assert.ok(
    installer.includes(
      'ReadRegStr $MAZETTO_PREVIOUS_INSTALL_DIR SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation"',
    ),
  );
  assert.ok(installer.includes("!macro customUnInstallCheck"));
  assert.ok(
    installer.includes(
      '!insertmacro retryFailedUninstall "$MAZETTO_PREVIOUS_INSTALL_DIR" mazetto_retry_same_volume',
    ),
  );
  assert.ok(installer.includes("/KEEP_APP_DATA"));
});

test("the installer preserves known problematic versions before replacing program files", () => {
  assert.ok(installer.includes('R7 == "0.1.115"'));
  assert.ok(installer.includes('R7 == "0.1.121"'));
  assert.ok(installer.includes('R7 == "0.1.127"'));
  assert.ok(installer.includes('R7 == "0.1.128"'));
  for (const version of ["0.2.0", "0.2.1", "0.2.2", "0.2.3", "0.2.4"]) {
    assert.ok(installer.includes('R7 == "' + version + '"'));
  }
  assert.ok(installer.includes("Windows link"));
  const move = installer.indexOf('Rename "$INSTDIR" "$R8"');
  assert.ok(move > installer.indexOf('$installMode == "CurrentUser"'));
  assert.ok(move > installer.indexOf('$INSTDIR == $R6'));
  assert.ok(move > installer.indexOf('${FileExists} "$R8"'));
  assert.ok(installer.indexOf("SetErrorLevel 2", move) > move);
});
