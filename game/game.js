'use strict';
/* ================= ETSU TOWN — Survival Adventure ================= */
const $=id=>document.getElementById(id);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const dist2d=(ax,az,bx,bz)=>Math.hypot(ax-bx,az-bz);
/* Seeded RNG (mulberry32): environment placement, colours, scales and
   rotations are reproducible every load. Gameplay chance (drops etc.)
   still uses Math.random directly. */
let _seed=0xE7501234;
function srand(){_seed|=0;_seed=_seed+0x6D2B79F5|0;let t=Math.imul(_seed^_seed>>>15,1|_seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;}
const rand=(a,b)=>a+srand()*(b-a);
const decorBatches=[]; // decorative InstancedMesh -> chunked for distance culling
const decorChunks=[];  // {mesh,cx,cz,r} filled by chunkifyDecor()
const gatherChunks=[]; // gatherable tree/rock/iron chunks, same culling
let instBatch=true;    // initial population: needsUpdate once per batch/chunk, not per instance
function registerDecor(m,noShadow){m.userData.noShadow=!!noShadow;decorBatches.push(m);return m;}
const QS=new URLSearchParams(location.search);

/* ---------- Renderer / Scene ---------- */
const renderer=new THREE.WebGLRenderer({canvas:$('c'),antialias:false,powerPreference:'high-performance',stencil:false});
renderer.setPixelRatio(Math.min(devicePixelRatio||1,1));
const RENDER_SCALE=0.8; // ChatGPT/A06: 30fps target
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=THREE.PCFShadowMap;
renderer.outputEncoding=THREE.sRGBEncoding;
const scene=new THREE.Scene();
scene.background=new THREE.Color(0x8fd3f4);
scene.fog=new THREE.Fog(0xbfe3f2,78,215);
const camera=new THREE.PerspectiveCamera(58,1,0.1,400);
function resize(){renderer.setSize(Math.floor(innerWidth*RENDER_SCALE),Math.floor(innerHeight*RENDER_SCALE),false);$('c').style.width=innerWidth+'px';$('c').style.height=innerHeight+'px';camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();}
addEventListener('resize',resize);resize();

scene.add(new THREE.HemisphereLight(0xd8f0ff,0x5f9e46,0.86));
scene.add(new THREE.AmbientLight(0xfff4e0,0.16));
const sun=new THREE.DirectionalLight(0xfff0c8,1.32);
sun.position.set(60,90,35);sun.castShadow=true;
sun.shadow.mapSize.set(1024,1024);
sun.shadow.camera.left=-32;sun.shadow.camera.right=32;sun.shadow.camera.top=32;sun.shadow.camera.bottom=-32;
sun.shadow.camera.far=260;sun.shadow.bias=-0.00045;sun.shadow.normalBias=0.025;
scene.add(sun);scene.add(sun.target);

/* ---------- Material / geometry caches ---------- */
const matCache={};
function M(color,opts){const k=color+JSON.stringify(opts||{});if(!matCache[k]){const o=Object.assign({},opts||{});o.color=new THREE.Color(color).convertSRGBToLinear();if(o.emissive!==undefined)o.emissive=new THREE.Color(o.emissive).convertSRGBToLinear();matCache[k]=new THREE.MeshLambertMaterial(o);}return matCache[k];}
/* Phase 2.4: Poly Haven CC0 PBR texture sets (512px, game/textures/) */
const _texLoader=new THREE.TextureLoader();
function pbrTex(name,srgb){
  const t=_texLoader.load('textures/'+name);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=2;
  if(srgb)t.encoding=THREE.sRGBEncoding;
  return t;
}
function pbrMat(set,tint){
  return new THREE.MeshStandardMaterial({
    map:pbrTex(set+'-diff.jpg',true),normalMap:pbrTex(set+'-nor.jpg'),
    roughnessMap:pbrTex(set+'-rough.jpg'),
    color:tint===undefined?0xffffff:tint,roughness:1,metalness:0});
}
const MAT={
  ground:pbrMat('grass'),forest:pbrMat('forestfloor'),path:pbrMat('path'),
  stone:pbrMat('stonewall'),wood:pbrMat('wood'),cliff:pbrMat('cliff',0xcfd8e2),
};
const _wallMats={},_roofMats={};
function lighten(hex,f){
  const c=new THREE.Color(hex);c.lerp(new THREE.Color(0xffffff),f);return c;
}
function wallMat(color){
  if(!_wallMats[color])_wallMats[color]=pbrMat('stonewall',lighten(color,0.45));
  return _wallMats[color];
}
function roofMat(color){
  if(!_roofMats[color])_roofMats[color]=pbrMat('roof',lighten(color,0.38));
  return _roofMats[color];
}
function uvScale(geo,su,sv){
  const uv=geo.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*su,uv.getY(i)*sv);
  return geo;
}
const geoCache={};
function boxGeo(w,h,d){const k='b'+w+','+h+','+d;if(!geoCache[k])geoCache[k]=new THREE.BoxGeometry(w,h,d);return geoCache[k];}
function box(parent,w,h,d,color,x,y,z,ry){
  const m=new THREE.Mesh(boxGeo(w,h,d),(color&&color.isMaterial)?color:M(color));
  m.position.set(x,y,z);if(ry)m.rotation.y=ry;
  m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
}
function cyl(parent,rt,rb,h,color,x,y,z,seg){
  const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg||10),(color&&color.isMaterial)?color:M(color));
  m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
}
function sph(parent,r,color,x,y,z,sx,sy,sz){
  const m=new THREE.Mesh(new THREE.SphereGeometry(r,14,11),M(color));
  m.position.set(x,y,z);m.scale.set(sx||1,sy||1,sz||1);
  m.castShadow=true;parent.add(m);return m;
}
function cone(parent,r,h,color,x,y,z,seg){
  const m=new THREE.Mesh(new THREE.ConeGeometry(r,h,seg||10),(color&&color.isMaterial)?color:M(color));
  m.position.set(x,y,z);m.castShadow=true;parent.add(m);return m;
}
function labelSprite(text,scale,fg,bg){
  const cv=document.createElement('canvas');cv.width=256;cv.height=64;
  const g=cv.getContext('2d');
  if(bg){g.fillStyle=bg;g.beginPath();g.roundRect?g.roundRect(28,8,200,48,16):g.rect(28,8,200,48);g.fill();}
  g.font='900 34px Arial';g.textAlign='center';g.textBaseline='middle';
  g.lineWidth=7;g.strokeStyle='rgba(0,0,0,.55)';g.strokeText(text,128,34);
  g.fillStyle=fg||'#fff';g.fillText(text,128,34);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(cv),transparent:true,depthWrite:false}));
  sp.scale.set(scale||3,(scale||3)/4,1);return sp;
}
function signTexture(text,bg,fg){
  const cv=document.createElement('canvas');cv.width=512;cv.height=128;
  const g=cv.getContext('2d');
  g.fillStyle=bg;g.fillRect(0,0,512,128);
  g.strokeStyle=fg;g.lineWidth=10;g.strokeRect(8,8,496,112);
  g.font='900 58px Georgia,serif';g.textAlign='center';g.textBaseline='middle';
  g.fillStyle=fg;g.fillText(text,256,68);
  const t=new THREE.CanvasTexture(cv);t.encoding=THREE.sRGBEncoding;return t;
}

/* ---------- Colliders (OBB) ---------- */
const colliders=[]; // {x,z,hw,hd,cos,sin}
function addCollider(x,z,hw,hd,rotY){
  colliders.push({x,z,hw,hd,cos:Math.cos(-(rotY||0)),sin:Math.sin(-(rotY||0))});
}
const circleColliders=[]; // {x,z,r}
function resolveCollisions(p,r){
  for(const c of colliders){
    let dx=p.x-c.x,dz=p.z-c.z;
    if(Math.abs(dx)>c.hw+c.hd+3||Math.abs(dz)>c.hw+c.hd+3)continue;
    const lx=dx*c.cos-dz*c.sin, lz=dx*c.sin+dz*c.cos;
    const qx=clamp(lx,-c.hw,c.hw), qz=clamp(lz,-c.hd,c.hd);
    let ddx=lx-qx, ddz=lz-qz; const d2=ddx*ddx+ddz*ddz;
    if(d2<r*r){
      let nlx,nlz;
      if(d2>1e-6){const d=Math.sqrt(d2);nlx=qx+ddx/d*r;nlz=qz+ddz/d*r;}
      else{ // inside: push out smallest side
        const px=c.hw-Math.abs(lx), pz=c.hd-Math.abs(lz);
        if(px<pz){nlx=(lx>0?c.hw+r:-c.hw-r);nlz=lz;}else{nlx=lx;nlz=(lz>0?c.hd+r:-c.hd-r);}
      }
      const ic=Math.cos(0),rc=c.cos,rs=c.sin;
      // inverse rotate (rotate by +rotY): local->world uses transpose
      p.x=c.x+(nlx*rc+nlz*rs); p.z=c.z+(-nlx*rs+nlz*rc);
    }
  }
  for(const c of circleColliders){
    const dx=p.x-c.x,dz=p.z-c.z,d=Math.hypot(dx,dz),min=c.r+r;
    if(d<min&&d>1e-4){p.x=c.x+dx/d*min;p.z=c.z+dz/d*min;}
  }
  const dc=Math.hypot(p.x,p.z);
  if(dc>118){p.x*=118/dc;p.z*=118/dc;}
}

/* ---------- Ground, paths, plaza ---------- */
const world=new THREE.Group();scene.add(world);
(function ground(){
  const cv=document.createElement('canvas');cv.width=cv.height=512; // 512 ground: 1.0MB RGBA, clearer close-up
  const g=cv.getContext('2d');g.fillStyle='#5faf45';g.fillRect(0,0,512,512);
  for(let i=0;i<70;i++){g.fillStyle=['rgba(74,150,52,.55)','rgba(126,196,84,.45)','rgba(96,168,62,.5)','rgba(150,190,92,.32)'][i%4];
    g.beginPath();g.ellipse(srand()*512,srand()*512,36+srand()*84,20+srand()*52,srand()*3,0,7);g.fill();}
  for(let i=0;i<16000;i++){g.fillStyle=['#4f9c39','#6fc455','#57ab40','#83d465','#3f8f33'][i%5];
    g.fillRect(srand()*512,srand()*512,2,5+srand()*7);}
  for(let i=0;i<700;i++){g.fillStyle='rgba(214,196,140,.35)';g.fillRect(srand()*512,srand()*512,3,3);}
  const forestFloor=new THREE.Mesh(uvScale(new THREE.CircleGeometry(125,48),42,42),MAT.forest);
  forestFloor.rotation.x=-Math.PI/2;forestFloor.position.y=0.005;forestFloor.receiveShadow=true;world.add(forestFloor);
  const ground=new THREE.Mesh(uvScale(new THREE.CircleGeometry(90,48),46,46),MAT.ground);
  ground.rotation.x=-Math.PI/2;ground.position.y=0.012;ground.receiveShadow=true;world.add(ground);
  // plaza
  const pcv=document.createElement('canvas');pcv.width=pcv.height=256;
  const pg=pcv.getContext('2d');pg.fillStyle='#c9b18c';pg.fillRect(0,0,256,256);
  pg.strokeStyle='#a98f66';pg.lineWidth=4;
  for(let i=0;i<=4;i++){pg.beginPath();pg.moveTo(i*64,0);pg.lineTo(i*64,256);pg.stroke();pg.beginPath();pg.moveTo(0,i*64);pg.lineTo(256,i*64);pg.stroke();}
  const plaza=new THREE.Mesh(uvScale(new THREE.CircleGeometry(15,36),9,9),MAT.path);
  plaza.rotation.x=-Math.PI/2;plaza.position.y=0.03;plaza.receiveShadow=true;world.add(plaza);
  // dirt paths
  const scv=document.createElement('canvas');scv.width=scv.height=256;
  const sg=scv.getContext('2d');sg.fillStyle='#b49b72';sg.fillRect(0,0,256,256);
  for(let ry2=0;ry2<6;ry2++)for(let rx=0;rx<6;rx++){
    sg.fillStyle=['#cbb287','#bfa478','#d6bf96','#c2a87e'][(rx+ry2)%4];
    sg.beginPath();sg.ellipse(rx*43+22+(ry2%2)*10,ry2*43+22,19,16,0,0,7);sg.fill();
    sg.strokeStyle='rgba(120,96,62,.65)';sg.lineWidth=3;sg.stroke();}
  for(let i=0;i<700;i++){sg.fillStyle='rgba(90,70,45,.25)';sg.fillRect(srand()*256,srand()*256,2,2);}
  const stex=new THREE.CanvasTexture(scv);stex.wrapS=stex.wrapT=THREE.RepeatWrapping;stex.encoding=THREE.sRGBEncoding;stex.anisotropy=2;
  function path(x,z,w,l,ry){
    const p=new THREE.Mesh(uvScale(new THREE.PlaneGeometry(w,l),Math.max(1,w/3.2),Math.max(1,l/3.2)),MAT.path);
    p.rotation.x=-Math.PI/2;p.rotation.z=ry||0;p.position.set(x,0.025,z);p.receiveShadow=true;world.add(p);
  }
  path(0,26,5,34,0);            // south gate road
  path(0,-24,5,20,0);           // to town hall
  path(-24,0,5,34,Math.PI/2);   // west
  path(24,0,5,34,Math.PI/2);    // east
  path(0,44,4.4,22,0);          // outside south
})();

/* ---------- Water: waterfall -> pond -> river -> lake ---------- */
const waterMats=[];
function waterMat(){
  const cv=document.createElement('canvas');cv.width=cv.height=256; // water 256 (x~11 mats=2.9MB) vs 512 would be 11.5MB - not worth it
  const g=cv.getContext('2d');g.scale(2,2);g.fillStyle='#2ea8e0';g.fillRect(0,0,128,128);
  g.strokeStyle='rgba(255,255,255,.75)';g.lineWidth=4;g.lineCap='round';
  for(let i=0;i<22;i++){const y=srand()*128,x=srand()*90;g.beginPath();g.moveTo(x,y);g.lineTo(x+18+srand()*22,y);g.stroke();}
  g.fillStyle='rgba(20,110,170,.35)';
  for(let i=0;i<18;i++){g.beginPath();g.ellipse(srand()*128,srand()*128,16,5,0,0,7);g.fill();}
  const tex=new THREE.CanvasTexture(cv);tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.encoding=THREE.sRGBEncoding;
  const m=new THREE.MeshPhongMaterial({map:tex,transparent:true,opacity:0.9,shininess:90,specular:new THREE.Color(0xbfeaff)});
  waterMats.push(tex);return m;
}
const riverPts=[[-38,-36],[-27,-24],[-28,-6],[-20,12],[-4,24],[16,33],[38,43],[52,50]];
(function water(){
  // pond
  const pond=new THREE.Mesh(new THREE.CircleGeometry(10.5,28),waterMat());
  pond.rotation.x=-Math.PI/2;pond.position.set(-45,0.06,-43);world.add(pond);
  const pondRim=new THREE.Mesh(new THREE.RingGeometry(10.3,11.6,28),M(0xe6d29a));
  pondRim.rotation.x=-Math.PI/2;pondRim.position.set(-45,0.04,-43);pondRim.receiveShadow=true;world.add(pondRim);
  // lake
  const lake=new THREE.Mesh(new THREE.CircleGeometry(17,32),waterMat());
  lake.rotation.x=-Math.PI/2;lake.position.set(64,0.06,58);world.add(lake);
  const lakeRim=new THREE.Mesh(new THREE.RingGeometry(16.8,18.6,32),M(0xe6d29a));
  lakeRim.rotation.x=-Math.PI/2;lakeRim.position.set(64,0.04,58);lakeRim.receiveShadow=true;world.add(lakeRim);
  // river segments
  for(let i=0;i<riverPts.length-1;i++){
    const [ax,az]=riverPts[i],[bx,bz]=riverPts[i+1];
    const len=dist2d(ax,az,bx,bz)+3;
    const seg=new THREE.Mesh(new THREE.PlaneGeometry(5.4,len),waterMat());
    seg.rotation.x=-Math.PI/2;seg.rotation.z=Math.atan2(bx-ax,bz-az)+Math.PI;
    seg.position.set((ax+bx)/2,0.05,(az+bz)/2);world.add(seg);
    const bank=new THREE.Mesh(new THREE.PlaneGeometry(7.2,len),M(0xe0cb96));
    bank.rotation.x=-Math.PI/2;bank.rotation.z=seg.rotation.z;
    bank.position.set((ax+bx)/2,0.035,(az+bz)/2);bank.receiveShadow=true;world.add(bank);
  }
  // bridge where south road crosses river (~ -4,24 -> 16,33 crosses x=0 near z=26)
  const bridge=new THREE.Group();bridge.position.set(1,0,26.5);bridge.rotation.y=0.42;world.add(bridge);
  for(let i=-4;i<=4;i++)box(bridge,4.6,0.22,0.85,MAT.wood,0,0.35+Math.cos(i/4*Math.PI/2)*0.35,i*0.92);
  box(bridge,0.22,0.9,8.4,0x7c5226,-2.2,0.95,0);box(bridge,0.22,0.9,8.4,0x7c5226,2.2,0.95,0);
  circleColliders.push({x:-45,z:-43,r:8.6},{x:64,z:58,r:15});
})();

/* mountains + waterfall */
let waterfallTex;
(function mountains(){
  const rock=0x8d99a6,snow=0xffffff;
  function mountain(x,z,r,h){
    cone(world,r,h,MAT.cliff,x,h/2-1,z,7);
    cone(world,r*0.42,h*0.4,snow,x,h-1-h*0.2+0.4,z,7);
    circleColliders.push({x,z,r:r*0.72});
  }
  mountain(-66,-66,26,42);          // waterfall mountain
  mountain(-95,-30,20,30);mountain(-88,38,22,34);mountain(30,-92,24,36);
  mountain(88,-48,22,32);mountain(98,18,20,28);mountain(-30,95,22,30);mountain(38,98,18,24);
  // waterfall sheet from mountain to pond
  const cv=document.createElement('canvas');cv.width=128;cv.height=256;
  const g=cv.getContext('2d');g.fillStyle='rgba(120,205,245,.85)';g.fillRect(0,0,128,256);
  g.strokeStyle='rgba(255,255,255,.9)';g.lineWidth=5;g.lineCap='round';
  for(let i=0;i<26;i++){const x=srand()*128,y=srand()*200;g.beginPath();g.moveTo(x,y);g.lineTo(x,y+44);g.stroke();}
  waterfallTex=new THREE.CanvasTexture(cv);waterfallTex.wrapS=waterfallTex.wrapT=THREE.RepeatWrapping;
  const fall=new THREE.Mesh(new THREE.PlaneGeometry(7,30),
    new THREE.MeshBasicMaterial({map:waterfallTex,transparent:true,opacity:0.92,side:THREE.DoubleSide}));
  fall.position.set(-49.5,13,-49.5);fall.rotation.y=Math.PI/4;fall.rotation.x=0.30;fall.scale.set(1.25,1.05,1);world.add(fall);
  const fall2=fall.clone();fall2.scale.set(0.7,0.85,1);fall2.position.set(-52.5,10.5,-46.5);fall2.rotation.y=Math.PI/4+0.5;world.add(fall2);const fall3=fall.clone();fall3.scale.set(0.7,0.85,1);fall3.position.set(-46.5,10.5,-52.5);fall3.rotation.y=Math.PI/4-0.5;world.add(fall3);
  // foam
  for(let i=0;i<9;i++)sph(world,rand(0.7,1.5),0xffffff,-50+rand(-3.4,3.4),0.35,-50+rand(-3.4,3.4),1,0.45,1);
})();

/* clouds */
const clouds=[];
(function makeClouds(){
  for(let i=0;i<14;i++){
    const c=new THREE.Group();
    const n=3+(srand()*3|0);
    for(let j=0;j<n;j++){const s=sph(c,rand(2.4,4.4),0xffffff,j*3.2-n*1.6,rand(-0.5,0.7),rand(-1.4,1.4),1,0.55,1);s.castShadow=false;s.material=M(0xffffff,{transparent:true,opacity:0.92});}
    c.position.set(rand(-130,130),rand(38,55),rand(-130,130));
    world.add(c);clouds.push(c);
  }
})();

