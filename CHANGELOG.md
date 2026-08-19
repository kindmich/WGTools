# Changelog

## 0.20.2

- Renamed **Settings → Logs / Audit log** to the clearer **Audit / Аудит** label while keeping the existing searchable audit modal and retention rules.
- Added Telegram Bot state-change auditing to the same SQLite journal used by the web panel. Telegram audit actors always include the numeric Telegram user ID and include `@username` when Telegram provides it.
- Telegram client creation/deletion and WireGuard Start/Stop/Restart now record success events with interface/client context without storing generated client configuration, keys or PSKs.
- Added audit coverage for Telegram-side persistent endpoint changes, useful failed administrative operations and denied state-changing attempts; menu navigation, status/client-list views and config re-issue remain intentionally silent.
- Hardened audit text redaction so token/key-like values in error text are scrubbed before storage in addition to the existing secret-field redaction.
- Added focused regression tests proving Telegram client create/delete produces the expected actor/action events, read-only navigation stays quiet, denied mutation is logged and secret-like failure text is redacted.
- Updated built-in help and EN/RU README documentation for Audit and Telegram auditing.
- Reorganized the README uninstall section into three clear paths: the safe WGTools-only uninstall remains visible, while destructive full WGTools+WireGuard and full dedicated VPS Relay cleanup commands are placed under collapsible spoilers.

## 0.20.1

- Local hotfix build prepared for testing; not published to GitHub.
- Fixed the sidebar update notice so a discovered newer release persists while navigating between Dashboard, Server, Clients and Settings, then disappears after a successful update or when WGTools is already current.
- Allowed the `update_notice` helper action in the web helper allow-list so `/api/update/notice` can return the cached release state instead of falling back to “no update”.
- Made the update flow explicitly show that WGTools creates an automatic full `.wgtbackup` before installing an update. The existing pre-update full backup and application rollback archive are preserved.
- Reduced false Telegram Bot test failures: if the direct `getMe` check times out with a TLS/timeout-style network error while the running bot has contacted Telegram recently, Settings reports the bot as working.
- Added a SQLite-backed audit log for panel activity with timestamp, username, action, object and result. Secret-bearing fields such as passwords, private keys, PSKs, Telegram tokens, `control_token` and SSH credentials are redacted.
- Added **Settings → Logs / Audit log** as a dedicated modal with quick search, localized event labels, color-coded action/result accents and a manual refresh button.
- Audit events are retained for 30 days with a 10,000-row safety cap.
- Added WireGuard client connection history to the audit log: WGTools records the client name, time and endpoint IP on the first active connection after a meaningful offline gap or when the endpoint IP changes, without logging every routine handshake or writing private configuration or keys.

## 0.20.0

- Changed first-run WireGuard defaults to `wg0 = 10.0.0.0/24` with server address `10.0.0.1/24`; the next interface now naturally continues as `wg1 = 10.0.1.0/24`.
- VPS preflight now reports both the number of saved Relay tenants and the number currently active by recent protected-transport handshake, avoiding the ambiguous old “N connections” label.
- Made VPS working/error/success message spacing symmetrical: the top and bottom gaps now use the same compact spacing.
- Rewrote the English and Russian README for the current feature set, explicitly documenting Debian and Ubuntu support, multi-interface management, client groups/policies, schedules/expiration, VPS Relay behavior, backups, periodic release discovery and safe updates.
- Replaced public README screenshots with the current UI and moved all screenshots under collapsible `<details>` sections.
- Added explicit destructive full-cleanup commands for both a dedicated WGTools host and a VPS Relay host, including optional WireGuard package removal.
- Updated privacy/security documentation for the six-hour cached background GitHub Release metadata check; application updates remain strictly opt-in.

## 0.19.15

- Fixed VPS wizard status spacing at the actual root cause: the shared JavaScript status helper no longer overwrites an element's complete `className`, so structural classes such as `vps-operation-status` and `migration-status` survive while working/error/success states change.
- VPS working/error/success messages now keep a deliberate gap below the Home ↔ VPS transport-port hint and a compact gap before the compatibility card.
- Added **Display name** to the first WireGuard server creation form (`wg0` on a clean install), matching the friendly-name capability already available when adding later interfaces.

