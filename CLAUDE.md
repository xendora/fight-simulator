# Fight simulator

A browser superhero fighting game, human vs AI. Three.js (WebGPU with a WebGL2 fallback) and Rapier physics, TypeScript, Vite. Every model, animation, effect and sound is generated in code.

## Commands

Node 24 is needed; the default shell Node is too old. Start every command with:

```bash
export PATH="$HOME/.nvm/versions/node/v24.18.0/bin:$PATH"
```

- `npm run dev`: the game (the preview config is named `game`, on port 5180). It opens on the title screen; `/?training` goes straight to training against the practice dummy, with the debug keys (the browser tests use it).
- `npm run check`: typecheck, lint (Biome), unit tests (Vitest) and browser tests (Playwright). It must pass before any commit.
- `npm run format`: Biome formatting (tabs, line width 120)
- `npm run spar`: combat repetitions. AI-vs-AI fights run headless and print a report on how combat feels. Settings come from the environment:
  - `SPAR_SEEDS`: number of fights
  - `SPAR_LEVELS`: difficulties, e.g. `hard,normal`
  - `SPAR_PLACE`: `open` or `city`
  - `SPAR_FEEL=1`: measure poses (pops, snaps, hits that don't touch, bodies inside each other, impact by move)
  - `SPAR_ENDLESS=1`: keep fighting without knockouts
  - `SPAR_TICKS`: length

  Each problem it lists names a seed and tick to replay.

## Layout

- `src/sim/ai/`: the opponents. All of them play through the same input frames a person does.
  - `FighterAI` is the real opponent. It sees the fight late (by difficulty), weighs its options, learns habits and uses walls and cars. Its tuning is data in `src/content/ai.ts`.
  - `TrainingDummy` is the practice dummy.
  - `Hands` presses the buttons for both.
- `spar/`: the sparring runner and its feel measurements (`npm run spar`). It's not part of `npm run check`, but `tests/ai.test.ts` runs a short version.
- `src/sim/`: the game rules. A fixed 60 Hz, deterministic simulation. It never imports rendering, input, audio, UI, `anim/` or three.js; `tests/architecture.test.ts` enforces this.
- `src/content/`: data, such as moves, grabs, power moves, damage units, fighters, the arenas, the city (`city.ts`) and street props (`props.ts`).
- `src/anim/`: purely visual and headless-testable. Covers poses, the animator, the skeleton (`skeleton.ts`), clearance (`clearance.ts`), capes (`cape.ts`) and the limp body of a knockout (`ragdoll.ts`).
- `src/match.ts`: a match's rounds and score (best of three), as a plain state machine. `src/app.ts` runs it and the three modes: `attract` (the AI fights itself behind the title screen), `match` and `training`. A round's clock is a simulation rule (`Rules.timeLimit`).
- `src/render/`, `src/ui/`, `src/audio/`, `src/input/`: three.js drawing, HUD and menus, sound and controls. They react to `SimEvent`s and never change the simulation.
- `src/audio/`: every sound is generated. `synth.ts` holds the recipes, which take any audio context, so they can be rendered offline to check them. `sfx.ts` maps events to sounds, and `music.ts` is the fight's music.

The game is played in the city (`cityArena()`); tests mostly use the plain `testArena()`.

- **Buildings** are destructible chunks (`src/sim/destruction.ts`). Intact chunks are fixed bodies and block fighters. Broken ones are loose debris that doesn't block them.
- **Street props** (`src/sim/props.ts`) block fighters unless snapped, carried or flying.
- **Which colliders block fighters** is decided in `Sim.blocksFighters`, answered from our own records. Never call into Rapier from inside a character-controller query.

## Rules

### Characters never clip through the floor, walls or blocks

No part of a fighter may ever be drawn inside the floor, a wall, a block or a ramp. That includes head, torso, arms, hands, legs and feet, in every pose, move and transition, including lying down, getting up, being thrown, swung or slammed, and landing. It includes their cape, and their limp body after a knockout. This is a standing requirement from the project owner.

How it is kept:

- **One body shape.** Where every joint is comes only from `solveSkeleton` in `src/anim/skeleton.ts`. Both the drawn rig (`HeroRig.applyJoints`) and the clearance checks use it, so what is checked is what is drawn. Don't place body parts any other way.
- **Clearance runs last.** Each frame, `GameView.render` calls `FighterView.keepClear` for every fighter after posing and after `attachTo`. `Clearance` slides hands and feet out of surfaces before the limbs are solved, then moves the whole body clear of anything still overlapping. Never draw a fighter after it, skip it, or move a fighter's root once it has run.
- **Capes and knocked-out bodies go through clearance too.** A cape's points and a ragdoll's joints are pushed out of solids by `Clearance.pushOut` every step, and a ragdoll is drawn through `limpFrame` (`src/anim/ragdoll.ts`), which gives `Clearance.settle` the last word. Anything else added to a fighter must do the same.
- **Clearance knows everything solid:** arena blocks, intact building chunks (rebuilt when any break) and solid props (read fresh each fit, at any rotation). Anything new that is solid to fighters must be added to it too.
- **Author poses that rest on surfaces, not through them.** Keep soles at foot `y` ≥ 0.08. Point lying knees and elbows away from the floor. Kneeling knees and planted hands should touch, not sink. Clearance is the safety net, not the plan.
- **Tests guard it.** `tests/clipping.test.ts` checks every authored pose on both builds. It also runs long fights between two attack-mode dummies in the open, against a boundary wall, in a corner, beside a block, and in the city (smashing a building, by the tall apartments, among cars, crates and a lamp post). It fails if any body part or any point of a cape ends up inside anything. It also knocks a fighter out in each scene and watches the limp body for five seconds. On open ground it also fails if clearance has to move a body far, since that means a pose or move is badly made.
- **New moves must be covered.** When adding a move or pose, make sure the attack-mode dummy (`src/sim/ai/trainingDummy.ts`) uses it so the clipping fights exercise it, or add a scripted case to `tests/clipping.test.ts`. Teach the AI to use it too.
- **In the simulation,** move fighters through the character controller. If a position must be set directly (a tackle landing, a throw release), put it where the fighter's capsule fits.

### Other conventions

- **Determinism.** The simulation must replay exactly from its inputs. Use the seeded `Rng`, never `Math.random`, and keep the order of updates fixed.
- **Moves are data.** Frame data, hitboxes and damage live in `src/content/`. Damage is in units of X (`src/content/damage.ts`); combos pay a bonus, capped per combo.
- **Shared paths.** Moves with a shared path, such as the hip throw (`throwArc`) and the leg smash (`smashPath`), drive the simulation and the animation from the same function. Keep them in step.
- **Verify in the game.** After changing anything visible, check it in the browser, not only in tests.
- **Combat must feel fluid, with clear impact.** After changing moves, poses or the animator, run `SPAR_FEEL=1 npm run spar` and fix what it finds:
  - Nothing should teleport or snap round.
  - A body part may move fast, but never leap between frames. Snapping into a hit reaction is the exception: it's the impact.
  - A strike's hand or foot should touch what it hits.
  - Every hit should visibly rock whoever it hits, more for bigger hits.

  The AI must stay honest: it reacts only to what it saw at least its reaction time ago (`tests/ai.test.ts` checks this).
