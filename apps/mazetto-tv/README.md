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
4. Move an eligible test order to ready. It moves to the green side and the TV plays a short two-note chime followed by the exact order number in a calm Uzbek voice (“Yuz uchinchi buyurtma tayyor”). Multiple cues play sequentially. Use the TV media volume for room-level adjustment. Reopening the app, reconnecting, changing branch/source settings, or enabling sound does not replay the currently ready queue.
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

## Bundled Uzbek voice

The audio uses Gapiring Edge v2, voice f1, published by Islomov as part of
[Gapiring v2](https://huggingface.co/islomov/gapi-uz-gapiring-v2) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Generic phrases were
synthesized offline, trimmed, peak-normalized, faded, and companded for the APK.
No live order/customer information is sent to a speech provider. The model is
not in the APK. Numbers 1–150 have complete clips; others and alphabetic codes
use smaller word/letter clips locally. Missing audio data falls back to the
chime. The app never changes the TV's system volume.

Regenerate with the pinned source model, installed Gapiring Python package
version 0.2.0, and the approved unmixed mono 24 kHz speech source for #103:
python scripts/render-gapiring.py MODEL_DIR APPROVED_103.wav src/main/res/raw/ready_uz.pcm.

### Per-device ready announcements

When the board advertises `selectiveSound: true`, the TV announces only new
ready rows carrying an explicit `announce: true` boolean. It ignores the
legacy global mute in selective mode, as the server can use it to protect
older APKs under a partial sound policy. Older boards continue to use
`soundEnabled`. A muted order is still marked seen; enabling it afterwards
does not replay it. A first snapshot, reconnection, or changed board scope is
silent, and pending audio is dropped if the row is no longer eligible.

### TV Yangi audio under load

Normal traffic keeps the existing sound, Uzbek full phrase, and 60-second repeat
schedule. Under burst traffic (at least four due numeric orders), a batch of up
to eight one-to-four-digit numbers shares one chime and ready phrase. Numbers
remain separate tracks so handovers, stale board snapshots, and audio failures
are handled per ticket. Group-compatible numbers only use shorter interior
pauses; speech retains 90% playback speed. New first announcements are selected
before queued repeats, without waiting to build a batch when traffic is light.

`build.ps1` runs the packaged-PCM timing simulator with a deterministic Android
audio/clock model. Simulator timings do not substitute for hardware testing.
Sound remains serial; at sustained overload the app cannot guarantee that all
first announcements and repeats fit into a single minute.
