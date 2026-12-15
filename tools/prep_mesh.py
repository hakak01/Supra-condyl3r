"""Phase 1 mesh preparation (SPEC.md section 1).
Run:  python3 tools/prep_mesh.py split     -> steps 1-3, writes docs/fracture_cut.png, waits for owner OK
      python3 tools/prep_mesh.py finish    -> steps 4-11 (step 7b: reduce the distal fragment; --skip4 reuses step 4)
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
    def ridge(k, pred, reach=6):
        s = ndi.distance_transform_edt(F[:, :, k])     # in-slice thickness: the nerve is a small lobe on the bone
        lm = (s == ndi.maximum_filter(s, size=5)) & (s >= 1.5) & (s <= 8)
        idx = np.argwhere(lm)
        if len(idx) == 0: return None
        d = np.linalg.norm(idx - pred, axis=1); j = np.argmin(d)
        return idx[j].astype(float) if d[j] < reach else None
    for a, b in zip(ks[:-1], ks[1:]):              # gaps where nerve touches bone
        for k in range(b - 1, a, -1):
            t = (k - a) / (b - a); lin = free[a] * (1 - t) + free[b] * t
            c = ridge(k, lin); C[k] = lin if c is None else c
    disk = np.hypot(*np.mgrid[-7:8, -7:8]) <= 7
    def lobe(k, pred):
        # thin flattened nerve beside the ulna: what a 2 mm-radius opening removes from the slice
        sl = F[:, :, k]; lob = sl & ~ndi.binary_opening(sl, structure=disk)
        L, n = ndi.label(lob); best = None
        for i in range(1, n + 1):
            m = L == i
            if m.sum() < 3 / PITCH**2: continue
            c = np.array(ndi.center_of_mass(m)); d = np.linalg.norm(c - pred)
            if d < 10 and (best is None or d < best[0]): best = (d, c)
        return None if best is None else best[1]
    kmin = ks[0]; k2 = next(k for k in ks if k > kmin + 10)   # below lowest free slice: extrapolate along ridge
    prev = C[kmin]; vel = (C[kmin] - C[k2]) / (k2 - kmin)
    for k in range(kmin - 1, 0, -1):
        pred = prev + vel; c = lobe(k, pred)
        if c is None: c = ridge(k, pred, reach=5)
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
    # the nerve is a tube: voxels labelled nerve but > 3 mm from its centre line go back to the nearest bone
    far = np.zeros(F.shape, bool)
    for x, y, k in cl:
        k = int(k); far[:, :, k] = ((xx - x)**2 + (yy - y)**2) > (3.0 / PITCH)**2
    bad = (lab == 3) & far
    if bad.any():
        bone = np.where((lab == 1) | (lab == 2), lab, 0)
        _, ind = ndi.distance_transform_edt(bone == 0, return_indices=True)
        bi = np.argwhere(bad); src = ind[:, bi[:, 0], bi[:, 1], bi[:, 2]]
        lab[bi[:, 0], bi[:, 1], bi[:, 2]] = bone[src[0], src[1], src[2]]
        log(f'   {len(bi)} voxels moved from nerve to bone (nerve kept as a tube)')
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

# ---------- step 4 ----------
PARTS = ['humerus_proximal', 'humerus_distal', 'ulna', 'radius', 'ulnar_nerve']

def step4():
    """fill holes, fix normals, watertight, decimate (bones <=60k, nerve <=10k)"""
    import pymeshlab
    out = {}
    for n in PARTS:
        target = 9800 if n == 'ulnar_nerve' else 59000
        t0 = trimesh.load(os.path.join(WORK, n + '.ply'))
        ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(t0.vertices, t0.faces))
        ms.meshing_remove_duplicate_vertices(); ms.meshing_remove_unreferenced_vertices()
        def repair_and_close():
            for _ in range(3):
                ms.meshing_repair_non_manifold_edges(method=0); ms.meshing_repair_non_manifold_vertices()
                ms.meshing_remove_unreferenced_vertices(); ms.meshing_close_holes(maxholesize=5000, selfintersection=False)
        repair_and_close()
        ms.meshing_decimation_quadric_edge_collapse(targetfacenum=target, preservenormal=True, preservetopology=True, qualitythr=0.4)
        repair_and_close()
        ms.meshing_re_orient_faces_coherently()
        for it in range(6):   # cut out small flipped patches (old pinch points) and re-close them
            m = ms.current_mesh(); t = trimesh.Trimesh(m.vertex_matrix(), m.face_matrix(), process=False)
            trimesh.repair.fix_normals(t)
            u, c = np.unique(t.edges, axis=0, return_counts=True); bad = u[c > 1]
            if len(bad) == 0: break
            vb = np.unique(bad); ring = np.isin(t.faces, vb).any(1)
            vb2 = np.unique(t.faces[ring]); ring = np.isin(t.faces, vb2).any(1)
            ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(t.vertices, t.faces[~ring]))
            ms.meshing_remove_unreferenced_vertices(); repair_and_close(); ms.meshing_re_orient_faces_coherently()
        m = ms.current_mesh(); t = trimesh.Trimesh(m.vertex_matrix(), m.face_matrix(), process=False)
        t.remove_unreferenced_vertices(); trimesh.repair.fill_holes(t); trimesh.repair.fix_normals(t)
        t.export(os.path.join(WORK, n + '_fixed.ply')); out[n] = t
        log(f'step4: {n}: {len(t.faces)} triangles, watertight {t.is_watertight}, normals consistent {t.is_winding_consistent}, volume {t.volume:.0f} mm3')
    return out

# ---------- steps 5-11 ----------
MODELS = os.path.join(ROOT, 'public', 'models', 'elbow')

def load_fixed():
    return {n: trimesh.load(os.path.join(WORK, n + '_fixed.ply'), process=False) for n in PARTS}

def shaft_dir(v):
    w, V = np.linalg.eigh(np.cov((v - v.mean(0)).T)); d = V[:, -1]
    return d if d[2] < 0 else -d                                   # pointing distal (-z)

def step5(M):
    """side from anatomy. Model axes: +z proximal; posterior = side of olecranon and nerve; lateral = capitellum side."""
    hp, hd, ul, nv = M['humerus_proximal'], M['humerus_distal'], M['ulna'], M['ulnar_nerve']
    shaft = hp.vertices[hp.vertices[:, 2] > 110].mean(0)
    olec = ul.vertices[ul.vertices[:, 2] > ul.vertices[:, 2].max() - 5].mean(0)
    nerve = nv.vertices[(nv.vertices[:, 2] > 75) & (nv.vertices[:, 2] < 90)].mean(0)
    cap = hd.vertices[hd.vertices[:, 2] < 74.5].mean(0)
    post = np.array([0, np.sign(olec[1] - shaft[1]), 0.0]); lat = np.array([np.sign(cap[0] - nerve[0]), 0, 0.0])
    left = np.cross(post, [0, 0, 1.0])                               # LPS (right-handed): Left = Posterior x Superior
    side = 'left' if np.dot(lat, left) > 0 else 'right'
    log(f'step5: posterior = {post}, lateral = {lat} -> {side.upper()} elbow')
    log(f'   olecranon and ulnar nerve lie on the +y side (posterior); nerve x {nerve[0]:.0f} < capitellum x {cap[0]:.0f}, so -x is medial.')
    log(f'   with superior up and posterior known, lateral points to the patient\'s {side} -> {side} arm.')
    return side, post, lat

def sphere_fit(P):
    A = np.c_[2 * P, np.ones(len(P))]; b = (P**2).sum(1); x = np.linalg.lstsq(A, b, rcond=None)[0]
    c = x[:3]; return c, float(np.sqrt(x[3] + c @ c))

def step6(M, lat):
    """capitellum sphere fit + flexion axis. The trochlea and the ulnar trochlear notch are not ossified in this
    young child's model, so the circle fit to the trochlear groove is not possible: the axis goes through the
    capitellum centre, perpendicular to both the humeral and the ulnar shaft (the plane of flexion)."""
    hd, hp, ul = M['humerus_distal'], M['humerus_proximal'], M['ulna']
    v = hd.vertices; blob = (v[:, 2] < 74.5) & (v[:, 0] > 18)
    C, rc = sphere_fit(v[blob]); rms = np.sqrt(((np.linalg.norm(v[blob] - C, axis=1) - rc)**2).mean())
    dh = shaft_dir(hp.vertices[hp.vertices[:, 2] > 110]); du = shaft_dir(ul.vertices[ul.vertices[:, 2] < 45])
    a = np.cross(dh, du); a /= np.linalg.norm(a)
    if a @ lat < 0: a = -a                                          # axis points lateral
    flex = float(np.degrees(np.arccos(np.clip(dh @ du, -1, 1))))
    log(f'step6: capitellum centre {C.round(1)} mm, radius {rc:.1f} mm (fit rms {rms:.1f}); axis dir (lateral) {a.round(3)}')
    log(f'   flexion of the model as scanned: {flex:.0f} deg (0 = straight)')
    return dict(C=C, rc=rc, a=a, flex=flex, dh=dh, du=du)

def rot_about(P, C, a, deg):
    R = trimesh.transformations.rotation_matrix(np.radians(deg), a, C); return R

def lateral_frame(a):
    """medial-lateral (flexion axis without its z part) and posterior directions: the frame of the C-arm lateral view"""
    ml = np.array([a[0], a[1], 0.0]); ml /= np.linalg.norm(ml); return ml, np.cross([0, 0, 1.0], ml)

def ahl_fraction(hp, ap, C, rc):
    """where the anterior humeral line (along the anterior shaft cortex, z 105-150) crosses the capitellum on the
    lateral view: 0 = front of the capitellum, 0.5 = its centre, 1 = back (middle third = 0.33-0.67)"""
    v = hp.vertices; rows = []
    for z0 in range(105, 150, 5): rows.append((z0 + 1, (v[(v[:, 2] > z0) & (v[:, 2] < z0 + 2)] @ ap).min()))
    rows = np.array(rows); line = np.polyfit(rows[:, 0], rows[:, 1], 1)
    return (np.polyval(line, C[2]) - (C @ ap - rc)) / (2 * rc)

def fit_faces(hp, hd, p=0.3, r_fill=3.0):
    """after reduction: the distal fragment loses what overlaps the shaft and fills gaps < 2*r_fill mm along the
    fracture (voxels at p mm, then marching cubes, light smoothing, <=59k triangles)"""
    import pymeshlab
    from skimage import measure
    lo = hd.bounds[0] - 2; n = np.ceil((hd.bounds[1] + 2 - lo) / p).astype(int)
    g = [lo[i] + (np.arange(n[i]) + 0.5) * p for i in range(3)]
    pts = np.stack(np.meshgrid(*g, indexing='ij'), -1).reshape(-1, 3)
    def ins(m):
        out = np.zeros(len(pts), bool)
        for k in range(0, len(pts), 500000): out[k:k + 500000] = m.contains(pts[k:k + 500000])
        return out.reshape(n)
    D, P = ins(hd), ins(hp); del pts
    U = D | P
    clo = ndi.distance_transform_edt(ndi.distance_transform_edt(~U, sampling=p) <= r_fill, sampling=p) > r_fill
    near = (ndi.distance_transform_edt(~D, sampling=p) < r_fill + 0.5) & (ndi.distance_transform_edt(~P, sampling=p) < r_fill + 0.5)
    fill = clo & ~U & near
    D2 = (D | fill) & ~P
    lab, k = ndi.label(D2); size = ndi.sum(D2, lab, range(1, k + 1)) * p**3
    D2 = np.isin(lab, 1 + np.nonzero(size > 2.0)[0])
    log(f'step7b: distal fragment trimmed {int((D & P).sum() * p**3)} mm3 (overlap with shaft), filled {int(fill.sum() * p**3)} mm3 (gaps)')
    verts, faces, _, _ = measure.marching_cubes(np.pad(D2, 1).astype(np.float32), 0.5, spacing=(p,) * 3)
    verts += lo - p / 2   # padded index j -> lo + (j - 1 + 0.5) p = lo + j p - p/2
    ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(verts, faces))
    ms.apply_coord_taubin_smoothing(stepsmoothnum=10)
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=59000, preservetopology=True, qualitythr=0.5)
    m = ms.current_mesh(); t = trimesh.Trimesh(m.vertex_matrix(), m.face_matrix(), process=True)
    trimesh.repair.fix_normals(t)
    log(f'step7b: new humerus_distal {len(t.faces)} triangles, watertight {t.is_watertight}, volume {t.volume:.0f} mm3')
    return t

def step7b(M, ax, target=0.45):
    """SPEC: the fracture is ALREADY REDUCED. As scanned it is not: the distal fragment is in extension, the fracture
    is open in front (~8 mm at the anterior cortex, touching at the back) and the anterior humeral line (AHL) passes in
    front of the capitellum. Reduce it as in a closed reduction: flex the distal fragment, with the forearm and the
    distal ulnar nerve, about the posterior hinge (medial-lateral axis through the posterior contact) until the AHL
    crosses the capitellum at `target` of its depth (0.45: middle third). Coronal alignment and rotation are kept.
    Changes M and ax in place; returns the 4x4 transform and a summary for rig.json."""
    from scipy.spatial import cKDTree
    hp, hd = M['humerus_proximal'], M['humerus_distal']
    ml, ap = lateral_frame(ax['a'])
    P, _ = trimesh.sample.sample_surface(hp, 150000, seed=2); P = P[P[:, 2] < 104]
    Q, _ = trimesh.sample.sample_surface(hd, 200000, seed=3)
    d, _ = cKDTree(Q).query(P); F, d = P[d < 12], d[d < 12]                 # proximal fracture face, gap to distal
    H = F[(d < 0.3) & (F @ ap > np.percentile(F @ ap, 75))].mean(0)        # posterior contact = hinge
    gap_front = np.median(d[F @ ap < np.percentile(F @ ap, 15)])
    f0 = ahl_fraction(hp, ap, ax['C'], ax['rc'])
    R = lambda deg: trimesh.transformations.rotation_matrix(np.radians(-deg), ml, H)   # + deg = flexion
    lo_, hi_ = 0.0, 60.0
    for _ in range(30):
        mid = (lo_ + hi_) / 2
        if ahl_fraction(hp, ap, trimesh.transform_points([ax['C']], R(mid))[0], ax['rc']) < target: lo_ = mid
        else: hi_ = mid
    deg = (lo_ + hi_) / 2; T = R(deg)
    log(f'step7b: as scanned: anterior fracture gap {gap_front:.1f} mm, AHL crosses the capitellum at {100 * f0:.0f}% '
        f'(<0 = in front of it) -> flex distal fragment {deg:.1f} deg about posterior hinge {H.round(1)}')
    M['humerus_distal'] = fit_faces(hp, hd.copy().apply_transform(T))
    for n in ('ulna', 'radius'): M[n] = M[n].copy().apply_transform(T)
    nv = M['ulnar_nerve'].copy(); v = nv.vertices.copy()
    w = np.clip((H[2] + 5 - v[:, 2]) / 15, 0, 1)[:, None]                  # nerve: fully moved below the elbow,
    nv.vertices = v + w * (trimesh.transform_points(v, T) - v); M['ulnar_nerve'] = nv  # unchanged along the shaft
    ax['C'] = trimesh.transform_points([ax['C']], T)[0]
    ax['a'] = T[:3, :3] @ ax['a']; ax['du'] = T[:3, :3] @ ax['du']
    ax['flex'] = float(np.degrees(np.arccos(np.clip(ax['dh'] @ ax['du'], -1, 1))))
    f1 = ahl_fraction(hp, ap, ax['C'], ax['rc'])
    log(f'step7b: reduced: AHL crosses the capitellum at {100 * f1:.0f}%; elbow flexion now {ax["flex"]:.0f} deg as scanned')
    return T, dict(flexedDeg=round(deg, 1), hinge=H.round(2).tolist(), axis=ml.round(4).tolist(),
                   anteriorGapBeforeMm=round(float(gap_front), 1), ahlCapitellumBefore=round(float(f0), 2), ahlCapitellumAfter=round(float(f1), 2))

def forearm_rotation(ax, target):
    """signed angle (about axis a) that brings the forearm from the scanned flexion to `target` deg"""
    for sgn in (1, -1):
        R = rot_about(None, ax['C'], ax['a'], sgn * (target - ax['flex']))
        d = R[:3, :3] @ ax['du']
        if abs(np.degrees(np.arccos(np.clip(ax['dh'] @ d, -1, 1))) - target) < 1.0: return sgn * (target - ax['flex']), R
    raise RuntimeError('could not find flexion direction')

def step7(M, ax):
    """fracture plane = least-squares plane through the fracture line on the OUTER bone surface (midpoint between the
    lowest outer point of humerus_proximal and the highest outer point of humerus_distal, every 6 deg around the bone;
    the owner's posteromedial spike is left out); humeral width measured in that plane"""
    g = json.load(open(os.path.join(ROOT, 'tools', 'fracture_guide.json')))
    hp, hd = M['humerus_proximal'], M['humerus_distal']
    both = np.vstack([hp.vertices, hd.vertices]); c0 = both[(both[:, 2] > 85) & (both[:, 2] < 97)].mean(0)
    def polar(v): d = v[:, :2] - c0[:2]; return np.degrees(np.arctan2(d[:, 1], d[:, 0])), np.hypot(d[:, 0], d[:, 1])
    vp = hp.vertices[hp.vertices[:, 2] < 104]; vd = hd.vertices
    vd = vd[~((vd[:, 0] < g['medial_zone_x_max']) & (vd[:, 2] > g['main_line_z'] + 1.5))]
    ap, rp = polar(vp); ad, rd = polar(vd); pts = []
    for a in range(-180, 180, 6):
        mp = (ap >= a) & (ap < a + 6); md = (ad >= a) & (ad < a + 6)
        if mp.sum() < 5 or md.sum() < 5: continue
        op = mp & (rp > 0.85 * rp[mp].max()); od = md & (rd > 0.85 * rd[md].max())
        pts.append((vp[op][np.argmin(vp[op][:, 2])] + vd[od][np.argmax(vd[od][:, 2])]) / 2)
    P = np.array(pts); c = P.mean(0); w, V = np.linalg.eigh(np.cov((P - c).T)); n = V[:, 0]
    if n[2] < 0: n = -n                                              # normal points proximal
    both = trimesh.util.concatenate([M['humerus_proximal'], M['humerus_distal']])
    sec = both.section(n, c)
    ml = ax['a'] - n * (ax['a'] @ n); ml /= np.linalg.norm(ml)
    pts = sec.vertices; width = float((pts @ ml).max() - (pts @ ml).min())
    tilt = float(np.degrees(np.arccos(abs(n[2]))))
    log(f'step7: fracture plane point {c.round(1)}, normal {n.round(3)} (tilt {tilt:.0f} deg from transverse); '
        f'medial-lateral width at fracture {width:.1f} mm')
    return dict(point=c, normal=n, width=width)

def olecranon_tip(M):
    ul = M['ulna'].vertices; olec = ul[ul[:, 2] > ul[:, 2].max() - 8]; return olec[np.argmax(olec[:, 1])]

def step8(M, ax, Rf, pitch=1.0, olec=None):
    """soft-tissue envelope in 130 deg flexion: offset 10 mm, ~6 mm over olecranon and epicondyles, <=30k triangles"""
    import pymeshlab
    from skimage import measure
    bones = [M['humerus_proximal'], M['humerus_distal'], M['ulna'].copy().apply_transform(Rf), M['radius'].copy().apply_transform(Rf)]
    hum = trimesh.util.concatenate(bones[:2]).vertices
    band = hum[(hum[:, 2] > 75) & (hum[:, 2] < 100)]
    if olec is None: olec = olecranon_tip(M)
    marks = np.array([band[np.argmin(band[:, 0])], band[np.argmax(band[:, 0])], trimesh.transform_points([olec], Rf)[0]])
    allv = np.vstack([b.vertices for b in bones]); lo = allv.min(0) - 15; hi = allv.max(0) + 15
    shape = np.ceil((hi - lo) / pitch).astype(int) + 1
    B = np.zeros(shape, bool)
    for b in bones:
        vx = b.voxelized(pitch); Fm = ndi.binary_fill_holes(vx.matrix)
        off = np.round((vx.transform[:3, 3] - lo) / pitch).astype(int); idx = np.argwhere(Fm) + off
        B[idx[:, 0], idx[:, 1], idx[:, 2]] = True
    d, ind = ndi.distance_transform_edt(~B, return_indices=True)
    near = np.stack([ind[i] for i in range(3)], -1) * pitch + lo      # nearest bone point for every voxel
    t = np.full(B.shape, 10.0)
    for m in marks: t -= 4.0 * np.exp(-(np.linalg.norm(near - m, axis=-1) / 8.0)**2)
    f = d * pitch - np.maximum(t, 6.0)
    verts, faces, _, _ = measure.marching_cubes(f, 0.0, spacing=(pitch,) * 3)
    verts += lo
    ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(verts, faces))
    ms.apply_coord_taubin_smoothing(stepsmoothnum=20)
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=29000, preservetopology=True, qualitythr=0.5)
    m = ms.current_mesh(); sk = trimesh.Trimesh(m.vertex_matrix(), m.face_matrix(), process=False)
    trimesh.repair.fix_normals(sk)
    log(f'step8: skin {len(sk.faces)} triangles, watertight {sk.is_watertight}; thin (6 mm) at medial epicondyle, '
        f'lateral epicondyle, olecranon {marks.round(0).tolist()}')
    return sk, marks

