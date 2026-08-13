# WGTools

Open-source browser management panel for a WireGuard server on Debian.

WGTools provides a web UI for server provisioning, peer management, routing, firewall/NAT, monitoring, backups and an optional Telegram bot. The complete source code is published in this repository so administrators can review exactly what is installed and what privileged operations are performed.

> **Security note:** WGTools runs as `root` because it manages WireGuard, Linux routing and firewall state. The built-in web server uses HTTP by default. Keep it on a trusted LAN/VPN or place it behind an HTTPS reverse proxy. Do not expose port `8341` directly to the public Internet.

[Русская версия README](README.ru.md)

## Screenshots

### Dashboard

![WGTools dashboard](docs/screenshots/dashboard-v0163.png)

### Server routing and firewall

![WGTools routing and firewall](docs/screenshots/server-v0163.png)

### Clients

![WGTools clients](docs/screenshots/clients-v0163.png)

### Client access policy

![WGTools client access policy](docs/screenshots/client-policy-v0163.png)

> Screenshots use documentation/example data; private infrastructure details are not published.

## Features

- Dashboard with WireGuard state, peer handshakes, traffic and server CPU/RAM/network metrics.
- Start, restart and stop controls for the managed WireGuard interface.
- Clean-Debian provisioning flow:
  - detect whether WireGuard is installed;
  - install WireGuard from the UI;
  - create the initial server configuration.
- Visual server configuration for:
  - VPN pool and server address;
  - listen port;
  - uplink interface and gateway;
  - IPv4 forwarding;
  - NAT/MASQUERADE;
  - policy-routing table;
  - custom routes;
  - firewall access rules.
- Client management:
  - normal peers and site-to-site peers;
  - automatic free VPN address suggestion;
  - Full Tunnel, Full Tunnel except local networks, VPN + local network, VPN-only and custom routes;
  - per-client IP/CIDR exceptions inside otherwise blocked local/Site-to-site networks;
  - route presets with a clear reference view of local/Site-to-site networks;
  - generated `.conf` and QR code for WGTools-created clients;
  - live WireGuard apply without restarting the interface for normal peer operations.
- Site-to-site route management with automatic cleanup when a peer is changed or removed.
- English and Russian server-rendered UI.
- Local user authentication stored in SQLite.
- Raw `/etc/wireguard/wg0.conf` editor for advanced administrators with backup/rollback protection.
- Automatic `wg0.conf` history.
- Portable full `.wgtbackup` migration backup and restore.
- Optional Telegram Bot for status, peer creation/removal and WireGuard start/restart/stop.
- Built-in user help.
- Opt-in update checker and one-click updater using official GitHub Releases, with pre-update backup and automatic application rollback.

## Supported platform

WGTools is developed for **Debian** and uses `apt`, `systemd`, `iproute2`, `iptables` and `wg-quick`.

The project has been tested on Debian-based WireGuard servers. Other distributions are not currently supported by the installer.

## Quick install

The shortest installation path is:

```bash
curl -fsSL https://raw.githubusercontent.com/KindMich/WGTools/main/install.sh | sudo bash
```

The bootstrap script first resolves the **latest stable published GitHub Release**, downloads that exact public source tree and runs [`scripts/install.sh`](scripts/install.sh). It never silently installs an unpublished `main` snapshot. At the end it prints the detected local URL, for example:

```text
WGTools v0.14.0 is installed.
Open: http://192.168.50.10:8341
```

Then open the address in a browser and create the first WGTools account.

**WireGuard is intentionally not installed silently by the bootstrap installer.** On a clean VM, open **Server → Install WireGuard** and continue with the first-server wizard.

### Want to inspect everything before installation?

Good idea. Clone the repository first:

```bash
git clone https://github.com/KindMich/WGTools.git
cd WGTools
```

Review the files, especially:

```bash
less install.sh
less scripts/install.sh
less scripts/wgtools-helper
cat systemd/wgtools.service
cat systemd/wgtools-telegram.service
```

Then install:

```bash
sudo ./scripts/install.sh
```

You can also pin a public release tag before installing:

```bash
git checkout v0.14.0
sudo ./scripts/install.sh
```

## What gets installed

| Path | Purpose |
|---|---|
| `/opt/wgtools` | Application source and Python virtual environment |
| `/var/lib/wgtools` | SQLite database, session secret, managed-client data and backups |
| `/etc/wgtools/wgtools.env` | Runtime environment settings |
| `/usr/local/libexec/wgtools-helper` | Privileged helper used by the web application |
| `/etc/systemd/system/wgtools.service` | Web service |
| `/etc/systemd/system/wgtools-telegram.service` | Optional Telegram service |
| `/etc/wireguard/wg0.conf` | WireGuard configuration when a server is configured |

WGTools does **not** create an additional Linux user. The services run as root because the application needs to manage interfaces, routes, iptables and WireGuard configuration.

## Network and privacy

WGTools has no analytics or application telemetry and does not send your WireGuard configuration, peers, keys, usernames or usage statistics to the project maintainer.

