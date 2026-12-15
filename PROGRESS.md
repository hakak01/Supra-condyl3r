# PROGRESS.md

## Phases
- [x] 0 Repo set up
- [x] 1 Mesh preparation (split, fracture cut, rig, skin)
- [x] 2 Simulated C-arm (DRR) — owner to check the look
- [ ] 3 Wire logic + scoring (phone/desktop test mode)
- [ ] 4 Mixed reality on Quest 3 (calibration, rice box, haptics)
- [ ] 5 Polish + deploy

## Last session (2, continued)
Done: tools/build_volume.py -> public/volume/elbow.raw.gz + elbow.json (0.5 mm, 8-bit, bones at 130°). Browser test page public/index.html: js/drr.js (GPU ray-march, wires as steel cylinders), js/carm.js, js/monitor.js (live + previous screens); drr.js, monitor.js, lib/three copied from hakak01/hip-fracture-vr.
Then matched to the owner's hip simulator (hakak01/hip-fracture-vr, judged true-to-life): volume now Hounsfield-coded (HU = v*12-1000; fat -100, muscle 40, cancellous 250, child cortex 1200), same HU->attenuation (0.02/mm, bone gain 3) and same processing (harmonisation 0.35, edge 1.5, gamma 0.8, noise 0.02). Earlier retune after owner's real images: shafts extended past the field, child-size arm/forearm soft tissue (smoothed, fat layer), cortex 0.7 mm (metaphysis) to 2 mm (shaft) with medullary canal + trabecular texture, faint fracture line; soft blur, gentle wide harmonisation, grain stronger in thick areas; views aligned to the flexion axis (true lateral). Preview: docs/carm_test.png.
Next: Phase 3 (wire logic + scoring). Run locally: python3 -m http.server -d public, open localhost:8000.
Problems / decisions for owner:
- Check docs/carm_test.png against real images; fine-tune with the "Contrast tuning" sliders and send values.
- X-ray soft tissue is wider than skin.glb on the arm/forearm (skin.glb is a 10 mm shell); skin.glb unchanged, lateral condyle entry area same.
- Volume is 21 M voxels: check C-arm speed on Quest in phase 4.
- Ulnar nerve still in scanned pose, hidden (needs bending in phase 3). Oblique +: tube to lateral.
- pymeshlab needs `apt-get install libopengl0` in a fresh container.
