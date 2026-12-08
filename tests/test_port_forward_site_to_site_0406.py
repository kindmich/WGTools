"""Regression tests: a Site-to-Site forwards only to a network owned by its peer."""
from __future__ import annotations
import sqlite3
import tempfile
import unittest
from pathlib import Path
from app.core.port_forward import manage
from test_port_forward_0406 import FakeNet

class SiteForwardTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base=Path(self.tmp.name)
        self.wg_dir=self.base/'wg'
        self.wg_dir.mkdir()
        self.db=self.base/'test.sqlite'
        self.net=FakeNet()
        self.set_config()
        self.payload=dict(uplink='eth0', public_ip='198.51.100.20', protocol='tcp',
            external_port=25565, target_port=25565, target_type='site_to_site',
            peer_ip='10.0.0.4', target_ip='10.10.0.55')

    def set_config(self, nets='10.10.0.0/24', identity='site-key-1', other=''):
        (self.wg_dir/'wg0.conf').write_text(f'''[Interface]
Address = 10.0.0.1/24
PrivateKey = hidden

[Peer]
PublicKey = regular-key
AllowedIPs = 10.0.0.2/32

[Peer]
PublicKey = {identity}
AllowedIPs = 10.0.0.4/32, {nets}
{other}
''')

    def call(self,action,payload=None):
        return manage(action,'wg0',payload,db_path=self.db,wg_dir=self.wg_dir,run=self.net)

    def test_s2s_dnat_is_remote_host_not_peer(self):
        self.assertEqual(self.call('port_forward_create',self.payload)['active'],1)
        dn=self.net.chains[('nat','WGTOOLS-PF-DNAT')][0]
        self.assertIn('10.10.0.55:25565',dn)
        self.assertNotIn('10.0.0.4:25565',dn)
        for chain in [('filter','WGTOOLS-PF-FWD'),('nat','WGTOOLS-PF-SNAT')]:
            self.assertTrue(any('10.10.0.55' in spec for spec in self.net.chains[chain]))
        self.assertTrue(self.call('port_forward_list')['items'][0]['valid_peer'])

    def test_non_sites_cannot_target_remote_hosts(self):
        with self.assertRaisesRegex(ValueError,'Destination is not within'):
            self.call('port_forward_create',{**self.payload,'target_type':'client'})
        with self.assertRaisesRegex(ValueError,'Destination is not within'):
            self.call('port_forward_create',{**self.payload,'target_type':'client','peer_ip':'10.0.0.2','target_ip':'10.10.0.55'})

    def test_s2s_rejects_ip_outside_route_and_other_peers(self):
        for address in ['10.11.0.10','10.0.0.2','10.0.0.4','192.168.1.1','127.0.0.1','10.10.0.0','10.10.0.255']:
            with self.subTest(address=address),self.assertRaises(ValueError):
                self.call('port_forward_create',{**self.payload,'target_ip':address})

    def test_overlap_rejects_wrong_peer_and_allows_correct_owner(self):
        # A more-specific prefix belongs to a different peer, so no forward via this peer.
        self.set_config(other='\n[Peer]\nPublicKey = other-site\nAllowedIPs = 10.0.0.5/32, 10.10.0.0/25')
        with self.assertRaises(ValueError):
            self.call('port_forward_create',self.payload)
        self.assertEqual(self.call('port_forward_create',{**self.payload,'target_ip':'10.10.0.180'})['active'],1)

    def test_reconciliation_disables_removed_remote_network_or_rekey(self):
        self.call('port_forward_create',self.payload)
        self.set_config(nets='10.12.0.0/24')
        self.assertEqual(self.call('port_forward_reconcile')['active'],0)
        self.assertEqual(len(self.net.chains[('nat','WGTOOLS-PF-DNAT')]),0)
        self.assertFalse(self.call('port_forward_list')['items'][0]['valid_peer'])
        self.set_config()
        self.assertEqual(self.call('port_forward_reconcile')['active'],1)
        self.set_config(identity='new-site-key')
        self.assertEqual(self.call('port_forward_reconcile')['active'],0)
        item=self.call('port_forward_list')['items'][0]
        with self.assertRaisesRegex(ValueError,'identity changed'):
            self.call('port_forward_toggle',{'id':item['id'],'enabled':True})

    def test_upgrade_existing_0406_database(self):
        c=sqlite3.connect(self.db)
        c.execute('''CREATE TABLE port_forwards(id TEXT PRIMARY KEY, interface TEXT NOT NULL,
            public_ip TEXT NOT NULL, uplink TEXT NOT NULL, protocol TEXT NOT NULL,
            external_port INTEGER NOT NULL,peer_ip TEXT NOT NULL,peer_key TEXT NOT NULL,
            target_port INTEGER NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL)''')
        c.execute('''INSERT INTO port_forwards VALUES ('old','wg0','198.51.100.20','eth0','tcp',12345,
            '10.0.0.2','regular-key',8080,0,1)''')
        c.commit();c.close()
        item=self.call('port_forward_list')['items'][0]
        self.assertEqual(item['target_type'],'client')
        self.assertEqual(item['target_ip'],'')
        self.assertTrue(item['valid_peer'])
        self.assertEqual(self.call('port_forward_reconcile')['active'],0)

if __name__ == '__main__': unittest.main()

class PortForwardAddressDetectionTests(unittest.TestCase):
    def test_detects_only_public_ip_of_selected_interface(self):
        def run(command):
            if command[:2]==['ip','-j']:
                return 0, '[{"addr_info":[{"family":"inet","local":"10.10.10.118"},{"family":"inet","local":"8.8.8.8"},{"family":"inet","local":"1.1.1.1"}]}]', ''
            self.fail('Unexpected command')
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            result=manage('port_forward_uplink_ips','wg0',{'uplink':'eth0'},db_path=root/'test.db',wg_dir=root,run=run)
            self.assertEqual(result['addresses'], ['1.1.1.1','8.8.8.8'])
            self.assertFalse((root/'test.db').exists())

    def test_rejects_vpn_uplink(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            with self.assertRaisesRegex(ValueError,'physical uplink'):
                manage('port_forward_uplink_ips','wg0',{'uplink':'wg0'},db_path=root/'test.db',wg_dir=root)
