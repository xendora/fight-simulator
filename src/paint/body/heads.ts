import { boneAt, MOUTH } from "../../anim/bones";
import { clamp, type P, smooth } from "../../anim/points";
import { block, bump, Clay, cord, egg, type Field, facing, gem, loft, smax, WORLD } from "./clay";
import type { Brush, Layer, Piece } from "./dress";
import { blade, type Face, HEAD, HEAD_AT, IN_FACE, MAN, onHead, skull, within } from "./face";
import type { Form } from "./form";
import { capeLine } from "./kit";
import { both, type Dot, shape, wrap } from "./outline";
import { halfLines, lines } from "./skin";

/**
 * The heads: a face each, what's worn over it, and where one ends and the other begins. All of it is within what
 * clearance allows a head (0.125 m of its middle).
 */

/** From the body's own space to the head's (its middle at nought). */
const local = (x: number, y: number, z: number): P => [x, y - HEAD_AT, z];
/** Something about a place on a head, in the head's own space. */
export type On = (p: P) => number;

/**
 * An eye: how far inside the lens a point is, and where that is in it: along it from its inner corner to its outer one (−1
 * to 1), and up it (by half its height: the lids go by that, see `heroFace.ts`).
 */
interface Eyes {
	inside: On;
	at: (p: P) => readonly [along: number, up: number];
	/** How much lower its upper edge is than most (0: not at all). */
	droop: number;
}

/** What a head is made of. */
export interface HeadDesign {
	/** The head's clay (without the neck). */
	clay: Clay;
	/** How far inside the bare part of the face a point is; none: all masked. And whether what's round that is hard, and stays where it is as the jaw goes. */
	bare?: On;
	hard?: boolean;
	/** The eyes. */
	eyes: Eyes;
	/** The mask: how thick it is, what it's made of, and what's drawn on it. */
	mask: { mat: string; thick: Layer["thick"]; paint?: Brush };
	/** What else is laid on it. */
	more: Layer[];
	/**
	 * Its hem: how high it is in front and behind (metres off the ground, in the pose it's made in), how far out it is there
	 * and at the sides, and how far it dips to a point.
	 */
	hem: { front: number; back: number; out: { front: number; side: number; back: number; high: number }; point: number };
	/** The shadow of a beard (0..1). */
	stubble?: number;
	turn: number;
	/** Cloth over the head and shoulders, not a mask: carried partly by the chest. */
	cloth?: boolean;
	/** It has corners, further out than any head: up against a wall they give, and all of it with them (see `Gives`). */
	square?: boolean;
}

/** The face as bare skin is painted: lips, the line between them, the shadow of a beard. */
const skin =
	(stubble: number): Brush =>
	(p, _n, o) => {
		const [x, y, z] = local(...p);
		o.u = p[0];
		o.v = p[1];
		const lip =
			smooth(0.0125, 0.008, Math.hypot((x / 0.0265) * 0.0125, y + 0.063 + 0.0012 * smooth(0.02, 0, x))) *
			smooth(0.066, 0.072, z);
		const line = smooth(0.0032, 0.0012, Math.abs(y + 0.062)) * smooth(0.027, 0.022, x) * smooth(0.071, 0.076, z);
		const beard = stubble * smooth(-0.043, -0.058, y + 0.25 * Math.max(0, x - 0.03)) * (1 - lip);
		const k = 1 - 0.45 * line;
		o.tint = [
			(1 + 0.02 * lip - 0.36 * beard) * k,
			(1 - 0.24 * lip - 0.32 * beard) * k,
			(1 - 0.2 * lip - 0.22 * beard) * k,
		];
	};

/** Round the head the texture's laid as if it were this far across. */
const ACROSS = 0.085;

/** A layer of a head, its edge and its paint worked out in the head's own space. */
export const on = (name: string, mat: string, thick: Layer["thick"], edge: On, paint?: Brush, roll = 0.7): Layer => ({
	name,
	mat,
	thick,
	roll,
	edge: (x, y, z) => (y < 1.4 ? -0.05 : clamp(edge(local(x, y, z)), -0.05, 0.05)),
	paint: (p, n, o) => {
		o.u = Math.atan2(p[0], p[2]) * ACROSS;
		o.v = p[1];
		paint?.(local(...p), n, o);
	},
});

