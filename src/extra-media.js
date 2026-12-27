import {element} from './mkv-index.js';

const text=new TextDecoder();
const mb=1024*1024;
function* children(bytes){
    for(let pos=0,count=0;pos<bytes.length&&count++<10000;){
        const e=element(bytes,pos);
        if(!e||e.end>bytes.length||e.end<=pos)break;
        yield [e.id,bytes.subarray(e.start,e.end)];
        pos=e.end;
    }
}
function number(bytes){
    if(!bytes||bytes.length>8)return NaN;
    let v=0;
    for(const b of bytes)v=v*256+b;
    return Number.isSafeInteger(v)?v:NaN;
}
async function part(entry,id,budget,signal){
    const d=await entry.input._getDemuxer();
    const segment=d.segments?.[0];
    const pos=segment?.seekEntries?.find(e=>e.id===id)?.segmentPosition;
    if(!(pos>=0))return;
    const at=segment.dataStartPos+pos;
    const head=await entry.range(at,Math.min(4096,budget),signal);
    const e=element(head,0);
    if(!e||e.id!==id||e.end>budget)return;
    if(head.length>=e.end)return head.subarray(e.start,e.end);
    const a=new Uint8Array(e.end);
    a.set(head);
    for(let offset=head.length;offset<a.length;offset+=4*mb){
        const chunk=await entry.range(at+offset,Math.min(4*mb,a.length-offset),signal);
        a.set(chunk,offset);
    }
    return a.subarray(e.start);
}
const normal=s=>s.trim().toLowerCase().replace(/[\s@_-]/g,'');
async function fontMatches(head,read,wanted){
    const d=new DataView(head.buffer,head.byteOffset,head.length);
    let base=0;
    if(d.getUint32(0)===0x74746366)base=d.getUint32(12);
    if(base+12>d.byteLength)return false;
    const tables=d.getUint16(base+4);
    for(let t=0;t<tables;t++){
        const at=base+12+t*16;
        if(at+16>d.byteLength)break;
        if(d.getUint32(at)!==0x6e616d65)continue;
        const pos=d.getUint32(at+8),len=d.getUint32(at+12);
        if(len>128*1024||len<6)return false;
        const a=pos+len<=head.length?head.subarray(pos,pos+len):await read(pos,len);
        const view=new DataView(a.buffer,a.byteOffset,a.length);
        const u=i=>view.getUint16(i),off=u(4);
        const utf=new TextDecoder('utf-16be');
        for(let i=6;i+12<=off&&i+12<=len&&i<6+12*u(2);i+=12){
            if(![1,4,6,16].includes(u(i+6)))continue;
            const start=off+u(i+10),chunk=a.subarray(start,start+u(i+8));
            if(wanted.has(normal((u(i)===1?text:utf).decode(chunk))))return true;
        }
        break;
    }
    return false;
}
export async function attachedFonts(entry,track,signal){
    const segment=(await entry.input._getDemuxer()).segments?.[0];
    const rel=segment?.seekEntries.find(e=>e.id===0x1941a469)?.segmentPosition;
    if(!(rel>=0))return [];
    const at=segment.dataStartPos+rel;
    const root=element(await entry.range(at,16,signal),0);
    if(root?.id!==0x1941a469||at+root.end>entry.file.bytes)return [];
    const wanted=new Set(Array.from(track.header.matchAll(/^Style:[^,]*,([^,\r\n]+)/gim),m=>normal(m[1])));
    for(const c of track.cues)for(const m of (c.ass||'').matchAll(/\\fn([^\\}]+)/g))wanted.add(normal(m[1]));
    const fonts=[];
    let budget=32*mb;
    // Skip unrelated files by length. A movie can have hundreds of MB of
    // attachments; read only SFNT directories/name records for unused fonts.
    for(let pos=root.start,n=0;pos<root.end&&n<32;n++){
        const header=await entry.range(at+pos,Math.min(8192,root.end-pos),signal);
        const file=element(header,0),offset=at+pos;
        if(!file||pos+file.end>root.end)break;
        pos+=file.end;
        if(file.id!==0x61a7)continue;
        for(let j=file.start;j<header.length&&j<file.end;){
            const f=element(header,j);
            if(!f||f.end>file.end)break;
            j=f.end;
            const len=f.end-f.start;
            if(f.id!==0x465c||len<64||len>Math.min(budget,16*mb))continue;
            const read=(start,size)=>{
                if(start+size>len)throw Error();
                return entry.range(offset+f.start+start,size,signal);
            };
            const head=header.subarray(f.start,f.end);
            if(head.length<32)continue;
            const magic=new DataView(head.buffer,head.byteOffset).getUint32(0);
            if(![0x00010000,0x4f54544f,0x74746366,0x774f4646,0x774f4632].includes(magic))continue;
            if(root.end>32*mb&&!await fontMatches(head,read,wanted).catch(()=>false))continue;
            const data=new Uint8Array(len);data.set(head);
            for(let z=head.length;z<len;z+=4*mb)data.set(await read(z,Math.min(4*mb,len-z)),z);
            fonts.push(data);budget-=len;
        }
    }
    return fonts;
}
export async function chapters(entry,duration,signal){
    const list=(entry.item.Chapters||entry.source.Chapters||[]).map(c=>({time:c.StartPositionTicks/1e7,name:c.Name}));
    if(!list.length&&entry.mkv){
        const bytes=await part(entry,0x1043a770,2*mb,signal);
        if(bytes)for(const [id,edition] of children(bytes)){
            if(id!==0x45b9)continue;
            for(const [code,atom] of children(edition)){
                if(code!==0xb6)continue;
                const a=new Map(children(atom));
                if(number(a.get(0x98))===1||number(a.get(0x4598))===0)continue;
                const display=new Map(children(a.get(0x80)||[]));
                list.push({name:text.decode(display.get(0x85)?.subarray(0,512)),time:number(a.get(0x91))/1e9});
            }
            if(list.length)break;
        }
    }
    return list.filter(c=>c.time>=0&&c.time<duration).sort((a,b)=>a.time-b.time).slice(0,500)
        .map((c,i)=>({...c,name:String(c.name||('第 '+(i+1)+' 章')).slice(0,150)}));
}

