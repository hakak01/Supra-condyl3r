"""One-off check picture for the owner: the reduced bones with the elbow straightened (0 deg), X-rayed as a true AP
of the distal humerus, so coronal alignment (Baumann's angle) can be judged the usual way.
- Same bone and soft-tissue model as build_volume.py, same attenuation and image processing as public/js/drr.js.
- Parallel beam (no magnification differences), beam perpendicular to the humeral shaft and to the flexion axis.
- The forearm is straightened about the trainer's flexion axis (rig.json). That axis was fitted perpendicular to the
  scanned humeral and ulnar shafts (the trochlea is not ossified), so the carrying angle here is 0 BY CONSTRUCTION:
  judge the humerus, not the forearm.
Left panel: whole elbow. Right panel: same view without the radius and ulna, with the humeral shaft axis.
Writes docs/ap_extended.png.  Run: python3 tools/check_ap_extended.py"""
import os, sys, json
import numpy as np, trimesh
from scipy import ndimage
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_volume import (humerus_axis, PITCH, V, HU, SHAFT_BLEND, MODELS, ROOT, Grid, inside, cylinder, bone_density, fossae,
                          shaft, smooth, load, log)

SIZE = 512
MM_PX = 230.0 / SIZE * 0.62          # detector pixel (9-inch, 512 px) seen at the isocentre (SOD/SID = 0.62): 0.279 mm
P = dict(target=0.45, ref=0.35, glare=0.1, glareR=25, blur=1, sharp=1.2, sharpR=3, gamma=1.1, white=0.96, noise=0.03)
MU_W, BONE_GAIN = 0.02, 4.0          # per mm, as drr.js

def unit(v): v = np.asarray(v, float); return v / np.linalg.norm(v)

