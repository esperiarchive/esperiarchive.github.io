'use strict';
(async function () {
  const $=id=>document.getElementById(id), params=new URLSearchParams(location.search);
  let preferredLanguage=params.get('lang');
  if(!preferredLanguage)try{preferredLanguage=localStorage.getItem('afkReader.language');}catch{}
  const language=StudioLocale.language(preferredLanguage), tr=text=>StudioLocale.text(text,language);
  document.documentElement.lang=({cn:'zh-CN',jp:'ja',kr:'ko'})[language]||'en';
  const labels=document.createTreeWalker(document.querySelector('main'),NodeFilter.SHOW_TEXT);
  while(labels.nextNode()){
    const node=labels.currentNode, key=node.nodeValue.trim();
    if(key)node.nodeValue=node.nodeValue.replace(key,tr(key));
  }
  for(const el of document.querySelectorAll('[aria-label]'))el.setAttribute('aria-label',tr(el.getAttribute('aria-label')));
  const base=params.get('data') || window.TEA_CONFIG?.wardrobe_3d_base || document.documentElement.dataset.sceneLibrary || 'data/';
  if(parent!==window && params.get('embedded')==='wardrobe') $('wardrobe').closest('header').hidden=true;
  const seasonSelect=$('seasons'), sceneSelect=$('scenes'), variantSelect=$('variants');
  const previous=$('previous-scene'), nextScene=$('next-scene');
  let catalogue=[], sceneIndex=-1;
  let folder, scene, preparedFrame=-1, waitSince=null, carryLook=false;
  const canvas=$('view'), button=$('play'), select=$('looks'), file=$('file'), status=$('status'), loading=$('scene-loading');
  const choices=new Map();
  let renderer,stage,world,presets=[],phase='loading',epoch=0,last=-1,appearance=null,motionBody=null,frame=0,job=0;
  let idleSeconds=0,environmentTime=0,lastPaint=null;
  let worldLoaded=Promise.resolve(),worldScene=Promise.resolve();
  const resolution=$('resolution'), renderSize=$('renderSize');
  let maxWidth=3840, highLighting='initial', lightingRequest;
  let videoConfigs=new Map(), exportJob=null;
  let music;
  window.addEventListener('pagehide',()=>music?.dispose());
  function initializeMusic(){
    music?.dispose();
    const buttons=[$('music'),$('fullscreen-music')];
    for(const button of buttons)button.disabled=false;
    const catalogueUrl=window.TEA_CONFIG?.login_music_base ? window.TEA_CONFIG.login_music_base+'music.json' : base+'scenes/music.json';
    music=new LoginSceneMusic({base,catalogueUrl,scene:scene.id,language,buttons,status:$('music-status'),text:tr});
  }
  const video=$('video'), videoSize=$('videoSize'), videoProgress=$('videoProgress'), cancelVideo=$('cancel-video');
  const logo=$('title-logo'), logoPosition=$('logo-position');
  const logoTitles={cn:'剑与远征：启程',jp:'AFK：ジャーニー',kr:'AFK: 새로운 여정'};
  if(Object.hasOwn(logoTitles,language)){
    logo.onerror=()=>{
      logo.onerror=null;
      logo.src='afk-journey-logo.png';
      logo.alt='AFK Journey';
    };
    logo.alt=logoTitles[language];
    logo.src='afk-journey-logo-'+language+'.png';
  }
  const applyLogo=()=>{
    logo.hidden=logoPosition.value==='off';
    logo.dataset.position=logoPosition.value;
  };
  try{
    const saved=localStorage.getItem('afkReader.sceneLogo');
    if(['off','corner','center'].includes(saved))logoPosition.value=saved;
  }catch{}
  applyLogo();
  logoPosition.onchange=()=>{
    applyLogo();
    try{localStorage.setItem('afkReader.sceneLogo',logoPosition.value);}catch{}
  };
  const fullscreen=$('fullscreen'), panel=$('scene-stage');
  document.addEventListener('click',event=>{
    const opened=document.querySelector('.scene-tools details[open]');
    if(opened && !opened.contains(event.target)){
      opened.open=false;
      if(event.target===canvas)event.stopPropagation();
    }
  },true);
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    const opened=document.querySelector('.scene-tools details[open]');
    if(opened){
      event.preventDefault();opened.open=false;opened.querySelector('summary').focus();
    }
  });
  if(document.fullscreenEnabled){
    fullscreen.hidden=false;
    fullscreen.onclick=()=>panel.requestFullscreen().catch(error);
    $('exit-fullscreen').onclick=()=>document.exitFullscreen().catch(error);
  }
  function describe(message){status.textContent=tr(message);}
  function idleStatus(){
    describe(phase==='opening'?'Opening':'Idle');
  }
  // The reader's loading marker over the picture; #status below announces the same progress.
  function showLoading(message,failed=false){
    loading.hidden=!message;loading.classList.toggle('reader-load-error',failed);
    if(message)loading.textContent=failed?message:tr(message);
  }
  function restart(now){
    showLoading(null);
    phase=world.idleLoop.start?'opening':'idle';
    waitSince=null;preparedFrame=-1;last=-1;idleSeconds=0;epoch=now;lastPaint=null;world.environmentElapsed=0;
    button.textContent=tr('Begin journey');controls(false);idleStatus();paint(now);
  }
  function error(e){
    describe(e.message||String(e));console.error(e);
    // A scene that never finished loading has no picture, so the message replaces the marker.
    if(phase==='loading')showLoading(status.textContent,true);
  }
  // The reader stores the recipe in the lightweight look record. Portrait images aren't needed.
  async function localLooks(){
    if(!window.indexedDB)return [];
    return new Promise(resolve=>{
      const req=indexedDB.open('afkReaderLooks');
      req.onupgradeneeded=()=>req.transaction.abort();
      req.onerror=req.onblocked=()=>resolve([]);
      req.onsuccess=()=>{
        const db=req.result;
        if(!db.objectStoreNames.contains('looks')){db.close();return resolve([]);}
        const tx=db.transaction('looks','readonly'), all=tx.objectStore('looks').getAll();
        all.onsuccess=()=>resolve(all.result);all.onerror=()=>resolve([]);tx.oncomplete=tx.onabort=()=>db.close();
      };
    });
  }
  function normalize(source){
    const recipe=source?.recipe;
    const preset=recipe?.sourcePreset && presets.find(p=>p.id===recipe.sourcePreset && p.gender===source.gender);
    const sel=source?.sel || (recipe?.avatarIds?.outfit ? recipe.avatarIds : preset?.recipe);
    if(!['female','male'].includes(source?.gender)||!sel?.outfit)throw Error('This file needs a saved 3D wardrobe recipe with an outfit.');
    const body=recipe?.wardrobe3d?.outfitGender || sel.outfitGender || source.gender;
    if(!['male','female'].includes(body))throw Error('Unknown outfit body.');
    return {gender:source.gender,sel:{hair:28,face:source.gender==='female'?57:1,skin:48,eyes:52,...sel,outfitGender:body},
      fit:{fillLegs:recipe?.wardrobe3d?.fillLegs??source.fit?.fillLegs??true,
        hairCollide:recipe?.wardrobe3d?.hairCollide??recipe?.presentation?.hairFit??source.fit?.hairCollide??true,
        layerFitOn:recipe?.wardrobe3d?.layerFitOn??recipe?.presentation?.clothingFit??source.fit?.layerFitOn??true}};
  }
  function add(key,name,look,group){
    choices.set(key,look);
    let opt=select.ownerDocument.getElementById('group-'+group);
    if(!opt){opt=document.createElement('optgroup');opt.id='group-'+group;opt.label=tr(group);select.append(opt);}
    opt.append(new Option(name,key));
  }
  function controls(busy){
    select.disabled=file.disabled=busy||!scene.merlin;
    button.disabled=busy||phase==='click';
    video.disabled=videoSize.disabled=busy||phase==='click'||!videoConfigs.size;
    resolution.disabled=logoPosition.disabled=!!exportJob;
    updateNavigation();
  }
  async function dress(key){
    const token=++job,look=choices.get(key),body=look.sel.outfitGender||look.gender;
    waitSince=null;preparedFrame=-1;
    phase='loading';controls(true);describe('Loading…');showLoading('Loading…');
    // Merlin's outfit, Merlin's scene motion and the rest of the scene download side by side.
    const outfit=scene.merlin?(async()=>{
      await renderer.useGender(look.gender,body);
      for(const flag of ['fillLegs','hairCollide','layerFitOn']) renderer[flag]=look.fit?.[flag]!==false;
      await renderer.select(look.sel,'standing');
    })():null;
    outfit?.catch(()=>{}); // Awaited below, which reports the error.
    await worldScene;
    if(motionBody!==body){await stage.load(folder,body,true,world.idleLoop,world.scene.assets,world.scene.animationEncoding);motionBody=body;}
    const lookup=world.scene.effects && stage.stage.post?.lookup && !stage.lookup
      ? world.readTexture(stage.stage.post.lookup,{wrapU:'Clamp',wrapV:'Clamp'})
        .then(texture=>{if(stage.lookup)renderer.gl.deleteTexture(texture);else stage.lookup=texture;})
      : null;
    lookup?.catch(()=>{});
    if(outfit)await outfit;else renderer.active=[];
    await worldLoaded;
    if(token!==job)return;
    if(scene.merlin && !renderer.active?.length) throw Error('This outfit could not be loaded.');
    const timeline=world.scene;
    if(stage.stage.frames!==timeline.end+1||stage.stage.fps!==timeline.fps)throw Error('The wardrobe and scene animation tracks do not match.');
    world.loadActorLight(stage.stage);
    stage.fullGrade=!!timeline.effects;
    if(timeline.effects || stage.stage.castLight)stage.options.light='scene';
    stage.attach();
    world.nextFrame=0;world.frameMix=0;world.environmentElapsed=0;
    if(timeline.effects){
      await lookup;
      await Promise.all(world.effects.prepare(0));
    }
    renderer.beforeLit=(camera,list)=>{
      const terrain=stage.stage.scene==='sc_login_00_00' || stage.stage.scene==='sc_login_ep1_01' || stage.stage.scene==='sc_login_ep1_02';
      world.wardrobeShadow=terrain?stage.terrainShadow(list):null;
      world.draw(camera,stage.stage,frame,environmentTime);
      const plane=stage.stage.shadow?.plane;
      if(list.length && plane && !terrain && !world.scene.omitCastProjection){
        stage.shadowShader=world.footprint(stage.stage);
        world.castStencil(true);
        stage.drawShadow(camera,list,plane,loginShadowDirection(stage.stage));
        world.castStencil(false);
      }
    };
    const back=new URL('index.html',location.href);
    if(params.has('data'))back.searchParams.set('data',base);
    back.hash=new URLSearchParams({look:JSON.stringify({gender:look.gender,recipe:{
      avatarIds:look.sel,wardrobe3d:{outfitGender:body,...look.fit}}})}).toString();
    $('wardrobe').href=back;
    appearance=key;select.value=key;restart(performance.now());
  }
  function requestLighting(){
    if(highLighting==='initial'){
      highLighting='loading';
      lightingRequest=world.loadHighResolutionLighting().then(()=>{highLighting='ready';last=-1;},e=>{
        console.warn('Using the standard palace lighting.',e);highLighting='unavailable';last=-1;
      });
    }
    return lightingRequest;
  }
  function paint(now){
    // After a long main-thread stall (the first shader build, a hidden tab), resume where
    // the scene stopped instead of skipping ahead. Short hitches keep real time.
    const gap=lastPaint===null?0:now-lastPaint;lastPaint=now;
    if(exportJob||phase==='loading'||phase==='preparing')return;
    if(gap>100 && waitSince===null)epoch+=gap-1000/60;
    if(waitSince!==null){
      if(!world.effects.ready(frame))return;
      epoch+=Math.max(0,now-waitSince);waitSince=null;
    }
    const s=world.scene,elapsed=Math.max(0,(now-epoch)*s.fps/1000);
    const loop=world.idleLoop;
    if(phase==='opening' && elapsed>=loop.start){phase='idle';idleStatus();}
    const waiting=phase==='opening'||phase==='idle';
    const sample=waiting?loginFrameSample(elapsed,loop):loginFrameSample(phase==='ended'?s.end:s.click+elapsed,null,s.end);
    frame=sample.frame;world.nextFrame=sample.next;world.frameMix=sample.mix;
    world.environmentElapsed=elapsed;
    environmentTime=waiting?elapsed/s.fps:idleSeconds+(frame+sample.mix-s.click)/s.fps;
    if(world.effects && frame!==preparedFrame){
      preparedFrame=frame;Promise.all(world.effects.prepare(frame)).catch(e=>{phase='loading';controls(true);error(e);});
      // Keep the last complete frame on screen if a seek or a slow transfer outruns the lookahead.
      if(!world.effects.ready(frame)){waitSince=now;return;}
    }
    const preferred=resolution.value==='auto'?canvas.clientWidth*(window.devicePixelRatio||1):Number(resolution.value)*16/9;
    const width=Math.min(maxWidth,Math.max(16,Math.round(preferred))), height=Math.round(width*9/16);
    const resized=stage.setSize(width,height);
    if(width>1920 && highLighting==='initial')requestLighting();
    if(resized||last===-1){
      let label=width+' × '+height;
      if(width>1920 && highLighting==='loading')label+=' · '+tr('loading 4K lighting…');
      if(width>1920 && highLighting==='unavailable')label+=' · '+tr('using 1080p lighting');
      renderSize.textContent=label;
    }
    const position=frame+sample.mix;
    if(last!==position||resized){stage.setFrame(frame,sample.next,sample.mix);renderer.render(false);last=position;}
    if(phase==='click'&&frame===s.end){phase='ended';controls(false);button.textContent=tr('Replay');describe('End');}
  }
  function tick(now){paint(now);requestAnimationFrame(tick);}
  async function action(){
    if(exportJob)return;
    if(phase==='opening'||phase==='idle'){
      const previousPhase=phase;
      idleSeconds=((waitSince??performance.now())-epoch)/1000;waitSince=null;preparedFrame=-1;phase='preparing';controls(true);describe('Starting…');
      try{
        world.nextFrame=world.scene.click;world.frameMix=0;
        if(world.effects)await Promise.all(world.effects.prepare(world.scene.click));
        phase='click';epoch=performance.now();lastPaint=null;button.textContent=tr('Entering…');paint(epoch);
      }catch(e){phase=previousPhase;controls(false);error(e);}
    }
    else if(phase==='ended')restart(performance.now());
  }
  button.onclick=action;canvas.onclick=()=>{if(phase==='opening'||phase==='idle')action();};
  async function prepareVideoSizes(){
    const options=[...videoSize.options];
    videoConfigs=new Map();
    for(const fps of new Set([60,30,world.scene.fps])){
      const sizes=options.map(o=>Number(o.value)).filter(h=>!videoConfigs.has(h));
      for(const [height,config] of await LoginSceneVideo.configurations(sizes,fps,maxWidth))videoConfigs.set(height,config);
    }
    for(const option of options)option.disabled=!videoConfigs.has(Number(option.value));
    if(!videoConfigs.has(Number(videoSize.value)) && videoConfigs.size)
      videoSize.value=String([...videoConfigs.keys()].pop());
    if(!videoConfigs.size)$('video-note').textContent=tr('H.264 video export is unavailable in this browser.');
    controls(!!exportJob||phase==='loading'||phase==='preparing');
  }
  // Asking the browser which encoders it has holds the page for a few hundred milliseconds,
  // so ask when the export panel is first opened rather than while the scene starts playing.
  const exportPanel=document.querySelector('.video-export');
  let videoSizes=null;
  exportPanel.addEventListener('toggle',()=>{
    if(exportPanel.open && world?.scene && !videoSizes)videoSizes=prepareVideoSizes().catch(e=>{videoSizes=null;error(e);});
  });
  video.onclick=async()=>{
    const config=videoConfigs.get(Number(videoSize.value));
    if(exportJob||video.disabled||!config)return;
    const pausedAt=performance.now(), previousFrame=frame, previousTime=environmentTime;
    const controller=new AbortController(), signal=controller.signal;
    exportJob=controller;
    music?.hold('export',true);
    controls(true);
    cancelVideo.hidden=false;cancelVideo.disabled=false;
    const s=world.scene, idleEnd=world.environmentLoop?.end||world.idleLoop.end;
    const count=Math.ceil((idleEnd+s.end-s.click+1)*config.framerate/s.fps);
    const note=$('video-status');
    videoProgress.max=count;videoProgress.value=0;videoProgress.hidden=false;
    note.textContent=tr('Rendering video…');
    try{
      if(config.width>1920)await requestLighting();
      const capture=await LoginSceneVideo.captureSource(canvas,logo,config.width,config.height);
      signal.throwIfAborted();
      stage.setSize(config.width,config.height);
      renderSize.textContent=config.width+' × '+config.height;
      const render=async i=>{
        const time=i*s.fps/config.framerate;
        const sample=time<idleEnd?loginFrameSample(time,world.idleLoop):loginFrameSample(s.click+time-idleEnd,null,s.end);
        frame=sample.frame;world.nextFrame=sample.next;world.frameMix=sample.mix;world.environmentElapsed=time;
        environmentTime=Math.min(time,idleEnd+s.end-s.click)/s.fps;
        if(world.effects){
          await Promise.all(world.effects.prepare(frame));
          if(!world.effects.ready(frame))throw Error('An animated effect could not be loaded.');
        }
        signal.throwIfAborted();
        stage.setFrame(frame,sample.next,sample.mix);renderer.render(false);
        return capture();
      };
      const blob=await LoginSceneVideo.encode(config,count,render,n=>{videoProgress.value=n;},
        ()=>{note.textContent=tr('Finishing video…');},signal);
      signal.throwIfAborted();
      const url=URL.createObjectURL(blob), link=document.createElement('a');
      const seasonName=scene.season.toLowerCase().replaceAll(' ','-');
      const variantName=scene.hasVariants?'-variant-'+scene.variantNumber:'';
      link.href=url;link.download='login-'+seasonName+'-scene-'+scene.sceneNumber+variantName+'-'+config.height+'p.mp4';
      document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
      note.textContent=tr('Download started.')+' '+link.download;
    }catch(e){
      note.textContent=signal.aborted?tr('Export cancelled.'):tr('Video export failed.')+' '+e.message;
      if(!signal.aborted)console.error(e);
    }finally{
      const now=performance.now(), pause=now-pausedAt;
      epoch+=pause+(waitSince===null?0:Math.max(0,pausedAt-waitSince));
      frame=previousFrame;environmentTime=previousTime;waitSince=null;preparedFrame=-1;last=-1;
      exportJob=null;videoProgress.hidden=cancelVideo.hidden=true;
      music?.hold('export',false);
      controls(false);paint(now);
    }
  };
  cancelVideo.onclick=()=>{cancelVideo.disabled=true;exportJob?.abort();};
  window.addEventListener('pagehide',()=>exportJob?.abort());
  async function switchLook(key){
    const previous=appearance;
    try{await dress(key);carryLook=true;}catch(e){
      if(previous && previous!==key){await dress(previous);error(e);}
      else{phase='loading';select.disabled=file.disabled=false;button.disabled=true;error(e);}
    }
  }
  select.onchange=()=>switchLook(select.value);
  async function nameCatalogue(index){
    // Older packs get season names from the player and scene numbers from their IDs.
    let fallback;
    if(!index.seasonTitles){
      try{
        const response=await fetch('login-scene-titles.json');
        if(response.ok)fallback=await response.json();
      }catch{}
    }
    const counts=new Map();
    const seasons=index.seasonTitles || fallback?.seasons || {};
    return index.scenes.map(s=>{
      const number=(counts.get(s.season)||0)+1;
      counts.set(s.season,number);
      const parts=/^ep\d+_(\d+)([a-z]?)$/.exec(s.id);
      const sceneNumber=s.sceneNumber ?? (parts?Number(parts[1]):number);
      const variantNumber=s.variantNumber ?? (parts?.[2]?parts[2].charCodeAt(0)-96:1);
      const hasVariants=!!parts?.[2] || variantNumber>1;
      let title=tr('Scene')+' '+sceneNumber;
      if(hasVariants)title+=' · '+tr('Variant')+' '+variantNumber;
      const season=seasons[s.season]?.[language] || seasons[s.season]?.en;
      const order=/^Season (\d+)$/.exec(s.season);
      const seasonLabel=season && order ? order[1]+' · '+season : season || tr(s.season);
      return {...s,sceneNumber,variantNumber,hasVariants,displayTitle:title,seasonLabel};
    });
  }
  function updateNavigation(){
    seasonSelect.disabled=!!exportJob||seasonSelect.length<2;
    sceneSelect.disabled=!!exportJob||sceneSelect.length<2;
    variantSelect.disabled=!!exportJob||variantSelect.length<2;
    previous.disabled=!!exportJob||sceneIndex<=0;
    nextScene.disabled=!!exportJob||sceneIndex<0||sceneIndex>=catalogue.length-1;
  }
  function navigateTo(id){
    if(exportJob||!id||id===scene.id)return;
    const next=new URL(location.href);
    next.searchParams.set('scene',id);
    if(appearance){
      if(carryLook)next.searchParams.set('look',JSON.stringify(choices.get(appearance)));
      else next.searchParams.delete('look');
    }
    if(resolution.value==='auto')next.searchParams.delete('resolution');else next.searchParams.set('resolution',resolution.value);
    location.assign(next);
  }
  seasonSelect.onchange=()=>navigateTo(catalogue.find(s=>s.season===seasonSelect.value)?.id);
  sceneSelect.onchange=()=>navigateTo(catalogue.find(s=>s.season===scene.season && String(s.sceneNumber)===sceneSelect.value)?.id);
  variantSelect.onchange=()=>navigateTo(variantSelect.value);
  previous.onclick=()=>navigateTo(catalogue[sceneIndex-1]?.id);
  nextScene.onclick=()=>navigateTo(catalogue[sceneIndex+1]?.id);
  window.addEventListener('pageshow',event=>{
    if(event.persisted && scene){
      seasonSelect.value=scene.season;sceneSelect.value=String(scene.sceneNumber);variantSelect.value=scene.id;
      initializeMusic();
    }
  });
  file.onchange=async()=>{
    const chosen=file.files[0];if(!chosen)return;
    try{
      const data=JSON.parse(await chosen.text()),look=normalize(data);
      const key='import-'+choices.size;add(key,data.displayName||chosen.name,look,'Imported looks');await switchLook(key);
    }catch(e){error(e);}finally{file.value='';}
  };
  try{
    const response=await fetch(base+'scenes/worlds.json');
    const index=response.ok?await response.json():{scenes:response.status===404?[{id:'ep7_02b',season:'Season 7',folder:'ep7_02b/palace/',merlin:true}]:[]};
    catalogue=await nameCatalogue(index);
    const defaultScene=catalogue.find(s=>s.season==='Starter') || catalogue[0];
    sceneIndex=catalogue.findIndex(s=>s.id===(params.get('scene')||defaultScene?.id));
    scene=catalogue[sceneIndex];
    if(!scene)throw Error('This WebGL scene is unavailable.');
    initializeMusic();
    for(const [key,label] of new Map(catalogue.map(s=>[s.season,s.seasonLabel])))seasonSelect.add(new Option(label,key));
    const seasonScenes=catalogue.filter(s=>s.season===scene.season);
    for(const number of new Set(seasonScenes.map(s=>s.sceneNumber)))sceneSelect.add(new Option(String(number),String(number)));
    const variants=seasonScenes.filter(s=>s.sceneNumber===scene.sceneNumber);
    for(const s of variants)variantSelect.add(new Option(String(s.variantNumber),s.id));
    variantSelect.closest('label').hidden=variants.length<2;
    seasonSelect.value=scene.season;sceneSelect.value=String(scene.sceneNumber);variantSelect.value=scene.id;
    updateNavigation();folder=base+'scenes/'+scene.folder;
    document.title=scene.displayTitle+' · '+scene.seasonLabel+' · '+tr('Login scenes');
    canvas.setAttribute('aria-label',scene.displayTitle);
    for(const [button,target] of [[previous,catalogue[sceneIndex-1]],[nextScene,catalogue[sceneIndex+1]]]){
      const action=button.getAttribute('aria-label');
      button.title=target?action+' · '+target.seasonLabel+' · '+target.displayTitle:action;
      button.setAttribute('aria-label',button.title);
    }
    if(scene.merlin){
      const settings=$('scene-settings'), panel=$('lookTools');
      settings.hidden=false;
      if(window.frameElement && params.get('embedded')==='wardrobe'){
        const host=window.frameElement;
        const publish=active=>host.dispatchEvent(new CustomEvent('tea-scene-merlin-controls',{detail:{panel,settings,active}}));
        publish(true);
        window.addEventListener('pagehide',()=>publish(false));
        window.addEventListener('pageshow',event=>{if(event.persisted)publish(true);});
      }
    }
    renderer=new FullWardrobe(canvas);renderer.sceneFootprints=true;
    if(scene.merlin)W3DFormats.warm?.();
    stage=new SceneStage(renderer);world=new PalaceWorld(renderer);
    const draws=renderer.draws.bind(renderer);
    renderer.draws=view=>!scene.merlin||stage.stage?.visible?.[frame]===0?[]:draws(view);
    world.invalidate=()=>{last=-1;};
    const gl=renderer.gl, textureLimit=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const viewport=gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    maxWidth=Math.min(maxWidth,textureLimit,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),viewport[0],Math.floor(viewport[1]*16/9));
    if(textureLimit<3840)highLighting='unavailable';
    for(const option of resolution.options){
      if(option.value==='auto')continue;
      option.disabled=Number(option.value)*16/9>maxWidth;
      if(!option.disabled && option.value===params.get('resolution'))resolution.value=option.value;
    }
    // The scene keeps loading while the looks are read; dress() waits for the parts it needs.
    let sceneKnown;
    const manifestRead=new Promise(resolve=>sceneKnown=resolve);
    worldLoaded=world.load(folder,scene.idleLoopFrames,scene.idleBlendFrames,scene.worldManifest,scene.idleEnvironmentLoop,sceneKnown);
    worldLoaded.catch(()=>{}); // dress() reports it.
    worldScene=Promise.race([manifestRead,worldLoaded]);
    const [, presetData, saved]=await Promise.all([renderer.openCatalog(base),
      fetch(base+'scenes/presets.json').then(r=>{if(!r.ok)throw Error('Could not load wardrobe presets.');return r.json();}),localLooks()]);
    presets=presetData.presets;
    let initial;
    if(params.has('look')){const look=normalize(JSON.parse(params.get('look')));add('wardrobe',tr('From the wardrobe'),look,'Wardrobe');initial='wardrobe';}
    for(const row of saved){
      if(!row.recipe?.avatarIds?.outfit&&!presets.some(p=>p.id===row.recipe?.sourcePreset&&p.gender===row.gender))continue;
      add(row.id,row.displayName,normalize(row),'Saved looks');initial ||= row.id;
    }
    carryLook=!!initial;
    for(const p of presets){
      add(p.id,p.name+' · '+p.gender,{gender:p.gender,sel:p.recipe},p.groupName);
      const group=scene.id.startsWith('ep')?'s'+scene.id.slice(2).split('_')[0].padStart(2,'0'):'default';
      if(p.group===group&&p.gender==='female'&&p.option===1)initial ||= p.id;
    }
    await dress(initial || choices.keys().next().value);requestAnimationFrame(tick);
    if(exportPanel.open)exportPanel.dispatchEvent(new Event('toggle'));
  }catch(e){error(e);}
})();