/* ---------- Buildings with real interiors ---------- */
const houses=[]; // {x,z,hw,hd,rot,roof,name}
const beds=[];   // {x,z}
function furniture(g,w,d,kind){
  // floor + rug
  const fl=new THREE.Mesh(new THREE.PlaneGeometry(w-0.3,d-0.3),M(0xb5854e));
  fl.rotation.x=-Math.PI/2;fl.position.y=0.06;fl.receiveShadow=true;g.add(fl);
  box(g,w*0.45,0.06,d*0.4,kind==='bank'?0x8a2f2f:0xa83a4a,0,0.1,0.4).castShadow=false;
  if(kind==='hall'){
    box(g,5.6,0.25,1.6,0x7c5226,0,0.95,-0.6);                 // long table
    box(g,0.3,0.9,1.3,0x65401c,-2.5,0.45,-0.6);box(g,0.3,0.9,1.3,0x65401c,2.5,0.45,-0.6);
    for(let i=-2;i<=2;i++){box(g,0.7,0.9,0.25,0x8a5a24,i*1.25,0.55,0.75);box(g,0.7,0.9,0.25,0x8a5a24,i*1.25,0.55,-1.95);}
    box(g,2.6,1.5,0.8,0x5a3418,0,0.75,-d/2+1.1);               // mayor desk
    // banners
    [-3.4,3.4].forEach(x=>{const b=box(g,1.1,2.6,0.08,0xb03040,x,2.6,-d/2+0.45);b.castShadow=false;
      box(g,0.7,0.7,0.1,0xffd76a,x,2.9,-d/2+0.45).castShadow=false;});
    cyl(g,0.16,0.16,0.5,0xffd76a,-1,1.45,-d/2+1.1,8);cyl(g,0.16,0.16,0.5,0xffd76a,1,1.45,-d/2+1.1,8);
  }else if(kind==='bank'){
    box(g,4.6,1.15,0.9,0x6b4a24,0,0.58,-1.2);                 // counter
    box(g,4.8,0.16,1.1,0x8a6a34,0,1.22,-1.2);
    for(let i=0;i<3;i++){cone(g,0.38,0.45,0xffd76a,-1.6+i*1.6,1.52,-1.2,10);} // gold piles
    box(g,1.8,1.7,0.8,0x4a4f57,2.6,0.85,-d/2+1);               // safe
    cyl(g,0.34,0.34,0.16,0xd8dde2,2.6,0.95,-d/2+1.45,14).rotation.x=Math.PI/2;
    box(g,2.4,1.9,0.5,0x7c5226,-2.8,0.95,-d/2+0.75);           // shelves
    for(let i=0;i<6;i++)box(g,0.32,0.5,0.34,[0xb03040,0x2c6e9e,0x3f9e2c,0xf5a623,0x7a4a9e,0xd94f1e][i],-3.6+i*0.36,1.35,-d/2+0.78);
  }else{
    // bed
    const bx=-w/2+1.5,bz=-d/2+1.5;
    box(g,1.5,0.45,2.5,0x7c5226,bx,0.3,bz);
    box(g,1.35,0.3,2.3,0x4a7ec2,bx,0.62,bz+0.05);
    box(g,1.1,0.22,0.6,0xffffff,bx,0.72,bz-0.8);
    box(g,1.5,1.0,0.18,0x65401c,bx,0.6,bz-1.25);
    // table + chairs + lamp
    box(g,1.9,0.16,1.2,0x9a6a38,1.2,0.85,0.6);
    [[0.45,0.15],[1.95,0.15],[0.45,1.05],[1.95,1.05]].forEach(p=>box(g,0.14,0.85,0.14,0x7c5226,p[0],0.42,p[1]));
    box(g,0.55,0.7,0.55,0x8a5a24,1.2,0.4,1.75);box(g,0.55,0.7,0.55,0x8a5a24,1.2,0.4,-0.55);
    cyl(g,0.14,0.2,0.4,0xffc65c,1.2,1.12,0.6,8);
    // fireplace
    box(g,1.5,1.7,0.7,0x9a8d84,w/2-1.1,0.85,-d/2+0.7);
    const fire=box(g,0.85,0.7,0.3,0xff7a26,w/2-1.1,0.45,-d/2+1.02);fire.material=M(0xff7a26,{emissive:0xcc4400});fire.castShadow=false;
    // shelf with books + pots
    box(g,1.7,1.8,0.45,0x7c5226,-w/2+1.15,0.9,d/2-1.15);
    for(let i=0;i<5;i++)box(g,0.26,0.55,0.3,[0xb03040,0x2c6e9e,0x3f9e2c,0xf5a623,0x7a4a9e][i],-w/2+0.55+i*0.32,1.25,d/2-1.15);
    cyl(g,0.3,0.24,0.55,0xc25e3a,w/2-0.9,0.28,d/2-1,9);
    sph(g,0.42,0x3f9e2c,w/2-0.9,0.85,d/2-1);
  }
}
function building(x,z,rot,w,d,h,wall,roofColor,kind,name){
  const g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=rot;world.add(g);
  const t=0.28,doorW=kind==='hall'?2.2:1.35;
  const cos=Math.cos(rot),sin=Math.sin(rot);
  function wallSeg(lx,lz,ww,dd){
    box(g,ww,h,dd,wallMat(wall),lx,h/2,lz);
    // local->world
    addCollider(x+lx*cos+lz*sin, z-lx*sin+lz*cos, ww/2, dd/2, rot);
  }
  wallSeg(0,-d/2,w,t);                                   // back
  wallSeg(-w/2,0,t,d);wallSeg(w/2,0,t,d);                // sides
  const segW=(w-doorW)/2;
  wallSeg(-(doorW/2+segW/2),d/2,segW,t);                 // front left
  wallSeg( (doorW/2+segW/2),d/2,segW,t);                 // front right
  box(g,doorW+0.3,h*0.32,t+0.06,wallMat(wall),0,h-h*0.16,d/2);    // lintel
  // timber beams (medieval look)
  [[-w/2+0.1,d/2+0.05],[w/2-0.1,d/2+0.05],[-w/2+0.1,-d/2-0.05],[w/2-0.1,-d/2-0.05]].forEach(p=>box(g,0.3,h,0.3,MAT.wood,p[0],h/2,p[1]));
  box(g,w+0.15,0.3,0.34,0x6b4423,0,h-0.15,d/2+0.04);
  box(g,w+0.15,0.26,0.34,0x6b4423,0,0.35,d/2+0.04);
  // door (open, swung inside) + step
  const door=box(g,doorW*0.92,h*0.66,0.1,MAT.wood,-doorW/2+0.12,h*0.33,d/2-0.75);
  door.rotation.y=1.15;
  sph(g,0.09,0xffd76a,-doorW/2+0.85,h*0.34,d/2-0.28);
  box(g,doorW+0.7,0.18,0.9,0xb8a888,0,0.09,d/2+0.55);
  // windows (glowing)
  const winMat=M(0xffe9a0,{emissive:0x997711});
  function win(lx,lz,ry){
    const f=box(g,0.95,1.05,0.1,0x6b4423,lx,h*0.58,lz);f.rotation.y=ry;
    const gl=new THREE.Mesh(boxGeo(0.78,0.88,0.12),winMat);
    gl.position.set(lx,h*0.58,lz);gl.rotation.y=ry;g.add(gl);
    box(g,0.08,0.88,0.14,0x6b4423,lx,h*0.58,lz).rotation.y=ry;
  }
  win(-w/4-0.4,d/2+0.03,0);win(w/4+0.4,d/2+0.03,0);
  win(-w/2-0.03,0,Math.PI/2);win(w/2+0.03,0,Math.PI/2);
  win(-w/4,-d/2-0.03,0);win(w/4,-d/2-0.03,0);
  // flower boxes
  box(g,1.0,0.28,0.34,0x8a5a24,-w/4-0.4,h*0.58-0.72,d/2+0.22);
  for(let i=0;i<4;i++)sph(g,0.16,[0xff5c8a,0xffd76a,0xff7a4a,0xc27aff][i],-w/4-0.75+i*0.24,h*0.58-0.5,d/2+0.22);
  // roof (pyramid) + chimney
  const roofG=new THREE.Group();g.add(roofG);
  const roof=cone(roofG,Math.hypot(w,d)/2+0.75,h*0.78,roofMat(roofColor),0,h+h*0.39-0.05,0,4);
  roof.rotation.y=Math.PI/4;roof.scale.set(w/Math.hypot(w,d)*1.42,1,d/Math.hypot(w,d)*1.42);
  if(kind==='hall'){
    cyl(roofG,1.05,1.25,3.4,wall,0,h+h*0.72,0,8);
    cone(roofG,1.7,2.6,roofMat(roofColor),0,h+h*0.72+2.9,0,8);
    const pole=cyl(roofG,0.05,0.05,2.2,0xdddddd,0,h+h*0.72+5.2,0,6);
    const flag=box(roofG,1.5,0.85,0.06,0xb03040,0.78,h+h*0.72+5.75,0);flag.castShadow=false;
    houses.flag=flag;
  }else{
    box(roofG,0.62,1.5,0.62,0x9a8d84,w*0.28,h+h*0.42,-d*0.18);
    box(roofG,0.8,0.24,0.8,0x7d7268,w*0.28,h+h*0.42+0.8,-d*0.18);
  }
  // Phase1: stone foundation + corner stones + roof trim + shutters + lantern
  // perimeter foundation strips only (no solid slab over interior floor,
  // front strip split at doorway so threshold stays clear/step height)
  box(g,w+0.5,0.55,0.5,MAT.stone,0,0.27,-d/2);
  box(g,0.5,0.55,d+0.5,MAT.stone,-w/2,0.27,0);
  box(g,0.5,0.55,d+0.5,MAT.stone,w/2,0.27,0);
  const fSeg=(w-doorW)/2;
  // front strips exact: width fSeg, centre +/-(doorW/2+fSeg/2), so inner
  // edge = doorW/2 and outer edge = w/2 (no doorway narrowing/overlap)
  box(g,fSeg,0.55,0.5,MAT.stone,-(doorW/2+fSeg/2),0.27,d/2);
  box(g,fSeg,0.55,0.5,MAT.stone,(doorW/2+fSeg/2),0.27,d/2);
  box(g,w+0.62,0.16,0.62,0x7d766c,0,0.58,-d/2);
  box(g,0.62,0.16,d+0.62,0x7d766c,-w/2,0.58,0);
  box(g,0.62,0.16,d+0.62,0x7d766c,w/2,0.58,0);
  box(g,fSeg,0.16,0.62,0x7d766c,-(doorW/2+fSeg/2),0.58,d/2);
  box(g,fSeg,0.16,0.62,0x7d766c,(doorW/2+fSeg/2),0.58,d/2);
  [[-w/2,d/2],[w/2,d/2],[-w/2,-d/2],[w/2,-d/2]].forEach(p=>{
    for(let i=0;i<3;i++)box(g,0.44,0.34,0.44,0xa8a29a,p[0],0.85+i*(h-1.2)/2,p[1]);});
  box(g,w+0.55,0.22,0.3,roofColor,0,h+0.08,d/2+0.28);
  box(g,w+0.55,0.22,0.3,roofColor,0,h+0.08,-d/2-0.28);
  const ridge=box(g,Math.max(w,d)*0.72,0.24,0.34,0x6b4423,0,h+h*0.78+0.02,0);
  if(d>w)ridge.rotation.y=Math.PI/2;
  [-w/4-1.05,-w/4+0.25,w/4-0.25,w/4+1.05].forEach(x=>{
    box(g,0.34,0.95,0.08,roofColor,x,h*0.58,d/2+0.1);});
  box(g,1.15,0.24,0.5,0x8a5a24,-w/4-0.4,h*0.58+0.66,d/2+0.2);
  box(g,1.15,0.24,0.5,0x8a5a24,w/4+0.4,h*0.58+0.66,d/2+0.2);
  const lant=sph(g,0.2,0xffd76a,doorW/2+0.55,h*0.72,d/2+0.42);
  lant.material=M(0xffd76a,{emissive:0xcc8800});lant.castShadow=false;
  box(g,0.1,0.5,0.1,0x4a4f57,doorW/2+0.55,h*0.72+0.32,d/2+0.42);
  if(kind==='hall'){
    // grand steps + columns + twin banners (visual only, door path stays open)
    box(g,6.4,0.22,1.7,0xb8a888,0,0.11,d/2+1.15);
    box(g,5.2,0.22,1.25,0xc9b896,0,0.3,d/2+0.95);
    [-3.1,3.1].forEach(x=>{
      cyl(g,0.34,0.42,h-0.4,0xe8dcc2,x,(h-0.4)/2+0.5,d/2+0.95,10);
      box(g,0.95,0.3,0.95,0xb03040,x,h+0.12,d/2+0.95);
      const bn=box(g,0.95,2.7,0.08,0xb03040,x*0.62,h-1.15,d/2+0.5);bn.castShadow=false;
      box(g,0.55,0.55,0.1,0xffd76a,x*0.62,h-0.55,d/2+0.5).castShadow=false;
    });
    box(g,7.6,0.42,1.25,0xb03040,0,h+0.32,d/2+0.95);
  }
  furniture(g,w,d,kind);
  if(name){
    const sign=new THREE.Mesh(new THREE.PlaneGeometry(kind==='hall'?5.4:3.6,kind==='hall'?1.35:0.9),
      new THREE.MeshBasicMaterial({map:signTexture(name,'#6b4423','#ffe9b0')}));
    sign.position.set(0,h-0.85,d/2+0.42);g.add(sign);
    box(g,kind==='hall'?5.6:3.8,kind==='hall'?1.5:1.05,0.14,0x54340f,0,h-0.85,d/2+0.33);
  }
  const rec={x,z,hw:w/2,hd:d/2,rot,roof:roofG,name:name||'Ghar',kind};
  houses.push(rec);
  if(kind==='house'){
    const bx=-w/2+1.5,bz=-d/2+1.5;
    beds.push({x:x+bx*cos+bz*sin,z:z-bx*sin+bz*cos});
  }
  return rec;
}
/* Town layout: hall centre-north, bank east, houses around */
building(0,-17,0,13,10,5.2,0xf3e2c2,0xb03040,'hall','TOWN HALL');
building(17,-9,-Math.PI/2,8.5,7,4.2,0xf7ead0,0x2c6e9e,'bank','BANK');
const houseDefs=[
  [-17,-9,Math.PI/2,0xfff2d8,0xd94f1e],[-19,4,Math.PI/2,0xffe8ec,0xc23a5e],
  [-15,16,Math.PI*0.78,0xe8f4ff,0x2c6e9e],[15,7,-Math.PI/2,0xfff6da,0xe08a1e],
  [18,18,-Math.PI*0.72,0xeaffea,0x3f9e2c],[9,-24,0.25,0xfff2d8,0x7a4a9e],
  [-10,-25,-0.2,0xffeedd,0xb03040],[26,-2,-Math.PI/2,0xf3e8ff,0x5a4a9e],
  [-27,-3,Math.PI/2,0xe8fff4,0x1e8a7a],[7,24,Math.PI+0.3,0xfff2d8,0xd94f1e],
  [-8,25,Math.PI-0.25,0xffe8ec,0xc23a5e]
];
houseDefs.forEach(hd=>building(hd[0],hd[1],hd[2],6.6,5.8,3.6,hd[3],hd[4],'house'));

/* fountain in plaza */
(function fountain(){
  cyl(world,2.6,2.9,0.8,0xb8c4cc,0,0.4,2,16);
  const wtr=new THREE.Mesh(new THREE.CircleGeometry(2.45,20),waterMat());
  wtr.rotation.x=-Math.PI/2;wtr.position.set(0,0.72,2);world.add(wtr);
  cyl(world,0.32,0.45,1.7,0x9fb2bc,0,1.2,2,10);
  cyl(world,1.05,0.8,0.35,0xb8c4cc,0,2.05,2,14);
  sph(world,0.4,0xd8f4ff,0,2.5,2);const fw=new THREE.Mesh(new THREE.CircleGeometry(0.88,16),waterMat());fw.rotation.x=-Math.PI/2;fw.position.set(0,2.24,2);world.add(fw);
  circleColliders.push({x:0,z:2,r:3.0});
})();

/* gate + fence + lamps + market stalls */
const lampGlows=[];
(function townDecor(){
  // south gate arch with ETSU TOWN sign
  const gate=new THREE.Group();gate.position.set(0,0,38);world.add(gate);
  box(gate,0.9,6.4,0.9,0x8a5a24,-3.4,3.2,0);box(gate,0.9,6.4,0.9,0x8a5a24,3.4,3.2,0);
  cone(gate,1.15,1.5,0xb03040,-3.4,7.1,0,4).rotation.y=Math.PI/4;
  cone(gate,1.15,1.5,0xb03040,3.4,7.1,0,4).rotation.y=Math.PI/4;
  box(gate,8.6,0.7,0.8,0x6b4423,0,6.1,0);
  const gs=new THREE.Mesh(new THREE.PlaneGeometry(7.6,1.7),
    new THREE.MeshBasicMaterial({map:signTexture('ETSU TOWN','#6b4423','#ffd76a'),side:THREE.DoubleSide}));
  gs.position.set(0,5.0,0);gate.add(gs);
  circleColliders.push({x:-3.4,z:38,r:0.85},{x:3.4,z:38,r:0.85});
  // Phase1: stone gate towers, battlements, banners, torches
  [-4.7,4.7].forEach(x=>{
    cyl(gate,1.25,1.45,6.8,MAT.stone,x,3.4,0,10);
    cyl(gate,1.5,1.5,0.5,0x7d766c,x,6.95,0,10);
    cone(gate,1.75,2.0,roofMat(0xb03040),x,8.15,0,8);
    for(let i=0;i<6;i++){const a=i/6*Math.PI*2;
      box(gate,0.42,0.55,0.42,0xa8a29a,x+Math.sin(a)*1.32,7.35,Math.cos(a)*1.32);}
    const bn=box(gate,0.85,2.3,0.08,0xb03040,x,4.6,1.42);bn.castShadow=false;
    box(gate,0.5,0.5,0.1,0xffd76a,x,5.25,1.42).castShadow=false;
    const fl=sph(gate,0.3,0xffa63e,x>0?x-1.5:x+1.5,4.35,0.75);
    fl.material=M(0xffa63e,{emissive:0xcc5500});fl.castShadow=false;lampGlows.push(fl);
  });
  for(let i=-3;i<=3;i++)box(gate,0.55,0.6,0.55,0xa8a29a,i*1.25,6.75,0);
  // fence ring (gap at south gate + west river side)
  const postGeo=boxGeo(0.22,1.25,0.22);
  const posts=[];
  for(let a=0;a<Math.PI*2;a+=0.045){
    const x=Math.sin(a)*40,z=Math.cos(a)*40;
    if(Math.abs(x)<4.6&&z>34)continue;          // south gate gap
    if(x<-30&&z>-14&&z<20)continue;             // river west gap
    if(nearRiver(x,z,4.6))continue;             // no fence in the river
    posts.push([x,z,a]);
  }
  const inst=new THREE.InstancedMesh(postGeo,M(0x9a6a38),posts.length);
  const mtx=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler(),s=new THREE.Vector3(1,1,1);
  posts.forEach((p,i)=>{e.set(0,p[2],0);q.setFromEuler(e);mtx.compose(new THREE.Vector3(p[0],0.62,p[1]),q,s);inst.setMatrixAt(i,mtx);});
  inst.instanceMatrix.needsUpdate=true;inst.castShadow=false;inst.frustumCulled=false;world.add(inst);registerDecor(inst,true);
  // lamps
  [[-6,12],[6,12],[-12,-2],[12,-2],[-5,-11],[5,-11],[0,32],[-24,10],[24,12]].forEach(p=>{
    cyl(world,0.09,0.13,3.1,0x4a4f57,p[0],1.55,p[1],7);
    const bulb=sph(world,0.34,0xffe9a0,p[0],3.3,p[1]);bulb.material=M(0xffe9a0,{emissive:0xbb8800});bulb.castShadow=false;
    cone(world,0.55,0.5,0x4a4f57,p[0],3.72,p[1],8);
    lampGlows.push(bulb);circleColliders.push({x:p[0],z:p[1],r:0.35});
  });
  // market stalls
  [[-9,9,0.5,0xd94f1e],[9.5,10,-0.5,0x2c6e9e],[-11,-7,1.2,0x3f9e2c]].forEach(st=>{
    const g=new THREE.Group();g.position.set(st[0],0,st[1]);g.rotation.y=st[2];world.add(g);
    box(g,3.0,0.9,1.5,MAT.wood,0,0.65,0);
    [[-1.4,-0.65],[1.4,-0.65],[-1.4,0.65],[1.4,0.65]].forEach(p=>box(g,0.16,2.5,0.16,0x7c5226,p[0],1.25,p[1]));
    const awn=box(g,3.5,0.14,2.1,st[3],0,2.6,0);awn.rotation.x=0.22;
    box(g,3.5,0.14,0.5,0xffffff,0,2.72,-0.55).rotation.x=0.22;
    for(let i=0;i<6;i++)sph(g,0.26,[0xff5c4a,0xffb35c,0x9be15d,0xff5c8a,0xffd76a,0xc27aff][i],-1.2+i*0.48,1.28,rand(-0.35,0.35));
    addCollider(st[0],st[1],1.7,1.0,st[2]);
  });
  // well + crates + barrels
  cyl(world,1.0,1.1,0.9,0xa8a29a,-13,0.45,12,12);
  box(world,0.16,2.2,0.16,0x7c5226,-13.95,1.1,12);box(world,0.16,2.2,0.16,0x7c5226,-12.05,1.1,12);
  cone(world,1.5,0.9,0xb03040,-13,2.6,12,4).rotation.y=Math.PI/4;
  circleColliders.push({x:-13,z:12,r:1.35});
  [[13,15],[13.9,14.2],[-20,10],[21,-15]].forEach(p=>{box(world,0.95,0.95,0.95,0xb5854e,p[0],0.48,p[1],rand(0,1));circleColliders.push({x:p[0],z:p[1],r:0.75});});
  [[12.2,15.8],[-19,11.2],[20,-13.8]].forEach(p=>{cyl(world,0.48,0.48,1.05,0x8a5a24,p[0],0.53,p[1],11);circleColliders.push({x:p[0],z:p[1],r:0.62});});
})();

/* ---------- Nature: trees / rocks / iron (instanced, gatherable) ---------- */
function nearRiver(x,z,d){
  for(let i=0;i<riverPts.length-1;i++){
    const [ax,az]=riverPts[i],[bx,bz]=riverPts[i+1];
    const t=clamp(((x-ax)*(bx-ax)+(z-az)*(bz-az))/((bx-ax)**2+(bz-az)**2),0,1);
    if(dist2d(x,z,ax+(bx-ax)*t,az+(bz-az)*t)<d)return true;
  }
  return dist2d(x,z,-45,-43)<13||dist2d(x,z,64,58)<20;
}
function scatterPos(minR,maxR){
  for(let tries=0;tries<40;tries++){
    const a=srand()*Math.PI*2,r=rand(minR,maxR);
    const x=Math.sin(a)*r,z=Math.cos(a)*r;
    if(nearRiver(x,z,6))continue;
    if(Math.abs(x)<5&&z>0)continue;
    let bad=false;
    for(const h of houses)if(dist2d(x,z,h.x,h.z)<9){bad=true;break;}
    if(!bad)return[x,z];
  }
  return[rand(-90,90),rand(60,95)];
}
const nodes=[]; // {kind,x,z,hp,maxHp,idx,scale,alive,respawnAt,shake}
let treeTrunk,treeLeaf1,treeLeaf2,rockInst,ironRock,ironCry;
const _m4=new THREE.Matrix4(),_q=new THREE.Quaternion(),_e=new THREE.Euler(),_v=new THREE.Vector3(),_s=new THREE.Vector3();
function setInst(inst,i,x,y,z,ry,s,sy){
  _e.set(0,ry||0,0);_q.setFromEuler(_e);_v.set(x,y,z);_s.set(s,sy||s,s);
  _m4.compose(_v,_q,_s);
  // After chunkifyGather(), original index i maps to a chunk mesh+index;
  // harvesting/nodeVisual/respawn keep using the original node idx.
  const map=inst.userData.chunkMap;
  if(map){const t=map[i];t.mesh.setMatrixAt(t.idx,_m4);t.mesh.instanceMatrix.needsUpdate=true;}
  else{inst.setMatrixAt(i,_m4);if(!instBatch)inst.instanceMatrix.needsUpdate=true;}
}
/* Split a gatherable InstancedMesh into 55m chunks for distance culling.
   Preserves geometry/material/colours/shadows and original index mapping. */
