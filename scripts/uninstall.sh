#!/usr/bin/env bash
set -euo pipefail
if [[ ${EUID} -ne 0 ]]; then echo "Run as root" >&2; exit 1; fi
systemctl disable --now wgtools-telegram.service 2>/dev/null || true
systemctl disable --now wgtools.service 2>/dev/null || true
rm -f /etc/systemd/system/wgtools.service /etc/systemd/system/wgtools-telegram.service /etc/sudoers.d/wgtools /usr/local/libexec/wgtools-helper
rm -rf /opt/wgtools /etc/wgtools
systemctl daemon-reload
printf 'WGTools removed. /var/lib/wgtools was preserved.\n'
