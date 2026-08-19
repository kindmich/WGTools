# WGTools

WGTools is an open-source browser management panel for WireGuard servers on **Debian and Ubuntu**.

It combines WireGuard provisioning, multi-interface management, clients and site-to-site peers, routing/firewall policy, VPS Relay, monitoring, backups, scheduled access, Telegram administration and safe application updates in one self-hosted UI.

> **Security note:** WGTools performs privileged network administration and its services run as `root`. The bundled web service uses HTTP on port `8341` by default. Keep it on a trusted LAN/VPN or place it behind an HTTPS reverse proxy. Do not expose `8341` directly to the public Internet.

[Русская версия README](README.ru.md)

## Supported systems

WGTools supports **Debian and Ubuntu** hosts using `apt` and `systemd`.

The installer and VPS Relay preflight expect the normal Debian/Ubuntu networking toolchain (`iproute2`, `iptables`, `wg`/`wg-quick`, Python 3 and systemd). WireGuard itself can be installed from the WGTools Server page on a clean host.

## Screenshots

<details>
<summary><strong>Show WGTools screenshots</strong></summary>

<br>

### First user

![WGTools first-user setup](docs/screenshots/first-user.png)

### Dashboard and interface selector

![WGTools dashboard](docs/screenshots/dashboard.png)

### Server and multiple WireGuard interfaces

![WGTools server management](docs/screenshots/server.png)

### Clients

![WGTools clients](docs/screenshots/clients.png)

### Create client

![WGTools create client](docs/screenshots/create-client.png)

### Settings, backups and restore

![WGTools settings and backups](docs/screenshots/settings-backup.png)

</details>

> Screenshots contain only test/example data. Never publish screenshots containing private keys, real client configuration QR codes or `.wgtbackup` contents.

## Highlights

### WireGuard server and interfaces

- Install WireGuard from the UI on a clean Debian/Ubuntu host.
- Create the first server (`wg0`) with an optional friendly **Display name**.
- Default first VPN pool: `10.0.0.0/24`, server address `10.0.0.1/24`.
- Add independent `wg1`, `wg2`, … interfaces with automatic suggestions for a non-overlapping pool, free UDP port and policy table. With the default layout, `wg1` is suggested as `10.0.1.0/24`.
- Global top-bar interface selector; Dashboard, Server, Clients and raw config follow the selected interface.
- Start, restart and stop the selected WireGuard interface.
- Internal Relay transport interfaces (`wgrly*`) are intentionally hidden from normal interface management.

### Routing, NAT and firewall

- IPv4 forwarding and NAT/MASQUERADE management.
- Uplink interface, gateway and local-network settings.
- Optional source policy-routing table per WireGuard interface.
- Managed static/site-to-site routes.
- Server access policy with tagged WGTools firewall rules and live reconciliation.
- Raw `/etc/wireguard/<interface>.conf` editor with validation, backup and rollback protection.

### Clients and site-to-site peers

- Normal WireGuard clients and site-to-site peers.
- Automatic free VPN-address suggestion.
- Generated `.conf` files and QR codes for WGTools-managed clients.
- Optional PresharedKey (PSK), including safe PSK rotation.
- PersistentKeepalive and DNS settings.
- Route presets: full tunnel, full tunnel except protected local networks, VPN + local networks, VPN only and custom routes.
- Per-client local-network exceptions and server-side access policy.
- Client groups with reusable policies/defaults and per-client overrides.
- Temporary clients with 1/3/6 hour, 1 day or custom expiration.
- Recurring access schedules by weekday and time, including overnight windows such as `22:00–06:00`.
- Live peer create/edit/delete via `wg syncconf` without restarting the whole interface during normal peer operations.

### VPS Relay

WGTools can use a public Debian/Ubuntu VPS as a WireGuard UDP Relay when the real WGTools server is behind NAT or otherwise hard to reach directly.

```text
WireGuard client
      │ encrypted client WireGuard packets
      ▼
Public VPS Relay Agent
      │ protected Home ↔ VPS transport
      ▼
WGTools / real WireGuard server
      ├── local networks
      └── Internet (when the client policy allows it)
```

The Relay is a transport layer: it does **not** terminate the client's WireGuard session and does not become a separate Internet-exit VPN server. The real WireGuard server remains the WGTools host.

Relay features:

- SSH preflight before installation: OS, privileges, tools and UDP-port checks.
- Password and pasted SSH private key are used only for the current operation and are not stored by WGTools.
- One Relay Agent can keep multiple isolated tenants for different WGTools controllers.
- One WGTools installation can register multiple VPS Relay endpoints and assign clients to a selected Relay.
- Existing Relay Agent installations are reused instead of overwritten; free tenant UDP ports are selected automatically.
- Protected management/transport tunnel with health information.
- **Remove VPS** detaches the Relay from the local WGTools installation but intentionally leaves the remote tenant intact for disaster recovery.
- Adding the same VPS again can reconnect the existing tenant instead of creating another one.
- Migration restore can rebuild the home side of a preserved Relay from the restored WGTools state.

