// Phase 2 desktop/phone test page: elbow models + simulated C-arm (shoot AP / lateral / oblique).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRR } from './drr.js';
import { Monitor } from './monitor.js';
import { viewGeom, viewLabel, viewFrame } from './carm.js';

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

const state = { view: 0, obl: 0, shots: 0, wireMm: 1.6, testWire: false };

// ---------- scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a3036);
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, 2, 1.5); scene.add(sun);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.01, 20);
camera.position.set(0.15, 1.15, 0.55);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0.1, 1.08, -0.1);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// elbow frame (rig.json axes, metres). World is y-up, so proximal (+z) points up.
const elbow = new THREE.Group();
elbow.rotation.x = -Math.PI / 2;
scene.add(elbow);
const mm = new THREE.Group(); mm.scale.setScalar(0.001); elbow.add(mm); // GLBs are in mm: divide by 1000 once, here

async function main() {
  const [rig, hdr] = await Promise.all([fetch(MODELS + 'rig.json').then(r => r.json()), fetch(VOL + 'elbow.json').then(r => r.json())]);
  const loader = new GLTFLoader();
  const bone = new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.6 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe8b8a0, roughness: 0.7, transparent: true, opacity: 0.25, depthWrite: false });
  const fa = rig.flexionAxis;
  const p = new THREE.Vector3().fromArray(fa.point), ax = new THREE.Vector3().fromArray(fa.direction).normalize();
  const toSkinPose = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(ax, THREE.MathUtils.degToRad(rig.forearmRotationToSkinPoseDeg)))
    .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
  const parts = ['humerus_proximal', 'humerus_distal', 'ulna', 'radius', 'skin'];
  const [vol, ...glbs] = await Promise.all([
    fetch(VOL + hdr.file).then(r => r.arrayBuffer()).then(gunzip),
    ...parts.map(n => loader.loadAsync(MODELS + n + '.glb')),
  ]);
  const meshes = {};
  glbs.forEach((g, i) => {
    const n = parts[i];
    g.scene.traverse(o => {
      if (!o.isMesh) return;
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      o.material = n === 'skin' ? skinMat : bone;
      if (n === 'skin') o.renderOrder = 1;
    });
    if (rig.forearmParts.includes(n)) g.scene.applyMatrix4(toSkinPose); // scanned pose -> 130 deg (as the volume)
    mm.add(g.scene);
    meshes[n] = g.scene;
  });
  // ulnar nerve not shown: it is still in the scanned pose (not bent to 130 deg yet)

  const iso = new THREE.Vector3().fromArray(hdr.isocentreMm).multiplyScalar(0.001);
  const frame = viewFrame(rig.flexionAxis.direction);
  elbow.position.set(0, 1.0, 0).sub(iso.clone().applyEuler(elbow.rotation));
  controls.target.set(0, 1.0, 0); // isocentre (between the epicondyles)

  // ---------- C-arm ----------
  const drr = new DRR(renderer, vol, hdr);
  drr.sideLetter = rig.side === 'left' ? 'L' : 'R';
  const monitor = new Monitor(drr.canvases);
  monitor.root.position.set(0.45, 1.25, -0.35);
  monitor.root.lookAt(camera.position.x, 1.25, camera.position.z);
  scene.add(monitor.root);
  $('live').appendChild(drr.canvases.live);
  drr.onImage = () => { monitor.imageUpdated(); $('busy').textContent = ''; };

  // beam line (tube -> detector) to show the current view direction
  const beamGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const beam = new THREE.Line(beamGeo, new THREE.LineBasicMaterial({ color: 0xffd040 }));
  elbow.add(beam);

  // debug test wire (lateral entry pin) to check the wire drawing; real wires come in phase 3
  const wireA = new THREE.Vector3(47, 61, 76).multiplyScalar(0.001), wireB = new THREE.Vector3(6, 60, 118).multiplyScalar(0.001);
  const wireMesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12), new THREE.MeshStandardMaterial({ color: 0x9aa4aa, metalness: 0.8, roughness: 0.3 }));
  elbow.add(wireMesh);
  function updateWire() {
    const r = state.wireMm / 2000, d = wireB.clone().sub(wireA);
    wireMesh.scale.set(r, d.length(), r);
    wireMesh.position.copy(wireA).addScaledVector(d, 0.5);
    wireMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    wireMesh.visible = state.testWire;
  }

  const angle = () => (state.view === 90 ? 90 : state.obl);
  function updateBeam() {
    const g = viewGeom(angle(), iso, frame);
    beamGeo.setFromPoints([g.src.clone().lerp(iso, 0.75), g.det.clone().lerp(iso, 0.4)]);
    $('viewname').textContent = viewLabel(angle());
  }
  function shoot() {
    if (drr.busy) return;
    state.shots++;
    $('shots').textContent = state.shots;
    $('busy').textContent = '☢';
    const wires = state.testWire ? [{ a: wireA, b: wireB, r: state.wireMm / 2000 }] : [];
    drr.shoot(viewGeom(angle(), iso, frame), wires, { label: viewLabel(angle()), count: state.shots });
  }

  // ---------- controls ----------
  const setView = v => {
    state.view = v;
    $('ap').classList.toggle('on', v === 0); $('lat').classList.toggle('on', v === 90);
    $('obl').disabled = v === 90; updateBeam();
  };
  $('ap').onclick = () => setView(0);
  $('lat').onclick = () => setView(90);
  $('obl').oninput = e => { state.obl = +e.target.value; $('oblv').textContent = state.obl + '°'; updateBeam(); };
  $('shoot').onclick = shoot;
  addEventListener('keydown', e => { if (e.code === 'Space' && e.target.tagName !== 'INPUT') { e.preventDefault(); shoot(); } });
  $('invert').onchange = e => { drr.invert = e.target.checked; drr.reprocess(); monitor.imageUpdated(); };
  $('skin').onchange = e => { meshes.skin.visible = e.target.checked; };
  $('wired').onchange = e => { state.wireMm = +e.target.value; updateWire(); };
  $('testwire').onchange = e => { state.testWire = e.target.checked; updateWire(); };
  // contrast tuning (to match real paediatric C-arm images by eye)
  const tune = (id, set) => { $(id).oninput = e => { set(+e.target.value); drr.reprocess(); monitor.imageUpdated(); }; };
  $('bone').oninput = e => { drr.uniforms.uBoneGain.value = +e.target.value; };
  tune('target', v => { drr.params.target = v; });
  tune('glare', v => { drr.params.glare = v; });
  tune('blur', v => { drr.params.blur = v; });
  tune('sharp', v => { drr.params.sharp = v; });
  tune('noise', v => { drr.params.noise = v; });
  tune('gamma', v => { drr.params.gamma = v; });
  updateWire(); setView(0);
  $('loading').remove();

  renderer.setAnimationLoop(() => {
    drr.tick();
    controls.update();
    renderer.render(scene, camera);
  });
}

main().catch(e => { $('loading').textContent = 'Error: ' + e.message; console.error(e); });
