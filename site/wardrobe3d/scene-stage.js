/* Apply the login timeline's camera, motion and lighting to the selected wardrobe look. */
'use strict';

// Hidden/AFK/LoginDaylightGrade (AFKLoginTools/Shaders), applied to the character only:
// the loop already carries the scene's grade. The lit pass writes sRGB-encoded colour.
const SCENE_GRADE_FS = COMMON + `in vec2 vUv; uniform sampler2D _MainTex, _BloomTex, gradeLookup;
uniform vec3 lift, invGamma, gain; uniform vec2 lookupSettings;
uniform float _BloomIntensity, _Saturation, _Neutral, _Exposure, _Contrast, _VignetteAspect, _Unpremultiply;
uniform vec4 _Filter, _Vignette, _VignetteColor, _TonalRanges, _Shadows, _Midtones, _Highlights; out vec4 o;
void main(){ vec4 value=texture(_MainTex,vUv); vec3 c=value.rgb;
  if(_Unpremultiply>.5) c=value.a>0.?c/max(value.a,.000061):vec3(0);
  vec3 color=FromSrgb(c)+_BloomIntensity*texture(_BloomTex,vUv).rgb;
  if(_Vignette.z>0.){ vec2 e=(vUv-_Vignette.xy)*_Vignette.z*vec2(_VignetteAspect,1.); color*=mix(_VignetteColor.rgb,vec3(1),pow(clamp(1.-dot(e,e),0.,1.),_Vignette.w)); }
  color*=_Exposure;
  if(_Contrast!=1.) color=.18*pow(max(color/.18,vec3(0)),vec3(_Contrast));
  color*=_Filter.rgb;
  float luma=dot(color,vec3(.2126729,.7151522,.0721750));
  if(_TonalRanges.w>0.){ float s=1.-smoothstep(_TonalRanges.x,_TonalRanges.y,luma), h=smoothstep(_TonalRanges.z,_TonalRanges.w,luma);
    color*=_Shadows.rgb*s+_Midtones.rgb*(1.-s-h)+_Highlights.rgb*h; luma=dot(color,vec3(.2126729,.7151522,.0721750)); }
  color=color*gain+lift;color=sign(color)*pow(abs(color),invGamma);
  luma=dot(color,vec3(.2126729,.7151522,.0721750));color=max(vec3(0),mix(vec3(luma),color,_Saturation));
  if(_Neutral>.5){ vec3 b=color*1.313386; color=((b*(color*.262677+.0696)+.00544)/(b*(color*.262677+.29)+.0816)-.066667)*1.313386; }
  vec3 result=ToSrgb(max(color,vec3(0)));
  if(lookupSettings.y>0.){
    float n=lookupSettings.x;
    vec3 grid=clamp(result,0.,1.)*(n-1.);
    vec2 uv=(grid.rg+.5)/vec2(n*n,n)+vec2(floor(grid.b)/n,0.);
    vec3 low=textureLod(gradeLookup,uv,0.).rgb;
    vec3 high=textureLod(gradeLookup,uv+vec2(1./n,0),0.).rgb;
    result=mix(clamp(result,0.,1.),mix(low,high,fract(grid.b)),lookupSettings.y);
  }
  o=vec4(result,value.a); }`;

// The palace's baked character probes are empty. Rebuild the diffuse contribution
// separately from the sun used to project shadows on the terrace.
function palaceCharacterLight(stage) {
  const night = stage.scene === 'sc_login_ep7_04';
  const rawTint = ['sc_login_ep7_01', 'sc_login_ep7_03', 'sc_login_ep7_06'].includes(stage.scene);
  if (!night && !rawTint && stage.scene !== 'sc_login_ep7_02') return null;
  const {actorDirection, sunDirection} = stage.light;
  let direction = [actorDirection[0], 1, actorDirection[2]];
  // In the opening and final daylight scenes the character key points below the horizon.
  if (actorDirection[1] < 0) direction = direction.map((v, i) => v + sunDirection[i]);
  const length = Math.hypot(...direction);
  return {
    // Keep the reflected light below the local lights on hair, fabric and trim.
    ambient: night ? [.20, .16, .15, .55] : [.54, .42, .32, .72],
    direction: [...direction.map(v => v / length), 0],
    // The second terrace uses close spotlights on the two leads.
    lampScale: stage.scene === 'sc_login_ep7_02' ? .25 : night ? 1 : .85,
    rawTint,
  };
}

