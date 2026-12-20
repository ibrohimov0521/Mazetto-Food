# Mazetto Staff Yangi: limited native Android pilot

This separate package, `uz.mazettofood.staff.nativeapp`, does not replace
`uz.mazettofood.staff.preview`. Native views draw without HTML or WebView.
The existing authenticated, tenant-scoped API remains the source of truth.
It enforces one active staff session; sign out of the previous device or app
before using the same staff account here. Funds and order states are not
calculated or changed by this pilot.

The three workspaces display bounded courier, kitchen and shift data according
to staff permissions. Lists are held in memory only and loaded on demand.
Refreshing does not turn an old live list into a fresh one when offline.
Only the session token is persisted, encrypted by Android Keystore. Names,
addresses, payment values and order rows are not persisted. Error text is
local, and the screen is protected against screenshots of staff data.
The first authenticated courier workspace explains GPS and requests Android permissions.
After consent, the visible app starts the location foreground service when the
courier has an open shift. While the shift is open it can wait for a new
assignment with a visible notification, without subscribing to GPS while idle. Both native location writes require an open
courier shift and an active assignment on the server. A visible notification
offers a Stop action. Permissions are owned by Android and can be revoked.
Coordinates and the eligible order list are held in RAM only; no offline
position queue. The service is not restarted from boot or after force stop.
The native courier screen can draw the verified road outline and ETA but does not yet have a basemap. No printing, native cash collection,
order mutation, attachment handling, or full admin replacement in this pilot. Continue real work in
the existing panels until those parts are implemented and individually verified.

## Build and acceptance

Run `build-pilot.sh` using Android SDK API 35, build-tools 35.0.1, and JDK
17/21. Its environment variables require a dedicated signing key and protected
password file outside this repository; do not reuse or replace the preview
APK key. Use the same dedicated signing key and increment versionCode for
any subsequent in-place updates to this package. Set `MAZETTO_JSON_TEST_JAR`
to a verified `org.json` JAR to execute the offline Java tests during packaging.

Verify emulator installation and the native login plus blank input rejection.
Before broader rollout, verify Android login/refresh/logout, rejection when
another device has the active session, role scoping, weak network/reconnect,
accessibility, and startup/data loading on the same actual Android phone
versus the existing preview. Use an isolated staff test account and synthetic
records. Never use a live customer order or mark viewing the pilot as accepting
or settling a real order.

For GPS acceptance, use a staging courier and a synthetic delivery: deny exact
location and notifications; then allow both, start sharing with an open shift,
lock the screen, and verify only the assigned customer's marker advances.
Revoke location, close the shift, complete the last assignment, log out, or
press the notification's Stop action and verify updates cease. An abrupt
process kill can prevent a cleanup request: the server hides old positions.
A build/signature check is not evidence of lock-screen GPS on a real phone.
