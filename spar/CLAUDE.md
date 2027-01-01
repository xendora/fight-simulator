# Sparring

`spar/`: the sparring runner and its feel measurements (`npm run spar`). It's not part of `npm run check`, but `tests/ai.fights.test.ts` runs a short version. (Its six fights, eighteen for the jumps of a limb, are a small sample: what they're held to allows for luck. Judge how a change feels by a hundred.)

- `npm run spar`: combat repetitions. AI-vs-AI fights run headless and print a report on how combat feels. Settings come from the environment:
  - `SPAR_SEEDS`: number of fights
  - `SPAR_FROM`: the first one's seed (1 if not given), for so many more and not the same ones again
  - `SPAR_LEVELS`: difficulties, e.g. `hard,normal`
  - `SPAR_PLACE`: `open` or `city` (where a round with that seed would start; blows do what they do in a match)
  - `SPAR_FEEL=1`: measure poses (pops, snaps, strikes that touch and ones that don't, bodies inside each other, impact by move)
  - `SPAR_ENDLESS=1`: keep fighting without knockouts
  - `SPAR_TICKS`: length
  - `SPAR_BRICKS=1`: brickwork on (`src/sim/buildings.md`)
  - `SPAR_HEROES`: which two heroes, by name (`kestrel,basalt`; the first two if not given)
  - `SPAR_TWEAK`: numbers to try in place of a hero's own, as JSON (`'{"Vesper":{"runSpeed":8.5}}'`), for balancing without changing them

  Each problem it lists names a seed and tick to replay.
- **Combat must feel fluid, with clear impact.** After changing moves, poses or the animator, run `SPAR_FEEL=1 npm run spar` and fix what it finds:
  - Nothing should teleport or snap round.
  - A body part may move fast, but never leap between frames (what starts from a quite different pose is eased into over three, and so is a strike that's met before it was quite out: `EASED` in `src/anim/animator.ts`; `tests/leaps.test.ts` has what once leapt). Snapping into a hit reaction is the exception: it's the impact. Elbows and knees have a speed limit against the body for this (`steadyLimb` in `skeleton.ts`: the hand or foot stays where it was put while the joint goes round after it, or it was thrown past and back), which is why `Joints` are kept per fighter between frames.
  - A strike's hand or foot should touch what it hits (it does in nine out of ten: what the rest miss by is in the report, with where to look).
  - Every hit should visibly rock whoever it hits, more for bigger hits.
