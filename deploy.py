#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Install the same player in one or both Web clients. Requires Python 3.8+."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
SEARCH = {
    'emby': ['/system/dashboard-ui', '/opt/emby-server/system/dashboard-ui'],
    'jellyfin': ['/jellyfin/jellyfin-web', '/usr/share/jellyfin/web', '/usr/share/jellyfin/web-client'],
}
START = b'<!-- ejdp:start -->'
END = b'<!-- ejdp:end -->'
INDEX = 'index.html'


class Error(Exception):
    pass


def require(ok, message):
    if not ok:
        raise Error(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def sri(data):
    return 'sha384-' + base64.b64encode(hashlib.sha384(data).digest()).decode()


class Release:
    def __init__(self, folder):
        manifest = json.loads((folder/'manifest.json').read_bytes())
        self.version = manifest['version']
        require(re.fullmatch(r'\d+\.\d+\.\d+', self.version), 'Invalid version')
        self.files = {}
        for name in ['player.js', 'ass-kit.js', 'notices.zip', 'emby.js', 'jellyfin.js']:
            data = (folder/name).read_bytes()
            entry = manifest['files'][name]
            require(sha(data) == entry['sha256'] and sri(data) == entry['sri'], 'Damaged package: '+name)
            self.files[name] = data
        for site in SEARCH:
            require(sri(self.files['player.js']).encode() in self.files[site+'.js'], 'Player integrity mismatch')
        require(sri(self.files['ass-kit.js']).encode() in self.files['player.js'], 'Subtitle integrity mismatch')
        suffix = sha(json.dumps(manifest, sort_keys=True).encode())[:16]
        self.prefix = 'direct-play-' + self.version + '-' + suffix

    def resources(self, site):
        return {self.prefix+'/'+n: self.files[n] for n in (site+'.js', 'player.js', 'ass-kit.js', 'notices.zip')}

    def marker(self, site):
        name = site+'.js'
        tag = '<script id="{}-original-boot" src="{}/{}" defer integrity="{}"></script>'.format(
            site, self.prefix, name, sri(self.files[name]))
        return START + tag.encode() + END


def patch(site, html, marker):
    """Only edit our own marker. Keep all other bytes, including BOMs and newlines."""
    require(len(html) < 8*1024*1024 and html.count(START) == html.count(END) <= 1,
            'Unexpected index.html or duplicate markers')
    if START in html:
        left, _, tail = html.partition(START)
        owned, end, right = tail.partition(END)
        pattern = (r'<script id="{0}-original-boot" src="direct-play-[\d.]+-[a-f0-9]+/{0}.js" '
                   r'defer integrity="sha384-[A-Za-z0-9+/=]+"></script>').format(site)
        require(end and re.fullmatch(pattern.encode(), owned), 'Unrecognized content inside marker')
        html = left + right
    identity = b'apploader.js' in html if site == 'emby' else b'reactRoot' in html and b'jellyfin.bundle.js' in html
    require(identity and html.lower().count(b'</body>') == 1, 'Unexpected '+site+' Web client')
    require(b'-original-boot' not in html and b'ejdp:' not in html,
            'Another player loader exists. Remove that integration first.')
    pos = html.lower().index(b'</body>')
    return html[:pos] + marker + html[pos:]


class Local:
    def __init__(self, directory):
        self.root = Path(directory).resolve(strict=True)
        self.label = str(self.root)
        require(self.root.is_dir(), 'Expected a Web directory')

    def path(self, name):
        path = self.root/name
        require(not path.is_symlink() and not path.parent.is_symlink() and
                self.root in path.resolve().parents, 'Unsafe Web path: '+name)
        return path

    def read(self):
        path = self.path(INDEX)
        require(path.is_file(), 'Missing index.html')
        return path.read_bytes()

    def hashes(self, names):
        out = {}
        for name in names:
            path = self.path(name)
            if path.exists():
                require(path.is_file(), 'Not a regular file: '+name)
                out[name] = sha(path.read_bytes())
        return out

    def write(self, name, data, previous=None):
        path = self.path(name)
        if path.parent != self.root:
            path.parent.mkdir(mode=0o755, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
            tmp = Path(f.name)
            try:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
                f.close()
                if previous is not None:
                    require(self.read() == previous, 'index.html changed during deployment')
                    old = path.stat()
                    if hasattr(os, 'geteuid') and os.geteuid() == 0:
                        os.chown(tmp, old.st_uid, old.st_gid)
                    tmp.chmod(stat.S_IMODE(old.st_mode) & 0o777)
                else:
                    tmp.chmod(0o644)
                os.replace(tmp, path)
            finally:
                if tmp.exists():
                    tmp.unlink()


class Container:
    """Use the pinned container ID throughout. Arguments never enter shell source."""
    def __init__(self, site, name, web_root):
        require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', name), 'Invalid container name')
        self.cli = shutil.which('docker') or '/usr/local/bin/docker'
        self.cid = self.run('container', 'inspect', '-f', '{{.Id}}', name).decode().strip()
        require(re.fullmatch('[0-9a-f]{64}', self.cid), 'Invalid container ID')
        candidates = SEARCH[site]
        if web_root:
            require(web_root.startswith('/') and '..' not in web_root.split('/'), 'Expected absolute container path')
            candidates = [web_root]
        self.root = self.shell('for d do if test -f "$d/index.html"; then printf "%s" "$d"; exit 0; fi; done',
                               *candidates).decode()
        require(self.root, 'Web directory not found. Supply --'+site+'-root /path/inside/container')
        self.label = name+' '+self.root

    def run(self, *args, data=b''):
        proc = subprocess.run([self.cli, *args], input=data, capture_output=True, timeout=90)
        if proc.returncode:
            raise Error(proc.stderr.decode(errors='replace').strip()[:500] or
                        'Docker operation failed. Check permissions and whether the Web directory is writable.')
        return proc.stdout

    def shell(self, script, *args, data=b''):
        return self.run('exec', '-i', '--user', '0:0', self.cid, 'sh', '-ec', script, 'ejdp', *args, data=data)

    def read(self):
        return self.shell('cd "$1"; test ! -L index.html && test -f index.html && cat index.html', self.root)

    def hashes(self, names):
        result = self.shell(r"""
cd "$1"; shift
for f do
    test ! -L "$f" && test ! -L "$(dirname "$f")" || exit 1
    if test -e "$f"; then test -f "$f"; sha256sum "$f"; fi
done
""", self.root, *names)
        return {name: digest for digest, name in (line.split() for line in result.decode().splitlines())}

    def write(self, name, data, previous=None):
        self.shell(r"""
cd "$1"; f=$2; d=$(dirname "$f")
umask 022
test ! -L "$f"; test ! -L "$d"
if test ! -d "$d"; then mkdir "$d"; fi
tmp=$(mktemp "$d/.ejdp-XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
cat > "$tmp"
test "$(sha256sum "$tmp" | cut -d ' ' -f 1)" = "$3"
if test "$f" = index.html; then
    test -f "$f"; test ! -L "$f"
    chown "$(stat -c '%u:%g' "$f")" "$tmp"
    chmod "$(stat -c '%a' "$f")" "$tmp"
    test "$(sha256sum "$f" | cut -d ' ' -f 1)" = "$4"
else
    chmod 644 "$tmp"
fi
mv -f "$tmp" "$f"
trap - EXIT
""", self.root, name, sha(data), sha(previous) if previous is not None else '', data=data)


class Plan:
    def __init__(self, site, target, release):
        self.site, self.target = site, target
        self.before = target.read()
        require(not target.hashes(['index.html.gz', 'index.html.br']),
                'Precompressed HTML detected. Use a Web directory without stale .gz/.br copies.')
        marker = release.marker(site) if release else b''
        self.after = patch(site, self.before, marker)
        self.assets = release.resources(site) if release else {}
        current = target.hashes(self.assets) if self.assets else {}
        self.writes = {n: data for n, data in self.assets.items() if current.get(n) != sha(data)}

    def ready(self):
        return self.before == self.after and not self.writes

    def backup(self, state):
        if self.before == self.after:
            return
        state.mkdir(mode=0o700, parents=True, exist_ok=True)
        path = state/(self.site+'-'+sha(self.before)+'.html')
        if not path.exists():
            with path.open('xb') as f:
                f.write(self.before)
        require(not path.is_symlink() and path.read_bytes() == self.before, 'Invalid backup')

    def stage(self):
        for name, data in self.writes.items():
            self.target.write(name, data)
        if self.writes:
            expected = {n: sha(data) for n, data in self.assets.items()}
            require(self.target.hashes(self.assets) == expected, 'Resource verification failed')


def apply(plans, state):
    for p in plans:
        if isinstance(p.target, Local):
            require(p.target.root not in (state, *state.parents), 'Keep --state-dir outside the Web root')
    for p in plans:
        p.backup(state)
    for p in plans:
        p.stage()
    attempted = []
    try:
        for p in plans:
            if p.before != p.after:
                attempted.append(p)
                p.target.write(INDEX, p.after, p.before)
            require(p.target.read() == p.after, 'Index verification failed for '+p.site)
    except (Exception, KeyboardInterrupt):
        for p in reversed(attempted):
            try:
                current = p.target.read()
                if current == p.after:
                    p.target.write(INDEX, p.before, p.after)
                require(p.target.read() == p.before, 'Other edits detected')
            except Exception as exc:
                print('Inspect', p.site, 'manually. Backups in', state, exc, file=sys.stderr)
        raise


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('install', 'status', 'uninstall'))
    for site in SEARCH:
        group = parser.add_mutually_exclusive_group()
        group.add_argument('--'+site, metavar='CONTAINER', help=site+' Docker container name')
        group.add_argument('--'+site+'-dir', type=Path, metavar='DIR', help='Local '+site+' Web directory')
        parser.add_argument('--'+site+'-root', metavar='PATH', help='Override Web directory inside container')
    parser.add_argument('--state-dir', type=Path, default=ROOT/'.state', help='Private backup directory')
    parser.add_argument('--dry-run', action='store_true', help='Check and describe without writing')
    args = parser.parse_args(argv)
    plans = []
    release = None if args.action == 'uninstall' else Release(ROOT/'dist')
    for site in SEARCH:
        name, folder, web = (getattr(args, site+s) for s in ('', '_dir', '_root'))
        require(not web or name, '--'+site+'-root requires --'+site)
        if not (name or folder):
            continue
        target = Local(folder) if folder else Container(site, name, web)
        plans.append(Plan(site, target, release))
    if not plans:
        parser.error('Select --emby, --jellyfin or a local Web directory')
    for p in plans:
        label = 'v'+release.version if release else 'remove loader'
        detail = ('OK' if p.ready() else '{} asset(s) to write, index {}'.format(
            len(p.writes), 'unchanged' if p.before == p.after else 'to update'))
        print('[{}] {} | {} | {}'.format(p.site, p.target.label, label, detail))
    ready = all(p.ready() for p in plans)
    if args.action == 'status':
        return 0 if ready else 2
    if not args.dry_run and not ready:
        apply(plans, args.state_dir.resolve())
        print('Verified. Reload the Web client.')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (Error, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print('Error:', exc, file=sys.stderr)
        sys.exit(1)