/** How sharp an edge a point is on (0: none), so it can be worn there. */
export const sharp =
	(clay: Clay): On =>
	(p) => {
		const g: P = [0, 0, 0];
		return smooth(0.955, 0.8, facing(clay.f, p[0], p[1] + HEAD_AT, p[2], g, 0.0045));
	};

/**
 * A head's hem: how far inside the head's own piece a point is. It's cut by a cone, square to the slope of the neck and
 * shoulders wherever it crosses them.
 */
export function hemOf(design: HeadDesign): Field {
	const { front, back, out, point } = design.hem;
	return (x, y, z) => {
		if (y > 1.5) return 0.1;
		const a = Math.atan2(Math.abs(x), z + 0.012);
		const f = smooth(0.2, Math.PI / 2, a);
		const b = smooth(Math.PI / 2, Math.PI - 0.2, a);
		const high = front + (out.high - front) * f + (back - out.high) * b;
		const wide = out.front + (out.side - out.front) * f + (out.back - out.side) * b;
		const dip = point * (bump(a, 0.75) + 0.8 * bump(Math.PI - a, 0.75));
		const cone = (y - high + dip + (wide - Math.hypot(x, z + 0.012))) * 0.7;
		if (!design.cloth) return clamp(cone, -0.1, 0.1);
		// (Cloth goes on back over the shoulders to just under the line the scarf hangs from.)
		const behind = Math.min(
			y - 1.366 - 0.01 * bump(Math.abs(x) - 0.075, 0.09),
			(a - 1.42) * 0.12,
			0.205 - Math.abs(x) + 0.25 * Math.min(0, z + 0.05),
		);
		return clamp(smax(cone, behind, 0.035), -0.1, 0.1);
	};
}

