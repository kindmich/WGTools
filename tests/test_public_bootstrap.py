"""Simulate the public GitHub tag archive installation handoff without host changes."""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class PublicInstallerSmokeTest(unittest.TestCase):
    def test_latest_release_resolves_and_runs_tagged_installer(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            src = base / 'WGTools-0.40.4'
            installer = src / 'scripts' / 'install.sh'
            installer.parent.mkdir(parents=True)
            # This stub is executed *instead* of the privileged installer.
            installer.write_text('#!/bin/sh\nprintf "ok" > "$INSTALL_SMOKE_MARKER"\n')
            installer.chmod(0o755)
            archive = base / 'source.tar.gz'
            with tarfile.open(archive, 'w:gz') as f:
                f.add(src, arcname='WGTools-0.40.4')

            fake_bin = base / 'bin'
            fake_bin.mkdir()
            curl = fake_bin / 'curl'
            curl.write_text('''#!/usr/bin/env python3
import os, pathlib, shutil, sys
args=sys.argv[1:]
url=next(a for a in args if a.startswith("https://"))
if url.endswith('/releases/latest'):
    print('https://github.com/KindMich/WGTools/releases/tag/v0.40.4')
else:
    if not url.endswith('/archive/refs/tags/v0.40.4.tar.gz'):
        sys.exit('Unexpected download URL: '+url)
    shutil.copyfile(os.environ['INSTALL_SMOKE_ARCHIVE'], args[args.index('-o') + 1])
''')
            curl.chmod(0o755)
            bootstrap = base / 'install.sh'
            raw = (ROOT / 'install.sh').read_text()
            # Bypass root check only in this throwaway test copy; never alter the public script.
            self.assertIn('if [[ ${EUID} -ne 0 ]]; then', raw)
            bootstrap.write_text(raw.replace('if [[ ${EUID} -ne 0 ]]; then', 'if [[ 0 -ne 0 ]]; then'))
            marker = base / 'installed.marker'
            env = {**os.environ, 'PATH':str(fake_bin)+os.pathsep+os.environ['PATH'],
                   'INSTALL_SMOKE_ARCHIVE':str(archive),'INSTALL_SMOKE_MARKER':str(marker)}
            env.pop('WGTOOLS_REF', None)
            completed = subprocess.run(['bash',str(bootstrap)],capture_output=True,text=True,env=env,timeout=15)
            self.assertEqual(completed.returncode,0,completed.stdout+'\n'+completed.stderr)
            self.assertEqual(marker.read_text(),'ok')
            self.assertIn('Downloading WGTools source: v0.40.4',completed.stdout)


if __name__ == '__main__':
    unittest.main()
