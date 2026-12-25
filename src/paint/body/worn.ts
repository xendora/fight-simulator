import { HAND_SHAPES } from "../../anim/bones";
import { dot, mix, type P, smooth, sub } from "../../anim/points";
import { footPart, HEMS, PARTS, ROUND_TRUNK } from "../patterns";
import { apart, bump, type Field } from "./clay";
import type { Carry, Layer, Piece } from "./dress";
import {
	armPiece,
	belt,
	bodyPiece,
	bootPiece,
	cloth,
	emblem,
	handPiece,
	type Kit,
	lay,
	roundArm,
	roundLeg,
	wristAt,
	yoke,
} from "./kit";
import type { Dot } from "./outline";

/**
 * What the heroes wear: a comic-book hero's suit each, cut close to the muscle, with a big badge, a belt, flared gauntlets
 * and boots, and a cape pinned at the shoulders (Vesper's scarf goes round her neck, under her hood). What differs from
 * one to the next is data.
 */
export interface Wear {
	/** The badge on their chest: the left half of its outline for a size of 1, its size, and how high its middle is. */
	badge: { half: readonly Dot[]; size: number; y: number };
	/** Trunks over the tights; or else a cincher of dark leather, pointed above and below. */
	middle: "trunks" | "cincher";
	belt: Parameters<typeof belt>[1];
	gauntlet: {
		/** How far down the arm it begins (metres from the shoulder), by how far round it. */
		cuff: (a: number) => number;
		/** How much wider it is at its top. */
		flare: number;
		/** The strap at the wrist: what of, and how wide. */
		strap: { mat: string; half: number };
		/** Iron over the knuckles and the back of the hand. */
		iron: boolean;
	};
	boot: {
		/** How far down the leg it begins (metres from the hip), by how far round it, and how high the highest of it is. */
		top: (a: number) => number;
		high: number;
		flare: number;
		trim: number;
		/** How far up the sides of the foot its sole comes (metres). */
		sole: number;
		/** Iron over the toes. */
		iron: boolean;
	};
	/** How far down the legs the tights go under them. */
	leg: number;
	/** The yoke of their cape (null: none, or it goes round the neck). */
	yoke: { out: number; clasp: { r: number; thick: number } } | null;
}

const Q = Math.PI / 2;
const WAIST = 1.002;

export const KESTREL_WEARS: Wear = {
	// (A chevron spread into wings.)
	badge: {
		half: [
			[0, 0.005, 0],
			[0.09, 0.075, 0.6],
			[0.24, 0.165, 0.8],
			[0.5, 0.262, 0],
			[0.445, 0.165, 0.7],
			[0.37, 0.115, 0],
			[0.4, 0.09, 0],
			[0.31, 0.035, 0.7],
			[0.245, 0.01, 0],
			[0.27, -0.02, 0],
			[0.17, -0.09, 0.7],
			[0, -0.265, 0],
		],
		size: 0.2,
		y: 1.3,
	},
	middle: "trunks",
	belt: {
		y: WAIST,
		high: 0.04,
		tilt: 0.02,
		thick: 0.0055,
		mat: "accent",
		buckle: {
			half: [
				[0, 0.03, 0.2],
				[0.034, 0.024, 0.2],
				[0.03, -0.012, 0.3],
				[0, -0.034, 0],
			],
			thick: 0.006,
		},
	},
	gauntlet: {
		cuff: HEMS.chevron.cuff,
		flare: 0.0085,
		strap: { mat: "leather", half: 0.0085 },
		iron: false,
	},
	boot: {
		top: HEMS.chevron.boot,
		high: 0.52,
		flare: 0.007,
		trim: 0.0105,
		sole: 0.02,
		iron: false,
	},
	leg: 0.6,
	yoke: { out: 0.088, clasp: { r: 0.017, thick: 0.0062 } },
};

export const BASALT_WEARS: Wear = {
	badge: {
		half: [
			[0, 0.42, 0],
			[0.375, 0, 0],
			[0, -0.42, 0],
		],
		size: 0.19,
		y: 1.285,
	},
	middle: "trunks",
	belt: {
		y: WAIST,
		high: 0.06,
		tilt: 0.02,
		thick: 0.0065,
		mat: "leather",
		buckle: {
			half: [
				[0, 0.041, 0.1],
				[0.046, 0.034, 0.1],
				[0.052, 0, 0.2],
				[0.046, -0.034, 0.1],
				[0, -0.041, 0.1],
			],
			thick: 0.008,
		},
	},
	gauntlet: {
		cuff: HEMS.diamond.cuff,
		flare: 0.01,
		strap: { mat: "leather", half: 0.0085 },
		iron: true,
	},
	boot: {
		top: HEMS.diamond.boot,
		high: 0.52,
		flare: 0.0085,
		trim: 0.0105,
		sole: 0.025,
		iron: true,
	},
	leg: 0.6,
	yoke: { out: 0.099, clasp: { r: 0.0205, thick: 0.0075 } },
};

