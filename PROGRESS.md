# PROGRESS.md

## Phases
- [x] 0 Repo set up
- [x] 1 Mesh preparation (split, fracture cut, rig, skin)
- [x] 2 Simulated C-arm (DRR) — owner to check the look
- [ ] 3 Wire logic + scoring (phone/desktop test mode)
- [ ] 4 Mixed reality on Quest 3 (calibration, rice box, haptics)
- [ ] 5 Polish + deploy

## Last session (2)
Done: tools/build_volume.py -> public/volume/elbow.raw.gz + elbow.json (0.5 mm, 8-bit, bones at 130°, cortex 1 mm). Browser test page public/index.html: js/drr.js (GPU ray-march, wires as steel cylinders), js/carm.js (AP=Jones, lateral, oblique ±45° about humeral axis), js/monitor.js (2 screens: live + previous). drr.js, monitor.js and lib/three copied from hakak01/hip-fracture-vr. Shot counter, invert, wire diameter, contrast sliders, debug test wire. Checked headless: docs/carm_test.png, docs/drr_preview.png.
Next: Phase 3 (wire logic + scoring). Run locally: python3 -m http.server -d public, open localhost:8000.
Problems / decisions for owner:
- Look at docs/carm_test.png; if you add real C-arm images in docs/private/, tune with the "Contrast tuning" sliders and tell me the values.
- Ulnar nerve still in scanned pose, so hidden on the page (needs bending in phase 3).
- Oblique sign: + = tube swung to the lateral side. Lateral view: tube on lateral side.
- pymeshlab needs `apt-get install libopengl0` in a fresh container.
