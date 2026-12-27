import {PlayerError, audioBuffers, seekStart, streamVideo} from './media.js';
import {tempoProcessor} from './tempo.js';
import {outputWidth,mixPcm} from './sound.js';
import {SoftwareFeed} from './software.js';

function onEvent(target, name, signal) {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const finish = e => {
            target.removeEventListener(name,finish);
            target.removeEventListener('error',finish);
            signal.removeEventListener('abort',finish);
            if (signal.aborted) reject(signal.reason);
            else if (e.type === 'error') reject(new PlayerError('Chrome 无法读取视频分片。'));
            else resolve();
        };
        target.addEventListener(name,finish);
        target.addEventListener('error',finish);
        signal.addEventListener('abort',finish,{once:true});
    });
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
// Keep a single media element, MediaSource and video track for the whole item.
// Chrome keeps the last native video frame during a seek, including PQ/HLG.
// A buffered seek replaces only the audio job. The remuxer keeps reading.
class VideoFeed {
    constructor(video,info){
        this.video=video;
        this.info=info;
        this.life=new AbortController();
        this.trimming=false;
    }
    close(){
        this.read?.controller.abort();
        this.life.abort();
        if(!this.url)return;
        this.video.pause();
        this.video.removeAttribute('src');
        this.video.load();
        URL.revokeObjectURL(this.url);
        this.url=null;
    }
    async initialize(){
        const {video,info}=this;
        if(!window.MediaSource || !MediaSource.isTypeSupported(info.mime)){
            throw new PlayerError('当前 Chrome 的分段播放不支持 '+info.codec.toUpperCase()+'。请确认已启用图形加速。');
        }
        const source=this.source=new MediaSource();
        this.url=URL.createObjectURL(source);
        const opened=onEvent(source,'sourceopen',this.life.signal);
        video.src=this.url;
        await opened;
        this.life.signal.throwIfAborted();
        this.sb=source.addSourceBuffer(info.mime);
        source.duration=info.duration;
    }
    buffered(t){
        if(!this.read?.primed || this.trimming || !this.sb || this.source.readyState==='closed')return false;
        const ranges=this.sb.buffered;
        for(let i=0;i<ranges.length;i++){
            if(t>=ranges.start(i) && t<ranges.end(i)-.04)return true;
        }
        return false;
    }
    move(t,ready,fail){
        this.fail=fail;
        if(this.buffered(t)){
            this.read.anchor=t;
            this.video.currentTime=t;
            ready();
            return;
        }
        this.read?.controller.abort();
        const read=this.read={controller:new AbortController(),primed:false,anchor:t};
        this.produce(read,ready).catch(err=>{
            if(!read.controller.signal.aborted && this.read===read)this.fail(err);
        });
    }
    async produce(read,ready){
        const {signal}=read.controller;
        const {info,video}=this;
        const target=read.anchor;
        this.initializing??=this.initialize();
        await this.initializing;
        signal.throwIfAborted();
        const first=await seekStart(info,target);
        signal.throwIfAborted();
        const {sb,source}=this;
        // A cancelled request may have handed a complete fragment to Chrome.
        // Wait for its update to finish before changing the buffered ranges.
        if(sb.updating)await onEvent(sb,'updateend',signal);
        signal.throwIfAborted();
        if(sb.buffered.length){
            sb.remove(0,Infinity);
            await onEvent(sb,'updateend',signal);
            signal.throwIfAborted();
        }
        if(source.readyState==='open'){
            sb.abort();
            if(source.duration!==info.duration)source.duration=info.duration;
        }
        const plan=()=>info.flow.plan(info.bytesPerSecond,video.playbackRate);
        const append=async block=>{
            signal.throwIfAborted();
            const cutoff=video.currentTime-plan().behind;
            if(read.primed && !video.seeking && cutoff>0 && sb.buffered.length && sb.buffered.start(0)<cutoff-4){
                this.trimming=true;
                try{
                    sb.remove(0,cutoff);
                    await onEvent(sb,'updateend',signal);
                }finally{this.trimming=false;}
            }
            signal.throwIfAborted();
            try{sb.appendBuffer(block);}
            catch(error){
                // The browser's quota can be lower than the estimated budget,
                // particularly for variable-bitrate remuxes. Free history first.
                const trim=video.currentTime-4;
                if(error.name!=='QuotaExceededError'||!read.primed||video.seeking||
                    !sb.buffered.length||trim<=sb.buffered.start(0))throw error;
                this.trimming=true;
                try{
                    sb.remove(0,trim);
                    await onEvent(sb,'updateend',signal);
                }finally{this.trimming=false;}
                signal.throwIfAborted();sb.appendBuffer(block);
            }
            await onEvent(sb,'updateend',signal);
            signal.throwIfAborted();
            if(!read.primed && sb.buffered.length){
                const start=Math.max(sb.buffered.start(0),target);
                if(start>.005 || video.currentTime>.005 || video.seeking || video.ended)video.currentTime=start;
                read.primed=true;
                ready();
            }
        };
        const throttle=async()=>{
            while(!signal.aborted && sb.buffered.length &&
                sb.buffered.end(sb.buffered.length-1)-Math.max(read.anchor,video.currentTime)>plan().ahead){
                await sleep(110);
            }
            signal.throwIfAborted();
        };
        await streamVideo(info,first,signal,append,throttle);
        signal.throwIfAborted();
        if(!read.primed)throw new PlayerError('没有收到可播放的视频分片。');
        if(source.readyState==='open')source.endOfStream();
    }
}

