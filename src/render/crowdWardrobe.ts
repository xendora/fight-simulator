import * as THREE from "three/webgpu";
import type { Fabric } from "../paint/fabrics";
import type { Hair, Wear } from "./crowdBodies";
import { CUT, type Look, PATTERN } from "./crowdMaterial";
import { muted } from "./look";

/**
 * What the crowd wears in the gritty look, made of something (see `crowdMaterial`): denim, chinos or suit
 * trousers; a shirt (plain, striped, checked, a flannel's tartan) or a jumper; a leather, denim or canvas jacket; a
 * wool coat, plain, herringbone or checked; a printed dress; a hoodie; trainers, canvas shoes or leather ones. Each
 * person's from their look, the same every time they're seen.
 */

/** Everything somebody's drawn in: each part's look. */
export interface Outfit {
	top: Look;
	/** The upper arm and the forearm (bare, in short sleeves). */
	sleeve: Look;
	fore: Look;
	hand: Look;
	face: Look;
	/** Thighs and shins (bare, under a dress). */
	legs: Look;
	shoe: Look;
	/** What's on their head: hair, a cap or a beanie. */
	hair: Look | null;
}

/** sRGB colours, picked from by each person's own dice. */
const TOPS = [
	0x2a2c2e, 0x3a4048, 0x4b5560, 0x55574f, 0x4a5038, 0x6e6a62, 0x7a3b33, 0x3d5566, 0x1f2326, 0xe4e0d6, 0xd8cfb8,
	0xb8862b, 0x2f6f73, 0xa04a2a, 0x6e2230, 0x2f5a3a, 0x2c4f8f, 0xc8604f, 0x8a7aa6, 0x9aa3a8,
];
const DENIM = [0x1b2438, 0x22314f, 0x2e4569, 0x435f86, 0x5b7aa1, 0x26282b, 0x46494e];
const CHINOS = [0x8a7a5a, 0x6b6450, 0x4a5038, 0x3b352d, 0x55524a, 0x2b2f36, 0x7a5c3e];
const SUITS = [0x24272c, 0x2f3540, 0x3e3b38, 0x4a4a4e, 0x2a2f3a];
const LEATHER = [0x151413, 0x1d1916, 0x3b2418, 0x52321e, 0x3a1c1c, 0x24201c];
const COATS = [0x3a3630, 0x5a4a3a, 0x7a6a52, 0x2b2f36, 0x4a1f22, 0x34402f, 0x6e6a62, 0x1f2326, 0x8a6a48, 0x2a3346];
const DRESSES = [0x2b2f3a, 0x6e2230, 0xd8cfb8, 0x2f5a3a, 0x3a4c7a, 0xb8862b, 0x1f2326, 0xa84a3c, 0x4a3a5a];
const PRINTS = [0xe4d8b8, 0xc8604f, 0xd9b44a, 0x8fb0d0, 0xe8e0d0, 0x2a2c2e, 0x6a8a5a];
const HOODIES = [0x55574f, 0x2a2c2e, 0x7a3b33, 0x3d5566, 0x8a8a84, 0xb8862b, 0x2f5a3a, 0x6b2a3a, 0x2c4f8f, 0xc8c2b4];
const BOMBERS = [0x3b4632, 0x2a2c2e, 0x1f2a44, 0x6b5c4b, 0x7a3b33, 0x8a7a5a];
const SKINS = [0xf0d2bc, 0xe4bc9e, 0xd2a283, 0xb08062, 0x8a6048, 0x684634, 0x4a3226];
const HAIR = [0x2a1c14, 0x14100c, 0x3a2a1c, 0x8a5a2b, 0xb08a4a, 0x6b6560, 0x1c1a1a, 0x5a3520, 0xc9b79a];
const SNEAKERS = [0xe8e4da, 0x9aa0a6, 0x24324a, 0x8a2a28, 0x2a2c2e, 0xd8cfb8];
const SHOES = [0x161412, 0x2a1c14, 0x4a2c1a, 0x3a2a20];
const SOLES = { white: 0xe8e4da, gum: 0xa8784a, dark: 0x1a1714, black: 0x101010 };

/** The colours a side's supporters wear, and wave. */
export interface TeamColours {
	primary: number;
	accent: number;
}