export const VESPER_WEARS: Wear = {
	badge: {
		half: [
			[0, 0.453, 0],
			[0.094, 0.094, 0],
			[0.375, 0, 0],
			[0.094, -0.094, 0],
			[0, -0.453, 0],
		],
		size: 0.17,
		y: 1.27,
	},
	middle: "cincher",
	belt: {
		y: WAIST - 0.012,
		high: 0.024,
		tilt: 0.12,
		thick: 0.004,
		mat: "accent",
		buckle: {
			half: [
				[0, 0.04, 0],
				[0.0085, 0.0085, 0],
				[0.034, 0, 0],
				[0.0085, -0.0085, 0],
				[0, -0.04, 0],
			],
			thick: 0.005,
		},
	},
	gauntlet: {
		cuff: HEMS.star.cuff,
		flare: 0.0015,
		strap: { mat: "accent", half: 0.0055 },
		iron: false,
	},
	// (Hers go up over the knee, to the middle of the thigh.)
	boot: {
		top: HEMS.star.boot,
		high: 0.72,
		flare: 0.001,
		trim: 0.0075,
		sole: 0.02,
		iron: false,
	},
	leg: 0.32,
	yoke: null,
};

/** Trunks over the tights: high at the hip, down over the seat. */
const trunks = (k: Kit): Layer => ({
	name: "trunks",
	mat: "trunks",
	thick: 0.0024,
	edge: (x, y, z) => {
		const back = smooth(0.03, -0.04, z);
		const out = smooth(0.03 * k.w, 0.15 * k.w, x);
		// (Only a narrow strip goes under, between the legs: any wider and it's drawn out down the thigh when they part.)
		const hem = mix(0.797, 0.836 - 0.024 * back, smooth(0.01, 0.055, x)) + (0.09 - 0.024 * back) * out;
		return Math.min(WAIST + 0.006 - y, (y - hem) * 0.85);
	},
	paint: (p, _n, o) => {
		lay(k, p, o);
		o.wear = 0.3 * smooth(-0.05, -0.12, p[2]);
	},
});

/** A cincher of dark leather, pointed above and below. */
const cincher = (k: Kit): Layer => ({
	name: "cincher",
	mat: "leather",
	thick: 0.0026,
	edge: (x, y, z) => {
		const a = Math.atan2(x, z);
		const top = 1.1 + 0.05 * bump(a, 0.6) + 0.03 * bump(Math.PI - a, 0.7);
		const in_ = Math.min(top - y, y - 0.972 - 0.12 * z, 0.05);
		return in_ > 0 && k.onArm(x, y, z) > 0 ? -0.05 : in_;
	},
	paint: (p, _n, o) => {
		o.u = k.trunk(p) * ROUND_TRUNK;
		o.v = p[1];
		o.part = PARTS.trunk;
		o.wear = 0.2;
	},
});

/** A gauntlet, down to the wrist, with a strap round the end of it. */
function gauntlet(k: Kit, { cuff, flare, strap }: Wear["gauntlet"]): Piece {
	/** How far down past its top a place on it is. */
	const past = (p: P): number => {
		const [t, a] = k.arm(p);
		return t - cuff(a);
	};
	const wrist = wristAt(k);
	const layers: Layer[] = [
		// Flared, and coming to a point over the outside of the forearm; a guard down that, laid on.
		{
			name: "gauntlet",
			mat: "leather",
			thick: (p) => 0.0042 + flare * smooth(0.075, 0, past(p)),
			roll: 0.8,
			paint: roundArm(k, (_p, _n, o, t, a) => {
				o.part = PARTS.arm;
				o.alt = Math.min(0.03 - apart(a, Q * 1.2) * 0.045, t - cuff(a) - 0.034, wrist - 0.032 - t);
				o.wear = 0.4 * smooth(0.02, 0, t - cuff(a));
			}),
		},
		{
			name: "strap",
			mat: strap.mat,
			thick: 0.0062,
			roll: 0.9,
			edge: (x, y, z) => k.arm([x, y, z])[0] - wrist + 2 * strap.half,
			paint: roundArm(k, (_p, _n, o) => {
				o.wear = 0.5;
			}),
		},
		{
			name: "cuff trim",
			mat: "accent",
			thick: (p) => 0.0062 + flare * smooth(0.075, 0, past(p)),
			roll: 0.9,
			edge: (x, y, z) => 0.0092 - past([x, y, z]),
			paint: roundArm(k, (_p, _n, o) => {
				o.wear = 0.6;
			}),
		},
	];
	return armPiece(k, cuff, layers);
}

/** Where an open hand has grips: the heel of it, and under the roots of the fingers (from its middle, for a hand of 1; metres). */
const PADS = [
	{ at: -0.034, half: 0.015 },
	{ at: 0.02, half: 0.01 },
] as const;

