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

The build runs policy tests, aligns the APK, verifies its signature and prints
a SHA-256 checksum. Set `ANDROID_BUILD_TOOLS` or `ANDROID_PLATFORM_JAR` only
if your verified SDK is installed outside its standard layout.

## Before rollout

Install on an Android test device and verify sign-in, correct account roles,
back navigation, switching among permitted pages, low-connectivity behaviour,
permission denial/grant, and foreground GPS with synthetic or explicitly
authorized test orders. Verify Android 8 and at least one recent Android
release if supporting the full declared range. No physical device test was
performed in the initial cloud build. Production is not changed by the APK
build or by this checkout.