/** A head as a piece of the body: the design's, on this body's own neck. */
export function headPiece(form: Form, design: HeadDesign): Piece {
	const { cloth, bare, eyes, mask } = design;
	const neck = new Clay().add(0, form.trunk).add(0.024, form.neck).add(0.03, form.arm);
	if (cloth) neck.add(0.05, capeLine(form)).add(0.04, egg(WORLD, [0, 1.388, -0.072], [0.07, 0.055, 0.0445]));
	const clay = new Clay().add(0, neck).add(cloth ? 0.03 : 0.018, design.clay);
	const { front, back, out, point } = design.hem;
	const layers: Layer[] = [];
	if (bare) layers.push({ name: "skin", mat: "skin", thick: 0, paint: skin(design.stubble ?? 0) });
	layers.push(
		{
			name: "mask",
			mat: mask.mat,
			thick: mask.thick,
			roll: 0.75,
			edge: bare
				? (x, y, z) => {
						const p = local(x, y, z);
						return p[1] > 0.02 || p[2] < -0.02 ? 0.05 : -bare(p);
					}
				: undefined,
			paint: (p, n, o) => {
				o.u = Math.atan2(p[0], p[2]) * ACROSS;
				// (Out over the shoulders, by how far out: the slope's flat there, and a hem's edge flatter.)
				o.v = p[1] - (cloth ? smooth(1.5, 1.45, p[1]) * Math.hypot(p[0], p[2] + 0.012) : 0);
				mask.paint?.(local(...p), n, o);
			},
		},
		...design.more,
		{
			name: "lens",
			mat: "lens",
			thick: 0.0004,
			edge: (x, y, z) => {
				const p = local(x, y, z);
				return p[2] > 0.02 && Math.abs(p[1]) < 0.05 ? eyes.inside(p) : -0.05;
			},
			paint: (p, _n, o) => {
				o.u = p[0];
				o.v = p[1];
				const [along, up] = eyes.at(local(...p));
				// (An eye has these two for where in it a point is, and no pattern on it: see heroFace.ts.)
				o.side = along * IN_FACE;
				o.part = up * IN_FACE;
				o.wear = eyes.droop;
				o.alt = -1;
			},
		},
	);
	// (Between the lips: what's seen of the mouth, pulled open with them.)
	if (bare)
		layers.push({
			name: "mouth",
			mat: "lens",
			thick: 0,
			edge: (x, y, z) => (z > 0.05 && y < HEAD_AT - 0.03 ? inSlit(local(x, y, z)) : -0.05),
			paint: (p, _n, o) => {
				const [x, y] = local(...p);
				o.u = p[0];
				o.v = p[1];
				// (How far down it, from one lip to the other; and how much of its height in the middle it has there.)
				const high = tall(x);
				o.side = clamp(0.5 + (lipLine(x) - y) / (MOUTH.slit * Math.max(high, 0.02)), 0, 1);
				o.part = high;
				o.alt = 1;
			},
		});
	return {
		name: "head",
		clay: clay.f,
		lattice: {
			x: halfLines(Math.max(out.side + 0.035, cloth ? 0.235 : 0), 0.0094),
			y: lines(Math.min(cloth ? 1.35 : 2, front, back) - point - 0.035, HEAD_AT + 0.13, (v) =>
				v > 1.48 && v < 1.62 ? 0.0082 : 0.0118,
			),
			z: lines(-0.17, 0.142, (v) => (v > 0.045 ? 0.0082 : 0.011)),
		},
		ends: hemOf(design),
		hem: 0.005,
		turn: design.turn,
		least: 0.0052,
		want: (x, y, z) => {
			if (y < 1.52 || y > 1.63 || z < 0.03) return 1;
			const p = local(x, y, z);
			if (y > 1.55) return Math.abs(eyes.inside(p)) < 0.0032 ? 0.002 : 1;
			return bare && inSlit(p) > -0.0012 ? 0.0014 : 1;
		},
		layers,
		even: 2,
		carry: (p, w) => {
			// The head's own part goes with the head; under it, the neck, then the chest.
			const own = cloth
				? smooth(1.455, 1.545, p[1])
				: smooth(-0.012, 0.01, neck.f(p[0], p[1], p[2]) - design.clay.f(p[0], p[1], p[2]));
			const y = p[1] - Math.max(0, Math.hypot(p[0], p[2] + 0.012) - 0.058) * 0.9;
			const up = smooth(1.415, 1.485, y);
			const head = own + (1 - own) * smooth(1.485, 1.545, y);
			w.fill(0);
			w[4] = head;
			w[3] = (1 - head) * up;
			w[2] = (1 - head) * (1 - up);
		},
		parted: bare
			? (p, w) => {
					const at = local(...p);
					jaws(at, design.hard ? bare(at) : 1, w);
				}
			: undefined,
	};
}

/** The line the lips meet along, by how far out: how high it is; how far out it goes; and how much of its height the slit between them still has there. */
const lipLine = (x: number): number => -0.0619 - 0.0009 * smooth(0.013, 0.0265, x);
const CORNER = 0.0255;
const tall = (x: number): number => Math.sqrt(Math.max(0, 1 - (x / CORNER) ** 2));
const inSlit = ([x, y]: P): number =>
	x < CORNER ? (MOUTH.slit / 2) * tall(x) - Math.abs(y - lipLine(x)) : -Math.hypot(x - CORNER, y - lipLine(CORNER));

const HEAD_BONE = boneAt("head");
const JAW = boneAt("jaw");
const [UP, LOW] = [boneAt("lipUp"), boneAt("lipLow")];

/**
 * What of a head goes with its jaw, and with either lip: under a line from the mouth back to where the jaw turns, as far as
 * the throat. Past the corners of the mouth it's drawn out over the cheek. (`clear`: how far it is from anything hard. A
 * mask of leather goes with the jaw under it, but iron doesn't, and what's against that stays by it.)
 */
