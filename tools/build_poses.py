"""Elbow movement (owner request): everything the app needs to bend / straighten the elbow and to pronate / supinate.
  python3 tools/build_poses.py rig      -> "motion" in public/models/elbow/rig.json (axes, ranges, bone lines)
  python3 tools/build_poses.py skins    -> tools/work/poses/*.npz: skin and soft-tissue depth, one per 10 deg of flexion
  python3 tools/build_poses.py volume   -> public/volume/{humerus,ulna,radius}.raw.gz: X-ray bones, one box per moving part
  python3 tools/build_poses.py pack     -> public/models/elbow/skin_poses.bin.gz, public/volume/soft.raw.gz, public/volume/elbow.json
Movement (scanned pose -> any pose), the same in public/js/motion.js:
  ulna   = F(flexion);  radius and hand = F(flexion) * P(rotation)
  F  from the scanned 70 deg to more flexion: about rig.flexionAxis (as before: the 130 deg pose does not change).
     Towards extension: about the same centre (capitellum), axis tilted VALGUS_DEG, so that the straight elbow has a normal child's
     valgus. flexionAxis was fitted perpendicular to both shafts, which alone would give 0 deg (check_ap_extended.py).
     Result: humerus-elbow-wrist angle 10 deg, ulnar shaft 12 deg. Healthy children: mean 12.0 (1-24) and 14.6 (4-28) deg
     (Hasegawa et al. 2017, JB JS Open Access 2:e0012, doi:10.2106/JBJS.OA.16.00012).
  P  about the line from the centre of the radial head to 2 mm radial of the centre of the ulnar head
     (Oki et al. 2019, Surg Radiol Anat 41:423, doi:10.1007/s00276-018-2131-0). + = pronation, 0 = mid-prone (as scanned).
  Ranges: flexion 0-140 (SPEC: up to 140), pronation 80 / supination 80 (75 / 80 at the wrist: Amis & Miller 1982, Clin Rheum Dis 8:571).
Units mm, model frame of rig.json. Run after build_skin.py."""
import sys, os, json, gzip
from multiprocessing import get_context
import numpy as np, trimesh
from scipy import ndimage
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_volume as bv
TR = trimesh.transformations
RIG = os.path.join(bv.MODELS, 'rig.json'); WORK = os.path.join(bv.ROOT, 'tools', 'work', 'poses')
VALGUS_DEG = 14.0
FLEX = list(range(0, 141, 10))
SOFT = dict(lo=[-34, -101, -1], n=[41, 72, 63], step=3.0, range=16.0)   # soft-tissue depth map: mm below the skin, +-range -> 0..255


def rig(): return json.load(open(RIG))
def unit(v): v = np.asarray(v, float); return v / np.linalg.norm(v)

def F(r, flex):
    m = r['motion']; a = r['flexionAxis']['direction'] if flex >= m['scannedFlexionDeg'] else m['extensionAxis']
    return TR.rotation_matrix(np.radians(m['scannedFlexionDeg'] - flex), a, r['flexionAxis']['point'])
def P(r, rot):
    a = r['motion']['forearmAxis']; return TR.rotation_matrix(np.radians(rot), a['direction'], a['point'])


def do_rig():
    r = rig(); C = np.array(r['flexionAxis']['point']); n = unit(r['flexionAxis']['direction'])
    M = {k: bv.load(k) for k in ('humerus_proximal', 'ulna', 'radius')}
    _, uh = bv.humerus_axis(M['humerus_proximal'].vertices, C)
    def shaft(v): d = np.linalg.norm(v - C, axis=1); return bv.shaft(v, C, (d > 35) & (d < 90))[1]
    uf = unit(shaft(M['ulna'].vertices) + shaft(M['radius'].vertices)); ant = np.cross(n, uf); ant *= np.sign(ant @ uh)   # radial side
    def ring(m, s):                                               # centre and half-width of the cross-section s mm from the capitellum
        q = m.section(uf, C + uf * s).vertices - C; a = [((q @ e).min(), (q @ e).max()) for e in (n, ant)]
        return C + uf * s + n * sum(a[0]) / 2 + ant * sum(a[1]) / 2, max(np.ptp(a[0]), np.ptp(a[1])) / 2
    head, ulnar_head = ring(M['radius'], 14)[0], ring(M['ulna'], 144)[0] + 2.0 * ant
    al = np.radians(VALGUS_DEG); f = lambda v, k=3: [round(float(x), k) for x in v]
    r['motion'] = dict(
        scannedFlexionDeg=round(r['skinFlexionDeg'] + r['forearmRotationToSkinPoseDeg'], 2), flexionDeg=[0, 140], rotationDeg=[-80, 80],
        extensionAxis=f(unit(np.cos(al) * n + np.sin(al) * uh), 5),
        forearmAxis=dict(point=f(head), direction=f(unit(ulnar_head - head), 5)), forearmDir=f(uf, 5), humerusDir=f(uh, 5),
        lines={k: [f([*c, w], 1) for c, w in (ring(M[k], s) for s in range(30, 146, 12))] for k in ('ulna', 'radius')},
        note='tools/build_poses.py; scanned pose. rotation + = pronation. lines = bone centre x, y, z + half-width (mm), 30-138 mm from the capitellum')
    json.dump(r, open(RIG, 'w')); print(json.dumps(r['motion'])[:900])


