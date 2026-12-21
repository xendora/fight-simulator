# Fight Simulator

A superhero fighting game that runs in the browser: you against the AI, one on one, in a city block you can smash each other through. Every model, animation, effect and sound is generated in code, so there are no asset files.

Built with Three.js (WebGPU, falling back to WebGL 2), Rapier physics, TypeScript and Vite.

## Playing

New to it? **Learn to fight**, first on the title screen until you've been through it, is a guided first fight: twelve short lessons against a practice dummy, one button at a time, from walking and punching to a parry, a throw and the super hurl. Any lesson can be skipped from the pause menu, and it ends with a first fight against the AI on easy.

Pick **Fight** on the title screen, choose a fighter, whom they fight and how good the AI should be, and win two rounds out of three. Each round starts in a different part of the block, with a different building to put them through. **Training** puts you in front of a practice dummy instead, as the hero you last chose.

There are three heroes. **Kestrel** is fast and light: in first, and out again. **Basalt** hits harder, takes more, and can pick up a van. **Vesper**, hooded with a long bone scarf, is the tallest of them, and every blow of hers reaches that little further: hers are Nightfall, an axe kick dropped from as high as she reaches that drives them into the ground, and Long Shadow, a spinning back kick off a run (Shift held, then J and K) that reaches further than anything else in the game. **Cinematic mode** is to watch: the AI plays both fighters, and they show everything they can do.

| Keyboard  | Gamepad        |                                                                                                                      |
| --------- | -------------- | -------------------------------------------------------------------------------------------------------------------- |
| W A S D   | Stick or D-pad | Move                                                                                                                 |
| Space     | A              | Jump (hold to leap higher). In the air: hold to glide; push into a building's wall to run up it                      |
| J / K     | X / Y          | Punch / kick (hold to charge)                                                                                        |
| I         | B              | Grab, then J to throw, K for a takedown, or I again to hurl them into a building                                     |
| I, Space  | B, then A      | Super hurl, when your SUPER bar is full: through everything in the way, to the far wall                              |
| I, then J | B, then X      | By a crate, a bench, a car or a bystander: pick it up (a bystander, by the neck), then throw it (a van takes Basalt) |
| L         | RB / RT        | Block (tap just before a hit lands to parry, even in the middle of being hit)                                        |
| Shift     | LB             | Dodge; with no direction, duck. Held with a direction: sprint. In the air: stomp. Knocked flying: flip or roll out   |
| Tap Shift | LB             | Toward them from out of reach: dash in. J, K or I on the way lands as you get there                                  |
| U         | LT             | Tear through: a dash straight through walls and cars, on the ground or in the air                                    |
| N         | R3             | Thunderclap: a shockwave that hurls everything in front of you. Hold to charge it                                    |
| M         |                | Full move list                                                                                                       |
| Esc       | Start          | Pause                                                                                                                |

The camera sits behind your fighter's back, a little to one shoulder, and looks past them at your opponent, so pushing forward goes at them. It never lets your fighter out of the picture, and it lifts to look over a car that would hide them. Buildings are solid to it and are never cut open or faded: with a wall behind you it swings round to the side where there is room (the controls turn with the picture), and in a corner with no room anywhere it comes in close and looks down. If a building hides your opponent, a marker over their head shows where they are. When your opponent ends up behind you, it waits a beat and then swings round to your back again. In striking range it swings further round to your side, so you see your blows land (forward is still at them), and back as you part. The fight behind the title screen is watched the same way, from behind one of its fighters. (Options has the older side-on view for your own fights, which frames both fighters by cutting open the buildings in the way.)

A strike beats a grab, a block beats a strike, and a grab beats a block. Landing a hit lets you act again sooner, so different strikes link into each other; a dodge gets you out of a strike early, and a strike comes straight out of a dodge.

It pays to mix things up. A strike you keep landing loses its force, a fifth of it for each time it's among your last eight (the number it leaves turns grey); someone you keep hitting recovers sooner and sooner until they've had a moment's breath; and a strike holds someone up in the air only once in a combo. Each hero's own finisher comes on a change of button, at the end of the same string: →J J J K.

Being hit doesn't put you out of the fight for long. Knocked flying, press Shift (or Space) at any point: you turn it over in the air and come out of it upright, free to strike, glide or tear straight back at them. Too low for that, you roll as you land and come up on your feet, skidding if you were hit hard; push away to roll further, or toward them to stay close. Flat on your back, press anything to spring up. Only a throw, a blow that drives you into the ground (an axe kick, say) or a wall that dazes you puts you down for certain.

