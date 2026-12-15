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
Final look matched to owner's real Jones-view and lateral images: volume Hounsfield-coded (HU = v*12-1000) with hip-simulator attenuation (0.02/mm water, bone gain 4 for child/low kV); processing = auto-exposure on centre tissue -> intensity -> 10% glare -> blur -> edge 1.2 -> gamma 1.1 + grain (thickness gradient kept, no harmonisation). Anatomy: shafts extended past the field, child-size soft tissue + fat layer, cortex 0.7-2 mm, medullary canal, trabecular texture, faint fracture line; views aligned to flexion axis. Preview: docs/carm_test.png.
Next: Phase 3 (wire logic + scoring). Run locally: python3 -m http.server -d public, open localhost:8000.
Problems / decisions for owner:
- DECISION NEEDED: scanned distal fragment is in ~35-40° extension (AHL passes 3.8 mm anterior to the capitellum; distal fragment 6.4 mm behind anterior shaft cortex) = not reduced. Lateral cannot show a normal hourglass until the distal fragment (+ forearm) is flexed into reduction (Phase 1 meshes). X-ray volume already rebuilds the missing fossa septum (olecranon + coronoid fossae, 1 mm septum along the flexion axis) and uses 1.0 mm metaphyseal cortex.
- Check docs/carm_test.png against real images; fine-tune with the "Contrast tuning" sliders and send values.
- X-ray soft tissue is wider than skin.glb on the arm/forearm (skin.glb is a 10 mm shell); skin.glb unchanged, lateral condyle entry area same.
- Volume is 21 M voxels: check C-arm speed on Quest in phase 4.
- Ulnar nerve still in scanned pose, hidden (needs bending in phase 3). Oblique +: tube to lateral.
- pymeshlab needs `apt-get install libopengl0` in a fresh container.
