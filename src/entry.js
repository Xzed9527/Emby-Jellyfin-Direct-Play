import {site} from './site.js';
import {detailId} from './media.js';
import {icon} from './icons.js';
export function placeButton(onStart,onLeave){
    const mount=document.createElement('span');
    mount.id=site.id+'-original-entry';
    const shadow=mount.attachShadow({mode:'closed'});
    shadow.innerHTML='<style>:host{display:inline-flex;align-self:center;flex:0 0 auto;vertical-align:middle;margin:0 6px;line-height:1} button{appearance:none;height:var(--h,42px);display:inline-flex;align-items:center;justify-content:center;gap:.54em;white-space:nowrap;border-radius:var(--r,7px);border:1px solid #ffffff42;color:white;background:linear-gradient(120deg,#ffffff22,#ffffff13),'+site.entryColors[0]+';box-shadow:0 2px 7px #0001;box-sizing:border-box;padding:0 .96em 0 .86em;cursor:pointer;letter-spacing:.025em;font:600 var(--f,16px)/1.15 "Segoe UI","Microsoft YaHei UI",sans-serif;transition:.16s ease}button:hover,button:focus-visible{background:#f7faf7;color:#111719;outline:0;border-color:#fff}button:active{transform:scale(.97)}svg{width:1.17em;height:1.17em;color:'+site.entryColors[1]+'}button:hover svg,button:focus-visible svg{color:'+site.entryColors[2]+'}</style><button type="button" title="原片直放 · Alt + P">'+icon('play')+'原片直放</button>';
    const btn=shadow.querySelector('button');
    let pageId=null, anchor=null,lastUrl='',scheduled=false,raf=0;
    const shown=el=>el && !el.closest('.hide,[hidden],[aria-hidden="true"],.page-hidden,.inactivePage') && el.getClientRects().length && getComputedStyle(el).visibility!=='hidden';
    function find() {
        const groups=['.mainDetailButtons','.detailButtons','.itemDetailPage .itemActions','.detailPageContent .actions','.detailPagePrimaryContainer','.itemDetailPage','.detailPageContent'];
        for(const selector of groups){
            const active=Array.from(document.querySelectorAll(selector)).filter(shown).reverse();
            for(const bar of active) {
                const isPlay=el=>/(?:^|\s)btn(?:Resume|Play)(?:$|\s)/i.test(el.className)||/^(?:play|resume)$/.test(el.dataset.action)||
                    /^(?:播放|继续播放|续播|Play|Resume)(?:\s|$)/i.test((el.getAttribute('aria-label') || el.title || el.innerText || '').trim());
                const candidates=Array.from(bar.querySelectorAll('button,a[role=button],[data-action=play],[data-action=resume]'))
                    .filter(el=>shown(el)&&isPlay(el)&&!el.closest('.card,[data-type=Trailer],.listItem'));
                if(candidates.length) {
                    const el=site.chooseButton(candidates);
                    const container=el.closest('.btnPlayContainer,.playButtonContainer,.playButtons');
                    return {el,after:container && container!==bar ? container : el};
                }
                if(site.allowFallback&&(selector==='.mainDetailButtons'||selector==='.detailButtons')) {
                    const first=[...bar.children].find(e=>e!==mount && shown(e));
                    if(first)return {el:first,before:first};
                }
            }
        }
        if(!site.allowFallback)return null;
        const el=Array.from(document.querySelectorAll('.btnPlay,.btnResume')).find(el=>shown(el)&&!el.closest('.card,.listItem,.videoOsdPage,.appfooter,.playercontrols'));
        if(el)return {el,after:el};
        const fallback=Array.from(document.querySelectorAll('.itemDetailPage .detailPagePrimaryContent .itemName,.detailPagePrimaryContainer .itemName,.itemDetailPage h1,.detailPageContent h1')).find(shown);
        return fallback?{after:fallback}:null;
    }
    function refresh(){
        scheduled=false;
        const navigated=lastUrl!==location.href;
        lastUrl=location.href;
        const next=detailId(location.hash);
        if(pageId!==next||(!next&&navigated)){onLeave();mount.remove();pageId=next;anchor=null;}
        if(!pageId)return;
        const target=find();
        if(!target){mount.remove();anchor=null;return;}
        const el=anchor=target.el;
        if(target.before && mount.nextElementSibling!==target.before)target.before.before(mount);
        if(target.after && mount.previousElementSibling!==target.after)target.after.after(mount);
        if(el){
            const style=getComputedStyle(el), h=Math.min(68,Math.max(36,el.offsetHeight||42));
            mount.style.setProperty('--h',h+'px');
            mount.style.setProperty('--r',style.borderRadius==='0px'?'7px':style.borderRadius.includes('%')?'999px':style.borderRadius);
            mount.style.setProperty('--f', Math.max(13,Math.min(17,parseFloat(style.fontSize)||15,h*.35))+'px');
            mount.style.order=style.order;
        }
    }
    function enqueue(){
        if(!scheduled){scheduled=true;raf=requestAnimationFrame(refresh);}
    }
    function start(){
        const id=detailId(location.hash);
        if(!id)return;
        if(pageId!==id)refresh();
        onStart(id,anchor);
    }
    btn.onclick=e=>{e.preventDefault();e.stopPropagation();start();};
    btn.addEventListener('keydown',e=>e.stopPropagation());
    window.addEventListener('keydown',e=>{
        if(!e.repeat && e.altKey && !e.ctrlKey && e.code==='KeyP' && detailId(location.hash) &&
            !e.target.closest?.('input,textarea,[contenteditable=true]')){
            e.preventDefault();e.stopPropagation();start();
        }
    },true);
    window.navigation?.addEventListener('currententrychange',enqueue);
    window.addEventListener('hashchange',enqueue);
    window.addEventListener('popstate',enqueue);
    window.addEventListener('resize',enqueue);
    const obs=new MutationObserver(events=>{
        if(location.href!==lastUrl || (pageId && (!mount.isConnected || events.some(e=>
            e.target===anchor || e.target.closest?.('.mainDetailButtons,.detailButtons') ||
            (e.type==='attributes'&&e.target.matches?.('.page,.view,.itemDetailPage,[is=emby-scroller]'))))))enqueue();
    });
    obs.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden']});
    setInterval(()=>{if(location.href!==lastUrl || (pageId && !mount.isConnected))enqueue();},1000);
    refresh();
}
