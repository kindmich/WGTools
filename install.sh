#!/usr/bin/env bash
set -euo pipefail

# Small public bootstrap installer.
# It downloads a clean WGTools source snapshot and then runs scripts/install.sh.
# For maximum transparency, inspect this file and scripts/install.sh before use.

REPO="KindMich/WGTools"
DEFAULT_REF="v0.13.2"
REF="${WGTOOLS_REF:-$DEFAULT_REF}"
TMP_DIR=""

cleanup() {
  [[ -n "${TMP_DIR:-}" && -d "$TMP_DIR" ]] && rm -rf "$TMP_DIR"
}
trap cleanup EXIT

if [[ ${EUID} -ne 0 ]]; then
  echo "Run as root, for example:" >&2
  echo "  curl -fsSL https://raw.githubusercontent.com/${REPO}/main/install.sh | sudo bash" >&2
  exit 1
fi

for cmd in curl tar; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Required command not found: $cmd" >&2
    exit 1
  fi
done

TMP_DIR="$(mktemp -d /tmp/wgtools-bootstrap.XXXXXX)"
ARCHIVE="$TMP_DIR/wgtools.tar.gz"

archive_url() {
  local ref="$1"
  if [[ "$ref" == "main" || "$ref" == "master" ]]; then
    printf 'https://github.com/%s/archive/refs/heads/%s.tar.gz' "$REPO" "$ref"
  else
    printf 'https://github.com/%s/archive/refs/tags/%s.tar.gz' "$REPO" "$ref"
  fi
}

URL="$(archive_url "$REF")"
echo "Downloading WGTools source: $REF"
if ! curl -fL --retry 3 --connect-timeout 15 "$URL" -o "$ARCHIVE"; then
  if [[ -z "${WGTOOLS_REF:-}" && "$REF" != "main" ]]; then
    echo "Release tag $REF is not available yet; falling back to main." >&2
    REF="main"
    URL="$(archive_url "$REF")"
    curl -fL --retry 3 --connect-timeout 15 "$URL" -o "$ARCHIVE"
  else
    echo "Unable to download WGTools source from GitHub." >&2
    exit 1
  fi
fi

tar -xzf "$ARCHIVE" -C "$TMP_DIR"
SOURCE_DIR="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d -name 'WGTools-*' | head -n1)"
if [[ -z "$SOURCE_DIR" || ! -x "$SOURCE_DIR/scripts/install.sh" ]]; then
  echo "Downloaded archive does not contain a valid WGTools source tree." >&2
  exit 1
fi

printf '\nSource: https://github.com/%s/tree/%s\n\n' "$REPO" "$REF"
exec "$SOURCE_DIR/scripts/install.sh"