// LoginRecoveredTrackEvaluator restores the linear CharBase tint in the second
// palace environment and at night. The other palace exports still carry the
// extra sRGB-to-linear conversion from Unity's MaterialPropertyBlock.SetColor.
function loginTrackTint(color, light) {
  const rgb = [color.x, color.y, color.z];
  return light?.rawTint ? rgb.map(v => v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055) : rgb;
}

// Flat shadow: the skinned character projected onto the ground along the light.
const SCENE_SHADOW_FS = `#version 300 es
precision highp float; uniform vec4 uShadowColor; out vec4 o; void main(){ o=uShadowColor; }`;

async function stageBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url + ' (' + res.status + ')');
  const buffer = await res.arrayBuffer(), header = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (header[0] !== 31 || header[1] !== 139) return buffer;
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

function loginAssetURL(base, assets, name) {
  return new URL(assets?.[name] || name, new URL(base, location.href)).href;
}

// XOR predicts integer bit patterns, so every float (including signed zero) survives exactly.
function loginDecodeFrames(buffer, stride, encoding) {
  if(!encoding)return buffer;
  if(encoding!=='xor32')throw Error('Unsupported login animation encoding: '+encoding);
  if(!Number.isInteger(stride)||stride<=0||stride%4||buffer.byteLength%stride)
    throw Error('Invalid encoded login animation stride');
  const words=new Uint32Array(buffer), step=stride/4;
  for(let i=step;i<words.length;i++)words[i]^=words[i-step];
  return buffer;
}

// Keep event/visibility indices discrete, but sample motion continuously. In particular,
// the last idle sample leads back to the idle start, never into the click animation.
function loginFrameSample(time,loop,end=null) {
  time=Math.max(0,time);
  const integer=Math.round(time);
  if(Math.abs(time-integer)<1e-7)time=integer;
  if(loop && time>=loop.end)time=loop.start+(time-loop.end)%(loop.end-loop.start);
  if(end!==null)time=Math.min(time,end);
  const frame=Math.floor(time),mix=time-frame;
  const next=loop && frame+1>=loop.end?loop.start:end!==null?Math.min(frame+1,end):frame+1;
  return {frame,next,mix};
}

// Older male outfits parent their arm chains under Neck; the scene export rig
// parents them under Spine2. Match only that known hierarchy difference.
function loginStageBone(bones,path) {
  if(bones.has(path))return {bone:bones.get(path)};
  const withoutNeck=path.replace(/\/Bip001 Neck(\/Bip001 [LR] Clavicle(?=\/|$))/,'$1');
  const withNeck=path.replace(/(\/Bip001 [LR] Clavicle(?=\/|$))/,'/Bip001 Neck$1');
  const mapped=withoutNeck!==path?withoutNeck:withNeck;
  const bone=bones.get(mapped);if(!bone)return null;
  const clavicle=/\/Bip001 [LR] Clavicle$/.test(path);
  const neckPath=(withoutNeck!==path?path:mapped).replace(/\/Bip001 [LR] Clavicle(?:\/.*)?$/,'');
  return {bone,neck:clavicle?bones.get(neckPath):null,inverse:withoutNeck!==path};
}
function loginMultiplyQuaternion(a,b) {
  const [x,y,z,w]=a,[i,j,k,r]=b;
  return [w*i+x*r+y*k-z*j,w*j-x*k+y*r+z*i,w*k+x*j-y*i+z*r,w*r-x*i-y*j-z*k];
}

