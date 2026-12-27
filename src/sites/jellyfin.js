import {base,isWeb,matchesServer} from './base.js';
// This instance serves both Jellyfin Web and the API at the same origin.
// Keep the current user's credentials in Jellyfin's own client.
function authHeaders(api,uid,initial){
    if(!matchesServer(api)||
        !uid||window.ApiClient!==api||api.getCurrentUserId()!==uid||!api.accessToken()){
        throw new Error('JELLYFIN_SESSION_CHANGED');
    }
    const native={};
    api.setRequestHeaders(native);
    if(!native.Authorization?.startsWith('MediaBrowser '))throw new Error('JELLYFIN_LOGIN_REQUIRED');
    const headers=new Headers(initial);
    headers.set('Authorization',native.Authorization);
    return headers;
}
async function jellyJson(api,uid,path,params,signal){
    if(!/^\/(?:Items\/[\w-]+|Shows\/(?:NextUp|[\w-]+\/Episodes))$/.test(path))throw new Error('Invalid catalog path');
    const url=new URL(base+path,location.origin);
    url.search=new URLSearchParams({userId:uid,...params});
    const response=await fetch(url,{headers:authHeaders(api,uid),mode:'same-origin',redirect:'error',
        credentials:'same-origin',cache:'no-store',referrerPolicy:'no-referrer',signal});
    if(!response.ok)throw new Error('JELLYFIN_'+response.status);
    const result=await response.json();
    signal.throwIfAborted();
    return result;
}

// The home scroller uses resume. React's library grid uses play.
// Only the center play control owns this shortcut, never the poster link.
function requestFor(button){
    const card=button.closest('.card');
    if(!card||card.closest('.multi-select-active,.item-multiselected,.hide,[hidden],[aria-hidden="true"],.page-hidden,.inactivePage'))return;
    const {id,type,serverid,mediatype}=card.dataset;
    if(!id||!/^[\w-]{1,128}$/.test(id)||mediatype==='Audio'||
        !['Movie','Episode','Series','Season','Video','MusicVideo'].includes(type))return;
    const api=window.ApiClient,uid=api?.getCurrentUserId?.();
    if(!uid||serverid&&api.serverId?.()!==serverid)return;
    if(!matchesServer(api))return;
    return {id,api,uid,href:location.href};
}

export const site=Object.freeze({
    id:'jellyfin',name:'Jellyfin',apiRoot:base,accent:'#74d2ff',
    entryColors:['#122432d9','#80d8ff','#0079a9'],
    allowed:()=>isWeb()&&!!document.getElementById('reactRoot'),
    details:hash=>/^#\/?details\/?\?/i.test(hash),
    posterSelector:'button.cardOverlayFab-primary[data-action],button.cardOverlayButton-centered[data-action]',
    chooseButton:buttons=>buttons.find(b=>b.classList.contains('btnPlay'))||buttons[0],allowFallback:false,
    getClient:()=>window.ApiClient,userId:api=>api?.getCurrentUserId?.(),requestFor,authHeaders,
    canRead:api=>typeof api?.setRequestHeaders==='function',
    item:(api,uid,id,signal)=>jellyJson(api,uid,'/Items/'+id,{},signal),
    shows:(api,uid,path,params,signal)=>jellyJson(api,uid,'/Shows/'+path,params,signal),
    episodeParams:{},sessionId:id=>id
});
