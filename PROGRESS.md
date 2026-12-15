# PROGRESS.md

## Phases
- [x] 0 Repo set up
- [x] 1 Mesh preparation (split, fracture cut, rig, skin)
- [x] 2 Simulated C-arm (DRR) — reduction approved by owner
- [ ] 3 Wire logic + scoring (phone/desktop test mode)
- [ ] 4 Mixed reality on Quest 3 (calibration, rice box, haptics)
- [ ] 5 Polish + deploy

## Last session (2, continued)
Done: tools/build_volume.py -> public/volume/elbow.raw.gz + elbow.json (0.5 mm, 8-bit, bones at 130°). Browser test page public/index.html: js/drr.js (GPU ray-march, wires as steel cylinders), js/carm.js, js/monitor.js (live + previous screens); drr.js, monitor.js, lib/three copied from hakak01/hip-fracture-vr.
Final look matched to owner's real Jones-view and lateral images: volume Hounsfield-coded (HU = v*12-1000) with hip-simulator attenuation (0.02/mm water, bone gain 4 for child/low kV); processing = auto-exposure on centre tissue -> intensity -> 10% glare -> blur -> edge 1.2 -> gamma 1.1 + grain (thickness gradient kept, no harmonisation). Anatomy: shafts extended past the field, child-size soft tissue + fat layer, cortex 0.7-2 mm, medullary canal, trabecular texture, faint fracture line; views aligned to flexion axis. Preview: docs/carm_test.png.
Next: Phase 3 (wire logic + scoring). Run locally: python3 -m http.server -d public, open localhost:8000.
Problems / decisions for owner:
- Owner chose to REDUCE: prep_mesh step7b flexes distal fragment + forearm 29.7° about the posterior hinge (anterior gap was 8.4 mm; AHL now crosses capitellum at 45%). Fragment faces re-fitted (trim 418 / fill 376 mm3). Coronal alignment (Baumann) and rotation kept as scanned: owner to check on docs/ap_extended.png (tools/check_ap_extended.py: elbow straightened, true AP; carrying angle there is not real, hinge axis is a guess). Owner measured Baumann (humerocapitellar) 77° = within normal 64-81°; owner chose to keep 77° and APPROVED the reduction. Next: phase 3. X-ray: fossae rebuilt from epicondyle landmarks, hourglass visible on true lateral.
- Check docs/carm_test.png against real images; fine-tune with the "Contrast tuning" sliders and send values.
- X-ray soft tissue is wider than skin.glb on the arm/forearm (skin.glb is a 10 mm shell); skin.glb unchanged, lateral condyle entry area same.
- Volume is 21 M voxels: check C-arm speed on Quest in phase 4.
- Ulnar nerve still in scanned pose, hidden (needs bending in phase 3). Oblique +: tube to lateral.
- pymeshlab needs `apt-get install libopengl0` in a fresh container.
