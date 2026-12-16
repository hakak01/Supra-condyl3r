"""Skin that looks like a child's arm and forearm (owner request: the 10 mm bone shell did not look like an arm).

skin = old bone shell (prep_mesh step 8: 10 mm, 6 mm over the epicondyles and olecranon; thinned to 4 mm on the forearm)
     + child arm: round, ~52 mm across (as the X-ray soft tissue, but no waist just above the elbow)
     + child forearm: oval, widest below the elbow, tapering to the wrist, ulnar border subcutaneous (see main())
     slits < 6 mm closed (soft elbow crease), outline smoothed 4 mm, cut flat ~10 mm past the bone ends.
The X-ray volume keeps its own soft tissue (older round forearm, arm waist): a few mm different, not visible on the images.
130 deg flexion pose, <= 30k triangles -> public/models/elbow/skin.glb (mm, model frame of rig.json).
Run after prep_mesh.py finish (which writes the old shell):  python3 tools/build_skin.py
"""
import os, sys, json, numpy as np, trimesh
from scipy import ndimage
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep_mesh as pm, build_volume as bv

PITCH = 1.0        # mm (voxels for the skin only; the X-ray volume keeps 0.5 mm)
END_MM = 10.0      # skin ends this far past the cut bone ends
bv.PITCH = PITCH   # build_volume's Grid/cylinder read this

def bv_ball(r):
    k = int(np.ceil(r)); z, y, x = np.mgrid[-k:k + 1, -k:k + 1, -k:k + 1]; return x * x + y * y + z * z <= r * r

