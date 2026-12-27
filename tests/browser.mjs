// SPDX-License-Identifier: GPL-3.0-only
import {chromium} from 'playwright-core';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {landscape} from './scene.mjs';

process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const python = process.env.PYTHON || (process.platform==='win32'?'python':'python3');
const temp = await mkdtemp(join(tmpdir(),'direct-play-'));
const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'}),
    headless:true,args:['--mute-audio','--disable-extensions','--disable-background-networking','--no-proxy-server']
});
async function fixture(codec) {
    const path = join(temp,codec+(codec==='truehd'?'.mkv':'.mp4'));
    execFileSync('ffmpeg',['-v','error','-loop','1','-framerate','24','-i',join(temp,'scene.png'),
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','18','-c:v','libx264','-preset','ultrafast',
        '-crf','16','-threads','3','-g','48','-pix_fmt','yuv420p','-c:a',codec,'-strict','-2','-ac','2',path]);
    return readFile(path);
}

async function checkArrows(page){
    // Use real key events for the tap/hold boundary, including OS auto-repeat.
    await page.evaluate(()=>{
        const v=playerTest.querySelector('video');
        window.seekCount=0;
        v.addEventListener('seeking',()=>window.seekCount++);
    });
    await page.keyboard.down('ArrowRight');
    await page.waitForFunction(()=>playerTest.querySelector('video').playbackRate===2,null,{timeout:2000});
    await page.keyboard.down('ArrowRight');
    await page.keyboard.up('ArrowRight');
    await page.waitForFunction(()=>playerTest.querySelector('video').playbackRate===1,null,{timeout:2000});
    await page.keyboard.press('Space');
    await page.waitForFunction(()=>playerTest.querySelector('video').paused,null,{timeout:2000});
    assert.equal(await page.evaluate(()=>seekCount),0,'a hold must never skip');

    // Start each gesture at a known buffered position. Check currentTime in
    // the event handler's own task, independently of decoder speed on CI.
    const position=async t=>{
        await page.evaluate(t=>{
            const s=playerTest.getElementById('seek');
            s.value=t;s.dispatchEvent(new Event('change'));
        },t);
        await page.waitForFunction(t=>{
            const v=playerTest.querySelector('video');
            return !v.seeking&&v.readyState>=2&&Math.abs(v.currentTime-t)<.05&&
                v.buffered.length&&v.buffered.start(0)<1.9&&v.buffered.end(0)>12.1;
        },t,{timeout:6000});
    };
    for(const right of [true,false]){
        await position(right?2:12);
        const result=await page.evaluate(right=>{
            const v=playerTest.querySelector('video'),key=right?'ArrowRight':'ArrowLeft';
            const fire=type=>v.dispatchEvent(new KeyboardEvent(type,{key,code:key,bubbles:true,composed:true,cancelable:true}));
            fire('keydown');
            const down=v.currentTime;
            fire('keyup');
            return {down,up:v.currentTime};
        },right);
        assert(Math.abs(result.down-2)<.05,'left fires on keydown, right waits for release');
        assert(Math.abs(result.up-(right?12:2))<.05,'tap was delayed');
    }
    await position(2);
    const preview=await page.evaluate(()=>{
        const q=id=>playerTest.getElementById(id);
        q('settings').click();
        for(const id of ['seekBack','seekForward']){
            const slider=q('tune-'+id);
            slider.value='1';slider.dispatchEvent(new Event('input'));
        }
        q('settings').click();
        window.seekCount=0;
        for(const id of ['next','next','next','prev','next','next'])q(id).click();
        return +q('seek').value;
    });
    assert(Math.abs(preview-6)<.05);
    await page.waitForFunction(()=>{
        const v=playerTest.querySelector('video');
        return v.paused&&!v.seeking&&Math.abs(v.currentTime-6)<.05;
    },null,{timeout:3000});
    assert.equal(await page.evaluate(()=>seekCount),2,'first and final target only for a synchronous burst');
}

