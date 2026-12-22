// Rod (K-wire) calibration in MR, step by step. Copied from hakak01/knee-tears js/calibration.js: same steps, same maths
// (calibmath.js), same limits. Changes: probe texts left out, one Calibrator per controller (RIGHT / LEFT), saved in rods.js.
// Step 1 Rod tip: tip in a small dent (or a bottle cap), swing the controller in a cone (pivot calibration).
// Step 2 Rod direction: rod in a short still tube, twist it around its own axis.
// Then: Wander test: tip on a pencil dot, tilt around it, see how far the tip moves.
// Trigger of the hand that holds the rod = start / stop recording. A (right) or X (left) = accept / next.
import * as THREE from 'three';
import { solvePivot, solveAxis, swingDegFromMean, rotAngleDeg, angleDeg, PIVOT_LIMITS, AXIS_LIMITS } from './calibmath.js';

const TRIM_S = 0.25;       // drop this much at the start and end (the trigger press jolts the hand)
const ENOUGH_S = 10;       // buzz here: "you can stop"
const MAX_S = 30;          // stop by itself
const WANDER_GOOD_MM = 2, WANDER_OK_MM = 3, WANDER_MIN_TILT = 15;
export const COLORS = { good: '#3fe07a', ok: '#ffc04d', bad: '#ff6b6b', info: '#9fe0ff', text: '#e6eef2' };

/** Step texts. */
const instructions = (step, hand) => ({
  tip: ['1. Rest the rod tip in a small dent (or a bottle cap).',
        `2. Press the ${hand} TRIGGER to start.`,
        '3. Swing the controller in a wide cone for about 10 s. Keep the tip in the dent.',
        '4. Press the trigger again to stop.'],
  axis: ['1. Put the rod through the short tube. Hold the tube still.',
         `2. Press the ${hand} TRIGGER to start.`,
         '3. Twist the rod like a key, both ways, for about 10 s.',
         '4. Press the trigger again to stop.'],
  wander: ['1. Put the rod tip on a pencil dot.',
           `2. Press the ${hand} TRIGGER to start.`,
           '3. Tilt around the dot. Keep the real tip still.',
           '4. Watch the number. Trigger again to stop.'],
})[step];

/** Row-major 3×3 rotation from a quaternion. */
export function rowMajor(q) {
  const e = new THREE.Matrix4().makeRotationFromQuaternion(q).elements; // column-major
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
}

export class Calibrator {
  /**
   * @param o.hand     'right' | 'left': the controller that holds this rod
   * @param o.store    its calibration object (rods.js)
   * @param o.save     () => save it
   * @param o.rawGrip  () => { position, quaternion } of that hand's grip this frame, or null if not tracked
   * @param o.tipWorld () => rod tip in the room (Vector3, what you see), or null
   * @param o.dirWorld () => rod direction in the room (Vector3), or null
   * @param o.haptic   (intensity 0..1, ms) => vibrate that controller
   */
  constructor(o) {
    Object.assign(this, o);
    this.label = 'Rod'; this.HAND = this.hand.toUpperCase(); this.btn = this.hand === 'right' ? 'A' : 'X';
    this.onChange = () => {};
    const c = this.store;
    this.step = c.hasTip && c.hasAxis ? 'done' : 'tip';
    this.phase = 'ready';   // 'ready' | 'rec' | 'result'
    this.samples = [];
    this.result = null;
    this.live = '';
    this.liveColor = COLORS.info;
  }

  isRecording() { return this.phase === 'rec'; }

  // ---------- buttons ----------
  /** Trigger: start, stop, or try again. */
  trigger() {
    if (this.step === 'done') return;
    if (this.phase === 'rec') this.stop();
    else this.start();
  }

  /** A (left hand: X) button: accept and go on. */
  next() {
    if (this.phase === 'rec') return;
    if (this.step === 'tip' && this.result && this.result.ok) this.go('axis');
    else if (this.step === 'axis' && this.result && this.result.ok) this.go('done');
    else if (this.step === 'done') this.go('wander');
    else if (this.step === 'wander') this.go('done');
  }

  recalibrate() { this.go('tip'); }
  wanderTest() { this.go('wander'); }
  /** Leave a recording, back to the start of what is still to do. */
  reset() { const c = this.store; this.go(c.hasTip && c.hasAxis ? 'done' : 'tip'); }

  go(step) {
    this.step = step; this.phase = 'ready'; this.result = null; this.samples = []; this.live = '';
    this.onChange();
  }

