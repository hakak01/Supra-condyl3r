// Elbow movement (owner request): bend / straighten the elbow, pronate / supinate the forearm. The humerus stays still.
// Same movement as tools/build_poses.py (axes and sources there; numbers in rig.json "motion"): ulna = F(flexion), radius and
// hand = F(flexion) * P(rotation). rotation + = pronation, 0 = mid-prone (as scanned).
// Skin: one ready-made skin per 10 deg of flexion (skin_poses.bin.gz; 130 deg = skin.glb). The nearest one is bent by the last
// few degrees, and twisted along the forearm with the radius. X-ray: the bones' boxes move (drr.js), the soft-tissue map is mixed
// from the two nearest poses. All positions here are mm in the model frame of rig.json.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const D2R = Math.PI / 180, clamp = THREE.MathUtils.clamp;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const COVER_MM = 3;             // twisted skin stays at least this far outside the ulna and radius
const SLACK = [5, 6];           // nerve of the straight elbow, mm: this far back from the joint and to the medial side, so it does not cut through the
                                // ulna (it lies further from the medial epicondyle in extension: Yildirim 2014, doi:10.1097/BPO.0000000000000129)
const PSI0 = -60, PSI1 = -200;  // nerve: the bend is spread over this arc behind the elbow (tools/prep_phase3.py)
export const START = { flex: 130, rot: 0 };

function about(axis, point, deg) { // rotation about a line
  const t = new THREE.Matrix4();
  return new THREE.Matrix4().makeTranslation(point.x, point.y, point.z).multiply(t.makeRotationAxis(axis, deg * D2R)).multiply(t.clone().makeTranslation(-point.x, -point.y, -point.z));
}

export class ElbowMotion {
  /** o.rig; o.skin, o.nerve = BufferGeometry in mm (skin at 130 deg, nerve as scanned); o.artery (artery.js); o.onMove(), o.onSettle() */
  constructor(o) {
    Object.assign(this, o);
    const m = this.m = this.rig.motion, V = a => new THREE.Vector3().fromArray(a);
    this.C = V(this.rig.flexionAxis.point); this.n = V(this.rig.flexionAxis.direction).normalize(); this.n2 = V(m.extensionAxis).normalize();
    this.pA = V(m.forearmAxis.point); this.dA = V(m.forearmAxis.direction).normalize(); this.uf = V(m.forearmDir).normalize(); this.uh = V(m.humerusDir).normalize();
    this.flex = START.flex; this.rot = START.rot;
    this.lines = Object.fromEntries(Object.entries(m.lines).map(([k, l]) => [k, l.map(p => ({ c: new THREE.Vector3(p[0], p[1], p[2]), r: p[3], q: new THREE.Vector3() }))]));
    this.skins = new Map([[START.flex, this.prepSkin(START.flex, this.skin.attributes.position.array, this.skin.index.array, this.skin.attributes.normal.array)]]);
    this.shown = START.flex; this.prepNerve(); this.update(); this.nerve.boundsTree = new MeshBVH(this.nerve);
  }
  /** all poses loaded? (until then the elbow stays in the start position) */
  get ready() { return this.skins.size > 1; }

  F(flex) { return about(flex >= this.m.scannedFlexionDeg ? this.n : this.n2, this.C, this.m.scannedFlexionDeg - flex); }
  P(rot) { return about(this.dA, this.pA, rot); }

