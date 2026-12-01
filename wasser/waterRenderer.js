import * as THREE from "../libs/three.module.min.js";
import { WATER_COUNT } from "./waterPhysics.js";

/*
  GeoChemAR Wasser 7c – Darstellung

  Wichtig: Kristallabstand und Molekülgröße werden bewusst getrennt skaliert.
  Das entspricht dem bereits verwendeten GeoChemAR-Wassermodell:
    r(O)       = 0.0100
    r(H)       = 0.0070
    r(Bindung) = 0.0020
    O-H        = 0.958 Å * 0.033
    H-O-H      = 104.5°

  Die O-Positionen des 100er-Ice-Ih-Clusters erhalten einen eigenen größeren
  Gittermaßstab, damit die Einzelmoleküle erkennbar bleiben und sich nicht
  gegenseitig überdecken.
*/

// Exakte Darstellungsparameter des bereits verwendeten GeoChemAR-H2O-Modells.
export const MOLECULE_ANGSTROM_TO_SCENE = 0.0330;
export const LATTICE_ANGSTROM_TO_SCENE = 0.0215;
const O_RADIUS = 0.0100;
const H_RADIUS = 0.0070;
const BOND_RADIUS = 0.0020;

const DISPLAY_OH_A = 0.958;
const DISPLAY_HOH_DEG = 104.5;
const HALF_ANGLE = THREE.MathUtils.degToRad(DISPLAY_HOH_DEG / 2);
const OH_SCENE = DISPLAY_OH_A * MOLECULE_ANGSTROM_TO_SCENE;
// Gleiche Orientierung wie im früheren GeoChemAR-Wassermodell.
const LOCAL_H1_SCENE = new THREE.Vector3( Math.sin(HALF_ANGLE) * OH_SCENE, 0, -Math.cos(HALF_ANGLE) * OH_SCENE);
const LOCAL_H2_SCENE = new THREE.Vector3(-Math.sin(HALF_ANGLE) * OH_SCENE, 0, -Math.cos(HALF_ANGLE) * OH_SCENE);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

const HB_DASHES = 5;
const MAX_HBONDS = WATER_COUNT * 2;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _identityQ = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _p3 = new THREE.Vector3();
const _oScene = new THREE.Vector3();
const _midpoint = new THREE.Vector3();
const _s = new THREE.Vector3();
const _unitScale = new THREE.Vector3(1, 1, 1);
const _h1 = new THREE.Vector3();
const _h2 = new THREE.Vector3();
const _trimA = new THREE.Vector3();
const _trimB = new THREE.Vector3();
const _trimSegment = new THREE.Vector3();

function setTrimmedCylinderMatrix(mesh, index, a, b, startRadius, endRadius) {
  const delta = _p.copy(b).sub(a);
  const fullLen = delta.length();
  if (fullLen < 1e-8) {
    _m.makeScale(0, 0, 0);
    mesh.setMatrixAt(index, _m);
    return;
  }
  const dir = _p3.copy(delta).multiplyScalar(1 / fullLen);
  const ta = _trimA.copy(a).addScaledVector(dir, startRadius);
  const tb = _trimB.copy(b).addScaledVector(dir, -endRadius);
  const segment = _trimSegment.copy(tb).sub(ta);
  const len = segment.length();
  if (len < 1e-8) {
    _m.makeScale(0, 0, 0);
    mesh.setMatrixAt(index, _m);
    return;
  }
  _q.setFromUnitVectors(Y_AXIS, segment.clone().normalize());
  _midpoint.copy(ta).add(tb).multiplyScalar(0.5);
  _s.set(1, len, 1);
  _m.compose(_midpoint, _q, _s);
  mesh.setMatrixAt(index, _m);
}

export class WaterRenderer {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = "water-ice-system";

