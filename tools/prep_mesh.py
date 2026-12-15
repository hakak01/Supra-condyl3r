"""Phase 1 mesh preparation (SPEC.md section 1).
Run:  python3 tools/prep_mesh.py split     -> steps 1-3, writes docs/fracture_cut.png, waits for owner OK
      python3 tools/prep_mesh.py finish    -> steps 4-11
Intermediate files go to tools/work/ (not in git). Units: mm."""
import sys, os, json, numpy as np, trimesh, scipy.ndimage as ndi
from skimage.segmentation import watershed
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'source', 'supracondylar_model.stl')
WORK = os.path.join(ROOT, 'tools', 'work'); os.makedirs(WORK, exist_ok=True)
PITCH, PAD = 0.3, 4
LABELS = {1: 'humerus', 2: 'ulna', 3: 'ulnar_nerve'}

def log(*a): print(*a, flush=True)

# ---------- step 1 ----------
def step1():
    m = trimesh.load(SRC)
    parts = sorted(m.split(only_watertight=False), key=lambda p: -len(p.faces))
    fused, radius = parts[0], parts[1]
    log(f'step1: {len(parts)} parts; fused {len(fused.faces)} tris, radius {len(radius.faces)} tris, '
        f'deleted {len(parts)-2} speck(s) {[len(p.faces) for p in parts[2:]]}')
    fused.export(os.path.join(WORK, 'fused.ply')); radius.export(os.path.join(WORK, 'radius.ply'))
    return fused, radius

# ---------- step 2 ----------
def voxelise(mesh):
    v = mesh.voxelized(PITCH)
    F = ndi.binary_fill_holes(np.pad(v.matrix, PAD))
    origin = v.transform[:3, 3] - PAD * PITCH      # world position of voxel index 0
    return F, origin

def trace_nerve(F, D):
    """Centre line of the ulnar nerve, one point per z-slice. The nerve is a ~4 mm tube that is
    a separate blob in many slices; where it touches bone we follow the distance-map ridge."""
    nz = F.shape[2]; free = {}; prev = None; lastk = None
    for k in range(nz - 1, 0, -1):
        L, n = ndi.label(F[:, :, k])
        if n == 0: continue
        sz = np.bincount(L.ravel()); best = None
        for i in range(1, n + 1):
            if not (8 / PITCH**2 < sz[i] < 25 / PITCH**2): continue
            c = np.array(ndi.center_of_mass(L == i))
            lim = 10 if lastk is None else 10 + 0.5 * (lastk - k)
            if prev is None or np.linalg.norm(c - prev) < lim:
                if best is None or (prev is not None and np.linalg.norm(c - prev) < np.linalg.norm(best - prev)): best = c
        if best is not None: free[k] = best; prev = best; lastk = k
    ks = sorted(free); C = dict(free)
    def ridge(k, pred):
        s = D[:, :, k]; lm = (s == ndi.maximum_filter(s, size=5)) & (s >= 2.5)
        idx = np.argwhere(lm)
        if len(idx) == 0: return None
        d = np.linalg.norm(idx - pred, axis=1); j = np.argmin(d)
        return idx[j].astype(float) if d[j] < 6 else None
    for a, b in zip(ks[:-1], ks[1:]):              # gaps where nerve touches bone
        for k in range(b - 1, a, -1):
            t = (k - a) / (b - a); lin = free[a] * (1 - t) + free[b] * t
            c = ridge(k, lin); C[k] = lin if c is None else c
    kmin = ks[0]; k2 = next(k for k in ks if k > kmin + 10)   # below lowest free slice: extrapolate along ridge
    prev = C[kmin]; vel = (C[kmin] - C[k2]) / (k2 - kmin)
    for k in range(kmin - 1, 0, -1):
        pred = prev + vel; c = ridge(k, pred)
        if c is None or not F[int(c[0]), int(c[1]), k]: c = pred
        vel = 0.9 * vel + 0.1 * (c - prev); C[k] = c; prev = c
    K = np.array(sorted(C)); P = ndi.uniform_filter1d(np.array([C[k] for k in K]), 9, axis=0)
    return np.c_[P, K]

