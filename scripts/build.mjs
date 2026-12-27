// SPDX-License-Identifier: GPL-3.0-only
import {build} from 'esbuild';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const {version} = JSON.parse(await readFile('package.json','utf8'));
assert.match(version,/^\d+\.\d+\.\d+$/);
const digest = (data,alg='sha256',format='hex') => createHash(alg).update(data).digest(format);
const sri = data => 'sha384-' + digest(data,'sha384','base64');
const banner = '/*! Emby Jellyfin Direct Play '+version+' | GPL-3.0-only | Third-party notices: ./notices.zip */\n';
const python = process.env.PYTHON || (process.platform==='win32'?'python':'python3');
const common = {bundle:true,write:false,platform:'browser',target:'chrome120',legalComments:'eof'};
async function compile(code){
    const res=await build({...common,stdin:{resolveDir:process.cwd(),contents:code},format:'iife',
        charset:'utf8',loader:{'.html':'text','.css':'text'},define:{'import.meta.url':'document.baseURI'}});
    return res.outputFiles[0].text;
}

// Resolve JASSUB's worker and Wasm from a verified same-origin kit. No CDN.
async function subtitleKit(){
    const dir='node_modules/jassub/dist/';
    const worker=await build({...common,entryPoints:[dir+'worker/worker.js'],format:'esm',minify:true});
    let glue=await readFile(dir+'wasm/jassub-worker.js','utf8');
    for(const [ext,field] of [['js','__workerUrl'],['wasm','__url']]){
        const ref='new URL("jassub-worker.'+ext+'", import.meta.url)';
        assert(glue.includes(ref),'Inspect changed JASSUB loader before upgrading');
        glue=glue.replaceAll(ref,'moduleArg.'+field);
    }
    const kit=[worker.outputFiles[0].contents,Buffer.from(glue),await readFile(dir+'wasm/jassub-worker.wasm'),
        await readFile('node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2'),
        await readFile(dir+'default.woff2')];
    return Buffer.from(JSON.stringify(kit.map(b=>Buffer.from(b).toString('base64'))));
}

await mkdir('dist',{recursive:true});
execFileSync(python,['-B','scripts/notices.py'],{stdio:'inherit'});
const kit=await subtitleKit();
const bundle=await compile("import {mount} from './src/app.js';mount();");
assert.equal(bundle.split('__ASS_KIT_HASH__').length,2);
const code=bundle.replace('__ASS_KIT_HASH__',sri(kit));
const guard="window===top && document.currentScript?.originalSite?.allowed() && new URL(document.currentScript.src).origin===location.origin";
const player=Buffer.from(banner+'if ('+guard+') {\n'+code+'\n}\n');
assert(!/X-Emby-Token|TEST_ONLY|backdrop-filter:/.test(code));
const files={'player.js':player,'ass-kit.js':kit,'notices.zip':await readFile('dist/notices.zip')};
for(const id of ['emby','jellyfin']){
    const loader=await compile("import {site} from './src/sites/"+id+".js';import {boot} from './src/boot.js';boot(site);");
    assert.equal(loader.split('__PLAYER_INTEGRITY__').length,2);
    files[id+'.js']=Buffer.from(banner+loader.replace('__PLAYER_INTEGRITY__',sri(player)));
}
const manifest={version,files:{}};
for(const [name,bytes] of Object.entries(files)){
    manifest.files[name]={sha256:digest(bytes),sri:sri(bytes)};
    if(name!=='notices.zip')await writeFile('dist/'+name,bytes);
}
await writeFile('dist/manifest.json',JSON.stringify(manifest,null,2)+'\n');
console.log('Built v'+version,'· shared player SHA-256',digest(player));
if(process.argv.includes('--package'))execFileSync(python,['-B','scripts/package.py'],{stdio:'inherit'});
