#!/usr/bin/env bash
set -euo pipefail

APP_DIR=/opt/wgtools
WG_INTERFACE="${WG_INTERFACE:-wg0}"
WEB_PORT="${WGTOOLS_PORT:-8341}"
SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ ${EUID} -ne 0 ]]; then
  echo "Run this installer as root." >&2
  exit 1
fi

if [[ ! "$WG_INTERFACE" =~ ^[A-Za-z0-9_.-]{1,15}$ ]]; then
  echo "Invalid WireGuard interface: $WG_INTERFACE" >&2
  exit 1
fi

echo "[1/8] Installing WGTools runtime packages..."
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y python3 python3-venv python3-pip iproute2 curl openssh-client sshpass

echo "[2/8] Preparing directories..."
install -d -o root -g root -m 0755 /var/lib/wgtools /etc/wgtools /usr/local/libexec
if [[ ! -s /var/lib/wgtools/session.key ]]; then
  python3 - <<'PYSECRET'
from pathlib import Path
import secrets
p=Path('/var/lib/wgtools/session.key')
p.write_text(secrets.token_hex(32), encoding='utf-8')
p.chmod(0o600)
PYSECRET
fi
touch /var/lib/wgtools/wgtools.db
chmod 0600 /var/lib/wgtools/session.key /var/lib/wgtools/wgtools.db

echo "[3/8] Installing application..."
# Stop only the WGTools web service while replacing its files. WireGuard itself is not touched.
if systemctl is-active --quiet wgtools-telegram.service 2>/dev/null; then
  systemctl stop wgtools-telegram.service
fi
if systemctl is-active --quiet wgtools-expiry.timer 2>/dev/null; then
  systemctl stop wgtools-expiry.timer
fi
if systemctl is-active --quiet wgtools.service 2>/dev/null; then
  systemctl stop wgtools.service
fi
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR"
cp -a "$SOURCE_DIR"/. "$APP_DIR"/
rm -rf "$APP_DIR/.git" "$APP_DIR/.github" "$APP_DIR/.venv"
find "$APP_DIR" -type d -name __pycache__ -prune -exec rm -rf {} + 2>/dev/null || true
chown -R root:root "$APP_DIR"

python3 -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/pip" install --upgrade pip >/dev/null
"$APP_DIR/.venv/bin/pip" install -r "$APP_DIR/requirements.txt"

echo "[4/8] Installing root helper..."
install -o root -g root -m 0755 "$APP_DIR/scripts/wgtools-helper" /usr/local/libexec/wgtools-helper

cat > /etc/wgtools/wgtools.env <<ENV
WGTOOLS_INTERFACE=$WG_INTERFACE
WGTOOLS_PORT=$WEB_PORT
WGTOOLS_HELPER=/usr/local/libexec/wgtools-helper
WGTOOLS_REFRESH_SECONDS=5
WGTOOLS_ONLINE_THRESHOLD_SECONDS=180
WGTOOLS_DATABASE=/var/lib/wgtools/wgtools.db
WGTOOLS_SESSION_KEY_FILE=/var/lib/wgtools/session.key
WGTOOLS_SESSION_MAX_AGE_SECONDS=2592000
ENV
chmod 0644 /etc/wgtools/wgtools.env
rm -f /etc/sudoers.d/wgtools

echo "[5/8] Installing systemd services (run as root)..."
cp "$APP_DIR/systemd/wgtools.service" /etc/systemd/system/wgtools.service
cp "$APP_DIR/systemd/wgtools-telegram.service" /etc/systemd/system/wgtools-telegram.service
cp "$APP_DIR/systemd/wgtools-expiry.service" /etc/systemd/system/wgtools-expiry.service
cp "$APP_DIR/systemd/wgtools-expiry.timer" /etc/systemd/system/wgtools-expiry.timer
sed -i "s/--port 8341/--port ${WEB_PORT}/" /etc/systemd/system/wgtools.service
systemctl daemon-reload
systemctl enable wgtools.service >/dev/null
systemctl enable wgtools-telegram.service >/dev/null
systemctl enable wgtools-expiry.timer >/dev/null
systemctl restart wgtools.service
systemctl restart wgtools-expiry.timer

