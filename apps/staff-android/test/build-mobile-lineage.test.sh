#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/tools"
touch "$work/original.apk" "$work/previous.apk" "$work/test-key"
cat > "$work/tools/aapt2" <<'MOCK'
#!/usr/bin/env bash
case "$3" in
  */original.apk) printf "package: name='uz.mazettofood.staff.mobile' versionCode='1' versionName='1.0.0'
" ;;
  */previous.apk) printf "package: name='%s' versionCode='2' versionName='1.0.1'
" "${TEST_PACKAGE:-uz.mazettofood.staff.mobile}" ;;
esac
MOCK
cat > "$work/tools/apksigner" <<'MOCK'
#!/usr/bin/env bash
case "$3" in
  */original.apk) char=a ;;
  */previous.apk) char="${TEST_SIGNER:-a}" ;;
esac
printf 'Signer #1 certificate SHA-256 digest: '
printf '%064s
' '' | tr ' ' "$char"
MOCK
chmod +x "$work/tools/aapt2" "$work/tools/apksigner"
export JAVA_HOME="$work" ANDROID_HOME="$work" ANDROID_BUILD_TOOLS="$work/tools"
export MAZETTO_MOBILE_KEYSTORE="$work/test-key" MAZETTO_MOBILE_KEY_ALIAS=test MAZETTO_APK_STOREPASS=test
reject() {
  local expected="$1"; shift
  if env "$@" bash "$root/build-mobile.sh" "$work/out.apk" "$work/previous.apk" "$work/original.apk" > "$work/log" 2>&1; then
    echo "Expected the release guard to reject the input." >&2
    exit 1
  fi
  grep -Fq "$expected" "$work/log"
  test ! -e "$work/out.apk"
}
reject 'Previous Mobile 1.0.1 identity did not match.' TEST_PACKAGE=uz.mazettofood.staff.preview
reject 'Mobile 1.0.0 and 1.0.1 must have the same single verified signer.' TEST_SIGNER=b
printf 'Staff Mobile predecessor lineage guards passed.
'
