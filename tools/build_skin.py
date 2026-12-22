"""Skin that looks like a child's arm and forearm (owner request: the 10 mm bone shell did not look like an arm).

skin = old bone shell (prep_mesh step 8: 10 mm, 6 mm over the epicondyles and olecranon; thinned to 4 mm on the forearm)
     + child arm: round, ~52 mm across (as the X-ray soft tissue, but no waist just above the elbow)
     + child forearm: oval, widest below the elbow, tapering to the wrist, ulnar border subcutaneous (see main())
     + child hand at the wrist (owner request): relaxed, fingers in a soft cascade, thumb resting (see hand_sdf)
     + arm to the shoulder (owner request): fuller in the upper third, rounded cap over the humeral head (no trunk)
     slits < 6 mm closed (soft elbow crease), outline smoothed 4 mm.
Sizes for a ~6 year old: forearm 17-18 cm, hand (wrist crease - middle finger tip) ~13.5 cm, wrist ~13 cm round
(Nemes et al. 2025, J Clin Med, doi:10.3390/jcm14217462), radius ~14.5 cm (Wu et al. 2022, Front Pediatr,
doi:10.3389/fped.2022.737823). The scanned radius and ulna end mid-forearm: extend_bones() continues them straight
to the wrist (same as the X-ray volume does), so ghost mode shows bones down to the wrist. The hand has no bones.
extend_humerus() continues the humerus to a simple child proximal humerus (length ~195 mm: Pritchett 1988).
The X-ray volume keeps its own soft tissue (older round forearm, arm waist): a few mm different, not visible on the images.
130 deg flexion pose, <= 30k triangles -> public/models/elbow/skin.glb (mm, model frame of rig.json).
Run after prep_mesh.py finish (which writes the old shell):  python3 tools/build_skin.py
"""
import os, sys, json, numpy as np, trimesh
from scipy import ndimage
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep_mesh as pm, build_volume as bv

PITCH = 1.0        # mm (voxels for the skin only; the X-ray volume keeps 0.5 mm)
bv.PITCH = PITCH   # build_volume's Grid/cylinder read this

S_WRIST = 150.0    # wrist crease, mm from the capitellum along the forearm (radial head s~10 + radius 145 mm)
EXT_TO = {'radius': 150.0, 'ulna': 147.0}   # visible bones continued straight to these levels (mm, as S_WRIST)
# humerus (owner: arm not normal length): ~195 mm long at ~6 years (18% of standing height at 7, Pritchett 1988,
# J Bone Joint Surg Am 70:520; radius 145 mm / 0.75). Levels = mm above the capitellum centre along the shaft.
HEAD_TOP = 195.0 - 8.4      # trochlea bottom is 8.4 mm below the capitellum centre
SHAFT_TO = 122.0            # scanned shaft section continued straight to here, then metaphysis, head, tuberosities
SKIN_TOP = HEAD_TOP + 14.0  # acromion, deltoid and skin over the head

def smooth_section(poly, step=0.5, win=2.5):
    """outline of a cut bone, resampled every 0.5 mm and averaged over 2.5 mm (a jagged outline made the straight
    extension look striped)"""
    from shapely.geometry import Polygon
    r = np.array(poly.exterior.coords); seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(r, axis=0), axis=1))]
    sp = np.arange(0, seg[-1], step); q = np.c_[np.interp(sp, seg, r[:, 0]), np.interp(sp, seg, r[:, 1])]
    k = int(win / step) | 1; h = k // 2
    q = np.stack([np.convolve(np.r_[c[-h:], c, c[:h]], np.ones(k) / k, 'valid') for c in q.T], 1)
    return Polygon(q)

def forearm_axis(fore, C):
    """centre point, unit axis and capitellum level of the forearm (as build_volume.py)"""
    ax = {n: bv.shaft(fore[n].vertices, C, np.linalg.norm(fore[n].vertices - C, axis=1) > 35) for n in fore}
    cf = (ax['ulna'][0] + ax['radius'][0]) / 2; uf = ax['ulna'][1] + ax['radius'][1]; uf /= np.linalg.norm(uf)
    return cf, uf, (C - cf) @ uf