function chunkifyGather(inst){
  const arr=inst.instanceMatrix.array,col=inst.instanceColor?inst.instanceColor.array:null;
  const cells={};
  for(let i=0;i<inst.count;i++){
    const x=arr[i*16+12],z=arr[i*16+14];
    const k=Math.floor(x/55)+','+Math.floor(z/55);
    (cells[k]=cells[k]||[]).push(i);
  }
  const map=new Array(inst.count);
  for(const k in cells){
    const idx=cells[k];
    const cm=new THREE.InstancedMesh(inst.geometry,inst.material,idx.length);
    cm.castShadow=inst.castShadow;cm.receiveShadow=inst.receiveShadow;cm.frustumCulled=false;
    let cx=0,cz=0;
    idx.forEach((src,j)=>{
      cm.instanceMatrix.array.set(arr.subarray(src*16,src*16+16),j*16);
      if(col)cm.setColorAt(j,new THREE.Color(col[src*3],col[src*3+1],col[src*3+2]));
      map[src]={mesh:cm,idx:j};
      cx+=arr[src*16+12];cz+=arr[src*16+14];
    });
    cm.instanceMatrix.needsUpdate=true;
    if(cm.instanceColor)cm.instanceColor.needsUpdate=true;
    cx/=idx.length;cz/=idx.length;
    let r=0;for(const src of idx)r=Math.max(r,Math.hypot(arr[src*16+12]-cx,arr[src*16+14]-cz));
    world.add(cm);gatherChunks.push({mesh:cm,cx,cz,r:r+4,src:inst});
  }
  inst.userData.chunkMap=map;
  world.remove(inst);
}
(function nature(){
  const NT=110,NR=42,NI=26;
  treeTrunk=new THREE.InstancedMesh(new THREE.CylinderGeometry(0.32,0.48,2.6,7),M(0x7c5226),NT);
  treeLeaf1=new THREE.InstancedMesh(new THREE.ConeGeometry(2.1,3.6,8),M(0x2f8f3e),NT);
  treeLeaf2=new THREE.InstancedMesh(new THREE.ConeGeometry(1.45,2.7,8),M(0x3fae4e),NT);
  rockInst=new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1.15,0),M(0x9aa4ae),NR);
  ironRock=new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1.25,0),M(0x6e625a),NI);
  ironCry=new THREE.InstancedMesh(new THREE.ConeGeometry(0.34,1.15,6),M(0xf08a2e,{emissive:0x773300}),NI*3);
  [treeTrunk,treeLeaf1,treeLeaf2,rockInst,ironRock,ironCry].forEach(i=>{i.castShadow=true;i.receiveShadow=true;world.add(i);});
  for(let i=0;i<NT;i++){
    const inTown=i<14;
    const [x,z]=inTown?scatterPos(20,36):scatterPos(44,112);
    const s=rand(0.85,1.45),ry=rand(0,6.3);
    nodes.push({kind:'tree',x,z,hp:4,maxHp:4,idx:i,scale:s,ry,alive:true,respawnAt:0,shake:0});
    setInst(treeTrunk,i,x,1.3*s,z,ry,s);setInst(treeLeaf1,i,x,(2.6+1.7)*s,z,ry,s);setInst(treeLeaf2,i,x,(2.6+3.4)*s,z,ry,s);
    circleColliders.push({x,z,r:0.55*s});
  }
  for(let i=0;i<NR;i++){
    const [x,z]=scatterPos(42,112);const s=rand(0.8,1.5),ry=rand(0,6.3);
    nodes.push({kind:'rock',x,z,hp:4,maxHp:4,idx:i,scale:s,ry,alive:true,respawnAt:0,shake:0});
    setInst(rockInst,i,x,0.75*s,z,ry,s,s*0.85);
    circleColliders.push({x,z,r:1.0*s});
  }
  for(let i=0;i<NI;i++){
    const [x,z]=scatterPos(48,112);const s=rand(0.9,1.4),ry=rand(0,6.3);
    nodes.push({kind:'iron',x,z,hp:5,maxHp:5,idx:i,scale:s,ry,alive:true,respawnAt:0,shake:0});
    setInst(ironRock,i,x,0.8*s,z,ry,s,s*0.9);
    for(let j=0;j<3;j++)setInst(ironCry,i*3+j,x+rand(-0.7,0.7)*s,(1.3+rand(0,0.5))*s,z+rand(-0.7,0.7)*s,rand(0,6),s);
    circleColliders.push({x,z,r:1.05*s});
  }
  // flowers + grass tufts + mushrooms (decor)
  const NF=260;
  const flowers=new THREE.InstancedMesh(new THREE.SphereGeometry(0.17,7,6),new THREE.MeshLambertMaterial({color:0xffffff}),NF);
  const cols=[0xff5c8a,0xffd76a,0xff7a4a,0xc27aff,0xffffff,0xff4a4a].map(c=>new THREE.Color(c));
  for(let i=0;i<NF;i++){
    const [x,z]=scatterPos(17,112);
    setInst(flowers,i,x,0.32,z,0,rand(0.8,1.5));
    flowers.setColorAt(i,cols[i%cols.length]);
  }
  if(flowers.instanceColor)flowers.instanceColor.needsUpdate=true;
  flowers.castShadow=false;flowers.frustumCulled=false;world.add(flowers);registerDecor(flowers,true);
  const NG=420;
  const grass=new THREE.InstancedMesh(new THREE.ConeGeometry(0.3,0.85,5),new THREE.MeshLambertMaterial({color:0xffffff}),NG);
  const gcols=[0x4da83e,0x5fbc46,0x3f9e36,0x79cc5e,0x8fae3e].map(c=>new THREE.Color(c));
  for(let i=0;i<NG;i++){const[x,z]=scatterPos(16.5,115);setInst(grass,i,x,0.4,z,rand(0,6),rand(0.8,1.7));grass.setColorAt(i,gcols[i%5]);}
  if(grass.instanceColor)grass.instanceColor.needsUpdate=true;
  grass.castShadow=false;grass.frustumCulled=false;world.add(grass);registerDecor(grass,true);
  // round leafy trees near town (decor, solid)
  [[-30,26],[30,26],[-33,-18],[33,-20],[-24,-32],[24,-33]].forEach(p=>{
    cyl(world,0.42,0.6,3.0,0x7c5226,p[0],1.5,p[1],8);
    sph(world,2.5,0x3fae4e,p[0],4.6,p[1]);sph(world,1.8,0x4fbe5e,p[0]+1.5,3.9,p[1]+0.6);sph(world,1.6,0x2f8f3e,p[0]-1.5,4.0,p[1]-0.5);
    for(let i=0;i<7;i++)sph(world,0.2,0xff4a4a,p[0]+rand(-2,2),rand(3.4,5.4),p[1]+rand(-2,2));
    circleColliders.push({x:p[0],z:p[1],r:0.8});
  });
})();
/* ================= Phase 1: environment upgrade (visual only) =================
   Procedural textures + instancing only; no gameplay/collider changes,
   no heavy scanned models. Counts sized for Galaxy A06 30 FPS. */
(function phase1Env(){
  const dummy=new THREE.Object3D();
  function inst(geo,mat,count,cast){
    const m=new THREE.InstancedMesh(geo,mat,count);
    m.castShadow=!!cast;m.receiveShadow=true;m.frustumCulled=false;
    world.add(m);registerDecor(m,!cast);return m;
  }
  function put(m,i,x,y,z,ry,s,sy,sz){
    dummy.position.set(x,y,z);dummy.rotation.set(0,ry||0,0);
    dummy.scale.set(s,sy===undefined?s:sy,sz===undefined?s:sz);
    dummy.updateMatrix();m.setMatrixAt(i,dummy.matrix); // needsUpdate once in chunkify
  }
  const C=h=>new THREE.Color(h);

  /* sky gradient dome + sun glow sprite */
  const scv=document.createElement('canvas');scv.width=16;scv.height=256;
  const sg=scv.getContext('2d');const gr=sg.createLinearGradient(0,0,0,256);
  gr.addColorStop(0,'#4aa8e8');gr.addColorStop(0.45,'#8fd3f4');
  gr.addColorStop(0.78,'#cdeefb');gr.addColorStop(1,'#eaf7e8');
  sg.fillStyle=gr;sg.fillRect(0,0,16,256);
  const sky=new THREE.Mesh(new THREE.SphereGeometry(330,20,12),
    new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(scv),side:THREE.BackSide,fog:false,depthWrite:false}));
  sky.position.y=18;scene.add(sky);
  const sunSp=new THREE.Sprite(new THREE.SpriteMaterial({color:0xfff3b0,transparent:true,opacity:0.9,fog:false,depthWrite:false}));
  sunSp.scale.set(46,46,1);sunSp.position.set(190,175,110);scene.add(sunSp);

  /* ground colour patches (breaks flat green) */
  const NP=210;
  const patches=inst(new THREE.CircleGeometry(1,9),
    new THREE.MeshLambertMaterial({color:0xffffff}),NP,false);
  const pcols=[0x69b84c,0x57a83e,0x7cc45a,0x8fbf62,0x4f9c39].map(C);
  for(let i=0;i<NP;i++){
    const[x,z]=scatterPos(15,118);
    dummy.rotation.set(-Math.PI/2,0,rand(0,6));
    dummy.position.set(x,0.015+i*0.00004,z);
    dummy.scale.set(rand(2.2,6.5),rand(1.6,4.6),1);dummy.updateMatrix();
    patches.setMatrixAt(i,dummy.matrix);patches.setColorAt(i,pcols[i%5]);
  }
  if(patches.instanceColor)patches.instanceColor.needsUpdate=true;

  /* bushes + extra grass clumps + mushrooms */
  const NB=150;
  const bushes=inst(new THREE.SphereGeometry(0.85,8,6),
    new THREE.MeshLambertMaterial({color:0xffffff}),NB,false);
  const bcols=[0x2f8f3e,0x3fae4e,0x4fbe5e,0x357a35].map(C);
  for(let i=0;i<NB;i++){
    const[x,z]=i<34?scatterPos(17,38):scatterPos(42,112);
    put(bushes,i,x,0.55,z,rand(0,6),rand(0.7,1.6),rand(0.55,1.0));
    bushes.setColorAt(i,bcols[i%4]);
  }
  if(bushes.instanceColor)bushes.instanceColor.needsUpdate=true;
  const berry=inst(new THREE.SphereGeometry(0.13,6,5),M(0xff5c8a),90,false);
  for(let i=0;i<90;i++){const[x,z]=scatterPos(17,70);put(berry,i,x,rand(0.7,1.25),z,0,rand(0.8,1.4));}
  const mush=inst(new THREE.ConeGeometry(0.34,0.4,8),M(0xd94f4a),54,false);
  const stem=inst(new THREE.CylinderGeometry(0.11,0.14,0.4,6),M(0xf3e2c2),54,false);
  for(let i=0;i<54;i++){const[x,z]=scatterPos(30,110);
    put(stem,i,x,0.2,z,0,1);put(mush,i,x,0.55,z,0,rand(0.8,1.5));}

  /* tree canopy colour variation + third leaf layer on gather trees */
  if(treeLeaf1&&treeLeaf1.setColorAt){
    const tcols=[0x2f8f3e,0x3fae4e,0x27803a,0x4fbe5e].map(C);
    for(let i=0;i<treeLeaf1.count;i++){
      treeLeaf1.setColorAt(i,tcols[i%4]);
      treeLeaf2.setColorAt(i,tcols[(i+1)%4]);
    }
    if(treeLeaf1.instanceColor)treeLeaf1.instanceColor.needsUpdate=true;
    if(treeLeaf2.instanceColor)treeLeaf2.instanceColor.needsUpdate=true;
  }

  /* decorative boulders + bank rocks along river/pond/lake */
  const NR2=120;
  const boulders=inst(new THREE.DodecahedronGeometry(0.8,0),
    new THREE.MeshLambertMaterial({color:0xffffff}),NR2,false);
  const rcols=[0x9aa4ae,0x8d99a6,0xaab4bc,0x7d8a96].map(C);
  for(let i=0;i<NR2;i++){
    let x,z;
    if(i<62){const seg=(srand()*(riverPts.length-1))|0,t=srand();
      const[ax,az]=riverPts[seg],[bx,bz]=riverPts[seg+1];
      x=ax+(bx-ax)*t+rand(-4.4,4.4);z=az+(bz-az)*t+rand(-4.4,4.4);
      if(nearRiver(x,z,3.1)){x+=5.5;z+=3.5;}
    }else if(i<88){const a=rand(0,6.3);x=-45+Math.sin(a)*rand(11.4,13);z=-43+Math.cos(a)*rand(11.4,13);}
    else{const a=rand(0,6.3);x=64+Math.sin(a)*rand(18.4,20.5);z=58+Math.cos(a)*rand(18.4,20.5);}
    put(boulders,i,x,0.35,z,rand(0,6),rand(0.45,1.25),rand(0.4,0.9));
    boulders.setColorAt(i,rcols[i%4]);
  }
  if(boulders.instanceColor)boulders.instanceColor.needsUpdate=true;

  /* reeds + lily pads + cattails at water edges */
  const NREED=170;
  const reeds=inst(new THREE.ConeGeometry(0.16,1.7,5),
    new THREE.MeshLambertMaterial({color:0xffffff}),NREED,false);
  const reedCols=[0x3f9e4e,0x5fbc46,0x2f8f3e].map(C);
  for(let i=0;i<NREED;i++){
    let x,z;
    if(i<80){const seg=(srand()*(riverPts.length-1))|0,t=srand();
      const[ax,az]=riverPts[seg],[bx,bz]=riverPts[seg+1];
      const side=srand()<0.5?-1:1;
      x=ax+(bx-ax)*t+side*rand(3.0,3.9);z=az+(bz-az)*t+rand(-2,2);
    }else if(i<122){const a=rand(0,6.3);x=-45+Math.sin(a)*rand(10.2,11.2);z=-43+Math.cos(a)*rand(10.2,11.2);}
    else{const a=rand(0,6.3);x=64+Math.sin(a)*rand(16.6,17.8);z=58+Math.cos(a)*rand(16.6,17.8);}
    put(reeds,i,x,0.75,z,rand(0,6),rand(0.8,1.5));
    reeds.setColorAt(i,reedCols[i%3]);
  }
  if(reeds.instanceColor)reeds.instanceColor.needsUpdate=true;
  const lily=inst(new THREE.CircleGeometry(0.55,9),M(0x2f9e5e),42,false);
  for(let i=0;i<42;i++){
    const pondSide=i<20,a=rand(0,6.3),r=rand(2,pondSide?8.5:14);
    const x=(pondSide?-45:64)+Math.sin(a)*r,z=(pondSide?-43:58)+Math.cos(a)*r;
    dummy.rotation.set(-Math.PI/2,0,rand(0,6));dummy.position.set(x,0.1,z);
    const sc=rand(0.7,1.6);dummy.scale.set(sc,sc,1);dummy.updateMatrix();
    lily.setMatrixAt(i,dummy.matrix);
  }
  const lotus=inst(new THREE.SphereGeometry(0.2,7,6),M(0xff8ab0,{emissive:0x662244}),18,false);
  for(let i=0;i<18;i++){
    const pondSide=i<9,a=rand(0,6.3),r=rand(2.5,pondSide?8:13);
    put(lotus,i,(pondSide?-45:64)+Math.sin(a)*r,0.24,(pondSide?-43:58)+Math.cos(a)*r,0,rand(0.8,1.4));
  }

  /* low stone town wall following fence ring (same gaps, visual only) */
  const wallPts=[];
  for(let a=0;a<Math.PI*2;a+=0.052){
    const x=Math.sin(a)*40.6,z=Math.cos(a)*40.6;
    if(Math.abs(x)<5.4&&z>34)continue;
    if(x<-30&&z>-14&&z<20)continue;
    if(nearRiver(x,z,4.8))continue;
    wallPts.push([x,z,a]);
  }
  const wall=inst(uvScale(boxGeo(2.15,1.05,0.55).clone(),1.4,0.7),
    MAT.stone,wallPts.length,true);
  const cap=inst(boxGeo(2.25,0.24,0.72),M(0x7d766c),wallPts.length,false);
  const wcols=[0xffffff,0xe8e2d4,0xd8d2c2].map(C);
  wallPts.forEach((pt,i)=>{
    put(wall,i,pt[0],0.52,pt[1],pt[2],1);
    put(cap,i,pt[0],1.16,pt[1],pt[2],1);
    wall.setColorAt(i,wcols[i%3]);
  });
  if(wall.instanceColor)wall.instanceColor.needsUpdate=true;
  /* wall torches every ~8th segment */
  const torchN=Math.floor(wallPts.length/8);
  const torch=inst(new THREE.SphereGeometry(0.26,7,6),
    M(0xffa63e,{emissive:0xcc5500}),torchN,false);
  for(let i=0;i<torchN;i++){const pt=wallPts[i*8];put(torch,i,pt[0],1.75,pt[1],0,1);}

  /* pathway edge stones + flower beds along main roads */
  const edgePts=[];
  for(let z=16;z<=52;z+=2.2){edgePts.push([-3.1,z],[3.1,z]);}
  for(let z=-14;z>=-30;z-=2.2){edgePts.push([-3.1,z],[3.1,z]);}
  for(let x=-38;x<=-17;x+=2.2){edgePts.push([x,-3.1],[x,3.1]);}
  for(let x=17;x<=38;x+=2.2){edgePts.push([x,-3.1],[x,3.1]);}
  const edges=inst(new THREE.DodecahedronGeometry(0.34,0),M(0xa8a29a),edgePts.length,false);
  edgePts.forEach((pt,i)=>put(edges,i,pt[0],0.2,pt[1],rand(0,6),rand(0.8,1.3),0.75));
  const bedSoil=inst(boxGeo(2.6,0.28,1.0),M(0x6b4a2a),14,false);
  const bedFlower=inst(new THREE.SphereGeometry(0.24,7,6),
    new THREE.MeshLambertMaterial({color:0xffffff}),14*7,false);
  const fcols=[0xff5c8a,0xffd76a,0xff7a4a,0xc27aff,0xffffff].map(C);
  const bedPos=[[-7,18],[7,18],[-7,28],[7,28],[-18,-6.5],[18,-6.5],[-18,6.5],[18,6.5],
    [-6,-13.5],[6,-13.5],[-28,-6.5],[28,6.5],[-6,34],[6,34]];
  bedPos.forEach((pt,i)=>{
    put(bedSoil,i,pt[0],0.14,pt[1],0,1);
    for(let j=0;j<7;j++){
      put(bedFlower,i*7+j,pt[0]-1.05+j*0.35,0.48,pt[1]+((j%2)?0.22:-0.22),0,rand(0.8,1.3));
      bedFlower.setColorAt(i*7+j,fcols[(i+j)%5]);
    }
  });
  if(bedFlower.instanceColor)bedFlower.instanceColor.needsUpdate=true;

  /* plaza ring pattern + fountain foam ring */
  const ring=new THREE.Mesh(new THREE.RingGeometry(13.6,14.5,40),M(0xb03040));
  ring.rotation.x=-Math.PI/2;ring.position.y=0.045;ring.receiveShadow=true;world.add(ring);
  const ring2=new THREE.Mesh(new THREE.RingGeometry(8.6,9.15,36),M(0x8a6a34));
  ring2.rotation.x=-Math.PI/2;ring2.position.y=0.045;ring2.receiveShadow=true;world.add(ring2);
  const foam=inst(new THREE.SphereGeometry(0.22,7,5),M(0xffffff),26,false);
  for(let i=0;i<26;i++){const a=i/26*Math.PI*2;
    put(foam,i,Math.sin(a)*2.15,0.82,2+Math.cos(a)*2.15,0,rand(0.8,1.5),0.55);}

  /* distant hill ring + extra pines silhouette */
  for(let i=0;i<12;i++){
    const a=i/12*Math.PI*2+0.22,x=Math.sin(a)*138,z=Math.cos(a)*138;
    const hill=cone(world,rand(26,40),rand(20,34),i%2?0x5f9e6e:0x6fae7e,x,7,z,7);
    hill.castShadow=false;
  }
  /* floating pollen / fireflies sparkle (cheap points) */
  const pn=130,ppos=new Float32Array(pn*3);
  for(let i=0;i<pn;i++){ppos[i*3]=rand(-55,55);ppos[i*3+1]=rand(0.8,5.5);ppos[i*3+2]=rand(-55,55);}
  const pgeo=new THREE.BufferGeometry();
  pgeo.setAttribute('position',new THREE.BufferAttribute(ppos,3));
  const pollen=new THREE.Points(pgeo,new THREE.PointsMaterial({
    color:0xfff6b0,size:0.16,transparent:true,opacity:0.75,depthWrite:false}));
  pollen.frustumCulled=false;world.add(pollen);
  window.__phase1Pollen=pollen;
  /* Chunk decorative batches into 55m grid cells for distance culling.
     Copies matrices+colours, removes the world-spanning original batch. */
  for(const m of decorBatches){
    const arr=m.instanceMatrix.array,col=m.instanceColor?m.instanceColor.array:null;
    const cells={};
    for(let i=0;i<m.count;i++){
      const x=arr[i*16+12],z=arr[i*16+14];
      const k=Math.floor(x/55)+','+Math.floor(z/55);
      (cells[k]=cells[k]||[]).push(i);
    }
    for(const k in cells){
      const idx=cells[k];
      const cm=new THREE.InstancedMesh(m.geometry,m.material,idx.length);
      cm.castShadow=m.userData.noShadow?false:m.castShadow;
      cm.receiveShadow=true;cm.frustumCulled=false;
      let cx=0,cz=0;
      idx.forEach((src,j)=>{
        cm.instanceMatrix.array.set(arr.subarray(src*16,src*16+16),j*16);
        if(col&&cm.instanceColor)cm.instanceColor.array.set(col.subarray(src*3,src*3+3),j*3);
        else if(col){cm.setColorAt(j,new THREE.Color(col[src*3],col[src*3+1],col[src*3+2]));}
        cx+=arr[src*16+12];cz+=arr[src*16+14];
      });
      cm.instanceMatrix.needsUpdate=true;
      if(cm.instanceColor)cm.instanceColor.needsUpdate=true;
      cx/=idx.length;cz/=idx.length;
      let r=0;for(const src of idx)r=Math.max(r,Math.hypot(arr[src*16+12]-cx,arr[src*16+14]-cz));
      world.add(cm);decorChunks.push({mesh:cm,cx,cz,r:r+4});
    }
    world.remove(m);
  }
  /* Gatherable trees/rocks/iron: same chunk distance culling as decor.
     Runs after canopy colours are set; index mapping keeps harvesting,
     nodeVisual shake/grow and respawn working on original node idx. */
  [treeTrunk,treeLeaf1,treeLeaf2,rockInst,ironRock,ironCry].forEach(chunkifyGather);
  instBatch=false; // runtime instance updates flag needsUpdate immediately
})();