def main():
    rig = json.load(open(os.path.join(MODELS, 'rig.json')))
    fa = rig['flexionAxis']; a = unit(fa['direction']); C = np.array(rig['capitellum']['centre'])
    tp = rig['skinThinPoints']; med, lat_e = np.array(tp['medialEpicondyle']), np.array(tp['lateralEpicondyle'])
    M = {n: load(n) for n in ['humerus_proximal', 'humerus_distal', 'ulna', 'radius']}
    hp = M['humerus_proximal'].vertices
    ch, uh = humerus_axis(hp, C)

    # straighten the elbow about the trainer's flexion axis (sign chosen so the forearm ends up in line)
    ul = M['ulna'].vertices; _, uf0 = shaft(ul, C, np.linalg.norm(ul - C, axis=1) > 35)
    Rs = [trimesh.transformations.rotation_matrix(np.radians(s * rig['scannedFlexionDeg']), a, fa['point']) for s in (1, -1)]
    R = min(Rs, key=lambda r: uh @ (r[:3, :3] @ uf0))
    for n in ('ulna', 'radius'): M[n].apply_transform(R)
    ax = {}
    for n in ('ulna', 'radius'):
        v = M[n].vertices; ax[n] = shaft(v, C, np.linalg.norm(v - C, axis=1) > 35)
    cf = (ax['ulna'][0] + ax['radius'][0]) / 2; uf = unit(ax['ulna'][1] + ax['radius'][1])
    log(f'elbow straightened: angle between humeral and forearm axes {np.degrees(np.arccos(np.clip(-uh @ uf, -1, 1))):.1f} deg')

    # beam frame: ex lateral (flexion axis without its shaft part), ez proximal (humeral shaft), ey = beam
    iso = (med + lat_e) / 2
    ex = unit(a - (a @ uh) * uh); ez = uh; ey = np.cross(ez, ex)
    half = np.array([SIZE / 2 * MM_PX + 3, 38.0, SIZE / 2 * MM_PX + 3])
    corners = np.array([iso + sx * half[0] * ex + sy * half[1] * ey + sz * half[2] * ez
                        for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)])
    g = Grid(corners.min(0), corners.max(0))
    log('grid', g.n.tolist(), f'{g.n.prod()/1e6:.1f} M voxels')

    # soft tissue: arm and forearm cylinders + a capsule across the epicondyles, smoothed, 3.5 mm fat layer
    tC = (C - ch) @ uh; tf = (C - cf) @ uf; te = unit(lat_e - med)
    soft = cylinder(g, ch, uh, tC - 15, 1e3, lambda t: 20 + 6 * smooth(tC + 10, tC + 50, t))
    soft |= cylinder(g, cf, uf, tf - 15, tf + 400,
                     lambda t: 19 + 5 * smooth(tf + 15, tf + 50, t) - 4 * smooth(tf + 90, tf + 160, t))
    soft |= cylinder(g, med, te, -11, np.linalg.norm(lat_e - med) + 11, lambda t: 11.0)
    soft = ndimage.gaussian_filter(soft.astype(np.float32), 4.0 / PITCH) > 0.42
    depth = ndimage.distance_transform_edt(soft, sampling=PITCH)
    vol = np.where(depth > 3.5, V['muscle'], V['fat']).astype(np.float32) * soft
    del depth, soft

    rng = np.random.default_rng(7)
    def band(sig): n = ndimage.gaussian_filter(rng.standard_normal(g.n[::-1]).astype(np.float32), sig); return n / n.std()
    noise = band(0.7) + 0.6 * band(1.8); noise /= noise.std()
    zz, yy, xx = np.meshgrid(*[g.o[i] + (np.arange(g.n[i]) + 0.5) * PITCH for i in (2, 1, 0)], indexing='ij', sparse=True)
    dist_c = np.sqrt((xx - C[0])**2 + (yy - C[1])**2 + (zz - C[2])**2).astype(np.float32)
    def ext(n, c, u): return (c, u, ((M[n].vertices - c) @ u).max() - 4.0)

    # humerus exactly as build_volume.py (shaft extended, fossae rebuilt, faint fracture line)
    occ_p = inside(g, M['humerus_proximal'], ext('humerus_proximal', ch, uh))
    occ_d = inside(g, M['humerus_distal'])
    lat = np.array([a[0], a[1], 0.0]); lat /= np.linalg.norm(lat)
    fossae(occ_p, occ_d, g, lat, med, lat_e)
    hum = bone_density(occ_p | occ_d, dist_c, SHAFT_BLEND['humerus'], noise)
    gap = (occ_d & (ndimage.distance_transform_edt(~occ_p, sampling=PITCH) < 0.6)) | \
          (occ_p & (ndimage.distance_transform_edt(~occ_d, sampling=PITCH) < 0.6))
    hum[gap] = np.minimum(hum[gap], V['marrow'] + 100)
    vol = np.maximum(vol, hum); del hum, occ_p, occ_d, gap
    vol_h = ndimage.gaussian_filter(vol, 0.35)                        # humerus only (right panel)
    for n in ('ulna', 'radius'):
        occ = inside(g, M[n], ext(n, ax[n][0], uf))
        vol = np.maximum(vol, bone_density(occ, dist_c, SHAFT_BLEND[n], noise))
    vol = ndimage.gaussian_filter(vol, 0.35)
    del noise, dist_c
    log('volume done')

    # parallel-beam line integrals (mu per mm as drr.js: water 0.02/mm, bone attenuation x4 above 0 HU)
    def mu(v):
        h = v - 1000.0
        return (MU_W * np.maximum(0, 1 + np.where(h > 0, BONE_GAIN, 1.0) * h / 1000)).astype(np.float32)
    uu = (np.arange(SIZE) - SIZE / 2 + 0.5) * MM_PX
    ss = np.arange(-half[1], half[1], 0.25)
    def project(m):
        L = np.zeros((SIZE, SIZE), np.float32)
        for r in range(SIZE):                                          # row r: proximal at the top
            w = -uu[r]
            Pt = iso + w * ez + uu[:, None, None] * ex + ss[None, :, None] * ey   # (cols, samples, 3)
            idx = (Pt - g.o) / PITCH - 0.5
            L[r] = ndimage.map_coordinates(m, [idx[..., 2].ravel(), idx[..., 1].ravel(), idx[..., 0].ravel()],
                                           order=1, cval=0.0).reshape(SIZE, len(ss)).sum(1) * 0.25
        return L
    L_all = project(mu(vol)); del vol
    L_hum = project(mu(vol_h)); del vol_h
    log('projections done')

    # humeral shaft axis in the image (for Baumann's angle)
    col = lambda p: (p - iso) @ ex / MM_PX + SIZE / 2 - 0.5
    row = lambda p: -(p - iso) @ ez / MM_PX + SIZE / 2 - 0.5
    axis_line = [(col(ch + t * uh), row(ch + t * uh)) for t in (tC + 32, tC + 200)]
    imgs = [process(L_all, 1), process(L_hum, 2)]
    save(imgs, axis_line)

