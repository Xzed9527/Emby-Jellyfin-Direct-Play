import {clock} from './library.js';

const clamp=(t,end)=>Math.min(Math.max(0,t),Math.max(0,end));
// This window only groups the displayed distance and the arithmetic. The
// first step never starts a timer. Repeats can replace one pending target.
const groupMs=250;

function repeatDelay(engine,target,elapsed){
    const cached=engine.feed?.buffered?.(target);
    // At a high key repeat rate let the previous frame finish decoding.
    // The quiet timer takes precedence once input stops, even on a slow link.
    const quiet=cached?55:105;
    const interval=engine.seeking?600:cached?120:300;
    return Math.min(quiet,interval-elapsed);
}

export class SkipQueue{
    constructor(player){this.p=player;}
    get pending(){
        const q=this.group;
        return q && q.target!==q.sent ? q : null;
    }
    cancel(){
        clearTimeout(this.timer);
        this.group=null;
    }
    commit(){
        clearTimeout(this.timer);
        const q=this.pending;
        if(!q||this.p.engine!==q.engine)return;
        q.sent=q.target;
        q.issued=performance.now();
        this.p.jump(q.target,true);
    }
    flush(){
        this.commit();
        this.cancel();
    }
    add(direction){
        const p=this.p,e=p.engine;
        if(!e||p.preview!=null)return;
        const now=performance.now();
        clearTimeout(this.timer);
        // Use the intended position, not a stale video clock while seeking.
        if(this.group?.engine!==e || (!this.pending && now-this.group.last>groupMs)){
            this.group={engine:e,start:e.pos,target:e.pos,sent:e.pos,issued:null};
        }
        const q=this.group;
        q.last=now;
        const step=direction<0?-p.prefs.seekBack:p.prefs.seekForward;
        const end=Math.max(0,p.info.duration-.2);
        q.target=clamp(q.target+step,end);
        if(Math.abs(q.target-q.sent)<.001)q.target=q.sent;
        const delay=this.pending && q.issued!==null ? repeatDelay(e,q.target,now-q.issued) : 0;
        if(this.pending && delay<=0)this.commit();
        else{
            if(this.pending)this.timer=setTimeout(()=>this.commit(),delay);
            p.draw();p.wake();
        }
        const delta=q.target-q.start;
        const amount=Math.abs(delta);
        const shown=amount<.001?'0':amount<.05?'<0.1':String(Number(amount.toFixed(1)));
        const text=amount<.001?(q.target<=0?'已到开头':q.target>=end?'已到结尾':'回到原位')
            :(delta<0?'快退 ':'快进 ')+shown+' 秒';
        p.tip(text+'  ·  '+clock(q.target),900);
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
