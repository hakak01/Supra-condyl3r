// Copied from hakak01/knee-tears js/calibmath.js (unchanged below this line).
// Calibration maths (plain JS, no three.js, so it can be tested on its own).
// A sample is one right-grip pose: { R: [9] rotation grip->room, row-major, t: [3] grip position in room (m) }.
// Key fact: for rotations Rᵢ with mean R̄, Σ(Rᵢ−R̄)ᵀ(Rᵢ−R̄) = N·(I − R̄ᵀR̄).
// Its eigenvectors tell which grip directions move when the controller turns (big eigenvalue)
// and which one stays fixed in the room (smallest eigenvalue = the spin axis).

const DEG = 180 / Math.PI;

// ---------- tiny 3-vector / 3×3 helpers (row-major) ----------
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => Math.hypot(a[0], a[1], a[2]);
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = a => scale(a, 1 / (norm(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mulMV = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
const mulMtV = (M, v) => [M[0] * v[0] + M[3] * v[1] + M[6] * v[2], M[1] * v[0] + M[4] * v[1] + M[7] * v[2], M[2] * v[0] + M[5] * v[1] + M[8] * v[2]];
const angleDeg = (a, b) => Math.atan2(norm(cross(a, b)), dot(a, b)) * DEG;

/** Eigen-decomposition of a symmetric 3×3 matrix (Jacobi). Returns values ascending and matching unit vectors. */
export function eigSym3(A) {
  const a = [[A[0], A[1], A[2]], [A[3], A[4], A[5]], [A[6], A[7], A[8]]];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
    if (off < 1e-30) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { // rotate columns p, q
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) { // rotate rows p, q
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  return [0, 1, 2]
    .map(i => ({ value: a[i][i], vector: [v[0][i], v[1][i], v[2][i]] }))
    .sort((x, y) => x.value - y.value);
}

/** Mean rotation (element-wise, not re-orthogonalised) and mean position. */
function means(samples) {
  const Rm = new Array(9).fill(0), tm = [0, 0, 0];
  for (const s of samples) { for (let k = 0; k < 9; k++) Rm[k] += s.R[k]; for (let k = 0; k < 3; k++) tm[k] += s.t[k]; }
  const n = samples.length;
  return { Rm: Rm.map(x => x / n), tm: tm.map(x => x / n) };
}

/** M/N = I − R̄ᵀR̄ (symmetric, eigenvalues 0..1). */
function spreadMatrix(Rm) {
  const M = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    let s = 0;
    for (let k = 0; k < 3; k++) s += Rm[k * 3 + i] * Rm[k * 3 + j];
    M[i * 3 + j] = (i === j ? 1 : 0) - s;
  }
  return M;
}

/**
 * How widely the controller turned, in its least-turned direction (degrees).
 * A cone swing of half-angle θ gives about θ. Cheap: can run every frame from the running mean R̄.
 */
export function swingDegFromMean(Rm) {
  const lmin = Math.max(0, eigSym3(spreadMatrix(Rm))[0].value);
  return Math.asin(Math.min(1, Math.sqrt(2 * lmin))) * DEG;
}

/** One least-squares pivot solve. Returns tip (grip frame), pivot (room) and per-sample residuals (m). */
function pivotOnce(samples) {
  const { Rm, tm } = means(samples);
  const E = eigSym3(spreadMatrix(Rm)); // (M/N) eigen
  // right side b/N = −(mean of Rᵢᵀtᵢ − R̄ᵀ t̄)
  let rt = [0, 0, 0];
  for (const s of samples) rt = add(rt, mulMtV(s.R, s.t));
  const b = scale(sub(scale(rt, 1 / samples.length), mulMtV(Rm, tm)), -1);
  // tip = Σ v (v·b)/λ  (solve with the eigenvectors)
  let tip = [0, 0, 0];
  for (const e of E) tip = add(tip, scale(e.vector, dot(e.vector, b) / Math.max(e.value, 1e-12)));
  const pivot = add(mulMV(Rm, tip), tm);
  const res = samples.map(s => norm(sub(add(mulMV(s.R, tip), s.t), pivot)));
  return { tip, pivot, res, lmin: E[0].value };
}

const rms = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / (a.length || 1));
const median = a => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)] || 0; };

export const PIVOT_LIMITS = { minSamples: 200, minSwingDeg: 15, goodRmsMM: 1.5, okRmsMM: 3, maxRmsMM: 5 };

/**
 * Pivot (tip) calibration: the rod tip rests in a cap while the controller swings around it.
 * Solves Rᵢ·tip + tᵢ = pivot for all i (least squares), drops outliers once, solves again.
 * Returns { ok, reason, tip [m, grip frame], pivot [m, room], rmsMM, maxMM, n, nTotal, swingDeg }.
 */
