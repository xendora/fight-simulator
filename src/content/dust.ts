import type { Made } from "./city";

/**
 * What hangs in the air when things break: the colour of each stuff's dust, how it takes the light it's in, and the
 * clouds a building raises as it comes down. Only to look at (see `src/render/dust.ts`; the comic look has its star
 * bursts instead). Distances in metres, times in seconds.
 */
export const DUST = {
	/** What each stuff is, ground to powder, in white light. */
	of: {
		brick: 0x87705b,
		concrete: 0x8c877f,
		plaster: 0xada699,
		glass: 0x84888a,
		wood: 0x83715c,
		metal: 0x6c6862,
		tin: 0x6c6862,
		soft: 0x7f786f,
		canvas: 0x7f786f,
	} satisfies Record<Made, number>,
	/** A building's dust has the plaster of its rooms in it, whatever its walls are built of: this much, from puff to puff. */
	plaster: [0.15, 0.6],
	/**
	 * Dust off the street takes after the stone it came off, with this much of a warm grey powder in it, and rained on
	 * it's this much darker. What someone's speed or power blows up catches the light, so it shows against that stone: it's
	 * this many times as pale, wet or dry (then it's spray).
	 */
	street: { powder: 0x857b6e, share: 0.18, wet: 0.34, raised: 1.9 },
	/**
	 * How a puff of it takes the light, next to flat ground in the same: the sun on its shaded and its lit side; how much
	 * of a low sun it catches from the side, that the ground hardly does; and the sky's light on its underside and its top.
	 */
	lit: { sun: [0.62, 1.38], side: 0.1, sky: [0.5, 1.12] },
	/**
	 * It thins out into the ground over this much of its height, at most, and as it comes up against the camera (both as
	 * shares of a puff's size).
	 */
	soft: { ground: 0.35, camera: [0.45, 1.3] },
	/**
	 * Nothing of it covers either fighter: along the line of sight to one it's thinned to this share of itself, from
	 * this near the middle of them out to where it's all there. What comes off their own feet less than a building's
	 * cloud, which could hide them. Someone's twice as tall as they're wide, and so is the gap (`tall`); and it's there
	 * not only in front of them but a little way `behind`.
	 */
	clear: {
		cloud: { to: 0.22, from: 0.6, out: 1.7 },
		feet: { to: 0.5, from: 0.35, out: 1 },
		tall: 0.5,
		behind: 1.1,
	},
	/** The most puffs that clouds are, at once (on the highest graphics setting; each has a share: `Quality.dust`). */
	most: 140,
} as const;

/** A cloud: how many puffs for each chunk (and the least and most), and what each is. Ranges are from the least to the most. */
export interface Cloud {
	/** So many chunks at least, or there's none. */
	from: number;
	/** How much of all there may be (`DUST.most`) it can take up: what's come down matters most. */
	room: number;
	each: number;
	count: readonly [number, number];
	/** It starts no higher than this over the ground (null: wherever each chunk is). */
	low: number | null;
	/** How big a puff starts, and how big it gets. */
	size: readonly [number, number];
	grown: readonly [number, number];
	/** How fast it sets off away from the building, up, and any way at all; and how quickly that dies down (1/s). */
	out: readonly [number, number];
	up: readonly [number, number];
	any: number;
	drag: number;
	/** How fast it goes on sinking (or, under nought, rising: m/s²). */
	sinks: number;
	thick: readonly [number, number];
	life: readonly [number, number];
}

export const CLOUDS = {
	/** What came down, landing: big, low and slow, rolling out along the ground from all along it, and a long time going. */
	landed: {
		from: 2,
		room: 1,
		each: 1.5,
		count: [5, 40],
		low: 1.1,
		size: [1.2, 2],
		grown: [3, 5],
		out: [0.6, 4.6],
		up: [0.1, 0.7],
		any: 0.9,
		drag: 1.05,
		sinks: -0.03,
		thick: [0.3, 0.46],
		life: [5, 7.5],
	},
	/** What came away, leaving: a curtain of it where the wall was, thinning as it sinks. */
	away: {
		from: 4,
		room: 0.45,
		each: 0.6,
		count: [3, 20],
		low: null,
		size: [0.8, 1.3],
		grown: [1.8, 3],
		out: [0.1, 0.7],
		up: [-0.3, 0.2],
		any: 0.25,
		drag: 0.9,
		sinks: 0.12,
		thick: [0.2, 0.34],
		life: [2.4, 4],
	},
	/** A wall knocked through: a smaller one, thrown out of the hole. */
	broke: {
		from: 4,
		room: 0.6,
		each: 1.1,
		count: [4, 24],
		low: null,
		size: [0.6, 1.1],
		grown: [1.7, 3],
		out: [0.4, 2.8],
		up: [0, 0.8],
		any: 1.2,
		drag: 1.4,
		sinks: 0.02,
		thick: [0.24, 0.38],
		life: [2.6, 4.8],
	},
} as const satisfies Record<string, Cloud>;

export type CloudKind = keyof typeof CLOUDS;
export const CLOUD_KINDS = Object.keys(CLOUDS) as CloudKind[];
