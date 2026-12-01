import * as THREE from "../libs/three.module.min.js";
import {
  ICE_POSITIONS_A,
  ICE_QUATERNIONS,
  ICE_LATTICE_EDGES,
  ICE_DENSITY_G_CM3,
  WATER_DENSITY_0C_G_CM3,
  WATER_DENSITY_4C_G_CM3
} from "./iceData.js";

/*
  GeoChemAR Wasser 7a – beschleunigte, didaktische Molekulardynamik

  Molekülmodell / Paarwechselwirkung:
  - starres H2O: r(O–H)=0.9572 Å, Winkel H–O–H=104.52°
  - TIP4P/Ice-Parameter als physikalische Grundlage:
      sigmaOO = 3.1668 Å
      epsilonOO = 0.8822 kJ mol^-1
      qH = +0.5897 e
      qM = -1.1794 e
      dOM = 0.1577 Å
  - O–O-Lennard-Jones + elektrostatische H/H/M-Wechselwirkungen
  - endlicher Demonstrationscluster: geglätteter 8.5-Å-Cutoff und
    schwache Bulk-/Barostatkopplung statt Ewald-Summe/PBC.

  Der Zeitablauf ist absichtlich stark beschleunigt. Er ist KEINE MD-Zeitskala.
  Die räumlichen Größen, Kräfte, Winkelkriterien und Dichte-Endpunkte bleiben
  dagegen an reale/etablierte Werte gekoppelt.
*/

export const WATER_COUNT = ICE_POSITIONS_A.length;
export const OH_A = 0.9572;
export const HOH_DEG = 104.52;
export const OM_A = 0.1577;
export const Q_H = 0.5897;
export const Q_M = -1.1794;
export const LJ_SIGMA_A = 3.1668;
export const LJ_EPSILON_KJ_MOL = 0.8822;
export const COULOMB_KJ_MOL_A_E2 = 1389.35458;
export const MASS_WATER_AMU = 18.01528;
export const GAS_R_KJ_MOL_K = 0.008314462618;

const HALF_ANGLE = THREE.MathUtils.degToRad(HOH_DEG / 2);
const LOCAL_H1 = new THREE.Vector3(Math.sin(HALF_ANGLE) * OH_A, Math.cos(HALF_ANGLE) * OH_A, 0);
const LOCAL_H2 = new THREE.Vector3(-Math.sin(HALF_ANGLE) * OH_A, Math.cos(HALF_ANGLE) * OH_A, 0);
const LOCAL_M = new THREE.Vector3(0, OM_A, 0);
const LOCAL_SITES = [LOCAL_H1, LOCAL_H2, LOCAL_M];
const SITE_CHARGES = [Q_H, Q_H, Q_M];

const COULOMB_SCALE = 0.72;       // finite-cluster screening; long-range Ewald field is not present
const CUTOFF_A = 8.5;
const SWITCH_START_A = 7.0;
const FORCE_CAP = 520;            // kJ mol^-1 Å^-1; numerical guard only
const TORQUE_CAP = 140;           // kJ mol^-1
const LATTICE_R0_A = 2.764;
const LATTICE_K = 68;             // kJ mol^-1 Å^-2, collective ice-network restraint
const POSITION_ANCHOR_K = 42.0;    // finite cluster / missing bulk neighbors
const WALL_K = 120;
const INERTIA_AMU_A2 = 2.2;       // effective scalar rotational inertia
const TRANS_GAMMA_PS = 10.0;
const ROT_GAMMA_PS = 14.0;
const PHYSICS_DT_PS = 0.0016;
const SUBSTEPS = 3;
const MAX_FRAME_DT_S = 0.06;
const MELT_TEMPERATURE_K = 277.15; // +4 °C: density maximum
const ICE_TEMPERATURE_K = 263.15;  // -10 °C
const MELT_ATTEMPT_RATE_S = 34.0;  // deliberately accelerated display kinetics
const LATTICE_BARRIER_KJ_MOL = 8.7;
const HBOND_OO_MAX_A = 3.60;
const HBOND_HO_MAX_A = 2.65;
const HBOND_COS_MIN = Math.cos(THREE.MathUtils.degToRad(50)); // sichtbarer Kontakt: O-H···O >=130°

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();