def main():
    import pymeshlab
    from skimage import measure
    rig = json.load(open(os.path.join(bv.MODELS, 'rig.json')))
    fa = rig['flexionAxis']; C = np.array(rig['capitellum']['centre'])
    Rf = trimesh.transformations.rotation_matrix(np.radians(rig['forearmRotationToSkinPoseDeg']), fa['direction'], fa['point'])
    M = {n: bv.load(n) for n in ['humerus_proximal', 'humerus_distal', 'ulna', 'radius']}   # forearm in the scanned pose
    olec = trimesh.transform_points([rig['skinThinPoints']['olecranonAt130']], np.linalg.inv(Rf))[0]
    shell, _ = pm.step8(M, None, Rf, olec=olec)                   # the old skin (bone shell), 130 deg pose
    fore = {n: M[n].copy().apply_transform(Rf) for n in ('ulna', 'radius')}

    # arm and forearm axes, exactly as build_volume.py
    hp = M['humerus_proximal'].vertices
    ch, uh = bv.shaft(hp, C, hp[:, 2] > 120)
    ax = {n: bv.shaft(fore[n].vertices, C, np.linalg.norm(fore[n].vertices - C, axis=1) > 35) for n in fore}
    cf = (ax['ulna'][0] + ax['radius'][0]) / 2; uf = ax['ulna'][1] + ax['radius'][1]; uf /= np.linalg.norm(uf)
    tC, tf = (C - ch) @ uh, (C - cf) @ uf
    arm_end = ((hp - ch) @ uh).max() + END_MM
    fa_end = max(((fore[n].vertices - cf) @ uf).max() for n in fore) + END_MM

    allv = np.vstack([hp, M['humerus_distal'].vertices] + [fore[n].vertices for n in fore])
    g = bv.Grid(allv.min(0) - 34, allv.max(0) + 34)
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
    fside = (rfa < ra).reshape(shp)                                 # voxel nearer the forearm axis than the arm axis
    sf = (tfa - tf).reshape(shp)                                    # mm from the capitellum along the forearm

    # arm: round, ~52 mm across (child mid-upper-arm circumference ~16-17 cm). Unlike the X-ray volume it keeps
    # most of its size down to the epicondyles (no 3-5 mm waist above the elbow: that showed as a ridge)
    soft |= bv.cylinder(g, ch, uh, tC + 10, arm_end, lambda t: 21.5 + 5 * bv.smooth(tC + 10, tC + 50, t))

    # forearm (owner: compare with a normal child's forearm). Forearm is in mid-prone: radius towards the arm,
    # ulna away from it. Oval section: breadth (radius-ulna) > depth (volar-dorsal), flatter towards the wrist.
    # Widest just below the elbow (muscle bellies), tapering to the wrist (child wrist ~12.5-13 cm round).
    # Posterior border of the ulna is subcutaneous: skin + fat ~4 mm there. Volar (flexor) side a little fuller.
    ant = uh - (uh @ uf) * uf; ant /= np.linalg.norm(ant)          # towards the arm = radial side here
    lat = np.cross(ant, uf)                                         # anatomical lateral = dorsal side here
    S = np.arange(0, 201.0)
    def profile(verts, fn, lo, hi):                                 # per-mm profile along the forearm, held outside [lo, hi]
        sv = (verts - cf) @ uf - tf; ss = np.arange(lo, hi + 1.0)
        val = np.array([fn(verts[np.abs(sv - s) < 1.5] - cf) for s in ss])
        return np.interp(S, ss, np.convolve(np.pad(val, 2, mode='edge'), np.ones(5) / 5, 'valid'))
    ul, bv2 = fore['ulna'].vertices, np.vstack([fore['ulna'].vertices, fore['radius'].vertices])
    ulna_edge = profile(ul, lambda d: (d @ ant).min(), 20, 72)      # subcutaneous border of the ulna
    mid_x = profile(bv2, lambda d: ((d @ lat).min() + (d @ lat).max()) / 2, 20, 92)
    ramp = 0.64 + 0.36 * bv.smooth(22, 50, S)                       # grows out of the elbow (as before)
    circ = 152 * ramp - 22 * bv.smooth(60, 150, S)                  # mm round: 152 max -> ~130 at the wrist
    ratio = 1.08 + 0.32 * bv.smooth(45, 150, S)                     # breadth / depth
    per1 = np.pi * (3 * (1 + 1 / ratio) - np.sqrt((3 + 1 / ratio) * (1 + 3 / ratio)))   # ellipse perimeter, a = 1
    A = circ / per1; B = A / ratio                                  # half breadth (radius-ulna), half depth
    cy = ulna_edge - 4.0 + A                                        # ulnar border 4 mm under the skin
    cx = mid_x - 2.0                                                # flexor side fuller
    d = P - cf; x, y = (d @ lat).reshape(shp), (d @ ant).reshape(shp)
    e = lambda v: np.interp(sf, S, v)
    soft &= ~(fside & (sf > 25) & (dbone > 10 - 6 * bv.smooth(25, 45, sf)))   # thin the 10 mm shell to 4 mm on the forearm
    soft |= fside & (sf >= 22) & (sf <= fa_end - tf) & (((x - e(cx)) / e(B))**2 + ((y - e(cy)) / e(A))**2 <= 1)
    del x, y, d, dbone

    # flat ends: past the arm end (voxels nearer the arm axis) or the forearm end (nearer the forearm axis)
    cut = np.where(ra < rfa, ta > arm_end, tfa > fa_end).reshape(shp)
    soft &= ~cut
    soft = ndimage.binary_closing(soft, structure=bv_ball(3.0 / PITCH))   # fill slits < ~6 mm (elbow crease, dips)
    f = ndimage.gaussian_filter(soft.astype(np.float32), 4.0 / PITCH)                       # as build_volume (4 mm)
    f = np.pad(f, 1)
    verts, faces, _, _ = measure.marching_cubes(f.transpose(2, 1, 0), 0.42, spacing=(PITCH,) * 3)  # x,y,z order
    verts += g.o + 0.5 * PITCH - PITCH
    ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(verts, faces))
    ms.apply_coord_taubin_smoothing(stepsmoothnum=10)
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=29000, preservetopology=True, qualitythr=0.5)
    m = ms.current_mesh(); sk = trimesh.Trimesh(m.vertex_matrix(), m.face_matrix(), process=False)
    trimesh.repair.fix_normals(sk)
    out = os.path.join(bv.MODELS, 'skin.glb'); sk.export(out)
    pm.log(f'skin: {len(sk.faces)} triangles, watertight {sk.is_watertight}, parts {len(sk.split(only_watertight=False))}, '
           f'{os.path.getsize(out) // 1024} KB; arm ends {arm_end - tC:.0f} mm, forearm {fa_end - tf:.0f} mm from the capitellum')
    return sk, shell

def preview(sk, shell):
    """docs/preview_skin.png: old bone shell vs new skin, lateral and anterior views"""
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    from render_util import splat
    fig, A = plt.subplots(2, 2, figsize=(16, 16))
    for j, (v, t) in enumerate([((-1, 0, 0), 'LATERAL view'), ((0, 1, 0), 'ANTERIOR view')]):
        v = np.array(v, float); up = np.array([0, 0, 1.0]); r = np.cross(v, up)
        P = np.vstack([sk.vertices, shell.vertices]); b = ((P @ r).min() - 3, (P @ r).max() + 3, (P @ up).min() - 3, (P @ up).max() + 3)
        for i, (m, n) in enumerate([(shell, 'OLD skin (10 mm bone shell)'), (sk, 'NEW skin (child arm + forearm)')]):
            A[i, j].imshow(splat([m], [(0.95, 0.78, 0.68)], v, up, px=0.25, npts=2000000, bounds=b))
            A[i, j].set_title(f'{n}, {t}', fontsize=15); A[i, j].axis('off')
    plt.tight_layout(); p = os.path.join(bv.ROOT, 'docs', 'preview_skin.png'); plt.savefig(p, dpi=50); pm.log('saved', p)

if __name__ == '__main__':
    preview(*main())
