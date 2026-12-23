// Take the bones out of the arm to look at them (owner request, MR only).
// A bone icon floats near the shoulder end of the humerus. Hand at the icon + grip button = the bones, with every wire that is in
// bone, come out in the hand: move, turn; thumbstick up / down or the grip of the second hand (hands apart) = bigger / smaller.
// Let go = they stay there in the room. Near the icon or near any bone + grip = hold again. Brought near their old place = they go back.
// Out in the room everything goes on (owner request): grip at the humerus or icon = carry, grip at the forearm = bend / turn (xrmode.js),
// the rod pins it, the C-arm goes with it. Wire logic and X-ray work in the model frame (mm), which goes with this group. World metres here.
import * as THREE from 'three';

const ICON_R = 0.09, BONE_R = 0.05;   // the hand this near the icon / a bone = the grip takes hold (m)
const HOME_R = 0.08, LEAVE_R = 0.12;  // nearer than this to the old place = go back; they must first have been this far away
const MAX_SIZE = 4;                   // 1 = real size
const STICK_RATE = 1.2;               // thumbstick fully up for 1 s = this many e-folds (about 3x)
const BACK_S = 0.25;                  // time to glide home
const ICON_GAP = 0.05;                // the icon is this far past the end of the humerus

function badge(color, text) { // bone sign on a round badge, with a line of text below
  const c = document.createElement('canvas'); c.width = 384; c.height = 240; const g = c.getContext('2d');
  g.fillStyle = color; g.strokeStyle = '#fff'; g.lineWidth = 7; g.beginPath(); g.arc(192, 84, 78, 0, 7); g.fill(); g.stroke();
  g.save(); g.translate(192, 84); g.rotate(-Math.PI / 4); g.fillStyle = '#fff';
  g.fillRect(-40, -10, 80, 20);
  for (const x of [-42, 42]) for (const y of [-12, 12]) { g.beginPath(); g.arc(x, y, 16, 0, 7); g.fill(); }
  g.restore();
  g.font = '700 38px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#101619d0'; const w = g.measureText(text).width + 28; g.fillRect(192 - w / 2, 180, w, 54);
  g.fillStyle = '#fff'; g.fillText(text, 192, 208);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class TakeOut {
  /**
   * @param o.scene, o.mm  the room, and the arm's group in mm (home of the bones)
   * @param o.group    bones + nerve + wires in bone; a child of mm with no transform of its own when at home
   * @param o.bones    RayModel of the bones (mm)
   * @param o.iso, o.end, o.axis  mm frame: middle of the elbow, shoulder end of the humerus, direction to the shoulder
   * @param o.lift     (Vector3 world) => moves the home icon up, clear of the box
   * @param o.isFore   (part, point mm) => true = this spot of the bones is for bending the elbow, not for carrying it
   * @param o.pulse    (controller, intensity, ms)
   * @param o.onOut, o.onHome
   */
  constructor(o) {
    Object.assign(this, o);
    this.hold = this.second = this.back = this.hover = null; this.armed = false;
    const sprite = map => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, toneMapped: false })); s.renderOrder = 3; s.visible = false; o.scene.add(s); return s; };
    this.maps = { home: badge('#0b5cad', 'Grip = take out'), out: badge('#1f7a3a', 'Grip = carry'), near: badge('#c98a00', 'Press grip'), fore: badge('#c98a00', 'Grip = bend, turn') };
    this.icon = sprite(this.maps.home); this.dock = sprite(badge('#5b6670', 'Put back here'));
    this.stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]), new THREE.LineBasicMaterial({ color: 0x9fd0ff }));
    this.stem.visible = false; this.stem.frustumCulled = false; o.scene.add(this.stem);
  }
  get out() { return this.group.parent !== this.mm; }
  /** size of the bones, 1 = real */
  get size() { return this.out ? this.group.scale.y / 0.001 : 1; }
  holds(s) { return !!s && (this.hold?.s === s || this.second?.s === s); }

  handPos(s) { s.grip.updateMatrixWorld(); return new THREE.Vector3().setFromMatrixPosition(s.grip.matrixWorld); }
  homeIcon() {
    this.mm.updateWorldMatrix(true, false);
    return this.lift(this.end.clone().applyMatrix4(this.mm.matrixWorld).addScaledVector(this.axis.clone().transformDirection(this.mm.matrixWorld), ICON_GAP));
  }
  /** the point of the bones nearest to a point of the room: { point, d } (m), its bone and place there (part, mm) */
  closest(p) {
    this.group.updateWorldMatrix(true, false);
    const M = this.group.matrixWorld, q = p.clone().applyMatrix4(M.clone().invert()), best = { point: null, distance: Infinity };
    for (const m of this.bones.meshes) {
      const h = m.geometry.boundsTree.closestPointToPoint(q.clone().applyMatrix4(m.matrixWorld.clone().invert()), { point: new THREE.Vector3() }, 0, best.distance);
      if (h && h.distance < best.distance) { best.point = h.point.clone().applyMatrix4(m.matrixWorld); best.distance = h.distance; best.part = m.name; }
    }
    return { part: best.part, mm: best.point.clone(), point: best.point.applyMatrix4(M), d: best.distance * 0.001 * this.size };
  }
  /** what this hand would take hold of: 'icon', or when they are out 'bone' (carry) / 'forearm' (bend, turn), or null */
  near(s) {
    if (!s?.source || !s.grip.visible || this.holds(s)) return null;
    const p = this.handPos(s);
    if (p.distanceTo(this.icon.position) < ICON_R) return 'icon';
    const c = this.out && this.closest(p); if (!c || c.d > BONE_R) return null;
    return this.isFore(c.part, c.mm) ? 'forearm' : 'bone';
  }

  /** The grip button of a controller went down. true = used here. */
  press(s) {
    if (this.hold && !this.holds(s)) { // the second hand: hands apart = bigger
      this.second = { s, d: Math.max(0.03, this.handPos(s).distanceTo(this.handPos(this.hold.s))), k: this.hold.k };
      this.pulse(s, 0.4, 30); return true;
    }
    const kind = this.near(s); if (!kind) return false;
    if (!this.out) { this.group.updateWorldMatrix(true, false); this.scene.attach(this.group); this.onOut(); }
    this.take(s, kind); return true;
  }
  take(s, kind) {
    const p = this.handPos(s), inv = s.grip.matrixWorld.clone().invert(), c = this.closest(p).point;
    this.back = this.second = null;
    this.hold = { s, kind, rel: inv.clone().multiply(this.group.matrixWorld), pivot: c.applyMatrix4(inv), size: this.size, k: 1 }; // sizes change about the held spot
    this.armed = !this.atHome(HOME_R); this.pulse(s, 0.6, 40);
  }
  /** near the old place? The middle of the elbow, or (held at the icon) the hand at the icon's old place, so also when turned or enlarged */
  atHome(r) {
    this.mm.updateWorldMatrix(true, false); this.group.updateWorldMatrix(true, false);
    const a = this.iso.clone().applyMatrix4(this.mm.matrixWorld), b = this.iso.clone().applyMatrix4(this.group.matrixWorld);
    return a.distanceTo(b) < r || (this.hold?.kind === 'icon' && this.handPos(this.hold.s).distanceTo(this.homeIcon()) < r);
  }
  goHome() {
    const g = this.group; if (this.hold) this.pulse(this.hold.s, 1, 80);
    this.hold = this.second = null; this.back = { t: 0, p: g.position.clone(), q: g.quaternion.clone(), s: g.scale.clone() };
  }
  /** at once back in the arm (new case, other position, box calibration, Exit) */
  reset() {
    const was = this.out; this.hold = this.second = this.back = this.hover = null;
    this.mm.add(this.group); this.group.position.set(0, 0, 0); this.group.quaternion.identity(); this.group.scale.set(1, 1, 1); this.group.updateMatrixWorld(true);
    this.hideIcons(); if (was) this.onHome();
  }
  hideIcons() { this.icon.visible = this.dock.visible = this.stem.visible = false; }

  move(dt) {
    const h = this.hold, s2 = this.second;
    if (s2 && !s2.s.prev[1]) this.second = null;
    if (!h.s.source || !h.s.prev[1]) { // let go: the second hand keeps hold, or they go home / stay in the room
      if (this.second) this.take(s2.s, 'bone');
      else if (!this.armed || this.atHome(HOME_R)) this.goHome();
      else { this.pulse(h.s, 0.3, 30); this.hold = null; }
      return;
    }
    if (!h.s.grip.visible) return; // controller not seen: wait
    const p = this.handPos(h.s), y = h.s.source.gamepad?.axes[3] ?? 0;
    if (this.second) { if (this.second.s.grip.visible) h.k = this.second.k * this.handPos(this.second.s).distanceTo(p) / this.second.d; }
    else if (Math.abs(y) > 0.3) h.k *= Math.exp(-y * STICK_RATE * dt);
    h.k = THREE.MathUtils.clamp(h.k, 1 / h.size, MAX_SIZE / h.size);
    const T = new THREE.Matrix4(), v = h.pivot;
    h.s.grip.matrixWorld.clone().multiply(T.makeTranslation(v.x, v.y, v.z)).multiply(T.clone().makeScale(h.k, h.k, h.k))
      .multiply(T.clone().makeTranslation(-v.x, -v.y, -v.z)).multiply(h.rel).decompose(this.group.position, this.group.quaternion, this.group.scale);
    if (!this.armed) this.armed = !this.atHome(LEAVE_R); else if (this.atHome(HOME_R)) this.goHome();
  }
  glide(dt) {
    const b = this.back, p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    b.t += dt / BACK_S; if (b.t >= 1) { this.reset(); return; }
    this.mm.updateWorldMatrix(true, false); this.mm.matrixWorld.decompose(p, q, s);
    this.group.position.lerpVectors(b.p, p, b.t); this.group.quaternion.slerpQuaternions(b.q, q, b.t); this.group.scale.lerpVectors(b.s, s, b.t);
  }

  /** every frame, after the buttons were read. on = the arm is in the box and the main page is shown */
  frame(dt, on, ctrls) {
    if (this.back) this.glide(dt);
    if (!on) { this.hold = this.second = null; this.hideIcons(); return; }
    if (this.hold) this.move(dt);
    this.group.updateWorldMatrix(true, false);
    const M = this.group.matrixWorld, end = this.end.clone().applyMatrix4(M), home = this.homeIcon();
    if (this.out) this.icon.position.copy(end).addScaledVector(this.axis.clone().transformDirection(M), ICON_GAP); else this.icon.position.copy(home);
    this.icon.visible = this.stem.visible = !this.hold && !this.back;
    this.dock.visible = this.out && !this.back; this.dock.position.copy(home);
    const hover = this.hold ? null : ctrls.find(s => this.near(s)) ?? null;
    if (hover && hover !== this.hover) this.pulse(hover, 0.25, 20);
    this.hover = hover;
    this.icon.material.map = hover ? this.maps[this.near(hover) === 'forearm' ? 'fore' : 'near'] : this.out ? this.maps.out : this.maps.home;
    const k = hover ? 0.16 : 0.13; this.icon.scale.set(k, k * 0.625, 1); this.dock.scale.set(0.13, 0.081, 1);
    this.stem.position.copy(end); this.stem.scale.z = Math.max(1e-4, end.distanceTo(this.icon.position));
    this.stem.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.icon.position.clone().sub(end).normalize());
  }
}
