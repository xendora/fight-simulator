import { clamp, mix, smooth } from "../anim/points";
import type { Emblem } from "../content/fighters";
import type { Pattern } from "../content/suits";
import { apart, bump } from "./body/clay";
import { TURN as LIMB } from "./body/dress";
import type { Picture } from "./picture";

/**
 * What's drawn on the suits a player earns: something of each one's own, all over the body and on the cape. (The suits
 * themselves are src/content/suits.ts's.)
 *
 * A pattern is a sheet with the body laid out on it part by part, each unrolled from its front, and the cape beside them, as
 * it's seen from behind. What it says is how much there is at each place of two inks, how light the cloth is there, and how
 * far it stands out: no colours, which are the suit's (`SuitMake`), and differ from look to look. A body's skin says
 * which part each of its points is on, and its texture coordinates where on that (see `onSheetAt`), so a pattern can be
 * laid on any body, and it bends as that does.
 */

/**
 * Which part of the sheet a point's on, as a body's skin has it (`Paint.part`: 0 is nowhere). A foot's is the end of the
 * leg's, laid flat round the ankle as that's seen from above: its points say how far out from there they are, on top of
 * what says it's a foot (`footPart`).
 */
export const PARTS = { trunk: 0.2, arm: 0.4, leg: 0.6, foot: 0.8 } as const;
export type PartName = "trunk" | "arm" | "leg" | "cape";
/** Down the leg's sheet a foot begins here, so far out from the middle of the ankle; and there's this much of it there for a metre of foot (metres). */
export const FOOT = { from: 0.84, out: 0.04, by: 0.75 } as const;
export const footPart = (out: number): number => PARTS.foot + clamp(out - FOOT.out, 0, 0.16);

/** The sheet's size, in texels: some two millimetres of suit each. */
export const SHEET = { width: 768, height: 1024 } as const;

/** Round the trunk texture coordinates go this far for a radian, and round a limb so far (metres: see `lay` and `roundLimb` in body/kit.ts). */
export const ROUND_TRUNK = 0.15;
export const ROUND_LIMB = LIMB / (Math.PI * 2);

/** Where a part is on the sheet (texels, from the bottom left), and which texture coordinates have room there: metres, but a cape's shares of its own width and length. */
interface Laid {
	at: readonly [x: number, y: number, wide: number, high: number];
	u: readonly [number, number];
	v: readonly [number, number];
}
export const LAID: Readonly<Record<PartName, Laid>> = {
	trunk: { at: [0, 0, 512, 384], u: [-0.492, 0.492], v: [0.72, 1.5] },
	// (Round a limb there's more than a whole turn of it: a triangle at the back goes on past where that begins again.)
	arm: { at: [512, 0, 256, 384], u: [-0.36, 0.36], v: [-0.74, 0.07] },
	leg: { at: [512, 384, 256, 640], u: [-0.36, 0.36], v: [-0.96, 0.04] },
	// (And a little over all round it, or from far off its edges would have what's beside it on the sheet.)
	cape: { at: [0, 384, 512, 640], u: [-0.008, 1.008], v: [-0.0065, 1.0065] },
};

/** What texture coordinates are multiplied by, and what's added then, to be where that is on the sheet (0 to 1 across it and up it). */
export function onSheetAt(part: PartName): { scale: [number, number]; off: [number, number] } {
	const { at, u, v } = LAID[part];
	const sx = at[2] / (u[1] - u[0]) / SHEET.width;
	const sy = at[3] / (v[1] - v[0]) / SHEET.height;
	return { scale: [sx, sy], off: [at[0] / SHEET.width - u[0] * sx, at[1] / SHEET.height - v[0] * sy] };
}

/** A texel with nothing drawn there: no ink, the cloth as light as it is, and level. */
export const NOTHING_DRAWN = [0, 0, 128, 128] as const;
/** How much lighter the cloth is for the whole of the third number (and how much darker for none of it, near enough), and how far the fourth raises it from none to all (metres). */
export const TONES = 1.6;
export const RISES = 0.004;

/** What its painting is asked for by (see easel.ts). */
export const patternPainting = (pattern: Pattern): string => `pattern ${pattern}`;

/** How far down the arm a gauntlet begins and down the leg a boot does (metres from the shoulder, the hip), by how far round it (radians: 0 its front). */
interface Hems {
	cuff: (round: number) => number;
	boot: (round: number) => number;
}
/** Each body's (Vesper's boots go up over the knee, to the middle of the thigh). */
export const HEMS: Readonly<Record<Emblem, Hems>> = {
	chevron: {
		cuff: (a) => 0.372 - 0.048 * bump(apart(a, 2.3), 1.7),
		boot: (a) => 0.55 - 0.05 * Math.cos(a),
	},
	diamond: {
		cuff: (a) => 0.372 - 0.03 * bump(apart(a, 2.3), 1.7),
		boot: (a) => 0.55 - 0.035 * Math.cos(a),
	},
	star: {
		cuff: (a) => 0.345 - 0.012 * Math.sin(a),
		boot: (a) => 0.262 - 0.03 * Math.sin(a),
	},
};

