"""RC5: public-IP helper dispatch and actual WireGuard Site-to-Site selection."""
from __future__ import annotations
import unittest
from pathlib import Path
from unittest.mock import patch
from starlette.requests import Request
from app import main
from app.core import helper

class SelectorRC5Tests(unittest.TestCase):
    def test_public_ip_endpoint_reaches_registered_action(self):
        self.assertIn('port_forward_uplink_ips', helper.ALLOWED_ACTIONS)
        request=Request({'type':'http','method':'GET','path':'/api/server/port-forwards/uplink-addresses','headers':[]})
        with patch.object(main,'request_interface',return_value='wg0'),patch.object(main,'run_helper',return_value={'ok':True,'addresses':['8.8.8.8']}) as call:
            data=main.api_port_forward_uplink_addresses(request,uplink='eth0')
        self.assertEqual(data['addresses'],['8.8.8.8'])
        call.assert_called_once_with('port_forward_uplink_ips',{'uplink':'eth0'},interface='wg0')

    def test_actual_config_contains_s2s_and_normal_peer_with_no_key_leakage(self):
        fixture={
            'config':{
                'interface':{'address':'10.0.0.1/24'},
                'peers':[
                    {'name':'phone','vpn_address':'10.0.0.3/32','public_key':'SECRET-ONE','allowed_ips':['10.0.0.3/32']},
                    {'name':'owrt_work','vpn_address':'10.0.0.4/32','public_key':'SECRET-TWO','allowed_ips':['10.10.0.0/24','10.0.0.4/32']},
                    {'name':'other_site','public_key':'SECRET-THREE','allowed_ips':['10.0.0.5/32','192.168.88.0/24']},
                ],
            },
            'peers':[],
        }
        res=main._port_forward_selector_peers(fixture)
        self.assertEqual(len(res),3)
        self.assertEqual(res[0]['remote_networks'],[])
        self.assertEqual(res[1]['remote_networks'],['10.10.0.0/24'])
        self.assertEqual(res[2]['vpn_address'],'10.0.0.5/32')
        self.assertEqual(res[2]['remote_networks'],['192.168.88.0/24'])
        self.assertNotIn('SECRET',str(res))

    def test_live_endpoint_sanitizes_realistic_snapshot(self):
        fixture={'config':{'interface':{'address':'10.0.0.1/24'},'peers':[
            {'name':'owrt_work','allowed_ips':['10.0.0.4/32','10.10.0.0/24'],'public_key':'PRIVATEKEY'}]},'peers':[]}
        def fake_helper(action,payload=None,*,interface):
            if action=='port_forward_list':return {'ok':True,'items':[]}
            if action=='snapshot':return fixture
            raise AssertionError(action)
        request=Request({'type':'http','method':'GET','path':'/api/server/port-forwards','headers':[]})
        with patch.object(main,'request_interface',return_value='wg0'),patch.object(main,'run_helper',side_effect=fake_helper):
            res=main.api_port_forwards(request)
        self.assertEqual(res['peers'],[{'name':'owrt_work','vpn_address':'10.0.0.4/32','remote_networks':['10.10.0.0/24']}])
        self.assertNotIn('PRIVATEKEY',str(res))

    def test_frontend_has_target_choice_and_clear_error(self):
        root=Path(__file__).resolve().parents[1]
        js=(root/'app/static/js/app.js').read_text()
        html=(root/'app/templates/server.html').read_text()
        self.assertIn('const isSite=type',js)
        self.assertIn("portForwardPeers=(data.peers||[])",js)
        self.assertIn('pf.no_site_peers',js)
        self.assertIn('pf-submit-note',html)
        self.assertIn('pf-peer-help',html)

if __name__=='__main__':unittest.main()
