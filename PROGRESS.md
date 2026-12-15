# PROGRESS.md

## Phases
- [x] 0 Repo set up
- [x] 1 Mesh preparation (split, fracture cut, rig, skin)
- [x] 2 Simulated C-arm (DRR) — reduction approved by owner
- [x] 3 Wire logic + scoring (phone/desktop test mode) — awaiting owner check
- [ ] 4 Mixed reality on Quest 3 (calibration, rice box, haptics)
- [ ] 5 Polish + deploy

## Last session (3)
Done: tools/prep_phase3.py -> ulnar_nerve_130.glb (nerve twisted about the flexion axis: humeral part fixed, forearm part +59.55°, blended behind the medial epicondyle; stretches 15 mm, real ~5 mm) + scoring.json (fracture section ends on AP: medial -19.7, lateral +17.3 mm). js/wire.js (ray tests on bone meshes, states, 1 mm drill, line lock, bending >3 mm/>5°, leave/withdraw, max 4), js/score.js (9 items + refs), test UI in index.html/main.js (tap skin, AP/lateral angle sliders, hold DRILL or D key, Finish -> score). Headless test passed: docs/wires_test.png, docs/score_test.png.
Next: owner checks the test mode (python3 -m http.server -d public, open localhost:8000), then Phase 4 (Quest 3).
Decisions for owner to confirm:
- A "pass" = a wire withdrawn after it entered bone (withdrawing from soft tissue is free).
- Columns = wire inside the proximal fragment in its medial/lateral third (AP, width at the fracture). Engage a fragment = >=5 mm of bone in it. Bicortical = leaves the proximal fragment >2 mm above the fracture plane.
- Crossing (item 6) = centre-to-centre distance of two wires at the fracture plane < 2 mm. Lateral wires are also listed under item 7 if <3 mm from the nerve.
Problems: ray tests take ~13 ms per slider move (fine on desktop; check on Quest). Phone: panels still cover the left side. pymeshlab needs `apt-get install libopengl0` in a fresh container.