/** A place a pattern's drawn at. */
interface Spot {
	on: PartName;
	/** Round it, in radians: 0 is its front; more is to their left on the trunk, and to the outside on a limb. (0 on a cape.) */
	a: number;
	/** How far that is along the surface from the front line, and on a cape from its middle (metres). */
	x: number;
	/** How far it is out from the middle of what it's on, for a part as thick as it is halfway down (metres; 0 on a cape). */
	r: number;
	/** How far down it (metres): from the shoulder, the hip, the cape's top edge; on the trunk, how high off the ground. */
	y: number;
	/** Where that is on somebody stood at ease: to their left, up, and ahead (metres). A cape's hangs straight down behind. */
	p: [number, number, number];
}

/** What's drawn there. */
interface Mark {
	/** How much of each ink (0 to 1). */
	one: number;
	two: number;
	/** How light the cloth is, and the ink on it (1: as it is). */
	tone: number;
	/** How far it stands out (millimetres). */
	high: number;
}

type Draw = (s: Readonly<Spot>, m: Mark, wearer: Readonly<Wearer>) => void;

/** Whose suit it is: how big round each part of them is, and their cape (metres). */
interface Wearer {
	/** The trunk's half width and half depth, about the ribs. */
	trunk: readonly [number, number];
	arm: number;
	/** At the hip, and at the ankle. */
	leg: readonly [number, number];
	/** How long their cape is, and half its width at the top and at the hem. */
	cape: { long: number; top: number; hem: number };
	/** How high the middle of their badge is. */
	badge: number;
	/** Where their gauntlets and boots begin. */
	hems: Hems;
}
const KESTREL: Wearer = {
	trunk: [0.17, 0.12],
	arm: 0.047,
	leg: [0.085, 0.05],
	cape: { long: 1.02, top: 0.17, hem: 0.29 },
	badge: 1.3,
	hems: HEMS.chevron,
};
const BASALT: Wearer = {
	trunk: [0.215, 0.14],
	arm: 0.06,
	leg: [0.105, 0.062],
	cape: { long: 0.66, top: 0.23, hem: 0.28 },
	badge: 1.285,
	hems: HEMS.diamond,
};
const VESPER: Wearer = {
	trunk: [0.155, 0.11],
	arm: 0.043,
	leg: [0.08, 0.046],
	cape: { long: 1.15, top: 0.14, hem: 0.09 },
	badge: 1.27,
	hems: HEMS.star,
};

const TURN = Math.PI * 2;
/** A texel is about this wide (metres). */
const TEXEL = 0.002;

/** How much of a texel is covered, by how far in from an edge its middle is (metres). */
const inside = (d: number, soft = TEXEL): number => clamp(0.5 + d / soft, 0, 1);
/** A stripe so far either side of a line, by how far off that it is (fainter, the more of a texel it leaves bare, and none at all of no width). */
const stripe = (d: number, half: number, soft = TEXEL): number =>
	inside(half - Math.abs(d), soft) * clamp((2 * half) / soft, 0, 1);
const fract = (v: number): number => v - Math.floor(v);
/** How far it is to the nearest whole number, less than 0 before it. */
const near = (v: number): number => v - Math.round(v);
/** The most there is of an ink there, this or what was. */
const put = (m: Mark, ink: "one" | "two", much: number): void => {
	m[ink] = Math.max(m[ink], clamp(much, 0, 1));
};

