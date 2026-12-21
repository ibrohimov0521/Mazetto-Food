#!/usr/bin/env bash
set -euo pipefail

apk="$1"
tools="$2"
mode="${3:-upgrade}"
if [[ "$mode" != upgrade && "$mode" != baseline ]]; then
  echo "Expected upgrade or baseline verification mode." >&2
  exit 1
fi
badging="$("$tools/aapt" dump badging "$apk")"
package_line="$(sed -n '/^package: /p' <<< "$badging")"
package_id="$(sed -n "s/^package: name='\([^']*\)'.*/\1/p" <<< "$package_line")"
version_code="$(sed -n "s/.* versionCode='\([0-9]\+\)'.*/\1/p" <<< "$package_line")"
if [[ "$package_id" != uz.mazettofood.staff.preview || ! "$version_code" =~ ^[1-9][0-9]{0,8}$ ]]; then
  echo "Not the approved Mazetto Staff Android package." >&2
  exit 1
fi
if [[ "$mode" == baseline && "$version_code" != 1 ]] ||
   [[ "$mode" == upgrade && "$version_code" -le 1 ]]; then
  echo "Version code does not match an approved baseline or a newer upgrade." >&2
  exit 1
fi

report="$("$tools/apksigner" verify --print-certs "$apk")"
signer="$(sed -n 's/^Signer #[0-9]\+ certificate SHA-256 digest: //p' <<< "$report")"
# Certificate fingerprint of the approved 0.1.0-preview APK in private distribution.
approved_signer=cb7db73b8d16d0535c38447ced63f2d7f0fc23251763773a19c9bb03b5c14091
if [[ "$signer" != "$approved_signer" ]]; then
  echo "Refusing APK with a different signing certificate; it cannot replace the installed preview." >&2
  exit 1
fi
printf 'Verified %s versionCode=%s with the approved signing certificate.\n' "$package_id" "$version_code"