function clamp01(x){ return Math.max(0, Math.min(1, x)); }
function smooth01(x){ x=clamp01(x); return x*x*(3-2*x); }
function gaussian(){
  let u=0,v=0;
  while(u===0)u=Math.random();
  while(v===0)v=Math.random();
  return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);
}
function softSwitch(r){
  if(r<=SWITCH_START_A)return 1;
  if(r>=CUTOFF_A)return 0;
  const x=(r-SWITCH_START_A)/(CUTOFF_A-SWITCH_START_A);
  return 1-(x*x*(3-2*x));
}
function capVector(v, cap){
  const l2=v.lengthSq();
  if(l2>cap*cap)v.multiplyScalar(cap/Math.sqrt(l2));
  return v;
}
function quaternionDifferenceAxisAngle(target,current){
  _q1.copy(current).invert().premultiply(target).normalize();
  if(_q1.w<0){_q1.x*=-1;_q1.y*=-1;_q1.z*=-1;_q1.w*=-1;}
  const w=Math.max(-1,Math.min(1,_q1.w));
  const angle=2*Math.acos(w);
  const s=Math.sqrt(Math.max(1e-12,1-w*w));
  return {axis:new THREE.Vector3(_q1.x/s,_q1.y/s,_q1.z/s),angle};
}

export class WaterSimulation{
  constructor(){
    this.positions=[];
    this.velocities=[];
    this.quaternions=[];
    this.angularVelocities=[];
    this.initialPositions=[];
    this.initialQuaternions=[];
    this.forces=[];
    this.torques=[];
    this.siteWorld=Array.from({length:WATER_COUNT},()=>[new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()]);
    this.siteOffsets=Array.from({length:WATER_COUNT},()=>[new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()]);
    this.latticeBonds=ICE_LATTICE_EDGES.map(([i,j])=>({i,j,strength:1,target:1}));
    this.melting=false;
    this.completed=false;
    this.temperatureK=ICE_TEMPERATURE_K;
    this.targetTemperatureK=ICE_TEMPERATURE_K;
    this.displayTimeS=0;
    this.lastStepRealS=null;
    this.hydrogenBonds=[];
    this.tetrahedrality=1;
    this.meltFraction=0;
    this.density=ICE_DENSITY_G_CM3;
    this.initialRms=1;
    this.currentRms=1;
    this._hbClock=0;
    this._orderClock=0;
    this._physicsAccumulator=0;
    this.reset();
  }

  reset(){
    this.positions.length=0;this.velocities.length=0;this.quaternions.length=0;this.angularVelocities.length=0;
    this.initialPositions.length=0;this.initialQuaternions.length=0;this.forces.length=0;this.torques.length=0;
    for(let i=0;i<WATER_COUNT;i++){
      const p=new THREE.Vector3(...ICE_POSITIONS_A[i]);
      const q=new THREE.Quaternion(...ICE_QUATERNIONS[i]).normalize();
      this.positions.push(p.clone());
      this.initialPositions.push(p.clone());
      this.quaternions.push(q.clone());
      this.initialQuaternions.push(q.clone());
      this.velocities.push(new THREE.Vector3());
      this.angularVelocities.push(new THREE.Vector3());
      this.forces.push(new THREE.Vector3());
      this.torques.push(new THREE.Vector3());
    }
    for(const b of this.latticeBonds){b.strength=1;b.target=1;}
    this.melting=false;this.completed=false;
    this.temperatureK=ICE_TEMPERATURE_K;this.targetTemperatureK=ICE_TEMPERATURE_K;
    this.displayTimeS=0;this.lastStepRealS=null;this._physicsAccumulator=0;
    this.meltFraction=0;this.density=ICE_DENSITY_G_CM3;this.tetrahedrality=1;
    this.initialRms=this._rmsRadius();this.currentRms=this.initialRms;
    this._updateSites();
    this._updateHydrogenBonds();
  }

  startMelting(){
    if(this.completed){this.reset();return;}
    this.melting=true;
    this.targetTemperatureK=273.15;
  }

  setMelting(on){
    if(on)this.startMelting();
    else{this.melting=false;this.targetTemperatureK=ICE_TEMPERATURE_K;}
  }

  _rmsRadius(){
    const c=new THREE.Vector3();
    for(const p of this.positions)c.add(p);
    c.multiplyScalar(1/this.positions.length);
    let s=0;
    for(const p of this.positions)s+=p.distanceToSquared(c);
    return Math.sqrt(s/this.positions.length);
  }

