"""Brachial artery (owner request). The scan has none: this one is drawn from published anatomy, normal course (not injured or tented).
  python3 tools/build_artery.py  -> public/models/elbow/artery.json: centre line (mm, model frame of rig.json) for each 10 deg of flexion;
                                    js/artery.js makes the tube. Prints the checks. About 40 s. Run after build_poses.py skins.
Course: medial to the humerus in the arm, spirals to the front, midway between the epicondyles at the elbow, on brachialis; divides at the
radial neck (Javaid 2023, doi:10.47391/JPMA.6563); only the first ~25 mm of the radial and ulnar arteries are drawn.
Distance from the bone at 0/30/60/90/110 deg, adults: 12.2/17.7/21.2/21.7/21.2 mm in front of the coronoid fossa, 16.7/18.7/21.4/22.8/24.7 mm
in front of the ulna 15 mm distal to the coronoid tip; 4.5 mm lateral to the fossa (Enad 2011, Arthroscopy 27, abstract SS-49).
SCALE makes them child size (arm ~170 mm round, adult ~290). No measurements in children were found.
Width: lumen 2.8 mm at 6 years (Hopkins 2015, J Appl Physiol, PMID 26251515) + wall = 3.2 mm."""
import os, sys, json
from multiprocessing import get_context
import numpy as np, trimesh
from scipy import ndimage
from scipy.interpolate import PchipInterpolator
from scipy.optimize import least_squares
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_volume as bv, build_poses as bp

SCALE, R_MAIN = 0.6, 1.6
RADII = dict(brachial=[1.7, R_MAIN], radial=[1.2, 1.1], ulnar=[1.35, 1.25])     # outer radius (mm), first and last point
AT = [0, 30, 60, 90, 110, 140]                                                  # flexion. 140 was not measured: less, as both limbs of the artery share the narrow crook
FOSSA = SCALE * np.array([12.2, 17.7, 21.2, 21.7, 21.2, 14.0]); ULNA = SCALE * np.array([16.7, 18.7, 21.4, 22.8, 24.7, 8.0])
COVER, OFF_BONE, BEND = 2.5, 4.0, 5.0                                           # tissue left between the artery and the skin / any bone; tightest bend, radius (mm)
S_FIX, STEP = 34.0, 2.0                                                         # above this level (mm over the capitellum) it does not move
# arm part, humerus frame: s = proximal, l = lateral, a = anterior (mm from the capitellum centre); in front of the ulnar nerve, not medial to it
ARM = np.array([[146, -27, -6], [120, -24.5, -3.5], [95, -22, -1], [70, -20.2, 2], [50, -18.2, 5.2], [S_FIX, -16.2, 7.5]], float)
MID_L, FOSSA_S = -8.0, 12.6                                                     # in front of the fossa: just lateral to its centre, fossa level
BIF = [24.0, -8.0]                                                              # division: t = distal along the forearm, r = radial (radial neck)
STUB = dict(radial=[[36, -3.5, 8.5], [50, 0.5, 8]], ulnar=[[36, -11, 5], [50, -12, -1]])                          # t, r, v = volar


def frames(r):
    C = np.array(r['capitellum']['centre']); n = bp.unit(r['flexionAxis']['direction'])
    uh = bp.unit(r['motion']['humerusDir']); la = bp.unit(n - uh * (n @ uh)); an = np.cross(uh, la); an *= -np.sign(an[1])
    uf = bp.unit(r['motion']['forearmDir']); vo = bp.unit(np.cross(n, uf)); vo *= np.sign(vo @ uh); ra = np.cross(uf, vo); ra *= np.sign(ra @ n)
    return C, np.array([uh, la, an]), np.array([uf, ra, vo])

class Dist:
    """distance to a closed mesh on a grid of H mm, + outside"""
    def __init__(s, m, lo, hi, H):
        s.o, s.H = lo, H; N = np.ceil((hi - lo) / s.H).astype(int); vx = m.voxelized(s.H); f = ndimage.binary_fill_holes(vx.matrix)
        q = np.round((np.argwhere(f) * s.H + vx.transform[:3, 3] - lo) / s.H).astype(int); q = q[np.all((q >= 0) & (q < N), 1)]
        g = np.zeros(N, bool); g[tuple(q.T)] = True
        s.d = ndimage.gaussian_filter((ndimage.distance_transform_edt(~g) - ndimage.distance_transform_edt(g)) * s.H, 0.6)
    def __call__(s, p): return ndimage.map_coordinates(s.d, ((p - s.o) / s.H).T, order=1, mode='nearest')

def resample(p, n):
    t = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]; return PchipInterpolator(t, p)(np.linspace(0, t[-1], n))


