// Phase 4: mixed reality on Meta Quest 3 (WebXR immersive-ar = passthrough, local-floor).
// Props: a rice box with cloth over the top (= lateral skin); a rod taped to the RIGHT controller (= K-wire).
// Rod tip: pivot calibration (calib.js, from hip-fracture-vr). Rod axis = controller centre -> calibrated tip.
// Box: rod tip on 3 corners of the box top. The elbow lies in the box, lateral side up, humerus along the box length,
// highest point of the lateral skin level with the cloth. Shared settings (view, skin, nerve, wire size, shoot, leave,
// withdraw) press the page's own controls, so the page and MR always agree. Panels: panel.js (from hip-fracture-vr).
import * as THREE from 'three';
import { Panel } from './panel.js';
import { RodCalib } from './calib.js';

const BOX_KEY = 'boxCorners', FIT_KEY = 'boxFit';
const CORNERS = ['FRONT-LEFT', 'FRONT-RIGHT', 'BACK-LEFT'];
const DRILL_MM_S = 8;           // drilling speed while the trigger is held
const PUSH_LAG_MM = 3;          // drilling needs the rod pushed in to within this of the wire tip
const NERVE_WARN_MM = 5;        // warning buzz when the wire tip is this close to the ulnar nerve
const BACK_MM = 200;            // the rod line is traced from this far behind the tip to find the skin
const FOLLOW_MM = 0.2, FOLLOW_DEG = 0.2; // a free wire follows the rod when it moves more than this
const TOP_R_MM = 25;            // skin top = highest lateral skin point within this radius of the isocentre
const NO_FIT = { x: 0, y: 0, z: 0, yaw: 0, tilt: 0, flip: false };

const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };
const wrap = (t, n) => { const out = ['']; for (const w of t.split(' ')) { if ((out.at(-1) + ' ' + w).trim().length > n) out.push(w); else out[out.length - 1] = (out.at(-1) + ' ' + w).trim(); } return out; };

