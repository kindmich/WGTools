# Maintainer Release Checklist

1. Update `VERSION`.
2. Update `CHANGELOG.md`.
3. Confirm the top-level `install.sh` still resolves the latest stable published GitHub Release by default (do not hard-code the new tag).
4. Run local validation:

```bash
python3 -m compileall -q app scripts/wgtools-helper
python3 -m json.tool app/locales/en.json >/dev/null
python3 -m json.tool app/locales/ru.json >/dev/null
bash -n install.sh scripts/install.sh scripts/uninstall.sh
python3 -m unittest discover -s tests -v
```

5. Search the repository for secrets/personal infrastructure before publishing.
6. Before tagging: deploy the exact candidate archive to a disposable Debian/Ubuntu VM. Confirm the installer reaches and completes `[8/8]`, including helper snapshot and migration backup smoke tests, without disrupting WireGuard. This is required in addition to the mocked public-bootstrap unit test.
7. Commit and push to `main`.
8. Create an annotated tag, for example:

```bash
git tag -a v0.40.4 -m "WGTools v0.40.4"
git push origin v0.40.4
```

9. Create a GitHub Release from that tag and paste the relevant changelog section.
10. After publishing, test the public one-line installer on clean Debian and Ubuntu VMs, and confirm it reaches `[8/8]`.
11. Test backup/restore and a real client connection before marking the release stable.
12. From an installed release that already contains the updater, test **Settings → About → Check for updates / Update WGTools** against the new published release. Verify the pre-update backups, temporary web restart and final version.
13. For the first updater-capable release, a full end-to-end update test can be performed on a disposable VM by installing the release code, temporarily lowering only `/opt/wgtools/VERSION`, then updating back to the real published release. Never use this trick on production.

## Public project discovery / SEO

The WGTools admin panel is private software and must not be indexed. The HTML templates carry `noindex,nofollow,noarchive,nosnippet`, rendered HTML adds `X-Robots-Tag`, and `/robots.txt` disallows crawling. Verify this before a public release.

For the public GitHub repository, use a concise natural-language description rather than keyword stuffing:

> Self-hosted WireGuard web UI and server management panel for Debian/Ubuntu — clients, Site-to-Site, routing/NAT, Nodes, VPS Relay, monitoring, backups, HTTPS and Telegram.

Recommended GitHub topics:

`wireguard`, `wireguard-ui`, `wireguard-manager`, `vpn`, `self-hosted`, `debian`, `ubuntu`, `network-management`, `site-to-site-vpn`, `homelab`, `fastapi`, `systemd`

Recommended release title:

`WGTools v0.40.4 — WireGuard Web UI and Server Manager`

Before publishing, search the repository and screenshots for personal domains/IPs, passwords, tokens, private keys, QR codes and environment-specific hostnames. Keep screenshot filenames and alt text descriptive so GitHub/readme previews remain understandable to both users and search engines.