// Split an affine transform into a rotation and a full stretch matrix. Retaining
// the off-diagonal stretch preserves inherited shear and mirrored rig transforms.
function loginAffineParts(m) {
  const length=Math.hypot(m[0],m[1],m[2]);
  if(length<1e-8)return null;
  const x=[m[0]/length,m[1]/length,m[2]/length];
  const dot=x[0]*m[4]+x[1]*m[5]+x[2]*m[6];
  const y=[m[4]-dot*x[0],m[5]-dot*x[1],m[6]-dot*x[2]],n=Math.hypot(...y);
  if(n<1e-8)return null;
  for(let i=0;i<3;i++)y[i]/=n;
  const z=[x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]];
  const r=[...x,0,...y,0,...z,0,0,0,0,1],trace=r[0]+r[5]+r[10];
  let q;
  if(trace>0){const s=2*Math.sqrt(trace+1);q=[(r[6]-r[9])/s,(r[8]-r[2])/s,(r[1]-r[4])/s,s/4];}
  else if(r[0]>r[5]&&r[0]>r[10]){const s=2*Math.sqrt(1+r[0]-r[5]-r[10]);q=[s/4,(r[4]+r[1])/s,(r[8]+r[2])/s,(r[6]-r[9])/s];}
  else if(r[5]>r[10]){const s=2*Math.sqrt(1+r[5]-r[0]-r[10]);q=[(r[4]+r[1])/s,s/4,(r[9]+r[6])/s,(r[8]-r[2])/s];}
  else{const s=2*Math.sqrt(1+r[10]-r[0]-r[5]);q=[(r[8]+r[2])/s,(r[9]+r[6])/s,s/4,(r[1]-r[4])/s];}
  const stretch=[];
  for(const c of [0,4,8])for(const axis of [x,y,z])stretch.push(axis[0]*m[c]+axis[1]*m[c+1]+axis[2]*m[c+2]);
  return {q,stretch};
}
class LoginMatrixSampler {
  constructor(motion,stride,tracks){
    this.motion=motion;this.stride=stride;this.tracks=tracks;this.cache=new Map();this.output=new Float32Array(stride);
  }
  parts(frame){
    if(!this.cache.has(frame))this.cache.set(frame,this.tracks.map(({offset})=>loginAffineParts(this.motion.subarray(frame*this.stride+offset,frame*this.stride+offset+16))));
    return this.cache.get(frame);
  }
  sample(frame,next,mix){
    const {motion:m,stride,output:out}=this,a=frame*stride,b=next*stride;
    if(!mix||frame===next)return m.subarray(a,a+stride);
    const left=this.parts(frame),right=this.parts(next);
    for(const key of this.cache.keys())if(key!==frame&&key!==next)this.cache.delete(key);
    out.set(m.subarray(a,a+stride));
    this.tracks.forEach(({offset:o,visible},i)=>{
      if(visible!==undefined&&(!m[a+visible]||!m[b+visible]))return;
      let equal=true;for(let k=0;k<16;k++)if(m[a+o+k]!==m[b+o+k]){equal=false;break;}
      if(equal)return;
      if(!left[i]||!right[i]){for(let k=0;k<16;k++)out[o+k]=m[a+o+k]+(m[b+o+k]-m[a+o+k])*mix;return;}
      const q=loginMixQuaternion(left[i].q,right[i].q,mix),r=composeTRS([0,0,0],q,[1,1,1]);
      for(let c=0;c<3;c++)for(let row=0;row<3;row++){
        let value=0;
        for(let k=0;k<3;k++){const at=c*3+k,s=left[i].stretch[at]+(right[i].stretch[at]-left[i].stretch[at])*mix;value+=r[k*4+row]*s;}
        out[o+c*4+row]=value;
      }
      for(let k=12;k<15;k++)out[o+k]=m[a+o+k]+(m[b+o+k]-m[a+o+k])*mix;
    });
    return out;
  }
}