function nodeVisual(n,scaleMul){
  const s=n.scale*(scaleMul===undefined?1:scaleMul);
  if(window.__envNodeVisual)window.__envNodeVisual(n,scaleMul===undefined?1:scaleMul);
  if(n.kind==='tree'){
    setInst(treeTrunk,n.idx,n.x,1.3*s,n.z,n.ry,Math.max(s,0.001));
    setInst(treeLeaf1,n.idx,n.x,4.3*s,n.z,n.ry,Math.max(s,0.001));
    setInst(treeLeaf2,n.idx,n.x,6.0*s,n.z,n.ry,Math.max(s,0.001));
  }else if(n.kind==='rock'){
    setInst(rockInst,n.idx,n.x,0.75*s,n.z,n.ry,Math.max(s,0.001),Math.max(s*0.85,0.001));
  }else{
    setInst(ironRock,n.idx,n.x,0.8*s,n.z,n.ry,Math.max(s,0.001),Math.max(s*0.9,0.001));
    for(let j=0;j<3;j++)setInst(ironCry,n.idx*3+j,n.x+(j-1)*0.55*s,1.5*s,n.z+(j%2?0.4:-0.35)*s,n.ry,Math.max(s,0.001));
  }
}

/* ---------- Characters ---------- */
function makeToolMesh(kind){
  const g=new THREE.Group();
  if(kind==='sword'){
    box(g,0.09,1.05,0.03,0xd8e2ea,0,0.72,0);
    cone(g,0.075,0.24,0xd8e2ea,0,1.36,0,4).scale.z=0.35;
    box(g,0.34,0.09,0.09,0xffd76a,0,0.18,0);
    cyl(g,0.045,0.045,0.3,0x6b4423,0,0.0,0,7);
  }else if(kind==='axe'){
    cyl(g,0.05,0.06,1.0,0x9a6a38,0,0.42,0,7);
    box(g,0.5,0.34,0.07,0xb8c4cc,0.2,0.82,0);
    box(g,0.16,0.4,0.09,0xd8e2ea,0.42,0.82,0);
  }else if(kind==='pick'){
    cyl(g,0.05,0.06,1.0,0x9a6a38,0,0.42,0,7);
    const a=box(g,0.85,0.11,0.11,0x8d99a6,0,0.92,0);a.rotation.z=0.0;
    cone(g,0.09,0.4,0xd8e2ea,-0.52,0.8,0,6).rotation.z=2.2;
    cone(g,0.09,0.4,0xd8e2ea,0.52,0.8,0,6).rotation.z=-2.2;
  }else if(kind==='hammer'){
    cyl(g,0.05,0.06,0.85,0x9a6a38,0,0.36,0,7);
    box(g,0.42,0.24,0.24,0x6e625a,0,0.82,0);
  }else if(kind==='can'){
    cyl(g,0.26,0.3,0.45,0x2c8a9e,0,0.1,0,10);
    const sp=cyl(g,0.06,0.09,0.6,0x2c8a9e,0.32,0.28,0,7);sp.rotation.z=-0.9;
  }else if(kind==='hoe'){
    cyl(g,0.045,0.055,1.15,0x9a6a38,0,0.5,0,7);
    box(g,0.42,0.1,0.16,0x8d99a6,0.16,1.05,0);
  }else if(kind==='saw'){
    box(g,0.95,0.2,0.04,0xd8e2ea,0.3,0.25,0);
    box(g,0.22,0.3,0.09,0x7c4a20,-0.28,0.25,0);
  }
  g.traverse(o=>{o.castShadow=true;});
  return g;
}
function makePerson(o){
  // o: {skin,shirt,pants,hair,hat,hatColor,scale}
  const g=new THREE.Group();
  const s=o.scale||1;g.scale.setScalar(s);
  const legL=new THREE.Group(),legR=new THREE.Group();
  legL.position.set(-0.17,0.85,0);legR.position.set(0.17,0.85,0);g.add(legL,legR);
  box(legL,0.27,0.8,0.3,o.pants,0,-0.42,0);box(legR,0.27,0.8,0.3,o.pants,0,-0.42,0);
  box(legL,0.29,0.16,0.42,0x54340f,0,-0.8,0.05);box(legR,0.29,0.16,0.42,0x54340f,0,-0.8,0.05);
  const body=cyl(g,0.4,0.5,0.95,o.shirt,0,1.32,0,12);
  box(g,0.86,0.2,0.66,0x6b4423,0,0.92,0); // belt
  sph(g,0.42,o.skin,0,2.18,0);            // head
  sph(g,0.075,0x2b2b2b,-0.15,2.24,0.38);sph(g,0.075,0x2b2b2b,0.15,2.24,0.38); // eyes
  sph(g,0.09,0xffa8a0,-0.26,2.08,0.34,1,0.7,0.5);sph(g,0.09,0xffa8a0,0.26,2.08,0.34,1,0.7,0.5); // cheeks
  if(o.beard)box(g,0.5,0.42,0.2,o.beard,0,1.92,0.32);
  if(o.hat==='cap'){sph(g,0.45,o.hatColor,0,2.34,0,1,0.62,1);box(g,0.55,0.08,0.4,o.hatColor,0,2.32,0.5);}
  else if(o.hat==='straw'){cyl(g,0.68,0.72,0.09,o.hatColor,0,2.44,0,14);cyl(g,0.36,0.42,0.34,o.hatColor,0,2.6,0,12);}
  else if(o.hat==='hood'){cone(g,0.55,0.95,o.hatColor,0,2.5,-0.06,10);}
  else if(o.hat==='crown'){cyl(g,0.4,0.44,0.3,0xffd76a,0,2.58,0,10);
    for(let i=0;i<5;i++){const a=i/5*Math.PI*2;cone(g,0.11,0.3,0xffd76a,Math.sin(a)*0.36,2.85,Math.cos(a)*0.36,5);}}
  else if(o.hat==='band'){cyl(g,0.44,0.44,0.2,o.hatColor,0,2.42,0,12);}
  else{sph(g,0.45,o.hair||0x4a2c14,0,2.3,-0.05,1,0.78,1);} // hair
  const armL=new THREE.Group(),armR=new THREE.Group();
  armL.position.set(-0.52,1.68,0);armR.position.set(0.52,1.68,0);g.add(armL,armR);
  box(armL,0.24,0.78,0.27,o.shirt,0,-0.34,0);box(armR,0.24,0.78,0.27,o.shirt,0,-0.34,0);
  sph(armL,0.15,o.skin,0,-0.78,0);sph(armR,0.15,o.skin,0,-0.78,0);
  const hand=new THREE.Group();hand.position.set(0,-0.82,0.06);hand.rotation.x=Math.PI-0.35;armR.add(hand);
  return {g,armL,armR,legL,legR,hand,body};
}

/* ---------- NPCs with jobs, animation, missions ---------- */
const npcs=[];
function workProp(kind,x,z,ry){
  const g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=ry;world.add(g);
  if(kind==='chop'){
    cyl(g,0.55,0.62,0.65,0xa87948,0,0.33,0,11);
    const log=cyl(g,0.3,0.3,0.85,0xc49a68,0,1.05,0,10);
    for(let i=0;i<5;i++){const l=cyl(g,0.22,0.22,1.5,0x9a6a38,1.3,0.24+(i>2?0.42:0),-0.5+(i%3)*0.5,8);l.rotation.z=Math.PI/2;}
    circleColliders.push({x,z,r:0.8});
  }else if(kind==='forge'){
    box(g,1.7,1.15,1.3,0x8d7d72,0,0.58,-0.9);
    const fire=box(g,0.95,0.75,0.4,0xff7a26,0,0.55,-0.22);fire.material=M(0xff7a26,{emissive:0xcc4400});
    cone(g,0.85,1.1,0x6e625a,0,1.75,-0.9,8);
    box(g,0.95,0.5,0.55,0x4a4f57,0,0.72,0.75);            // anvil base
    box(g,1.25,0.3,0.42,0x8d99a6,0,1.1,0.75);             // anvil top
    const hot=box(g,0.7,0.09,0.16,0xffb35c,0,1.3,0.75);hot.material=M(0xffb35c,{emissive:0xdd6600});
    circleColliders.push({x,z:z-0.9,r:1.0},{x,z:z+0.75,r:0.7});
  }else if(kind==='garden'){
    box(g,3.6,0.3,1.7,0x6e4a26,0,0.15,0.9);
    for(let i=0;i<8;i++){
      sph(g,0.3,0x3fae4e,-1.5+(i%4)*1.0,0.55,0.55+((i/4)|0)*0.75);
      sph(g,0.17,[0xff5c4a,0xffd76a,0xff5c8a][i%3],-1.5+(i%4)*1.0,0.82,0.55+((i/4)|0)*0.75);
    }
    circleColliders.push({x,z:z+0.9,r:1.5});
  }else if(kind==='farm'){
    box(g,4.2,0.24,2.6,0x7a552e,0,0.12,1.1);
    for(let r=0;r<3;r++)for(let i=0;i<6;i++)
      cone(g,0.24,0.75,0xf5c63a,-1.75+i*0.7,0.6,0.35+r*0.75,6);
    circleColliders.push({x,z:z+1.1,r:1.8});
  }else if(kind==='saw'){
    box(g,2.6,0.22,0.9,0xc49a68,0,0.78,0.55);
    box(g,0.2,0.75,0.8,0x7c5226,-1.1,0.38,0.55);box(g,0.2,0.75,0.8,0x7c5226,1.1,0.38,0.55);
    for(let i=0;i<4;i++)box(g,1.8,0.14,0.42,0xd8b078,1.9,0.12+i*0.17,-0.4);
    circleColliders.push({x,z:z+0.55,r:1.2});
  }else if(kind==='mine'){
    const r1=new THREE.Mesh(new THREE.DodecahedronGeometry(1.3,0),M(0x8d99a6));
    r1.position.set(0,0.85,1.1);r1.castShadow=true;g.add(r1);
    const r2=new THREE.Mesh(new THREE.DodecahedronGeometry(0.9,0),M(0x6e625a));
    r2.position.set(1.2,0.6,0.8);r2.castShadow=true;g.add(r2);
    for(let i=0;i<3;i++)cone(g,0.3,1.0,0xf08a2e,rand(-0.7,0.7),1.6,1.1+rand(-0.4,0.4),6);
    circleColliders.push({x,z:z+1.1,r:1.4});
  }
  return g;
}
const NPC_DEFS=[
 {name:'Raju',role:'Lakdi Kaatne Wala',face:'🪓',x:-21.5,z:12,ry:2.2,anim:'chop',tool:'axe',prop:'chop',
  look:{skin:0xc98a5a,shirt:0xb03040,pants:0x4a3a5a,hat:'band',hatColor:0xd94f1e,beard:0x2b2b2b},
  missions:[
   {text:'Bhai, meri kulhaari purani ho gayi hai. Jungle se mujhe 6 lakdiyan (🪵) la do, nayi handle banaunga!',need:{wood:6},xp:40},
   {text:'Town ki fence ke liye aur lakdi chahiye. 12 lakdiyan la do ge?',need:{wood:12},xp:80},
   {text:'Sardiyan aa rahi hain! 20 lakdiyan jama kar do, bohat dua dunga.',need:{wood:20},xp:140}]},
 {name:'Ustad Loha',role:'Weapon Smith',face:'⚒️',x:13.5,z:-1.5,ry:-1.2,anim:'hammer',tool:'hammer',prop:'forge',
  look:{skin:0xa86a42,shirt:0x4a4f57,pants:0x333333,hat:'band',hatColor:0x222222,beard:0x555555,scale:1.12},
  missions:[
   {text:'Talwaar banani hai par iron khatam! Bahar se 4 iron (⛏️) tod kar la do.',need:{iron:4},xp:55},
   {text:'Ek aur talwaar ka order aya hai. 8 iron la do, chamka dunga tumhari sword bhi!',need:{iron:8},xp:110},
   {text:'Town ke guardon ke liye hathyaar chahiye. 14 iron la do bhai.',need:{iron:14},xp:180}]},
 {name:'Khan Miner',role:'Patthar Todne Wala',face:'⛏️',x:-29,z:-14,ry:1.0,anim:'pick',tool:'pick',prop:'mine',
  look:{skin:0xd8a878,shirt:0xe08a1e,pants:0x5a4a3a,hat:'cap',hatColor:0xf5c63a,beard:0x3a2a1a},
  missions:[
   {text:'Meri pickaxe toot gayi hai! Tum bahar ja kar mujhe 5 patthar (🪨) la do, main naya handle lagaunga.',need:{stone:5},xp:45},
   {text:'Town hall ki marammat hai. 10 patthar aur 3 iron la do ge?',need:{stone:10,iron:3},xp:105},
   {text:'Pond ke paas band banana hai. 18 patthar chahiye, kar do ge?',need:{stone:18},xp:165}]},
 {name:'Gul Bano',role:'Paudhon Ko Paani Dene Wali',face:'🌸',x:-7,z:14.5,ry:3.4,anim:'water',tool:'can',prop:'garden',
  look:{skin:0xe8b898,shirt:0x3f9e6e,pants:0x7a4a9e,hat:'straw',hatColor:0xf5d76a,hair:0x2b1a10},
  missions:[
   {text:'Mere phool pyase hain aur lakdi ki baarh bhi toot gayi. 5 lakdiyan la do na?',need:{wood:5},xp:40},
   {text:'Bagh bara karna hai! 8 lakdiyan aur 6 patthar la do.',need:{wood:8,stone:6},xp:100},
   {text:'Town ko phoolon se bhar dena hai. 15 lakdiyan la do, please!',need:{wood:15},xp:150}]},
 {name:'Chacha Kisan',role:'Kheti Baari Wala',face:'🌾',x:24,z:14,ry:-2.4,anim:'hoe',tool:'hoe',prop:'farm',
  look:{skin:0xb87a4e,shirt:0x8ab84a,pants:0x6e5526,hat:'straw',hatColor:0xe8c86a,beard:0xdddddd},
  missions:[
   {text:'Beta, khet ke kinare patthar lagane hain. 6 patthar la do.',need:{stone:6},xp:45},
   {text:'Bail gaari ka pahiya toota hai, 8 lakdiyan chahiye.',need:{wood:8},xp:85},
   {text:'Naya godam banana hai — 12 lakdi, 8 patthar. Kar do ge?',need:{wood:12,stone:8},xp:170}]},
 {name:'Mistri Salim',role:'Carpenter',face:'🪚',x:-14,z:-13,ry:0.7,anim:'saw',tool:'saw',prop:'saw',
  look:{skin:0xc98a5a,shirt:0x2c6e9e,pants:0x4a3a2a,hair:0x1a1a1a},
  missions:[
   {text:'Ek mez (table) banani hai. 7 lakdiyan la do, kaam shuru karun.',need:{wood:7},xp:50},
   {text:'Bank ke liye nayi almari! 10 lakdi aur 2 iron (keelein) la do.',need:{wood:10,iron:2},xp:115},
   {text:'Town hall ki chhat theek karni hai. 16 lakdiyan chahiye bhai.',need:{wood:16},xp:175}]},
 {name:'Mayor Sahab',role:'Etsu Town Ke Mayor',face:'👑',x:0,z:-19.5,ry:0,anim:'wave',tool:null,prop:null,
  look:{skin:0xe8b898,shirt:0x7a2c4a,pants:0x333a4a,hat:'crown',beard:0xeeeeee,scale:1.05},
  missions:[
   {text:'Bahadur! Town ke bahar monsters barh gaye hain. 3 monsters ko hara kar aao, Etsu Town tumhara shukr-guzaar hoga!',need:{kill:3},xp:90},
   {text:'Log daray hue hain. 6 monsters aur hara do, town mehfooz ho jayega.',need:{kill:6},xp:180},
   {text:'Tum Etsu Town ke hero ho! 10 monsters hara kar dikhao!',need:{kill:10},xp:300}]},
 {name:'Guard Bilal',role:'Town Guard',face:'🛡️',x:2.8,z:34.5,ry:3.0,anim:'patrol',tool:'sword',prop:null,
  look:{skin:0xa86a42,shirt:0x3a5a8a,pants:0x2b3444,hat:'cap',hatColor:0x8d99a6},
  missions:[
   {text:'Gate ke bahar slime monsters ghoom rahe hain. 2 ko hara do, main gate sambhalta hoon.',need:{kill:2},xp:60},
   {text:'Raat ko bhediye (wolves) awazein nikaalte hain. 5 monsters hara do.',need:{kill:5},xp:150},
   {text:'Tum to mujh se bhi achay guard ho! 8 monsters hara do.',need:{kill:8},xp:240}]} ,{name:'Seth Karam',role:'Merchant / Dukaandaar',face:'🛒',x:9,z:9,ry:-2.6,anim:'wave',tool:null,prop:null,
  look:{skin:0xd8a878,shirt:0x9e6a1e,pants:0x5a3a6e,hat:'band',hatColor:0xffd76a,beard:0x3a2a1a},
  missions:[
   {text:'Dukaan ke liye 6 lakdiyan aur 4 patthar la do, shelf banaunga!',need:{wood:6,stone:4},xp:70},
   {text:'Samaan barh gaya hai! 10 lakdi, 6 patthar, 3 iron la do.',need:{wood:10,stone:6,iron:3},xp:140},
   {text:'Bari dukaan kholni hai — 16 lakdi aur 10 patthar chahiye!',need:{wood:16,stone:10},xp:220}]}
];
NPC_DEFS.forEach((def,i)=>{
  const p=makePerson(def.look);
  p.g.position.set(def.x,0,def.z);p.g.rotation.y=def.ry;
  world.add(p.g);
  if(def.tool)p.hand.add(makeToolMesh(def.tool));
  if(def.prop){
    // prop in front of NPC (facing dir)
    const fx=def.x+Math.sin(def.ry)*1.55, fz=def.z+Math.cos(def.ry)*1.55;
    workProp(def.prop,fx,fz,def.ry);
  }
  const label=labelSprite(def.name,2.9,'#ffffff','rgba(40,26,10,.55)');
  label.position.set(0,3.15*(def.look.scale||1),0);p.g.add(label);
  const mark=labelSprite('!',1.1,'#ffd76a');mark.position.set(0,3.95*(def.look.scale||1),0);p.g.add(mark);
  npcs.push(Object.assign({},def,{id:i,person:p,mark,phase:rand(0,6),homeX:def.x,homeZ:def.z,patrolT:rand(0,9),missionIdx:0}));
  circleColliders.push({x:def.x,z:def.z,r:0.55});
});

