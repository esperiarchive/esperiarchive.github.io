'use strict';
// Animated changes to the environment's recovered materials and particles, in the fixed login camera.
// Only changed tiles are stored. Draw them over the lit scenery before the live cast writes depth.
const TILE_VS=COMMON+`
layout(location=0) in vec2 cells;
uniform vec2 screenPixels, atlasPixels;
uniform vec4 viewportRect;
uniform float tile, columns;
out vec2 uv, screenPos;
void main(){
  vec2 corners[4]=vec2[4](vec2(0,0),vec2(1,0),vec2(0,1),vec2(1,1));
  vec2 q=corners[gl_VertexID];
  // Keep exact row boundaries even on GPUs that approximate floating-point division.
  int across=(int(screenPixels.x)+int(tile)-1)/int(tile);
  int cell=int(cells.x),sprite=int(cells.y),stride=int(columns);
  vec2 pos=(vec2(cell%across,cell/across)+q)*tile/screenPixels;
  screenPos=viewportRect.xy+pos*viewportRect.zw;
  gl_Position=vec4(screenPos*vec2(2,-2)+vec2(-1,1),0,1);
  vec2 texel=vec2(sprite%stride,sprite/stride)*(tile+2.)+1.+q*tile;
  uv=texel/atlasPixels;
}`;
const TILE_FS=COMMON+`
uniform sampler2D atlas; uniform float weight;
uniform float positiveScale;
uniform vec4 detailRect; uniform int detailMode;
in vec2 uv, screenPos; out vec4 frag;
void main(){
  float coverage=1.;
  if(detailMode!=0){
    vec2 margin=min(screenPos-detailRect.xy,detailRect.xy+detailRect.zw-screenPos)/fwidth(screenPos);
    float inside=smoothstep(0.,3.,min(margin.x,margin.y));
    coverage=detailMode>0?inside:1.-inside;
  }
  vec3 sampleColor=texture(atlas,uv).rgb;
  vec3 change=positiveScale>0.?sampleColor*sampleColor*positiveScale:(sampleColor-128./255.)*2.;
  frag=vec4(change*weight*coverage,0);
}
`;
const PROJECTED_SKY_FS=COMMON+`
in vec2 screen; uniform sampler2D ambientLight; uniform bool animatedHighlights; out vec4 frag;
void main(){
  vec4 a=texture(ambientLight,screen*.5+.5);
  vec3 lit=a.rgb*a.a*32.;
  frag=vec4(ToSrgb(animatedHighlights?min(lit,vec3(1.)):lit),1.);
}`;

// Effect pages download this far ahead of playback, a few at a time per effect layer.
const LOGIN_EFFECT_PREFETCH_SECONDS=4, LOGIN_EFFECT_DOWNLOADS=2;
// A page upload holds the main thread for several milliseconds. Give each upload its own
// animation frame, after that frame's drawing, so two pages never land in one frame.
let loginUploadQueue=Promise.resolve();
function loginUploadSlot(){
  const slot=loginUploadQueue.then(()=>new Promise(resolve=>{
    let done=false;const go=()=>{if(!done){done=true;setTimeout(resolve,0);}};
    // Hidden pages and video export get no animation frames; don't hold their uploads.
    requestAnimationFrame(go);setTimeout(go,50);
  }));
  loginUploadQueue=slot;return slot;
}

