// C-arm image processing on the CPU: tissue and metal line integrals -> grey picture. Shared by the single shot (drr.js) and
// the live-fluoroscopy worker (xrayworker.js), so both look the same. No imports: it also runs inside a worker.

export const L_MAX = 10; // range of the encoded tissue line integral
export const M_MAX = 8;  // range of the encoded metal line integral

/** GPU read-back (row 0 = bottom, 16 bit tissue + 8 bit metal) -> line integrals, row 0 = top */
export function decode(px, W, L, M) {
  const scale = L_MAX / 65535;
  for (let y = 0; y < W; y++) {
    const src = (W - 1 - y) * W;
    for (let x = 0; x < W; x++) {
      const i = (src + x) * 4;
      L[y * W + x] = (px[i] * 256 + px[i + 1]) * scale;
      M[y * W + x] = px[i + 2] / 255 * M_MAX;
    }
  }
}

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

/** pictures of W x W pixels; the filter sizes in P are for 512 and are scaled */
export class Developer {
  constructor(W) {
    this.W = W;
    for (const k of ['A', 'B', 'C', 'T']) this[k] = new Float32Array(W * W);
    this.noise = new Float32Array(W * W * 2);
    for (let i = 0; i < this.noise.length; i++) {
      this.noise[i] = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
    }
  }

  /** L, Mt = line integrals; P = DRR.params. Returns RGBA bytes. */
  run(L, Mt, P, invert) {
    const W = this.W, N = W * W, { A, B, T } = this, px = r => Math.max(1, Math.round(r * W / 512)), blur = P.blur && px(P.blur), edge = 3.5 * W / 512;
    // 1. unsharpness (focal spot + image intensifier)
    A.set(L);
    for (let k = 0; k < 2 && blur > 0; k++) { boxBlur(A, B, T, W, W, blur); A.set(B); }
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
      boxBlur(A, B, T, W, W, px(P.glareR));
      boxBlur(B, T, this.C, W, W, px(P.glareR));
      for (let i = 0; i < N; i++) A[i] = (1 - P.glare) * A[i] + P.glare * T[i];
    }
    // 5. mild edge enhancement
    boxBlur(A, B, T, W, W, px(P.sharpR));
    for (let i = 0; i < N; i++) A[i] = A[i] + P.sharp * (A[i] - B[i]);
    // 6. display
    const d = new Uint8ClampedArray(N * 4);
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
        if (invert) g = 1 - g;
        g *= Math.min(1, (1 - rr) * R / edge);  // soft field edge
        g = g < 0 ? 0 : g > 1 ? 1 : g;
      }
      const v = Math.round(g * 255);
      const o = i * 4;
      d[o] = v; d[o + 1] = v; d[o + 2] = v; d[o + 3] = 255;
    }
    return d;
  }
}