def extend_bones(rig, C, Rf):
    """radius.glb / ulna.glb: continue the cut shaft straight to the wrist (its own section 4 mm before the end).
    Skipped if already long enough, so running this script again changes nothing."""
    fore = {n: bv.load(n).apply_transform(Rf) for n in ('ulna', 'radius')}
    cf, uf, tf = forearm_axis(fore, C)
    for n, s_to in EXT_TO.items():
        m = fore[n]; s_end = ((m.vertices - cf) @ uf - tf).max()
        if s_end >= s_to - 1: continue
        s_cut = s_end - 4.0; o = cf + uf * (tf + s_cut)
        keep = m.slice_plane(o, -uf, cap=True)
        p2, T = m.section(plane_origin=o, plane_normal=uf).to_2D(normal=uf)
        poly = smooth_section(max(p2.polygons_full, key=lambda q: q.area))
        h = s_to - s_cut + 1.0
        prism = trimesh.creation.extrude_polygon(poly, h)
        prism.apply_translation([0, 0, -1.0 if T[:3, 2] @ uf > 0 else 1.0 - h])   # 1 mm overlap, pointing distal
        prism.apply_transform(T)
        out = trimesh.boolean.union([keep, prism], engine='manifold')
        out.apply_transform(np.linalg.inv(Rf)); out.export(os.path.join(bv.MODELS, n + '.glb'))
        pm.log(f'extend_bones: {n} {s_end:.0f} -> {s_to:.0f} mm from the capitellum, {len(out.faces)} triangles, '
               f'watertight {out.is_watertight}')

def clip_below(m, o, u):
    """the part of a closed mesh below the plane (point o, normal u), closed (slice_plane left a hole here)"""
    e = np.cross(u, [1.0, 0, 0] if abs(u[0]) < 0.9 else [0, 1.0, 0]); e /= np.linalg.norm(e)
    box = trimesh.creation.box([400, 400, 400]); Tb = np.eye(4); Tb[:3, :3] = np.c_[e, np.cross(u, e), u]
    Tb[:3, 3] = o - u * 200; box.apply_transform(Tb)
    return trimesh.boolean.intersection([m, box], engine='manifold')

def extend_humerus(C):
    """humerus_proximal.glb: continue the cut shaft straight to SHAFT_TO, then a simple child proximal humerus
    (metaphysis widening to ~26 mm, head r 14 mm facing medial and a little back, greater and lesser tuberosity).
    Skipped if already long, so running this script again changes nothing. Fracture region untouched."""
    import pymeshlab
    from skimage import measure
    from matplotlib.path import Path
    m = bv.load('humerus_proximal'); v = m.vertices
    ch, uh = bv.humerus_axis(v, C); tC = (C - ch) @ uh
    h_end = ((v - ch) @ uh - tC).max()
    if h_end > 150: return
    lat = np.array([1.0, 0, 0]); lat -= uh * (lat @ uh); lat /= np.linalg.norm(lat); post = np.cross(uh, lat)
    h_cut = h_end - 4.0; o = ch + uh * (tC + h_cut)
    keep = clip_below(m, o, uh)
    p2, T = m.section(plane_origin=o, plane_normal=uh).to_2D(normal=uh)
    poly = smooth_section(max(p2.polygons_full, key=lambda q: q.area))
    hgt = SHAFT_TO - h_cut + 1.0
    prism = trimesh.creation.extrude_polygon(poly, hgt)
    prism.apply_translation([0, 0, -1.0 if T[:3, 2] @ uh > 0 else 1.0 - hgt]); prism.apply_transform(T)
    # 2-D signed distance to the shaft section (x lateral, y posterior), 0.2 mm
    ring = trimesh.transform_points(np.c_[np.array(poly.exterior.coords), np.zeros(len(poly.exterior.coords))], T) - o
    g2 = np.arange(-30, 30.01, 0.2); X2, Y2 = np.meshgrid(g2, g2, indexing='ij')
    ins = Path(np.c_[ring @ lat, ring @ post]).contains_points(np.c_[X2.ravel(), Y2.ravel()]).reshape(X2.shape)
    sd2 = (ndimage.distance_transform_edt(~ins) - ndimage.distance_transform_edt(ins)) * 0.2
    # 3-D field on a 0.5 mm grid: x, y, h
    gx = np.arange(-27, 27.01, 0.5); gh = np.arange(SHAFT_TO - 8, HEAD_TOP + 6, 0.5)
    X, Y, H = np.meshgrid(gx, gx, gh, indexing='ij')
    shaft = np.maximum(ndimage.map_coordinates(sd2, [(X + 30) / 0.2, (Y + 30) / 0.2], order=1, mode='nearest')
                       + 0.3 - 0.6 * np.clip((H - SHAFT_TO + 6) / 6, 0, 1), H - 135)
    # (0.3 mm inside the straight part where this starts, 0.3 mm outside where that ends: they cross, no ledge)
    k = bv.smooth(128, 166, H)
    meta = np.maximum(np.hypot(X + 1.5 * k, Y - 1.0 * k) - (5.5 + 7.5 * bv.smooth(118, 168, H)), H - 168)
    Q = np.stack([X, Y, H], -1).reshape(-1, 3)
    head = (np.linalg.norm(Q - [-5.0, 2.5, HEAD_TOP - 14], axis=1) - 14.0).reshape(X.shape)   # faces medial, a little back
    gt = sd_ellipsoid(Q, np.array([8.5, -0.5, HEAD_TOP - 16.5]), np.array([6.0, 8.5, 9.0])).reshape(X.shape)  # greater tub.
    lt = sd_ellipsoid(Q, np.array([2.0, -9.5, HEAD_TOP - 23.5]), np.array([5.0, 4.5, 6.5])).reshape(X.shape)  # lesser (ant.)
    f = smin(smin(smin(smin(shaft, meta, 4.0), head, 5.0), gt, 4.0), lt, 3.0)
    vv, ff, _, _ = measure.marching_cubes(f, 0.0, spacing=(0.5,) * 3)
    vv = vv + [gx[0], gx[0], gh[0]]
    vv = ch + uh * (tC + vv[:, 2:]) + lat * vv[:, :1] + post * vv[:, 1:2]
    ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(vv, ff))
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=2900, preservetopology=True, qualitythr=0.5)
    top = trimesh.Trimesh(ms.current_mesh().vertex_matrix(), ms.current_mesh().face_matrix()); trimesh.repair.fix_normals(top)
    top = top.slice_plane(ch + uh * (tC + SHAFT_TO - 6), uh, cap=True)
    out = trimesh.boolean.union([keep, prism, top], engine='manifold')
    out.export(os.path.join(bv.MODELS, 'humerus_proximal.glb'))
    pm.log(f'extend_humerus: {h_end:.0f} -> {((out.vertices - ch) @ uh - tC).max():.0f} mm above the capitellum, '
           f'{len(out.faces)} triangles, watertight {out.is_watertight}')

