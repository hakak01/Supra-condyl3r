// Box calibration maths: 3 touched corners of the box top, in ANY order -> front-left, front-right, back-left.
// The size is never compared with a real measurement. Refused only: the same corner twice, no square corner, a steep top.
import * as THREE from 'three';

export const SAME_CORNER_M = 0.05;                 // closer than this to an earlier corner = the same corner again
const MIN_ANGLE = 65, MAX_ANGLE = 115, MAX_SLOPE = 37, WARN_SLOPE = 5; // degrees
const FACING_COS = Math.SQRT1_2;                   // the asked order is kept if you stand within 45 deg of that front side
const deg = THREE.MathUtils.radToDeg, sub = (a, b) => a.clone().sub(b);

/** index (0..) of an earlier corner this point repeats, or -1; with the distance (m) */
export function sameCorner(points, p) {
  let i = -1, d = SAME_CORNER_M;
  points.forEach((q, k) => { const x = q.distanceTo(p); if (x < d) { d = x; i = k; } });
  return { i, d };
}

/**
 * @param p    3 touched corners (Vector3, world m, y up)
 * @param head where the trainee's head is (Vector3): decides which side is the front
 * @returns { ok, reason, c: [front-left, front-right, back-left], slope (deg), warn }
 */
export function solveBox(p, head) {
  const k = [0, 1, 2].reduce((m, i) => { // the square corner lies opposite the longest side
    const side = j => p[(j + 1) % 3].distanceTo(p[(j + 2) % 3]); return side(i) > side(m) ? i : m;
  }, 0);
  const K = p[k], a = sub(p[(k + 1) % 3], K), b = sub(p[(k + 2) % 3], K);
  const angle = deg(a.angleTo(b));
  if (angle < MIN_ANGLE || angle > MAX_ANGLE) return { ok: false, reason: `These 3 points do not make a square corner (${angle.toFixed(0)}°, should be near 90°).` };
  const U = a.clone().cross(b).normalize(); if (U.y < 0) U.negate();
  const slope = deg(Math.acos(Math.min(1, U.y)));
  if (slope > MAX_SLOPE) return { ok: false, reason: `One point is too high or too low (the top slopes ${slope.toFixed(0)}°).` };
  const warn = slope > WARN_SLOPE ? `top slopes ${slope.toFixed(0)}°` : '';
  const C = K.clone().addScaledVector(a, 0.5).addScaledVector(b, 0.5);
  const h = sub(head, C); h.addScaledVector(U, -h.dot(U)); // from the middle of the box to the trainee, along the top

  // the asked order (front-left, front-right, back-left), touched by someone standing at that front: keep it
  if (k === 0 && sub(p[1], p[0]).cross(sub(p[2], p[0])).y > 0 && sub(p[1], p[0]).normalize().cross(U).dot(h.clone().normalize()) > FACING_COS) {
    return { ok: true, reason: '', c: p.map(q => q.clone()), slope, warn };
  }
  // any other order: the front is the side you stand outside of; left and right follow from it
  const out = e => Math.abs(h.dot(e)) / e.length() - e.length() / 2;
  const [f, w] = out(a) > out(b) ? [a, b] : [b, a];         // f: back to front, w: across
  const F = f.clone().multiplyScalar(Math.sign(h.dot(f)) || 1);
  const R = w.clone().multiplyScalar(Math.sign(w.dot(U.clone().cross(F))) || 1); // towards the trainee's right
  const at = (x, z) => C.clone().addScaledVector(R, x / 2).addScaledVector(F, z / 2);
  return { ok: true, reason: '', c: [at(-1, 1), at(1, 1), at(-1, -1)], slope, warn };
}
