import {clock} from './library.js';

const clamp=(t,end)=>Math.min(Math.max(0,t),Math.max(0,end));
const tapMs=205,burstMs=265;

// Show every press immediately. The demuxer and PCM clock only see the
// destination after the burst. Never carry an outstanding seek across items.
export class SkipQueue{
    constructor(player){this.p=player;}
    cancel(){
        clearTimeout(this.timer);
        this.pending=null;
    }
    defer(ms){
        if(!this.pending)return;
        clearTimeout(this.timer);
        this.timer=setTimeout(()=>this.flush(),ms);
    }
    add(direction){
        const p=this.p,e=p.engine;
        if(!e||p.preview!=null)return;
        const step=direction<0?-p.prefs.seekBack:p.prefs.seekForward;
        const q=this.pending??={engine:e,start:e.pos,target:e.pos,count:0};
        const end=Math.max(0,p.info.duration-.2);
        q.target=clamp(q.target+step,end);
        const delta=q.target-q.start;
        const amount=Math.abs(delta);
        const shown=amount<.001?'0':amount<.05?'<0.1':String(Number(amount.toFixed(1)));
        const text=amount<.001?(q.target<=0?'已到开头':q.target>=end?'已到结尾':'取消跳转')
            :(delta<0?'快退 ':'快进 ')+shown+' 秒';
        this.defer(++q.count===1?tapMs:burstMs);
        p.tip(text+'  ·  '+clock(q.target),900);p.draw();p.wake();
    }
    flush(){
        const p=this.p,q=this.pending;
        this.cancel();
        if(!q||p.engine!==q.engine)return;
        if(Math.abs(q.target-q.start)<.001){p.draw();return;}
        p.jump(q.target,true);
    }
}

export function bindScrub(p){
    const seek=p.id('seek');
    let drag=null;
    function show(time,fine=false){
        p.thumbs.show(time/p.info.duration,time);
        if(fine)p.id('hoverTime').textContent='精调  ·  '+clock(time)+'.'+Math.floor(time*10)%10;
    }
    function move(e){
        if(!drag||drag.id!==e.pointerId||!p.engine)return;
        const fine=e.shiftKey;
        const delta=(e.clientX-drag.x)/drag.width*p.info.duration;
        const t=clamp(drag.time+delta*(fine ? .1 : 1),p.info.duration);
        drag.time=t;drag.x=e.clientX;
        p.preview=t;seek.value=String(t);
        show(t,fine);p.draw();
    }
    function clear(){
        const old=drag;drag=null;
        if(old&&seek.hasPointerCapture(old.id))seek.releasePointerCapture(old.id);
        p.preview=null;p.thumbs.clear();
    }
    function cancel(){
        if(!drag&&p.preview==null)return;
        clear();p.draw();
    }
    function commit(){
        if(!p.engine)return;
        const t=p.preview??+seek.value;
        clear();p.jump(t);p.main.focus({preventScroll:true});
    }
    seek.onpointerdown=e=>{
        if(!p.engine||e.button!==0||!e.isPrimary||drag)return;
        const rect=seek.getBoundingClientRect();
        if(!rect.width)return;
        e.preventDefault();e.stopPropagation();
        const origin=p.skips.pending?.target??p.engine.pos;
        p.skips.cancel();p.endBoost();p.wake();
        seek.setPointerCapture(e.pointerId);
        drag={id:e.pointerId,width:rect.width,x:e.shiftKey?e.clientX:rect.left,time:e.shiftKey?origin:0};
        move(e);
    };
    seek.onpointermove=e=>{
        if(!p.engine)return;
        if(drag)return move(e);
        const r=seek.getBoundingClientRect();
        show(clamp((e.clientX-r.x)/r.width,1)*p.info.duration);
    };
    seek.onpointerup=e=>{if(drag?.id===e.pointerId){move(e);commit();}};
    seek.onpointercancel=seek.onlostpointercapture=e=>{if(drag?.id===e.pointerId)cancel();};
    seek.onpointerleave=()=>{if(!drag&&p.preview==null)p.thumbs.clear();};
    // Keep range events for keyboard / accessible input.
    seek.oninput=()=>{
        if(!p.engine||drag)return;
        p.skips.cancel();p.preview=+seek.value;show(p.preview);p.draw();
    };
    seek.onchange=()=>{if(!drag)commit();};
    window.addEventListener('blur',cancel);
    return cancel;
}
