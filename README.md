# Fight Simulator

A superhero fighting game that runs in the browser: you against the AI, one on one, in a city block you can smash each other through. Every model, animation, effect and sound is generated in code, so there are no asset files.

Built with Three.js (WebGPU, falling back to WebGL 2), Rapier physics, TypeScript and Vite.

## Playing

Pick **Fight** on the title screen, choose a fighter and how good the AI should be, and win two rounds out of three. **Training** puts you in front of a practice dummy instead.

| Keyboard  | Gamepad        |                                                                                                 |
| --------- | -------------- | ----------------------------------------------------------------------------------------------- |
| W A S D   | Stick or D-pad | Move                                                                                            |
| Space     | A              | Jump (hold to leap higher). In the air: hold to glide; push into a building's wall to run up it |
| J / K     | X / Y          | Punch / kick (hold to charge)                                                                   |
| I         | B              | Grab, then J to throw, K for a takedown, or I again to hurl them into a building                |
| I, Space  | B, then A      | Super hurl, when your SUPER bar is full: through everything in the way, to the far wall         |
| I, then J | B, then X      | By a crate, a car or a bystander: pick it up, then throw it                                     |
| L         | RB / RT        | Block (tap just before a hit lands to parry)                                                    |
| Shift     | LB / LT        | Dodge. In the air: stomp                                                                        |
| M         |                | Full move list                                                                                  |
| Esc       | Start          | Pause                                                                                           |

The camera sits behind your fighter's shoulder and looks past them at your opponent, so pushing forward always goes at them. It never lets your fighter out of the picture, and it lifts to look over a car that would hide them. (Options has the older side-on view, which frames both fighters.)

A strike beats a grab, a block beats a strike, and a grab beats a block. Landing a hit lets you act again sooner, so different strikes link into each other; a dodge gets you out of a strike early, and a strike comes straight out of a dodge. Knocked down, press anything to get up at once. A blow that matters (a counter-hit, a broken guard, the third hit of a combo, one of the heaviest blows) slows time for a beat.

Under each health bar is a SUPER bar, which fills as you deal damage and as you take it. Full, it pays for the super hurl: grab, then Space. You swing them round and let go at the far wall of the block, and nothing between stops them: they go through every building, car and crate on the way, each one hurting, and hit the wall hardest of all. In training the bar is always full.

Anyone sent flying into a wall that holds is left dazed: back on their feet, they stand stunned for a moment. The walls round the block always hold.

The fight leaves its mark. The ground craters under stomps, slams and blasts, and a body thrown across it ploughs a furrow. The walls round the block dent and crack where someone is flung into them. Every hit draws blood, more for a harder one, and shows as a wound on whoever took it. Craters and stains stay until the round ends.

The city breaks. Being thrown or kicked into a building at speed puts you through the wall, heavy and charged strikes knock holes in walls, and a big stomp brings them down. A wrecked car burns for a moment and then blows up, and so do the red fuel drums: throw one, or knock someone into one. What comes out of a wall is rubble, not blocks: broken pieces, chips and dust, and the edge of the hole is left cracked and blackened.

The street is full of people. Most of them stop to watch a fight, in a loose ring that moves with it; many have picked a side, and hold up a banner for their fighter. Others lean out of windows to watch, and fall into the street if you smash the wall they're leaning out of. They all get out of the way when the fight comes at them, unless you pick one up: thrown at your opponent, a bystander leaves them dazed.

**Options** (on the title screen and the pause menu) has the camera and the graphics setting. Left on auto, it starts high and steps down if the machine can't keep up. Lower settings draw fewer pixels, then drop shadows and ink outlines. The fight itself is identical on every setting.

## Running it

Node 22.12 or newer is needed.

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5180.

## Building it for a website

```bash
npm run build
```

This writes the whole game to `dist/`: an HTML page and a handful of scripts, about 2 MB to download. It's a static site with relative paths, so the folder can be put on any web host, at any address, as it is. `npm run preview` serves it locally on port 5181 to try it.

The physics engine and the renderer are in files of their own. They make up most of the download and only change when those libraries are updated, so a returning player's browser keeps them.

## What it needs

A current Chrome, Edge, Firefox or Safari with hardware acceleration on. The game says so plainly if the browser can't run it. A fight pauses when its tab is hidden.

## Working on it

```bash
npm run check
```

runs the typecheck, the linter, the unit tests and the browser tests. `npm run test:release` runs the browser tests against the built game instead of the dev server.

`npm run spar` has the AI fight itself many times and reports how the combat feels. `CLAUDE.md` describes the layout of the code, the project's rules and the other tools (the benchmark, the dev panel, the URL options).
