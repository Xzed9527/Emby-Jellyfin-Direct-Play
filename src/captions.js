import {site} from './site.js';
import JASSUB from 'jassub';
import {attachedFonts} from './extra-media.js';

const base=document.currentScript?.src;
let kit;
async function loadKit(){
    const u=new URL('ass-kit.js',base);
    if(u.origin!==location.origin)throw Error();
    const res=await fetch(u,{mode:'same-origin',redirect:'error',credentials:'omit',integrity:'__ASS_KIT_HASH__',signal:AbortSignal.timeout(18000)});
    if(!res.ok)throw Error();
    return (await res.json()).map(s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)));
}
const colors={white:'#fff',warm:'#ffecc2',yellow:'#ffd95d',aqua:'#9aeaff'};
export const profiles={auto:'跟随 '+site.name,bilingual:'简英双语优先',simple:'简体中文优先',traditional:'繁体中文优先',english:'英语优先',off:'默认关闭'};
export function style(prefs){
    return prefs.subtitleStyle??={original:true,priority:'auto',color:'white',outline:1,shadow:true,bg:0,opacity:100,bottom:6,light:90,remember:true};
}
export function classify(s){
    const tag=[s.Title,s.DisplayTitle,s.Language].filter(Boolean).join(' ');
    const en=/\b(?:eng?|english)\b|英语|英文|英字/i.test(tag);
    const trad=/繁|traditional|\b(?:cht|zht|big5|zh[-_]?(?:tw|hk|hant))\b/i.test(tag);
    const bi=/双语|雙語|中英|简英|繁英|簡英|英中|bilingual/i.test(tag);
    const zh=bi||trad||/简|簡|中文|汉语|中字|Chinese|\b(?:chi|zh|zho|chs|zh[-_]?(?:cn|hans)|cmn|gbk|gb2312|simplified)\b/i.test(tag);
    return zh?(trad?'traditional':bi||en?'bilingual':'simple'):en?'english':String(s.Language||'und').toLowerCase();
}
const key=p=>p.item.Type==='Episode'&&p.item.SeriesId?'series-'+p.item.SeriesId:'item-'+p.item.Id;
export function forgetSub(p){
    const list=p.prefs.subChoices??={};delete list[key(p)];
}
export function rememberSub(p,i){
    if(!style(p.prefs).remember)return;
    const s=p.entry.subs[i];
    const pref=i===-1?{off:true}:{type:classify(s),codec:s.Codec,forced:!!s.IsForced,exact:p.subKey(s)};
    const list=p.prefs.subChoices??={};
    delete list[key(p)];
    list[key(p)]=pref;
    if(Object.keys(list).length>200)delete list[Object.keys(list)[0]];
    p.history.save();
}
export function preferredSub(p,current){
    const cfg=style(p.prefs),subs=p.entry.subs,old=cfg.remember&&p.prefs.subChoices?.[key(p)];
    if(old?.off)return -1;
    if(old){
        const exact=subs.findIndex(s=>old.exact===p.subKey(s));
        if(exact>=0)return exact;
        const same=s=>!s.only&&classify(s)===old.type&&!!s.IsForced===old.forced;
        const match=subs.findIndex(s=>same(s)&&s.Codec===old.codec);
        if(match>=0)return match;
        const lang=subs.findIndex(same);
        if(lang>=0)return lang;
    }
    if(cfg.priority==='off')return -1;
    if(cfg.priority==='auto')return current;
    const order=[cfg.priority,'bilingual','simple','traditional','english'];
    for(const type of order){
        const i=subs.findIndex(s=>!s.IsForced&&!s.only&&classify(s)===type);
        if(i>=0)return i;
    }
    return current;
}

