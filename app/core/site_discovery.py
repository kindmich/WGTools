"""On-demand ICMP discovery of a selected, configured site-to-site IPv4 network."""
from __future__ import annotations

import ipaddress
import json
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor

_SCAN_LOCK = threading.Lock()


def command(args, timeout):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False)


def live_allowed_ips(text):
    entries = []
    for line in text.splitlines():
        parts = line.replace(',', ' ').split()
        if not parts:
            continue
        for raw in parts[1:]:
            try:
                net = ipaddress.ip_network(raw, strict=False)
            except ValueError:
                continue
            if net.version == 4:
                entries.append((parts[0], net))
    return entries


def owner(entries, address):
    matches = [(key, net.prefixlen) for key, net in entries if address in net]
    if not matches:
        return None
    longest = max(prefix for _, prefix in matches)
    keys = {key for key, prefix in matches if prefix == longest}
    return next(iter(keys)) if len(keys) == 1 else None


def scan(iface, peer, network, configured_networks):
    peer_ip = ipaddress.IPv4Address(peer)
    subnet = ipaddress.IPv4Network(network, strict=True)
    if str(subnet) not in configured_networks:
        raise ValueError('Network is not configured for the selected Site-to-Site peer')
    if subnet.num_addresses > 256:
        raise ValueError('Discovery is limited to networks of 256 addresses or fewer (/24–/32)')
    if not _SCAN_LOCK.acquire(blocking=False):
        raise ValueError('Another discovery is already running')
    try:
        try:
            result = command(['wg', 'show', iface, 'allowed-ips'], 4)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise ValueError('Could not read live WireGuard AllowedIPs') from exc
        if result.returncode:
            raise ValueError('The selected WireGuard interface must be running')
        entries = live_allowed_ips(result.stdout)
        peer_keys = {key for key, net in entries if net.prefixlen == 32 and peer_ip in net}
        if len(peer_keys) != 1:
            raise ValueError('Selected peer is not uniquely identified in live WireGuard AllowedIPs')
        key = next(iter(peer_keys))
        if not any(k == key and subnet.subnet_of(net) for k, net in entries):
            raise ValueError('Selected remote network is not present in live AllowedIPs')

        def probe(ip):
            if owner(entries, ip) != key:
                return ('skipped', str(ip))
            try:
                route = command(['ip', '-j', '-4', 'route', 'get', str(ip)], 2)
                routes = json.loads(route.stdout) if route.returncode == 0 else []
                if (len(routes) != 1 or routes[0].get('dev') != iface
                        or routes[0].get('type', 'unicast') != 'unicast'):
                    return ('skipped', str(ip))
                result = command(['ping', '-n', '-I', iface, '-c', '1', '-W', '1', str(ip)], 2.5)
                return ('found' if result.returncode == 0 else 'no_reply' if result.returncode == 1 else 'skipped', str(ip))
            except (subprocess.TimeoutExpired, OSError, ValueError):
                return ('skipped', str(ip))

        addresses = list(subnet.hosts())
        with ThreadPoolExecutor(max_workers=16) as pool:
            results = list(pool.map(probe, addresses))
        return {'ok': True, 'network': str(subnet),
                'hosts': [ip for state, ip in results if state == 'found'],
                'skipped': sum(state == 'skipped' for state, _ in results),
                'tested': sum(state != 'skipped' for state, _ in results)}
    finally:
        _SCAN_LOCK.release()
