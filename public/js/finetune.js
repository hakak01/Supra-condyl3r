// Fine-tune: lay the virtual rod exactly on the real rod by hand, on top of its calibration. Copied from hakak01/knee-tears
// js/finetune.js. Changes: works on the RIGHT or the LEFT rod (rods.js) instead of scope / probe; nothing else.
// While the Fine-tune page is shown in MR:
//  - the rod is drawn bright and see-through ON TOP (green-cyan shaft, yellow tip ball);
//  - ARROWS at the tip (they turn with the hand): red = right, green = up, blue = along the rod (out). The bright one is chosen.
//    ROD-HAND thumbstick up / down = tip 1 mm along it; ROD-HAND stick press or B / Y = next arrow.
//  - white RING at the tip = the chosen turn: red ring = hand end up / down, green ring = hand end left / right; the yellow arrow
//    at the hand end = which way "stick up" moves it. OTHER-HAND thumbstick = turn 0.5° about the tip; stick press or B / Y = next ring.
//  - hold either GRIP while stepping (or the page's Step button) = coarse 5 mm / 2°.
//  - GRAB: hold the OTHER hand's trigger (laser off the panel) and move that hand: the virtual rod moves with it. Let go = keep.
// Saved as adjMM + adjDeg (finetunemath.js). Undo (last 30), Reset = back to the calibration.
import * as THREE from 'three';
import { adjFrom, adjSize, applyAdj, arrows, moveStep, turnStep, MOVES, TURNS } from './finetunemath.js';
import { rods, saveRods, otherHand, rodLen } from './rods.js';

const FORWARD = new THREE.Vector3(0, 0, -1);
const COLOR = 0x40ffd0, ARROW = 0xffe08a;
export const ARROW_COLOR = { red: 0xff4040, green: 0x40ff60, blue: 0x4090ff };
export const MOVE_LABEL = { red: 'Red: side', green: 'Green: up', blue: 'Blue: along' };
export const TURN_LABEL = { red: 'Red ring: tilt', green: 'Green ring: swing' };

