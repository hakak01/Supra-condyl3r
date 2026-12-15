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
- Decimated each part (bones ≤60k, nerve ≤10k triangles).
- Added a soft-tissue envelope (`skin.glb`, ~10 mm, ~6 mm over olecranon and epicondyles), made from the bones with the forearm rotated to 130° flexion.
- Added `rig.json` (side, flexion axis, fracture plane and width).
- Exported parts as GLB in one shared frame (the original model frame, mm).

## References used in the score text
See SPEC.md, "References".