### Dashboard and monitoring

- WireGuard state, selected-interface address/port, peer counts, handshakes and RX/TX.
- CPU, memory and network-rate metrics.
- Rolling 24-hour graphs with minimum/average/maximum summaries.
- Search/filtering for peer lists.

### Authentication and Telegram

- First-run admin creation and local WGTools user management.
- Passwords stored as salted PBKDF2-HMAC-SHA256 hashes.
- Optional Telegram Bot with an allow-list of numeric Telegram user IDs.
- Telegram status, interface selection, client creation/removal, config/QR re-issue and WireGuard service controls.

### Audit

- **Settings → Audit** opens a searchable audit journal with timestamp, actor, action, object and result.
- Web changes record the local WGTools username. Telegram state-changing actions record `@username` when available and always include the numeric Telegram user ID.
- Telegram client create/delete and WireGuard Start/Stop/Restart actions are audited; meaningful failures and denied mutating attempts are recorded without logging menu navigation or read-only status views.
- WireGuard client connection history records client name, time and endpoint IP when a client connects after a meaningful offline gap or its endpoint IP changes.
- Audit retention is 30 days with a 10,000-row safety cap.
- Passwords, WireGuard private keys, PSKs, Telegram Bot tokens, Relay `control_token`, SSH credentials, full client configs and QR contents are redacted or never written.

### Backups and disaster recovery

WGTools has two backup layers:

1. **Automatic configuration history** before configuration-changing operations.
2. **Portable `.wgtbackup` migration/disaster-recovery archive**.

A full `.wgtbackup` can include:

- all detected WireGuard interface configs and their running/stopped state;
- WGTools SQLite database with users, preferences and VPS Relay records;
- managed client metadata, client private keys and PSKs;
- client groups, schedules/expiration state and interface display-name metadata;
- Telegram configuration/token when configured;
- forwarding sysctl state;
- Relay controller/tenant identity, management token and home transport key needed to reconnect a preserved remote Relay tenant.

The remote VPS filesystem itself is not copied into `.wgtbackup`; for transparent Relay disaster recovery, the Relay Agent/tenant must still exist on that VPS.

> `.wgtbackup` files contain secrets. Protect them like passwords or private SSH keys and never attach one to a public issue.

### Updates

WGTools periodically checks the latest **stable GitHub Release** metadata in the background (cached for six hours). If a newer version exists, a prominent sidebar notice appears; clicking it opens **Settings → About**.

Installation of an update is always **opt-in**. WGTools never silently upgrades itself. When an administrator confirms an update, WGTools:

1. creates a full `.wgtbackup`;
2. creates a separate rollback archive of the current application/systemd/helper files;
3. downloads the selected official GitHub Release source archive;
4. validates the release version, required files and basic syntax;
5. runs the normal installer in a separate transient systemd job;
6. restarts the web service;
7. restores the previous application automatically if installation fails.

## Quick install

```bash
curl -fsSL https://raw.githubusercontent.com/KindMich/WGTools/main/install.sh | sudo bash
```

The bootstrap installer resolves the latest stable published GitHub Release, downloads that exact source tree and runs [`scripts/install.sh`](scripts/install.sh). It does not silently install an unpublished `main` snapshot.

Open the printed URL (normally `http://SERVER-IP:8341`) and create the first WGTools account.

WireGuard is intentionally not installed silently by the bootstrap installer. On a clean server, use **Server → Install WireGuard**.

### Inspect before installing

```bash
git clone https://github.com/KindMich/WGTools.git
cd WGTools
less install.sh
less scripts/install.sh
less scripts/wgtools-helper
sudo ./scripts/install.sh
```

To install a specific public release:

```bash
git checkout v0.20.2
sudo ./scripts/install.sh
```

## Installed paths

| Path | Purpose |
|---|---|
| `/opt/wgtools` | Application source and Python virtual environment |
| `/var/lib/wgtools` | SQLite database, session secret, managed client state, backups and Relay home-side metadata |
| `/etc/wgtools/wgtools.env` | Runtime environment settings |
| `/usr/local/libexec/wgtools-helper` | Privileged helper used by the web application |
| `/etc/systemd/system/wgtools*.service` | WGTools web/Telegram/expiry services |
| `/etc/wireguard/*.conf` | User-managed WireGuard interface configurations |
| `/var/lib/wgtools-relay` | VPS Relay Agent state when this host is used as a Relay VPS |
| `/opt/wgtools-relay` | VPS Relay Agent code when this host is used as a Relay VPS |

