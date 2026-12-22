// A flat 3D panel drawn on a canvas, with buttons, sliders and text labels.
// Used inside the headset, where the normal web page cannot be seen.
// Copied from hakak01/knee-tears js/panel.js (itself from hip-fracture-vr); title and activeColor kept from the version used here before.
// Phase 6 speed: draw() first builds a short key of everything shown; if nothing changed, the canvas is not redrawn
// and not re-sent to the graphics card (a 600 × 1076 upload costs the Quest a few ms).
import * as THREE from 'three';

export class Panel {
  /**
   * @param {object} opt
   *  width, height: panel size in metres
   *  pxPerM: canvas pixels per metre (higher = sharper, smaller text)
   *  items: [{type:'button'|'slider'|'label', x,y,w,h (px), label, active(), disabled(), onPress(), value(), onChange(v)}]
   *  label, color and bg may be functions. Labels with wrap:true break into lines (also at '\n').
 *  Buttons with align:'left' are list rows: label on the left, `right` text (colour `rightColor`) on the right.
   *  title: optional heading text
   *  words: optional (text) => text shown, applied to every label (hand swap: js/hands.js swapWords)
   */
  constructor({ width, height, items, pxPerM = 1000, bg = '#16252dee', words = null, title = '' }) {
    this.items = items;
    this.words = words;
    this.title = title;
    this.bg = bg;
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(width * pxPerM);
    this.canvas.height = Math.round(height * pxPerM);
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    this.mesh.userData.panel = this;
    this.hover = new Map();   // pointerId -> item under the laser
    this.capture = new Map(); // pointerId -> slider being dragged
    this.pressedFlash = null;
    this.draw();
  }

  /** Show another set of items (a different tab). */
  setItems(items) {
    this.items = items;
    this.lastKey = null;
    this.hover.clear();
    this.capture.clear();
    this.draw();
  }

  itemAt(uv) {
    const x = uv.x * this.canvas.width;
    const y = (1 - uv.y) * this.canvas.height;
    return this.items.find(it => it.type !== 'label' && !(it.disabled && it.disabled()) && x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + it.h) || null;
  }

  sliderValue(it, uv) {
    const x = uv.x * this.canvas.width;
    return THREE.MathUtils.clamp((x - it.x - 14) / (it.w - 28), 0, 1);
  }

  pointerMove(id, uv) {
    const cap = this.capture.get(id);
    if (cap) { cap.onChange(this.sliderValue(cap, uv)); this.draw(); return; }
    const it = uv ? this.itemAt(uv) : null;
    if (this.hover.get(id) !== it) { this.hover.set(id, it); this.draw(); }
  }

  pointerDown(id, uv) {
    const it = this.itemAt(uv);
    if (!it) return false;
    if (it.type === 'slider') {
      this.capture.set(id, it);
      it.onChange(this.sliderValue(it, uv));
    } else if (it.onPress) {
      it.onPress();
      this.pressedFlash = it;
      setTimeout(() => { this.pressedFlash = null; this.draw(); }, 160);
    }
    this.draw();
    return true;
  }

  pointerUp(id) {
    if (this.capture.delete(id)) this.draw();
  }

  pointerLeave(id) {
    this.capture.delete(id);
    if (this.hover.get(id)) { this.hover.delete(id); this.draw(); }
  }

  /** Everything the panel would show now, as one string. */
  key() {
    const val = v => (typeof v === 'function' ? v() : v), lab = it => this.label(it);
    const hov = new Set(this.hover.values());
    return this.items.map(it => [lab(it), val(it.color), val(it.bg), val(it.right), val(it.rightColor),
      it.active ? it.active() : 0, it.disabled ? it.disabled() : 0, it.value ? it.value().toFixed(3) : '',
      hov.has(it) ? 'h' : '', this.pressedFlash === it ? 'p' : ''].join('\u0001')).join('\u0002') + this.capture.size;
  }

  /** The label text as shown (through `words`). */
  label(it) {
    const v = typeof it.label === 'function' ? it.label() : it.label;
    return this.words && typeof v === 'string' ? this.words(v) : v;
  }

