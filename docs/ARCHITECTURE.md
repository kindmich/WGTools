# WGTools Architecture

## Components

### Web application

`app/main.py` runs a FastAPI application under Uvicorn. It provides:

- server-rendered HTML pages;
- authenticated JSON API endpoints;
- local user/session handling;
- orchestration of privileged operations through the helper.

### Privileged helper

`scripts/wgtools-helper` contains the privileged operating-system integration.

It reads and changes WireGuard state, routes, firewall/NAT, backups and server provisioning. Keeping this code in a separate readable file makes privileged behavior easier to audit.

### Telegram service

`app/telegram_bot.py` runs as a separate systemd service. It reads Telegram configuration from the same local WGTools state and uses the Telegram Bot API only when enabled.

### Update job

Update checks are initiated manually from **Settings → About**. The helper reads the latest stable GitHub Release metadata without authentication. If the administrator confirms an update, WGTools schedules a one-shot transient systemd job outside the web-service cgroup so the updater can safely replace and restart the web application that launched it.

Before replacement, the updater creates a full state backup and a separate rollback archive containing the current `/opt/wgtools` application, helper, environment file and systemd units. The downloaded release source is validated before the normal installer runs. On installation failure the previous application is restored automatically.

### Storage

- `/var/lib/wgtools/wgtools.db` — users, preferences, Telegram settings and WGTools-managed metadata.
- `/var/lib/wgtools/session.key` — session-signing secret.
- `/var/lib/wgtools/backups/` — automatic WireGuard configuration backups.
- `/var/lib/wgtools/migration-backups/` — pre-restore safety backups.
- `/var/lib/wgtools/update-backups/` — pre-update state backups and application rollback archives (last few copies retained).
- `/var/lib/wgtools/update-status.json` — local progress/result of the latest update job.
- `/etc/wireguard/wg0.conf` — the actual WireGuard configuration.

## Configuration ownership

WGTools distinguishes between:

- **server-owned rules** — generated from the main Server settings;
- **site-to-site routes** — owned by a specific peer and edited through Clients;
- **WGTools-generated client policy** — for modes such as Full Tunnel except local networks;
- **custom user rules** — explicitly created in the Server firewall/routes UI;
- **advanced/raw configuration** — preserved for direct `wg0.conf` editing.

This ownership model prevents a row from being edited in one screen while a different screen silently believes it owns the same configuration.

## Apply strategy

Peer-only operations can use live WireGuard synchronization where possible.

Changes involving interface addresses, routing, PostUp/PostDown or other `wg-quick` behavior can require a WireGuard restart. WGTools creates backups before risky operations and attempts rollback when apply fails.

## Trust boundary

The browser is not trusted with filesystem/root access. Requests are authenticated by the web application, which then invokes a constrained helper action. The helper validates action arguments before running system changes.

Because the services currently run as root, a vulnerability in the application can have high impact. Deploy WGTools only on trusted management networks and keep dependencies and WGTools updated.
