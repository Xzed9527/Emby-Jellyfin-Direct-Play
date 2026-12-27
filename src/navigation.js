import {VideoSampleSink} from 'mediabunny';
import {clock} from './library.js';

export class Preview{
    constructor(p){this.p=p;this.cache=new Map();}
    clear(){
        clearTimeout(this.timer);this.id=null;
        this.p.id('preview').hidden=true;
    }
    close(){this.clear();this.cache.clear();}
    show(frac,t){
        const p=this.p,b=p.id('preview'),seek=p.id('seek'),image=p.id('still');
        const chapter=p.info.chapters?.findLast(c=>c.time<=t);
        p.id('hoverTime').textContent=clock(t);
        p.id('hoverName').textContent=chapter?.name||'';
        b.hidden=false;
        const second=Math.floor(t);
        if(second!==this.id){
            this.id=second;
            clearTimeout(this.timer);
            image.hidden=true;
            if(p.prefs.previews!==false){
                if(this.cache.has(second))this.paint(this.cache.get(second));
                else this.timer=setTimeout(()=>this.get(second,p.info),210);
            }
        }
        const pad=b.offsetWidth/2;
        b.style.left=Math.max(pad,Math.min(seek.clientWidth-pad,frac*seek.clientWidth))+'px';
    }
    paint(c){
        const canvas=this.p.id('still');
        canvas.width=c.width;canvas.height=c.height;
        canvas.getContext('2d').drawImage(c,0,0);
        canvas.hidden=false;
    }
    async get(second,info){
        if(!info||this.p.info!==info||second!==this.id)return;
        if(this.busy){this.timer=setTimeout(()=>this.get(second,info),180);return;}
        this.busy=true;
        let sample;
        try{
            const packet=await info.packets.getKeyPacket(second+.001)||await info.packets.getFirstKeyPacket();
            if(!packet||this.p.info!==info||second!==this.id)return;
            let canvas=this.cache.get(packet.timestamp);
            if(!canvas){
                sample=await new VideoSampleSink(info.v).getSample(packet.timestamp);
                if(!sample||this.p.info!==info)return;
                canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
                const g=canvas.getContext('2d',{alpha:false});
                const scale=Math.min(320/sample.displayWidth,180/sample.displayHeight);
                const w=sample.displayWidth*scale,h=sample.displayHeight*scale;
                sample.draw(g,(320-w)/2,(180-h)/2,w,h);
                this.cache.set(packet.timestamp,canvas);
            }
            this.cache.set(second,canvas);
            while(this.cache.size>36)this.cache.delete(this.cache.keys().next().value);
            if(second===this.id&&!this.p.id('preview').hidden)this.paint(canvas);
        }catch{/* Time and chapter remain available if this decoder cannot make a preview. */}
        finally{sample?.close();this.busy=false;}
    }
}

// Prefer document PiP: keep the actual video, HDR canvas, captions and controls
// together. Only browsers without that API use native video-only PiP.
export async function togglePip(p){
    if(p.pip){p.pip.close();return;}
    if(p.shadow.pictureInPictureElement===p.video){await document.exitPictureInPicture();return;}
    if(!window.documentPictureInPicture){
        await p.video.requestPictureInPicture();
        p.tip('浏览器画中画仅显示原始视频');
        return;
    }
    const info=p.info;
    const win=await window.documentPictureInPicture.requestWindow({width:540,height:304});
    if(!info||info!==p.info){win.close();return;}
    const host=win.document.createElement('div'),home=p.shadow;
    win.document.body.style.cssText='margin:0;background:black';
    win.document.body.append(host);
    const root=host.attachShadow({mode:'closed'});
    root.append(home.querySelector('style').cloneNode(true));
    const back=document.createElement('button');
    back.id='returnPip';back.textContent='正在画中画播放 · 返回网页';
    back.onclick=()=>win.close();
    p.dialog.append(back);
    const restore=()=>{
        if(p.pip!==win)return;
        p.pip=null;p.shadow=home;
        p.dialog.append(p.main);back.remove();
        p.main.classList.remove('floating');
        if(p.engine){p.ass.choose();p.wake();p.main.focus();}
    };
    win.addEventListener('pagehide',restore,{once:true});
    win.addEventListener('keydown',p.keys,true);
    win.addEventListener('keyup',p.rightUp,true);
    win.addEventListener('blur',()=>p.endBoost());
    p.pip=win;p.shadow=root;
    p.main.classList.add('floating');
    root.append(p.main);
    p.ass.choose();p.wake();p.main.focus();
}