Runtime outbound connections are limited to functionality you explicitly use:

- **Telegram Bot:** contacts `api.telegram.org` only when Telegram integration is configured and enabled.
- **Package installation:** Debian `apt` contacts the package repositories configured on your server.
- **Bootstrap installation:** the public `install.sh` downloads WGTools source from GitHub.
- **Update check/update:** only when an administrator clicks the update controls, WGTools reads the latest published Release metadata from `api.github.com` and downloads the selected official source archive from GitHub.

See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md) for details.

## Updates

Open **Settings → About** and click **Check for updates**. WGTools checks the latest stable published GitHub Release; it does not update automatically or silently.

When **Update WGTools** is confirmed, WGTools:

1. creates a full `.wgtbackup` safety copy;
2. creates a rollback archive of the currently installed application and systemd/helper files;
3. downloads the source archive for the selected official GitHub Release;
4. validates its version, required files and basic syntax;
5. runs the normal WGTools installer in a separate transient systemd job;
6. restarts the web service;
7. automatically restores the previous application if installation fails.

The update UI may be briefly unavailable while the web service restarts. WireGuard configuration/state is backed up separately and is not silently replaced by the updater.

## Authentication

On first launch WGTools asks you to create the initial application user. Passwords are stored as PBKDF2-SHA256 hashes with per-user salts in:

```text
/var/lib/wgtools/wgtools.db
```

Session signing uses a random root-only key in:

```text
/var/lib/wgtools/session.key
```

All WGTools users currently have the same privileges.

## Backups and migration

WGTools creates configuration backups before destructive configuration operations.

The **full migration backup** (`.wgtbackup`) is intended for moving WGTools to another machine. It can contain:

- the WireGuard server private key;
- managed client private keys;
- WGTools user password hashes;
- Telegram Bot token;
- application settings.

Treat a `.wgtbackup` file like a password or SSH private key. Never attach one to a public GitHub issue.

## Telegram Bot

Telegram integration is optional and uses the official Telegram Bot API with long polling.

No API ID, API Hash, webhook or inbound Telegram HTTP port is required. Configure a BotFather token and an allow-list of numeric Telegram user IDs under **Settings → Telegram Bot**.

The bot accepts administrative commands only in authorized private chats.

## Uninstall

The installed copy contains the uninstaller:

```bash
sudo /opt/wgtools/scripts/uninstall.sh
```

By design it preserves `/var/lib/wgtools`, so backups, users and other WGTools state are not destroyed accidentally.

If you intentionally want to remove the preserved data too, inspect it first and then remove it manually:

```bash
sudo rm -rf /var/lib/wgtools
```

WGTools does **not** automatically remove an existing WireGuard server during uninstall. This is intentional: uninstalling the web panel should not unexpectedly drop active VPN tunnels.

If you also want to completely remove the managed `wg0` server and Debian WireGuard packages, review the interface name first and then run:

```bash
sudo systemctl disable --now wg-quick@wg0.service 2>/dev/null || true
sudo ip link delete wg0 2>/dev/null || true
sudo rm -f /etc/wireguard/wg0.conf
sudo rm -f /etc/sysctl.d/99-wgtools-wireguard.conf
sudo apt-get purge -y wireguard wireguard-tools
sudo rmdir /etc/wireguard 2>/dev/null || true
sudo sysctl --system
```

If Debian reports packages that are no longer required, you can review them separately with `sudo apt-get autoremove` before confirming their removal.

If your installation uses an interface other than `wg0`, replace `wg0` in the commands above. Stopping WireGuard before deleting its configuration allows `wg-quick` to execute the configured `PostDown` cleanup rules.

## Services and logs

```bash
systemctl status wgtools --no-pager
systemctl status wgtools-telegram --no-pager
journalctl -u wgtools -f
journalctl -u wgtools-telegram -f
```

## Source layout

```text
WGTools/
├── app/                     # FastAPI application, templates, static files and locales
├── scripts/
│   ├── install.sh           # Local/full installer
│   ├── uninstall.sh         # WGTools uninstaller
│   └── wgtools-helper       # Privileged system/WireGuard helper
├── systemd/                 # systemd units
├── docs/                    # Architecture, maintainer docs and public screenshots
├── install.sh               # Small GitHub bootstrap installer
├── requirements.txt
├── VERSION
├── CHANGELOG.md
├── SECURITY.md
├── PRIVACY.md
└── LICENSE
```

For a deeper description of privilege boundaries and data flow, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Example topology used in documentation

All examples in WGTools documentation are fictional. A typical example is:

```text
VPN network:       10.77.0.0/24
WGTools server:    10.77.0.1/24
Local LAN:         192.168.50.0/24
Gateway:           192.168.50.1
Site-to-site LAN:  192.168.60.0/24
Public endpoint:   vpn.example.com
```

These values are examples only and are not embedded infrastructure requirements.

## Contributing

Bug reports and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting changes.

If reporting a security issue, follow [SECURITY.md](SECURITY.md) instead of publishing secrets in a normal issue.

## License

WGTools is released under the [MIT License](LICENSE).
