import {VideoSampleSink} from 'mediabunny';
import {registerHevcDecoder} from '@hevcjs/mediabunny-plugin';
import {PlayerError} from './media.js';

// The generated video element is a display surface, not the media clock.
// Pause stops delivery without making Chrome replace the last HDR frame.
export class SoftwareFeed extends EventTarget{
    constructor(surface,info){
        super();
        this.surface=surface;this.info=info;
        this.paused=true;this.seeking=false;this.readyState=0;
        this.anchor=0;this.speed=1;this.last=0;this.start=0;
    }
    get currentTime(){
        return this.paused?this.anchor:Math.min(this.last,this.anchor+(performance.now()-this.start)*.001*this.speed);
    }
    get playbackRate(){return this.speed;}
    set playbackRate(value){
        this.anchor=this.currentTime;this.start=performance.now();this.speed=value;
    }
    async play(){
        if(!this.paused)return;
        this.start=performance.now();this.paused=false;
        if(this.readyState>=2)this.dispatchEvent(new Event('playing'));
    }
    pause(){
        if(this.paused)return;
        this.anchor=this.currentTime;this.paused=true;this.dispatchEvent(new Event('pause'));
    }
    close(){
        this.run?.abort();this.pause();
        this.writer?.abort().catch(()=>{});
        this.track?.stop();
        this.surface.pause();this.surface.srcObject=null;
    }
    move(time,ready,fail){
        this.run?.abort();
        this.pause();this.seeking=true;this.anchor=this.last=time;this.readyState=0;
        const run=this.run=new AbortController();
        this.decode(time,ready,run.signal).catch(e=>{
            if(!run.signal.aborted)fail(e instanceof PlayerError?e:new PlayerError('HEVC 本机软解失败，请检查 Chrome 的 WebAssembly 支持和片源。'));
        });
    }
    async decode(time,ready,signal){
        if(!globalThis.MediaStreamTrackGenerator)throw new PlayerError('当前 Chrome 无法显示软解画面。');
        await registerHevcDecoder({force:true,worker:true});
        signal.throwIfAborted();
        if(!this.track){
            this.track=new MediaStreamTrackGenerator({kind:'video'});
            this.writer=this.track.writable.getWriter();
            this.surface.srcObject=new MediaStream([this.track]);
        }
        const sink=new VideoSampleSink(this.info.v);
        let shown=false;
        for await(const sample of sink.samples(time)){
            try{
                signal.throwIfAborted();
                if(sample.timestamp+sample.duration<time-.001)continue;
                while(shown&&(this.paused||sample.timestamp>this.currentTime+.004)){
                    signal.throwIfAborted();
                    if(!this.paused&&sample.timestamp>this.last+.003)this.last=sample.timestamp;
                    await new Promise(resolve=>setTimeout(resolve,this.paused?45:5));
                }
                signal.throwIfAborted();
                if(shown&&this.currentTime>=this.last && this.anchor+(performance.now()-this.start)*.001*this.speed>this.last+.085){
                    this.anchor=this.last;this.start=performance.now();
                }
                this.last=Math.max(this.last,sample.timestamp+(sample.duration||1/24));
                const frame=sample.toVideoFrame();
                try{await this.writer.write(frame);}finally{frame.close();}
                signal.throwIfAborted();
                if(!shown){
                    shown=true;
                    await this.surface.play();
                    signal.throwIfAborted();
                    this.readyState=4;this.seeking=false;
                    ready();
                }
            }finally{sample.close();}
        }
        if(!shown)throw new PlayerError('软解未能读出视频帧，请换个时间点重试。');
        while(!signal.aborted&&(this.paused||this.currentTime<this.last-.003))await new Promise(r=>setTimeout(r,30));
        if(!signal.aborted){this.pause();this.dispatchEvent(new Event('ended'));}
    }
}
