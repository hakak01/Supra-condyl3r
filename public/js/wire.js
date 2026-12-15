// K-wire logic (phase 3). Positions are MILLIMETRES in the model frame of rig.json (the frame of the GLBs, which main.js
// keeps in a group scaled by 0.001); main.js converts to metres only for the C-arm. Same API for XR in phase 4:
// place() = wire tip put on the skin, aim() = rod direction, drill() = one step while the trigger is held.
import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh'; // fast ray tests (phase 4: live rod on Quest)

export const MAX_WIRES = 4;
export const STEP_MM = 1;           // one drill step
export const WIRE_LEN_MM = 150;     // K-wire length; the part outside the skin also shows on the C-arm
const LOCK_MM = 3, LOCK_DEG = 5;    // rod off the locked line by more than this = "wire bending"
const REACH = 400;                  // rays start this far behind the entry point
const EPS = 1e-6;
export const PART_NAMES = {
  humerus_proximal: 'proximal fragment', humerus_distal: 'distal fragment', ulna: 'ulna', radius: 'radius',
};

/** Ray queries against watertight meshes given in the mm model frame. */
export class RayModel {
  constructor(parts) { // [{name, geometry}]
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }); // DoubleSide: we need the exit hits too
    this.meshes = parts.map(({ name, geometry }) => {
      const m = new THREE.Mesh(geometry, mat); m.name = name; m.updateMatrixWorld();
      geometry.boundsTree = new MeshBVH(geometry); m.raycast = acceleratedRaycast; return m;
    });
    this.ray = new THREE.Raycaster();
  }
  /** inside intervals along the line entry + t*dir: [{part, t0, t1}] (t in mm from entry), sorted by t0 */
  intervals(entry, dir) {
    this.ray.set(entry.clone().addScaledVector(dir, -REACH), dir);
    this.ray.far = 2 * REACH;
    const out = [];
    for (const m of this.meshes) {
      let tin = null;
      for (const h of this.ray.intersectObject(m, false)) {
        const t = h.distance - REACH, entering = h.face.normal.dot(dir) < 0;
        if (entering && tin === null) tin = t;
        else if (!entering && tin !== null) { out.push({ part: m.name, t0: tin, t1: t }); tin = null; }
      }
    }
    return out.sort((a, b) => a.t0 - b.t0);
  }
  /** first hit of a ray (for tapping the skin): {point, normal} or null */
  pick(origin, dir) {
    this.ray.set(origin, dir); this.ray.far = Infinity;
    const h = this.ray.intersectObjects(this.meshes, false)[0];
    if (!h) return null;
    const normal = h.face.normal.clone(); if (normal.dot(dir) > 0) normal.negate();
    return { point: h.point.clone(), normal };
  }
}

export class Wire {
  constructor(entry, normal, dir, diamMm) {
    this.entry = entry.clone(); this.normal = normal.clone(); this.dir = dir.clone().normalize();
    this.diam = diamMm; this.depth = 0;           // tip distance from the skin entry point (mm)
    this.locked = false; this.enteredBone = false;
    this.iv = []; this.skinOut = 0;               // bone intervals; where the line leaves the skin again
  }
  point(t, v = new THREE.Vector3()) { return v.copy(this.entry).addScaledVector(this.dir, t); }
  get tip() { return this.point(this.depth); }
  get hub() { return this.point(this.depth - WIRE_LEN_MM); }
  boneAt(t) { return this.iv.find(i => t > i.t0 + EPS && t < i.t1 - EPS); }
  nextBone(t) { return this.iv.find(i => i.t0 >= t - EPS); }
  lastExit(t) { return Math.max(-Infinity, ...this.iv.filter(i => i.t1 <= t + EPS).map(i => i.t1)); }
}

export class WireLogic {
  constructor(bones, skin) {
    this.bones = bones; this.skin = skin;
    this.wires = []; this.active = null; this.passes = 0; this.bending = null;
  }
  get full() { return this.wires.length >= MAX_WIRES; }

  /** put the tip of a new wire on the skin (or move the current one if it is not in bone yet). Returns an error text or null. */
  place(entry, normal, dir, diamMm) {
    if (this.active?.locked) return 'Leave or withdraw this wire first.';
    if (!this.active && this.full) return `Maximum ${MAX_WIRES} wires. Withdraw one to place another.`;
    this.active = new Wire(entry, normal, dir, diamMm);
    this.bending = null; this.refresh();
    return null;
  }

  /** rod direction (test mode: the sliders). A free wire turns about the skin entry point; a locked wire does not move. */
  aim(dir, rodPoint = null) {
    const w = this.active; if (!w) return;
    dir = dir.clone().normalize();
    if (w.locked) {
      const ang = THREE.MathUtils.radToDeg(dir.angleTo(w.dir));
      const off = (rodPoint ?? w.entry).clone().sub(w.entry).cross(w.dir).length(); // distance of the rod from the line
      this.bending = ang > LOCK_DEG || off > LOCK_MM ? { ang, off } : null;
      return;
    }
    w.dir.copy(dir); this.refresh();
  }