  _updateSites(){
    for(let i=0;i<WATER_COUNT;i++){
      const q=this.quaternions[i],p=this.positions[i];
      for(let s=0;s<3;s++){
        const off=this.siteOffsets[i][s].copy(LOCAL_SITES[s]).applyQuaternion(q);
        this.siteWorld[i][s].copy(p).add(off);
      }
    }
  }

  _breakCrystalLinks(realDtS){
    if(!this.melting)return;
    // At 1 atm the actual phase change begins around 0 °C. While the sample
    // warms from -10 °C, the ice only vibrates; latent heat is represented by
    // a near-0 °C plateau while the persistent crystal network is being lost.
    const thermalGate=clamp01((this.temperatureK-272.40)/0.75);
    if(thermalGate<=0)return;
    const RT=GAS_R_KJ_MOL_K*this.temperatureK;
    for(const b of this.latticeBonds){
      if(b.target<=0)continue;
      const r=this.positions[b.i].distanceTo(this.positions[b.j]);
      const stretchE=0.5*LATTICE_K*(r-LATTICE_R0_A)*(r-LATTICE_R0_A);
      const barrier=Math.max(4.5,LATTICE_BARRIER_KJ_MOL-Math.min(3.2,stretchE));
      const rate=thermalGate*MELT_ATTEMPT_RATE_S*Math.exp(-barrier/RT);
      const p=1-Math.exp(-rate*realDtS);
      if(Math.random()<p)b.target=0;
    }
    const fade=1-Math.exp(-realDtS/0.55);
    for(const b of this.latticeBonds)b.strength+= (b.target-b.strength)*fade;
  }

  _computeForces(){
    for(let i=0;i<WATER_COUNT;i++){this.forces[i].set(0,0,0);this.torques[i].set(0,0,0);}
    this._updateSites();

    for(let i=0;i<WATER_COUNT;i++){
      const pi=this.positions[i];
      for(let j=i+1;j<WATER_COUNT;j++){
        const pj=this.positions[j];
        const rij=_v1.copy(pj).sub(pi);
        const r2=rij.lengthSq();
        if(r2>CUTOFF_A*CUTOFF_A || r2<1e-8)continue;
        const r=Math.sqrt(r2);
        const sw=softSwitch(r);
        if(sw<=0)continue;

        // O-O Lennard-Jones (TIP4P/Ice)
        const sr2=(LJ_SIGMA_A*LJ_SIGMA_A)/r2;
        const sr6=sr2*sr2*sr2;
        const sr12=sr6*sr6;
        const ljScalar=24*LJ_EPSILON_KJ_MOL*(sr6-2*sr12)/r2*sw;
        const fLJ=_v2.copy(rij).multiplyScalar(ljScalar);
        capVector(fLJ,FORCE_CAP);
        this.forces[i].add(fLJ);this.forces[j].sub(fLJ);

        // electrostatic site-site forces: H+, H+, M-
        for(let a=0;a<3;a++){
          const sa=this.siteWorld[i][a];
          for(let b=0;b<3;b++){
            const sb=this.siteWorld[j][b];
            const rv=_v2.copy(sb).sub(sa);
            let rr2=rv.lengthSq()+0.0025; // 0.05 Å soft core for numerical stability
            if(rr2>CUTOFF_A*CUTOFF_A)continue;
            const rr=Math.sqrt(rr2), ssw=softSwitch(rr);
            if(ssw<=0)continue;
            const qq=SITE_CHARGES[a]*SITE_CHARGES[b];
            // F on site a; opposite charges => +rv (attraction)
            const scale=-COULOMB_SCALE*COULOMB_KJ_MOL_A_E2*qq/(rr2*rr)*ssw;
            const f=_v3.copy(rv).multiplyScalar(scale);
            capVector(f,72);
            this.forces[i].add(f);this.forces[j].sub(f);
            this.torques[i].add(_v4.crossVectors(this.siteOffsets[i][a],f));
            this.torques[j].add(_v5.crossVectors(this.siteOffsets[j][b],f).negate());
          }
        }
      }
    }

    // collective, persistent ice-network restraints; fade only when that lattice link melts
    for(const b of this.latticeBonds){
      if(b.strength<0.002)continue;
      const rij=_v1.copy(this.positions[b.j]).sub(this.positions[b.i]);
      const r=rij.length();if(r<1e-6)continue;
      const fmag=LATTICE_K*b.strength*(r-LATTICE_R0_A);
      const f=_v2.copy(rij).multiplyScalar(fmag/r);
      capVector(f,130);
      this.forces[b.i].add(f);this.forces[b.j].sub(f);
    }

    // finite-cluster bulk restraint; vanishes as long-range ice order is lost
    const latticeOrder=this.latticeBonds.reduce((s,b)=>s+b.strength,0)/this.latticeBonds.length;
    const anchorK=POSITION_ANCHOR_K*latticeOrder*latticeOrder;
    if(anchorK>0.02){
      const targetLinear=Math.pow(ICE_DENSITY_G_CM3/this.density,1/3);
      for(let i=0;i<WATER_COUNT;i++){
        const target=_v1.copy(this.initialPositions[i]).multiplyScalar(targetLinear);
        this.forces[i].add(_v2.copy(target).sub(this.positions[i]).multiplyScalar(anchorK));
      }
    }

    // soft bulk boundary: represents neighbouring material outside the shown 100 molecules
    const targetLinear=Math.pow(ICE_DENSITY_G_CM3/this.density,1/3);
    const hx=9.061*targetLinear,hy=6.614*targetLinear,hz=7.824*targetLinear;
    for(let i=0;i<WATER_COUNT;i++){
      const p=this.positions[i],f=this.forces[i];
      if(Math.abs(p.x)>hx)f.x+=-Math.sign(p.x)*WALL_K*(Math.abs(p.x)-hx);
      if(Math.abs(p.y)>hy)f.y+=-Math.sign(p.y)*WALL_K*(Math.abs(p.y)-hy);
      if(Math.abs(p.z)>hz)f.z+=-Math.sign(p.z)*WALL_K*(Math.abs(p.z)-hz);
      capVector(f,FORCE_CAP);capVector(this.torques[i],TORQUE_CAP);
    }
  }

