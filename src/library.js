import {site} from './site.js';
import {PlayerError} from './media.js';

const good = id => typeof id==='string' && /^[\w-]{1,128}$/.test(id);
export const seconds=item=>Math.max(0,Number(item?.RunTimeTicks||0)/1e7);
export function clock(time) {
    const n=Math.floor(Number.isFinite(time)?Math.max(0,time):0);
    const fields=[Math.floor(n/3600),Math.floor(n/60)%60,n%60];
    return fields.slice(n>=3600?0:1).map((x,i)=>String(x).padStart(i===0&&n>=3600?1:2,'0')).join(':');
}
export function language(lang) {
    if(!lang || /^(und|zxx)$/i.test(lang))return '';
    const mapped=({chi:'zh',zho:'zh',cmn:'zh',chs:'zh-Hans',cht:'zh-Hant',eng:'en',jpn:'ja',kor:'ko',fra:'fr',fre:'fr',deu:'de',ger:'de',spa:'es',rus:'ru',yue:'yue'})[lang.toLowerCase()]||lang;
    try{return new Intl.DisplayNames(['zh-Hans'],{type:'language'}).of(mapped);}catch{return lang;}
}
export function parseCues(text) {
    if(text.length>5e6)return [];
    const hms=s=>s.replace(',','.').split(':').reduce((n,x)=>n*60+Number(x),0);
    const cues=[];
    const push=(a,b,raw)=>{
        const start=hms(a),end=hms(b);
        const line=raw.replace(/<[^>\n]*>|\{\\[^}]*\}/g,'').replace(/\\[nN]/g,'\n')
            .replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').trim();
        if(line && Number.isFinite(start)&&end>start)cues.push({start,end,line});
    };
    text=text.replaceAll('\r','');
    if(/^Dialogue:/im.test(text)) {
        for(const line of text.split('\n')) {
            if(!/^Dialogue:/i.test(line))continue;
            const cols=line.split(',');
            if(cols.length>=10&&!/\\(?:p[1-9]|pos\()/i.test(cols[9])) push(cols[1],cols[2],cols.slice(9).join(','));
        }
    }else{
        for(const group of text.split(/\n[ \t]*\n/)) {
            const lines=group.split('\n'), idx=lines.findIndex(l=>l.includes('-->'));
            const times=lines[idx]?.match(/([\d:]+[.,]\d+)\s*-->\s*([\d:]+[.,]\d+)/);
            if(times)push(times[1],times[2],lines.slice(idx+1).join('\n'));
        }
    }
    return cues.sort((a,b)=>a.start-b.start);
}
export function cueAt(cues,t){
    let left=0,right=cues.length;
    while(left<right){const i=(left+right)>>1;if(cues[i].start<=t)left=i+1;else right=i;}
    const lines=[];
    for(let i=left-1;i>=Math.max(0,left-6);i--)if(cues[i].end>t)lines.unshift(cues[i].line);
    return lines.slice(-3).join('\n');
}
export function userId(api){return site.userId(api);}
// Steps are seconds. Keep the existing fractional UI scale in saved profiles.
export const controls={
    ui:{name:'界面大小',min:50,max:110,initial:75,factor:100},
    seekBack:{name:'每次快退',min:1,max:120,initial:10,factor:1},
    seekForward:{name:'每次快进',min:1,max:120,initial:10,factor:1}
};
export const holdRates=[1.5,2,2.5,3];
export function historyFor(uid) {
    const key=site.id+'.direct.v2.'+(site.apiRoot && site.apiRoot!=='/emby'?encodeURIComponent(site.apiRoot)+'.':'')+uid;
    const defaults={volume:.65, captions:'auto', size:1, auto:false, remember:true, fit:false, stereo:false, preferTrueHd:false,previews:true};
    let state;
    try{state=JSON.parse(localStorage.getItem(key))}catch{}
    const prefs={...defaults,...state?.prefs};
    if(!holdRates.includes(prefs.holdRate))prefs.holdRate=2;
    for(const [key,{min,max,initial,factor}] of Object.entries(controls)){
        const n=Number.isFinite(prefs[key])?Math.round(prefs[key]*factor):initial;
        prefs[key]=Math.min(max,Math.max(min,n))/factor;
    }
    const positions=new Map(Array.isArray(state?.positions)?state.positions.filter(p=>Array.isArray(p)&&good(p[0])&&p[1]):[]);
    let editing=false,dirty=false;
    const save=()=>{
        if(editing){dirty=true;return;}
        try{localStorage.setItem(key,JSON.stringify({prefs,positions:[...positions].slice(-150)}));}catch{}
    };
    const beginEdit=()=>{editing=true;};
    const endEdit=()=>{editing=false;if(dirty){dirty=false;save();}};
    function remember(item,t,len,done){
        if(!prefs.remember || !item || !Number.isFinite(t) || !(len>0) || (!done && t<1))return;
        const id=String(item.Id);
        positions.delete(id);
        positions.set(id,{series:item.SeriesId,season:item.SeasonId,t:done?0:t,len,done,at:Date.now()});
        if(positions.size>150)positions.delete(positions.keys().next().value);
        save();
    }
    function position(item) {
        const p=prefs.remember && positions.get(String(item.Id));
        const stamp=Date.parse(item.UserData?.LastPlayedDate||'');
        if(p && !(stamp>p.at))return p;
        return {t:Number(item.UserData?.PlaybackPositionTicks||0)/1e7,len:seconds(item),done:!!item.UserData?.Played};
    }
    function latest(parent){
        if(!prefs.remember)return;
        return [...positions].reverse().find(([,p])=>parent.Type==='Season' ? p.season===parent.Id : p.series===parent.Id);
    }
    return {prefs,save,beginEdit,endEdit,position,remember,latest,clear(){positions.clear();save();}};
}