  start() {
    this.phase = 'rec'; this.result = null; this.samples = []; this.t0 = null;
    this.sumR = new Array(9).fill(0); this.buzzed = false; this.maxTwist = 0;
    this.live = 'Recording… keep going'; this.liveColor = COLORS.info;
    this.haptic(0.6, 80);
    this.onChange();
  }

  stop() {
    this.phase = 'result';
    this.haptic(0.6, 80);
    const tEnd = this.samples.length ? this.samples[this.samples.length - 1].time : 0;
    const s = this.samples.filter(x => x.time >= TRIM_S && x.time <= tEnd - TRIM_S);
    if (this.step === 'tip') this.finishTip(s);
    else if (this.step === 'axis') this.finishAxis(s);
    else this.finishWander(s);
    this.live = '';
    this.onChange();
  }

  // ---------- every frame ----------
  update(timeS) {
    if (this.phase !== 'rec') return;
    if (this.t0 === null) this.t0 = timeS;
    const time = timeS - this.t0;
    const g = this.rawGrip();
    if (g) {
      const R = rowMajor(g.quaternion);
      const sample = { R, t: [g.position.x, g.position.y, g.position.z], time };
      if (this.step === 'wander') {
        sample.tip = this.tipWorld();
        sample.dir = this.dirWorld();
      }
      this.samples.push(sample);
      for (let k = 0; k < 9; k++) this.sumR[k] += R[k];
    }
    if (time >= ENOUGH_S && !this.buzzed) { this.buzzed = true; this.haptic(1, 150); }
    this.updateLive(time);
    if (time >= MAX_S) this.stop();
  }

  updateLive(time) {
    const n = this.samples.length, sec = `${time.toFixed(0)} s · ${n} samples`;
    const enough = time >= ENOUGH_S ? ' · enough, press trigger' : '';
    if (!n) { this.live = `${sec} · controller not seen`; this.liveColor = COLORS.bad; return; }
    if (this.step === 'tip') {
      const swing = swingDegFromMean(this.sumR.map(x => x / n));
      const wide = swing >= PIVOT_LIMITS.minSwingDeg;
      this.live = `${sec} · swing ${swing.toFixed(0)}°${wide ? enough : ' · swing wider'}`;
      this.liveColor = wide ? COLORS.good : COLORS.ok;
    } else if (this.step === 'axis') {
      const R0 = this.samples[0].R, R = this.samples[n - 1].R;
      this.maxTwist = Math.max(this.maxTwist, rotAngleDeg(R0, R)); // from the start pose
      const big = this.maxTwist >= AXIS_LIMITS.minTwistDeg / 2;
      this.live = `${sec} · twist ${this.maxTwist.toFixed(0)}°${big ? enough : ' · twist more'}`;
      this.liveColor = big ? COLORS.good : COLORS.ok;
    } else {
      const w = this.wanderStats(this.samples.filter(x => x.time >= TRIM_S));
      if (!w) return;
      this.live = `Now ${w.nowMM.toFixed(1)} mm · max ${w.maxMM.toFixed(1)} mm · tilt ${w.tiltDeg.toFixed(0)}°`;
      this.liveColor = w.maxMM < WANDER_GOOD_MM ? COLORS.good : w.maxMM < WANDER_OK_MM ? COLORS.ok : COLORS.bad;
    }
  }

