import {colorParams,createRenderer,supportsHDR} from './pq-renderer.js';

// Initial values for PQ rendering. No monitor calibration is assumed.
function defaults(){return {ev:0,sat:100,shadows:0,white:300,peak:2000};}
const rules={ev:[-15,15],sat:[60,140],shadows:[-10,10],white:[80,480],peak:[400,4000]};
function sanitize(saved){
    const params=defaults();
    for(const [name,[low,high]] of Object.entries(rules)){
        const v=saved?.[name];
        if(Number.isFinite(v))params[name]=Math.max(low,Math.min(high,Math.round(v)));
    }
    return params;
}

export class Picture{
    get defaults(){return defaults();}
    constructor(p){
        this.p=p;
        this.video=p.video;
        this.display=matchMedia('(dynamic-range: high)');
        this.display.addEventListener('change',()=>{
            if(!this.available||this.p.prefs.pq.output!=='auto')return;
            this.apply();this.refresh();
        });
        this.video.addEventListener('seeked',()=>{if(!this.locked)this.render();});
        this.video.addEventListener('loadeddata',()=>this.render());
        this.video.addEventListener('pause',()=>this.render());
        document.addEventListener('visibilitychange',()=>{if(!document.hidden)this.render();});
        this.reset();
    }
    reset(){
        this.unlock();
        this.session=null;
        this.available=false;
        this.error=false;this.preparing=false;this.reported=false;
        this.stopFrames();
        this.renderer?.close();
        this.renderer=null;
        this.p.id('pictureMode').hidden=true;
    }
    open(config){
        if(!supportsHDR(config.colorSpace))return;
        this.transfer=config.colorSpace.transfer;
        const pref=this.p.prefs.pq;
        this.p.prefs.pq={output:['hdr','sdr'].includes(pref?.output)?pref.output:'auto',
            active:pref?.active===true,hdr:sanitize(pref?.hdr),sdr:sanitize(pref?.sdr)};
        this.session={};
        this.available=true;
        this.apply();
    }
    get hdr(){
        const output=this.p.prefs.pq.output;
        return output==='auto'?this.display.matches:output==='hdr';
    }
    get tuning(){return this.p.prefs.pq[this.hdr?'hdr':'sdr'];}
    get nativeOnly(){return !navigator.gpu;}
    get enabled(){return this.available&&!this.nativeOnly&&this.p.prefs.pq.active&&!this.error;}
    get label(){
        if(this.nativeOnly)return 'Chrome 原生';
        if(this.error)return '已回到 Chrome 原生';
        if(!this.enabled)return 'Chrome 原生';
        if(this.preparing)return '正在校验';
        return this.hdr?'HDR 参考':'映射到 SDR';
    }
    refresh(){
        if(!this.available)return;
        const detail=this.p.id('pictureMode');
        detail.hidden=false;detail.textContent='BT.2020 / '+this.transfer.toUpperCase()+'  ·  '+this.label;
        if(this.p.kind==='picture'||this.p.kind==='settings'){
            const offset=this.p.id('options').scrollTop;
            this.p.menu(this.p.kind);
            this.p.id('options').scrollTop=offset;
        }
    }
    toggle(){
        if(!this.available)return;
        if(this.nativeOnly){this.p.tip('当前连接使用 Chrome 原生 HDR，参考还原需要 HTTPS 和 WebGPU',3000);return;}
        this.p.prefs.pq.active=!this.enabled;
        this.error=false;
        this.p.history.save();
        this.apply();this.refresh();
        this.p.tip(this.label);
    }
    output(mode){
        this.p.prefs.pq.output=mode;
        this.p.history.save();
        this.apply();this.refresh();
    }
    tune(param,value){
        if(param==='reset')Object.assign(this.tuning,defaults());
        else this.tuning[param]=value;
        const enabled=this.enabled;
        this.p.prefs.pq.active=true;this.error=false;
        this.p.history.save();
        this.apply();
        if(!enabled||param==='reset')this.refresh();
    }
    stopFrames(){
        this.unlock();
        if(this.callback!=null)this.video.cancelVideoFrameCallback(this.callback);
        this.callback=null;
        if(this.renderer)this.renderer.canvas.hidden=true;
    }
    fallback(){
        if(!this.available||this.error)return;
        this.stopFrames();
        this.error=true;this.preparing=false;
        this.renderer?.close();this.renderer=null;
        this.session={};
        this.refresh();
        this.p.tip('HDR 调整不可用，已恢复原生播放',2400);
    }
    apply(){
        if(!this.enabled){this.stopFrames();return;}
        this.params=colorParams(this.tuning,this.hdr,this.transfer);
        if(this.renderer){
            this.render();this.schedule();return;
        }
        if(this.preparing)return;
        const session=this.session;
        this.preparing=true;
        const fail=()=>{if(this.session===session)this.fallback();};
        createRenderer(fail,this.transfer).then(renderer=>{
            if(this.session!==session){renderer.close();return;}
            this.preparing=false;
            this.renderer=renderer;
            this.video.after(renderer.canvas);
            this.apply();
            this.refresh();
            if(this.enabled)this.p.tip(this.label);
        }).catch(fail);
    }
    schedule(){
        if(this.callback!=null||!this.enabled||!this.renderer)return;
        this.callback=this.video.requestVideoFrameCallback((_,frame)=>{
            this.callback=null;
            if(this.locked&&!this.video.seeking&&Math.abs(frame.mediaTime-this.video.currentTime)<.25&&
                frame.mediaTime>=this.target-.2)this.unlock();
            this.render();this.schedule();
        });
    }
    unlock(){
        clearTimeout(this.unlockTimer);
        this.locked=false;
    }
    hold(time){
        this.unlock();
        if(!this.enabled||!this.renderer||this.renderer.canvas.hidden||this.p.info.soft)return;
        // Keep the last validated extended-range texture until the target
        // frame is submitted. Never replace it with a seek/pause still.
        this.target=time;this.locked=true;
        this.unlockTimer=setTimeout(()=>{this.unlock();this.render();},1250);
    }
    render(){
        const v=this.video;
        if(!this.enabled||!this.renderer||this.locked||v.ownerDocument.hidden||v.readyState<2||v.seeking||!v.videoWidth)return;
        try{
            if(!this.reported){
                const frame=new VideoFrame(v);
                const valid=supportsHDR(frame.colorSpace)&&frame.colorSpace.transfer===this.transfer;
                frame.close();
                if(!valid){this.fallback();return;}
                this.reported=true;
            }
            this.renderer.draw(v,this.params);
        }catch{this.fallback();}
    }
}
