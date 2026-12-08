"""The Server view omits peers; the port-forward selector must load them itself."""
from __future__ import annotations

import unittest
from pathlib import Path
from unittest.mock import patch

from starlette.requests import Request
from app import main


class PortForwardSelectorTests(unittest.TestCase):
    def test_selector_uses_lightweight_peer_snapshot_and_only_exposes_labels(self):
        call_log = []
        def fake_helper(action, payload=None, *, interface):
            call_log.append((action, payload, interface))
            if action == 'port_forward_list':
                return {'ok': True, 'items': []}
            if action == 'snapshot':
                return {'peers': [
                    {'name':'phone', 'vpn_address':'10.0.0.2/32', 'public_key':'PRIVATE-ID', 'remote_networks':[]},
                    {'name':'platon', 'vpn_address':'10.0.0.7/32', 'public_key':'PRIVATE-ID2', 'remote_networks':[]},
                    {'name':'site-to-site', 'vpn_address':'10.0.0.9/32', 'remote_networks':['192.168.1.0/24']},
                ]}
            self.fail('Unexpected helper action')
        request = Request({'type':'http','method':'GET','path':'/api/server/port-forwards','headers':[]})
        with patch.object(main,'run_helper',side_effect=fake_helper), \
             patch.object(main,'request_interface',return_value='wg0'):
            response = main.api_port_forwards(request)
        self.assertEqual(response['items'], [])
        self.assertEqual(response['peers'], [
            {'name':'phone','vpn_address':'10.0.0.2/32','remote_networks':[]},
            {'name':'platon','vpn_address':'10.0.0.7/32','remote_networks':[]},
            {'name':'site-to-site','vpn_address':'10.0.0.9/32','remote_networks':['192.168.1.0/24']},
        ])
        self.assertNotIn('PRIVATE-ID',str(response))
        self.assertIn(('snapshot',{'view':'peers'},'wg0'),call_log)

    def test_client_dropdown_does_not_use_server_snapshot_peers(self):
        js = (Path(__file__).resolve().parents[1] / 'app/static/js/app.js').read_text()
        self.assertIn('portForwardPeers=(data.peers||[])',js)
        self.assertNotIn('const peers=(snapshot.peers||[])',js)
        self.assertIn('renderPortForwardPeers()',js)
        self.assertIn("type==='site_to_site'",js)


if __name__=='__main__':
    unittest.main()
