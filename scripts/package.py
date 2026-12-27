# SPDX-License-Identifier: GPL-3.0-only
"""Package explicitly listed files only. Never archive a working directory or its state."""
import gzip
import hashlib
import io
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT/'artifacts'
OUT.mkdir(exist_ok=True)
COMMON = ['README.md', 'LICENSE', 'THIRD_PARTY.md', 'deploy.py', 'docs/DEPLOY.md', 'docs/player.png']
DEPLOY = COMMON + ['dist/'+name for name in
                   ['manifest.json', 'emby.js', 'jellyfin.js', 'player.js', 'ass-kit.js', 'notices.zip']]


def archive(path, files, prefix):
    with zipfile.ZipFile(path, 'w', compression=zipfile.ZIP_DEFLATED) as out:
        for name in sorted(files):
            entry = zipfile.ZipInfo(prefix+name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            out.writestr(entry, (ROOT/name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED)


def pack():
    archive(OUT/'direct-play.zip', DEPLOY, 'direct-play/')
    with gzip.GzipFile(filename='', fileobj=io.BytesIO(), mode='wb', mtime=0) as gz:
        output = gz.fileobj
        with tarfile.open(mode='w', fileobj=gz, format=tarfile.USTAR_FORMAT) as tar:
            for name in sorted(DEPLOY):
                data = (ROOT/name).read_bytes()
                entry = tarfile.TarInfo('direct-play/'+name)
                entry.size = len(data)
                entry.mode = 0o644
                entry.mtime = 1704067200
                tar.addfile(entry, io.BytesIO(data))
    (OUT/'direct-play.tar.gz').write_bytes(output.getvalue())
    names = ['direct-play.tar.gz', 'direct-play.zip']
    sums = ''.join(hashlib.sha256((OUT/n).read_bytes()).hexdigest()+'  '+n+'\n' for n in names)
    (OUT/'SHA256SUMS').write_bytes(sums.encode('ascii'))
    print(sums, end='')


if __name__ == '__main__':
    pack()