def soft_map(sk):
    """depth below the skin (mm, - = outside) on the coarse grid: inside test on 1 mm voxels, two distance maps"""
    lo, n, h = np.array(SOFT['lo'], float), np.array(SOFT['n']), SOFT['step']
    pad = 18; o = lo - pad; N = (n * h + 2 * pad).astype(int)
    vx = sk.voxelized(1.0); full = ndimage.binary_fill_holes(vx.matrix); full &= ~vx.matrix | ndimage.binary_erosion(full)
    c0 = vx.transform[:3, 3]; idx = np.argwhere(full); q = np.round(idx + c0 - o).astype(int);   # voxel centres = o + index
    q = q[np.all((q >= 0) & (q < N), 1)]
    m = np.zeros(N, bool); m[q[:, 0], q[:, 1], q[:, 2]] = True
    d = ndimage.distance_transform_edt(m) - ndimage.distance_transform_edt(~m)
    d = ndimage.gaussian_filter(d, 0.7)
    ax = [lo[i] + (np.arange(n[i]) + 0.5) * h - o[i] for i in range(3)]
    s = ndimage.map_coordinates(d, np.meshgrid(*ax, indexing='ij'), order=1)
    s8 = np.clip(np.round((s / SOFT['range'] + 1) * 127.5), 0, 255).astype(np.uint8).transpose(2, 1, 0)       # z, y, x = x fastest
    return s8

def soft_bytes(flex):
    d = np.load(os.path.join(WORK, f'{flex:03d}.npz')); return soft_map(trimesh.Trimesh(d['v'], d['f'], process=False)).tobytes()

def one_skin(flex):
    import build_skin as bs                                       # sets bv.PITCH = 1 mm
    r = rig(); T = F(r, flex)
    sk = bv.load('skin') if flex == r['skinFlexionDeg'] else bs.main(T)
    os.makedirs(WORK, exist_ok=True)
    np.savez_compressed(os.path.join(WORK, f'{flex:03d}.npz'), v=np.asarray(sk.vertices), f=np.asarray(sk.faces))
    print('pose', flex, len(sk.faces), 'triangles, watertight', sk.is_watertight, 'parts', len(sk.split(only_watertight=False)), flush=True)

def do_skins(which):
    # about 5 GB of memory each
    with get_context('spawn').Pool(2, maxtasksperchild=1) as p: p.map(one_skin, which, chunksize=1)


