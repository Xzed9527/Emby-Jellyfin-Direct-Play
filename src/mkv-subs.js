import {MATROSKA} from 'mediabunny';
import {addIndex,cueDetails} from './mkv-index.js';

const formats=new Map([['S_HDMV/PGS','PGS'],['S_TEXT/UTF8','SRT'],['S_TEXT/ASS','ASS'],['S_TEXT/SSA','SSA'],['S_ASS','ASS'],['S_SSA','SSA']]);
const text=new TextDecoder();
function lineFor(codec,bytes){
    let value=text.decode(bytes);
    if(codec==='ASS'||codec==='SSA'){
        // Matroska stores the start and duration outside the ASS dialogue.
        value=value.split(',').slice(8).join(',');
        if(/\\p[1-9]/.test(value))return '';
        value=value.replace(/\{[^}]*\}/g,'').replace(/\\[nN]/g,'\n').replace(/\\h/g,' ');
    }
    return value.replace(/<[^>\n]*>/g,'').trim();
}

function displayName(title){
    if(/\bCHS[ /&+._-]+ENG\b/i.test(title))return '简英双语';
    if(/\bCHT[ /&+._-]+ENG\b/i.test(title))return '繁英双语';
    if(/\bCHS\b/i.test(title))return '简体中文';
    if(/\bCHT\b/i.test(title))return '繁体中文';
    if(/^chinese$/i.test(title))return '中文';
    return title;
}

// Keep owned data only. A subarray into the MKV reader would pin a whole
// video cluster per caption. Frames arrive out of order and from both sinks.
class CueCache{
    constructor(budget){this.budget=budget;}
    records=new Map();
    bytes=0;
    push(track,cluster,block){
        const id=block.dataFilePos, factor=cluster.segment.timestampFactor;
        if(this.records.has(id)||block.lacing||!block.data.length||!(factor>0))return;
        const start=(cluster.timestamp+block.timestamp)/factor;
        const pgs=track.Codec==='PGS';
        if(!Number.isFinite(start)||block.data.length>(pgs?4*1024*1024:65536))return;
        const cue={id,start,end:start+(block.duration>0?block.duration/factor:pgs?30:5)};
        if(pgs)cue.data=new Uint8Array(block.data);
        else{
            cue.line=lineFor(track.Codec,block.data);
            if(track.header)cue.ass=text.decode(block.data);
            if(!cue.line&&!cue.ass)return;
        }
        const cost=pgs?cue.data.length:(cue.line.length+(cue.ass?.length||0))*2;
        this.records.set(id,{track,cue,cost});
        this.bytes+=cost;
        const cues=track.cues;
        let lo=0,hi=cues.length;
        while(lo<hi){
            const i=(lo+hi)>>1,other=cues[i];
            if(other.start<start||other.start===start&&other.id<id)lo=i+1;
            else hi=i;
        }
        cues.splice(lo,0,cue);
        track.revision=(track.revision||0)+1;
        // Prefer the active cue over future packets, even while paused.
        while(this.bytes>this.budget||this.records.size>6000){
            let key,old;
            for([key,old] of this.records){
                const now=old.track.activeTime;
                if(!(old.cue.start<=now&&old.cue.end>now))break;
            }
            this.records.delete(key);
            this.bytes-=old.cost;
            const list=old.track.cues;
            list.splice(list.indexOf(old.cue),1);
            old.track.revision++;
        }
    }
}
class CueStore{
    // A single short animated PGS sequence may exceed the entire cache.
    // It must not flush a long-lived sign or dialogue on another track.
    text=new CueCache(4*1024*1024);
    image=new CueCache(60*1024*1024);
    push(t,c,b){(t.Codec==='PGS'?this.image:this.text).push(t,c,b);}
}

// Mediabunny 1.66.8 skips Matroska subtitle tracks. Observe only this
// input's demuxer. Its AV tables, cluster index and reader stay unchanged.
export async function embeddedTracks(input,streams,range){
    if(await input.getFormat()!==MATROSKA || typeof input._getDemuxer!=='function')return [];
    const d=await input._getDemuxer();
    const {readContiguousElements:read,getTrackDataInCluster:lookup,readCluster:cluster}=d;
    if(![read,lookup,cluster].every(fn=>typeof fn==='function'))return [];
    const tracks=new Map(),capture=new WeakMap(),store=new CueStore(),headers=new Map();
    const extra=new WeakMap();
    const server=streams.filter(t=>t.Type==='Subtitle'&&!t.IsExternal);
    d.readContiguousElements=function(...args){
        const t=this.currentTrack;
        const cue=this.currentCueTime!=null?this.currentSegment?.cuePoints.at(-1):null;
        const positions=cue?.trackId===-1;
        const start=args[0].bufferPos;
        const result=read.apply(this,args);
        if(t&&t.id>0&&t.codecId?.startsWith('S_'))headers.set(t.id,t);
        if(positions&&cue.trackId>0&&args[0].bufferPos-start<=256)
            extra.set(cue,cueDetails(args[0].bytes.subarray(start,args[0].bufferPos)));
        return result;
    };
    d.getTrackDataInCluster=function(c,n){
        const data=lookup.call(this,c,n);
        if(data||!tracks.has(n))return data;
        if(!capture.has(c))capture.set(c,new Map());
        const group=capture.get(c);
        if(!group.has(n))group.set(n,{blocks:[]});
        return group.get(n);
    };
    d.readCluster=async function(...args){
        const c=await cluster.apply(this,args),group=capture.get(c);
        if(group){
            capture.delete(c);
            for(const [n,{blocks}] of group){
                for(const b of blocks)store.push(tracks.get(n),c,b);
            }
        }
        return c;
    };
    try{await input.getTracks();}finally{d.readContiguousElements=read;}
    const indices=new Map();
    for(const segment of new Set([...headers.values()].map(t=>t.segment))){
        for(const p of segment.cuePoints){
            if(!headers.has(p.trackId)||p.clusterPosition<0)continue;
            if(!indices.has(p.trackId))indices.set(p.trackId,[]);
            indices.get(p.trackId).push({...p,...extra.get(p)});
        }
    }
    for(const [ordinal,t] of [...headers.values()].entries()){
        const codec=formats.get(t.codecId);
        if(!codec||t.decodingInstructions.length||t.segment.idToTrack.has(t.id))continue;
        const s=server[ordinal],title=(t.name||s?.Title||'').trim();
        tracks.set(t.id,{
            header:/^(ASS|SSA)$/.test(codec)&&t.codecPrivate?.length<=1024*1024?text.decode(t.codecPrivate):'',
            Index:s?.Index??t.id-1,Codec:codec,Language:t.languageCode||s?.Language,
            Title:title,DisplayTitle:displayName(title)||s?.DisplayTitle,
            IsExternal:false,IsDefault:!!(s?.IsDefault||t.disposition.default),
            IsForced:!!(s?.IsForced||t.disposition.forced),cues:[]
        });
        addIndex(tracks.get(t.id),t,indices.get(t.id)||[],range,store);
    }
    return [...tracks.values()].sort((a,b)=>Number(b.IsDefault)-Number(a.IsDefault)||Number(b.Codec==='PGS')-Number(a.Codec==='PGS'));
}
