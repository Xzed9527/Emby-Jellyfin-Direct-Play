// Test scene drawn only in the offline verification harness.
export function landscape() {
  const canvas=document.createElement('canvas');const w=canvas.width=1920,h=canvas.height=1080;
  const c=canvas.getContext('2d');let seed=121219;const rnd=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  function gradient(y,end,stops){const grad=c.createLinearGradient(0,y,0,end);stops.forEach(([r,col])=>grad.addColorStop(r,col));return grad;}
  function glow(x,y,r,rgba){const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,rgba);g.addColorStop(1,'rgba(255,195,139,0)');c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);}
  c.fillStyle=gradient(0,h,[[0,'#33415a'],[.19,'#887d93'],[.36,'#d99285'],[.5,'#fbb185'],[.59,'#f7d998'],[1,'#183047']]);c.fillRect(0,0,w,h);
  glow(1250,491,741,'#ffad67dd');glow(1250,491,333,'#ffeaa4d5');
  const fr=(val,phase=0)=>{const x=Math.sin(val*323.942+phase*182)*314.141529;return x-Math.floor(x);};
  const noise=(x,l)=>{const i=Math.floor(x);const k=x-i,u=k*k*(3-2*k);return fr(i,l)*(1-u)+fr(i+1,l)*u;};
  const fb=(x,l)=>noise(x,l)+noise(x*2.17,l)*.5+noise(x*4.6,l)*.29+noise(x*9.2,l)*.17+noise(x*18.4,l)*.1+noise(x*39,l)*.06+noise(x*83,l)*.02;
  for(let k=0;k<220;k++){
    const x=rnd()*2300-200, y=rnd()*395+27, length=rnd()*530;
    c.fillStyle=y<280?'rgba(251,168,155,.061)':'rgba(255,221,171,.103)';
    c.beginPath();c.moveTo(x,y);
    for(let i=0;i<length;i+=4)c.lineTo(i+x,y-Math.sin(Math.PI*i/length)*(2+8*rnd()+5*fb(i*.006,k))*.65+i*.009);
    c.closePath();c.fill();
  }
  glow(1250,468,265,'#fff4ae92');
  c.fillStyle='#fff2bc';c.beginPath();c.arc(1250,463,58,0,Math.PI*2);c.fill();
  for(let z=0;z<7;z++){
    const color=['#ba7c7a','#995e68','#72546b','#524865','#303c59','#182b42','#081827'][z];
    const sky=['#ffc893','#f19a77','#d88372','#c07571','#816279','#43445f','#162a40'][z];
    let x0=[760,1160,1240,1310,1240,1300,1040][z];
    let y0=[560,608,672,746,828,922,1110][z];
    function line(x){return y0-Math.pow(Math.abs(x-x0)/1000,1.2)*(110+z*44)+(fb(x*(.003-z*.00021),z+1)-1.12)*(100+z*4)+rnd()*(z+1);}
    c.beginPath();c.moveTo(0,h);
    const ridge=[];
    for(let i=0;i<=w;i++){const v=line(i);ridge.push(v);c.lineTo(i,v);}
    c.lineTo(w,h);c.closePath();c.fillStyle=gradient(y0-105,y0+140,[[0,color],[1,sky]]);c.fill();
    if(z>2){
       for(let t=0;t<1580;t++){
          const x=rnd()*w|0;const size=Math.pow(2,z-3)*(rnd()*2+1.5);const base=ridge[x]+6+rnd()*10;
          c.fillStyle=color;c.beginPath();c.moveTo(x,base-size-9);c.lineTo(x+size*.18,base);c.lineTo(x-size*.18,base);c.fill();
       }
    }
    if(z<5){c.save();c.scale(1,.24);glow(1220,(y0+40)/.24,640,'#ffd7a080');c.restore();}
  }
  for(let k=0;k<7;k++){const x=676+62*k+rnd()*32,y=398+Math.sin(k)*22+rnd()*64,r=5+rnd()*10;
    c.strokeStyle='#472e40af';c.lineWidth=1.8;c.beginPath();c.moveTo(x-r,y-5);c.quadraticCurveTo(x-2,y-4,x,y);c.quadraticCurveTo(x+3,y-6,x+r,y-4);c.stroke();}
  const image=c.getImageData(0,0,w,h);for(let i=0;i<image.data.length;i+=4){const delta=(rnd()-.5)*8;for(let j=0;j<3;j++)image.data[i+j]+=delta;}
  c.putImageData(image,0,0);
  return canvas.toDataURL();
}
