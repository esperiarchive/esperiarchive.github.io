/* Recovered login environments and cast share the wardrobe's lit framebuffer and depth buffer. */
'use strict';
function loginShadowDirection(stage){
  if(stage.shadow?.terrace)return [.72,1,.32];
  const {sunDirection:sun,actorDirection:actor,actor:rig}=stage.light;
  if(!rig || !actor)return sun;
  const flat=Math.hypot(actor[0],actor[2]);
  if(flat<.0001)return sun;
  const scale=Math.hypot(sun[0],sun[2])/flat;
  return [actor[0]*scale,sun[1],actor[2]*scale];
}
const PALACE_VS = COMMON + `
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 uv;
layout(location=3) in uvec4 joints;
layout(location=4) in vec4 weights;
layout(location=5) in vec3 nextPosition;
uniform mat4 vp, model, shadow, wardrobeLightVP;
uniform sampler2D bones;
uniform bool skinned, shadowPass;
uniform vec3 positionCenter, positionScale;
uniform vec3 nextPositionCenter, nextPositionScale;
uniform float poseMix;
out vec2 texcoord;
out vec3 nrm, wardrobeShadowCoord, worldPosition;
mat4 joint(uint i) {
  int x = 4*int(i);
  return mat4(texelFetch(bones,ivec2(x,0),0), texelFetch(bones,ivec2(x+1,0),0),
              texelFetch(bones,ivec2(x+2,0),0), texelFetch(bones,ivec2(x+3,0),0));
}
void main() {
  mat4 world=model;
  if(skinned) world=(weights.x*joint(joints.x)+weights.y*joint(joints.y)+weights.z*joint(joints.z)+weights.w*joint(joints.w))/max(dot(weights,vec4(1)),.001);
  vec3 local=positionCenter+position*positionScale;
  if(poseMix>0.)local=mix(local,nextPositionCenter+nextPosition*nextPositionScale,poseMix);
  vec4 p=world*vec4(local,1); gl_Position=vp*(shadowPass?shadow*p:p);
  texcoord=uv; nrm=mat3(world)*normal;
  wardrobeShadowCoord=(wardrobeLightVP*p).xyz*.5+.5;
  worldPosition=p.xyz;
}`;
// A cast-shadow footprint (LoginForwardPipeline.DrawCastFootprints). Unity sets its tint with SetGlobalColor, which
// a linear-space project converts from gamma, and draws the haze and other blended layers over it afterwards.
// Those layers are in the additive bake here, so they are added back on top of the tint.
const LOGIN_FOOTPRINT = `
vec4 LoginFootprint(vec4 tint, sampler2D haze, vec2 screen){
  vec4 h=texture(haze,screen);
  return vec4(ToSrgb(FromSrgb(tint.rgb)+h.rgb*h.a*32.),tint.a);
}`;
// Merlin's footprint, drawn with the wardrobe's skinned vertex shader.
const LOGIN_FOOTPRINT_FS = COMMON + LOGIN_FOOTPRINT + `
uniform vec4 castTint; uniform sampler2D haze; uniform vec2 size; out vec4 o;
void main(){o=LoginFootprint(castTint,haze,gl_FragCoord.xy/size);}`;
const PALACE_FS = COMMON + LOGIN_LAMPS + LOGIN_PROBE + LOGIN_FOOTPRINT + `
in vec2 texcoord; in vec3 nrm, wardrobeShadowCoord;
in vec3 worldPosition;
uniform highp sampler2D wardrobeDepth;
uniform bool receiveWardrobeShadow;
uniform sampler2D diffuse, lighting, ambientLight, surfaceLight;
uniform sampler2D emissionMask, frontEffect;
uniform vec3 emissionColor;
uniform bool frontLit;
uniform vec4 tint, st, castTint;
uniform vec3 sun,actorKey,actorFill;
uniform vec2 size;
uniform float cutoff, elapsed;
uniform int kind;
uniform bool shadowPass,translucent,calibrated;
uniform bool animatedHighlights;
out vec4 frag;
void main() {
  vec2 uv=texcoord*st.xy+st.zw;
  vec4 albedo=texture(diffuse,uv);
  if(albedo.a < cutoff) discard;
  if(shadowPass){frag=LoginFootprint(castTint,ambientLight,gl_FragCoord.xy/size);return;}
  vec3 color=FromSrgb(albedo.rgb)*tint.rgb;
  if(kind==1) {
    vec3 normal=normalize(nrm);
    float key=dot(normal,sun);
    vec3 albedoColor=color;
    color*=mix(actorFill,actorKey,smoothstep(-.25,.64,key));
    color+=albedoColor*LoginLampLight(worldPosition,normal);
    color+=albedoColor*LoginProbe(normal,vec3(0));
    color+=texture(emissionMask,uv).r*emissionColor;
    color*=LoginCornerFactor(gl_FragCoord.xy/size);
    if(frontLit){
      vec2 screen=gl_FragCoord.xy/size;
      vec3 change=texture(frontEffect,screen).rgb;
      vec4 ground=texture(surfaceLight,screen);
      vec3 reference=ToSrgb(ground.rgb*ground.a*32.);
      if(animatedHighlights)change-=max(reference-1.,vec3(0));
      vec3 fire=reference+change;
      float opacity=smoothstep(.025,.32,max(change.r,max(change.g,change.b)));
      color=mix(color,FromSrgb(fire),opacity);
    }
  } else {
    vec2 uvLight=gl_FragCoord.xy/size;
    vec4 gain=texture(lighting,uvLight), base=texture(ambientLight,uvLight);
    color=(base.rgb*base.a+gain.rgb*gain.a*color)*32.;
    if(calibrated){
      vec4 reference=texture(surfaceLight,uvLight);
      vec3 authored=reference.rgb*reference.a*32.;
      // Preserve texture detail where the material pass agrees with Unity. Recover its fog and layered materials elsewhere.
      vec3 error=abs(ToSrgb(color)-ToSrgb(authored));
      color=mix(color,authored,smoothstep(.025,.10,max(error.r,max(error.g,error.b))));
    }
    if(kind==2){
      // Scrolling star layer on the rift, using the original tile panner.
      vec3 drift=texture(diffuse,uv-.005*elapsed).rgb-albedo.rgb;
      color*=1.+clamp(dot(drift,vec3(.3,.45,.25))*.8,-.18,.24);
    }
  }
  if(receiveWardrobeShadow && all(greaterThan(wardrobeShadowCoord,vec3(0))) && all(lessThan(wardrobeShadowCoord,vec3(1)))){
    vec2 texels=wardrobeShadowCoord.xy*vec2(textureSize(wardrobeDepth,0))-.5;
    ivec2 base=ivec2(floor(texels)), limit=textureSize(wardrobeDepth,0)-1;
    vec2 fraction=fract(texels);
    float shadow=0.;
    for(int y=0;y<2;y++)for(int x=0;x<2;x++){
      vec2 weight=mix(1.-fraction,fraction,vec2(x,y));
      float depth=texelFetch(wardrobeDepth,clamp(base+ivec2(x,y),ivec2(0),limit),0).r;
      shadow+=weight.x*weight.y*step(depth+.0008,wardrobeShadowCoord.z);
    }
    color*=mix(vec3(1.),vec3(.43,.47,.54),shadow);
  }
  if(animatedHighlights && kind!=1)color=min(color,vec3(1.));
  frag=vec4(ToSrgb(color),translucent?albedo.a*tint.a:1.);
}`;
const PALACE_SKY_VS = COMMON + `
out vec2 screen;
void main(){screen=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;gl_Position=vec4(screen,1,1);}`;
const PALACE_SKY_FS = COMMON + `
in vec2 screen; uniform mat4 invVP; uniform vec3 eye; uniform float elapsed;
uniform highp sampler2DArray faces; out vec4 frag;
void main(){
  vec4 point=invVP*vec4(screen,.5,1.);
  vec3 d=normalize(point.xyz/point.w-eye);
  // Day sky wind, fitted to the palace recording. Keep the distant horizon fixed.
  float wind=elapsed*.0048, band=smoothstep(-.02,.21,d.y);
  float angle=wind*band;
  d.xz=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*d.xz;
  d.y+=band*.17*sin(wind);
  vec3 a=abs(d); vec2 uv; float face;
  if(a.x>=a.y && a.x>=a.z){face=d.x>0.?0.:1.;uv=vec2(d.x>0.?-d.z:d.z,d.y)/a.x;}
  else if(a.y>=a.z){face=d.y>0.?2.:3.;uv=vec2(d.x,d.y>0.?-d.z:d.z)/a.y;}
  else {face=d.z>0.?4.:5.;uv=vec2(d.z>0.?d.x:-d.x,d.y)/a.z;}
  frag=vec4(texture(faces,vec3(.5+.5*uv,face)).rgb,1);
}`;