export function library(api,signal) {
    const uid=userId(api);
    if(!uid || !api.accessToken?.() || !site.canRead(api)) throw new PlayerError('请先登录 '+site.name+'，再打开影片详情。');
    const server=(typeof api.serverAddress==='function'?api.serverAddress():api.serverAddress)||api._serverAddress;
    if(server && new URL(server,location.origin).origin!==location.origin)throw new PlayerError('仅支持这个站点上的媒体库。');
    const get=async id=>{
        if(!good(id) || userId(api)!==uid) throw new PlayerError('无法确认影片，请回到详情页重试。');
        signal.throwIfAborted();
        const item=await site.item(api,uid,id,signal).catch(()=>{
            signal.throwIfAborted();
            throw new PlayerError(site.name+' 未返回影片详情，请确认登录和播放权限。');
        });
        signal.throwIfAborted();
        if(String(item?.Id)!==id || item.PlayAccess==='None')throw new PlayerError('当前账号无法播放这部影片。');
        return item;
    };
    async function query(path,params){
        const data=await site.shows(api,uid,path,params,signal).catch(()=>{
            signal.throwIfAborted();throw new PlayerError('未能载入选集列表。');
        });
        return (data.Items||[]).filter(i=>good(i.Id)&&i.Type==='Episode'&&!i.IsMissing&&i.LocationType!=='Virtual'&&i.PlayAccess!=='None');
    }
    function episodes(item) {
        const series=item.Type==='Series'?item.Id:item.SeriesId;
        if(!good(series))return Promise.resolve([]);
        const season=item.Type==='Season'?item.Id:item.SeasonId;
        const params={...site.episodeParams,IsMissing:false,Limit:500};
        if(good(season))params.SeasonId=season;
        else if(Number.isInteger(item.ParentIndexNumber))params.Season=item.ParentIndexNumber;
        return query(series+'/Episodes',params);
    }
    async function choose(id,history){
        const detail=await get(id);
        if(!['Series','Season'].includes(detail.Type))return detail;
        const recent=history.latest(detail);
        if(recent && !recent[1].done){
            const resume=await get(recent[0]).catch(()=>null);
            if(resume?.Type==='Episode')return resume;
        }
        if(detail.Type==='Series' && !recent) {
            const next=await query('NextUp',{SeriesId:id,Limit:1}).catch(()=>[]);
            if(next.length)return get(next[0].Id);
        }
        const list=await episodes(detail);
        const after=recent && list.findIndex(i=>i.Id===recent[0]);
        const candidate=(after>=0 && list[after+1]) || list.find(i=>history.position(i).t>1&&!history.position(i).done)
            || list.find(i=>!history.position(i).done && i.ParentIndexNumber!==0) || list[0];
        if(!candidate) throw new PlayerError('这部剧还没有可播放的单集。');
        return get(candidate.Id);
    }
    return {get,choose,episodes};
}