  // ---------- results ----------
  finishTip(s) {
    const r = solvePivot(s);
    this.result = r;
    if (!r.ok) { r.text = r.reason; r.color = COLORS.bad; return; }
    const L = PIVOT_LIMITS;
    const grade = r.rmsMM < L.goodRmsMM ? 'good' : r.rmsMM < L.okRmsMM ? 'fair, try again for better' : 'poor, try again';
    r.color = r.rmsMM < L.goodRmsMM ? COLORS.good : r.rmsMM < L.okRmsMM ? COLORS.ok : COLORS.bad;
    r.text = `${this.label} tip error ${r.rmsMM.toFixed(2)} mm RMS: ${grade}.\n${r.n} samples used of ${r.nTotal} · swing ${r.swingDeg.toFixed(0)}° · ` +
      `tip ${Math.round(Math.hypot(...r.tip) * 1000)} mm from grip`;
    // use it at once (the green tip sphere moves to the new tip) and save
    const c = this.store;
    c.tipM = r.tip.map(x => +x.toFixed(6)); c.hasTip = true;
    if (c.adjMM) c.adjMM = [0, 0, 0];   // the fine-tune shift belonged to the old tip
    c.tipRmsMM = +r.rmsMM.toFixed(2); c.swingDeg = +r.swingDeg.toFixed(1); c.tipSamples = r.n;
    c.date = new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }); // local time
    this.save();
  }

  finishAxis(s) {
    const c = this.store;
    const r = solveAxis(s, c.hasTip ? c.tipM : null);
    this.result = r;
    if (!r.ok) { r.text = r.reason; r.color = COLORS.bad; return; }
    const L = AXIS_LIMITS;
    r.color = r.errDeg < L.goodDeg ? COLORS.good : r.errDeg < L.okDeg ? COLORS.ok : COLORS.bad;
    const grade = r.errDeg < L.goodDeg ? 'good' : r.errDeg < L.okDeg ? 'fair' : 'poor, try again';
    const off = r.offAxisMM === null ? '' : ` · tip off the axis ${r.offAxisMM.toFixed(1)} mm`;
    r.text = `Rod direction error ${r.errDeg.toFixed(2)}°: ${grade}.\nTwist ${r.twistDeg.toFixed(0)}° · ${r.n} samples${off}`;
    c.axis = r.axis.map(x => +x.toFixed(6)); c.hasAxis = true;
    c.axisErrDeg = +r.errDeg.toFixed(2); c.twistDeg = +r.twistDeg.toFixed(0);
    c.offAxisMM = r.offAxisMM === null ? 0 : +r.offAxisMM.toFixed(2);
    if (c.adjDeg) c.adjDeg = [0, 0];   // the fine-tune turn belonged to the old direction
    this.save();
  }

  /** Spread of the tip sphere around its mean position. */
  wanderStats(s) {
    if (!s.length) return null;
    const c = new THREE.Vector3();
    for (const x of s) c.add(x.tip);
    c.divideScalar(s.length);
    let max = 0, tilt = 0;
    for (const x of s) { max = Math.max(max, x.tip.distanceTo(c)); tilt = Math.max(tilt, angleDeg(x.dir.toArray(), s[0].dir.toArray())); }
    return { nowMM: s[s.length - 1].tip.distanceTo(c) * 1000, maxMM: max * 1000, tiltDeg: tilt, n: s.length };
  }

  finishWander(s) {
    const w = this.wanderStats(s);
    if (!w || w.n < 30) { this.result = { ok: false, text: 'Too short. Record for a few seconds.', color: COLORS.bad }; return; }
    let text = `${this.label} tip moved at most ${w.maxMM.toFixed(1)} mm (aim: under ${WANDER_GOOD_MM} mm).\nTilt ${w.tiltDeg.toFixed(0)}°`;
    if (w.tiltDeg < WANDER_MIN_TILT) text += ` · tilt more (${WANDER_MIN_TILT}°+)`;
    const color = w.maxMM < WANDER_GOOD_MM ? COLORS.good : w.maxMM < WANDER_OK_MM ? COLORS.ok : COLORS.bad;
    this.result = { ok: true, text, color, ...w };
  }

  // ---------- what the panel shows ----------
  view() {
    const c = this.store, h = this.HAND, k = this.btn;
    const v = { live: this.live, liveColor: this.liveColor, result: this.result ? this.result.text : '',
      resultColor: this.result ? this.result.color : COLORS.text, trig: '', a: '' };
    const rec = this.phase === 'rec';
    v.trig = rec ? 'Stop (trigger)' : this.phase === 'result' ? 'Again (trigger)' : 'Start (trigger)';
    if (this.step === 'tip') {
      v.title = `${h} rod · step 1 of 2 · tip`;
      v.text = instructions('tip', h).join('\n');
      if (this.result && this.result.ok) v.a = `Next step (${k})`;
    } else if (this.step === 'axis') {
      v.title = `${h} rod · step 2 of 2 · direction`;
      v.text = instructions('axis', h).join('\n');
      if (this.result && this.result.ok) v.a = `Finish (${k})`;
    } else if (this.step === 'wander') {
      v.title = `${h} rod · wander test`;
      v.text = instructions('wander', h).join('\n');
      if (!rec) v.a = `Done (${k})`;
    } else {
      v.title = `${h} rod · ${c.hasTip && c.hasAxis ? 'calibration saved' : 'not calibrated'}`;
      v.text = c.hasTip && c.hasAxis
        ? `Rod tip error ${c.tipRmsMM.toFixed(2)} mm RMS\nRod direction error ${c.axisErrDeg.toFixed(2)}°\nSaved ${c.date}\n\n` +
          `Next: press ${k} for the wander test. Use Recalibrate if the rod was moved in its tape.`
        : 'Press Recalibrate to start.';
      v.trig = '';
      v.a = `Wander test (${k})`;
    }
    return v;
  }
}
