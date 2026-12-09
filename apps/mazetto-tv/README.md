# Mazetto TV (Android TV / Google TV)

This is the separate native order display, package **uz.mazettofood.tv**. It needs Android TV/Google TV running Android 8 or newer, and does not install natively on Samsung Tizen or LG webOS. An Android TV box over HDMI is an option for those screens. No login, browser, keyboard, or WebView is used.

## Build

Use PowerShell 7, JDK 17+, Android SDK platform 35 and Android Build Tools 35.0.1:

```powershell
./build.ps1 -AndroidJar "$env:ANDROID_HOME/platforms/android-35/android.jar" `
  -BuildTools "$env:ANDROID_HOME/build-tools/35.0.1" -JavaHome "$env:JAVA_HOME"
```

The build runs the chime policy checks and creates an **unsigned** APK. Sign the release with a dedicated, backed-up Mazetto TV release key; keep the keystore and passwords outside Git. Use the same key for all future releases of this package. Verify the release with apksigner, publish the resulting APK via the approved HTTPS link, and verify the downloaded SHA-256. Do not distribute the unsigned or a locally signed QA build.

## Setup and acceptance test

1. Launch Mazetto TV. On a fresh installation it shows a temporary six-digit code, not a staff login.
2. In the web admin, open **Qurilmalar → Televizor qo‘shish**, choose a branch and submit the displayed code. The TV transitions to the board without a remote-control action.
3. Verify that only order numbers for the paired branch appear. Preparing uses red; ready uses green. Check at 720p and 1080p, with an empty queue and enough orders to rotate pages.
4. Move an eligible test order to ready. It moves to the green side and the TV plays a brief two-note chime. Several orders arriving together use a single cue. Reopening the app, reconnecting, changing branch/source settings, or enabling sound does not replay the currently ready queue.
5. Check POS, Telegram, and web source settings separately, then turn device sound off and verify a new ready order remains silent. Verify a network interruption clears an outdated board rather than leaving stale numbers indefinitely.
6. Reopen the app; the board resumes without a code. Then revoke the TV in admin and verify it returns to a new code without retaining the old branch.

Physical TV audio volume and display, signed APK installation, and real branch-pairing acceptance must be checked on the target device before public distribution.

For the non-Play Store pilot, the APK can be transferred privately. For the
permanent admin link, publish the verified signed APK over HTTPS, then pass
the URL as the POS web Docker build argument NEXT_PUBLIC_MAZETTO_TV_APK_URL.
The URL must end in .apk; the button stays hidden when no URL is set. If using
GitHub Releases, mark the TV release as a prerelease/non-latest and link its
specific asset, so it cannot change the Windows latest installer endpoint.

For the JVM API envelope regression checks, also pass -JsonTestJar to the
build with a verified local org.json JAR (for example, org.json:json:20240303).
The test is local only and does not add a dependency to the APK.