/* ---------- Monsters ---------- */
const MON_TYPES={
  slime:{hp:30,dmg:6,speed:2.6,xp:18,scale:1,aggro:15},
  wolf:{hp:45,dmg:10,speed:4.6,xp:30,scale:1,aggro:19},
  goblin:{hp:60,dmg:13,speed:3.6,xp:45,scale:1,aggro:17},
  brute:{hp:150,dmg:22,speed:2.9,xp:110,scale:1.7,aggro:18},
  bear:{hp:110,dmg:17,speed:3.4,xp:80,scale:1,aggro:16},
  fireboss:{hp:420,dmg:30,speed:2.7,xp:350,scale:1,aggro:24},
  iceboss:{hp:380,dmg:27,speed:2.7,xp:320,scale:1,aggro:24}
};
function makeMonsterMesh(type){
  const g=new THREE.Group();let parts={};
  if(type==='bear'||type==='fireboss'||type==='iceboss'){
    const col=type==='bear'?0x7a4a26:type==='fireboss'?0x5a2c1a:0xbfe6f5;
    const body=sph(g,1.0,col,0,1.5,0,1,1.25,0.9);parts.body=body;
    const legL=new THREE.Group(),legR=new THREE.Group();legL.position.set(-0.45,0.9,0);legR.position.set(0.45,0.9,0);g.add(legL,legR);
    box(legL,0.42,0.9,0.45,col,0,-0.45,0);box(legR,0.42,0.9,0.45,col,0,-0.45,0);
    const armL=new THREE.Group(),armR=new THREE.Group();armL.position.set(-1.05,2.2,0);armR.position.set(1.05,2.2,0);g.add(armL,armR);
    box(armL,0.4,1.3,0.42,col,0,-0.6,0);box(armR,0.4,1.3,0.42,col,0,-0.6,0);
    sph(g,0.55,col,0,3.0,0.1);sph(g,0.11,0xffd76a,-0.2,3.1,0.58);sph(g,0.11,0xffd76a,0.2,3.1,0.58);
    parts.legL=legL;parts.legR=legR;parts.armL=armL;parts.armR=armR;
  }else if(type==='slime'){
    const body=sph(g,0.75,0x5ed957,0,0.62,0,1,0.82,1);body.material=M(0x5ed957,{transparent:true,opacity:0.92});
    sph(g,0.13,0x1a3a1a,-0.26,0.85,0.62);sph(g,0.13,0x1a3a1a,0.26,0.85,0.62);
    sph(g,0.16,0xffa8c8,-0.45,0.62,0.55,1,0.7,0.5);sph(g,0.16,0xffa8c8,0.45,0.62,0.55,1,0.7,0.5);
    cone(g,0.2,0.5,0x3fae4e,0,1.35,0,7);
    parts.body=body;
  }else if(type==='wolf'){
    const body=sph(g,0.62,0x7d8b94,0,0.85,0,0.85,0.8,1.45);
    sph(g,0.42,0x8d9ba4,0,1.12,0.95);
    cone(g,0.16,0.42,0x6e7d87,-0.24,1.55,0.85,5);cone(g,0.16,0.42,0x6e7d87,0.24,1.55,0.85,5);
    box(g,0.34,0.3,0.5,0x9fb2bc,0,0.98,1.35);
    sph(g,0.09,0xff2e2e,-0.17,1.22,1.28);sph(g,0.09,0xff2e2e,0.17,1.22,1.28);
    cone(g,0.09,0.3,0xffffff,-0.12,0.78,1.5,5).rotation.x=Math.PI;
    cone(g,0.09,0.3,0xffffff,0.12,0.78,1.5,5).rotation.x=Math.PI;
    parts.legs=[];
    [[-0.32,0.55],[0.32,0.55],[-0.32,-0.6],[0.32,-0.6]].forEach(p=>{
      const leg=new THREE.Group();leg.position.set(p[0],0.72,p[1]);g.add(leg);
      box(leg,0.22,0.72,0.24,0x6e7d87,0,-0.36,0);parts.legs.push(leg);
    });
    const tail=cone(g,0.2,0.9,0x6e7d87,0,1.05,-1.05,7);tail.rotation.x=-2.2;parts.tail=tail;
    parts.body=body;
  }else if(type==='goblin'||type==='brute'){
    const skin=type==='goblin'?0x6abe30:0x8a5aa8, cloth=type==='goblin'?0x8a5a24:0x4a2c3a;
    const legL=new THREE.Group(),legR=new THREE.Group();
    legL.position.set(-0.22,0.72,0);legR.position.set(0.22,0.72,0);g.add(legL,legR);
    box(legL,0.3,0.7,0.32,cloth,0,-0.36,0);box(legR,0.3,0.7,0.32,cloth,0,-0.36,0);
    cyl(g,0.48,0.58,0.9,cloth,0,1.18,0,11);
    sph(g,0.46,skin,0,2.0,0);
    cone(g,0.14,0.55,skin,-0.55,2.1,0,6).rotation.z=1.25;
    cone(g,0.14,0.55,skin,0.55,2.1,0,6).rotation.z=-1.25;
    sph(g,0.1,0xff2e2e,-0.17,2.08,0.4);sph(g,0.1,0xff2e2e,0.17,2.08,0.4);
    box(g,0.42,0.14,0.1,0x2b4a1a,0,1.82,0.42);
    cone(g,0.07,0.24,0xffffff,-0.14,1.92,0.44,5);
    cone(g,0.07,0.24,0xffffff,0.14,1.92,0.44,5);
    if(type==='brute'){cone(g,0.16,0.7,0xe8dcc0,-0.34,2.5,0,6).rotation.z=0.5;cone(g,0.16,0.7,0xe8dcc0,0.34,2.5,0,6).rotation.z=-0.5;}
    const armL=new THREE.Group(),armR=new THREE.Group();
    armL.position.set(-0.6,1.5,0);armR.position.set(0.6,1.5,0);g.add(armL,armR);
    box(armL,0.27,0.85,0.3,skin,0,-0.4,0);box(armR,0.27,0.85,0.3,skin,0,-0.4,0);
    const club=cyl(armR,0.13,0.2,1.05,0x7c5226,0,-1.15,0.1,8);club.rotation.x=0.5;
    parts={legL,legR,armL,armR};
  }
  // hp bar
  const barBg=new THREE.Sprite(new THREE.SpriteMaterial({color:0x331111,depthWrite:false}));
  barBg.scale.set(1.5,0.2,1);barBg.position.y=type==='slime'?1.85:(type==='fireboss'||type==='iceboss')?7.6:type==='bear'?3.4:2.95;
  const barFg=new THREE.Sprite(new THREE.SpriteMaterial({color:0xff4a3a,depthWrite:false}));
  barFg.scale.set(1.44,0.14,1);barFg.position.y=barBg.position.y;
  g.add(barBg,barFg);parts.barBg=barBg;parts.barFg=barFg;
  g.traverse(o=>{if(o.isMesh)o.castShadow=true;});
  return {g,parts};
}
const monsters=[];
(function spawnMonsters(){
  const plan=[];
  for(let i=0;i<6;i++)plan.push('slime');
  for(let i=0;i<5;i++)plan.push('wolf');
  for(let i=0;i<4;i++)plan.push('goblin');
  plan.push('brute','brute','bear','bear','fireboss','iceboss');
  plan.forEach(type=>{
    const [x,z]=scatterPos(52,108);
    const t=MON_TYPES[type];
    const {g,parts}=makeMonsterMesh(type);
    g.scale.setScalar(t.scale);g.position.set(x,0,z);world.add(g);
    monsters.push({type,g,parts,x,z,homeX:x,homeZ:z,hp:t.hp,maxHp:t.hp,dmg:t.dmg,speed:t.speed,xp:t.xp,
      aggro:t.aggro,state:'wander',wt:rand(0,4),tx:x,tz:z,atkCd:0,hurtT:0,dead:false,respawnAt:0,phase:rand(0,6),ry:rand(0,6)});
  });
})();

/* ---------- Particles ---------- */
const PMAX=500;
const pGeo=new THREE.BufferGeometry();
const pPos=new Float32Array(PMAX*3),pCol=new Float32Array(PMAX*3);
pGeo.setAttribute('position',new THREE.BufferAttribute(pPos,3));
pGeo.setAttribute('color',new THREE.BufferAttribute(pCol,3));
const points=new THREE.Points(pGeo,new THREE.PointsMaterial({size:0.22,vertexColors:true,transparent:true,opacity:0.95,depthWrite:false}));
points.frustumCulled=false;scene.add(points);
const particles=[];
function burst(x,y,z,color,n,spread,up){
  const c=new THREE.Color(color);
  for(let i=0;i<n;i++){
    if(particles.length>=PMAX)particles.shift();
    particles.push({x,y,z,vx:rand(-spread,spread),vy:rand(up*0.4,up),vz:rand(-spread,spread),
      life:rand(0.4,0.9),t:0,r:c.r,g:c.g,b:c.b});
  }
}
function updateParticles(dt){
  for(let i=particles.length-1;i>=0;i--){
    const p=particles[i];p.t+=dt;
    if(p.t>p.life){particles.splice(i,1);continue;}
    p.vy-=7*dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;
    if(p.y<0.06){p.y=0.06;p.vy*=-0.35;}
  }
  for(let i=0;i<PMAX;i++){
    if(i<particles.length){const p=particles[i];pPos.set([p.x,p.y,p.z],i*3);pCol.set([p.r,p.g,p.b],i*3);}
    else pPos.set([0,-50,0],i*3);
  }
  pGeo.attributes.position.needsUpdate=true;pGeo.attributes.color.needsUpdate=true;
}

/* ---------- Audio (all synthesized, no files) ---------- */
let AC=null,muted=false,waterGain=null,noiseBuf=null;
function initAudio(){
  if(AC)return;
  try{
    AC=new (window.AudioContext||window.webkitAudioContext)();
    noiseBuf=AC.createBuffer(1,AC.sampleRate*1.2,AC.sampleRate);
    const d=noiseBuf.getChannelData(0);
    for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
    // waterfall / river ambience loop
    const src=AC.createBufferSource();src.buffer=noiseBuf;src.loop=true;
    const f=AC.createBiquadFilter();f.type='lowpass';f.frequency.value=900;
    waterGain=AC.createGain();waterGain.gain.value=0;
    src.connect(f);f.connect(waterGain);waterGain.connect(AC.destination);src.start();
  }catch(e){AC=null;}
}
function tone(freq,dur,type,vol,slideTo,delay){
  if(!AC||muted)return;
  const t=AC.currentTime+(delay||0);
  const o=AC.createOscillator(),g=AC.createGain();
  o.type=type||'sine';o.frequency.setValueAtTime(freq,t);
  if(slideTo)o.frequency.exponentialRampToValueAtTime(Math.max(slideTo,1),t+dur);
  g.gain.setValueAtTime(vol||0.15,t);g.gain.exponentialRampToValueAtTime(0.001,t+dur);
  o.connect(g);g.connect(AC.destination);o.start(t);o.stop(t+dur+0.02);
}
function noiseHit(dur,filterFreq,vol,type){
  if(!AC||muted)return;
  const t=AC.currentTime;
  const src=AC.createBufferSource();src.buffer=noiseBuf;src.playbackRate.value=rand(0.85,1.15);
  const f=AC.createBiquadFilter();f.type=type||'bandpass';f.frequency.value=filterFreq;f.Q.value=1.1;
  const g=AC.createGain();g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(0.001,t+dur);
  src.connect(f);f.connect(g);g.connect(AC.destination);src.start(t);src.stop(t+dur+0.02);
}
const SFX={
  swing(){noiseHit(0.16,1400,0.10);},
  chop(){noiseHit(0.12,420,0.30,'lowpass');tone(95,0.12,'triangle',0.22,55);},
  rock(){noiseHit(0.09,2400,0.16);tone(320,0.07,'square',0.05,180);},
  clang(v){tone(rand(1500,1900),0.28,'square',0.05*(v||1),900);tone(2400,0.18,'sine',0.06*(v||1),1500);},
  tink(v){tone(rand(2600,3200),0.14,'sine',0.05*(v||1),1800);},
  splash(v){noiseHit(0.3,1100,0.07*(v||1));},
  hit(){tone(220,0.14,'sawtooth',0.14,90);noiseHit(0.1,700,0.14);},
  hurt(){tone(330,0.2,'sawtooth',0.16,140);},
  die(){tone(500,0.5,'triangle',0.16,70);},
  pickup(){tone(880,0.1,'sine',0.12);tone(1320,0.14,'sine',0.12,null,0.07);},
  coin(){tone(1560,0.09,'square',0.07);tone(2090,0.16,'square',0.07,null,0.08);},
  levelup(){[523,659,784,1046].forEach((f,i)=>tone(f,0.24,'triangle',0.16,null,i*0.11));},
  mission(){[659,784,1046].forEach((f,i)=>tone(f,0.22,'triangle',0.15,null,i*0.1));},
  dash(){noiseHit(0.24,900,0.12);},
  step(){noiseHit(0.06,300,0.035,'lowpass');},
  bird(){const f=rand(2200,3400);tone(f,0.12,'sine',0.035,f*1.3);tone(f*1.15,0.1,'sine',0.03,f*0.9,0.16);}
};

/* ---------- Player + game state ---------- */
const playerPerson=makePerson({skin:0xe8b898,shirt:0x2c8a5e,pants:0x3a4a6e,hair:0x2b1a10});
world.add(playerPerson.g);
const toolMeshes={sword:makeToolMesh('sword'),axe:makeToolMesh('axe'),pick:makeToolMesh('pick')};
Object.values(toolMeshes).forEach(m=>{m.visible=false;playerPerson.hand.add(m);});
toolMeshes.sword.visible=true;

const G={
  playing:false,paused:false,dead:false,
  hp:100,maxHp:100,xp:0,level:1,
  wood:0,stone:0,iron:0,kills:0,missionsDone:0,
  tool:'sword',up:{sword:1,axe:1,pick:1},
  px:0,pz:44,ry:Math.PI,py:0,vy:0,grounded:true,blocking:false,blockHeld:false,jumpQueued:false,jumpBufferT:0,
  camYaw:0,camPitch:0.42,camDist:11.5,
  atkT:0,atkCd:0,dashT:0,dashCd:0,hurtT:0,walkPhase:0,moving:false,stepT:0,
  mission:null, // {npcId,idx,killBase}
  nearNPC:null,nearBed:false,time:0
};
function xpForLevel(l){return 80+(l-1)*70;}
function saveGame(){
  try{localStorage.setItem('etsuTownSave',JSON.stringify({
    xp:G.xp,level:G.level,wood:G.wood,stone:G.stone,iron:G.iron,kills:G.kills,
    missionsDone:G.missionsDone,up:G.up,px:G.px,pz:G.pz,hp:G.hp,
    npcIdx:npcs.map(n=>n.missionIdx),
    mission:G.mission
  }));}catch(e){}
}
function loadGame(){
  try{
    const s=JSON.parse(localStorage.getItem('etsuTownSave')||'null');
    if(!s)return false;
    Object.assign(G,{xp:s.xp||0,level:s.level||1,wood:s.wood||0,stone:s.stone||0,iron:s.iron||0,
      kills:s.kills||0,missionsDone:s.missionsDone||0,hp:s.hp||100});
    if(s.up)G.up=s.up;
    if(typeof s.px==='number'&&Math.hypot(s.px,s.pz)<115){G.px=s.px;G.pz=s.pz;}
    if(s.npcIdx)s.npcIdx.forEach((v,i)=>{if(npcs[i])npcs[i].missionIdx=v||0;});
    if(s.mission&&npcs[s.mission.npcId])G.mission=s.mission;
    G.maxHp=100+(G.level-1)*15;G.hp=clamp(G.hp,20,G.maxHp);
    return true;
  }catch(e){return false;}
}
const hadSave=loadGame();
if(hadSave)$('saveInfo').textContent='💾 Purani game mili hai — Level '+G.level+', wahi se aage khelo ge.';
playerPerson.g.position.set(G.px,0,G.pz);

/* ---------- HUD ---------- */
let toastTimer=null;
function toast(msg,ms){
  const t=$('toast');t.textContent=msg;t.style.opacity=1;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.style.opacity=0,ms||2100);
}
function needText(need){
  const parts=[];
  if(need.wood)parts.push('🪵 '+Math.min(G.wood,need.wood)+'/'+need.wood);
  if(need.stone)parts.push('🪨 '+Math.min(G.stone,need.stone)+'/'+need.stone);
  if(need.iron)parts.push('⛏️ '+Math.min(G.iron,need.iron)+'/'+need.iron);
  if(need.kill)parts.push('🐺 '+Math.min(G.kills-(G.mission?G.mission.killBase:0),need.kill)+'/'+need.kill+' monsters');
  return parts.join('  ');
}
function needMet(need,killBase){
  if(need.wood&&G.wood<need.wood)return false;
  if(need.stone&&G.stone<need.stone)return false;
  if(need.iron&&G.iron<need.iron)return false;
  if(need.kill&&(G.kills-(killBase||0))<need.kill)return false;
  return true;
}
function refreshHUD(){
  $('hpfill').style.width=clamp(G.hp/G.maxHp*100,0,100)+'%';
  $('hplabel').textContent='❤️ '+Math.ceil(G.hp)+'/'+G.maxHp;
  const need=xpForLevel(G.level);
  $('xpfill').style.width=clamp(G.xp/need*100,0,100)+'%';
  $('xplabel').textContent='⭐ XP '+G.xp+' / '+need;
  $('lvlbadge').textContent='Level '+G.level;
  $('rWood').textContent=G.wood;$('rStone').textContent=G.stone;$('rIron').textContent=G.iron;
  $('tlSword').textContent='Lv'+G.up.sword;$('tlAxe').textContent='Lv'+G.up.axe;$('tlPick').textContent='Lv'+G.up.pick;
  document.querySelectorAll('.toolbtn').forEach(b=>b.classList.toggle('sel',b.dataset.tool===G.tool));
  $('btnAtk').querySelector('.ico').textContent=G.tool==='sword'?'⚔️':G.tool==='axe'?'🪓':'⛏️';
  const mEl=$('mission');
  if(G.mission){
    const npc=npcs[G.mission.npcId],m=npc.missions[G.mission.idx];
    const done=needMet(m.need,G.mission.killBase);
    mEl.innerHTML='📜 <b>'+npc.name+'</b> ka mission: '+needText(m.need)+
      (done?' — <b>Ho gaya! Wapas ja kar do ✅</b>':'');
    mEl.classList.remove('hidden');
  }else mEl.classList.add('hidden');
  npcs.forEach(n=>{
    const isGiver=G.mission&&G.mission.npcId===n.id;
    n.mark.visible=!G.mission||isGiver;
    // swap ! / ? by colour via material color
    n.mark.material.color.set(isGiver&&needMet(n.missions[G.mission.idx].need,G.mission.killBase)?0x7dff6a:0xffd76a);
  });
}
function gainXP(amount,x,y,z){
  G.xp+=amount;
  toast('+'+amount+' ⭐ XP');
  if(x!==undefined)burst(x,y||1.6,z,0xffd76a,16,1.6,3.4);
  while(G.xp>=xpForLevel(G.level)){
    G.xp-=xpForLevel(G.level);G.level++;
    G.maxHp=100+(G.level-1)*15;G.hp=G.maxHp;
    SFX.levelup();toast('🎉 LEVEL '+G.level+'! Health full ho gayi!',3000);
    burst(G.px,2,G.pz,0xffe066,42,2.6,5);
  }
  refreshHUD();saveGame();
}

/* ---------- Dialogue / missions ---------- */
let dlgNPC=null;
function openDialogue(npc){
  dlgNPC=npc;G.paused=true;
  $('dlgFace').textContent=npc.face;
  $('dlgName').textContent=npc.name;
  $('dlgRole').textContent=npc.role;
  const btn=$('btnDlgAction');
  const idx=Math.min(npc.missionIdx,npc.missions.length-1);
  const m=npc.missions[idx];
  if(G.mission&&G.mission.npcId===npc.id){
    if(needMet(m.need,G.mission.killBase)){
      $('dlgText').textContent='Wah bhai, kar diya! Bohat shukriya! 🙏 Yeh lo tumhara inaam.';
      $('dlgReward').textContent='Inaam: +'+m.xp+' ⭐ XP';
      btn.textContent='✅ Inaam Lo (+'+m.xp+' XP)';btn.disabled=false;
      btn.onclick=()=>{
        if(m.need.wood)G.wood-=m.need.wood;
        if(m.need.stone)G.stone-=m.need.stone;
        if(m.need.iron)G.iron-=m.need.iron;
        npc.missionIdx=Math.min(npc.missionIdx+1,npc.missions.length-1);
        G.mission=null;G.missionsDone++;
        closeDialogue();SFX.mission();SFX.coin();
        gainXP(m.xp,npc.homeX,2.2,npc.homeZ);
        toast('📜 Mission pura! +'+m.xp+' ⭐',2800);refreshHUD();saveGame();
      };
    }else{
      $('dlgText').textContent=m.text;
      $('dlgReward').textContent='Abhi baaki hai: '+needText(m.need);
      btn.textContent='Theek Hai, Kar Raha Hoon';btn.disabled=false;
      btn.onclick=closeDialogue;
    }
  }else if(G.mission){
    const other=npcs[G.mission.npcId];
    $('dlgText').textContent='Salam bhai! Pehle '+other.name+' ka mission pura kar lo, phir mere paas aana. Main yahi hoon. 😊';
    $('dlgReward').textContent='';
    btn.textContent='Theek Hai';btn.disabled=false;btn.onclick=closeDialogue;
  }else{
    $('dlgText').textContent=m.text;
    $('dlgReward').textContent='Inaam: +'+m.xp+' ⭐ XP  •  Chahiye: '+[m.need.wood?'🪵 '+m.need.wood:'',m.need.stone?'🪨 '+m.need.stone:'',m.need.iron?'⛏️ '+m.need.iron:'',m.need.kill?'🐺 '+m.need.kill+' monsters':''].filter(Boolean).join('  ');
    btn.textContent='📜 Mission Lo';btn.disabled=false;
    btn.onclick=()=>{
      G.mission={npcId:npc.id,idx,killBase:G.kills};
      closeDialogue();SFX.pickup();
      toast('📜 Mission mil gaya: '+npc.name,2600);refreshHUD();saveGame();
    };
  }
  $('dlgScreen').classList.remove('hidden');
}
function closeDialogue(){$('dlgScreen').classList.add('hidden');dlgNPC=null;if(G.playing&&!G.dead)G.paused=false;}
$('btnDlgClose').onclick=closeDialogue;

/* ---------- Upgrades ---------- */
function upCost(tool){
  const l=G.up[tool];
  if(tool==='sword')return{xp:35*l,iron:2*l,wood:0,stone:0};
  if(tool==='axe')return{xp:30*l,wood:4*l,stone:0,iron:l};
  return{xp:30*l,stone:4*l,wood:0,iron:l};
}
function openUpgrade(){
  G.paused=true;
  $('upInfo').innerHTML='Tumhare paas: ⭐ <b>'+G.xp+' XP</b> &nbsp; 🪵 '+G.wood+' &nbsp; 🪨 '+G.stone+' &nbsp; ⛏️ '+G.iron+
    '<br><span style="font-size:13px">XP monsters aur missions se milta hai. Upgrade se tool zyada taqatwar hoga!</span>';
  const rows=$('upRows');rows.innerHTML='';
  [['sword','⚔️ Sword','Monster ko zyada damage'],['axe','🪓 Kulhaari (Axe)','Ped jaldi katega, zyada lakdi'],['pick','⛏️ Pickaxe','Patthar/iron jaldi tootega']].forEach(([tool,name,desc])=>{
    const c=upCost(tool);
    const can=G.xp>=c.xp&&G.wood>=(c.wood||0)&&G.stone>=(c.stone||0)&&G.iron>=(c.iron||0);
    const costTxt='⭐'+c.xp+(c.wood?' 🪵'+c.wood:'')+(c.stone?' 🪨'+c.stone:'')+(c.iron?' ⛏️'+c.iron:'');
    const row=document.createElement('div');row.className='uprow';
    row.innerHTML='<div><div class="un">'+name+' — Lv'+G.up[tool]+'</div><div class="ud">'+desc+'</div></div>';
    const b=document.createElement('button');b.className='midbtn';b.style.margin='0';
    b.textContent='Upgrade\n'+costTxt;b.disabled=!can;
    b.onclick=()=>{
      G.xp-=c.xp;G.wood-=c.wood||0;G.stone-=c.stone||0;G.iron-=c.iron||0;
      G.up[tool]++;SFX.levelup();toast(name+' Lv'+G.up[tool]+' ho gayi! 🔨',2600);
      burst(G.px,2,G.pz,0xffb35c,26,2,4);
      refreshHUD();saveGame();openUpgrade();
    };
    row.appendChild(b);rows.appendChild(row);
  });
  $('upScreen').classList.remove('hidden');
}
$('btnUpClose').onclick=()=>{$('upScreen').classList.add('hidden');if(G.playing&&!G.dead)G.paused=false;};
$('btnUpgrade').onclick=()=>{if(G.playing)openUpgrade();};