WGTools does not create an additional Linux user. The services run as root because they manage WireGuard, routes, firewall state and protected configuration files.

## Network and privacy

WGTools has no analytics, advertising or application telemetry to the project maintainer. It does not upload your WireGuard keys, peer list, local topology, users or traffic counters.

Expected outbound connections are limited to enabled features:

- **GitHub:** bootstrap install; periodic stable-release metadata checks; explicitly confirmed application updates.
- **Telegram:** only when Telegram Bot integration is enabled.
- **APT repositories:** package installation on Debian/Ubuntu.

See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## Uninstall and complete cleanup

### 1. Safe WGTools-only uninstall

This command stays intentionally simple and visible. It removes the web application/services but preserves WireGuard and `/var/lib/wgtools` so the server configuration and WGTools state can be reused:

```bash
sudo /opt/wgtools/scripts/uninstall.sh
```

<details>
<summary><strong>2. Full purge of a dedicated WGTools + WireGuard host</strong></summary>

> **Destructive.** Use only on a host dedicated to WGTools. This removes WGTools, its services/state/backups, all WireGuard interfaces/configs on the host, WGTools Relay-home transports, WireGuard packages and related WGTools files.

```bash
sudo bash <<'EOF'
set -e

systemctl disable --now wgtools-expiry.timer 2>/dev/null || true
systemctl disable --now wgtools-expiry.service 2>/dev/null || true
systemctl disable --now wgtools-telegram.service 2>/dev/null || true
systemctl disable --now wgtools.service 2>/dev/null || true

for service in /etc/systemd/system/wgtools-relay-home-*.service; do
  [ -e "$service" ] || continue
  systemctl disable --now "$(basename "$service")" 2>/dev/null || true
  rm -f "$service"
done

for conf in /etc/wireguard/*.conf; do
  [ -e "$conf" ] || continue
  iface="$(basename "$conf" .conf)"
  systemctl disable --now "wg-quick@${iface}.service" 2>/dev/null || true
  wg-quick down "$iface" 2>/dev/null || true
done

for unit in $(systemctl list-unit-files --no-legend 'wg-quick@*.service' 2>/dev/null | awk '{print $1}'); do
  systemctl disable --now "$unit" 2>/dev/null || true
done

if command -v wg >/dev/null 2>&1; then
  for iface in $(wg show interfaces 2>/dev/null || true); do
    ip link delete "$iface" 2>/dev/null || true
  done
fi

rm -f /etc/systemd/system/wgtools.service \
      /etc/systemd/system/wgtools-telegram.service \
      /etc/systemd/system/wgtools-expiry.service \
      /etc/systemd/system/wgtools-expiry.timer \
      /etc/sudoers.d/wgtools \
      /usr/local/libexec/wgtools-helper
rm -rf /opt/wgtools /etc/wgtools /var/lib/wgtools
rm -rf /etc/wireguard
rm -f /etc/sysctl.d/99-wgtools-wireguard.conf

apt-get purge -y wireguard wireguard-tools || true
apt-get autoremove -y --purge || true
systemctl daemon-reload
systemctl reset-failed
sysctl --system >/dev/null 2>&1 || true
EOF
```

</details>

<details>
<summary><strong>3. Full purge of a dedicated VPS Relay host</strong></summary>

> **Destructive for every WGTools controller using this VPS.** This removes the Relay Agent, all saved tenants/transports, Relay state, all WireGuard interfaces/configs on the dedicated VPS and WireGuard packages.

```bash
sudo bash <<'EOF'
set -e

for service in /etc/systemd/system/wgtools-relay-transport-*.service; do
  [ -e "$service" ] || continue
  systemctl disable --now "$(basename "$service")" 2>/dev/null || true
  rm -f "$service"
done

systemctl disable --now wgtools-relay-agent.service 2>/dev/null || true
rm -f /etc/systemd/system/wgtools-relay-agent.service

if command -v wg >/dev/null 2>&1; then
  for iface in $(wg show interfaces 2>/dev/null || true); do
    ip link delete "$iface" 2>/dev/null || true
  done
fi

rm -rf /opt/wgtools-relay /var/lib/wgtools-relay
rm -rf /etc/wireguard
apt-get purge -y wireguard wireguard-tools || true
apt-get autoremove -y --purge || true
systemctl daemon-reload
systemctl reset-failed
EOF
```

</details>

## Security

WGTools is a privileged administration application. Before exposing it outside a trusted network, read [SECURITY.md](SECURITY.md).

For security reports, do not publish private keys, `.wgtbackup` archives, passwords, bot tokens or production configuration in a public issue.

## License

See [LICENSE](LICENSE).
