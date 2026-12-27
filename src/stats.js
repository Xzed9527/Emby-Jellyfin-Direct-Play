import {clock,language} from './library.js';

export const codecName=c=>({truehd:'TrueHD',eac3:'EAC3',ac3:'AC3',hevc:'HEVC',avc:'H.264'})[c] || c.toUpperCase();
export const channels=n=>({1:'单声道',2:'立体声',6:'5.1 声道',8:'7.1 声道'})[n]||n+' 声道';
const value=(...args)=>args.map(Number).find(n=>Number.isFinite(n)&&n>0);
const rounded=(n,digits=2)=>Number(n.toFixed(digits));
const join=(...items)=>items.filter(Boolean).join('  ·  ');
const bitrate=b=>b>=1e6?rounded(b/1e6)+' Mbps':b>0?rounded(b/1000,1)+' kbps':'';
const hz=n=>n>0?rounded(n/1000,3)+' kHz':'';
const profileOf=c=>{
    const id=c.toLowerCase().split('.');
    if(/^h(vc1|ev1)$/.test(id[0]))return ({1:'Main',2:'Main 10'})[id[1]];
    if(/^avc[13]$/.test(id[0]))return ({'42':'Baseline','4d':'Main','64':'High','6e':'High 10'})[id[1]?.slice(0,2)];
};
function put(el,text){
    if(el.textContent!==text)el.textContent=text;
}
function sourceSummary(p){
    const {info,entry}=p;
    const src=entry.source;
    const format=/^(mkv|matroska)$/i.test(src.Container)?'MKV':src.Container.toUpperCase();
    const bits=value(src.Bitrate,src.BitRate,entry.file.bytes*8/info.duration);
    const meta=src.MediaStreams?.filter(t=>t.Type==='Video')[info.v.number-1] || {};
    const config=info.config;
    const w=value(config.codedWidth,meta.Width,p.video.videoWidth);
    const h=value(config.codedHeight,meta.Height,p.video.videoHeight);
    const profile=meta.Profile||profileOf(config.codec);
    const coding=[codecName(info.codec),profile].filter(Boolean).join(' ');
    const range=meta.VideoRangeType||meta.VideoRange;
    const hdr=range && !/^(sdr|unknown|none)$/i.test(range)?String(range):'';
    const sample=info.sample;
    const enough=sample.count>=8 && sample.seconds>0;
    const fps=value(meta.AverageFrameRate,meta.RealFrameRate);
    const frameRate=fps?rounded(fps,3)+' fps':enough?'≈'+rounded(sample.count/sample.seconds,3)+' fps':'';
    const videoBits=value(meta.BitRate,meta.Bitrate,info.avg);
    const videoRate=videoBits?bitrate(videoBits):enough?'≈'+bitrate(sample.bytes*8/sample.seconds):'';
    const track=info.list[info.index];
    const a=src.MediaStreams?.filter(t=>t.Type==='Audio')[track.number] || {};
    const lang=language(track.lang)||language(a.Language);
    const inputChannels=({6:'5.1',8:'7.1'})[track.channels] || channels(track.channels);
    const audioFlags=lang || (info.list.length>1?'音轨 '+(track.number+1):'');
    put(p.id('sourceFacts'),join(format,bitrate(bits),clock(info.duration)));
    put(p.id('pictureFacts'),join(coding,w&&h?w+' × '+h:'',info.dv?.name||hdr));
    put(p.id('pictureRate'),join(videoRate,frameRate));
    put(p.id('soundFacts'),join((track.format || codecName(track.kind))+' '+inputChannels,audioFlags,track.atmos?'Atmos 片源':''));
    put(p.id('soundRate'),join(bitrate(value(a.BitRate,a.Bitrate,track.avg)),hz(value(track.sampleRate,a.SampleRate))));
}

