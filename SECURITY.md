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

WGTools listens on `0.0.0.0:8341` and serves HTTP by default. For an Internet-facing installation, **Settings → HTTPS** can obtain a Let’s Encrypt certificate and switch the bundled Uvicorn service directly to HTTPS on an administrator-selected TCP port (`443` by default), without installing a reverse proxy. Certificate issuance and automatic renewal use the ACME HTTP-01 challenge, so TCP `80` must be reachable from the Internet while validation runs. WGTools checks local listeners on TCP `80` and the selected HTTPS port and will not stop or overwrite an unrelated web server. Built-in HTTPS also requires a user-defined panel access path; requests outside that path return `404`, but this is only a noise-reduction layer and does not replace authentication.

Recommended deployments:

1. trusted LAN only over the default HTTP listener;
2. reachable only over a VPN/management network;
3. built-in HTTPS on a selected TCP port and user-defined panel path; or
4. behind an administrator-managed HTTPS reverse proxy such as Caddy, Nginx/NPM or Traefik.

Do **not** expose the default HTTP listener on `8341` directly to the public Internet. If built-in HTTPS is disabled in favor of a reverse proxy, secure the upstream listener with firewall/network policy appropriate to that deployment.

## Authentication

WGTools application accounts are stored in `/var/lib/wgtools/wgtools.db`.

Passwords are not stored in plaintext. They use PBKDF2-HMAC-SHA256 with a per-user random salt. Password-reset codes are also stored only as salted PBKDF2 hashes, expire after 15 minutes and have request/attempt limits. Optional per-user MFA uses standard TOTP compatible with Google Authenticator and similar apps. TOTP secrets are stored in the root-protected WGTools database; recovery codes are stored only as SHA-256 hashes and are shown in plaintext only when a new set is created. Session signing uses `/var/lib/wgtools/session.key` with root-only file permissions; password changes/reset and MFA enable/disable invalidate older sessions for that user. The root `wgtools` CLI can emergency-disable MFA for a selected account if the authenticator and recovery codes are lost.

All WGTools users currently have the same administrative permissions. Optional account e-mail addresses are used only for password recovery when Mail is enabled. Public reset requests use a generic response so they do not disclose whether an account exists.

## Sensitive files

Treat the following as secrets:

- `/etc/wireguard/wg0.conf`;
- `/var/lib/wgtools/wgtools.db`;
- `/var/lib/wgtools/session.key`;
- managed-client private-key data under `/var/lib/wgtools`;
- `.wgtbackup` migration archives;
- Telegram Bot tokens;
- saved SMTP credentials when Mail is configured;
- `/etc/letsencrypt/live/wgtools/privkey.pem` when built-in HTTPS is configured.

Never attach these files to a public issue without removing all secrets.

## Backups, rollback and updates

WGTools creates backups before configuration operations that can disrupt WireGuard. Raw configuration apply and migration restore include validation and rollback paths.

Release discovery may run periodically in the background, but the built-in updater itself is opt-in. Before installing a newer stable GitHub Release it creates both a full state backup and an application rollback archive, validates the downloaded source tree, then runs the normal installer in a separate transient systemd job. If installation fails, WGTools attempts to restore the previous application automatically.

A backup or automatic rollback is not a substitute for an independent server/VM backup.

## Reporting a vulnerability

Please avoid publishing credentials, private keys, `.wgtbackup` archives or working exploit details in a public issue.

Until a dedicated private security-reporting channel is configured, open a public issue containing only a minimal non-sensitive description and request a private contact path. Do not include secrets or production configuration.
