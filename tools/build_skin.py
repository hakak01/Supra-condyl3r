"""Skin that looks like a child's arm and forearm (owner request: the 10 mm bone shell did not look like an arm).

skin = old bone shell (prep_mesh step 8: 10 mm, 6 mm over the epicondyles and olecranon)
     + the child-size arm and forearm cylinders that build_volume.py already uses for the X-ray soft tissue
       (arm ~52 mm, proximal forearm ~50 mm across), outline smoothed 4 mm (same as the X-ray),
       cut flat ~10 mm past the bone ends. So the skin you see = the soft-tissue outline on the simulated C-arm.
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
    vx = shell.voxelized(PITCH); F = ndimage.binary_fill_holes(vx.matrix)
    idx = np.argwhere(F) + np.round((vx.transform[:3, 3] - g.o) / PITCH - 0.5).astype(int)   # x,y,z voxel index
    ok = np.all((idx >= 0) & (idx < g.n), axis=1); idx = idx[ok]
    soft = np.zeros(g.n[::-1], bool); soft[idx[:, 2], idx[:, 1], idx[:, 0]] = True
    soft |= bv.cylinder(g, ch, uh, tC + 18, arm_end, lambda t: 17 + 9 * bv.smooth(tC + 18, tC + 50, t))
    soft |= bv.cylinder(g, cf, uf, tf + 22, fa_end,
                        lambda t: 16 + 9 * bv.smooth(tf + 22, tf + 50, t) - 4 * bv.smooth(tf + 90, tf + 160, t))
    # flat ends: past the arm end (voxels nearer the arm axis) or the forearm end (nearer the forearm axis)
    P, shp = g.pts([0, 0, 0], g.n)
    def rad(c, u): d = P - c; t = d @ u; return t, np.linalg.norm(d - t[:, None] * u, axis=1)
    ta, ra = rad(ch, uh); tfa, rfa = rad(cf, uf)
    cut = np.where(ra < rfa, ta > arm_end, tfa > fa_end).reshape(shp)
    soft &= ~cut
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
