// An MKV seek may skip the cluster containing the start of a subtitle.
// Use the subtitle's own CueRelativePosition and fetch only the referenced
// block. The regular AV reader remains responsible for sequential packets.
function vint(a,p,keepMarker=false){
    if(!a[p])return null;
    const size=Math.clz32(a[p])-23;
    if(size>8||p+size>a.length)return null;
    let n=keepMarker?a[p]:a[p]&(255>>size);
    for(let i=1;i<size;i++)n=n*256+a[p+i];
    return Number.isSafeInteger(n)?{n,size}:null;
}
export function element(a,p){
    const id=vint(a,p,true);
    if(!id)return;
    const len=vint(a,p+id.size);
    if(!len)return;
    const start=p+id.size+len.size;
    return {id:id.n,start,end:start+len.n};
}

export function cueDetails(a){
    const info={};
    for(let i=0;i<a.length;){
        const part=element(a,i);
        if(!part||part.end>a.length)break;
        if((part.id===0xf0||part.id===0xb2)&&part.end-part.start<=8){
            let value=0;
            for(let j=part.start;j<part.end;j++)value=value*256+a[j];
            if(Number.isSafeInteger(value))info[part.id===0xf0?'offset':'duration']=value;
        }
        i=part.end;
    }
    return info;
}

async function readPacket(point,range,signal){
    const pos=point.clusterPosition;
    const header=element(await range(pos,12,signal),0);
    if(header?.id!==0x1f43b675||point.offset>=header.end-header.start)return;
    const origin=pos+header.start+point.offset;
    let bytes=await range(origin,2048,signal);
    let part=element(bytes,0);
    if(!part||part.end>4194304||part.end>pos+header.end-origin)return;
    if(bytes.length<part.end){
        const tail=await range(origin+bytes.length,part.end-bytes.length,signal);
        const all=new Uint8Array(part.end);
        all.set(bytes);all.set(tail,bytes.length);bytes=all;
    }
    if(part.id===0xa0){
        const end=part.end;
        for(let i=part.start;i<end;){
            part=element(bytes,i);
            if(!part||part.end>end)return;
            if(part.id===0xa1)break;
            i=part.end;
        }
    }
    if(part.id!==0xa1&&part.id!==0xa3)return;
    const id=vint(bytes,part.start);
    if(id?.n!==point.trackId)return;
    const at=part.start+id.size+3;
    if(at>=part.end||part.end>bytes.length)return;
    return {timestamp:0,duration:point.duration||0,dataFilePos:origin+at,
        lacing:(bytes[at-1]>>1)&3,data:bytes.subarray(at,part.end)};
}

export function addIndex(track,header,positions,range,store){
    const factor=header.segment.timestampFactor;
    const points=positions.sort((a,b)=>a.time-b.time);
    if(points.length===1&&points[0].duration>0){
        track.only={from:points[0].time/factor,to:(points[0].time+points[0].duration)/factor};
    }
    if(!range||!points.length||!(factor>0))return;
    track.currentPoint=time=>{
        let lo=0,hi=points.length;
        while(lo<hi){const j=(lo+hi)>>1;if(points[j].time/factor<=time)lo=j+1;else hi=j;}
        const p=points[lo-1];
        if(!p||p.offset==null||time>=(p.time+(p.duration||30*factor))/factor)return;
        return p;
    };
    track.restore=async(point,signal)=>{
        // A sign and a line of speech can have identical PTS but live in
        // separate clusters. Each indexed block has its own byte position.
        const end=points.lastIndexOf(point);
        const same=[];
        for(let i=end;i>=0&&points[i].time===point.time&&same.length<12;i--){
            if(points[i].offset!=null)same.unshift(points[i]);
        }
        if(track.cues.filter(c=>c.start===point.time/factor).length>=same.length)return;
        for(const p of same){
            signal.throwIfAborted();
            const block=await readPacket(p,range,signal);
            if(block&&!signal.aborted)store.push(track,{timestamp:p.time,segment:header.segment},block);
        }
    };
}