function jaws(p: P, clear: number, w: Float32Array): void {
	const [x, y, z] = p;
	const [, hy, hz] = MOUTH.hinge;
	const front = 0.07;
	const line = lipLine(x) + (hy - lipLine(0)) * clamp((front - z) / (front - hz), 0, 1.1);
	const under = line - y;
	// (Between the lips, by how far down it is from the one to the other: or what's painted there would be all in teeth.)
	const between = x < CORNER && z > 0.06 && inSlit(p) >= -1e-4;
	const soft = 0.0004 + 0.013 * smooth(CORNER - 0.0005, CORNER + 0.02, x) + 0.006 * smooth(front, 0.03, z);
	const throat = smooth(-0.016, 0.016, 0.806 * (y + 0.104) + 0.59 * (z - 0.034));
	const goes = between ? clamp(0.5 + under / (MOUTH.slit * Math.max(tall(x), 0.02)), 0, 1) : smooth(-soft, soft, under);
	const own = goes * throat * smooth(0, 0.013, clear);
	const near = smooth(0.04, 0.024, x) * smooth(0.055, 0.068, z) * smooth(0, 0.006, clear);
	const low = smooth(0.015, 0.002, under) * near;
	const up = smooth(0.0165, 0.002, -under) * near;
	const head = w[HEAD_BONE] as number;
	w[LOW] = head * own * low;
	w[JAW] = head * own * (1 - low);
	w[UP] = head * (1 - own) * up;
	w[HEAD_BONE] = head * (1 - own) * (1 - up);
}

/** How much longer and higher a lens is than what's seen of it in an easy face. */
const ROOM = [1.04, 1.24] as const;

/** An almond for an eye: its middle, half-length and half-height, how it's turned (radians), and how much its upper lid comes down. */
export function eye(cx: number, cy: number, long: number, high: number, tilt: number, droop = 0): Eyes {
	const c = Math.cos(tilt);
	const s = Math.sin(tilt);
	const at = (x: number, y: number, k = 1): Dot => [cx + x * c - y * s, cy + x * s + y * c, k];
	// (A little more of it than there is with the lids where they are in an easy face: room for them to go wide.)
	const [l, h] = [long * ROOM[0], high * ROOM[1]];
	const f = shape(
		[
			at(-l, -h * 0.35, 0),
			at(-l * 0.2, h * (0.85 - droop)),
			at(l * 0.55, h),
			at(l, h * 0.9, 0),
			at(l * 0.62, -h * 0.55),
			at(-l * 0.15, -h),
		],
		5,
	);
	return {
		inside: (p) => f(p[0], p[1]),
		at: ([px, py]) => {
			const [x, y] = [px - cx, py - cy];
			return [(x * c + y * s) / long, (y * c - x * s) / high];
		},
		droop,
	};
}

/** In front of the line under the jaw where the neck's own part of a mask begins. */
const under = (p: P): number => 0.806 * (p[1] + 0.104) + 0.59 * (p[2] - 0.034);

/** The bare part of a face: an outline drawn on the head unrolled (the left half of it), above the line under the jaw. */
export function opening(half: readonly Dot[], r: number): On {
	const f = shape(both(half));
	return (p) => -smax(-f(...wrap(p, r)), -under(p), 0.004);
}