def step2(fused):
    F, origin = voxelise(fused)
    D = ndi.distance_transform_edt(F).astype(np.float32)
    log(f'step2: voxel grid {F.shape} at {PITCH} mm, solid voxels {F.sum()}')
    cl = trace_nerve(F, D)
    # distance from every voxel to the nerve centre line (z-slice-wise, good enough: nerve runs mostly along z)
    near = np.zeros(F.shape, bool); seedN = np.zeros(F.shape, bool)
    xx, yy = np.mgrid[0:F.shape[0], 0:F.shape[1]]
    for x, y, k in cl:
        d2 = (xx - x)**2 + (yy - y)**2; k = int(k)
        seedN[:, :, k] = (d2 < 4**2) & F[:, :, k]
        near[:, :, k] = d2 < 13**2
    # bone seeds: erode (distance > 1.5 mm) to break thin bridges, label, keep the two big bodies
    L, n = ndi.label((D > 5) & ~near)
    sz = np.bincount(L.ravel()); sz[0] = 0; big = np.argsort(-sz)[:2]
    zc = [np.argwhere(L == b)[:, 2].mean() for b in big]
    hum, uln = (big[0], big[1]) if zc[0] > zc[1] else (big[1], big[0])
    markers = np.zeros(F.shape, np.int32)
    markers[L == hum] = 1; markers[L == uln] = 2; markers[seedN] = 3
    lab = watershed(-D, markers, mask=F)               # grow labels back along the distance map
    for i, nm in LABELS.items(): log(f'   {nm}: {int((lab == i).sum())} voxels')
    np.savez_compressed(os.path.join(WORK, 'labels.npz'), lab=lab.astype(np.uint8), origin=origin, cl=cl)
    # map ORIGINAL triangles to labels (point just inside each face -> nearest labelled voxel)
    _, ind = ndi.distance_transform_edt(lab == 0, return_indices=True)
    q = fused.triangles_center - fused.face_normals * 0.15
    ijk = np.clip(np.round((q - origin) / PITCH).astype(int), 0, np.array(F.shape) - 1)
    near_ijk = ind[:, ijk[:, 0], ijk[:, 1], ijk[:, 2]]
    flab = lab[near_ijk[0], near_ijk[1], near_ijk[2]]
    parts = {}
    for i, nm in LABELS.items():
        sub = fused.submesh([np.where(flab == i)[0]], append=True)
        # drop tiny islands caused by label noise
        comps = sub.split(only_watertight=False); comps = [c for c in comps if len(c.faces) > 200]
        sub = trimesh.util.concatenate(comps); parts[nm] = sub
        sub.export(os.path.join(WORK, nm + '.ply'))
        log(f'   {nm}: {len(sub.faces)} triangles, {len(comps)} piece(s), z {sub.bounds[0,2]:.0f}-{sub.bounds[1,2]:.0f} mm')
    return parts

# ---------- step 3 ----------
def faces_to_labels(mesh, lab, origin):
    """label of each ORIGINAL triangle = label of the nearest labelled voxel just inside it"""
    _, ind = ndi.distance_transform_edt(lab == 0, return_indices=True)
    q = mesh.triangles_center - mesh.face_normals * 0.15
    ijk = np.clip(np.round((q - origin) / PITCH).astype(int), 0, np.array(lab.shape) - 1)
    n = ind[:, ijk[:, 0], ijk[:, 1], ijk[:, 2]]
    return lab[n[0], n[1], n[2]]

def step3(z_top=105.0, z_bottom=79.0, guide=None):
    """The two fragments are separated by a real gap in most places and joined by a few bone
    bridges. Minimum cut (max-flow) through the humerus voxels between the shaft (z>z_top) and the
    distal block (z<z_bottom): it runs through the gap and cuts only the narrowest bridges."""
    import maxflow
    Z = np.load(os.path.join(WORK, 'labels.npz')); lab, origin = Z['lab'], Z['origin']
    H = lab == 1
    k0 = int((z_bottom - origin[2]) / PITCH); k1 = int((z_top - origin[2]) / PITCH)
    B = H[:, :, k0:k1 + 1]
    g = maxflow.Graph[float](); ids = g.add_grid_nodes(B.shape)
    for d in [(1, 0, 0), (0, 1, 0), (0, 0, 1)]:                 # bone-bone links only
        st = np.zeros((3, 3, 3)); st[1 + d[0], 1 + d[1], 1 + d[2]] = 1
        w = (B & np.roll(B, (-d[0], -d[1], -d[2]), axis=(0, 1, 2))).astype(float)
        g.add_grid_edges(ids, weights=w, structure=st, symmetric=True)
    big = 1e9; src = np.zeros(B.shape); snk = np.zeros(B.shape)
    src[:, :, -1] = B[:, :, -1] * big; snk[:, :, 0] = B[:, :, 0] * big
    if guide:    # owner's fracture lines (tools/fracture_guide.json) on the medial column
        ii, jj, kk = np.meshgrid(np.arange(B.shape[0]), np.arange(B.shape[1]), np.arange(B.shape[2]), indexing='ij')
        x = ii * PITCH + origin[0]; y = jj * PITCH + origin[1]; z = (kk + k0) * PITCH + origin[2]
        zx = np.array(guide['spike_lateral_x_by_z']); zy = np.array(guide['spike_front_y_by_z'])
        xb = np.interp(z, zx[:, 0], zx[:, 1]); yb = np.interp(z, zy[:, 0], zy[:, 1])
        top, base, m = guide['spike_top_z'], guide['main_line_z'], 0.6
        zone = B & (x < guide['medial_zone_x_max'])
        spike = (x < xb - m) & (y > yb + m) & (z < top - m)
        outside = (x > xb + m) | (y < yb - m) | (z > top + m)
        snk[zone & ((z < base - m) | spike)] = big                 # distal
        src[zone & (z > base + m) & outside] = big                  # proximal
        log('   owner guide used (posteromedial spike)')
    g.add_grid_tedges(ids, src, snk)
    flow = g.maxflow(); sink = g.get_grid_segments(ids)
    P = H.copy(); P[:, :, :k0] = False; P[:, :, k0:k1 + 1] &= ~sink
    L = np.zeros(H.shape, np.uint8); L[P] = 1; L[H & ~P] = 2
    cut = np.argwhere(P[:, :, 1:] & (L[:, :, :-1] == 2))[:, 2] * PITCH + origin[2]
    log(f'step3: bone bridges cut ~{flow*PITCH**2:.0f} mm2 (voxel faces), cut z {cut.min():.1f}-{cut.max():.1f} mm')
    hum = trimesh.load(os.path.join(WORK, 'humerus.ply'))
    fl = faces_to_labels(hum, L, origin)
    out = {}
    for i, nm in [(1, 'humerus_proximal'), (2, 'humerus_distal')]:
        comps = [c for c in hum.submesh([np.where(fl == i)[0]], append=True).split(only_watertight=False) if len(c.faces) > 200]
        out[nm] = trimesh.util.concatenate(comps); out[nm].export(os.path.join(WORK, nm + '.ply'))
        log(f'   {nm}: {len(out[nm].faces)} triangles, z {out[nm].bounds[0,2]:.0f}-{out[nm].bounds[1,2]:.0f} mm')
    np.savez_compressed(os.path.join(WORK, 'humerus_split.npz'), L=L, origin=origin)
    return out, fl

