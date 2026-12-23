# PROGRESS.md

## Phases
- [x] 0 Repo set up
- [x] 1 Mesh preparation (split, fracture cut, rig, skin)
- [x] 2 Simulated C-arm (DRR) — reduction approved by owner
- [x] 3 Wire logic (phone/desktop test mode); scoring switched off for now (owner request)
- [x] 4 Mixed reality on Quest 3 (calibration, rice box, haptics) — tested in a Quest 3 emulator; awaiting owner test on the headset
- [ ] 5 Polish + deploy (website is live; start screen, help panel still to do; no score for now)

## Last session (4)
Done: js/xrmode.js (MR mode, "Enter MR" button shows only on a headset). Rod-tip pivot calibration (calib.js from hip-fracture-vr, accept < 2 mm). Box: rod tip on front-left, front-right, back-left corners; elbow placed lateral side up, humerus along the box length (proximal = left end; "Swap ends" button), highest lateral skin point level with the cloth. Fit nudges ±1 mm / ±1°; box and fit saved in localStorage. Skin opacity slider, nerve, wire size, Exit MR on the panel and on the left wrist. Wire follows the rod in soft tissue, stops at the cortex; trigger drills (8 mm/s, rod must be pushed in); A leave, B withdraw; left X shoot, Y AP/lat/oblique, stick oblique, grip skin. Haptics as SPEC. three-mesh-bvh added: wire ray tests 18 ms -> 0.3 ms (same results on 300 test lines).
Test: headless Quest 3 emulator (IWER): calibration, box, 2 wires, nerve buzz, withdraw = pass, buttons, Exit, score — all passed.
Next: the Quest needs an HTTPS address for MR (WebXR rule), so do Phase 5's GitHub Pages deploy first; then owner tests with the rice box.
Check on the headset: (1) rod axis = controller centre -> tip; if the cyan line does not lie on the real rod, the wire angle is off (fix: hip repo's axis calibration). (2) Wrist Exit button position. (3) Saved box still matches after restarting the session (local-floor origin may move: re-calibrate box). (4) Score is shown only after Exit MR (in-MR score = Phase 5).
Problems: virtual skin is below the flat cloth away from the top point (up to ~10 mm), so the wire starts a little after the rod passes the cloth.

## Deploy (phase 5, part 1)
Done: .nojekyll + root index.html (redirects to public/). Tested served from a sub-folder: loads, no errors.
Owner step (DONE, Pages is live): GitHub repo > Settings > Pages > Source "Deploy from a branch", branch claude/zealous-ritchie-6kpem3, folder / (root) > Save. (Pages API is blocked from Claude's cloud session.)
Address: https://hakak01.github.io/Supra-condyl3r/ . Each push to this branch updates it in ~1 min. When work moves to main, change the Pages branch to main.
Next: owner opens it on Quest 3 and phone; then rest of phase 5 (start screen, help panel, in-MR score).

## Still open from phase 3 (owner to confirm)
Pass = wire withdrawn after entering bone. Columns = medial/lateral third at the fracture; engage = >=5 mm bone; bicortical = exits proximal fragment >2 mm above the fracture. Crossing = <2 mm apart at the fracture. pymeshlab needs `apt-get install libopengl0`.

## Small change (skin modes)
Done: "Show skin" tick box -> Skin menu: Ghost (see-through) / Full (normal opaque skin, bones and wire inside hidden) / Off. On Quest: left grip cycles the three; panel slider sets ghost see-through %. Tested on desktop (no errors).

## Small change (skin looks like a real arm, forearm and hand)
Owner asked: real-looking child arm and forearm, forearm to the wrist plus a hand, then a normal-length arm.
Done: tools/build_skin.py -> skin.glb (Ghost and Full). Arm to the shoulder (top 201 mm above the capitellum): mid-arm ~170 mm round, fuller upper third (deltoid, ~185 mm), rounded cap (no trunk). Forearm oval, tapering to the wrist (130 mm round, 150 mm from the capitellum), ulnar border 4-5 mm deep. Relaxed hand (~135 mm, ~6 y). Sizes: Pritchett 1988 (JBJS Am), Nemes 2025, Wu 2022, Ozturk 2009/2017.
Bones: humerus_proximal.glb continues to a simple child proximal humerus (~195 mm long; head, tuberosities); radius/ulna straight to the wrist (outline smoothed: no stripes). Below the old cut ends the bones are unchanged. Hand has no bones.
Test: page loads, no errors; 3 test wires: entry, bone at 32-34 mm, far-cortex exit. Elbow skin within 0.2 mm of before; lateral epicondyle depth 6.5 mm; cloth level 28.6 mm. Pictures: docs/preview_skin.png.
In MR the arm reaches ~20 cm along the box and the forearm/hand ~20 cm across it (virtual only); the deltoid sits up to 2.4 mm above the cloth level 13-17 cm from the elbow.
Note: after prep_mesh.py finish, run python3 tools/build_skin.py (re-extends the bones, rebuilds the skin). X-ray volume not rebuilt (its humerus was already extended past the C-arm field). Faint seam lines on the extended humerus in Ghost.

## Small change (side table + moving C-arm)
Owner asked: elbow should lie on a side table; the C-arm should move around it.
Done: js/theatre.js. Desktop/phone: elbow now lies on a radiolucent side (arm) table, lateral side up, humerus along the table (proximal left), forearm/hand towards you: same pose as in the rice box. Floor added.
C-arm machine (column, base, horizontal arm, C, tube, image intensifier) comes in from the end of the table, parallel to the humerus. The C turns about the humeral axis with AP / oblique / lateral (swings at 120°/s), so the arm is never moved. Tube and intensifier sit exactly at the simulated X-ray source and detector.
AP: beam across the table (tube on your side, intensifier on the far side). Lateral: tube above, intensifier under the table.
MR: table and floor hidden (real box); the C-arm follows the elbow in the box and stands on the real floor.
Test: desktop + phone size, no errors; tap, drill, shoot AP + lateral work; C-arm follows a moved/turned elbow. Pictures: docs/theatre_ap_lat.png.
Not checked on the headset: in MR the virtual tube/intensifier may pass through you or the box in AP (beam crosses the box). Owner to say if it should be hidden in MR.
X-ray images unchanged (same DRR geometry).

## Review session (check only, no simulator code changed)
Checked: code read; run in a test browser and the Quest 3 emulator (IWER); 1,369 computer-made lateral wires scored. Works: no load errors, X-ray and 3D bones agree within ~0.5 mm, full MR wire. Not tested on a real headset or phone.
1 Nerve light red in 53% of otherwise good 3-lateral-wire sets (tips 2 mm out): nerve mesh touches the bone 0-50 mm above the fracture (score.js:112).
2 Medial wire at 130 deg gets a green nerve light if > 3 mm away (165 of 236 test wires); SPEC says flag it (score.js:111-112).
3 Three wires holding only 7-9 mm of the proximal fragment score all green (score.js:7, 24). Owner to set the minimum.
4 Bones visible through the skin by default (ghost), so X-rays are not needed; score does not record it (index.html:60).
5 (FIXED, see last section) MR: rod 25 mm beside the controller centre, 200 mm long = wire 7 deg off; wrist roll of 45 deg = false "bending" (xrmode.js:84).
6 MR: re-centring (Meta button) moves the arm off the box, no warning (no reference-space 'reset' listener).
7 MR: a left-in wire cannot be removed, even one never in bone, and it counts as a wire (wire.js:140, score.js:67); no score/reset in MR.
8 (FIXED, see last section) Rod calibration accepts rocking in one line only: tip ~50 mm wrong while showing 1.2 mm; full circle is fine (calib.js:85).
9 Phone: upright, wire box covers the tap area (28% free at 390x664, 7% at 360x640); sideways, it hides AP / LATERAL / SHOOT (index.html:30, main.js:276).
10 Space bar dead after moving a slider, and adds shots on the score page; D key does not stop at the near cortex; Start again keeps the old X-ray (main.js:225-226, 261).
11 SPEC 0 flexion setting (90-140 deg) not built. The app is only on this branch; main is old.
Next: owner chooses what to fix.

## Knee-tears calibration + right elbow (owner request)
Done: rod calibration as in knee-tears (maths files identical): step 1 tip, step 2 direction (twist in a short tube), wander test, fine-tune page. New files: rods.js, calibration.js, calibmath.js, finetune.js, finetunemath.js; panel.js from knee-tears; old calib.js removed.
Each controller has its own saved calibration. MR panel: "Elbow: LEFT/RIGHT", "Wire: RIGHT/LEFT hand", "Calibrate rods". Left elbow = right controller, right elbow = left controller (automatic; the Wire button overrides). A/B and X/Y jobs, buzzes, wrist Exit and panel side follow the hand.
Right elbow = left model mirrored (carm.js poseElbow, X-ray flipped, letter R); wire logic and score unchanged. Also on the web page: More settings > Elbow. Changing the elbow = new case (asks first if wires are in).
Test (Quest emulator, each hand): both calibration steps on a skewed rod, box, full wire with +-45 deg wrist roll, buttons, fine-tune, exit: all pass. Left elbow gives the same wire and score as before.
Owner: calibrate both rods once (the old tip-only calibration is not used). The saved box stays. Needs a short snug tube for step 2.
Not tested on the real headset. Tip limit is now knee-tears' (over 3 mm "poor", over 5 mm refused), before it was 2 mm.

## Box calibration repaired (owner request)
Found: the floating menu stood in front of the box and caught the trigger press (back-left corner: every press lost when seated), once even "Exit MR".
Done: new Box page in xrmode.js + js/boxmath.js. (1) menu moves away, rod trigger ignores it, arm / C-arm / monitor hidden while calibrating; (2) corners in any order, front = where you stand; (3) numbered dots, Undo last corner (B, left hand Y), Cancel (A / X); (4) same corner twice (< 5 cm) refused at once, clear reasons; (5) boxes from about 5 cm accepted, size only shown.
Saved box format unchanged: an old saved box still loads.
Test (Quest emulator): 225/225 corner presses recorded (5 seat/table set-ups, 15 rod angles; before, 51 of 288 were lost in a similar test); 24/24 orders give the same box; right elbow + left controller, undo, cancel, re-calibrate, exit, wire start in the box: pass.
Limits: a very small box (12 x 10 cm) with 3 cm errors is refused about 1 time in 8. Standing at a box corner (45 deg) with a wrong order can turn the arm: use Re-calibrate box.
Next: owner tests on the real Quest 3. Still open: review points 1-4, 6, 7, 9-11 above.

## AP position (owner request)
Done: option "Position": Lateral side up (as before, default) or AP = front of the elbow to the ceiling, as in theatre. Web page: More settings > Position. MR panel: "Position: LAT / AP". Saved for next time.
AP: arm on its back surface on the arm table, forearm folded up over it, lateral side towards you, C-arm tube above / intensifier below for the AP view. Left elbow: proximal end right; right elbow: mirrored.
MR: the arm lies ON the cloth (box = arm table), the wire goes in from the side through the air: no rice feel, only buzz and wire lock. Own fit nudges; X-ray screen lower (seen under the tube). Button refused while a wire is on the rod; wires already left in stay.
Test: lateral position identical to before (both elbows); AP: page (left: tap, drill, X-ray, score) and Quest emulator (both elbows: full wire, buttons, fit, exit) pass. Picture: docs/ap_position.png.
Not tested on the real headset. Watch: controller is only ~3 cm above cloth level, clear of a 30 x 20 cm box, but may touch a bigger one. Wire hand rule unchanged (left elbow = right hand); the hand on the distal side may be easier in AP: use the "Wire" button.
Next: owner says if rice feel is wanted in AP (needs a cloth window in the side of the box).

## Box with height, elbow inside it (owner request)
Owner found: the elbow appeared on top of the box. Cause: only the box top was touched (height unknown); lateral position had the skin level with the cloth, AP position lay ON the cloth.
Done: corner 3 is now a BOTTOM corner at the back (left or right), at table level. The app then knows length, width and height and draws a 3D box (edges + faint walls). Any order still works; 3 top corners, or a bottom corner straight under a top one, are refused with the reason.
Lateral position: whole arm in the box, lateral skin 2 cm under the cloth (SINK_MM in xrmode.js; less in a low box). AP position: arm half-way down the box, lateral skin 2 cm behind the front side; the forearm still points up out of the box.
This replaces the "ON the cloth" and "level with the cloth" lines above. Old saved boxes have no height: calibrate the box once more.
AP needs a real cloth-covered opening in the FRONT side of the box, or the cardboard stops the rod.
Test: 48,000 simulated calibrations with 5 mm hand error, all orders: all right. Quest emulator: both positions, right elbow, full wire to the far cortex, wrong corner refused, saved box after restart: pass. Picture: docs/box_3d.png.
Not tested on the real headset. Next: owner tests the depth (2 cm) and says if AP needs the opening or should go back on the cloth.

## Wire: aim on the bone, lock at 3 mm, trigger only, back (owner request)
Done: on the bone surface and in the first 3 mm of bone the wire still follows the hand; from 3 mm the line is locked (LOCK_IN_MM in wire.js).
Locked: the trigger alone moves it forward (8 mm/s), no pushing by hand. New: hold B (left hand Y) = back, same speed. Out of the bone = free to aim again; held on = wire out.
Changed: B no longer removes the wire at once. "Wire bending" (hand off the line) is now only a red warning, it does not stop the wire. A pass counts only if the wire was locked (3 mm or more in bone).
Web page: BACK button (B key) beside DRILL.
Test: Quest emulator, left and right elbow, lateral position, 19 checks each (aim, lock, still hand, hand moved away, far-cortex buzz, back, re-aim, out, leave): pass. Web page, desktop and phone size: pass.
Not tested on the real headset. Next: owner says if 3 mm and the speed feel right. A wire already left in still cannot be taken out in MR (review point 7).

## Scoring switched off (owner request)
Done: "Finish -> score" button and score page removed. In its place "Start again" (it was on the score page): clears wires, counters and now also the old X-ray; asks first if wires are in.
Kept: js/score.js (not loaded) and its rules in SPEC section 3, so it can come back later. To restore: see the commit "Switch off scoring". Shots and passes are still counted on the screen.
Review points about the score (1-3, 4, in-MR score) wait until scoring returns.

## Bones out to look at them (owner request)
Done: js/takeout.js. In MR a blue bone icon floats near the shoulder end of the humerus, about 7 cm above the cloth. Hand at the icon + GRIP = bones and all wires in bone come out in the hand (skin stays). Size 1-4x: thumbstick up / down, or both grips and hands apart. Let go = stays there. Grip at the icon or any bone = hold again. Near the old place (8 cm) = goes back by itself, real size.
While out: the wire waits exactly as it was; X-rays still show the arm in the box. A wire only in soft tissue stays in the arm.
Goes back at once with: elbow or position change, box calibration, Exit MR. Grip away from the icon and bones = skin, as before.
Small box: the menu stands a little further out, clear of the icon.
Test: Quest emulator, left / right elbow x lateral / AP, 19 checks each: pass. Web page (desktop, phone size): works as before; bones out is not on the web page. Picture: docs/bones_out.png.
Not tested on the real headset. Problem: when enlarged, small steps show where the made-up long parts of humerus, radius and ulna join the scanned bone (tools/build_skin.py); they are not fractures.
Next: owner tests the reach (9 cm at the icon, 5 cm at a bone) and says if the joins should be smoothed.

## Elbow movement (owner request)
Done: the elbow bends and straightens (0-140 deg), the forearm supinates and pronates (80 / 80). Bones, skin, hand, ulnar nerve, wire logic and X-ray all follow. Start = 130 deg, mid-prone, as before.
Web page: two sliders in More settings. MR: hold the forearm or hand with the grip button and move it, or the new "Move elbow" page. Start again / other elbow = back to 130 deg.
Wires left in the humerus stay. Elbow locked (reason shown) while a wire is on the rod or goes into the ulna / radius.
New: js/motion.js, tools/build_poses.py (axes and sources written there), skin_poses.bin.gz, volume/{humerus,ulna,radius,soft}.raw.gz (elbow.raw.gz removed). After prep_mesh.py or build_skin.py: run build_poses.py rig, skins (~8 min), volume, pack.
Straight elbow: valgus set to a normal child's value (about 10-12 deg), because the scan was bent and cannot show it. Do not judge the carrying angle of this case from it.
Table: longer, 4 cm lower in the lateral position with a pad under the upper arm, so the straight arm and the turned hand fit.
Test: bones inside the skin in 55 poses; 130 deg X-ray bones and 300 test wire lines as before; web page 10 checks; Quest emulator 13 checks x 4 (left / right, lateral / AP); bones-out test: pass. X-ray a little faster than before. Picture: docs/elbow_movement.png.
Not tested on the real headset. Limits: a real unpinned fracture could slip when straightened, here it stays reduced; olecranon tip sinks up to 3 mm into the fossa from 0 to 15 deg (fossa too shallow in the scan); X-ray soft tissue does not twist with the forearm.
Next: owner tests holding the forearm in the headset (9 cm reach) and says if loss of reduction without wires is wanted.

## Elbow out of the box: move, pin, X-ray (owner request)
Done: with the bones out in the room (grip at the blue bone icon): grip at the forearm = bend / straighten, pronate / supinate; grip at the humerus or icon = carry. The rod pins them in the air, also while the other hand holds them or when enlarged. X (A) = X-ray, Y (B) = AP / lateral / oblique, as in the box.
C-arm goes with the elbow, see-through and without its stand; it turns with the elbow, so AP is always a true AP. If the screen is out of sight, screen and menu come in front of you when you shoot; they go back with the bones.
Wires and elbow position stay when the bones go back in. A wire not yet locked in bone is taken off when the bones go out or in. This replaces "the wire waits" in "Bones out" above.
Changed: grip at the forearm bones no longer carries the elbow. No bending warning in the air (nothing steadies the rod there).
Test: Quest emulator, left / right x lateral / AP, 11 checks each; 4 more on 2 of them (wire in the box as before, taken out with it, back; 6 elbow positions; Move page; ulna wire locks the elbow); web page: pass. Picture: docs/out_in_room.png.
Not tested on the real headset. Limits: no feel in the air, only buzz; the skin stays in the box; X-ray still shows the soft tissue; a wire left in still cannot be taken out in MR (review point 7).
Next: owner tests holding the elbow in one hand and pinning with the other, and says if the C-arm should rather stand still while the elbow is turned under it.

## Live X-ray, AP + LAT together, movable screens (owner request)
Done: LIVE = fluoroscopy: wire, elbow and turning C-arm are seen moving. Web page: LIVE button or L key. Headset: LIVE on the menu, or hold X (A); a tap = one shot as before. Off = last picture stays, sharp. Seconds of live X-ray counted beside the shots.
AP + LAT = both pictures at the same moment, one on each screen, C-arm stays still (counts as 2 shots). Also live. Headset: menu button, or Y (B): AP, lateral, oblique, AP + LAT.
Moving: blue bar under the X-ray screen and the menu: point, hold trigger or grip, move; stick = further / nearer. Places remembered per elbow side and position; "Screens back" = usual places. Web page: drag menus by the top bar, X-ray by the picture.
New: js/develop.js (picture processing taken out of drr.js, same maths), js/xrayworker.js, js/uimove.js. Menu 8 cm taller (row of C-arm buttons). Phone: menu narrower, pictures beside it.
Test: single X-rays identical to before, pixel for pixel; web page desktop + phone; Quest emulator: X-ray modes, moving, bones out (left / right, lateral / AP mixed); elbow-movement test of last time: pass. Picture: docs/live_xray.png.
Not tested on the real headset: smoothness in live. It aims at 9 pictures per second and goes slower by itself if the view stutters. If still not smooth: lower LIVE (320) in drr.js.
Limits: live pictures are a little softer than shots; the wire shows on X-ray only from the skin inwards, not when held over the arm.
Next: owner tests live smoothness and the blue bars in the headset, and says if the wire should also show on X-ray when held over the skin.

## Brachial artery (owner request)
Done: red artery, medial in the arm (in front of the ulnar nerve), midline at the elbow, divides at the radial neck; the first 25 mm of the radial and ulnar arteries. Off at the start, like the nerve.
Web page: More settings > Show brachial artery. MR menu: "Artery" button. It bends with the elbow, goes with the bones when they are taken out, and is mirrored for the right elbow.
MR: the warning buzz of the ulnar nerve now also comes when the wire tip is < 5 mm from the artery (also when it is hidden). No buzz on the web page. Not on the X-ray, as in life.
It is NOT from the scan: drawn from published measurements (sources in tools/build_artery.py), adult distances x 0.6. Normal course, not injured or stretched over the fracture.
New: tools/build_artery.py (~40 s, after build_poses.py skins), models/elbow/artery.json, js/artery.js. MR menu row: 5 smaller buttons.
Test: 63 elbow positions: > 2 mm from bone, always under the skin, > 10 mm from the nerve; Quest emulator (left lat, right lat, right AP): button, buzz at < 5 mm only, follows the elbow; old tests (X-ray, screens, bones out): pass. 603 test wires: a straight or backward-aimed lateral wire never gives the artery buzz; only tips out of the FRONT of the bone (30 deg forward) do. Picture: docs/brachial_artery.png.
Limits: from 30 to 100 deg it lies 1.5-3 mm nearer the humerus than the published value (this skin leaves no more room); above 110 deg there are no published distances, the course there is an estimate; it does not turn with the forearm.
Not tested on the real headset. Next: owner checks the course, and says if the median nerve is wanted too, or a written warning ("3 mm from the artery") beside the buzz.