def step9(M, sk):
    os.makedirs(MODELS, exist_ok=True)
    out = dict(M); out['skin'] = sk
    for n, m in out.items():
        m.export(os.path.join(MODELS, n + '.glb'))
        log(f'step9: {n}.glb {len(m.faces)} triangles, {os.path.getsize(os.path.join(MODELS, n + ".glb"))//1024} KB')

def step10(M, sk, Rf):
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from render_util import splat
    cols = [(0.92, 0.86, 0.70), (0.93, 0.45, 0.35), (0.6, 0.85, 0.6), (0.55, 0.7, 1.0), (1, 0.85, 0.1)]
    meshes = [M[n] for n in PARTS]
    flexed = [M['humerus_proximal'], M['humerus_distal'], M['ulna'].copy().apply_transform(Rf), M['radius'].copy().apply_transform(Rf)]
    fig, ax = plt.subplots(1, 4, figsize=(24, 10))
    for A, (v, t) in zip(ax[:2], [((0, 1, 0), 'AP (as scanned)'), ((-1, 0, 0), 'LATERAL (as scanned)')]):
        A.imshow(splat(meshes, cols, v, (0, 0, 1), px=0.2, npts=3000000)); A.set_title(t, fontsize=16); A.axis('off')
    A = ax[2]; A.imshow(splat(flexed, cols[:4], (-1, 0, 0), (0, 0, 1), px=0.25, npts=2500000)); A.set_title('LATERAL, bones at 130 deg', fontsize=16); A.axis('off')
    A = ax[3]; A.imshow(splat([sk], [(0.95, 0.78, 0.68)], (-1, 0, 0), (0, 0, 1), px=0.25, npts=2500000)); A.set_title('LATERAL, skin at 130 deg', fontsize=16); A.axis('off')
    fig.suptitle('Parts: beige humerus_proximal, red humerus_distal, green ulna, blue radius, yellow ulnar_nerve', fontsize=18)
    plt.tight_layout(); p = os.path.join(ROOT, 'docs', 'preview_parts.png'); plt.savefig(p, dpi=55); log('step10: saved', p)