def fracture_png(path):
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from render_util import splat, splat_fc
    hp = trimesh.load(os.path.join(WORK, 'humerus_proximal.ply')); hd = trimesh.load(os.path.join(WORK, 'humerus_distal.ply'))
    others = [trimesh.load(os.path.join(WORK, n + '.ply')) for n in ['ulna', 'radius', 'ulnar_nerve']]
    # axes of this model: +z proximal, -y anterior, +x lateral (see step 5)
    views = [((0, 1, 0), 'AP (from front)', 'medial', 'lateral'), ((-1, 0, 0), 'LATERAL (from lateral side)', 'anterior', 'posterior'),
             ((0, -1, 0), 'PA (from behind)', 'lateral', 'medial'), ((1, 0, 0), 'MEDIAL (from medial side)', 'posterior', 'anterior')]
    cP, cD = (0.92, 0.86, 0.70), (0.93, 0.45, 0.35)
    fig, ax = plt.subplots(2, 4, figsize=(24, 15), gridspec_kw={'height_ratios': [1.25, 1]})
    for j, (v, t, lft, rgt) in enumerate(views):
        up = np.array([0, 0, 1.0]); r = np.cross(np.array(v, float), up)
        P = np.vstack([hp.vertices, hd.vertices]); u0, u1 = (P @ r).min() - 1, (P @ r).max() + 1
        img = splat([hp, hd], [cP, cD], v, up, px=0.08, npts=4000000, bounds=(u0, u1, 62, 112))
        A = ax[0, j]; A.imshow(img, extent=(u0, u1, 62, 112)); A.set_title(t, fontsize=16)
        A.set_xlabel(f'<- {lft}        {rgt} ->', fontsize=13); A.set_xticks([]); A.set_yticks(range(64, 113, 4)); A.grid(alpha=.25)
        if j == 0: A.set_ylabel('height, mm (shaft up)')
        img2 = splat([hp, hd] + others, [cP, cD, (0.6, 0.85, 0.6), (0.55, 0.7, 1.0), (1, 0.85, 0.1)], v, up, px=0.25, npts=2500000)
        ax[1, j].imshow(img2); ax[1, j].axis('off'); ax[1, j].set_title('whole model: ' + t, fontsize=12)
    fig.suptitle('Proposed fracture cut: beige = humerus_proximal, red = humerus_distal (green ulna, blue radius, yellow ulnar nerve)', fontsize=18)
    plt.tight_layout(); plt.savefig(path, dpi=60); log('   saved', path)

if __name__ == '__main__':
    what = sys.argv[1] if len(sys.argv) > 1 else 'split'
    if what == 'split':
        fused, radius = step1(); step2(fused)
        step3(guide=json.load(open(os.path.join(ROOT, 'tools', 'fracture_guide.json'))))
        fracture_png(os.path.join(ROOT, 'docs', 'fracture_cut.png'))
        log('STOP: check docs/fracture_cut.png, then run: python3 tools/prep_mesh.py finish')
    elif what == 'recut':   # redo only step 3 using the owner's lines in tools/fracture_guide.json
        step3(guide=json.load(open(os.path.join(ROOT, 'tools', 'fracture_guide.json'))))
        fracture_png(os.path.join(ROOT, 'docs', 'fracture_cut.png'))