## 0.19.14

- Hid WGTools internal Relay transport interfaces (`wgrly*`) from the global WireGuard interface switcher and Server interface manager; they are implementation details of Home ↔ VPS Relay transport, not user-managed WireGuard servers.
- A stale browser cookie that previously selected a `wgrly*` interface now falls back automatically to the normal configured interface (typically `wg0`) instead of opening an empty “Not configured” Server view.
- Reserved the `wgrly*` namespace so user-facing interface create/rename/delete/helper actions cannot accidentally target or create a name that conflicts with Relay transport.
- Kept the internal transport visible only where it is useful: an installed VPS row now shows its `wgrly*` transport name alongside the published WireGuard interface and Home ↔ VPS transport addresses.

## 0.19.13

- Fixed client create/update/delete when another WGTools-managed policy is currently blocked: the live iptables parser now accepts the canonical form emitted by `iptables -S`, including an omitted `-d 0.0.0.0/0` and the default `--reject-with icmp-port-unreachable` added to REJECT rules.
- Runtime policy reconciliation now removes the exact live WGTools-tagged rule returned by iptables before rebuilding the desired policy set, so stale/duplicate managed rules are healed without blocking further client changes.
- Kept strict validation for unexpected WGTools-tagged firewall shapes; unknown extra matches/options are still rejected instead of being silently rewritten.

## 0.19.12

- Refined the VPS wizard operation-status spacing so working/success/error messages sit cleanly below the Home ↔ VPS transport-port hint with a tighter, balanced gap before the compatibility card.
- Expanded built-in RU/EN help with the current multi-interface, client policy/group, VPS Relay, Relay reconnect/disaster-recovery, backup and update workflows; moved raw-config guidance to Server → Config.
- Made full migration-backup coverage of VPS Relay state explicit: the SQLite backup carries controller/tenant identity, management token and home transport key used to reconnect to a preserved remote tenant; the backup manifest now reports saved Relay records.
- Added periodic update discovery: WGTools refreshes stable GitHub Release metadata in the background with a six-hour cache.
- Added a prominent sidebar update notice with the available version; clicking it opens Settings → About, where cached release details and the existing safe one-click updater are shown.

## 0.19.11

- Fixed reconnecting a preserved VPS Relay when the home WireGuard ListenPort differs from the value stored in the remote tenant: WGTools now synchronizes the existing tenant to the current port instead of rejecting it or creating a new tenant.
- Reconnect still reuses the original Relay tenant, UDP Relay/transport ports, controller identity and client `relay_vps_id`.
- Moved VPS operation/error messages back directly below the public endpoint fields, with extra spacing so they no longer cover the Home ↔ VPS transport-port hint.

## 0.19.10

- Fixed the VPS Relay install/reconnect button crash caused by the undefined `vpsCredentials` JavaScript reference.
- **Remove VPS** now detaches only the local transport and keeps a hidden local Relay identity record instead of deleting it, so adding the same VPS again reconnects to the same tenant.
- VPS preflight now recognizes an existing tenant created by the same WGTools controller and reuses its original Relay/transport UDP ports instead of allocating a second connection.
- Added recovery for VPS entries already removed by v0.19.9: WGTools can reclaim the preserved remote tenant over SSH, rotate only the home-side transport peer key when necessary, and reuse an orphaned client `relay_vps_id` so existing Relay clients reconnect without being recreated.
- The VPS wizard clearly reports when an existing Relay will be reconnected and changes the action to **Reconnect Relay / Подключить Relay**.
- Moved VPS operation/error messages below the compatibility result card for a cleaner wizard layout.

## 0.19.9

- Added **Remove VPS** for installed Relay entries. The action detaches the VPS from the current WGTools instance, stops/removes only the local home-side Relay transport, and removes the local database record.
- Removing an installed VPS never connects to or deletes anything on the remote VPS: the Relay Agent, tenant, transport configuration, keys and management token are intentionally preserved for disaster recovery.
- Added an explicit confirmation warning that clients using the removed Relay will stop connecting through it until they are reconfigured or WGTools state is restored.
- Restoring a WGTools migration backup now reconciles installed Relay records from the restored SQLite state and recreates a missing home-side transport using the original tenant identity/keys, allowing WGTools to reconnect to the preserved VPS Relay instead of provisioning a new tenant.