// Floats independently of the settings menu and remains visible while controls fade.
// Existing playback ticks refresh the readouts. Opening it never fetches or seeks.
export class PlaybackStats {
    constructor(p){
        this.p=p;
        this.enabled=false;
        this.panel=p.id('stats');
        this.button=p.id('details');
    }
    hide(){
        this.panel.hidden=true;
        this.button.classList.remove('active');
        this.button.setAttribute('aria-expanded','false');
        this.track=null;
        this.frameJob=null;
        this.history=[];
        this.sampleCount=-1;
        this.next=0;
    }
    toggle(){
        this.enabled=!this.enabled;
        if(!this.enabled)this.hide();
        else this.update();
    }
    updateFrames(now){
        const p=this.p, el=p.id('frames'), tip=p.id('dropInfo');
        const q=p.video.getVideoPlaybackQuality?.();
        const last=this.history?.at(-1);
        const dropped=q?.droppedVideoFrames,total=q?.totalVideoFrames;
        // Chrome counts from media load, not from opening the panel. Start a new
        // observation period for each seek, counter reset or hidden-tab gap.
        if(!last || this.frameJob!==p.engine.job || !q || document.hidden ||
            dropped<last.dropped || total<last.total || now-last.time>1800){
            this.history=[];
            this.frameJob=p.engine.job;
        }
        put(el,q?dropped+' / '+total:'—');
        if(!q || !total || document.hidden){
            el.classList.remove('warn');
            put(tip,'');
            return;
        }
        this.history.push({time:now,dropped,total});
        while(this.history[0].time<now-10000)this.history.shift();
        const first=this.history[0], added=dropped-first.dropped;
        const elapsed=Math.round((now-first.time)/1000);
        const pct=dropped/total*100;
        const ratio=pct>0 && pct<.01?'<0.01%':pct.toFixed(2)+'%';
        put(tip,join('累计丢帧率 '+ratio,elapsed?'近 '+elapsed+' 秒新增 '+added+' 帧':'正在统计'));
        el.classList.toggle('warn',added>0);
    }
    update(){
        const p=this.p;
        if(!this.enabled || !p.engine || !p.info || !p.entry || !p.ac)return;
        const track=p.info.list[p.info.index];
        const now=performance.now();
        if(this.track!==track){
            this.panel.hidden=false;
            this.button.classList.add('active');
            this.button.setAttribute('aria-expanded','true');
            this.track=track;
            this.panel.scrollTop=0;
            this.sampleCount=-1;
            this.next=0;
        }
        put(p.id('activeRate'),p.engine.rate+'×');
        put(p.id('decodePath'),p.info.soft?'本机 HEVC 软解':'直接播放');
        if(now<this.next)return;
        this.next=now+400;
        if(this.sampleCount!==p.info.sample.count){
            sourceSummary(p);
            this.sampleCount=p.info.sample.count;
        }
        const out=p.engine.output;
        put(p.id('soundOutput'),out?'→  '+join('PCM '+channels(out.width),hz(p.ac.sampleRate),
            out.input>out.width?'降混':''):'正在解码音频…');
        this.updateFrames(now);
        const ready=p.video.readyState>=1 && !p.video.seeking;
        const e=p.engine,{flow,soft,bytesPerSecond}=p.info;
        const ahead=Math.max(0,p.videoAhead);
        const target=flow.plan(bytesPerSecond,e.rate).ahead;
        put(p.id('ahead'),ready&&!soft?ahead.toFixed(1)+' 秒':'—');
        const bps=flow.recent(now);
        put(p.id('downloadRate'),bps>=1e6?rounded(bps/1e6,1)+' MB/s':Math.round(bps/1000)+' KB/s');
        const paused=!e.want||e.ended;
        const waiting=!paused&&(!ready||!!p.status);
        const low=!paused&&!soft&&ahead<2*e.rate&&e.pos+ahead<e.info.duration-.25;
        put(p.id('bufferState'),e.ended?'已结束':paused?'已暂停':waiting?'缓冲中':soft?'软解中':low?'偏低':
            ahead>=target-.25||e.pos+ahead>=e.info.duration-.25?'充足':'已就绪');
        p.id('bufferState').classList.toggle('warn',waiting||low);
        p.id('bufferDetail').title=soft?'本机软解按帧输出':'目标预缓冲 '+Math.round(target)+' 秒，已保留前面 '+p.videoBehind.toFixed(1)+' 秒的画面';
        const drift=e.syncMs;
        put(p.id('syncOffset'),!paused&&!waiting&&Number.isFinite(drift)?'≈ '+(drift>0?'+':'')+drift+' ms':'—');
    }
}