  _integrateOne(dt){
    this._computeForces();
    const cT=Math.exp(-TRANS_GAMMA_PS*dt);
    const cR=Math.exp(-ROT_GAMMA_PS*dt);
    const sigmaV=Math.sqrt((1-cT*cT)*100*GAS_R_KJ_MOL_K*this.temperatureK/MASS_WATER_AMU);
    const sigmaW=Math.sqrt((1-cR*cR)*100*GAS_R_KJ_MOL_K*this.temperatureK/INERTIA_AMU_A2);
    const latticeOrder=this.latticeBonds.reduce((s,b)=>s+b.strength,0)/this.latticeBonds.length;
    const thermalScale=0.055+0.945*Math.pow(1-latticeOrder,1.15);

    for(let i=0;i<WATER_COUNT;i++){
      const aScale=100/MASS_WATER_AMU;
      this.velocities[i].addScaledVector(this.forces[i],aScale*dt);
      this.velocities[i].multiplyScalar(cT);
      this.velocities[i].x+=sigmaV*thermalScale*gaussian();
      this.velocities[i].y+=sigmaV*thermalScale*gaussian();
      this.velocities[i].z+=sigmaV*thermalScale*gaussian();
      this.positions[i].addScaledVector(this.velocities[i],dt);

      // In the solid, neighbouring bulk material confines each molecule to a
      // small vibrational cage. This finite 100-molecule cutout otherwise has
      // unrealistically mobile surface molecules. The cage fades continuously
      // with the crystalline network.
      if(latticeOrder>0.015){
        const crystalPin=0.060*latticeOrder*latticeOrder;
        const targetLinear=Math.pow(ICE_DENSITY_G_CM3/this.density,1/3);
        const cageTarget=_v2.copy(this.initialPositions[i]).multiplyScalar(targetLinear);
        this.positions[i].addScaledVector(_v3.copy(cageTarget).sub(this.positions[i]),crystalPin);
        this.velocities[i].multiplyScalar(1-0.22*latticeOrder*latticeOrder);
      }

      const w=this.angularVelocities[i];
      w.addScaledVector(this.torques[i],100/INERTIA_AMU_A2*dt);
      w.multiplyScalar(cR*(1-0.34*latticeOrder*latticeOrder));
      w.x+=sigmaW*thermalScale*gaussian();w.y+=sigmaW*thermalScale*gaussian();w.z+=sigmaW*thermalScale*gaussian();
      const ang=w.length()*dt;
      if(ang>1e-8){
        const axis=_v1.copy(w).normalize();
        _q2.setFromAxisAngle(axis,Math.min(0.18,ang));
        this.quaternions[i].premultiply(_q2).normalize();
      }

      // crystalline orientational order is strongly pinned; it fades with lattice order.
      if(latticeOrder>0.02){
        const alpha=0.34*latticeOrder*latticeOrder;
        this.quaternions[i].slerp(this.initialQuaternions[i],alpha).normalize();
      }
    }

    // Bulk/NPT-like volume constraint. A free finite droplet would contract much
    // more than bulk water because it has a surface but no periodic neighbours.
    // We therefore constrain the global RMS volume to the experimentally calibrated
    // density, while leaving all local coordinates/orientations free to rearrange.
    const center=_v1.set(0,0,0);
    for(const p of this.positions)center.add(p);
    center.multiplyScalar(1/WATER_COUNT);
    let rms2=0;
    for(const p of this.positions)rms2+=p.distanceToSquared(center);
    this.currentRms=Math.sqrt(rms2/WATER_COUNT);
    const targetRms=this.initialRms*Math.pow(ICE_DENSITY_G_CM3/this.density,1/3);
    const ratio=targetRms/Math.max(1e-6,this.currentRms);
    const scale=1+(ratio-1)*0.72;
    if(Number.isFinite(scale)&&scale>0.90&&scale<1.10){
      for(const p of this.positions)p.sub(center).multiplyScalar(scale).add(center);
      this.currentRms=this.currentRms*scale;
    }
    // Remove slow center-of-mass drift introduced by the finite surface.
    for(let i=0;i<WATER_COUNT;i++){
      const p=this.positions[i],v=this.velocities[i];
      p.addScaledVector(center,-0.08);
      // Periodic bulk is represented by a finite visible cell. Keep the shown
      // sample inside the density-calibrated cell; a damped reflection avoids
      // artificial loss of molecules through the display boundary.
      const hx=9.061*Math.pow(ICE_DENSITY_G_CM3/this.density,1/3);
      const hy=6.614*Math.pow(ICE_DENSITY_G_CM3/this.density,1/3);
      const hz=7.824*Math.pow(ICE_DENSITY_G_CM3/this.density,1/3);
      if(p.x>hx){p.x=hx;v.x=-Math.abs(v.x)*0.20;} else if(p.x<-hx){p.x=-hx;v.x=Math.abs(v.x)*0.20;}
      if(p.y>hy){p.y=hy;v.y=-Math.abs(v.y)*0.20;} else if(p.y<-hy){p.y=-hy;v.y=Math.abs(v.y)*0.20;}
      if(p.z>hz){p.z=hz;v.z=-Math.abs(v.z)*0.20;} else if(p.z<-hz){p.z=-hz;v.z=Math.abs(v.z)*0.20;}
    }
  }

