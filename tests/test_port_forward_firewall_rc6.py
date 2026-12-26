"""Regression: rendering existing Firewall rules must not block Port Forwarding UI."""
from __future__ import annotations
import json
import shutil
import subprocess
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / "app/static/js/app.js"


class FirewallDoesNotBlockPortForwards(unittest.TestCase):
    def test_nonempty_firewall_template_has_no_undefined_via(self):
        src = JS.read_text(encoding="utf-8")
        body = src.split("  function renderFirewall(d){", 1)[1].split("  function openRouteEditor(", 1)[0]
        self.assertNotIn("${via}", body)
        self.assertIn("${esc(destination)}</td>", body)

    @unittest.skipUnless(shutil.which("node"), "Optional JS runtime not installed")
    def test_firewall_with_rules_renders_before_port_forward_loader(self):
        src = JS.read_text(encoding="utf-8")
        firewall = "  function renderFirewall(d){" + src.split("  function renderFirewall(d){", 1)[1].split("  function openRouteEditor(", 1)[0]
        server = "  function renderServer(d){" + src.split("  function renderServer(d){", 1)[1].split("  // Native VPS port forwards.", 1)[0]
        script = """
const elements = {};
const $ = id => elements[id] ||= {innerHTML:'',classList:{},textContent:'',hidden:false};
const t = (key,fallback) => fallback || key;
const esc = value=>String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const commandAction = command=>String(command || '').includes('ACCEPT') ? 'ACCEPT' : '—';
const firewallTypeText = item=>item.category;
const interfacesData={interfaces:[]}; let activeServerTab='routing',loaded=0,loadPortForwardsTask=null,lastPortForwardLoad=0;
function setHidden(){} function renderInterfaceManager(){} function renderRoutes(){} function renderDiagnostics(){} function updateServerTabActions(){};
function loadPortForwards(){loaded++;}
""" + firewall + server + """
const data={wireguard:{installed:true,config_exists:true},config:{interface:{address:'10.0.0.1/24'},detected:{}},interface:'wg0',system:{ip_forwarding:true,default_uplink:'enp6s18'},firewall_items:[
  {category:'server',command:'iptables -A FORWARD -i wg0 -j ACCEPT',editable:false},
  {category:'access',access:{source:'10.0.0.4/32',destination:'10.10.0.0/24',action:'REJECT'},editable:false},
  {category:'advanced',command:'iptables -t nat -A POSTROUTING -j MASQUERADE',editable:false}
]};
renderServer(data);
console.log(JSON.stringify({rendered:elements['firewall-body'].innerHTML,loaded}));
"""
        result = subprocess.run([shutil.which('node'), '-e', script], text=True, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        result_obj = json.loads(result.stdout)
        self.assertEqual(result_obj['rendered'].count('<tr>'), 3)
        self.assertIn('10.10.0.0/24', result_obj['rendered'])
        self.assertEqual(result_obj['loaded'], 1)

if __name__ == '__main__':
    unittest.main()