/** Kestrel's: a low crest from the brow back over the crown, the cheeks guarded, the mouth and chin bare. */
export function crest(): HeadDesign {
	const clay = skull({ ...MAN, wide: 0.96, long: 1.02, high: 0.95, jaw: 0.88, brow: 1.05, nose: 0.985, wings: 0.6 });
	// The skull swept back, a hard line from the brow to the temple, a ridge down each cheek.
	clay.add(0.02, egg(HEAD, [0, 0.022, -0.044], [0.062, 0.066, 0.068], [14, 0, 0]));
	clay.add(
		0.007,
		cord(
			[
				onHead(0.004, 0.0165, 0.0985),
				onHead(0.024, 0.0195, 0.0925),
				onHead(0.047, 0.029, 0.073),
				onHead(0.063, 0.041, 0.034),
				onHead(0.062, 0.05, -0.01),
			],
			[0.0048, 0.0062, 0.0062, 0.005, 0.002],
		),
	);
	clay.add(
		0.01,
		blade(
			[
				onHead(0, 0.036, 0.086),
				onHead(0, 0.078, 0.062),
				onHead(0, 0.103, 0.012),
				onHead(0, 0.099, -0.045),
				onHead(0, 0.066, -0.091),
				onHead(0, 0.022, -0.106),
			],
			[0.006, 0.013, 0.0165, 0.018, 0.0165, 0.005],
			[0.0035, 0.0052, 0.0062, 0.0062, 0.0052, 0.003],
			[0, 1, 0],
		),
	);
	clay.keep(0.006, within(0.1208));
	return {
		clay,
		mask: {
			mat: "cowl",
			thick: 0.003,
			paint: (p, _n, o) => {
				o.wear = 0.25 * smooth(0.06, 0.11, p[1]);
			},
		},
		bare: opening(
			[
				[0, -0.0465],
				[0.0125, -0.0445],
				[0.0235, -0.036],
				[0.042, -0.0265, 0.2],
				[0.0555, -0.047],
				[0.0465, -0.0805, 0.1],
				[0.058, -0.12, 0],
				[0, -0.16, 0],
			],
			0.082,
		),
		eyes: eye(0.0335, 0.0025, 0.0195, 0.0068, 0.27),
		more: [
			on(
				"crest",
				"accent",
				0.0036,
				(p) => {
					// (It comes to a point at both ends.)
					if (p[1] < 0.012) return -0.05;
					const a = Math.atan2(p[1] - 0.015, p[2]);
					return 0.0092 * smooth(0.2, 1.1, a) * smooth(3.1, 2.2, a) - p[0] + 0.0006;
				},
				(p, _n, o) => {
					o.u = p[0];
					o.v = Math.atan2(p[1], p[2]) * 0.1;
					o.wear = 0.7;
				},
			),
		],
		hem: {
			front: 1.42,
			back: 1.436,
			out: { front: 0.07, side: 0.094, back: 0.074, high: 1.438 },
			point: 0.03,
		},
		turn: 0.24,
	};
}

export const HEAVY: Face = {
	...MAN,
	wide: 1.06,
	long: 0.98,
	high: 0.95,
	jaw: 1.24,
	brow: 1.4,
	cheek: 1.2,
	nose: 0.97,
	wings: 0.9,
};