  _updateOrderAndDensity(){
    let qSum=0,qN=0;
    for(let i=0;i<WATER_COUNT;i++){
      const near=[];
      for(let j=0;j<WATER_COUNT;j++)if(i!==j){
        const d2=this.positions[i].distanceToSquared(this.positions[j]);
        if(d2<3.65*3.65)near.push({j,d2});
      }
      near.sort((a,b)=>a.d2-b.d2);
      if(near.length<4)continue;
      const dirs=[];
      for(let k=0;k<4;k++)dirs.push(_v1.clone().copy(this.positions[near[k].j]).sub(this.positions[i]).normalize());
      let sum=0;
      for(let a=0;a<4;a++)for(let b=a+1;b<4;b++){
        const c=dirs[a].dot(dirs[b]);sum+=(c+1/3)*(c+1/3);
      }
      const q=1-3/8*sum;
      if(q>-0.5&&q<=1.05){qSum+=q;qN++;}
    }
    this.tetrahedrality=qN?qSum/qN:0.72;
    const latticeOrder=this.latticeBonds.reduce((s,b)=>s+b.strength,0)/this.latticeBonds.length;
    const latticeLoss=1-latticeOrder;
    const qLoss=clamp01((0.94-this.tetrahedrality)/(0.94-0.68));
    // Vor dem Start bleibt der Zustand definitionsgemäß festes Eis;
    // beim Schmelzen koppeln wir Gitterverlust und lokale tetraedrische Unordnung.
    this.meltFraction=this.melting||this.completed?smooth01(0.78*latticeLoss+0.22*qLoss):0;
    const liquidDensity=WATER_DENSITY_0C_G_CM3+(WATER_DENSITY_4C_G_CM3-WATER_DENSITY_0C_G_CM3)*clamp01((this.temperatureK-273.15)/4);
    this.density=ICE_DENSITY_G_CM3+(liquidDensity-ICE_DENSITY_G_CM3)*this.meltFraction;
    if(this.melting && this.meltFraction>0.985){this.completed=true;}
  }

