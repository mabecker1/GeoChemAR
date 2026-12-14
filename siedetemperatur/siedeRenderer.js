import * as THREE from '../libs/three.module.min.js';
import { N, L, H } from './simulation.js';

// Four equal, closed volumes in a common rigid cube-local coordinate frame.
// A single spatial scale applies to every molecule, wall and contact.
export const SCENE_UNIT=0.00172, BOX_GAP=3.0;
export const BOX_CENTERS=Array.from({length:4},(_,i)=>(i-1.5)*(L+BOX_GAP));
const SRGB=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const MAX_DASHES=2400;
const vertical=new THREE.Vector3(0,1,0);
export function createSiedeView(parent,boxes){
  const layout=new THREE.Group();layout.scale.setScalar(SCENE_UNIT);
  layout.position.set(0,.0225+(H+1)*SCENE_UNIT,0);parent.add(layout);
  const geo=new THREE.BoxGeometry(L,L,L);
  const edgeGeo=new THREE.EdgesGeometry(geo);
  const glass=new THREE.MeshBasicMaterial({color:0xb8e6f4,transparent:true,opacity:.055,depthWrite:false,side:THREE.DoubleSide});
  const edgeMat=new THREE.LineBasicMaterial({color:0xd9f4ff,transparent:true,opacity:.9,depthWrite:false});
  const dashGeo=new THREE.CylinderGeometry(.15,.15,1,8,1);
  const outlineGeo=new THREE.CylinderGeometry(.235,.235,1,8,1);
  const outlineMaterial=new THREE.MeshBasicMaterial({color:0x171421,depthTest:false,depthWrite:false});
  const dashMaterials={dd:new THREE.MeshBasicMaterial({color:0xff52db,depthTest:false,depthWrite:false}),hb:new THREE.MeshBasicMaterial({color:0x4cf5ff,depthTest:false,depthWrite:false})};
  const moleculeMat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.72,metalness:0,side:THREE.DoubleSide});
  const temp=new THREE.Object3D(),a=new THREE.Vector3(),b=new THREE.Vector3(),delta=new THREE.Vector3(),pos=new THREE.Vector3();
  const entries=boxes.map((box,i)=>{
    const group=new THREE.Group();group.position.x=BOX_CENTERS[i];layout.add(group);
    const surface=new THREE.BufferGeometry();const d=box.d.mesh;
    surface.setAttribute('position',new THREE.Float32BufferAttribute(d.p,3));
    surface.setAttribute('normal',new THREE.Float32BufferAttribute(d.n,3));
    surface.setAttribute('color',new THREE.Float32BufferAttribute(d.c.map(SRGB),3));
    surface.setIndex(d.i);surface.computeBoundingSphere();
    const molecules=new THREE.InstancedMesh(surface,moleculeMat,N);molecules.frustumCulled=false;group.add(molecules);
    const walls=new THREE.Mesh(geo,glass);walls.renderOrder=2;group.add(walls);
    const edges=new THREE.LineSegments(edgeGeo,edgeMat);edges.renderOrder=3;group.add(edges);
    const dashes={},outlines={};for(const kind of ['dd','hb']){const mesh=new THREE.InstancedMesh(dashGeo,dashMaterials[kind],MAX_DASHES);mesh.count=0;mesh.frustumCulled=false;mesh.renderOrder=5;group.add(mesh);dashes[kind]=mesh;const border=new THREE.InstancedMesh(outlineGeo,outlineMaterial,MAX_DASHES);border.instanceMatrix=mesh.instanceMatrix;border.count=0;border.frustumCulled=false;border.renderOrder=4;group.add(border);outlines[kind]=border;}
    const anchor=new THREE.Object3D();anchor.position.set(0,H+2.6,0);group.add(anchor);
    const label=document.createElement('span');label.className='moleculeLabel';label.textContent=box.d.name;document.getElementById('labels').appendChild(label);
    return {box,group,molecules,dashes,outlines,anchor,label};
  });
  function update(){
    for(const entry of entries){const {box,molecules,dashes,outlines}=entry;for(let i=0;i<N;i++){const m=box.particles[i];temp.position.fromArray(m.p);temp.quaternion.fromArray(m.q);temp.scale.setScalar(1);temp.updateMatrix();molecules.setMatrixAt(i,temp.matrix);}molecules.instanceMatrix.needsUpdate=true;
      const count={dd:0,hb:0};for(const link of box.links){const kind=link.kind;if(!dashes[kind])continue;a.fromArray(link.a);b.fromArray(link.b);delta.subVectors(b,a);const distance=delta.length();if(distance<1e-6)continue;delta.multiplyScalar(1/distance);const length=kind==='hb'?.48:.45,gap=.30;for(let t=.10;t<distance-.10;t+=length+gap){const end=Math.min(t+length,distance-.10),size=end-t;if(size<.04||count[kind]>=MAX_DASHES)continue;temp.position.copy(a).addScaledVector(delta,(end+t)/2);temp.quaternion.setFromUnitVectors(vertical,delta);temp.scale.set(1,size,1);temp.updateMatrix();dashes[kind].setMatrixAt(count[kind]++,temp.matrix);}}
      for(const kind of ['dd','hb']){dashes[kind].count=count[kind];outlines[kind].count=count[kind];dashes[kind].instanceMatrix.needsUpdate=true;}
    }
  }
  function updateLabels(camera,canvas,visible){
    const rect=canvas.getBoundingClientRect();parent.updateWorldMatrix(true,true);camera.updateMatrixWorld();
    for(const {anchor,label} of entries){if(!visible||rect.width<=0||rect.height<=0){label.style.display='none';continue;}anchor.getWorldPosition(pos);pos.project(camera);if(!Number.isFinite(pos.x)||!Number.isFinite(pos.y)||pos.z<-1||pos.z>1||Math.abs(pos.x)>1.05||Math.abs(pos.y)>1.05){label.style.display='none';continue;}label.style.display='block';label.style.left=(rect.left+(pos.x+1)*rect.width/2)+'px';label.style.top=(rect.top+(1-pos.y)*rect.height/2)+'px';}
  }
  return {layout,entries,update,updateLabels};
}