/** A number from 0 to 1 for a place in a grid: the same every time. */
function dice(x: number, y: number, seed: number): number {
	let h = Math.imul(x | 0, 0x27d4eb2f) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
	h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * A grid of cells about `size` metres each laid on a part, `tall` times as high as they're wide: which one a place is in,
 * and how far across it. Round a trunk or a limb there's a whole number of them (`turn`; 0 on a cape), so they meet at the back.
 */
function grid(s: Readonly<Spot>, size: number, tall = 1): { x: number; y: number; turn: number } {
	if (s.on === "cape") return { x: s.x / size + 50, y: s.y / size / tall, turn: 0 };
	const turn = Math.max(3, Math.round((s.r * TURN) / size));
	return { x: (s.a / TURN + 1) * turn, y: s.y / size / tall, turn };
}
const wrapped = (x: number, turn: number): number => (turn > 0 ? ((x % turn) + turn) % turn : x);

/** Soft noise, 0 to 1, in cells about `size` metres across. */
function noise(s: Readonly<Spot>, size: number, seed: number, tall = 1): number {
	const { x, y, turn } = grid(s, size, tall);
	const [ix, iy] = [Math.floor(x), Math.floor(y)];
	const [fx, fy] = [x - ix, y - iy];
	const [tx, ty] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
	const at = (dx: number, dy: number) => dice(wrapped(ix + dx, turn), iy + dy, seed);
	return mix(mix(at(0, 0), at(1, 0), tx), mix(at(0, 1), at(1, 1), tx), ty);
}
const elsewhere: Spot = { on: "trunk", a: 0, x: 0, r: 0, y: 0, p: [0, 0, 0] };
/** A place up to `by` metres from there, as noise has it: noise looked up at those has none of its cells' straight sides. (Good till the next is asked for.) */
function stirred(s: Readonly<Spot>, by: number, size: number, seed: number): Readonly<Spot> {
	const x = (noise(s, size, seed) - 0.5) * 2 * by;
	elsewhere.on = s.on;
	elsewhere.r = s.r;
	elsewhere.x = s.x + x;
	elsewhere.a = s.a + (s.r > 0 ? x / s.r : 0);
	elsewhere.y = s.y + (noise(s, size, seed + 1) - 0.5) * 2 * by;
	return elsewhere;
}
/** Noise with finer noise on top of it: from -1 to 1, about. */
function rough(s: Readonly<Spot>, size: number, seed: number, tall = 1): number {
	const v =
		noise(s, size, seed, tall) +
		0.5 * noise(s, size / 2.3, seed + 1, tall) +
		0.28 * noise(s, size / 5.1, seed + 2, tall);
	return (v / 1.78 - 0.5) * 2.6;
}

/** Cells of no two shapes the same, about `size` metres across: which one a place is in, and how far it is from the edge of it (metres). */
function cells(s: Readonly<Spot>, size: number, seed: number): { id: number; edge: number } {
	const { x, y, turn } = grid(s, size);
	const [ix, iy] = [Math.floor(x), Math.floor(y)];
	let [d1, d2, id] = [9, 9, 0];
	let [x1, y1, x2, y2] = [0, 0, 0, 0];
	for (let gx = ix - 1; gx <= ix + 1; gx++)
		for (let gy = iy - 1; gy <= iy + 1; gy++) {
			const w = wrapped(gx, turn);
			const px = gx + 0.1 + 0.8 * dice(w, gy, seed);
			const py = gy + 0.1 + 0.8 * dice(w, gy, seed + 1);
			const d = (px - x) * (px - x) + (py - y) * (py - y);
			if (d < d1) {
				[d2, x2, y2] = [d1, x1, y1];
				[d1, x1, y1] = [d, px, py];
				id = dice(w, gy, seed + 2);
			} else if (d < d2) [d2, x2, y2] = [d, px, py];
		}
	const apart = Math.sqrt((x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1)) || 1;
	return { id, edge: ((d2 - d1) / (2 * apart)) * size };
}

/** How far down toward the end of it a place is, 0 to 1: a trunk's from the collar to the belt, a limb's to the wrist or the ankle, a cape's to the hem. */
const down = (s: Readonly<Spot>, w: Readonly<Wearer>): number =>
	s.on === "trunk"
		? clamp((1.42 - s.y) / 0.44, 0, 1)
		: clamp(s.y / (s.on === "arm" ? 0.56 : s.on === "leg" ? 0.85 : w.cape.long), 0, 1);

/** On the front of a chest, how far a place is from its middle line as it's seen from ahead (metres); past its sides, further than any. */
const ahead = (s: Readonly<Spot>, w: Readonly<Wearer>): number =>
	Math.abs(s.a) < Math.PI / 2
		? Math.sin(s.a) * w.trunk[0]
		: Math.sign(s.a) * (w.trunk[0] + Math.abs(s.a) - Math.PI / 2);

const DRAW: Readonly<Record<Pattern, Draw>> = {
	// Dusk: a low sun with bars of cloud across it, on the cape and over the belt; and bars round the limbs, thinner as they go.
	sunset: (s, m, w) => {
		if (s.on === "trunk" || s.on === "cape") {
			const cape = s.on === "cape";
			const r = cape ? 0.2 : 0.155;
			const x = cape ? s.x : ahead(s, w);
			// (Up from its middle, whichever way round that's counted.)
			const y = cape ? w.cape.long * 0.56 - s.y : s.y - 1.03;
			const disc = inside(r - Math.sqrt(x * x + y * y));
			// The bars: wider the lower they are, and none over the top of it.
			const low = clamp((r * 0.62 - y) / (r * 1.6), 0, 1);
			const pitch = cape ? 0.042 : 0.032;
			const bar = inside((mix(-0.06, 0.6, low) - fract(y / pitch)) * pitch);
			const sun = disc * (1 - bar);
			put(m, "one", sun);
			put(m, "two", sun * clamp((low - 0.35) * 1.3, 0, 0.75));
			if (cape) {
				// (And on the water under it, broken up.)
				const k = Math.round((-r - 0.03 - y) / 0.036);
				const long = 0.17 * (1 - k / 9) * (0.75 + 0.5 * dice(k, 7, 3));
				const off = 0.03 * (dice(k, 5, 3) - 0.5);
				if (k >= 0 && k < 8)
					put(
						m,
						"one",
						stripe(-r - 0.03 - y - k * 0.036, 0.0075 - 0.0005 * k) * inside(long - Math.abs(x - off), 0.02) * 0.9,
					);
				m.tone = mix(0.62, 1.12, smooth(0.02, 0.4, s.y / w.cape.long));
			} else {
				// Long clouds, out round the sides.
				for (const [at, half, from, to] of [
					[1.075, 0.0045, 0.75, 2.3],
					[1.11, 0.003, 0.95, 1.9],
					[1.16, 0.0035, 1.15, 2.6],
				] as const) {
					const out = Math.abs(s.a);
					put(m, "one", stripe(s.y - at, half * smooth(to, to - 0.5, out)) * smooth(from, from + 0.15, out));
				}
			}
			return;
		}
		const [first, step, ends] = s.on === "arm" ? [0.13, 0.03, 0.33] : [0.505, -0.036, 0.17];
		const k = Math.round((s.y - first) / step);
		if (k < 0 || (ends - first - k * step) * Math.sign(step) < 0) return;
		put(m, "one", stripe(s.y - first - k * step, 0.0095 - 0.0016 * k));
	},

	// Ash: burnt black from the hands and the feet up and from the hem of the cape, still alight along the edge.
	burnt: (s, m, w) => {
		const ragged = rough(s, 0.085, 11);
		const fine = rough(s, 0.02, 15);
		const jag = 0.052 * ragged + 0.009 * fine;
		let e =
			s.on === "arm"
				? s.y - 0.215
				: s.on === "leg"
					? s.y - 0.3
					: s.on === "trunk"
						? 1.045 - s.y
						: s.y - w.cape.long * 0.66 + 0.09 * Math.cos(s.x * 14);
		e += jag * (s.on === "cape" ? 1.5 : 1);
		// (And holes burnt through it, short of there.)
		const holed = 0.55 * noise(s, 0.085, 23) + 0.28 * noise(s, 0.036, 25) + 0.17 * noise(s, 0.015, 27);
		e = Math.max(e, (holed - 0.735) * 0.17 - 0.008 * smooth(-0.05, -0.32, e));
		const char = inside(e);
		put(m, "one", char);
		put(m, "two", stripe(e - 0.0015, 0.0032 + 0.0018 * fine, 0.003) * smooth(0.25, 0.5, noise(s, 0.045, 31)));
		// Scorched for a way before it; and all in flakes behind.
		const scorched = mix(0.5, 1, smooth(0.002, -0.042, e));
		m.tone = mix(scorched, 0.75 + 0.5 * cells(s, 0.022, 41).id, char);
		m.high = -0.7 * char;
	},

	// Dawn: the sun coming up over the hem, and over the belt, and its rays from there; and some up from the cuffs and the boots.
	rays: (s, m, w) => {
		if (s.on === "arm" || s.on === "leg") {
			const [count, from, high] = s.on === "arm" ? [6, w.hems.cuff(s.a), 0.2] : [8, w.hems.boot(s.a), 0.34];
			const k = Math.round((s.a / TURN) * count);
			const up = (from - s.y) / (high * (k % 2 === 0 ? 1 : 0.62));
			const x = (s.a - (k * TURN) / count) * s.r;
			if (up > 0) put(m, "one", stripe(x, ((0.36 * TURN * s.r) / count) * clamp(1 - up, 0, 1)));
			return;
		}
		// (Not on what's under the belt.)
		if (s.on === "trunk" && s.y < 1) return;
		const cape = s.on === "cape";
		const x = cape ? s.x : s.x * 0.95;
		const y = cape ? w.cape.long - s.y : s.y - 1.0;
		const r = Math.sqrt(x * x + y * y);
		const round = Math.atan2(x, y);
		const count = cape ? 15 : 13;
		const k = Math.round((round / Math.PI) * count);
		const off = round - (k * Math.PI) / count;
		const sun = cape ? 0.125 : 0.07;
		// (All of them wider the further out, but every other one goes to a point.)
		const long = cape ? 0.74 : 0.3;
		const wide = k % 2 === 0 ? 0.072 : 0.085 * clamp((1 - r / long) * 1.6, 0, 1);
		const ray = stripe(off * r, wide * r) * inside(r - sun - 0.022);
		put(m, "one", Math.max(ray, inside(sun - r)));
		put(m, "two", stripe(r - sun - 0.011, 0.0035));
		if (cape) m.tone = mix(1.08, 0.72, smooth(0.25, 1, r / w.cape.long));
	},

	// Halo: rings of gold: one round the badge, one behind the shoulders, and round every limb.
	rings: (s, m, w) => {
		const hoop = (d: number, half: number) => {
			put(m, "one", stripe(d, half));
			m.high = Math.max(m.high, 0.9 * stripe(d, half, 0.003));
		};
		if (s.on === "arm")
			for (const [at, half] of [
				[0.15, 0.0085],
				[0.172, 0.0024],
				[0.29, 0.0045],
				[0.45, 0.006],
				[0.468, 0.002],
			] as const)
				hoop(s.y - at, half);
		else if (s.on === "leg")
			for (const [at, half] of [
				[0.235, 0.011],
				[0.262, 0.003],
				[0.44, 0.005],
				[0.7, 0.0075],
				[0.722, 0.0024],
			] as const)
				hoop(s.y - at, half);
		else if (s.on === "trunk") {
			const x = ahead(s, w);
			const y = s.y - w.badge + 0.006;
			const r = Math.sqrt(x * x + y * y);
			hoop(r - 0.122, 0.0055);
			hoop(r - 0.137, 0.0018);
			hoop(s.y - 1.075, 0.0045);
			hoop(s.y - 1.06, 0.0015);
			m.tone = mix(1.12, 1, smooth(0.09, 0.125, r));
		} else {
			const y = s.y - w.cape.long * 0.3;
			const r = Math.sqrt(s.x * s.x + y * y);
			hoop(r - 0.135, 0.0135);
			hoop(r - 0.162, 0.003);
			// (Beams off it, of all lengths.)
			const round = Math.atan2(s.x, -y);
			const k = Math.round((round / TURN) * 24);
			const beam = (round - (k * TURN) / 24) * r;
			put(m, "one", stripe(beam, 0.0022) * inside(r - 0.176) * inside(0.2 + 0.035 * (k % 2 === 0 ? 1 : 0) - r));
			const half = mix(w.cape.top, w.cape.hem, s.y / w.cape.long);
			const edge = Math.min(w.cape.long - s.y, half - Math.abs(s.x));
			hoop(edge - 0.04, 0.0055);
			hoop(edge - 0.055, 0.0018);
			m.tone = mix(1.2, 1, smooth(0.11, 0.14, r));
		}
	},

	// Wraith: going to smoke from the feet and the hands and the hem up, pale at the root of it.
	wisps: (s, m, w) => {
		const from = s.on === "trunk" ? 1.0 : 0;
		const h =
			s.on === "arm"
				? clamp((0.5 - s.y) / 0.42, 0, 1.4)
				: s.on === "leg"
					? clamp((0.78 - s.y) / 0.62, 0, 1.4)
					: s.on === "trunk"
						? 0.42 + (s.y - from) * 2.4
						: (w.cape.long - s.y) / (w.cape.long * 0.82);
		// (Drawn out upward, and swaying as it goes.)
		const sway = 0.035 * Math.sin(s.y * 17 + 3 * noise(s, 0.2, 5)) + 0.02 * (noise(s, 0.07, 9, 2) - 0.5);
		const bent: Spot = { ...s, x: s.x + sway, a: s.on === "cape" ? 0 : s.a + sway / s.r };
		const smoke =
			0.62 * noise(bent, 0.05, 51, 4.5) + 0.28 * noise(bent, 0.021, 57, 5) + 0.1 * noise(bent, 0.009, 61, 4);
		const thick = smoke - 0.22 - 0.5 * h;
		put(m, "two", smooth(-0.08, 0.1, thick) * 0.85);
		put(m, "one", smooth(0.04, 0.26, thick));
		m.tone = mix(0.85, 1.1, smoke);
	},

	// Ember: a crust with the fire showing in its cracks, more of it the further from the heart.
	cracks: (s, m, w) => {
		const c = cells(s, s.on === "cape" ? 0.1 : s.on === "trunk" ? 0.098 : 0.086, 71);
		const far = down(s, w);
		const hot = s.on === "cape" ? 1.35 * smooth(0.25, 1, far) : s.on === "trunk" ? 0.5 : 0.35 + 0.95 * far * far;
		const jag = 0.0035 * (noise(s, 0.013, 77) - 0.5);
		const e = c.edge + jag;
		const wide = (0.0008 + 0.0044 * noise(s, 0.09, 79)) * hot;
		put(m, "one", inside(wide - e, 0.003));
		put(m, "two", Math.exp(-Math.max(0, e - wide) / (0.0025 + 0.0045 * hot)) * clamp(hot * 0.9, 0, 1) * 0.8);
		m.tone = 0.72 + 0.5 * c.id - 0.25 * inside(0.0016 - e, 0.003);
		m.high = 1.1 * smooth(0, 0.007, e - wide) - 0.5;
	},

	// Verdigris: scales of bronze gone green, their edges rubbed bright, and what the rain has washed down from them.
	scales: (s, m, w) => {
		const cape = s.on === "cape";
		const size = cape ? 0.094 : s.on === "trunk" ? 0.066 : 0.052;
		const { x, y: up, turn } = grid(s, size, 0.62);
		// (They hang from above, and each row lies over the one below it.)
		const y = s.on === "trunk" ? 60 - up : up;
		const row = Math.floor(y);
		let [edge, own, high] = [0, 0, 0];
		for (let j = row - 2; j <= row + 1; j++) {
			const over = (((j % 2) + 2) % 2) * 0.5;
			const c = Math.floor(x - over) + 0.5 + over;
			const dx = (x - c) * size;
			const dy = (y - j) * size * 0.62;
			const r = Math.sqrt(dx * dx + dy * dy);
			const rim = size * 0.66 - r;
			if (dy < 0 || rim < 0) continue;
			edge = rim;
			own = dice(wrapped(Math.floor(c), turn), j, 83);
			high = r / (size * 0.66);
			break;
		}
		const worn = cape ? smooth(0.55, 1, s.y / w.cape.long) : 1;
		put(m, "one", stripe(edge, mix(0.0018, 0.0042, noise(s, 0.05, 85))) * worn);
		m.tone = mix(1, mix(0.5, 1.22, high) * (0.84 + 0.32 * own), worn);
		m.high = (1.5 * high - 0.8) * worn;
		// Pale runs down over all of it.
		const run = noise(s, 0.016, 87, 26) * 0.7 + noise(s, 0.05, 89, 3) * 0.45;
		put(m, "two", smooth(0.72, 0.92, run + (cape ? 0.2 * (1 - s.y / w.cape.long) : 0)) * 0.75);
	},

	// Slate: split along its grain, each slab its own grey, with a vein of white here and there.
	slabs: (s, m, w) => {
		const [x, y, z] = s.p;
		const jag = 0.0035 * rough(s, 0.03, 91);
		const q = (s.on === "cape" ? 0.78 * y - 0.62 * s.x : 0.8 * y + 0.55 * x + 0.2 * z) + jag;
		// (Along the grain in beds of every thickness, and each of those broken across somewhere else.)
		const bed = (q + 4) / 0.052 + 0.32 * Math.sin((q + 4) * 23);
		const i = Math.floor(bed);
		const across =
			((s.on === "cape" ? 0.62 * y + 0.78 * s.x : 0.6 * y - 0.8 * x + 0.3 * z) + 4 + 0.4 * dice(i, 1, 93)) /
			(0.13 + 0.1 * dice(i, 2, 93));
		const k = Math.floor(across);
		const shade = dice(i, k, 95);
		const f = fract(bed);
		const line = Math.min(f, 1 - f) * 0.05;
		const cut = Math.min(fract(across), 1 - fract(across)) * 0.15;
		put(m, "one", shade > 0.62 ? inside(Math.min(line, cut) - 0.0006) * (0.75 + 0.25 * dice(i, k, 97)) : 0);
		m.tone = 0.68 + 0.62 * shade - 0.35 * inside(0.0012 - Math.min(line, cut));
		m.high = 1.6 * shade - 0.8;
		const vein = dice(Math.round(bed), 5, 99) > 0.68 ? 1 : 0;
		put(m, "two", vein * stripe(near(bed) * 0.052, 0.0016 + 0.0022 * noise(s, 0.05, 101)));
		if (s.on === "cape") m.tone *= mix(1.05, 0.9, s.y / w.cape.long);
	},

	// Gilt: a lattice of gold over black lacquer, a stud where its lines cross; and the cape the other way about.
	lattice: (s, m, w) => {
		const cape = s.on === "cape";
		const { x, y } = grid(s, cape ? 0.075 : s.on === "trunk" ? 0.084 : 0.075, 1.45);
		const size = cape ? 0.075 : s.on === "trunk" ? 0.084 : 0.075;
		const steep = Math.sqrt(1 + 1 / (1.45 * 1.45)) / size;
		const [p, q] = [near(x + y) / steep, near(x - y) / steep];
		const gold = Math.max(stripe(p, 0.0021), stripe(q, 0.0021), inside(0.0068 - Math.sqrt(p * p + q * q) * 0.8));
		const odd = (((Math.floor(x + y) + Math.floor(x - y)) % 2) + 2) % 2;
		if (!cape) {
			put(m, "one", gold);
			m.tone = odd === 1 ? 1.3 : 0.75;
			m.high = 0.9 * gold;
			return;
		}
		const half = mix(w.cape.top, w.cape.hem, s.y / w.cape.long);
		const edge = Math.min(w.cape.long - s.y, half - Math.abs(s.x));
		const band = inside(0.092 - edge);
		put(m, "two", band * (1 - gold) * (odd === 1 ? 1 : 0.9));
		put(m, "two", stripe(edge - 0.105, 0.003));
		// (And their badge, large.)
		const y0 = s.y - w.cape.long * 0.4;
		const d = Math.abs(s.x) / 0.105 + Math.abs(y0) / 0.13;
		put(m, "two", stripe((d - 1) * 0.08, 0.0085));
		put(m, "two", inside((0.56 - d) * 0.08));
		m.high = 0.6 * gold * band;
	},

	// Monolith: black, polished, and one line down all of it.
	line: (s, m) => {
		// (Down the front and the back of the trunk, the outside of every limb, and the middle of the cape.)
		const off =
			s.on === "cape"
				? s.x
				: s.on === "trunk"
					? near(s.a / Math.PI) * Math.PI * s.r
					: near((s.a - Math.PI / 2) / TURN) * TURN * s.r;
		const half = s.on === "cape" ? 0.017 : s.on === "trunk" ? 0.0085 : 0.0068;
		put(m, "one", stripe(off, half));
		put(m, "two", Math.exp(-Math.max(0, Math.abs(off) - half) / 0.009) * 0.55);
		m.high = -0.8 * stripe(off, half + 0.001, 0.003);
	},

	// Revenant: wrapped from head to foot, the strips overlapping, stained, and worn through at the edges.
	wraps: (s, m, w) => {
		const cape = s.on === "cape";
		const wide = cape ? 0.082 : s.on === "arm" ? 0.044 : s.on === "leg" ? 0.056 : 0.06;
		const sag = 0.0045 * rough(s, 0.05, 111) + 0.0015 * rough(s, 0.012, 115);
		// (Round a limb it's one long strip; round the trunk each turn's tilted its own way.)
		let along = cape
			? s.y + 0.05 * s.x
			: s.on === "trunk"
				? -s.y + 0.045 * Math.sin(s.a + 0.7)
				: s.y + (s.a / TURN) * wide;
		along = (along + sag) / wide + 40;
		const strip = Math.floor(along);
		let f = fract(along);
		let own = dice(strip, 3, 117);
		// Over that, one across the chest from the shoulder to the hip.
		if (s.on === "trunk") {
			const over = 0.72 * (s.y - 1.2) - 0.7 * Math.sin(s.a) * w.trunk[0] * Math.sign(Math.cos(s.a) || 1) + sag;
			if (Math.abs(over) < 0.036) {
				f = 0.5 - over / 0.072;
				own = 0.75;
			}
		}
		const gap = (cape ? 0.0045 : 0.0016) + (cape ? 0.011 : 0.0042) * noise(s, 0.06, 119) ** 2;
		const from = Math.min(f, 1 - f) * wide;
		// (Threads of it go across the gap.)
		const thread = noise(s, 0.004, 121, 0.25) > 0.72 ? 0.35 : 1;
		put(m, "one", inside(gap - from) * thread);
		m.tone = (1.12 - 0.4 * f) * (0.88 + 0.24 * own) * (0.94 + 0.12 * noise(s, 0.005, 123, 0.4));
		m.high = 1.3 - 1.5 * f - 1.1 * inside(gap - from, 0.003);
		const ran = stirred(s, 0.02, 0.05, 183);
		const stain =
			0.5 * noise(ran, 0.12, 185, 1.5) +
			0.25 * noise(ran, 0.045, 127) +
			0.15 * noise(ran, 0.018, 129) +
			0.1 * noise(ran, 0.008, 131);
		put(m, "two", smooth(0.56, 0.76, stain + (cape ? 0.12 * down(s, w) : 0)) * 0.6);
	},

	// Afterglow: light still in the top of the sky, long clouds across where it goes, and the dark under that.
	fade: (s, m, w) => {
		const cape = s.on === "cape";
		const light =
			s.on === "trunk"
				? smooth(1.13, 1.33, s.y)
				: s.on === "arm"
					? 1 - smooth(0.04, 0.34, s.y)
					: s.on === "leg"
						? smooth(0.5, 0.84, s.y)
						: smooth(0.3, 0.82, s.y / w.cape.long);
		const cloud = 0.65 * noise(s, 0.2, 131, 0.07) + 0.35 * noise(s, 0.09, 133, 0.08);
		put(m, "one", clamp(light + (cloud - 0.5) * 1.5 * (1 - Math.abs(2 * light - 1)), 0, 1));
		put(m, "two", smooth(0.62, 0.74, cloud) * smooth(0.12, 0.45, light) * smooth(1, 0.8, light) * (cape ? 0.6 : 0.85));
	},

	// Firefly: lights in the dark, more and larger nearer the ground.
	sparks: (s, m, w) => {
		const cape = s.on === "cape";
		const size = cape ? 0.052 : 0.046;
		const { x, y, turn } = grid(s, size);
		const [ix, iy] = [Math.floor(x), Math.floor(y)];
		const low = down(s, w);
		const many = cape ? 0.2 + 0.8 * low : s.on === "trunk" ? 0.5 : 0.4 + 0.55 * low;
		for (let gx = ix - 1; gx <= ix + 1; gx++)
			for (let gy = iy - 1; gy <= iy + 1; gy++) {
				const c = wrapped(gx, turn);
				if (dice(c, gy, 141) > many) continue;
				const dx = (gx + 0.15 + 0.7 * dice(c, gy, 142) - x) * size;
				const dy = (gy + 0.15 + 0.7 * dice(c, gy, 143) - y) * size;
				const big = dice(c, gy, 144);
				const r = (0.0028 + 0.0095 * big * big) * (cape ? 0.8 + 0.7 * low : 1);
				const d = Math.sqrt(dx * dx + dy * dy);
				put(m, "one", inside(r - d));
				put(m, "two", (1 - smooth(r, r * 2.4 + 0.004, d)) * 0.7);
			}
	},

	// Nocturne: five lines wound about her from the shoulder down, with a tune on them.
	staves: (s, m, w) => {
		const cape = s.on === "cape";
		const pitch = 0.0125;
		let [along, off] = [0, 0];
		if (s.on === "trunk") {
			along = s.a * 0.15 + 3;
			off = s.y - 1.215 - 0.105 * Math.sin(s.a);
		} else if (cape) {
			along = s.y + 7;
			off = s.x - 0.012 * Math.sin(s.y * 7);
		} else {
			const once = s.on === "arm" ? 0.165 : 0.23;
			const t = (s.y + 0.03 - (s.a / TURN) * once) / once;
			off = near(t) * once * 0.95;
			along = (Math.round(t) + s.a / TURN) * TURN * (s.on === "arm" ? w.arm : 0.07) + 20;
		}
		const k = clamp(Math.round(off / pitch), -2, 2);
		put(m, "one", stripe(off - k * pitch, cape ? 0.0017 : 0.0019));
		// (One at every so many, on a line or between two.)
		const beat = 0.062;
		const n = Math.round(along / beat);
		if (dice(n, 1, 151) > 0.72) return;
		const at = Math.round(dice(n, 2, 151) * 7 - 3.5) * (pitch / 2);
		const [dx, dy] = [along - n * beat, off - at];
		const [ex, ey] = [dx * 0.94 - dy * 0.34, dx * 0.34 + dy * 0.94];
		put(m, "one", inside((1 - Math.sqrt((ex / 0.0078) ** 2 + (ey / 0.0055) ** 2)) * 0.0055));
		const stem = at > 0 ? -1 : 1;
		put(m, "one", stripe(dx - 0.0066 * stem, 0.0011) * inside(dy * stem) * inside(0.036 - dy * stem));
	},
};

/** Whose suit each pattern's on. */
const WORN_BY: Readonly<Record<Pattern, Wearer>> = {
	sunset: KESTREL,
	burnt: KESTREL,
	rays: KESTREL,
	rings: KESTREL,
	wisps: KESTREL,
	cracks: BASALT,
	scales: BASALT,
	slabs: BASALT,
	lattice: BASALT,
	line: BASALT,
	wraps: BASALT,
	fade: VESPER,
	sparks: VESPER,
	staves: VESPER,
};

/** Where a place on a part is (see `Spot.p`), near enough. */
function stood(s: Spot, w: Readonly<Wearer>): void {
	const [c, n] = [Math.cos(s.a), Math.sin(s.a)];
	if (s.on === "trunk") s.p = [n * w.trunk[0], s.y, c * w.trunk[1]];
	else if (s.on === "arm")
		s.p = [w.trunk[0] + 0.02 + 0.42 * s.y + n * w.arm, 1.37 - 0.88 * s.y, c * w.arm + 0.25 * Math.max(0, s.y - 0.29)];
	else if (s.on === "leg") s.p = [0.1 + 0.1 * s.y + n * w.leg[0], 0.9 - s.y, c * w.leg[0]];
	else s.p = [s.x, s.y, -0.15];
}

/** The sheet of one of them. */
export function paintPattern(pattern: Pattern): Picture[] {
	const { width, height } = SHEET;
	const texels = new Uint8Array(width * height * 4);
	const draw = DRAW[pattern];
	const w = WORN_BY[pattern];
	const s: Spot = { on: "trunk", a: 0, x: 0, r: 0, y: 0, p: [0, 0, 0] };
	const mean = ([a, b]: readonly [number, number]) => (a + b) / 2;
	const thick: Record<PartName, number> = { trunk: mean(w.trunk), arm: w.arm, leg: mean(w.leg), cape: 0 };
	const m: Mark = { one: 0, two: 0, tone: 1, high: 0 };
	const byte = (v: number) => Math.round(clamp(v, 0, 1) * 255);
	const [, , tone, level] = NOTHING_DRAWN;
	for (const [on, { at, u, v }] of Object.entries(LAID) as [PartName, Laid][]) {
		s.on = on;
		s.r = thick[on];
		for (let row = 0; row < at[3]; row++) {
			const tv = mix(v[0], v[1], (row + 0.5) / at[3]);
			for (let col = 0; col < at[2]; col++) {
				const tu = mix(u[0], u[1], (col + 0.5) / at[2]);
				if (on === "trunk") {
					s.a = tu / ROUND_TRUNK;
					s.y = tv;
					s.x = s.a * s.r;
				} else if (on === "cape") {
					s.a = 0;
					s.y = (1 - tv) * w.cape.long;
					s.x = (tu * 2 - 1) * mix(w.cape.top, w.cape.hem, 1 - tv);
				} else {
					s.a = tu / ROUND_LIMB;
					s.y = -tv;
					s.x = s.a * (on === "arm" ? w.arm : mix(w.leg[0], w.leg[1], clamp(s.y / 0.85, 0, 1)));
				}
				stood(s, w);
				m.one = 0;
				m.two = 0;
				m.tone = 1;
				m.high = 0;
				draw(s, m, w);
				const i = ((at[1] + row) * width + at[0] + col) * 4;
				texels[i] = byte(m.one);
				texels[i + 1] = byte(m.two);
				texels[i + 2] = byte(tone / 255 + (m.tone - 1) / TONES);
				texels[i + 3] = byte(level / 255 + m.high / 1000 / RISES);
			}
		}
	}
	return [{ width, height, texels }];
}
