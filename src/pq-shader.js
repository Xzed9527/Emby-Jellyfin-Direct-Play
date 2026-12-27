// The Chrome external texture path is verified with a synthetic PQ frame
// before use. Display P3 components here are extended, not clamped to 0..1.
export const shader=`
@group(0) @binding(0) var src: texture_external;
struct Settings {
  exposure: f32,
  saturation: f32,
  shadows: f32,
  hdr: f32,
  white: f32,
  peak: f32,
  hlg: f32,
  reserved: f32,
};
@group(0) @binding(1) var<uniform> cfg: Settings;

fn linear(v: vec3f) -> vec3f {
  let a=abs(v);
  return sign(v)*select(a/12.92,pow((a+0.055)/1.055,vec3f(2.4)),a>vec3f(0.04045));
}

fn encode(v: vec3f) -> vec3f {
  return select(12.92*v,1.055*pow(v,vec3f(1.0/2.4))-0.055,v>vec3f(0.0031308));
}

// BT.2100 PQ EOTF. The result is in cd/m².
fn luminance(pq: vec3f) -> vec3f {
  if(cfg.hlg>.5){
    // BT.2100 inverse HLG OETF and the 1,000-nit reference display OOTF.
    let e=clamp(pq,vec3f(0.),vec3f(1.));
    let scene=select(e*e/3.,(exp((e-.55991073)/.17883277)+.28466892)/12.,e>vec3f(.5));
    let y=dot(scene,vec3f(.2627,.678,.0593));
    return 1000.*scene*pow(max(y,0.),.2);
  }
  let t=pow(clamp(pq,vec3f(0.),vec3f(1.)),vec3f(32./2523.));
  let v=max(t-3424./4096.,vec3f(0.))/(2413./128.-2392./128.*t);
  return 10000.*pow(v,vec3f(16384./2610.));
}

fn unconvert(p3:vec3f) -> vec3f {
  // Reverse Chrome's external texture transform before applying the PQ
  // transfer. A color primary conversion must be done in linear light.
  let v=linear(p3);
  return mat3x3f(
    vec3f(.753833,.045744,-.001210),
    vec3f(.198597,.941777,.017602),
    vec3f(.047570,.012479,.983608)
  )*v;
}

fn convert(pq:vec3f) -> vec3f {
  // Some P010 imports round the neutral chroma between adjacent RGB
  // codes. Eliminate a one-code tint before the steep PQ curve.
  let weights=vec3f(.262700,.677998,.059302);
  let spread=max(max(pq.r,pq.g),pq.b)-min(min(pq.r,pq.g),pq.b);
  let corrected=mix(vec3f(dot(pq,weights)),pq,smoothstep(1.04/255.,2.25/255.,spread));
  let rgb=luminance(corrected);
  let y=dot(rgb,weights);
  if(y<.00001){return vec3f(0.);}
  let gain=cfg.exposure*exp2(cfg.shadows/(1.+y/18.));
  var mapped=y*gain;
  var color=mat3x3f(
    vec3f(1.343578,-.065298,.002822),
    vec3f(-.282180,1.075788,-.019599),
    vec3f(-.061398,-.010490,1.016777)
  )*rgb;
  var white=cfg.white;
  var peak=cfg.peak;
  var knee=peak*.60;
  if(cfg.hdr<.5){
    // SDR display. Roll highlights into a 100-nit reference range and
    // bring the gamut into sRGB before encoding.
    color=mat3x3f(
      vec3f(1.660491,-.124550,-.018151),
      vec3f(-.587641,1.132900,-.100579),
      vec3f(-.072850,-.008350,1.118730)
    )*rgb;
    white=100.; peak=100.; knee=35.;
  }
  let span=peak-knee;
  let over=max(mapped-knee,0.);
  mapped=min(knee,mapped)+span*over/(span+over);
  // Keep neutrals and hue stable when a color would exceed the target gamut.
  let delta=(color-vec3f(y))*(mapped/y);
  let low=min(min(delta.r,delta.g),delta.b);
  let high=max(max(delta.r,delta.g),delta.b);
  let chroma=min(cfg.saturation,min(mapped/max(-low,.000001),(peak-mapped)/max(high,.000001)));
  return encode(max(vec3f(0.),vec3f(mapped)+delta*chroma)/white);
}

@vertex fn vertex(@builtin(vertex_index) i:u32) -> @builtin(position) vec4f {
  let p=array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));
  return vec4f(p[i],0.,1.);
}
@fragment fn fragment(@builtin(position) pos:vec4f)->@location(0) vec4f {
  let input=textureLoad(src,vec2u(pos.xy)).rgb;
  return vec4f(convert(unconvert(input)),1.);
}
`;