/** Basalt's: a squared skull in the suit's red, and bolted over the front of it an iron guard: a ledge of a brow, the nose, the cheeks. */
export function brow(): HeadDesign {
	const clay = skull(HEAVY);
	clay.add(0.018, block(HEAD, [0, 0.05, -0.014], [0.072, 0.047, 0.086], 0.034));
	// The brow: a ledge out over the eyes, lowest in the middle, squared at the temples.
	clay.add(
		0.005,
		gem(
			HEAD,
			[
				[[0.1, -0.95, 0.3], 0.0145],
				[[0, 0.62, 0.78], 0.1015],
				[[0.3, 0.3, 0.9], 0.1055],
				[[0.72, 0.2, 0.67], 0.1005],
				[[1, 0.1, 0], 0.0835],
				[[0, 1, 0], 0.05],
				[[0, 0, -1], 0.0],
			],
			0.0035,
		),
	);
	// The cheeks' plates, square, forward of the jaw.
	clay.add(
		0.006,
		gem(
			HEAD,
			[
				[[1, -0.04, 0.12], 0.0835],
				[[0.74, -0.04, 0.68], 0.0975],
				[[0.2, 0, 0.98], 0.0865],
				[[-1, 0, 0.3], -0.034],
				[[0.15, -0.8, 0.55], 0.1015],
				[[0.1, -1, 0], 0.0905],
				[[0, 0, -1], 0.012],
				[[0, 1, 0], 0.02],
			],
			0.006,
		),
	);
	clay.keep(0.005, within(0.118));
	const R = 0.086;
	const bare = opening(
		[
			[0, -0.0455],
			[0.0135, -0.0435, 0.6],
			[0.0245, -0.0305, 0.2],
			[0.044, -0.0265, 0.1],
			[0.05, -0.05, 0.4],
			[0.0525, -0.075, 0.2],
			[0.066, -0.12, 0],
			[0, -0.16, 0],
		],
		R,
	);
	const guard = shape(
		both([
			[0, 0.0555, 0.2],
			[0.03, 0.0475],
			[0.066, 0.0445],
			[0.112, 0.0425, 0.3],
			[0.146, 0.034, 0.3],
			[0.152, 0.008],
			[0.143, -0.032],
			[0.12, -0.068, 0.3],
			[0.076, -0.0985, 0.1],
			[0.04, -0.12, 0],
			[0, -0.13, 0],
		]),
	);
	const inGuard: On = (p) => Math.min(guard(...wrap(p, R)), -bare(p) - 0.0012, under(p) + 0.001);
	const worn = sharp(clay);
	return {
		clay,
		mask: { mat: "cowl", thick: 0.0026 },
		stubble: 0.95,
		bare,
		hard: true,
		eyes: eye(0.035, 0.0005, 0.018, 0.0056, 0.12, 0.35),
		more: [
			on(
				"cap",
				"body",
				0.0036,
				(p) =>
					Math.min(0.05, p[1] + 0.062 - 0.25 * Math.max(0, 0.16 - wrap(p, R)[0]), Math.max(p[1] - 0.03, -p[2] - 0.002)),
				(p, _n, o) => {
					o.u *= 1.8;
					o.v *= 1.8;
					o.wear = 0.35 * smooth(0.06, 0.1, p[1]);
				},
			),
			on(
				"band",
				"cowl",
				0.0052,
				(p) => (p[1] > -0.05 && (p[2] < 0 || p[1] > 0.045) ? Math.min(0.012 - p[0], p[1] + 0.045) : -0.05),
				(p, _n, o) => {
					o.u = p[0];
					o.v = Math.atan2(p[1], p[2]) * 0.1;
					o.wear = 0.4;
				},
			),
			// (Its edge in the trim's metal, all round it.)
			on(
				"trim",
				"accent",
				0.0046,
				(p) =>
					p[1] < -0.06 && p[0] < 0.05
						? -0.05
						: Math.min(guard(...wrap(p, R)) + 0.0034, -bare(p) - 0.0012, under(p) + 0.001),
				(_p, _n, o) => {
					o.wear = 0.6;
				},
			),
			on(
				"guard",
				"iron",
				0.0062,
				inGuard,
				(p, _n, o) => {
					o.wear = Math.max(0.2, worn(p));
				},
				0.5,
			),
		],
		hem: {
			front: 1.43,
			back: 1.452,
			out: { front: 0.084, side: 0.118, back: 0.09, high: 1.452 },
			point: 0,
		},
		turn: 0.24,
	};
}

/** Vesper's face: all of it masked, smooth, the bones of it showing. */
export const VEILED: Face = {
	...MAN,
	wide: 0.84,
	long: 0.9,
	high: 0.84,
	jaw: 0.74,
	chin: 0.93,
	brow: 0.8,
	cheek: 1.1,
	nose: 0.88,
	wings: 0.3,
	lips: 0.22,
};
/** How far back in the hood it's set: the tip of its nose is no further out than the hood's edge beside it. */
const DEEP = 0.026;

/** How a hood hangs on her shoulders: pleats fanning out from the neck (0..1). */
function pleats(p: P): number {
	const a = Math.atan2(p[0], p[2] + 0.012);
	const r = Math.hypot(p[0], p[2] + 0.012);
	const wave = 0.5 + 0.5 * Math.cos(a * 8.2 + 1.3 * Math.sin(a * 2.6) + r * 14);
	return wave * wave * smooth(0.055, 0.1, r);
}

