/**
 * What something blowing up looks like, as data (see `Grit.blast` in src/render/effects.ts and `BlowLight`): the
 * light it throws on the street, its fireball, and the smoke that goes on standing there. All of it is for a blast as
 * wide as a car's (`radius`); a drum's is smaller and a petrol pump's half as big again. Only to look at: what a
 * blast does to anyone is in `src/content/props.ts`. Metres and seconds.
 */
export const BLAST_LOOK = {
	radius: 5.5,
	/**
	 * It lights whatever is near it, walls, road and the two of them, in the one light that blows throw (`BLOW_LIGHT`),
	 * and takes its turn with them, so that however many things go up together the street never flickers. How bright,
	 * how many times as far as it hurts it reaches, how near it's at its brightest (a share of how far it hurts: a wall
	 * right by it isn't to be burnt white), and how high over what blew up it is and how far out toward the camera.
	 */
	light: {
		color: 0xff9440,
		bright: 52,
		reach: 2,
		core: 0.42,
		up: 1.3,
		out: 1.2,
		/** How fast it dies down (1/s), to what share of itself while the fireball burns, and for how long that is. */
		fade: 3.4,
		embers: 0.34,
		keeps: 0.75,
		/** Less of it under a roof, and with a building between it and the camera. */
		indoors: 0.5,
		hidden: 0.4,
		/** Too soon after another flare it doesn't flash: it comes up to this share of itself, no faster than this (1/s). */
		swells: { to: 0.6, by: 2.4 },
		/** A blow lights the ground again only once this has died down so far. */
		held: 0.16,
	},
	/** The fireball: what's thrown out of it all round, and what rolls up after it, cooling from pale to a dark red. */
	fire: {
		burst: { count: 18, speed: [5, 12], drag: 4.4, size: [1.1, 3.6], life: [0.55, 0.95] },
		roll: { count: 12, up: [2.6, 4.8], drag: 1.5, size: [1.4, 3.9], life: [1, 1.6] },
		embers: { count: 34, speed: [5, 15] },
		/** The heart of it, round that, where it's cooling, and burnt out (linear light, over 1 to glow). */
		colours: {
			white: [3.4, 2.1, 0.8],
			orange: [1.7, 0.45, 0.055],
			red: [0.62, 0.055, 0.009],
			soot: [0.03, 0.024, 0.02],
		},
		/** It hides this much of what's behind it, or by day it would hardly be there. */
		covers: 0.9,
		/** Along the line of sight to either of the two it's thinned to this share, from so near them out to where it's all there (see `DUST.clear`). */
		clear: { to: 0.25, from: 0.6, out: 1.5 },
	},
	/** The smoke: some at once, out of the fireball, and then a column of it, so many puffs a second for so long. */
	smoke: {
		first: { count: 12, speed: [1, 3.8], size: [1.6, 4.8], life: [2.8, 4.6], thick: [1.1, 1.5] },
		column: { rate: 7.5, lasts: 5.6, up: [2.3, 3.2], size: [1.5, 5], life: [3.6, 5], thick: [1.2, 1.7] },
		/**
		 * What it's like up close: near black (linear light), some puffs of it so many times as pale as others; how fine
		 * its billows are, how far they stand out, how far they eat into its edges, and how fast they roll up through it;
		 * and the sun on their shaded and their lit sides, next to flat ground.
		 */
		billows: {
			colour: [0.034, 0.034, 0.037],
			pale: [0.8, 2.2],
			fine: 0.62,
			lumps: 5,
			eaten: 1.9,
			drifts: 0.5,
			lit: [0.12, 1.9],
		},
		/** A wreck (or something about to go up) smokes as it burns: so many a second from each, from no more than so many at once. */
		wreck: { rate: 5, most: 4, up: [1.7, 2.5], size: [0.9, 3], life: [2.8, 4], thick: [1, 1.5] },
		/** And one that's burnt out, or a battered car, gives off a wisp: one for so many of a car's own puffs (see `CarModel.update`). */
		wisp: { share: 0.32, up: [0.8, 1.5], size: [0.5, 2], life: [2, 3.2], thick: [0.7, 1.05] },
		/** The most puffs of it all at once (on the highest graphics setting; each has a share: `Quality.dust`). */
		most: 150,
		/** The wind it leans with (the rain's), as a share of that. */
		leans: 0.55,
	},
	/** How far the camera's pushed in by one far off and one right there, and how far off those are. */
	push: { by: [0.35, 0.9], from: [22, 7] },
} as const;