// HEVC Dolby Vision configuration record, only for the selected video track.
function record(a){
    if(!a||a.length<5||a[0]!==1)return;
    return {profile:a[2]>>1,compat:a[4]>>4,hasBase:!!(a[3]&1)};
}
export function mkvVision(bytes,index=0){
    if(!bytes)return;
    for(const [id,track] of children(bytes)){
        if(id!==0xae||number(new Map(children(track)).get(0x83))!==1)continue;
        if(index-->0)continue;
        for(const [kind,part] of children(track)){
            if(kind!==0x41e4)continue;
            const fields=new Map(children(part)),tag=text.decode(fields.get(0x41e7));
            if(['dvcC','dvvC','dvwC'].includes(tag))return record(fields.get(0x41ed));
        }
        break;
    }
}
async function mp4Vision(entry,signal){
    // Walk only visual sample descriptions. Skip mdat, large sample tables
    // and arbitrary text containing a Dolby Vision configuration box name.
    const path=['moov','trak','mdia','minf','stbl','stsd'];
    let reads=0,atoms=0,at=-1,chunk;
    async function walk(start,end,depth){
        for(let p=start;p+8<=end&&++atoms<=1024;){
            if(!chunk||p<at||p+24>at+chunk.length){
                if(++reads>16)return;
                at=p;chunk=await entry.range(p,Math.min(end-p,depth?32768:256),signal);
            }
            const h=chunk.subarray(p-at);
            const v=new DataView(h.buffer,h.byteOffset,h.length),type=text.decode(h.subarray(4,8));
            const wide=v.getUint32(0)===1;
            const n=wide?Number(v.getBigUint64(8)):v.getUint32(0)||end-p;
            const body=p+(wide?16:8);
            if(!Number.isSafeInteger(n)||p+n<body||p+n>end)return;
            if(depth<6&&path[depth]===type){
                const result=await walk(body+(depth===5?8:0),p+n,depth+1);
                if(result)return result;
            }else if(depth===6&&['dvhe','dvh1','hev1','hvc1'].includes(type)){
                const result=await walk(body+78,p+n,7);
                return result||{unknown:type.startsWith('dv')};
            }else if(depth===7&&['dvcC','dvvC','dvwC'].includes(type)){
                return record(h.subarray(body-p,n));
            }
            p+=n;
        }
    }
    return walk(0,entry.file.bytes,0);
}
export function visionRoute(rec,transfer){
    if(!rec?.profile)return;
    const {profile:p,compat:c}=rec;
    const base=p===7&&c===6||p===8&&c===1?'pq':p===8&&c===4?'hlg':p===8&&c===2?'sdr':null;
    const invalid=!base||rec.hasBase===false||!!(transfer&&(base==='sdr'?['pq','hlg'].includes(transfer):base!==transfer));
    const name='Dolby Vision '+p+(p===8&&c?'.'+c:'');
    if(invalid)return {error:name+' 没有可确认的兼容基础层，已停止直放以避免偏色。请换用 HDR10 或 SDR 版本。'};
    return {name:name+' · '+({pq:'HDR10',hlg:'HLG',sdr:'SDR'})[base]+' 基础层',base};
}
export async function vision(entry,info,signal){
    if(info.codec!=='hevc')return;
    const v=entry.source.MediaStreams?.filter(s=>s.Type==='Video')[0]||{};
    const meta=v.DoviConfigurationRecord||v.DvConfigurationRecord||v;
    const profile=Number(meta.DvProfile??meta.DVProfile??meta.DolbyVisionProfile??meta.dv_profile);
    const compat=Number(meta.DvBlSignalCompatibilityId??meta.DVBlSignalCompatibilityId??meta.dv_bl_signal_compatibility_id);
    let rec;
    try{
        if(entry.mkv)rec=mkvVision(await part(entry,0x1654ae6b,2*mb,signal));
        else rec=await mp4Vision(entry,signal);
    }catch{signal.throwIfAborted();}
    const transfer=info.config.colorSpace?.transfer;
    if(!rec?.profile&&profile)rec={profile,compat:compat||((profile===7&&transfer==='pq')?6:0)};
    if(!rec?.profile&&(rec?.unknown||/dolby.?vision|dovi|^dv/i.test(v.VideoRangeType||v.VideoRange||''))){
        return {error:'无法确认杜比视界的基础层，建议选择 HDR10 或 SDR 片源。'};
    }
    return visionRoute(rec,transfer);
}

// Preserve the original base-layer NAL units byte for byte. No RPU or
// enhancement-layer processing is advertised to the browser.
export function basePacket(packet,config){
    const h=config.description;
    if(!h||h.byteLength<22)return packet;
    const a=packet.data,k=(new Uint8Array(h.buffer||h,h.byteOffset||0,h.byteLength)[21]&3)+1;
    let out,pos=0,w=0;
    while(pos+k+2<=a.length){
        let len=0;
        for(let i=0;i<k;i++)len=len*256+a[pos+i];
        const end=pos+k+len;
        if(end>a.length||len<2)return packet;
        const type=(a[pos+k]>>1)&63;
        if(type===62||type===63){
            if(!out){out=new Uint8Array(a.length);out.set(a.subarray(0,pos));w=pos;}
        }else if(out){out.set(a.subarray(pos,end),w);w+=end-pos;}
        pos=end;
    }
    return out&&w&&pos===a.length?packet.clone({data:out.subarray(0,w)}):packet;
}
