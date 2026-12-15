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

/** returns {src, det, U, V, dir} for the DRR. iso = Vector3 (m). */
export function viewGeom(a, iso, frame) {
  const r = THREE.MathUtils.degToRad(a);
  const dir = frame.post.clone().multiplyScalar(Math.cos(r)).addScaledVector(frame.lat, -Math.sin(r)); // tube -> detector
  const up = new THREE.Vector3(0, 0, 1);                          // proximal humerus at the top of the image
  const right = new THREE.Vector3().crossVectors(dir, up);        // AP: lateral on the right (left elbow)
  return {
    dir,
    src: iso.clone().addScaledVector(dir, -SOD),
    det: iso.clone().addScaledVector(dir, SID - SOD),
    U: right.multiplyScalar(DET_R),
    V: up.multiplyScalar(DET_R),
  };
}

export function viewLabel(a) {
  if (a === 90) return 'LATERAL';
  if (a === 0) return 'AP';
  return `OBL ${a > 0 ? '+' : ''}${a}° (tube ${a > 0 ? 'lat' : 'med'})`;
}
