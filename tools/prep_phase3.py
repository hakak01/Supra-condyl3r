"""Phase 3 offline prep (run after prep_mesh.py):  python3 tools/prep_phase3.py
1. Bend the ulnar nerve from the scanned flexion to the skin pose (130 deg) -> public/models/elbow/ulnar_nerve_130.glb
   The nerve wraps round the BACK of the elbow axis. Each vertex is rotated about rig.flexionAxis by
   w * forearmRotationToSkinPoseDeg, where w goes 0 -> 1 with the vertex's angle round the axis (unwrapped through
   posterior): 0 along the humerus, 1 along the forearm, blended behind the medial epicondyle (the nerve stretches there).
2. Fracture section for the score (column test): medial and lateral ends of the bone where the fracture plane cuts it,
   measured along the AP-image horizontal axis (flexion axis made perpendicular to +z, as in public/js/carm.js).
   -> public/models/elbow/scoring.json
Units: mm, model frame of rig.json."""
import json, os
import numpy as np, trimesh

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, 'public', 'models', 'elbow')
PSI_START, PSI_END = -60.0, -200.0   # deg round the axis (0 = proximal, negative = through posterior): blend zone


def load(n): return trimesh.load(os.path.join(D, n + '.glb'), force='mesh')


def rot(P, c, a, deg):
    return trimesh.transform_points(P, trimesh.transformations.rotation_matrix(np.radians(deg), a, c))


def main():
    rig = json.load(open(os.path.join(D, 'rig.json')))
    c = np.array(rig['flexionAxis']['point']); a = np.array(rig['flexionAxis']['direction']); a /= np.linalg.norm(a)
    deg = rig['forearmRotationToSkinPoseDeg']
    up = np.array([0, 0, 1.0]); up -= a * (up @ a); up /= np.linalg.norm(up); ant = np.cross(a, up)

    # ---- 1. bend the nerve ----
    nv = load('ulnar_nerve'); v = nv.vertices.copy()
    r = v - c; r -= np.outer(r @ a, a)
    ang = np.degrees(np.arctan2(r @ ant, r @ up))
    psi = np.where(ang > 30, ang - 360, ang)                     # unwrap through posterior (forearm part becomes < -180)
    w = np.clip((psi - PSI_START) / (PSI_END - PSI_START), 0, 1)
    w = w * w * (3 - 2 * w)                                     # smooth start and end of the bend
    out = v.copy()
    for k in np.unique(np.round(w, 3)):                         # rotate groups with the same weight
        s = np.round(w, 3) == k
        if k > 0: out[s] = rot(v[s], c, a, k * deg)
    bent = trimesh.Trimesh(out, nv.faces, process=False)
    bent.export(os.path.join(D, 'ulnar_nerve_130.glb'))
    L0 = nerve_length(v, psi); L1 = nerve_length(out, psi)
    print(f'nerve: {len(v)} vertices, {int((w == 0).sum())} fixed, {int((w == 1).sum())} fully rotated {deg} deg, '
          f'{int(((w > 0) & (w < 1)).sum())} blended; centre-line length {L0:.0f} -> {L1:.0f} mm (stretch {L1 - L0:.1f} mm)')

    # checks against the bones at 130 deg and the skin
    T = trimesh.transformations.rotation_matrix(np.radians(deg), a, c)
    bones = {n: load(n) for n in ['humerus_proximal', 'humerus_distal', 'ulna', 'radius']}
    for n in rig['forearmParts']: bones[n].apply_transform(T)
    for n, m in bones.items():
        inside = m.contains(out).sum()
        print(f'check: nerve vertices inside {n}: {inside}')
    sk = load('skin'); outside = (~sk.contains(out)).sum()
    print(f'check: nerve vertices outside skin.glb: {outside} (skin.glb covers only the elbow region)')
    me = np.array(rig['skinThinPoints']['medialEpicondyle'])
    _, dist, _ = trimesh.proximity.closest_point(bent, [me])
    print(f'check: nerve surface to medial-epicondyle skin point: {dist[0]:.1f} mm')

    # ---- 2. fracture section along the AP-image horizontal axis ----
    fp = rig['fracturePlane']; P0 = np.array(fp['point']); n = np.array(fp['normal'])
    lat = np.array([a[0], a[1], 0.0]); lat /= np.linalg.norm(lat)
    both = trimesh.util.concatenate([bones['humerus_proximal'], bones['humerus_distal']])
    sec = both.section(n, P0)
    s = (sec.vertices - P0) @ lat
    res = dict(
        _note='made by tools/prep_phase3.py; mm, model frame of rig.json',
        nerveFile='ulnar_nerve_130.glb',
        fractureSection=dict(axis=lat.round(4).tolist(), axisIs='AP-image horizontal (+ = lateral), from fracturePlane.point',
                             medialMm=round(float(s.min()), 1), lateralMm=round(float(s.max()), 1),
                             widthMm=round(float(s.max() - s.min()), 1)),
    )
    json.dump(res, open(os.path.join(D, 'scoring.json'), 'w'), indent=1)
    print(f'fracture section along AP horizontal: medial {s.min():.1f}, lateral {s.max():.1f} mm '
          f'(width {s.max() - s.min():.1f}; rig.fractureWidthMm {rig["fractureWidthMm"]}) -> scoring.json')


def nerve_length(v, psi):
    """approximate centre-line length: mean point of 3-deg bins of psi plus 5-mm z bins along the shaft"""
    pts = []
    for z0 in np.arange(v[:, 2].max(), 95, -5):                 # humeral part, by height
        s = (v[:, 2] <= z0) & (v[:, 2] > z0 - 5) & (psi > -50)
        if s.sum() > 3: pts.append(v[s].mean(0))
    for p0 in np.arange(-50, psi.min() - 3, -3):                # round the elbow, by angle
        s = (psi <= p0) & (psi > p0 - 3)
        if s.sum() > 3: pts.append(v[s].mean(0))
    pts = np.array(pts)
    return float(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum())


if __name__ == '__main__':
    main()
