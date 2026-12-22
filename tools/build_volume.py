"""Phase 2: build the X-ray density volume for the simulated C-arm.

Bones in the 130 deg pose (ulna + radius rotated about the flexion axis, as rig.json says),
0.5 mm voxels, 8-bit, Hounsfield-coded like the CT in hakak01/hip-fracture-vr: HU = v*12 - 1000.
The browser turns HU into attenuation the same way as the hip simulator (bone boosted for a low-kV beam).
  cortex      outer shell of each bone: ~1.0 mm at metaphysis/epiphysis, ~2 mm on the shaft
  fossae      olecranon + coronoid fossae rebuilt with a 1 mm septum (missing in the scan) -> hourglass on true lateral
  inside      trabecular bone with texture near the joint, marrow (soft-tissue density) in the shaft
  soft tissue inside skin.glb, plus child-size arm and forearm cylinders (volume built from the old 10 mm shell;
              tools/build_skin.py now puts these same cylinders into skin.glb, so a rebuild gives the same outline),
              outline smoothed (4 mm); a 3.5 mm fat layer under the skin
The scanned bones are short (~9 cm each side of the elbow), so the humeral and forearm shafts are extended
straight (their own cross-section 4 mm before the cut end) until they leave the C-arm field.
The reduced fracture shows as a faint lucent line (no false cortex on the fracture surfaces).
Output: public/volume/elbow.raw.gz (x fastest, then y, then z) + public/volume/elbow.json
Run: python3 tools/build_volume.py, then ALWAYS tools/build_poses.py volume and pack: the app now uses one box per moving bone
(elbow movement); elbow.raw.gz itself is no longer loaded and not kept in git.
"""
import os, json, gzip
import numpy as np, trimesh
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS = os.path.join(ROOT, 'public', 'models', 'elbow')
OUT = os.path.join(ROOT, 'public', 'volume')
PITCH = 0.5          # mm
HU_STEP = 12          # HU per 8-bit step (v=0 is air, -1000 HU)
HU = dict(fat=-100, muscle=40, marrow=30, cancellous=250, cortex=1200)  # child: less mineralised than adult
V = {k: h + 1000 for k, h in HU.items()}  # work in HU+1000 so air = 0
FOREARM_LEN = 140    # mm from the capitellum: far enough to leave the field on AP/oblique views
BOX = dict(lo=[-22, -80, 20], hi=[66, 105, 180])  # mm, covers everything that can appear in the field
# metaphysis -> shaft blend (distance from capitellum centre, mm) per bone; None = all metaphysis/epiphysis
SHAFT_BLEND = dict(humerus=(38, 60), ulna=(28, 45), radius=(22, 40))

