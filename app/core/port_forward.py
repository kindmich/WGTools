"""Explicit IPv4 port forwards for a WGTools host with a public uplink.

Never edits wg-quick PostUp/PostDown, Linux default policies, or Relay tenants.
All rules live in WGTOOLS-PF-* chains and can be reconstructed from SQLite.
"""
from __future__ import annotations

import ipaddress
from contextlib import closing
import json
import re
import sqlite3
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any, Callable

DB_PATH = Path('/var/lib/wgtools/wgtools.db')
WG_DIR = Path('/etc/wireguard')
CHAIN = {'dnat': ('nat', 'PREROUTING', 'WGTOOLS-PF-DNAT'),
         'allow': ('filter', 'FORWARD', 'WGTOOLS-PF-FWD'),
         'snat': ('nat', 'POSTROUTING', 'WGTOOLS-PF-SNAT')}
IFACE = re.compile(r'^[A-Za-z0-9_.-]{1,15}$')
Run = Callable[[list[str]], tuple[int, str, str]]


def _run(argv: list[str]) -> tuple[int, str, str]:
    try:
        p = subprocess.run(argv, text=True, capture_output=True, timeout=12, check=False)
        return p.returncode, p.stdout, p.stderr
    except (OSError, subprocess.TimeoutExpired) as exc:
        return 127, '', str(exc)


def _ip(arg: Any, label: str) -> str:
    try:
        addr = ipaddress.IPv4Address(str(arg).strip())
        if addr.is_multicast or addr.is_unspecified or addr.is_loopback or addr.is_link_local:
            raise ValueError()
        return str(addr)
    except (ipaddress.AddressValueError, ValueError) as exc:
        raise ValueError(f'{label}: valid unicast IPv4 required') from exc


def _interface(iface: str) -> str:
    if not IFACE.fullmatch(iface or '') or iface.lower().startswith(('wgrly', 'wgnode')):
        raise ValueError('Invalid WireGuard interface')
    return iface


def _peer_inventory(iface: str, wg_dir: Path) -> tuple[str, dict[str, dict[str, Any]]]:
    """Read the configured WireGuard identity and routed IPv4 prefixes per peer.

    A site-to-site target is permitted only behind the peer which owns its
    AllowedIPs prefix; the client /32 identifies that peer, not the final host.
    """
    path = wg_dir / f'{_interface(iface)}.conf'
    text = path.read_text(encoding='utf-8')
    section = ''
    server_ip = ''
    network = None
    peers: dict[str, dict[str, Any]] = {}
    key = ''
    allowed = ''

    def commit() -> None:
        if not key or not allowed or network is None:
            return
        prefixes = []
        for part in allowed.split(','):
            try:
                prefix = ipaddress.ip_network(part.strip(), strict=False)
                if isinstance(prefix, ipaddress.IPv4Network):
                    prefixes.append(prefix)
            except ValueError:
                continue
        for prefix in prefixes:
            if prefix.prefixlen != 32 or prefix.network_address not in network:
                continue
            peer_ip = str(prefix.network_address)
            if peer_ip == server_ip:
                continue
            remote = [net for net in prefixes if net != prefix and net.prefixlen > 0
                      and not net.overlaps(network)]
            peers[peer_ip] = {'key': key, 'remote_networks': remote}

    for line in text.splitlines():
        line = line.split('#', 1)[0].strip()
        if line.startswith('[') and line.endswith(']'):
            if section == 'peer':
                commit()
            section = line[1:-1].lower().strip()
            key, allowed = '', ''
            continue
        if '=' not in line:
            continue
        k, v = (part.strip() for part in line.split('=', 1))
        k = k.lower()
        if section == 'interface' and k == 'address' and not server_ip:
            for item in v.split(','):
                try:
                    addr = ipaddress.ip_interface(item.strip())
                    if isinstance(addr, ipaddress.IPv4Interface):
                        server_ip, network = str(addr.ip), addr.network
                        break
                except ValueError:
                    continue
        if section == 'peer':
            if k == 'publickey':
                key = v
            elif k == 'allowedips':
                allowed = v
    if section == 'peer':
        commit()
    if not server_ip:
        raise ValueError(f'{iface} has no configured IPv4 address')
    return server_ip, peers


