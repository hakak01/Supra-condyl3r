// Desktop/phone test mode: elbow models + simulated C-arm (phase 2) + K-wires (phase 3). The score is switched off for now (score.js, not loaded).
// Tap the skin = entry point; two sliders = wire direction (angles on the AP and lateral images); DRILL / BACK = 1 mm steps.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRR } from './drr.js';
import { Monitor } from './monitor.js';
import { viewGeom, viewLabel, viewFrame, poseElbow, poseAxes } from './carm.js';
import { RayModel, WireLogic, MAX_WIRES } from './wire.js';
import { setupMR } from './xrmode.js';
import { CArmModel, makeRoom } from './theatre.js';
import { draggable } from './uimove.js';
import { ElbowMotion, START } from './motion.js';
import { Artery } from './artery.js';

const MODELS = 'models/elbow/';
const VOL = 'volume/';
const $ = id => document.getElementById(id);

async function gunzip(buf) {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const { gunzipSync } = await import('three/addons/libs/fflate.module.js');
  return gunzipSync(new Uint8Array(buf));
}

const state = { view: 0, obl: 0, both: false, live: false, liveS: 0, shots: 0, wireMm: 1.6, apAng: 35, latAng: 0, ghost: 0.25, side: 'left', pose: 'lat' };
try { if (localStorage.getItem('supracondylar.side') === 'right') state.side = 'right'; } catch (e) { /* private mode */ }
try { if (localStorage.getItem('supracondylar.position') === 'ap') state.pose = 'ap'; } catch (e) { /* private mode */ }
const isAP = () => state.pose === 'ap';       // AP position: front of the elbow to the ceiling; 'lat' = lateral side up (rice box)
const isRight = () => state.side === 'right'; // right elbow = the left model mirrored (carm.js poseElbow)

// ---------- scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true; // phase 4: Quest 3 mixed reality (xrmode.js)
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a3036);
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, 2, 1.5); scene.add(sun);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.01, 20);
camera.position.set(-0.1, 1.4, 0.52);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0.1, 1.08, -0.1);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// elbow frame (rig.json axes, metres). World is y-up; the elbow lies on the side table (placed in main()).
const elbow = new THREE.Group();
scene.add(elbow);
const mm = new THREE.Group(); mm.scale.setScalar(0.001); elbow.add(mm); // GLBs are in mm: divide by 1000 once, here
const bonesG = new THREE.Group(); mm.add(bonesG); // bones, nerve, artery and the wires in bone: in MR they can be taken out of the arm (takeout.js)
const bonesM = new THREE.Group(); bonesM.scale.setScalar(1000); bonesG.add(bonesM); // elbow frame in metres that goes with the bones: C-arm and beam

