# Security Policy

WGTools is a privileged network-management application. Please read this document before deploying it outside a trusted network.

## Privilege model

Both `wgtools.service` and `wgtools-telegram.service` run as `root`.

This is intentional in the current architecture because WGTools must be able to:

- read and write `/etc/wireguard/*.conf`;
- run `wg`, `wg-quick`, `ip`, `sysctl` and `iptables`;
- install WireGuard packages when the administrator explicitly requests it;
- start, stop and restart the WireGuard systemd unit;
- create protected backups and perform rollback;
- stage an explicitly requested WGTools update from an official GitHub Release.

The privileged implementation is visible in [`scripts/wgtools-helper`](scripts/wgtools-helper) and the systemd units under [`systemd/`](systemd/).

## Web exposure

The bundled service listens on `0.0.0.0:8341` and serves HTTP by default.

Recommended deployments:

1. trusted LAN only;
2. reachable only over a VPN/management network; or
3. behind an authenticated HTTPS reverse proxy.

Do **not** port-forward `8341` directly to the public Internet.

## Authentication

WGTools application accounts are stored in `/var/lib/wgtools/wgtools.db`.

Passwords are not stored in plaintext. They use PBKDF2-HMAC-SHA256 with a per-user random salt. Session signing uses `/var/lib/wgtools/session.key` with root-only file permissions.

All WGTools users currently have the same administrative permissions.

## Sensitive files

Treat the following as secrets:

- `/etc/wireguard/wg0.conf`;
- `/var/lib/wgtools/wgtools.db`;
- `/var/lib/wgtools/session.key`;
- managed-client private-key data under `/var/lib/wgtools`;
- `.wgtbackup` migration archives;
- Telegram Bot tokens.

Never attach these files to a public issue without removing all secrets.

## Backups, rollback and updates

WGTools creates backups before configuration operations that can disrupt WireGuard. Raw configuration apply and migration restore include validation and rollback paths.

Release discovery may run periodically in the background, but the built-in updater itself is opt-in. Before installing a newer stable GitHub Release it creates both a full state backup and an application rollback archive, validates the downloaded source tree, then runs the normal installer in a separate transient systemd job. If installation fails, WGTools attempts to restore the previous application automatically.

A backup or automatic rollback is not a substitute for an independent server/VM backup.

## Reporting a vulnerability

Please avoid publishing credentials, private keys, `.wgtbackup` archives or working exploit details in a public issue.

Until a dedicated private security-reporting channel is configured, open a public issue containing only a minimal non-sensitive description and request a private contact path. Do not include secrets or production configuration.
