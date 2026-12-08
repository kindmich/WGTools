"""RC7 regressions: WireGuard disabled keepalive and Site-to-Site IP hint."""
from __future__ import annotations
import json
import runpy
import shutil
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]

class RC7Fixes(unittest.TestCase):
    def test_wg_dump_disabled_keepalive(self):
        ns=runpy.run_path(str(ROOT/'scripts/wgtools-helper'),run_name='wgtools_rc7_test')
        runtime=ns['wg_dump']
        real=runtime.__globals__['run']
        dump=('PRIVATE\tPUBLIC\t51820\toff\n'
              'pub1\t(none)\t(none)\t10.99.99.2/32\t0\t25\t50\toff\n'
              'pub2\t(none)\t(none)\t10.99.99.3/32\t0\t25\t50\t25\n')
        try:
            runtime.__globals__['run']=lambda argv:(0,dump,'')
            with patch.object(shutil,'which',return_value='/usr/bin/wg'):
                peers=runtime('wgtest0')['peers']
            self.assertEqual(peers['pub1']['persistent_keepalive_runtime'],0)
            self.assertEqual(peers['pub2']['persistent_keepalive_runtime'],25)
        finally:
            runtime.__globals__['run']=real

    @unittest.skipUnless(shutil.which('node'),'Node.js not installed')
    def test_site_to_site_example_is_inside_advertised_ipv4_network(self):
        src=(ROOT/'app/static/js/app.js').read_text()
        function='  function portForwardExampleIp(networks){'+src.split('  function portForwardExampleIp(networks){',1)[1].split('  function renderPortForwardPeers(){',1)[0]
        cases=[(['10.10.5.0/24'],'10.10.5.'),(['192.168.0.0/16'],'192.168.'),(['10.0.0.4/32'],'10.0.0.4'),(['10.10.0.0/31'],'10.10.0.'),(['bad'],'')]
        script=function+'\nconsole.log(JSON.stringify('+json.dumps([[p,v] for p,v in cases])+'.map(([x])=>portForwardExampleIp(x))));'
        p=subprocess.run([shutil.which('node'),'-e',script],text=True,capture_output=True,timeout=10)
        self.assertEqual(p.returncode,0,p.stderr)
        results=json.loads(p.stdout)
        self.assertTrue(results[0].startswith('10.10.5.'))
        self.assertIn(int(results[0].split('.')[-1]),range(1,255))
        self.assertTrue(results[1].startswith('192.168.'))
        self.assertEqual(results[2],'10.0.0.4')
        self.assertTrue(results[3].startswith('10.10.0.'))
        self.assertEqual(results[4],'')

    def test_example_never_populates_target_field(self):
        js=(ROOT/'app/static/js/app.js').read_text()
        self.assertIn('input.placeholder=selected?portForwardExampleIp',js)
        self.assertNotIn('input.value=portForwardExampleIp',js)

if __name__=='__main__':
    unittest.main()
