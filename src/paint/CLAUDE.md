# Painting

The fighters' bodies are made in `src/paint/body/`: `src/render/bodies.md`.

`src/paint/`: what paints the game's textures, **in workers, as the page opens** (`paintAhead` in `easel.ts`; `studio.ts` is a worker), and keeps them for the next visit (`store.ts`: in the browser's own database, under the build that painted them; on the dev server nothing's kept). It was three seconds and more on the page's own thread, at every visit.

- So a painter in here has no three.js and nothing of the views (`tests/architecture.test.ts`), paints on what `brushOn` gives it, and gives back `Picture`s, which a view makes textures of (`textureOf` in `src/render/pictures.ts`).
- A view asks for its pictures by name, with how to paint them (`painted("rubble", paintRubble)`). One that isn't there is painted there and then, so with no workers, or with any of them gone wrong, the game only starts later.
- A new painting goes in `catalogue.ts` by the name it's asked for, and in `WANTED` if a look has it from the start: `e2e/loading.spec.ts` fails if the page has painted any of them for itself, and opens the built game twice to see that none is painted again. (`npm run test:release`.) What needs the page's fonts, or whose canvas is read or drawn on again, stays with its view: signs, posters, banners, labels, the street's colours.
- What's only wanted in some fights (an opponent's gear, what's drawn on an earned suit) isn't painted at the start, but asked for as soon as there might be one (`paintSoon`; `Menu.wantedSoon`: the day's opponent's on today's fight, with the block up whoever has the place that's picked and then the rest of them, and whatever the heroes have on), and waited for as that fight's built (`paintedSoon`, `GameView.dress`): a second or so, if nobody asked.
- The physics engine is a file of its own in the built game (`physicsFile` in `vite.config.ts`: its package has it as text inside a script, half a megabyte bigger), fetched along with the scripts (`fetchedAtOnce`), and gets itself ready while the graphics start.
