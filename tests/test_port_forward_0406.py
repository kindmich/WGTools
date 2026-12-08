"""Safe in-memory iptables simulation. No real firewall or network changes."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from app.core.port_forward import _parse_wireguard, _specs, manage


class FakeNet:
    def __init__(self):
        self.chains = {}
        self.calls = []
        self.fail_on = None
        self.listener = ''

    def __call__(self, command):
        self.calls.append(command)
        if self.fail_on and self.fail_on(command):
            return 1, '', 'simulated iptables failure'
        if command[:2] == ['ip', '-j']:
            dev=command[-1]
            if dev != 'eth0':
                return 1, '', 'not found'
            return 0, '[{"addr_info":[{"family":"inet","local":"198.51.100.20"}]}]', ''
        if command[:3] == ['ip', 'link', 'show']:
            return (0,'','') if command[-1] in ('wg0','wg1') else (1,'','not found')
        if command[0] == 'ss':
            return 0, self.listener, ''
        if command[0] != 'iptables':
            return 127, '', 'unexpected command'
        table=command[3]
        op=command[4]
        chain=command[5]
        name=(table, chain)
        specs=self.chains.get(name)
        rule=command[6:]
        if op == '-S':
            if specs is None:
                return 1, '', 'chain missing'
            return 0, ('-N '+chain+'\n'+'\n'.join('-A '+chain+' '+' '.join(s) for s in specs)), ''
        if op == '-N':
            if specs is not None:return 1,'','already exists'
            self.chains[name]=[]
            return 0,'',''
        if op == '-C':
            if specs is not None and rule in specs:return 0,'',''
            return 1,'','not found'
        if op == '-I':
            # '-I CHAIN 1 <spec>'
            self.chains.setdefault(name,[]).insert(0,rule[1:])
            return 0,'',''
        if op == '-A':
            self.chains.setdefault(name,[]).append(rule)
            return 0,'',''
        if op == '-F':
            self.chains[name]=[]
            return 0,'',''
        return 1,'','unsupported'


class PortForwardTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.base=Path(self.tmp.name)
        self.conf=self.base/'wireguard'
        self.conf.mkdir()
        self.db=self.base/'wgtools.db'
        self.net=FakeNet()
        self.make_config()
        self.base_payload={
            'uplink':'eth0','public_ip':'198.51.100.20','protocol':'tcp',
            'external_port':25565,'peer_ip':'10.0.0.2','target_port':25565,
        }

    def make_config(self, key='peer-key-1'):
        (self.conf/'wg0.conf').write_text(f'''[Interface]
Address = 10.0.0.1/24
ListenPort = 51820
PrivateKey = hidden

[Peer]
PublicKey = {key}
AllowedIPs = 10.0.0.2/32
''')

    def call(self, action, payload=None, interface='wg0'):
        return manage(action, interface, payload, db_path=self.db, wg_dir=self.conf, run=self.net)

    def tearDown(self):
        self.tmp.cleanup()

    def test_creates_dnat_forward_and_reply_snat_without_touching_wireguard(self):
        before=(self.conf/'wg0.conf').read_text()
        result=self.call('port_forward_create', self.base_payload)
        self.assertTrue(result['ok'])
        self.assertEqual(result['active'],1)
        nat=self.net.chains[('nat','WGTOOLS-PF-DNAT')]
        self.assertIn('--to-destination',nat[0]);self.assertIn('10.0.0.2:25565',nat[0])
        forward=self.net.chains[('filter','WGTOOLS-PF-FWD')]
        self.assertEqual(len(forward),2)
        self.assertIn('--ctorigdst',forward[0])
        self.assertIn('198.51.100.20',forward[0])
        snat=self.net.chains[('nat','WGTOOLS-PF-SNAT')]
        self.assertIn('--to-source',snat[0]);self.assertIn('10.0.0.1',snat[0])
        self.assertEqual((self.conf/'wg0.conf').read_text(),before)
        items=self.call('port_forward_list')['items']
        self.assertEqual(len(items),1)
        self.assertNotIn('peer_key',items[0])

    def test_reconcile_is_idempotent(self):
        self.call('port_forward_create',self.base_payload)
        self.net.calls.clear()
        self.call('port_forward_reconcile')
        self.assertFalse(any(x[4]=='-F' for x in self.net.calls if x[0]=='iptables'))

    def test_duplicate_protocol_conflict(self):
        self.call('port_forward_create',self.base_payload)
        for protocol in ('tcp','both'):
            with self.assertRaisesRegex(ValueError,'already uses'):
                self.call('port_forward_create',{**self.base_payload,'protocol':protocol})
        self.call('port_forward_create',{**self.base_payload,'protocol':'udp'})
        self.assertEqual(len(self.call('port_forward_list')['items']),2)

    def test_disable_enable_and_delete(self):
        self.call('port_forward_create',self.base_payload)
        item=self.call('port_forward_list')['items'][0]
        self.assertEqual(self.call('port_forward_toggle',{'id':item['id'],'enabled':False})['active'],0)
        self.assertEqual(len(self.net.chains[('nat','WGTOOLS-PF-DNAT')]),0)
        self.assertEqual(self.call('port_forward_toggle',{'id':item['id'],'enabled':True})['active'],1)
        self.assertEqual(self.call('port_forward_delete',{'id':item['id']})['active'],0)
        self.assertFalse(self.call('port_forward_list')['items'])

    def test_deleted_peer_cannot_rebind_to_new_peer_using_same_ip(self):
        self.call('port_forward_create',self.base_payload)
        self.make_config('someone-else-key')
        result=self.call('port_forward_reconcile')
        self.assertEqual(result['active'],0)
        self.assertEqual(len(result['skipped']),1)
        self.assertEqual(len(self.net.chains[('nat','WGTOOLS-PF-DNAT')]),0)
        item=self.call('port_forward_list')['items'][0]
        self.assertFalse(item['valid_peer'])
        self.call('port_forward_toggle',{'id':item['id'],'enabled':False})
        with self.assertRaisesRegex(ValueError,'identity changed'):
            self.call('port_forward_toggle',{'id':item['id'],'enabled':True})

    def test_rejects_unassigned_ip_and_local_listener(self):
        with self.assertRaisesRegex(ValueError,'not assigned'):
            self.call('port_forward_create',{**self.base_payload,'public_ip':'198.51.100.33'})
        self.net.listener='tcp LISTEN 0 64 0.0.0.0:25565 0.0.0.0:*'
        with self.assertRaisesRegex(ValueError,'local service'):
            self.call('port_forward_create',self.base_payload)

    def test_rejects_foreign_peer_and_invalid_interface_and_privileged_port(self):
        for delta in ({'peer_ip':'10.0.0.3'}, {'uplink':'wg0'}, {'external_port':22},
                      {'public_ip':'127.0.0.1'}, {'protocol':'sctp'}):
            with self.assertRaises(ValueError):
                self.call('port_forward_create',{**self.base_payload,**delta})
        with self.assertRaises(ValueError):
            self.call('port_forward_create',self.base_payload,interface='wgrly1')

    def test_failures_rollback_database(self):
        self.net.fail_on=lambda cmd: cmd[:5]==['iptables','-w','-t','nat','-A']
        with self.assertRaises(RuntimeError):
            self.call('port_forward_create',self.base_payload)
        self.assertEqual(self.call('port_forward_list')['items'],[])
        self.net.fail_on=None

    def test_without_configuration_reconcile_does_not_touch_firewall(self):
        self.call('port_forward_reconcile')
        self.assertFalse(any(x[4] in ('-N','-I','-F','-A') for x in self.net.calls if x[0]=='iptables'))


if __name__ == '__main__':
    unittest.main()
