# Changelog

All notable public changes to WGTools are documented here.

## v0.14.0

- Added an opt-in update checker under **Settings → About** using official published GitHub Releases.
- Added one-click WGTools updates with release metadata/changelog display.
- Updates run in a separate transient systemd job so the web service can safely replace and restart itself.
- Added pre-update full `.wgtbackup` state backup plus a separate application rollback archive.
- Added automatic application rollback when update installation fails.
- Added a neutral Project / GitHub link in About.
- Expanded uninstall documentation and uninstaller output to make it explicit that WireGuard is preserved, with optional full WireGuard cleanup commands.
- Added sanitized public interface screenshots to the README.

## v0.13.2

- Reconciles the live `iptables` FORWARD chain against active WGTools-managed client policy after managed configuration transactions.
- Removes stale tagged `wgtools-protect-*` rules no longer present in `wg0.conf`.
- Collapses duplicate tagged policy rules and removes all exact copies when a restriction is deleted.
- Raw `wg0.conf` apply/restart performs the same reconciliation after WireGuard returns.
- Prevents a reused VPN address from inheriting a stale WGTools-generated REJECT rule from a deleted client.

## v0.13.1

- Fixed live synchronization for **Full Tunnel except local networks** policies.
- Deleting one generated client-policy rule creates a per-client exception for that destination while remaining restrictions continue to synchronize.
- Deleting a client removes its WGTools-generated policy rules in the same operation.
- User-created unrelated firewall rules are preserved.

## v0.13.0

- Added multiple firewall destinations separated by commas/new lines.
- Added **Full Tunnel except local networks** client mode.
- Server LAN and Site-to-site remote networks are automatically protected for that mode.
- Site-to-site add/change/delete operations update generated client restrictions.

## v0.12.1

- Removed personal developer/contact details from the About card.
- Removed redundant Read-only badges from Server summary cards.

## v0.12.0

- Added portable `.wgtbackup` migration backup and restore.
- Added archive/database validation, pre-restore safety backup and rollback.
- Restore can install WireGuard when the backup contains a server configuration and the target has no WireGuard tools.
- Successful restore clears the current web session.

## v0.11.2

- Fixed parser failure on mixed IPv4/IPv6 AllowedIPs such as `0.0.0.0/0, ::/0`.
- Parser errors no longer take down the whole dashboard/provisioning UI.

## v0.11.x

- Added built-in English/Russian help with fictional topology examples.
- Added project About information and later removed personal contact details before public release preparation.

## v0.10.0

- Added optional Telegram Bot using the official Bot API and long polling.
- Added authorized Telegram user IDs and private-chat-only administration.
- Added server status, client list/create/delete and WireGuard Start/Restart/Stop actions.
- Telegram-created clients can receive generated `.conf` and QR data.

## v0.9.0

- Added CPU, memory, server uptime and live uplink traffic metrics.
- Added compact Start/Restart/Stop controls.
- Added configurable refresh interval, online threshold and automatic backup retention.

## v0.8.0

- Added managed custom routes and firewall/NAT access rules.
- Added ownership distinction between server settings, Site-to-site routes and user rules.

## v0.7.0

- Added visual Server settings editor for VPN pool/address, port, uplink, LAN, forwarding, NAT and policy routing.
- Existing peers and unsupported custom rules are preserved.
- Added backup/apply/rollback protection for server changes.

## v0.6.0

- Added first-run account creation and login/logout.
- Added multiple local WGTools users with equal administrative permissions.
- Passwords stored as salted PBKDF2-SHA256 hashes.

## v0.5.1

- Fixed raw `wg0.conf` helper routing.
- Dashboard peer subtitle shows live Endpoint rather than repeating VPN address.

## v0.5.0

- Improved client editor layout and Site-to-site field visibility.
- New clients default to Full Tunnel.
- Server address/domain and WireGuard port became separate client-generation fields.

## Earlier development

Earlier internal versions established the dashboard, server parser, client list/create/delete workflow and initial deployment scripts.