def do_volume():
    """as build_volume.py main(): same cortex, inside, fossae, fracture line; but one box per bone, forearm in the 130 deg pose"""
    r = rig(); C = np.array(r['capitellum']['centre']); fa = r['flexionAxis']; T = F(r, r['skinFlexionDeg'])
    M = {n: bv.load(n) for n in ('humerus_proximal', 'humerus_distal', 'ulna', 'radius')}
    for n in ('ulna', 'radius'): M[n].apply_transform(T)
    g = bv.Grid(bv.BOX['lo'], bv.BOX['hi']); V = bv.V
    ch, uh = bv.humerus_axis(M['humerus_proximal'].vertices, C)
    rng = np.random.default_rng(7)
    def band(sig): n = ndimage.gaussian_filter(rng.standard_normal(g.n[::-1]).astype(np.float32), sig); return n / n.std()
    noise = band(0.7) + 0.6 * band(1.8); noise /= noise.std()
    zz, yy, xx = np.meshgrid(*[g.o[i] + (np.arange(g.n[i]) + 0.5) * bv.PITCH for i in (2, 1, 0)], indexing='ij', sparse=True)
    dist_c = np.sqrt((xx - C[0])**2 + (yy - C[1])**2 + (zz - C[2])**2).astype(np.float32)
    parts = {}
    def store(name, vol):                                         # crop, with muscle just outside the bone (so its edge is as sharp as before)
        occ = vol > 0; near = ndimage.binary_dilation(occ, iterations=4)
        v = ndimage.gaussian_filter(np.where(occ, np.maximum(vol, V['muscle']), V['muscle'] * near).astype(np.float32), 0.35)
        w = np.argwhere(near); lo, hi = np.maximum(w.min(0) - 2, 0), np.minimum(w.max(0) + 3, near.shape)
        v = np.clip(np.round(v[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]] / bv.HU_STEP), 0, 255).astype(np.uint8)
        p = os.path.join(bv.OUT, name + '.raw.gz')
        with gzip.GzipFile(p, 'wb', 9, mtime=0) as f: f.write(v.tobytes())
        parts[name] = dict(file=name + '.raw.gz', dims=[int(x) for x in v.shape[::-1]], originMm=(g.o + lo[::-1] * bv.PITCH).tolist())
        print(name, parts[name], os.path.getsize(p) // 1024, 'KB', flush=True)
    hpv = M['humerus_proximal'].vertices
    occ_p = bv.inside(g, M['humerus_proximal'], (ch, uh, ((hpv - ch) @ uh).max() - 4.0)); occ_d = bv.inside(g, M['humerus_distal'])
    lat = unit([fa['direction'][0], fa['direction'][1], 0.0]); tp = r['skinThinPoints']
    bv.fossae(occ_p, occ_d, g, lat, tp['medialEpicondyle'], tp['lateralEpicondyle'])
    hum = bv.bone_density(occ_p | occ_d, dist_c, bv.SHAFT_BLEND['humerus'], noise)
    gap = (occ_d & (ndimage.distance_transform_edt(~occ_p, sampling=bv.PITCH) < 0.6)) | (occ_p & (ndimage.distance_transform_edt(~occ_d, sampling=bv.PITCH) < 0.6))
    hum[gap] = np.minimum(hum[gap], V['marrow'] + 100)
    store('humerus', hum); del hum, occ_p, occ_d, gap
    for n in ('ulna', 'radius'): store(n, bv.bone_density(bv.inside(g, M[n]), dist_c, bv.SHAFT_BLEND[n], noise))
    json.dump(parts, open(os.path.join(WORK, 'parts.json'), 'w'))


def do_pack():
    # skins: vertices renumbered by first use, 16-bit steps from vertex to vertex, triangle numbers counted back from the newest vertex
    bufs, poses = [], []
    lo, step = np.array([-140.0, -260.0, -240.0]), 0.01
    for flex in FLEX:
        d = np.load(os.path.join(WORK, f'{flex:03d}.npz'))
        if flex == rig()['skinFlexionDeg']: continue               # that one is skin.glb
        v, f = d['v'], d['f']
        key = np.floor((v[f].mean(1) - v.min(0)) / 6).astype(int); f = f[np.lexsort((key[:, 0], key[:, 1], key[:, 2]))]
        order = list(dict.fromkeys(f.ravel().tolist())); new = np.empty(len(v), int); new[order] = np.arange(len(order)); f = new[f]; v = v[order]
        q = np.round((v - lo) / step).astype(int); assert q.min() >= 0 and q.max() < 65536
        dv = np.diff(q, axis=0, prepend=0).astype(np.int16).astype(np.uint16).T.ravel()
        flat = f.ravel(); top = np.maximum.accumulate(np.r_[-1, flat[:-1]]) + 1; back = (top - flat).astype(np.uint16)
        for a in (dv, back): bufs += [(a & 255).astype(np.uint8).tobytes(), (a >> 8).astype(np.uint8).tobytes()]
        poses.append(dict(flex=flex, vertices=len(v), triangles=len(f)))
    p = os.path.join(bv.MODELS, 'skin_poses.bin.gz')
    with gzip.GzipFile(p, 'wb', 9, mtime=0) as fo: fo.write(b''.join(bufs))
    r = rig(); r['motion']['skins'] = dict(file='skin_poses.bin.gz', originMm=lo.tolist(), stepMm=step, poses=poses); json.dump(r, open(RIG, 'w'))
    print('skins', os.path.getsize(p) // 1024, 'KB')
    s = os.path.join(bv.OUT, 'soft.raw.gz')
    with gzip.GzipFile(s, 'wb', 9, mtime=0) as fo:
        with get_context('spawn').Pool(4) as pool: fo.write(b''.join(pool.map(soft_bytes, FLEX, chunksize=1)))
    print('soft', os.path.getsize(s) // 1024, 'KB')
    hp = os.path.join(bv.OUT, 'elbow.json'); h = json.load(open(hp))
    keep = {k: h[k] for k in ('order', 'encoding', 'huTissue', 'isocentreMm', 'humeralAxis')}
    keep.update(spacingMm=bv.PITCH, bones=json.load(open(os.path.join(WORK, 'parts.json'))),
                soft=dict(file='soft.raw.gz', dims=SOFT['n'], originMm=SOFT['lo'], spacingMm=SOFT['step'], rangeMm=SOFT['range'], flexionDeg=FLEX, fatMm=3.5),
                pose='ulna and radius boxes: 130 deg flexion, mid-prone (js/motion.js moves them)',
                note='made by tools/build_poses.py. originMm = corner of voxel 0 (model frame of rig.json). soft: depth below the skin, 0..255 = -range..+range mm, one map per flexion')
    json.dump(keep, open(hp, 'w'), indent=1)


if __name__ == '__main__':
    a = sys.argv[1]
    if a == 'skins': do_skins([int(x) for x in sys.argv[2:]] or FLEX)
    else: dict(rig=do_rig, volume=do_volume, pack=do_pack)[a]()