BOX = np.array([-25., -25., 15.]), np.array([70., 95., 235.])                    # room for the artery in every pose
def bone(k):                                                                     # humerus, or a forearm bone in the scanned pose: made once
    m = trimesh.util.concatenate([bv.load('humerus_proximal'), bv.load('humerus_distal')]) if k == 'humerus' else bv.load(k)
    return k, Dist(m, *(BOX if k == 'humerus' else (np.array([-45., -45., 0.]), np.array([70., 80., 105.]))), 0.7)

def one(job):
    flex, (hum, uln, rad) = job; r = bp.rig(); C, H, U = frames(r); T = bp.F(r, flex); Ti = np.linalg.inv(T); tp = trimesh.transform_points
    d = np.load(os.path.join(bp.WORK, f'{flex:03d}.npz')); skin = Dist(trimesh.Trimesh(d['v'], d['f'], process=False), *BOX, 1.0)
    arm = lambda q: C + np.asarray(q, float) @ H
    fore = lambda q: tp(np.atleast_2d(C + np.asarray(q, float) @ U), T)
    inF = lambda p: (tp(p, Ti) - C) @ U.T
    want_f, want_u = np.interp(flex, AT, FOSSA) + R_MAIN, np.interp(flex, AT, ULNA) + R_MAIN
    # ---- arm part (always the same), then a first guess across the elbow
    s = np.arange(ARM[0, 0], S_FIX - 0.1, -STEP); top = arm(np.c_[s, PchipInterpolator(ARM[::-1, 0], ARM[::-1, 1:])(s)])
    bif = fore([*BIF, max(want_u - 6, 3)])[0]; crook = bp.unit(H[2] * 1.0 + (T[:3, :3] @ U[2]))                    # out of the crook of the elbow
    mid = C + H[1] * MID_L + H[0] * 5 + crook * 13
    NM = 24; body = resample(np.array([top[-1], (top[-1] + mid) / 2, mid, (mid + bif) / 2, bif]), NM + 1)[1:]
    NS = 13; stubs = {k: resample(np.vstack([bif, fore(q)]), NS + 1)[1:] for k, q in STUB.items()}; ends = {k: fore(q) for k, q in STUB.items()}
    x0 = np.vstack([body, stubs['radial'], stubs['ulnar']])
    def split(x): p = x.reshape(*x.shape[:-1], -1, 3); return p[..., :NM, :], p[..., NM:NM + NS, :], p[..., NM + NS:, :]
    move = lambda M, p: p @ M[:3, :3].T + M[:3, 3]
    at = lambda D, p: D(p.reshape(-1, 3)).reshape(p.shape[:-1])
    def bones(p): q = move(Ti, p); return np.minimum(at(hum, p), np.minimum(at(uln, q), at(rad, q)))
    def clear(p, mm): return np.concatenate([2.0 * np.maximum(0, mm + OFF_BONE - bones(p)), 3.0 * np.maximum(0, mm + COVER + at(skin, p))], -1)
    def soft(v, d, w): k = np.exp(-(d - d.min(-1, keepdims=True)) / w); return (k * v).sum(-1) / k.sum(-1)                        # v where d is smallest
    def measure(b):
        a = (b - C) @ H.T; h = at(hum, b); e = b[..., -10:, :]; f = (move(Ti, e) - C) @ U.T
        fos = soft(h, h + 3 * np.maximum(0, np.abs(a[..., 0] - FOSSA_S) - 6), 0.5)                                                # closest to the humerus, near the fossa
        return fos, soft(at(uln, move(Ti, e)), (f[..., 0] - 21) ** 2, 4.0), soft(a[..., 1], np.hypot(a[..., 0] - FOSSA_S, a[..., 2] - 10), 1.0), f[..., -1, :]
    def res(x):                                                       # x: one line set, or many at once (rows)
        b, ra, ul = split(x); cat = lambda *q: np.concatenate([np.broadcast_to(v, (*x.shape[:-1], *v.shape[-2:])) for v in q], -2)
        fos, un, ml, fb = measure(b); d1 = lambda q: np.diff(q, axis=-2); flat = lambda q: q.reshape(*x.shape[:-1], -1)
        seg = lambda q: np.diff(np.linalg.norm(d1(q), axis=-1), axis=-1)
        lr, lu = cat(top[-3:], b, ra), cat(b[..., -1:, :], ul)
        def tight(q): v = d1(q); n = np.linalg.norm(v, axis=-1); return 1.5 * np.maximum(0, BEND * np.linalg.norm(d1(v), axis=-1) / (n[..., 1:] * n[..., :-1]) - 1)
        one = np.stack([fos - want_f, 0.6 * (un - want_u), 0.5 * (ml - MID_L), fb[..., 0] - BIF[0], 0.6 * (fb[..., 1] - BIF[1])], -1)
        return np.concatenate([1.6 * flat(np.diff(lr, 2, axis=-2)), 1.6 * flat(np.diff(lu, 2, axis=-2)), seg(lr[..., 2:3 + NM, :]), seg(cat(b[..., -1:, :], ra)), seg(lu),
            tight(lr), tight(lu), 0.12 * np.linalg.norm(d1(lr), axis=-1),   # the last one: no spare loops
            clear(b, R_MAIN), clear(ra, 1.2), clear(ul, 1.3), one, 0.5 * (ra[..., -1, :] - ends['radial'][-1]), 0.5 * (ul[..., -1, :] - ends['ulnar'][-1]),
            0.15 * (ra[..., NS // 2, :] - ends['radial'][0]), 0.3 * (ul[..., NS // 2, :] - ends['ulnar'][0])], -1)
    e = 1e-3
    def jac(x): D = np.eye(len(x)) * e; return ((res(x + D) - res(x - D)) / (2 * e)).T
    x = least_squares(res, x0.ravel(), jac=jac, method='trf', max_nfev=150).x
    b, ra, ul = split(x); fos, un, ml, _ = measure(b); full = np.vstack([top, b]); q = tp(full, Ti)
    L = lambda p: float(np.linalg.norm(np.diff(p, axis=0), axis=1).sum())
    def bend(p): v = np.diff(p, axis=0); u = v / np.linalg.norm(v, axis=1)[:, None]; an = np.arccos(np.clip((u[1:] * u[:-1]).sum(1), -1, 1)); return float((np.linalg.norm(v, axis=1)[1:] / np.maximum(an, 1e-6)).min())
    c = np.vstack([full, ra]); i = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]; D = np.linalg.norm(c[:, None] - c[None], axis=2)[np.abs(i[:, None] - i[None]) > 14]
    al = np.vstack([full, ra, ul]); rr = np.r_[np.full(len(full), R_MAIN), np.full(NS, 1.2), np.full(NS, 1.3)]; qa = tp(al, Ti)
    v = np.diff(c, axis=0); v /= np.linalg.norm(v, axis=1)[:, None]
    rep = dict(flex=flex, turn=float(np.degrees(np.arccos(np.clip((v[1:] * v[:-1]).sum(1), -1, 1))).sum()), itself=float(D.min()) - 2 * R_MAIN, humerus=float(fos) - R_MAIN, want=want_f - R_MAIN, ulna=float(un) - R_MAIN, wantU=want_u - R_MAIN,
               boneMin=float((np.minimum(hum(al), np.minimum(uln(qa), rad(qa))) - rr).min()), skinMin=float((-skin(al) - rr).min()), midL=float(ml),
               length=L(full), bendR=min(bend(np.vstack([full, ra])), bend(np.vstack([b[-1:], ul]))), step=float(np.linalg.norm(np.diff(full, axis=0), axis=1).max()))
    # full pronation / supination turns the radius under it: still clear?
    rep['radiusTurned'] = min(float((rad(tp(al, np.linalg.inv(T @ bp.P(r, z)))) - rr).min()) for z in (-80, -40, 40, 80))
    return dict(brachial=full, radial=np.vstack([b[-1:], ra]), ulnar=np.vstack([b[-1:], ul])), rep


if __name__ == '__main__':
    which = [int(x) for x in sys.argv[1:]] or bp.FLEX                              # with numbers: only a test, nothing saved
    with get_context('spawn').Pool(4) as p:
        B = dict(p.map(bone, ['humerus', 'ulna', 'radius'], chunksize=1)); out = p.map(one, [(f, (B['humerus'], B['ulna'], B['radius'])) for f in which], chunksize=1)
    for i, (_, m) in enumerate(out):
        m['move'] = 0 if not i else max(float(np.linalg.norm(out[i][0][k] - out[i - 1][0][k], axis=1).max()) for k in RADII)
        print(' '.join(f'{k} {float(v):.1f}' if k != 'flex' else f'{k} {v}' for k, v in m.items()))
    if which != bp.FLEX: sys.exit()
    line = lambda q: [round(float(x), 2) for x in q.ravel()]
    p = os.path.join(bv.MODELS, 'artery.json')
    json.dump(dict(units='mm, model frame of rig.json', note='made by tools/build_artery.py (sources there). Centre lines x, y, z, x, y, z ...; one per flexion step. radiusMm = first, last point',
                   flexionDeg=bp.FLEX, branches=[dict(name=k, radiusMm=v, lines=[line(o[k]) for o, _ in out]) for k, v in RADII.items()]), open(p, 'w'), separators=(',', ':'))
    print(os.path.getsize(p) // 1024, 'KB')
