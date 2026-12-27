import {EncodedPacketSink} from 'mediabunny';

// LAN HTTP may have Web Audio and MSE but no WebCodecs AudioDecoder.
// Decode self-contained groups with two preroll packets for overlap / bit reservoir.
const rates=[96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350];
function transport(c){
    const desc=c.description&&new Uint8Array(c.description);
    const objectType=desc?.length>=2?desc[0]>>3:2;
    const profile=(objectType===5||objectType===29?2:objectType)-1;
    const index=desc?.length>=2?((desc[0]&7)<<1)|(desc[1]>>7):rates.indexOf(c.sampleRate);
    const channels=desc?.length>=2?(desc[1]>>3)&15:c.numberOfChannels===8?7:c.numberOfChannels;
    if(profile<0||profile>3||index<0||index>=rates.length||channels<1||channels>7)return null;
    return data=>{
        const n=data.byteLength+7;
        if(n>8191)throw new Error('Invalid AAC packet');
        const frame=new Uint8Array(n);
        frame.set([255,241,(profile<<6)|(index<<2)|(channels>>2),((channels&3)<<6)|(n>>11),
            (n>>3)&255,((n&7)<<5)|31,252]);
        frame.set(data,7);
        return frame;
    };
}
export async function supportsWebAudio(track,codec){
    if(typeof AudioDecoder!=='undefined'||typeof OfflineAudioContext==='undefined')return false;
    if(codec==='mp3')return true;
    if(codec!=='aac')return false;
    try{return !!transport(await track.getDecoderConfig());}catch{return false;}
}

export async function* webAudioBuffers(track,start,kind,signal){
    const c=await track.getDecoderConfig(),ctx=new OfflineAudioContext(1,1,c.sampleRate);
    const wrap=kind==='aac'?transport(c):data=>data;
    const packets=new EncodedPacketSink(track);
    const first=await packets.getPacket(Math.max(0,start-.22))||await packets.getFirstPacket();
    if(!first)return;
    let group=[],preroll=0;
    async function flush(){
        signal.throwIfAborted();
        const bytes=new Uint8Array(group.reduce((n,p)=>n+p.data.byteLength,0));
        let offset=0;
        for(const p of group){bytes.set(p.data,offset);offset+=p.data.byteLength;}
        const pcm=await ctx.decodeAudioData(bytes.buffer);
        signal.throwIfAborted();
        const skip=Math.round(pcm.length*preroll/group.length);
        const buffer=new AudioBuffer({numberOfChannels:pcm.numberOfChannels,length:pcm.length-skip,sampleRate:pcm.sampleRate});
        for(let i=0;i<pcm.numberOfChannels;i++)buffer.copyToChannel(pcm.getChannelData(i).subarray(skip),i);
        const timestamp=group[preroll].timestamp;
        group=group.slice(-2);preroll=group.length;
        return {timestamp,buffer};
    }
    for await(const packet of packets.packets(first)){
        signal.throwIfAborted();
        if(!packet.data.byteLength)continue;
        group.push({data:wrap(packet.data),timestamp:packet.timestamp});
        if(group.length-preroll>=24)yield await flush();
    }
    if(group.length>preroll)yield await flush();
}
