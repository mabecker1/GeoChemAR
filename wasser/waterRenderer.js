import * as THREE from "../libs/three.module.min.js";
import { WATER_COUNT, OH_A, HOH_DEG, OM_A, Q_H, Q_M } from "./waterPhysics.js";

// Sichtmaßstab des alten GeoChemAR-Wasserprogramms wiederhergestellt:
// deutlich größere Startdarstellung des 100-Molekül-Clusters.
export const ANGSTROM_TO_SCENE = 0.00540;
const HALF_ANGLE=THREE.MathUtils.degToRad(HOH_DEG/2);
const LOCAL_H1=new THREE.Vector3(Math.sin(HALF_ANGLE)*OH_A,Math.cos(HALF_ANGLE)*OH_A,0);
const LOCAL_H2=new THREE.Vector3(-Math.sin(HALF_ANGLE)*OH_A,Math.cos(HALF_ANGLE)*OH_A,0);
const LOCAL_M=new THREE.Vector3(0,OM_A,0);
const Y_AXIS=new THREE.Vector3(0,1,0);

// Exakt dieselben Ball-and-Stick-Proportionen wie im bereits verwendeten
// GeoChemAR-Wassermodell (Ablenkungsversuch/EN-Wasser):
// ANGSTROM_TO_SCENE=0.033 -> O=0.0100, H=0.0070, Bindung=0.0020.
// Hier proportional auf den Clustermaßstab skaliert.
const REFERENCE_ANGSTROM_TO_SCENE=0.033;
const STYLE_SCALE=ANGSTROM_TO_SCENE/REFERENCE_ANGSTROM_TO_SCENE;
const O_RADIUS=0.0100*STYLE_SCALE;
const H_RADIUS=0.0070*STYLE_SCALE;
const BOND_RADIUS=0.0020*STYLE_SCALE;
const HB_DASHES=5;
const MAX_HBONDS=WATER_COUNT*2;

const _m=new THREE.Matrix4();
const _q=new THREE.Quaternion();
const _identityQ=new THREE.Quaternion();
const _p=new THREE.Vector3();
const _p2=new THREE.Vector3();
const _p3=new THREE.Vector3();
const _p4=new THREE.Vector3();
const _s=new THREE.Vector3();
const _unitScale=new THREE.Vector3(1,1,1);
const _h1=new THREE.Vector3();
const _h2=new THREE.Vector3();
const _trimA=new THREE.Vector3();
const _trimB=new THREE.Vector3();
const _trimSegment=new THREE.Vector3();

function coloredEspSurfaceGeometry(){
  const g=new THREE.SphereGeometry(1,28,20);
  const pos=g.attributes.position;
  const colors=new Float32Array(pos.count*3);
  const h1=LOCAL_H1.clone(),h2=LOCAL_H2.clone(),m=LOCAL_M.clone();
  const c0=new THREE.Color(0xe53020),c1=new THREE.Color(0xffdf35),c2=new THREE.Color(0x43c95a),c3=new THREE.Color(0x2cc8e8),c4=new THREE.Color(0x2357e8);
  const u=new THREE.Vector3(),p=new THREE.Vector3();
  const d1=h1.clone().normalize(),d2=h2.clone().normalize();
  function ramp(t){
    t=Math.max(0,Math.min(1,t));
    if(t<0.25)return c0.clone().lerp(c1,t/0.25);
    if(t<0.50)return c1.clone().lerp(c2,(t-0.25)/0.25);
    if(t<0.75)return c2.clone().lerp(c3,(t-0.50)/0.25);
    return c3.clone().lerp(c4,(t-0.75)/0.25);
  }
  for(let i=0;i<pos.count;i++){
    u.fromBufferAttribute(pos,i).normalize();
    const hLobe=Math.max(0,u.dot(d1),u.dot(d2));
    const radius=1.30+0.32*hLobe;
    p.copy(u).multiplyScalar(radius);
    pos.setXYZ(i,p.x,p.y,p.z);
    const r1=Math.max(0.35,p.distanceTo(h1));
    const r2=Math.max(0.35,p.distanceTo(h2));
    const rm=Math.max(0.35,p.distanceTo(m));
    const potential=Q_H/r1+Q_H/r2+Q_M/rm;
    // negative ESP -> red, positive ESP -> blue
    const t=0.5+0.5*Math.tanh(potential*2.7);
    const c=ramp(t);
    colors[3*i]=c.r;colors[3*i+1]=c.g;colors[3*i+2]=c.b;
  }
  g.setAttribute("color",new THREE.BufferAttribute(colors,3));
  g.computeVertexNormals();
  return g;
}

