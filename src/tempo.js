// Similarity overlap-add. Align one splice across every channel to preserve the surround layout.
// Timestamps stay on the video's timeline; output samples always play at their native sampling rate.
export function tempoProcessor(rate) {
    if(rate===1)return {
        *push(item){yield item;},
        *finish(){}
    };
    let fs,channels,hop,radius,data,tail,base=0,length=0,index=0,start=0;
    function* drain(end){
        while(Math.round(index*hop*rate)<base+length) {
            const at=Math.round(index*hop*rate);
            const local=at-base;
            // Above 2.4x a full input stride exceeds the overlap search
            // window. Only the final frame may be shorter than a full hop.
            if(!end && local+Math.max(radius+2*hop,Math.ceil(rate*hop))>length)return;
            let selected=local;
            if(tail && local+hop<length){
                let probe=0,energy=0;
                for(let c=0;c<channels;c++){
                    let sum=0;
                    for(let k=0;k<hop;k+=5)sum+=tail[c][k]**2;
                    if(sum>energy){probe=c;energy=sum;}
                }
                const a=tail[probe],b=data[probe];
                let best=-Infinity;
                const min=Math.max(0,local-radius),max=Math.min(local+radius,length-hop);
                function score(first,last,step){
                    for(let n=first;n<=last;n+=step){
                        let dot=0,sq=1e-10;
                        for(let k=0;k<hop;k+=4){
                            const sample=b[n+k];dot+=sample*a[k];sq+=sample*sample;
                        }
                        const s=dot/Math.sqrt(sq*energy+1e-10)-.10*Math.abs(n-local)/radius;
                        if(s>best){best=s;selected=n;}
                    }
                }
                if(energy>.00001){score(min,max,4);score(Math.max(selected-4,min),Math.min(selected+4,max),1);}
            }
            const count=Math.min(hop,Math.ceil((length-local)/rate));
            const buffer=new AudioBuffer({length:count,sampleRate:fs,numberOfChannels:channels});
            const previous=tail;
            tail??=data.map(()=>new Float32Array(hop));
            for(let c=0;c<channels;c++){
                const dest=buffer.getChannelData(c), src=data[c];
                for(let i=0;i<count;i++){
                    const alpha=previous ? i/hop : 1;
                    dest[i]=tail[c][i]*(1-alpha)+(selected+i<length?src[selected+i]:0)*alpha;
                }
                tail[c].fill(0);
                if(selected+hop<length)tail[c].set(src.subarray(selected+hop,Math.min(selected+hop*2,length)));
            }
            yield {timestamp:start+index*hop*rate/fs,buffer};
            index++;
            const drop=Math.min(length,Math.max(0,Math.floor(index*hop*rate)-base-radius));
            if(drop>=hop*4){
                for(const plane of data)plane.copyWithin(0,drop,length);
                length-=drop;base+=drop;
            }
        }
    }
    function* push({buffer,timestamp}){
        if(!data || fs!==buffer.sampleRate || channels!==buffer.numberOfChannels ||
            Math.abs(start+(base+length)/fs-timestamp)>.07){
            if(data)yield* drain(true);
            fs=buffer.sampleRate;channels=buffer.numberOfChannels;
            hop=Math.round(fs*.020);radius=Math.round(fs*.008);
            data=Array.from({length:channels},()=>new Float32Array(Math.max(fs,buffer.length+hop*12)));
            start=timestamp;length=base=index=0;tail=null;
        }
        if(length+buffer.length>data[0].length){
            data=data.map(p=>{const a=new Float32Array(length+buffer.length+hop*8);a.set(p);return a;});
        }
        for(let c=0;c<channels;c++)data[c].set(buffer.getChannelData(c),length);
        length+=buffer.length;
        yield* drain(false);
    }
    return {push,*finish(){if(data)yield* drain(true);}};
}

export async function* atSpeed(input,rate,signal){
    const processor=tempoProcessor(rate);
    for await(const item of input){
        signal.throwIfAborted();
        yield* processor.push(item);
    }
    yield* processor.finish();
}
