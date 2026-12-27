# SPDX-License-Identifier: GPL-3.0-only
"""Collect license texts, build notes and exact upstream sources from the locked packages."""
from pathlib import Path
import json
import zipfile

root = Path(__file__).resolve().parents[1]
lock = json.loads((root/'package-lock.json').read_bytes())['packages']
out = root/'dist'/'notices.zip'

def put(z, name, data):
    info = zipfile.ZipInfo(name)
    info.external_attr = 0o644 << 16
    z.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)

with zipfile.ZipFile(out,'w') as z:
    for n in ['LICENSE', 'THIRD_PARTY.md']:
        put(z, n, (root/n).read_bytes())
    for path in sorted((root/'licenses').iterdir()):
        if path.is_file():
            put(z,'licenses/'+path.name,path.read_bytes())
    for k,v in sorted(lock.items()):
        if not k or v.get('dev') or k.startswith('node_modules/@esbuild/') or k.startswith('node_modules/@types/'):
            continue
        name=k.split('node_modules/')[-1]
        folder=root/k
        if not folder.is_dir():
            raise SystemExit('Missing package '+name)
        selected=[p for p in folder.iterdir() if p.is_file() and p.name.lower().startswith(('license','copying','notice'))]
        if not selected:
            fallback={'abslink':'Apache-2.0','lfa-ponyfill':'MIT','throughput':'MIT'}
            if name not in fallback or v['license']!=fallback[name]:
                raise SystemExit('Missing license for '+name)
            license_text=(root/'licenses'/('license-list-data-'+v['license']+'.txt')).read_text('utf-8')
            if v['license']=='MIT':
                license_text=license_text.replace('<year> <copyright holders>', 'ThaUnknown')
            put(z,name+'/LICENSE',license_text)
        for sub in ('licenses','patches','src'):
            if sub=='src' and not (name.startswith('@mediabunny/') or name in ('mediabunny','jassub')):
                continue
            selected.extend(p for p in (folder/sub).rglob('*') if p.is_file() and p.suffix not in ('.wasm','.map'))
        if (folder/'README.md').exists():selected.append(folder/'README.md')
        selected.append(folder/'package.json')
        for p in sorted(selected):
            put(z,name+'/'+p.relative_to(folder).as_posix(),p.read_bytes())
        put(z,name+'/upstream.json',json.dumps({t:v[t] for t in ('version','license','resolved','integrity') if t in v},indent=2))