def _parse_wireguard(iface: str, wg_dir: Path) -> tuple[str, dict[str, str]]:
    """Compatibility helper used by existing client-only tests and readers."""
    server_ip, inventory = _peer_inventory(iface, wg_dir)
    return server_ip, {ip: item['key'] for ip, item in inventory.items()}


def _valid_destination(inventory: dict[str, dict[str, Any]], peer_ip: str,
                       target_type: str, target_ip: str) -> bool:
    info = inventory.get(peer_ip)
    if info is None:
        return False
    remote = info['remote_networks']
    if target_type == 'client':
        return not remote and target_ip == peer_ip
    if target_type != 'site_to_site' or not remote:
        return False
    address = ipaddress.IPv4Address(target_ip)
    # A routed subnet's network/broadcast address is not a host (except /31-/32).
    if not any(address in net and (net.prefixlen >= 31 or
                                   address not in (net.network_address, net.broadcast_address))
               for net in remote):
        return False
    candidates = [(prefix.prefixlen, other_ip) for other_ip, other in inventory.items()
                  for prefix in other['remote_networks'] if address in prefix]
    # Ambiguous/overlapping AllowedIPs are deliberately not exposed.  Reject
    # addresses that are peers themselves or overlap another peer's /32.
    if target_ip in inventory or not candidates:
        return False
    best = max(length for length, _ in candidates)
    return {owner for length, owner in candidates if length == best} == {peer_ip}


def _interface_addresses(uplink: str, run: Run) -> set[str]:
    code, out, err = run(['ip', '-j', '-4', 'addr', 'show', 'dev', uplink])
    if code:
        raise ValueError(f'Cannot inspect uplink {uplink}: {err.strip()}')
    try:
        return {entry['local'] for item in json.loads(out) for entry in item.get('addr_info', []) if entry.get('family') == 'inet'}
    except (ValueError, KeyError, TypeError) as exc:
        raise ValueError('Cannot read public IPv4 addresses') from exc


def _find_listeners(port: int, protocol: str, public_ip: str, run: Run) -> None:
    flag = '-lntuH'
    code, out, err = run(['ss', flag])
    if code:
        raise ValueError(f'Cannot check listening ports: {err.strip()}')
    for line in out.splitlines():
        fields = line.split()
        if len(fields) < 5 or fields[0].lower() != protocol:
            continue
        endpoint = fields[4]
        host, sep, found = endpoint.rpartition(':')
        if not sep or found != str(port):
            continue
        if host.strip('[]') in ('0.0.0.0', '*', '::', public_ip):
            raise ValueError(f'{protocol.upper()} port {port} is used by a local service')


