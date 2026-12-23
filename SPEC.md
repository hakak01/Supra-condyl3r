# SPEC.md — Supracondylar MR Pinning Trainer, version 1

## 0. Scope of version 1
- ONE case: Gartland III posteromedial (extension type), already reduced. Left elbow (the scan) or right elbow (the same model mirrored) (owner request).
- Task: closed lateral-entry pinning under simulated C-arm. Medial pin allowed but flagged for ulnar nerve risk.
- Elbow starts in hyperflexion (130°), forearm mid-prone. It can be moved (owner request): flexion 0° (straight) to 140°, forearm 80° supination to 80° pronation. The humerus stays still and the fracture stays reduced.
- Out of scope for v1: reduction manoeuvres, other Gartland types, flexion type, vessels other than the brachial artery, loss of reduction when the elbow is moved.

## 1. Phase 1 — Mesh preparation (tools/prep_mesh.py)
Input: source/supracondylar_model.stl (mm, 525k triangles).
Known facts (already checked): 3 connected parts —
 a) radius: separate, watertight, ~96k triangles
 b) one fused, non-watertight part = humerus + ulna + ulnar nerve, ~429k triangles, ~161 mm long
 c) a 0.5 mm speck → delete
The humerus shows a supracondylar fracture line with a small step, but the distal fragment is fused to the shaft.

Steps:
1. Delete speck. Keep radius.
2. Split the fused part into humerus, ulna, ulnar nerve. Method: voxelise at 0.3 mm, erode to break thin bridges, label components, grow labels back (watershed on distance map), map ORIGINAL triangles to labels. Keep original surface detail.
3. Find the fracture surface on the humerus (gap/step at the metaphysis) and split into humerus_proximal and humerus_distal along the real fracture surface, not a flat plane. Save a PNG of the proposed cut (AP + lateral) and WAIT for the owner's OK before continuing.
4. Fill holes, fix normals, make each part watertight. Decimate each to ≤60k triangles (nerve ≤10k).
5. Determine side (left/right) from anatomy (olecranon posterior, ulnar nerve medial, capitellum lateral). Report the reasoning in 2 lines.
6. Fit the elbow flexion axis: sphere fit to capitellum + circle fit to trochlear groove; axis = line through both centres. Save axis in public/models/elbow/rig.json.
7. Measure humeral width (medial to lateral cortex) at the fracture level → rig.json ("fractureWidthMm"). Save fracture plane approximation (point + normal) → rig.json.
8. Make a soft-tissue envelope: smooth offset surface around all bones (~10 mm, thinner over the olecranon and epicondyles, ~6 mm), in the 130° flexed pose, ≤30k triangles → skin.glb. Then tools/build_skin.py adds a child-size arm to the shoulder, an oval tapering forearm to the wrist and a relaxed hand, continues radius and ulna straight to the wrist and the humerus to a simple proximal end (owner request).
9. Export GLB in public/models/elbow/: humerus_proximal, humerus_distal, ulna, radius, ulnar_nerve, skin. One shared frame, mm → m at load.
10. Previews in docs/: AP, lateral, each part coloured.
11. CREDITS.md as in CLAUDE.md, listing the changes.

## 2. Phase 2 — Simulated C-arm (DRR)
- tools/build_volume.py: from the bone meshes (in the 130° pose) build a density volume, 0.5 mm voxels, cropped to the elbow, 8-bit. Cortex = outer ~1.0 mm shell (high density), cancellous inside (lower), soft tissue from skin.glb (low). Store as compressed raw + JSON header in public/volume/.
- Elbow movement: tools/build_poses.py makes one density box per moving part (humerus, ulna, radius) and a soft-tissue depth map per 10° of flexion; the X-ray always shows the elbow as it lies (js/motion.js, js/drr.js). Straight elbow: about 10–12° valgus (normal child: mean 12° and 15°, Hasegawa 2017).
- Browser: GPU ray-march in a WebGL2 3D texture, Beer-Lambert: I = exp(−Σ μ·dl). K-wires added analytically as very dense cylinders (diameter from settings).
- Single shot: image made when "shoot" is pressed (like the foot pedal), 512×512, not every frame. Count shots (radiation score).
- Live fluoroscopy (owner request): on / off button, or shoot button held in the headset. Pictures one after the other (320×320, processed in a worker, js/xrayworker.js), 9 per second or fewer on the headset; fewer if the view is not smooth. Wire, elbow and turning C-arm are seen live. Off = the last picture stays, in full sharpness. Seconds of live X-ray are counted.
- AP + LAT (owner request): true AP and true lateral at the same moment, one on each screen; the C-arm stays where it is. Counts as 2 shots. Works for single shots and live.
- Default display like a C-arm: bone dark, metal black, soft tissue light; "invert" toggle. Round image with a black circular mask, slight noise and edge blur.
- Views: AP (beam through the hyperflexed elbow, Jones-type view), lateral, and oblique slider −45° to +45° from AP (needed to judge column engagement).
- Display: a virtual C-arm monitor floating in the room (reuse the monitor from hakak01/hip-fracture-vr if access is given).
- Tuning: owner may put real paediatric C-arm images in docs/private/ (not in git). Match contrast by eye; do not copy them into the app.