/* ---------- Input ---------- */
const keys={};let joyVec={x:0,y:0},joyId=null,camDragId=null,lastCam={x:0,y:0};
addEventListener('keydown',e=>{
  keys[e.code]=true;
  if(!G.playing)return;
  if(e.code==='Digit1')setTool('sword');
  if(e.code==='Digit2')setTool('axe');
  if(e.code==='Digit3')setTool('pick');
  if(e.code==='Space'||e.code==='KeyJ'){e.preventDefault();attack();}
  if(e.code==='ShiftLeft'||e.code==='ShiftRight')dash();
  if(e.code==='KeyK'&&!e.repeat)queueJump();
  if(e.code==='KeyL'||e.code==='KeyB')setBlocking(true);
  if(e.code==='KeyE')interact();
  if(e.code==='KeyU')openUpgrade();
  if(e.code==='Escape'){
    if(!$('dlgScreen').classList.contains('hidden'))closeDialogue();
    else if(!$('upScreen').classList.contains('hidden'))$('btnUpClose').click();
    else togglePause();
  }
});
addEventListener('keyup',e=>{keys[e.code]=false;if(e.code==='KeyL'||e.code==='KeyB')setBlocking(false);});
function setTool(t){
  G.tool=t;
  Object.entries(toolMeshes).forEach(([k,m])=>m.visible=k===t);
  SFX.pickup();refreshHUD();
}
document.querySelectorAll('.toolbtn').forEach(b=>{
  b.addEventListener('pointerdown',e=>{e.preventDefault();setTool(b.dataset.tool);});
});
const joyEl=$('joy'),knob=$('joyknob');
function joyMove(e){
  const r=joyEl.getBoundingClientRect();
  let dx=e.clientX-(r.left+r.width/2),dy=e.clientY-(r.top+r.height/2);
  const d=Math.hypot(dx,dy),max=r.width/2-8;
  if(d>max){dx*=max/d;dy*=max/d;}
  knob.style.transform='translate(calc(-50% + '+dx+'px),calc(-50% + '+dy+'px))';
  joyVec.x=dx/max;joyVec.y=dy/max;
  if(Math.hypot(joyVec.x,joyVec.y)<0.14)joyVec={x:0,y:0};
}
joyEl.addEventListener('pointerdown',e=>{joyId=e.pointerId;joyEl.setPointerCapture(e.pointerId);joyMove(e);});
joyEl.addEventListener('pointermove',e=>{if(e.pointerId===joyId)joyMove(e);});
const joyEnd=e=>{if(e.pointerId===joyId){joyId=null;joyVec={x:0,y:0};knob.style.transform='translate(-50%,-50%)';}};
joyEl.addEventListener('pointerup',joyEnd);joyEl.addEventListener('pointercancel',joyEnd);
/* camera drag on canvas (right side / mouse) */
const cvs=$('c');
cvs.addEventListener('pointerdown',e=>{
  if(camDragId!==null)return;
  camDragId=e.pointerId;lastCam={x:e.clientX,y:e.clientY};
  cvs.setPointerCapture(e.pointerId);
});
cvs.addEventListener('pointermove',e=>{
  if(e.pointerId!==camDragId)return;
  G.camYaw-=(e.clientX-lastCam.x)*0.0052;
  G.camPitch=clamp(G.camPitch+(e.clientY-lastCam.y)*0.004,0.08,1.25);
  lastCam={x:e.clientX,y:e.clientY};
});
const camEnd=e=>{if(e.pointerId===camDragId)camDragId=null;};
cvs.addEventListener('pointerup',camEnd);cvs.addEventListener('pointercancel',camEnd);
cvs.addEventListener('wheel',e=>{G.camDist=clamp(G.camDist+Math.sign(e.deltaY)*1.2,6,17);},{passive:true});
function bindBtn(id,fn){
  const el=$(id);
  el.addEventListener('pointerdown',e=>{e.preventDefault();fn();});
}
bindBtn('btnAtk',()=>attack());
bindBtn('btnDash',()=>dash());
bindBtn('btnUse',()=>interact());
bindBtn('btnJump',()=>queueJump());
(()=>{const el=$('btnBlock');const on=e=>{e.preventDefault();setBlocking(true);};
 const off=e=>{e.preventDefault();setBlocking(false);};
 el.addEventListener('pointerdown',on);el.addEventListener('pointerup',off);
 el.addEventListener('pointercancel',off);el.addEventListener('pointerleave',off);})();
$('btnSound').onclick=()=>{
  muted=!muted;$('btnSound').textContent=muted?'🔇':'🔊';
  if(waterGain&&muted)waterGain.gain.value=0;
  toast(muted?'🔇 Awaaz band':'🔊 Awaaz on');
};
function togglePause(){
  if(!G.playing||G.dead)return;
  G.paused=!G.paused;
  if(G.paused){
    $('pauseStats').innerHTML='Level <b>'+G.level+'</b> &nbsp;•&nbsp; ⭐ '+G.xp+' XP<br>'+
      '🪵 '+G.wood+' &nbsp; 🪨 '+G.stone+' &nbsp; ⛏️ '+G.iron+'<br>'+
      '🐺 Monsters haraye: <b>'+G.kills+'</b> &nbsp;•&nbsp; 📜 Missions pure: <b>'+G.missionsDone+'</b>';
    $('pauseScreen').classList.remove('hidden');saveGame();
  }else $('pauseScreen').classList.add('hidden');
}
$('btnPause').onclick=togglePause;
$('btnResume').onclick=togglePause;
$('btnRestart').onclick=()=>{
  try{localStorage.removeItem('etsuTownSave');}catch(e){}
  location.reload();
};

/* ---------- Actions ---------- */
function queueJump(){
  if(!G.playing||G.paused||G.dead||G.blocking)return;
  /* 0.15s input buffer: press just before landing still jumps on touchdown */
  if(G.grounded)G.jumpQueued=true;else G.jumpBufferT=0.15;
}
function setBlocking(on){
  /* blockHeld = raw input (K/L hold, BLOCK button hold); G.blocking is the
     effective state, re-evaluated every frame in updatePlayer so holding
     block through an attack/airborne re-engages on its own. */
  G.blockHeld=!!on;
  G.blocking=G.blockHeld&&G.playing&&!G.paused&&!G.dead&&G.grounded&&G.atkT<=0;
}
function dash(){
  if(!G.playing||G.paused||G.dead||G.dashCd>0)return;
  G.dashT=0.32;G.dashCd=1.1;SFX.dash();
  burst(G.px,0.5,G.pz,0xffffff,10,1.2,1.6);
}
function facingDot(tx,tz){
  const dx=tx-G.px,dz=tz-G.pz,d=Math.hypot(dx,dz)||1;
  return (Math.sin(G.ry)*dx+Math.cos(G.ry)*dz)/d;
}
function attack(){
  if(!G.playing||G.paused||G.dead||G.atkCd>0||G.blocking)return;
  G.atkCd=0.42;G.atkT=0.34;SFX.swing();
  const reach=3.0;
  // monsters first with sword (any tool can hit, sword best)
  let best=null,bestD=reach;
  for(const m of monsters){
    if(m.dead)continue;
    const d=dist2d(G.px,G.pz,m.x,m.z);
    if(d<bestD&&facingDot(m.x,m.z)>0.15){best=m;bestD=d;}
  }
  if(best){
    const base=G.tool==='sword'?16:G.tool==='axe'?10:8;
    const dmg=base+(G.up[G.tool]-1)*9+rand(-2,3);
    best.hp-=dmg;best.hurtT=0.25;best.state='chase';
    // knockback
    const dx=best.x-G.px,dz=best.z-G.pz,d=Math.hypot(dx,dz)||1;
    best.x+=dx/d*0.9;best.z+=dz/d*0.9;
    SFX.hit();burst(best.x,1.2,best.z,0xff5c4a,14,2,3);
    toast((best.type==='slime'?'🟢 Slime':best.type==='wolf'?'🐺 Bhediya':best.type==='goblin'?'👺 Goblin':'👹 Bara Monster')+' — '+Math.max(0,Math.ceil(best.hp))+' HP',900);
    if(best.hp<=0)killMonster(best);
    return;
  }
  // gather nodes
  let node=null;bestD=reach+0.4;
  for(const n of nodes){
    if(!n.alive)continue;
    const d=dist2d(G.px,G.pz,n.x,n.z);
    if(d<bestD&&facingDot(n.x,n.z)>0.1){node=n;bestD=d;}
  }
  if(node){
    const rightTool=(node.kind==='tree'&&G.tool==='axe')||(node.kind!=='tree'&&G.tool==='pick');
    if(!rightTool){
      toast(node.kind==='tree'?'🪓 Ped ke liye kulhaari (axe) chahiye!':'⛏️ Patthar ke liye pickaxe chahiye!',1800);
      // still tiny progress so player is not stuck
    }
    const power=rightTool?1+(G.up[G.tool]-1)*0.7:0.34;
    node.hp-=power;node.shake=0.3;
    if(node.kind==='tree'){SFX.chop();burst(node.x,1.6,node.z,0x8a5a24,10,1.6,2.6);burst(node.x,3.4,node.z,0x3fae4e,8,1.8,1.6);}
    else{SFX.rock();burst(node.x,1.2,node.z,node.kind==='iron'?0xf08a2e:0xb8c4cc,11,1.8,3);}
    const yieldAmt=rightTool?(Math.random()<0.35+G.up[G.tool]*0.12?2:1):0;
    if(yieldAmt>0){
      if(node.kind==='tree'){G.wood+=yieldAmt;toast('+'+yieldAmt+' 🪵 Lakdi',900);}
      else if(node.kind==='rock'){G.stone+=yieldAmt;toast('+'+yieldAmt+' 🪨 Patthar',900);}
      else{G.iron+=yieldAmt;toast('+'+yieldAmt+' ⛏️ Iron',900);}
      SFX.pickup();
    }
    if(node.hp<=0){
      node.alive=false;node.respawnAt=G.time+55;
      const bonus=2+(Math.random()<0.5?1:0);
      if(node.kind==='tree'){G.wood+=bonus;toast('🌲 Ped gir gaya! +'+bonus+' 🪵',1600);burst(node.x,2.5,node.z,0x3fae4e,26,2.6,3);}
      else if(node.kind==='rock'){G.stone+=bonus;toast('🪨 Patthar toot gaya! +'+bonus+' 🪨',1600);burst(node.x,1.2,node.z,0xb8c4cc,24,2.6,3.4);}
      else{G.iron+=bonus;toast('⛏️ Iron mil gaya! +'+bonus+' ⛏️',1600);burst(node.x,1.4,node.z,0xf08a2e,24,2.6,3.4);}
      gainXP(4);
    }
    refreshHUD();saveGame();
  }
}
function killMonster(m){
  m.dead=true;m.respawnAt=G.time+45;
  m.g.rotation.x=Math.PI/2;m.g.position.y=0.4;
  m.parts.barBg.visible=false;m.parts.barFg.visible=false;
  G.kills++;SFX.die();
  burst(m.x,1.4,m.z,0xc27aff,30,2.8,4.2);
  toast('🎉 Monster hara diya! +'+m.xp+' ⭐',2400);
  gainXP(m.xp,m.x,1.8,m.z);refreshHUD();saveGame();
}
function interact(){
  if(!G.playing||G.paused||G.dead)return;
  if(G.nearNPC){SFX.pickup();openDialogue(G.nearNPC);return;}
  if(G.nearBed){
    if(G.hp>=G.maxHp){toast('😴 Neend puri hai, health full hai!');return;}
    G.hp=G.maxHp;SFX.mission();toast('😴 So kar uth gaye — health full! ❤️',2600);
    burst(G.px,2,G.pz,0x9be15d,24,1.8,3.4);refreshHUD();saveGame();return;
  }
  toast('Paas koi nahi hai. Logon ke paas ja kar BAAT dabao 💬',1700);
}
function hurtPlayer(dmg){
  if(G.dead||G.dashT>0)return;
  if(G.blocking){dmg*=0.25;SFX.clang(0.7);burst(G.px,1.4,G.pz,0xffd76a,8,1.4,2);}
  G.hp-=dmg;G.hurtT=0.4;SFX.hurt();
  $('vignette').style.opacity=0.9;
  setTimeout(()=>$('vignette').style.opacity=0,260);
  burst(G.px,1.5,G.pz,0xff4a3a,12,1.8,3);
  refreshHUD();
  if(G.hp<=0){
    G.hp=0;G.dead=true;G.paused=true;
    playerPerson.g.rotation.x=-Math.PI/2;playerPerson.g.position.y=0.5;
    $('deadScreen').classList.remove('hidden');saveGame();
  }
}
$('btnRespawn').onclick=()=>{
  G.dead=false;G.paused=false;G.hp=G.maxHp;
  G.px=0;G.pz=-6;G.ry=0;G.camYaw=Math.PI;G.py=0;G.vy=0;G.grounded=true;G.blocking=false;G.blockHeld=false;G.jumpQueued=false;G.jumpBufferT=0;
  playerPerson.g.rotation.x=0;playerPerson.g.position.set(G.px,0,G.pz);
  $('deadScreen').classList.add('hidden');
  toast('🏰 Etsu Town mein wapas aa gaye!',2400);refreshHUD();saveGame();
};

/* ---------- Per-frame updates ---------- */
function updatePlayer(dt){
  let ix=joyVec.x,iz=joyVec.y;
  if(keys.KeyW||keys.ArrowUp)iz-=1;
  if(keys.KeyS||keys.ArrowDown)iz+=1;
  if(keys.KeyA||keys.ArrowLeft)ix-=1;
  if(keys.KeyD||keys.ArrowRight)ix+=1;
  const mag=Math.hypot(ix,iz);
  G.moving=mag>0.12;
  if(G.moving){
    ix/=Math.max(mag,1);iz/=Math.max(mag,1);
    // camera-relative: forward on screen = away from camera
    const sin=Math.sin(G.camYaw),cos=Math.cos(G.camYaw);
    const wx=ix*cos-iz*sin, wz=-ix*sin-iz*cos;
    // Note: camYaw is direction camera looks FROM player; forward vector:
    const fx=-Math.sin(G.camYaw),fz=-Math.cos(G.camYaw);
    const rx=-fz,rz=fx;
    const mx=rx*ix+fx*(-iz), mz=rz*ix+fz*(-iz);
    const targetRy=Math.atan2(mx,mz);
    let diff=targetRy-G.ry;
    while(diff>Math.PI)diff-=Math.PI*2;
    while(diff<-Math.PI)diff+=Math.PI*2;
    G.ry+=diff*Math.min(1,dt*14);
    let speed=7.2*(G.dashT>0?2.15:1)*(G.blocking?0.35:1);
    if(nearRiver(G.px,G.pz,2.6)&&dist2d(G.px,G.pz,1,26.5)>4)speed*=0.55; // wading
    const pos={x:G.px+mx*speed*dt,z:G.pz+mz*speed*dt};
    resolveCollisions(pos,0.48);
    G.px=pos.x;G.pz=pos.z;
    G.walkPhase+=dt*(G.dashT>0?15:10.5);
    G.stepT-=dt;
    if(G.stepT<=0){G.stepT=0.34;SFX.step();}
  }
  G.jumpBufferT=Math.max(0,G.jumpBufferT-dt);
  if(G.grounded&&G.jumpBufferT>0&&!G.blocking){G.jumpQueued=true;G.jumpBufferT=0;}
  if(G.jumpQueued&&G.grounded&&!G.blocking){G.vy=7.6;G.grounded=false;G.jumpT=0.8;}
  G.jumpQueued=false;
  if(!G.grounded){G.py+=G.vy*dt;G.vy-=19*dt;G.jumpT=Math.max(0,(G.jumpT||0)-dt);
    if(G.py<=0){G.py=0;G.vy=0;G.grounded=true;G.jumpT=0;burst(G.px,0.15,G.pz,0xd8c9a8,7,1,0.8);}}
  /* effective block state from held input every frame (hold/release) */
  G.blocking=G.blockHeld&&G.playing&&!G.paused&&!G.dead&&G.grounded&&G.atkT<=0;
  G.atkCd=Math.max(0,G.atkCd-dt);G.dashCd=Math.max(0,G.dashCd-dt);
  G.dashT=Math.max(0,G.dashT-dt);G.hurtT=Math.max(0,G.hurtT-dt);
  const p=playerPerson;
  p.g.position.set(G.px,G.py+((window.__paladin&&window.__paladin.loaded)?0:(G.moving&&G.grounded?Math.abs(Math.sin(G.walkPhase))*0.09:Math.sin(G.time*2.2)*0.03)),G.pz);
  p.g.rotation.y=G.ry;
  const swing=G.moving?Math.sin(G.walkPhase)*0.75:0;
  p.legL.rotation.x=swing;p.legR.rotation.x=-swing;
  p.armL.rotation.x=-swing*0.85;
  if(G.atkT>0){
    G.atkT-=dt;
    const t=1-G.atkT/0.34;
    p.armR.rotation.x=-2.5*Math.sin(t*Math.PI);
    p.armR.rotation.z=-0.7*Math.sin(t*Math.PI);
    p.g.rotation.y=G.ry+Math.sin(t*Math.PI)*0.35;
  }else{
    p.armR.rotation.x=swing*0.85-0.15;p.armR.rotation.z=0;
  }
  if(G.hurtT>0)p.g.position.y+=Math.sin(G.hurtT*30)*0.05;
  // slow regen in town
  if(Math.hypot(G.px,G.pz)<40&&G.hp<G.maxHp&&G.hp>0){
    G.hp=Math.min(G.maxHp,G.hp+dt*1.1);
    if(((G.time*2)|0)!==(((G.time-dt)*2)|0))refreshHUD();
  }
  // nearest NPC / bed prompts
  let near=null,nd=4.2;
  for(const n of npcs){
    const d=dist2d(G.px,G.pz,n.person.g.position.x,n.person.g.position.z);
    if(d<nd){nd=d;near=n;}
  }
  G.nearNPC=near;
  G.nearBed=beds.some(b=>dist2d(G.px,G.pz,b.x,b.z)<2.4);
  const prompt=$('prompt');
  if(near){prompt.textContent='💬 '+near.name+' se baat karo (BAAT / E)';prompt.classList.remove('hidden');}
  else if(G.nearBed){prompt.textContent='🛏️ Bed par so kar health full karo (BAAT / E)';prompt.classList.remove('hidden');}
  else prompt.classList.add('hidden');
  // roof hide when inside a building (dollhouse view)
  for(const h of houses){
    const dx=G.px-h.x,dz=G.pz-h.z;
    const c=Math.cos(-h.rot),s=Math.sin(-h.rot);
    const lx=dx*c-dz*s,lz=dx*s+dz*c;
    const inside=Math.abs(lx)<h.hw+0.4&&Math.abs(lz)<h.hd+0.4;
    h.roof.visible=!inside;
    if(inside)h._inside=true;else h._inside=false;
  }
}
let npcSoundT=0,birdT=4;
function updateNPCs(dt){
  npcSoundT-=dt;birdT-=dt;
  if(birdT<=0){birdT=rand(4,11);if(Math.hypot(G.px,G.pz)<70)SFX.bird();}
  for(const n of npcs){
    const p=n.person,t=G.time*2.6+n.phase;
    n.mark.position.y=3.95*(n.look.scale||1)+Math.sin(G.time*3+n.phase)*0.14;
    const d=dist2d(G.px,G.pz,p.g.position.x,p.g.position.z);
    const vol=clamp(1-d/26,0,1);
    if(n.anim==='patrol'){
      n.patrolT+=dt;
      const px=n.homeX+Math.sin(n.patrolT*0.32)*3.4;
      const dir=Math.cos(n.patrolT*0.32)>0?1:-1;
      p.g.position.x=px;p.g.position.z=n.homeZ+Math.sin(n.patrolT*0.64)*0.7;
      p.g.rotation.y=dir>0?Math.PI/2:-Math.PI/2;
      const sw=Math.sin(G.time*8+n.phase)*0.55;
      p.legL.rotation.x=sw;p.legR.rotation.x=-sw;
      p.armL.rotation.x=-sw*0.7;p.armR.rotation.x=-0.25;
    }else if(n.anim==='wave'){
      p.g.rotation.y=n.ry+Math.sin(G.time*0.7+n.phase)*0.25;
      p.armR.rotation.x=-2.6+Math.sin(G.time*5)*0.45;
      p.armL.rotation.x=Math.sin(G.time*1.8)*0.12;
      p.g.position.y=Math.abs(Math.sin(G.time*2.4+n.phase))*0.05;
    }else{
      const cyc=Math.sin(t*2.1);
      const strike=Math.pow(Math.max(0,Math.sin(t*2.1+0.6)),6);
      if(n.anim==='chop'||n.anim==='hammer'||n.anim==='pick'||n.anim==='hoe'){
        p.armR.rotation.x=-0.5-cyc*1.05;
        p.armL.rotation.x=-0.5-cyc*0.95;
        p.g.rotation.x=0.12+strike*0.16;
        if(vol>0.03&&npcSoundT<=0&&strike>0.92){
          if(n.anim==='chop')SFX.chop();
          else if(n.anim==='hammer')SFX.clang(vol);
          else SFX.tink(vol);
          npcSoundT=0.09;
          const fx=n.homeX+Math.sin(n.ry)*1.8,fz=n.homeZ+Math.cos(n.ry)*1.8;
          burst(fx,1.3,fz,n.anim==='hammer'?0xffb35c:n.anim==='chop'?0xc49a68:0xb8c4cc,4,1.1,1.8);
        }
      }else if(n.anim==='water'){
        p.armR.rotation.x=-0.95+Math.sin(t*1.3)*0.22;
        p.armL.rotation.x=-0.3;
        p.g.rotation.y=n.ry+Math.sin(t*0.55)*0.5;
        if(vol>0.03&&Math.random()<dt*7){
          const fx=p.g.position.x+Math.sin(p.g.rotation.y)*1.7,fz=p.g.position.z+Math.cos(p.g.rotation.y)*1.7;
          burst(fx,1.15,fz,0x6fd3ff,5,0.7,0.7);
          if(Math.random()<0.3)SFX.splash(vol);
        }
      }else if(n.anim==='saw'){
        p.armR.rotation.x=-0.95+Math.sin(t*3.4)*0.38;
        p.armL.rotation.x=-0.75;
        p.g.rotation.x=0.1+Math.sin(t*3.4)*0.06;
        if(vol>0.03&&npcSoundT<=0&&Math.sin(t*3.4)>0.96){noiseHit(0.14,1800,0.05*vol);npcSoundT=0.12;}
      }
    }
    // face player when very close (except workers keep working, just glance)
    if(d<3.4&&n.anim!=='patrol'){
      const want=Math.atan2(G.px-p.g.position.x,G.pz-p.g.position.z);
      if(n.anim==='wave')p.g.rotation.y=want;
    }
  }
}
function updateMonsters(dt){
  for(const m of monsters){
    if(m.dead){
      if(G.time>m.respawnAt){
        m.dead=false;m.hp=m.maxHp;m.x=m.homeX;m.z=m.homeZ;
        m.g.rotation.x=0;m.g.position.set(m.x,0,m.z);
        m.parts.barBg.visible=true;m.parts.barFg.visible=true;
        burst(m.x,1.2,m.z,0xc27aff,16,2,3);
      }
      continue;
    }
    m.atkCd=Math.max(0,m.atkCd-dt);m.hurtT=Math.max(0,m.hurtT-dt);
    const dP=dist2d(m.x,m.z,G.px,G.pz);
    const inTown=Math.hypot(G.px,G.pz)<41;
    if(dP<m.aggro&&!inTown&&G.playing&&!G.dead)m.state='chase';
    else if(m.state==='chase'&&(dP>m.aggro*1.9||inTown))m.state='return';
    let tx=null,tz=null,sp=m.speed;
    if(m.state==='chase'){tx=G.px;tz=G.pz;}
    else if(m.state==='return'){tx=m.homeX;tz=m.homeZ;if(dist2d(m.x,m.z,tx,tz)<2)m.state='wander';}
    else{
      m.wt-=dt;
      if(m.wt<=0){m.wt=rand(2.5,6);const a=rand(0,6.3),r=rand(0,13);m.tx=m.homeX+Math.sin(a)*r;m.tz=m.homeZ+Math.cos(a)*r;}
      tx=m.tx;tz=m.tz;sp=m.speed*0.38;
    }
    const d=dist2d(m.x,m.z,tx,tz);
    let moving=false;
    if(d>0.4&&!(m.state==='chase'&&dP<1.9)){
      const dx=(tx-m.x)/d,dz=(tz-m.z)/d;
      m.x+=dx*sp*dt;m.z+=dz*sp*dt;moving=true;
      const want=Math.atan2(dx,dz);
      let diff=want-m.ry;
      while(diff>Math.PI)diff-=Math.PI*2;
      while(diff<-Math.PI)diff+=Math.PI*2;
      m.ry+=diff*Math.min(1,dt*7);
    }
    const pos={x:m.x,z:m.z};resolveCollisions(pos,0.6);
    // monsters stay out of town
    const dc=Math.hypot(pos.x,pos.z);
    if(dc<42.5){pos.x*=42.5/dc;pos.z*=42.5/dc;}
    m.x=pos.x;m.z=pos.z;
    // attack
    if(m.state==='chase'&&dP<2.15&&m.atkCd<=0&&!G.dead){
      m.atkCd=1.15;m.lungeT=0.3;
      hurtPlayer(m.dmg+rand(-2,2));
      toast('💥 Monster ne maara! Health dekho!',1300);
    }
    m.lungeT=Math.max(0,(m.lungeT||0)-dt);
    // animation
    const t=G.time*(moving?9:3)+m.phase;
    let bobY=0;
    if(m.type==='slime'){
      bobY=moving?Math.abs(Math.sin(t*1.15))*0.5:Math.abs(Math.sin(t*0.7))*0.16;
      const sq=1+Math.sin(t*1.15)*0.14;
      m.g.scale.set(MON_TYPES.slime.scale*sq,MON_TYPES.slime.scale*(2-sq)*0.92,MON_TYPES.slime.scale*sq);
    }else if(m.type==='wolf'){
      bobY=moving?Math.abs(Math.sin(t))*0.12:0;
      m.parts.legs.forEach((leg,i)=>leg.rotation.x=moving?Math.sin(t+(i%2?Math.PI:0)+(i>1?0.5:0))*0.8:0);
      m.parts.tail.rotation.z=Math.sin(t*0.8)*0.4;
    }else{
      bobY=moving?Math.abs(Math.sin(t))*0.09:Math.sin(t*0.5)*0.03;
      const sw=moving?Math.sin(t)*0.7:0;
      m.parts.legL.rotation.x=sw;m.parts.legR.rotation.x=-sw;
      m.parts.armL.rotation.x=-sw*0.8-0.2;
      m.parts.armR.rotation.x=m.lungeT>0?-2.4*Math.sin((1-m.lungeT/0.3)*Math.PI):sw*0.8-0.35;
    }
    m.g.position.set(m.x,bobY,m.z);
    m.g.rotation.y=m.ry;
    if(m.hurtT>0)m.g.position.x+=rand(-0.07,0.07);
    // hp bar
    const frac=clamp(m.hp/m.maxHp,0,1);
    m.parts.barFg.scale.x=1.44*frac;
    m.parts.barFg.material.color.set(frac>0.5?0x7ed957:frac>0.25?0xffb35c:0xff4a3a);
    const showBar=dP<26&&m.hp<m.maxHp;
    m.parts.barBg.visible=showBar;m.parts.barFg.visible=showBar;
  }
}
function updateNodes(dt){
  for(const n of nodes){
    if(!n.alive){
      if(G.time>n.respawnAt){
        n.alive=true;n.hp=n.maxHp;
        nodeVisual(n,0.01);n.growT=0.001;
        burst(n.x,1.5,n.z,0x9be15d,12,1.6,2.6);
      }
      continue;
    }
    if(n.growT!==undefined&&n.growT<1){
      n.growT=Math.min(1,n.growT+dt*0.7);
      nodeVisual(n,n.growT);
      if(n.growT>=1)delete n.growT;
    }
    if(n.shake>0){
      n.shake-=dt;
      const s=1+Math.sin(n.shake*46)*0.045*(n.shake/0.3);
      nodeVisual(n,s);
      if(n.shake<=0)nodeVisual(n,1);
    }
  }
}
function updateCamera(dt){
  const inside=houses.some(h=>h._inside);
  const targetDist=inside?7.5:G.camDist;
  const pitch=inside?Math.max(G.camPitch,0.85):G.camPitch;
  const cx=G.px+Math.sin(G.camYaw)*Math.cos(pitch)*targetDist;
  const cz=G.pz+Math.cos(G.camYaw)*Math.cos(pitch)*targetDist;
  const cy=1.8+Math.sin(pitch)*targetDist;
  camera.position.lerp(new THREE.Vector3(cx,Math.max(cy,1.6),cz),Math.min(1,dt*7));
  camera.lookAt(G.px,1.9,G.pz);
  sun.position.set(G.px+60,90,G.pz+35);
  sun.target.position.set(G.px,0,G.pz);
}
function updateAmbience(dt){
  waterMats.forEach((tex,i)=>{tex.offset.y-=dt*(0.14+i*0.012);tex.offset.x+=dt*0.02;});
  if(waterfallTex)waterfallTex.offset.y-=dt*1.5;
  clouds.forEach((c,i)=>{c.position.x+=dt*(0.55+i*0.03);if(c.position.x>150)c.position.x=-150;});
  if(houses.flag)houses.flag.rotation.y=Math.sin(G.time*3.2)*0.35;
  if(window.__phase1Pollen){window.__phase1Pollen.rotation.y=G.time*0.012;
    window.__phase1Pollen.position.y=Math.sin(G.time*0.7)*0.35;}
  if(AC&&waterGain&&!muted){
    const dFall=dist2d(G.px,G.pz,-48,-48);
    const dRiver=nearRiver(G.px,G.pz,7)?6:40;
    const v=clamp(1-Math.min(dFall,dRiver+14)/46,0,1)*0.16;
    waterGain.gain.value=lerp(waterGain.gain.value,v,dt*3);
  }
}

