# PROGRESS.md

## Phases
- [x] 0 Repo set up
- [x] 1 Mesh preparation (split, fracture cut, rig, skin)
- [x] 2 Simulated C-arm (DRR) — reduction approved by owner
- [x] 3 Wire logic + scoring (phone/desktop test mode) — awaiting owner check
- [x] 4 Mixed reality on Quest 3 (calibration, rice box, haptics) — tested in a Quest 3 emulator; awaiting owner test on the headset
- [ ] 5 Polish + deploy (website is live; start screen, help panel, in-MR score still to do)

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
5 MR: rod 25 mm beside the controller centre, 200 mm long = wire 7 deg off; wrist roll of 45 deg = false "bending" (xrmode.js:84).
6 MR: re-centring (Meta button) moves the arm off the box, no warning (no reference-space 'reset' listener).
7 MR: a left-in wire cannot be removed, even one never in bone, and it counts as a wire (wire.js:140, score.js:67); no score/reset in MR.
8 Rod calibration accepts rocking in one line only: tip ~50 mm wrong while showing 1.2 mm; full circle is fine (calib.js:85).
9 Phone: upright, wire box covers the tap area (28% free at 390x664, 7% at 360x640); sideways, it hides AP / LATERAL / SHOOT (index.html:30, main.js:276).
10 Space bar dead after moving a slider, and adds shots on the score page; D key does not stop at the near cortex; Start again keeps the old X-ray (main.js:225-226, 261).
11 SPEC 0 flexion setting (90-140 deg) not built. The app is only on this branch; main is old.
Next: owner chooses what to fix.
