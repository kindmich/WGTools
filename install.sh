#!/usr/bin/env bash
set -euo pipefail

# Small public bootstrap installer.
# By default it resolves the latest stable GitHub Release, downloads that exact
# public source snapshot, and then runs scripts/install.sh.
# For maximum transparency, inspect this file and scripts/install.sh before use.

REPO="KindMich/WGTools"
REF="${WGTOOLS_REF:-}"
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

if [[ -z "$REF" ]]; then
  echo "Resolving the latest stable WGTools release..."
  LATEST_URL="$(curl -fsSL --retry 3 --connect-timeout 15 -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")"
  REF="${LATEST_URL##*/}"
  if [[ ! "$REF" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "Could not resolve a stable WGTools release tag from GitHub." >&2
    echo "For intentional development testing you can set WGTOOLS_REF=main." >&2
    exit 1
  fi
fi

if [[ "$REF" != "main" && "$REF" != "master" && ! "$REF" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Invalid WGTOOLS_REF: $REF" >&2
  exit 1
fi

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
  echo "Unable to download WGTools source ref: $REF" >&2
  exit 1
fi

tar -xzf "$ARCHIVE" -C "$TMP_DIR"
SOURCE_DIR="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d -name 'WGTools-*' | head -n1)"
if [[ -z "$SOURCE_DIR" || ! -x "$SOURCE_DIR/scripts/install.sh" ]]; then
  echo "Downloaded archive does not contain a valid WGTools source tree." >&2
  exit 1
fi

printf '\nSource: https://github.com/%s/tree/%s\n\n' "$REPO" "$REF"
exec "$SOURCE_DIR/scripts/install.sh"
