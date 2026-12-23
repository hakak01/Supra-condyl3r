// Move the C-arm screen and the menu (owner request).
// Headset: a blue bar under each. Point at the bar, hold the trigger or the grip button, move the hand; thumbstick up / down =
// further / nearer; let go = it stays there. It keeps turning towards the eyes. The places are remembered by xrmode.js.
// Web page: drag the menu by its top bar, the X-ray by the picture (draggable).
import * as THREE from 'three';
import { roundRect } from './panel.js';

const NEAR = 0.25, FAR = 3;    // distance from the hand (m)
const STICK_RATE = 1.2;        // thumbstick fully up for 1 s = this many e-folds
const FACE_RATE = 8;           // how quickly it turns to the eyes (per second)
const BAR_W = 0.30, BAR_H = 0.045, GAP = 0.012;

function barTexture(bg, text) {
  const c = document.createElement('canvas'); c.width = 600; c.height = 90; const g = c.getContext('2d');
  roundRect(g, 3, 3, 594, 84, 40); g.fillStyle = bg; g.fill(); g.lineWidth = 5; g.strokeStyle = '#fff'; g.stroke();
  g.fillStyle = '#fff'; g.font = '700 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 300, 48);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Mover {
  /**
   * @param o.items  { name: { root, height, z } } root = Object3D in the room without a parent transform, height (m), z = its front face
   * @param o.head   () => eyes, world (m)
   * @param o.pulse  (controller, intensity, ms)
   * @param o.onEnd  (name) it was let go
   */
  constructor(o) {
    Object.assign(this, o); this.hold = null;
    this.maps = { idle: barTexture('#2d4f80', '✥  Move'), near: barTexture('#c98a00', 'Hold trigger + move'), held: barTexture('#1f7a3a', 'Let go = stays') };
    this.bars = Object.entries(this.items).map(([name, i]) => {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(BAR_W, BAR_H), new THREE.MeshBasicMaterial({ map: this.maps.idle, transparent: true, toneMapped: false }));
      b.position.set(0, -i.height / 2 - GAP - BAR_H / 2, i.z ?? 0); b.userData.mover = name; b.visible = false; i.root.add(b); return b;
    });
  }
  /** the bars that can be pointed at now */
  targets() { return this.bars.filter(b => b.visible && b.parent.visible); }
  holds(s) { return !!s && this.hold?.s === s; }

  /** s.bar = the bar this hand points at (set by updateRays); button = 0 trigger, 1 grip. true = used here */
  press(s, button) {
    if (this.hold || !s?.bar) return false;
    const { root } = this.items[s.bar]; s.ctrl.updateMatrixWorld();
    this.hold = { s, name: s.bar, button, at: s.ctrl.worldToLocal(root.position.clone()) };
    this.pulse(s, 0.5, 40); return true;
  }
  end() { const h = this.hold; if (!h) return; this.hold = null; this.pulse(h.s, 0.3, 30); this.onEnd(h.name); }

  /** every frame, after the buttons were read */
  frame(dt, on) {
    for (const b of this.bars) {
      const n = b.userData.mover; b.visible = on;
      b.material.map = this.maps[this.hold?.name === n ? 'held' : this.pointed?.has(n) ? 'near' : 'idle'];
    }
    const h = this.hold; if (!h) return;
    if (!on || !h.s.source || !h.s.source.gamepad?.buttons[h.button]?.pressed) { this.end(); return; }
    if (!h.s.grip.visible) return; // controller not seen: wait
    const y = h.s.source.gamepad.axes[3] ?? 0, { root } = this.items[h.name];
    if (Math.abs(y) > 0.3) h.at.setLength(THREE.MathUtils.clamp(h.at.length() * Math.exp(-y * STICK_RATE * dt), NEAR, FAR));
    h.s.ctrl.updateMatrixWorld(); root.position.copy(h.at).applyMatrix4(h.s.ctrl.matrixWorld);
    const q = root.quaternion.clone(); root.lookAt(this.head()); // turn there softly, no jump
    root.quaternion.copy(q.slerp(root.quaternion, 1 - Math.exp(-FACE_RATE * dt)));
  }
}

/** web page: el follows the mouse or finger that drags `handle`; it cannot leave the window */
export function draggable(el, handle = el) {
  let d = null;
  const put = (x, y) => {
    const w = el.offsetWidth, h = el.offsetHeight, k = (v, a, b) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), v));
    Object.assign(el.style, { left: k(x, 60 - w, innerWidth - 60) + 'px', top: k(y, 0, innerHeight - Math.min(h, 60)) + 'px', right: 'auto', bottom: 'auto' });
  };
  handle.addEventListener('pointerdown', e => { const r = el.getBoundingClientRect(); d = { x: e.clientX - r.left, y: e.clientY - r.top }; handle.setPointerCapture(e.pointerId); e.preventDefault(); });
  handle.addEventListener('pointermove', e => { if (d) put(e.clientX - d.x, e.clientY - d.y); });
  for (const t of ['pointerup', 'pointercancel']) handle.addEventListener(t, () => { d = null; });
}
