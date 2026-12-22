// Simulated C-arm image (DRR). Adapted from hakak01/hip-fracture-vr js/drr.js.
// GPU ray-march (Beer-Lambert: I = exp(-sum mu*dl)) through 8-bit density boxes, one per moving part (humerus, ulna, radius),
// inside a soft-tissue depth map (mm below the skin); the densest one counts at each point. setPose() moves the forearm (motion.js).
// K-wires added analytically as dense steel cylinders, then C-arm style image processing on the CPU.
// All positions are in the ELBOW frame (rig.json model frame, metres).
import * as THREE from 'three';

const SIZE = 512;        // image resolution
const STRIPS = 8;        // rendered in strips over several frames (keeps the headset smooth)
const L_MAX = 10;        // range of the encoded tissue line integral
const M_MAX = 8;         // range of the encoded metal line integral
const MAX_CYL = 8;

const vertexShader = /* glsl */`
  out vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const fragmentShader = /* glsl */`
  precision highp float;
  precision highp sampler3D;
  uniform sampler3D uSoft;  // depth below the skin: (r*2 - 1) * uSoftR (m)
  uniform float uSoftR;
  uniform float uFat;       // fat layer under the skin (m); muscle inside
  uniform sampler3D uBone0, uBone1, uBone2; // humerus, ulna, radius. r: Hounsfield-coded, HU = r*3060 - 1000 (as in hakak01/hip-fracture-vr)
  uniform vec3 uBCorner[3];
  uniform vec3 uBSize[3];
  uniform mat4 uBInv[3];    // elbow frame -> the pose in which the box was made
  uniform vec3 uCorner;
  uniform vec3 uSize;
  uniform vec3 uSrc;
  uniform vec3 uDetC;
  uniform vec3 uDetU;
  uniform vec3 uDetV;
  uniform float uStep;
  uniform float uMuW;       // water attenuation, per metre
  uniform float uBoneGain;  // low-kV beam: positive HU (bone) attenuates more than CT numbers suggest
  uniform int uNCyl;
  uniform vec3 uCylA[${MAX_CYL}];
  uniform vec3 uCylB[${MAX_CYL}];
  uniform float uCylR[${MAX_CYL}];
  uniform float uCylMu[${MAX_CYL}];
  in vec2 vUv;
  layout(location = 0) out highp vec4 fragOut;

  vec3 safeInv(vec3 d) {
    vec3 sd = mix(vec3(-1.0), vec3(1.0), step(0.0, d)) * max(abs(d), vec3(1e-8));
    return 1.0 / sd;
  }

  float cylChord(vec3 S, vec3 dir, float len, vec3 A, vec3 B, float R) {
    vec3 ax = B - A;
    float L = length(ax);
    if (L < 1e-6) return 0.0;
    vec3 u = ax / L;
    vec3 w0 = S - A;
    vec3 wp = w0 - dot(w0, u) * u;
    vec3 dp = dir - dot(dir, u) * u;
    float a = dot(dp, dp), b = 2.0 * dot(wp, dp), c = dot(wp, wp) - R * R;
    float t0, t1;
    if (a < 1e-12) {
      if (c > 0.0) return 0.0;
      t0 = -1e9; t1 = 1e9;
    } else {
      float disc = b * b - 4.0 * a * c;
      if (disc <= 0.0) return 0.0;
      float sq = sqrt(disc);
      t0 = (-b - sq) / (2.0 * a);
      t1 = (-b + sq) / (2.0 * a);
    }
    float s0 = dot(w0, u), du = dot(dir, u);
    if (abs(du) < 1e-8) {
      if (s0 < 0.0 || s0 > L) return 0.0;
    } else {
      float ta = -s0 / du, tb = (L - s0) / du;
      t0 = max(t0, min(ta, tb));
      t1 = min(t1, max(ta, tb));
    }
    t0 = max(t0, 0.0);
    t1 = min(t1, len);
    return max(0.0, t1 - t0);
  }

  float muOf(float v) {
    float hu = v * 3060.0 - 1000.0;
    float g = hu > 0.0 ? uBoneGain : 1.0;
    return uMuW * max(0.0, 1.0 + g * hu / 1000.0);
  }

  vec3 inBox(int k, vec3 p) { return ((uBInv[k] * vec4(p, 1.0)).xyz - uBCorner[k]) / uBSize[k]; }
  bool inside(vec3 q) { return all(greaterThan(q, vec3(0.0))) && all(lessThan(q, vec3(1.0))); }
  float depth(vec3 p) { return (texture(uSoft, (p - uCorner) / uSize).r * 2.0 - 1.0) * uSoftR; } // below the skin (m), - = in the air
  // Hounsfield-coded value of the body at p, depth d (0 = air)
  float body(vec3 p, float d) {
    float v = smoothstep(-0.0003, 0.0003, d) * mix(900.0, 1040.0, smoothstep(uFat - 0.0003, uFat + 0.0003, d)) / 3060.0;
    vec3 q = inBox(0, p); if (inside(q)) v = max(v, texture(uBone0, q).r);
    q = inBox(1, p); if (inside(q)) v = max(v, texture(uBone1, q).r);
    q = inBox(2, p); if (inside(q)) v = max(v, texture(uBone2, q).r);
    return v;
  }

  void main() {
    vec3 D = uDetC + (vUv.x * 2.0 - 1.0) * uDetU + (vUv.y * 2.0 - 1.0) * uDetV;
    vec3 dir = D - uSrc;
    float len = length(dir);
    dir /= len;
    vec3 inv = safeInv(dir);
    vec3 t0 = (uCorner - uSrc) * inv;
    vec3 t1 = (uCorner + uSize - uSrc) * inv;
    vec3 tmin = min(t0, t1), tmax = max(t0, t1);
    float ta = max(max(max(tmin.x, tmin.y), tmin.z), 0.0);
    float tb = min(min(min(tmax.x, tmax.y), tmax.z), len);
    float L = 0.0;
    if (tb > ta) {
      float t = ta + uStep * fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453);
      for (int i = 0; i < 1600; i++) {
        if (t >= tb) break;
        vec3 p = uSrc + dir * t;
        float d = depth(p);
        if (d < -0.001) { t += max(uStep, -0.8 * d); continue; } // nothing in the air: jump to the skin
        L += muOf(body(p, d)) * uStep;
        t += uStep;
      }
    }
    float M = 0.0;
    for (int k = 0; k < ${MAX_CYL}; k++) {
      if (k >= uNCyl) break;
      M += uCylMu[k] * cylChord(uSrc, dir, len, uCylA[k], uCylB[k], uCylR[k]);
    }
    float q = floor(clamp(L / ${L_MAX.toFixed(1)}, 0.0, 1.0) * 65535.0 + 0.5);
    float hi = floor(q / 256.0);
    fragOut = vec4(hi / 255.0, (q - hi * 256.0) / 255.0, clamp(M / ${M_MAX.toFixed(1)}, 0.0, 1.0), 1.0);
  }
