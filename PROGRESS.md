# PROGRESS.md

## Phases
- [x] 0 Repo set up
- [x] 1 Mesh preparation (split, fracture cut, rig, skin)
- [ ] 2 Simulated C-arm (DRR)
- [ ] 3 Wire logic + scoring (phone/desktop test mode)
- [ ] 4 Mixed reality on Quest 3 (calibration, rice box, haptics)
- [ ] 5 Polish + deploy

## Last session (1)
Done: tools/prep_mesh.py (`split` = steps 1-3, `recut`, `finish` = 4-11). 6 GLBs + rig.json in public/models/elbow; previews in docs/. Fracture cut follows owner's medial lines (tools/fracture_guide.json). LEFT elbow. Fracture width 37.3 mm.
Next: Phase 2. Bones are in scanned pose (41° flexion); skin is at 130°: rotate ulna+radius by rig.json forearmRotationToSkinPoseDeg about flexionAxis.
Problems / decisions for owner:
- Trochlea and olecranon not ossified (young child), so flexion axis = capitellum centre + perpendicular to humerus/ulna shafts (not trochlear circle fit).
- Ulnar nerve is not bent when the forearm flexes (needs bending in phase 3 if used at 130°).
- Ulna has a filled seam where the nerve lay on it (faint line in preview).
- pymeshlab needs `apt-get install libopengl0` in a fresh container.