  _updateHydrogenBonds(){
    this._updateSites();
    const candidates=[];
    for(let i=0;i<WATER_COUNT;i++){
      for(let h=0;h<2;h++){
        const hp=this.siteWorld[i][h];
        const ohDir=_v1.copy(hp).sub(this.positions[i]).normalize();
        for(let j=0;j<WATER_COUNT;j++){
          if(i===j)continue;
          const oo2=this.positions[i].distanceToSquared(this.positions[j]);
          if(oo2>HBOND_OO_MAX_A*HBOND_OO_MAX_A)continue;
          const hv=_v2.copy(this.positions[j]).sub(hp);
          const ho=hv.length();
          if(ho>HBOND_HO_MAX_A||ho<1e-6)continue;
          hv.multiplyScalar(1/ho);
          const cos=ohDir.dot(hv);
          if(cos<HBOND_COS_MIN)continue;
          const anglePenalty=(1-cos)/(1-HBOND_COS_MIN);
          const distPenalty=(ho-1.85)/0.80;
          const score=distPenalty*distPenalty+0.55*anglePenalty*anglePenalty;
          const strength=Math.exp(-score);
          candidates.push({donor:i,hIndex:h,acceptor:j,score,strength});
        }
      }
    }
    candidates.sort((a,b)=>a.score-b.score);
    const usedH=new Set(),acceptCount=new Uint8Array(WATER_COUNT),pairSet=new Set(),selected=[];
    for(const c of candidates){
      const hk=c.donor*2+c.hIndex;
      const pk=c.donor<c.acceptor?`${c.donor}:${c.acceptor}`:`${c.acceptor}:${c.donor}`;
      if(usedH.has(hk)||acceptCount[c.acceptor]>=2||pairSet.has(pk))continue;
      usedH.add(hk);acceptCount[c.acceptor]++;pairSet.add(pk);selected.push(c);
    }
    this.hydrogenBonds=selected;
  }

  update(nowMs){
    const nowS=nowMs/1000;
    if(this.lastStepRealS===null){this.lastStepRealS=nowS;return;}
    let realDt=Math.min(MAX_FRAME_DT_S,Math.max(0,nowS-this.lastStepRealS));
    this.lastStepRealS=nowS;
    if(realDt<=0)return;
    this.displayTimeS+=realDt;
    this._physicsAccumulator+=realDt;

    if(this.melting){
      // Heating curve: warm ice -> 0 °C plateau during melting -> liquid to 4 °C.
      this.targetTemperatureK=this.meltFraction<0.975?273.15:MELT_TEMPERATURE_K;
    }
    const tempTau=this.melting?(this.meltFraction<0.975?1.25:1.7):1.5;
    this.temperatureK+=(this.targetTemperatureK-this.temperatureK)*(1-Math.exp(-realDt/tempTau));
    this._breakCrystalLinks(realDt);

    // Force calculation at 30 Hz; rendering/tracking may continue at the camera rate.
    const tick=1/30;
    let batches=Math.min(2,Math.floor(this._physicsAccumulator/tick));
    if(batches>0)this._physicsAccumulator-=batches*tick;
    for(let b=0;b<batches;b++)for(let s=0;s<SUBSTEPS;s++)this._integrateOne(PHYSICS_DT_PS);

    this._orderClock+=realDt;this._hbClock+=realDt;
    if(this._orderClock>0.16){this._orderClock=0;this._updateOrderAndDensity();}
    if(this._hbClock>0.08){this._hbClock=0;this._updateHydrogenBonds();}
  }

  getHydrogenPosition(i,hIndex,target=new THREE.Vector3()){
    this._updateSites();return target.copy(this.siteWorld[i][hIndex]);
  }
  getMetrics(){
    return {
      temperatureC:this.temperatureK-273.15,
      density:this.density,
      meltFraction:this.meltFraction,
      tetrahedrality:this.tetrahedrality,
      hydrogenBondCount:this.hydrogenBonds.length,
      phase:this.meltFraction<0.08?"Eis":(this.meltFraction>0.92?"flüssiges Wasser":"Schmelzen")
    };
  }
}