    const matO = new THREE.MeshStandardMaterial({ color: 0xd93636, roughness: 0.58, metalness: 0 });
    const matH = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.48, metalness: 0 });
    const matBond = new THREE.MeshStandardMaterial({ color: 0xb8bec7, roughness: 0.62, metalness: 0 });

    this.oxygen = new THREE.InstancedMesh(
      new THREE.SphereGeometry(O_RADIUS, 36, 26), matO, WATER_COUNT
    );
    this.hydrogen = new THREE.InstancedMesh(
      new THREE.SphereGeometry(H_RADIUS, 28, 20), matH, WATER_COUNT * 2
    );
    this.bonds = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(BOND_RADIUS, BOND_RADIUS, 1, 22, 1, false), matBond, WATER_COUNT * 2
    );

    this.oxygen.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.hydrogen.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bonds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.bonds, this.oxygen, this.hydrogen);

    this.hbPositions = new Float32Array(MAX_HBONDS * HB_DASHES * 2 * 3);
    const hbGeom = new THREE.BufferGeometry();
    hbGeom.setAttribute("position", new THREE.BufferAttribute(this.hbPositions, 3));
    hbGeom.setDrawRange(0, 0);
    const hbMat = new THREE.LineBasicMaterial({
      color: 0x77d6ff, transparent: true, opacity: 0.90,
      depthTest: true, depthWrite: false
    });
    this.hbondLines = new THREE.LineSegments(hbGeom, hbMat);
    this.hbondLines.renderOrder = 2;
    this.hbondLines.visible = true;
    this.group.add(this.hbondLines);
    this.hbVisible = true;
  }

  setHydrogenBondsVisible(on) {
    this.hbVisible = !!on;
    this.hbondLines.visible = this.hbVisible;
  }

  update(sim) {
    const latticeScale = LATTICE_ANGSTROM_TO_SCENE;

    for (let i = 0; i < WATER_COUNT; i++) {
      const p = sim.positions[i];
      const q = sim.quaternions[i];
      const oScene = _oScene.set(p.x * latticeScale, p.y * latticeScale, p.z * latticeScale);

      _m.compose(oScene, _identityQ, _unitScale);
      this.oxygen.setMatrixAt(i, _m);

      // Die H-Atome liegen mit exakt der alten H2O-Darstellungsgeometrie
      // um das jeweilige O-Atom; nur das Kristallgitter wird separat skaliert.
      _h1.copy(LOCAL_H1_SCENE).applyQuaternion(q).add(oScene);
      _h2.copy(LOCAL_H2_SCENE).applyQuaternion(q).add(oScene);

      _m.compose(_h1, _identityQ, _unitScale);
      this.hydrogen.setMatrixAt(2 * i, _m);
      _m.compose(_h2, _identityQ, _unitScale);
      this.hydrogen.setMatrixAt(2 * i + 1, _m);

      setTrimmedCylinderMatrix(this.bonds, 2 * i, oScene, _h1, O_RADIUS, H_RADIUS);
      setTrimmedCylinderMatrix(this.bonds, 2 * i + 1, oScene, _h2, O_RADIUS, H_RADIUS);
    }

    this.oxygen.instanceMatrix.needsUpdate = true;
    this.hydrogen.instanceMatrix.needsUpdate = true;
    this.bonds.instanceMatrix.needsUpdate = true;

    this._updateHydrogenBonds(sim);
  }

  _updateHydrogenBonds(sim) {
    if (!this.hbVisible) {
      this.hbondLines.geometry.setDrawRange(0, 0);
      return;
    }

    let v = 0;
    let bondCount = 0;
    const latticeScale = LATTICE_ANGSTROM_TO_SCENE;

    for (const hb of sim.hydrogenBonds) {
      if (bondCount >= MAX_HBONDS) break;

      const donorP = sim.positions[hb.donor];
      const donorQ = sim.quaternions[hb.donor];
      const donorO = _p2.set(
        donorP.x * latticeScale,
        donorP.y * latticeScale,
        donorP.z * latticeScale
      );
      const localH = hb.hIndex === 0 ? LOCAL_H1_SCENE : LOCAL_H2_SCENE;
      _p.copy(localH).applyQuaternion(donorQ).add(donorO);

      const acc = sim.positions[hb.acceptor];
      _p2.set(acc.x * latticeScale, acc.y * latticeScale, acc.z * latticeScale);
      _p3.copy(_p2).sub(_p);
      const len = _p3.length();
      if (len < 1e-6) continue;
      _p3.multiplyScalar(1 / len);

      const sx = _p.x + _p3.x * H_RADIUS * 1.20;
      const sy = _p.y + _p3.y * H_RADIUS * 1.20;
      const sz = _p.z + _p3.z * H_RADIUS * 1.20;
      const fx = _p2.x - _p3.x * O_RADIUS * 1.10;
      const fy = _p2.y - _p3.y * O_RADIUS * 1.10;
      const fz = _p2.z - _p3.z * O_RADIUS * 1.10;

      for (let d = 0; d < HB_DASHES; d++) {
        const t0 = (d + 0.08) / HB_DASHES;
        const t1 = (d + 0.60) / HB_DASHES;
        this.hbPositions[v++] = sx + (fx - sx) * t0;
        this.hbPositions[v++] = sy + (fy - sy) * t0;
        this.hbPositions[v++] = sz + (fz - sz) * t0;
        this.hbPositions[v++] = sx + (fx - sx) * t1;
        this.hbPositions[v++] = sy + (fy - sy) * t1;
        this.hbPositions[v++] = sz + (fz - sz) * t1;
      }
      bondCount++;
    }

    this.hbondLines.geometry.attributes.position.needsUpdate = true;
    this.hbondLines.geometry.setDrawRange(0, v / 3);
  }

  dispose() {
    this.group.traverse(o => {
      if (o.geometry) o.geometry.dispose?.();
      if (o.material) {
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) m.dispose?.();
      }
    });
  }
}
