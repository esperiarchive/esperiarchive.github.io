'use strict';
// Daytime path of the recovered iGame/Env/EnvSkybox material used in S7_02b.
const DAY_SKY_VS=COMMON+`
layout(location=0) in vec3 position;
uniform mat4 vp,model;
out vec3 ray;
void main(){
  vec3 offset=mat3(model)*position;
  ray=-normalize(offset);
  vec4 clip=vp*vec4(offset+model[3].xyz,1.);
  gl_Position=clip.xyww;
}`;
const DAY_SKY_FS=COMMON+`
in vec3 ray;
uniform sampler2D _CloudTexture,_CloudTexture1,_CloudShapeTex,_CloudNoiseTexture,_GroundTex,_FloorTex;
uniform vec4 _CloudTexture_ST,_CloudTexture1_ST,_GroundTex_ST,_FloorTex_ST;
uniform vec4 _NoisetexTileSpeed,_CloudTileSpeed,_SkyTint,_GroundColor,_Cloud1ColorA,_Cloud1ColorB,
  _Cloud2ColorA,_Cloud2ColorB,_RimColor,_FogTint,_GroundTexColor,_FloorTint;
uniform float clock,_CloudTexFallOff,_Horizon,_CloudShape1,_CloudShape2,_CloudNoiseDistortion,
  _AtmosphereThickness,_FallOffExp,_GroundHeightOffset,_GroundTexRange,_GroundTexCutOff,
  _FloorOffset,_FloorGradient,_FixBrightness,_FogOffset,_FogThickness,_FogGradient;
out vec4 frag;

vec2 domeUV(vec3 d){
  // Use the game's angular approximation. Its small offset is visible along thin cloud edges.
  float a=min(abs(d.x),abs(d.z))/max(1.e-8,max(abs(d.x),abs(d.z)));
  float b=a*a;
  float lon=a*((((.020835*b-.085133)*b+.180141)*b-.330299)*b+.999866);
  if(abs(d.x)<abs(d.z))lon=1.570796-lon;
  if(d.x<0.)lon-=3.141593;
  if(min(d.x,d.z)<0. && max(d.x,d.z)>=0.)lon=-lon;
  float y=min(1.,abs(d.y));
  float polar=((-.018729*y+.074261)*y-.212114)*y+1.570729;
  polar*=sqrt(1.-y);
  if(d.y<0.)polar=3.141593-polar;
  return vec2(.5+.159236*lon,.5-.318471*(1.570796-polar));
}
vec3 cloudColor(vec4 cloud,vec3 lit,vec3 shade){
  return mix(shade,lit,cloud.r)+cloud.g*cloud.a*_RimColor.rgb*lit;
}
void main(){
  vec2 uv=domeUV(ray), dx=dFdx(uv), dy=dFdy(uv);
  // Wrap the longitude derivative at the seam. The source uses the dome derivatives for every layer.
  dx.x-=round(dx.x);dy.x-=round(dy.x);
  vec3 noise=textureGrad(_CloudNoiseTexture,uv*_NoisetexTileSpeed.xy+clock*_NoisetexTileSpeed.zw,dx,dy).rgb;
  vec2 distortion=(noise.xy-.5)*noise.z*_CloudNoiseDistortion;
  vec2 uv1=(uv+_CloudTexture_ST.zw)*_CloudTexture_ST.xy+clock*_CloudTileSpeed.xy;
  vec2 uv2=(uv+_CloudTexture1_ST.zw)*_CloudTexture1_ST.xy+clock*_CloudTileSpeed.zw;
  uv1+=distortion*(1.-textureGrad(_CloudTexture,uv1,dx,dy).b);
  uv2+=distortion*(1.-textureGrad(_CloudTexture1,uv2,dx,dy).b);
  float shape1=float(textureGrad(_CloudShapeTex,uv1,dx,dy).r>clamp(_CloudShape1,.05,.95));
  float shape2=float(textureGrad(_CloudShapeTex,uv2,dx,dy).g>clamp(_CloudShape2,.05,.95));
  vec4 cloud1=textureGrad(_CloudTexture,uv1,dx,dy), cloud2=textureGrad(_CloudTexture1,uv2,dx,dy);

  float horizon=ray.y*50.+_Horizon;
  float skyMix=pow(smoothstep(0.,1.,(1.-horizon)*.1/_AtmosphereThickness),_FallOffExp);
  vec3 background=mix(_GroundColor.rgb,_SkyTint.rgb,skyMix);
  vec2 groundUV=uv*_GroundTex_ST.xy+_GroundTex_ST.zw-vec2(0.,abs(_GroundHeightOffset));
  vec4 ground=textureGrad(_GroundTex,groundUV,dx,dy);
  float groundAlpha=smoothstep(.1,.9,ground.a)*step(abs(groundUV.y-.5),abs(_GroundTexRange));
  background=mix(background,ground.rgb*_GroundTexColor.rgb,groundAlpha*_GroundTexColor.a);
  vec3 floorColor=textureGrad(_FloorTex,uv*_FloorTex_ST.xy+_FloorTex_ST.zw,dx,dy).rgb;
  floorColor*=_FloorTint.rgb*clamp(_GroundColor.rgb+_FixBrightness*_FixBrightness,0.,1.);
  background=mix(background,floorColor,smoothstep(0.,1.,(horizon+_FloorOffset)*_FloorGradient));
  float fog=1.-smoothstep(0.,1.,abs(2.*(horizon+_FloorOffset+_FogOffset)/_FogThickness));
  background=mix(background,_FogTint.rgb*_GroundColor.rgb,pow(fog,_FogGradient)*_FogTint.a);

  float visibility=clamp(-horizon,0.,1.)*clamp(.5*(horizon+abs(_CloudTexFallOff)),0.,1.);
  vec3 layer1=cloudColor(cloud1,_Cloud1ColorA.rgb,_Cloud1ColorB.rgb)*max(shape1,shape2);
  vec3 layer2=cloudColor(cloud2,_Cloud2ColorA.rgb,_Cloud2ColorB.rgb)*shape2;
  vec3 clouds=layer1*(1.-min(10.*groundAlpha,1.))+layer2*(1.-smoothstep(_GroundTexCutOff,2.*_GroundTexCutOff,groundAlpha));
  frag=vec4(ToSrgb(background+visibility*clouds),1.);
}`;