class LoginSceneEffects {
  constructor(world,data,ground=false){
    this.world=world;this.data=data;this.ground=ground;this.pages=new Map();this.gl=world.gl;
    this.files=new Map();this.downloading=new Set();this.retained=null;
    const gl=this.gl;this.program=world.r.program('login-material-effects',TILE_VS,TILE_FS);
    this.vao=gl.createVertexArray();gl.bindVertexArray(this.vao);
    this.buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.vertexAttribDivisor(0,1);
    gl.bindVertexArray(null);
    this.samples=[];
    let i=0;
    for(let frame=0;frame<=world.scene.end;frame++){
      while(i+1<data.frames.length && data.frames[i+1][0]<=frame)i++;
      this.samples.push(i);
    }
    this.loop=(!ground && world.environmentLoop)||world.idleLoop;
    const {start,end}=this.loop;
    this.blendFrames=Math.min(this.loop.blend||world.scene.idleEffectBlendFrames||0,start,end-start);
    const layersAt=(frame,weight)=>{
      if(!weight)return [];
      const index=this.samples[frame], [t,a]=data.frames[index];
      const next=data.frames[index+1];
      if(!next || t===frame)return [[a,weight]];
      const mix=(frame-t)/(next[0]-t);
      return [[a,weight*(1-mix)],[next[1],weight*mix]];
    };
    this.layers=this.samples.map((_,frame)=>{
      if(this.blendFrames<2 || frame<end-this.blendFrames || frame>=end)return layersAt(frame,1);
      // Keep the baked light, cast shadows and particles on the same idle join as the live rigs.
      const t=(frame-end+this.blendFrames)/(this.blendFrames-1);
      const mix=t*t*(3-2*t);
      return [...layersAt(frame,1-mix),...layersAt(start+frame-end,mix)];
    });
    if(data.detail)this.detail=new LoginSceneEffects(world,data.detail,true);
    if(data.highlights)this.highlights=new LoginSceneEffects(world,data.highlights);
  }
  sourceFrame(frame){
    if(this.ground || !this.world.environmentLoop || frame>=this.world.scene.click)return frame;
    const {start,end}=this.loop,elapsed=this.world.environmentElapsed;
    return Math.floor(elapsed<end?elapsed:start+(elapsed-end)%(end-start));
  }
  sample(frame){
    if(!this.ground && this.world.environmentLoop && frame<this.world.scene.click)
      return loginFrameSample(this.world.environmentElapsed,this.loop);
    return {frame,next:this.world.nextFrame??frame,mix:this.world.frameMix||0};
  }
  layersReady(frame){
    return this.layers[frame].every(([groups])=>groups.every(([page])=>this.pages.get(page)?.gpu));
  }
  renderLayers(frame){
    const sample=this.sample(frame),current=this.layers[sample.frame];
    // An upcoming effect page may still be loading. Hold that effect's current
    // sample at full strength; don't darken it or stall the rigs for interpolation.
    if(!sample.mix || sample.frame===sample.next || !this.layersReady(sample.next))return current;
    const weights=new Map();
    for(const [layers,scale] of [[current,1-sample.mix],[this.layers[sample.next],sample.mix]])
      for(const [groups,weight] of layers)weights.set(groups,(weights.get(groups)||0)+weight*scale);
    return [...weights].filter(([,weight])=>weight>0);
  }
  // A page's encoded bytes, downloaded once. Kept while playback can return to the page.
  file(page){
    let entry=this.files.get(page);
    if(!entry){
      const url=this.world.assetUrl(this.data.pages[page]);
      entry=fetch(url).then(r=>{if(!r.ok)throw Error(url+' ('+r.status+')');return r.blob();});
      this.files.set(page,entry);
      entry.catch(()=>{if(this.files.get(page)===entry)this.files.delete(page);});
    }
    return entry;
  }
  // Source frames in playback order from `frame`, wrapping like sample(). While waiting,
  // the click ending's opening seconds follow, since the visitor may start it at any time.
  upcomingFrames(frame,count){
    const scene=this.world.scene,waiting=frame<scene.click,frames=[];
    const from=!this.ground && this.world.environmentLoop && waiting?this.world.environmentElapsed:frame;
    for(let k=0;k<count;k++)frames.push((waiting?loginFrameSample(from+k,this.loop):loginFrameSample(from+k,null,scene.end)).frame);
    if(waiting)for(let k=0;k<count/2;k++)frames.push(Math.min(scene.click+k,scene.end));
    return frames;
  }
  // Download pages seconds before they are drawn. Remote pages can take longer than the
  // short decoding window below, which would otherwise pause the whole scene to wait.
  prefetch(frame){
    const order=[],ahead=new Set();
    for(const f of this.upcomingFrames(frame,Math.round(this.world.scene.fps*LOGIN_EFFECT_PREFETCH_SECONDS)))
      for(const [groups] of this.layers[f])for(const [page] of groups)if(!ahead.has(page)){ahead.add(page);order.push(page);}
    if(!this.retained){
      // The idle loop repeats, so its pages stay downloaded once fetched.
      this.retained=new Set();
      for(let f=this.loop.start;f<this.loop.end;f++)for(const [groups] of this.layers[f])for(const [page] of groups)this.retained.add(page);
    }
    for(const page of order){
      if(this.downloading.size>=LOGIN_EFFECT_DOWNLOADS)break;
      if(this.files.has(page))continue;
      const entry=this.file(page);this.downloading.add(page);
      entry.catch(()=>{}).finally(()=>this.downloading.delete(page));
    }
    for(const page of this.files.keys())if(!ahead.has(page)&&!this.retained.has(page)&&!this.pages.has(page))this.files.delete(page);
  }
  async load(page,wanted){
    const gl=this.gl, blob=await this.file(page);
    const bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none',imageOrientation:'none'});
    try {
      await loginUploadSlot();
      if(!wanted())return null;
      const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
      // RGBA uploads straight from the decoded bitmap; RGB first repacks every pixel on the main thread.
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,bitmap);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
      return {tex,w:bitmap.width,h:bitmap.height};
    }finally{bitmap.close();}
  }
  prepare(frame){
    const castFrame=frame,sample=this.sample(frame);frame=sample.frame;
    const i=this.samples[frame], needed=new Set(),frames=this.data.frames;
    const upcoming=frames.slice(i,i+7);
    const lookaheadEnd=Math.max(frame,upcoming[upcoming.length-1][0]);
    // Prepare the destination of a wrap, including shadow pages used by the next sample.
    const loop=this.loop;
    if(this.blendFrames && frame<loop.end && lookaheadEnd>=loop.end-this.blendFrames){
      const incoming=this.samples[loop.start+Math.max(frame-loop.end,-this.blendFrames)];
      upcoming.push(...frames.slice(incoming,incoming+7));
    }
    if(frame===this.world.scene.end)upcoming.push(...frames.slice(0,7));
    else if(frame<loop.end && lookaheadEnd>=loop.end){
      const next=this.samples[loop.start];
      upcoming.push(...frames.slice(next,next+7));
    }
    for(const [,groups] of upcoming)for(const [page] of groups)needed.add(page);
    for(const f of [sample.frame,sample.next])for(const [groups] of this.layers[f])for(const [page] of groups)needed.add(page);
    const requests=[];
    for(const page of needed){
      let entry=this.pages.get(page);
      if(!entry){
        entry={};this.pages.set(page,entry);
        entry.pending=this.load(page,()=>this.pages.get(page)===entry).then(gpu=>{
          if(!gpu)return;
          if(this.pages.get(page)!==entry){this.gl.deleteTexture(gpu.tex);return;}
          entry.gpu=gpu;this.world.invalidate?.();
        });
      }
      requests.push(entry.pending);
    }
    for(const [page,entry] of this.pages)if(!needed.has(page)){
      if(entry.gpu)this.gl.deleteTexture(entry.gpu.tex);
      this.pages.delete(page);
    }
    this.prefetch(castFrame);
    if(this.detail)requests.push(...this.detail.prepare(castFrame));
    if(this.highlights)requests.push(...this.highlights.prepare(castFrame));
    return requests;
  }
  ready(frame){
    const castFrame=frame;frame=this.sourceFrame(frame);
    return this.layersReady(frame) &&
      (!this.detail || this.detail.ready(castFrame)) && (!this.highlights || this.highlights.ready(castFrame));
  }
  foreground(frame){
    const gl=this.gl, d=this.data;
    const previous=gl.getParameter(gl.FRAMEBUFFER_BINDING),view=gl.getParameter(gl.VIEWPORT);
    if(!this.front){
      const texture=gl.createTexture(),fbo=gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D,texture);gl.texStorage2D(gl.TEXTURE_2D,1,d.highlights?gl.RGBA16F:gl.RGBA8,d.width,d.height);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
      this.front={texture,fbo};
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.front.fbo);gl.viewport(0,0,d.width,d.height);
    // Capture the positive flame contribution for surfaces behind the breath.
    gl.clearBufferfv(gl.COLOR,0,new Float32Array(4));this.draw(frame);
    gl.bindFramebuffer(gl.FRAMEBUFFER,previous);gl.viewport(...view);
    return this.front.texture;
  }
  draw(frame){
    const castFrame=frame,layers=this.renderLayers(frame);
    const gl=this.gl, p=this.program,u=p.uniforms,d=this.data;
    gl.useProgram(p.p);gl.bindVertexArray(this.vao);gl.disable(gl.DEPTH_TEST);gl.depthMask(false);
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.atlas.loc,0);gl.uniform2f(u.screenPixels.loc,d.width,d.height);
    gl.uniform1f(u.positiveScale.loc,d.positiveScale||0);
    const full=[0,0,1,1];
    gl.uniform4fv(u.viewportRect.loc,d.viewport||full);
    gl.uniform4fv(u.detailRect.loc,d.viewport||d.detail?.viewport||full);
    gl.uniform1i(u.detailMode.loc,d.viewport?1:d.detail?-1:0);
    gl.uniform1f(u.tile.loc,d.tile);gl.uniform1f(u.columns.loc,d.columns);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
    for(const [groups,weight] of layers){
      if(!weight)continue;
      gl.uniform1f(u.weight.loc,weight);
      for(const [page,cells] of groups){
        const gpu=this.pages.get(page)?.gpu;if(!gpu)continue;
        gl.bindTexture(gl.TEXTURE_2D,gpu.tex);gl.uniform2f(u.atlasPixels.loc,gpu.w,gpu.h);
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(cells),gl.STREAM_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,cells.length/2);
      }
    }
    gl.bindVertexArray(null);gl.disable(gl.BLEND);gl.enable(gl.DEPTH_TEST);gl.depthMask(true);
    if(this.detail)this.detail.draw(castFrame);
    if(this.highlights)this.highlights.draw(castFrame);
  }
}