export function setupMR(app) {
  const { renderer, scene, camera, elbow, mm, meshes, logic, skinRM, ctx, state, refreshUI, drawWires, monitor, SH, LA, PO, $ } = app;
  const isoM = ctx.iso.clone().multiplyScalar(0.001); // isocentre in the elbow group (metres)
  const D2R = THREE.MathUtils.degToRad;

  // highest lateral skin point near the elbow (mm above the isocentre): it touches the cloth
  const sp = skinRM.meshes[0].geometry.attributes.position, v = new THREE.Vector3();
  let topMm = 0;
  for (let i = 0; i < sp.count; i++) {
    v.fromBufferAttribute(sp, i).sub(ctx.iso);
    if (Math.hypot(v.dot(SH), v.dot(PO)) < TOP_R_MM) topMm = Math.max(topMm, v.dot(LA));
  }
  let skinMat = null; meshes.skin.traverse(o => { if (o.isMesh) skinMat = o.material; });

  const mr = { active: false, frames: 0, msg: '', err: '', boxStep: -1, corners: [], needOut: false, key: 'none',
    drillAcc: 0, lastBuzz: 0, lastWarn: 0, opacity: 1, drawn: '' };
  let box = null, fit = { ...NO_FIT, ...load(FIT_KEY, {}) }, rodT = null;

  // ---------- controllers ----------
  const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
  const rayMat = new THREE.LineBasicMaterial({ color: 0x8fe3ff });
  const ctrls = [0, 1].map(i => {
    const ctrl = renderer.xr.getController(i), grip = renderer.xr.getControllerGrip(i);
    const ray = new THREE.Line(rayGeo, rayMat); ray.visible = false; ctrl.add(ray);
    const s = { i, ctrl, grip, ray, source: null, hit: null, panel: null, prev: [] };
    ctrl.addEventListener('connected', e => { s.source = e.data; if (s === right()) loadRod(); });
    ctrl.addEventListener('disconnected', () => { s.source = null; });
    ctrl.addEventListener('selectstart', () => onSelect(s));
    ctrl.addEventListener('selectend', () => { if (s.panel) s.panel.pointerUp(s.i); });
    scene.add(ctrl, grip);
    return s;
  });
  const hand = h => ctrls.find(s => s.source?.handedness === h);
  const right = () => hand('right'), left = () => hand('left');
  const pulse = (s, intensity, ms) => {
    const a = s?.source?.gamepad?.hapticActuators?.[0];
    if (a) try { a.pulse(Math.min(1, intensity), ms); } catch (e) { /* no haptics */ }
  };
  const pressed = (s, k) => { // button k went down this frame (xr-standard: 1 grip, 4 A/X, 5 B/Y)
    const now = !!s?.source?.gamepad?.buttons[k]?.pressed, was = s.prev[k]; s.prev[k] = now; return now && !was;
  };
  const trigger = s => s?.source?.gamepad?.buttons[0]?.value ?? 0;

  // ---------- rod tip (pivot calibration) ----------
  const calib = new RodCalib({ controllers: ctrls, pulse });
  const say = m => { mr.msg = m; mr.msgUntil = performance.now() + 5000; }; // a message shows for 5 s (or while its step waits)
  calib.onChange = () => say(calib.msg);
  calib.onSaved = () => loadRod();
  const rodLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x40e0ff }));
  function loadRod() {
    const s = right(); rodT = s ? calib.load(s) : null;
    if (!rodT) return;
    rodLine.geometry.setFromPoints([rodT, rodT.clone().setLength(Math.max(0, rodT.length() - 0.15))]); // axis check line
    s.grip.add(rodLine);
  }
  const mmInv = new THREE.Matrix4();
  function rod() { // rod tip and direction, world (m) and model (mm); null if not ready
    const s = right(); if (!s || !rodT || !s.grip.visible) return null;
    s.grip.updateMatrixWorld();
    const tipW = rodT.clone().applyMatrix4(s.grip.matrixWorld), dirW = rodT.clone().transformDirection(s.grip.matrixWorld);
    mmInv.copy(mm.matrixWorld).invert();
    return { s, tipW, tipM: tipW.clone().applyMatrix4(mmInv), dirM: dirW.transformDirection(mmInv) };
  }

  // ---------- box ----------
  const boxViz = new THREE.Group(); boxViz.visible = false; scene.add(boxViz);
  function makeBox(c) { // c = [front-left, front-right, back-left] (world m)
    const X = c[1].clone().sub(c[0]), len = X.length(); X.normalize();
    const B = c[2].clone().sub(c[0]);
    const U = new THREE.Vector3().crossVectors(X, B).normalize();    // up, out of the box top
    const Z = new THREE.Vector3().crossVectors(X, U);                 // towards the front (the trainee)
    const depth = -B.dot(Z);
    const C = c[0].clone().addScaledVector(X, len / 2).addScaledVector(Z, -depth / 2);
    return { c, X, U, Z, len, depth, C };
  }
  function showBox() {
    boxViz.clear(); boxViz.visible = !!box; if (!box) return;
    const { c, X, Z, len, depth } = box, fl = c[0];
    const pts = [fl, fl.clone().addScaledVector(X, len), fl.clone().addScaledVector(X, len).addScaledVector(Z, -depth), fl.clone().addScaledVector(Z, -depth)];
    boxViz.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x7fd4ff })));
    for (const p of c) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.004), new THREE.MeshBasicMaterial({ color: 0xffe08a })); b.position.copy(p); boxViz.add(b); }
  }
  function loadBox() {
    const a = load(BOX_KEY, null);
    box = a?.length === 3 ? makeBox(a.map(p => new THREE.Vector3().fromArray(p))) : null;
    showBox(); placeElbow();
  }
  function boxPoint(s) {
    const r = rod(); if (!r) { say('Calibrate the rod tip first'); return; }
    mr.corners.push(r.tipW.clone()); pulse(s, 0.6, 60);
    if (++mr.boxStep < 3) { say(`Rod tip on the ${CORNERS[mr.boxStep]} corner of the box top, press trigger`); return; }
    mr.boxStep = -1;
    const b = makeBox(mr.corners);
    if (b.len < 0.15 || b.depth < 0.1 || b.U.y < 0.8) {
      say(`Corners look wrong (${(b.len * 100).toFixed(0)} × ${(b.depth * 100).toFixed(0)} cm${b.U.y < 0.8 ? ', top not level or wrong order' : ''}) — calibrate again`);
      pulse(s, 1, 60); setTimeout(() => pulse(s, 1, 60), 150); return;
    }
    box = b; save(BOX_KEY, mr.corners.map(p => p.toArray()));
    say(`Box saved: ${(b.len * 100).toFixed(1)} × ${(b.depth * 100).toFixed(1)} cm ✓`);
    pulse(s, 1, 200); showBox(); placeElbow(); placeUI();
  }

  // elbow in the box: lateral (LA) up, humerus (SH) along the box length, skin top on the cloth, then the fit nudges
  function placeElbow() {
    if (!mr.active) return;
    elbow.visible = !!box; if (!box) return;
    const L = box.X.clone().multiplyScalar(fit.flip ? 1 : -1);  // proximal: left end of the box (Swap ends = right)
    const Mw = new THREE.Matrix4().makeBasis(box.U, new THREE.Vector3().crossVectors(L, box.U), L);
    const Mm = new THREE.Matrix4().makeBasis(LA, PO, SH).transpose();
    const q = new THREE.Quaternion().setFromRotationMatrix(Mw.multiply(Mm))
      .premultiply(new THREE.Quaternion().setFromAxisAngle(L, D2R(fit.tilt)))
      .premultiply(new THREE.Quaternion().setFromAxisAngle(box.U, D2R(fit.yaw)));
    const isoW = box.C.clone().addScaledVector(box.U, (fit.y - topMm) / 1000)
      .addScaledVector(box.X, fit.x / 1000).addScaledVector(box.Z, fit.z / 1000);
    elbow.quaternion.copy(q);
    elbow.position.copy(isoW).sub(isoM.clone().applyQuaternion(q));
    elbow.updateMatrixWorld(true);
  }
  const nudge = (k, d) => () => { fit[k] = k === 'flip' ? !fit.flip : +(fit[k] + d).toFixed(1); save(FIT_KEY, fit); placeElbow(); };

  // ---------- view and page controls ----------
  let lastObl = 30;
  const setObl = a => { $('obl').value = a; $('obl').dispatchEvent(new Event('input')); if (a) lastObl = a; };
  function cycleView() { // Y: AP -> lateral -> oblique -> AP
    if (state.view === 90) { $('ap').click(); setObl(lastObl); } else if (state.obl) setObl(0); else $('lat').click();
  }
  function stepObl(sign) { // thumbstick
    const a = THREE.MathUtils.clamp((state.view === 90 ? lastObl : state.obl) + 5 * sign, -45, 45);
    if (state.view === 90) $('ap').click();
    setObl(a);
  }
  const done = id => () => { if (!$(id).disabled) { $(id).click(); mr.needOut = true; mr.err = ''; } };
  const leave = done('leave'), withdraw = done('withdraw');

  // ---------- panels ----------
  const btn = (x, y, w, h, label, onPress, extra = {}) => ({ type: 'button', x, y, w, h, label, onPress, size: 24, ...extra });
  const statusText = () => {
    if (mr.msg && (calib.armed || calib.cap || mr.boxStep >= 0 || performance.now() < mr.msgUntil)) return mr.msg;
    if (!rodT) return 'Calibrate the rod tip (rod in a dent, rotate 5 s)';
    if (!box) return 'Calibrate the box: rod tip on 3 corners of the box top';
    if (mr.err) return mr.err;
    if (mr.needOut && !logic.active) return 'Pull the rod out of the skin for the next wire';
    const st = logic.state();
    if (st.key === 'none' && !logic.full) return 'Push the rod tip through the cloth to start a wire';
    if (st.key === 'outside') return 'Tip at the skin: aim, then push in';
    return st.text;
  };
  const fitText = () => `Fit: ${fit.x} / ${fit.z} / ${fit.y} mm · turn ${fit.yaw}° · tilt ${fit.tilt}°${fit.flip ? ' · ends swapped' : ''}`;
  const row = (y, h, defs) => defs.map(([label, f], i) => btn(20 + i * 88, y, 80, h, label, f, { size: 22 }));
  const items = [
    { type: 'label', x: 20, y: 56, w: 520, h: 30, size: 24, weight: 700, color: '#ffe08a', label: () => wrap(statusText(), 40)[0] },
    { type: 'label', x: 20, y: 88, w: 520, h: 30, size: 24, weight: 700, color: '#ffe08a', label: () => wrap(statusText(), 40).slice(1).join(' ') },
    { type: 'label', x: 20, y: 124, w: 520, h: 28, size: 22, label: () => `Wires ${logic.wires.length}/4 · passes ${logic.passes} · ${$('viewname').textContent} · shots ${state.shots}` },
    btn(20, 162, 255, 56, 'Calibrate rod tip', () => { mr.boxStep = -1; calib.arm(); }, { active: () => calib.armed || !!calib.cap }),
    btn(285, 162, 255, 56, () => (box ? 'Re-calibrate box' : 'Calibrate box'), () => {
      calib.armed = false;
      if (mr.boxStep >= 0) { mr.boxStep = -1; say('Box calibration cancelled'); return; }
      if (!rodT) { say('Calibrate the rod tip first'); return; }
      mr.boxStep = 0; mr.corners = []; say(`Rod tip on the ${CORNERS[0]} corner of the box top, press trigger`);
    }, { active: () => mr.boxStep >= 0 }),
    { type: 'slider', x: 30, y: 266, w: 500, h: 28, label: () => `Skin ${Math.round(mr.opacity * 100)}%${$('skin').checked ? '' : ' (hidden)'} · left grip = show / hide`,
      value: () => mr.opacity, onChange: x => { mr.opacity = x; skinMat.opacity = x; } },
    btn(20, 314, 165, 52, 'Ulnar nerve', () => $('nerve').click(), { active: () => $('nerve').checked }),
    btn(197, 314, 165, 52, () => `Wire ${state.wireMm.toFixed(1)} mm`, () => { $('wired').value = state.wireMm === 1.6 ? '2.0' : '1.6'; $('wired').dispatchEvent(new Event('change')); }),
    btn(374, 314, 165, 52, 'Swap ends', nudge('flip')),
    { type: 'label', x: 20, y: 384, w: 520, h: 26, size: 21, label: fitText },
    ...row(414, 50, [['Left', nudge('x', -1)], ['Right', nudge('x', 1)], ['Back', nudge('z', -1)], ['Front', nudge('z', 1)], ['Down', nudge('y', -1)], ['Up', nudge('y', 1)]]),
    ...row(472, 50, [['↺ 1°', nudge('yaw', 1)], ['↻ 1°', nudge('yaw', -1)], ['Tilt +', nudge('tilt', 1)], ['Tilt −', nudge('tilt', -1)]]),
    btn(372, 472, 168, 50, 'Reset fit', () => { fit = { ...NO_FIT }; save(FIT_KEY, fit); placeElbow(); }, { size: 22 }),
    ...['Right: trigger = drill · A = leave wire · B = withdraw', 'Left: X = shoot · Y = AP / lateral / oblique',
      'stick = oblique angle · grip = skin on / off', 'Rice = soft tissue only. Bone feel comes from', 'the buzz and the wire lock (line stays fixed).']
      .map((label, i) => ({ type: 'label', x: 20, y: 540 + i * 28, w: 520, h: 28, size: 21, label })),
    btn(20, 700, 520, 80, 'Exit MR', () => exit(), { size: 34, weight: 700, color: '#a31616', activeColor: '#c42020' }),
  ];
  const panel = new Panel({ width: 0.56, height: 0.8, items, title: 'K-wire trainer · MR' });
  const wrist = new Panel({ width: 0.12, height: 0.05, items: [btn(4, 4, 112, 42, 'Exit MR', () => exit(), { size: 22, weight: 700, color: '#a31616' })] });
  wrist.mesh.position.set(0, 0.04, 0.07); wrist.mesh.rotation.x = -1.0; // on the left controller, facing the eyes
  const ui = new THREE.Group(); ui.add(panel.mesh); ui.visible = false; scene.add(ui);
  const panels = s => (s === left() ? [panel] : [panel, wrist]).filter(p => p.mesh.parent).map(p => p.mesh);

  function placeUI() { // panel left of the box, monitor behind it, both facing the trainee
    camera.updateMatrixWorld();
    const head = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    if (box) {
      const eye = box.C.clone().addScaledVector(box.Z, box.depth / 2 + 0.35).addScaledVector(box.U, 0.55);
      panel.mesh.position.copy(box.c[0]).addScaledVector(box.X, -0.32).addScaledVector(box.U, 0.32);
      monitor.root.position.copy(box.C).addScaledVector(box.Z, -box.depth / 2 - 0.25).addScaledVector(box.U, 0.42);
      panel.mesh.lookAt(eye); monitor.root.lookAt(eye);
    } else {
      const fwd = camera.getWorldDirection(new THREE.Vector3()); fwd.y = 0; fwd.normalize();
      const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
      panel.mesh.position.copy(head).addScaledVector(fwd, 0.55).addScaledVector(side, -0.3).add(new THREE.Vector3(0, -0.2, 0));
      monitor.root.position.copy(head).addScaledVector(fwd, 1.1).addScaledVector(side, 0.25);
      panel.mesh.lookAt(head); monitor.root.lookAt(head);
    }
  }

  const ray = new THREE.Raycaster(); ray.far = 3;
  function updateRays() {
    const busy = !!logic.active; // rod in the skin: the right trigger drills, it does not press buttons
    for (const s of ctrls) {
      let h = null;
      if (s.source && !(busy && s === right())) {
        s.ctrl.updateMatrixWorld();
        ray.ray.origin.setFromMatrixPosition(s.ctrl.matrixWorld);
        ray.ray.direction.set(0, 0, -1).transformDirection(s.ctrl.matrixWorld);
        h = ray.intersectObjects(panels(s), false)[0] || null;
      }
      const p = h ? h.object.userData.panel : null;
      if (s.panel && s.panel !== p) s.panel.pointerLeave(s.i);
      s.panel = p; s.hit = h ? { panel: p, uv: h.uv } : null;
      s.ray.visible = !!h; if (h) { s.ray.scale.z = h.distance; p.pointerMove(s.i, h.uv); }
    }
  }
  function onSelect(s) {
    if (!mr.active) return;
    if (s.hit) { s.hit.panel.pointerDown(s.i, s.hit.uv); return; }
    if (s !== right()) return;
    if (calib.armed) { calib.start(s); return; }
    if (mr.boxStep >= 0) boxPoint(s);
  }

  // ---------- the wire follows the rod ----------
  const nerveDist = p => {
    const nv = ctx.nerveVerts; let best = Infinity;
    for (let i = 0; i < nv.length; i += 3) {
      const d = (nv[i] - p.x) ** 2 + (nv[i + 1] - p.y) ** 2 + (nv[i + 2] - p.z) ** 2; if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
  function trackWire(dt, now) {
    const r = rod(); if (!r || !box || calib.armed || calib.cap || mr.boxStep >= 0) return;
    const R = r.s; let w = logic.active, rodDepth = 0, changed = false;
    if (w?.locked) {
      logic.aim(r.dirM, r.tipM);
      rodDepth = r.tipM.clone().sub(w.entry).dot(w.dir);
    } else {
      const hit = skinRM.pick(r.tipM.clone().addScaledVector(r.dirM, -BACK_MM), r.dirM);
      const d = hit ? r.tipM.clone().sub(hit.point).dot(r.dirM) : -1; // rod tip depth past the skin (mm)
      if (d <= 0) mr.needOut = false;
      if (!w) {
        if (d > 0 && !mr.needOut && !logic.full && !logic.place(hit.point, hit.normal, r.dirM, state.wireMm)) {
          w = logic.active; logic.push(d); pulse(R, 0.35, 35); changed = true; // short pulse at skin entry
        }
      } else if (d <= 0) { logic.withdraw(); w = null; changed = true; }
      else {
        if (hit.point.distanceTo(w.entry) > FOLLOW_MM || THREE.MathUtils.radToDeg(r.dirM.angleTo(w.dir)) > FOLLOW_DEG) logic.move(hit.point, hit.normal, r.dirM);
        logic.push(d);
      }
      rodDepth = d;
    }
    // drilling: trigger held, at the near cortex or in bone, rod pushed up to the tip
    mr.err = '';
    let drilled = false;
    if (w && trigger(R) > 0.5 && (w.locked || logic.state().key === 'cortex')) {
      if (logic.bending) { /* the status line shows WIRE BENDING */ }
      else if (rodDepth < w.depth - PUSH_LAG_MM) mr.err = 'Push the rod in while drilling';
      else {
        mr.drillAcc += dt;
        while (mr.drillAcc >= 1 / DRILL_MM_S) {
          mr.drillAcc -= 1 / DRILL_MM_S; const e = logic.drill(); drilled = !e; if (e) { mr.err = e; mr.drillAcc = 0; break; }
        }
      }
    } else mr.drillAcc = 0;

    // haptics (right controller)
    const key = logic.active ? logic.state().key : 'none';
    if (key !== mr.key) {
      if (key === 'cortex') pulse(R, 0.8, 70);                                          // cortex contact
      if (mr.key === 'drilling' && key === 'exit') pulse(R, 1, 30);                     // far-cortex exit (sharp)
      mr.key = key; changed = true;
    }
    if (key === 'drilling' && trigger(R) > 0.5 && !mr.err && now - mr.lastBuzz > 90) { pulse(R, 0.3, 110); mr.lastBuzz = now; } // steady buzz
    if (logic.active?.depth > 0 && now - mr.lastWarn > 280 && nerveDist(logic.active.tip) < NERVE_WARN_MM) { pulse(R, 1, 90); mr.lastWarn = now; } // nerve warning
    if (changed || drilled) refreshUI(); else drawWires();
  }

  // ---------- session ----------
  const saved = {};
  async function start() {
    try {
      const session = await navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['local-floor'] });
      renderer.xr.setReferenceSpaceType('local-floor');
      await renderer.xr.setSession(session);
    } catch (e) { alert('Could not start MR: ' + e.message); }
  }
  function exit() { renderer.xr.getSession()?.end(); }
  renderer.xr.addEventListener('sessionstart', () => {
    Object.assign(saved, { pos: elbow.position.clone(), quat: elbow.quaternion.clone(), mon: monitor.root.position.clone(),
      monQ: monitor.root.quaternion.clone(), cam: camera.position.clone(), camQ: camera.quaternion.clone(), bg: scene.background, op: skinMat.opacity });
    mr.active = true; mr.frames = 0; mr.msg = ''; mr.drawn = ''; scene.background = null; skinMat.opacity = mr.opacity;
    ui.visible = true; loadBox(); loadRod();
  });
  renderer.xr.addEventListener('sessionend', () => {
    mr.active = false; calib.armed = false; calib.cap = null; mr.boxStep = -1;
    elbow.position.copy(saved.pos); elbow.quaternion.copy(saved.quat); elbow.visible = true;
    monitor.root.position.copy(saved.mon); monitor.root.quaternion.copy(saved.monQ);
    camera.position.copy(saved.cam); camera.quaternion.copy(saved.camQ);
    scene.background = saved.bg; skinMat.opacity = saved.op; ui.visible = false; boxViz.visible = false;
    dispatchEvent(new Event('resize')); refreshUI();
  });
  (async () => {
    if (navigator.xr && await navigator.xr.isSessionSupported('immersive-ar').catch(() => false)) $('mr').hidden = false;
  })();
  $('mr').onclick = start;

  let last = performance.now();
  function frame() {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (++mr.frames === 3) placeUI(); // the head pose is known after the first XR frames
    const L = left(), R = right();
    if (L && !wrist.mesh.parent) L.grip.add(wrist.mesh);
    if (L) {
      if (pressed(L, 4)) $('shoot').click();
      if (pressed(L, 5)) cycleView();
      if (pressed(L, 1)) $('skin').click();
      const sx = L.source.gamepad?.axes[2] ?? 0;
      if (Math.abs(sx) > 0.6) { if (now - (L.stickT || 0) > 300) { L.stickT = now; stepObl(Math.sign(sx)); } } else L.stickT = 0;
    }
    if (R) { if (pressed(R, 4)) leave(); if (pressed(R, 5)) withdraw(); }
    calib.update(dt);
    updateRays();
    trackWire(dt, now);
    const text = [statusText(), fitText(), $('viewname').textContent, state.shots, logic.wires.length, logic.passes, state.wireMm, mr.opacity,
      $('skin').checked, $('nerve').checked, calib.armed, mr.boxStep, !!box].join('|');
    if (text !== mr.drawn) { mr.drawn = text; panel.draw(); }
  }

  return { get active() { return mr.active; }, frame, start, exit, debug: { mr, ctrls, calib, panel, wrist, get box() { return box; }, fit: () => fit, topMm } };
}