function setTrimmedCylinderMatrix(mesh,index,a,b,startRadius,endRadius){
  // Wie im etablierten GeoChemAR-Wassermodell: die Stäbe beginnen/enden
  // exakt an den Kugeloberflächen statt durch O/H hindurchzulaufen.
  const delta=_p.copy(b).sub(a);
  const fullLen=delta.length();
  if(fullLen<1e-8){
    _m.makeScale(0,0,0);mesh.setMatrixAt(index,_m);return;
  }
  const dir=_p3.copy(delta).multiplyScalar(1/fullLen);
  const ta=_trimA.copy(a).addScaledVector(dir,startRadius);
  const tb=_trimB.copy(b).addScaledVector(dir,-endRadius);
  const segment=_trimSegment.copy(tb).sub(ta);
  const len=segment.length();
  if(len<1e-8){
    _m.makeScale(0,0,0);mesh.setMatrixAt(index,_m);return;
  }
  _q.setFromUnitVectors(Y_AXIS,segment.clone().normalize());
  _p2.copy(ta).add(tb).multiplyScalar(0.5);
  _s.set(1,len,1);
  _m.compose(_p2,_q,_s);
  mesh.setMatrixAt(index,_m);
}

export class WaterRenderer{
  constructor(){
    this.group=new THREE.Group();
    this.group.name="water-ice-system";

    // Material, Farben und Kugel-/Stabauflösung exakt aus dem bereits
    // verwendeten GeoChemAR-Wassermodell.
    const matO=new THREE.MeshStandardMaterial({color:0xd93636,roughness:0.58,metalness:0});
    const matH=new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.48,metalness:0});
    const matBond=new THREE.MeshStandardMaterial({color:0xb8bec7,roughness:0.62,metalness:0});

    this.oxygen=new THREE.InstancedMesh(new THREE.SphereGeometry(O_RADIUS,36,26),matO,WATER_COUNT);
    this.hydrogen=new THREE.InstancedMesh(new THREE.SphereGeometry(H_RADIUS,28,20),matH,WATER_COUNT*2);
    this.bonds=new THREE.InstancedMesh(new THREE.CylinderGeometry(BOND_RADIUS,BOND_RADIUS,1,22,1,false),matBond,WATER_COUNT*2);
    this.oxygen.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.hydrogen.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bonds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.bonds,this.oxygen,this.hydrogen);

    const surfMat=new THREE.MeshPhongMaterial({
      vertexColors:true,transparent:true,opacity:0.60,shininess:62,specular:0x555555,
      side:THREE.FrontSide,depthWrite:false
    });
    this.surfaces=new THREE.InstancedMesh(coloredEspSurfaceGeometry(),surfMat,WATER_COUNT);
    this.surfaces.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.surfaces.renderOrder=3;
    this.surfaces.visible=false;
    this.group.add(this.surfaces);

    this.hbPositions=new Float32Array(MAX_HBONDS*HB_DASHES*2*3);
    const hbGeom=new THREE.BufferGeometry();
    hbGeom.setAttribute("position",new THREE.BufferAttribute(this.hbPositions,3));
    hbGeom.setDrawRange(0,0);
    const hbMat=new THREE.LineBasicMaterial({color:0x77d6ff,transparent:true,opacity:0.90,depthTest:true,depthWrite:false});
    this.hbondLines=new THREE.LineSegments(hbGeom,hbMat);
    this.hbondLines.renderOrder=2;
    this.hbondLines.visible=true;
    this.group.add(this.hbondLines);
    this.hbVisible=true;
    this.surfaceVisible=false;
  }

  setSurfaceVisible(on){this.surfaceVisible=!!on;this.surfaces.visible=this.surfaceVisible;}
  setHydrogenBondsVisible(on){this.hbVisible=!!on;this.hbondLines.visible=this.hbVisible;}

  update(sim){
    const scale=ANGSTROM_TO_SCENE;
    for(let i=0;i<WATER_COUNT;i++){
      const p=sim.positions[i],q=sim.quaternions[i];
      const op=_p.set(p.x*scale,p.y*scale,p.z*scale);
      _m.compose(op,_identityQ,_unitScale);
      this.oxygen.setMatrixAt(i,_m);

      _h1.copy(LOCAL_H1).applyQuaternion(q).add(p).multiplyScalar(scale);
      _h2.copy(LOCAL_H2).applyQuaternion(q).add(p).multiplyScalar(scale);
      const oScene=_p2.set(p.x*scale,p.y*scale,p.z*scale);

      _m.compose(_h1,_identityQ,_unitScale);this.hydrogen.setMatrixAt(2*i,_m);
      _m.compose(_h2,_identityQ,_unitScale);this.hydrogen.setMatrixAt(2*i+1,_m);
      setTrimmedCylinderMatrix(this.bonds,2*i,oScene,_h1,O_RADIUS,H_RADIUS);
      setTrimmedCylinderMatrix(this.bonds,2*i+1,oScene,_h2,O_RADIUS,H_RADIUS);

      _s.set(scale,scale,scale);
      _m.compose(oScene,q,_s);
      this.surfaces.setMatrixAt(i,_m);
    }
    this.oxygen.instanceMatrix.needsUpdate=true;
    this.hydrogen.instanceMatrix.needsUpdate=true;
    this.bonds.instanceMatrix.needsUpdate=true;
    this.surfaces.instanceMatrix.needsUpdate=true;

    this._updateHydrogenBonds(sim);
  }

  _updateHydrogenBonds(sim){
    if(!this.hbVisible){this.hbondLines.geometry.setDrawRange(0,0);return;}
    let v=0,bondCount=0;
    for(const hb of sim.hydrogenBonds){
      if(bondCount>=MAX_HBONDS)break;
      const donorP=sim.positions[hb.donor],q=sim.quaternions[hb.donor];
      const local=hb.hIndex===0?LOCAL_H1:LOCAL_H2;
      _p.copy(local).applyQuaternion(q).add(donorP).multiplyScalar(ANGSTROM_TO_SCENE);
      const acc=sim.positions[hb.acceptor];
      _p2.set(acc.x*ANGSTROM_TO_SCENE,acc.y*ANGSTROM_TO_SCENE,acc.z*ANGSTROM_TO_SCENE);
      _p3.copy(_p2).sub(_p);
      // Leave small gaps near H and O spheres.
      const len=_p3.length();if(len<1e-6)continue;
      _p3.multiplyScalar(1/len);
      const sx=_p.x+_p3.x*H_RADIUS*1.25, sy=_p.y+_p3.y*H_RADIUS*1.25, sz=_p.z+_p3.z*H_RADIUS*1.25;
      const fx=_p2.x-_p3.x*O_RADIUS*1.15, fy=_p2.y-_p3.y*O_RADIUS*1.15, fz=_p2.z-_p3.z*O_RADIUS*1.15;
      for(let d=0;d<HB_DASHES;d++){
        const t0=(d+0.08)/HB_DASHES;
        const t1=(d+0.60)/HB_DASHES;
        this.hbPositions[v++]=sx+(fx-sx)*t0;this.hbPositions[v++]=sy+(fy-sy)*t0;this.hbPositions[v++]=sz+(fz-sz)*t0;
        this.hbPositions[v++]=sx+(fx-sx)*t1;this.hbPositions[v++]=sy+(fy-sy)*t1;this.hbPositions[v++]=sz+(fz-sz)*t1;
      }
      bondCount++;
    }
    this.hbondLines.geometry.attributes.position.needsUpdate=true;
    this.hbondLines.geometry.setDrawRange(0,v/3);
  }

  dispose(){
    this.group.traverse(o=>{
      if(o.geometry)o.geometry.dispose?.();
      if(o.material){const ms=Array.isArray(o.material)?o.material:[o.material];for(const m of ms)m.dispose?.();}
    });
  }
}
