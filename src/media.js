import {site} from './site.js';
import {supportsWebAudio,webAudioBuffers} from './webaudio.js';
import {Input, UrlSource, MP4, MATROSKA, EncodedPacketSink, AudioBufferSink, AudioSampleSink, Output, Mp4OutputFormat, EncodedVideoPacketSource, NullTarget} from 'mediabunny';
import {registerAc3Decoder} from '@mediabunny/ac3';
import {registerDtsDecoder} from '@mediabunny/dts';
import {registerTrueHdDecoder} from '@mediabunny/truehd';
import {packPcm} from './sound.js';
import {basePacket} from './extra-media.js';
import {StreamWindow} from './stream-window.js';
import {embeddedTracks} from './mkv-subs.js';

registerAc3Decoder();
registerDtsDecoder();
registerTrueHdDecoder();

export class PlayerError extends Error {}
const check = (cond, text) => { if (!cond) throw new PlayerError(text); };
const safeId = x => x && /^[a-zA-Z0-9_-]{1,128}$/.test(String(x));
export function detailId(hash) {
    if (!site.details(hash)) return null;
    const params = new URLSearchParams(hash.slice(hash.indexOf('?')+1));
    const id = params.get('id') || params.get('Id') || params.get('itemId');
    return safeId(id) ? id : null;
}

