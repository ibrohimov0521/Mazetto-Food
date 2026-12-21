#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
: "${ANDROID_HOME:?Set ANDROID_HOME to your verified Android SDK directory}"
: "${JAVA_HOME:?Set JAVA_HOME to a local JDK 17 or 21}"
: "${MAZETTO_APK_KEYSTORE:?Set MAZETTO_APK_KEYSTORE to the preview keystore outside the repository}"
: "${MAZETTO_APK_STOREPASS:?Set MAZETTO_APK_STOREPASS without writing it in the repository}"
export MAZETTO_APK_STOREPASS
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"
tools="${ANDROID_BUILD_TOOLS:-$ANDROID_HOME/build-tools/35.0.1}"
platform="${ANDROID_PLATFORM_JAR:-$ANDROID_HOME/platforms/android-35/android.jar}"
output="${1:-$root/build/Mazetto-Staff-preview.apk}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/classes" "$work/dex" "$work/unit" "$(dirname "$output")"
"$JAVA_HOME/bin/javac" -source 8 -target 8 -Xlint:-options -d "$work/unit" \
  "$root/src/main/java/uz/mazettofood/staff/StaffOrigin.java" \
  "$root/src/main/java/uz/mazettofood/staff/StaffUploadTypes.java" \
  "$root/test/StaffOriginTest.java" "$root/test/StaffUploadTypesTest.java"
"$JAVA_HOME/bin/java" -cp "$work/unit" uz.mazettofood.staff.StaffOriginTest
"$JAVA_HOME/bin/java" -cp "$work/unit" uz.mazettofood.staff.StaffUploadTypesTest

"$tools/aapt2" compile --dir "$root/src/main/res" -o "$work/resources.zip"
"$tools/aapt2" link -o "$work/base.apk" -I "$platform" \
  --manifest "$root/src/main/AndroidManifest.xml" "$work/resources.zip"
"$JAVA_HOME/bin/javac" -source 8 -target 8 -Xlint:all,-options -classpath "$platform" -d "$work/classes" \
  "$root"/src/main/java/uz/mazettofood/staff/*.java
"$JAVA_HOME/bin/jar" cf "$work/staff.jar" -C "$work/classes" .
"$tools/d8" --release --min-api 26 --lib "$platform" --output "$work/dex" "$work/staff.jar"
(cd "$work/dex"; zip -q -j "$work/base.apk" classes*.dex)
"$tools/zipalign" -f -P 16 4 "$work/base.apk" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$MAZETTO_APK_KEYSTORE" --ks-key-alias "${MAZETTO_APK_KEY_ALIAS:-mazetto-preview}" \
  --ks-pass env:MAZETTO_APK_STOREPASS --key-pass env:MAZETTO_APK_STOREPASS \
  --v4-signing-enabled false --out "$work/candidate.apk" "$work/aligned.apk"
"$tools/zipalign" -c -P 16 4 "$work/candidate.apk"
bash "$root/verify-preview-apk.sh" "$work/candidate.apk" "$tools"
staged="$(mktemp "$output.XXXXXXXX")"
trap 'rm -rf "$work"; rm -f "$staged"' EXIT
cat "$work/candidate.apk" > "$staged"
mv -f -- "$staged" "$output"
sha256sum "$output"
