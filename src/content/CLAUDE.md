# The game's data

`src/content/`: data, such as moves, how combat flows (`flow.ts`: cancels, stepping in, getting up), grabs, power moves, damage units, fighters, how each of them carries themselves (`motion.ts`), the arenas, the city (`city.ts`) and street props (`props.ts`).

Nothing in here does anything: whoever reads it does. Its notes are with them:

- `moves.ts`, `flow.ts`, `grabs.ts`, `damage.ts`: `src/sim/fighting.md`. `power.ts`, `powerIcons.ts`: `src/sim/powers.md`.
- `fighters.ts`, `ladder.ts`: `src/content/heroes.md`. `motion.ts`: `src/anim/CLAUDE.md`. `gear.ts`, `suits.ts`: `src/render/bodies.md`. `outlines.ts`, `sight.ts`: `src/ui/CLAUDE.md`.
- `ai.ts`: `src/sim/ai/CLAUDE.md`.
- `props.ts`, `swings.ts`, `getaway.ts`: `src/sim/props.md`. `blast.ts`: `src/sim/street.md`. `plates.ts`: `src/render/cars.md`.
- `city.ts`, `rooms.ts`, `stairs.ts`, `outside.ts`: `src/sim/buildings.md`. `signs.ts`, `dust.ts`: `src/render/walls.md`. `streetMarks.ts`, `stains.ts`: `src/anim/ground.md`.
- `crowd.ts`, `slogans.ts`, `paper.ts`: `src/sim/crowd.md`. `answer.ts`, `police.ts`, `helicopter.ts`: `src/answer.md`.
- `lights.ts`, `looks.ts`: `src/render/light.md`. `heat.ts`: `src/render/blows.md`. (`arena.ts` is the plain arenas the tests use.)
- `choosing.ts`, `shows.ts`, `wreck.ts`: `src/app.md`. `scenes.ts`, `stage.ts`, `plain.ts`, `pit.ts`, `shades.ts`, `clip.ts`: `src/movie/CLAUDE.md`. `replays.ts`: `src/replay/CLAUDE.md`.
- `block.ts`, `challenges.ts`, `coach.ts`, `goals.ts`, `lessons.ts`, `levels.ts`, `mastery.ts`, `score.ts`, `situations.ts`, `survival.ts`, `terms.ts`, `turns.ts`, `twists.ts`: `src/progress/CLAUDE.md`.
- `rumble.ts`, `touch.ts`: `src/input/CLAUDE.md`.

A list that a kept fight names things from (heroes, opponents, suits, places, lights) is only ever added to at its end (`src/replay/CLAUDE.md`).