echo "[6/8] Waiting for web service..."
READY=0
for _ in $(seq 1 25); do
  if curl -fsS "http://127.0.0.1:${WEB_PORT}/healthz" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done
if [[ "$READY" -ne 1 ]]; then
  echo "WGTools did not become ready. Recent log:" >&2
  journalctl -u wgtools.service -n 60 --no-pager >&2 || true
  exit 1
fi

echo "[7/8] Starting integrated Telegram bot service..."
systemctl restart wgtools-telegram.service
sleep 1
if ! systemctl is-active --quiet wgtools-telegram.service; then
  echo "WGTools Telegram service did not start. Recent log:" >&2
  journalctl -u wgtools-telegram.service -n 40 --no-pager >&2 || true
  exit 1
fi
echo "Telegram service OK (it stays idle until a BotFather token is enabled in Settings)."

echo "[8/8] Running helper self-test..."
/usr/local/libexec/wgtools-helper snapshot "$WG_INTERFACE" >/tmp/wgtools-selftest.json
python3 - <<'PY'
import json
with open('/tmp/wgtools-selftest.json', encoding='utf-8') as f:
    data=json.load(f)
assert data.get('ok') is True, data
wg=data.get('wireguard', {})
assert isinstance(data.get('route_items', []), list), data
assert isinstance(data.get('firewall_items', []), list), data
assert isinstance(data.get('client_groups', []), list), data
assert isinstance(data.get('metrics', {}), dict) and isinstance(data.get('backups', {}), dict), data
print(f"Helper OK: state={wg.get('state')} interface={data.get('interface')} peers={len(data.get('peers', []))} routes={len(data.get('route_items', []))} firewall={len(data.get('firewall_items', []))} CPU={data.get('metrics', {}).get('cpu', {}).get('percent')}%")
PY
rm -f /tmp/wgtools-selftest.json

# Create and immediately remove a full migration backup as a non-destructive smoke test.
/usr/local/libexec/wgtools-helper migration_backup_create "$WG_INTERFACE" >/tmp/wgtools-migration-selftest.json
python3 - <<'PY'
import json
from pathlib import Path
with open('/tmp/wgtools-migration-selftest.json', encoding='utf-8') as f:
    data=json.load(f)
assert data.get('ok') is True, data
p=Path(data.get('path',''))
assert p.is_file() and p.stat().st_size > 0, data
print(f"Migration backup helper OK: {p.name} ({p.stat().st_size} bytes)")
p.unlink()
PY
rm -f /tmp/wgtools-migration-selftest.json

# Smoke-test the raw configuration helper when a WireGuard config already exists.
# The HTTP API is intentionally protected by authentication from v0.6 onward.
if [[ -f "/etc/wireguard/${WG_INTERFACE}.conf" ]]; then
  /usr/local/libexec/wgtools-helper raw_config_get "$WG_INTERFACE" >/tmp/wgtools-raw-config-selftest.json
  python3 - <<'PY'
import json
with open('/tmp/wgtools-raw-config-selftest.json', encoding='utf-8') as f:
    data=json.load(f)
assert data.get('ok') is True, data
assert isinstance(data.get('content'), str) and '[Interface]' in data.get('content', ''), data
print('Raw config helper OK')
PY
  rm -f /tmp/wgtools-raw-config-selftest.json
fi

echo
echo "WGTools v$(cat "$APP_DIR/VERSION") is installed."
echo "Service account: root (no additional Linux user is created)."
echo "WireGuard is NOT installed by the WGTools deploy script on a clean VM."
echo "If it is missing, install it later from Server -> Install WireGuard."
echo "Open: http://$(hostname -I | awk '{print $1}'):${WEB_PORT}"
echo "Web:      systemctl status wgtools --no-pager"
echo "Telegram: systemctl status wgtools-telegram --no-pager"
echo "Access:   systemctl status wgtools-expiry.timer --no-pager"
echo "Web logs: journalctl -u wgtools -f"
echo "Bot logs: journalctl -u wgtools-telegram -f"
