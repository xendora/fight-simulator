# Fight Simulator

A superhero fighting game that runs in the browser: you against the AI, one on one, in a city block you can smash each other through. Every model, animation, effect and sound is generated in code, so there are no asset files.

Built with Three.js (WebGPU, falling back to WebGL 2), Rapier physics, TypeScript and Vite.

## Playing

New to it? **Learn to fight**, first on the title screen until you've been through it, is a guided first fight: fourteen short lessons against a practice dummy, one button at a time, from walking and punching to a parry, a throw and the super hurl. Any lesson can be skipped from the pause menu, and it ends with a first fight against the AI on easy.

Pick **Fight** on the title screen, choose a fighter, whom they fight and how good the AI should be, and win two rounds out of three. Each round starts in a different part of the block, with a different building to put them through. **Training** puts you in front of a practice dummy instead, as the hero you last chose.

There are three heroes. **Kestrel** is fast and light: in first, and out again. **Basalt** hits harder, takes more, and can pick up a van. **Vesper**, hooded with a long bone scarf, is the tallest of them, and every blow of hers reaches that little further: hers are Nightfall, an axe kick dropped from as high as she reaches that drives them into the ground, and Long Shadow, a spinning back kick off a run (Shift held, then J and K) that reaches further than anything else in the game. **Cinematic mode** is to watch: the AI plays both fighters, and they show everything they can do.

