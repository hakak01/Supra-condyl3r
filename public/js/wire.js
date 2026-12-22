// K-wire logic (phase 3). Positions are MILLIMETRES in the model frame of rig.json (the frame of the GLBs, which main.js
// keeps in a group scaled by 0.001); main.js converts to metres only for the C-arm. Same API for XR in phase 4:
// place() = wire tip put on the skin, aim() = rod direction, drill() / back() = one step in / out while the trigger / back button is held.
import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh'; // fast ray tests (phase 4: live rod on Quest)

export const MAX_WIRES = 4;
export const STEP_MM = 1;           // one drill step
export const WIRE_LEN_MM = 150;     // K-wire length; the part outside the skin also shows on the C-arm
export const LOCK_IN_MM = 3;        // the direction can still change until the tip is this deep in bone; then the line is locked
const KEEP_MM = 3;                  // before the lock: rod pulled back from the bone by more than this = the tip leaves its starting hole
const LOCK_MM = 3, LOCK_DEG = 5;    // rod off the locked line by more than this = "wire bending" (warning only)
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
  /** move one part (ulna, radius: motion.js); M = Matrix4 in the mm model frame */
  move(name, M) { const m = this.meshes.find(x => x.name === name); m.matrixAutoUpdate = false; m.matrixWorld.copy(M); }
  /** inside intervals along the line entry + t*dir: [{part, t0, t1}] (t in mm from entry), sorted by t0 */
  intervals(entry, dir) {
    this.ray.set(entry.clone().addScaledVector(dir, -REACH), dir);
    this.ray.far = 2 * REACH;
    const out = [];
    for (const m of this.meshes) {
      let tin = null;
      for (const h of this.ray.intersectObject(m, false)) {
        const t = h.distance - REACH, entering = h.face.normal.clone().transformDirection(m.matrixWorld).dot(dir) < 0;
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
    this.bite = 0;                                // starting hole: depth in bone before the lock (mm)
    this.locked = false; this.enteredBone = false; // both true from LOCK_IN_MM in bone
    this.iv = []; this.skinOut = 0;               // bone intervals; where the line leaves the skin again
  }
  point(t, v = new THREE.Vector3()) { return v.copy(this.entry).addScaledVector(this.dir, t); }
  get tip() { return this.point(this.depth); }
  get hub() { return this.point(this.depth - WIRE_LEN_MM); }
  get inBone() { return this.iv.some(i => i.t0 < this.depth - EPS); }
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
   *  cortex and at the far skin. Rod pulled back out of the skin = wire out (free, not a pass). In bone only drill() and
   *  back() move it; a starting hole is kept unless the rod is pulled back from the bone. */
  push(rodMm) {
    const w = this.active; if (!w || w.locked) return;
    if (rodMm < 0) { this.withdraw(); return; }
    const nb = w.nextBone(0);
    if (w.bite > 0 && nb && rodMm > nb.t0 - KEEP_MM) return;
    w.bite = 0;
    w.depth = Math.max(0, Math.min(rodMm, nb ? nb.t0 : Infinity, w.skinOut));
  }

  /** recompute the free wire's line; its tip cannot be deeper in bone than its starting hole */
  refresh() {
    const w = this.active;
    w.iv = this.bones.intervals(w.entry, w.dir).filter(i => i.t1 > 0);
    const s = this.skin.intervals(w.entry, w.dir).find(i => i.t0 < 1 && i.t1 > 1);
    w.skinOut = s ? s.t1 : 0;
    const nb = w.nextBone(0);
    if (!nb) w.bite = 0;
    if (nb && (w.bite > 0 || w.depth > nb.t0)) w.depth = Math.max(0, nb.t0) + w.bite;
    w.depth = Math.min(w.depth, w.skinOut);
  }

  /** one drill step forward. Returns an error text or null. A locked wire goes along its own line, wherever the rod is. */
  drill() {
    const w = this.active;
    if (!w) return 'Tap the skin to choose an entry point.';
    if (w.skinOut <= 0) return 'Aim the wire into the arm.';
    if (w.depth + STEP_MM > w.skinOut) return 'The tip is at the skin on the far side. Withdraw the wire.';
    if (!w.locked) {
      const nb = w.nextBone(0);
      if (!nb || w.depth < nb.t0 - EPS) { w.depth = nb ? Math.min(w.depth + STEP_MM, nb.t0) : w.depth + STEP_MM; return null; }
      w.bite += STEP_MM; // tip on the near cortex: a starting hole first, then the line is locked
      if (w.bite >= LOCK_IN_MM - EPS) { w.locked = w.enteredBone = true; w.bite = 0; }
    }
    w.depth += STEP_MM;
    return null;
  }

  /** one step backwards, along the same line. Stops for one step at the near cortex: a locked wire is then out of the bone
   *  (a pass) and free again. Then through the soft tissue to the skin (depth 0). */
  back() {
    const w = this.active; if (!w) return;
    const nb = w.nextBone(0), inBone = nb && w.depth > nb.t0 + EPS;
    w.depth = Math.max(inBone ? nb.t0 : 0, w.depth - STEP_MM);
    if (!w.locked) w.bite = inBone ? Math.max(0, w.depth - nb.t0) : 0;
    else if (w.depth <= nb.t0 + EPS) { this.passes++; w.locked = w.enteredBone = false; this.bending = null; }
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

  /** {key, text} for the status line; a bending warning comes in front of the text, the key stays that of the tip */
  state(w = this.active) {
    const s = this.tipState(w), b = w && w === this.active && this.bending;
    return b ? { key: s.key, text: `BENDING ${b.off.toFixed(0)} mm / ${b.ang.toFixed(0)}° · ${s.text}` } : s;
  }
  tipState(w) {
    if (!w) return { key: 'none', text: this.full ? `${MAX_WIRES} wires in: finish or withdraw one` : 'Tap the skin to choose an entry point' };
    if (w.skinOut <= 0) return { key: 'outside', text: 'Wire points out of the arm: change the angles' };
    if (w.depth === 0) return { key: 'outside', text: 'Tip on the skin: set the angles, then drill' };
    const d = w.depth.toFixed(0);
    if (!w.enteredBone) {
      if (w.bite > 0) return { key: 'start', text: `${w.bite.toFixed(0)} mm in bone: you can still aim, line locks at ${LOCK_IN_MM} mm` };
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