const PALACE_EMOTE_VS = COMMON + `
layout(location=0) in vec3 point; layout(location=1) in vec2 uv; layout(location=2) in vec4 tint;
uniform mat4 mvp; out vec2 coord; out vec4 vertexTint;
void main(){coord=uv;vertexTint=tint;gl_Position=mvp*vec4(point,1);}`;
const PALACE_EMOTE_FS = COMMON + `
in vec2 coord;in vec4 vertexTint;uniform sampler2D sprite;uniform vec4 color;out vec4 frag;
void main(){vec4 s=texture(sprite,coord);frag=vec4(ToSrgb(FromSrgb(s.rgb)*color.rgb*vertexTint.rgb),s.a*color.a*vertexTint.a);}`;

class PalaceWorld {
  constructor(renderer) { this.r=renderer; this.gl=renderer.gl; }
  assetUrl(name) { return loginAssetURL(this.base,this.scene?.assets,name); }
  uploadTexture(image,sampler,surface=false) {
    const gl=this.gl, texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    if(image) gl.texImage2D(gl.TEXTURE_2D,0,sampler?.srgb?gl.SRGB8_ALPHA8:gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));
    gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    // Floors and walls seen at a slant keep their detail instead of blurring to a low mip.
    if(this.anisotropy===undefined){
      const ext=gl.getExtension('EXT_texture_filter_anisotropic');
      this.anisotropy=ext?[ext.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(16,gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT))]:null;
    }
    if(surface && this.anisotropy)gl.texParameterf(gl.TEXTURE_2D,this.anisotropy[0],this.anisotropy[1]);
    if(sampler){
      const wrap=mode=>mode==='Clamp'?gl.CLAMP_TO_EDGE:mode==='Mirror'?gl.MIRRORED_REPEAT:gl.REPEAT;
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,wrap(sampler.wrapU));
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,wrap(sampler.wrapV));
    }
    return texture;
  }
  // A texture's encoded bytes. Separate from decoding so downloads can run ahead of it.
  readFile(name) {
    return fetch(this.assetUrl(name)).then(response=>{
      if(!response.ok) throw Error(name+' ('+response.status+')');
      return response.blob();
    });
  }
  async readTexture(name,sampler,surface=false,file=null) {
    const image=await createImageBitmap(await (file||this.readFile(name)),{imageOrientation:'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none'});
    let resized;
    try {
      if(surface && this.compactSurfaces && Math.max(image.width,image.height)>1024){
        const scale=1024/Math.max(image.width,image.height);
        resized=await createImageBitmap(image,{resizeWidth:Math.max(1,Math.round(image.width*scale)),
          resizeHeight:Math.max(1,Math.round(image.height*scale)),resizeQuality:'high',premultiplyAlpha:'none',colorSpaceConversion:'none'});
      }
      return this.uploadTexture(resized||image,sampler,surface);
    } finally { resized?.close();image.close(); }
  }
  async loadHighResolutionLighting() {
    const diffuse=await this.readTexture('diffuse-4k-light.png');
    let additive;
    try {
      additive=await this.readTexture('additive-4k-light.png');
      const surface=this.scene.surfaceLighting?await this.readTexture('surface-4k-light.png'):null;
      this.highResolutionLighting={diffuse,additive,surface};
    } catch(e) { this.gl.deleteTexture(diffuse);if(additive)this.gl.deleteTexture(additive);throw e; }
  }
  async load(base, idleLoopFrames, idleBlendFrames = 0, manifest = 'palace-web.json', environmentLoop = null, onScene = null) {
    this.base=base;
    const read=async (file, method) => {
      const response=await fetch(this.assetUrl(file)); if(!response.ok) throw Error(file+' ('+response.status+')');
      return response[method]();
    };
    // Start a download now. It is awaited, and any error reported, where its result is used.
    const early=pending=>{pending.catch(()=>{});return pending;};
    const scene=await read(manifest,'json');
    this.scene=scene;
    const [start,end]=idleLoopFrames ?? scene.idleLoopFrames ?? [0,scene.click];
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>scene.click)
      throw Error('Invalid idle loop frames');
    if(!Number.isInteger(idleBlendFrames)||idleBlendFrames<0||(idleBlendFrames && (idleBlendFrames<2||idleBlendFrames>Math.min(start,end-start))))
      throw Error('Invalid idle blend frames');
    this.idleLoop={start,end,blend:idleBlendFrames};
    this.environmentLoop=environmentLoop;this.environmentElapsed=0;
    this.nextFrame=0;this.frameMix=0;
    // The rest needs only the manifest, so every file starts downloading now rather than one
    // after another. The player starts Merlin's files from here as well.
    onScene?.(scene);
    const geometry=early(Promise.all([stageBytes(this.assetUrl('meshes.bin.gz')),stageBytes(this.assetUrl('cast.bin.gz'))]));
    const actorLight=scene.actorLight?early(read(scene.actorLight,'json')):null;
    const effectTrack=scene.effects?early(read(scene.effects,'json')):null;
    const emoteTrack=scene.effects?Promise.resolve({sprites:[],frames:[]}):early(read('emotes.json','json'));
    const grassField=scene.grass?early(read(scene.grass,'json')):null;
    const poseModels=scene.poseModels?early(stageBytes(this.assetUrl(scene.poseModels))):null;
    // Two pose transfers/decompressions run alongside the texture queue. Keep decoded memory bounded.
    const poseSlots=[Promise.resolve(),Promise.resolve()], poseLoads=new Map();
    for(const [i,pose] of (scene.poses||[]).entries()){
      const pending=poseSlots[i%2].then(()=>stageBytes(this.assetUrl(pose.file)));
      pending.catch(()=>{}); // The ordered consumer below reports the original error.
      poseSlots[i%2]=pending;poseLoads.set(pose.file,pending);
    }
    this.textures=new Map([['',this.uploadTexture(null)]]);
    this.compactSurfaces=matchMedia('(pointer: coarse)').matches;
    const surfaces=new Set(scene.materials.flatMap(m=>[m.texture,m.emissionMask]).filter(Boolean));
    const texturesReady=early((async()=>{
      const emotes=await emoteTrack;
      const names=[...new Set(['diffuse-light.png','additive-light.png',scene.surfaceLighting?'surface-light.png':'',...surfaces,...emotes.sprites.map(s=>s.texture)].filter(Boolean))];
      // Downloads run up to eight files ahead. Decoding stays four at a time to bound memory, especially on phones.
      const files=[];let next=0;
      const request=()=>{while(files.length<Math.min(names.length,next+8))files.push(early(this.readFile(names[files.length])));};
      await Promise.all(Array.from({length:4},async()=>{
        while(next<names.length){
          const i=next++;request();
          this.textures.set(names[i],await this.readTexture(names[i],undefined,surfaces.has(names[i]),files[i]));
        }
      }));
    })());
    const [bytes, motion]=await geometry;
    this.motion=new Float32Array(loginDecodeFrames(motion,scene.stride*4,scene.animationEncoding?.['cast.bin.gz']));
    if(poseModels){
      const models=new Float32Array(await poseModels);
      if(models.length!==17*scene.poses.length*(scene.end+1))throw Error('Incomplete optimized renderer transforms');
      let offset=0;
      for(let frame=0;frame<=scene.end;frame++) for(const pose of scene.poses){
        this.motion.set(models.subarray(offset,offset+17),frame*scene.stride+pose.track);
        offset+=17;
      }
    }
    loginBlendCast(this.motion,scene,this.idleLoop);
    const tracks=new Map();
    for(const o of scene.objects)if(o.track>=0)for(let i=0;i<Math.max(1,o.bones);i++)
      tracks.set(o.track+1+i*16,{offset:o.track+1+i*16,visible:o.track});
    this.castSampler=new LoginMatrixSampler(this.motion,scene.stride,[...tracks.values()]);
    if(actorLight)this.actorLightData=await actorLight;
    const emotes=await emoteTrack;
    this.emotes=emotes;
    if(scene.effects){
      this.effects=new LoginSceneEffects(this,await effectTrack);
      // Fetch the opening's first effect pages while the textures are still downloading.
      for(const layer of [this.effects,this.effects.detail,this.effects.highlights])layer?.prefetch(0);
    }
    else if(emotes.frames.length!==scene.end+1)throw Error('Incomplete palace effect track');
    if(scene.grass)this.grass=await LoginTerrainGrass.load(this,scene.grass,await grassField);
    if(this.motion.length!==scene.stride*(scene.end+1)) throw Error('Incomplete cast animation');
    const gl=this.gl;
    // Merlin may be uploading at the same time. Never attach these buffers to another vertex array.
    gl.bindVertexArray(null);
    const vertex=gl.createBuffer(), index=gl.createBuffer();
    const vertexBytes = scene.meshes.reduce((size, m) => size + m.vertices * 40, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER,vertex); gl.bufferData(gl.ARRAY_BUFFER,vertexBytes,gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,bytes.byteLength-vertexBytes,gl.STATIC_DRAW);
    const meshVAO=(offset, poseBuffer)=>{
      const vao=gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,vertex);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);
      const attr=(i,n,type,normalize,at)=>{gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,n,type,normalize,40,offset+at);};
      attr(0,3,gl.FLOAT,false,0);attr(1,3,gl.SHORT,true,12);attr(2,2,gl.FLOAT,false,20);
      gl.enableVertexAttribArray(3);gl.vertexAttribIPointer(3,4,gl.UNSIGNED_SHORT,40,offset+28);
      attr(4,4,gl.UNSIGNED_BYTE,true,36);
      if(poseBuffer){
        gl.bindBuffer(gl.ARRAY_BUFFER,poseBuffer);
        gl.vertexAttribPointer(0,3,gl.SHORT,true,6,0);
      }
      return vao;
    };
    let vertexOffset=0,indexOffset=0;
    for(const mesh of scene.meshes) {
      mesh.vertexOffset=vertexOffset;mesh.vao=meshVAO(vertexOffset);
      const positions=new Uint8Array(bytes,mesh.offset,mesh.vertices*40);
      const indices=new Uint8Array(bytes,mesh.indexOffset,mesh.counts.reduce((n,c)=>n+c*4,0));
      gl.bufferSubData(gl.ARRAY_BUFFER,vertexOffset,positions);gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER,indexOffset,indices);
      mesh.offsets=mesh.counts.map(n=>{const offset=indexOffset;indexOffset+=n*4;return offset;});
      vertexOffset+=positions.byteLength;
    }
    for(const pose of scene.poses||[]){
      const o=scene.objects.find(obj=>obj.track===pose.track), mesh=scene.meshes[o.mesh];
      const bytes=await poseLoads.get(pose.file), stride=24+pose.vertices*6;
      if(mesh.vertices!==pose.vertices||bytes.byteLength!==stride*(scene.end+1))throw Error('Incomplete optimized skin: '+o.name);
      if(pose.delta){
        // Restore the quantized poses once so seeking and looping use the same absolute vertices.
        const words=new Uint16Array(bytes),step=stride/2;
        for(let i=step;i<words.length;i++)words[i]^=words[i-step];
      }
      loginBlendPose(bytes,stride,this.idleLoop);
      const buffers=[gl.createBuffer(),gl.createBuffer()],vao=meshVAO(mesh.vertexOffset,buffers[0]);
      for(const buffer of buffers){gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,pose.vertices*6,gl.DYNAMIC_DRAW);}
      gl.enableVertexAttribArray(5);gl.vertexAttribPointer(5,3,gl.SHORT,true,6,0);
      o.pose={vao,buffers,slots:[-1,-1],bytes,values:new DataView(bytes),stride,model:new Float32Array(16)};
      gl.bindVertexArray(null); // The next pose waits for its download; leave nothing bound meanwhile.
    }
    gl.bindVertexArray(null);
    const spriteVertices=[];
    for(const sprite of emotes.sprites){
      sprite.first=spriteVertices.length/9;
      for(const i of sprite.indices){
        spriteVertices.push(...sprite.xyz.slice(i*3,i*3+3),...sprite.uv.slice(i*2,i*2+2));
        for(let ch=0;ch<4;ch++)spriteVertices.push((sprite.rgba[i*4+ch]??255)/255);
      }
    }
    this.spriteVao=gl.createVertexArray();gl.bindVertexArray(this.spriteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(spriteVertices),gl.STATIC_DRAW);
    for(const [slot,width,offset] of [[0,3,0],[1,2,12],[2,4,20]]) {
      gl.enableVertexAttribArray(slot);gl.vertexAttribPointer(slot,width,gl.FLOAT,false,36,offset);
    }
    gl.bindVertexArray(null);
    await texturesReady;
    if(scene.skyMaterial){
      this.daySky=new PalaceDaySky();await this.daySky.load(this,scene.skyMaterial);
    }else if(scene.projectedBackground){
      this.backdropProgram=this.r.program('login-background',PALACE_SKY_VS,PROJECTED_SKY_FS);
    }else{
      const faces=await Promise.all(Array.from({length:6},async(_,i)=>{
        const image=new Image();image.crossOrigin='anonymous';image.src=this.assetUrl('sky'+i+'.jpg');await image.decode();return image;
      }));
      this.sky=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.sky);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,faces[0].width,faces[0].height,6);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
      faces.forEach((image,i)=>gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,i,image.width,image.height,1,gl.RGBA,gl.UNSIGNED_BYTE,image));
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY,p,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      this.skyProgram=this.r.program('palace-sky',PALACE_SKY_VS,PALACE_SKY_FS);
    }
    this.program=this.r.program('palace-world',PALACE_VS,PALACE_FS);
    this.emoteProgram=this.r.program('palace-emote',PALACE_EMOTE_VS,PALACE_EMOTE_FS);
    this.skin=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,this.skin);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,4*Math.max(1,...scene.objects.map(o=>o.bones)),1);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    this.statics=[];this.actors=[];
    for(const o of scene.objects){
      const mesh=scene.meshes[o.mesh];
      mesh.counts.forEach((n,i)=>{const m=scene.materials[o.materials[Math.min(i,o.materials.length-1)]];
        // The fog and shadow cards contribute to the lighting bake. The actors cast live shadows.
        if(!m||!n||(m.queue>=3000 && !(scene.effects && o.track>=0)))return;
        (o.track<0?this.statics:this.actors).push({o,mesh,m,i});
      });
    }
    this.statics.sort((a,b)=>a.m.queue-b.m.queue);
    this.forgeBreath=!!scene.effects && this.actors.some(({o})=>o.name==='pbsc_char_boss_protodragon_lod0');
  }
  loadActorLight(stage){
    const data=this.actorLightData;
    if(!data)return;
    this.actorLightData=null;
    const {castLight,scene}=stage;
    const city=scene==='sc_login_ep8_03' || scene==='sc_login_ep8_04';
    const lampScale=castLight?.lampScale ?? (scene==='sc_login_ep4_02' ? .25 : city ? .65 : 1);
    const frames=this.scene.end+1;
    const expand=(keys,decode)=>{
      const values=new Array(frames).fill(null);
      keys.forEach((k,i)=>values.fill(decode(k),k.frame,keys[i+1]?.frame??frames));
      return values;
    };
    for(const t of data.tints){
      const obj=this.scene.objects.find(o=>o.track===t.track);
      if(!obj)throw Error('Missing cast mesh for a login tint');
      obj.tints=expand(t.keys,k=>k.overridden?[...loginTrackTint(k.color,castLight),k.color.w]:null);
    }
    if(data.corners?.length)this.cornerFrames=expand(data.corners,k=>[k.value.x,k.value.y,k.value.z,k.value.w]);
    if(data.lamps.length)this.lampFrames=expand(data.lamps,k=>{
      const uniforms={_LoginLampCount:k.values.length/12, _LoginLampLimit:city ? 1.5 : 0};
      for(const [part,name] of ['Position','Color','Direction'].entries()){
        const packed=new Array(32).fill(0);
        for(let i=0;i<uniforms._LoginLampCount;i++)
          for(let j=0;j<4;j++) {
            const scale=name==='Color' && j<3 ? lampScale : 1;
            packed[4*i+j]=k.values[12*i+4*part+j]*scale;
          }
        uniforms['_LoginLamp'+name+'[0]']=packed;
      }
      return uniforms;
    });
  }
  // LoginForwardPipeline.DrawCastFootprints: one flat tint, the zone ambient times a fixed shadow colour at the
  // sun's shadow strength (BatchExportWebDetail). The stencil tints each pixel once, as the Unity pass does.
  castTint(stage){
    const cast=this.scene.castShadow;
    if(!cast)return [.075,.06,.12,.45];
    return stage.shadow?.terrace?cast.terrace:cast.plain;
  }
  // SceneStage.drawShadow's shader for Merlin: the cast's tint and haze, drawn after this frame's draw().
  footprint(stage){
    return {name:'login-footprint',fs:LOGIN_FOOTPRINT_FS,bind:p=>{
      const gl=this.gl,u=p.uniforms;
      gl.uniform4fv(u.castTint.loc,this.castTint(stage));gl.uniform2fv(u.size.loc,this.viewSize);
      gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,this.haze);gl.uniform1i(u.haze.loc,5);
    }};
  }
  castStencil(on){
    const gl=this.gl;
    if(on){
      gl.enable(gl.STENCIL_TEST);gl.stencilFunc(gl.NOTEQUAL,128,128);gl.stencilOp(gl.KEEP,gl.KEEP,gl.REPLACE);
      gl.stencilMask(128);gl.colorMask(true,true,true,false);
    }else{gl.disable(gl.STENCIL_TEST);gl.stencilMask(255);gl.colorMask(true,true,true,true);}
  }
  drawSky(vp,eye,elapsed) {
    if(this.daySky)return this.daySky.draw(this.gl,vp,elapsed);
    if(this.backdropProgram){
      const gl=this.gl,p=this.backdropProgram;gl.useProgram(p.p);gl.bindVertexArray(null);
      gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.depthMask(false);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.backgroundLight);
      gl.uniform1i(p.uniforms.ambientLight.loc,0);
      gl.uniform1i(p.uniforms.animatedHighlights.loc,!!this.effects?.data.highlights);
      gl.drawArrays(gl.TRIANGLES,0,3);return;
    }
    const gl=this.gl,p=this.skyProgram,u=p.uniforms;gl.useProgram(p.p);
    gl.bindVertexArray(null);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.depthMask(false);
    gl.uniformMatrix4fv(u.invVP.loc,false,mat4.invert(vp));gl.uniform3fv(u.eye.loc,eye);
    gl.uniform1f(u.elapsed.loc,elapsed);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.sky);gl.uniform1i(u.faces.loc,0);
    gl.drawArrays(gl.TRIANGLES,0,3);
    // Wardrobe uses 2D samplers on this unit.
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,null);
  }
  draw(camera,stage,frame,elapsed) {
    const gl=this.gl, scene=this.scene, vp=mat4.mul(camera.proj,camera.view);
    const next=this.nextFrame??frame,mix=this.frameMix||0;
    const motion=this.castSampler.sample(frame,next,mix);
    const lights=camera.width>1920 && this.highResolutionLighting;
    const additive=lights?.additive || this.textures.get('additive-light.png');
    this.haze=additive;this.viewSize=[camera.width,camera.height];
    this.backgroundLight=lights?.surface || this.textures.get('surface-light.png') || additive;
    this.drawSky(vp,stage.camera.position,elapsed);
    const p=this.program,u=p.uniforms;
    gl.useProgram(p.p);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);gl.disable(gl.CULL_FACE);
    gl.uniformMatrix4fv(u.vp.loc,false,vp);gl.uniform2f(u.size.loc,camera.width,camera.height);
    const L=stage.light;
    const lamps=this.lampFrames?.[frame];
    const corner=this.cornerFrames?.[frame]||[0,0,0,0];
    gl.uniform4fv(u._LoginCorners.loc,corner);
    if(this.cornerFrames && this.r.sceneUniforms)this.r.sceneUniforms._LoginCorners=corner;
    gl.uniform1f(u._LoginLampCount.loc,lamps?lamps._LoginLampCount:0);
    gl.uniform1f(u._LoginLampLimit.loc,lamps?lamps._LoginLampLimit:0);
    if(lamps){
      for(const name of ['_LoginLampPosition[0]','_LoginLampColor[0]','_LoginLampDirection[0]'])
        gl.uniform4fv(u[name].loc,lamps[name]);
    }
    if(this.lampFrames && this.r.sceneUniforms)
      Object.assign(this.r.sceneUniforms,lamps||{_LoginLampCount:0});
    const useActorLight=scene.effects || stage.castLight;
    gl.uniform4fv(u._LoginFillAmbient.loc,stage.castLight?.ambient || [0,0,0,0]);
    gl.uniform4fv(u._LoginFillDirection.loc,stage.castLight?.direction || [0,0,0,0]);
    gl.uniform3fv(u.sun.loc,useActorLight?L.actorDirection:L.sunDirection);
    gl.uniform3fv(u.actorKey.loc,useActorLight?L.color.map(c=>c*Math.max(0,L.intensity)+.15):[1.45,1.32,1.14]);
    gl.uniform3fv(u.actorFill.loc,useActorLight?L.color.map((c,i)=>.14+.28*c+(L.probe?.up[i]||0)):[.48,.48,.59]);
    gl.uniform1f(u.elapsed.loc,elapsed);
    const bind=(name,unit,tex)=>{gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(u[name].loc,unit);};
    bind('lighting',1,lights?.diffuse || this.textures.get('diffuse-light.png'));bind('bones',2,this.skin);
    bind('ambientLight',3,additive);bind('surfaceLight',4,this.backgroundLight);
    bind('wardrobeDepth',7,this.wardrobeShadow?.texture||this.textures.get(''));
    if(this.wardrobeShadow)gl.uniformMatrix4fv(u.wardrobeLightVP.loc,false,this.wardrobeShadow.matrix);
    gl.uniform1i(u.calibrated.loc,!!scene.surfaceLighting);
    gl.uniform1i(u.animatedHighlights.loc,!!this.effects?.data.highlights);
    const drawList=(list,shadowPass)=>{
      gl.uniform1i(u.shadowPass.loc,shadowPass);
      let lastObject=null,lastMaterial=null;
      for(const {o,mesh,m,i} of list){
        const at=o.track;
        if(o.track>=0 && !motion[at])continue;
        if(lastObject!==o) {
          lastMaterial=null;
          const pose=o.pose;
          gl.bindVertexArray(pose?.vao||mesh.vao);gl.uniform1i(u.skinned.loc,o.bones>0);
          gl.uniform1f(u.poseMix.loc,0);
          if(pose){
            const offset=frame*pose.stride;
            const blend=mix && this.motion[next*scene.stride+o.track]?mix:0,target=blend?next:frame;
            // Reuse the previously uploaded next pose as the current pose. Only one new
            // vertex stream is transferred on each source-frame advance.
            const bindPose=(f,attribute,keep)=>{
              let slot=pose.slots.indexOf(f);
              if(slot<0){
                slot=pose.slots[0]===keep?1:0;
                gl.bindBuffer(gl.ARRAY_BUFFER,pose.buffers[slot]);
                gl.bufferSubData(gl.ARRAY_BUFFER,0,new Uint8Array(pose.bytes,f*pose.stride+24,pose.stride-24));
                pose.slots[slot]=f;
              }else gl.bindBuffer(gl.ARRAY_BUFFER,pose.buffers[slot]);
              gl.vertexAttribPointer(attribute,3,gl.SHORT,true,6,0);
            };
            bindPose(frame,0,target);bindPose(target,5,frame);
            const f=i=>pose.values.getFloat32(offset+i*4,true);
            gl.uniform3f(u.positionCenter.loc,f(0),f(1),f(2));gl.uniform3f(u.positionScale.loc,f(3),f(4),f(5));
            const g=i=>pose.values.getFloat32(target*pose.stride+i*4,true);
            gl.uniform3f(u.nextPositionCenter.loc,g(0),g(1),g(2));gl.uniform3f(u.nextPositionScale.loc,g(3),g(4),g(5));
            gl.uniform1f(u.poseMix.loc,blend);
          }else{
            gl.uniform3f(u.positionCenter.loc,0,0,0);gl.uniform3f(u.positionScale.loc,1,1,1);
          }
          if(o.bones){
            gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,this.skin);
            gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,4*o.bones,1,gl.RGBA,gl.FLOAT,motion,at+1);
          }else{
            let model=o.track<0?o.matrix:motion.subarray(at+1,at+17);
            if(pose){
              // Unity's optimized BakeMesh positions already include the renderer's inherited scale.
              pose.model.set(model);model=pose.model;
              for(const c of [0,4,8]){
                const scale=Math.hypot(model[c],model[c+1],model[c+2]);
                if(scale>0){model[c]/=scale;model[c+1]/=scale;model[c+2]/=scale;}
              }
            }
            gl.uniformMatrix4fv(u.model.loc,false,model);
          }
          lastObject=o;
        }
        if(lastMaterial!==m) {
          const cut=/Clip|Billboard/i.test(m.shader) || (m.shader==='iGame/Env/EnvVegetationColor' && !!m.texture);
          const rift=m.shader.endsWith('/FXStyle') && m.name.startsWith('mtsc_building_ep07_cinerarium_hollow_timeline ');
          gl.uniform1i(u.kind.loc,o.track>=0?1:rift?2:0);
          const receivesSun=o.track<0 && /\/Env(?:World(?:Lit|Mountain|Clip)|Area(?:Terrain|Grass))/.test(m.shader);
          gl.uniform1i(u.receiveWardrobeShadow.loc,!!this.wardrobeShadow && receivesSun);
          const blend=scene.effects && !shadowPass && o.track>=0 && m.queue>=3000;
          gl.uniform1i(u.translucent.loc,!!blend);
          gl.uniform1f(u.cutoff.loc,cut?m.cutoff:scene.effects && !blend?-1:.006);
          gl.uniform4fv(u.tint.loc,o.tints?.[frame]||m.color);gl.uniform4fv(u.st.loc,m.uv);
          bind('diffuse',0,this.textures.get(m.texture));
          bind('emissionMask',5,this.textures.get(m.emissionMask||''));
          gl.uniform3fv(u.emissionColor.loc,m.emissionMask?m.glow:[0,0,0]);
          gl.uniform1i(u.frontLit.loc,!!(this.frontTexture && o.name==='pbsc_char_boss_protodragon_lod0'));
          if(shadowPass||blend){gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);}else gl.disable(gl.BLEND);
          // The recovered ocean and balcony mist clip their meshes in the game shader. The full grids would hide the cast.
          const projectedEffect=o.track<0 && (m.shader.endsWith('/EnvWorldWaterOcean') ||
            (m.shader.endsWith('/FXBlend') && m.name.split(' ')[0]==='mtfx_blend_wy_0046_world'));
          gl.depthMask(!shadowPass && !blend && !projectedEffect);
          lastMaterial=m;
        }
        gl.drawElements(gl.TRIANGLES,mesh.counts[i],gl.UNSIGNED_INT,mesh.offsets[i]);
      }
    };
    drawList(this.statics,false);
    if(this.effects){
      this.effects.draw(frame);
      this.frontTexture=this.forgeBreath && frame>=scene.click ? this.effects.foreground(frame) : null;
      if(this.grass)this.grass.draw(camera,vp,L,elapsed,this.backgroundLight);
      gl.useProgram(p.p);
      bind('lighting',1,lights?.diffuse || this.textures.get('diffuse-light.png'));bind('bones',2,this.skin);
      bind('ambientLight',3,additive);bind('surfaceLight',4,this.backgroundLight);
    }
    bind('frontEffect',6,this.frontTexture||this.textures.get(''));
    const plane=stage.shadow?.plane, sun=loginShadowDirection(stage);
    if(plane && !scene.omitCastProjection && !this.effects?.data.nativeCastShadows &&
        sun[1]>.001 && plane[0]*sun[0]+plane[1]*sun[1]+plane[2]*sun[2]>.05){
      const light=[...sun,0], dot=plane.reduce((v,x,i)=>v+x*light[i],0), projection=new Float32Array(16);
      for(let col=0;col<4;col++)for(let row=0;row<4;row++)projection[4*col+row]=(row===col?dot:0)-light[row]*plane[col];
      gl.uniformMatrix4fv(u.shadow.loc,false,projection);gl.uniform4fv(u.castTint.loc,this.castTint(stage));
      gl.depthFunc(gl.LESS);gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(-1,-2);this.castStencil(true);
      drawList(this.actors,true);
      this.castStencil(false);gl.disable(gl.POLYGON_OFFSET_FILL);gl.depthFunc(gl.LEQUAL);
    }
    drawList(this.actors,false);
    const layers=this.emotes.frames[frame]?.layers || [];
    if(layers.length){
      const p=this.emoteProgram,u=p.uniforms;gl.useProgram(p.p);
      gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
      gl.activeTexture(gl.TEXTURE0);gl.uniform1i(u.sprite.loc,0);gl.bindVertexArray(this.spriteVao);
      for(const [index,layer] of layers.entries()){
        const sprite=this.emotes.sprites[layer.sprite];
        const other=this.emotes.frames[next]?.layers?.[index];
        const model=mix&&other?.sprite===layer.sprite&&other.additive===layer.additive?loginMixMatrix(layer.world,other.world,mix):layer.world;
        gl.uniformMatrix4fv(u.mvp.loc,false,mat4.mul(vp,model));gl.uniform4fv(u.color.loc,layer.color);
        gl.blendFunc(gl.SRC_ALPHA,layer.additive?gl.ONE:gl.ONE_MINUS_SRC_ALPHA);
        gl.bindTexture(gl.TEXTURE_2D,this.textures.get(sprite.texture));
        gl.drawArrays(gl.TRIANGLES,sprite.first,sprite.indices.length);
      }
    }
    gl.bindVertexArray(null);gl.disable(gl.BLEND);gl.depthMask(true);
  }
}
