# PROMPTS.md — what to paste into Claude Code, session by session

## Every session (token-saving routine)
START: paste the prompt for the phase.
END: paste this, then type /clear:
> Session end: update PROGRESS.md (done / next / problems, max 15 lines), update CLAUDE.md only if a rule changed, commit and push.

If a session runs long or Claude gets confused: run the END step, /clear, and paste the same phase prompt again. It will continue from PROGRESS.md.

---

## Session 0 — set up (once)
Before: create a new public GitHub repo, e.g. hakak01/supracondylar-mr. Upload CLAUDE.md, SPEC.md, PROGRESS.md, PROMPTS.md to the top folder and supracondylar_model.stl into a folder named source/.

> Read CLAUDE.md and PROGRESS.md only. Create the folders from CLAUDE.md, a .gitignore (include docs/private/ and Python caches), CREDITS.md, and tools/requirements.txt (trimesh, pymeshlab, numpy, scipy, scikit-image). Do not write any app code. Mark phase 0 done. Session end routine.

## Session 1 — mesh preparation
> Read CLAUDE.md, PROGRESS.md and SPEC.md section 1 only. Do phase 1 with one script, tools/prep_mesh.py. Never open the STL directly; print summaries. Stop at step 3 and show me the fracture-cut PNG; wait for my OK. Then finish steps 4–11 and report: triangles per part, side (left/right) with reason, flexion axis, fracture width in mm.

(If the cut looks wrong, reply with what you see, e.g. "cut is too proximal, follow the step on the lateral view".)

## Session 2 — C-arm
> Read CLAUDE.md, PROGRESS.md and SPEC.md section 2 only. Do phase 2. I will give you access to hakak01/hip-fracture-vr: grep it for the C-arm monitor code and copy that instead of writing a new one. Build tools/build_volume.py first, then the browser DRR. Make a test page that shows AP, lateral and oblique images of the bones with one test wire. Save 3 PNGs in docs/ so I can check them.

## Session 3 — wire logic + score (test on phone first)
> Read CLAUDE.md, PROGRESS.md and SPEC.md section 3 only. Do phase 3 in non-XR test mode that works on my phone. Put the scoring in its own file js/score.js with one small function per score item, so it can be checked. Add a self-test: 3 good lateral wires (expected: all green) and 2 crossed-at-fracture wires (expected: red on spread and crossing). Run the self-test and report the result.

## Session 4 — mixed reality
> Read CLAUDE.md, PROGRESS.md and SPEC.md section 4 only. Do phase 4. Reuse the MR calibration and exit-button code from my spine simulator repo if I give access; grep for it. Keep the test mode from phase 3 working. Tell me in 5 lines how to calibrate the rod and the box.

## Session 5 — polish
> Read CLAUDE.md, PROGRESS.md and SPEC.md section 5 only. Do phase 5. Check the page loads with no console errors in desktop Chrome (headless) and give me the GitHub Pages link.

---

## Making the rice box (do this before session 4)
- Box: firm cardboard box, about 30 × 20 × 12 cm. Tape the corners from inside so it stays square.
- Fill with dry raw rice to at least 8 cm depth, level and pressed lightly.
- Stretch a thin cotton cloth or crepe bandage tight over the top and tape it down all round. This is the skin.
- Mark 3 dots with a pen on the cloth: front-left corner, front-right corner, back-left corner, 1 cm in from the edges. These are the calibration points.
- Tape the box to the table. If the box moves, re-calibrate.
- Rod: thin, straight and smooth (knitting needle or bamboo skewer, 2–3 mm), taped firmly along the right controller. It must not wobble; re-do the rod calibration if it shifts.
- Keep the controller itself away from the rice dust.