And blows are traded. A parry (L, just before it lands) turns the strike aside and leaves them open for a moment, longer for a heavier blow: strike into it at once, before they get a guard up. In the middle of being hit you can still do it, once a combo: time L to meet the next blow of the string. Shift with no direction ducks, under punches and high kicks, and a strike comes straight up out of it; a kick to the body, a knee, an overhead or a grab catches you down there. And if you both swing together, the strikes meet and neither lands: whoever carries on best has it.

Nor does distance. From out of reach, tap Shift toward them and the dodge carries on into a dash: straight in at them, at three times a run (over 20 metres a second), in a third of a second from 8 metres off. J or K pressed at any point on the way is thrown in time to land as you get there, and I takes hold of them. Block, jump, or dodge again and you're out of it at once. They can guard it, duck it, step aside so you go past, or throw something for you to run onto, which hits harder; and if you both dash in, the same strike from each of you meets in the middle. There has to be a clear way to them: with a wall or a car between you it's only a dodge.

Shift dodges at once. Keep it held with a direction pushed and you come out of the dodge at a sprint, more than half as fast again. The longer the run, the harder the strike at the end of it: its damage is multiplied by how long you ran, up to double after two seconds, and from a second and a half it knocks them off their feet. Only the first strike off the run carries it (a pounce does too, and so does a flying kick if you jump), and it has to come within a moment of the run ending.

U tears through: a moment gathered, then a dash along the way you push (or the way you face) that goes straight through whatever is in the way. A building's wall gets a hole the size of you, which is the way out of a building you've been knocked into, and the way into one. A car or a van is cut in two along the line you went through it on (across it, along it, corner to corner), and each part is a wreck of its own, as solid as the car was. Posts snap, and crates, bins and benches are sent flying. It works in the air too, level through it at the height you were. Your opponent in its path is knocked down (a guard facing it holds), and what it throws about hurts them if it hits: the pieces of wall for a moment after, and anything it sent flying as if you'd thrown it. It needs a moment's rest before the next.

N is the thunderclap: arms flung wide, then the hands driven together, and a wall of air goes out from them the way you face, spreading as it goes. It is charged by holding N (a tap is a shove; a little under a second is full power, and it goes off by itself there): the longer the hold, the further it reaches (6 to 15 m), the harder it hits, and the more it breaks. Everything in front of it is hurled: your opponent (a guard facing it holds, unless it was all but fully charged, which breaks the guard; a dodge, a jump over it, or a standing wall between you saves them), crates, bins and benches as if you had thrown them, cars shoved and dented, rubble swept off the street, the walls of buildings blown in (a dent from a tap, a hole storeys high from a full one, whose pieces hurt whoever they hit), and anyone in the street in its way is killed. You stand still while you gather it, and any hit stops it.

The tear, the thunderclap and the super hurl each have to rest before the next: 2½ seconds for a tear, 6 for a clap (2½ if you were hit out of it), 10 for a super hurl, from when you let go. Three icons under each health bar show them: dark and sweeping round with the seconds left while one rests, lit when it's ready. The super hurl's also fills with the SUPER bar, and stays locked until that is full.

Light blows don't stop anyone: they flow one into the next. A heavy one knocks the colour out of the two of you as it lands and smears the striker's own colours off the way it went: sideways for a straight blow, up for an uppercut, down for an overhead, further the harder it was. It holds you both on the contact for a moment, and then they're gone. A knockout takes the colour out of the whole street, in red, blue and gold. (Impact flashes in Options turns that off.)

A fight builds as it goes. Its first blows are only blows. As health runs down on either side, each one drives dust out from under your feet, then throws light on the ground in the colour of whoever struck it, then makes the stones jump; by the end a heavy one cracks the paving where you stand. They sound heavier too, and the later rounds of a match start out hotter than the first. So does the music: one of four tracks, each in its own key, whose parts come in one by one as the fight heats up, quieter between rounds but never starting again from the top, and never the same four bars twice in a match. The crowd is heard as well: a murmur that grows as more of them stop to watch, cheers from your fans when you land one, an "ooh" at a heavy blow, a roar at a knockout, and screams from anyone caught up in it. It's only to look at and to hear: no blow does more for it. (The light goes by Impact flashes too, and never flares more than twice a second.)

The heaviest blows and the last move of a string slow time for a beat too. A super hurl slows it twice, as you let go and as they hit the far wall.

Under each health bar is a SUPER bar, which fills as you deal damage and as you take it. Full, it pays for the super hurl: grab, then Space. You swing them round and let go at the far wall of the block, and nothing between stops them: they go through every building, car and crate on the way, each one hurting, and hit the wall hardest of all. In training the bar is always full. When it fills, the game tells you what to press, and tells you again while you're holding someone with it full.

Anyone sent flying into a wall that holds is left dazed: back on their feet, they stand stunned for a moment. The walls round the block always hold.

