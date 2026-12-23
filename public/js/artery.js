// Brachial artery (owner request): a tube along the centre lines of artery.json (tools/build_artery.py: sources, checks), which hold one
// line per 10 deg of flexion; in between they are mixed. Ends with the first part of the radial and ulnar arteries. mm, model frame.
import * as THREE from 'three';

const SIDES = 12;

export class Artery {
  constructor(data) {
    this.steps = data.flexionDeg; this.branches = []; const idx = []; let at = 0;
    for (const b of data.branches) {
      const n = b.lines[0].length / 3; this.branches.push({ n, at, r: b.radiusMm, lines: b.lines });
      for (let i = 0; i < n - 1; i++) for (let k = 0; k < SIDES; k++) {
        const a = at + i * SIDES + k, c = at + i * SIDES + (k + 1) % SIDES; idx.push(a, c, a + SIDES, c, c + SIDES, a + SIDES);
      }
      const end = at + n * SIDES; // closed at both ends: one more point in the middle of each
      for (let k = 0; k < SIDES; k++) { const j = (k + 1) % SIDES, z = at + (n - 1) * SIDES; idx.push(end, at + j, at + k, end + 1, z + k, z + j); }
      at = end + 2;
    }
    const g = this.geometry = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * at), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(3 * at), 3)); g.setIndex(idx);
    this.verts = g.attributes.position.array;
  }
  /** follow the elbow: flexion in degrees */
  pose(flex) {
    const S = this.steps; let j = 0; while (j < S.length - 2 && flex > S[j + 1]) j++;
    const f = THREE.MathUtils.clamp((flex - S[j]) / (S[j + 1] - S[j]), 0, 1), pos = this.geometry.attributes.position, nor = this.geometry.attributes.normal;
    const V = () => new THREE.Vector3(), t = V(), u = V(), w = V(), d = V();
    for (const b of this.branches) {
      const A = b.lines[j], B = b.lines[j + 1], p = []; for (let i = 0; i < b.n; i++) p.push(new THREE.Vector3().fromArray(A, 3 * i).lerp(d.fromArray(B, 3 * i), f));
      u.set(1, 0, 0); // ring direction, carried along the line without twist
      for (let i = 0; i < b.n; i++) {
        t.subVectors(p[Math.min(i + 1, b.n - 1)], p[Math.max(i - 1, 0)]).normalize(); u.addScaledVector(t, -u.dot(t)).normalize(); w.crossVectors(t, u);
        const r = b.r[0] + (b.r[1] - b.r[0]) * i / (b.n - 1);
        for (let k = 0; k < SIDES; k++) {
          const a = 2 * Math.PI * k / SIDES, q = b.at + i * SIDES + k; d.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a));
          nor.setXYZ(q, d.x, d.y, d.z); pos.setXYZ(q, p[i].x + r * d.x, p[i].y + r * d.y, p[i].z + r * d.z);
        }
        if (i === 0 || i === b.n - 1) { const q = b.at + b.n * SIDES + (i ? 1 : 0), s = i ? 1 : -1; pos.setXYZ(q, ...p[i].toArray()); nor.setXYZ(q, s * t.x, s * t.y, s * t.z); }
      }
    }
    pos.needsUpdate = nor.needsUpdate = true; this.geometry.computeBoundingSphere();
  }
}
