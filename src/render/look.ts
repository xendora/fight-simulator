import * as THREE from "three/webgpu";
import type { CityLight } from "../content/lights";
import type { LookName } from "../content/looks";

export type { LookName };

/**
 * How the game looks, as data. There are two: the comic-book look the game
 * was built with (toon shading, ink outlines, comic words), and a gritty
 * one (a hard-lit city of physically based surfaces, warm light and cool shadows). Views
 * read the look; nothing else asks which one it is by name.
 *
 * The look is chosen once, before anything is built (`useLook`), and kept
 * for the life of the page: changing it in the options reloads the page,
 * so no view ever has to swap its materials, and no shader is ever built
 * mid-fight for it.
 */

export interface Look {
	name: LookName;
	/** Toon-shaded with a stepped ramp, or physically based. */
	shading: "toon" | "pbr";
	/** Ink outlines round heroes, cars and props (the graphics setting can still turn them off). */
	outlines: boolean;
	/** The sky: overhead, at the horizon, and below it (the ground the sky's light bounces off). */
	sky: { zenith: number; horizon: number; ground: number; haze: number };
	/** Distance fog, in the horizon's colour. */
	fog: { near: number; far: number };
	/** Haze that sits low in the streets (0: none). */
	heightFog: { density: number; height: number };
	/** Tone mapping: none (colours as authored) or filmic, and the exposure. */
	toneMapping: "none" | "aces" | "agx";
	exposure: number;
	/** The light from the whole sky, and the sun. */
	fill: { sky: number; ground: number; intensity: number };
	sun: { color: number; intensity: number; from: [number, number, number] };
	/** Image-based light from the generated sky: how strong (0: none). */
	environment: number;
	/**
	 * The light only the fighters are in (see `fighterLight`): along their edges, in this colour and this strong (0:
	 * none), narrower the higher its `power`; how much of it is on the side the light comes from (0 to 1); how much of
	 * it's in their own colour (0 to 1); and how much of that they give back in the shade.
	 */
	rim: { color: number; strength: number; power: number; side: number; own: number; lift: number };
	/** Late in a fight, a blow lights the ground under it (see `BlowLight`). */
	blowLight: boolean;
	/** Colour grading after the scene is drawn (null: none, the scene goes straight to the screen). */
	grade: {
		/** Per-channel slope, offset and power (ASC CDL), and saturation. */
		slope: [number, number, number];
		offset: [number, number, number];
		power: [number, number, number];
		saturation: number;
		/** The tint mixed into the shadows, and how much. */
		shadowTint: number;
		shadowTintAmount: number;
		vignette: number;
		grain: number;
		bloom: { strength: number; radius: number; threshold: number };
	} | null;
	/** How far colours authored for the comic look are pulled toward grey (0: not at all), and darkened. */
	mute: number;
	darken: number;
	/** Comic overlays. */
	overlays: {
		/** Words ("POW!") on a jagged star out of big moments. */
		words: boolean;
		/** Speed lines across the screen on the biggest blows. */
		impactFrame: boolean;
		/** Stars circling a stunned fighter's head. */
		stunStars: boolean;
		/** Damage numbers: comic (fat, stroked), plain (small and quiet), or none. */
		numbers: "comic" | "plain" | "off";
		/** Impact bursts: comic star bursts, or sparks and dust. */
		bursts: "comic" | "sparks";
		/** How white a body flashes in the freeze after a clean hit (0..1), and the colour of the flash. */
		bodyFlash: number;
		bodyFlashColor: number;
		/** How much the edges of the screen darken for a moment on the heaviest blows (0: not at all). */
		hitDarken: number;
	};
	/** Blood: unlit flat colour, or lit and wet. */
	blood: { lit: boolean; drop: number; stain: number; roughness: number };
	/** The HUD's style (a class on the page). */
	hud: "comic" | "plain";
}