The fight leaves its mark. The ground craters under stomps, slams and blasts, and a body thrown across it ploughs a furrow. The walls round the block dent and crack where someone is flung into them. Every hit draws blood, more for a harder one, and shows as a wound on whoever took it. Craters and stains stay until the round ends.

The city breaks. Its buildings are brick, concrete, stucco and glass, built of pieces about a metre across. Being thrown or kicked into one at speed puts you through the wall, heavy and charged strikes knock holes in walls, and a big stomp brings them down. A wrecked car burns for a moment and then blows up, and so do the red fuel drums: throw one, or knock someone into one. What comes out of a wall is rubble, not blocks: each piece leaves a lump of broken stone, most of them small and the odd one big, or only dust and grit, and the lump breaks into a few sharp-edged pieces that come apart as they fall. So a heap of it never hides you for long. The edge of the hole is left cracked and blackened.

The shops have their names over the door (the diner, the corner shop, the bank, the hotel, the bookshop), lit at night, and they break with the wall. The cars come in five kinds, saloons, hatchbacks, estates, taxis and vans, and dent where they're hit.

The street is full of people. Most of them stop to watch a fight, in a loose ring that moves with it; many have picked a side, and hold up a banner for their fighter. Others lean out of windows to watch. They all get out of the way when the fight comes at them, but the fight kills whoever it catches: anyone inside the blast of a stomp or an explosion, hit by a strike, by something thrown or by falling masonry, run into at a sprint, in the line of a super hurl, or leaning out of a window when its wall is smashed. A bystander isn't lifted like a crate: you seize them by the neck and hold them up at arm's length in one hand, kicking. Thrown, they die too (at your opponent, a bystander leaves them dazed). Anyone off their feet goes limp: head, arms and legs trail and flop as they're flung, and they lie however they land. The dead lie where they fell, in their blood, until the round ends. Only someone bumped at a run, or picked up and set down again, gets up.

**Cinematic mode** is a match between the two AIs, made to be watched. Every blow does a fifth of its usual damage and nobody can be knocked out in the first thirty seconds, so a round runs a minute or two. Each fighter works down a list of everything it can do and ticks a thing off only when it has actually done it: every string played to its end (the air ones too), every way of finishing a grab, the super hurl, a charged blow, a stomp, a pounce, throwing what's lying about, a strike off a sprint, a run up a wall and a glide down, tearing through on the ground and in the air, ducking, parrying, and flipping or rolling out of being knocked flying. The list carries over from round to round, and a round that could decide the match can't end in a knockout while either of them still has something left on theirs (its clock still runs). The camera is behind one of them for a round, then the other.

**Coming back.** Every fight is scored: points for every blow, more for the ones that matter (a counter-hit, a parry, a broken guard, a long combo, a body put through a building, the super hurl), all times a style rank that climbs from Scrapper to Catastrophe as you vary what you do, and drops when you repeat yourself, get hit or stand about. Between rounds a card shows what the round came to, and the result says which records you beat.

- **Today's fight** is one round, the same for everyone on a day: the day picks your hero, your opponent and a twist (a full super meter, a short clock, heavier blows). Your first try is kept, and your best, with a line to copy and send. A calendar shows the days you've fought; one missed day doesn't break a run.
- **The ladder** is seven named opponents, each fighting their own way: one reckless, one who throws everything in the street, one who hides behind a guard, a grappler, one who never stands still, a heavy hitter, and at the top a rival who keeps a file on you from every fight and leans on what's in it. Each has a signature they go for every round, come what may (Tinder off a run, Magpie whatever's lying about, Bulwark a guard, Clamp a grab, Comet through a wall or out of the sky, Rampart a blow held to full weight or a thunderclap, Nightjar under what you throw), and a corner of the city where their fight starts. One round each and the last best of three; lose and the run is over.
- **Survival** is one fight after another for as long as you last: the seven in turn, and round again, each harder than the last. Every one of them calls up their shades, shadows that rise behind them and run at you and land blows of their own, and holds back while the shades are at you. Your health carries over, with half of it given back after each wave.
- **Challenges** are twenty goals for any round against the AI, each with a bronze, silver and gold mark (through five buildings in one round, a knockout inside 18 seconds, a round won without a bystander hurt). **Combo trials** ask for each string of the move list, whole, on the practice dummy.
- **Suits**, new colours for each hero, are earned by medals, trials, days played, a win on hard, the ladder, mastery and survival. **Records** shows everything kept.
- **Save the knockout**: a match that ends in a knockout can be kept as a clip of it, from the result. The round is played again and its last ten seconds filmed as the movies are, with its sound, the slow motion and all: an MP4 to share where the browser can share one, or saved to your downloads.
- **Mastery** and **feats** go on long after the medals stop. Every point you score with a hero takes them up their mastery levels, each further off than the last, with a title every five levels (Rookie, Brawler, Bruiser, Wrecker, Headliner, Legend, Myth) and a suit at fifteen. Feats count a whole career, in four tiers each: fights won, knockouts, buildings, super hurls, parries, perfect rounds, strings landed whole, days played, ladders cleared, waves lasted and shades put down.