## 3. Phase 3 — Wire logic + scoring (test on phone/desktop first, no headset)
Test mode (non-XR): tap an entry point on the skin, then two sliders (direction angles) and "drill" / "back" buttons that move the wire in / out in 1 mm steps. Shows the same C-arm. Two more sliders (More settings) move the elbow: flexion and forearm rotation. "Start again" button = new case (wires, X-rays and counters cleared).

Wire behaviour:
- K-wire diameter: 1.6 mm default; 2.0 mm option (BOAST recommends 2 mm).
- States: outside → in soft tissue → near cortex hit → starting hole (first 3 mm of bone) → drilling (advances only while trigger held) → far cortex exit → stop/leave.
- On the bone surface and in the first 3 mm of bone the wire still follows the hand (owner request). From 3 mm in bone the wire line is LOCKED.
- Locked wire: the trigger alone moves it forward, the hand need not push (owner request). If the rod moves off the line by >3 mm or >5°, show "wire bending" in red: a warning only, the wire keeps its line and can still go forward or back.
- "Back" (held) moves the wire backwards along its line (owner request). Out of the near cortex = free again, counts as a pass; held on to the skin = wire removed (in MR).
- "Leave wire" keeps it in place; "Withdraw" (web page) removes it fully (counts as a pass if it was locked in bone).
- Max 4 wires.
- The elbow can move with wires left in the humerus. It cannot move while a wire is on the rod, or when a wire goes into the ulna or radius: the reason is shown.

Score panel: SWITCHED OFF for now, may come back later (owner request). Code kept in public/js/score.js, not loaded. Items, each with a one-line reason:
1. Number of wires: 3 lateral-entry wires recommended for type III. [Sankar 2007; JBJS EST 2018]
2. Each wire engages BOTH fragments. [Sankar 2007; Skaggs 2004]
3. Bicortical fixation: at least 2 wires cross the far cortex of the proximal fragment. [Sankar 2007]
4. Columns: wires engage both the medial and lateral columns proximal to the fracture. [Skaggs 2004]
5. Pin spread at the fracture plane, measured on the AP projection: goal ≥13 mm OR ≥1/3 of humeral width at the fracture (use fractureWidthMm). Show spread in mm and as % of width. Fractures that lost reduction averaged ~28% vs ~36% in those that held. [Pennock 2014]
6. Wires should not cross each other at the fracture plane (crossing at the fracture gives poor rotational control). Flag if two wires pass within 2 mm of each other at the fracture plane.
7. Medial-entry wire: report closest distance to the ulnar nerve; red if <3 mm or if it passes through the nerve mesh. Note that ulnar nerve risk rises with the elbow hyperflexed.
8. Number of C-arm shots and number of wire passes (withdrawals).
9. Wire too long beyond the far cortex: flag if >5 mm out.

## 4. Phase 4 — Mixed reality on Quest 3
- WebXR immersive-ar, passthrough on, local-floor. "Exit MR" button always visible (reuse from hip-fracture-vr if possible).
- Rod calibration: the same as in hakak01/knee-tears (owner request), one per controller (RIGHT rod, LEFT rod), each saved in localStorage:
  step 1 tip (tip in a dent, swing in a cone ~10 s), step 2 direction (rod in a short still tube, twist ~10 s), wander test, fine-tune page. Same limits as knee-tears.
- Wire hand: right controller for a left elbow, left controller for a right elbow (changes with the Elbow button; can also be set by hand). The other hand does the C-arm and view.
- Box calibration: touch the rod tip to 2 corners of the box top (front-left, front-right) and 1 BOTTOM corner at the back (left or right), at table level (owner request). These give the whole box with its height; the box stands level. Draw it as a 3D box. Save in localStorage. "Re-calibrate box" button.
  Any order works (front = the side where the trainee stands). Own page: numbered dots, "Undo last corner", Cancel; arm, C-arm and monitor hidden; the rod hand's trigger only records corners. The size is information only.
