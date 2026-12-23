// Phase 4: mixed reality on Meta Quest 3 (WebXR immersive-ar = passthrough, local-floor).
// Props: a rice box with cloth over the top (= lateral skin); a rod taped to a controller (= K-wire): right controller for a left
// elbow, left controller for a right elbow (a rod on each; the wire hand can also be chosen by hand).
// Rod: tip + direction calibrated as in hakak01/knee-tears (calibration.js, finetune.js), one calibration per controller (rods.js).
// Box: rod tip on 2 top corners and 1 bottom corner at the back, any order (boxmath.js), on its own page = the whole box with its height.
// The elbow lies INSIDE the box, lateral side up, humerus along the box length, the lateral skin a little under the cloth (SINK_MM).
// AP position: front to the ceiling, half-way down the box, the lateral skin a little behind the FRONT side (needs an opening there for the rod).
// Shared settings (view, skin, nerve, wire size, shoot, leave, withdraw) press the page's own controls, so the page and MR always agree. Panels: panel.js.
import * as THREE from 'three';
import { Panel } from './panel.js';
import { Calibrator, COLORS } from './calibration.js';
import { FineTune, MOVE_LABEL, TURN_LABEL } from './finetune.js';
import { MOVES, TURNS } from './finetunemath.js';
import { rods, saveRods, otherHand, rodReady, rodPose, rodLen, rodSummary } from './rods.js';
import { poseElbow, poseAxes } from './carm.js';
import { solveBox, sameCorner } from './boxmath.js';
import { TakeOut } from './takeout.js';
import { Mover } from './uimove.js';

const BOX_KEY = 'box3D', FIT_KEY = { lat: 'boxFit', ap: 'boxFitAP' }, HAND_KEY = 'supracondylar.wireHand', PLACE_KEY = 'supracondylar.places';
const CORNERS = ['FRONT-LEFT, TOP', 'FRONT-RIGHT, TOP', 'BACK-LEFT, BOTTOM'];
const DRILL_MM_S = 8;           // speed forward (trigger held) and backward (B / Y held)
const NERVE_WARN_MM = 5;        // warning buzz when the wire tip is this close to the ulnar nerve or the brachial artery
const BACK_MM = 200;            // the rod line is traced from this far behind the tip to find the skin
const FOLLOW_MM = 0.2, FOLLOW_DEG = 0.2; // a free wire follows the rod when it moves more than this
const TOP_R_MM = 25;            // skin top = highest lateral skin point within this radius of the isocentre
const ON_BOX_MM = 100;          // the part of the arm this near the isocentre must fit in the box
const SHOULDER_M = 0.25;         // the bone icon (takeout.js) is this far from the middle of the box: the menu stays clear of it
const SINK_MM = 20;             // the lateral skin is this far inside the box (less in a small box: then the arm is in the middle)
const FORE_MM = 90, FORE_FROM = 70, FORE_TO = 270; // grip within 9 cm of the forearm or hand (7-27 cm from the elbow) = hold it
const FORE_OUT = 45;            // bones out in the room: ulna and radius further than this (mm) from the elbow = bend / turn; the rest = carry
const SAME_MM = 40;             // bones out: a free wire keeps its place on the arm while the rod line moves less than this
const SEE_DEG = 45, SEE_M = 2;  // bones out: X-ray screen further off than this from where you look = it comes to you when you shoot
const HOLD_LIVE_MS = 400;       // X (A) held longer than this = live X-ray until it is let go (as a foot pedal)
const NO_FIT = { x: 0, y: 0, z: 0, yaw: 0, tilt: 0, flip: false };

const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };
const wrap = (t, n) => { const out = ['']; for (const w of t.split(' ')) { if ((out.at(-1) + ' ' + w).trim().length > n) out.push(w); else out[out.length - 1] = (out.at(-1) + ' ' + w).trim(); } return out; };