// Join only the audited idle tail. Click frames and the one-time opening stay untouched.
function loginLoopTail(loop, visit) {
  if (!loop?.blend) return;
  const {start,end,blend}=loop;
  for(let i=0;i<blend;i++){
    const t=i/(blend-1), weight=t*t*(3-2*t);
    visit(end-blend+i,start-blend+i,weight);
  }
}
function loginMixQuaternion(a,b,t) {
  let dot=a.reduce((n,v,i)=>n+v*b[i],0), sign=dot<0?-1:1;
  dot=Math.min(1,Math.abs(dot));
  const angle=Math.acos(dot), sine=Math.sin(angle);
  const x=sine>.001?Math.sin((1-t)*angle)/sine:1-t;
  const y=(sine>.001?Math.sin(t*angle)/sine:t)*sign;
  const q=a.map((v,i)=>v*x+b[i]*y), length=Math.hypot(...q)||1;
  return q.map(v=>v/length);
}
function loginMixMatrix(a,b,t) {
  const parts=m=>{
    const s=[0,4,8].map(c=>Math.hypot(m[c],m[c+1],m[c+2]));
    const det=m[0]*(m[5]*m[10]-m[6]*m[9])-m[4]*(m[1]*m[10]-m[2]*m[9])+m[8]*(m[1]*m[6]-m[2]*m[5]);
    if(det<0)s[0]*=-1;
    const r=Array.from(m,(v,i)=>i%4<3 && i<12?v/(s[i>>2]||1):v);
    let q,trace=r[0]+r[5]+r[10];
    if(trace>0){const n=2*Math.sqrt(trace+1);q=[(r[6]-r[9])/n,(r[8]-r[2])/n,(r[1]-r[4])/n,n/4];}
    else if(r[0]>r[5] && r[0]>r[10]){const n=2*Math.sqrt(1+r[0]-r[5]-r[10]);q=[n/4,(r[4]+r[1])/n,(r[8]+r[2])/n,(r[6]-r[9])/n];}
    else if(r[5]>r[10]){const n=2*Math.sqrt(1+r[5]-r[0]-r[10]);q=[(r[4]+r[1])/n,n/4,(r[9]+r[6])/n,(r[8]-r[2])/n];}
    else{const n=2*Math.sqrt(1+r[10]-r[0]-r[5]);q=[(r[8]+r[2])/n,(r[9]+r[6])/n,n/4,(r[1]-r[4])/n];}
    return {p:Array.from(m.slice(12,15)),s,q};
  };
  if(t===0)return a;
  if(t===1)return b;
  const x=parts(a),y=parts(b),mix=(v,w)=>v.map((n,i)=>n+(w[i]-n)*t);
  return composeTRS(mix(x.p,y.p),loginMixQuaternion(x.q,y.q,t),mix(x.s,y.s));
}
function loginBlendStage(motion,stride,loop) {
  loginLoopTail(loop,(a,b,t)=>{
    a*=stride;b*=stride;
    motion.set(loginMixMatrix(motion.slice(a,a+16),motion.subarray(b,b+16),t),a);
    for(let j=16;j<stride;j+=10){
      const q=loginMixQuaternion(Array.from(motion.subarray(a+j+3,a+j+7)),Array.from(motion.subarray(b+j+3,b+j+7)),t);
      for(let k=0;k<10;k++)motion[a+j+k]+=(motion[b+j+k]-motion[a+j+k])*t;
      motion.set(q,a+j+3);
    }
  });
}
function loginBlendCast(motion,scene,loop) {
  loginLoopTail(loop,(a,b,t)=>{
    for(const o of scene.objects){
      if(o.track<0)continue;
      const x=a*scene.stride+o.track,y=b*scene.stride+o.track;
      // Visibility is discrete; hidden attachment tracks must not deform a visible mesh.
      if(!motion[x] || !motion[y])continue;
      for(let i=0;i<Math.max(1,o.bones);i++){
        const u=x+1+i*16,v=y+1+i*16;
        motion.set(loginMixMatrix(motion.slice(u,u+16),motion.subarray(v,v+16),t),u);
      }
    }
  });
}
function loginBlendPose(bytes,stride,loop) {
  const values=new DataView(bytes);
  loginLoopTail(loop,(a,b,t)=>{
    a*=stride;b*=stride;
    const bounds=offset=>Array.from({length:6},(_,i)=>values.getFloat32(offset+i*4,true));
    const x=bounds(a),y=bounds(b),center=x.slice(0,3).map((v,i)=>v+(y[i]-v)*t);
    // Interpolate decoded positions, not the independently quantized coordinates.
    const extent=x.slice(3).map((v,i)=>Math.abs(v)*(1-t)+Math.abs(y[i+3])*t);
    for(let j=24;j<stride;j+=2){
      const axis=((j-24)/2)%3;
      const u=x[axis]+values.getInt16(a+j,true)*x[axis+3]/32767;
      const v=y[axis]+values.getInt16(b+j,true)*y[axis+3]/32767;
      const q=extent[axis]?(u+(v-u)*t-center[axis])*32767/extent[axis]:0;
      values.setInt16(a+j,Math.round(Math.max(-32767,Math.min(32767,q))),true);
    }
    [...center,...extent].forEach((v,i)=>values.setFloat32(a+i*4,v,true));
  });
}