function scaled(text,size){
    if(size===1)return text;
    let inStyle=false,index=2;
    return text.split('\n').map(line=>{
        if(/^\s*\[/.test(line))inStyle=/^\s*\[v4\+* styles\]/i.test(line);
        if(inStyle&&/^format:/i.test(line))index=line.slice(7).split(',').findIndex(s=>s.trim().toLowerCase()==='fontsize');
        if(inStyle&&/^style:/i.test(line)&&index>=0){
            const cols=line.split(',');
            if(+cols[index]>0)cols[index]=String(Math.min(600,+cols[index]*size));
            return cols.join(',');
        }
        return line.replace(/\\fs(\d+(?:\.\d+)?)/g,(_,n)=>'\\fs'+Math.min(600,n*size));
    }).join('\n');
}
function stamp(s){
    const cs=Math.max(0,Math.round(s*100));
    return Math.floor(cs/360000)+':'+String(Math.floor(cs/6000)%60).padStart(2,'0')+':'+String(Math.floor(cs/100)%60).padStart(2,'0')+'.'+String(cs%100).padStart(2,'0');
}
function dialogue(c){
    const a=c.ass.split(',');
    if(a.length<9)return '';
    return 'Dialogue: '+a[1]+','+stamp(c.start)+','+stamp(c.end)+','+a.slice(2).join(',');
}
export function setCaptionStyle(p){
    const c=style(p.prefs),main=p.main;
    const gain=p.picture.available?c.light/100:1;
    const css={'--ink':colors[c.color]||colors.white,'--edgeText':c.outline+'px','--shadeText':c.shadow?'0 2px 4px #000,0 1px 7px #000':'none','--captionBg':c.bg/100,'--captionAlpha':c.opacity/100,'--captionGain':gain,'--riseText':c.bottom+'%'};
    for(const [k,v] of Object.entries(css))main.style.setProperty(k,String(v));
    p.ass?.paint();
}
export class StyledTrack {
    constructor(p){this.p=p;}
    stop(){
        this.p.id('caption').hidden=false;
        const job=this.job;
        this.job=null;
        if(!job)return;
        job.abort.abort();job.win?.cancelAnimationFrame(job.raf);clearTimeout(job.timer);
        job.canvas.remove();job.observer?.disconnect();
        job.ass?._ro?.disconnect();
        job.ass?._worker?.terminate();
        for(const url of job.urls)URL.revokeObjectURL(url);
    }
    choose(){
        this.stop();
        const p=this.p,s=p.subIndex===-2?p.local:p.entry?.subs[p.subIndex];
        if(!s||!style(p.prefs).original||!(s.header||s.document))return;
        const canvas=document.createElement('canvas');
        canvas.id='styledText';canvas.hidden=true;
        p.id('caption').after(canvas);
        const job=this.job={s,canvas,abort:new AbortController(),urls:[],ready:false};
        job.timer=setTimeout(()=>this.fail(job),25000);
        this.start(job).catch(()=>this.fail(job));
    }
    fail(job){
        if(this.job!==job)return;
        this.stop();this.p.tip('原版字幕暂时不可用，已切换简洁文字',2400);
    }
    async start(job){
        const {s,canvas}=job,p=this.p,signal=job.abort.signal;
        const file=s.header&&p.entry.mkv?p.entry:null;
        const [assets,fonts]=await Promise.all([
            kit??=loadKit().catch(e=>{kit=null;throw e;}),
            file?(s.fonts??=attachedFonts(file,s,AbortSignal.any([p.scope.signal,AbortSignal.timeout(14000)])).catch(()=>{s.fonts=null;return [];})):[]
        ]);
        signal.throwIfAborted();
        const url=(i,type='text/javascript')=>{
            const u=URL.createObjectURL(new Blob([assets[i]],{type}));job.urls.push(u);return u;
        };
        const wasm=url(2,'application/wasm'),glue=url(1);
        const ass=job.ass=new JASSUB({canvas,workerUrl:url(0),wasmUrl:wasm,modernWasmUrl:wasm,
            wasmWorkerUrl:glue,modernWasmWorkerUrl:glue,queryFonts:false,defaultFont:'Noto Sans SC Thin',
            fonts:[...fonts,assets[3],assets[4]].map(a=>a.slice()),subContent:s.header||s.document,
            libassMemoryLimit:64,libassGlyphLimit:1800});
        ass._ro.disconnect();
        ass._worker.addEventListener('error',()=>this.fail(job));
        canvas.dataset.fonts=String(fonts.length);
        await ass.ready;
        signal.throwIfAborted();clearTimeout(job.timer);
        job.observer=new ResizeObserver(()=>{job.dim='';this.paint();});
        job.observer.observe(p.main);
        job.ready=true;
        const frame=()=>{
            if(this.job!==job)return;
            job.win=p.main.ownerDocument.defaultView;
            this.paint();job.raf=job.win.requestAnimationFrame(frame);
        };
        frame();
    }
    paint(){
        const p=this.p,j=this.job;
        if(!j?.ready||j.busy||!p.engine||!p.video.videoWidth)return;
        const time=(p.info.soft?p.engine.pos:p.video.currentTime)-p.delay;
        if(p.video.seeking||!Number.isFinite(time))return;
        const shape=[p.main.clientWidth,p.main.clientHeight,p.video.videoWidth,p.video.videoHeight,+p.prefs.fit].join('/');
        const size=p.prefs.size;
        if(j.time===time&&j.dim===shape&&size===j.size&&j.revision===j.s.revision)return;
        j.time=time;j.busy=true;
        this.update(j,time,shape,size).catch(()=>this.fail(j)).finally(()=>j.busy=false);
    }
    async update(j,t,shape,size){
        const p=this.p,r=j.ass.renderer,s=j.s;
        let force=false;
        if(j.dim!==shape){
            j.dim=shape;force=true;
            const v=p.video,w=v.videoWidth,h=v.videoHeight;
            const factor=(p.prefs.fit?Math.max:Math.min)(p.main.clientWidth/w,p.main.clientHeight/h);
            const density=Math.min(2160/h,1,factor*devicePixelRatio);
            Object.assign(j.canvas.style,{width:w*factor+'px',height:h*factor+'px'});
            await r._resizeCanvas(Math.max(1,Math.round(w*density)),Math.max(1,Math.round(h*density)),w,h);
        }
        if(size!==j.size||s.header&&(s.revision!==j.revision||t<j.from||t>=j.to)){
            j.revision=s.revision;
            let doc=s.document,signature='';
            if(s.header){
                const start=Math.floor(t/15)*15;
                j.from=start;j.to=start+15;
                const cues=s.cues.filter(c=>c.ass&&c.end>start-2&&c.start<start+28);
                signature=cues.map(c=>c.id).join(',');
                doc=s.header.trimEnd()+'\n'+cues.map(dialogue).join('\n')+'\n';
            }
            if(j.signature!==signature||size!==j.size){
                j.signature=signature;j.size=size;
                await r.setTrack(scaled(doc,size));force=true;
            }
        }
        if(this.job!==j)return;
        await r._draw(Math.max(0,t),force);
        if(this.job===j){j.canvas.hidden=t<0;p.id('caption').hidden=true;}
    }
}
