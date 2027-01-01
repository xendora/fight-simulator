# The simulation

`src/sim/`: the game rules. A fixed 60 Hz, deterministic simulation. It never imports rendering, input, audio, UI, `anim/` or three.js; `tests/architecture.test.ts` enforces this.

`sim.ts` is what everybody else sees of it: `Sim`, which is `Works` with only what's on its `Open` list showing. `Works` (`works.ts`) has all of its state, and a tick of it from start to finish (`step`). The rules themselves are functions that are handed it (`missiles(sim, ctx)`), by what they're about, in `rules/`. So whatever is new is theirs alone unless it's put on that list (`tests/architecture.test.ts` sees that nobody else asks for `Works`). The order things are done in, in `step` and in each of the rules, is one of the rules: change it, and every fight comes out another.

**Its files, and where their notes are** (read those before you change one):

- `sim.ts`, `works.ts`, `events.ts`, `input.ts`, `loop.ts`, `physics.ts`, `rng.ts`, `time.ts`, `vec.ts`; `rules/moving.ts` (how a fighter gets about, and what blocks them), `rules/apart.ts` (the two of them kept out of each other), `rules/laid.ts` (and off the dead, in a movie that has any), `rules/lines.ts` (what's in the way along a line): this page.
- `combat.ts`, `fighter.ts`, `grab.ts`, `burst.ts`, `guard.ts`, `openings.ts`, `pounce.ts`, `refused.ts`, `stomp.ts`; `rules/strikes.ts` (what a blow does to whatever else it reaches): `src/sim/fighting.md`.
- `tear.ts`, `ownPower.ts`, `clap.ts`, `wave.ts`, `fault.ts`, `lash.ts`; `rules/waves.ts` (a clap's wave and a fault line on their way): `src/sim/powers.md`.
- `props.ts`, `lifting.ts`, `swing.ts`, `catching.ts`, `shield.ts`, `getaway.ts`; `rules/carrying.ts`, `rules/swinging.ts`, `rules/thrown.ts`, `rules/room.ts` (what gives way under and on top of a body): `src/sim/props.md`.
- `fires.ts`, `jets.ts`; `rules/blasts.ts` (what goes off, and burns), `rules/bodies.ts` (somebody flung into things, hurled or tearing through them): `src/sim/street.md`.
- `destruction.ts`, `masonry.ts`; `rules/falling.ts` (bits of building coming down, and whoever's under them): `src/sim/buildings.md`.
- `crowd.ts`; `rules/street.ts` (what the fight does to the people in the street, and the shades): `src/sim/crowd.md`.
- `shades.ts`, `shadeBlows.ts`: `src/progress/CLAUDE.md` (survival) and `src/movie/CLAUDE.md`.
- `wreck.ts`: `src/app.md`.

## What holds in all of it

- **Determinism.** The simulation must replay exactly from its inputs. Use the seeded `Rng`, never `Math.random`, and keep the order of updates fixed. **And in every browser**: engines each have their own idea of what a sine, a power or a root of three numbers' squares is, in the last bit, and a fight fought in Chrome was another within a second in Safari. So in `src/sim` and `src/content` those come from `src/maths.ts` (`sin`, `atan2`, `hypot`, `pow`, …), which has nothing in it but adding, multiplying and `Math.sqrt`, the same everywhere; `Math.sin` and the rest are for drawing and sound. `tests/architecture.test.ts` looks for them, and `npm run engines` has both engines play the same fights. Nor may a minus zero get in with what's pressed (`makeInput`): it's lost when it's written down, and an angle worked out from it is half a turn out.
- **In the simulation,** move fighters through the character controller. (On flat ground, touching nothing else, they're kept at a hair's breadth over it instead: `collide` in `src/sim/rules/moving.ts`. The controller hopped a dashing fighter up to 14 cm off it, which cut short one dash in five in the open.) If a position must be set directly (a tackle landing, a throw release), put it where the fighter's capsule fits, and say so (`CombatContext.placed`): the physics keeps a copy of its own of where they are, and that tick's move was worked out from there, which put people thrown from under a flight of stairs into it. A throw lets go of someone as high as it has them only if there's room over them for it, for the whole of them (`Sim.headroom`, `lift` in `src/sim/grab.ts`): a leg smash in the wreck of the newsstand let its victim go 1.4 m up, through the roof, and they were stuck in it. And a tackle shoves whoever it lands on only as far as there's room (`freeWay`).
- **The physics is moved on by `stepWorld`** (`src/sim/physics.ts`), never by Rapier's own `World.step`: that goes over every body there is afterwards, looking for soft ones, which we've none of, and it was a third of the whole simulation's time. Everything else it does is the same, and a fight comes out the same to the last bit (`tests/loose.test.ts`).
- **The ground goes on outside the boundary walls** (`BEYOND` in `src/sim/works.ts`), as far as there are streets to be seen. Nobody gets there, but rubble and props sent over the walls do, and with nothing under them they fell for good, and the physics had them to work out all the while.
- **Which colliders block fighters** is decided in `blocksFighters` (`src/sim/rules/moving.ts`), answered from our own records. Never call into Rapier from inside a character-controller query.
- **Looking along a line** (`Sim.solidAlong`, `buildingAlong`: the AI's eyes, and what a dash asks) is done along two lines a hand's breadth apart. Chunks have a hair's breadth between them, and one line at just the height of the join between two rows went through the walls of three buildings.

The game is played in the city (`cityArena()`); tests mostly use the plain `testArena()`.
