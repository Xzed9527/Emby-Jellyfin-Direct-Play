import {base,isWeb,matchesServer,newSessionId} from './base.js';
// Emby API, login, virtualized posters and detail-page integration.
const getClient=()=>window.ApiClient||window.connectionManager?.currentApiClient?.();
const userId=api=>api?.getCurrentUserId?.()||api?._serverInfo?.UserId;
function authHeaders(api,uid,initial){
    const auth=api.accessToken();
    if(!matchesServer(api,true)||!auth||userId(api)!==uid||getClient()!==api)throw new Error('SESSION_CHANGED');
    const headers=new Headers(initial);
    headers.set('X-Emby-Token',auth);
    return headers;
}
async function shows(api,uid,path,params,signal){
    const u=new URL(base+'/emby/Shows/'+path,location.origin);
    u.search=new URLSearchParams({UserId:uid,...params});
    const res=await fetch(u,{headers:authHeaders(api,uid),credentials:'same-origin',
        mode:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
    if(!res.ok)throw new Error('SHOWS_UNAVAILABLE');
    return res.json();
}
function requestFor(button){
    const card=button.closest('.card');
    if(!card||card.closest('.multi-select-active,.item-multiselected,.hide,[hidden],[aria-hidden="true"]'))return;
    const list=card.closest('.itemsContainer');
    // Emby's virtual scroller reuses cards. Resolve the current record with
    // the same bound-list API as its own button, never by slot or artwork.
    const item=list?.getItemFromElement?.(card);
    const id=String(item?.Id??card.dataset.id??'');
    const type=item?.Type||card.dataset.type;
    const server=item?.ServerId||card.dataset.serverid;
    if(!/^[\w-]{1,128}$/.test(id)||!['Movie','Episode','Series','Season','Video','MusicVideo'].includes(type))return;
    if(item?.PlayAccess==='None'||item?.IsMissing||item?.LocationType==='Virtual'||item?.MediaType==='Audio')return;
    const api=window.ApiClient||window.connectionManager?.currentApiClient?.();
    const current=typeof api?.serverId==='function'?api.serverId():api?._serverInfo?.Id;
    if(!matchesServer(api,true)||server&&current&&server!==current)return;
    return {id,api,uid:userId(api),href:location.href};
}

export const site=Object.freeze({
    id:'emby',name:'Emby',apiRoot:base+'/emby',accent:'#7ee780',
    entryColors:['#182021c4','#89e68a','#258733'],
    allowed:isWeb,
    details:hash=>hash.includes('?')&&!/videoosd|liveTv|dashboard/i.test(hash),
    posterSelector:'button.cardOverlayFab-primary[data-action]',
    chooseButton:buttons=>buttons.at(-1),allowFallback:true,
    getClient,userId,requestFor,authHeaders,shows,
    canRead:api=>typeof api?.getItem==='function',
    async item(api,uid,id){
        if(!matchesServer(api,true)||userId(api)!==uid||getClient()!==api)throw new Error('SESSION_CHANGED');
        return api.getItem(uid,id);
    },
    episodeParams:{Fields:'SeriesName,SeasonId,SeriesId'},
    sessionId:id=>id||newSessionId()
});