## 0.19.8

- Simplified VPS onboarding: after a successful SSH/preflight check the same wizard proceeds directly to Relay installation; the old visible “Save candidate” step is no longer part of the normal flow.
- Added the first real client-over-Relay path. When at least one installed Relay exists for the selected WireGuard interface, managed clients can choose **Directly to WGTools** or **VPS Relay** in the Configuration tab.
- Relay Endpoint is generated automatically from the selected VPS domain/IP and Relay UDP port; manual server endpoint fields become read-only while Relay mode is selected.
- Generated client configs/QR codes resolve the current Relay endpoint from WGTools state so the client profile is pointed at the VPS without changing the real server WireGuard peer.
- Relay controls stay completely hidden from client editing when no installed Relay exists for the active WireGuard interface.
- Clients using Relay show a compact Relay marker/name in the Clients list and are searchable by Relay endpoint/name.
- This stage intentionally keeps Internet egress on the home WGTools server; VPS Internet egress will be layered on only after the transparent client → VPS → Home path is validated on the test server.

## 0.19.7

- Added the first installable WGTools VPS Relay Agent stage.
- Added a protected per-controller WireGuard transport tunnel between WGTools and VPS.
- Relay Agent is multi-tenant: one VPS can host independent isolated connections for multiple WGTools controllers.
- Existing Relay tenants are never overwritten when another WGTools connects to the same VPS; free UDP ports are selected automatically.
- Added Relay health checks over the protected management tunnel.
- VPS SSH credentials remain ephemeral and are requested again only for installation.
- Added SSH host-key pinning between preflight and installation.
- Test deploy package supports an explicit target-host override for isolated Relay development.

## 0.19.6

- Reworked **Server** into compact tabs: Interface, Routing, VPS and Config.
- Moved the raw WireGuard editor from Settings to Server -> Config.
- Added the first safe VPS Relay stage: a real read-only SSH preflight for Debian/Ubuntu compatible VPS hosts.
- VPS preflight checks SSH access, sudo/root privileges, apt/systemd/network tooling, architecture and free Relay/transport UDP ports.
- Passwords and pasted SSH private keys are used only for the current preflight request and are never stored.
- Successful checks can be saved as non-secret VPS candidates in the WGTools database; remote installation is intentionally not enabled yet.
- VPS Relay client options remain absent until a Relay is actually installed/configured in a later test build.

## v0.19.5

- Reworked Telegram Bot navigation so completed actions and confirmations always retire the old inline keyboard and return to the appropriate higher-level/main menu state.
- Fixed Telegram client deletion confirmation: after Yes the confirmation buttons are removed immediately, the peer is deleted once, and the same message returns to the main menu; repeated queued taps are handled safely.
- Hardened Telegram Start/Stop/Restart, config delivery, interface selection and client-create flows against stale inline buttons and duplicate callback presses.
- Telegram client/status lists now reflect schedule/expiration administrative blocks, and Telegram-created managed clients use PSK by default to match the web UI.
- Replaced the Clients per-column Filters UI with the same compact quick search used on Dashboard, including one-click clear. Search covers name, group, VPN address, remote networks, type, endpoint, Keepalive and current status.

## v0.19.4

- Shortened the client table handshake column label to `Handshake` in both languages.
- Rebalanced client table column widths so compact action buttons stay inside the card in Russian UI.
- Added a one-click clear button to the Dashboard quick peer search field.

## v0.19.3

- Added a compact quick-search field to the Dashboard Active peers card. Search matches peer name, VPN address, type, endpoint and status without adding the full Clients filter UI to the Dashboard.
- Replaced the long Delete action in the Clients table with a compact danger “−” button with tooltip/accessible label so all client actions stay on one row on normal desktop widths.
- Refined desktop client-table column widths and action spacing to avoid unnecessary wrapping while preserving horizontal scrolling on genuinely narrow screens.