export function setupMR(app) {
  const { renderer, scene, camera, elbow, mm, bonesG, bonesRM, meshes, logic, skinRM, ctx, state, refreshUI, drawWires, monitor, SH, LA, PO, $, setSide, setPose, setLive, onTable, motion, moveElbow, elbowStuck, rotName } = app;
  const isoM = ctx.iso.clone().multiplyScalar(0.001); // isocentre in the elbow group (metres)
  const D2R = THREE.MathUtils.degToRad;

  // highest lateral skin point near the elbow (mm above the isocentre): the side of the arm nearest the cloth
  const sp = skinRM.meshes[0].geometry.attributes.position, v = new THREE.Vector3();
  let topMm = 0, backMm = 0, medMm = 0; // backMm, medMm = how far the back and the medial side of the arm reach from the isocentre (mm)
  for (let i = 0; i < sp.count; i++) {
    v.fromBufferAttribute(sp, i).sub(ctx.iso);
    if (Math.hypot(v.dot(SH), v.dot(PO)) < TOP_R_MM) topMm = Math.max(topMm, v.dot(LA));
    if (Math.abs(v.dot(SH)) < ON_BOX_MM) { backMm = Math.max(backMm, v.dot(PO)); medMm = Math.max(medMm, -v.dot(LA)); }
  }
  const SKIN = ['ghost', 'full', 'off'], setSkin = m => { $('skin').value = m; $('skin').dispatchEvent(new Event('change')); };

  const mr = { active: false, frames: 0, msg: '', err: '', corners: [], heads: [], boxMsg: '', boxBad: false, needOut: false, key: 'none',
    drillAcc: 0, lastBuzz: 0, lastWarn: 0, page: 'main', sideAsk: -1e9 };
  const isAP = () => state.pose === 'ap', loadFit = () => ({ ...NO_FIT, ...load(FIT_KEY[state.pose], {}) }); // each position has its own fit
  let box = null, fit = loadFit();
  const handFor = side => (side === 'right' ? 'left' : 'right'); // the hand that comes in from the distal-lateral side
  let wireHand = load(HAND_KEY, null); if (wireHand !== 'right' && wireHand !== 'left') wireHand = handFor(state.side);
  let calHand = wireHand; // the rod shown on the Rod page

  // ---------- controllers ----------
  const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
  const rayMat = new THREE.LineBasicMaterial({ color: 0x8fe3ff });
  const ctrls = [0, 1].map(i => {
    const ctrl = renderer.xr.getController(i), grip = renderer.xr.getControllerGrip(i);
    const ray = new THREE.Line(rayGeo, rayMat); ray.visible = false; ctrl.add(ray);
    const s = { i, ctrl, grip, ray, source: null, hit: null, panel: null, bar: null, prev: [], edge: [] };
    ctrl.addEventListener('connected', e => { s.source = e.data; });
    ctrl.addEventListener('disconnected', () => { s.source = null; });
    ctrl.addEventListener('selectstart', () => onSelect(s));
    ctrl.addEventListener('selectend', () => { if (s.panel) s.panel.pointerUp(s.i); });
    scene.add(ctrl, grip);
    return s;
  });
  const hand = h => ctrls.find(s => s.source?.handedness === h);
  const wireC = () => hand(wireHand), otherC = () => hand(otherHand(wireHand)); // the wire driver, and the hand for C-arm and view
  const pulse = (s, intensity, ms) => {
    const a = s?.source?.gamepad?.hapticActuators?.[0];
    if (a) try { a.pulse(Math.min(1, intensity), ms); } catch (e) { /* no haptics */ }
  };
  const readButtons = s => { // edge[k] = button k went down this frame (xr-standard: 1 grip, 4 A/X, 5 B/Y)
    for (const k of [1, 4, 5]) { const now = !!s.source?.gamepad?.buttons[k]?.pressed; s.edge[k] = now && !s.prev[k]; s.prev[k] = now; }
  };
  const trigger = s => s?.source?.gamepad?.buttons[0]?.value ?? 0;

  // ---------- the rods: calibration (as knee-tears), one per controller ----------
  const say = m => { mr.msg = m; mr.msgUntil = performance.now() + 5000; }; // a message shows for 5 s (or while its step waits)
  const tracked = h => { const s = hand(h); return s?.grip.visible ? s : null; };
  function rodWorld(h) { // tip and direction of a rod in the room (m), or null
    const s = tracked(h); if (!s || !rods[h].hasTip) return null;
    s.grip.updateMatrixWorld();
    const p = rodPose(h);
    return { s, tipW: new THREE.Vector3(...p.tip).applyMatrix4(s.grip.matrixWorld), dirW: new THREE.Vector3(...p.axis).transformDirection(s.grip.matrixWorld) };
  }
  const cals = Object.fromEntries(['right', 'left'].map(h => [h, new Calibrator({ hand: h, store: rods[h], save: saveRods,
    rawGrip: () => tracked(h)?.grip ?? null, tipWorld: () => rodWorld(h)?.tipW ?? null, dirWorld: () => rodWorld(h)?.dirW ?? null,
    haptic: (k, ms) => pulse(hand(h), k, ms) })]));
  const cal = () => cals[calHand];
  const ft = new FineTune({ ctrl: hand, held: h => { const s = hand(h); return trigger(s) > 0.5 && !s?.hit; }, pulse: (h, k, ms) => pulse(hand(h), k, ms), onChange: () => {} });

  // each rod is drawn as a thin line with a ball at the tip: does it lie on the real rod?
  const rodViz = Object.fromEntries(['right', 'left'].map(h => {
    const g = new THREE.Group(), line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]), new THREE.LineBasicMaterial({ color: 0x40e0ff }));
    g.add(line, new THREE.Mesh(new THREE.SphereGeometry(0.003, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffe08a }))); g.visible = false;
    return [h, { g, line }];
  }));
  const Zm = new THREE.Vector3(0, 0, -1);
  function drawRods() {
    for (const h of ['right', 'left']) {
      const s = hand(h), { g, line } = rodViz[h];
      g.visible = !!s && rods[h].hasTip && (mr.page === 'main' || mr.page === 'box' ? h === wireHand : h === calHand && mr.page === 'rod');
      if (!g.visible) continue;
      if (g.parent !== s.grip) s.grip.add(g);
      const p = rodPose(h);
      g.position.fromArray(p.tip); g.quaternion.setFromUnitVectors(Zm, new THREE.Vector3(...p.axis));
      line.visible = rods[h].hasAxis; line.scale.z = rodLen(h);
    }
  }
  const mmInv = new THREE.Matrix4();
  function rod() { // the wire hand's rod: tip and direction, world (m) and model (mm; goes with the bones when they are out); null if not ready
    const r = rodReady(wireHand) ? rodWorld(wireHand) : null; if (!r) return null;
    bonesG.updateWorldMatrix(true, false); mmInv.copy(bonesG.matrixWorld).invert();
    return { ...r, tipM: r.tipW.clone().applyMatrix4(mmInv), dirM: r.dirW.clone().transformDirection(mmInv) };
  }
  const needRod = () => `Calibrate the ${wireHand.toUpperCase()} rod first (Calibrate rods)`;

  // ---------- box ----------
  const boxViz = new THREE.Group(); boxViz.visible = false; scene.add(boxViz);
  function makeBox(c, height) { // c = [front-left, front-right, back-left] of the top (world m)
    const X = c[1].clone().sub(c[0]), len = X.length(); X.normalize();
    const B = c[2].clone().sub(c[0]);
    const U = new THREE.Vector3().crossVectors(X, B).normalize();    // up, out of the box top
    const Z = new THREE.Vector3().crossVectors(X, U);                 // towards the front (the trainee)
    const depth = -B.dot(Z);
    const C = c[0].clone().addScaledVector(X, len / 2).addScaledVector(Z, -depth / 2);
    return { c, X, U, Z, len, depth, height, C }; // C = middle of the top
  }
  function showBox() {
    boxViz.clear(); boxViz.visible = !!box; if (!box) return;
    const { c, X, U, Z, len, depth, height, C } = box, g = new THREE.BoxGeometry(len, height, depth);
    // the 12 edges, and the far walls and floor seen from inside, faint: shows that the arm is IN the box
    const walls = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x2f6f94, transparent: true, opacity: 0.3, side: THREE.BackSide, depthWrite: false }));
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0x7fd4ff }));
    walls.renderOrder = -1;
    for (const o of [walls, lines]) { o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, U, Z)); o.position.copy(C).addScaledVector(U, -height / 2); boxViz.add(o); }
    for (const p of [c[0], c[1], c[2].clone().addScaledVector(U, -height)]) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.004), new THREE.MeshBasicMaterial({ color: 0xffe08a })); b.position.copy(p); boxViz.add(b); }
  }
  function loadBox() {
    const a = load(BOX_KEY, null);
    box = a?.c?.length === 3 && a.height > 0 ? makeBox(a.c.map(p => new THREE.Vector3().fromArray(p)), a.height) : null;
    showBox(); placeElbow();
  }
  // while the box is calibrated: a numbered dot on each corner; the arm, C-arm and X-ray screen are hidden, the menu is out of the way
  const dots = new THREE.Group(), dotGeo = new THREE.SphereGeometry(0.005, 12, 8); scene.add(dots);
  const headPos = () => { camera.updateMatrixWorld(); return new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld); };
  function numberSprite(n) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    g.fillStyle = '#0b5cad'; g.beginPath(); g.arc(32, 32, 31, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = '700 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n, 32, 35);
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), toneMapped: false })); m.scale.setScalar(0.035); return m;
  }
  function drawDots() {
    for (const o of dots.children) { o.material.map?.dispose(); o.material.dispose(); }
    dots.clear();
    mr.corners.forEach((p, i) => {
      const b = new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color: 0xffe08a })), n = numberSprite(i + 1);
      b.position.copy(p); n.position.copy(p); n.position.y += 0.035; dots.add(b, n);
    });
  }
  const boxSay = (m, bad = false) => { mr.boxMsg = m; mr.boxBad = bad; };
  function openBox() {
    if (!rodReady(wireHand)) { say(needRod()); return; }
    taken.reset(); setLive(false);
    setPage('box'); mr.corners = []; boxSay(''); drawDots();
    elbow.visible = boxViz.visible = monitor.root.visible = false;
    const head = headPos(); mr.heads = [head]; // the menu goes further away, at eye height: above the sight line to the box
    const fwd = camera.getWorldDirection(new THREE.Vector3()); fwd.y = 0; fwd.normalize();
    panel.mesh.position.copy(head).addScaledVector(fwd, 1.2); panel.mesh.lookAt(head);
  }
  function closeBox(m) { // back to the main page, with the new box or (cancel) the old one
    mr.corners = []; setPage('main'); say(m); placeUI();
  }
  function undoCorner() {
    if (!mr.corners.length) { boxSay('No corner to undo yet.'); return; }
    mr.corners.pop(); mr.heads.pop(); drawDots(); boxSay(`Corner ${mr.corners.length + 1} removed.`); pulse(wireC(), 0.4, 40);
  }
  function boxPoint(s) {
    const no = m => { boxSay(m, true); pulse(s, 1, 60); setTimeout(() => pulse(s, 1, 60), 150); };
    const r = rod(); if (!r) { no(rodReady(wireHand) ? 'Controller not seen. Hold it in view and press again.' : needRod()); return; }
    const p = r.tipW.clone(), same = sameCorner(mr.corners, p);
    if (same.i >= 0) { no(`Only ${(same.d * 100).toFixed(1)} cm from corner ${same.i + 1}: this looks like the same corner. Go to another corner.`); return; }
    if (mr.corners.length < 2) { mr.corners.push(p); mr.heads.push(headPos()); drawDots(); boxSay(`Corner ${mr.corners.length} recorded ✓`); pulse(s, 0.6, 60); return; }
    const hs = [...mr.heads, headPos()], head = hs.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(hs.length); // mean: you lean over the box
    const q = solveBox([...mr.corners, p], head);
    if (!q.ok) { no(`${q.reason} Corner 3 not recorded: touch it again, or undo corner 2.`); return; }
    box = makeBox(q.c, q.height); save(BOX_KEY, { c: q.c.map(v => v.toArray()), height: q.height }); pulse(s, 1, 200);
    const warn = q.warn || (box.height * 1000 < topMm + medMm ? 'box lower than the arm' : ''), cm = m => (m * 100).toFixed(0);
    closeBox(`Box saved ✓ About ${cm(box.len)} × ${cm(box.depth)} cm, ${cm(box.height)} cm high${warn ? `. Check: ${warn}` : ''}`);
  }

  // elbow inside the box: lateral up, humerus along the box length, forearm towards you, skin a little under the cloth, then the fit nudges.
  // Left elbow: proximal = left end of the box; right elbow (mirrored): right end. Swap ends turns it half round.
  // AP position: front to the ceiling, half-way down the box, lateral side towards you a little behind the front side of the box,
  // proximal = right end for a left elbow.
  function isoInBox() { // mm from the middle of the box top to the isocentre: u = up, z = towards the front
    const gap = room => THREE.MathUtils.clamp((room * 1000 - topMm - medMm) / 2, 0, SINK_MM); // lateral skin to the cloth or the front side
    if (!isAP()) return { u: -gap(box.height) - topMm, z: 0 };
    return { u: Math.max(-box.height * 500, backMm - box.height * 1000), z: box.depth * 500 - gap(box.depth) - topMm }; // the back of the arm stays above the floor
  }
  function placeElbow() {
    if (!mr.active) return;
    elbow.visible = !!box; if (!box) return;
    const axes = poseAxes(isAP(), state.side === 'right', box.X, box.U, fit.flip);
    const nudges = new THREE.Quaternion().setFromAxisAngle(box.U, D2R(fit.yaw)).multiply(new THREE.Quaternion().setFromAxisAngle(axes.H, D2R(fit.tilt)));
    const at = isoInBox();
    const isoW = box.C.clone().addScaledVector(box.U, (at.u + fit.y) / 1000).addScaledVector(box.X, fit.x / 1000).addScaledVector(box.Z, (at.z + fit.z) / 1000);
    poseElbow(elbow, { LA, PO, SH }, isoM, axes, isoW, nudges);
  }
  const nudge = (k, d) => () => { fit[k] = k === 'flip' ? !fit.flip : +(fit[k] + d).toFixed(1); save(FIT_KEY[state.pose], fit); placeElbow(); };

  // ---------- take the bones out (takeout.js) ----------
  const hp = bonesRM.meshes[0].geometry.attributes.position, end = new THREE.Vector3(); // shoulder end of the humerus (mm)
  let far = -Infinity, n = 0;
  for (let i = 0; i < hp.count; i++) far = Math.max(far, v.fromBufferAttribute(hp, i).dot(SH));
  for (let i = 0; i < hp.count; i++) if (v.fromBufferAttribute(hp, i).dot(SH) > far - 5) { end.add(v); n++; }
  const taken = new TakeOut({ scene, mm, group: bonesG, bones: bonesRM, iso: ctx.iso, end: end.divideScalar(n), axis: SH, pulse,
    lift: p => p.addScaledVector(box.U, Math.max(0.08, box.C.clone().sub(p).dot(box.U) + 0.07)), // above the cloth, so the hand can reach it
    isFore: (part, p) => (part === 'ulna' || part === 'radius') && p.clone().sub(motion.C).dot(foreDir()) > FORE_OUT,
    onOut: moved, onHome: () => { moved(); if (mr.uiMoved) { mr.uiMoved = false; placeUI(); } } });
  function moved() { // the bones left the arm or came back: a wire locked in bone stays, a free one is off
    if (logic.active && !logic.active.locked) logic.withdraw();
    logic.bending = null; mr.err = ''; mr.drillAcc = 0; mr.needOut = true; refreshUI();
  }

  // ---------- move the elbow by hand (motion.js): hold the forearm or hand with the grip button; the humerus stays still ----------
  let fore = null, movedAt = 0; // fore = { s, at, flex, rot }: the holding controller, its place on the radius, the pose (free, before the limits)
  const inModel = s => { s.grip.updateMatrixWorld(); bonesG.updateWorldMatrix(true, false); return bonesG.matrixWorld.clone().invert().multiply(s.grip.matrixWorld); };
  const foreDir = () => motion.uf.clone().transformDirection(motion.ulna); // elbow -> wrist
  const fromElbow = M => new THREE.Vector3().setFromMatrixPosition(M).sub(motion.C); // mm
  function dropFree() { // out in the room a wire that is only on the rod, not locked in bone, is no reason to wait: it is taken off
    if (taken.out && logic.active && !logic.active.locked) { logic.withdraw(); mr.needOut = true; refreshUI(); }
  }
  function moveTo(flex, rot) { // also from the panel; settles in frame() when it stops
    dropFree();
    if (logic.active) { say('Leave or withdraw the wire first'); return false; }
    const err = moveElbow(flex, rot, false); if (err) { say(err); return false; }
    movedAt = performance.now(); mr.needOut = true; return true; // the arm may land on the rod: pull it out before the next wire
  }
  function holdForearm(s) { // grip button down: true = the forearm was near
    if (!box || !s?.source || !s.grip.visible) return false;
    const M = inModel(s), p = fromElbow(M), u = foreDir();
    if (taken.out ? taken.near(s) !== 'forearm' : p.distanceTo(u.multiplyScalar(THREE.MathUtils.clamp(p.dot(u), FORE_FROM, FORE_TO))) > FORE_MM) return false;
    dropFree(); const err = logic.active ? 'Leave or withdraw the wire first' : elbowStuck();
    if (err) { say(err); pulse(s, 1, 60); return true; }
    fore = { s, at: motion.radius.clone().invert().multiply(M), flex: motion.flex, rot: motion.rot }; pulse(s, 0.6, 40); return true;
  }
  function moveForearm() {
    const { s } = fore;
    if (!s.source || !s.prev[1]) { pulse(s, 0.3, 30); fore = null; motion.settle(); return; }
    if (!s.grip.visible) return; // controller not seen: wait
    // the grip was taken at a fixed spot of the radius: find the flexion and rotation that bring this spot to the hand (3 rounds are enough)
    const M = inModel(s), hand = fromElbow(M), q = new THREE.Quaternion(), deg = 180 / Math.PI;
    const spot = () => motion.F(fore.flex).multiply(motion.P(fore.rot)).multiply(fore.at);
    for (let i = 0; i < 3; i++) {
      const ax = fore.flex >= motion.m.scannedFlexionDeg ? motion.n : motion.n2, a = fromElbow(spot()).projectOnPlane(ax), b = hand.clone().projectOnPlane(ax);
      if (a.length() > 30 && b.length() > 30) fore.flex -= Math.atan2(a.clone().cross(b).dot(ax), a.dot(b)) * deg;
      q.setFromRotationMatrix(new THREE.Matrix4().extractRotation(M.clone().multiply(spot().invert()))); // the turn still missing: take its part round the forearm
      const d = motion.dA.clone().transformDirection(motion.F(fore.flex)), roll = 2 * Math.atan2(q.x * d.x + q.y * d.y + q.z * d.z, q.w);
      fore.rot += (roll > Math.PI ? roll - 2 * Math.PI : roll < -Math.PI ? roll + 2 * Math.PI : roll) * deg;
    }
    if (!moveTo(fore.flex, fore.rot)) { fore = null; return; }
    const end = Math.abs(motion.flex - fore.flex) > 0.5 || Math.abs(motion.rot - fore.rot) > 0.5;
    if (end && !fore.end) pulse(s, 0.7, 50); fore.end = end; // end of the movement
  }

  // ---------- view and page controls ----------
  let lastObl = 30;
  const setObl = a => { $('obl').value = a; $('obl').dispatchEvent(new Event('input')); if (a) lastObl = a; };
  const setAP = () => { $('ap').click(); setObl(0); }, setOblique = () => { $('ap').click(); setObl(lastObl); };
  function cycleView() { // Y: AP -> lateral -> oblique -> AP + lateral together (the C-arm stays where it is) -> AP
    if (state.both) setAP(); else if (state.view === 90) setOblique(); else if (state.obl) $('both').click(); else $('lat').click();
  }
  function stepObl(sign) { // thumbstick
    const a = THREE.MathUtils.clamp((state.view === 90 || state.both ? lastObl : state.obl) + 5 * sign, -45, 45);
    if (state.view === 90 || state.both) $('ap').click();
    setObl(a);
  }
  function shoot() { $('shoot').click(); seeScreen(); } // live on = this stops it
  const live = () => { setLive(!state.live); if (state.live) seeScreen(); };
  let pedal = 0; // when X (A) was pressed; -1 = live, until it is let go
  function shootButton(L, now) {
    if (L?.edge[4]) { pedal = state.live ? 0 : now; shoot(); } // tap = one picture, or live off
    else if (pedal && !L?.prev[4]) { if (pedal < 0) setLive(false); pedal = 0; }
    else if (pedal > 0 && now - pedal > HOLD_LIVE_MS) { pedal = -1; setLive(true); }
  }
  function seeScreen() {
    if (!taken.out) return;
    camera.updateMatrixWorld(); // the bones may be far from the box: the X-ray must be seen
    const to = monitor.root.position.clone().sub(headPos()), off = to.angleTo(camera.getWorldDirection(new THREE.Vector3()));
    if (to.length() > SEE_M || off > D2R(SEE_DEG)) { mr.uiMoved = true; placeUI(true); }
  }
  const done = id => () => { if (!$(id).disabled) { $(id).click(); mr.needOut = true; mr.err = ''; } };
  const doLeave = done('leave');
  const leave = () => { if (taken.out && logic.active && !logic.active.inBone) { say('Not in bone yet: drill it in first'); return; } doLeave(); };

  // ---------- elbow side and wire hand ----------
  function setWireHand(h) {
    if (logic.active) { say('Leave or withdraw the wire first'); return; }
    if (mr.page === 'box') closeBox('');
    wireHand = calHand = h; mr.needOut = false; mr.err = ''; save(HAND_KEY, h);
    say(rodReady(h) ? `The ${h.toUpperCase()} controller now holds the wire` : `The ${h.toUpperCase()} rod is not calibrated yet: press Calibrate rods`);
  }
  function changeElbow() { // the wire goes to the other hand; wires in = ask first
    if (logic.all().length && performance.now() - mr.sideAsk > 4000) { mr.sideAsk = performance.now(); say('This removes the wires (new case): press again'); return; }
    mr.sideAsk = -1e9;
    setSide(state.side === 'right' ? 'left' : 'right'); // also gives the wire to the other hand
    placeElbow(); placeUI();
  }
  function changePose() { // the wires stay in the bone and turn with the arm; a wire on the rod cannot
    if (logic.active) { say('Leave or withdraw the wire first'); return; }
    setPose(isAP() ? 'lat' : 'ap');
    mr.needOut = true; mr.err = ''; // the arm may land on the rod: pull it out before the next wire
    say(isAP() ? 'AP position: front of the elbow to the ceiling. Wire in through the front side of the box.' : 'Lateral position: lateral side up, in the box');
  }
  function setPage(p) {
    for (const c of Object.values(cals)) if (c.isRecording()) c.reset(); // a half recording is not used
    if (p !== 'tune') ft.update(0, false);
    if (mr.page === 'box' && p !== 'box') { mr.corners = []; drawDots(); monitor.root.visible = true; showBox(); placeElbow(); }
    mr.page = p; panel.setItems(pages[p]);
  }
  const pickRod = h => { if (cal().isRecording()) return; calHand = h; ft.select(h); };

  // ---------- panels ----------
  const btn = (x, y, w, h, label, onPress, extra = {}) => ({ type: 'button', x, y, w, h, label, onPress, size: 24, ...extra });
  const statusText = () => {
    if (mr.msg && performance.now() < mr.msgUntil) return mr.msg;
    if (!rodReady(wireHand)) return needRod();
    if (!box) return 'Calibrate the box: rod tip on 2 top corners and 1 bottom corner';
    if (mr.err) return mr.err;
    if (fore) return `Elbow ${Math.round(motion.flex)}°, ${rotName(motion.rot)}. Let go of the grip = it stays`;
    if (taken.out) {
      const w = logic.active, x = `size ${taken.size.toFixed(1)}×`;
      if (w) return w.locked || w.bite > 0 || logic.state().key === 'cortex' ? logic.state().text : 'Put the wire tip on the bone, then hold the trigger';
      if (taken.hold) return `Elbow in hand, ${x}. To resize: stick up / down, or both grips + hands apart`;
      if (logic.full) return logic.state().text;
      return mr.needOut ? 'Move the rod off the bones, then come back for the next wire' : `Elbow out, ${x}. Rod tip on bone = pin it. Grip: humerus = carry, forearm = bend`;
    }
    if (mr.needOut && !logic.active) return 'Pull the rod out of the skin for the next wire';
    const st = logic.state();
    if (st.key === 'none' && !logic.full) return isAP() ? 'Push the rod in through the front side of the box, into the lateral skin' : 'Push the rod tip through the cloth, into the skin just below it';
    if (st.key === 'outside') return 'Tip at the skin: aim, then push in';
    return st.text;
  };
  const fitText = () => `Fit: ${fit.x} / ${fit.z} / ${fit.y} mm · turn ${fit.yaw}° · tilt ${fit.tilt}°${fit.flip ? ' · ends swapped' : ''}`;
  const row = (y, h, defs) => defs.map(([label, f], i) => btn(20 + i * 88, y, 80, h, label, f, { size: 22 }));
  const T = (x, y, w, h, label, o = {}) => ({ type: 'label', x, y, w, h, label, size: 21, ...o });
  const EXIT = { weight: 700, color: '#a31616', activeColor: '#c42020' };
  const cap = h => (h === 'right' ? 'Right' : 'Left'), W = () => cap(wireHand), O = () => cap(otherHand(wireHand));
  const face = h => (h === 'right' ? ['A', 'B'] : ['X', 'Y']);
  const xrays = () => `shots ${state.shots} · live ${$('fluoro').textContent} s`;
  const viewRow = y => [ // C-arm: which view, and live X-ray
    ['AP', setAP, () => !state.both && !state.view && !state.obl], ['LATERAL', () => $('lat').click(), () => !state.both && state.view === 90],
    [() => (state.obl ? `Obl ${state.obl > 0 ? '+' : ''}${state.obl}°` : 'Oblique'), setOblique, () => !state.both && !state.view && !!state.obl],
    ['AP + LAT', () => $('both').click(), () => state.both], [() => (state.live ? '● LIVE' : 'LIVE'), live, () => state.live, { activeColor: '#c42020', color: '#5a2020' }],
  ].map(([label, f, active, o], i) => btn(20 + i * 105, y, 100, 54, label, f, { active, size: 20, ...o }));
  const main = [
    T(20, 56, 520, 30, () => wrap(statusText(), 40)[0], { size: 24, weight: 700, color: '#ffe08a' }),
    T(20, 88, 520, 30, () => wrap(statusText(), 40).slice(1).join(' '), { size: 24, weight: 700, color: '#ffe08a' }),
    T(20, 124, 520, 28, () => `Wires ${logic.wires.length}/4 · passes ${logic.passes} · ${xrays()}`, { size: 22 }),
    ...viewRow(162),
    btn(20, 228, 158, 54, () => `Elbow: ${state.side.toUpperCase()}`, changeElbow, { color: '#2d4f80', size: 21 }),
    btn(186, 228, 158, 54, () => `Position: ${isAP() ? 'AP' : 'LAT'}`, changePose, { color: '#2d4f80', size: 21 }),
    btn(352, 228, 188, 54, () => `Wire: ${wireHand.toUpperCase()} hand`, () => setWireHand(otherHand(wireHand)), { color: '#2d4f80', size: 21 }),
    btn(20, 292, 168, 54, 'Calibrate rods', () => { calHand = wireHand; ft.select(calHand); setPage('rod'); }, { size: 21 }),
    btn(196, 292, 168, 54, () => (box ? 'Re-calibrate box' : 'Calibrate box'), openBox, { size: 20 }),
    btn(372, 292, 168, 54, 'Move elbow ▸', () => { dropFree(); if (logic.active) say('Leave or withdraw the wire first'); else setPage('move'); }, { size: 21, color: '#2d4f80' }),
    { type: 'slider', x: 30, y: 392, w: 500, h: 28, label: () => `Skin: ${$('skin').value} · ghost ${Math.round(state.ghost * 100)}%`,
      value: () => state.ghost, onChange: x => { state.ghost = x; setSkin('ghost'); } },
    btn(20, 440, 110, 52, 'Ulnar nerve', () => $('nerve').click(), { active: () => $('nerve').checked, size: 16 }),
    btn(135, 440, 72, 52, 'Artery', () => $('artery').click(), { active: () => $('artery').checked, activeColor: '#a31616', size: 16 }),
    btn(212, 440, 110, 52, () => `Wire ${state.wireMm.toFixed(1)} mm`, () => { $('wired').value = state.wireMm === 1.6 ? '2.0' : '1.6'; $('wired').dispatchEvent(new Event('change')); }, { size: 16 }),
    btn(327, 440, 92, 52, 'Swap ends', nudge('flip'), { size: 16 }),
    btn(424, 440, 116, 52, 'Screens back', resetPlaces, { size: 16 }),
    T(20, 510, 520, 26, fitText),
    ...row(540, 50, [['Left', nudge('x', -1)], ['Right', nudge('x', 1)], ['Back', nudge('z', -1)], ['Front', nudge('z', 1)], ['Down', nudge('y', -1)], ['Up', nudge('y', 1)]]),
    ...row(598, 50, [['↺ 1°', nudge('yaw', 1)], ['↻ 1°', nudge('yaw', -1)], ['Tilt +', nudge('tilt', 1)], ['Tilt −', nudge('tilt', -1)]]),
    btn(372, 598, 168, 50, 'Reset fit', () => { fit = { ...NO_FIT }; save(FIT_KEY[state.pose], fit); placeElbow(); }, { size: 22 }),
    ...[() => `${W()}: trigger = forward · hold ${face(wireHand)[1]} = back · ${face(wireHand)[0]} = leave`,
      () => `${O()}: ${face(otherHand(wireHand))[0]} = shoot, hold = live X-ray · ${face(otherHand(wireHand))[1]} = next view`,
      () => `${O()}: stick = oblique angle · grip = change skin`, 'Blue bar + hold trigger = move screen or menu', 'Grip at the bone icon (shoulder end) = bones out', 'Grip at the forearm = bend / turn it (also when out)', 'Rice = soft tissue only; bone = buzz + wire lock']
      .map((label, i) => T(20, 660 + i * 26, 520, 26, label)),
    btn(20, 850, 520, 74, 'Exit MR', () => exit(), { size: 34, ...EXIT }),
  ];
  // Move page: elbow flexion and forearm rotation (the same movement as holding the forearm)
  const [fl0, fl1] = motion.m.flexionDeg, [ro0, ro1] = motion.m.rotationDeg;
  const setBtn = (x, y, w, label, f, r) => btn(x, y, w, 58, label, () => moveTo(f ?? motion.flex, r ?? motion.rot), { size: 22, active: () => (f === null ? Math.round(motion.rot) === r : Math.round(motion.flex) === f) });
  const movePage = [
    T(20, 60, 520, 40, 'Move the elbow', { size: 32, weight: 700, color: '#ffffff' }),
    T(20, 104, 520, 64, () => (mr.msg && performance.now() < mr.msgUntil ? mr.msg : 'The humerus stays still. Or hold the forearm or hand with the grip button and move it.'), { size: 21, wrap: true, color: '#ffe08a' }),
    { type: 'slider', x: 30, y: 218, w: 500, h: 30, label: () => `Flexion: ${Math.round(motion.flex)}° (0 = straight)`, value: () => (motion.flex - fl0) / (fl1 - fl0), onChange: x => moveTo(Math.round(fl0 + x * (fl1 - fl0)), motion.rot) },
    ...[0, 30, 90, 130].map((f, i) => setBtn(20 + i * 132, 270, 124, f ? `${f}°` : 'Straight', f, undefined)),
    { type: 'slider', x: 30, y: 400, w: 500, h: 30, label: () => `Forearm: ${rotName(motion.rot)}`, value: () => (motion.rot - ro0) / (ro1 - ro0), onChange: x => moveTo(motion.flex, Math.round(ro0 + x * (ro1 - ro0))) },
    ...[['Supination', ro0], ['Mid-prone', 0], ['Pronation', ro1]].map(([t, r], i) => setBtn(20 + i * 176, 452, 168, t, null, r)),
    T(20, 540, 520, 30, () => `X-ray: ${$('viewname').textContent} · ${xrays()}`, { size: 22 }),
    ...viewRow(580), btn(20, 646, 520, 58, 'Shoot X-ray', shoot),
    btn(20, 850, 255, 74, '◂ Back', () => setPage('main')), btn(285, 850, 255, 74, 'Exit MR', () => exit(), { size: 30, ...EXIT }),
  ];
  // Rod page: the knee-tears calibration steps, for the RIGHT or the LEFT rod
  const cv = () => cal().view(), rec = () => cal().isRecording();
  const bottom = back => [btn(20, 850, 255, 74, '◂ Back', back), btn(285, 850, 255, 74, 'Exit MR', () => exit(), { size: 30, ...EXIT })];
  const pickRow = y => ['right', 'left'].map((h, i) => btn(20 + i * 265, y, 255, 50, `${h.toUpperCase()} rod`, () => pickRod(h), { active: () => calHand === h, disabled: () => rec() && calHand !== h }));
  const rodPage = [
    ...pickRow(56),
    T(20, 120, 520, 36, () => cv().title, { size: 27, weight: 700, color: '#ffffff' }),
    T(20, 160, 520, 190, () => cv().text, { size: 22, wrap: true }),
    T(20, 356, 520, 32, () => cv().live, { size: 22, color: () => cv().liveColor }),
    T(20, 392, 520, 108, () => cv().result, { size: 21, wrap: true, color: () => cv().resultColor }),
    btn(20, 508, 255, 56, () => cv().trig || '—', () => cal().trigger(), { disabled: () => !cv().trig }),
    btn(285, 508, 255, 56, () => cv().a || '—', () => cal().next(), { disabled: () => !cv().a }),
    btn(20, 574, 255, 52, 'Recalibrate', () => cal().recalibrate(), { disabled: rec }),
    btn(285, 574, 255, 52, 'Wander test', () => cal().wanderTest(), { disabled: () => rec() || !rodReady(calHand) }),
    T(20, 636, 520, 28, () => rodSummary('right'), { size: 20, color: COLORS.info }),
    T(20, 664, 520, 28, () => rodSummary('left'), { size: 20, color: COLORS.info }),
    btn(20, 702, 520, 54, () => `Fine-tune the ${calHand.toUpperCase()} rod on the real rod ▸`, () => { ft.select(calHand); setPage('tune'); }, { size: 22, disabled: () => rec() || !rodReady(calHand) }),
    ...bottom(() => setPage('main')),
  ];
  // Fine-tune page (knee-tears): arrows and rings, on top of the calibration
  const BG = { red: ['#c03030', '#4a2626'], green: ['#2a9a3a', '#24402a'], blue: ['#2f62c0', '#24304a'] };
  const tunePage = [
    T(20, 54, 520, 36, () => ft.title(), { size: 27, weight: 700, color: '#ffffff' }),
    T(20, 94, 520, 200, () => 'Hold the real rod still, in view. The bright copy = the virtual rod.\n' + ft.help(), { size: 17, wrap: true, lineHeight: 21, color: '#8fb0b8' }),
    T(20, 300, 520, 28, 'MOVE the tip along the bright arrow:', { size: 19, color: '#ffffff' }),
    ...MOVES.map((id, i) => btn(20 + i * 133, 332, 128, 50, () => `${ft.mv === id ? '▶ ' : ''}${MOVE_LABEL[id]}`, () => ft.setMove(id), { color: () => BG[id][ft.mv === id ? 0 : 1], size: 17 })),
    btn(422, 332, 56, 50, '−', () => ft.move(-1), { size: 26 }), btn(484, 332, 56, 50, '+', () => ft.move(+1), { size: 26 }),
    T(20, 392, 520, 28, () => `TURN round the white ring (+ = hand end ${ft.tr === 'red' ? 'up' : 'right'}):`, { size: 18, color: '#ffffff' }),
    ...TURNS.map((id, i) => btn(20 + i * 200, 424, 194, 50, () => `${ft.tr === id ? '▶ ' : ''}${TURN_LABEL[id]}`, () => ft.setTurn(id), { color: () => BG[id][ft.tr === id ? 0 : 1], size: 18 })),
    btn(422, 424, 56, 50, '−', () => ft.turn(-1), { size: 26 }), btn(484, 424, 56, 50, '+', () => ft.turn(+1), { size: 26 }),
    btn(20, 490, 170, 52, () => ft.stepText(), () => ft.toggleCoarse(), { active: () => ft.coarse, size: 18 }),
    btn(195, 490, 170, 52, 'Undo', () => ft.undoLast(), { disabled: () => !ft.undo.length, size: 21 }),
    btn(370, 490, 170, 52, 'Reset to calib.', () => ft.reset(), { size: 20 }),
    T(20, 556, 520, 54, () => ft.summary(), { size: 19, wrap: true, color: COLORS.good, lineHeight: 24 }),
    T(20, 614, 520, 54, () => ft.msg, { size: 18, wrap: true, color: '#ffe08a', lineHeight: 22 }),
    T(20, 676, 520, 84, 'A new tip calibration clears the shift, a new direction calibration clears the turn.', { size: 17, wrap: true, color: '#8fb0b8', lineHeight: 21 }),
    ...bottom(() => setPage('rod')),
  ];
  // Box page: the rod hand's trigger only records corners; the menu is worked with the other hand, or A / B (left hand: X / Y)
  const boxPage = [
    T(20, 60, 520, 40, () => `Box · corner ${mr.corners.length + 1} of 3`, { size: 34, weight: 700, color: '#ffffff' }),
    T(20, 112, 520, 44, () => CORNERS[mr.corners.length], { size: 38, weight: 700, color: '#ffe08a' }),
    T(20, 172, 520, 170, () => (mr.corners.length < 2 ? `Rod tip on this corner of the box TOP, then press the ${wireHand.toUpperCase()} trigger. One short buzz = recorded.\nFront = the side near you.`
      : `Now a corner of the box BOTTOM, at the back, where the box stands on the table: gives the height. Then press the ${wireHand.toUpperCase()} trigger.\nBack-right bottom also works.`), { size: 26, wrap: true }),
    ...CORNERS.map((c, i) => T(40, 352 + i * 40, 480, 36, () => `${i + 1}  ${i < mr.corners.length ? 'recorded ✓' : c.toLowerCase()}`, { size: 27, color: () => (i < mr.corners.length ? COLORS.good : i === mr.corners.length ? '#ffe08a' : '#8fa3ac') })),
    T(20, 484, 520, 150, () => mr.boxMsg, { size: 26, weight: 700, wrap: true, color: () => (mr.boxBad ? COLORS.bad : COLORS.good) }),
    btn(20, 646, 255, 70, () => `Undo last corner (${face(wireHand)[1]})`, undoCorner, { size: 22, disabled: () => !mr.corners.length }),
    btn(285, 646, 255, 70, () => `Cancel (${face(wireHand)[0]})`, () => closeBox('Box calibration cancelled'), { size: 24 }),
    T(20, 724, 520, 34, () => `Buttons here: use the ${otherHand(wireHand).toUpperCase()} controller, or ${face(wireHand).join(' / ')}`, { size: 21, color: '#8fb0b8' }),
    btn(20, 850, 520, 74, 'Exit MR', () => exit(), { size: 34, ...EXIT }),
  ];
  const pages = { main, move: movePage, rod: rodPage, tune: tunePage, box: boxPage };
  const panel = new Panel({ width: 0.56, height: 0.94, items: main, title: 'K-wire trainer · MR' });
  const wrist = new Panel({ width: 0.12, height: 0.05, items: [btn(4, 4, 112, 42, 'Exit MR', () => exit(), { size: 22, weight: 700, color: '#a31616' })] });
  wrist.mesh.position.set(0, 0.04, 0.07); wrist.mesh.rotation.x = -1.0; // on the hand without the wire, facing the eyes
  const ui = new THREE.Group(); ui.add(panel.mesh); ui.visible = false; scene.add(ui);
  const panels = s => (s.grip === wrist.mesh.parent ? [panel] : [panel, wrist]).filter(p => p.mesh.parent).map(p => p.mesh);

  // screen and menu can be moved by hand (uimove.js); the places are kept relative to the box, for each elbow side and position
  const placeKey = () => `${state.side}-${state.pose}`, boxQ = () => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(box.X, box.U, box.Z));
  const mover = new Mover({ items: { menu: { root: panel.mesh, height: 0.94 }, screen: { root: monitor.root, height: monitor.height, z: 0.036 } }, head: headPos, pulse,
    onEnd(name) {
      if (!box || mr.page === 'box') return;
      const { root } = mover.items[name], q = boxQ().invert(), all = load(PLACE_KEY, {});
      all[placeKey()] = { ...all[placeKey()], [name]: { p: root.position.clone().sub(box.C).applyQuaternion(q).toArray(), q: q.multiply(root.quaternion).toArray() } };
      save(PLACE_KEY, all);
    } });
  function ownPlaces() {
    const mine = load(PLACE_KEY, {})[placeKey()] ?? {}, q = boxQ();
    for (const [name, { root }] of Object.entries(mover.items)) if (mine[name]) {
      root.position.fromArray(mine[name].p).applyQuaternion(q).add(box.C); root.quaternion.fromArray(mine[name].q).premultiply(q);
    }
  }
  function resetPlaces() { const all = load(PLACE_KEY, {}); delete all[placeKey()]; save(PLACE_KEY, all); mr.uiMoved = false; placeUI(); say('Screen and menu are back in their usual places'); }

  function placeUI(here = false) { // panel beside the proximal end of the box (away from the wire hand), monitor behind it, both facing the trainee; here = in front of you, behind the bones you hold
    const right = (state.side === 'right') !== isAP(); // proximal end on the right
    camera.updateMatrixWorld();
    const head = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    if (box && !here) {
      const clear = Math.max(0.32, SHOULDER_M + 0.41 - box.len / 2); // small box: beyond the shoulder end and its icon
      const eye = box.C.clone().addScaledVector(box.Z, box.depth / 2 + 0.35).addScaledVector(box.U, 0.55);
      panel.mesh.position.copy(box.c[0]).addScaledVector(box.X, right ? box.len + clear : -clear).addScaledVector(box.U, 0.36);
      monitor.root.position.copy(box.C).addScaledVector(box.Z, -box.depth / 2 - 0.25).addScaledVector(box.U, isAP() ? 0.23 + isoInBox().u / 1000 : 0.42); // AP position: the X-ray tube is above the elbow, look under it
      panel.mesh.lookAt(eye); monitor.root.lookAt(eye); ownPlaces();
    } else {
      const fwd = camera.getWorldDirection(new THREE.Vector3()); fwd.y = 0; fwd.normalize();
      const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
      panel.mesh.position.copy(head).addScaledVector(fwd, here ? 0.95 : 0.55).addScaledVector(side, (right ? 1 : -1) * (here ? 0.58 : 0.3)).add(new THREE.Vector3(0, -0.2, 0));
      monitor.root.position.copy(head).addScaledVector(fwd, 1.1).addScaledVector(side, right ? -0.25 : 0.25);
      panel.mesh.lookAt(head); monitor.root.lookAt(head);
    }
  }

  const ray = new THREE.Raycaster(); ray.far = 3;
  function updateRays() {
    const busy = mr.page === 'box' || (mr.page === 'main' && logic.active) ? wireC() : rec() ? hand(calHand) : null; // this trigger drills / records a corner / stops the recording: no buttons
    mover.pointed = new Set();
    for (const s of ctrls) {
      let h = null;
      if (s.source && s !== busy && !taken.holds(s) && fore?.s !== s && !mover.holds(s)) {
        s.ctrl.updateMatrixWorld();
        ray.ray.origin.setFromMatrixPosition(s.ctrl.matrixWorld);
        ray.ray.direction.set(0, 0, -1).transformDirection(s.ctrl.matrixWorld);
        h = ray.intersectObjects([...panels(s), ...mover.targets()], false)[0] || null;
      }
      s.bar = h?.object.userData.mover ?? null; if (s.bar) mover.pointed.add(s.bar);
      const p = h?.object.userData.panel ?? null;
      if (s.panel && s.panel !== p) s.panel.pointerLeave(s.i);
      s.panel = p; s.hit = p ? { panel: p, uv: h.uv } : null;
      s.ray.visible = !!h; if (h) s.ray.scale.z = h.distance; if (p) p.pointerMove(s.i, h.uv);
    }
  }
  function onSelect(s) {
    if (!mr.active) return;
    if (mover.press(s, 0)) return;
    if (s.hit) { s.hit.panel.pointerDown(s.i, s.hit.uv); return; }
    if (mr.page === 'rod') { if (s === hand(calHand)) cal().trigger(); return; }
    if (mr.page === 'box') { if (s === wireC()) boxPoint(s); else boxSay(`Use the ${wireHand.toUpperCase()} trigger (the hand with the rod).`, true); }
  }

  // ---------- the wire follows the rod ----------
  const nerveDist = p => { // nerve or artery, whichever is nearer
    let best = Infinity;
    for (const nv of [ctx.nerveVerts, ctx.arteryVerts]) for (let i = 0; i < nv.length; i += 3) {
      const d = (nv[i] - p.x) ** 2 + (nv[i + 1] - p.y) ** 2 + (nv[i + 2] - p.z) ** 2; if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
  /** where the rod line goes into the arm: { point, normal, d = depth of the rod tip (mm) } or null. In the box: the first skin it meets.
   *  Bones out in the room: no skin to see or feel, so only the piece of the arm with bone on this line counts (else the unseen hand or
   *  forearm skin would catch the wire). The skin entry is still used for the depth, so the wire is right when the bones go back. */
  function entryOf(r, w) {
    if (!taken.out) { const h = skinRM.pick(r.tipM.clone().addScaledVector(r.dirM, -BACK_MM), r.dirM); return h && { ...h, d: r.tipM.clone().sub(h.point).dot(r.dirM) }; }
    const at = w ? w.entry.clone().sub(r.tipM).dot(r.dirM) : 0; // along the rod line, 0 = its tip
    let ivs = skinRM.intervals(r.tipM, r.dirM);
    if (w) ivs = ivs.filter(i => Math.abs(i.t0 - at) < SAME_MM).sort((a, b) => Math.abs(a.t0 - at) - Math.abs(b.t0 - at));
    else { const b = bonesRM.intervals(r.tipM, r.dirM); ivs = ivs.filter(i => i.t0 < 0 && i.t0 > -BACK_MM && b.some(x => x.t0 < i.t1 && x.t1 > i.t0)).reverse(); }
    const i = ivs[0]; if (!i) return null;
    if (!w && i.t1 < 0) mr.needOut = true; // the rod is already through this bone (came from the side): out first
    return { point: r.tipM.clone().addScaledVector(r.dirM, i.t0), normal: r.dirM.clone().negate(), d: -i.t0 };
  }
  function trackWire(dt, now) {
    if (motion.dirty || taken.back) return; // the elbow is moving, or the bones are on their way home
    if (mover.holds(wireC())) { mr.needOut = true; return; } // the rod hand moves the screen or the menu
    if (taken.holds(wireC())) { dropFree(); mr.needOut = true; return; } // the rod hand carries the bones
    const r = rod(); if (!r || !box || mr.page !== 'main') return;
    const R = r.s, back = !!R.source?.gamepad?.buttons[5]?.pressed; let w = logic.active, changed = false;
    if (w?.locked) { if (!taken.out) logic.aim(r.dirM, r.tipM); } // the hand no longer moves the wire: only a bending warning (not in the room: nothing steadies the rod there)
    else if (!w || !back) { // (while it is backed out, the wire stays on its line)
      const hit = entryOf(r, w), d = hit ? hit.d : -1; // rod tip depth past the skin (mm)
      if (d <= 0) mr.needOut = false;
      if (!w) {
        if (d > 0 && !mr.needOut && !logic.full && !logic.place(hit.point, hit.normal, r.dirM, state.wireMm)) {
          w = logic.active; logic.push(d); changed = true; if (!taken.out) pulse(R, 0.35, 35); // short pulse at skin entry
        }
      } else if (d <= 0) { logic.withdraw(); w = null; changed = true; }
      else {
        if (hit.point.distanceTo(w.entry) > FOLLOW_MM || THREE.MathUtils.radToDeg(r.dirM.angleTo(w.dir)) > FOLLOW_DEG) logic.move(hit.point, hit.normal, r.dirM);
        logic.push(d);
      }
    }
    // forward: trigger held, at the near cortex or in bone; backward: B / Y held, out of the skin = wire removed. The hand need not push or pull.
    mr.err = '';
    let drilled = false;
    if (w && (back || (trigger(R) > 0.5 && (w.locked || w.bite > 0 || logic.state().key === 'cortex')))) {
      mr.drillAcc += dt;
      while (logic.active && mr.drillAcc >= 1 / DRILL_MM_S) {
        mr.drillAcc -= 1 / DRILL_MM_S;
        if (back) { logic.back(); drilled = true; if (w.depth <= 0) { logic.withdraw(); mr.needOut = true; } continue; }
        const e = logic.drill(); drilled = !e; if (e) { mr.err = e; mr.drillAcc = 0; break; }
      }
    } else mr.drillAcc = 0;

    // haptics (wire hand)
    const key = logic.active ? logic.state().key : 'none';
    if (key !== mr.key) {
      if (key === 'cortex') pulse(R, 0.8, 70);                                          // cortex contact
      if (mr.key === 'drilling' && key === 'exit') pulse(R, 1, 30);                     // far-cortex exit (sharp)
      mr.key = key; changed = true;
    }
    if ((key === 'drilling' || key === 'start') && (back || trigger(R) > 0.5) && !mr.err && now - mr.lastBuzz > 90) { pulse(R, 0.3, 110); mr.lastBuzz = now; } // steady buzz
    if (logic.active?.depth > 0 && now - mr.lastWarn > 280 && nerveDist(logic.active.tip) < NERVE_WARN_MM) { pulse(R, 1, 90); mr.lastWarn = now; } // nerve / artery warning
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
  function exit() { fore = null; motion.settle(); renderer.xr.getSession()?.end(); }
  renderer.xr.addEventListener('sessionstart', () => {
    Object.assign(saved, { cam: camera.position.clone(), camQ: camera.quaternion.clone(), bg: scene.background });
    mr.active = true; mr.frames = 0; mr.msg = ''; scene.background = null; calHand = wireHand; ft.select(wireHand);
    ui.visible = true; loadBox(); setPage(rodReady(wireHand) ? 'main' : 'rod');
  });
  renderer.xr.addEventListener('sessionend', () => {
    fore = null; motion.settle(); setLive(false); pedal = 0; mover.end(); mover.frame(0, false); taken.reset(); mr.active = false; setPage('main'); elbow.visible = true;
    camera.position.copy(saved.cam); camera.quaternion.copy(saved.camQ); onTable();
    scene.background = saved.bg; ui.visible = false; boxViz.visible = false;
    dispatchEvent(new Event('resize')); refreshUI();
  });
  (async () => {
    if (navigator.xr && await navigator.xr.isSessionSupported('immersive-ar').catch(() => false)) $('mr').hidden = false;
  })();
  $('mr').onclick = start;

  // grip button down: true = it took hold of something. In the box the icon comes first, out in the room the forearm
  const grab = s => (taken.out && holdForearm(s)) || (!!box && taken.press(s)) || (!taken.out && holdForearm(s)) || mover.press(s, 1);
  let last = performance.now();
  function frame() {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (++mr.frames === 3) placeUI(); // the head pose is known after the first XR frames
    ctrls.forEach(readButtons);
    const R = wireC(), L = otherC();
    if (L && wrist.mesh.parent !== L.grip) L.grip.add(wrist.mesh);
    const main = mr.page === 'main';
    shootButton(main || mr.page === 'move' ? L : null, now);
    if (main || mr.page === 'move') {
      if (L) {
        if (L.edge[5]) cycleView();
        if (L.edge[1] && !grab(L)) setSkin(SKIN[(SKIN.indexOf($('skin').value) + 1) % 3]);
        const sx = L.source.gamepad?.axes[2] ?? 0;
        if (Math.abs(sx) > 0.6 && !taken.holds(L) && !mover.holds(L)) { if (now - (L.stickT || 0) > 300) { L.stickT = now; stepObl(Math.sign(sx)); } } else L.stickT = 0;
      }
      if (R?.edge[1]) grab(R);
      if (main && R?.edge[4]) leave(); // B / Y (held) = back: trackWire
    } else if (mr.page === 'box') {
      if (R?.edge[5]) undoCorner(); else if (R?.edge[4]) closeBox('Box calibration cancelled');
    } else if (mr.page === 'rod' && hand(calHand)?.edge[4]) cal().next();
    if (fore) moveForearm(); else if (motion.dirty && now - movedAt > 200) motion.settle();
    taken.frame(dt, (main || mr.page === 'move') && !!box, ctrls);
    cal().update(now / 1000);
    updateRays(); mover.frame(dt, true);
    ft.update(dt, mr.page === 'tune');
    drawRods();
    trackWire(dt, now);
    panel.draw(); // redraws only when something shown has changed
  }

  return { get active() { return mr.active; }, frame, start, exit, sideChanged: () => { fore = null; taken.reset(); setWireHand(handFor(state.side)); },
    poseChanged: () => { fore = null; taken.reset(); fit = loadFit(); if (mr.active) { placeElbow(); placeUI(); } }, debug: { mr, taken, mover, monitor, get fore() { return fore; }, ctrls, cals, rods, ft, panel, pages, wrist, setPage, get wireHand() { return wireHand; }, get calHand() { return calHand; }, get box() { return box; }, fit: () => fit, topMm, backMm, medMm } };
}
