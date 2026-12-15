// Score of the pin construct (SPEC.md phase 3). Millimetres, model frame of rig.json (as wire.js).
// ctx = { fpP, fpN: fracture plane point + unit normal (proximal); lat: AP-image horizontal, + = lateral;
//         sec: scoring.json fractureSection; widthMm: rig.fractureWidthMm; iso: epicondyle midpoint;
//         nerve: RayModel of the ulnar nerve (130 deg); nerveVerts: its vertex array }
import * as THREE from 'three';

const MIN_ENGAGE_MM = 5;    // bone length inside a fragment that counts as engaging it
const SPREAD_MM = 13, SPREAD_FRAC = 1 / 3;
const CROSS_MM = 2, NERVE_MM = 3, LONG_MM = 5;

export const REFS = {
  sankar: 'Sankar WN et al. J Bone Joint Surg Am 2007;89:713–717',
  skaggs: 'Skaggs DL et al. J Bone Joint Surg Am 2004;86:702–707',
  pennock: 'Pennock AT et al. J Pediatr Orthop 2014',
  est: 'JBJS Essent Surg Tech 2018;8(2):e10',
};

/** geometry of one wire as it is now */
export function analyseWire(w, ctx) {
  const inPart = part => w.iv.reduce((s, i) => s + (i.part === part ? Math.max(0, Math.min(i.t1, w.depth) - Math.max(i.t0, 0)) : 0), 0);
  const prox = inPart('humerus_proximal'), dist = inPart('humerus_distal');
  const side = w.entry.clone().sub(ctx.iso).dot(ctx.lat) >= 0 ? 'lateral' : 'medial';
  // far cortex of the proximal fragment: the wire leaves that fragment, proximal to the fracture, before its tip
  const bicortical = w.iv.some(i => i.part === 'humerus_proximal' && i.t1 < w.depth && w.point(i.t1).sub(ctx.fpP).dot(ctx.fpN) > 2);
  // where the wire crosses the fracture plane
  let fx = null;
  const den = w.dir.dot(ctx.fpN);
  if (Math.abs(den) > 1e-6) {
    const t = ctx.fpP.clone().sub(w.entry).dot(ctx.fpN) / den;
    if (t > 0 && t < w.depth) { const p = w.point(t); fx = { p, s: p.clone().sub(ctx.fpP).dot(ctx.lat) }; }
  }
  // length beyond the last bone exit (0 while the tip is in bone or before the next bone)
  const beyond = w.boneAt(w.depth) || w.nextBone(w.depth) || !isFinite(w.lastExit(w.depth)) ? 0 : w.depth - w.lastExit(w.depth);
  // columns: medial-lateral position (AP image) of the wire where it is inside the proximal fragment, sampled every 0.5 mm
  const sp = [];
  for (const i of w.iv) if (i.part === 'humerus_proximal')
    for (let t = Math.max(i.t0, 0); t <= Math.min(i.t1, w.depth); t += 0.5) sp.push(w.point(t).sub(ctx.fpP).dot(ctx.lat));
  const third = (ctx.sec.lateralMm - ctx.sec.medialMm) / 3;
  const medCol = sp.some(s => s < ctx.sec.medialMm + third), latCol = sp.some(s => s > ctx.sec.lateralMm - third);
  return { w, side, prox, dist, both: prox >= MIN_ENGAGE_MM && dist >= MIN_ENGAGE_MM, bicortical, fx, beyond, medCol, latCol, nerve: nerveCheck(w, ctx) };
}

/** closest distance from the wire surface (skin entry to tip) to the ulnar nerve surface; through = wire passes through it */
function nerveCheck(w, ctx) {
  const A = w.entry, AB = w.tip.sub(A), L2 = AB.lengthSq(), v = ctx.nerveVerts;
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  let best = Infinity;
  for (let i = 0; i < v.length; i += 3) {
    p.set(v[i], v[i + 1], v[i + 2]).sub(A);
    const t = L2 > 0 ? THREE.MathUtils.clamp(p.dot(AB) / L2, 0, 1) : 0;
    best = Math.min(best, q.copy(AB).multiplyScalar(t).sub(p).lengthSq());
  }
  const through = w.depth > 0 && ctx.nerve.intervals(w.entry, w.dir).some(i => i.t1 > 0 && i.t0 < w.depth);
  return { dist: through ? 0 : Math.max(0, Math.sqrt(best) - w.diam / 2), through };
}

