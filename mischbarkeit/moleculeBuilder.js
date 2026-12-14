import * as THREE from '../libs/three.module.min.js';
import {MOLECULES} from './moleculeData.js';
import {SURFACES} from './surfaceData.js';
export const PAIRS=Object.freeze([
 {id:'WE',a:'WATER',b:'ETHANOL',miscible:true},
 {id:'WG',a:'WATER',b:'GLYCEROL',miscible:true},
 {id:'HC',a:'HEXANE',b:'CYCLOHEXANE',miscible:true},
 {id:'WH',a:'WATER',b:'HEXANE',miscible:false},
 {id:'GH',a:'GLYCEROL',b:'HEXANE',miscible:false},
 {id:'HO',a:'HEXANE',b:'OIL',miscible:true},
 {id:'WO',a:'WATER',b:'OIL',miscible:false}
]);
// Exact EPA1 proportions, materials, resolution and base bond lengths in Å.
const A=.033;
const RAD={H:.0070,C:.0110,O:.0100};
const COL={H:0xffffff,C:0x202020,O:0xd93636};
const v=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const bytes=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
function instance(geometry,material,transforms){
 const mesh=new THREE.InstancedMesh(geometry,material,transforms.length);
 transforms.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.instanceMatrix.needsUpdate=true;
 // Bounds must be recalculated from matrices on Three versions that support it.
 if(mesh.computeBoundingBox)mesh.computeBoundingBox();if(mesh.computeBoundingSphere)mesh.computeBoundingSphere();
 mesh.frustumCulled=false;return mesh;
}
function createMolecule(key){
 const d=MOLECULES[key],raw=SURFACES[key],root=new THREE.Group(),model=new THREE.Group();
 const points=d.atoms.map(a=>v(...a[1]).multiplyScalar(A));
 for(const el of Object.keys(RAD)){
  const mats=points.flatMap((p,i)=>d.atoms[i][0]===el?[new THREE.Matrix4().makeTranslation(p.x,p.y,p.z)]:[]);
  if(!mats.length)continue;
  model.add(instance(new THREE.SphereGeometry(RAD[el],el==='H'?40:48,el==='H'?28:32),new THREE.MeshStandardMaterial({color:COL[el],roughness:el==='H'?.50:.62,metalness:0}),mats));
 }
 const single=[],double=[];const neighbor=Array.from({length:points.length},()=>[]);
 for(const [a,b] of d.bonds){neighbor[a].push(b);neighbor[b].push(a);}
 for(const [ia,ib,order] of d.bonds){
  const pa=points[ia],pb=points[ib],axis=pb.clone().sub(pa).normalize();
  const ra=RAD[d.atoms[ia][0]],rb=RAD[d.atoms[ib][0]];
  // Double sticks parallel in the actual local molecular plane.
  const k=neighbor[ia].find(j=>j!==ib)??neighbor[ib].find(j=>j!==ia);
  const side=k===undefined?v(0,1,0):points[k].clone().sub(pa);
  side.addScaledVector(axis,-side.dot(axis));if(side.lengthSq()<1e-10){side.copy(Math.abs(axis.y)<.8?v(0,1,0):v(1,0,0));side.addScaledVector(axis,-side.dot(axis));}side.normalize();
  for(const off of order===2?[-.0017,.0017]:[0]){
   const rad=order===2?.00155:.0020;
   // Exact spherical intersection of offset sticks, with slight overlap for a gap-free joint.
   const start=pa.clone().addScaledVector(side,off).addScaledVector(axis,Math.sqrt(ra*ra-off*off)-.00018);
   const end=pb.clone().addScaledVector(side,off).addScaledVector(axis,-Math.sqrt(rb*rb-off*off)+.00018);
   const delta=end.clone().sub(start),len=delta.length();if(!Number.isFinite(len)||len<=0||delta.dot(axis)<=0)throw Error('Ungültige Bindung '+key);
   const mat=new THREE.Matrix4().compose(start.clone().add(end).multiplyScalar(.5),new THREE.Quaternion().setFromUnitVectors(v(0,1,0),delta.normalize()),v(1,len,1));
   (order===2?double:single).push(mat);
  }
 }
 for(const [radius,transforms] of [[.0020,single],[.00155,double]])if(transforms.length)model.add(instance(new THREE.CylinderGeometry(radius,radius,1,32,1,false),new THREE.MeshStandardMaterial({color:0xb8bec7,roughness:.65,metalness:0}),transforms));
 const pos=new Float32Array(bytes(raw.positionsB64).buffer);for(let i=0;i<pos.length;i++)pos[i]*=A;
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(pos,3));geo.setAttribute('color',new THREE.BufferAttribute(bytes(raw.colorsB64),3,true));geo.setIndex(new THREE.BufferAttribute(new Uint32Array(bytes(raw.indicesB64).buffer),1));geo.computeVertexNormals();geo.computeBoundingBox();
 const surface=new THREE.Mesh(geo,new THREE.MeshPhongMaterial({vertexColors:true,transparent:true,opacity:.78,shininess:40,specular:0x444444,side:THREE.FrontSide,depthWrite:false}));surface.renderOrder=3;
 const center=geo.boundingBox.getCenter(v());model.position.sub(center);surface.position.sub(center);root.add(model,surface);
 root.userData={surface,model,width:geo.boundingBox.max.x-geo.boundingBox.min.x,height:geo.boundingBox.max.y-geo.boundingBox.min.y};return root;
}
export function buildComparison(){const root=new THREE.Group();root.userData.entries={};for(const key of Object.keys(MOLECULES)){const mol=createMolecule(key);mol.visible=false;root.add(mol);root.userData.entries[key]=mol;}return root;}
export function setComparisonState(root,{surfaces=true,mode='WE'}={}){
 const p=PAIRS.find(x=>x.id===mode)||PAIRS[0],entries=root.userData.entries;
 for(const e of Object.values(entries)){e.visible=false;e.userData.surface.visible=surfaces;}
 const a=entries[p.a],b=entries[p.b],w1=a.userData.width,w2=b.userData.width;
 // Equal size scale within the selected pair; fit large triolein without clipping.
 const gap=.055,total=w1+w2+gap,scale=Math.min(.70,.205/total,.125/Math.max(a.userData.height,b.userData.height));
 a.scale.setScalar(scale);b.scale.setScalar(scale);a.position.set(-(w2+gap)*scale/2,0.038,0);b.position.set((w1+gap)*scale/2,0.038,0);a.visible=b.visible=true;
 return p;
}
export function disposeObject3D(root){const gs=new Set(),ms=new Set();root.traverse(o=>{if(o.geometry)gs.add(o.geometry);if(o.material)ms.add(o.material);});gs.forEach(g=>g.dispose());ms.forEach(m=>m.dispose());}