export const LOOKS: Record<LookName, Look> = {
	comic: {
		name: "comic",
		shading: "toon",
		outlines: true,
		sky: { zenith: 0xa9c6e8, horizon: 0xa9c6e8, ground: 0x6b5a48, haze: 0xa9c6e8 },
		fog: { near: 60, far: 160 },
		heightFog: { density: 0, height: 0 },
		toneMapping: "none",
		exposure: 1,
		fill: { sky: 0xdfeeff, ground: 0x6b5a48, intensity: 1.4 },
		sun: { color: 0xfff3e0, intensity: 2.4, from: [18, 30, 12] },
		environment: 0,
		rim: { color: 0xffffff, strength: 0, power: 3, side: 0, own: 0, lift: 0 },
		blowLight: false,
		grade: null,
		mute: 0,
		darken: 0,
		overlays: {
			words: true,
			impactFrame: true,
			stunStars: true,
			numbers: "comic",
			bursts: "comic",
			bodyFlash: 0.9,
			bodyFlashColor: 0xffffff,
			hitDarken: 0,
		},
		blood: { lit: false, drop: 0x9a1014, stain: 0x7a0c10, roughness: 1 },
		hud: "comic",
	},
	gritty: {
		name: "gritty",
		shading: "pbr",
		outlines: false,
		// Late in the day under broken cloud: a slate-blue sky, warm low sun, and a little haze in the streets.
		// (Cool in the shadows, warm in the light, and the colours kept: gritty by contrast and texture, not by washing them out.)
		sky: { zenith: 0x34465e, horizon: 0x9aa3ab, ground: 0x2a2622, haze: 0x8a929a },
		fog: { near: 34, far: 160 },
		// (About a fifth haze at street level 30 m off; none above the rooftops.)
		heightFog: { density: 0.0028, height: 5 },
		toneMapping: "aces",
		// (Bright enough that what stands in shadow still reads: the shadows stay deep, not black.)
		exposure: 1.3,
		// (The shaded side lifted, chosen from mock-ups on 2026-12-18: a third of the picture was near black, now
		// about a seventh; the sunlit side hardly changes, and the shadows keep their depth.)
		fill: { sky: 0x9fb0c8, ground: 0x3a322a, intensity: 1.45 },
		// Low and hard, warm: long shadows across the street.
		sun: { color: 0xffe2bd, intensity: 3.5, from: [24, 17, 6] },
		// (Strong enough for wet ground, glass and paint to show the sky; and it lifts the shade with the fill.)
		environment: 1.4,
		// (Chosen by the project owner from before-and-after pictures of all six lights, 2026-12-24. Of their suits' colour,
		// 40 to 45% is left along their edges, in any light, where it was 20 to 30.)
		rim: { color: 0xd8e4ff, strength: 0.9, power: 3.5, side: 0.5, own: 0.8, lift: 0.06 },
		blowLight: true,
		grade: {
			// A little warmth in the light, a deeper curve for contrast.
			slope: [1.04, 1.0, 0.97],
			offset: [-0.004, -0.002, 0.002],
			power: [1.07, 1.06, 1.04],
			saturation: 1.06,
			shadowTint: 0x22324a,
			shadowTintAmount: 0.14,
			vignette: 0.36,
			grain: 0.055,
			bloom: { strength: 0.26, radius: 0.4, threshold: 0.82 },
		},
		mute: 0.16,
		darken: 0.08,
		overlays: {
			words: false,
			impactFrame: false,
			stunStars: false,
			numbers: "plain",
			bursts: "sparks",
			// (A warm sting across the body, not a white-out.)
			bodyFlash: 0.05,
			bodyFlashColor: 0xff8a5a,
			hitDarken: 0.32,
		},
		blood: { lit: true, drop: 0x4a0508, stain: 0x360306, roughness: 0.22 },
		hud: "plain",
	},
};

/**
 * The light a place is seen in: the parts of a look that a movie can have
 * another way (the rest of it, what things are made of and how the picture
 * is graded, stays the look's own).
 */
export type Light = Pick<Look, "sky" | "fog" | "fill" | "sun"> & {
	environment: number;
	/** How much of the sun's glow shows in the sky (left out: all of it). */
	glow?: number;
	/** How strong the light along a fighter's edge is, and how much of their own colour they give back in the shade (left out: the look's own). */
	edge?: number;
	lift?: number;
	/** How much a body flashes at a clean hit, as a share of the look's own (left out: all of it; in the dark it shows more). */
	sting?: number;
	/** The picture's exposure, as a share of the look's own (left out: as it is). */
	exposure?: number;
	/** The street lamps and the windows lit: 0 as by day, 1 all of them, as at night (left out: 0). */
	lamps?: number;
	/** How bright the windows of the city beyond the walls are, lit, as a share of their own (left out: all of it): the eye's to go to the fight. */
	farWindows?: number;
	/** How much more of the light the road's setts give back than they're painted (left out: none). */
	setts?: number;
	/** How wet the street is: 0 dry but for its puddles, 1 rained on (left out: 0). */
	wet?: number;
	/** How hard it's raining (left out: not at all). */
	rain?: number;
	/** How thick the haze is that the sun and the lamps show in, as a share of its own (left out: all of it; see `HAZE`). */
	haze?: number;
};
/** A place's light: the plain's dusk and the pit's floodlights (a movie's each), or one of the city's (see content/lights.ts). */
export type LightName = "dusk" | "floodlit" | CityLight;

