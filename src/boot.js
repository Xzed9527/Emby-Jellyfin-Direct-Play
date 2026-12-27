// Shared lazy loader. Both hosts serve their own same-origin copy of the same core.
export function boot(site){
    if(window!==top||!site.allowed())return;
    if(!/Chrome\/\d+/.test(navigator.userAgent)||/Android|Mobile|SmartTV|JellyfinTheater|EmbyTheater/i.test(navigator.userAgent))return;
    const tag=document.currentScript;
    if(!tag||tag.id!==site.id+'-original-boot'||tag.dataset.loaded||tag.dataset.armed)return;
    const url=new URL('player.js',tag.src);
    if(url.origin!==location.origin)return;
    tag.dataset.armed='true';
    const marker=site.id+'-original-theater';
    let loading=false,openPoster=null,pending=null,info=null,noticeTimer=0;
    function notify(text,timeout){
        clearTimeout(noticeTimer);
        if(!info){
            info=document.createElement('div');
            info.setAttribute('role','status');
            info.style.cssText='position:fixed;bottom:8%;left:50%;transform:translateX(-50%);background:#15191df5;color:#fff;border:1px solid #ffffff26;border-radius:12px;box-shadow:0 6px 18px #0004;padding:10px 17px;z-index:2147483647;font-size:15px;pointer-events:none';
        }
        info.textContent=text;
        document.body.append(info);
        if(timeout)noticeTimer=setTimeout(()=>info.remove(),timeout);
    }
    function cancel(){
        pending=null;clearTimeout(noticeTimer);info?.remove();
    }
    function deliver(){
        const request=pending;
        cancel();
        if(request&&request.href===location.href&&openPoster&&request.api===site.getClient()&&
            request.uid===site.userId(request.api))openPoster(request.id);
    }
    function load(){
        if(loading||openPoster||document.getElementById(marker))return;
        loading=true;
        const script=document.createElement('script');
        script.src=url.href;
        script.originalSite=site;
        script.async=true;
        script.integrity='__PLAYER_INTEGRITY__';
        script.referrerPolicy='no-referrer';
        const failed=()=>{
            script.remove();loading=false;
            const requested=!!pending;cancel();
            if(requested)notify('播放器加载失败，请重试或按住 Shift 点击使用 '+site.name+' 播放',4200);
        };
        script.registerPosterPlayer=open=>{
            openPoster=open;
            delete script.registerPosterPlayer;
            delete script.originalSite;
            tag.dataset.loaded='true';
            deliver();
        };
        script.onload=()=>{if(!openPoster)failed();};
        script.onerror=failed;
        document.head.append(script);
    }
    function posterClick(e){
        if(e.defaultPrevented||e.button!==0||(!openPoster&&document.getElementById(marker)))return;
        const button=e.target.closest?.(site.posterSelector);
        if(!button||button.disabled||button.getAttribute('aria-disabled')==='true'||
            !['play','resume'].includes(button.dataset.action))return;
        cancel();
        if(e.shiftKey||e.ctrlKey||e.metaKey||e.altKey)return;
        try{pending=site.requestFor(button);}catch{return;}
        if(!pending)return;
        e.preventDefault();e.stopImmediatePropagation();
        if(openPoster){deliver();return;}
        noticeTimer=setTimeout(()=>{if(pending)notify('正在打开原片…');},200);
        load();
    }
    function attempt(){
        if(pending&&pending.href!==location.href)cancel();
        if(!site.details(location.hash)||!/[?&](?:id|itemid)=[\w-]+/i.test(location.hash))return;
        load();
    }
    window.addEventListener('click',posterClick,true);
    window.addEventListener('keydown',e=>{
        if(pending&&e.key==='Escape'){cancel();e.preventDefault();e.stopImmediatePropagation();}
    },true);
    window.addEventListener('pagehide',cancel);
    function listen(){
        // Client routing may use pushState/replaceState to open details after login.
        // Neither necessarily fires hashchange or popstate. Observe committed URLs
        // without wrapping the site's history methods or loading the bundle on home.
        if(window.navigation && 'oncurrententrychange' in window.navigation){
            window.navigation.addEventListener('currententrychange',attempt);
        }else{
            const fallback=setInterval(()=>{
                if(tag.dataset.loaded||document.getElementById(marker))clearInterval(fallback);
                else if(!document.hidden)attempt();
            },800);
        }
        addEventListener('hashchange',attempt);
        addEventListener('popstate',attempt);
        addEventListener('pageshow',attempt);
        attempt();
    }
    const arm=()=>setTimeout(listen,350);
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',arm,{once:true});
    else arm();
}