def _connect(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute('''CREATE TABLE IF NOT EXISTS port_forwards (
      id TEXT PRIMARY KEY, interface TEXT NOT NULL, public_ip TEXT NOT NULL,
      uplink TEXT NOT NULL, protocol TEXT NOT NULL, external_port INTEGER NOT NULL,
      peer_ip TEXT NOT NULL, peer_key TEXT NOT NULL, target_port INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
      target_type TEXT NOT NULL DEFAULT 'client', target_ip TEXT NOT NULL DEFAULT '')''')
    columns = {item[1] for item in conn.execute('PRAGMA table_info(port_forwards)')}
    if 'target_type' not in columns:
        conn.execute("ALTER TABLE port_forwards ADD COLUMN target_type TEXT NOT NULL DEFAULT 'client'")
    if 'target_ip' not in columns:
        conn.execute("ALTER TABLE port_forwards ADD COLUMN target_ip TEXT NOT NULL DEFAULT ''")
    return conn


def _rows(conn: sqlite3.Connection, interface: str | None = None) -> list[dict[str, Any]]:
    query = 'SELECT * FROM port_forwards'
    values: tuple[Any, ...] = ()
    if interface:
        query += ' WHERE interface=?'
        values = (interface,)
    query += ' ORDER BY created_at, id'
    return [dict(item) for item in conn.execute(query, values)]


def _protocols(value: str) -> tuple[str, ...]:
    return ('tcp', 'udp') if value == 'both' else (value,)


def _normalize(iface: str, payload: dict[str, Any], wg_dir: Path, run: Run) -> dict[str, Any]:
    iface = _interface(iface)
    uplink = str(payload.get('uplink') or '').strip()
    if not IFACE.fullmatch(uplink) or uplink.lower().startswith(('wg', 'lo')):
        raise ValueError('Select a physical uplink interface, not a VPN interface')
    public_ip = _ip(payload.get('public_ip'), 'Public address')
    peer_ip = _ip(payload.get('peer_ip'), 'Client address')
    protocol = str(payload.get('protocol') or '').lower().strip()
    if protocol not in ('tcp', 'udp', 'both'):
        raise ValueError('Protocol must be TCP, UDP, or both')
    try:
        external_port = int(payload.get('external_port'))
        target_port = int(payload.get('target_port'))
    except (TypeError, ValueError) as exc:
        raise ValueError('Ports must be numbers') from exc
    if not (1024 <= external_port <= 65535 and 1 <= target_port <= 65535):
        raise ValueError('External port must be 1024–65535; target port 1–65535')
    target_type = str(payload.get('target_type') or 'client').strip().lower()
    if target_type not in ('client', 'site_to_site'):
        raise ValueError('Select client or site-to-site as the destination type')
    target_ip = _ip(payload.get('target_ip') or peer_ip, 'Destination address')
    _, peers = _peer_inventory(iface, wg_dir)
    if not _valid_destination(peers, peer_ip, target_type, target_ip):
        raise ValueError('Destination is not within networks assigned to the selected peer')
    if public_ip not in _interface_addresses(uplink, run):
        raise ValueError('Public IPv4 is not assigned to the selected uplink')
    for proto in _protocols(protocol):
        _find_listeners(external_port, proto, public_ip, run)
    return dict(interface=iface, uplink=uplink, public_ip=public_ip, peer_ip=peer_ip,
                peer_key=peers[peer_ip]['key'], protocol=protocol, external_port=external_port,
                target_type=target_type, target_ip=target_ip, target_port=target_port, enabled=1)


def _assert_unique(rows: list[dict[str, Any]], candidate: dict[str, Any], except_id: str = '') -> None:
    for old in rows:
        if old['id'] == except_id or not old['enabled']:
            continue
        if old['public_ip'] == candidate['public_ip'] and old['external_port'] == candidate['external_port']:
            if set(_protocols(old['protocol'])) & set(_protocols(candidate['protocol'])):
                raise ValueError('Another forward already uses this public IP, protocol, and port')


def _ipt(run: Run, table: str, *args: str, allow_failure: bool = False) -> bool:
    code, _, err = run(['iptables', '-w', '-t', table, *args])
    if code and not allow_failure:
        raise RuntimeError(f'iptables {table} {" ".join(args[:2])}: {err.strip()}')
    return code == 0


def _specs(item: dict[str, Any], server_ip: str) -> list[tuple[str, list[str]]]:
    """DNAT and reply-path SNAT are matched to the ORIGINAL public destination."""
    result = []
    destination_ip = item.get('target_ip') or item['peer_ip']
    for proto in _protocols(item['protocol']):
        e, d = str(item['external_port']), str(item['target_port'])
        origin = ['-m', 'conntrack', '--ctstate', 'DNAT', '--ctorigdst', item['public_ip'], '--ctorigdstport', e]
        result.append(('dnat', ['-i', item['uplink'], '-d', item['public_ip'], '-p', proto,
                                '--dport', e, '-j', 'DNAT', '--to-destination', f"{destination_ip}:{d}"]))
        result.append(('allow', ['-i', item['uplink'], '-o', item['interface'], '-d', destination_ip,
                                 '-p', proto, '--dport', d, *origin, '-j', 'ACCEPT']))
        result.append(('allow', ['-i', item['interface'], '-o', item['uplink'], '-s', destination_ip,
                                 '-p', proto, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT']))
        result.append(('snat', ['-o', item['interface'], '-d', destination_ip, '-p', proto,
                                '--dport', d, *origin, '-j', 'SNAT', '--to-source', server_ip]))
    return result


def _apply(rows: list[dict[str, Any]], wg_dir: Path, run: Run) -> dict[str, Any]:
    plan: dict[str, list[list[str]]] = {key: [] for key in CHAIN}
    skipped: dict[str, str] = {}
    public_cache: dict[str, set[str]] = {}
    peer_cache: dict[str, tuple[str, dict[str, dict[str, Any]]] | None] = {}
    for row in rows:
        if not row['enabled']:
            continue
        iface = row['interface']
        if iface not in peer_cache:
            try:
                peer_cache[iface] = _peer_inventory(iface, wg_dir)
            except (OSError, ValueError):
                peer_cache[iface] = None
        details = peer_cache[iface]
        if (details is None or details[1].get(row['peer_ip'], {}).get('key') != row['peer_key']
                or not _valid_destination(details[1], row['peer_ip'], row['target_type'],
                                          row['target_ip'] or row['peer_ip'])):
            skipped[row['id']] = 'Client, site-to-site network, or WireGuard configuration is missing/changed'
            continue
        if row['uplink'] not in public_cache:
            try:
                public_cache[row['uplink']] = _interface_addresses(row['uplink'], run)
            except ValueError:
                public_cache[row['uplink']] = set()
        if row['public_ip'] not in public_cache[row['uplink']]:
            skipped[row['id']] = 'Public IPv4 no longer belongs to the uplink'
            continue
        # Do not expose a destination on an interface which is currently down.
        code, _, _ = run(['ip', 'link', 'show', 'dev', iface])
        if code:
            skipped[row['id']] = 'WireGuard interface is down'
            continue
        for key, spec in _specs(row, details[0]):
            plan[key].append(spec)
    # On a clean install with no forwards, do not touch iptables at all.
    if not rows and not any(_ipt(run, table, '-S', chain, allow_failure=True)
                            for table, _, chain in CHAIN.values()):
        return {'ok': True, 'active': 0, 'skipped': skipped}
    for key, (table, parent, chain) in CHAIN.items():
        if not _ipt(run, table, '-S', chain, allow_failure=True):
            _ipt(run, table, '-N', chain)
        if not _ipt(run, table, '-C', parent, '-j', chain, allow_failure=True):
            _ipt(run, table, '-I', parent, '1', '-j', chain)
        # Avoid needlessly disrupting a live chain once per minute.
        code, out, err = run(['iptables', '-w', '-t', table, '-S', chain])
        if code:
            raise RuntimeError(err.strip() or f'Cannot inspect {chain}')
        existing = [line.partition(' ')[2] for line in out.splitlines() if line.startswith(f'-A {chain} ')]
        def format_spec(spec: list[str]) -> str:
            return ' '.join(spec)
        desired = [format_spec(spec) for spec in plan[key]]
        # iptables -S normalizes module flags. Count rules and confirm every
        # desired rule with -C instead of comparing the printed text.
        if len(existing) == len(desired) and all(
                _ipt(run, table, '-C', chain, *spec, allow_failure=True)
                for spec in plan[key]):
            continue
        _ipt(run, table, '-F', chain)
        for spec in plan[key]:
            _ipt(run, table, '-A', chain, *spec)
    return {'ok': True, 'active': sum(1 for x in rows if x['enabled'] and x['id'] not in skipped), 'skipped': skipped}


def manage(action: str, interface: str, payload: dict[str, Any] | None = None, *,
           db_path: Path = DB_PATH, wg_dir: Path = WG_DIR, run: Run = _run) -> dict[str, Any]:
    payload = payload or {}
    if action != 'port_forward_reconcile':
        _interface(interface)
    if action == 'port_forward_uplink_ips':
        uplink = str(payload.get('uplink') or '').strip()
        if not IFACE.fullmatch(uplink) or uplink.lower().startswith(('wg', 'lo')):
            raise ValueError('Select a valid physical uplink interface')
        return {'ok': True, 'addresses': sorted(
            ip for ip in _interface_addresses(uplink, run)
            if ipaddress.IPv4Address(ip).is_global)}
    with closing(_connect(db_path)) as conn, conn:
        if action == 'port_forward_list':
            rows = _rows(conn, interface)
            try:
                _, peers = _peer_inventory(interface, wg_dir)
            except (OSError, ValueError):
                peers = {}
            for row in rows:
                row['valid_peer'] = (peers.get(row['peer_ip'], {}).get('key') == row['peer_key']
                    and _valid_destination(peers, row['peer_ip'], row['target_type'],
                                           row['target_ip'] or row['peer_ip']))
                row.pop('peer_key', None)  # never expose identity tokens unnecessarily
            return {'ok': True, 'items': rows}
        old = _rows(conn)
        audit_rule = None
        if action == 'port_forward_create':
            candidate = _normalize(interface, payload, wg_dir, run)
            _assert_unique(old, candidate)
            if len(old) >= 256:
                raise ValueError('Port forwarding limit (256 rules) reached')
            candidate['id'] = uuid.uuid4().hex
            candidate['created_at'] = int(time.time())
            audit_rule = candidate
            conn.execute('''INSERT INTO port_forwards(id,interface,public_ip,uplink,protocol,external_port,
                          peer_ip,peer_key,target_port,enabled,created_at,target_type,target_ip)
                          VALUES(:id,:interface,:public_ip,:uplink,:protocol,:external_port,
                          :peer_ip,:peer_key,:target_port,:enabled,:created_at,:target_type,:target_ip)''', candidate)
        elif action in ('port_forward_delete', 'port_forward_toggle'):
            item_id = str(payload.get('id') or '')
            original = next((x for x in old if x['id'] == item_id and x['interface'] == interface), None)
            if not original:
                raise ValueError('Port forwarding rule not found for selected interface')
            audit_rule = original
            if action == 'port_forward_delete':
                conn.execute('DELETE FROM port_forwards WHERE id=? AND interface=?', (item_id, interface))
            else:
                enabled = int(bool(payload.get('enabled')))
                if enabled:
                    # Recheck address, listener, peer, and conflicts on reenable.
                    validation = _normalize(interface, original, wg_dir, run)
                    if validation['peer_key'] != original['peer_key']:
                        raise ValueError('Client identity changed; recreate the port forward')
                    _assert_unique(old, validation, except_id=item_id)
                conn.execute('UPDATE port_forwards SET enabled=? WHERE id=? AND interface=?', (enabled, item_id, interface))
        elif action != 'port_forward_reconcile':
            raise ValueError('Unknown port forwarding action')
        try:
            result = _apply(_rows(conn), wg_dir, run)
        except Exception:
            conn.rollback()
            try:
                _apply(old, wg_dir, run)
            except Exception:
                pass
            raise
        conn.commit()
        if audit_rule is not None:
            # Return only human-readable routing metadata to the API/audit layer.
            # The peer public key (peer_key), internal UUID and other database
            # fields must not end up in the audit event.
            result['audit_rule'] = {
                key: audit_rule[key] for key in (
                    'interface', 'protocol', 'public_ip', 'external_port',
                    'peer_ip', 'target_ip', 'target_port', 'target_type')
            }
        return result