/** A light's name from a string (a URL option), or null if it isn't one. */
export function lightName(s: string | null | undefined): LightName | null {
	return s && Object.hasOwn(LIGHTS, s) ? (s as LightName) : null;
}

/** The night's sky and lamps, wet or dry. */
const night = (wet: boolean): Record<LookName, Light> => ({
	gritty: {
		// No moon to speak of over a city: a sky just off black, lighter at the horizon with the city's own glow,
		// and what light there is from the lamps, the windows and that glow.
		sky: wet
			? { zenith: 0x080a10, horizon: 0x2a2a30, ground: 0x0e0d0c, haze: 0x34302e }
			: { zenith: 0x05070e, horizon: 0x1e2434, ground: 0x0c0b0a, haze: 0x2c2c38 },
		fog: wet ? { near: 16, far: 110 } : { near: 30, far: 150 },
		fill: { sky: 0x7280a4, ground: 0x2e2218, intensity: wet ? 1.5 : 1.2 },
		sun: { color: 0xaabcff, intensity: wet ? 0.5 : 1.1, from: [-14, 26, 10] },
		environment: wet ? 1.0 : 0.8,
		glow: 0.2,
		edge: 1.4,
		lift: 0.18,
		sting: 0.5,
		exposure: wet ? 1.75 : 1.6,
		lamps: 1,
		farWindows: 0.55,
		haze: wet ? 1.5 : 1.1,
		wet: wet ? 1 : 0,
		rain: wet ? 1 : 0,
	},
	comic: {
		sky: { zenith: 0x0c1020, horizon: 0x2a3048, ground: 0x2a2620, haze: 0x2a3048 },
		fog: { near: 50, far: 150 },
		fill: { sky: 0x8090c0, ground: 0x2a2620, intensity: 1.1 },
		sun: { color: 0xb8c8ff, intensity: 1.2, from: [-14, 26, 10] },
		environment: 0,
		glow: 0,
		lamps: 1,
		wet: wet ? 1 : 0,
		rain: wet ? 1 : 0,
	},
});

/**
 * Dusk on the plain, the sun just gone: a dark violet-grey sky over a band of dull haze, brown ground, and what
 * light there is coming low and soft from one side, so the two of them stand out by their colours.
 */