// The game's ShowHero grass is a cutout mesh instanced on the terrain.
const GRASS_VS=COMMON+`
layout(location=0) in vec3 card;
layout(location=1) in vec2 uv;
layout(location=2) in vec3 root;
uniform mat4 vp;
uniform vec3 cameraRight, key;
uniform vec4 bounds, scale;
uniform vec3 windPhase[3], windGain[3];
uniform float time;
uniform sampler2D palette, ground, unshadowed;
out vec2 maskUV;
out vec3 shade;
void main(){
  vec2 mapUV=1.-clamp((root.xz-bounds.xy)/bounds.zw,0.,1.);
  float height=card.y*scale.y*mix(scale.z,scale.w,.55+.45*sin(23.4643*root.x+root.z));
  float wind=0.;
  for(int i=0;i<3;i++)
    wind+=windGain[i].x*(sin(dot(root.xz,windPhase[i].xy)+time*windPhase[i].z)*windGain[i].y+windGain[i].z);
  vec3 position=root+vec3(card.x*scale.x,height,card.z*scale.x)+cameraRight*(.5*height*wind);
  gl_Position=vp*vec4(position,1.);
  vec4 foot=vp*vec4(root+vec3(card.x,0.,card.z)*scale.x,1.);
  vec2 screen=foot.xy/foot.w*.5+.5;
  vec4 base=textureLod(unshadowed,screen,0.);
  vec3 lightRatio=clamp((textureLod(ground,screen,0.).rgb+.015)/(ToSrgb(base.rgb*base.a*32.)+.015),.15,1.);
  shade=ToSrgb(textureLod(palette,mapUV,0.).rgb*key)*lightRatio;
  maskUV=uv;
}`;
const GRASS_FS=COMMON+`
in vec2 maskUV; in vec3 shade;
uniform sampler2D mask;
uniform float cutoff;
uniform sampler2D ground, unshadowed;
uniform vec2 screenSize;
out vec4 frag;
void main(){
  // The source mask is an sRGB red channel imported without mipmaps.
  if(textureLod(mask,maskUV,0.).r<cutoff)discard;
  // Transparent meadow particles are present in the ground pass and also cross the blade tips.
  vec2 screen=gl_FragCoord.xy/screenSize;
  vec4 base=texture(unshadowed,screen);
  vec3 highlights=max(texture(ground,screen).rgb-ToSrgb(base.rgb*base.a*32.),0.);
  frag=vec4(shade+highlights,1.);
}`;

