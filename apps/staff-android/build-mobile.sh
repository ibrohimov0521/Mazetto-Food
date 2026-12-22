#!/usr/bin/env bash
set -euo pipefail
umask 077

root="$(cd "$(dirname "$0")" && pwd)"
output="${1:?Pass the output APK path}"
previous="${2:?Pass the verified previously released Staff Mobile 1.0.1 APK}"
original="${3:?Pass the verified original Staff Mobile 1.0.0 APK to check the signing lineage}"
: "${ANDROID_HOME:?Set ANDROID_HOME to the verified SDK}"
: "${JAVA_HOME:?Set JAVA_HOME to the verified local JDK}"
: "${MAZETTO_MOBILE_KEYSTORE:?Set MAZETTO_MOBILE_KEYSTORE to the existing mobile release keystore}"
: "${MAZETTO_MOBILE_KEY_ALIAS:?Set MAZETTO_MOBILE_KEY_ALIAS to the existing release key alias}"
: "${MAZETTO_APK_STOREPASS:?Provide the existing keystore passphrase securely}"
export JAVA_HOME MAZETTO_APK_STOREPASS
export PATH="$JAVA_HOME/bin:$PATH"
tools="${ANDROID_BUILD_TOOLS:-$ANDROID_HOME/build-tools/35.0.1}"
platform="${ANDROID_PLATFORM_JAR:-$ANDROID_HOME/platforms/android-35/android.jar}"
test -f "$previous" && test -f "$original" && test -f "$MAZETTO_MOBILE_KEYSTORE"
test ! -e "$output" || { echo "Output already exists; choose a new path."; exit 1; }
mkdir -p "$(dirname "$output")"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
signers() {
  "$tools/apksigner" verify --print-certs "$1" |
    sed -nE 's/^Signer #[0-9]+ certificate SHA-256 digest: ([a-fA-F0-9]{64})$/\1/p'
}
package() {
  "$tools/aapt2" dump badging "$1" | sed -n '1p'
}
old="$(package "$original")"
[[ "$old" == "package: name='uz.mazettofood.staff.mobile' versionCode='1' versionName='1.0.0'"* ]] || { echo "Previous Mobile identity did not match."; exit 1; }
prior="$(package "$previous")"
[[ "$prior" == "package: name='uz.mazettofood.staff.mobile' versionCode='2' versionName='1.0.1'"* ]] || { echo "Previous Mobile 1.0.1 identity did not match."; exit 1; }
previousSigner="$(signers "$previous")"
originalSigner="$(signers "$original")"
[[ "$previousSigner" =~ ^[a-fA-F0-9]{64}$ && "$originalSigner" == "$previousSigner" ]] || { echo "Mobile 1.0.0 and 1.0.1 must have the same single verified signer."; exit 1; }

mkdir -p "$work/classes" "$work/dex" "$work/unit"
oldManifest="$root/src/main/AndroidManifest.xml"
grep -Fq 'package="uz.mazettofood.staff.preview" android:versionCode="2" android:versionName="0.1.1-preview"' "$oldManifest"
sed 's/package="uz.mazettofood.staff.preview" android:versionCode="2" android:versionName="0.1.1-preview"/package="uz.mazettofood.staff.mobile" android:versionCode="3" android:versionName="1.0.2"/' "$oldManifest" > "$work/AndroidManifest.xml"
cp -R "$root/src/main/res" "$work/res"
# Ship the existing Mobile branding rather than relabeling the Preview release.
sed -i 's|>Mazetto Staff</string>|>Mazetto Staff Mobile</string>|' "$work/res/values/theme.xml"
sources="$root/src/main/java/uz/mazettofood/staff"
javac -source 8 -target 8 -Xlint:-options -d "$work/unit" "$sources/StaffOrigin.java" "$sources/StaffUploadTypes.java" "$root/test/StaffOriginTest.java" "$root/test/StaffUploadTypesTest.java"
java -cp "$work/unit" uz.mazettofood.staff.StaffOriginTest
java -cp "$work/unit" uz.mazettofood.staff.StaffUploadTypesTest
"$tools/aapt2" compile --dir "$work/res" -o "$work/resources.zip"
"$tools/aapt2" link -o "$work/base.apk" -I "$platform" --manifest "$work/AndroidManifest.xml" "$work/resources.zip"
javac -source 8 -target 8 -Xlint:all,-options -classpath "$platform" -d "$work/classes" "$sources/"*.java
jar cf "$work/staff.jar" -C "$work/classes" .
"$tools/d8" --release --min-api 26 --lib "$platform" --output "$work/dex" "$work/staff.jar"
python3 - "$work" <<'PYDEX'
from pathlib import Path
from sys import argv
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(argv[1])
dexes = sorted((root / "dex").glob("classes*.dex"))
if not dexes:
    raise SystemExit("D8 did not produce classes.dex")
with ZipFile(root / "base.apk", "a", compression=ZIP_DEFLATED) as apk:
    for dex in dexes:
        apk.write(dex, dex.name)
PYDEX
"$tools/zipalign" -f -P 16 4 "$work/base.apk" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$MAZETTO_MOBILE_KEYSTORE" --ks-key-alias "$MAZETTO_MOBILE_KEY_ALIAS" \
  --ks-pass env:MAZETTO_APK_STOREPASS --v4-signing-enabled false --out "$work/candidate.apk" "$work/aligned.apk"
"$tools/zipalign" -c -P 16 4 "$work/candidate.apk"
candidate="$(package "$work/candidate.apk")"
[[ "$candidate" == "package: name='uz.mazettofood.staff.mobile' versionCode='3' versionName='1.0.2'"* ]]
test "$(signers "$work/candidate.apk")" = "$previousSigner" || { echo "Signer does not match the previous Mobile release."; exit 1; }
staged="$(mktemp "$output.XXXXXXXX")"
trap 'rm -rf -- "$work"; rm -f -- "$staged"' EXIT
cat "$work/candidate.apk" > "$staged"
ln -- "$staged" "$output"
sha256sum "$output"