export async function openEntry(api, id, signal, provided) {
    check(safeId(id) && typeof api?.accessToken === 'function' && site.canRead(api),
        '请先登录 '+site.name+'，打开具体的电影或单集详情，再点原片直放。');
    const uid = site.userId(api);
    check(uid && api.accessToken(), site.name+' 登录已过期，请重新登录。');
    const server = (typeof api.serverAddress === 'function' ? api.serverAddress() : api.serverAddress) || api._serverAddress;
    check(!server || new URL(server, location.origin).origin === location.origin, '只支持当前站点的媒体库。');
    const item = provided ?? await site.item(api,uid,id,signal);
    signal.throwIfAborted();
    check(item && String(item.Id) === String(id) && !item.IsFolder && !['Season','Series','BoxSet'].includes(item.Type),
        '请打开某一集或电影的详情页，整季和剧集合集不能直接播放。');
    check(item.PlayAccess !== 'None', '当前账号没有播放这部影片的权限。');
    const infoPath=site.apiRoot+'/Items/' + encodeURIComponent(id) + '/PlaybackInfo';
    const path = site.apiRoot+'/Videos/' + encodeURIComponent(id);
    let data=item;
    if(!item.MediaSources?.length) {
        const response = await read(infoPath + '?UserId=' + encodeURIComponent(uid));
        check(response.ok, site.name+' 未能返回媒体源。');
        data = await response.json();
    }
    const sources = (data.MediaSources ?? []).filter(s =>
        safeId(s.Id) && /^(mp4|m4v|mov|mkv|matroska)$/i.test(s.Container) &&
        !s.IsInfiniteStream && !s.RequiresOpening && s.Type !== 'Placeholder');
    check(sources.length, '没有可用的 MP4 或 MKV 原片。请确认已进入单集详情，且 '+site.name+' 提供原文件访问。');
    const selected = sources.find(s => s.MediaStreams?.some(t => t.Type === 'Audio' && /^(e?ac3|dts|truehd|mlpa)$/i.test(t.Codec))) || sources[0];
    const source = !selected.MediaStreams?.length && data.MediaSources.length===1 && item.MediaStreams?.length
        ? {...selected,MediaStreams:item.MediaStreams} : selected;
    const title = [item.SeriesName, item.ParentIndexNumber != null && item.IndexNumber != null
        ? 'S' + item.ParentIndexNumber + ' E' + item.IndexNumber : '', item.Name].filter(Boolean).join('  ·  ');
    const ext = /^(mkv|matroska)$/i.test(source.Container) ? 'mkv' : 'mp4';
    const url = new URL(path + '/stream.' + ext, location.origin);
    url.searchParams.set('Static', 'true');
    url.searchParams.set('MediaSourceId', source.Id);
    const playSessionId=site.sessionId(data.PlaySessionId);
    if(safeId(playSessionId))url.searchParams.set('PlaySessionId', playSessionId);
    const did = typeof api.deviceId === 'function' ? api.deviceId() : api._deviceId;
    if (did) url.searchParams.set('DeviceId', String(did));

    // The session stays in the current page. Never put it in a URL, forward redirects or persist it.
    async function read(endpoint, init = {}) {
        const dest = new URL(endpoint, location.origin);
        check(dest.origin === location.origin && (dest.pathname.startsWith(path + '/') || dest.pathname===infoPath), '已阻止站外媒体请求。');
        signal.throwIfAborted();
        let headers;
        try{headers=site.authHeaders(api,uid,init.headers);}
        catch{throw new PlayerError('登录已变化，请重新打开影片。');}
        const combined = init.signal ? AbortSignal.any([signal, init.signal]) : signal;
        const response = await fetch(dest, {method:'GET', mode:'same-origin', redirect:'error',
            credentials:'same-origin', cache:'no-store', referrerPolicy:'no-referrer', headers, signal:combined});
        if (response.status === 401 || response.status === 403) {
            await response.body?.cancel();
            throw new PlayerError(site.name+' 拒绝了原片请求，请确认当前登录和播放权限。');
        }
        return response;
    }
    // The original response already describes the complete file. No stats probes.
    const file = {bytes:0,flow:new StreamWindow()};
    const input = new Input({
        formats: [MP4, MATROSKA],
        source: new UrlSource(url.href, {
            maxCacheSize: 48 * 1024 * 1024, parallelism: 2,
            getRetryDelay: (n, err) => err instanceof PlayerError || signal.aborted || n >= 1 ? null : 0.5,
            fetchFn: async (endpoint, init) => {
                const res = await read(endpoint, init);
                if (res.status !== 206 || !/^bytes \d+-\d+\/\d+$/i.test(res.headers.get('Content-Range') || '')) {
                    await res.body?.cancel();
                    throw new PlayerError('没有收到原片分段数据（HTTP ' + res.status + '）。需要服务器支持 Range 请求。');
                }
                if(!file.bytes)file.bytes=Number(res.headers.get('Content-Range').split('/')[1]);
                return res;
            },
            handleUnhandledError: () => {}
        })
    });
    input.source.on('read',({start,end})=>file.flow.read(end-start));
    signal.addEventListener('abort', () => input.dispose(), {once:true});
    const streams=source.MediaStreams||[];
    async function subtitleRange(start,size,signal){
        const end=Math.min(start+size,file.bytes)-1;
        if(!Number.isSafeInteger(start)||start<0||end<start||size>4194304)throw new Error();
        const res=await read(url.href,{signal,headers:{Range:'bytes='+start+'-'+end}});
        const length=end-start+1;
        if(res.status!==206||res.headers.get('Content-Range')!=='bytes '+start+'-'+end+'/'+file.bytes||
            (res.headers.has('Content-Length')&&Number(res.headers.get('Content-Length'))!==length)){
            await res.body?.cancel();
            throw new Error();
        }
        const reader=res.body.getReader(),out=new Uint8Array(length);
        let pos=0;
        for(;;){
            const next=await reader.read();
            if(next.done)break;
            if(pos+next.value.length>length){await reader.cancel();throw new Error();}
            out.set(next.value,pos);pos+=next.value.length;
        }
        if(pos!==length)throw new Error();
        return out;
    }
    const internal=ext==='mkv'?await embeddedTracks(input,streams,subtitleRange):[];
    const remote = streams.filter(t => t.Type === 'Subtitle' &&
        (t.IsExternal || !internal.some(s=>s.Index===t.Index)) &&
        Number.isInteger(t.Index) && t.Index>=0 && t.IsTextSubtitleStream!==false &&
        (/^(subrip|srt|webvtt|vtt|ass|ssa|mov_text)$/i.test(t.Codec) || t.IsTextSubtitleStream===true));
    const subs=[...internal,...remote];
    const textCache=new Map();
    async function subtitle(index, cancelled) {
        const sub = subs[index];
        check(sub&&!sub.cues, '请选择文本字幕。');
        if(textCache.has(index))return textCache.get(index);
        const ext = !sub.IsExternal || /vtt/i.test(sub.Codec) ? 'vtt' : /^(ass|ssa)$/i.test(sub.Codec) ? sub.Codec.toLowerCase() : 'srt';
        const timer=AbortSignal.timeout(12000);
        try{
            const res=await read(path + '/' + source.Id + '/Subtitles/' + sub.Index + '/Stream.' + ext,
                {signal:AbortSignal.any([timer,cancelled])});
            if(!res.ok || Number(res.headers.get('Content-Length'))>=5000000){
                await res.body?.cancel();
                throw new PlayerError('字幕读取失败。');
            }
            const reader=res.body.getReader(),decoder=new TextDecoder();
            let text='',size=0;
            for(;;){
                const {value,done}=await reader.read();
                if(done)break;
                if((size+=value.byteLength)>5000000){
                    await reader.cancel();
                    throw new PlayerError('字幕文件超过 5 MB。');
                }
                text+=decoder.decode(value,{stream:true});
            }
            text+=decoder.decode();
            check(text.length&&/-->|^Dialogue:/im.test(text),'没有可用的文本字幕。');
            if(textCache.size>=4)textCache.delete(textCache.keys().next().value);
            textCache.set(index,text);
            return text;
        }catch(error){
            if(timer.aborted)throw new PlayerError('字幕请求超时，可重试或换一条字幕。');
            throw error;
        }
    }
    return {input, title, subs, subtitle, item, source, file, mkv:ext==='mkv',range:subtitleRange, position:(Number(item.UserData?.PlaybackPositionTicks)||0) / 1e7,
        length:(Number(source.RunTimeTicks || item.RunTimeTicks)||0) / 1e7};
}

