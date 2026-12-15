// Copied from hakak01/hip-fracture-vr js/calib.js. Changes: accept only if error < 2 mm (SPEC phase 4); onSaved hook.
// Rod-tip pivot calibration: rod tip held in a dent, controller rotated for 5 s,
// least-squares solve for the tip offset (controller frame). Saved per hand in localStorage.
import * as THREE from 'three';

const KEY = 'rodTip.';
const SECONDS = 5;

export class RodCalib {
  constructor(xr) {
    this.xr = xr;
    this.armed = false;
    this.cap = null;          // { state, samples: [{q, p}], t }
    this.msg = 'Rod tip: not calibrated';
    this.onChange = null;
    this.markers = new Map(); // grip -> marker mesh
  }

  arm() {
    this.armed = !this.armed;
    this.cap = null;
    this.say(this.armed ? 'Tip in dent, press trigger, rotate 5 s' : 'Rod calibration cancelled');
  }

  start(state) {
    this.armed = false;
    this.cap = { state, samples: [], t: 0 };
    this.xr.pulse(state, 0.5, 60);
    this.say('Rotating… keep the tip still');
  }

  say(m) { this.msg = m; if (this.onChange) this.onChange(); }

  hand(state) { return (state.source && state.source.handedness) || 'right'; }

  /** saved tip offset (controller frame, metres) or null */
  load(state) {
    try {
      const a = JSON.parse(localStorage.getItem(KEY + this.hand(state)) || 'null');
      return a ? new THREE.Vector3(a[0], a[1], a[2]) : null;
    } catch (e) { return null; }
  }

  /** rod tip in world space, or null if not calibrated */
  tipWorld(state) {
    const t = this.load(state);
    if (!t) return null;
    state.grip.updateMatrixWorld();
    return t.applyMatrix4(state.grip.matrixWorld);
  }

  update(dt) {
    for (const s of this.xr.controllers) this.showMarker(s);
    const c = this.cap;
    if (!c) return;
    const g = c.state.grip;
    c.samples.push({ q: g.quaternion.clone(), p: g.position.clone() });
    c.t += dt;
    const left = Math.ceil(SECONDS - c.t);
    if (left > 0 && this.msg !== `Rotating… ${left} s`) this.say(`Rotating… ${left} s`);
    if (c.t >= SECONDS) { this.cap = null; this.solve(c.state, c.samples); }
  }

  solve(state, samples) {
    // unknowns x = [t (tip in controller frame), P (pivot in rig frame)]; rows R t - P = -p
    const M = Array.from({ length: 6 }, () => new Array(7).fill(0));
    const R = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    let maxAng = 0;
    const q0 = samples[0].q;
    for (const { q, p } of samples) {
      maxAng = Math.max(maxAng, q.angleTo(q0));
      R.setFromMatrix4(m4.makeRotationFromQuaternion(q));
      const e = R.elements; // column-major
      const row = k => [e[k], e[k + 3], e[k + 6], k === 0 ? -1 : 0, k === 1 ? -1 : 0, k === 2 ? -1 : 0];
      const b = [-p.x, -p.y, -p.z];
      for (let k = 0; k < 3; k++) {
        const a = row(k);
        for (let i = 0; i < 6; i++) {
          for (let j = 0; j < 6; j++) M[i][j] += a[i] * a[j];
          M[i][6] += a[i] * b[k];
        }
      }
    }
    const x = gauss(M);
    if (samples.length < 30 || maxAng < 0.5 || !x) { this.fail(state, 'Not enough rotation — try again'); return; }
    const t = new THREE.Vector3(x[0], x[1], x[2]), P = new THREE.Vector3(x[3], x[4], x[5]);
    let ss = 0;
    for (const { q, p } of samples) ss += t.clone().applyQuaternion(q).add(p).distanceToSquared(P);
    const rms = Math.sqrt(ss / samples.length) * 1000;
    if (!(rms < 2) || t.length() > 0.6) { this.fail(state, `Error ${rms.toFixed(1)} mm (must be < 2 mm): tip moved — try again`); return; }
    try { localStorage.setItem(KEY + this.hand(state), JSON.stringify(t.toArray())); } catch (e) { /* ignore */ }
    const m = this.markers.get(state.grip);
    if (m) { m.removeFromParent(); this.markers.delete(state.grip); }
    this.xr.pulse(state, 1, 200);
    this.say(`Rod ${this.hand(state)}: ${(t.length() * 100).toFixed(1)} cm, error ${rms.toFixed(1)} mm ✓`);
    if (this.onSaved) this.onSaved(state);
  }

  fail(state, m) {
    this.xr.pulse(state, 1, 60);
    setTimeout(() => this.xr.pulse(state, 1, 60), 150);
    this.say(m);
  }

  /** small yellow ball at the calibrated rod tip */
  showMarker(state) {
    if (!state.source || this.markers.has(state.grip)) return;
    const t = this.load(state);
    if (!t) return;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.004, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffe08a }));
    ball.position.copy(t);
    state.grip.add(ball);
    this.markers.set(state.grip, ball);
  }
}

/** solve a 6x7 augmented system in place; returns x or null */
export function gauss(M) {
  const n = 6;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-9) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}