def sd_round_cone(p, a, b, r1, r2):
    """signed distance (mm) to a cone with rounded ends: sphere r1 at a, sphere r2 at b (Inigo Quilez)"""
    ba = b - a; l2 = ba @ ba; rr = r1 - r2; a2 = l2 - rr * rr; il2 = 1.0 / l2
    pa = p - a; y = pa @ ba; z = y - l2
    xv = pa * l2 - y[:, None] * ba; x2 = (xv * xv).sum(1); y2 = y * y * l2; z2 = z * z * l2
    k = np.sign(rr) * rr * rr * x2
    return np.where(np.sign(z) * a2 * z2 > k, np.sqrt(x2 + z2) * il2 - r2,
                    np.where(np.sign(y) * a2 * y2 < k, np.sqrt(x2 + y2) * il2 - r1,
                             (np.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1))

def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k; return np.minimum(a, b) - h * h * k / 4

def sd_ellipsoid(p, c, rad):
    q = (p - c) / rad; k0 = np.linalg.norm(q, axis=1); k1 = np.linalg.norm(q / rad, axis=1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)

# fingers: MCP joint centre (u, r, d; finger bases sit volar to the palm's mid-plane, as the palmar pad), spread (deg, + = towards the thumb; fingers converge a little), flexion MCP/PIP/DIP (deg),
# phalanx lengths P1/P2/P3 incl. pulp (mm), soft-tissue radius at MCP/PIP/DIP/tip (mm). Child ~6 y, hand ~135 mm.
FINGERS = [((60, 20.5, -3), -7, (22, 30, 12), (29, 17, 17), (6.6, 6.0, 5.2, 4.6)),     # index
           ((62, 6.5, -2.5), -1, (26, 38, 15), (32, 19, 18), (6.8, 6.2, 5.4, 4.8)),     # middle
           ((59, -7, -3), 5, (30, 44, 17), (30, 18, 17), (6.4, 5.8, 5.0, 4.5)),        # ring
           ((52, -19.5, -4.5), 11, (34, 50, 20), (24, 14, 15), (5.7, 5.1, 4.5, 4.1))]    # little

def hand_sdf(P):
    """relaxed child hand, local frame P = (u distal from the wrist crease, r towards the thumb, d dorsal), mm"""
    u, r, d = P[:, 0], P[:, 1], P[:, 2]
    # palm: rounded slab from the wrist (48 x 33 mm, as the end of the forearm) to the knuckles (57 x 20 mm);
    # knuckle line slopes down to the little finger
    w = 24 + 4.5 * bv.smooth(0, 45, u); t = 16.5 - 6.5 * bv.smooth(0, 50, u); dc = -1.5 - 1.5 * bv.smooth(20, 55, u)
    umax = np.interp(r, [-20, -7, 6.5, 20.5], [50, 57, 60, 58]) - 3; u0 = -12.0; rho = 8.0
    q = np.stack([np.abs(u - (umax + u0) / 2) - ((umax - u0) / 2 - rho), np.abs(r - 0.5) - (w - rho), np.abs(d - dc) - (t - rho)], 1)
    palm = np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - rho
    palm = smin(palm, sd_ellipsoid(P, np.array([22, 14, -9.0]), np.array([19, 10, 8.0])), 6)    # thenar eminence
    palm = smin(palm, sd_ellipsoid(P, np.array([27, -15, -8.0]), np.array([20, 7.5, 7.0])), 6)  # hypothenar eminence
    out = palm
    for (j0, spread, flex, L, R) in FINGERS:
        sp = np.radians(spread); th = 0.0; a = np.array(j0, float); fing = None
        for i in range(3):
            th += np.radians(flex[i])
            v = np.array([np.cos(th) * np.cos(sp), np.cos(th) * np.sin(sp), -np.sin(th)])   # flexion = towards the palm (-d)
            b = a + v * (L[i] - (R[3] if i == 2 else 0))
            seg = sd_round_cone(P, a, b, R[i], R[i + 1]); fing = seg if fing is None else smin(fing, seg, 1.5); a = b
        out = smin(out, fing, 7)                                  # soft knuckles and finger webs
    # thumb at rest beside the index finger: CMC at the radial-volar base, metacarpal 20 deg radial and 15 deg palmar
    # abduction; MCP and IP flexed 15 deg across the palm; tip reaches the middle of the index proximal phalanx
    a = np.array([12, 17, -6.0]); v = np.array([np.cos(np.radians(20)), np.sin(np.radians(20)), 0])
    v = np.cos(np.radians(15)) * v + np.sin(np.radians(15)) * np.array([0, 0, -1.0])
    fdir = np.array([0, -1.0, 0.3]); fdir -= v * (fdir @ v); fdir /= np.linalg.norm(fdir)
    thumb = None
    for L, r1, r2, fl in [(30, 9.0, 7.0, 0), (20, 7.0, 6.3, 15), (18 - 5.4, 6.3, 5.4, 15)]:
        th = np.radians(fl); v = np.cos(th) * v + np.sin(th) * fdir; fdir -= v * (fdir @ v); fdir /= np.linalg.norm(fdir)
        b = a + v * L; seg = sd_round_cone(P, a, b, r1, r2); thumb = seg if thumb is None else smin(thumb, seg, 1.5); a = b
    return smin(out, thumb, 6)

def bv_ball(r):
    k = int(np.ceil(r)); z, y, x = np.mgrid[-k:k + 1, -k:k + 1, -k:k + 1]; return x * x + y * y + z * z <= r * r

def main(pose=None):
    """pose = None: the 130 deg skin -> skin.glb. pose = 4x4 matrix (scanned pose -> another flexion, tools/build_poses.py): returns that skin only"""
    import pymeshlab
    from skimage import measure
    rig = json.load(open(os.path.join(bv.MODELS, 'rig.json')))
    fa = rig['flexionAxis']; C = np.array(rig['capitellum']['centre'])
    R130 = Rf = trimesh.transformations.rotation_matrix(np.radians(rig['forearmRotationToSkinPoseDeg']), fa['direction'], fa['point'])
    if pose is None:
        extend_bones(rig, C, Rf)
        extend_humerus(C)
    else: Rf = pose
    M = {n: bv.load(n) for n in ['humerus_proximal', 'humerus_distal', 'ulna', 'radius']}   # forearm in the scanned pose
    olec = trimesh.transform_points([rig['skinThinPoints']['olecranonAt130']], np.linalg.inv(Rf))[0]
    ch, uh = bv.humerus_axis(M['humerus_proximal'].vertices, C); tC = (C - ch) @ uh
    Ms = dict(M, humerus_proximal=clip_below(M['humerus_proximal'], ch + uh * (tC + 83.2), uh))   # scanned length:
    shell, _ = pm.step8(Ms, None, Rf, olec=olec)                  # the old skin (bone shell), 130 deg pose, as before
    fore = {n: M[n].copy().apply_transform(Rf) for n in ('ulna', 'radius')}

    # arm and forearm axes, exactly as build_volume.py
    hp = M['humerus_proximal'].vertices
    cf, uf, tf = forearm_axis(fore, C)
    tC = (C - ch) @ uh
    arm_end = tC + SKIN_TOP + 1.0
    ant = uh - (uh @ uf) * uf; ant /= np.linalg.norm(ant)          # towards the arm = radial side here (mid-prone)
    if pose is not None:                                            # the radial side at 130 deg, carried along with the forearm
        B = (Rf @ np.linalg.inv(R130))[:3, :3]; u0 = B.T @ uf; ant = uh - (uh @ u0) * u0; ant = B @ ant / np.linalg.norm(ant)
    lat = np.cross(ant, uf)                                         # anatomical lateral = dorsal side here

    # straighter elbow (other poses only): arm and forearm run into each other at full width, no waist at the joint
    full = 0.0 if pose is None else 1 - bv.smooth(50, 100, np.degrees(np.arccos(np.clip(-uh @ uf, -1, 1))))

    # hand frame at the wrist crease: u distal (wrist 10 deg extended), r towards the thumb (radial), d dorsal
    ext = np.radians(10); hu = np.cos(ext) * uf + np.sin(ext) * lat; hd = -np.sin(ext) * uf + np.cos(ext) * lat; hr = ant
    allv = np.vstack([hp, M['humerus_distal'].vertices] + [fore[n].vertices for n in fore])
    corners = np.array([[u_, r_, d_] for u_ in (-15, 145) for r_ in (-32, 55) for d_ in (-45, 25)], float)
    def hand_world(Wc, L): return Wc + L[:, :1] * hu + L[:, 1:2] * hr + L[:, 2:] * hd
    W_guess = cf + uf * (tf + S_WRIST)
    allv = np.vstack([allv, hand_world(W_guess, corners)])
    g = bv.Grid(allv.min(0) - 34, allv.max(0) + 34); pm.log(f"skin grid {g.n}")
    def to_grid(mesh):                                            # filled voxel mask of a closed mesh
        vx = mesh.voxelized(PITCH); F = ndimage.binary_fill_holes(vx.matrix)
        idx = np.argwhere(F) + np.round((vx.transform[:3, 3] - g.o) / PITCH - 0.5).astype(int)   # x,y,z voxel index
        idx = idx[np.all((idx >= 0) & (idx < g.n), axis=1)]
        m = np.zeros(g.n[::-1], bool); m[idx[:, 2], idx[:, 1], idx[:, 0]] = True; return m
    soft = to_grid(shell)
    bones = np.zeros_like(soft)
    for b in [M['humerus_proximal'], M['humerus_distal'], fore['ulna'], fore['radius']]: bones |= to_grid(b)
    dbone = ndimage.distance_transform_edt(~bones) * PITCH          # mm to the nearest bone

    P, shp = g.pts([0, 0, 0], g.n)
    def rad(c, u): d = P - c; t = d @ u; return t, np.linalg.norm(d - t[:, None] * u, axis=1)
    ta, ra = rad(ch, uh); tfa, rfa = rad(cf, uf)
    if pose is not None:                                            # near-straight elbow: compare the two half-lines from the joint, not whole lines
        rfa, ra = np.hypot(rfa, np.minimum(tfa - tf, 0)), np.hypot(ra, np.minimum(ta - tC, 0))
    fside = (rfa < ra).reshape(shp)                                 # voxel nearer the forearm axis than the arm axis
    sf = (tfa - tf).reshape(shp)                                    # mm from the capitellum along the forearm

    # arm (owner: arm not normal length -> runs to the shoulder). Near the elbow as before: round, keeps its size
    # down to the epicondyles (no waist above the elbow: that showed as a ridge). Mid-arm: oval, a little deeper
    # front-to-back (biceps, triceps), ~167 mm round (MUAC ~16-17 cm at 6 y). Upper third fuller and bulging
    # laterally (deltoid, ~59 mm front-to-back, ~182 mm round). Rounded over the humeral head (no trunk).
    lat_h = np.array([1.0, 0, 0]) - uh * uh[0]; lat_h /= np.linalg.norm(lat_h); post_h = np.cross(uh, lat_h)
    hh = ta - tC; xh = (P - ch) @ lat_h; yh = (P - ch) @ post_h
    H_CAP = SKIN_TOP - 30.0                                         # the cap is half an ellipsoid, 30 mm high
    def arm_sec(h):                                                 # centre (x lateral, y posterior), half widths
        D = bv.smooth(95, 160, h); Bc = bv.smooth(45, 70, h) * (1 - bv.smooth(100, 125, h)); s_ = bv.smooth(50, 70, h)
        R0 = 21.5 + 5 * bv.smooth(10, 50, h) + 2.5 * full * (1 - bv.smooth(10, 50, h))
        return 2.0 * D, -0.8 * Bc, R0 - 0.8 * s_ + 2.5 * D, R0 + 0.2 * s_ + 0.8 * Bc + 3.0 * D
    ox, oy, ax_, ay_ = arm_sec(np.minimum(hh, H_CAP))
    zc = np.maximum(hh - H_CAP, 0) / 30.0
    soft |= ((hh >= 10 - 25 * full) & (((xh - ox) / ax_)**2 + ((yh - oy) / ay_)**2 + zc**2 <= 1)).reshape(shp)
    del hh, xh, yh, ox, oy, ax_, ay_, zc

    # forearm (owner: compare with a normal child's forearm). Forearm is in mid-prone: radius towards the arm,
    # ulna away from it. Oval section: breadth (radius-ulna) > depth (volar-dorsal), flatter towards the wrist.
    # Widest just below the elbow (muscle bellies), tapering to the wrist (child wrist ~12.5-13 cm round).
    # Posterior border of the ulna is subcutaneous: skin + fat ~4 mm there. Volar (flexor) side a little fuller.
    S = np.arange(0, 201.0)
    def profile(verts, fn, lo, hi):                                 # per-mm profile along the forearm, held outside [lo, hi]
        sv = (verts - cf) @ uf - tf; ss = np.arange(lo, hi + 1.0)
        val = np.array([fn(verts[np.abs(sv - s) < 1.5] - cf) for s in ss])
        return np.interp(S, ss, np.convolve(np.pad(val, 2, mode='edge'), np.ones(5) / 5, 'valid'))
    ul, bv2 = fore['ulna'].vertices, np.vstack([fore['ulna'].vertices, fore['radius'].vertices])
    ulna_edge = profile(ul, lambda d: (d @ ant).min(), 20, 72)      # subcutaneous border of the ulna
    mid_x = profile(bv2, lambda d: ((d @ lat).min() + (d @ lat).max()) / 2, 20, 92)
    ramp = 0.64 + 0.36 * bv.smooth(22, 50, S)                       # grows out of the elbow (as before)
    ramp += 0.32 * full * (1 - bv.smooth(22, 50, S))
    circ = 152 * ramp - 22 * bv.smooth(60, 150, S)                  # mm round: 152 max -> ~130 at the wrist
    ratio = 1.08 + 0.32 * bv.smooth(45, 150, S)                     # breadth / depth
    per1 = np.pi * (3 * (1 + 1 / ratio) - np.sqrt((3 + 1 / ratio) * (1 + 3 / ratio)))   # ellipse perimeter, a = 1
    A = circ / per1; B = A / ratio                                  # half breadth (radius-ulna), half depth
    cy = ulna_edge - 4.0 + A                                        # ulnar border 4 mm under the skin
    cx = mid_x - 2.0                                                # flexor side fuller
    d = P - cf; x, y = (d @ lat).reshape(shp), (d @ ant).reshape(shp)
    e = lambda v: np.interp(sf, S, v)
    soft &= ~(fside & (sf > 25) & (dbone > 10 - 6 * bv.smooth(25, 45, sf)))   # thin the 10 mm shell to 4 mm on the forearm
    soft |= fside & (sf >= 22 - 30 * full) & (sf <= S_WRIST + 12) & (((x - e(cx)) / e(B))**2 + ((y - e(cy)) / e(A))**2 <= 1)
    del x, y, d, dbone

    # flat end of the arm (voxels nearer the arm axis); the forearm runs into the hand
    soft &= ~((ra < rfa) & (ta > arm_end)).reshape(shp)
    del P, ta, ra, tfa, rfa
    soft = ndimage.binary_closing(soft, structure=bv_ball(3.0 / PITCH))   # fill slits < ~6 mm (elbow crease, dips)
    f = ndimage.gaussian_filter(soft.astype(np.float32), 4.0 / PITCH)                       # as build_volume (4 mm)
    # hand: signed distance -> same field scale as the smoothed mask (0.42 at the surface, ~0.1 per mm), smooth union
    W0 = cf + uf * (tf + S_WRIST) + lat * np.interp(S_WRIST, S, cx) + ant * np.interp(S_WRIST, S, cy)
    lo, hi = g.sub(hand_world(W0, corners).min(0), hand_world(W0, corners).max(0))
    Ph, shph = g.pts(lo, hi); q = Ph - W0
    fh = (0.42 - 0.1 * hand_sdf(np.c_[q @ hu, q @ hr, q @ hd])).reshape(shph).astype(np.float32)
    sub = f[lo[2]:hi[2], lo[1]:hi[1], lo[0]:hi[0]]
    hh = np.maximum(0.8 - np.abs(sub - fh), 0) / 0.8
    f[lo[2]:hi[2], lo[1]:hi[1], lo[0]:hi[0]] = np.maximum(sub, fh) + hh * hh * 0.8 / 4      # smooth max (~8 mm blend)
    f = np.pad(f, 1)
    verts, faces, _, _ = measure.marching_cubes(f.transpose(2, 1, 0), 0.42, spacing=(PITCH,) * 3)  # x,y,z order
    verts += g.o + 0.5 * PITCH - PITCH
    dv = verts - ch; tv = dv @ uh; arm = (tv - tC > 70) & (np.linalg.norm(dv - tv[:, None] * uh, axis=1) < 45)
    ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(verts, faces, v_scalar_array=arm.astype(float)))
    ms.apply_coord_taubin_smoothing(stepsmoothnum=10)
    # the long smooth upper arm gets a small fixed share of the triangles, so the elbow and hand keep their detail
    ms.compute_selection_by_condition_per_vertex(condselect='q > 0.5')
    ms.compute_selection_transfer_vertex_to_face(inclusive=True)
    n_arm = ms.current_mesh().selected_face_number()
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=ms.current_mesh().face_number() - n_arm + 1600,
                                                selected=True, preservetopology=True, qualitythr=0.5)
    ms.set_selection_none()
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=29000, preservetopology=True, qualitythr=0.5)
    m = ms.current_mesh(); sk = trimesh.Trimesh(m.vertex_matrix(), m.face_matrix(), process=False)
    trimesh.repair.fix_normals(sk)
    if pose is not None: return sk
    out = os.path.join(bv.MODELS, 'skin.glb'); sk.export(out)
    pm.log(f'skin: {len(sk.faces)} triangles, watertight {sk.is_watertight}, parts {len(sk.split(only_watertight=False))}, '
           f'{os.path.getsize(out) // 1024} KB; shoulder top {SKIN_TOP:.0f} mm above the capitellum, wrist {S_WRIST:.0f} mm down the forearm')
    return sk, shell

def preview(sk, shell):
    """docs/preview_skin.png: old bone shell vs new skin, lateral and anterior views"""
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    from render_util import splat
    fig, A = plt.subplots(2, 2, figsize=(16, 16))
    for j, (v, t) in enumerate([((-1, 0, 0), 'LATERAL view'), ((0, 1, 0), 'ANTERIOR view')]):
        v = np.array(v, float); up = np.array([0, 0, 1.0]); r = np.cross(v, up)
        P = np.vstack([sk.vertices, shell.vertices]); b = ((P @ r).min() - 3, (P @ r).max() + 3, (P @ up).min() - 3, (P @ up).max() + 3)
        for i, (m, n) in enumerate([(shell, 'OLD skin (10 mm bone shell)'), (sk, 'NEW skin (child arm, forearm, hand)')]):
            A[i, j].imshow(splat([m], [(0.95, 0.78, 0.68)], v, up, px=0.25, npts=2000000, bounds=b))
            A[i, j].set_title(f'{n}, {t}', fontsize=15); A[i, j].axis('off')
    plt.tight_layout(); p = os.path.join(bv.ROOT, 'docs', 'preview_skin.png'); plt.savefig(p, dpi=50); pm.log('saved', p)

if __name__ == '__main__':
    preview(*main())
