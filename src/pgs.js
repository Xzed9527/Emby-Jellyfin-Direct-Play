// Blu-ray presentation graphics in Matroska. A packet contains segments
// (type, big-endian length, payload), without the SUP file's PG/PTS prefix.
const word=(a,i)=>a[i]*256+a[i+1];
function requireData(ok){if(!ok)throw new Error('Invalid PGS data');}

function palette(bytes,table){
    requireData(bytes.length>=2 && (bytes.length-2)%5===0);
    for(let i=2;i<bytes.length;i+=5){
        const j=bytes[i]*4, y=1.16438*(bytes[i+1]-16);
        const cr=bytes[i+2]-128,cb=bytes[i+3]-128;
        table[j]=y+1.79274*cr;
        table[j+1]=y-.53291*cr-.21325*cb;
        table[j+2]=y+2.1124*cb;
        table[j+3]=bytes[i+4];
    }
}

function unpack(object,colors){
    const {w,h,parts}=object;
    const data=new Uint8Array(object.length);
    let p=0;
    for(const part of parts){data.set(part,p);p+=part.length;}
    requireData(p===data.length && object.complete);
    const rgba=new Uint8ClampedArray(w*h*4);
    const out=new Uint32Array(rgba.buffer),lut=new Uint32Array(colors.buffer);
    p=0;
    let x=0,y=0;
    const byte=()=>{requireData(p<data.length);return data[p++];};
    while(p<data.length && y<h){
        let index=byte(),count=1;
        if(index===0){
            const flags=byte();
            if(flags===0){x=0;y++;continue;}
            count=flags&63;
            if(flags&64)count=count*256+byte();
            if(flags&128)index=byte();
        }
        requireData(x+count<=w);
        const at=y*w+x;
        if(count===1)out[at]=lut[index];
        else out.fill(lut[index],at,at+count);
        x+=count;
    }
    requireData(y===h||y===h-1&&x===w);
    return rgba;
}

function compose(cues,index){
    const bytes=cues[index].data;
    if(bytes[0]!==0x16||bytes.length<14||!bytes[13])return null;
    const pcs=bytes.subarray(3,3+word(bytes,1));
    const width=word(pcs,0),height=word(pcs,2);
    requireData(width>0&&height>0&&width<=8192&&height<=4320&&pcs[10]<=16);
    const placements=[];
    for(let i=0,p=11;i<pcs[10];i++){
        const crop=pcs[p+3]&128;
        requireData(p+8+(crop?8:0)<=pcs.length);
        const obj={id:word(pcs,p),x:word(pcs,p+4),y:word(pcs,p+6)};
        p+=8;
        if(crop){
            obj.crop={x:word(pcs,p),y:word(pcs,p+2),w:word(pcs,p+4),h:word(pcs,p+6)};
            p+=8;
        }
        placements.push(obj);
    }
    const colors=new Uint8ClampedArray(1024),tables=[],objects=new Map();
    // Palette-only updates may reuse a preceding composition's objects.
    let scanned=0;
    for(let i=index;i>=Math.max(0,index-40);i--){
        const b=cues[i].data;
        if((scanned+=b.length)>8*1024*1024)break;
        const existing=new Set(objects.keys());
        for(let p=0;p<b.length;){
            requireData(p+3<=b.length);
            const type=b[p],n=word(b,p+1);
            p+=3;
            requireData(p+n<=b.length);
            const v=b.subarray(p,p+n);
            p+=n;
            if(type===0x14&&v[0]===pcs[9])tables.unshift(v);
            if(type!==0x15)continue;
            const id=word(v,0);
            if(existing.has(id)||!placements.some(o=>o.id===id))continue;
            const first=v[3]&128;
            requireData(v.length>=(first?11:4));
            if(first){
                const w=word(v,7),h=word(v,9),length=v[4]*65536+word(v,5)-4;
                requireData(w>0&&w<=width&&h>0&&h<=height&&length>0&&length<=4194304);
                objects.set(id,{w,h,length,parts:[]});
            }
            const entry=objects.get(id);
            requireData(entry);
            entry.parts.push(v.subarray(first?11:4));
            entry.complete=!!(v[3]&64);
        }
        if((tables.length&&placements.every(o=>objects.has(o.id)))||b[10]===128)break;
    }
    requireData(tables.length);
    for(const t of tables)palette(t,colors);
    let pixels=0;
    for(const o of placements){
        const entry=objects.get(o.id);
        requireData(entry&&(pixels+=entry.w*entry.h)<=8294400);
        const crop=o.crop||{x:0,y:0,w:entry.w,h:entry.h};
        requireData(crop.w&&crop.h&&crop.x+crop.w<=entry.w&&crop.y+crop.h<=entry.h);
        o.w=crop.w;o.h=crop.h;
        o.sourceWidth=entry.w;o.sourceHeight=entry.h;
        o.rgba=unpack(entry,colors);
    }
    return {width,height,placements};
}