class LoginTerrainGrass {
  static async load(world,path,field){
    const grass=new LoginTerrainGrass(), gl=world.gl;
    grass.world=world;grass.start=field.start;
    grass.program=world.r.program('login-terrain-grass',GRASS_VS,GRASS_FS);
    const folder=path.slice(0,path.lastIndexOf('/')+1);
    const textures=new Map();
    const texture=name=>{
      if(!textures.has(name)){
        const pending=world.readTexture(folder+name,{srgb:true,wrapU:'Clamp',wrapV:'Clamp'});
        pending.catch(()=>{}); // Reported where the patch awaits it.
        textures.set(name,pending);
      }
      return textures.get(name);
    };
    // The patch textures download alongside the root positions.
    for(const patch of field.patches){texture(patch.mask);texture(patch.palette);}
    const roots=gl.createBuffer(), bytes=await stageBytes(world.assetUrl(folder+'roots.bin.gz'));
    if(bytes.byteLength!==12*field.patches.reduce((n,p)=>n+p.count,0))throw Error('Incomplete login grass positions');
    gl.bindBuffer(gl.ARRAY_BUFFER,roots);gl.bufferData(gl.ARRAY_BUFFER,bytes,gl.STATIC_DRAW);
    grass.patches=[];
    for(const patch of field.patches){
      const [mask,palette]=await Promise.all([texture(patch.mask),texture(patch.palette)]);
      const vao=gl.createVertexArray();gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(patch.card),gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,20,0);
      gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,2,gl.FLOAT,false,20,12);
      gl.bindBuffer(gl.ARRAY_BUFFER,roots);
      gl.enableVertexAttribArray(2);gl.vertexAttribPointer(2,3,gl.FLOAT,false,12,patch.first*12);gl.vertexAttribDivisor(2,1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(patch.indices),gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      grass.patches.push({...patch,vao,mask,palette,phase:patch.wind.filter((_,i)=>i%6<3),gain:patch.wind.filter((_,i)=>i%6>=3)});
    }
    return grass;
  }
  draw(camera,vp,light,elapsed,background){
    const {gl,r}=this.world,{width,height,view}=camera;
    // Resolve the existing cast/wardrobe shadows so each tuft inherits the lighting at its feet.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,r.msaa);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,r.lit.fb);
    gl.blitFramebuffer(0,0,width,height,0,0,width,height,gl.COLOR_BUFFER_BIT,gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER,r.msaa);
    const {p,uniforms:u}=this.program;gl.useProgram(p);
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);
    gl.uniformMatrix4fv(u.vp.loc,false,vp);gl.uniform3f(u.cameraRight.loc,view[0],view[4],view[8]);
    gl.uniform2f(u.screenSize.loc,width,height);
    gl.uniform3fv(u.key.loc,light.color.map(c=>c*light.intensity));gl.uniform1f(u.time.loc,this.start+elapsed);
    const bind=(name,unit,texture)=>{
      gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,texture);gl.uniform1i(u[name].loc,unit);
    };
    bind('ground',8,r.lit.tex);bind('unshadowed',9,background);
    for(const patch of this.patches){
      bind('palette',10,patch.palette);bind('mask',11,patch.mask);
      gl.uniform4fv(u.bounds.loc,patch.bounds);gl.uniform1f(u.cutoff.loc,patch.cutoff);
      gl.uniform4f(u.scale.loc,patch.width,patch.height,patch.minHeight,patch.maxHeight);
      gl.uniform3fv(u['windPhase[0]'].loc,patch.phase);gl.uniform3fv(u['windGain[0]'].loc,patch.gain);
      gl.bindVertexArray(patch.vao);gl.drawElementsInstanced(gl.TRIANGLES,patch.indices.length,gl.UNSIGNED_SHORT,0,patch.count);
    }
    gl.bindVertexArray(null);
  }
}
