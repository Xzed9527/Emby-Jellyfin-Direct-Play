// SPDX-License-Identifier: GPL-3.0-only
// A generated test frame. No movies, browser profiles or network access required.
export function landscape() {
    const canvas = document.createElement('canvas');
    const w = canvas.width = 1440, h = canvas.height = 810, water = 514;
    const ctx = canvas.getContext('2d');
    let seed = 129;
    const rand = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
    function gradient(stops, top, bottom) {
        const g = ctx.createLinearGradient(0,top,0,bottom);
        stops.forEach((color,i) => g.addColorStop(i/(stops.length-1), color));
        return g;
    }
    ctx.fillStyle = gradient(['#061024','#183554','#605581','#de807a','#ffc693'],0,water);
    ctx.fillRect(0,0,w,h);
    for (let i=0;i<850;i++) {
        const x=rand()*w, y=rand()*340, s=rand()*1.7;
        ctx.fillStyle='rgba(250,250,255,'+(rand()*(1-y/340))+')';
        ctx.fillRect(x,y,s,s);
    }
    const x0 = 915, y0 = 303;
    let halo=ctx.createRadialGradient(x0,y0,78,x0,y0,430);
    halo.addColorStop(0,'#ffb07199');
    halo.addColorStop(1,'#fe776000');
    ctx.fillStyle=halo;
    ctx.fillRect(0,0,w,h);
    ctx.fillStyle=gradient(['#fff2d7','#ffbc7e'],215,396);
    ctx.beginPath();
    ctx.arc(x0,y0,87,0,Math.PI*2);
    ctx.fill();
    for(let i=0;i<65;i++){
        const x=rand()*w, y=205+rand()*210;
        ctx.fillStyle='rgba(255,215,184,'+(0.04+rand()*.14)+')';
        ctx.beginPath();
        ctx.ellipse(x,y,8+rand()*110,.3+rand()*1.5,-.015,0,Math.PI*2);
        ctx.fill();
    }
    function ridge(y,amp,tilt,colors,trees=false) {
        let noise=0;
        ctx.fillStyle=gradient(colors,y-amp,water);
        for (let x=0; x<w; x++) {
            noise = noise*.92+(rand()-.5)*4.3;
            const p = x/w;
            const z = y + (p-.5)*tilt - amp*(.52*Math.sin(p*12+amp)+
                .28*Math.sin(p*27+amp)+.18*Math.cos(p*62)+.07*Math.sin(p*125)) + noise;
            ctx.fillRect(x,z,1,Math.max(water-z,0));
            if(trees && rand() < .3) {
                const size = (rand()**2)*Math.max(0,water-z)*.3;
                for(let j=0;j<size;j++){
                    let spread=(rand()+.55)*j*.15;
                    ctx.fillRect(x-spread,z-size+j,spread*2,1.5);
                }
            }
        }
    }
    ridge(370,74,-35,['#7e526d','#e79a87']);
    ridge(415,61,45,['#543e68','#b27b83']);
    ridge(445,87,-66,['#343557','#846079']);
    ridge(470,70,112,['#1b2848','#424161'],true);
    ridge(514,46,-106,['#101c38','#2c3252'],true);
    const original=ctx.getImageData(0,0,w,water);
    ctx.fillStyle='#182344';
    ctx.fillRect(0,water,w,h-water);
    for (let y=water;y<h;y++) {
        const d=y-water;
        const a=Math.floor((rand()-.5)*(4+d*.21));
        ctx.putImageData(original,a,2*d+1,0,water-d-1,w,1);
        ctx.fillStyle='rgba(7,23,58,'+(.28+rand()*.15+d*.0009)+')';
        ctx.fillRect(0,y,w,1);
        if(rand()<.5) {
            ctx.fillStyle='#ffd09b70';
            ctx.fillRect(x0+(rand()-.5)*(40+d*.8),y,rand()*38,1);
        }
    }
    return canvas.toDataURL().split(',')[1];
}
