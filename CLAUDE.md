# Fight simulator

A browser superhero fighting game, human vs AI. Three.js (WebGPU with a WebGL2 fallback) and Rapier physics, TypeScript, Vite. Every model, animation, effect and sound is generated in code.

## Commands

Node 24 is needed; the default shell Node is too old. Start every command with:

```bash
export PATH="$HOME/.nvm/versions/node/v24.18.0/bin:$PATH"
```

- `npm run dev`: the game (the preview config is named `game`, on port 5180). It opens on the title screen; `/?training` goes straight to training against the practice dummy, with the debug keys (the browser tests use it).
- `npm run check`: typecheck, lint (Biome), unit tests (Vitest) and browser tests (Playwright). It must pass before any commit.
- `npm run build`: the game as a static site in `dist/` (relative paths, so it runs from any folder). `npm run test:release` builds it and runs the browser tests against that build; run it before publishing.
- `npm run format`: Biome formatting (tabs, line width 120)
- `npm run spar`: combat repetitions. AI-vs-AI fights run headless and print a report on how combat feels. Settings come from the environment:
  - `SPAR_SEEDS`: number of fights
  - `SPAR_LEVELS`: difficulties, e.g. `hard,normal`
  - `SPAR_PLACE`: `open` or `city`
  - `SPAR_FEEL=1`: measure poses (pops, snaps, hits that don't touch, bodies inside each other, impact by move)
  - `SPAR_ENDLESS=1`: keep fighting without knockouts
  - `SPAR_TICKS`: length

  Each problem it lists names a seed and tick to replay.
- **The benchmark.** In the browser console, `await __fight.bench()` runs an AI-vs-AI fight on its own clock and prints where each frame's time goes (simulation, posing, clearance, drawing), the draw calls, and the slowest frames. Options: `{ frames, seed, stress: true, gpu: true }`. `stress` wrecks buildings far faster than a fight does; `gpu` waits for the graphics card each frame to time it. The same seed gives the same fight, so runs compare.
- **URL options:** `?training`, `?seed=N`, `?webgl` (force the WebGL 2 backend), `?quality=low|medium|high|auto`.

## Layout

- `src/sim/ai/`: the opponents. All of them play through the same input frames a person does.
  - `FighterAI` is the real opponent. It sees the fight late (by difficulty), weighs its options, learns habits and uses walls and cars. Its tuning is data in `src/content/ai.ts`.
  - `TrainingDummy` is the practice dummy.
  - `Hands` presses the buttons for both.
- `spar/`: the sparring runner and its feel measurements (`npm run spar`). It's not part of `npm run check`, but `tests/ai.test.ts` runs a short version.
- `src/sim/`: the game rules. A fixed 60 Hz, deterministic simulation. It never imports rendering, input, audio, UI, `anim/` or three.js; `tests/architecture.test.ts` enforces this.
- `src/content/`: data, such as moves, how combat flows (`flow.ts`: cancels, stepping in, getting up), grabs, power moves, damage units, fighters, the arenas, the city (`city.ts`) and street props (`props.ts`).
- `src/anim/`: purely visual and headless-testable. Covers poses, the animator, the skeleton (`skeleton.ts`), clearance (`clearance.ts`), capes (`cape.ts`), the limp body of a knockout (`ragdoll.ts`), the ground and its craters (`terrain.ts`) and blood (`blood.ts`).
- `src/main.ts`: the first script to run, kept small. It works the loading screen (whose markup and styles are inline in `index.html`, so it shows before anything has downloaded), checks the browser can run the game, and only then imports `src/game.ts`, which builds everything and wires it together.
- `src/match.ts`: a match's rounds and score (best of three), as a plain state machine. `src/app.ts` runs it and the three modes: `attract` (the AI fights itself behind the title screen), `match` and `training`. A round's clock is a simulation rule (`Rules.timeLimit`).
- `src/render/`, `src/ui/`, `src/audio/`, `src/input/`: three.js drawing, HUD and menus, sound and controls. They react to `SimEvent`s and never change the simulation.
- `src/render/fightCamera.ts`: the camera. In a match or training it is the chase view (`CHASE`): behind player 1's shoulder, looking past them at the opponent, so forward on the stick is toward the opponent (the controls are worked out from `FightCamera.yaw`). It never loses player 1, tilts for an opponent above or below, and lifts to look over a car in the way; buildings in the way are cut open by `CityView`. The title screen's fight, and `settings.camera = "side"`, use the side-on view that frames both.
- `src/render/quality.ts`: the graphics settings (resolution, shadows, outlines) and `AutoQuality`, which picks one from how long frames take. Settings only ever change drawing, never the simulation.
- `src/audio/`: every sound is generated. `synth.ts` holds the recipes, which take any audio context, so they can be rendered offline to check them. `sfx.ts` maps events to sounds, and `music.ts` is the fight's music.

The game is played in the city (`cityArena()`); tests mostly use the plain `testArena()`.

- **Buildings** are destructible chunks (`src/sim/destruction.ts`). Intact chunks are fixed bodies and block fighters. Broken ones are loose debris that doesn't block them. They break when a body or a thrown prop goes into them fast, when a heavy strike lands on them (`SMASH.strikeBreaks`), under a strong stomp, and in a blast. Whatever is left unsupported falls.
- **Street props** (`src/sim/props.ts`) block fighters unless snapped, carried or flying. What each kind is and does is data (`PROP_SPECS`): how it breaks, who can lift it, and whether it blows up. A new kind needs its spec, a place in `cityProps()`, and a model in `src/render/propView.ts`; nothing else switches on the kind.
- **Explosions.** A wrecked car or van, or a broken fuel drum, burns for its fuse and then blows up (`Sim.explosions`): it hurts and throws fighters (a guard facing it takes a share, a dodge takes nothing), throws and damages other props (which can set them off in turn) and blows out walls. All of it is in the simulation, so it replays.
- **The crowd** (`src/sim/crowd.ts`, drawn by `src/render/crowdView.ts`) is part of the simulation. People walk about until a fight is in sight; then the curious ones (`Person.nature`) stop to watch it from a distance of their own (`ring`), so a loose ring forms and moves with the fight. Many are on a side (`fan`) and hold a banner up once they've found a place to stand; each has one of their fighter's slogans (`src/content/slogans.ts`, twenty a hero, painted once onto one sheet). A dozen more watch from windows (mood `peep`), and fall into the street when the chunk they lean out of breaks (`Crowd.fall`). Everyone still runs from a fighter coming at them, and is bowled over by blasts and flying bodies. A fighter can pick one up and throw them. While carried or in the air a bystander is a prop like any other (`Props.summon`, kind `person`), and goes back to the street when they land (`Props.returnPeople`). Thrown at a fighter they stun (`PropSpec.stuns`). They have their own seeded generator and never touch the fight's.
- **The boundary walls** never break, but they hold (`Sim.hitWall`): a body flung into one is hurt by its speed, cracks it (a `wallCrack` event, which heavy strikes make too), and is left dazed (`WALL_HIT`): once up, they stand stunned. A building wall too slow a body didn't break does the same. The dents are only to look at (`src/anim/wallDents.ts`, drawn by `src/render/wallView.ts`): they only ever go into the wall, away from the fighters.
- **The super hurl** (`SUPER_HURL` in `src/content/grabs.ts`): Jump while holding, with the super meter full (`FighterState.super`, filled by damage dealt and taken; `Rules.freeSuper` in training). The thrower swings the one held round and lets go at the furthest boundary wall (`farWall`). In flight (`ActionState.rocket`) nothing stops or hurts them but the flight itself: `Sim.boreThrough` smashes the walls ahead and knocks props out of the way, each costing them, and the wall at the end costs most.
- **Broken buildings are drawn as rubble.** A chunk that has broken loose is still one box in the simulation, but `CityView` draws it as a jagged piece (`brokenShape`), leaves the chunks round a hole cracked and blackened (`scarRound`), and `src/render/debris.ts` throws pooled bits off anything that breaks. All of it is only to look at.
- **Slow motion.** A knockout slows time, and so does a blow that matters (`HIT_SLOWMO` in `src/app.ts`): a counter-hit, a broken guard, every third hit of a combo, one of the heaviest blows. It only scales the game's clock; the simulation's ticks are the same.
- **The ground** breaks, but only to look at (`src/anim/terrain.ts`, drawn by `src/render/terrainView.ts`). Impacts dig craters into a height map (`GameView.dig`: stomps, slams, hard landings, knockdowns, blasts, and furrows under sliding bodies), and they stay for the fight. The simulation's floor stays flat: everything drawn that rests on the ground is set down onto the dug surface (`Terrain.settle`, `highestUnder`), and `Clearance.ground` makes that surface the floor for the no-clipping rule. Anything new that rests on the ground must be set down the same way.
- **Blood and wounds** (`src/anim/blood.ts`, `src/render/bloodView.ts`, `HeroRig.wound`) are visual too: every hit spills drops by its damage, the stains stay for the fight, and the one hit shows a wound where it landed.
- **Which colliders block fighters** is decided in `Sim.blocksFighters`, answered from our own records. Never call into Rapier from inside a character-controller query.

## Rules

### Characters never clip through the floor, walls or blocks

No part of a fighter may ever be drawn inside the floor, a wall, a block or a ramp. That includes head, torso, arms, hands, legs and feet, in every pose, move and transition, including lying down, getting up, being thrown, swung or slammed, and landing. It includes their cape, and their limp body after a knockout. This is a standing requirement from the project owner.

How it is kept:

- **One body shape.** Where every joint is comes only from `solveSkeleton` in `src/anim/skeleton.ts`. Both the drawn rig (`HeroRig.applyJoints`) and the clearance checks use it, so what is checked is what is drawn. Don't place body parts any other way.
- **Clearance runs last.** Each frame, `GameView.render` calls `FighterView.keepClear` for every fighter after posing and after `attachTo`. `Clearance` slides hands and feet out of surfaces before the limbs are solved, then moves the whole body clear of anything still overlapping. Never draw a fighter after it, skip it, or move a fighter's root once it has run.
- **A body that's squeezed is found room.** When easing a body out a little at a time gets nowhere (a wall one side, a crate the other), `Clearance.settle` looks for the nearest place the whole of it fits. And a living body starts each frame from most of where it was moved to the last (`fit` reads `shift` as it comes in), so it eases back once clear instead of snapping. So every fighter needs its own `shift` and its own `joints`, kept from frame to frame: never share them between fighters.
- **The simulation makes room too.** A falling or fallen body knocks light props out from under it (`Sim.knockAside`), slides off standing posts (`Sim.offPosts`), and breaks a post or hydrant it comes down on. A landing only counts with something underfoot (`Sim.underfoot`): the joins in a wall are not ground.
- **Capes and knocked-out bodies go through clearance too.** A cape's points and a ragdoll's joints are pushed out of solids by `Clearance.pushOut` every step, and a ragdoll is drawn through `limpFrame` (`src/anim/ragdoll.ts`), which gives `Clearance.settle` the last word. Anything else added to a fighter must do the same.
- **Clearance knows everything solid:** arena blocks, intact building chunks (rebuilt when any break) and solid props (read fresh each fit, at any rotation). Anything new that is solid to fighters must be added to it too.
- **Author poses that rest on surfaces, not through them.** Keep soles at foot `y` ≥ 0.08. Point lying knees and elbows away from the floor. Kneeling knees and planted hands should touch, not sink. Clearance is the safety net, not the plan.
- **Tests guard it.** `tests/clipping.test.ts` checks every authored pose on both builds. It also runs long fights between two attack-mode dummies in the open, against a boundary wall, in a corner, beside a block, and in the city (smashing a building, by the tall apartments, among cars, crates and a lamp post). It fails if any body part or any point of a cape ends up inside anything. It also knocks a fighter out in each scene and watches the limp body for five seconds. On open ground it also fails if clearance has to move a body far, since that means a pose or move is badly made.
- **New moves must be covered.** When adding a move or pose, make sure the attack-mode dummy (`src/sim/ai/trainingDummy.ts`) uses it so the clipping fights exercise it, or add a scripted case to `tests/clipping.test.ts`. Teach the AI to use it too.
- **In the simulation,** move fighters through the character controller. If a position must be set directly (a tackle landing, a throw release), put it where the fighter's capsule fits.

### No stalls mid-fight

Making a new mesh, material or texture while a fight is on costs a visible hitch (the renderer builds a shader program for it). So nothing is made mid-fight:

- **Effects are pooled.** Bursts, ground marks, damage numbers, comic words, car smoke, flying debris, rubble, wall cracks and banners are built once, hidden when they finish and shown again (`Effects`, `DamageNumbers`, `CarModel`, `Debris`, `CityView`, `WallView`, `CrowdView`). `GameView.warmUp` builds a few of each before the first fight. A new kind of effect must work the same way.
- **Views outlive fights.** `GameView.setSim` keeps the city, the props and the heroes, and puts them back as new for the next fight (`CityView.rebind`, `PropView.rebind`, `FighterView.reset`). Any state a view holds about a fight (a dent, a limp body, a cape's swing, a glow) must be cleared there, or it leaks into the next round. `e2e/game.spec.ts` checks a wrecked city and a knocked-out fighter come back whole.
- **Check with the benchmark** after changing anything drawn: the worst frame should stay within a few milliseconds of the mean.

### Other conventions

- **Determinism.** The simulation must replay exactly from its inputs. Use the seeded `Rng`, never `Math.random`, and keep the order of updates fixed.
- **Moves are data.** Frame data, hitboxes and damage live in `src/content/`. Damage is in units of X (`src/content/damage.ts`); combos pay a bonus, capped per combo.
- **Getting about** is in the same file (`MOBILITY`): holding Jump while falling glides, and pushing into a building's wall in the air runs up it. Both happen in the `free` state (`FighterState.gliding`, `wallRun`), not as actions of their own.
- **Combat flow is data too** (`src/content/flow.ts`). A strike that hits frees its fighter early (for anything but the same strike again), a dodge cuts recovery short, a strike comes out of the end of a dodge, a ground strike started a little out of reach steps in to land, a knocked-down fighter gets up on a press, and hitstun shortens as a combo runs on. `tests/flow.test.ts` pins each rule.
- **Shared paths.** Moves with a shared path, such as the hip throw (`throwArc`) and the leg smash (`smashPath`), drive the simulation and the animation from the same function. Keep them in step.
- **Verify in the game.** After changing anything visible, check it in the browser, not only in tests.
- **Combat must feel fluid, with clear impact.** After changing moves, poses or the animator, run `SPAR_FEEL=1 npm run spar` and fix what it finds:
  - Nothing should teleport or snap round.
  - A body part may move fast, but never leap between frames. Snapping into a hit reaction is the exception: it's the impact. Elbows and knees have a speed limit against the body for this (`steadyLimb` in `skeleton.ts`), which is why `Joints` are kept per fighter between frames.
  - A strike's hand or foot should touch what it hits.
  - Every hit should visibly rock whoever it hits, more for bigger hits.

  The AI must stay honest: it reacts only to what it saw at least its reaction time ago (`tests/ai.test.ts` checks this).
