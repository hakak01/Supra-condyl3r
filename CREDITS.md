# CREDITS

## 3D model
- File: `source/supracondylar_model.stl` (binary STL, mm, 525,214 triangles)
- Authors: Kızılay, Öner, Demirkıran, Kopuz
- Source: Zenodo, https://doi.org/10.5281/zenodo.24820879
- Licence: Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/
- The original file in `source/` is kept unchanged. The app uses modified copies (listed below).

### Changes made to the model
Made by `tools/prep_mesh.py` (phase 1, December 2026). Output in `public/models/elbow/`.
- Deleted a 0.5 mm speck (142 triangles).
- Split the fused part into humerus, ulna and ulnar nerve (0.3 mm voxels, erosion + watershed, nerve traced as a tube); original surface triangles kept.
- Split the humerus into proximal and distal fragments along the fracture gap (minimum cut through the bone bridges), following the owner's marked fracture lines on the medial column (posteromedial spike, `tools/fracture_guide.json`).
- Filled holes, fixed normals, made each part watertight.
- Reduced the fracture (the scan shows it in ~30° extension: open ~8 mm in front, anterior humeral line in front of the capitellum): distal fragment, forearm and distal ulnar nerve flexed 29.7° about the posterior hinge until the anterior humeral line crosses the middle third of the capitellum; distal fragment trimmed where it overlapped the shaft and small fracture gaps filled (0.3 mm voxels, re-meshed).
- Decimated each part (bones ≤60k, nerve ≤10k triangles).
- Added a soft-tissue envelope (`skin.glb`, ~10 mm, ~6 mm over olecranon and epicondyles), made from the bones with the forearm rotated to 130° flexion.
- Added a brachial artery (`artery.json`, `tools/build_artery.py`): not in the scan, drawn from published anatomy.
- Added `rig.json` (side, flexion axis, fracture plane and width).
- Exported parts as GLB in one shared frame (the original model frame, mm).
- X-ray volume (`tools/build_volume.py`, `public/volume/`): made from these parts; humeral and forearm shafts extended straight beyond the scan, child-size arm/forearm soft tissue added, olecranon and coronoid fossae rebuilt with a thin septum (lost in the scan).

## References used in the score text
See SPEC.md, "References".

## Software
- three.js r176 (MIT), `public/lib/three/`.
- three-mesh-bvh 0.10.1 (MIT, Garrett Johnson), `public/lib/three-mesh-bvh/`: fast ray tests for the K-wire logic (phase 4).
- From the owner's repo hakak01/hip-fracture-vr: `js/monitor.js` (adapted).
- From the owner's repo hakak01/knee-tears: `js/calibmath.js`, `js/finetunemath.js` (unchanged), `js/calibration.js`, `js/finetune.js`, `js/panel.js` (adapted).
