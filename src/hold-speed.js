// One temporary rate override. A tap and a hold must never both seek and boost.
export function bindHoldSpeed(player){
    const {video,main,id}=player, badge=id('boost');
    const holdMs=300;
    let press=null,consumeMenu=false;
    const canPlay=(engine,keyboard)=>!!engine && player.engine===engine && player.dialog.open &&
        engine.want && !engine.ended && !main.ownerDocument.hidden &&
        (keyboard || (!player.kind && !video.paused && !video.seeking));
    function finish() {
        const p=press;
        if(!p)return;
        press=null;
        clearTimeout(p.timer);
        if(p.keyboard)id('next').classList.remove('key-down');
        if(p.active) {
            badge.hidden=true;
            id('speed').textContent=player.playRate===1?'倍速':player.playRate+'×';
            if(player.engine===p.engine)p.engine.setRate(player.playRate);
        }
        try{if(p.target?.hasPointerCapture(p.pointer))p.target.releasePointerCapture(p.pointer);}catch{}
    }
    function start(p){
        press=p;
        p.timer=setTimeout(()=>{
            if(press!==p)return;
            if(!canPlay(p.engine,p.keyboard)){finish();return;}
            if(p.keyboard){
                id('next').classList.remove('key-down');
                player.skips.flush();
            }
            p.active=true;
            if(!p.keyboard)consumeMenu=true;
            const rate=player.prefs.holdRate;
            badge.hidden=false;
            id('boostValue').textContent=rate+'×';
            id('speed').textContent=rate+'×';
            p.engine.setRate(rate);
        },holdMs);
    }
    function rightDown(event){
        if(event.repeat || press)return;
        // A fresh keydown must not postpone a previous tap. Highlight the
        // control now, but only a tap may actually move the playback clock.
        id('next').classList.add('key-down');
        start({keyboard:true,engine:player.engine,at:event.timeStamp,active:false});
    }
    player.rightUp=event=>{
        if(event.key!=='ArrowRight' || !press?.keyboard)return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const p=press;
        // Check the physical event times as well as the timer in case the main
        // thread was busy. A long press must never turn into a late seek.
        const tap=!p.active && event.timeStamp-p.at<holdMs;
        finish();
        if(tap && p.engine===player.engine && player.dialog.open && !main.ownerDocument.hidden)player.skip(1);
    };
    window.addEventListener('keyup',player.rightUp,true);
    main.addEventListener('pointerdown',event=>{
        if(event.button!==2 || event.pointerType!=='mouse')return;
        consumeMenu=false;
        if(press?.keyboard)return;
        finish();
        if(event.target!==video)return;
        const engine=player.engine;
        if(!canPlay(engine,false))return;
        try{event.target.setPointerCapture(event.pointerId);}catch{}
        start({keyboard:false,pointer:event.pointerId,target:event.target,active:false,engine});
    },true);
    // Windows sends contextmenu after pointerup. A pause or focus change can
    // restore the rate long before release, so consume only this press's menu.
    main.addEventListener('contextmenu',event=>{
        if(event.button===2 && consumeMenu){
            event.preventDefault();
            event.stopPropagation();
            consumeMenu=false;
        }
    },true);
    const released=e=>{
        if(press && !press.keyboard && e.pointerId===press.pointer)finish();
    };
    window.addEventListener('pointerup',released,true);
    window.addEventListener('pointercancel',released,true);
    main.addEventListener('lostpointercapture',released,true);
    window.addEventListener('mouseup',e=>{if(press && !press.keyboard && e.button===2)finish();},true);
    window.addEventListener('pointermove',e=>{if(press && !(e.buttons&2))released(e);},true);
    window.addEventListener('blur',finish);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)finish();});
    video.addEventListener('pause',()=>{
        // An internal rebuffer/seek can temporarily pause the video element.
        if(!press?.keyboard || !press.engine.want || video.ended)finish();
    });
    video.addEventListener('ended',finish);
    return {cancel:finish,rightDown};
}
