# Mazetto TV (Android TV / Google TV)

This is the separate native order display, package **uz.mazettofood.tv.release** (existing public TV release). It needs Android TV/Google TV running Android 8 or newer, and does not install natively on Samsung Tizen or LG webOS. An Android TV box over HDMI is an option for those screens. No login, browser, keyboard, or WebView is used.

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
4. Move an eligible test order to ready. It moves to the green side and the TV plays a short two-note chime followed by the exact order number in a calm Uzbek voice (“Yuz uchinchi buyurtma tayyor”). Multiple cues play sequentially. Use the TV media volume for room-level adjustment. Reopening the app or an actual scope reset announces eligible ready orders; routine reconnects preserve the seen queue.
5. Check POS, Telegram, and web source settings separately, then turn device sound off and verify a new ready order remains silent. Verify a network interruption clears an outdated board rather than leaving stale numbers indefinitely.
6. Reopen the app; the board resumes without a code. Then revoke the TV in admin and verify it returns to a new code without retaining the old branch.

Physical TV audio volume and display, signed APK installation, and real branch-pairing acceptance must be checked on the target device before public distribution.

For the non-Play Store pilot, the APK can be transferred privately. For the
permanent admin link, publish the verified signed APK over HTTPS, then pass
the URL as the POS web Docker build argument NEXT_PUBLIC_MAZETTO_TV_APK_URL.
The URL pathname must end in .apk (a version query is allowed); the button stays hidden when no URL is set. If using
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
not in the APK. Numbers 1–200 have complete, prerecorded phrases. Numbers above 200 and alphabetic codes use the original exact smaller word/letter clips assembled locally into one utterance. Missing audio data falls back to the
chime. The app never changes the TV's system volume.

The 1–150 approved bank is unchanged byte-for-byte, including #103. The
151–200 phrases were rendered separately with the identical SHA-256-pinned f1
model, Gapiring 0.2.0, tokenizers 0.22.2 and huggingface_hub 0.36.0 in offline
mode. To reproduce the extension from the original 1.0.5 bank:

```
python scripts/extend-voice-bank.py MODEL_DIR APPROVED_105_BANK.pcm NEW_BANK.pcm
```

The extension metadata (exact text, duration frames, clip SHA-256) is stored
in `scripts/voice-extension-151-200.json`. The full bank is 271 entries and
9,399,081 bytes before APK compression. No model weights or credentials are
included in the APK.

### Per-device ready announcements

When the board advertises `selectiveSound: true`, the TV announces only new
ready rows carrying an explicit `announce: true` boolean. It ignores the
legacy global mute in selective mode, as the server can use it to protect
older APKs under a partial sound policy. Older boards continue to use
`soundEnabled`. A muted order is still marked seen; enabling it afterwards
does not replay it. A first snapshot in a new scope announces eligible orders. Routine reconnects preserve seen state. Pending audio is dropped if a row is no longer eligible.

### TV 1.0.6: complete local announcements

The player now serializes each complete phrase, including bursts. A chime
is followed by the complete Uzbek phrase at the existing 90% speed and
a 180 ms silent drain tail. It uses actual AudioTrack playback position
and completion markers, including a bounded watchdog for slow or faulty
playback hardware; a nominal duration does not end an unfinished track.
Every completed ticket has its own 60-second start cadence; new first
announcements still take priority over queued repeats.

If an already-authorized phrase is speaking when an order is collected/muted
in the same scope, that one phrase finishes; no stale queued phrase starts.
A replacement number, explicit device/branch revocation (401/403), changed
scope or lifecycle stop cancels immediately. A temporary network loss never
launches new speech until a fresh board re-confirms eligibility.

There is no shared burst intro or word-by-word speech for 1–200. Playback
head tests simulate early/missing markers, stalls, recovery, stale boards,
scope cancellation and serialized full phrases. Under sustained overload
the app cannot promise every first announcement and repeat within a minute
without overlapping or prematurely truncating speech. Physical TV playback
and in-place installation still need the target device.
