import * as THREE from "three/webgpu";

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

export type LookName = "comic" | "gritty";
export const LOOK_NAMES: readonly LookName[] = ["gritty", "comic"];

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
	/** Light round a hero's edge, so they read against a dark street (0: none). */
	rim: { color: number; strength: number };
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
		rim: { color: 0xffffff, strength: 0 },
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
		fill: { sky: 0x9fb0c8, ground: 0x3a322a, intensity: 1.0 },
		// Low and hard, warm: long shadows across the street.
		sun: { color: 0xffe2bd, intensity: 3.5, from: [24, 17, 6] },
		// (Strong enough for wet ground, glass and paint to show the sky.)
		environment: 1.1,
		rim: { color: 0xd8e4ff, strength: 0.7 },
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
	/** How strong the light round a hero's edge is (left out: the look's own). */
	edge?: number;
};
export type LightName = "dusk";

/**
 * Dusk on the plain, the sun just gone: a dark violet-grey sky over a band of dull haze, brown ground, and what
 * light there is coming low and soft from one side, so the two of them stand out by their colours.
 */
export const LIGHTS: Record<LightName, Record<LookName, Light>> = {
	dusk: {
		gritty: {
			sky: { zenith: 0x1b1922, horizon: 0x51484b, ground: 0x3a302b, haze: 0x5f5553 },
			fog: { near: 60, far: 260 },
			fill: { sky: 0xa49db4, ground: 0x7a6658, intensity: 2.6 },
			sun: { color: 0xffe0c6, intensity: 1.9, from: [14, 20, 22] },
			environment: 2.2,
			glow: 0,
			edge: 0.22,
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

/** A look's name from a string (a URL option, a stored choice), or null if it isn't one. */
export function lookNamed(s: string | null | undefined): LookName | null {
	return LOOK_NAMES.find((n) => n === s) ?? null;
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
	c.setHex(hex);
	const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
	grey.setRGB(l, l, l);
	c.lerp(grey, m).multiplyScalar(1 - active.darken);
	return c.getHex();
}