class PalaceDaySky {
  async load(world,name){
    const gl=world.gl, response=await fetch(world.assetUrl(name));
    if(!response.ok)throw Error(name+' ('+response.status+')');
    const data=await response.json();
    this.program=world.r.program('palace-day-sky',DAY_SKY_VS,DAY_SKY_FS);
    this.vao=gl.createVertexArray();gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data.positions),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(data.indices),gl.STATIC_DRAW);gl.bindVertexArray(null);
    this.count=data.indices.length;this.start=data.startTime;
    this.textures=[];
    for(const sampler of data.textures){
      this.textures.push(await world.readTexture(sampler.file,sampler));
    }
    const u=this.program.uniforms;gl.useProgram(this.program.p);
    gl.uniformMatrix4fv(u.model.loc,false,data.matrix);
    for(const {name,value} of data.values){
      if(!u[name])continue;
      if(value.length===1)gl.uniform1f(u[name].loc,value[0]);else gl.uniform4fv(u[name].loc,value);
    }
    data.textures.forEach((sampler,i)=>gl.uniform1i(u[sampler.name].loc,i));
  }
  draw(gl,vp,elapsed){
    const p=this.program;gl.useProgram(p.p);gl.bindVertexArray(this.vao);
    gl.disable(gl.DEPTH_TEST);gl.depthMask(false);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);
    gl.uniformMatrix4fv(p.uniforms.vp.loc,false,vp);gl.uniform1f(p.uniforms.clock.loc,this.start+elapsed);
    this.textures.forEach((t,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);});
    gl.drawElements(gl.TRIANGLES,this.count,gl.UNSIGNED_INT,0);gl.bindVertexArray(null);
  }
}