async function main() {
  const [rig, hdr, sc, art] = await Promise.all([MODELS + 'rig.json', VOL + 'elbow.json', MODELS + 'scoring.json', MODELS + 'artery.json'].map(f => fetch(f).then(r => r.json())));
  const NERVE = 'ulnar_nerve'; // as scanned; motion.js bends it with the elbow
  const loader = new GLTFLoader();
  const bone = new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.6 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe8b8a0, roughness: 0.7, transparent: true, opacity: 0.25, depthWrite: false });
  const nerveMat = new THREE.MeshStandardMaterial({ color: 0xf2d230, roughness: 0.5 });
  const parts = ['humerus_proximal', 'humerus_distal', 'ulna', 'radius', 'skin', NERVE];
  const getGz = url => fetch(url).then(r => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); }).then(gunzip);
  const [softMaps, volH, volU, volR, ...glbs] = await Promise.all([
    ...[hdr.soft, hdr.bones.humerus, hdr.bones.ulna, hdr.bones.radius].map(x => getGz(VOL + x.file)),
    ...parts.map(n => loader.loadAsync(MODELS + n + '.glb')),
  ]);
  const meshes = {};
  glbs.forEach((g, i) => {
    const n = parts[i];
    g.scene.updateMatrixWorld(true);
    g.scene.traverse(o => { // one mesh per file, its geometry in the mm model frame (also used by the wire logic)
      if (!o.isMesh) return;
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      o.geometry.applyMatrix4(o.matrixWorld);
      meshes[n] = new THREE.Mesh(o.geometry, n === 'skin' ? skinMat : n === NERVE ? nerveMat : bone);
    });
    if (n === 'skin') meshes[n].renderOrder = 1;
    (n === 'skin' ? mm : bonesG).add(meshes[n]);
  });
  const artery = new Artery(art); // brachial artery: not on the X-ray, as in life
  bonesG.add(meshes.artery = new THREE.Mesh(artery.geometry, new THREE.MeshStandardMaterial({ color: 0xc8161d, roughness: 0.45 })));
  meshes[NERVE].visible = meshes.artery.visible = false; // teaching only (checkboxes)

  const iso = new THREE.Vector3().fromArray(hdr.isocentreMm).multiplyScalar(0.001);
  const frame = viewFrame(rig.flexionAxis.direction);
  const SH = new THREE.Vector3().fromArray(hdr.humeralAxis).normalize();
  const LA = new THREE.Vector3().fromArray(rig.flexionAxis.direction); LA.addScaledVector(SH, -LA.dot(SH)).normalize();
  const PO = new THREE.Vector3().crossVectors(SH, LA);
  // on the side table as on the rice box (xrmode.js), humerus along the table: lateral side up, or AP position = front to the
  // ceiling with the lateral side towards you (carm.js poseAxes)
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const onTable = (right, ap) => poseElbow(elbow, { LA, PO, SH }, iso, poseAxes(ap, right, V3(1, 0, 0), V3(0, 1, 0)), V3(0, 1, 0));
  const skinBox = () => new THREE.Box3().setFromObject(meshes.skin, true);
  controls.target.set(0.03, 1.0, 0); // isocentre (between the epicondyles)
  // floor + side table for each position, both built with the proximal end on the left (hidden in MR: real box)
  const room = new THREE.Group(); scene.add(room);
  onTable(true, true);
  const bAP = skinBox().expandByPoint(V3(-0.3, 1, -0.12)).expandByPoint(V3(0, 1, 0.12)); // wider; its foot is clear of the intensifier
  const DISTAL = 0.32; // the table carries the straight arm too: hand up to 28 cm from the elbow
  const roomAP = makeRoom(bAP.expandByPoint(V3(DISTAL, 1, 0)), DISTAL);
  onTable(false, false);
  const roomLat = makeRoom(skinBox().expandByPoint(V3(DISTAL, 1, -0.06)), DISTAL, 0.041, 0.976); // full pronation: the thumb reaches 77 mm below the elbow
  room.add(roomLat, roomAP);
  const carmModel = new CArmModel(); // turns about the humerus with the view (AP / oblique / lateral)
  scene.add(carmModel.root);
  renderer.xr.addEventListener('sessionstart', () => { room.visible = false; });
  renderer.xr.addEventListener('sessionend', () => { room.visible = true; });

  // ---------- C-arm ----------
  const drr = new DRR(renderer, hdr, { humerus: volH, ulna: volU, radius: volR });
  const monitor = new Monitor(drr.canvases);
  scene.add(monitor.root);
  $('live').append(drr.canvases.live, drr.canvases.saved); // the second one is shown for AP + lateral
  const showMode = () => { // titles of the screens; on the page the second picture only for AP + lateral
    const both = drr.shots.live.has || state.live ? drr.both : state.both; // black screens: as chosen
    monitor.setMode(both, state.live); drr.canvases.saved.hidden = !both; $('live').classList.toggle('both', both);
  };
  drr.onImage = () => { monitor.imageUpdated(); showMode(); if (!state.live) $('busy').textContent = ''; };

  // beam line (tube -> detector) to show the current view direction
  const beamGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const beam = new THREE.Line(beamGeo, new THREE.LineBasicMaterial({ color: 0xffd040 }));
  bonesM.add(beam);

  // ---------- K-wires (phase 3): logic in mm, model frame ----------
  mm.updateMatrixWorld(true);
  const mmGeo = n => meshes[n].geometry;
  const bonesRM = new RayModel(['humerus_proximal', 'humerus_distal', 'ulna', 'radius'].map(name => ({ name, geometry: mmGeo(name) })));
  const skinRM = new RayModel([{ name: 'skin', geometry: mmGeo('skin') }]);
  const nerveGeo = mmGeo(NERVE), npos = nerveGeo.attributes.position;
  const nerveVerts = npos.array; // follows the elbow
  const logic = new WireLogic(bonesRM, skinRM);
  const fp = rig.fracturePlane;
  const ctx = {
    fpP: new THREE.Vector3().fromArray(fp.point), fpN: new THREE.Vector3().fromArray(fp.normal).normalize(),
    lat: new THREE.Vector3().fromArray(sc.fractureSection.axis).normalize(), sec: sc.fractureSection, widthMm: rig.fractureWidthMm,
    iso: new THREE.Vector3().fromArray(hdr.isocentreMm), nerve: new RayModel([{ name: 'nerve', geometry: nerveGeo }]), nerveVerts, arteryVerts: artery.verts,
  };
  // ---------- elbow movement (motion.js): flexion, pronation / supination ----------
  const softSize = hdr.soft.dims[0] * hdr.soft.dims[1] * hdr.soft.dims[2];
  for (const n of rig.forearmParts) meshes[n].matrixAutoUpdate = false;
  const motion = new ElbowMotion({ rig, skin: mmGeo('skin'), nerve: nerveGeo, artery,
    onMove() {
      const now = { ulna: this.ulna, radius: this.radius };
      for (const n of rig.forearmParts) { meshes[n].matrix.copy(now[n]); meshes[n].updateMatrixWorld(true); bonesRM.move(n, now[n]); }
    },
    onSettle: () => poseXray() });
  const box130 = motion.F(rig.skinFlexionDeg).invert(); // the forearm boxes of the X-ray were made at 130 deg
  const poseXray = () => drr.setPose(motion.ulna.clone().multiply(box130), motion.radius.clone().multiply(box130), motion.soft(softMaps, softSize));
  poseXray();
  /** why the elbow cannot move now, or '' */
  function elbowStuck() {
    if (!motion.ready) return 'The elbow can move in a moment: still loading';
    if (logic.active && logic.active.depth === 0) logic.withdraw(); // only an entry point on the skin
    if (logic.active) return 'Leave or withdraw the wire first, then move the elbow';
    const w = logic.wires.findIndex(x => x.iv.some(i => rig.forearmParts.includes(i.part) && i.t0 < x.depth));
    return w < 0 ? '' : `Wire W${w + 1} goes into the ulna or radius: the elbow cannot move. Withdraw it first`;
  }
  /** move the elbow (degrees; rotation + = pronation). done = the movement has stopped. Returns why not, or '' */
  function moveElbow(flex, rot, done = true) {
    const err = elbowStuck();
    if (!err) { motion.set(flex, rot); if (done) motion.settle(); }
    showElbow(); refreshUI(err); return err;
  }
  const rotName = r => (Math.round(r) === 0 ? 'mid-prone' : `${Math.abs(Math.round(r))}° ${r > 0 ? 'pronation' : 'supination'}`);
  function showElbow() {
    $('flex').value = motion.flex; $('rot').value = motion.rot;
    $('flexv').textContent = Math.round(motion.flex) + '°'; $('rotv').textContent = rotName(motion.rot);
  }
  const sideOf = w => (w.entry.clone().sub(ctx.iso).dot(ctx.lat) >= 0 ? 'lateral' : 'medial');

  // slider angles = wire angle to the humeral shaft as seen on the AP image (+ medial) and on the lateral image (+ posterior)
  const D2R = THREE.MathUtils.degToRad, R2D = THREE.MathUtils.radToDeg;
  const sliderDir = () => SH.clone().addScaledVector(LA, -Math.tan(D2R(state.apAng))).addScaledVector(PO, Math.tan(D2R(state.latAng))).normalize();
  const setSliders = d => {
    state.apAng = Math.round(R2D(Math.atan2(-d.dot(LA), d.dot(SH)))); state.latAng = Math.round(R2D(Math.atan2(d.dot(PO), d.dot(SH))));
    $('apang').value = state.apAng; $('latang').value = state.latAng;
  };

  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa4aa, metalness: 0.8, roughness: 0.3 });
  const bentMat = new THREE.MeshStandardMaterial({ color: 0xff3020, roughness: 0.5 });
  const Y = new THREE.Vector3(0, 1, 0);
  const wireMeshes = [...Array(MAX_WIRES + 1)].map(() => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12), steel); m.visible = false; mm.add(m); return m;
  });
  function drawWires() {
    const all = logic.all();
    wireMeshes.forEach((m, i) => {
      const w = all[i]; m.visible = !!w; if (!w) return;
      const home = w.inBone || w === logic.active ? bonesG : mm; if (m.parent !== home) home.add(m); // a wire in bone, or on the rod, goes with the bones
      const a = w.hub, d = w.tip.sub(a);
      m.scale.set(w.diam / 2, d.length(), w.diam / 2);
      m.position.copy(a).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(Y, d.normalize());
      m.material = w === logic.active && logic.bending ? bentMat : steel;
    });
  }
  function refreshUI(err) {
    const st = logic.state(), w = logic.active;
    $('wstate').textContent = err || st.text;
    $('wstate').className = err || logic.bending ? 'bending' : '';
    $('wcount').textContent = `${logic.wires.length}/${MAX_WIRES} wires left in · passes ${logic.passes}`;
    $('drill').disabled = !w; $('back').disabled = !w || w.depth === 0; $('withdraw').disabled = !w; $('leave').disabled = !w || w.depth === 0; $('online').disabled = !w?.locked;
    $('apv').textContent = state.apAng + '°'; $('latv').textContent = state.latAng + '°';
    $('wlist').replaceChildren(...logic.wires.map((x, i) => {
      const row = document.createElement('div'), b = document.createElement('button');
      row.innerHTML = `<span>W${i + 1} ${sideOf(x)}, ${x.diam} mm, ${x.depth.toFixed(0)} mm deep</span>`;
      b.textContent = 'Withdraw'; b.onclick = () => { logic.withdraw(x); refreshUI(); };
      row.appendChild(b); return row;
    }));
    drawWires();
  }

  // tap (not drag) on the skin = entry point of a new wire
  const camRay = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let down = null;
  renderer.domElement.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || performance.now() - down.t > 500) return;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    camRay.setFromCamera(ndc, camera);
    const inv = mm.matrixWorld.clone().invert();
    const hit = skinRM.pick(camRay.ray.origin.clone().applyMatrix4(inv), camRay.ray.direction.clone().transformDirection(inv));
    if (hit) refreshUI(logic.place(hit.point, hit.normal, sliderDir(), state.wireMm));
  });

  const angle = () => (state.view === 90 ? 90 : state.obl);
  function updateBeam() {
    const g = viewGeom(angle(), iso, frame, isRight());
    beamGeo.setFromPoints([g.src.clone().lerp(iso, 0.75), g.det.clone().lerp(iso, 0.4)]);
    $('viewname').textContent = state.both ? 'AP + LATERAL' : viewLabel(angle()); beam.visible = !state.both;
  }
  const wiresNow = () => logic.all().map(w => ({ a: w.hub.multiplyScalar(0.001), b: w.tip.multiplyScalar(0.001), r: w.diam / 2000 })); // mm -> m
  const views = () => (state.both ? [0, 90] : [angle()]); // AP + lateral: both pictures at once, the C-arm stays where it is
  const picture = (a, info) => ({ geom: viewGeom(a, iso, frame, isRight()), info: { label: viewLabel(Math.round(a)), ...info } });
  function shoot() {
    if (state.live) { setLive(false); return; }
    if (drr.busy) return;
    motion.settle();
    const v = views().map(a => picture(a, { count: ++state.shots }));
    $('shots').textContent = state.shots;
    $('busy').textContent = '☢';
    drr.shoot(v, wiresNow());
  }
  /** live fluoroscopy on / off. Off = the last picture stays, in full sharpness (it is not a new shot) */
  function setLive(on) {
    if (on === state.live) return;
    state.live = on; $('livebtn').classList.toggle('on', on); $('busy').textContent = '☢';
    if (on) startLive();
    else { drr.stopLive(); motion.settle(); if (!drr.busy) drr.shoot(views().map(a => picture(a)), wiresNow(), true); }
    showMode();
  }
  function startLive() {
    drr.startLive(state.both, i => {
      if (motion.dirty) poseXray(); // the elbow is moving: seen live
      const lat = state.both && i % 2 === 1;
      return { ...picture(state.both ? (lat ? 90 : 0) : shownA, { live: true }), screen: lat ? 'saved' : 'live', wires: wiresNow() }; // one view: turns with the C-arm
    });
  }

  // ---------- controls ----------
  const setView = (v, both = false) => {
    const swap = state.live && both !== state.both;
    state.view = v; state.both = both;
    $('ap').classList.toggle('on', v === 0 && !both); $('lat').classList.toggle('on', v === 90 && !both); $('both').classList.toggle('on', both);
    $('obl').disabled = v === 90 || both; updateBeam();
    if (swap) { drr.stopLive(); startLive(); }
    showMode();
  };
  $('both').onclick = () => setView(state.view, true);
  $('livebtn').onclick = () => setLive(!state.live);
  $('ap').onclick = () => setView(0);
  $('lat').onclick = () => setView(90);
  $('obl').oninput = e => { state.obl = +e.target.value; $('oblv').textContent = state.obl + '°'; updateBeam(); };
  $('shoot').onclick = shoot;
  addEventListener('keydown', e => {
    if (e.code === 'Space' && e.target.tagName !== 'INPUT') { e.preventDefault(); if (!e.repeat) shoot(); }
    if (e.code === 'KeyL' && !e.repeat) setLive(!state.live);
    if (e.code === 'KeyD') drillOnce();
    if (e.code === 'KeyB') backOnce();
  });
  $('invert').onchange = e => { drr.invert = e.target.checked; drr.reprocess(); monitor.imageUpdated(); };
  $('skin').onchange = e => { // ghost = see-through; full = normal opaque skin (bones and wire inside hidden); off
    const m = e.target.value, full = m === 'full';
    meshes.skin.visible = m !== 'off';
    skinMat.transparent = !full; skinMat.depthWrite = full; skinMat.opacity = full ? 1 : state.ghost; skinMat.needsUpdate = true;
  };
  $('wired').onchange = e => { state.wireMm = +e.target.value; if (logic.active && !logic.active.locked) logic.active.diam = state.wireMm; refreshUI(); };
  $('nerve').onchange = e => { meshes[NERVE].visible = e.target.checked; };
  $('artery').onchange = e => { meshes.artery.visible = e.target.checked; };
  // elbow: the sliders move it live; letting go = done
  for (const id of ['flex', 'rot']) {
    $(id).oninput = () => moveElbow(+$('flex').value, +$('rot').value, false);
    $(id).onchange = () => motion.settle();
  }
  // wire controls
  const onAngle = () => { state.apAng = +$('apang').value; state.latAng = +$('latang').value; logic.aim(sliderDir()); refreshUI(); };
  $('apang').oninput = onAngle; $('latang').oninput = onAngle;
  $('online').onclick = () => { setSliders(logic.active.dir); onAngle(); };
  $('leave').onclick = () => { logic.leave(); refreshUI(); };
  $('withdraw').onclick = () => { logic.withdraw(); refreshUI(); };
  let hold = null;
  const stopHold = () => { clearInterval(hold); hold = null; };
  function drillOnce() {
    const err = logic.drill(); refreshUI(err);
    if (err || logic.state().key === 'cortex') stopHold(); // stop at the near cortex: press again to drill into bone
  }
  function backOnce() {
    logic.back(); refreshUI();
    if (!logic.active || logic.active.depth === 0 || logic.state().key === 'cortex') stopHold(); // out of the bone: aim again, or press again to go on to the skin
  }
  for (const [id, step] of [['drill', drillOnce], ['back', backOnce]]) {
    $(id).addEventListener('pointerdown', e => { e.preventDefault(); stopHold(); if ($(id).disabled) return; step(); hold = setInterval(step, 150); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => $(id).addEventListener(ev, stopHold));
  }
  $('again').onclick = () => { if (!logic.all().length || confirm('Start again? The wires will be removed.')) newCase(); };
  function newCase() {
    logic.wires = []; logic.active = null; logic.passes = 0; logic.bending = null;
    motion.set(START.flex, START.rot); motion.settle(); showElbow();
    setLive(false); state.shots = state.liveS = 0; $('shots').textContent = $('fluoro').textContent = 0; refreshUI();
    drr.clear(); monitor.imageUpdated(); showMode(); $('busy').textContent = '';
  }
  // left / right elbow and its position. Desktop view: table, camera and monitor are mirrored with the proximal end (the headset has its own places)
  const proxRight = () => isRight() !== isAP();
  let viewMirrored = false;
  function mirrorView() {
    const s = proxRight() ? -1 : 1;
    if (viewMirrored !== proxRight()) { viewMirrored = proxRight(); camera.position.x *= -1; controls.target.x *= -1; }
    monitor.root.position.set(-0.3 * s, 1.45, -0.75); monitor.root.lookAt(-0.1 * s, 1.25, 0.52);
  }
  function showSide() {
    drr.sideLetter = isRight() ? 'R' : 'L'; $('side').value = state.side; $('pose').value = state.pose;
    room.scale.x = proxRight() ? -1 : 1; roomAP.visible = isAP(); roomLat.visible = !isAP();
    if (!mr.active) { onTable(isRight(), isAP()); mirrorView(); }
    updateBeam();
  }
  function setSide(side) { // another elbow = a new case
    if (side === state.side) return;
    state.side = side;
    try { localStorage.setItem('supracondylar.side', side); } catch (e) { /* private mode */ }
    newCase();
    showSide(); mr.sideChanged();
  }
  function setPose(pose) { // turns the whole arm: the wires and X-rays stay
    if (pose === state.pose) return;
    state.pose = pose;
    try { localStorage.setItem('supracondylar.position', pose); } catch (e) { /* private mode */ }
    showSide(); mr.poseChanged();
  }
  $('pose').onchange = e => setPose(e.target.value);
  $('side').onchange = e => {
    if (logic.all().length && !confirm('Change the elbow? The wires will be removed (new case).')) { e.target.value = state.side; return; }
    setSide(e.target.value);
  };
  // contrast tuning (to match real paediatric C-arm images by eye)
  const tune = (id, set) => { $(id).oninput = e => { set(+e.target.value); drr.reprocess(); monitor.imageUpdated(); }; };
  $('bone').oninput = e => { drr.uniforms.uBoneGain.value = +e.target.value; };
  tune('target', v => { drr.params.target = v; });
  tune('glare', v => { drr.params.glare = v; });
  tune('blur', v => { drr.params.blur = v; });
  tune('sharp', v => { drr.params.sharp = v; });
  tune('noise', v => { drr.params.noise = v; });
  tune('gamma', v => { drr.params.gamma = v; });
  setSliders(sliderDir()); refreshUI(); setView(0);
  for (const id of ['ui', 'wui']) draggable($(id), document.querySelector(`#${id} .bar`));
  draggable($('live'));
  if (innerWidth < 600) $('more').open = false; // phone: leave room to tap the arm
  const mr = setupMR({ renderer, scene, camera, elbow, mm, bonesG, bonesRM, meshes, logic, skinRM, ctx, state, refreshUI, drawWires, monitor, SH, LA, PO, $, motion, moveElbow, elbowStuck, rotName,
    setSide, setPose, setLive, onTable: () => { onTable(isRight(), isAP()); mirrorView(); } });
  showSide();
  if (location.search.includes('debug')) window.trainer = { logic, ctx, camera, mm, rig, state, sliderDir, mr, motion, moveElbow, meshes, bonesRM, skinRM, drr }; // for automated tests
  $('loading').remove();
  getGz(MODELS + rig.motion.skins.file).then(b => { motion.addSkins(b); $('flex').disabled = $('rot').disabled = false; }) // the other elbow positions
    .catch(e => { $('flexv').textContent = 'not loaded'; console.error(e); });

  const clock = new THREE.Clock();
  let shownA = angle(); // C-arm swings to the chosen view (120 deg/s)
  renderer.setAnimationLoop(() => {
    drr.tick();
    if (mr.active) mr.frame(); else controls.update();
    const dt = Math.min(clock.getDelta(), 0.1);
    if (state.live) { state.liveS += dt; const s = Math.floor(state.liveS); if (+$('fluoro').textContent !== s) $('fluoro').textContent = s; }
    shownA += THREE.MathUtils.clamp(angle() - shownA, -120 * dt, 120 * dt);
    carmModel.follow(bonesM, iso, viewGeom(shownA, iso, frame, isRight()), elbow.visible, bonesG.parent !== mm);
    renderer.render(scene, camera);
  });
}

main().catch(e => { $('loading').textContent = 'Error: ' + e.message; console.error(e); });