/* ---------- Main loop ---------- */
let lastT=performance.now(),saveT=0;
function loop(now){
  requestAnimationFrame(loop);
  if(now-lastT<33)return; // 30 FPS cap (A06)
  let dt=Math.min((now-lastT)/1000,0.05);lastT=now;
  if(G.paused)dt=0;
  if(dt>0){
    G.time+=dt;
    if(G.playing&&!G.dead)updatePlayer(dt);
    updateNPCs(dt);updateMonsters(dt);updateNodes(dt);if(window.__v2)updateMixers(dt);
    updateParticles(dt);updateAmbience(dt);
    saveT+=dt;
    if(saveT>6&&G.playing){saveT=0;saveGame();}
  }else if(G.dead&&window.__v2)updateMixers(0); // death clip while paused
  updateCamera(Math.max(dt,0.016));
  renderer.render(scene,camera);
}
requestAnimationFrame(loop);

/* ---------- Start ---------- */
$('btnPlay').onclick=()=>{
  initAudio();if(AC&&AC.state==='suspended')AC.resume();
  $('startScreen').classList.add('hidden');
  $('hud').classList.remove('hidden');
  G.playing=true;G.paused=false;
  refreshHUD();
  toast('🏰 Etsu Town mein khush aamdeed! Logon se mission lo 💬',3600);
  SFX.mission();
};
refreshHUD();

/* ================= V2: real GLB models + ChatGPT missing items =================
   Shield (Kenney CC0), sword/bow/axe/pickaxe/hammer/anvil (Kenney CC0),
   wolf/goblin (Avramania CC0), dragon+bear (Kenney CC0),
   Fire/Ice Golem bosses (CGTrader Royalty Free, OBJ->GLB, decimated 29.7k->20k tris).
   Bear source FBX had no rig/animation: Kenney bear GLB + procedural bob/leg-swing.
   Orc FBX could not convert without Blender: brute stays procedural (honest fallback).
   Models load async; procedural mesh stays if a file fails. */
const V2={loaded:{},dragon:null,dragonT:0,mixers:[],npcModels:0};
/* P0 FIX: official Three.js r128 GLTFLoader (vendored GLTFLoader.js, matches
   three.min.js r128). Handles skeleton/skinning/animation + PBR
   MeshStandardMaterial (normal/roughness/metalness/emissive preserved).
   Custom parser removed. Each call loads fresh scene (safe for skinned clones). */
const _gltfLoader=(typeof THREE.GLTFLoader==='function')?new THREE.GLTFLoader():null;
function prepModel(root,tint,emissive){
  root.traverse(o=>{
    if(o.isMesh||o.isSkinnedMesh){
      o.castShadow=true;o.receiveShadow=false;
      o.frustumCulled=!o.isSkinnedMesh; // only skinned bounds can cull wrongly; static keeps culling
      const mats=Array.isArray(o.material)?o.material:[o.material];
      o.material=mats.map(m=>{
        if(!m||!m.isMeshStandardMaterial){
          return new THREE.MeshStandardMaterial({color:tint||0xcccccc,roughness:0.9,metalness:0.05,
            emissive:emissive||0x000000,emissiveIntensity:emissive?0.9:0,side:THREE.DoubleSide});}
        const c=m.clone(); // keep map/normal/rough/metal/emissive from file
        if(tint)c.color=new THREE.Color(tint);
        if(emissive){c.emissive=new THREE.Color(emissive);c.emissiveIntensity=0.55;}
        return c;});
      if(o.material.length===1)o.material=o.material[0];
    }});
  return root;
}
function playClip(root,animations,names,speed){
  if(!animations||!animations.length)return null;
  const clip=animations.find(a=>names.includes(a.name))||animations[0];
  const mixer=new THREE.AnimationMixer(root);
  const action=mixer.clipAction(clip);
  action.setLoop(THREE.LoopRepeat,Infinity);action.timeScale=speed||1;action.play();
  const entry={mixer,root,clip:clip.name,meshes:[]};
  root.traverse(o=>{if(o.isMesh||o.isSkinnedMesh)entry.meshes.push(o);});
  V2.mixers.push(entry);return entry;
}
/* Model cache: each GLB parsed once; repeats get skeleton-aware clone
   (THREE.SkeletonUtils.clone r128) so skinned NPCs/monsters sharing a
   file animate independently without re-parsing. */
const _glbCache={};
function loadGLB(url,cb){
  if(!_gltfLoader){console.warn('GLTFLoader missing',url);return;}
  const deliver=gltf=>{
    const scene=(THREE.SkeletonUtils&&THREE.SkeletonUtils.clone)
      ?THREE.SkeletonUtils.clone(gltf.scene):gltf.scene.clone(true);
    cb({scene:scene,animations:gltf.animations});};
  if(_glbCache[url]){_glbCache[url].then(deliver);return;}
  _glbCache[url]=new Promise((res,rej)=>{
    _gltfLoader.load(url,res,undefined,e=>{console.warn('GLB load fail',url,e);rej(e);});});
  _glbCache[url].then(deliver).catch(()=>{});
}
function fitModel(g,targetH){
  const bb=new THREE.Box3().setFromObject(g),size=new THREE.Vector3();bb.getSize(size);
  const s=targetH/Math.max(size.y,0.001);g.scale.setScalar(s);
  const bb2=new THREE.Box3().setFromObject(g);
  g.position.y-=bb2.min.y;return g;
}
function swapMonsterModel(type,file,targetH,tint,emissive,ry,clipNames){
  monsters.filter(m=>m.type===type).forEach(m=>{
    loadGLB('models/'+file,gltf=>{
      V2.loaded[type]=true;
      const model=fitModel(prepModel(gltf.scene,tint,emissive),targetH);
      model.rotation.y=ry||0;
      m.g.children.slice().forEach(c=>{if(c!==m.parts.barBg&&c!==m.parts.barFg)c.visible=false;});
      m.g.add(model);m.model=model;
      if(clipNames)m.mixerEntry=playClip(model,gltf.animations,clipNames,1);
    });});
}
swapMonsterModel('wolf','wolf.glb',1.55);
swapMonsterModel('goblin','goblin.glb',2.1);
swapMonsterModel('bear','bear.glb',2.6,0x9a6a42);
swapMonsterModel('fireboss','fire-golem.glb',6.8,0x6b3420,0xff4400); // lava-crack emissive fallback (file has no PBR maps)
swapMonsterModel('iceboss','ice-golem.glb',6.8,0xa8d4ea,0x2266aa); // ice-glow emissive fallback
/* boss homes: fire south-east rocks, ice near waterfall mountain */
monsters.forEach(m=>{
  if(m.type==='fireboss'){m.x=m.homeX=78;m.z=m.homeZ=78;}
  if(m.type==='iceboss'){m.x=m.homeX=-78;m.z=m.homeZ=-20;}
  if(m.type==='bear'){m.x=m.homeX=m.homeX*0.8;m.z=m.homeZ=70+Math.random()*20;}
  m.g.position.set(m.x,0,m.z);
});
/* Shield on player left arm + real sword/bow/tools in hand (procedural fallback stays) */
loadGLB('models/shield.glb',gltf=>{
  const sh=fitModel(prepModel(gltf.scene),1.15);sh.position.set(-0.15,-0.55,0.28);sh.rotation.set(0.2,0.35,0);
  if(window.__palShieldBone){sh.scale.multiplyScalar(66);sh.position.set(0,-38,-4);sh.rotation.set(0,Math.PI,0);window.__palShieldBone.add(sh);}
  else playerPerson.armL.add(sh);
  V2.loaded.shield=true;V2.shield=sh;});
[['sword','sword.glb',1.5],['axe','axe.glb',1.25],['pick','pickaxe.glb',1.25]].forEach(([k,f,h])=>{
  loadGLB('models/'+f,gltf=>{const m=fitModel(prepModel(gltf.scene),h);m.rotation.x=Math.PI;
    toolMeshes[k].children.forEach(c=>c.visible=false);toolMeshes[k].add(m);V2.loaded[k]=true;});});
/* NPC real tools + anvil at forge */
loadGLB('models/hammer.glb',gltf=>{const n=npcs.find(n=>n.anim==='hammer');
  if(n){const m=fitModel(prepModel(gltf.scene),1.0);m.rotation.x=Math.PI;n.person.hand.children.forEach(c=>c.visible=false);n.person.hand.add(m);}});
loadGLB('models/anvil.glb',gltf=>{const m=fitModel(prepModel(gltf.scene),1.15);
  const n=npcs.find(n=>n.anim==='hammer');
  if(n){m.position.set(n.homeX+Math.sin(n.ry)*2.3,0,n.homeZ+Math.cos(n.ry)*2.3);m.rotation.y=n.ry;world.add(m);V2.loaded.anvil=true;}});
/* Dragon: flying boss-like circling over lake, red tint + glow eyes via emissive material tint */
loadGLB('models/dragon.glb',gltf=>{
  const d=fitModel(prepModel(gltf.scene,0xd94f3a,0x330d08),3.4);
  playClip(d,gltf.animations,['hover','idle'],1);
  const wrap=new THREE.Group();wrap.add(d);world.add(wrap);
  V2.dragon=wrap;V2.loaded.dragon=true;
  const lbl=labelSprite('🐉 Dragon',3.4,'#ffd76a','rgba(60,10,10,.55)');lbl.position.y=4.4;wrap.add(lbl);});
/* Waterfall foam particles + river sparkle (light, reuses particle pool) */
setInterval(()=>{if(!G.playing||G.paused)return;
  if(dist2d(G.px,G.pz,-48,-48)<55)burst(-48+rand(-3,3),0.5,-48+rand(-3,3),0xffffff,3,1.4,2.2);
},420);
const _origAmbience=updateAmbience;
updateAmbience=function(dt){_origAmbience(dt);
  if(V2.dragon){V2.dragonT+=dt*0.11;const a=V2.dragonT;
    V2.dragon.position.set(64+Math.sin(a)*26,17+Math.sin(G.time*0.9)*1.6,58+Math.cos(a)*26);
    V2.dragon.rotation.y=a+Math.PI;V2.dragon.rotation.z=0.18;}
  /* boss ground-slam telegraph particles when chasing close */
  monsters.forEach(m=>{if((m.type==='fireboss'||m.type==='iceboss')&&!m.dead&&m.state==='chase'&&Math.random()<dt*6)
    burst(m.x+rand(-2,2),0.4,m.z+rand(-2,2),m.type==='fireboss'?0xff7a26:0xbfe6f5,4,1.2,2.4);});
};

/* P2: 6 rigged NPC GLBs (Kenney Mini Characters, 32 clips each) into roster.
   Procedural person hidden except name label + mission mark; jobs/missions/
   sounds/props unchanged. Job clip via AnimationMixer (attack/interact/walk). */
const NPC_GLB={
  chop:['character-male-a.glb','attack-melee-right',0.85],
  hammer:['character-worker.glb','attack-melee-right',0.9],
  pick:['character-male-b.glb','attack-melee-right',0.85],
  water:['character-female-a.glb','interact-right',0.8],
  hoe:['character-male-b.glb','attack-melee-left',0.75],
  saw:['character-worker.glb','interact-right',1.1],
  wave:['character-male-a.glb','emote-yes',0.9],
  patrol:['character-knight.glb','walk',1.0]
};
npcs.forEach(n=>{
  const spec=n.name.startsWith('Seth')?['character-soldier.glb','idle',0.9]:NPC_GLB[n.anim];
  if(!spec)return;
  loadGLB('models/'+spec[0],gltf=>{
    const tint=n.name.startsWith('Seth')?0xd8a83a:(n.anim==='hoe'?0xb8c49a:(n.anim==='saw'?0x9ab8d8:null));
    const model=fitModel(prepModel(gltf.scene,tint),2.55*(n.look.scale||1));
    n.person.g.children.slice().forEach(c=>{if(c!==n.mark&&c.type!=='Sprite')c.visible=false;});
    n.person.g.add(model);n.model=model;V2.npcModels++;
    n.mixerEntry=playClip(model,gltf.animations,[spec[1],'idle'],spec[2]);
    /* tool prop follows animated arm-right bone (chop/hammer/pick/saw) */
    const toolFile={chop:'axe.glb',hammer:'hammer.glb',pick:'pickaxe.glb',saw:'axe.glb'}[n.anim];
    if(toolFile)loadGLB('models/'+toolFile,tg=>{
      const arm=model.getObjectByName('arm-right');if(!arm)return;
      const tool=fitModel(prepModel(tg.scene),0.20); // local units, ~1m after model fit scale
      tool.position.set(0,-0.14,0.03);tool.rotation.x=Math.PI*0.85;
      arm.add(tool);n.toolModel=tool;});
  });
});
/* PHASE2: Mixamo Paladin player (FBX->GLB Blender, 14,660 tris, 1024 textures,
   clips idle/walk/run/sprint/jump/sword/block/hit/death/dodge).
   Movement/camera/collision/combat unchanged; procedural person hidden on load,
   stays as fallback if GLB fails. Model faces +Z like procedural person. */
const PAL={loaded:false,mixer:null,actions:{},cur:null,atkAnimT:0,hitAnimT:0,prevAtk:0,prevHurt:0,prevGrounded:true,model:null,airT:0,pendingHit:false,pendingHitAir:false,pendingHitT:0};
function palPlay(name,once,speed,force){
  const a=PAL.actions[name];if(!a||PAL.cur===name&&!force)return;
  a.reset();a.enabled=true;
  a.setLoop(once?THREE.LoopOnce:THREE.LoopRepeat,once?1:Infinity);
  a.clampWhenFinished=!!once;a.timeScale=speed||1;
  const prev=PAL.cur?PAL.actions[PAL.cur]:null;
  a.fadeIn(0.12);a.play();
  if(prev&&prev!==a)prev.fadeOut(0.12);
  PAL.cur=name;
}
/* Jump clip synced to physics: airborne time = 2*7.6/19 = 0.8s. Each frame
   timeScale is set so the clip ends exactly at touchdown (remaining air
   time solved from py/vy), so no idle/frozen pose before landing and no
   early cut. After a hit/sword interrupt mid-air, resumeJump() re-enters
   the clip at the current airborne phase instead of restarting it. */
const PAL_AIR_TOTAL=0.8;
function palJumpSync(){
  const a=PAL.actions.jump;if(!a)return;
  const dur=a.getClip().duration;
  const remain=Math.max(0.03,(G.vy+Math.sqrt(G.vy*G.vy+38*Math.max(0,G.py)))/19);
  a.timeScale=clamp((dur-a.time)/remain,0.4,6);
}
function palResumeJump(){
  const a=PAL.actions.jump;if(!a)return;
  palPlay('jump',true,2.45,true);
  a.time=clamp(PAL.airT/PAL_AIR_TOTAL,0,0.95)*a.getClip().duration;
  palJumpSync();
}
loadGLB('models/paladin.glb',gltf=>{
  const model=prepModel(gltf.scene);model.scale.setScalar(1.5); // posed height 1.73m*1.5=2.6; fitModel Box3 wrong here (armature scale 0.01, bones in cm)
  playerPerson.g.children.slice().forEach(c=>{c.visible=false;});
  playerPerson.g.add(model);PAL.model=model;PAL.loaded=true;V2.loaded.paladin=true;
  PAL.mixer=new THREE.AnimationMixer(model);
  gltf.animations.forEach(c=>{PAL.actions[c.name]=PAL.mixer.clipAction(c);});
  V2.paladinClips=gltf.animations.map(c=>c.name);
  palPlay('idle');
  /* tools + shield onto hand bones (bone world scale ~0.015, so x66) */
  let rHand=null,lHand=null;
  model.traverse(o=>{
    if(o.name.endsWith('RightHand'))rHand=o;
    if(o.name.endsWith('LeftHand'))lHand=o;});
  /* Grip verified from hand-bone axes (node test, idle/block/sword clips):
     bone world scale 0.015, so scale 66 restores authored metre size
     (sword 1.5m, axe/pick 1.25m, shield 1.15m) and bone-local position
     units are ~1.5cm each. Tool GLB is flipped (blade -Y in group), so
     rotation.x=PI points blade along hand +Y (finger direction, up-forward
     in sword clip); position.y=-8 puts the guard at the fist.
     Shield: rotation.y=PI makes its face normal point forward (+Z world in
     idle/block); position.y=-38 centres the fitModel bottom-origin shield
     on the fist, z=-4 pushes it 6cm in front of the hand. */
  if(rHand)Object.values(toolMeshes).forEach(m=>{
    m.scale.setScalar(66);m.position.set(0,-8,0);m.rotation.set(Math.PI,0,0);rHand.add(m);});
  if(lHand){window.__palShieldBone=lHand;
    if(V2.shield){V2.shield.scale.multiplyScalar(66);V2.shield.position.set(0,-38,-4);
      V2.shield.rotation.set(0,Math.PI,0);lHand.add(V2.shield);}}
});
function palStartHit(){PAL.pendingHit=false;PAL.pendingHitAir=false;PAL.pendingHitT=0;
  PAL.hitAnimT=0.55;palPlay('hit',true,1.6,true);}