export function solvePivot(samples) {
  const L = PIVOT_LIMITS;
  const nTotal = samples.length;
  if (nTotal < L.minSamples) return { ok: false, reason: `Too few samples (${nTotal}). Record for about 10 seconds.`, nTotal };
  const swingDeg = swingDegFromMean(means(samples).Rm);
  if (swingDeg < L.minSwingDeg) {
    return { ok: false, reason: `Swing wider: ${swingDeg.toFixed(0)}°, need at least ${L.minSwingDeg}°. Make a bigger cone.`, nTotal, swingDeg };
  }
  let r = pivotOnce(samples), used = samples;
  const thr = Math.max(3 * median(r.res), 0.002); // outliers: tip slipped, tracking glitch
  const kept = samples.filter((s, i) => r.res[i] <= thr);
  if (kept.length < nTotal && kept.length >= Math.max(L.minSamples, 0.8 * nTotal)) { used = kept; r = pivotOnce(kept); }
  const rmsMM = rms(r.res) * 1000, maxMM = Math.max(...r.res) * 1000;
  const out = { ok: true, reason: '', tip: r.tip, pivot: r.pivot, rmsMM, maxMM, n: used.length, nTotal, swingDeg };
  if (rmsMM > L.maxRmsMM) { out.ok = false; out.reason = `Error too big (${rmsMM.toFixed(1)} mm). The tip probably slipped in the cap. Try again.`; }
  return out;
}

export const AXIS_LIMITS = { minSamples: 200, minTwistDeg: 60, minRatio: 10, goodDeg: 1, okDeg: 2, maxDeg: 5 };

/**
 * Rod direction: the rod sits in a still tube and is twisted around its own axis.
 * The axis is the grip direction that stays fixed in the room (smallest eigenvector).
 * It is a line through the calibrated tip, so only the direction is fitted.
 * Returns { ok, reason, axis [unit, grip frame, points controller->tip], errDeg, twistDeg, offAxisMM, n }.
 */
export function solveAxis(samples, tip) {
  const L = AXIS_LIMITS;
  const n = samples.length;
  if (n < L.minSamples) return { ok: false, reason: `Too few samples (${n}). Record for about 10 seconds.`, n };
  const { Rm } = means(samples);
  const E = eigSym3(spreadMatrix(Rm));
  let axis = unit(E[0].vector);
  const ref = tip && norm(tip) > 0.01 ? tip : [0, 0, -1]; // the rod comes out towards the tip
  if (dot(axis, ref) < 0) axis = scale(axis, -1);

  // spread of the rod direction in the room = direction error
  const dirs = samples.map(s => mulMV(s.R, axis));
  const d = unit(dirs.reduce(add, [0, 0, 0]));
  const errDeg = rms(dirs.map(w => angleDeg(w, d)));

  // twist range: follow a grip vector at right angles to the axis, measured around d
  const helper = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(cross(axis, helper));
  const flat = w => unit(sub(w, scale(d, dot(w, d))));
  const w0 = flat(mulMV(samples[0].R, u));
  let prev = 0, lo = 0, hi = 0;
  for (const s of samples) {
    const w = flat(mulMV(s.R, u));
    let a = Math.atan2(dot(d, cross(w0, w)), dot(w0, w)) * DEG;
    while (a - prev > 180) a -= 360;         // unwrap
    while (a - prev < -180) a += 360;
    prev = a; lo = Math.min(lo, a); hi = Math.max(hi, a);
  }
  const twistDeg = hi - lo;

  // cross-check: the calibrated tip should stay on one room line along d while twisting
  let offAxisMM = null;
  if (tip) {
    const pts = samples.map(s => add(mulMV(s.R, tip), s.t));
    const c = scale(pts.reduce(add, [0, 0, 0]), 1 / n);
    offAxisMM = rms(pts.map(p => { const v = sub(p, c); return norm(sub(v, scale(d, dot(v, d)))); })) * 1000;
  }

  const ratio = E[1].value / Math.max(E[0].value, 1e-12);
  const out = { ok: true, reason: '', axis, errDeg, twistDeg, offAxisMM, n, ratio };
  if (twistDeg < L.minTwistDeg) { out.ok = false; out.reason = `Twist more: ${twistDeg.toFixed(0)}°, need at least ${L.minTwistDeg}°. Turn it like a key, both ways.`; }
  else if (ratio < L.minRatio || errDeg > L.maxDeg) { out.ok = false; out.reason = `Not a clean twist (error ${errDeg.toFixed(1)}°). Keep the tube still and twist only around the rod.`; }
  return out;
}

/** Angle (degrees) of rotation between two row-major rotations. */
export function rotAngleDeg(A, B) {
  let tr = 0; // trace(Aᵀ B)
  for (let k = 0; k < 9; k++) tr += A[k] * B[k];
  return Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * DEG;
}

export { angleDeg };
