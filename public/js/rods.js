// The two rods (= K-wires): one taped to the RIGHT controller, one to the LEFT. Each controller keeps its own calibration
// (rod tip + rod direction in the controller's grip frame, as settings.calib in hakak01/knee-tears), saved in localStorage.
import { applyAdj } from './finetunemath.js';

const KEY = 'supracondylar.rods.v1'; // own key: the owner's other simulators share the same github.io storage
const blank = () => ({
  hasTip: false, tipM: [0, 0, 0],      // rod tip (m)
  hasAxis: false, axis: [0, 0, -1],    // rod direction (unit), controller -> tip
  tipRmsMM: 0, swingDeg: 0, tipSamples: 0, axisErrDeg: 0, twistDeg: 0, offAxisMM: 0, date: '',
  adjMM: [0, 0, 0], adjDeg: [0, 0],    // fine-tune on top of the calibration (finetunemath.js)
});

let saved = null;
try { saved = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* private mode or damaged */ }
export const rods = { right: { ...blank(), ...saved?.right }, left: { ...blank(), ...saved?.left } };
export const saveRods = () => { try { localStorage.setItem(KEY, JSON.stringify(rods)); } catch (e) { /* private mode */ } };

export const otherHand = h => (h === 'right' ? 'left' : 'right');
export const rodReady = h => rods[h].hasTip && rods[h].hasAxis;
/** the rod as used: calibration + fine-tune -> { tip [m], axis [unit] } (grip frame) */
export const rodPose = h => { const c = rods[h]; return applyAdj(c.tipM, c.axis, c.adjMM, c.adjDeg); };
/** rod length to draw (m): the tip's distance along the rod */
export const rodLen = h => { const p = rodPose(h); return Math.max(0.05, p.tip.reduce((s, x, i) => s + x * p.axis[i], 0)); };
/** one line for the panel */
export function rodSummary(h) {
  const c = rods[h], H = h.toUpperCase();
  if (!c.hasTip) return `${H} rod: not calibrated`;
  return `${H} rod: tip ${c.tipRmsMM.toFixed(2)} mm · ${c.hasAxis ? `direction ${c.axisErrDeg.toFixed(1)}°` : 'direction still to do'}`;
}