## v0.19.2

- Enabled PSK by default for newly created WGTools-managed clients while preserving the existing setting when editing or duplicating a client.
- Added per-column client filters with a compact toggle/reset UI for name, group, VPN address, remote networks, Keepalive and status.
- Custom expiration now pre-fills the browser's current local date/time when the date-time field is first opened.
- Reworked the client access timer to evaluate on exact minute boundaries instead of a relative one-minute interval.
- Added recurring per-client access schedules with selectable weekdays and start/end times. Outside the allowed window WGTools disables the peer without changing the client config, then restores the same peer automatically when access is allowed again.
- Access schedules use the WireGuard server's local time and support overnight windows such as 22:00–06:00.
- Scheduled/expired blocks now override the online indicator so the Clients/Dashboard status does not report an administratively blocked peer as online.
- Refined security checkboxes so the control stays left-aligned with its label instead of being stretched by the two-column form grid.
- Stabilized the Clients table/filter layout on desktop: opening and closing filters no longer leaves a stray horizontal scrollbar, while narrower screens keep normal horizontal scrolling.

## v0.19.1

- Fixed tabbed-client validation: browser-native hidden-field validation no longer blocks the WGTools validator, so Save now opens the exact tab containing the missing required field and focuses it.
- Restored the post-create flow: after a managed client is created successfully, WGTools immediately opens its generated `.conf` and QR code.
- Added an expiration action for temporary normal clients. By default an expired client is deleted as before; administrators can instead keep the client and automatically disable its WireGuard access.
- Kept expired-but-disabled clients visible in the Clients list with an explicit status marker. Editing the client to a future/no-expiration lifetime and saving re-enables the same peer and existing client configuration.

## v0.19.0

- Reworked the client editor into compact tabs: Basic, Policies, Configuration and Security. Validation now opens the tab containing the field that needs attention.
- Clarified client-group UX by separating **Server access policy** from the **Client configuration template**.
- Grouped clients now inherit Routes/AllowedIPs, DNS and Keepalive through an explicit configuration-source mode; inherited fields are read-only until **Override group template** is enabled.
- Existing inherited clients keep their saved configuration after a group-template change and show an explicit action to apply the current template before issuing a new config/QR.
- Added optional WireGuard `PresharedKey` support for WGTools-managed clients. PSK is generated securely, written to the server peer, stored in protected client metadata, and included in generated configs/QR codes.
- Added safe PSK rotation for existing managed clients with an explicit warning that the old installed client config stops working until a new config/QR is issued.
- Added temporary client lifetimes: no expiration, 1 hour, 3 hours, 6 hours, 1 day, or a custom local date/time. Expired peers are automatically deleted by a dedicated systemd timer, with the normal WireGuard configuration backup created first.
- Added PSK and expiration state to the Clients overview without adding more table columns.
- Preserves existing PSKs on unmanaged peers when editing other server-side peer fields, including correct parsing of an existing `PresharedKey` from the peer block.
- Fixed multi-interface policy reconciliation so updating/deleting rules on one WireGuard interface cannot remove WGTools-managed firewall rules belonging to another interface.

## v0.18.1

- Fixed the client-management JavaScript bootstrap function name so the web UI initializes correctly after loading.
- No changes to WireGuard interfaces, client groups, policies, routing, or backup format.

## v0.18.0

- Added client groups scoped to the currently selected WireGuard interface. Normal clients can belong to one group; Site-to-site peers remain separate.
- Added reusable group server policies for Internet access, local/Site-to-site access and address/network Allow/Deny exceptions.
- Added safe per-client policy overrides. Client-specific Allow/Deny exceptions take precedence over group exceptions without modifying the group itself.
- Added a fully custom client policy mode while keeping the client organizationally assigned to its group.
- Added reusable new-client defaults for route preset/AllowedIPs, DNS and PersistentKeepalive.
- New clients can inherit group defaults automatically; existing clients keep their current configuration unless an administrator explicitly applies the group defaults.
- Added a visible warning when a managed client's saved configuration differs from current group defaults, making deliberate `.conf`/QR re-issue clear.
- Added safe group deletion: clients can be unassigned or moved to another group and are never deleted with the group.
- Telegram client creation can now select an interface-scoped group and automatically uses that group's routes, DNS and Keepalive defaults.
- Group policy changes are reconciled into deterministic WGTools-managed firewall rules without restarting WireGuard.
- Portable `.wgtbackup` migration archives now use format v3 and include client-group metadata while remaining compatible with v1/v2 backups.
- Full Tunnel except local networks now keeps generated client `AllowedIPs` at `0.0.0.0/0`; the local restriction stays entirely server-side.

