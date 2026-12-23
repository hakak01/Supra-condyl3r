// Theatre props (owner request): a radiolucent side (arm) table under the elbow, and a C-arm machine.
// The C-arm comes in from the end of the arm table, parallel to the humerus. Its C turns about the humeral axis through the
// isocentre (the same axis as the DRR views in carm.js), so AP -> oblique -> lateral without moving the arm.
// Tube at the DRR source, image intensifier at the DRR detector. World metres, floor at y = 0.
import * as THREE from 'three';
import { SID, SOD } from './carm.js';

const mat = (c, r = 0.55) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
const WHITE = mat(0xdfe3e6), GREY = mat(0x8c959d), DARK = mat(0x2b3035), BLUE = mat(0x2f6db0), PAD = mat(0x3f5f73, 0.85);
const part = (geo, m, parent, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); parent.add(o); return o; };
const alongX = geo => geo.rotateZ(-Math.PI / 2); // cylinder axis y -> x
const alongZ = geo => geo.rotateX(Math.PI / 2);  // cylinder axis y -> z

/** floor + side table under the limb. b = Box3 of the skin in world metres (humerus along x, lateral up); distalX = keep clear of the C;
 *  under = the table is this much lower (m), so that the hand can turn above it; the upper arm then lies on a pad up to world height padTop */
export function makeRoom(b, distalX, under = 0, padTop = 0) {
  const g = new THREE.Group();
  const floor = part(new THREE.CircleGeometry(3, 48).rotateX(-Math.PI / 2), mat(0x3a4148, 1), g);
  floor.renderOrder = -1;
  const x0 = b.min.x - 0.04, x1 = Math.min(b.max.x + 0.05, distalX), z0 = b.min.z - 0.05, z1 = b.max.z + 0.05;
  const top = b.min.y - under, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, L = x1 - x0, W = z1 - z0;
  part(new THREE.BoxGeometry(L, 0.012, W), PAD, g, cx, top - 0.006, cz);               // gel pad (the skin rests on it)
  part(new THREE.BoxGeometry(L + 0.012, 0.018, W + 0.012), DARK, g, cx, top - 0.021, cz); // radiolucent carbon board
  if (under) part(new THREE.BoxGeometry(-0.03 - x0, padTop - top, 0.11), mat(0x5b7d92, 0.9), g, (x0 - 0.03) / 2, (top + padTop) / 2, 0); // pad under the upper arm
  const lx = x0 + 0.08, h = top - 0.03;                                                  // one pedestal at the proximal end
  part(new THREE.BoxGeometry(0.07, h, 0.07), GREY, g, lx, h / 2, cz);
  part(new THREE.BoxGeometry(0.12, 0.03, 0.16), GREY, g, lx, h - 0.015, cz);
  part(new THREE.BoxGeometry(0.34, 0.03, 0.46), GREY, g, lx, 0.015, cz);
  return g;
}

export class CArmModel {
  constructor() {
    this.root = new THREE.Group(); this.root.name = 'c-arm';
    // moving part, local frame: x = beam (tube -> detector), z = distal along the turning axis, origin = isocentre
    const c = this.c = new THREE.Group(); this.root.add(c);
    const det = SID - SOD, xa = -SOD - 0.10, xb = det + 0.12;         // C ends hidden inside the tube and intensifier housings
    const R = (xb - xa) / 2, cx = (xa + xb) / 2;
    const arc = new THREE.TorusGeometry(R, 0.045, 10, 56, Math.PI).rotateX(Math.PI / 2).scale(1, 1.5, 1).translate(cx, 0, 0);
    part(arc, WHITE, c);
    part(new THREE.BoxGeometry(0.18, 0.22, 0.26), WHITE, c, -SOD - 0.09);                       // X-ray tube
    part(alongX(new THREE.CylinderGeometry(0.06, 0.045, 0.06, 20)), DARK, c, -SOD + 0.03);       // collimator
    part(alongX(new THREE.CylinderGeometry(0.16, 0.16, 0.24, 40)), WHITE, c, det + 0.12);        // image intensifier
    part(alongX(new THREE.CylinderGeometry(0.145, 0.145, 0.01, 40)), DARK, c, det - 0.002);     // its input face
    part(new THREE.BoxGeometry(Math.abs(cx) + 0.16, 0.17, 0.12), BLUE, c, cx / 2, 0, R + 0.03);   // carriage at the back of the C
    const ARM = 0.4;
    part(alongZ(new THREE.CylinderGeometry(0.05, 0.05, ARM, 24)), WHITE, c, 0, 0, R + 0.06 + ARM / 2); // horizontal arm (turning axis)
    this.reach = R + 0.06 + ARM;
    // fixed stand: column to the floor + base, turned to face the table
    const s = this.stand = new THREE.Group(); this.root.add(s);
    this.column = part(new THREE.BoxGeometry(0.16, 1, 0.18), WHITE, s);
    this.head = part(new THREE.BoxGeometry(0.2, 0.2, 0.22), BLUE, s);
    part(new THREE.BoxGeometry(0.85, 0.12, 0.55), WHITE, s, 0.25, 0.09, 0);
    for (const [x, z] of [[-0.12, 0.24], [-0.12, -0.24], [0.62, 0.24], [0.62, -0.24]]) part(alongZ(new THREE.CylinderGeometry(0.04, 0.04, 0.04, 16)), DARK, s, x, 0.04, z);
    this._m = new THREE.Matrix4(); this._v = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
  }

  /** see-through and without its stand: the bones are held in the room (takeout.js), so it must not hide them */
  setGhost(on) {
    if (on === this.ghost) return; this.ghost = on; this.stand.visible = !on;
    for (const m of [WHITE, GREY, DARK, BLUE]) { m.transparent = on; m.opacity = on ? 0.18 : 1; m.depthWrite = !on; m.needsUpdate = true; }
  }

  /** place from the elbow group (elbow frame metres): iso = isocentre, g = viewGeom() of the shown angle; ghost = see setGhost */
  follow(elbow, iso, g, visible, ghost) {
    this.root.visible = visible; this.setGhost(ghost);
    if (!visible) return;
    elbow.updateWorldMatrix(true, false);
    const M = elbow.matrixWorld, [P, X, Z, Y, E] = this._v;
    P.copy(iso).applyMatrix4(M);
    X.copy(g.dir).transformDirection(M);
    Z.set(0, 0, -1).transformDirection(M).addScaledVector(X, -Z.dot(X)).normalize(); // distal (elbow +z = proximal)
    Y.crossVectors(Z, X);
    this.c.position.copy(P);
    this.c.quaternion.setFromRotationMatrix(this._m.makeBasis(X, Y, Z));
    E.copy(P).addScaledVector(Z, this.reach);                // end of the horizontal arm
    const h = Math.max(E.y, 0.2);
    this.stand.position.set(E.x, 0, E.z);
    this.stand.rotation.y = Math.atan2(-Z.z, Z.x);           // base reaches away from the table
    this.column.scale.y = h; this.column.position.y = h / 2;
    this.head.position.y = h;
  }
}
