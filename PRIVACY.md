# Privacy and Data Flow

WGTools is designed as a self-hosted administration tool.

## No application telemetry

WGTools does not include analytics, advertising SDKs or background telemetry to the project maintainer.

The application does not intentionally upload your:

- WireGuard server private key;
- client private keys;
- peer list;
- local network topology;
- WGTools usernames/password hashes;
- traffic counters;
- configuration backups.

## External network connections

### Telegram

If and only if Telegram Bot integration is configured and enabled, WGTools connects to:

```text
https://api.telegram.org
```

The bot uses long polling and sends the messages/files necessary for the actions requested by authorized Telegram users.

### Debian package repositories

When an administrator installs packages from the UI or runs the installer, `apt` contacts the Debian repositories configured on the host.

### GitHub bootstrap installer

The public top-level `install.sh` downloads the WGTools source archive from this GitHub repository.

The current runtime application does not otherwise require GitHub access.

## Local browser data

The browser may store UI preferences and previously entered endpoint/domain values to make repeated client creation easier. These remain in the browser profile.

## Local server data

Persistent application state is stored under `/var/lib/wgtools` and `/etc/wgtools`. WireGuard configuration remains under `/etc/wireguard`.

See [README.md](README.md) for the file layout.
