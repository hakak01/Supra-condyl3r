// Floating C-arm monitor: two screens (left: newest image, right: the image before).
// Adapted from hakak01/hip-fracture-vr js/monitor.js (button strip left out; VR buttons come in phase 4).
import * as THREE from 'three';

export class Monitor {
  constructor(drrCanvases) {
    this.root = new THREE.Group();
    this.root.name = 'monitor';
    const dark = new THREE.MeshStandardMaterial({ color: 0x15191c, roughness: 0.5 });
    const S = 0.40; // screen size (m)
    const VIEWS = [['live', 'LIVE'], ['saved', 'PREVIOUS']];
    const W = 2 * S + 0.12;
    this.root.add(new THREE.Mesh(new THREE.BoxGeometry(W, S + 0.1, 0.07), dark));
    this.screens = {};
    this.frames = {};
    VIEWS.forEach(([view, title], i) => {
      const x = (i - 0.5) * (S + 0.03);
      const tex = new THREE.CanvasTexture(drrCanvases[view]);
      tex.colorSpace = THREE.SRGBColorSpace;
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(S, S), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      scr.position.set(x, 0, 0.036);
      const frame = new THREE.Mesh(new THREE.PlaneGeometry(S + 0.016, S + 0.016), new THREE.MeshBasicMaterial({ color: 0x15191c }));
      frame.position.set(x, 0, 0.0355);
      const lbl = makeLabel(title);
      lbl.position.set(x, S / 2 + 0.032, 0.037);
      this.root.add(frame, scr, lbl);
      this.screens[view] = { mesh: scr, tex };
      this.frames[view] = frame;
    });
  }

  imageUpdated() {
    for (const v of Object.keys(this.screens)) this.screens[v].tex.needsUpdate = true;
    this.frames.live.material.color.set(0xffc83a);
  }
}

function makeLabel(text) {
  const c = document.createElement('canvas');
  c.width = 340; c.height = 48;
  const g = c.getContext('2d');
  g.fillStyle = '#9fc6d2'; g.font = '600 32px system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 170, 26);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.0375), new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false }));
}