export const LIGHTS: Record<LightName, Record<LookName, Light>> = {
	/** Clear and high, a little haze: the city as plain as it ever is, short shadows under everyone. */
	day: {
		gritty: {
			sky: { zenith: 0x285896, horizon: 0xa8bed2, ground: 0x3e3830, haze: 0x9cb0c2 },
			fog: { near: 55, far: 240 },
			// (The shade cool, and no more than that: any bluer, and paving looks like blue tiles in it.)
			fill: { sky: 0xb4c0d2, ground: 0x4e4234, intensity: 1.0 },
			sun: { color: 0xfff0d6, intensity: 4.4, from: [10, 30, 14] },
			environment: 1.15,
			glow: 0.55,
			edge: 0.8,
			lift: 0.1,
			exposure: 0.88,
			setts: 0.8,
			haze: 0.7,
		},
		comic: {
			sky: { zenith: 0x8ab8f0, horizon: 0xc4dcf4, ground: 0x6b5a48, haze: 0xc4dcf4 },
			fog: { near: 70, far: 180 },
			fill: { sky: 0xeaf4ff, ground: 0x6b5a48, intensity: 1.5 },
			sun: { color: 0xffffff, intensity: 2.6, from: [10, 30, 14] },
			environment: 0,
		},
	},
	/** The sun going down at the end of the street: everything lit gold from one side, long shadows, lamps coming on. */
	evening: {
		gritty: {
			// (Warm only where the sun reaches: the shadows stay blue, so it isn't all one colour.)
			sky: { zenith: 0x22305e, horizon: 0xd49a74, ground: 0x2a2420, haze: 0xb88a72 },
			fog: { near: 40, far: 190 },
			fill: { sky: 0x6c80b8, ground: 0x3a2c24, intensity: 1.35 },
			sun: { color: 0xffb46e, intensity: 3.6, from: [30, 6, 8] },
			environment: 1.0,
			glow: 0.9,
			edge: 1.4,
			lift: 0.18,
			sting: 0.8,
			exposure: 1.12,
			lamps: 0.55,
			farWindows: 0.7,
			haze: 0.85,
		},
		comic: {
			sky: { zenith: 0x4a4a80, horizon: 0xf0a070, ground: 0x6b5048, haze: 0xf0a070 },
			fog: { near: 60, far: 170 },
			fill: { sky: 0xc0a8d8, ground: 0x6b5048, intensity: 1.3 },
			sun: { color: 0xffb070, intensity: 2.4, from: [30, 6, 8] },
			environment: 0,
			lamps: 0.55,
		},
	},
	night: night(false),
	/** Grey and close, the light coming from everywhere at once, the street running with water. */
	rain: {
		gritty: {
			sky: { zenith: 0x48505a, horizon: 0x7c848a, ground: 0x26241f, haze: 0x727a80 },
			fog: { near: 16, far: 115 },
			fill: { sky: 0xa8b4c0, ground: 0x3a3630, intensity: 1.55 },
			sun: { color: 0xd6dee6, intensity: 0.9, from: [6, 30, 10] },
			environment: 1.45,
			glow: 0.12,
			edge: 1,
			lift: 0.16,
			sting: 0.8,
			exposure: 1.05,
			haze: 1.4,
			lamps: 0.3,
			wet: 1,
			rain: 1,
		},
		comic: {
			sky: { zenith: 0x6a7480, horizon: 0x98a2aa, ground: 0x4a4640, haze: 0x98a2aa },
			fog: { near: 30, far: 130 },
			fill: { sky: 0xc8d2dc, ground: 0x4a4640, intensity: 1.6 },
			sun: { color: 0xe0e8f0, intensity: 1.2, from: [6, 30, 10] },
			environment: 0,
			lamps: 0.3,
			wet: 1,
			rain: 1,
		},
	},
	nightRain: night(true),
	dusk: {
		gritty: {
			sky: { zenith: 0x1b1922, horizon: 0x51484b, ground: 0x3a302b, haze: 0x5f5553 },
			fog: { near: 60, far: 260 },
			fill: { sky: 0xa49db4, ground: 0x7a6658, intensity: 2.6 },
			sun: { color: 0xffe0c6, intensity: 1.9, from: [14, 20, 22] },
			environment: 2.2,
			glow: 0,
			edge: 0.22,
			lift: 0,
			haze: 0.6,
		},
		comic: {
			sky: { zenith: 0x24212b, horizon: 0x4c4448, ground: 0x6b5548, haze: 0x5a5052 },
			fog: { near: 70, far: 260 },
			fill: { sky: 0xb9b0c8, ground: 0x6b5548, intensity: 1.5 },
			sun: { color: 0xffe0c4, intensity: 2.0, from: [14, 20, 22] },
			environment: 0,
			glow: 0,
		},
	},
	/**
	 * The pit at night, from the towers at its corners: hard white light from high on one side and a black sky, the
	 * people round it lost in the haze, so that there's nothing to look at but the two of them.
	 */
	floodlit: {
		gritty: {
			sky: { zenith: 0x04050a, horizon: 0x12151d, ground: 0x1c1815, haze: 0x181b24 },
			fog: { near: 24, far: 62 },
			fill: { sky: 0x8c9bbd, ground: 0x4a3a2c, intensity: 1.5 },
			sun: { color: 0xfff0da, intensity: 4.6, from: [8, 26, 7] },
			environment: 1.2,
			glow: 0,
			edge: 1.2,
			lift: 0.14,
			sting: 0.6,
			exposure: 1.15,
			haze: 0.35,
		},
		comic: {
			sky: { zenith: 0x090b14, horizon: 0x181c28, ground: 0x3a2f26, haze: 0x1c2030 },
			fog: { near: 26, far: 70 },
			fill: { sky: 0x93a2cc, ground: 0x4a3c30, intensity: 1.4 },
			sun: { color: 0xfff2dc, intensity: 2.6, from: [8, 26, 7] },
			environment: 0,
			glow: 0,
		},
	},
};

let active: Look = LOOKS.gritty;

/** The look in use. */
export function look(): Look {
	return active;
}

/** Choose the look. Call before anything is built (game.ts does, from the options or `?look=`). */
export function useLook(name: LookName): void {
	active = LOOKS[name];
}

/** The light to see a place in: the look's own, or one by name. */
export function lightNamed(name: LightName | null): Light {
	return name ? LIGHTS[name][active.name] : active;
}

const grey = new THREE.Color();
const c = new THREE.Color();

/**
 * A colour authored for the comic look, as the look in use has it: pulled
 * toward its own grey by `mute` and darkened by `darken` (unchanged in the
 * comic look). `extra` mutes some things more (a car's paint) or less (a
 * hero's accent, which tells the two apart).
 */
export function muted(hex: number, extra = 1): number {
	const m = Math.min(1, active.mute * extra);
	if (m <= 0 && active.darken <= 0) return hex;
	const l = luminance(hex);
	c.setHex(hex);
	grey.setRGB(l, l, l);
	c.lerp(grey, m).multiplyScalar(1 - active.darken);
	return c.getHex();
}

/** How light a colour is to look at: 0 for black, 1 for white. */
export function luminance(hex: number): number {
	c.setHex(hex);
	return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}