`;

function boxBlur(src, dst, tmp, w, h, r) {
  // separable box blur with clamped edges
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += src[row + Math.min(w - 1, Math.max(0, i))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * inv;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += tmp[Math.min(h - 1, Math.max(0, i)) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc * inv;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

export class DRR {
  /** hdr: public/volume/elbow.json; bones: { humerus, ulna, radius } Uint8Arrays (x fastest) */
  constructor(renderer, hdr, bones) {
    this.renderer = renderer;
    const sp = hdr.spacingMm / 1000, so = hdr.soft, B = ['humerus', 'ulna', 'radius'].map(k => hdr.bones[k]);
    const tex = (data, dims) => {
      const vol = new THREE.Data3DTexture(data, ...dims);
      vol.format = THREE.RedFormat;
      vol.type = THREE.UnsignedByteType;
      vol.minFilter = vol.magFilter = THREE.LinearFilter;
      vol.unpackAlignment = 1;
      vol.needsUpdate = true;
      return vol;
    };
    const size = (dims, mm) => new THREE.Vector3(...dims).multiplyScalar(mm / 1000), corner = o => new THREE.Vector3().fromArray(o).multiplyScalar(0.001);
    this.uniforms = {
      uSoft: { value: tex(new Uint8Array(so.dims[0] * so.dims[1] * so.dims[2]), so.dims) },
      uSoftR: { value: so.rangeMm / 1000 }, uFat: { value: so.fatMm / 1000 },
      uCorner: { value: corner(so.originMm) },
      uSize: { value: size(so.dims, so.spacingMm) },
      uBone0: { value: tex(bones.humerus, B[0].dims) }, uBone1: { value: tex(bones.ulna, B[1].dims) }, uBone2: { value: tex(bones.radius, B[2].dims) },
      uBCorner: { value: B.map(b => corner(b.originMm)) }, uBSize: { value: B.map(b => size(b.dims, hdr.spacingMm)) },
      uBInv: { value: B.map(() => new THREE.Matrix4()) },
      uSrc: { value: new THREE.Vector3() },
      uDetC: { value: new THREE.Vector3() },
      uDetU: { value: new THREE.Vector3() },
      uDetV: { value: new THREE.Vector3() },
      uStep: { value: sp * 0.5 },
      uMuW: { value: 20.0 },     // 0.02 per mm, as the hip simulator
      uBoneGain: { value: 4.0 }, // hip simulator uses 3; children are imaged at lower kV, so bone stands out more
      uNCyl: { value: 0 },
      uCylA: { value: Array.from({ length: MAX_CYL }, () => new THREE.Vector3()) },
      uCylB: { value: Array.from({ length: MAX_CYL }, () => new THREE.Vector3()) },
      uCylR: { value: new Array(MAX_CYL).fill(0.001) },
      uCylMu: { value: new Array(MAX_CYL).fill(0) },
    };
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: this.uniforms, vertexShader, fragmentShader,
      depthTest: false, depthWrite: false,
    });
    this.scene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.rt = new THREE.WebGLRenderTarget(SIZE, SIZE, {
      depthBuffer: false, stencilBuffer: false, type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    });
    this.pixels = new Uint8Array(SIZE * SIZE * 4);
    // stored shots: 'live' = newest, 'saved' = the one before (raw line integrals, so Invert can redo both)
    this.shots = {};
    for (const v of ['live', 'saved']) this.shots[v] = { L: new Float32Array(SIZE * SIZE), M: new Float32Array(SIZE * SIZE), info: {}, time: null, has: false };
    this.A = new Float32Array(SIZE * SIZE);
    this.B = new Float32Array(SIZE * SIZE);
    this.T = new Float32Array(SIZE * SIZE);
    this.noise = new Float32Array(SIZE * SIZE * 2);
    for (let i = 0; i < this.noise.length; i++) {
      this.noise[i] = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
    }
    // two screens like a C-arm monitor: 'live' = newest shot, 'saved' = the shot before it
    this.canvases = {};
    for (const v of ['live', 'saved']) {
      const c = document.createElement('canvas');
      c.width = c.height = SIZE;
      const g = c.getContext('2d');
      g.fillStyle = '#000'; g.fillRect(0, 0, SIZE, SIZE);
      this.canvases[v] = c;
    }
    this.job = null;
    // tuned to the owner's real paediatric C-arm images (Jones view and lateral): thickness gradient kept,
    // glare round the limb, soft, low bone contrast, grain
    this.params = { target: 0.45, ref: 0.35, glare: 0.1, glareR: 25, blur: 1, sharp: 1.2, sharpR: 3, gamma: 1.1, white: 0.96, noise: 0.03, steel: 1.6 };
    this.invert = false;
    this.sideLetter = 'L';
    this.onImage = null; // callback()
  }

  /** where the forearm is: ulna, radius = Matrix4 (mm) from the pose of their boxes to now; soft = soft-tissue depth map (Uint8Array) */
  setPose(ulna, radius, soft) {
    const u = this.uniforms;
    [ulna, radius].forEach((M, i) => { const m = u.uBInv.value[i + 1].copy(M).invert(), e = m.elements; e[12] /= 1000; e[13] /= 1000; e[14] /= 1000; });
    u.uSoft.value.image.data.set(soft); u.uSoft.value.needsUpdate = true;
  }

  /** Start a shot. geom = {src, det, U, V} (Vector3, elbow frame, m); wires = [{a, b, r}] (m); info for the overlay. */
  shoot(geom, wires = [], info = {}) {
    const u = this.uniforms;
    u.uSrc.value.copy(geom.src);
    u.uDetC.value.copy(geom.det);
    u.uDetU.value.copy(geom.U);
    u.uDetV.value.copy(geom.V);
    const cyl = wires.slice(0, MAX_CYL);
    u.uNCyl.value = cyl.length;
    cyl.forEach((c, i) => {
      u.uCylA.value[i].copy(c.a); u.uCylB.value[i].copy(c.b);
      u.uCylR.value[i] = c.r; u.uCylMu.value[i] = c.mu ?? 2000; // steel, per metre
    });
    this.job = { info, strip: 0, strips: this.renderer.xr.isPresenting ? 16 : STRIPS };
  }

  get busy() { return !!this.job; }

  /** Call once per frame. Renders one strip; the last strip triggers image processing. */
  tick() {
    const job = this.job;
    if (!job) return;
    const r = this.renderer;
    const xrOn = r.xr.enabled;
    const prev = r.getRenderTarget();
    r.xr.enabled = false;
    const h = SIZE / job.strips;
    this.rt.scissorTest = true;
    this.rt.scissor.set(0, job.strip * h, SIZE, h);
    r.setRenderTarget(this.rt);
    r.render(this.scene, this.cam);
    r.setRenderTarget(prev);
    r.xr.enabled = xrOn;
    job.strip++;
    if (job.strip < job.strips) return;
    r.readRenderTargetPixels(this.rt, 0, 0, SIZE, SIZE, this.pixels);
    this.job = null;
    // the old live shot moves to the 'saved' screen
    const S = this.shots, old = S.saved;
    S.saved = S.live; S.live = old;
    const sh = S.live, W = SIZE, px = this.pixels, scale = L_MAX / 65535;
    for (let y = 0; y < W; y++) {
      const src = (W - 1 - y) * W; // read-back row 0 is the bottom of the image
      for (let x = 0; x < W; x++) {
        const i = (src + x) * 4;
        sh.L[y * W + x] = (px[i] * 256 + px[i + 1]) * scale;
        sh.M[y * W + x] = px[i + 2] / 255 * M_MAX;
      }
    }
    sh.time = new Date(); sh.info = job.info; sh.has = true;
    this.reprocess();
    if (this.onImage) this.onImage();
  }

  /** Re-run the image processing on both screens (e.g. after Invert). */
  reprocess() { for (const v of ['live', 'saved']) this.process(v); }

  /** Black screens (another elbow: the old images do not belong to it). */
  clear() {
    this.job = null;
    for (const v of ['live', 'saved']) {
      this.shots[v].has = false;
      const g = this.canvases[v].getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, SIZE, SIZE);
    }
  }

  process(view) {
    const sh = this.shots[view];
    if (!sh.has) return;
    const W = SIZE, N = W * W, L = sh.L, Mt = sh.M, A = this.A, B = this.B, T = this.T, P = this.params;
    // 1. unsharpness (focal spot + image intensifier)
    A.set(L);
    for (let k = 0; k < 2 && P.blur > 0; k++) { boxBlur(A, B, T, W, W, P.blur); A.set(B); }
    // 2. automatic exposure (like the dose control): the thinner tissue in the centre of the field (P.ref quantile)
    //    gets brightness P.target, so thick parts (arm + forearm overlap on the Jones view) go dark
    const R = W / 2, Rc2 = (R * 0.5) ** 2;
    const samples = [];
    for (let y = 0; y < W; y += 3) for (let x = 0; x < W; x += 3) {
      const dx = x - R + 0.5, dy = y - R + 0.5, i = y * W + x;
      if (dx * dx + dy * dy < Rc2 && Mt[i] < 0.05 && A[i] > 0.05) samples.push(A[i]);
    }
    samples.sort((a, b) => a - b);
    const Lc = samples.length ? samples[Math.floor(samples.length * P.ref)] : 1;
    const c = -Math.log(P.target) / Math.max(0.2, Lc);
    // 3. X-ray intensity reaching the intensifier (tissue and steel)
    for (let i = 0; i < N; i++) A[i] = Math.exp(-c * A[i] - P.steel * Mt[i]);
    // 4. veiling glare: light spreads inside the intensifier, so tissue next to air is washed out
    if (P.glare > 0) {
      boxBlur(A, B, T, W, W, P.glareR);
      boxBlur(B, T, this.L2 || (this.L2 = new Float32Array(N)), W, W, P.glareR);
      for (let i = 0; i < N; i++) A[i] = (1 - P.glare) * A[i] + P.glare * T[i];
    }
    // 5. mild edge enhancement
    boxBlur(A, B, T, W, W, P.sharpR);
    for (let i = 0; i < N; i++) A[i] = A[i] + P.sharp * (A[i] - B[i]);
    // 6. display
    const ctx = this.canvases[view].getContext('2d');
    const img = ctx.createImageData(W, W);
    const d = img.data;
    const noff = Math.floor(Math.random() * N);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const dx = x - R + 0.5, dy = y - R + 0.5;
      const rr = Math.sqrt(dx * dx + dy * dy) / R;
      let g = 0;
      if (rr < 1) {
        g = Math.pow(Math.max(0, A[i]), P.gamma) * P.white;   // air = P.white
        g += P.noise * (0.6 + 0.8 * (1 - g)) * this.noise[noff + i]; // fewer photons in dark areas = more grain
        g *= 1 - 0.12 * rr * rr;               // intensifier vignetting
        if (this.invert) g = 1 - g;
        g *= Math.min(1, (1 - rr) * R / 3.5);  // soft field edge
        g = g < 0 ? 0 : g > 1 ? 1 : g;
      }
      const v = Math.round(g * 255);
      const o = i * 4;
      d[o] = v; d[o + 1] = v; d[o + 2] = v; d[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    this.drawOverlay(ctx, sh);
  }

  drawOverlay(ctx, sh) {
    const W = SIZE, info = sh.info || {};
    ctx.fillStyle = '#ffd770';
    ctx.textBaseline = 'top'; ctx.textAlign = 'left';
    ctx.font = '600 26px system-ui, sans-serif';
    ctx.fillText(info.label || '', 14, 12);
    ctx.textAlign = 'right';
    ctx.font = '700 40px system-ui, sans-serif';
    ctx.fillText(this.sideLetter, W - 16, 10);
    ctx.font = '500 18px system-ui, sans-serif';
    ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
    ctx.fillText('52 kV  0.8 mA', 14, W - 12);
    if (info.count) ctx.fillText(`#${info.count}`, 14, W - 34);
    ctx.textAlign = 'right';
    ctx.fillText(sh.time.toTimeString().slice(0, 8), W - 14, W - 12);
  }
}
