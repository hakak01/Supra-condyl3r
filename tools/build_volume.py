"""Phase 2: build the X-ray density volume for the simulated C-arm.

Bones in the 130 deg pose (ulna + radius rotated about the flexion axis, as rig.json says),
0.5 mm voxels, 8-bit. Value v means attenuation mu = v/255 * muPerMmAt255 (per mm).
  cortex     = outer ~1.0 mm of each bone  (high)
  cancellous = rest of the bone             (lower)
  soft tissue= inside skin.glb              (low)
Output: public/volume/elbow.raw.gz (x fastest, then y, then z) + public/volume/elbow.json
        docs/drr_preview.png (parallel-beam check: AP, lateral, oblique +-30)
Run: python3 tools/build_volume.py
"""
import os, json, gzip, sys
import numpy as np, trimesh
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS = os.path.join(ROOT, 'public', 'models', 'elbow')
OUT = os.path.join(ROOT, 'public', 'volume')
PITCH = 0.5          # mm
CORTEX_MM = 1.0
V_SOFT, V_CANC, V_CORT = 50, 100, 210
MU_AT_255 = 0.10     # per mm (water ~0.02/mm at C-arm energies -> soft tissue 50 ~ 0.0196)
BONES = ['humerus_proximal', 'humerus_distal', 'ulna', 'radius']

def log(*a): print(*a, flush=True)

def load(n): return trimesh.load(os.path.join(MODELS, n + '.glb'), force='mesh')

def inside(mesh, origin, dims):
    """boolean grid: voxel centre inside mesh (only tested inside the mesh's own bounding box)"""
    occ = np.zeros(dims[::-1], bool)  # z, y, x
    lo = np.maximum(np.floor((mesh.bounds[0] - origin) / PITCH).astype(int) - 1, 0)
    hi = np.minimum(np.ceil((mesh.bounds[1] - origin) / PITCH).astype(int) + 2, dims)
    ax = [origin[i] + (np.arange(lo[i], hi[i]) + 0.5) * PITCH for i in range(3)]
    Z, Y, X = np.meshgrid(ax[2], ax[1], ax[0], indexing='ij')
    pts = np.c_[X.ravel(), Y.ravel(), Z.ravel()]
    ins = np.zeros(len(pts), bool)
    for s in range(0, len(pts), 1_000_000):
        ins[s:s + 1_000_000] = mesh.contains(pts[s:s + 1_000_000])
    occ[lo[2]:hi[2], lo[1]:hi[1], lo[0]:hi[0]] = ins.reshape(Z.shape)
    return occ

def main():
    rig = json.load(open(os.path.join(MODELS, 'rig.json')))
    fa = rig['flexionAxis']
    Rf = trimesh.transformations.rotation_matrix(np.radians(rig['forearmRotationToSkinPoseDeg']), fa['direction'], fa['point'])
    M = {n: load(n) for n in BONES}
    for n in rig['forearmParts']: M[n].apply_transform(Rf)
    skin = load('skin')
    allb = np.vstack([m.bounds for m in list(M.values()) + [skin]])
    origin = np.floor(allb.min(0) - 2.0)
    dims = np.ceil((allb.max(0) + 2.0 - origin) / PITCH).astype(int)
    log('grid', dims.tolist(), 'origin', origin.tolist(), f'{dims.prod()/1e6:.1f} M voxels')

    vol = np.zeros(dims[::-1], np.float32)
    vol[inside(skin, origin, dims)] = V_SOFT
    log('skin done')
    for n, m in M.items():
        occ = inside(m, origin, dims)
        d = ndimage.distance_transform_edt(occ, sampling=PITCH)   # mm to the bone surface, inside
        v = np.where(d <= CORTEX_MM, V_CORT, V_CANC).astype(np.float32) * occ
        vol = np.maximum(vol, v)
        log(n, 'done', int(occ.sum() * PITCH**3 / 1000), 'cm3')
    vol = ndimage.gaussian_filter(vol, 0.6)  # soften voxel steps (partial volume)
    v8 = np.clip(np.round(vol), 0, 255).astype(np.uint8)

    os.makedirs(OUT, exist_ok=True)
    with gzip.open(os.path.join(OUT, 'elbow.raw.gz'), 'wb', 9) as f: f.write(v8.tobytes())  # z,y,x order = x fastest
    hdr = dict(file='elbow.raw.gz', dims=dims.tolist(), order='x fastest, then y, then z', spacingMm=PITCH,
               originMm=origin.tolist(), originIs='corner of voxel 0 (model frame of rig.json, mm)',
               muPerMmAt255=MU_AT_255, values=dict(air=0, soft=V_SOFT, cancellous=V_CANC, cortex=V_CORT),
               pose=f"bones at {rig['skinFlexionDeg']} deg flexion (ulna+radius rotated {rig['forearmRotationToSkinPoseDeg']} deg about rig.flexionAxis)",
               isocentreMm=np.round(np.mean([rig['skinThinPoints']['medialEpicondyle'], rig['skinThinPoints']['lateralEpicondyle']], 0), 1).tolist())
    json.dump(hdr, open(os.path.join(OUT, 'elbow.json'), 'w'), indent=1)
    log('saved', os.path.getsize(os.path.join(OUT, 'elbow.raw.gz')) // 1024, 'KB')
    preview(v8)

def preview(v8):
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    mu = v8.astype(np.float32) / 255 * MU_AT_255 * PITCH  # per voxel; array axes z, y, x
    views = [('AP (beam along y)', mu.sum(1)), ('LATERAL (beam along x)', mu.sum(2))]
    for a in (30, -30):
        r = ndimage.rotate(mu, a, axes=(1, 2), reshape=True, order=1)  # rotate about z (humeral axis)
        views.append((f'OBLIQUE {a:+d}', r.sum(1)))
    fig, ax = plt.subplots(1, 4, figsize=(20, 7))
    for A, (t, L) in zip(ax, views):
        A.imshow(1 - np.exp(-L), cmap='gray_r', origin='lower'); A.set_title(t); A.axis('off')
    fig.suptitle('Parallel-beam check of the density volume (dark = dense). Proximal is up.')
    plt.tight_layout(); p = os.path.join(ROOT, 'docs', 'drr_preview.png'); plt.savefig(p, dpi=60); log('saved', p)

if __name__ == '__main__':
    main()
