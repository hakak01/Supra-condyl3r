// Floating C-arm monitor: two screens (left: newest image, right: the image before; or AP and lateral together).
// Adapted from hakak01/hip-fracture-vr js/monitor.js (button strip left out; VR buttons come in phase 4).
import * as THREE from 'three';

export class Monitor {
  constructor(drrCanvases) {
    this.root = new THREE.Group();
    this.root.name = 'monitor';
    const dark = new THREE.MeshStandardMaterial({ color: 0x15191c, roughness: 0.5 });
    const S = 0.40; // screen size (m)
    const VIEWS = ['live', 'saved'];
    const W = 2 * S + 0.12;
    this.height = S + 0.1; // m
    this.root.add(new THREE.Mesh(new THREE.BoxGeometry(W, this.height, 0.07), dark));
    this.screens = {};
    this.frames = {}; this.labels = {};
    VIEWS.forEach((view, i) => {
      const x = (i - 0.5) * (S + 0.03);
      const tex = new THREE.CanvasTexture(drrCanvases[view]);
      tex.colorSpace = THREE.SRGBColorSpace;
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(S, S), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      scr.position.set(x, 0, 0.036);
      const frame = new THREE.Mesh(new THREE.PlaneGeometry(S + 0.016, S + 0.016), new THREE.MeshBasicMaterial({ color: 0x15191c }));
      frame.position.set(x, 0, 0.0355);
      const lbl = this.labels[view] = makeLabel();
      lbl.position.set(x, S / 2 + 0.032, 0.037);
      this.root.add(frame, scr, lbl);
      this.screens[view] = { mesh: scr, tex };
      this.frames[view] = frame;
    });
    this.setMode(false, false);
  }

  /** what the two screens show: both = AP + lateral, else newest + previous; live = fluoroscopy on */
  setMode(both, live) {
    this.labels.live.write(both ? 'AP' : live ? 'LIVE' : 'NEWEST', live); this.labels.saved.write(both ? 'LATERAL' : 'PREVIOUS', live && both);
    this.frames.saved.material.color.set(both ? 0xffc83a : 0x15191c); this.frames.live.material.color.set(0xffc83a);
  }

  imageUpdated() {
    for (const v of Object.keys(this.screens)) this.screens[v].tex.needsUpdate = true;
  }
}

function makeLabel() { // write(text, red) changes it
  const c = document.createElement('canvas');
  c.width = 340; c.height = 48;
  const g = c.getContext('2d');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.0375), new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false }));
  m.write = (text, red = false) => {
    const now = text + red; if (m.now === now) return; m.now = now;
    g.clearRect(0, 0, 340, 48); g.fillStyle = red ? '#ff5a4a' : '#9fc6d2'; g.font = '600 32px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(red ? '● ' + text : text, 170, 26); t.needsUpdate = true;
  };
  return m;
}
