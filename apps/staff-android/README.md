# Mazetto Staff Android (preview)

This is an Android 8+ wrapper for the existing production staff site
`https://pos.mazettofood.uz/`. The app does not create accounts or grant access:
the website and server choose the owner, cashier, kitchen or courier view based
on the user's existing account. Installing the APK does not publish new web
code, and the app will normally load the staff site version already deployed.

- It keeps trusted staff pages in its WebView. Navigation to the approved map
  providers or phone dialer is triggered only by a user action and leaves the
  WebView. Cleartext and mixed content, arbitrary external navigation, file URL
  access and Android JavaScript bridges are not enabled.
- Staff file uploads use Android’s system document picker for accepted images
  and PDFs; the app does not request storage permission. Returned document
  URIs must carry a temporary read grant and match the requested MIME types.
- When the staff site requests courier GPS, Android asks at runtime for location
  permission if it has not already been granted. The app only answers positively
  to the approved staff origin and does not persist a separate WebView grant.
  It neither requests background location nor promises uninterrupted updates
  with the screen locked or a different app in front. GPS support depends on
  deploying the separate web/backend tracking feature and verifying it on a device.
- The APK uses `uz.mazettofood.staff.preview` and a preview signing certificate
  rather than a production key. Future in-place previews require the same
  signing key. Do not commit or share keystores or passwords.

## Build

With Android SDK Platform 35, Build Tools 35.0.1, JDK 17 or 21, and
`zip`, provide `JAVA_HOME`, `ANDROID_HOME`, `MAZETTO_APK_KEYSTORE`
and `MAZETTO_APK_STOREPASS`. Credential values are supplied through the
environment, not Git. The key alias defaults to `mazetto-preview`.

```sh
./apps/staff-android/build-preview.sh /path/to/Mazetto-Staff-preview.apk
```

The build runs policy tests, aligns the APK, and verifies the package name,
upgrade version code and pinned certificate of the currently installed preview
before writing the output. If the original signing key is unavailable, do not
publish an APK signed with a replacement key. The build prints its SHA-256 checksum. Set `ANDROID_BUILD_TOOLS` or `ANDROID_PLATFORM_JAR` only
if your verified SDK is installed outside its standard layout.

## Before rollout

Install on an Android test device and verify sign-in, correct account roles,
back navigation, switching among permitted pages, low-connectivity behaviour,
permission denial/grant, and foreground GPS with synthetic or explicitly
authorized test orders. Verify Android 8 and at least one recent Android
release if supporting the full declared range. No physical device test was
performed in the initial cloud build. Production is not changed by the APK
build or by this checkout.

## Private admin-panel distribution

The staff API serves the approved preview to users with `ADMIN_ACCESS` from
`GET /api/v1/staff-apps/android/preview.apk`. It verifies the artifact's pinned
SHA-256 before serving bytes and disables caching. The APK itself is not
committed to this public repository.

For a **private** backend image build, copy the separately delivered
`Mazetto-Staff-preview.apk` into
`apps/backend/src/modules/staff/assets/Mazetto-Staff-preview.apk` in the private
Docker build context. The Nest build copies that asset into backend `dist`, and
the existing Dockerfile copies `dist` into the runner. Do not push the binary
or build context to public storage. Alternatively, provide the APK as a
read-only private runtime mount and set `MAZETTO_ANDROID_PREVIEW_APK_PATH` to
its path **inside the backend container**. A normal public source checkout
contains no APK; the endpoint returns 503 if the asset is missing or different.

Before promotion, verify the served SHA-256 against the approved APK
`831993de133899c950357d964eaf34b318b22d293822075ff89c8bca81e8609d`; verify
401 without authentication and 403 with a staff account lacking
`ADMIN_ACCESS`. A new APK requires an explicitly approved distribution version
and corresponding checksum update. The preview certificate cannot replace
the owner's production app-signing key.


## Staff Mobile upgrade (separate from Preview)

Build Mobile 1.0.2 (version code 3) only with trusted copies of the released
Mobile 1.0.1 and 1.0.0 APKs and the **original** Mobile keystore/alias:

```sh
bash apps/staff-android/build-mobile.sh /private/output/Mazetto-Staff-Mobile-1.0.2.apk /private/verified/Mobile-1.0.1.apk /private/verified/Mobile-1.0.0.apk
```

Set the verified SDK/JDK and `MAZETTO_MOBILE_KEYSTORE`,
`MAZETTO_MOBILE_KEY_ALIAS` and `MAZETTO_APK_STOREPASS` privately. The script
checks both predecessor package IDs, version codes and matching single
verified signers before building, then checks the candidate against that
signer before copying anything to the output. Never substitute a new key or
use the Preview package or Admin Preview download for this build.