async function test(site,prefix,details,codec,bytes) {
    const dir=join(temp,site);
    const emby=site==='emby';
    const ext=codec==='truehd'?'mkv':'mp4';
    const api=prefix+(emby?'/emby':'');
    const origin='http://media.test';
    const base=prefix+'/web/';
    const url=origin+base+'index.html';
    const item={Id:'3',Type:'Movie',Name:'暮色山湖',RunTimeTicks:180000000,MediaSources:[
        {Id:'3',Container:ext,DefaultAudioStreamIndex:1,MediaStreams:[
            {Index:0,Type:'Video',Codec:'h264',Width:1440,Height:810},
            {Index:1,Type:'Audio',Codec:codec,SampleRate:48000,Channels:2}
        ]}]};
    const html=await readFile(join(dir,'index.html'));
    const page=await browser.newPage({viewport:{width:1440,height:810},locale:'zh-CN'});
    const errors=[];
    let streams=0,playerLoads=0;
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(({prefix,item})=>{
        const attach=HTMLElement.prototype.attachShadow;
        HTMLElement.prototype.attachShadow=function(opts){
            const root=attach.call(this,opts);
            if(this.id.endsWith('-original-theater'))window.playerTest=root;
            if(this.id.endsWith('-original-entry'))window.entryTest=root;
            return root;
        };
        window.ApiClient={
            getCurrentUserId:()=>'demo',serverId:()=>'server',serverAddress:()=>location.origin+prefix,
            accessToken:()=>'demo-session',setRequestHeaders:h=>{h.Authorization='MediaBrowser demo-session';},
            getItem:async()=>item
        };
        window.nativeClicks=0;
        document.addEventListener('click',()=>window.nativeClicks++);
    },{prefix,item});
    await page.route('**/*',async route=>{
        try {
            const r=route.request(), u=new URL(r.url()), h=r.headers();
            assert.equal(u.origin,origin);
            assert(!u.href.includes('demo-session'));
            assert.equal(r.method(),'GET');
            if(u.pathname===base+'index.html')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
            if(u.pathname.startsWith(base+'direct-play-')){
                assert(!h.authorization && !h['x-emby-token']);
                if(u.pathname.endsWith('/player.js'))playerLoads++;
                return route.fulfill({path:join(dir,u.pathname.slice(base.length)),contentType:'text/javascript'});
            }
            if(u.pathname.endsWith('favicon.ico'))return route.fulfill({status:204});
            if(emby)assert.equal(h['x-emby-token'],'demo-session');
            else assert.equal(h.authorization,'MediaBrowser demo-session');
            if(!emby && u.pathname===api+'/Items/3')return route.fulfill({json:item});
            assert.equal(u.pathname,api+'/Videos/3/stream.'+ext);
            assert.equal(u.searchParams.get('Static'),'true');
            const [,from,to]=h.range.match(/^bytes=(\d+)-(\d*)$/);
            const start=Number(from),end=to?Math.min(+to,bytes.length-1):bytes.length-1;
            streams++;
            return route.fulfill({status:206,headers:{'Accept-Ranges':'bytes',
                'Content-Range':'bytes '+start+'-'+end+'/'+bytes.length},body:bytes.subarray(start,end+1)});
        }catch(e){errors.push(e.message);return route.abort();}
    });
    try {
        const hash=details?(emby?'#!/item?id=3':'#/details?id=3'):'#/home';
        await page.goto(url+hash);
        if(details){
            await page.waitForFunction(()=>window.entryTest?.host.isConnected,null,{timeout:6000});
            await page.evaluate(()=>window.entryTest.querySelector('button').click());
        }else{
            await page.locator('#poster').click({modifiers:['Shift']});
            assert.equal(await page.evaluate(()=>nativeClicks),1);
            assert.equal(playerLoads,0);
            await page.evaluate(()=>{window.address=ApiClient.serverAddress;ApiClient.serverAddress=()=>'http://other.test';});
            await page.locator('#poster').click();
            assert.equal(await page.evaluate(()=>nativeClicks),2);
            assert.equal(playerLoads,0);
            await page.evaluate(()=>{ApiClient.serverAddress=window.address;});
            await page.locator('#poster').click();
        }
        await page.waitForFunction(()=>window.playerTest?.querySelector('video').currentTime>.5,null,{timeout:12000});
        assert.equal(playerLoads,1);
        assert(streams>0);
        await page.keyboard.press('i');
        await page.waitForFunction(()=>!window.playerTest.querySelector('#stats').hidden,null,{timeout:2200});
        const stats=await page.evaluate(()=>playerTest.getElementById('stats').innerText);
        assert.match(stats,codec==='truehd'?/truehd/i:/eac3/i);
        if(process.argv.includes('--screenshot')&&emby&&!prefix){
            await page.mouse.move(650,560);
            await page.waitForTimeout(420);
            await page.screenshot({path:'docs/player.png'});
        }
        await checkArrows(page);
        const file=(name,text)=>page.evaluate(({name,text})=>{
            const f=playerTest.getElementById('file'), input=new DataTransfer();
            input.items.add(new File([text],name,{type:'text/plain'}));
            f.files=input.files;
            f.dispatchEvent(new Event('change'));
        },{name,text});
        await file('local.srt','1\n00:00:00,000 --> 00:00:17,000\nSubtitle check\n');
        await page.waitForFunction(()=>playerTest.getElementById('caption').textContent==='Subtitle check',null,{timeout:2500});
        await file('styled.ass',[
            '[Script Info]','ScriptType: v4.00+','PlayResX: 1440','PlayResY: 810',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
            'Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1',
            '[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:00.00,0:00:17.00,Default,,0,0,0,,字幕测试',''
        ].join('\n'));
        await page.waitForFunction(()=>playerTest.getElementById('styledText')?.hidden===false,null,{timeout:8500});
        assert.deepEqual(errors,[]);
        console.log(site,base,details?'details':'poster',codec,'OK');
    } catch(e){
        console.error(errors,await page.evaluate(()=>window.playerTest?.querySelector('main').innerText?.slice(-360)));
        throw e;
    } finally {await page.close();}
}
try {
    const frame=await browser.newPage();
    await writeFile(join(temp,'scene.png'),Buffer.from(await frame.evaluate(landscape),'base64'));
    await frame.close();
    const targets=[];
    for(const site of ['emby','jellyfin']){
        const dir=join(temp,site);
        await mkdir(dir);
        const html='<!doctype html><html><body><div id="reactRoot"></div>'+
            '<!-- '+(site==='emby'?'apploader.js':'jellyfin.bundle.js')+' -->'+
            '<div class="mainDetailButtons"><button class="btnPlay">Play</button></div>'+
            '<div class="card" data-id="3" data-type="Movie" data-serverid="server">'+
            '<button id="poster" class="'+(site==='emby'?'cardOverlayFab-primary':'cardOverlayButton-centered')+
            '" data-action="play">Play</button></div></body></html>';
        await writeFile(join(dir,'index.html'),html);
        targets.push('--'+site+'-dir',dir);
    }
    execFileSync(python,['-B','deploy.py','install','--state-dir',join(temp,'state'),...targets],{stdio:'inherit'});
    for(const codec of ['eac3','truehd']){
        const bytes=await fixture(codec);
        for(const site of ['emby','jellyfin']){
            const nested=codec==='truehd';
            await test(site,nested?'/cinema':'',nested===(site==='emby'),codec,bytes);
        }
    }
}finally{
    await browser.close();
    await rm(temp,{recursive:true,force:true});
}