/** score items: [{title, status: good|warn|bad|info, value, reason, ref}] and per-wire lines */
export function scoreConstruct(wires, ctx, counts) {
  const A = wires.map(w => analyseWire(w, ctx));
  const name = a => `W${A.indexOf(a) + 1}`;
  const list = arr => arr.map(name).join(', ');
  const items = [];
  const add = (title, status, value, reason, ref = '') => items.push({ title, status, value, reason, ref });

  // 1. number of wires
  const lat = A.filter(a => a.side === 'lateral').length, med = A.length - lat;
  add('Number of wires', lat >= 3 ? 'good' : lat === 2 ? 'warn' : 'bad',
    `${A.length} wire${A.length === 1 ? '' : 's'}: ${lat} lateral-entry, ${med} medial-entry`,
    'Three lateral-entry wires are recommended for a type III fracture.', `${REFS.sankar}; ${REFS.est}`);

  // 2. both fragments
  const miss = A.filter(a => !a.both);
  add('Each wire engages both fragments', A.length && !miss.length ? 'good' : 'bad',
    !A.length ? 'no wires' : miss.length ? `${list(miss)} miss${miss.length === 1 ? 'es' : ''} a fragment (< ${MIN_ENGAGE_MM} mm of bone in it)` : 'all wires',
    'A wire that does not hold both fragments gives no fixation across the fracture.', `${REFS.sankar}; ${REFS.skaggs}`);

  // 3. bicortical
  const bi = A.filter(a => a.bicortical);
  add('Bicortical fixation', bi.length >= 2 ? 'good' : 'bad',
    `${bi.length} wire${bi.length === 1 ? '' : 's'} cross the far cortex of the proximal fragment${bi.length ? ` (${list(bi)})` : ''}`,
    'At least 2 wires should cross the far cortex of the proximal fragment; fewer was linked to loss of fixation.', REFS.sankar);

  // 4. columns: a wire holding both fragments that is in bone of the proximal fragment in its medial / lateral third (AP)
  const hold = A.filter(a => a.both), medCol = hold.filter(a => a.medCol), latCol = hold.filter(a => a.latCol);
  add('Medial and lateral columns', medCol.length && latCol.length ? 'good' : 'bad',
    `medial column: ${medCol.length ? list(medCol) : 'none'}; lateral column: ${latCol.length ? list(latCol) : 'none'}`,
    'Wires should hold both the medial and the lateral column of the proximal fragment (its outer thirds on AP, measured at the fracture).', REFS.skaggs);
  const cr = A.filter(a => a.both && a.fx);

  // 5. spread at the fracture on AP
  if (cr.length >= 2) {
    const s = cr.map(a => a.fx.s), spread = Math.max(...s) - Math.min(...s), frac = spread / ctx.widthMm;
    add('Pin spread at the fracture (AP)', spread >= SPREAD_MM || frac >= SPREAD_FRAC ? 'good' : 'bad',
      `${spread.toFixed(1)} mm = ${(100 * frac).toFixed(0)}% of the ${ctx.widthMm} mm width (goal ≥ ${SPREAD_MM} mm or ≥ 33%)`,
      'Fractures that lost reduction had a spread of ~28% of the width, those that held ~36%.', REFS.pennock);
  } else add('Pin spread at the fracture (AP)', 'bad', `${cr.length} wire${cr.length === 1 ? '' : 's'} holding both fragments cross the fracture`,
    'Spread needs at least 2 wires across the fracture; goal ≥ 13 mm or ≥ 1/3 of the width.', REFS.pennock);

  // 6. wires crossing each other at the fracture
  const fxAll = A.filter(a => a.fx), close = [];
  for (let i = 0; i < fxAll.length; i++) for (let j = i + 1; j < fxAll.length; j++) {
    const d = fxAll[i].fx.p.distanceTo(fxAll[j].fx.p);
    if (d < CROSS_MM) close.push(`${name(fxAll[i])}–${name(fxAll[j])} ${d.toFixed(1)} mm`);
  }
  add('Wires do not cross at the fracture', close.length ? 'bad' : 'good',
    close.length ? `within ${CROSS_MM} mm at the fracture plane: ${close.join(', ')}` : `no two wires within ${CROSS_MM} mm at the fracture plane`,
    'Wires that cross at the fracture give poor rotational control.');

  // 7. ulnar nerve (every medial wire; a lateral wire only if it comes close)
  const risk = A.filter(a => a.side === 'medial' || a.nerve.dist < NERVE_MM);
  const bad = risk.filter(a => a.nerve.through || a.nerve.dist < NERVE_MM);
  add('Ulnar nerve', bad.length ? 'bad' : 'good',
    risk.length ? risk.map(a => `${name(a)} (${a.side}): ${a.nerve.through ? 'THROUGH the nerve' : a.nerve.dist.toFixed(1) + ' mm'}`).join('; ') : 'no medial-entry wire',
    'Medial-entry wires risk the ulnar nerve (red if < 3 mm); the risk rises with the elbow hyperflexed.');

  // 8. counts
  add('C-arm shots and wire passes', 'info', `${counts.shots} shot${counts.shots === 1 ? '' : 's'}; ${counts.passes} pass${counts.passes === 1 ? '' : 'es'} (wires withdrawn after entering bone)`,
    'Fewer shots means less radiation; fewer passes means less damage to bone and physis.');

  // 9. too long
  const long = A.filter(a => a.beyond > LONG_MM);
  add('Wire length beyond the far cortex', long.length ? 'bad' : 'good',
    long.length ? long.map(a => `${name(a)} ${a.beyond.toFixed(0)} mm out`).join(', ') : `all ≤ ${LONG_MM} mm`,
    `More than ${LONG_MM} mm beyond the far cortex can injure soft tissue (nerve, vessels) on the far side.`);

  const lines = A.map(a => `${name(a)}: ${a.side} entry, ${a.w.diam} mm, ${a.w.depth.toFixed(0)} mm deep; bone ${a.dist.toFixed(0)} mm distal + `
    + `${a.prox.toFixed(0)} mm proximal fragment${a.bicortical ? ', bicortical' : ''}`
    + (a.fx ? `; crosses the fracture ${Math.abs(a.fx.s).toFixed(0)} mm ${a.fx.s >= 0 ? 'lateral' : 'medial'} of centre` : '; does not cross the fracture'));
  return { items, lines };
}