class SceneStage {
  constructor(renderer) {
    this.r = renderer;
    // Bones whose position comes from the scene's motion; the rest keep the look's own lengths.
    this.clipPositions = new Set(['RootBone', 'RootBone/Bip001']);
    // Default: the wardrobe's own key light with the scene's grade (closest by eye to the cast; Unity
    // cannot render the seasonal Merlin in this scene yet, so there is no exact reference).
    this.options = { light: 'wardrobe', grade: 'scene', shadow: true, shadowAlpha: .42, shadowLight: 'sun', ambient: null, intensity: null };
  }
  // `body`: the outfit's body; the timeline has separate player motion for each.
  async load(base, body = 'female', packed = false, idleLoop = null, assets = null, encodings = null) {
    this.base = base;
    const suffix = body === 'male' ? '-male' : '';
    const motionName='motion' + suffix + (packed ? '.bin.gz' : '.bin');
    const [stage, motion] = await Promise.all([
      fetch(loginAssetURL(base,assets,'stage' + suffix + '.json')).then(r => { if (!r.ok) throw new Error('stage' + suffix + '.json ' + r.status); return r.json(); }),
      stageBytes(loginAssetURL(base,assets,motionName))]);
    this.stage = stage; this.stride = 16 + stage.tracks * 10;
    this.motion = new Float32Array(loginDecodeFrames(motion,this.stride*4,encodings?.[motionName]));
    stage.castLight = palaceCharacterLight(stage);
    this.outfitTint=new Array(stage.frames).fill([1,1,1,0]);
    const keys=stage.outfitTint?.keys||[];
    keys.forEach((k,i)=>this.outfitTint.fill(k.overridden?[...loginTrackTint(k.color,stage.castLight),1]:[1,1,1,0],
      k.frame,keys[i+1]?.frame??stage.frames));
    if (this.motion.length !== this.stride * stage.frames) throw new Error('motion.bin does not match stage.json');
    loginBlendStage(this.motion,this.stride,idleLoop);
    this.rootSampler=new LoginMatrixSampler(this.motion,this.stride,[{offset:0}]);
    this.bones = new Map(stage.bones.map(b => [b.path, b]));
    this.bindings = new Map();
    return stage;
  }
  // Use the scene's camera, light and grade on this renderer.
  attach() {
    const r = this.r, cam = this.stage.camera;
    const view = new Float32Array(cam.worldToCamera), proj = new Float32Array(cam.projection);
    this.original ||= { camera: r.camera, post: r.post, sceneUniforms: r.sceneUniforms, beforeLit: r.beforeLit };
    r.camera = () => ({ view, proj, width: this.size?.width ?? cam.width, height: this.size?.height ?? cam.height, far: cam.far });
    r.post = (w, h, premultiplied) => this.options.grade === 'scene' ? this.post(w, h, premultiplied) : this.original.post.call(r, w, h, premultiplied);
    r.beforeLit = (camera, list) => { if (this.options.shadow) this.drawShadow(camera, list); };
    this.applyLight();
  }
  // The size Merlin is drawn at (the projection is 16:9 at any size). The renderer makes its targets
  // once, at the first frame's size, so a new size releases them and the next frame makes new ones.
  setSize(width, height) {
    width = Math.max(16, Math.round(width)); height = Math.max(9, Math.round(height));
    if (this.size?.width === width && this.size?.height === height) return false;
    const r = this.r, gl = r.gl, drop = t => { if (t) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); } };
    const dropBuffers = fb => { gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      for (const a of [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]) if (gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, a, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE) === gl.RENDERBUFFER)
        gl.deleteRenderbuffer(gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, a, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME));
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); };
    if (r.msaa) { dropBuffers(r.msaa); gl.deleteFramebuffer(r.msaa); r.msaa = null; }
    if (r.depthTarget) { dropBuffers(r.depthTarget.fb); drop(r.depthTarget); r.depthTarget = null; }
    drop(r.lit); drop(r.graded); r.lit = r.graded = null;
    for (const pool of ['pool', 'scenePool']) { for (const t of Object.values(r[pool] || {})) drop(t); r[pool] = {}; }
    this.size = { width, height };
    return true;
  }
  applyLight() {
    const L = this.stage.light, o = this.options;
    if (o.light !== 'scene') { this.r.sceneUniforms = null; return; }
    const u = {
      _ProbeLightDirection: [...L.actorDirection, 0],
      _ProbeZoneColor: [...L.color, 1],
      _ProbeZoneIntensity: o.intensity ?? L.intensity,
    };
    if (o.ambient) u._ProbeAmbientColor = o.ambient;
    if (this.stage.castLight) {
      u._LoginFillAmbient = this.stage.castLight.ambient;
      u._LoginFillDirection = this.stage.castLight.direction;
    }
    this.r.sceneUniforms = u;
  }
  frameAt(seconds) {
    const s = this.stage; return ((Math.floor(seconds * s.fps + 1e-3) % s.frames) + s.frames) % s.frames;
  }
  root(frame) { const o = frame * this.stride; return this.motion.subarray(o, o + 16); }
  // Pose the selected look at a frame: the scene's bone rotations (and root motion) on the look's
  // own skeleton; bones the scene does not animate keep the look's Standing values.
  setFrame(frame,next=frame,mix=0) {
    if(this.r.sceneUniforms)this.r.sceneUniforms._LoginLookTint=this.outfitTint[frame];
    const r = this.r, st = r.skeletonState; if (!st || !r.active) return;
    if (this.ownerFor !== st) {
      this.ownerFor = st; this.owner = new Map();
      for (const table of st.tables) for (const b of table) if (!this.owner.has(b.path)) this.owner.set(b.path, b);
    }
    const m = this.motion, o = frame * this.stride, n = next * this.stride;
    const interpolate=mix>0 && frame!==next && this.stage.visible?.[next]!==0;
    const root = this.rootSampler.sample(frame,next,interpolate?mix:0).subarray(0,16), world = new Map(), owner = this.owner;
    const rotation = bone => {
      const value=bone.track!==undefined?m.subarray(o+16+bone.track*10,o+26+bone.track*10):bone.value;
      const q=Array.from(value.slice(3,7));
      return interpolate && bone.track!==undefined?loginMixQuaternion(q,Array.from(m.subarray(n+19+bone.track*10,n+23+bone.track*10)),mix):q;
    };
    const compute = path => {
      if (world.has(path)) return world.get(path);
      const b = owner.get(path); if (!b) return null;
      const k = st.poseIndex * 10, v = b.poses;
      let p = v ? v.slice(k, k + 3) : b.p, q = v ? v.slice(k + 3, k + 7) : b.r;
      if(!this.bindings.has(path))this.bindings.set(path,this.stage.retargetLegacyArms?loginStageBone(this.bones,path):this.bones.has(path)?{bone:this.bones.get(path)}:null);
      const binding=this.bindings.get(path);
      const s = v ? v.slice(k + 7, k + 10) : b.s, scene = binding?.bone;
      if (scene) {
        const value = scene.track !== undefined ? m.subarray(o + 16 + scene.track * 10, o + 26 + scene.track * 10) : scene.value;
        q = value.slice(3, 7); if (this.clipPositions.has(path)) p = value.slice(0, 3);
        if(interpolate && scene.track!==undefined){
          const other=m.subarray(n+16+scene.track*10,n+26+scene.track*10);
          q=loginMixQuaternion(Array.from(q),Array.from(other.subarray(3,7)),mix);
          if(this.clipPositions.has(path))p=p.map((v,i)=>v+(other[i]-v)*mix);
        }
        if(binding.neck){
          const neck=rotation(binding.neck);
          q=loginMultiplyQuaternion(binding.inverse?[-neck[0],-neck[1],-neck[2],neck[3]]:neck,q);
        }
      }
      let local = composeTRS(p, q, s);
      if (st.adjustments?.has(path)) local = mat4.mul(local, st.adjustments.get(path));   // hair kept off collars
      const parent = b.parent ? compute(b.parent) : root; if (!parent) return null;
      const result = mat4.mul(parent, local); world.set(path, result); return result;
    };
    const gl = r.gl;
    for (const a of r.active) {
      const part = a.part; if (!part) continue;
      const object = compute(part.path); if (!object) continue;   // not this look's skeleton (mid-change)
      const inv = mat4.invert(object), skin = a.sceneSkin ||= new Float32Array(a.boneCount * 16);
      if (part.skinned) part.bones.forEach((path, i) => {
        const bind = a.meshInfo.bindposes.subarray ? a.meshInfo.bindposes.subarray(i * 16, i * 16 + 16) : a.meshInfo.bindposes.slice(i * 16, i * 16 + 16);
        const bone = path ? compute(path) : null;
        skin.set(bone ? mat4.mul(inv, mat4.mul(bone, bind)) : bind, i * 16);
      });
      else skin.set(mat4.mul(inv, object));
      gl.bindTexture(gl.TEXTURE_2D, a.boneTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, a.boneCount * 4, 1, gl.RGBA, gl.FLOAT, skin);
      a.object = object;
    }
    this.frame = frame; this.rootNow = root;
  }
  // Opaque parts flattened onto the ground plane (y of the slot's root) along the scene's light.
  drawShadow(camera, list, receiver = null, direction = null) {
    const r = this.r, gl = r.gl, L = this.stage.light, root = this.rootNow; if (!root) return;
    const l = direction || (this.options.shadowLight === 'actor' ? L.actorDirection : L.sunDirection);
    if (l[1] <= .05) return;
    const plane = receiver || [0, 1, 0, -root[13]], dot = plane[1] * l[1] + plane[0] * l[0] + plane[2] * l[2], light = [l[0], l[1], l[2], 0];
    if(dot<=.05)return;
    const flatten = new Float32Array(16);
    for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) flatten[col * 4 + row] = (row === col ? dot : 0) - light[row] * plane[col];
    const view = mat4.mul(camera.view, flatten);
    // `shadowShader` ({name, fs, bind(program)}) replaces the flat colour; the login scenes use the cast's footprint.
    const custom = this.shadowShader, p = custom ? r.program(custom.name, SKIN_VS, custom.fs) : r.program('scene-shadow', SKIN_VS, SCENE_SHADOW_FS); gl.useProgram(p.p);
    gl.uniformMatrix4fv(p.uniforms.uView.loc, false, view); gl.uniformMatrix4fv(p.uniforms.uProj.loc, false, camera.proj);
    if (custom) custom.bind(p); else gl.uniform4f(p.uniforms.uShadowColor.loc, 0, 0, 0, this.options.shadowAlpha);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(!custom); gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (receiver) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2); }
    this.drawShadowMeshes(p,list);
    gl.depthMask(true); gl.disable(gl.BLEND); gl.depthFunc(gl.LEQUAL);
    if (receiver) gl.disable(gl.POLYGON_OFFSET_FILL);
    else gl.clear(gl.DEPTH_BUFFER_BIT);
  }
  // Sun-space depth for uneven terrain. The wardrobe look uses the same pose and fitted meshes as its color pass.
  terrainShadow(list) {
    if (!this.rootNow || !list.length) return null;
    const gl=this.r.gl, root=this.rootNow, size=512, sun=this.stage.light.sunDirection;
    const horizontal=Math.hypot(sun[0],sun[2]);
    const x=horizontal ? [sun[2]/horizontal,0,-sun[0]/horizontal] : [1,0,0];
    const y=[sun[1]*x[2],sun[2]*x[0]-sun[0]*x[2],-sun[1]*x[0]];
    const scale=Math.max(.2,Math.hypot(root[0],root[1],root[2]));
    const center=[root[12],root[13]+scale,root[14]];
    const matrix=new Float32Array(16);
    for (const [row,axis,extent] of [[0,x,3*scale],[1,y,3*scale],[2,sun,-24*scale]]) {
      for(let i=0;i<3;i++)matrix[4*i+row]=axis[i]/extent;
      matrix[12+row]=-(center[0]*axis[0]+center[1]*axis[1]+center[2]*axis[2])/extent;
    }
    matrix[15]=1;
    const previous=gl.getParameter(gl.FRAMEBUFFER_BINDING), viewport=gl.getParameter(gl.VIEWPORT);
    if(!this.sunDepth){
      const texture=gl.createTexture(), fbo=gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT24,size,size);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,texture,0);
      gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);
      this.sunDepth={texture,fbo};
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.sunDepth.fbo);gl.viewport(0,0,size,size);
    gl.depthMask(true);gl.clearDepth(1);gl.clear(gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);
    const p=this.r.program('scene-shadow',SKIN_VS,SCENE_SHADOW_FS);
    gl.useProgram(p.p);gl.uniformMatrix4fv(p.uniforms.uView.loc,false,matrix);
    gl.uniformMatrix4fv(p.uniforms.uProj.loc,false,mat4.trs([0,0,0],[0,0,0,1]));
    this.drawShadowMeshes(p,list);
    gl.bindFramebuffer(gl.FRAMEBUFFER,previous);gl.viewport(...viewport);gl.depthFunc(gl.LEQUAL);
    return {texture:this.sunDepth.texture,matrix};
  }
  drawShadowMeshes(p,list) {
    const gl=this.r.gl, seen=new Map();
    for (const d of list) {
      if (d.material.renderType !== 'Opaque') continue;
      if (!seen.has(d.part)) seen.set(d.part, new Set());
      if (seen.get(d.part).has(d.sub.indexOffset)) continue;
      seen.get(d.part).add(d.sub.indexOffset);
      gl.uniformMatrix4fv(p.uniforms.uObject.loc, false, d.part.object);
      if (p.uniforms._AFKFigureEnabled) gl.uniform1f(p.uniforms._AFKFigureEnabled.loc, d.material.values._AFKFigureEnabled || 0);
      if (p.uniforms._StrongFactor) gl.uniform1f(p.uniforms._StrongFactor.loc, d.material.values._StrongFactor || 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, d.part.boneTex); gl.uniform1i(p.uniforms.uBones.loc, 0);
      gl.bindVertexArray(d.part.gpu.vao); gl.drawElements(gl.TRIANGLES, d.sub.indexCount, gl.UNSIGNED_INT, d.sub.indexOffset * 4);
    }
  }
  // The scene's bloom and grade (LoginDaylightPost.Apply) in place of the capture's.
  post(width, height, premultiplied) {
    const r = this.r, gl = r.gl, P = this.stage.post || {}, B = P.bloom || { intensity: 0, threshold: 1, scatter: .7, clamp: 65472, skipIterations: 0 };
    let w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
    const count = Math.min(16, Math.max(1, Math.floor(Math.log2(Math.max(w, h))) - 2 - (B.skipIterations || 0)));
    const cutoff = B.threshold <= .04045 ? B.threshold / 12.92 : Math.pow((B.threshold + .055) / 1.055, 2.4);
    const params = [.05 + .9 * B.scatter, B.clamp, cutoff, cutoff * .5];
    r.scenePool ||= {}; const rt = (key, ww, hh) => r.scenePool[key] ||= r.target(ww, hh);
    const pass = (key, src, dst, extra) => { const p = r.program('bloom-' + key, QUAD_VS, BLOOM_FS[key]); gl.useProgram(p.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, dst.width, dst.height);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex); gl.uniform1i(p.uniforms._MainTex.loc, 0);
      if (p.uniforms._MainTex_TexelSize) gl.uniform4f(p.uniforms._MainTex_TexelSize.loc, 1 / src.width, 1 / src.height, src.width, src.height);
      if (p.uniforms._BloomParams) gl.uniform4fv(p.uniforms._BloomParams.loc, params); if (extra) extra(p); gl.drawArrays(gl.TRIANGLES, 0, 3); };
    const down = [rt('d0', w, h)]; pass('prefilter', r.lit, down[0]);
    for (let i = 1; i < count; i++) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); const hz = rt('h' + i, w, h); down[i] = rt('d' + i, w, h); pass('horizontal', down[i - 1], hz); pass('vertical', hz, down[i]); }
    let low = down[count - 1];
    for (let i = count - 2; i >= 0; i--) { const up = rt('u' + i, down[i].width, down[i].height), l = low;
      pass('upsample', down[i], up, p => { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, l.tex); gl.uniform1i(p.uniforms._LowMip.loc, 1); }); low = up; }
    r.graded ||= r.target(width, height, gl.RGBA8);
    const g = r.program('scene-grade', QUAD_VS, SCENE_GRADE_FS); gl.useProgram(g.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.graded.fb); gl.viewport(0, 0, width, height);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, r.lit.tex); gl.uniform1i(g.uniforms._MainTex.loc, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, low.tex); gl.uniform1i(g.uniforms._BloomTex.loc, 1);
    const set1 = (n, v) => g.uniforms[n] && gl.uniform1f(g.uniforms[n].loc, v), set4 = (n, v) => g.uniforms[n] && gl.uniform4fv(g.uniforms[n].loc, v);
    const V = P.vignette || { center: [.5, .5], intensity: 0, smoothness: .2, rounded: false, color: [0, 0, 0] };
    set1('_BloomIntensity', B.intensity); set1('_Saturation', P.saturation ?? 1); set1('_Neutral', P.neutral ? 1 : 0);
    set1('_Exposure', P.exposure ?? 1); set1('_Contrast', P.contrast ?? 1); set1('_Unpremultiply', premultiplied ? 1 : 0);
    set1('_VignetteAspect', V.rounded ? width / height : 1);
    set4('_Filter', [...(P.filter || [1, 1, 1]), 1]); set4('_Vignette', [V.center[0], V.center[1], V.intensity * 3, V.smoothness * 5]);
    set4('_VignetteColor', [...V.color, 1]); set4('_TonalRanges', P.tonalRanges || [0, 0, 0, 0]);
    set4('_Shadows', [...(P.shadows || [1, 1, 1]), 1]); set4('_Midtones', [...(P.midtones || [1, 1, 1]), 1]); set4('_Highlights', [...(P.highlights || [1, 1, 1]), 1]);
    const recovered=r.sceneUniforms!=null && this.fullGrade;
    gl.uniform3fv(g.uniforms.lift.loc,recovered && P.lift || [0,0,0]);
    gl.uniform3fv(g.uniforms.invGamma.loc,recovered && P.inverseGamma || [1,1,1]);
    gl.uniform3fv(g.uniforms.gain.loc,recovered && P.gain || [1,1,1]);
    gl.uniform2f(g.uniforms.lookupSettings.loc,P.lookupSize||0,this.lookup && recovered?P.lookupWeight:0);
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,this.lookup||null);gl.uniform1i(g.uniforms.gradeLookup.loc,2);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
window.SceneStage = SceneStage;