def write_rig(side, ax, deg, fr, marks, red=None):
    rig = {
        'units': 'mm (divide by 1000 at load)', 'side': side,
        'axes': {'proximal': [0, 0, 1], 'posterior': [0, 1, 0], 'lateral': [1, 0, 0] if side == 'left' else [-1, 0, 0]},
        'flexionAxis': {'point': ax['C'].round(2).tolist(), 'direction': ax['a'].round(4).tolist(),
                        'method': 'capitellum sphere centre; direction perpendicular to humeral and ulnar shafts (trochlea not ossified)'},
        'capitellum': {'centre': ax['C'].round(2).tolist(), 'radius': round(ax['rc'], 2)},
        'forearmParts': ['ulna', 'radius'],
        'scannedFlexionDeg': round(ax['flex'], 1), 'skinFlexionDeg': 130,
        'forearmRotationToSkinPoseDeg': round(deg, 2),
        'fractureWidthMm': round(fr['width'], 1),
        'fracturePlane': {'point': fr['point'].round(2).tolist(), 'normal': fr['normal'].round(4).tolist()},
        'skinThinPoints': {'medialEpicondyle': marks[0].round(1).tolist(), 'lateralEpicondyle': marks[1].round(1).tolist(),
                           'olecranonAt130': marks[2].round(1).tolist()},
        'reduction': red,
        'note': 'Distal fragment, forearm and distal ulnar nerve are flexed into reduction (see reduction; prep_mesh step7b); '
                'forearm otherwise in the scanned pose. Rotate ulna+radius by forearmRotationToSkinPoseDeg about flexionAxis to match skin.glb.'}
    with open(os.path.join(MODELS, 'rig.json'), 'w') as f: json.dump(rig, f, indent=2)
    log('step6/7: wrote public/models/elbow/rig.json')