export function pageAt(cues,time){
    let lo=0,hi=cues.length;
    while(lo<hi){const i=(lo+hi)>>1;if(cues[i].start<=time)lo=i+1;else hi=i;}
    const index=lo-1,cue=cues[index];
    return cue&&cue.end>time&&cue.data[13]?index:-1;
}
export function decodePage(cues,index){
    if(index<0)return null;
    try{return compose(cues,index);}catch{return null;}
}

// Draw only subtitle objects. Never flatten an HDR video frame onto an SDR canvas.
export class GraphicSubtitles{
    constructor(player){
        this.player=player;this.layer=player.id('pgs');this.clear();
    }
    clear(){
        this.cue=null;this.page=null;this.sizeKey=null;
        this.layer.hidden=true;
        this.layer.replaceChildren();
    }
    draw(cues,time){
        const index=cues?pageAt(cues,time):-1;
        if(index<0){if(this.cue)this.clear();return;}
        if(this.cue!==cues[index]){
            this.clear();
            this.cue=cues[index];
            const page=this.page=decodePage(cues,index);
            if(!page)return;
            for(const o of page.placements){
                const canvas=o.node=document.createElement('canvas');
                canvas.width=o.w;canvas.height=o.h;
                const ctx=canvas.getContext('2d');
                if(!ctx){this.clear();return;}
                ctx.putImageData(new ImageData(o.rgba,o.sourceWidth,o.sourceHeight),-(o.crop?.x||0),-(o.crop?.y||0));
                o.rgba=null;
                this.layer.append(canvas);
            }
            this.layer.hidden=false;
        }
        if(!this.page)return;
        const p=this.player,v=p.video,w=p.main.clientWidth,h=p.main.clientHeight;
        if(!v.videoWidth||!w||!h)return;
        const bottom=p.main.classList.contains('hide')?h-4:p.q('footer').offsetTop-9;
        const key=[w,h,v.videoWidth,v.videoHeight,bottom,p.prefs.fit,p.prefs.size].join('.');
        if(key===this.sizeKey)return;
        this.sizeKey=key;
        const fit=(p.prefs.fit?Math.max:Math.min)(w/v.videoWidth,h/v.videoHeight);
        const sx=v.videoWidth*fit/this.page.width,sy=v.videoHeight*fit/this.page.height;
        const ox=(w-v.videoWidth*fit)/2,oy=(h-v.videoHeight*fit)/2;
        // Move bilingual lines as one group above the transport controls.
        for(const lower of [false,true]){
            const items=this.page.placements.filter(o=>((o.y+o.h/2)>=this.page.height/2)===lower);
            if(!items.length)continue;
            const left=Math.min(...items.map(o=>o.x)),right=Math.max(...items.map(o=>o.x+o.w));
            const top=Math.min(...items.map(o=>o.y)),base=Math.max(...items.map(o=>o.y+o.h));
            const zoom=Math.min(p.prefs.size,w/(sx*(right-left)),Math.max(1,bottom)/(sy*(base-top)));
            const x=Math.max(0,Math.min(w-(right-left)*sx*zoom,ox+sx*(left+right-(right-left)*zoom)/2));
            const y=Math.max(0,Math.min(bottom-(base-top)*sy*zoom,oy+sy*(lower?base-(base-top)*zoom:top)));
            for(const o of items){
                Object.assign(o.node.style,{left:x+(o.x-left)*sx*zoom+'px',top:y+(o.y-top)*sy*zoom+'px',
                    width:o.w*sx*zoom+'px',height:o.h*sy*zoom+'px'});
            }
        }
    }
}
