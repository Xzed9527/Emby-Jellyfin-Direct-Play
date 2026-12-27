import {shader} from './pq-shader.js';

export function supportsPQ(c){
    return c?.primaries==='bt2020'&&c.transfer==='pq'&&c.matrix==='bt2020-ncl';
}
export function supportsHDR(c){
    return supportsPQ(c)||c?.primaries==='bt2020'&&c.transfer==='hlg'&&c.matrix==='bt2020-ncl';
}
export function colorParams(tuning,hdr,transfer='pq'){
    return new Float32Array([2**(tuning.ev/10),tuning.sat/100,tuning.shadows/10,hdr?1:0,
        tuning.white,tuning.peak,Number(transfer==='hlg'),0]);
}

// External texture conversion is browser/driver dependent. Check a locally
// generated PQ ramp and two non-neutral patches before trusting this path.
// Nothing from the user's video is read back to the CPU.
async function validate(device,transfer){
    const test=device.createShaderModule({code:shader+`
        @group(0) @binding(2) var<storage,read_write> result:array<vec4f>;
        @compute @workgroup_size(1) fn probe(@builtin(global_invocation_id) i:vec3u) {
           result[i.x]=vec4f(unconvert(textureLoad(src,vec2u(i.x*8u+4u,4u)).rgb),1.);
        }`});
    const pipe=await device.createComputePipelineAsync({layout:'auto',compute:{module:test,entryPoint:'probe'}});
    const y=[16,49,82,127,164,181,127,143],cb=[128,128,128,128,128,128,108,112],cr=[128,128,128,128,128,128,180,130];
    const raw=new Uint8Array(64*8*3/2);
    for(let x=0;x<64;x++){
        for(let j=0;j<8;j++)raw[x+j*64]=y[x>>3];
        for(let j=0;j<4;j++){
            raw[512+(x>>1)+j*32]=cb[x>>3];
            raw[640+(x>>1)+j*32]=cr[x>>3];
        }
    }
    const frame=new VideoFrame(raw,{format:'I420',codedWidth:64,codedHeight:8,timestamp:0,
        colorSpace:{matrix:'bt2020-ncl',transfer,primaries:'bt2020',fullRange:false}});
    const size=8*16;
    const dst=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const check=device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    try{
        const src=device.importExternalTexture({source:frame,colorSpace:'display-p3'});
        const group=device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:[
            {binding:0,resource:src},{binding:2,resource:{buffer:dst}}]});
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
        pass.setPipeline(pipe);pass.setBindGroup(0,group);pass.dispatchWorkgroups(8);pass.end();
        encoder.copyBufferToBuffer(dst,0,check,0,size);
        device.queue.submit([encoder.finish()]);
        await check.mapAsync(GPUMapMode.READ);
        const data=new Float32Array(check.getMappedRange());
        for(let i=0;i<8;i++){
            const n=(y[i]-16)/219,u=(cb[i]-128)/224,v=(cr[i]-128)/224;
            const expected=[n+1.4746*v,n-.16455*u-.57135*v,n+1.8814*u];
            if(!expected.every((value,k)=>Math.abs(data[i*4+k]-value)<.012))throw new Error('PQ external texture mismatch');
        }
    }finally{frame.close();check.destroy();dst.destroy();}
}

export async function createRenderer(onError,transfer='pq'){
    const adapter=await navigator.gpu?.requestAdapter();
    if(!adapter||adapter.info?.isFallbackAdapter)throw new Error('WebGPU unavailable');
    const device=await adapter.requestDevice();
    let alive=true;
    const destroy=()=>{alive=false;device.destroy();};
    try{
        device.lost.then(()=>{if(alive)onError();});
        device.onuncapturederror=()=>{if(alive)onError();};
        await validate(device,transfer);
        const module=device.createShaderModule({code:shader});
        const format='rgba16float';
        const pipeline=await device.createRenderPipelineAsync({layout:'auto',
            vertex:{module,entryPoint:'vertex'},fragment:{module,entryPoint:'fragment',targets:[{format}]}});
        const buffer=device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
        const canvas=document.createElement('canvas');
        canvas.id='pqLayer';canvas.hidden=true;canvas.setAttribute('aria-hidden','true');
        const ctx=canvas.getContext('webgpu');
        if(!ctx)throw new Error('No WebGPU canvas');
        let mode=null;
        return {
            canvas,
            draw(video,params){
                const hdr=params[3]===1;
                const w=video.videoWidth,h=video.videoHeight;
                if(w>device.limits.maxTextureDimension2D||h>device.limits.maxTextureDimension2D)throw new Error('Unsupported frame size');
                if(w!==canvas.width||h!==canvas.height||mode!==hdr){
                    canvas.width=w;canvas.height=h;
                    ctx.configure({device,format,colorSpace:hdr?'display-p3':'srgb',toneMapping:{mode:hdr?'extended':'standard'},alphaMode:'opaque'});
                    if(hdr&&ctx.getConfiguration?.()?.toneMapping?.mode!=='extended')throw new Error('No extended range');
                    mode=hdr;
                }
                const texture=device.importExternalTexture({source:video,colorSpace:'display-p3'});
                const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
                    {binding:0,resource:texture},{binding:1,resource:{buffer}}]});
                device.queue.writeBuffer(buffer,0,params);
                const encoder=device.createCommandEncoder();
                const pass=encoder.beginRenderPass({colorAttachments:[{view:ctx.getCurrentTexture().createView(),
                    loadOp:'clear',storeOp:'store',clearValue:[0,0,0,1]}]});
                pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.draw(3);pass.end();
                device.queue.submit([encoder.finish()]);
                canvas.hidden=false;
            },
            close(){canvas.remove();ctx.unconfigure();destroy();}
        };
    }catch(e){destroy();throw e;}
}