## v0.17.1

- Added required-field validation for managed client configuration, including the server address/domain and client AllowedIPs.
- Site-to-site remote networks are now marked required while that client type is selected.
- Added safe WireGuard interface deletion from the Server interface list. WGTools backs up the interface configuration, stops/disables the service, removes managed client metadata for that interface and switches to another remaining interface.
- The last configured WireGuard interface cannot be deleted from the interface manager; full removal remains an explicit uninstall/admin operation.

## v0.17.0

- Added multi-interface WireGuard management for `wg0`, `wg1` and additional interfaces from one WGTools installation.
- Added a global interface selector in the top bar; Dashboard, Server, Clients and raw WireGuard configuration follow the selected interface.
- Added a compact interface overview on Server with status, address, port, policy table and optional friendly display names.
- Added **Add interface** provisioning with automatic suggestions for the next interface name, non-overlapping VPN network, free WireGuard UDP port and policy-routing table when the existing topology uses policy routing.
- Added cross-interface validation to prevent overlapping VPN pools and duplicate WireGuard listen ports or policy-routing tables.
- WGTools-managed client metadata is now associated with its WireGuard interface while remaining compatible with legacy client metadata.
- Added per-user WireGuard interface selection to the Telegram bot.
- Upgraded portable migration backups to format v2 so all detected WireGuard interface configurations, interface states and friendly-name metadata are included; v1 backups remain restorable.
- Host CPU, memory and network history remains global and uses the host default uplink so switching WireGuard interfaces cannot mix different NICs in the 24-hour graph.

## v0.16.3

- Added 24-hour minimum, average and maximum summaries above the CPU and memory history graphs.
- Added separate RX and TX minimum, average and maximum rate summaries above the network history graph.

## v0.16.2

- Online peers are now highlighted with green status text and a subtle breathing green indicator on Dashboard and Clients.
- Respects the browser `prefers-reduced-motion` accessibility setting.

## v0.16.1

- Changed allowed-local-address exceptions from a resizable textarea to a single-line input.
- Full Tunnel except local networks now keeps the generated client `AllowedIPs` at `0.0.0.0/0` only.
- Added a read-only reference block showing which local and Site-to-site networks are blocked by the server-side policy.

## v0.16.0

- Added per-client local access exceptions for **Full tunnel except local networks**. Individual IPs/CIDRs can stay reachable inside otherwise blocked LAN/Site-to-site networks.
- Added managed ACCEPT exception rules ahead of broader managed REJECT policies while preserving automatic cleanup and runtime reconciliation.
- Route presets now expose current Site-to-site topology: Full tunnel except local networks shows the protected LAN/Site-to-site networks, VPN + local LAN includes them, and Custom routes starts empty when selected.
- Added WGTools application icon in the browser tab and header/login header based on the new project mark.

## v0.15.1

- Moved the full backup create/select/restore controls to the bottom of the backup block for better visual alignment.

## v0.15.0

- Redesigned full backup/restore controls into a compact Create / Select / filename / Restore row.
- Raw wg0.conf editor now closes after a successful apply and shows a clear bottom-right result notification.
- Added client duplication with automatic unique name/VPN address suggestions and duplicate validation.
- Added delayed contextual tooltips for buttons and controls.
- Telegram Bot can now resend existing managed client configs and QR codes; WireGuard service controls use compact icon buttons.
- Dashboard CPU, memory and network cards now keep and display rolling 24-hour history graphs.
- Simplified multi-destination firewall guidance to comma-separated values.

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