export class FineTune {
  /**
   * @param o.ctrl      (hand) => controller { grip, source } or null
   * @param o.held      (hand) => its trigger is held, laser off the panel
   * @param o.pulse     (hand, intensity, ms)
   * @param o.onChange  () => redraw the panel
   */
  constructor(o) {
    Object.assign(this, o);
    this.which = 'right';     // the rod being tuned: 'right' | 'left' controller
    this.mv = 'blue';         // the bright arrow (move)
    this.tr = 'red';          // the white ring (turn)
    this.coarse = false;
    this.undo = [];
    this.drag = null;         // { rel: Matrix4 (rod pose in the other hand's grip frame) }
    this.msg = '';
    this.sticks = {};
    // the bright copy drawn on top (room view only: layer 0)
    const g = this.group = new THREE.Group();
    g.visible = false;
    const mat = (c, op) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: op, depthTest: false, depthWrite: false });
    const shaftGeo = new THREE.CylinderGeometry(0.0016, 0.0016, 1, 12, 1, true);
    shaftGeo.rotateX(Math.PI / 2); shaftGeo.translate(0, 0, 0.5);    // from the tip back along +z (the rod runs along -z)
    this.shaft = new THREE.Mesh(shaftGeo, mat(COLOR, 0.55));
    this.tip = new THREE.Mesh(new THREE.SphereGeometry(0.0028, 16, 10), mat(ARROW, 0.85));
    const onTop = (a, op) => a.traverse(m => { m.renderOrder = 10; if (m.material) Object.assign(m.material, { depthTest: false, depthWrite: false, transparent: true, opacity: op }); });
    // hip style: red / green / blue arrows at the tip, white ring = the turn, yellow arrow at the hand end = "stick up" turn way
    this.arrows = {};
    for (const id of MOVES) { const a = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.03, ARROW_COLOR[id], 0.009, 0.006); onTop(a, 1); this.arrows[id] = a; g.add(a); }
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.0008, 6, 40), mat(0xffffff, 0.85));
    this.endArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.03, ARROW, 0.009, 0.006);
    onTop(this.endArrow, 0.95);
    for (const m of [this.shaft, this.tip]) m.renderOrder = 9;
    this.ring.renderOrder = 10;
    g.add(this.shaft, this.tip, this.ring, this.endArrow);
  }

  /** The calibration of the rod being tuned. */
  store(which = this.which) { return rods[which]; }
  mount(which = this.which) { const s = this.ctrl(which); return s ? s.grip : null; }
  /** The hand that holds this rod, and the other hand (grabs, turns). */
  hand(which = this.which) { return which; }
  other(which = this.which) { return otherHand(which); }
  /** The face button that picks the next arrow / ring on a hand: B on the right, Y on the left. */
  face(hand) { return hand === 'right' ? 'B' : 'Y'; }

  /** The rod before the fine-tune (grip frame { tip, dir }). */
  base(which = this.which) { const c = rods[which]; return { tip: c.tipM, dir: c.axis }; }
  /** The rod as drawn now (grip frame { tip, axis }). */
  now(which = this.which) {
    const b = this.base(which), c = this.store(which);
    return applyAdj(b.tip, b.dir, c.adjMM, c.adjDeg);
  }

  select(which) {
    if (which === this.which) return;
    this.endDrag(false);
    this.which = which; this.msg = ''; this.undo = [];
    this.onChange();
  }

  setMove(id) { this.mv = id; this.onChange(); }
  setTurn(id) { this.tr = id; this.onChange(); }
  nextMove() { this.setMove(MOVES[(MOVES.indexOf(this.mv) + 1) % MOVES.length]); this.pulse(this.hand(), 0.15, 10); }
  nextTurn() { this.setTurn(TURNS[(TURNS.indexOf(this.tr) + 1) % TURNS.length]); this.pulse(this.other(), 0.15, 10); }
  toggleCoarse() { this.coarse = !this.coarse; this.onChange(); }

  /** Write a wanted pose (grip frame) as the fine-tune. save = store now (not every frame of a grab). */
  setPose(tip, axis, save = true) {
    const b = this.base(), c = this.store(), a = adjFrom(b.tip, b.dir, tip, axis);
    c.adjMM = a.adjMM; c.adjDeg = a.adjDeg;
    if (save) saveRods();
  }

  pushUndo() {
    const c = this.store();
    this.undo.push({ which: this.which, adjMM: [...c.adjMM], adjDeg: [...c.adjDeg] });
    if (this.undo.length > 30) this.undo.shift();
  }

  undoLast() {
    const u = this.undo.pop();
    if (!u) return;
    const c = this.store(u.which);
    c.adjMM = u.adjMM; c.adjDeg = u.adjDeg;
    this.msg = 'Undone.';
    saveRods(); this.onChange();
  }

  reset() {
    const c = this.store();
    if (!c.adjMM.some(x => x) && !c.adjDeg.some(x => x)) return;
    this.pushUndo();
    c.adjMM = [0, 0, 0]; c.adjDeg = [0, 0];
    this.msg = 'Back to the calibration (no fine-tune).';
    saveRods(); this.onChange();
  }

  /** One move step along the bright arrow (sign +1 = the way it points). coarse: also true while a grip is held. */
  move(sign, coarse = this.coarse) {
    if (this.drag) return;
    const n = this.now(), r = moveStep(n.tip, n.axis, this.mv, sign, coarse);
    this.pushUndo(); this.setPose(r.tip, r.axis);
    this.msg = '';
    this.pulse(this.hand(), 0.2, 15);
    this.onChange();
  }

  /** One turn step about the tip round the white ring (sign +1: red ring = hand end up, green ring = hand end right). */
  turn(sign, coarse = this.coarse) {
    if (this.drag) return;
    const n = this.now(), r = turnStep(n.tip, n.axis, this.tr, sign, coarse);
    this.pushUndo(); this.setPose(r.tip, r.axis);
    this.msg = '';
    this.pulse(this.other(), 0.2, 15);
    this.onChange();
  }

  // ---------- grab with the other hand ----------
  /** Rod pose matrix in the room: tip at the origin, -z along the rod. */
  rodMatrix() {
    const n = this.now(), m = this.mount();
    m.updateMatrixWorld(true);
    const L = new THREE.Matrix4().compose(new THREE.Vector3(...n.tip), new THREE.Quaternion().setFromUnitVectors(FORWARD, new THREE.Vector3(...n.axis)), new THREE.Vector3(1, 1, 1));
    return m.matrixWorld.clone().multiply(L);
  }

  startDrag() {
    const s = this.ctrl(this.other());
    if (!s || !this.mount()) return;
    s.grip.updateMatrixWorld(true);
    this.pushUndo();
    this.drag = { s, rel: s.grip.matrixWorld.clone().invert().multiply(this.rodMatrix()) };
    this.msg = 'Grabbing: lay the bright rod on the real rod. Let go = keep.';
    this.pulse(this.other(), 0.4, 40);
    this.onChange();
  }

  dragStep() {
    const d = this.drag, m = this.mount();
    if (!m) return;
    d.s.grip.updateMatrixWorld(true); m.updateMatrixWorld(true);
    const M = m.matrixWorld.clone().invert().multiply(d.s.grip.matrixWorld).multiply(d.rel);
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    M.decompose(p, q, new THREE.Vector3());
    this.setPose(p.toArray(), FORWARD.clone().applyQuaternion(q).toArray(), false);
  }

  endDrag(keep = true) {
    if (!this.drag) return;
    this.drag = null;
    if (keep) { this.msg = 'Kept. Grab again, or use the sticks for the last mm.'; saveRods(); this.pulse(this.other(), 0.4, 40); }
    this.onChange();
  }

  // ---------- every frame (MR) ----------
  /** on = the Fine-tune page is shown. */
  update(dt, on) {
    if (!on) { this.endDrag(); this.group.visible = false; return; }
    const held = this.held(this.other());
    if (held && !this.drag) this.startDrag();
    else if (!held && this.drag) this.endDrag();
    if (this.drag) this.dragStep();
    else this.sticksStep(dt);
    this.draw();
  }

  /** Thumbsticks (as the hip simulator): rod hand up / down = move along the bright arrow, other hand = turn round the ring
   *  (first step at once, then 8 a second while held); stick press or B / Y = next arrow / ring; grip held = coarse. */
  sticksStep(dt) {
    for (const hand of ['left', 'right']) {
      const s = this.ctrl(hand), gp = s && s.source && s.source.gamepad;
      if (!gp) continue;
      const isRod = hand === this.hand(), y = gp.axes.length > 3 ? -(gp.axes[3] || 0) : 0;
      const st = this.sticks[hand] || (this.sticks[hand] = { t: 0, held: false, b: false });
      const pressed = i => !!(gp.buttons[i] && gp.buttons[i].pressed);
      const b = pressed(3) || pressed(5);           // thumbstick press, or B / Y
      if (b && !st.b) { if (isRod) this.nextMove(); else this.nextTurn(); }
      st.b = b;
      const coarse = this.coarse || pressed(1);      // grip held = coarse
      if (Math.abs(y) > 0.7) {
        st.t -= dt;
        if (st.t <= 0) { if (isRod) this.move(Math.sign(y), coarse); else this.turn(Math.sign(y), coarse); st.t = st.held ? 0.12 : 0.45; st.held = true; }
      } else if (Math.abs(y) < 0.3) { st.t = 0; st.held = false; }
    }
  }

  /** Put the bright copy, the arrows and the ring on the rod (grip frame of its mount). */
  draw() {
    const m = this.mount();
    if (!m || !this.store().hasTip) { this.group.visible = false; return; }
    if (this.group.parent !== m) m.add(this.group);
    this.group.visible = true;   // (the grip itself is hidden while not tracked)
    const n = this.now(), tip = new THREE.Vector3(...n.tip), axis = new THREE.Vector3(...n.axis);
    const len = rodLen(this.which);
    this.group.position.copy(tip);
    this.group.quaternion.setFromUnitVectors(FORWARD, axis);
    this.shaft.scale.set(1, 1, len);
    // grip frame -> group frame
    const gi = this.group.quaternion.clone().invert(), A = arrows(n.axis);
    const inG = v => new THREE.Vector3(...v).applyQuaternion(gi).normalize();
    for (const id of MOVES) {
      const a = this.arrows[id], act = id === this.mv;
      a.setDirection(inG(A[id]));
      a.setLength(act ? 0.045 : 0.025, act ? 0.012 : 0.007, act ? 0.008 : 0.005);   // hip sizes: 45 mm chosen, 25 mm the others
      a.traverse(o => { if (o.material) o.material.opacity = act ? 1 : 0.5; });
    }
    // white ring round the turn axis (red ring: about red, green ring: about green), at the tip
    this.ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), inG(A[this.tr]));
    this.ring.material.color.setHex(this.tr === 'red' ? 0xffd0d0 : 0xd0ffd8);
    // yellow arrow at the hand end: which way "stick up" moves the hand end (red ring: up = green; green ring: right = red)
    this.endArrow.position.set(0, 0, len);
    this.endArrow.setDirection(inG(this.tr === 'red' ? A.green : A.red));
  }

  // ---------- panel ----------
  title() { return `Fine-tune: ${this.which.toUpperCase()} rod`; }
  summary() {
    const c = this.store(), z = adjSize(c.adjMM, c.adjDeg);
    if (z.mm < 0.05 && z.deg < 0.05) return 'No fine-tune: the rod is exactly as calibrated.';
    return `Fine-tune: tip moved ${z.mm.toFixed(1)} mm, rod turned ${z.deg.toFixed(1)}° from the calibration.`;
  }
  stepText() { return this.coarse ? 'Step 5 mm · 2°' : 'Step 1 mm · 0.5°'; }
  /** Plain words for the panel: which hand does what now. */
  help() {
    const H = this.hand().toUpperCase(), O = this.other().toUpperCase();
    return `GRAB: hold the ${O} TRIGGER and move that hand; let go = keep.\n` +
      `MOVE: ${H} stick up / down = tip along the bright arrow. ${H} stick press or ${this.face(this.hand())} = next arrow.\n` +
      `TURN: ${O} stick up / down = turn about the tip round the white ring. ${O} stick press or ${this.face(this.other())} = next ring.\n` +
      'Hold a GRIP while stepping = 5 mm / 2°.';
  }
}