function updatePaladin(dt){
  if(!PAL.loaded)return;
  if(G.dead){playerPerson.g.rotation.x=0;playerPerson.g.position.y=0;
    /* death wins: no pending/stale hit, sword or hit timer survives it */
    PAL.pendingHit=false;PAL.pendingHitAir=false;PAL.pendingHitT=0;
    PAL.atkAnimT=0;PAL.hitAnimT=0;PAL.prevAtk=G.atkT;PAL.prevHurt=G.hurtT;PAL.prevGrounded=G.grounded;
    if(PAL.cur!=='death')palPlay('death',true,1);
    PAL.mixer.update(dt||0.033);return;}
  if(PAL.cur==='death')palPlay('idle');
  /* airborne clock for jump phase/resume; reset on ground */
  if(G.grounded)PAL.airT=0;else PAL.airT+=dt;
  /* a hit queued mid-air goes stale on landing: never play it on the ground */
  if(!PAL.prevGrounded&&G.grounded&&PAL.pendingHit&&PAL.pendingHitAir){
    PAL.pendingHit=false;PAL.pendingHitAir=false;PAL.pendingHitT=0;}
  /* Priority: death > sword > hit (not while blocking) > jump > block > locomotion.
     Hit/sword may interrupt jump mid-air; when they end still airborne the
     jump clip resumes at the current phase (never frozen, never idle).
     A hit landing during sword is queued (pendingHit) and plays as soon as
     the sword finishes, unless it went stale (landing/death/block/expiry). */
  if(G.atkT>0&&PAL.prevAtk<=0){PAL.atkAnimT=0.55;PAL.hitAnimT=0;palPlay('sword',true,2.4,true);}
  if(G.hurtT>0&&PAL.prevHurt<=0&&!G.blocking){
    if(PAL.atkAnimT>0){PAL.pendingHit=true;PAL.pendingHitAir=!G.grounded;PAL.pendingHitT=0.9;}
    else palStartHit();
  }
  else if(PAL.prevGrounded&&!G.grounded&&PAL.atkAnimT<=0&&PAL.hitAnimT<=0)palPlay('jump',true,2.45,true);
  PAL.prevAtk=G.atkT;PAL.prevHurt=G.hurtT;PAL.prevGrounded=G.grounded;
  PAL.atkAnimT=Math.max(0,PAL.atkAnimT-dt);PAL.hitAnimT=Math.max(0,PAL.hitAnimT-dt);
  if(PAL.pendingHit){
    PAL.pendingHitT-=dt;
    if(PAL.pendingHitT<=0||G.blocking){PAL.pendingHit=false;PAL.pendingHitAir=false;PAL.pendingHitT=0;}
    else if(PAL.atkAnimT<=0&&PAL.hitAnimT<=0)palStartHit();
  }
  if(PAL.atkAnimT<=0&&PAL.hitAnimT<=0){
    if(!G.grounded){
      /* airborne: jump only until physics landing; resume after interrupt */
      if(PAL.cur!=='jump')palResumeJump();else palJumpSync();
    }else if(G.blocking){
      /* block: play once and hold the guard pose while held (clamp);
         release falls through to locomotion next frame */
      palPlay('block',true,1.6);
    }else{
      const keyMove=keys.KeyW||keys.KeyA||keys.KeyS||keys.KeyD||keys.ArrowUp||keys.ArrowDown||keys.ArrowLeft||keys.ArrowRight;
      const mag=keyMove?1:Math.hypot(joyVec.x,joyVec.y);
      if(G.dashT>0)palPlay('sprint',false,1.25);
      else if(G.moving&&mag>0.12&&mag<0.55)palPlay('walk',false,1.15);
      else if(G.moving)palPlay('run',false,1.1);
      else palPlay('idle',false,1);
    }
  }
  PAL.mixer.update(dt);
}
window.__paladin=PAL;

/* ================= Phase 2.4: real environment assets =================
   Downloaded assets integrated at runtime (all free licenses):
   - Quaternius Stylized Nature MegaKit (CC0): CommonTree/Pine variants,
     bush-flowers, wispy grass, flower group, mushroom, medium rocks.
   - Poly Haven (CC0): fern, boulder (98k->2.8k), moss rock set (63k->3.5k),
     stump (41k->1.8k), dead trunk (102k->4k), crate, lantern, chair, table.
   - Medieval House 003 (CGTrader Royalty Free, ilk hom23): 89.8k->17.7k tris,
     4K maps -> diffuse/normal 1024 + roughness 512, hero farmhouse.
   - Poly Haven PBR texture sets (512) on ground/forest floor/paths/plaza,
     building stone walls, clay roofs, wood, cliff mountains, town wall.
   Gatherable tree/rock/iron nodes keep their data/colliders/harvest logic;
   only the visual instance is swapped (nodeVisual updates both). Procedural
   cone/dodecahedron visuals hide only after the real variants load, so a
   failed GLB leaves the old visual as fallback. Instances are chunked into
   36m cells and distance-culled with decorChunks (92m + cell radius). */
const ENV={loaded:{},nodeParts:{tree:{},rock:{},iron:{}},treesReady:0,rocksReady:0};
window.__env=ENV;
const _envDummy=new THREE.Object3D();
function envParts(scene,targetH,tint){
  scene.updateMatrixWorld(true);
  const bb=new THREE.Box3().setFromObject(scene),size=new THREE.Vector3();
  bb.getSize(size);
  const s=targetH/Math.max(size.y,0.001);
  const cx=(bb.min.x+bb.max.x)/2,cz=(bb.min.z+bb.max.z)/2;
  const parts=[];
  scene.traverse(o=>{
    if(!o.isMesh)return;
    const geo=o.geometry.clone();
    geo.applyMatrix4(o.matrixWorld);
    geo.translate(-cx,-bb.min.y,-cz);
    geo.scale(s,s,s);
    let mat=Array.isArray(o.material)?o.material[0]:o.material;
    mat=mat.clone();
    mat.side=THREE.DoubleSide; // alpha-card foliage + house interior
    if(mat.transparent){mat.alphaTest=0.42;mat.transparent=false;}
    if(tint)mat.color=new THREE.Color(tint);
    parts.push({geo,mat});
  });
  return parts;
}
function envSetMatrix(mesh,idx,p,scaleMul){
  const sm=scaleMul===undefined?1:scaleMul;
  _envDummy.position.set(p.x,p.y||0,p.z);
  _envDummy.rotation.set(0,p.ry||0,0);
  _envDummy.scale.set(Math.max(p.s*sm,0.001),Math.max((p.sy||p.s)*sm,0.001),Math.max(p.s*sm,0.001));
  _envDummy.updateMatrix();
  mesh.setMatrixAt(idx,_envDummy.matrix);
  mesh.instanceMatrix.needsUpdate=true;
}
function envInstanced(file,targetH,placements,opts){
  opts=opts||{};
  loadGLB('models/'+file,gltf=>{
    const parts=envParts(gltf.scene,targetH,opts.tint);
    const cells={};
    placements.forEach(p=>{
      const k=Math.floor(p.x/36)+','+Math.floor(p.z/36);
      (cells[k]=cells[k]||[]).push(p);
    });
    for(const k in cells){
      const list=cells[k];
      let cx=0,cz=0;list.forEach(p=>{cx+=p.x;cz+=p.z;});
      cx/=list.length;cz/=list.length;
      let r=0;list.forEach(p=>{r=Math.max(r,Math.hypot(p.x-cx,p.z-cz));});
      parts.forEach(part=>{
        const im=new THREE.InstancedMesh(part.geo,part.mat,list.length);
        im.castShadow=opts.cast!==false;
        im.receiveShadow=true;im.frustumCulled=false;
        list.forEach((p,j)=>{
          envSetMatrix(im,j,p);
          if(p.nodeKind){
            const reg=ENV.nodeParts[p.nodeKind];
            (reg[p.nodeIdx]=reg[p.nodeIdx]||[]).push({mesh:im,idx:j,p});
          }
        });
        world.add(im);
        decorChunks.push({mesh:im,cx,cz,r:r+5});
      });
    }
    ENV.loaded[file]=placements.length;
    if(opts.onLoad)opts.onLoad();
  });
}
window.__envNodeVisual=function(n,scaleMul){
  const list=ENV.nodeParts[n.kind]&&ENV.nodeParts[n.kind][n.idx];
  if(list)list.forEach(e=>envSetMatrix(e.mesh,e.idx,e.p,scaleMul));
};
function hideGatherSrc(srcs){
  gatherChunks.forEach(c=>{if(srcs.includes(c.src)){c.hidden=true;c.mesh.visible=false;}});
}
/* --- gatherable trees: 5 real variants replace cone trees --- */
(function envTrees(){
  const files=['env-tree-common1.glb','env-tree-common3.glb','env-tree-common5.glb',
               'env-tree-pine1.glb','env-tree-pine5.glb'];
  const treeNodes=nodes.filter(n=>n.kind==='tree');
  files.forEach((f,vi)=>{
    const placements=treeNodes.filter((n,i)=>i%files.length===vi)
      .map(n=>({x:n.x,z:n.z,ry:n.ry,s:n.scale,nodeKind:'tree',nodeIdx:n.idx}));
    envInstanced(f,7.6,placements,{onLoad:()=>{
      if(++ENV.treesReady===files.length)hideGatherSrc([treeTrunk,treeLeaf1,treeLeaf2]);
    }});
  });
  /* decor round trees near town also get real trees (same colliders) */
  const townTrees=[[-30,26],[30,26],[-33,-18],[33,-20],[-24,-32],[24,-33]]
    .map((p,i)=>({x:p[0],z:p[1],ry:i*1.1,s:1.15}));
  envInstanced('env-tree-common1.glb',7.6,townTrees.slice(0,3));
  envInstanced('env-tree-common5.glb',7.6,townTrees.slice(3));
})();
/* --- gatherable rocks + iron base rock --- */
(function envRocks(){
  const rockNodes=nodes.filter(n=>n.kind==='rock');
  const variants=[['env-boulder.glb',0.9],['env-rock-medium1.glb',1.9],['env-rock-medium3.glb',1.9]];
  variants.forEach(([f,h],vi)=>{
    const placements=rockNodes.filter((n,i)=>i%variants.length===vi)
      .map(n=>({x:n.x,z:n.z,ry:n.ry,s:n.scale,sy:n.scale*0.9,nodeKind:'rock',nodeIdx:n.idx}));
    envInstanced(f,h,placements,{onLoad:()=>{
      if(++ENV.rocksReady===variants.length)hideGatherSrc([rockInst]);
    }});
  });
  const ironNodes=nodes.filter(n=>n.kind==='iron');
  envInstanced('env-boulder.glb',1.0,
    ironNodes.map(n=>({x:n.x,z:n.z,ry:n.ry,s:n.scale,sy:n.scale*0.95,nodeKind:'iron',nodeIdx:n.idx})),
    {tint:0xc09070,onLoad:()=>hideGatherSrc([ironRock])});
})();
/* --- decor vegetation / props (seeded scatter, chunk-culled, no shadows) --- */
(function envDecor(){
  function scatter(n,minR,maxR,sMin,sMax){
    const out=[];
    for(let i=0;i<n;i++){
      const[x,z]=scatterPos(minR,maxR);
      out.push({x,z,ry:rand(0,6.3),s:rand(sMin,sMax)});
    }
    return out;
  }
  envInstanced('env-grass-wispy.glb',0.85,scatter(180,16.5,112,0.7,1.35),{cast:false});
  envInstanced('env-flower-group.glb',0.95,scatter(54,17,100,0.75,1.25),{cast:false});
  envInstanced('env-bush-flowers.glb',1.5,scatter(48,17,105,0.8,1.5),{cast:false});
  envInstanced('env-fern.glb',0.45,scatter(42,30,112,0.9,1.7),{cast:false});
  envInstanced('env-mushroom.glb',0.55,scatter(30,30,110,0.8,1.6),{cast:false});
  envInstanced('env-stump.glb',0.6,scatter(14,42,110,0.9,1.6));
  envInstanced('env-rock-moss.glb',1.35,scatter(10,44,110,0.8,1.4));
  /* fallen dead trunks near waterfall / forest edge */
  const trunks=[[-38,-30],[-56,-34],[52,-40],[-70,10],[74,26],[-44,58],[40,74],[86,-16]]
    .map((p,i)=>({x:p[0],z:p[1],ry:i*0.9+0.4,s:1.15}));
  envInstanced('env-dead-trunk.glb',0.45,trunks);
  /* bank rocks: medium rocks along river/pond/lake + hero boulders at waterfall */
  const bank=[];
  for(let i=0;i<56;i++){
    let x,z;
    if(i<34){const seg=(srand()*(riverPts.length-1))|0,t=srand();
      const[ax,az]=riverPts[seg],[bx,bz]=riverPts[seg+1];
      x=ax+(bx-ax)*t+rand(-4.6,4.6);z=az+(bz-az)*t+rand(-4.6,4.6);
      if(nearRiver(x,z,3.2)){x+=5.5;z+=3.5;}
    }else if(i<45){const a=rand(0,6.3);x=-45+Math.sin(a)*rand(11.6,13.2);z=-43+Math.cos(a)*rand(11.6,13.2);}
    else{const a=rand(0,6.3);x=64+Math.sin(a)*rand(18.6,20.6);z=58+Math.cos(a)*rand(18.6,20.6);}
    bank.push({x,z,ry:rand(0,6.3),s:rand(0.35,0.8)});
  }
  envInstanced('env-rock-medium1.glb',1.9,bank.slice(0,28));
  envInstanced('env-rock-medium3.glb',1.9,bank.slice(28));
  const hero=[[-52,-40],[-40,-52],[-55,-47],[-37,-45],[-48,-36],[-58,-52],
              [50,44],[78,48],[58,76],[-34,-20],[-24,2],[24,40]]
    .map((p,i)=>({x:p[0],z:p[1],ry:i*1.3,s:rand(1.5,2.4)}));
  envInstanced('env-boulder.glb',0.95,hero);
  /* town props: real crates at old crate spots + market, lanterns at lamps */
  const crates=[[13,15],[13.9,14.2],[-20,10],[21,-15],[-9,11.5],[9.5,12.5],[-11,-4.5],[14.5,15.2]]
    .map((p,i)=>({x:p[0],z:p[1],ry:i*0.7,s:1.15}));
  envInstanced('env-crate.glb',0.62,crates);
  const lamps=[[-6,12],[6,12],[-12,-2],[12,-2],[-5,-11],[5,-11],[0,32],[-24,10],[24,12]]
    .map(p=>({x:p[0]+0.42,z:p[1],y:2.45,ry:0,s:1.15}));
  envInstanced('env-lantern.glb',0.62,lamps,{cast:false});
  /* interior furniture: real table+chairs in hall and some houses */
  const tables=[],chairs=[];
  function furn(hx,hz,rot,lx,lz,lry,list,s){
    const cos=Math.cos(rot),sin=Math.sin(rot);
    list.push({x:hx+lx*cos+lz*sin,z:hz-lx*sin+lz*cos,ry:rot+(lry||0),s:s||1});
  }
  furn(0,-17,0,-3.6,1.8,0.3,tables);furn(0,-17,0,3.6,1.8,-0.3,tables);
  furn(0,-17,0,-3.6,3.1,Math.PI,chairs);furn(0,-17,0,3.6,3.1,Math.PI,chairs);
  furn(0,-17,0,-4.9,1.8,Math.PI/2,chairs);furn(0,-17,0,4.9,1.8,-Math.PI/2,chairs);
  houses.filter(h=>h.kind==='house').slice(0,6).forEach(h=>{
    furn(h.x,h.z,h.rot,1.2,0.6,0,tables,0.85);
    furn(h.x,h.z,h.rot,1.2,1.55,Math.PI,chairs,0.95);
    furn(h.x,h.z,h.rot,0.25,0.6,Math.PI/2,chairs,0.95);
  });
  envInstanced('env-table.glb',0.95,tables,{cast:false});
  envInstanced('env-chair.glb',1.0,chairs,{cast:false});
})();
/* --- hero medieval farmhouse (real model, enterable, own colliders) --- */
(function envHouse(){
  const hx=15,hz=52,ry=-0.5;
  envInstanced('env-house.glb',5.6,[{x:hx,z:hz,ry,s:1}],{});
  /* body ~6.2 wide x 9.45 deep at this scale, door gap 1.15 on +Z front */
  const cos=Math.cos(ry),sin=Math.sin(ry);
  function wall(lx,lz,hw,hd){
    addCollider(hx+lx*cos+lz*sin,hz-lx*sin+lz*cos,hw,hd,ry);
  }
  wall(0,-4.72,3.1,0.18);            // back
  wall(-3.1,0,0.18,4.72);wall(3.1,0,0.18,4.72); // sides
  const seg=(6.2-1.15)/2;
  wall(-(1.15/2+seg/2),4.72,seg/2,0.18);
  wall((1.15/2+seg/2),4.72,seg/2,0.18);
  const lbl=labelSprite('🏠 Farmhouse',3.6,'#ffd76a','rgba(60,35,10,.55)');
  lbl.position.set(hx,6.6,hz);world.add(lbl);
  /* table+chairs inside */
  envInstanced('env-table.glb',0.95,[{x:hx-1.2*cos-1.5*sin,z:hz+1.2*sin-1.5*cos,ry,s:0.9}],{cast:false});
  envInstanced('env-chair.glb',1.0,[
    {x:hx-1.2*cos-0.4*sin,z:hz+1.2*sin-0.4*cos,ry:ry+Math.PI,s:0.95},
    {x:hx+0.1*cos-1.5*sin,z:hz-0.1*sin-1.5*cos,ry:ry-Math.PI/2,s:0.95}],{cast:false});
})();

/* P3: mixer update nearby only + shadow/distance culling */
const _wp=new THREE.Vector3();
function updateMixers(dt){
  updatePaladin(dt);
  for(const e of V2.mixers){
    e.root.getWorldPosition(_wp);
    const d=dist2d(G.px,G.pz,_wp.x,_wp.z);
    const near=d<48;
    if(near)e.mixer.update(dt);
    const shadow=d<36;
    for(const mesh of e.meshes)if(mesh.castShadow!==shadow)mesh.castShadow=shadow;
  }
  for(const c of decorChunks)c.mesh.visible=!c.hidden&&dist2d(G.px,G.pz,c.cx,c.cz)<92+c.r;
  for(const c of gatherChunks)c.mesh.visible=!c.hidden&&dist2d(G.px,G.pz,c.cx,c.cz)<92+c.r;
  for(const n of npcs)if(n.model){
    const d=dist2d(G.px,G.pz,n.person.g.position.x,n.person.g.position.z);
    n.model.visible=d<75; // distance culling, label/mark stay
  }
}
const _origLoopUpdate=updateAmbience;
window.__v2=V2;

window.__game={G,npcs,monsters,nodes,houses,attack,interact,setTool,gainXP,openDialogue,queueJump,setBlocking};
/* QA screenshot presets: ?auto=1&view=town|hall|npc|waterfall|monster|bank */
if(QS.get('auto')){
  $('btnPlay').click();
  const view=QS.get('view')||'town';
  const views={
    town:{px:0,pz:44,ry:Math.PI,yaw:0,pitch:0.4},
    plaza:{px:0,pz:14,ry:Math.PI,yaw:0,pitch:0.38},
    hall:{px:0,pz:-15.5,ry:Math.PI,yaw:0,pitch:0.95},
    bank:{px:15.5,pz:-9,ry:-Math.PI/2,yaw:Math.PI/2,pitch:0.9},
    npc:{px:-18.6,pz:10.2,ry:-2.0,yaw:-2.0+Math.PI,pitch:0.3},
    forge:{px:11.2,pz:1.6,ry:-1.2,yaw:-1.2+Math.PI,pitch:0.34},
    waterfall:{px:-30,pz:-28,ry:-2.35,yaw:-2.35+Math.PI,pitch:0.3},
    lake:{px:44,pz:40,ry:2.4,yaw:2.4+Math.PI,pitch:0.36},
    monster:{px:0,pz:52,ry:0,yaw:0,pitch:0.36},
    forest:{px:52,pz:-52,ry:2.4,yaw:2.4+Math.PI,pitch:0.34},
    farmhouse:{px:6,pz:62,ry:-0.7,yaw:-0.7+Math.PI,pitch:0.34}
  };
  const v=views[view]||views.town;
  G.px=v.px;G.pz=v.pz;G.ry=v.ry;G.camYaw=v.yaw;G.camPitch=v.pitch;
  playerPerson.g.position.set(G.px,0,G.pz);
  if(view==='monster'){
    // bring a few monsters in front for the shot
    const spots=[[-4,60],[3,63],[8,58]];
    monsters.slice(0,3).forEach((m,i)=>{m.x=spots[i][0];m.z=spots[i][1];m.homeX=m.x;m.homeZ=m.z;m.hp=m.maxHp*0.6;});
    const wolf=monsters.find(m=>m.type==='wolf');if(wolf){wolf.x=-8;wolf.z=57;wolf.homeX=-8;wolf.homeZ=57;}
    const gob=monsters.find(m=>m.type==='goblin');if(gob){gob.x=12;gob.z=62;gob.homeX=12;gob.homeZ=62;}
  }
  if(QS.get('dlg')){const n=npcs[+QS.get('dlg')||0];if(n)setTimeout(()=>openDialogue(n),350);}
}