if __name__ == '__main__':
    what = sys.argv[1] if len(sys.argv) > 1 else 'split'
    if what == 'split':
        fused, radius = step1(); step2(fused)
        step3(guide=json.load(open(os.path.join(ROOT, 'tools', 'fracture_guide.json'))))
        fracture_png(os.path.join(ROOT, 'docs', 'fracture_cut.png'))
        log('STOP: check docs/fracture_cut.png, then run: python3 tools/prep_mesh.py finish')
    elif what == 'finish':
        M = step4() if '--skip4' not in sys.argv else load_fixed()
        side, post, lat = step5(M); ax = step6(M, lat)
        olec = olecranon_tip(M); T, red = step7b(M, ax); olec = trimesh.transform_points([olec], T)[0]
        fr = step7(M, ax)
        deg, Rf = forearm_rotation(ax, 130.0)
        sk, marks = step8(M, ax, Rf, olec=olec); step9(M, sk); write_rig(side, ax, deg, fr, marks, red); step10(M, sk, Rf)
    elif what == 'recut':   # redo only step 3 using the owner's lines in tools/fracture_guide.json
        step3(guide=json.load(open(os.path.join(ROOT, 'tools', 'fracture_guide.json'))))
        fracture_png(os.path.join(ROOT, 'docs', 'fracture_cut.png'))
