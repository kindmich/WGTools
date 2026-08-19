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

### Debian / Ubuntu package repositories

When an administrator installs packages from the UI or runs the installer, `apt` contacts the Debian/Ubuntu repositories configured on the host.

### GitHub installation and updates

The public top-level `install.sh` downloads the WGTools source archive from this GitHub repository.

The running application periodically reads the latest stable published Release metadata from `api.github.com`; the result is cached for six hours so the check is not performed on every page load. An administrator can also request an immediate check. WGTools downloads a release source archive only after an authenticated administrator explicitly confirms **Update WGTools**. There is no silent auto-update.

## Local browser data

The browser may store UI preferences and previously entered endpoint/domain values to make repeated client creation easier. These remain in the browser profile.

## Local server data

Persistent application state is stored under `/var/lib/wgtools` and `/etc/wgtools`. This includes WGTools-managed client metadata, client-group policy/default definitions, a rolling 24-hour CPU, memory and network-rate history used only for the local Dashboard graphs, and the local Audit journal. Audit records can contain the WGTools username, Telegram `@username` and numeric Telegram user ID for state-changing bot actions, and WireGuard client endpoint IP addresses for connection-history events. Audit events are retained for 30 days with a 10,000-row safety cap. Secret-bearing fields and key/token-like values are redacted or intentionally excluded. WireGuard configuration remains under `/etc/wireguard`.

See [README.md](README.md) for the file layout.
