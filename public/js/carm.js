// C-arm view geometry in the ELBOW frame (rig.json axes, metres): +x lateral, +y posterior, +z proximal (humerus).
// Views are lined up with the anatomy: 'lat' = flexion (transepicondylar) axis made perpendicular to the humeral axis (z),
// so the true lateral shows the capitellum as a circle. Angle a (degrees) rotates the beam about the humeral axis:
//   a = 0   AP (Jones-type view through the hyperflexed elbow): tube anterior, detector posterior
//   a = +45 oblique with the tube swung towards LATERAL, a = -45 towards MEDIAL
//   a = 90  LATERAL: tube on the lateral side
import * as THREE from 'three';

export const SID = 1.0;     // source-to-image distance (m)
export const SOD = 0.62;    // source-to-isocentre distance (m)
export const DET_R = 0.115; // 9-inch image intensifier radius (m) -> ~14 cm field at the elbow

/** anatomical frame from rig.json flexion axis: {lat, post} unit vectors perpendicular to +z */
export function viewFrame(flexionAxisDir) {
  const lat = new THREE.Vector3(flexionAxisDir[0], flexionAxisDir[1], 0).normalize();
  const post = new THREE.Vector3(0, 0, 1).cross(lat);
  return { lat, post };
}

/** returns {src, det, U, V, dir} for the DRR. iso = Vector3 (m). mirror = right elbow: the left model seen mirrored, so the
 *  image is flipped left-right (lateral on the left on AP). */
export function viewGeom(a, iso, frame, mirror = false) {
  const r = THREE.MathUtils.degToRad(a);
  const dir = frame.post.clone().multiplyScalar(Math.cos(r)).addScaledVector(frame.lat, -Math.sin(r)); // tube -> detector
  const up = new THREE.Vector3(0, 0, 1);                          // proximal humerus at the top of the image
  const right = new THREE.Vector3().crossVectors(dir, up);        // AP: lateral on the right (left elbow)
  return {
    dir,
    src: iso.clone().addScaledVector(dir, -SOD),
    det: iso.clone().addScaledVector(dir, SID - SOD),
    U: right.multiplyScalar(mirror ? -DET_R : DET_R),
    V: up.multiplyScalar(DET_R),
  };
}

export function viewLabel(a) {
  if (a === 90) return 'LATERAL';
  if (a === 0) return 'AP';
  return `OBL ${a > 0 ? '+' : ''}${a}° (tube ${a > 0 ? 'lat' : 'med'})`;
}

/** Room directions for poseElbow. X = to the right, up = out of the table or box top (you stand at the front).
 *  Lateral position: lateral side up, posterior away from you, a left elbow has its proximal end on the left.
 *  AP position (ap): front of the elbow to the ceiling, lateral side towards you, a left elbow has its proximal end on the right.
 *  A right elbow is the mirror image. flip = turned half round. H = humerus line, for the tilt nudge. */
export function poseAxes(ap, right, X, up, flip = false) {
  const H = X.clone().multiplyScalar(ap !== flip ? 1 : -1), side = new THREE.Vector3().crossVectors(H, up);
  return { H, U: ap ? side : up.clone(), P: ap ? up.clone().negate() : side, L: right ? H.clone().negate() : H };
}

/** Turn / mirror the elbow group so that lateral (LA) points along room U, posterior (PO) along P and proximal (SH) along L, with the
 *  isocentre at `at` (m). A right elbow is the LEFT model mirrored: L then points the other way and the group gets scale x = -1.
 *  All wire logic works in the model frame, so it needs no change. extra = small room turn put on top (fit nudges). */
export function poseElbow(elbow, { LA, PO, SH }, iso, { U, P, L }, at, extra = null) {
  const A = new THREE.Matrix4().makeBasis(U, P, L).multiply(new THREE.Matrix4().makeBasis(LA, PO, SH).transpose());
  const m = A.determinant() < 0 ? -1 : 1;
  elbow.scale.set(m, 1, 1);
  elbow.quaternion.setFromRotationMatrix(A.scale(elbow.scale));
  if (extra) elbow.quaternion.premultiply(extra);
  elbow.position.copy(at).sub(iso.clone().multiply(elbow.scale).applyQuaternion(elbow.quaternion));
  elbow.updateMatrixWorld(true);
}