- Placement: the virtual elbow sits inside the box, lateral side UP, fully in the box: the lateral skin lies 20 mm under the cloth (less in a low box: then the arm is half-way down). Humerus long axis along the box length (proximal = left end for a left elbow, right end for a right elbow). Small nudge controls (±1 mm, ±1°) for fine fit.
- Position option (owner request, web page and MR): "Lateral side up" (above, default) or "AP": front of the elbow to the ceiling, as in theatre. In AP the arm lies half-way down INSIDE the box (owner request), its lateral skin 20 mm behind the front side, lateral side towards the trainee, proximal = right end for a left elbow, left end for a right elbow. The wire goes in through the front side of the box, so the real box needs a cloth-covered opening there. Own fit nudges. Wires, X-rays and score do not change with the position.
- The skin can be shown, faded (slider) or hidden to see bones, wires, the ulnar nerve and the brachial artery (owner request; both off at the start).
- Bones out (owner request, MR only): a bone icon floats near the shoulder end of the humerus, above the cloth. Hand at the icon + grip (either hand) = the bones, with every wire that is in bone, come out in the hand; skin and box stay. Move and turn freely; size 1x to 4x with the holding hand's thumbstick up / down, or with both grips and the hands apart. Let go = they stay there. Grip near the icon or the humerus = hold again. Brought near their old place = they go back by themselves, real size.
- While the bones are out (owner request): grip at the forearm bones = bend / straighten, pronate / supinate (the humerus stays where it is; also while the other hand holds it, and on the Move elbow page). The rod pins them in the air, also enlarged: tip on the bone, trigger, lock at 3 mm, back and leave as in the box. No skin there: the wire shows from close to the bone; no bending warning. X-rays: the C-arm (see-through, no stand) goes with the elbow, so AP is always a true AP; if you are away from the box, the X-ray screen and menu come in front of you when you shoot. Wires and elbow position are kept when the bones go back.
- Move the elbow (owner request): hold the forearm or hand with the grip button (either hand, within 9 cm) and bend or turn it; or the "Move elbow" page (sliders, Straight / 30° / 90° / 130°, Supination / Mid-prone / Pronation).
- Controls: wire hand: trigger = forward; B (left hand: Y) held = backward, to the end = wire out; A (X) = leave wire. Other hand: X (A) = shoot C-arm, held = live X-ray until let go, and X (A) stops a live X-ray started on the menu; Y (B) = switch view (AP / lateral / oblique / AP + LAT); thumbstick = oblique angle; grip = show/hide skin (at the bone icon or at a bone that is out: hold the bones; at the forearm or hand: move the elbow).
- Moving the X-ray screen and the menu (owner request): blue bar under each: point at it, hold trigger or grip, move the hand; thumbstick up / down = further / nearer; let go = it stays. Places are saved relative to the box, for each elbow side and position. "Screens back" = usual places. On the web page: drag the menus by their top bar and the X-ray picture itself.
- Haptics on the wire hand: short pulse at skin entry, stronger pulse at cortex contact, steady buzz while drilling, sharp pulse at far-cortex exit, warning buzz near the ulnar nerve or the brachial artery (wire tip < 5 mm).
- Rice gives soft-tissue resistance only; bone feel comes from haptics and the wire lock. State this in the help panel.

## 5. Phase 5 — Polish
- Start screen: Calibrate → Practise. Reset case button. (No score for now.)
- Help panel with the controls.
- GitHub Pages deploy; check it opens on the Quest browser and on a phone (test mode).

## References (for the score text)
- Sankar WN, Hebela NM, Skaggs DL, Flynn JM. Loss of pin fixation in displaced supracondylar humeral fractures in children: causes and prevention. J Bone Joint Surg Am 2007;89:713–717.
- Skaggs DL et al. Lateral-entry pin fixation in the management of supracondylar fractures in children. J Bone Joint Surg Am 2004;86:702–707.
- Pennock AT et al. Potential causes of loss of reduction in supracondylar humerus fractures. J Pediatr Orthop 2014.
- Closed reduction and percutaneous pinning of pediatric supracondylar humeral fractures. JBJS Essent Surg Tech 2018;8(2):e10.
- BOAST: Supracondylar fractures in the humerus in children (British Orthopaedic Association).
