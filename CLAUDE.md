# Fight simulator

A browser superhero fighting game, human vs AI. Three.js (WebGPU with a WebGL2 fallback) and Rapier physics, TypeScript, Vite. Every model, animation, effect and sound is generated in code.

This page is what holds everywhere. Each part of the game has notes of its own, beside its code (the list is at the foot of this page): **before you change something, read its notes, all of them.** Most of what's in them was once got wrong, and measured.

## Commands

Node 22.12 or newer is needed (`.nvmrc` has the one it's tested with). On the project owner's computer the default shell Node is too old, so start every command there with:

```bash
export PATH="$HOME/.nvm/versions/node/v24.18.0/bin:$PATH"
```

- `npm run dev`: the game (the preview config is named `game`, on port 5180). It opens on the title screen; `/?training` goes straight to training against the practice dummy, with the debug keys (the browser tests use it; `?debug` shows the readout and their reminder), `/?cinematic` to cinematic mode, and `/?movie` (or `/?movie=<scene id>`) to a movie.
- `npm run check`: typecheck, lint (Biome), unit tests (Vitest) and browser tests (Playwright). It must pass before any commit. A test's time limit is there to stop one that hangs, never to judge how fast the computer is: a minute each, and `WHOLE_ROUNDS` (`tests/support/limits.ts`) for one that plays whole rounds. The longest are split into files, which run side by side. Every browser test takes its `test` from `e2e/support.ts`, never from Playwright: with that, an error in any of its pages, whenever it comes, fails it (`faults`). One that breaks something on purpose says what's meant to be heard (`test.use({ meant: /…/ })`).
- `npm run build`: the game as a static site in `dist/` (relative paths, so it runs from any folder). `npm run test:release` builds it and runs the browser tests against that build; run it before publishing. It's published to GitHub Pages by `.github/workflows/pages.yml`, on every push to `main`: pushing there publishes the game, once the types, the lint, the unit tests and the browser tests against the built game have all passed (in parts, side by side). Every pull request is checked the same way, and publishes nothing.
- `npm run test:browsers` and `npm run engines`: the game in the other browsers players have, and that a fight comes out the same in all of them (`e2e/CLAUDE.md`). Not part of `npm run check`.
- `npm run format`: Biome formatting (tabs, line width 120)
- `npm run spar`: fights between two of the AI with nothing drawn, and a report on how combat feels (`spar/CLAUDE.md`).
- In the browser console, `await __fight.bench()` times a fight frame by frame (`src/render/CLAUDE.md`), and `await __fight.film("dust-and-thunder")` makes a film of a movie (`src/movie/CLAUDE.md`).
- **URL options:** `?training`, `?cinematic`, `?movie[=id]`, `?seed=N`, `?webgl` (force the WebGL 2 backend), `?quality=low|medium|high|auto`, `?look=gritty|comic`, `?light=day|evening|night|rain|nightRain` (the city in another light), `?bricks=1|0` (brickwork), `?debug` (in training, the frame-time readout and a reminder of the debug keys; otherwise only the dev panel's Stats shows them).

## What always holds

- **No part of a fighter is ever drawn inside the floor, a wall or anything else solid**, cape and limp body and all: a standing requirement from the project owner (`src/anim/CLAUDE.md`).
- **Buildings are solid to the camera**, never cut open, faded or hidden for it, and it never loses the player: another one (`src/render/camera.md`, with the one exception there is).
- **Nothing is drawn over a blow, nor written over a knockout, and nothing strobes**: a picture that does is a danger to some people. Whatever flashes goes by "Impact flashes" (`src/render/blows.md`).
- **Nothing is made while a fight is on**: no mesh, material, texture or shader (`src/render/CLAUDE.md`).
- **A fight replays exactly from its inputs, in every browser**: the seeded `Rng`, sums from `src/maths.ts`, and everything in a fixed order. The simulation knows nothing of drawing, sound, menus or keys. They react to its events (`SimEvent`), and never change it (`src/sim/CLAUDE.md`).
- **The heroes are even, and no one button wins.** Measure both again after changing how a hero or the AI fights (`src/content/heroes.md`, `src/sim/ai/CLAUDE.md`).
- **A key or a button is named by `keyFor` and the rest of them**, never written into a text by hand (`src/input/CLAUDE.md`).
- **Whatever breaks, hurts or kills says whose doing it was** (`src/progress/CLAUDE.md`).
- **Verify in the game.** After changing anything visible, check it in the browser, not only in tests.
- **These notes are kept in step.** A change that makes a line of them wrong mends the line with it. What's new to say goes in the notes of what it's about, not on this page (`tests/handbook.test.ts`).

## The notes

A folder's `CLAUDE.md` is for whatever is in it, and says which of the others go for which of its files.

- `src/app.md`: how the game is run. The start, a match's rounds and the street they leave, choosing a fighter, cinematic mode.
- `src/answer.md`: the sirens, press, police, medic and helicopter that a long fight brings.
- `src/sim/CLAUDE.md`: the simulation, and which file has which rule. `src/sim/fighting.md`: strikes, dashes, guards, parries, grabs, getting up. `src/sim/powers.md`: the big moves and the super meter. `src/sim/props.md`: what's lifted, thrown, swung and driven. `src/sim/street.md`: blasts, fires, hydrants, the walls round the block. `src/sim/buildings.md`: rooms, stairs, how they come down, brickwork. `src/sim/crowd.md`: the people in the street.
- `src/sim/ai/CLAUDE.md`: the opponents and the practice dummy.
- `src/content/CLAUDE.md`: which data is whose. `src/content/heroes.md`: the heroes, what each has of their own, the named opponents.
- `src/anim/CLAUDE.md`: poses, what keeps a body out of a wall, how a blow lands on one, feet, capes. `src/anim/ground.md`: the street and the floors, whole and broken.
- `src/render/CLAUDE.md`: drawing without a stall. `src/render/light.md`: the two looks, the lights, the city beyond. `src/render/camera.md`. `src/render/bodies.md`: bodies, hands, faces, suits, gear. `src/render/blows.md`: what a blow looks like. `src/render/walls.md`: walls, signs, rubble, dust. `src/render/cars.md`.
- `src/ui/CLAUDE.md`: menus, accessibility, the HUD, two players. `src/input/CLAUDE.md`: keys, gamepads, touch.
- `src/audio/CLAUDE.md`: sound and music. `src/movie/CLAUDE.md`: movies, films and clips. `src/paint/CLAUDE.md`: textures.
- `src/progress/CLAUDE.md`: scores, levels, lessons, the ladder, survival, the block. `src/replay/CLAUDE.md`: fights kept and sent.
- `e2e/CLAUDE.md`: browser tests. `spar/CLAUDE.md`: sparring, and what combat must feel like.
