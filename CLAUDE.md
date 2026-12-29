# CLAUDE.md — Supracondylar MR Pinning Trainer

Owner: orthopaedic surgeon, no programming background. Explain only in plain English, in 3–5 lines, unless asked.

## Project
Mixed-reality (Meta Quest 3, WebXR passthrough) trainer for lateral-entry K-wire pinning of a REDUCED Gartland III posteromedial paediatric supracondylar humerus fracture.
Physical prop: a cardboard box filled with raw rice, cloth stretched over the top = the lateral skin. A rod taped to the right controller = the K-wire.
Full spec: SPEC.md. Status: PROGRESS.md.

## Token rules (strict)
1. At session start read ONLY: CLAUDE.md, PROGRESS.md, and the SPEC.md section for the current phase.
2. Never open .stl, .glb, .bin, .raw or other non-picture binary files. Write a small script that prints a summary instead.
3. Never print whole files. Use grep / line ranges. Edit with small diffs.
4. Do not refactor working code. Do not add features not in SPEC.md.
5. Do one phase per session. Stop when its checklist is done.
6. Reuse, don't rewrite: if a module exists in another of the owner's repos (named in the prompt), find it with grep and copy it.
7. Heavy geometry work happens offline in Python (tools/), never in the browser.
8. At session end: update PROGRESS.md (done / next / problems, max 15 lines), update this file only if a rule changed, commit, push.
9. Accuracy comes first. Look at pictures and screenshots whenever they help, and check them with measurements.

## Stack
- Plain Three.js + WebXR via import map. No bundler, no npm build. Static site on GitHub Pages.
- Offline tools: Python 3 + trimesh, pymeshlab, numpy, scipy (tools/ folder).
- Units: millimetres in tools; metres in the browser (divide by 1000 once, at load).

## Folders
source/   original Zenodo STL (do not edit)
tools/    Python scripts (mesh prep, volume build)
public/   index.html, js/, models/, volume/
docs/     preview PNGs, reference notes (reference C-arm images stay out of git: docs/private/ is in .gitignore)

## Licence
Model: CC BY 4.0, Zenodo doi:10.5281/zenodo.24820879 (Kızılay, Öner, Demirkıran, Kopuz). Keep CREDITS.md.