export async function inspect(input, hintDuration = 0) {
    const v = await input.getPrimaryVideoTrack();
    const audios = await input.getAudioTracks();
    check(v && audios.length, '原片中没有可用的音视频组合。');
    const config = await v.getDecoderConfig();
    const codec = await v.getCodec();
    check(config && ['avc','hevc','av1','vp9'].includes(codec), '当前视频编码不支持网页原片播放。');
    const mime = 'video/mp4; codecs="' + config.codec + '"';
    const duration = (await v.getDurationFromMetadata()) || hintDuration || await v.computeDuration();
    check(Number.isFinite(duration) && duration > 0, '原片时长不可用。');
    const list = [], detected = new Set();
    for (const t of audios) {
        const kind = await t.getCodec().catch(()=>null);
        const raw=kind || await t.getInternalCodecId().catch(()=>null);
        if(typeof raw==='string' && /^[\w./+-]{1,32}$/.test(raw))detected.add(raw.replace(/^A_/i,'').toUpperCase());
        if (kind && (await t.canDecode().catch(()=>false) || await supportsWebAudio(t,kind))) {
            const channels = await t.getNumberOfChannels();
            const lang = await t.getLanguageCode();
            const variant=kind==='dts'?(await t.getDecoderConfig().catch(()=>null))?.codec:null;
            const format=({dtsl:'DTS-HD MA',dtsh:'DTS-HD',dtse:'DTS Express',dtsc:'DTS'})[variant] || (kind==='truehd'?'TrueHD':kind.toUpperCase());
            const label = [lang && lang !== 'und' ? lang : '', format,
                ({6:'5.1',8:'7.1'})[channels] || channels + ' 声道'].filter(Boolean).join('  ');
            list.push({track:t, label, kind, format, channels, lang, number:audios.indexOf(t), name:await t.getName(),
                avg:await t.getAverageBitrate().catch(()=>null), sampleRate:await t.getSampleRate().catch(()=>null)});
        }
    }
    check(list.length, '当前无法在本机解码'+(detected.size?' '+[...detected].join('、')+' ':'这些')+'音轨。请尝试其他片源。');
    const primary = await input.getPrimaryAudioTrack();
    const index = Math.max(0, list.findIndex(t => t.track === primary));
    return {input, config, codec, mime, duration, list, index, v, packets:new EncodedPacketSink(v),
        avg:await v.getAverageBitrate().catch(()=>null), sample:{count:0,seconds:0,bytes:0}};
}

export async function seekStart(info, time) {
    const first = await info.packets.getKeyPacket(time) || await info.packets.getFirstKeyPacket();
    check(first, '找不到原片的视频关键帧。');
    return first;
}

// Preserve the original video packets and the original timeline, including B-frame presentation order.
export async function streamVideo(info, first, signal, write, throttle) {
    const blocks = [];
    function collect(bytes) { blocks.push(bytes); }
    const video = new EncodedVideoPacketSource(info.codec);
    const output = new Output({
        format: new Mp4OutputFormat({fastStart:'fragmented',minimumFragmentDuration:0.5,
            onFtyp:collect, onMoov:collect, onMoof:collect, onMdat:collect}),
        target: new NullTarget()
    });
    output.addVideoTrack(video);
    const flush = async () => {
        signal.throwIfAborted();
        if (blocks.length) {
            const copy = new Uint8Array(blocks.reduce((n,b) => n+b.length,0));
            let p=0;
            for (const block of blocks) { copy.set(block,p); p += block.length; }
            blocks.length=0;
            await write(copy);
        }
    };
    await output.start();
    try {
        let initial=true;
        for await (const packet of info.packets.packets(first)) {
            signal.throwIfAborted();
            // Leading pictures in an open GOP before the initial random access point are undecodable.
            if (packet.timestamp < first.timestamp - 0.0001) continue;
            // Fallback when the library omits FPS/bitrate. Only observe packets
            // already being remuxed, independently of playback speed or drops.
            const sample=info.sample;
            if(sample.count<480 && packet.duration>0 && packet.duration<5) {
                sample.count++;sample.seconds+=packet.duration;sample.bytes+=packet.byteLength;
            }
            await video.add(info.dv?.base?basePacket(packet,info.config):packet, initial ? {decoderConfig:info.config} : undefined);
            initial=false;
            if (blocks.length) { await flush(); await throttle(); }
        }
        await output.finalize();
        await flush();
    } finally {
        if (!['finalized','canceled'].includes(output.state)) await output.cancel().catch(()=>{});
    }
}
export function audioBuffers(track, start, kind, signal) {
    if(typeof AudioDecoder==='undefined'&&['aac','mp3'].includes(kind))return webAudioBuffers(track,start,kind,signal);
    if(kind==='truehd'){
        // After a seek, leave room to reach a major sync unit before playback.
        return packPcm(new AudioSampleSink(track).samples(Math.max(0,start-.25)),signal);
    }
    return new AudioBufferSink(track).buffers(Math.max(0, start - 0.12));
}