def log(*a): print(*a, flush=True)
def load(n): return trimesh.load(os.path.join(MODELS, n + '.glb'), force='mesh')
def smooth(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

def shaft(v, C, sel):
    """centroid + unit axis of the selected vertices, pointing away from the capitellum C"""
    s = v[sel]; c = s.mean(0); u = np.linalg.svd(s - c)[2][0]
    return c, (u if (c - C) @ u > 0 else -u)

def humerus_axis(hp, C):
    """humeral shaft axis from the scanned shaft only (z 120-155.5 mm: below where build_skin.py continues the bone)"""
    return shaft(hp, C, (hp[:, 2] > 120) & (hp[:, 2] < 155.5))

class Grid:
    def __init__(s, lo, hi):
        s.o = np.array(lo, float); s.n = np.ceil((np.array(hi) - s.o) / PITCH).astype(int)
    def pts(s, lo, hi):
        """voxel-centre points inside the sub-box [lo, hi) (index ranges), z,y,x array order"""
        ax = [s.o[i] + (np.arange(lo[i], hi[i]) + 0.5) * PITCH for i in range(3)]
        Z, Y, X = np.meshgrid(ax[2], ax[1], ax[0], indexing='ij')
        return np.c_[X.ravel(), Y.ravel(), Z.ravel()], Z.shape
    def sub(s, blo, bhi):
        lo = np.maximum(np.floor((np.asarray(blo) - s.o) / PITCH).astype(int) - 1, 0)
        hi = np.minimum(np.ceil((np.asarray(bhi) - s.o) / PITCH).astype(int) + 2, s.n)
        return lo, hi

def inside(g, mesh, ext=None):
    """bool grid (z,y,x): inside mesh. ext = (c, u, s_cut): beyond s_cut along u the cross-section at s_cut is extruded"""
    v = mesh.vertices; b0, b1 = v.min(0), v.max(0)
    if ext:
        c, u, sc = ext
        far = v[(v - c) @ u > sc - 6] + u * 400
        b0, b1 = np.minimum(b0, far.min(0)), np.maximum(b1, far.max(0))
    lo, hi = g.sub(b0, b1)
    P, shp = g.pts(lo, hi)
    if ext:
        t = (P - c) @ u; P = P - np.maximum(t - sc, 0)[:, None] * u
    ins = np.zeros(len(P), bool)
    for k in range(0, len(P), 1_000_000): ins[k:k + 1_000_000] = mesh.contains(P[k:k + 1_000_000])
    occ = np.zeros(g.n[::-1], bool)
    occ[lo[2]:hi[2], lo[1]:hi[1], lo[0]:hi[0]] = ins.reshape(shp)
    return occ

def cylinder(g, c, u, t0, t1, radius):
    """bool grid: within radius(t) of the line c + t*u, for t0 <= t <= t1 (computed slab by slab)"""
    occ = np.zeros(g.n[::-1], bool)
    for k in range(g.n[2]):
        P, shp = g.pts([0, 0, k], [g.n[0], g.n[1], k + 1])
        d = P - c; t = d @ u; r = np.linalg.norm(d - t[:, None] * u, axis=1)
        occ[k] = ((t >= t0) & (t <= t1) & (r <= radius(t))).reshape(shp[1:])
    return occ

def bone_density(occ, dist_c, blend, noise):
    """cortex shell + inner trabecular/marrow; dist_c = distance from capitellum (grid)"""
    d = ndimage.distance_transform_edt(occ, sampling=PITCH)           # depth below the bone surface, mm
    w = np.zeros_like(d, np.float32) if blend is None else smooth(*blend, dist_c).astype(np.float32)
    cort = 1.0 + 1.0 * w                                              # cortex thickness, mm (SPEC ~1 mm at metaphysis)
    inner = (1 - w) * (1000 + HU['cancellous'] * (1 + 0.25 * noise)) + w * V['marrow']
    return np.where(d <= cort, V['cortex'], inner).astype(np.float32) * occ

def fossae(occ_p, occ_d, g, lat, med_epi, lat_epi):
    """The scanned humerus has almost no bone between the olecranon and coronoid fossae (CT loses thin plates) and
    the fossae are shallow, so a true lateral shows no hourglass. Rebuild them in the X-ray volume only:
    fossa centre midway between the epicondyles (medial-lateral and height), width 45% of the epicondylar width,
    front and back of the bone from the convex hull of each axial slice. Fill the hull there, then carve two smooth
    cavities whose floors run along the medial-lateral (flexion) axis: olecranon fossa (posterior, ~15 mm tall) and
    coronoid fossa (anterior, ~11 mm), leaving a 1 mm septum. On a true lateral the floors are seen edge-on and draw
    the hourglass; off-lateral views blur it.
    Changes occ_p / occ_d in place (new bone goes to the nearer fragment, so the fracture line stays)."""
    from skimage.morphology import convex_hull_image
    H = occ_p | occ_d
    lo, hi = g.sub([-2, 30, 64], [48, 86, 112])
    sub = H[lo[2]:hi[2], lo[1]:hi[1], lo[0]:hi[0]]
    hull = np.zeros_like(sub)
    for k in range(sub.shape[0]):
        if sub[k].sum() > 20: hull[k] = convex_hull_image(sub[k])
    ax = [g.o[i] + (np.arange(lo[i], hi[i]) + 0.5) * PITCH for i in range(3)]
    Z, Y, X = np.meshgrid(ax[2], ax[1], ax[0], indexing='ij')
    ap = np.cross([0, 0, 1.0], lat)                                   # fossa frame: ml = lat, ap = posterior
    m = X * lat[0] + Y * lat[1]; a = X * ap[0] + Y * ap[1]
    me, le = np.asarray(med_epi), np.asarray(lat_epi)
    mc = (me @ lat + le @ lat) / 2; zw = (me[2] + le[2]) / 2; Wml = 0.45 * abs(le @ lat - me @ lat)
    core = hull & (np.abs(m - mc) < 0.3 * Wml) & (np.abs(Z - zw) < 3)
    a_f, a_b = np.percentile(a[core], 2), np.percentile(a[core], 98)
    a_s = a_f + 0.42 * (a_b - a_f)                                    # septum (coronoid fossa is the shallower one)
    log(f'fossa centre ML {mc:.1f} mm, z {zw:.1f} mm, width {Wml:.1f} mm, bone depth {a_b - a_f:.1f} mm')
    ole = ((a - (a_b + 1.5)) / (a_b + 1.5 - a_s - 0.5))**2 + ((Z - (zw + 1.5)) / 7.5)**2 + np.abs((m - mc) / (0.5 * Wml))**6 < 1
    cor = ((a - (a_f - 1.5)) / (a_s - 0.5 - a_f + 1.5))**2 + ((Z - zw) / 5.5)**2 + np.abs((m - mc) / (0.36 * Wml))**6 < 1
    slab = (np.abs(m - mc) < 0.52 * Wml) & (Z > zw - 7) & (Z < zw + 10) & hull
    new = (sub | slab) & ~ole & ~cor
    add = np.zeros_like(H); add[lo[2]:hi[2], lo[1]:hi[1], lo[0]:hi[0]] = new & ~sub
    rem = np.zeros_like(H); rem[lo[2]:hi[2], lo[1]:hi[1], lo[0]:hi[0]] = sub & ~new
    dp = ndimage.distance_transform_edt(~occ_p, sampling=PITCH); dd = ndimage.distance_transform_edt(~occ_d, sampling=PITCH)
    occ_p |= add & (dp <= dd); occ_d |= add & (dd < dp)
    occ_p &= ~rem; occ_d &= ~rem
    log(f'fossae: bone added {int(add.sum() * PITCH**3)} mm3, carved {int(rem.sum() * PITCH**3)} mm3')

def main():
    rig = json.load(open(os.path.join(MODELS, 'rig.json')))
    fa = rig['flexionAxis']; C = np.array(rig['capitellum']['centre'])
    Rf = trimesh.transformations.rotation_matrix(np.radians(rig['forearmRotationToSkinPoseDeg']), fa['direction'], fa['point'])
    M = {n: load(n) for n in ['humerus_proximal', 'humerus_distal', 'ulna', 'radius']}
    for n in rig['forearmParts']: M[n].apply_transform(Rf)
    skin = load('skin')
    g = Grid(BOX['lo'], BOX['hi'])
    log('grid', g.n.tolist(), f'{g.n.prod()/1e6:.1f} M voxels')

    # shaft axes and cut ends
    hp = M['humerus_proximal'].vertices
    ch, uh = humerus_axis(hp, C)
    ax = {}
    for n in ('ulna', 'radius'):
        v = M[n].vertices; ax[n] = shaft(v, C, np.linalg.norm(v - C, axis=1) > 35)
    def ext(n, c, u): return (c, u, ((M[n].vertices - c) @ u).max() - 4.0)

    # soft tissue: skin.glb + arm and forearm cylinders (child: ~52 mm arm, ~50 mm proximal forearm)
    soft = inside(g, skin)
    tC = (C - ch) @ uh                                                # capitellum level on the humeral axis
    soft |= cylinder(g, ch, uh, tC + 18, 1e3, lambda t: 17 + 9 * smooth(tC + 18, tC + 50, t))
    cf = (ax['ulna'][0] + ax['radius'][0]) / 2; uf = ax['ulna'][1] + ax['radius'][1]; uf /= np.linalg.norm(uf)
    tf = (C - cf) @ uf
    soft |= cylinder(g, cf, uf, tf + 22, tf + FOREARM_LEN + 40,
                     lambda t: 16 + 9 * smooth(tf + 22, tf + 50, t) - 4 * smooth(tf + 90, tf + 160, t))
    soft = ndimage.gaussian_filter(soft.astype(np.float32), 4.0 / PITCH) > 0.42   # smooth outline (skin.glb is lumpy)
    depth = ndimage.distance_transform_edt(soft, sampling=PITCH)
    vol = np.where(depth > 3.5, V['muscle'], V['fat']).astype(np.float32) * soft
    del depth
    log('soft tissue done')

    # trabecular texture (band-limited noise, unit std)
    rng = np.random.default_rng(7)
    def band(sig): n = ndimage.gaussian_filter(rng.standard_normal(g.n[::-1]).astype(np.float32), sig); return n / n.std()
    noise = band(0.7) + 0.6 * band(1.8); noise /= noise.std()
    zz, yy, xx = np.meshgrid(*[g.o[i] + (np.arange(g.n[i]) + 0.5) * PITCH for i in (2, 1, 0)], indexing='ij', sparse=True)
    dist_c = np.sqrt((xx - C[0])**2 + (yy - C[1])**2 + (zz - C[2])**2).astype(np.float32)

    # humerus: both pieces together (no cortex on the fracture surfaces), proximal shaft extended
    occ_p = inside(g, M['humerus_proximal'], ext('humerus_proximal', ch, uh))
    occ_d = inside(g, M['humerus_distal'])
    lat = np.array([fa['direction'][0], fa['direction'][1], 0.0]); lat /= np.linalg.norm(lat)  # same as js/carm.js
    tp = rig['skinThinPoints']; fossae(occ_p, occ_d, g, lat, tp['medialEpicondyle'], tp['lateralEpicondyle'])
    hum = bone_density(occ_p | occ_d, dist_c, SHAFT_BLEND['humerus'], noise)
    gap = (occ_d & (ndimage.distance_transform_edt(~occ_p, sampling=PITCH) < 0.6)) | \
          (occ_p & (ndimage.distance_transform_edt(~occ_d, sampling=PITCH) < 0.6))
    hum[gap] = np.minimum(hum[gap], V['marrow'] + 100)               # faint lucent fracture line
    vol = np.maximum(vol, hum); del hum, occ_p, occ_d, gap
    log('humerus done')
    for n in ('ulna', 'radius'):
        occ = inside(g, M[n], ext(n, ax[n][0], uf))                 # both extended along the forearm axis (parallel)
        vol = np.maximum(vol, bone_density(occ, dist_c, SHAFT_BLEND[n], noise))
        log(n, 'done')
    vol = ndimage.gaussian_filter(vol, 0.35)  # partial-volume softening (light: keeps thin cortex lines)
    v8 = np.clip(np.round(vol / HU_STEP), 0, 255).astype(np.uint8)

    os.makedirs(OUT, exist_ok=True)
    with gzip.open(os.path.join(OUT, 'elbow.raw.gz'), 'wb', 9) as f: f.write(v8.tobytes())  # z,y,x order = x fastest
    hdr = dict(file='elbow.raw.gz', dims=g.n.tolist(), order='x fastest, then y, then z', spacingMm=PITCH,
               originMm=g.o.tolist(), originIs='corner of voxel 0 (model frame of rig.json, mm)',
               encoding='HU = v*12 - 1000', huTissue=HU,
               pose=f"bones at {rig['skinFlexionDeg']} deg flexion (ulna+radius rotated {rig['forearmRotationToSkinPoseDeg']} deg about rig.flexionAxis)",
               note='humeral and forearm shafts extended straight beyond the scanned bone; soft tissue = skin.glb + arm/forearm cylinders',
               isocentreMm=np.round(np.mean([rig['skinThinPoints']['medialEpicondyle'], rig['skinThinPoints']['lateralEpicondyle']], 0), 1).tolist(),
               humeralAxis=np.round(uh, 4).tolist())
    json.dump(hdr, open(os.path.join(OUT, 'elbow.json'), 'w'), indent=1)
    log('saved', os.path.getsize(os.path.join(OUT, 'elbow.raw.gz')) // 1024, 'KB')

if __name__ == '__main__':
    main()
