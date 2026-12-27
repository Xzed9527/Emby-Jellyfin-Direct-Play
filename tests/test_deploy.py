# SPDX-License-Identifier: GPL-3.0-only
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import deploy


class Installer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.release = deploy.Release(deploy.ROOT/'dist')

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.state = self.root/'backup'
        self.sites = {}
        for site, fingerprint in [('emby', b'apploader.js'), ('jellyfin', b'reactRoot jellyfin.bundle.js')]:
            folder = self.root/site
            folder.mkdir()
            html = b'\xef\xbb\xbf<html>\r\n<body>'+fingerprint+b'</body>\r\n</html>'
            index = folder/'index.html'
            index.write_bytes(html)
            self.sites[site] = index, html

    def plans(self, remove=False):
        return [deploy.Plan(site, deploy.Local(index.parent), None if remove else self.release)
                for site, (index, _) in self.sites.items()]

    def test_install_repair_and_uninstall_preserve_edits(self):
        plans = self.plans()
        self.assertFalse(self.state.exists())
        deploy.apply(plans, self.state)
        self.assertTrue(all(p.ready() for p in self.plans()))
        self.assertEqual(len(list(self.state.iterdir())), 2)
        for index, _ in self.sites.values():
            self.assertEqual(index.read_bytes().count(deploy.START), 1)
            (index.parent/self.release.prefix/'player.js').write_bytes(b'truncated')
        fix = self.plans()
        for p in fix:
            self.assertEqual(list(p.writes), [self.release.prefix+'/player.js'])
        deploy.apply(fix, self.state)
        self.assertTrue(all(p.ready() for p in self.plans()))
        for index, _ in self.sites.values():
            index.write_bytes(index.read_bytes()+b'<!-- another plugin -->')
        deploy.apply(self.plans(remove=True), self.state)
        for index, html in self.sites.values():
            self.assertEqual(index.read_bytes(), html+b'<!-- another plugin -->')
        self.assertTrue(all(p.ready() for p in self.plans(remove=True)))

    def test_new_release_and_rollback(self):
        deploy.apply(self.plans(), self.state)
        old = self.sites['emby'][0].read_bytes()
        with patch.object(self.release, 'prefix', 'direct-play-3.0.0-f1a2'):
            deploy.apply(self.plans(), self.state)
            self.assertIn(b'direct-play-3.0.0-f1a2', self.sites['emby'][0].read_bytes())
        deploy.apply(self.plans(), self.state)
        self.assertEqual(self.sites['emby'][0].read_bytes(), old)

    def test_failed_second_switch_rolls_back_first(self):
        plans = self.plans()
        real = plans[1].target.write

        def fail_index(name, data, previous=None):
            if name == deploy.INDEX:
                raise OSError('read-only index')
            real(name, data, previous)

        with patch.object(plans[1].target, 'write', fail_index):
            with self.assertRaises(OSError):
                deploy.apply(plans, self.state)
        for index, html in self.sites.values():
            self.assertEqual(index.read_bytes(), html)

    def test_concurrent_edit_wins(self):
        plans = self.plans()
        index, _ = self.sites['jellyfin']
        index.write_bytes(b'changed by another process')
        with self.assertRaises(deploy.Error):
            deploy.apply(plans, self.state)
        self.assertEqual(index.read_bytes(), b'changed by another process')
        self.assertEqual(self.sites['emby'][0].read_bytes(), self.sites['emby'][1])

    def test_reject_foreign_loader_and_wrong_site(self):
        _, html = self.sites['emby']
        for suffix in [b'emby-original-boot', deploy.START, deploy.START+b'custom'+deploy.END,
                       deploy.END+deploy.START, self.release.marker('jellyfin'), self.release.marker('emby')*2]:
            with self.assertRaises(deploy.Error):
                deploy.patch('emby', html+suffix, b'')
        with self.assertRaises(deploy.Error):
            deploy.patch('jellyfin', html, b'')

    def test_reject_damaged_release(self):
        dest = self.root/'dist'
        shutil.copytree(deploy.ROOT/'dist', dest)
        (dest/'player.js').write_bytes(b'incomplete')
        with self.assertRaises(deploy.Error):
            deploy.Release(dest)

    def test_preflight_invalid_site_does_not_change_other(self):
        (self.root/'jellyfin/index.html.gz').write_bytes(b'other')
        with self.assertRaises(deploy.Error):
            deploy.apply(self.plans(), self.state)
        self.assertEqual(list((self.root/'emby').iterdir()), [self.sites['emby'][0]])

    def test_keep_backups_outside_public_tree(self):
        with self.assertRaises(deploy.Error):
            deploy.apply(self.plans(), self.root/'emby/private')

    def test_symlinks(self):
        try:
            (self.root/'emby'/self.release.prefix).symlink_to(self.root, target_is_directory=True)
        except OSError:
            self.skipTest('Creating symlinks is unavailable')
        with self.assertRaises(deploy.Error):
            self.plans()


if __name__ == '__main__':
    unittest.main()