  /** XR: the rod moved, so a free wire takes the rod line's new skin entry point and direction */
  move(entry, normal, dir) {
    const w = this.active; if (!w || w.locked) return;
    w.entry.copy(entry); w.normal.copy(normal); w.dir.copy(dir).normalize(); this.refresh();
  }

  /** XR: the rod tip is rodMm deep along a free wire's line. In soft tissue the tip follows it, stopping at the next
   *  cortex and at the far skin. Rod pulled back out of the skin = wire out (free, not a pass). In bone only drill() moves it. */
  push(rodMm) {
    const w = this.active; if (!w || w.locked) return;
    if (rodMm < 0) { this.withdraw(); return; }
    const nb = w.nextBone(0);
    w.depth = Math.max(0, Math.min(rodMm, nb ? nb.t0 : Infinity, w.skinOut));
  }

  /** recompute the free wire's line; its tip cannot be inside bone before drilling */
  refresh() {
    const w = this.active;
    w.iv = this.bones.intervals(w.entry, w.dir).filter(i => i.t1 > 0);
    const s = this.skin.intervals(w.entry, w.dir).find(i => i.t0 < 1 && i.t1 > 1);
    w.skinOut = s ? s.t1 : 0;
    const nb = w.nextBone(0);
    if (nb && w.depth > nb.t0) w.depth = Math.max(0, nb.t0);
    w.depth = Math.min(w.depth, w.skinOut);
  }

  /** one drill step. Returns an error text or null. */
  drill() {
    const w = this.active;
    if (!w) return 'Tap the skin to choose an entry point.';
    if (this.bending) return 'Wire bending: bring the rod back on the wire line.';
    if (w.skinOut <= 0) return 'Aim the wire into the arm.';
    if (w.depth + STEP_MM > w.skinOut) return 'The tip is at the skin on the far side. Withdraw the wire.';
    if (!w.locked) {
      const nb = w.nextBone(w.depth);
      if (!nb || w.depth < nb.t0 - EPS) { w.depth = nb ? Math.min(w.depth + STEP_MM, nb.t0) : w.depth + STEP_MM; return null; }
      w.locked = true; w.enteredBone = true; // tip on the near cortex: drilling starts, the line is locked
    }
    w.depth += STEP_MM;
    return null;
  }

  leave() {
    const w = this.active; if (!w) return;
    if (w.depth > 0) this.wires.push(w);
    this.active = null; this.bending = null;
  }

  /** remove a wire fully (the active one by default). A wire that has entered bone counts as a pass. */
  withdraw(w = this.active) {
    if (!w) return;
    if (w.enteredBone) this.passes++;
    if (w === this.active) { this.active = null; this.bending = null; } else this.wires.splice(this.wires.indexOf(w), 1);
  }

  /** {key, text} for the status line */
  state(w = this.active) {
    if (!w) return { key: 'none', text: this.full ? `${MAX_WIRES} wires in: finish or withdraw one` : 'Tap the skin to choose an entry point' };
    if (this.bending) return { key: 'bending', text: `WIRE BENDING — rod ${this.bending.off.toFixed(0)} mm / ${this.bending.ang.toFixed(0)}° off the wire line` };
    if (w.skinOut <= 0) return { key: 'outside', text: 'Wire points out of the arm: change the angles' };
    if (w.depth === 0) return { key: 'outside', text: 'Tip on the skin: set the angles, then drill' };
    const d = w.depth.toFixed(0);
    if (!w.enteredBone) {
      const nb = w.nextBone(w.depth);
      if (nb && w.depth >= nb.t0 - EPS) return { key: 'cortex', text: `Tip on the near cortex of the ${PART_NAMES[nb.part]} — drill to enter` };
      if (w.depth >= w.skinOut - EPS) return { key: 'skin', text: 'Tip at the far skin: missed the bone' };
      return { key: 'soft', text: `In soft tissue, ${d} mm deep` };
    }
    const b = w.boneAt(w.depth);
    if (b) return { key: 'drilling', text: `Drilling in the ${PART_NAMES[b.part]}, ${d} mm deep (line locked)` };
    if (w.nextBone(w.depth)) return { key: 'gap', text: `Tip between bones, ${d} mm deep (line locked)` };
    if (w.depth >= w.skinOut - EPS) return { key: 'skin', text: 'Tip at the far skin: withdraw the wire' };
    return { key: 'exit', text: `Far cortex exit: tip ${(w.depth - w.lastExit(w.depth)).toFixed(0)} mm out — stop and leave the wire` };
  }

  /** wires to draw and to put in the C-arm image (left wires + the active one) */
  all() { return this.active ? [...this.wires, this.active] : [...this.wires]; }
}
