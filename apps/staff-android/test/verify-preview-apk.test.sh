#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cat > "$work/aapt" <<'TOOL'
#!/usr/bin/env bash
printf "package: name='%s' versionCode='%s' versionName='fixture'\n" "$MOCK_PACKAGE" "$MOCK_CODE"
TOOL
cat > "$work/apksigner" <<'TOOL'
#!/usr/bin/env bash
if [[ "$MOCK_VERIFY" == fail ]]; then exit 1; fi
printf 'Signer #1 certificate SHA-256 digest: %s\n' "$MOCK_SIGNER"
if [[ "$MOCK_VERIFY" == multi ]]; then printf 'Signer #2 certificate SHA-256 digest: other\n'; fi
TOOL
chmod +x "$work/aapt" "$work/apksigner"
touch "$work/fixture.apk"
export MOCK_PACKAGE=uz.mazettofood.staff.preview MOCK_CODE=2 MOCK_VERIFY=pass
export MOCK_SIGNER=cb7db73b8d16d0535c38447ced63f2d7f0fc23251763773a19c9bb03b5c14091
verify=(bash "$root/verify-preview-apk.sh" "$work/fixture.apk" "$work")
expect_failure() {
  if "$@" >/dev/null 2>&1; then echo "Unexpected approval from APK guard." >&2; exit 1; fi
}
"${verify[@]}"
MOCK_CODE=1 "${verify[@]}" baseline
expect_failure env MOCK_CODE=1 "${verify[@]}"
expect_failure env MOCK_CODE=2 "${verify[@]}" baseline
expect_failure env MOCK_PACKAGE=uz.mazettofood.staff.nativeapp "${verify[@]}"
expect_failure env MOCK_SIGNER=unapproved "${verify[@]}"
expect_failure env MOCK_VERIFY=multi "${verify[@]}"
expect_failure env MOCK_VERIFY=fail "${verify[@]}"
echo "APK guard: upgrade/baseline, version, package, certificate, multi-signer and bad signature checks passed."