  /** skin_poses.bin.gz, unpacked (see do_pack in tools/build_poses.py) */
  addSkins(bytes) {
    const { originMm: lo, stepMm: h, poses } = this.m.skins; let at = 0;
    const u16 = n => { const a = new Uint16Array(n); for (let i = 0; i < n; i++) a[i] = bytes[at + i] | bytes[at + n + i] << 8; at += 2 * n; return a; };
    for (const p of poses) {
      const nv = p.vertices, d = u16(3 * nv), back = u16(3 * p.triangles), pos = new Float32Array(3 * nv), idx = new Uint16Array(back.length);
      for (let k = 0; k < 3; k++) for (let i = 0, q = 0; i < nv; i++) { q = (q + d[k * nv + i]) & 65535; pos[3 * i + k] = lo[k] + q * h; }
      for (let i = 0, top = 0; i < idx.length; i++) { idx[i] = top - back[i]; if (idx[i] === top) top++; }
      this.skins.set(p.flex, this.prepSkin(p.flex, pos, idx));
    }
    this.steps = [...this.skins.keys()].sort((a, b) => a - b);
  }
  /** weights of each skin vertex: bend = 0 on the arm, 1 on the forearm; twist = 0 at the elbow, 1 from the wrist on */
  prepSkin(flex, pos, idx, nor = null) {
    const F = this.F(flex), uf = this.uf.clone().transformDirection(F), e = uf.clone().sub(this.uh).normalize(), n = pos.length / 3;
    const bend = new Float32Array(n), twist = new Float32Array(n), s = new Float32Array(n), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.fromArray(pos, 3 * i).sub(this.C); const t = v.dot(e); s[i] = v.dot(uf);
      bend[i] = smooth(-20, 20, t); twist[i] = smooth(0, 15, t) * clamp((s[i] - 22) / 118, 0, 1);
    }
    return { flex, pos: Float32Array.from(pos), idx, nor: nor && Float32Array.from(nor), bend, twist, s };
  }
  prepNerve() { // how far each nerve vertex goes with the forearm: 0 along the humerus, 1 along the forearm
    const p = this.nerve.attributes.position, up = new THREE.Vector3(0, 0, 1).projectOnPlane(this.n).normalize(), ant = new THREE.Vector3().crossVectors(this.n, up), v = new THREE.Vector3();
    this.nPos = Float32Array.from(p.array); this.nW = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).sub(this.C); let a = Math.atan2(v.dot(ant), v.dot(up)) / D2R; if (a > 30) a -= 360;
      this.nW[i] = smooth(0, 1, (a - PSI0) / (PSI1 - PSI0));
    }
  }

  /** go to a pose (clamped to the range); call settle() when the movement has stopped */
  set(flex, rot) {
    const c = (x, [a, b]) => clamp(x, a, b); flex = c(flex, this.m.flexionDeg); rot = c(rot, this.m.rotationDeg);
    if (!this.ready || (flex === this.flex && rot === this.rot)) return;
    this.flex = flex; this.rot = rot; this.dirty = true; this.update();
  }
  update() {
    this.ulna = this.F(this.flex); this.radius = this.ulna.clone().multiply(this.P(this.rot));
    if (this.ready) this.bendSkin(); this.bendNerve(); this.artery.pose(this.flex);
    this.onMove?.();
  }
  bendSkin() {
    this.skin.boundsTree = null; // stale until settle()
    const near = this.steps.reduce((a, b) => (Math.abs(b - this.flex) < Math.abs(a - this.flex) ? b : a)), S = this.skins.get(near), g = this.skin;
    if (near !== this.shown) { // another ready-made skin
      this.shown = near; g.dispose();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(S.pos.length), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(S.pos.length), 3)); g.setIndex(new THREE.BufferAttribute(S.idx.slice(), 1));
    }
    const out = g.attributes.position.array, d = near - this.flex; out.set(S.pos);
    if (d || this.rot) {
      const F0 = this.F(near), axP = this.pA.clone().applyMatrix4(F0), axD = this.dA.clone().transformDirection(F0), n = this.flex >= this.m.scannedFlexionDeg ? this.n : this.n2;
      const R0 = F0.clone().multiply(this.P(this.rot)), v = new THREE.Vector3(), a = new THREE.Vector3(), L = this.lines, u = this.uf.clone().transformDirection(F0);
      for (const p of L.ulna) p.q.copy(p.c).applyMatrix4(F0); for (const p of L.radius) p.q.copy(p.c).applyMatrix4(R0);
      for (let i = 0; i < S.bend.length; i++) {
        const tw = this.rot ? S.twist[i] : 0, b = d ? S.bend[i] : 0; if (!tw && !b) continue;
        v.fromArray(S.pos, 3 * i);
        if (tw) {
          v.sub(axP).applyAxisAngle(axD, this.rot * tw * D2R).add(axP);
          const k = clamp((S.s[i] - 30) / 12, 0, 8.999), j = Math.floor(k), f = k - j;
          if (S.s[i] < 145) for (const l of [L.ulna, L.radius]) { // never through the bones
            a.lerpVectors(l[j].q, l[j + 1].q, f); const r = l[j].r * (1 - f) + l[j + 1].r * f + COVER_MM, x = v.x - a.x, y = v.y - a.y, z = v.z - a.z;
            const w = x * u.x + y * u.y + z * u.z, h = Math.sqrt(Math.max(1e-6, x * x + y * y + z * z - w * w));
            if (h < r) { const q = r / h - 1; v.x += (x - w * u.x) * q; v.y += (y - w * u.y) * q; v.z += (z - w * u.z) * q; }
          }
        }
        if (b) v.sub(this.C).applyAxisAngle(n, d * b * D2R).add(this.C);
        v.toArray(out, 3 * i);
      }
    }
    g.attributes.position.needsUpdate = true;
    if (S.nor && !d && !this.rot) { g.attributes.normal.array.set(S.nor); g.attributes.normal.needsUpdate = true; } else g.computeVertexNormals();
    g.computeBoundingSphere(); g.computeBoundingBox();
  }
  bendNerve() {
    const p = this.nerve.attributes.position, d = this.m.scannedFlexionDeg - this.flex, n = d <= 0 ? this.n : this.n2, v = new THREE.Vector3(), out = new THREE.Vector3(), slack = Math.max(0, d) / this.m.scannedFlexionDeg;
    for (let i = 0; i < p.count; i++) {
      const w = this.nW[i], k = slack * 4 * w * (1 - w); v.fromArray(this.nPos, 3 * i).sub(this.C).applyAxisAngle(n, d * w * D2R);
      if (k) v.addScaledVector(out.copy(v).projectOnPlane(this.n).normalize(), SLACK[0] * k).addScaledVector(this.n, -SLACK[1] * k);
      p.setXYZ(i, v.x + this.C.x, v.y + this.C.y, v.z + this.C.z);
    }
    p.needsUpdate = true; this.nerve.computeVertexNormals(); this.nerve.computeBoundingSphere();
  }
  /** the movement has stopped: the skin and nerve can be touched by the wire again */
  settle() {
    if (!this.dirty) return; this.dirty = false;
    this.skin.boundsTree = new MeshBVH(this.skin); this.nerve.boundsTree = new MeshBVH(this.nerve);
    this.onSettle?.();
  }
  /** soft-tissue depth map for the X-ray at this flexion (0..255), mixed from the two nearest ones */
  soft(maps, size) {
    const k = clamp(this.flex / 10, 0, maps.length / size - 1), i = Math.min(Math.floor(k), maps.length / size - 2), f = k - i, a = i * size, out = new Uint8Array(size);
    for (let j = 0; j < size; j++) out[j] = maps[a + j] * (1 - f) + maps[a + size + j] * f + 0.5;
    return out;
  }
}