/** How a side's colours are used: some of their banners have the two the other way about (`turned`), if that can't be mistaken for the other side's. */
export type TeamDress<T extends TeamColours> = T & { turned: boolean };

/** Two colours nearer than this (see `apart`) can't be told apart across a street: Kestrel's teal and Vesper's petrol are 0.11, and teal and brick red 0.22. */
export const TOLD_APART = 0.18;

/** How much of its colour a supporter's clothing loses in the gritty look (see `muted`). */
const WORN = 1.2;

/**
 * How different two colours look, as they're worn: the distance between them in a space where equal steps look equal
 * (OKLab). By hue alone, two near blacks are as far apart as red and green.
 */
export function apart(a: number, b: number): number {
	const of = (hex: number) => {
		const c = linear(muted(hex, WORN));
		const l = Math.cbrt(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b);
		const m = Math.cbrt(0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b);
		const s = Math.cbrt(0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b);
		return [
			0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
			1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
			0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
		] as const;
	};
	const [x, y] = [of(a), of(b)];
	return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/**
 * The two sides' colours, so that anyone can see who's for whom: their heroes' own first colours, unless those look
 * too alike, and then whichever pairing of the two heroes' colours is furthest apart (a hero's second colour on a
 * shirt trimmed with the first).
 */
export function toldApart<T extends TeamColours>(sides: readonly T[]): TeamDress<T>[] {
	const swapped = (s: T): T => ({ ...s, primary: s.accent, accent: s.primary });
	let [a, b] = sides;
	if (!a || !b) return sides.map((s) => ({ ...s, turned: true }));
	if (apart(a.primary, b.primary) < TOLD_APART) {
		const pairs: [T, T][] = [
			[a, b],
			[swapped(a), b],
			[a, swapped(b)],
			[swapped(a), swapped(b)],
		];
		const between = ([x, y]: [T, T]) => apart(x.primary, y.primary);
		[a, b] = pairs.reduce((best, pair) => (between(pair) > between(best) ? pair : best));
	}
	const turned = (mine: T, theirs: T) =>
		Math.min(apart(mine.accent, theirs.primary), apart(mine.accent, theirs.accent)) >= TOLD_APART;
	return [
		{ ...a, turned: turned(a, b) },
		{ ...b, turned: turned(b, a) },
	];
}

/** A person's own numbers, 0..1, from their look (never the fight's: it's only what they wear). */
function dice(look: number): () => number {
	let s = (look * 2654435761 + 0x9e3779b9) >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const linear = (hex: number) => new THREE.Color().setHex(hex);

function look(
	fabric: Fabric,
	color: number,
	o: { trim?: number; pattern?: number; scale?: number; cut?: number; seed?: number } = {},
): Look {
	return {
		fabric,
		color: linear(color),
		trim: linear(o.trim ?? color),
		pattern: o.pattern ?? PATTERN.none,
		scale: o.scale ?? 0.1,
		cut: o.cut ?? CUT.none,
		seed: o.seed ?? 0,
	};
}

/** Something painted one colour (a window's frame). */
export const painted = (color: number): Look => look("skin", color);

/** A phone: dark, but for its screen (see `CUT.phone`). */
export const phoneLook = (): Look => look("leather", 0x101215, { cut: CUT.phone });

/** What somebody at work is in: a vest, what it says on it, the uniform under it if they've one, and what's in their hands (sRGB). */
export const AT_WORK = {
	vest: { PRESS: 0x2d4669, POLICE: 0x141a26, MEDIC: 0xb9cf3a },
	says: { PRESS: 0xe9e6dc, POLICE: 0xe9e6dc, MEDIC: 0x18301f },
	uniform: {
		PRESS: null,
		POLICE: { shirt: 0x39455c, trousers: 0x1c222e, shoes: 0x0f1012, cap: 0x1a2130 },
		MEDIC: { shirt: 0x2c5a48, trousers: 0x203c31, shoes: 0x0f1012, cap: null },
	},
	kit: 0x17191c,
	wind: 0x8d8a82,
} as const;
/** What it says on a vest, and what they've got in their hands. */
export const printLook = (word: keyof typeof AT_WORK.says): Look => look("cloth", AT_WORK.says[word]);
export const cameraLook = (): Look => look("leather", AT_WORK.kit, { cut: CUT.camera });
export const boomLook = (): Look => look("leather", AT_WORK.kit, { trim: AT_WORK.wind, cut: CUT.boom });
/** The same outfit with a vest over it. */
export const vested = (o: Outfit, color: number): Outfit => ({
	...o,
	top: look("cloth", color, { cut: CUT.zip, seed: o.top.seed }),
});
export type Uniform = Readonly<{ shirt: number; trousers: number; shoes: number; cap: number | null }>;
/** ...and a uniform under it: the same one on everybody, whoever's in it. */
export function uniformed(o: Outfit, { shirt, trousers, shoes, cap }: Uniform): Outfit {
	const { seed } = o.top;
	return {
		...o,
		sleeve: look("cloth", shirt, { seed }),
		fore: look("cloth", shirt, { cut: CUT.cuff, seed }),
		legs: look("cloth", trousers, { cut: CUT.legs, seed }),
		shoe: look("leather", shoes, { cut: CUT.shoe, seed }),
		...(cap !== null && { hair: look("cloth", cap, { seed }) }),
	};
}

/** Are two tops so alike that whoever wears them would be taken for each other's double, all else being the same? */
export function alike(
	a: Readonly<Pick<Look, "fabric" | "pattern" | "color">>,
	b: Readonly<Pick<Look, "fabric" | "pattern" | "color">>,
): boolean {
	const off = Math.hypot(a.color.r - b.color.r, a.color.g - b.color.g, a.color.b - b.color.b);
	return a.fabric === b.fabric && a.pattern === b.pattern && off < 0.03;
}

/** A colour a little lighter or darker (sRGB). */
function shade(hex: number, by: number): number {
	const c = new THREE.Color().setHex(hex);
	c.multiplyScalar(by);
	return c.getHex();
}

/**
 * What somebody wears: `wear` and `hair` are the shapes they're drawn in, `side` the colours of the hero they're
 * for (if any).
 */
export function outfit(personLook: number, wear: Wear, hair: Hair | null, side: TeamColours | undefined): Outfit {
	const r = dice(personLook);
	const pick = <T>(from: readonly T[]) => from[Math.floor(r() * from.length) % from.length] as T;
	const seed = r();
	const fan = side !== undefined && personLook % 3 !== 0;
	const teamColour = side ? muted(side.primary, WORN) : 0;
	const teamTrim = side ? muted(side.accent, WORN) : 0;

	const skinHex = muted(pick(SKINS), 0.25);
	const hairHex = muted(pick(HAIR), 0.2);
	const skin = look("skin", skinHex, { seed });
	const face = look("skin", skinHex, { trim: hairHex, cut: CUT.face, seed });

	// The top, and its sleeves.
	let top: Look;
	let long = true;
	let cuffed = false;
	const roll = r();
	if (wear === "shirt") {
		long = personLook % 2 === 1;
		if (fan) {
			// A team shirt: their colour, banded in the other on some.
			top = look("cloth", teamColour, {
				trim: teamTrim,
				pattern: roll < 0.4 ? PATTERN.stripes : PATTERN.none,
				scale: 0.11,
				seed,
			});
		} else if (long && roll < 0.3) {
			// A jumper.
			top = look("knit", pick(TOPS), { seed });
			cuffed = true;
		} else {
			const base = pick(TOPS);
			const p = r();
			const pattern =
				p < 0.38
					? PATTERN.none
					: p < 0.55
						? PATTERN.stripes
						: p < 0.68
							? PATTERN.gingham
							: p < 0.82
								? PATTERN.tartan
								: p < 0.9
									? PATTERN.pinstripe
									: PATTERN.dots;
			// (Stripes on cream or white are navy or red; otherwise a pale on the colour.)
			const light = base === 0xe4e0d6 || base === 0xd8cfb8;
			const trim = light ? pick([0x1f2a44, 0x8a2a28, 0x2f5a3a]) : pick([0xe4e0d6, 0xd8cfb8, 0x1f2326, 0xb8862b]);
			const scale =
				pattern === PATTERN.stripes
					? 0.035 + 0.05 * r()
					: pattern === PATTERN.pinstripe
						? 0.012 + 0.006 * r()
						: pattern === PATTERN.dots
							? 0.03
							: 0.05 + 0.06 * r();
			top = look("cloth", base, { trim, pattern, scale, cut: long ? CUT.placket : CUT.none, seed });
		}
	} else if (wear === "jacket") {
		if (fan) top = look("cloth", teamColour, { trim: teamTrim, cut: CUT.zip, seed });
		else if (roll < 0.4) top = look("leather", pick(LEATHER), { cut: CUT.zip, seed });
		else if (roll < 0.7) top = look("denim", pick(DENIM.slice(1, 5)), { cut: CUT.placket, seed });
		else top = look("cloth", pick(BOMBERS), { cut: CUT.zip, seed });
	} else if (wear === "coat") {
		const base = pick(COATS);
		const pattern = roll < 0.6 ? PATTERN.none : roll < 0.85 ? PATTERN.herringbone : PATTERN.gingham;
		top = look("wool", base, {
			trim: shade(base, pattern === PATTERN.gingham ? 0.7 : 1.3),
			pattern,
			scale: pattern === PATTERN.herringbone ? 0.03 : 0.09,
			cut: CUT.placket,
			seed,
		});
	} else if (wear === "dress") {
		const base = fan ? teamColour : pick(DRESSES);
		const pattern =
			roll < 0.4 ? PATTERN.print : roll < 0.65 ? PATTERN.dots : roll < 0.8 ? PATTERN.gingham : PATTERN.none;
		top = look("cloth", base, {
			trim: fan ? teamTrim : pick(PRINTS),
			pattern,
			scale: pattern === PATTERN.print ? 0.045 + 0.03 * r() : pattern === PATTERN.dots ? 0.035 : 0.04,
			seed,
		});
		long = personLook % 2 === 1;
	} else {
		top = look("knit", fan ? teamColour : pick(HOODIES), {
			trim: fan ? teamTrim : pick([0xe4e0d6, 0x2a2c2e]),
			cut: CUT.hoodie,
			seed,
		});
		cuffed = true;
	}
	const sleeve: Look = { ...top, cut: CUT.none };
	const fore: Look = long ? { ...top, cut: cuffed ? CUT.cuff : CUT.none } : skin;

	// Below: denim mostly, then chinos, then a suit's trousers; bare legs under a dress.
	let legs: Look;
	if (wear === "dress") legs = skin;
	else {
		const t = r();
		if (t < 0.58) legs = look("denim", pick(DENIM), { cut: CUT.legs, seed });
		else if (t < 0.85) legs = look("cloth", pick(CHINOS), { cut: CUT.legs, seed });
		else {
			const base = pick(SUITS);
			legs = look("wool", base, {
				trim: shade(base, 1.6),
				pattern: r() < 0.4 ? PATTERN.pinstripe : PATTERN.none,
				scale: 0.014,
				cut: CUT.legs,
				seed,
			});
		}
	}

	// Shoes: trainers or canvas shoes with pale soles, or leather ones with dark.
	const s = r();
	const shoe =
		s < 0.45
			? look("cloth", pick(SNEAKERS), { trim: r() < 0.75 ? SOLES.white : SOLES.gum, cut: CUT.shoe, seed })
			: s < 0.65
				? look("knit", pick([0x2a2c2e, 0x3a4048, 0x55574f, 0x1f2a44]), {
						trim: r() < 0.5 ? SOLES.white : SOLES.black,
						cut: CUT.shoe,
						seed,
					})
				: look("leather", pick(SHOES), { trim: SOLES.dark, cut: CUT.shoe, seed });

	// The head: hair, or a cap (cotton twill) or a beanie (knitted).
	let onHead: Look | null = null;
	if (hair === "cap") onHead = look("cloth", fan ? teamColour : pick([...BOMBERS, ...TOPS.slice(0, 8)]), { seed });
	else if (hair === "beanie") onHead = look("knit", fan ? teamColour : pick(HOODIES), { seed });
	else if (hair) onHead = look("hair", hairHex, { seed });

	return { top, sleeve, fore, hand: skin, face, legs, shoe, hair: onHead };
}
