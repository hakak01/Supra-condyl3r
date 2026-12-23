// Live fluoroscopy: the image processing of each picture runs here, beside the headset's own work, so the view stays smooth.
import { decode, Developer } from './develop.js';

let dev = null, L, M;
export function picture({ px, W, P, invert }) {
  if (dev?.W !== W) { dev = new Developer(W); L = new Float32Array(W * W); M = new Float32Array(W * W); }
  decode(px, W, L, M);
  return createImageBitmap(new ImageData(dev.run(L, M, P, invert), W, W));
}
if (typeof WorkerGlobalScope !== 'undefined') onmessage = async e => { const bmp = await picture(e.data); postMessage({ bmp, px: e.data.px }, [bmp, e.data.px.buffer]); };
