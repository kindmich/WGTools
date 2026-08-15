#!/usr/bin/env bash
set -euo pipefail
if [[ ${EUID} -ne 0 ]]; then echo "Run as root" >&2; exit 1; fi
systemctl disable --now wgtools-expiry.timer 2>/dev/null || true
systemctl disable --now wgtools-expiry.service 2>/dev/null || true
systemctl disable --now wgtools-telegram.service 2>/dev/null || true
systemctl disable --now wgtools.service 2>/dev/null || true
rm -f /etc/systemd/system/wgtools.service /etc/systemd/system/wgtools-telegram.service /etc/systemd/system/wgtools-expiry.service /etc/systemd/system/wgtools-expiry.timer /etc/sudoers.d/wgtools /usr/local/libexec/wgtools-helper
rm -rf /opt/wgtools /etc/wgtools
systemctl daemon-reload
cat <<'EOF'
WGTools removed.

Preserved intentionally:
  /var/lib/wgtools    WGTools users, settings, keys/metadata and backups
  /etc/wireguard     WireGuard configuration
  WireGuard packages and the wg-quick service

To remove the preserved WGTools data after reviewing it:
  sudo rm -rf /var/lib/wgtools

WireGuard is NOT removed automatically. If you intentionally want to remove
the managed wg0 server and Debian WireGuard packages too, stop WireGuard first:
  sudo systemctl disable --now wg-quick@wg0.service 2>/dev/null || true
  sudo ip link delete wg0 2>/dev/null || true
  sudo rm -f /etc/wireguard/wg0.conf
  sudo rm -f /etc/sysctl.d/99-wgtools-wireguard.conf
  sudo apt-get purge -y wireguard wireguard-tools
  sudo rmdir /etc/wireguard 2>/dev/null || true
  sudo sysctl --system

Optional: review packages that Debian now considers unused before removing them:
  sudo apt-get autoremove

Review the interface name before running those WireGuard removal commands if
your installation does not use wg0.
EOF