| Keyboard  | Gamepad        |                                                                                                                    |
| --------- | -------------- | ------------------------------------------------------------------------------------------------------------------ |
| W A S D   | Stick or D-pad | Move                                                                                                               |
| Space     | A              | Jump (hold to leap higher). In the air: hold to glide; push into a building's wall to run up it                    |
| J / K     | X / Y          | Punch / kick (hold to charge)                                                                                      |
| I         | B              | Grab, then J to throw, K for a takedown, or I again to hurl them into a building                                   |
| I, Space  | B, then A      | Super hurl, for the whole of your SUPER bar: through everything in the way, to the far wall                        |
| L + I     | RB + B         | While you're being hit: break out of it, for a third of your SUPER bar                                             |
| I, then J | B, then X      | By a crate, a bench, a car or a bystander: pick it up (a van takes Basalt), then swing it at them                  |
| I, then K | B, then Y      | ...or throw it (a bystander, held by the neck, is only ever thrown)                                                |
| K by one  | Y by one       | By a crate, a bin, a bench or a fuel drum, with them out of reach: kick it at them                                 |
| L         | RB / RT        | Block (tap just before a hit lands to parry, even in the middle of being hit, or to catch what's thrown at you)    |
| Shift     | LB             | Dodge; with no direction, duck. Held with a direction: sprint. In the air: stomp. Knocked flying: flip or roll out |
| Tap Shift | Tap LB         | Toward them from out of reach: dash in. J, K or I on the way lands as you get there                                |
| U         | LT             | Tear through: a dash straight through walls and cars, on the ground or in the air                                  |
| N         | R3 or L3       | Thunderclap: a shockwave that hurls everything in front of you. Hold to charge it                                  |
| M         | View (Back)    | Full move list                                                                                                     |
| Esc       | Start          | Pause                                                                                                              |

(R3 and L3 are the sticks, pressed in.) Whichever of the two you touched last is the one the game talks about: with a gamepad in your hands, everything on screen shows its buttons, with the letters or the shapes your make has on them. It shakes as blows land, too.

In your first few fights the six main keys are along the foot of the picture, each until you've used it. Under each health bar are the super meter and what it pays for, with the seconds left while one rests; press for one too soon and you're told why nothing came out. What you pull off is called out on your side of the screen, and what your opponent does on theirs. With under a third of your health left, your bar goes to red and back.

The camera sits behind your fighter's back, a little to one shoulder, and looks past them at your opponent, so pushing forward goes at them. It never lets your fighter out of the picture, and it lifts to look over a car that would hide them. Buildings are solid to it and are never cut open or faded: with a wall behind you it comes in closer, and where that won't do it goes round to the side where there is room; in a corner with no room anywhere it comes in close and looks down. (The controls turn with the picture, but not under a direction you're holding: run at your opponent along a wall and you keep running at them.) If a building or a car hides your opponent, a marker over their head shows where they are; if they're out of the picture, an arrow at its edge points to them. When your opponent ends up behind you, it waits a beat and then swings round to your back again. In striking range it swings further round to your side, so you see your blows land (forward is still at them), and back as you part. A super hurl it watches all the way to the wall: down the hole they've gone through when it's yours, and from close behind you when it's theirs. The fight behind the title screen is watched the same way, from behind one of its fighters. (Options has the older side-on view for your own fights, which frames both fighters by cutting open the buildings in the way.)

A block beats a strike. A grab beats a block, and a slower strike close up. A jab beats a grab. Landing a hit lets you act again sooner, so different strikes link into each other; a dodge gets you out of a strike early, and a strike comes straight out of a dodge.

It pays to mix things up. A strike you keep landing loses its force, a fifth of it for each time it's among your last eight (the number it leaves turns grey); someone you keep hitting recovers sooner and sooner until they've had a moment's breath; and a strike holds someone up in the air only once in a combo. Each hero's own finisher comes on a change of button, at the end of the same string: →J J J K.

Being hit doesn't put you out of the fight for long. Knocked flying, press Shift (or Space) at any point: you turn it over in the air and come out of it upright, free to strike, glide or tear straight back at them. Too low for that, you roll as you land and come up on your feet, skidding if you were hit hard; push away to roll further, or toward them to stay close. Flat on your back, press anything to spring up. Only a throw, a blow that drives you into the ground (an axe kick, say) or a wall that dazes you puts you down for certain.

And blows are traded. A parry (L, just before it lands, and held) turns the strike aside and leaves them open for a moment, longer for a heavier blow: strike into it at once, before they get a guard up. In the middle of being hit you can still do it, once a combo: time L to meet the next blow of the string. Behind a guard you get one try at each blow. Shift with no direction ducks, under punches and high kicks, and a strike comes straight up out of it; a kick to the body, a knee, an overhead or a grab catches you down there. And if you both swing together, the strikes meet and neither lands: whoever carries on best has it.

Nor does distance. From out of reach, tap Shift toward them and the dodge carries on into a dash: straight in at them, at three times a run (over 20 metres a second), in a third of a second from 8 metres off. J or K pressed at any point on the way is thrown in time to land as you get there, and I takes hold of them. Block, jump, or dodge again and you're out of it at once. They can guard it, duck it, step aside so you go past, or throw something for you to run onto, which hits harder; and if you both dash in, the same strike from each of you meets in the middle. There has to be a clear way to them: with a wall or a car between you it's only a dodge.

Shift dodges at once. Keep it held with a direction pushed and you come out of the dodge at a sprint, more than half as fast again. The longer the run, the harder the strike at the end of it: its damage is multiplied by how long you ran, up to double after two seconds, and from a second and a half it knocks them off their feet. Only the first strike off the run carries it (a pounce does too, and so does a flying kick if you jump), and it has to come within a moment of the run ending.

U tears through: a moment gathered, then a dash along the way you push (or the way you face) that goes straight through whatever is in the way. A building's wall gets a hole the size of you, which is the way out of a building you've been knocked into, and the way into one. A car or a van is cut in two along the line you went through it on (across it, along it, corner to corner), and each part is a wreck of its own, as solid as the car was. Posts snap, and crates, bins and benches are sent flying. It works in the air too, level through it at the height you were. Your opponent in its path is knocked down (a guard facing it holds), and what it throws about hurts them if it hits: the pieces of wall for a moment after, and anything it sent flying as if you'd thrown it. It needs a moment's rest before the next.

N is the thunderclap: arms flung wide, then the hands driven together, and a wall of air goes out from them the way you face, spreading as it goes. It is charged by holding N (a tap is a shove; a little under a second is full power, and it goes off by itself there): the longer the hold, the further it reaches (6 to 15 m), the harder it hits, and the more it breaks. Everything in front of it is hurled: your opponent (a guard facing it holds, unless it was all but fully charged, which breaks the guard; a dodge, a jump over it, or a standing wall between you saves them), crates, bins and benches as if you had thrown them, cars shoved and dented, rubble swept off the street, the walls of buildings blown in (a dent from a tap, a hole storeys high from a full one, whose pieces hurt whoever they hit), and anyone in the street in its way is killed. You stand still while you gather it, and any hit stops it.

The tear, the thunderclap and the super hurl each have to rest before the next: 2½ seconds for a tear, 6 for a clap (2½ if you were hit out of it), 10 for a super hurl, from when you let go. Icons under each health bar show them: dark and sweeping round with the seconds left while one rests, lit when it's ready. The super hurl's also fills with the SUPER bar, and stays locked until that is full. A tear or a clap that's still resting can be had at once for a third of the bar: its icon is edged in gold while you have that much. You can hear them too, with your eyes on your opponent: each has a note of its own as it comes back, and so do the clock's last ten seconds, being dazed, a parry that caught nothing, and your own heart when there's little left of you.

Light blows don't stop anyone: they flow one into the next. A heavy one knocks the colour out of the two of you as it lands and smears the striker's own colours off the way it went: sideways for a straight blow, up for an uppercut, down for an overhead, further the harder it was. It holds you both on the contact for a moment, and then they're gone. A knockout takes the colour out of the whole street, in red, blue and gold. (Impact flashes in Options turns that off.)

A fight builds as it goes. Its first blows are only blows. As health runs down on either side, each one drives dust out from under your feet, then throws light on the ground in the colour of whoever struck it, then makes the stones jump; by the end a heavy one cracks the paving where you stand. They sound heavier too, and the later rounds of a match start out hotter than the first. So does the music: one of four tracks, each in its own key and with a tune of its own, which comes back all through a match and is never played quite as it just was, its parts coming in one by one as the fight heats up. A knockout stops it dead; then, after a moment of nothing at all, it says how the round went. The title and training have a calm version. The heroes have voices too, each their own: a grunt as they throw a big one, pain as one lands on them, a cry as the last one does. The crowd is heard as well: a murmur that grows as more of them stop to watch, cheers from your fans when you land one, an "ooh" at a heavy blow, a roar at a knockout, and screams from anyone caught up in it. Rain is heard, and dulled when you're under a roof; a wrecked car roars louder and louder till it goes up, which is your warning to get clear; a broken hydrant hisses for as long as it sprays. Blows ring off the fronts across the street, and boom in a room; what goes on behind a wall is muffled, till somebody goes through it. Feet are heard on what's under them: cobbles, flagstones, floorboards, carpet, tiles, a car's roof, broken ground, a wet street. It's only to look at and to hear: no blow does more for it. (The light goes by Impact flashes too, and never flares more than twice a second.)

The heaviest blows and the last move of a string slow time for a beat too. A super hurl slows it twice, as you let go and as they hit the far wall.

Under each health bar is a SUPER bar, in three parts, which fills as you deal damage and as you take it. What to do with it is up to you. One part breaks you out of being hit: press L and I together in the middle of a combo, and the two of you are thrown apart (then it rests for four seconds, and it's no help once a wall has dazed you or they've got hold of you). One part buys a tear or a thunderclap that's still resting. All three are the super hurl: grab, then Space. You swing them round and let go at the far wall of the block, and nothing between stops them: they go through every building, car and crate on the way, each one hurting, and hit the wall hardest of all. In training the bar is always full. When it fills, the game tells you what to press, and tells you again while you're holding someone with it full.

Anyone sent flying into a wall that holds comes back off it, once a combo, if you're close enough to go on hitting them: so mind where you're standing as you send them there. If you're not, they're left dazed: back on their feet, they stand stunned for a moment. The walls round the block always hold.

The street is full of things to hit them with. Pick one up with I, and J swings it: a crate or a bin is broken over them and leaves them reeling, a bench or a lamp post (once it's been snapped off) is swept round, and a barrier, a car or a van is brought down on them. K throws it, and it hits whatever else is in the way: a car sets off a petrol pump, and a fuel drum blows up on the first thing it meets. Or don't pick it up at all: with something light at your feet and them out of reach, K kicks it at them. What you'd pick up from where you stand has its key over it. Light things are quicker to lift, to walk with and to throw than heavy ones, and any of them that hits leaves time to dash in after it and carry on. They can guard any of it, duck what's swept round (or a crate thrown at their head), step out of the way, and parry what's swung right out of your hands; and so can you. Better, press L just as something thrown gets to you: a crate, a bench or a bystander you catch, ready to throw back, and a car you knock aside. A hit makes you drop what you're holding. They can be thrown at things, too: a hip throw (I, then J) with a car, a lamp post or a shop window behind you sends them into it, which hurts them on top of the landing.

The fight leaves its mark. The ground craters under stomps, slams and blasts, and a body thrown across it ploughs a furrow. The walls round the block dent and crack where someone is flung into them. Every hit draws blood, more for a harder one, and shows as a wound on whoever took it. Craters and stains stay until the round ends.

The city breaks. Its buildings are brick, concrete, stucco and glass, built of pieces about a metre across. Being thrown or kicked into one at speed puts you through the wall, heavy and charged strikes knock holes in walls, and a big stomp brings them down. What stands on posts (the warehouse's floors, the canopy over the petrol pumps) can be brought down on purpose: the first heavy blow cracks a post, and the second breaks it, with all it was holding up. A wrecked car burns for a moment and then blows up, and so do the red fuel drums: throw one, or knock someone into one. What it leaves goes on burning for a while: it burns whoever stands in it, you as much as them, and sets off the next car along if that's near enough. What comes out of a wall is rubble, not blocks: each piece leaves a lump of broken stone, most of them small and the odd one big, or only dust and grit, and the lump breaks into a few sharp-edged pieces that come apart as they fall. So a heap of it never hides you for long. The edge of the hole is left cracked and blackened.

The shops have their names over the door (the diner, the corner shop, the bank, the hotel, the bookshop), lit at night, and they break with the wall. The cars come in five kinds, saloons, hatchbacks, estates, taxis and vans, and dent where they're hit.

The street is full of people. Most of them stop to watch a fight, in a loose ring that moves with it; many have picked a side, and hold up a banner for their fighter. Others lean out of windows to watch. They all get out of the way when the fight comes at them, but the fight kills whoever it catches: anyone inside the blast of a stomp or an explosion, hit by a strike, by something thrown or by falling masonry, run into at a sprint, in the line of a super hurl, or leaning out of a window when its wall is smashed. A bystander isn't lifted like a crate: you seize them by the neck and hold them up at arm's length in one hand, kicking. Thrown, they die too (at your opponent, a bystander leaves them dazed). Anyone off their feet goes limp: head, arms and legs trail and flop as they're flung, and they lie however they land. The dead lie where they fell, in their blood, until the round ends. Only someone bumped at a run, or picked up and set down again, gets up.

**Cinematic mode** is a match between the two AIs, made to be watched. Every blow does a fifth of its usual damage and nobody can be knocked out in the first thirty seconds, so a round runs a minute or two. Each fighter works down a list of everything it can do and ticks a thing off only when it has actually done it: every string played to its end (the air ones too), every way of finishing a grab, the super hurl, a charged blow, a stomp, a pounce, throwing what's lying about, swinging it and kicking it, a strike off a sprint, a run up a wall and a glide down, tearing through on the ground and in the air, ducking, parrying, and flipping or rolling out of being knocked flying. The list carries over from round to round, and a round that could decide the match can't end in a knockout while either of them still has something left on theirs (its clock still runs). The camera is behind one of them for a round, then the other.

**Coming back.** Every fight is scored: points for every blow, more for the ones that matter (a counter-hit, a parry, a broken guard, a long combo, a body put through a building, the super hurl), all times a style rank that climbs from Scrapper to Catastrophe as you vary what you do, and drops when you repeat yourself, get hit or stand about. Between rounds a card shows what the round came to (press anything to get on to the next one), and the result says which records you beat. Lose a round and the card also says what cost you the most in it, and what to do about it: "Caught after your own kick 4 times. Push away and press Shift as it ends." Lose the match and the result gives the two costliest, with **Practise it**: one short drill against the dummy for the first of them, then back to the fight.

- **Today's fight** is one round, the same for everyone on a day: the day picks your hero, your opponent and a twist (a full super meter, a short clock, heavier blows). Your first try is kept, and your best, with a line to copy and send. Starting it again, or leaving it, counts as a loss. A calendar shows the days you've fought; one missed day doesn't break a run.
- **The ladder** is seven named opponents, each fighting their own way: one reckless, one who throws everything in the street, one who hides behind a guard, a grappler, one who never stands still, a heavy hitter, and at the top a rival who keeps a file on you from every fight and leans on what's in it. Each has a signature they go for every round, come what may (Tinder off a run, Magpie whatever's lying about, Bulwark a guard, Clamp a grab, Comet through a wall or out of the sky, Rampart a blow held to full weight or a thunderclap, Nightjar under what you throw), and a corner of the city where their fight starts. One round each and the last best of three; lose, or leave, and the run is over.
- **Survival** is one fight after another for as long as you last: the seven in turn, and round again, each harder than the last. Every one of them calls up their shades, shadows that rise behind them and run at you and land blows of their own, and holds back while the shades are at you. Your health carries over, with half a bar given back after each wave. You can give a run up at any time and keep what it scored.
- **Challenges** are twenty goals for any round against the AI, each with a bronze, silver and gold mark (through five buildings in one round, a knockout inside 18 seconds, a round won without a bystander hurt). **Combo trials** ask for each string of the move list, whole, on the practice dummy.
- **Suits**, new colours for each hero, are earned by medals, trials, days played, a win on hard, the ladder, mastery and survival. **Records** shows everything kept.
- **Save the knockout**: a match that ends in a knockout can be kept as a clip of it, from the result. The round is played again and its last ten seconds filmed as the movies are, with its sound, the music that was playing, the slow motion and all: an MP4 to share where the browser can share one, or saved to your downloads.
- **Mastery** and **feats** go on long after the medals stop. Every point you score with a hero takes them up their mastery levels, each further off than the last, with a title every five levels (Rookie, Brawler, Bruiser, Wrecker, Headliner, Legend, Myth) and a suit at fifteen. Feats count a whole career, in four tiers each: fights won, knockouts, buildings, super hurls, parries, perfect rounds, strings landed whole, days played, ladders cleared, waves lasted and shades put down.

It's all kept in the browser (local storage); Records can copy it out as a code to load into another.

The city is fought in more than one light: an afternoon under broken cloud, a bright day, sundown, night (street lamps lit, windows lit, light pooling on the street) and rain (the street running with water), by day or by night. Each opponent on the ladder has theirs; plain matches change from one to the next, unless you choose one in Options.

**Options** (on the title screen and the pause menu) has the camera, the city light, the impact flashes, the graphics setting, how loud the sound and the music are, each on its own, and, once you've used one, whether a gamepad shakes. **Controls** has the move list for every hero, and **Change keys**: any action can have any key (one another action had swaps over), except Esc, which pauses, and M, which shows the move list while the fight waits. With a gamepad in hand it's **Change buttons**, and the same goes for those (Start and View are kept). Every key and button the game names is the one you set. The graphics setting, left on auto, steps down in the first few seconds if the machine can't keep up, and remembers where it ended for the next visit. Lower settings draw fewer pixels, then plainer shadows and no ink outlines. The fight itself is identical on every setting.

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

The physics engine and the renderer are in files of their own. They make up most of the download and only change when those libraries are updated, so a returning player's browser keeps them.

## What it needs

A current Chrome, Edge, Firefox or Safari with hardware acceleration on. The game says so plainly if the browser can't run it. A fight pauses when its tab is hidden.

## Working on it

```bash
npm run check
```

runs the typecheck, the linter, the unit tests and the browser tests. `npm run test:release` runs the browser tests against the built game instead of the dev server.

`npm run spar` has the AI fight itself many times and reports how the combat feels. `CLAUDE.md` describes the layout of the code, the project's rules and the other tools (the benchmark, the dev panel, the URL options).