// Video is the only playback clock. Keep a short queue of decoded PCM, with no audio encoder.
export class Engine {
    constructor(video,ac,gain,info,notify,fail,tryAlternate) {
        this.video=video; this.ac=ac; this.gain=gain; this.info=info;
        this.notify=notify; this.fail=fail; this.want=true; this.pos=0; this.job=null;
        this.scheduled=0; this.ended=false; this.rate=1;
        this.tryAlternate=tryAlternate;
        this.surface=video;
        if(info.codec==='hevc'&&(!window.MediaSource||!MediaSource.isTypeSupported(info.mime))){
            if(info.dv?.base)throw new PlayerError('播放杜比视界兼容基础层需要 Chrome 支持 HEVC。请换用 HDR10 或 SDR 片源。');
            this.feed=this.video=new SoftwareFeed(video,info);info.soft=true;
        }
    }
    stop(){
        if(this.job) { this.job.abort(); this.job=null; }
        this.feed?.close();this.feed=null;
    }
    setRate(next){
        if(this.rate===next || !(next>=.75 && next<=3))return;
        this.rate=next;
        if(!this.ended)this.applyRate?.(next);
    }
    setPlay(enabled) {
        this.want=enabled;
        if(enabled && this.ended) { this.seek(0); return; }
        if(enabled) this.ac.resume().catch(()=>{});
        else this.video.pause();
        this.pump?.();
    }
    get seeking(){
        // A new range starts before Chrome can set HTMLMediaElement.seeking.
        return this.video.seeking || this.feed?.read?.primed===false;
    }
    seek(requested) {
        this.job?.abort();
        const {ac,video,info,gain}=this;
        const keepPlaying=!info.soft&&this.want&&!video.paused&&this.feed?.buffered(requested);
        const grace=keepPlaying?performance.now()+245:0;
        if(!keepPlaying)video.pause();
        this.feed??=new VideoFeed(video,info);
        let rate=this.rate;
        video.defaultPlaybackRate=rate;
        video.playbackRate=rate;
        const time=Math.min(Math.max(0,requested),Math.max(0,info.duration-.15));
        this.pos=time; this.ended=false;this.syncMs=null;
        this.output=null;
        const job=this.job=new AbortController();
        const {signal}=job;
        const active = new Set(), queue=[],raw=[];
        let tempo=tempoProcessor(rate),drained=false;
        let videoReady=false, done=false, until=time, playing=false, starting=false;
        let offset=null, stalled=true, errorReported=false, reached=false;
        // All of these belong to one seek. Only an explicit seek may replay
        // earlier media. A pause or device wake merely changes the clock epoch.
        let playedTo=time,scheduledTo=time,waitForClock=null,wakeFrame=null;
        const report = err => {
            if(signal.aborted || errorReported) return;
            errorReported=true;
            this.stop();
            this.fail(err);
        };
        const videoFailure=err=>{
            if(signal.aborted)return;
            if(!info.soft&&info.codec==='hevc'&&!info.dv?.base&&
                (video.error?.code===3||video.error?.code===4||err?.name==='NotSupportedError'||/解码视频|分段播放|无法播放这条视频流/.test(err?.message))){
                const at=this.pos;
                this.stop();
                info.soft=true;
                this.video=this.feed=new SoftwareFeed(this.surface,info);
                this.seek(at);
                return;
            }
            report(err);
        };
        const reset = () => {
            if(offset!=null){
                // Discard future nodes, remembering only the portion that
                // actually reached the Web Audio rendering clock.
                playedTo=Math.max(playedTo,Math.min(scheduledTo,(ac.currentTime-offset)*rate));
            }
            scheduledTo=playedTo;
            for (const node of active) {
                try{node.stop();}catch{}
                node.disconnect();
            }
            active.clear(); offset=null;this.syncMs=null;
            for (const q of queue) q.sent=false;
        };
        // Retain the decoded source around the video clock. Rate changes rebuild only
        // the short PCM schedule, without replacing the MediaSource or seeking.
        const addFrames=frames=>{
            for(const {timestamp,buffer} of frames)queue.push({timestamp,buffer,end:timestamp+buffer.duration*rate,sent:false});
        };
        const schedule = t => {
            while(raw.length && raw[0].end < t-.15)raw.shift();
            let complete=done;
            for(const item of raw){
                if(item.processed)continue;
                if(item.timestamp>t+1.38*rate+.16){complete=false;break;}
                item.processed=true;
                addFrames(tempo.push(item));
            }
            if(complete&&!drained){addFrames(tempo.finish());drained=true;}
            const now=ac.currentTime;
            if (offset!=null && Math.abs((now-t/rate)-offset)>.055) reset();
            // A stationary or slightly regressing video clock must never keep
            // replaying a 60 ms chunk while the decoder wakes up.
            if(offset==null && playedTo>t+.055*rate)return;
            offset ??= now-t/rate;
            while(queue.length && queue[0].end < t-.2) queue.shift();
            for (const frame of queue) {
                if (frame.timestamp>t+1.32*rate) break;
                if (frame.sent || frame.end<=t || frame.end<=playedTo) continue;
                frame.sent=true;
                const start=offset+frame.timestamp/rate;
                const skip=Math.max(0,now-start,(playedTo-frame.timestamp)/rate);
                if (skip>=frame.buffer.duration) continue;
                const node=ac.createBufferSource();
                node.buffer=frame.buffer;
                node.connect(gain); active.add(node);
                node.onended=()=>{node.disconnect();active.delete(node);};
                node.start(Math.max(now,start+skip),skip);
                scheduledTo=Math.max(scheduledTo,frame.end);
                this.scheduled++;
            }
            this.syncMs=active.size&&scheduledTo>t?Math.round(((now-offset)-t/rate)*1000):null;
        };
        const hasAudio = t => done || until-t >= (stalled ? .45 : .08)*rate;
        const pump = () => {
            if(signal.aborted || this.ended) return;
            // Losing readyState briefly on resume is not a seek to the
            // beginning of the job. Keep the last good picture/subtitle time.
            if(videoReady&&!video.seeking&&video.readyState>=1&&Number.isFinite(video.currentTime))
                this.pos=Math.max(this.pos,video.currentTime);
            const t=this.pos;
            const hungry=!hasAudio(t);
            stalled=hungry;
            if(!this.want || hungry || !videoReady || ac.state!=='running') {
                if(!this.want&&videoReady)waitForClock=t;
                if(!video.paused&&(!this.want||performance.now()>=grace))video.pause();
                if(active.size || offset!=null) reset();
                this.notify(!this.want ? '暂停' : ac.state!=='running' ? '点一下播放以启用声音' : '正在缓冲');
                return;
            }
            if(video.paused && !starting && !reached) {
                starting=true;
                video.play().catch(err=>{
                    if(!signal.aborted && err.name!=='AbortError') videoFailure(new PlayerError('Chrome 暂时无法播放这条视频流。'));
                }).finally(()=>{starting=false;});
            }
            if(!playing || video.paused || video.seeking || video.readyState < 2) {
                if(active.size || offset!=null) reset();
                this.notify('正在缓冲');
                return;
            }
            // 'playing' may arrive before currentTime advances. Let the first
            // frame wake the scheduler, with the normal timer as a fallback
            // for hidden tabs, software decoding and low frame rates.
            if(waitForClock!=null){
                if(t<=waitForClock+.004*rate){this.notify('正在缓冲');return;}
                waitForClock=null;
            }
            schedule(t);
            this.notify('');
        };
        this.pump=pump;
        this.applyRate=next=>{
            if(signal.aborted||rate===next)return;
            reset();
            queue.length=0;
            for(const item of raw)item.processed=false;
            rate=next;tempo=tempoProcessor(rate);drained=false;
            video.defaultPlaybackRate=rate;
            video.playbackRate=rate;
            try{pump();}catch(e){report(e);}
        };
        const cancelWake=()=>{
            if(wakeFrame!=null)video.cancelVideoFrameCallback(wakeFrame);
            wakeFrame=null;
        };
        const wait=event=>{
            if(event.type==='waiting'&&playing&&this.want&&!video.seeking&&video.readyState<3)
                info.flow.stall();
            playing=false;cancelWake();reset();
            if(videoReady)waitForClock=this.pos;
        };
        for(const ev of ['waiting','seeking','pause']) video.addEventListener(ev,wait,{signal});
        video.addEventListener('playing',()=>{
            playing=true;
            if(waitForClock!=null&&wakeFrame==null&&video.requestVideoFrameCallback){
                wakeFrame=video.requestVideoFrameCallback(()=>{wakeFrame=null;pump();});
            }
            pump();
        },{signal});
        signal.addEventListener('abort',cancelWake,{once:true});
        video.addEventListener('seeked',()=>{if(!video.paused&&video.readyState>=3){playing=true;pump();}},{signal});
        video.addEventListener('ended',()=>{
            reached=true; this.ended=true; this.want=false; reset(); this.pos=info.duration; this.notify('播放完毕');
        },{signal});
        video.addEventListener('error',()=>{
            if(video.error) videoFailure(new PlayerError('Chrome 解码视频失败。当前设备可能不支持该视频格式。'));
        },{signal});
        const timer=setInterval(()=>{try{pump();}catch(e){report(e);}},60);
        signal.addEventListener('abort',()=>{clearInterval(timer); this.pump=null; this.applyRate=null; reset(); queue.length=0;raw.length=0;},{once:true});
        const prepareAudio = async()=>{
            let any=false;
            const audio=info.list[info.index];
            // Interleaved tracks share a 48 MiB range cache. Keep their read
            // positions close on large remuxes or each track re-fetches the other.
            const secondsOfPcm=16*1024**2/((audio.sampleRate||48000)*audio.channels*4);
            for await (const item of audioBuffers(audio.track,time,audio.kind,signal)) {
                signal.throwIfAborted();
                const end=item.timestamp+item.buffer.duration;
                if (end<this.pos-.01) continue;
                any=true;
                const input=item.buffer.numberOfChannels;
                if(this.output?.input!==input){
                    const width=outputWidth(ac.destination,input,info.stereo);
                    this.output={input,width};
                }
                const buffer=mixPcm(item.buffer,this.output.width);
                raw.push({timestamp:item.timestamp,end,buffer,processed:false});
                until=end;
                // A seek may have its video frame ready before the decoder
                // produces PCM. Wake on that edge instead of the next 60 ms tick.
                if(stalled && videoReady && hasAudio(this.pos))pump();
                const lead=Math.min(secondsOfPcm,info.flow.plan(info.bytesPerSecond,rate).ahead-16*1024**2/(info.bytesPerSecond||1));
                while(!signal.aborted && until-this.pos>Math.max(3.2,2.5*rate,lead)) await sleep(100);
                signal.throwIfAborted();
            }
            signal.throwIfAborted();
            if(!any && time<info.duration-1){
                if(audio.kind==='truehd' && this.tryAlternate?.())return;
                throw new PlayerError('没有解出可用的声音，请换一条音轨。');
            }
            done=true;
            if(stalled && videoReady)pump();
        };
        this.notify('正在缓冲');
        try{this.feed.move(time,()=>{videoReady=true;pump();},videoFailure);}
        catch(err){videoFailure(err);return;}
        prepareAudio().catch(err=>{
            if(signal.aborted)return;
            // Preserve explicit server access / HTTP errors. A different track
            // cannot fix a rejected request to the same original file.
            if(!(err instanceof PlayerError) && info.list[info.index].kind==='truehd' && this.tryAlternate?.())return;
            report(err instanceof PlayerError ? err :
                new PlayerError('本地音频解码失败。请确认网页允许 WebAssembly 和 Worker。'));
        });
    }
}
