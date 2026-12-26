"""Offline checks for the update comparison and project links."""
import runpy
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


class UpdateLinks(unittest.TestCase):
    def test_release_comparison(self):
        helper = runpy.run_path(str(ROOT / 'scripts/wgtools-helper'))
        release = helper['_release_payload']
        cases = [
            ('0.30.0', True), ('0.40.0', True), ('0.40.7', True),
            ('0.40.8', False), ('0.40.9', False),
        ]
        for current, available in cases:
            with self.subTest(current=current), patch.dict(
                release.__globals__, _current_wgtools_version=lambda: current
            ):
                data = release({'tag_name': 'v0.40.8'})
                self.assertEqual(data['update_available'], available)
                self.assertEqual(data['release_url'], 'https://github.com/kindmich/WGTools/releases/tag/v0.40.8')
        for flag in ('draft', 'prerelease'):
            with self.subTest(flag=flag), self.assertRaises(RuntimeError):
                release({'tag_name': 'v0.40.9', flag: True})

    def test_project_links(self):
        html = (ROOT / 'app/templates/settings.html').read_text()
        for suffix in ('', '/releases'):
            self.assertIn(f'href="https://github.com/kindmich/WGTools{suffix}"', html)
