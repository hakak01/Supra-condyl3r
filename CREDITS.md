# CREDITS

## 3D model
- File: `source/supracondylar_model.stl` (binary STL, mm, 525,214 triangles)
- Authors: Kızılay, Öner, Demirkıran, Kopuz
- Source: Zenodo, https://doi.org/10.5281/zenodo.24820879
- Licence: Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/
- The original file in `source/` is kept unchanged. The app uses modified copies (listed below).

### Changes made to the model
(Filled in during phase 1, see SPEC.md section 1.)
- [ ] Deleted a 0.5 mm speck
- [ ] Split the fused part into humerus, ulna and ulnar nerve
- [ ] Split the humerus along the fracture surface into proximal and distal fragments
- [ ] Filled holes, fixed normals, made each part watertight
- [ ] Decimated each part (bones ≤60k, nerve ≤10k triangles)
- [ ] Added a soft-tissue envelope (skin.glb) made from the bones
- [ ] Exported parts as GLB in one shared frame

## References used in the score text
See SPEC.md, "References".
