"""RC8: human-readable port-forward audit, safe metadata and status display."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from starlette.requests import Request

from app import main
from app.core.port_forward import manage
from tests.test_port_forward_0406 import FakeNet


class PortForwardAuditTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.conf = self.root / 'wireguard'
        self.conf.mkdir()
        (self.conf / 'wg0.conf').write_text('''[Interface]
Address = 10.88.0.1/24
ListenPort = 42817
PrivateKey = server-secret

[Peer]
PublicKey = SECRET-PEER-KEY
AllowedIPs = 10.88.0.3/32
''')
        self.net = FakeNet()
        self.payload = {
            'uplink': 'eth0', 'public_ip': '198.51.100.20',
            'protocol': 'tcp', 'external_port': 18080,
            'peer_ip': '10.88.0.3', 'target_port': 18080,
        }

    def tearDown(self):
        self.temp.cleanup()

    def manage(self, action, payload=None):
        return manage(action, 'wg0', payload, db_path=self.root / 'rules.db',
                      wg_dir=self.conf, run=self.net)

    def test_create_toggle_delete_keep_routing_info_after_rule_is_deleted(self):
        created = self.manage('port_forward_create', self.payload)
        metadata = created['audit_rule']
        self.assertEqual(
            main._port_forward_audit_object('wg0', metadata),
            'wg0 · TCP · 198.51.100.20:18080 → 10.88.0.3:18080')
        self.assertNotIn('id', metadata)
        self.assertNotIn('peer_key', metadata)
        self.assertNotIn('SECRET-PEER-KEY', str(created))
        item_id = self.manage('port_forward_list')['items'][0]['id']
        disabled = self.manage('port_forward_toggle', {'id': item_id, 'enabled': False})
        self.assertEqual(disabled['audit_rule'], metadata)
        enabled = self.manage('port_forward_toggle', {'id': item_id, 'enabled': True})
        self.assertEqual(enabled['audit_rule'], metadata)
        deleted = self.manage('port_forward_delete', {'id': item_id})
        self.assertEqual(deleted['audit_rule'], metadata)
        self.assertEqual(self.manage('port_forward_list')['items'], [])

    def test_api_records_real_route_for_all_actions(self):
        request = Request({'type': 'http', 'method': 'POST', 'path': '/', 'headers': []})
        recorded = []
        created = self.manage('port_forward_create', self.payload)
        item_id = self.manage('port_forward_list')['items'][0]['id']
        def fake_helper(action, payload, *, interface):
            return {'ok': True, 'audit_rule': created['audit_rule']}
        class P:
            def __init__(self, **kwargs): self.__dict__.update(kwargs)
            def model_dump(self): return self.__dict__
        with patch.object(main, 'request_interface', return_value='wg0'), \
             patch.object(main, 'run_helper', side_effect=fake_helper), \
             patch.object(main, 'audit_action', side_effect=lambda req, action, **kw: recorded.append((action, kw))):
            main.api_port_forward_create(P(**self.payload), request)
            main.api_port_forward_toggle(P(id=item_id, enabled=False), request)
            main.api_port_forward_toggle(P(id=item_id, enabled=True), request)
            main.api_port_forward_delete(P(id=item_id), request)
        self.assertEqual([a for a, _ in recorded], [
            'port_forward.created', 'port_forward.disabled',
            'port_forward.enabled', 'port_forward.deleted'])
        self.assertTrue(all(
            kw['object'] == 'wg0 · TCP · 198.51.100.20:18080 → 10.88.0.3:18080'
            for _, kw in recorded))
        self.assertTrue(all(item_id not in str(kw) for _, kw in recorded))

    def test_display_compact_routes_and_highlight_state(self):
        root = Path(__file__).resolve().parents[1]
        js = (root / 'app/static/js/app.js').read_text()
        css = (root / 'app/static/css/app.css').read_text()
        self.assertIn('renderAuditObject(item)', js)
        self.assertIn('audit-pf-heading', js)
        self.assertIn('audit-pf-endpoint', js)
        self.assertIn('title="${esc(value)}"', js)
        self.assertIn('pf-state-enabled', css)
        self.assertIn('pf-state-disabled', css)
        self.assertIn('pf-state-missing', css)
        self.assertIn('color:var(--ok)', css)
        self.assertIn('title="${esc(fullRoute)}"', js)


if __name__ == '__main__':
    unittest.main()