  draw() {
    const k = this.key();
    if (k === this.lastKey) return;      // nothing changed: no redraw, no texture upload
    this.lastKey = k;
    this.drawCount = (this.drawCount || 0) + 1;
    const c = this.ctx, W = this.canvas.width, H = this.canvas.height;
    const val = v => (typeof v === 'function' ? v() : v);
    const text = it => this.label(it);
    c.clearRect(0, 0, W, H);
    roundRect(c, 0, 0, W, H, 22);
    c.fillStyle = this.bg; c.fill();
    c.lineWidth = 4; c.strokeStyle = '#3a5560'; c.stroke();
    if (this.title) {
      c.fillStyle = '#9fc6d2'; c.font = '600 30px system-ui, sans-serif';
      c.textAlign = 'left'; c.textBaseline = 'top';
      c.fillText(this.title, 22, 16);
    }
    const hovered = new Set(this.hover.values());
    for (const it of this.items) {
      if (it.type === 'label') {
        const bg = val(it.bg);
        if (bg) { roundRect(c, it.x - 10, it.y, it.w + 20, it.h, 14); c.fillStyle = bg; c.fill(); }
        c.fillStyle = val(it.color) || '#c8d8dc';
        c.font = `${it.weight || 500} ${it.size || 28}px system-ui, sans-serif`;
        c.textAlign = it.align || 'left';
        if (it.wrap) { drawWrapped(c, text(it) || '', it); continue; }
        c.textBaseline = 'middle';
        c.fillText(text(it), it.align === 'center' ? it.x + it.w / 2 : it.x, it.y + it.h / 2);
        continue;
      }
      const isHover = hovered.has(it);
      if (it.type === 'slider') {
        const v = it.value();
        roundRect(c, it.x, it.y, it.w, it.h, it.h / 2);
        c.fillStyle = '#3a4f59'; c.fill(); // track: lighter than the panel so it shows
        roundRect(c, it.x, it.y, 28 + (it.w - 28) * v, it.h, it.h / 2);
        c.fillStyle = '#0a6f8f'; c.fill();
        const kx = it.x + 14 + (it.w - 28) * v;
        c.beginPath(); c.arc(kx, it.y + it.h / 2, it.h * 0.62, 0, Math.PI * 2);
        c.fillStyle = isHover || this.capture.size ? '#ffffff' : '#d8e6ea'; c.fill();
        if (it.label) {
          c.fillStyle = '#c8d8dc'; c.font = '500 26px system-ui, sans-serif';
          c.textAlign = 'left'; c.textBaseline = 'bottom';
          c.fillText(text(it), it.x, it.y - 8);
        }
        continue;
      }
      // button
      const active = it.active ? it.active() : false;
      const off = it.disabled ? it.disabled() : false;
      c.globalAlpha = off ? 0.35 : 1;
      roundRect(c, it.x, it.y, it.w, it.h, 16);
      c.fillStyle = this.pressedFlash === it ? '#2fa4c8' : active ? (it.activeColor || '#0a6f8f') : (val(it.color) || '#24343c');   // knee-tears repair R5: may be a function
      c.fill();
      c.lineWidth = isHover ? 6 : 3;
      c.strokeStyle = isHover ? '#ffe08a' : active ? '#2fa4c8' : '#3a525c';
      c.stroke();
      c.fillStyle = '#ffffff';
      c.font = `${it.weight || 600} ${it.size || 32}px system-ui, sans-serif`;
      c.textBaseline = 'middle';
      if (it.align === 'left') {        // list row: text on the left, optional coloured text on the right
        c.textAlign = 'left';
        c.fillText(text(it), it.x + 14, it.y + it.h / 2 + 1);
        const right = val(it.right);
        if (right) { c.textAlign = 'right'; c.fillStyle = val(it.rightColor) || '#c8d8dc'; c.fillText(right, it.x + it.w - 14, it.y + it.h / 2 + 1); }
      } else {
        c.textAlign = 'center';
        c.fillText(text(it), it.x + it.w / 2, it.y + it.h / 2 + 1);
      }
      c.globalAlpha = 1;
    }
    this.texture.needsUpdate = true;
  }
}

/** Word-wrapped text from the top of the item; extra lines that do not fit are cut. */
function drawWrapped(c, str, it) {
  const lh = it.lineHeight || Math.round((it.size || 28) * 1.25);
  const lines = [];
  for (const para of String(str).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const t = line ? line + ' ' + word : word;
      if (line && c.measureText(t).width > it.w) { lines.push(line); line = word; } else line = t;
    }
    lines.push(line);
  }
  c.textBaseline = 'top';
  const pad = it.bg ? 10 : 0;
  lines.slice(0, Math.floor((it.h - pad) / lh)).forEach((l, i) => c.fillText(l, it.x, it.y + pad + i * lh));
}

export function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
