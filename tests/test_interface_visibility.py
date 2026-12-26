"""The interface manager must appear regardless of which API response arrives first."""
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class InterfaceVisibility(unittest.TestCase):
    @unittest.skipUnless(shutil.which('node'), 'Optional JS runtime not installed')
    def test_request_order_and_recovery(self):
        script = r"""
const assert = require('assert').strict;
const src = require('fs').readFileSync('app/static/js/app.js', 'utf8');
function extract(start, end) {
    const i = src.indexOf(start), j = src.indexOf(end, i);
    assert(i >= 0 && j > i);
    return src.slice(i, j);
}
const elements = {};
const $ = id => elements[id] ||= {hidden: true};
let ok = true;
const state = {
    page: 'server', $, esc: String, t: (key, fallback) => fallback,
    setHidden(id, hidden) { $(id).hidden = hidden; },
    renderInterfaceSwitcher() {},
    fetch: async () => ({ok, json: async () => ({interfaces: [{configured: true, name: 'wg0'}]})}),
};
const {load, update} = require('vm').runInNewContext(
    '(()=>{' + extract('function renderInterfaceManager()', 'async function toggleInterfaceMenu()') +
    extract('function updateServerTabActions()', 'function activateServerTab(') +
    'return {load:fetchInterfaces, update:updateServerTabActions}})()', state
);
(async () => {
    for (const interfacesFirst of [true, false]) {
        state.snapshot = null;
        state.interfacesData = {interfaces: []};
        state.activeServerTab = 'interface';
        update();
        if (interfacesFirst) await load();
        state.snapshot = {wireguard: {installed: true, config_exists: true}};
        update();
        if (!interfacesFirst) await load();
        assert.equal($('add-interface-button').hidden, false);
        assert.equal($('interface-manager-card').hidden, false);
        assert.match($('interface-manager-list').innerHTML, /wg0/);
        state.activeServerTab = 'routing';
        await load();
        assert.equal($('add-interface-button').hidden, true);
    }
    state.activeServerTab = 'interface';
    state.interfacesData = {interfaces: []};
    update();
    ok = false;
    assert.equal(await load(), null);
    assert.equal($('add-interface-button').hidden, true);
    ok = true;
    await load();
    assert.equal($('add-interface-button').hidden, false);
    state.snapshot.wireguard.installed = false;
    update();
    assert.equal($('interface-manager-card').hidden, true);
})().catch(err => { console.error(err); process.exitCode = 1; });
"""
        subprocess.run(['node', '-e', script], cwd=ROOT, timeout=15, check=True)