def process(L, seed):
    """public/js/drr.js process(): blur, auto exposure, glare, edge enhancement, gamma, grain, vignetting"""
    box = lambda A, r: ndimage.uniform_filter(A, 2 * r + 1, mode='nearest')
    A = box(box(L, P['blur']), P['blur'])
    R = SIZE / 2; yy, xx = np.mgrid[0:SIZE, 0:SIZE] + 0.5 - R; rr = np.hypot(xx, yy) / R
    s = A[(rr < 0.5) & (A > 0.05)]
    c = -np.log(P['target']) / max(0.2, np.quantile(s, P['ref']) if s.size else 1)
    A = np.exp(-c * A)
    T = box(box(A, P['glareR']), P['glareR']); A = (1 - P['glare']) * A + P['glare'] * T
    A = A + P['sharp'] * (A - box(A, P['sharpR']))
    g = np.maximum(A, 0) ** P['gamma'] * P['white']
    g += P['noise'] * (0.6 + 0.8 * (1 - g)) * np.random.default_rng(seed).standard_normal(g.shape)
    g *= 1 - 0.12 * rr**2
    g *= np.clip((1 - rr) * R / 3.5, 0, 1)
    return np.clip(np.where(rr < 1, g, 0), 0, 1)

def save(imgs, axis_line):
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    fig, axs = plt.subplots(1, 2, figsize=(11, 6.3), facecolor='black')
    c0, c1 = SIZE // 2 - 190, SIZE // 2 + 190                      # central 106 mm, enlarged
    titles = ['AP, elbow straight (forearm angle is NOT real: hinge axis is a guess)',
              'Same view, radius and ulna hidden; dashed = humeral shaft axis']
    for k, (ax, im) in enumerate(zip(axs, imgs)):
        ax.imshow(im, cmap='gray', vmin=0, vmax=1); ax.set_axis_off(); ax.set_xlim(c0, c1); ax.set_ylim(c1, c0)
        ax.set_title(titles[k], color='w', fontsize=8.5)
        ax.text(c1 - 30, c0 + 20, 'LAT', color='w', fontsize=9, ha='center')
        ax.text(c0 + 30, c0 + 20, 'MED', color='w', fontsize=9, ha='center')
        ax.text(SIZE / 2, c0 + 14, 'PROX', color='w', fontsize=9, ha='center')
        if k == 1:
            (x0, y0), (x1, y1) = axis_line
            ax.plot([x0, x1], [y0, y1], '--', color='#ffcc33', lw=1.0)
            ax.set_xlim(c0, c1); ax.set_ylim(c1, c0)
    fig.text(0.5, 0.02, 'Left elbow, true AP of the distal humerus (beam perpendicular to the humeral shaft and the '
             'flexion axis), parallel beam, same processing as the trainer. Reduction changed flexion only.',
             color='#bbb', fontsize=7.5, ha='center')
    plt.tight_layout(rect=(0, 0.04, 1, 1))
    out = os.path.join(ROOT, 'docs', 'ap_extended.png'); fig.savefig(out, dpi=110, facecolor='black')
    log('saved', out)

if __name__ == '__main__':
    main()