It's all kept in the browser (local storage); Records can copy it out as a code to load into another.

The city is fought in more than one light: an afternoon under broken cloud, a bright day, sundown, night (street lamps lit, windows lit, light pooling on the street) and rain (the street running with water), by day or by night. Each opponent on the ladder has theirs; plain matches change from one to the next, unless you choose one in Options.

**Options** (on the title screen and the pause menu) has the camera, the city light, the impact flashes, the graphics setting, and how loud the sound and the music are, each on its own. **Controls** has the move list for every hero, and **Change keys**: any action can have any key (one another action had swaps over), except Esc, which pauses, and M, which shows the move list. Every key the game names is the one you set. Left on auto, it starts high and steps down if the machine can't keep up. Lower settings draw fewer pixels, then drop shadows and ink outlines. The fight itself is identical on every setting.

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

On GitHub, `.github/workflows/pages.yml` builds it and publishes it to GitHub Pages on every push to `main` (or by hand, from the Actions tab). Pages has to be switched on once, with GitHub Actions as its source, in the repository's settings.

### Usage statistics (Google Analytics 4)

The published game can count how it's played: how many people play, how many games are started, how long is spent in each mode, and how the fights end. It sends nothing until it's built with a GA4 measurement ID, so running it from source, the tests and a fork are all silent.

To switch it on:

1. In Google Analytics, create a GA4 property with a web data stream for the site's address, and copy its measurement ID (`G-…`).
2. In the repository's settings, under Secrets and variables, Actions, Variables, add `GA_MEASUREMENT_ID` with that ID. The Pages workflow passes it to the build as `VITE_GA_ID` (to build by hand: `VITE_GA_ID=G-… npm run build`). It's live from the next publish.
3. In Analytics, under Admin, Custom definitions, register the parameters to report on. Event-scoped dimensions: `mode`, `hero`, `opponent`, `difficulty`, `result`, `scene`. Custom metrics: `seconds` (unit: seconds), `won`, `stage`, `rounds_won`, `rounds_lost`, `score`. They fill in from when they're registered, not before.

Three events are sent:

| Event        | When                                                                                  | With                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `game_start` | Something to play begins: a match, a ladder rung, a survival wave, training, a movie… | `mode`, and for a fight of the player's own `hero`, `opponent`, `difficulty`, `stage` (the rung or wave)               |
| `game_end`   | One of the player's own matches is over                                               | the same, and `result` (`win`, `loss`, `draw`), `won` (1 or 0), `rounds_won`, `rounds_lost`, `score`, `seconds` played |
| `play_time`  | Every minute of play in a mode, when the mode changes, and when the page is left      | `mode`, `seconds` since the last one                                                                                   |

`mode` is one of `title` (the title screen and its menus), `match`, `daily`, `ladder`, `survival`, `training`, `trial`, `lesson`, `cinematic` or `movie`. Time counts only while the page is in view and the game isn't paused or showing a result.

Where to read each figure:

- **Active players**: Analytics' own active users (Realtime for right now). For people who actually played, count users with a `game_start`.
- **Games being played**: the event count of `game_start`, by `mode` (leave out `training`, `trial`, `lesson`, `cinematic` and `movie` for fights against the AI only). Realtime shows the last half hour.
- **Hours in training, and in each mode**: the sum of `seconds` on `play_time`, by `mode`, divided by 3,600.
- **Win ratio**: on `game_end`, the sum of `won` over the event count (or the count with `result` = `win` over all), broken down by `mode`, `hero`, `opponent` and `difficulty` in an exploration.

Nothing identifies a player: no name, no keys pressed, nothing kept for advertising (consent for it is set to denied). A browser that asks not to be tracked (Global Privacy Control, Do Not Track) starts with it off, and anyone can turn it off, or on, with **Usage statistics** in Options. Depending on where your players are, the law may ask for their consent before Analytics sets its cookie: that's for whoever publishes it to settle.

The physics engine and the renderer are in files of their own. They make up most of the download and only change when those libraries are updated, so a returning player's browser keeps them.

## What it needs

A current Chrome, Edge, Firefox or Safari with hardware acceleration on. The game says so plainly if the browser can't run it. A fight pauses when its tab is hidden.

## Working on it

```bash
npm run check
```

runs the typecheck, the linter, the unit tests and the browser tests. `npm run test:release` runs the browser tests against the built game instead of the dev server.

`npm run spar` has the AI fight itself many times and reports how the combat feels. `CLAUDE.md` describes the layout of the code, the project's rules and the other tools (the benchmark, the dev panel, the URL options).