/** Vesper's: a deep hood coming to a peak over the brow, open over the shoulders, only the eyes to be seen in it. */
export function hood(): HeadDesign {
	const cloth = new Clay().add(0, egg(HEAD, [0, 0.018, -0.014], [0.088, 0.096, 0.1]));
	cloth.add(
		0.028,
		egg(HEAD, [0, -0.034, 0.006], [0.082, 0.08, 0.084]),
		egg(HEAD, [0, 0.066, 0.05], [0.04, 0.036, 0.052], [-16, 0, 0]),
	);
	// The fall of the cloth from its crown to the shoulders.
	cloth.add(
		0.03,
		loft(
			HEAD,
			[
				[-0.27, 0.17, 0.17, 0.056, 0.11, 2.1],
				[-0.215, 0.145, 0.145, 0.07, 0.11, 2.1],
				[-0.172, 0.112, 0.112, 0.074, 0.103, 2.1],
				[-0.142, 0.094, 0.094, 0.071, 0.0975, 2.1],
				[-0.108, 0.078, 0.078, 0.066, 0.0925, 2.1],
				[-0.066, 0.0765, 0.0765, 0.058, 0.0925, 2.1],
				[-0.02, 0.079, 0.079, 0.051, 0.0965, 2],
				[0.03, 0.068, 0.068, 0.038, 0.083, 2],
			],
			0.02,
		),
	);
	// Its edge, from the peak down round the face to under the chin, and how thick a roll that is. (Behind its edge the
	// cloth goes on back to the crown: the mouth of the hood is as deep as the face is set.)
	const edge = [
		onHead(0, 0.086, 0.079),
		onHead(0.022, 0.08, 0.0775),
		onHead(0.051, 0.056, 0.0725),
		onHead(0.0705, 0.014, 0.068),
		onHead(0.072, -0.03, 0.0645),
		onHead(0.053, -0.078, 0.061),
		onHead(0.02, -0.108, 0.061),
	];
	const roll = [0.0085, 0.0085, 0.009, 0.0095, 0.0105, 0.011, 0.012];
	cloth.add(
		0.022,
		cord(
			edge.map(([x, y, z]) => [x, y, z - 0.014] as P),
			roll.map((r) => r * 0.96),
		),
	);
	cloth.add(0.012, cord(edge, roll));
	const fold = (radii: number[], ...at: P[]) =>
		cloth.add(
			0.016,
			cord(
				at.map((p) => onHead(...p)),
				radii,
			),
		);
	fold(
		[0.003, 0.0075, 0.008, 0.0085, 0.009, 0.005],
		[0.028, 0.088, 0.03],
		[0.064, 0.05, 0],
		[0.079, -0.006, -0.02],
		[0.076, -0.066, -0.024],
		[0.09, -0.135, -0.01],
		[0.112, -0.165, -0.004],
	);
	fold(
		[0.003, 0.0075, 0.0085, 0.0085, 0.009, 0.005],
		[0.02, 0.094, -0.012],
		[0.052, 0.058, -0.055],
		[0.058, 0, -0.078],
		[0.055, -0.07, -0.076],
		[0.068, -0.13, -0.076],
		[0.082, -0.16, -0.08],
	);
	fold(
		[0.003, 0.007, 0.0085, 0.009, 0.005],
		[0, 0.075, -0.072],
		[0.014, 0.03, -0.0985],
		[0.022, -0.04, -0.0955],
		[0.02, -0.11, -0.0935],
		[0.03, -0.155, -0.101],
	);
	fold(
		[0.002, 0.0065, 0.008, 0.008, 0.004],
		[0.073, 0.012, 0.046],
		[0.081, -0.036, 0.026],
		[0.077, -0.088, 0.018],
		[0.088, -0.13, 0.026],
		[0.096, -0.16, 0.036],
	);
	// (Gathered under the chin, and out over the collarbone.)
	fold(
		[0.0085, 0.0085, 0.008, 0.004],
		[0, -0.121, 0.069],
		[0.03, -0.121, 0.063],
		[0.062, -0.134, 0.044],
		[0.084, -0.156, 0.034],
	);
	fold([0.0065, 0.0065, 0.003], [0, -0.15, 0.074], [0.03, -0.149, 0.069], [0.062, -0.17, 0.056]);
	// The way in, from the front.
	const arch = shape(
		both([
			[0, 0.083, 0.1],
			[0.022, 0.071, 0.8],
			[0.048, 0.041],
			[0.062, 0.002],
			[0.0595, -0.04],
			[0.041, -0.078],
			[0.014, -0.1],
			[0, -0.103],
		]),
	);
	cloth.cut(0.005, { c: onHead(0, 0, 0.07), r: 0.15, f: (x, y, z) => smax(-arch(x, y - HEAD_AT), 0.008 - z, 0.012) });
	// The face, set back in it. (Only the front of the head: set back whole, it would come out through the back.)
	const face = skull(VEILED);
	const set = new Clay().add(0, {
		c: onHead(0, 0.002, -DEEP),
		r: 0.14,
		f: (x, y, z) => face.f(x, y - 0.002, z + DEEP),
	});
	set.cut(0.01, { c: HEAD.o, r: 0.4, f: (_x, _y, z) => z + 0.03 });
	// (Blended enough that the mesh can follow the crease where the face meets the lining.)
	const clay = new Clay().add(0, cloth).add(0.01, set);
	const isFace: On = (p) => cloth.f(p[0], p[1] + HEAD_AT, p[2]) - set.f(p[0], p[1] + HEAD_AT, p[2]);
	// (The hood within what clearance allows a head, down to the neck; below that it's on the shoulders.)
	const room = (y: number): number => {
		const t = 1.5355 - y;
		return t <= 0 ? 0 : t < 0.03 ? (t * t) / 0.06 : t - 0.015;
	};
	clay.keep(0.006, {
		c: HEAD.o,
		r: 0.3,
		f: (x, y, z) => (Math.hypot(x, y - HEAD_AT, z) - 0.1196 - 2 * room(y)) * 0.7,
	});
	return {
		clay,
		cloth: true,
		mask: {
			mat: "cloak",
			thick: (p) =>
				0.0006 +
				smooth(1.5, 1.455, p[1]) * (0.0026 + 0.0095 * pleats(p) * smooth(0.088, 0.118, Math.hypot(p[0], p[2] + 0.012))),
			paint: (p, _n, w) => {
				// (Hemmed round the face, and along its foot.)
				w.alt = 0.0105 - Math.abs(arch(p[0], p[1])) - 3 * Math.max(0, 0.035 - p[2]);
				// (Greyer toward its foot, from the street.)
				const k = 1 - 0.16 * smooth(1.5, 1.41, p[1] + HEAD_AT);
				w.tint = [k, k * 0.985, k * 0.96];
				w.wear = 0.1 + 0.3 * smooth(0.07, 0.11, p[1]);
			},
		},
		turn: 0.28,
		eyes: eye(0.029, 0.0035, 0.0165, 0.005, 0.27),
		more: [
			on(
				"inside",
				"veil",
				0,
				(p) => {
					// (The face, and the lining from a little way in: its edge is further forward at the peak than beside the face.)
					if (p[2] < 0) return -0.05;
					const rim = 0.0615 + 0.0175 * smooth(-0.01, 0.086, p[1]);
					return Math.max(isFace(p) + 0.0055, Math.min(arch(p[0], p[1]) + 0.0105, rim - 0.011 - p[2], p[2] - 0.002));
				},
				(p, _n, w) => {
					w.u = p[0];
					w.v = p[1];
					// (In the hood's shade: darker the further up under it, and out to its sides.)
					const k = 0.22 + 0.78 * smooth(0.006, 0.036, arch(p[0], p[1])) * smooth(0.075, 0.022, p[1]);
					w.tint = [k, k, k];
				},
			),
		],
		hem: {
			front: 1.404,
			back: 1.404,
			out: { front: 0.082, side: 0.172, back: 0.142, high: 1.412 },
			point: 0.03,
		},
	};
}
