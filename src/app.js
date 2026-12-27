import {site} from './site.js';
import view from './view.html';
import css from './player.css';
import panelCss from './panel.css';
import statsCss from './stats.css';
import {PlaybackStats} from './stats.js';
import {icon} from './icons.js';
import {placeButton} from './entry.js';
import {Engine} from './engine.js';
import {openEntry,inspect,PlayerError} from './media.js';
import {clock,userId,historyFor,library,parseCues,cueAt,language} from './library.js';
import {renderMenu} from './menus.js';
import {bindHoldSpeed} from './hold-speed.js';
import {GraphicSubtitles} from './pgs.js';
import {Picture} from './picture.js';
import {StyledTrack,style,setCaptionStyle,rememberSub,preferredSub} from './captions.js';
import {vision,chapters} from './extra-media.js';
import {Preview,togglePip} from './navigation.js';
import {SkipQueue,bindScrub} from './seeking.js';

const use=(el,name)=>{if(el.dataset.glyph!==name){el.innerHTML=icon(name);el.dataset.glyph=name;}};
const label=(el,value)=>{if(el.textContent!==value)el.textContent=value;};
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const setHint=(el,hint)=>{if(el.dataset.hint!==hint){el.dataset.hint=hint;el.setAttribute('aria-label',hint);}};
const getClient=site.getClient;
// Keep the chosen language. A missing language tag is not a match.
function alternate(info,trueHd){
    const lang=language(info.list[info.index].lang);
    if(!lang)return -1;
    return info.list.findIndex(a=>(a.kind==='truehd')===trueHd && language(a.lang)===lang && !a.commentary);
}
class Theater {
    constructor() {
        const host=document.createElement('div');
        host.id=site.id+'-original-theater';
        this.shadow=host.attachShadow({mode:'closed'});
        this.shadow.innerHTML='<style>'+css+panelCss+statsCss+'</style>'+view;
        document.body.append(host);
        this.q=s=>this.shadow.querySelector(s);
        this.id=s=>this.shadow.getElementById(s);
        this.dialog=this.q('dialog');this.main=this.q('main');this.video=this.q('video');
        // Keep the same accent when the main element moves into picture-in-picture.
        for(const [token,alpha] of Object.entries({accent:'',tint:'12',selected:'24',outline:'80',glow:'43'})){
            this.main.style.setProperty('--'+token,site.accent+alpha);
        }
        this.shadow.querySelectorAll('[data-icon]').forEach(n=>use(n,n.dataset.icon));
        this.shadow.querySelectorAll('[data-hint]').forEach(n=>n.setAttribute('aria-label',n.dataset.hint));
        this.seq=0;
        this.stats=new PlaybackStats(this);
        this.pictures=new GraphicSubtitles(this);
        this.picture=new Picture(this);
        this.ass=new StyledTrack(this);
        this.thumbs=new Preview(this);
        this.skips=new SkipQueue(this);
        this.id('pip').hidden=!window.documentPictureInPicture&&!document.pictureInPictureEnabled;
        this.bind();
    }
    wake(){
        this.main.classList.remove('hide');
        clearTimeout(this.hideTimer);
        this.hideTimer=setTimeout(()=>{
            if(this.engine?.want && !this.status && !this.kind && this.preview==null &&
                !this.q('footer').matches(':active'))this.main.classList.add('hide');
        },2400);
    }
    tip(text,ms=1250) {
        const el=this.id('note');
        clearTimeout(this.noteTimer);el.textContent=text;el.hidden=false;
        this.noteTimer=setTimeout(()=>el.hidden=true,ms);
    }
    save() {
        const e=this.engine;
        if(e && this.item && this.started)this.history.remember(this.item,e.pos,e.info.duration,e.ended);
    }
    applyControls(){
        const {ui,seekBack,seekForward}=this.prefs;
        this.main.style.setProperty('--ui',ui);
        for(const [id,seconds,hint] of [
            ['prev',seekBack,'快退 '+seekBack+' 秒  ←'],
            ['next',seekForward,'轻按 → 快进 '+seekForward+' 秒，长按 '+this.prefs.holdRate+'×']
        ]){
            const button=this.id(id),badge=button.querySelector('text');
            if(badge.textContent!==String(seconds)){
                badge.textContent=String(seconds);
                badge.setAttribute('font-size',seconds>=100?'7.3':'9.25');
            }
            setHint(button,hint);
        }
    }
    applyPrefs(){
        const p=this.prefs;
        this.main.style.setProperty('--size',p.size);
        this.applyControls();
        this.main.classList.toggle('cover',!!p.fit);
        setCaptionStyle(this);
        if(!p.remember)this.history.clear();else this.history.save();
    }
    release(){
        this.history?.endEdit();
        this.skips.cancel();this.cancelScrub();
        this.endBoost();
        this.stats.hide();
        this.ass.stop();
        this.thumbs.close();
        this.id('chapters').hidden=true;
        this.picture.reset();
        this.save();
        this.seq++;this.engine?.stop();this.engine=null;
        this.subRequest?.abort();this.subRequest=null;
        this.cancelPoint();
        this.pictures.clear();
        this.id('tracks').classList.remove('has-caption');
        this.scope?.abort();this.scope=null;
        clearInterval(this.timer);clearInterval(this.countdown);
        clearTimeout(this.waitTimer);clearTimeout(this.noteTimer);clearTimeout(this.clickTimer);
        this.menu(null);
        this.id('file').value='';
        this.status=null;
        this.started=false;this.cues=[];this.local=null;this.subIndex=-1;this.lastSub=null;
        this.item=this.info=this.entry=null;
        this.episodes=[];this.upNext=null;this.preview=null;this.delay=0;
        this.id('caption').textContent='';
        this.q('footer').hidden=true;
        for(const id of ['episodes','nextEp','details','ending','center','loader','failure','note','preview'])this.id(id).hidden=true;
    }
    close(){
        if(!this.dialog.open)return;
        this.pip?.close();
        this.stats.enabled=false;
        this.release();
        clearTimeout(this.hideTimer);
        if(this.shadow.fullscreenElement) document.exitFullscreen().catch(()=>{});
        this.ac?.close().catch(()=>{});this.ac=this.gain=null;
        this.dialog.close();
    }
    open(id,poster=false) {
        if(this.dialog.open)return;
        this.id('backOut').textContent=poster?'返回列表':'返回详情';
        this.api=getClient(); this.history=historyFor(userId(this.api)||'temporary');
        this.prefs=this.history.prefs;this.muted=false;this.playRate=1;
        this.dialog.showModal();this.main.focus();
        this.load(id);
    }
    async load(id){
        this.release();this.request=id;
        const {signal}=this.scope=new AbortController();
        this.main.focus();this.wake();
        this.id('name').textContent='';
        this.report('正在读取原片');
        try{
            if([...document.querySelectorAll('video,audio')].some(v=>!v.paused&&!v.muted&&!v.ended))
                throw new PlayerError(site.name+' 还有内容在播放。请先停止原来的播放，再试一次。');
            this.api=getClient();
            const catalog=this.catalog=library(this.api,signal);
            if(!this.ac || this.ac.state==='closed'){
                this.ac=new AudioContext({latencyHint:'interactive'});
                this.gain=this.ac.createGain();this.gain.connect(this.ac.destination);
            }
            this.ac.resume().catch(()=>{});
            this.volume(this.prefs.volume,false);this.applyPrefs();
            const item=await catalog.choose(id,this.history);
            signal.throwIfAborted();
            this.item=item;
            this.id('name').textContent=item.SeriesName||item.Name;
            this.id('season').textContent=[item.ParentIndexNumber!=null?'第 '+item.ParentIndexNumber+' 季':'',
                item.IndexNumber!=null?'第 '+item.IndexNumber+' 集':''].filter(Boolean).join('  ·  ');
            this.id('title').textContent=item.SeriesName?item.Name:'';
            this.id('titleRow').hidden=!item.SeriesName;
            if(item.Type==='Episode' && item.SeriesId)this.loadList();
            const entry=await openEntry(this.api,item.Id,signal,item);
            signal.throwIfAborted();
            this.entry=entry;
            const info=await inspect(entry.input,entry.length);
            info.dv=await vision(entry,info,signal);
            if(info.dv?.error)throw new PlayerError(info.dv.error);
            signal.throwIfAborted();
            info.bytesPerSecond=entry.file.bytes/info.duration;
            info.flow=entry.file.flow;
            this.info=info;
            const originalAudio=entry.source.MediaStreams?.filter(t=>t.Type==='Audio')||[];
            for(const track of info.list){
                const meta=originalAudio[track.number]||{};
                if(!track.lang||track.lang==='und')track.lang=meta.Language||'';
                if(!track.name)track.name=meta.Title||'';
                const description=[track.name,meta.Profile,meta.DisplayTitle].filter(Boolean).join(' ');
                track.commentary=!!meta.IsCommentary || /commentary|导评|评论音轨|解说/i.test(description);
                if(track.kind==='truehd')track.atmos=/\batmos\b/i.test(description);
                if(track.kind==='dts' && /DTS[- ]?HD\s*(?:MA\b|MASTER)/i.test(meta.Profile||meta.DisplayTitle||'')){
                    track.format='DTS-HD MA';
                }
            }
            const defaultAudio=originalAudio.findIndex(t=>t.Index===entry.source.DefaultAudioStreamIndex);
            const audioIndex=info.list.findIndex(t=>t.number===defaultAudio);
            if(audioIndex!==-1)info.index=audioIndex;
            if(this.prefs.preferTrueHd && info.list[info.index].kind!=='truehd'){
                const better=alternate(info,true);
                if(better>=0)info.index=better;
            }
            info.stereo=this.prefs.stereo;
            const {codedHeight:h,codedWidth:w}=info.config;
            this.id('resolution').textContent=w>=3700||h>=2000?'4K':h>=1000||w>=1900?'1080P':h+'P';
            this.id('details').hidden=false;
            this.id('speed').textContent=this.playRate===1?'倍速':this.playRate+'×';
            this.id('total').textContent=clock(info.duration);
            this.id('seek').max=String(info.duration);
            this.q('footer').hidden=false;
            this.engine=new Engine(this.video,this.ac,this.gain,info,s=>this.report(s),e=>this.fail(e),()=>{
                const next=alternate(info,false);
                if(next<0)return false;
                this.setAudio(next);
                this.tip('TrueHD 解码失败，已切换同语言 '+info.list[next].format,3400);
                return true;
            });
            this.engine.rate=this.playRate;
            this.picture.open(info.config);
            this.picture.refresh();
            setCaptionStyle(this);
            info.chapters=[];
            chapters(entry,info.duration,signal).then(list=>{
                if(!signal.aborted){info.chapters=list;this.id('chapters').hidden=!list.length;}
            }).catch(()=>{});
            const resume=this.history.position(item).t;
            const at=resume>1 && resume<info.duration-1?resume:0;
            this.engine.seek(at);this.draw();
            this.timer=setInterval(()=>this.draw(),95);
            this.checkpoint=setInterval(()=>this.save(),5000);
            const checkpoint=this.checkpoint;
            signal.addEventListener('abort',()=>clearInterval(checkpoint),{once:true});
            const subs=entry.subs;
            // Internal MKV tracks are local. Do not trigger a server extraction on open.
            const def=entry.source.DefaultSubtitleStreamIndex;
            let preferred=subs.findIndex(s=>(s.IsExternal||s.cues)&&s.Index===def);
            if(preferred<0 && def==null)preferred=subs.findIndex(s=>(s.IsExternal||s.cues)&&(s.IsDefault||s.IsForced));
            const selected=subs[preferred];
            if(selected?.only&&!selected.IsForced){
                const full=subs.findIndex(s=>s.cues&&s.IsDefault&&!s.only&&s.Language===selected.Language);
                if(full>=0)preferred=full;
            }
            info.defaultSub=preferred;
            if(!this.prefs.subChoices&&this.prefs.captions!=='auto'){
                const matched=subs.findIndex(s=>this.subKey(s)===this.prefs.captions);
                if(matched>=0 || this.prefs.captions==='off')preferred=matched;
            }
            preferred=preferredSub(this,preferred);
            if(preferred>=0)this.chooseSub(preferred,false);
        }catch(e){ if(!signal.aborted)this.fail(e); }
    }
    async loadList(){
        const {signal}=this.scope, selected=this.item;
        this.fetching=true;
        if(this.kind==='episodes')this.menu('episodes');
        const episodes=await this.catalog.episodes(selected).catch(()=>[]);
        if(signal.aborted || selected!==this.item)return;
        this.fetching=false;this.episodes=episodes;
        const pos=episodes.findIndex(ep=>ep.Id===selected.Id);
        this.upNext=pos>=0?episodes[pos+1]:null;
        this.id('nextEp').hidden=!this.upNext;
        this.id('episodes').hidden=false;
        if(this.kind==='episodes')this.menu('episodes');
    }
    fail(err) {
        this.release();this.wake();
        this.q('#failure p').textContent=err instanceof PlayerError?err.message:'没有读到可播放的原片，请检查连接和登录状态。';
        this.id('failure').hidden=false;
        this.id('retry').focus();
    }
    report(text){
        if(this.status===text)return;
        this.status=text;
        const e=this.engine;
        const ended=!!e?.ended;
        const paused=e&&!e.want;
        const needsGesture=text.includes('启用声音');
        const showPlay=paused||needsGesture;
        this.id('center').hidden=!showPlay || !!this.kind || ended;
        const button=this.id('play');
        use(button,ended?'replay':showPlay?'play':'pause');
        setHint(button,ended?'重播':(showPlay?'播放':'暂停')+'  Space');
        const loader=this.id('loader');
        clearTimeout(this.waitTimer);
        loader.hidden=true;
        if(!text || paused)this.started=true;
        if(ended)this.end();
        else if(text && !showPlay){
            this.waitTimer=setTimeout(()=>{
                this.q('#loader span').textContent=text;loader.hidden=false;
            },350);
        }
        this.wake();
    }
    end(){
        this.save();
        this.menu(null);
        this.id('ending').hidden=false;
        this.q('#ending span').textContent=this.item.SeriesName?'本集播放结束':'播放结束';
        this.q('#ending h2').textContent=this.upNext?'下一集 · '+this.upNext.Name:this.item.Name;
        this.id('playNext').hidden=!this.upNext;
        this.id('playNext').textContent='下一集';
        this.id('cancelNext').hidden=true;
        if(this.upNext && this.prefs.auto){
            this.id('cancelNext').hidden=false;
            let n=8;
            this.id('playNext').textContent='继续播放  '+n+'s';
            this.countdown=setInterval(()=>{
                n--;this.id('playNext').textContent='继续播放  '+n+'s';
                if(!n)this.nextEpisode();
            },1000);
        }
    }
    cancelNext(){
        clearInterval(this.countdown);this.id('cancelNext').hidden=true;
        this.id('playNext').textContent='下一集';
    }
    nextEpisode(){ if(this.upNext)this.load(this.upNext.Id); }
    draw() {
        const e=this.engine;
        if(!e)return;
        const t=this.preview??this.skips.pending?.target??e.pos;
        const d=e.info.duration;
        const seek=this.id('seek');
        if(this.preview==null)seek.value=String(t);
        let buffered=0;
        this.videoBehind=0;
        const ranges=this.video.buffered;
        for(let i=0;i<ranges.length;i++)if(ranges.start(i)<=e.pos+.2 && ranges.end(i)>=e.pos){
            buffered=ranges.end(i);this.videoBehind=Math.max(0,e.pos-ranges.start(i));break;
        }
        const rail=this.id('rail').style;
        rail.setProperty('--scrub',clamp(100*t/d,0,100)+'%');
        rail.setProperty('--buff',clamp(100*buffered/d,0,100)+'%');
        this.videoAhead=buffered-e.pos;
        this.stats.update();
        label(this.id('now'),clock(t));
        const sub=this.entry.subs[this.subIndex];
        const picture=sub?.Codec==='PGS'&&sub.cues;
        const when=e.pos-this.delay;
        this.syncPoint(sub,when);
        label(this.id('caption'),picture?'':cueAt(this.cues,when));
        this.pictures.draw(picture,when);
        seek.setAttribute('aria-valuetext',clock(t)+' / '+clock(d));
    }
    jump(time,fromSkip=false) {
        // A committed step remains the anchor for further taps. Scrubbing,
        // chapters and track changes supersede any pending keyboard step.
        if(!fromSkip){this.skips.cancel();this.endBoost();}
        this.cancelScrub();
        const e=this.engine;
        if(!e)return;
        this.preview=null;
        this.thumbs.clear();
        this.id('ending').hidden=true;
        this.cancelNext();
        if(e.ended)e.want=true;
        this.cancelPoint();
        this.picture.hold(time);
        e.seek(time);this.draw();this.wake();
    }
    skip(direction) {
        this.skips.add(direction);
    }
    rate(rate){
        this.endBoost();
        this.playRate=rate;
        this.engine.setRate(rate);
        this.id('speed').textContent=rate===1?'倍速':rate+'×';
        this.menu(null);this.tip(rate===1?'正常速度':rate+'×');
    }
    toggle(){
        const e=this.engine;if(!e)return;
        if(this.kind){this.menu(null);return;}
        this.skips.flush();
        this.endBoost();
        if(e.ended){this.jump(0);return;}
        if(this.ac.state!=='running'){this.ac.resume().catch(()=>{});e.setPlay(true);}
        else e.setPlay(!e.want);
        if(!e.want)this.save();
        this.wake();
    }
    volume(n,persist=true){
        n=clamp(Math.round(100*n),0,100);
        this.prefs.volume=n/100;
        const value=this.muted?0:this.prefs.volume;
        this.gain?.gain.setTargetAtTime(value,this.ac.currentTime,.012);
        this.id('level').value=String(value);
        this.main.style.setProperty('--vol',value*100+'%');
        use(this.id('sound'),value>0?(value<.45?'low':'volume'):'mute');
        setHint(this.id('sound'),value>0?'静音  M':'取消静音  M');
        if(persist)this.history.save();
    }
    adjust(delta){
        this.muted=false;this.volume(this.prefs.volume+delta);
        this.tip('音量  '+Math.round(this.prefs.volume*100)+'%',780);this.wake();
    }
    cancelPoint(){
        clearTimeout(this.lookupTimer);
        this.lookup?.abort();this.lookup=null;this.point=null;
    }
    syncPoint(sub,when){
        if(sub?.cues)sub.activeTime=when;
        const point=sub?.currentPoint?.(when);
        if(point===this.point||(!point&&!this.point))return;
        this.cancelPoint();
        if(!point)return;
        this.point=point;
        // Let normal demuxing deliver the cue first. Backfill only a missing
        // indexed block, and never make playback wait for a subtitle.
        this.lookupTimer=setTimeout(()=>{
            if(this.point!==point)return;
            const controller=this.lookup=new AbortController();
            const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(6000)]);
            sub.restore(point,signal).catch(()=>{});
        },150);
    }
    subKey(s){
        const prefix=s.cues?'mkv:'+s.Codec+':':s.IsExternal?'':'embedded:';
        return (prefix+[s.Language||'',s.Title||s.DisplayTitle||s.Codec].join(':')).slice(0,96);
    }
    async chooseSub(i,manual=true) {
        if(!this.entry)return;
        const seq=++this.seq;
        this.subRequest?.abort();this.subRequest=null;
        if(manual)this.menu(null);
        const sub=this.entry.subs[i];
        let loading;
        try{
            let cues=i===-2?this.local.cues:i===-1?[]:sub?.cues;
            if(!cues){
                const request=this.subRequest=new AbortController();
                if(manual)loading=setTimeout(()=>{
                    if(seq===this.seq)this.tip('正在向 '+site.name+' 请求字幕…',1800);
                },400);
                const text=await this.entry.subtitle(i,request.signal);
                if(/^\s*\[Script Info\]/im.test(text))sub.document=text;
                cues=parseCues(text);
            }
            if(seq!==this.seq)return;
            if(i!==-1&&!sub?.cues&&!cues.length&&!(i===-2?this.local:sub)?.document)throw new Error();
            this.cancelPoint();
            const previous=this.entry.subs[this.subIndex];
            if(previous?.cues)delete previous.activeTime;
            this.cues=cues;this.subIndex=i;
            if(i!==-1)this.lastSub=i;
            if(manual&&i!==-2)rememberSub(this,i);
            this.ass.choose();
            this.id('tracks').classList.toggle('has-caption',i!==-1);
            this.draw();
            if(manual){
                const title=sub?.only?'片段字幕  '+clock(sub.only.from)+' – '+clock(sub.only.to)
                    :sub?.cues?[sub.DisplayTitle||'内封字幕',sub.Codec].join(' · '):'字幕已开启';
                this.tip(i===-1?'字幕已关闭':title);
            }
        }catch(error){
            if(seq===this.seq)this.tip(error instanceof PlayerError?error.message:'无法读取字幕，可导入本地字幕',2600);
        }finally{
            clearTimeout(loading);
            if(seq===this.seq)this.subRequest=null;
        }
    }
    async file(file){
        if(!this.entry||!file)return;
        const seq=++this.seq;this.id('file').value='';
        this.subRequest?.abort();this.subRequest=null;
        try{
            if(file.size>5e6||!/\.(?:srt|vtt|ass|ssa)$/i.test(file.name))throw new Error();
            const data=await file.arrayBuffer();let text;
            try{text=new TextDecoder('utf-8',{fatal:true}).decode(data);}
            catch{text=new TextDecoder('gb18030').decode(data);}
            const cues=parseCues(text);
            const doc=/^\s*\[Script Info\]/im.test(text)?text:null;
            if(!cues.length&&!doc)throw new Error();
            if(seq!==this.seq)return;
            this.local={name:file.name,cues,document:doc};this.chooseSub(-2);
        }catch{if(seq===this.seq)this.tip('请使用小于 5 MB 的 SRT、VTT、ASS 或 SSA 字幕');}
    }
    setAudio(i){
        this.menu(null);
        if(this.info.index===i)return;
        this.info.index=i;
        this.jump(this.engine.pos);this.tip(this.info.list[i].label);
    }
    audioPreference(key,on){
        this.applyPrefs();
        const info=this.info;
        if(key==='stereo'){
            info.stereo=on;
            if(info.list[info.index].channels>2)this.jump(this.engine.pos);
        }else if(on && info.list[info.index].kind!=='truehd'){
            const next=alternate(info,true);
            if(next>=0)this.setAudio(next);
            else this.tip('已记住偏好，当前语言没有可用的 TrueHD 音轨',2600);
        }
    }
    full(){
        const exit=!!this.shadow.fullscreenElement;
        (exit?document.exitFullscreen():this.main.requestFullscreen()).catch(()=>this.tip('暂时无法切换全屏'));
    }
    toggleStats(){
        if(!this.engine)return;
        if(this.kind)this.menu(null);
        this.stats.toggle();
        this.main.focus({preventScroll:true});
    }
    bind(){
        const {id,main,dialog}=this;
        const hold=bindHoldSpeed(this);
        this.endBoost=hold.cancel;
        const actions={
            pip:()=>{this.menu(null);togglePip(this).catch(()=>this.tip('当前窗口无法开启画中画'));},
            details:()=>this.toggleStats(),statsClose:()=>this.toggleStats(),
            exit:()=>this.close(),backOut:()=>this.close(),retry:()=>this.load(this.request),
            play:()=>this.toggle(),center:()=>this.toggle(),prev:()=>this.skip(-1),next:()=>this.skip(1),
            nextEp:()=>this.nextEpisode(),playNext:()=>this.nextEpisode(),again:()=>this.jump(0),
            cancelNext:()=>this.cancelNext(),dismiss:()=>this.menu(null),full:()=>this.full(),
            sound:()=>{this.muted=this.prefs.volume>0&&!this.muted;this.volume(this.prefs.volume||.5);}
        };
        for(const k of ['episodes','tracks','speed','settings','chapters'])actions[k]=()=>this.menu(this.kind===k?null:k);
        for(const [key,fn] of Object.entries(actions))id(key).onclick=()=>{
            fn();
            if(dialog.open && !this.kind)main.focus({preventScroll:true});
        };
        dialog.addEventListener('cancel',e=>{
            e.preventDefault();
            if(this.kind)this.menu(null);
            else if(this.stats.enabled && this.engine)this.toggleStats();
            else this.close();
        });
        const pointer=e=>{if(e.button!==2 && !(e.buttons&2))this.wake();};
        main.addEventListener('pointermove',pointer,{passive:true});
        main.addEventListener('pointerdown',pointer,{passive:true});
        main.addEventListener('pointerup',pointer,{passive:true});
        // Hiding the controls also fires pointerleave if the cursor rests over
        // them. Only physical pointer activity should bring them back.
        main.onwheel=e=>{
            if(!this.engine || e.target.closest('#panel,#stats') || e.ctrlKey || !e.deltaY)return;
            e.preventDefault();e.stopPropagation();this.adjust(e.deltaY<0?.05:-.05);
        };
        main.ondragover=e=>{if(this.engine){e.preventDefault();e.dataTransfer.dropEffect='copy';}};
        main.ondrop=e=>{e.preventDefault();this.file(e.dataTransfer.files[0]);};
        id('file').onchange=e=>this.file(e.target.files[0]);
        // A range can produce dozens of input events per drag. Keep live
        // previews but coalesce all preference writes, including checkpoints.
        const finishEdit=()=>this.history?.endEdit();
        main.addEventListener('pointerdown',e=>{
            if(e.button===0&&e.target.matches('input[type=range]:not(#seek)')){
                this.history?.beginEdit();
                const win=main.ownerDocument.defaultView;
                const listeners=new AbortController();
                for(const name of ['pointerup','pointercancel','blur'])win.addEventListener(name,event=>{
                    if(name==='blur'&&event.target!==win)return;
                    if(name!=='blur'&&event.pointerId!==e.pointerId)return;
                    listeners.abort();finishEdit();
                },{capture:true,signal:listeners.signal});
            }
        },true);
        main.addEventListener('dblclick',e=>{
            const s=e.target;
            if(!s.matches('input[type=range][data-default]')||s.disabled)return;
            e.preventDefault();e.stopPropagation();
            s.value=s.dataset.default;
            s.dispatchEvent(new Event('input',{bubbles:true}));
            s.dispatchEvent(new Event('change',{bubbles:true}));
            this.releaseScale?.();
        });
        id('level').dataset.default='.65';
        id('level').title='双击恢复 65%';
        id('level').oninput=e=>{this.muted=false;this.volume(+e.target.value);};
        this.cancelScrub=bindScrub(this);
        const clicked=e=>{
            if(this.kind){this.menu(null);return;}
            if(e.detail>1){clearTimeout(this.clickTimer);return;}
            this.clickTimer=setTimeout(()=>this.toggle(),235);
        };
        this.video.onclick=clicked;
        this.video.ondblclick=()=>{clearTimeout(this.clickTimer);this.full();};
        document.addEventListener('fullscreenchange',()=>{
            if(!dialog.open)return;
            const on=!!this.shadow.fullscreenElement;
            use(id('full'),on?'restore':'full');
            setHint(id('full'),on?'退出全屏  F':'全屏  F');
            this.wake();
        });
        window.addEventListener('pagehide',()=>this.close());
        document.addEventListener('visibilitychange',()=>{if(document.hidden)this.save();});
        this.keys=e=>{
            if(!dialog.open || e.ctrlKey || e.altKey || e.metaKey)return;
            if(this.pip&&e.currentTarget!==this.pip)return;
            const key=e.key.length===1?e.key.toLowerCase():e.key;
            if(key==='Escape'){
                if(this.kind){e.preventDefault();e.stopImmediatePropagation();this.menu(null);}
                else if(this.stats.enabled && this.engine){e.preventDefault();e.stopImmediatePropagation();this.toggleStats();}
                else if(this.pip){e.preventDefault();this.pip.close();}
                else if(!this.shadow.fullscreenElement){e.preventDefault();e.stopImmediatePropagation();this.close();}
                return;
            }
            if(!this.engine)return;
            // The window listener sees the host of our closed shadow root.
            // Leave the focused settings control's native key handling intact.
            const focus=this.shadow.activeElement;
            if(focus?.classList.contains('step-value')){
                e.stopImmediatePropagation();
                if(key==='Enter'){e.preventDefault();focus.blur();main.focus({preventScroll:true});}
                return;
            }
            if(focus?.classList.contains('tone-slider')&&key.startsWith('Arrow')){
                e.stopImmediatePropagation();return;
            }
            if(key==='ArrowRight'){
                e.preventDefault();e.stopImmediatePropagation();
                hold.rightDown(e);
                return;
            }
            const act={
                p:actions.pip,j:()=>{if(!id('chapters').hidden)actions.chapters();},
                ' ':()=>{if(this.kind)this.menu(null);this.toggle();},
                ArrowLeft:actions.prev,ArrowUp:()=>this.adjust(.05),ArrowDown:()=>this.adjust(-.05),
                m:actions.sound,f:actions.full,s:actions.tracks,n:actions.nextEp,i:actions.details,
                h:this.picture.available?()=>this.picture.toggle():undefined,
                e:()=>{if(!id('episodes').hidden)actions.episodes();},
                c:()=>{if(this.subIndex!==-1||this.subRequest)this.chooseSub(-1);else if(this.lastSub!=null || this.entry.subs.length)this.chooseSub(this.lastSub??0);else actions.tracks();},
                '?':()=>this.menu('keys')
            }[key];
            if(typeof act!=='function')return;
            e.preventDefault();e.stopImmediatePropagation();
            if(e.repeat&&!key.startsWith('Arrow'))return;
            act();if(key!=='i')this.wake();
        };
        window.addEventListener('keydown',this.keys,true);
    }
    menu(kind){
        this.history?.endEdit();
        this.releaseScale?.();
        if(kind)this.endBoost();
        this.kind=kind;
        if(kind){clearTimeout(this.noteTimer);this.id('note').hidden=true;}
        for(const id of ['tracks','speed','episodes','settings','chapters']){
            const active=kind===id||kind==='picture'&&id==='settings'||['captionStyle','subPriority'].includes(kind)&&id==='tracks';
            this.id(id).classList.toggle('active',active);
            this.id(id).setAttribute('aria-expanded',String(active));
        }
        this.id('center').hidden=!!kind || !this.engine || this.engine.ended || (this.engine.want && !this.status?.includes('启用声音'));
        this.id('panel').hidden=!kind;
        this.main.classList.toggle('menu-open',!!kind);
        if(kind && this.info) {
            this.cancelNext();
            this.id('ending').hidden=true;
            this.id('panel').dataset.kind=kind;
            renderMenu(this,kind);
            this.id('options').scrollTop=0;
        } else this.id('options').replaceChildren();
        if(this.dialog.open)this.main.focus({preventScroll:true});
        this.wake();
    }
}
export function mount(){
    if(!document.body || document.getElementById(site.id+'-original-theater'))return;
    const p=new Theater();
    placeButton(id=>p.open(id),()=>p.close());
    document.currentScript?.registerPosterPlayer?.(id=>p.open(id,true));
}
