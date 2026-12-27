const MiB=1024*1024;
const clamp=(v,low,high)=>Math.min(high,Math.max(low,v));

// Measure bytes delivered to the original-file reader, not decoded bytes or
// file offsets. A cache hit does not increment this counter. No extra fetches.
export class StreamWindow {
    constructor(now=performance.now()){
        this.start=this.last=this.sampleAt=now;
        this.bins=[];this.speed=0;this.bytes=0;this.recoverUntil=0;
    }
    read(n,now=performance.now()){
        if(!(n>0))return;
        if(now-this.last>1200){this.sampleAt=now;this.bytes=0;}
        this.last=now;
        const tick=Math.floor(now/200);
        const tail=this.bins.at(-1);
        if(tail?.tick===tick){tail.bytes+=n;tail.last=now;}
        else{
            this.bins.push({tick,bytes:n,last:now});
            if(this.bins.length>11)this.bins.shift();
        }
        this.bytes+=n;
        if(now-this.sampleAt>=500){
            const rate=this.bytes*1000/(now-this.sampleAt);
            this.speed=this.speed ? .65*this.speed+.35*rate : rate;
            this.sampleAt=now;this.bytes=0;
        }
    }
    recent(now=performance.now()){
        let size=0;
        for(const b of this.bins)if(now-b.last<2000)size+=b.bytes;
        return size*1000/clamp(now-this.start,500,2000);
    }
    stall(now=performance.now()){this.recoverUntil=now+30000;}
    plan(bytesPerSec,rate,now=performance.now()){
        const bps=bytesPerSec>0?bytesPerSec:2*MiB;
        const capacity=this.speed/(bps*rate);
        // More headroom for uneven links. Avoid outrunning the audio reader's
        // shared 48 MiB range cache. Keep a separate MSE budget for rewinds.
        const seconds=now<this.recoverUntil?26:!capacity?14:capacity<1.35?24:capacity<2.4?18:12;
        const ahead=clamp(seconds*rate,4,Math.max(4,Math.min(36,32*MiB/bps+Math.max(3.2,2.5*rate),64*MiB/bps)));
        const behind=clamp(42*MiB/bps,4,32);
        return {ahead,behind};
    }
}
