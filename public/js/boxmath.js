// Box calibration maths: 2 corners of the box TOP and 1 corner of its BOTTOM (at the back), in ANY order -> front-left, front-right,
// back-left of the top + the height = the whole box. The lowest point is the bottom corner; it is lifted straight up to the top (the box
// stands level). The size is never compared with a real measurement. Refused only: the same corner twice, no bottom corner, no square corner.
import * as THREE from 'three';

export const SAME_CORNER_M = 0.05;                 // closer than this to an earlier corner = the same corner again
const MIN_ANGLE = 65, MAX_ANGLE = 115, WARN_SLOPE = 5; // degrees
const MIN_HEIGHT_M = 0.04;                         // the bottom corner must be at least this much lower than the top ones
const FACING_COS = Math.SQRT1_2;                   // the asked order is kept if you stand within 45 deg of that front side
const deg = THREE.MathUtils.radToDeg, sub = (a, b) => a.clone().sub(b);

/** index (0..) of an earlier corner this point repeats, or -1; with the distance (m) */
export function sameCorner(points, p) {
  let i = -1, d = SAME_CORNER_M;
  points.forEach((q, k) => { const x = q.distanceTo(p); if (x < d) { d = x; i = k; } });
  return { i, d };
}

/**
 * @param p    3 touched corners (Vector3, world m, y up): two of the top, one of the bottom
 * @param head where the trainee's head is (Vector3): decides which side is the front
 * @returns { ok, reason, c: [front-left, front-right, back-left] of the top, height (m), slope (deg), warn }
 */
export function solveBox(p, head) {
  const no = reason => ({ ok: false, reason });
  const low = [0, 1, 2].reduce((m, i) => (p[i].y < p[m].y ? i : m), 0), [i1, i2] = [0, 1, 2].filter(i => i !== low);
  const drop = (p[i1].y + p[i2].y) / 2 - p[low].y, edge = sub(p[i2], p[i1]);
  if (drop < MIN_HEIGHT_M) return no('All 3 points are at about the same height. One must be a BOTTOM corner, at table level.');
  if (Math.abs(edge.y) > drop / 2) return no('Two points must be on the TOP of the box, only one at the bottom.');
  const U = new THREE.Vector3(0, 1, 0).addScaledVector(edge, -edge.y / edge.lengthSq()).normalize(); // up, square to the top edge
  const height = sub(p[i1], p[low]).dot(U), slope = deg(Math.asin(Math.abs(edge.y) / edge.length()));
  p = p.map((q, i) => (i === low ? q.clone().addScaledVector(U, height) : q)); // now 3 corners of the top
  const under = [i1, i2].find(i => p[i].distanceTo(p[low]) < SAME_CORNER_M);
  if (under !== undefined) return no(`The bottom point is straight under corner ${under + 1}. Take the bottom corner at the back of the box.`);

  const k = [0, 1, 2].reduce((m, i) => { // the square corner lies opposite the longest side
    const side = j => p[(j + 1) % 3].distanceTo(p[(j + 2) % 3]); return side(i) > side(m) ? i : m;
  }, 0);
  const K = p[k], a = sub(p[(k + 1) % 3], K), b = sub(p[(k + 2) % 3], K);
  const angle = deg(a.angleTo(b));
  if (angle < MIN_ANGLE || angle > MAX_ANGLE) return no(`These 3 points do not make a square corner (${angle.toFixed(0)}°, should be near 90°).`);
  const warn = slope > WARN_SLOPE ? `top slopes ${slope.toFixed(0)}°` : '';
  const C = K.clone().addScaledVector(a, 0.5).addScaledVector(b, 0.5);
  const h = sub(head, C); h.addScaledVector(U, -h.dot(U)); // from the middle of the box to the trainee, along the top

  // the asked order (front-left, front-right, then the bottom at the back, left or right), by someone standing at that front: keep it
  const back = k === 0 ? p[2] : sub(p[2], p[1]).add(p[0]); // back-left, also if back-right was touched
  if (low === 2 && k < 2 && sub(p[1], p[0]).cross(sub(back, p[0])).y > 0 && sub(p[1], p[0]).normalize().cross(U).dot(h.clone().normalize()) > FACING_COS) {
    return { ok: true, reason: '', c: [p[0], p[1], back].map(q => q.clone()), height, slope, warn };
  }
  // any other order: the front is the side you stand outside of; left and right follow from it
  const out = e => Math.abs(h.dot(e)) / e.length() - e.length() / 2;
  const [f, w] = out(a) > out(b) ? [a, b] : [b, a];         // f: back to front, w: across
  const F = f.clone().multiplyScalar(Math.sign(h.dot(f)) || 1);
  const R = w.clone().multiplyScalar(Math.sign(w.dot(U.clone().cross(F))) || 1); // towards the trainee's right
  const at = (x, z) => C.clone().addScaledVector(R, x / 2).addScaledVector(F, z / 2);
  return { ok: true, reason: '', c: [at(-1, 1), at(1, 1), at(-1, -1)], height, slope, warn };
}
