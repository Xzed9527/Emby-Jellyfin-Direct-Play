// At 48 kHz TrueHD normally returns 40 samples per access unit. Group them
// before allocation of Web Audio nodes. A Matroska timestamp can be rounded
// to milliseconds, so time consecutive samples by their exact sample count.
export async function* packPcm(samples,signal){
    let block,planes,used=0,origin=0,total=0,rate=0,width=0;
    function take(){
        const result={timestamp:origin+total/rate,buffer:block};
        if(used!==block.length){
            result.buffer=new AudioBuffer({length:used,numberOfChannels:width,sampleRate:rate});
            for(let c=0;c<width;c++)result.buffer.copyToChannel(planes[c].subarray(0,used),c);
        }
        total+=used;used=0;block=planes=null;
        return result;
    }
    for await(const sample of samples){
        try{
            signal.throwIfAborted();
            const n=sample.numberOfFrames;
            if(!n)continue;
            if(sample.sampleRate!==rate || sample.numberOfChannels!==width ||
                Math.abs(sample.timestamp-(origin+(total+used)/rate))>.002){
                if(used)yield take();
                origin=sample.timestamp;total=0;rate=sample.sampleRate;width=sample.numberOfChannels;
            }
            if(block && used+n>block.length)yield take();
            signal.throwIfAborted();
            if(!block){
                block=new AudioBuffer({length:Math.max(n,Math.round(rate*.03)),numberOfChannels:width,sampleRate:rate});
                planes=Array.from({length:width},(_,c)=>block.getChannelData(c));
            }
            for(let c=0;c<width;c++)sample.copyTo(planes[c].subarray(used,used+n),{planeIndex:c,format:'f32-planar'});
            used+=n;
            if(used===block.length)yield take();
        }finally{sample.close();}
    }
    if(used&&!signal.aborted)yield take();
}

// Pick a supported output after the first *decoded* frame. Max channel count
// is only an upper bound; a browser may still reject a particular layout.
export function outputWidth(dest,input,stereo){
    for(const width of [8,6,2]){
        if(width>2 && (stereo || input<width || dest.maxChannelCount<width))continue;
        try{
            if(dest.channelCount!==width)dest.channelCount=width;
            if(dest.channelCount===width)return width;
        }catch{}
    }
    return 2;
}

// Keep quiet passages linear, round only loud mixed peaks toward full scale.
function protect(x){
    const a=Math.abs(x);
    return a<=.88?x:Math.sign(x)*(.88+.12*Math.tanh((a-.88)/.12));
}

// FFmpeg's standard 5.1 and 7.1 order is L R C LFE BL BR [SL SR].
// Unspecified browser mixing for 8 -> 2 can lose the entire center channel.
export function mixPcm(input,width){
    const n=input.numberOfChannels;
    if(n<=width || (n!==6 && n!==8))return input;
    const out=new AudioBuffer({length:input.length,sampleRate:input.sampleRate,numberOfChannels:width});
    const src=Array.from({length:n},(_,i)=>input.getChannelData(i));
    if(width===6){
        for(let i=0;i<4;i++)out.copyToChannel(src[i],i);
        for(let side=0;side<2;side++){
            const back=src[4+side],surround=src[6+side],target=out.getChannelData(4+side);
            for(let j=0;j<target.length;j++)target[j]=protect((back[j]+surround[j])*Math.SQRT1_2);
        }
    }else{
        const center=src[2],lfe=src[3];
        for(let side=0;side<2;side++){
            const front=src[side],back=src[4+side],surround=src[6+side],target=out.getChannelData(side);
            for(let j=0;j<target.length;j++){
                const ambient=surround?(back[j]+surround[j])*.5:back[j]*Math.SQRT1_2;
                target[j]=protect((front[j]+center[j]*Math.SQRT1_2+lfe[j]*.25+ambient)*Math.SQRT1_2);
            }
        }
    }
    return out;
}