/** The hands in them, one of each shape: grips on the palm, the knuckles rubbed, and iron over the back of them (`iron`). */
function hands(k: Kit, { iron }: Wear["gauntlet"]): Piece[] {
	const { fore, fist } = k.bind;
	const wrist = wristAt(k);
	const big = k.form.fig.hand;
	return HAND_SHAPES.map((shape) => {
		const glove: Layer = {
			name: "glove",
			mat: "leather",
			thick: 0.0012,
			paint: roundArm(k, (p, n, o) => {
				o.part = PARTS.arm;
				const back = dot(n, fore.x);
				o.alt = -0.004 - 0.02 * back;
				// (All over the palm of a fist, where it hardly shows. Open, that hid the hand: a dark patch and no fingers.)
				if (shape !== "fist") {
					const y = dot(sub(p, fist), fore.y) / big;
					o.alt = Math.min(o.alt, Math.max(...PADS.map((pad) => (pad.half - Math.abs(y - pad.at)) * big)));
				}
				// (And an open one's palm is rubbed pale by all it has had hold of.)
				const palm = shape === "fist" ? 0 : 0.8 * smooth(-0.1, -0.75, back);
				o.wear = Math.max(palm, 0.75 * smooth(0.5, 0.95, dot(n, fore.y))) + 0.25 * smooth(0.6, 1, back);
			}),
		};
		const layers = [glove];
		// (As far as the knuckles, which a fist has on the end of it.)
		const [out, on] = shape === "fist" ? [0.006, 0.09] : [0.004, 0.052];
		if (iron)
			layers.push({
				name: "knuckles",
				mat: "iron",
				thick: 0.0052,
				roll: 0.7,
				edge: (x, y, z) => {
					const p: P = [x, y, z];
					const d = sub(p, fist);
					return Math.min(
						dot(d, fore.x) - out,
						0.05 - Math.abs(dot(d, fore.z)),
						k.arm(p)[0] - wrist - 0.022,
						on - dot(d, fore.y),
					);
				},
				paint: roundArm(k, (_p, n, o) => {
					o.wear = 0.35 + 0.5 * smooth(0.4, 0.9, dot(n, fore.y));
				}),
			});
		return handPiece(k, shape, layers);
	});
}

function boots(k: Kit, { top, high, flare, trim, sole, iron }: Wear["boot"]): Piece {
	const [middle, , ankle] = k.bind.ankle;
	const past = (p: P): number => {
		const [t, a] = k.leg(p);
		return t - top(a);
	};
	const layers: Layer[] = [
		{
			name: "boot",
			mat: "leather",
			thick: (p) => 0.0042 + flare * smooth(0.07, 0, past(p)),
			roll: 0.8,
			paint: roundLeg(k, (p, _n, o, t, a) => {
				if (p[1] < 0.075) o.v = p[2] - p[1];
				const z = p[2] - ankle;
				o.part = p[1] < 0.075 ? footPart(Math.hypot(p[0] - middle, z)) : PARTS.leg;
				o.alt = p[1] < 0.075 ? Math.max(z - 0.115, -0.04 - z) : -1;
				o.wear = p[1] < 0.06 ? 0.8 * smooth(0.11, 0.168, z) : 0.3 * smooth(0.03, 0, t - top(a));
			}),
		},
		{
			name: "sole",
			mat: "sole",
			thick: k.form.fig.sole,
			roll: 0.5,
			edge: (_x, y, z) => sole + 0.006 * smooth(-0.05, -0.1, z) - y,
			paint: (p, _n, o) => {
				o.u = p[0];
				o.v = p[2];
			},
		},
		{
			name: "top trim",
			mat: "accent",
			thick: (p) => 0.0062 + flare * smooth(0.07, 0, past(p)),
			roll: 0.9,
			edge: (x, y, z) => (y < 0.2 ? -0.05 : trim - past([x, y, z])),
			paint: roundLeg(k, (_p, _n, o) => {
				o.wear = 0.6;
			}),
		},
	];
	if (iron)
		layers.splice(1, 0, {
			name: "toe",
			mat: "iron",
			thick: 0.0058,
			roll: 0.6,
			edge: (_x, y, z) => Math.min(z - ankle - 0.098 - 0.35 * Math.max(0, y - 0.03), 0.09 - y),
			paint: roundLeg(k, (_p, _n, o) => {
				o.wear = 0.6;
			}),
		});
	return bootPiece(k, top, high, layers);
}

/**
 * All that a hero wears but what's on their head. `collar` is where that comes down to (more than 0 inside it), and `under`
 * how far the suit goes on beneath it (metres).
 */
export function dressed(k: Kit, wear: Wear, collar: Field, under: number, carry: Carry): Piece[] {
	const badge = emblem(wear.badge.half, wear.badge.size, wear.badge.y);
	const layers = [...cloth(k), wear.middle === "trunks" ? trunks(k) : cincher(k), ...badge.layers];
	const pieces = [
		bodyPiece(k, layers, { leg: wear.leg, collar, under, want: badge.want }),
		belt(k, wear.belt),
		gauntlet(k, wear.gauntlet),
		...hands(k, wear.gauntlet),
		boots(k, wear.boot),
	];
	if (wear.yoke) pieces.push(yoke(k, collar, carry, wear.yoke));
	return pieces;
}
