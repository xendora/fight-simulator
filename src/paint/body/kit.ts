import { type Bind, boneAt } from "../../anim/bones";
import { topEdge } from "../../anim/cape";
import { type HandShape, WRIST } from "../../anim/hands";
import { clamp, dot, mix, type P, smooth, sub } from "../../anim/points";
import { BODY } from "../../anim/skeleton";
import { alongArm, alongLeg } from "./carry";
import { Clay, cord, egg, type Field, loft, out, type Section, type Shape, WORLD } from "./clay";
import { type Brush, type Carry, type Layer, type Paint, type Piece, TURN } from "./dress";
import { handOf } from "./ends";
import type { Form } from "./form";
import { both, type Dot, shape } from "./outline";
import { halfLines, lines } from "./skin";

/**
 * What a suit is put together from: where a point is on each part of a body, the skin's own pieces (trunk and limbs, an
 * arm's end, a boot) and the things laid on them (a belt, an emblem, a yoke for a cape).
 */

const Q = Math.PI / 2;
/** Round a limb the texture is laid as if it were this far round (metres). */
const ROUND = TURN / (Math.PI * 2);

/** How far apart two angles are (radians). */
export const apart = (a: number, b: number): number => {
	const d = Math.abs(a - b) % (Math.PI * 2);
	return d > Math.PI ? Math.PI * 2 - d : d;
};
/** How far round it is from one angle to another, one way or the other. */
const round = (a: number, from: number): number => {
	const d = a - from;
	return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d;
};

export interface Kit {
	form: Form;
	bind: Bind;
	/** How wide they are, 1 for Kestrel. */
	w: number;
	/** Down the arm (metres from the shoulder) and round it: 0 its front (the elbow's crease), a quarter turn its outside. */
	arm: (p: P) => [t: number, a: number];
	leg: (p: P) => [t: number, a: number];
	/** Round the trunk: 0 the front, a quarter turn its left side, a half turn the back. */
	trunk: (p: P) => number;
	/** More than 0 on an arm (or a leg), less on the trunk. */
	onArm: Field;
	onLeg: Field;
}

/** So many of the last places a field was asked about are kept (a power of two). */
const KEPT = 1 << 14;

/** The same field, which needn't work out again what it was asked a while ago: layer after layer asks about the same points. */
function kept(f: Field): Field {
	const was = new Float64Array(KEPT * 4).fill(Number.NaN);
	return (x, y, z) => {
		const mixed = Math.imul(x * 1e5, 73856093) ^ Math.imul(y * 1e5, 19349663) ^ Math.imul(z * 1e5, 83492791);
		const at = ((mixed ^ (mixed >>> 15)) & (KEPT - 1)) * 4;
		if (was[at] === x && was[at + 1] === y && was[at + 2] === z) return was[at + 3] as number;
		const v = f(x, y, z);
		was[at] = x;
		was[at + 1] = y;
		was[at + 2] = z;
		was[at + 3] = v;
		return v;
	};
}

export function kitOf(form: Form): Kit {
	const { bind, trunk, arm, leg } = form;
	const { arm: A, fore: R, thigh: T, shin: N } = bind;
	const shell = new Clay().add(0, trunk).add(0.024, form.neck);
	return {
		form,
		bind,
		w: bind.b / 0.92,
		arm: (p) => {
			const t = alongArm(bind, p);
			const k = smooth(0.25, 0.33, t);
			const d = sub(p, bind.shoulder);
			return [t, Math.atan2(dot(d, A.x), mix(dot(d, A.z), dot(sub(p, bind.elbow), R.z), k))];
		},
		leg: (p) => {
			const t = alongLeg(bind, p);
			const k = smooth(0.38, 0.46, t);
			const d = sub(p, bind.hip);
			const e = sub(p, bind.knee);
			return [t, Math.atan2(mix(dot(d, T.x), dot(e, N.x), k), mix(dot(d, T.z), dot(e, N.z), k))];
		},
		trunk: (p) => Math.atan2(p[0], p[2]),
		onArm: kept((x, y, z) => (y > 0.85 && x > 0.05 ? clamp(shell.f(x, y, z) - arm.f(x, y, z), -0.05, 0.05) : -0.05)),
		onLeg: kept((x, y, z) => (y < 1 ? clamp(trunk.f(x, y, z) - leg.f(x, y, z), -0.05, 0.05) : -0.05)),
	};
}

/** Lays the texture on the trunk: round it and up it; between the legs, where it's level, across and from front to back. */
export function lay(k: Kit, p: P, o: Paint): void {
	const s = smooth(0.875, 0.835, p[1]) * smooth(0.075, 0.03, p[0]);
	o.u = k.trunk(p) * 0.15 * (1 - s) + p[0] * 1.25 * s;
	o.v = p[1] + s * Math.min(0, Math.abs(p[2]) - 0.07);
}

/** Round the trunk to the side panel's middle: down from under the arm to the hip. */
const flank = (y: number) => 1.72 + 0.16 * smooth(1.1, 1.32, y);
/** Round an arm and a leg to the seam down each. */
const ARM_SEAM = -Q * 1.25;
const LEG_SEAM = Q * 1.05;

/** The suit's own cloth over trunk, arms and legs, its seams down the sides. */
export function cloth(k: Kit): Layer[] {
	return [
		{
			name: "suit",
			mat: "body",
			thick: 0,
			paint: (p, _n, o) => {
				lay(k, p, o);
				// (The side panel: not between the legs, where that angle comes round too.)
				o.side = p[0] < 0.07 * k.w ? 1 : Math.max(Math.abs(k.trunk(p) - flank(p[1])) * 0.15, p[1] - 1.33);
				o.front = Math.abs(p[0]);
				o.wear = 0.12 * smooth(1.36, 1.42, p[1]);
			},
		},
		{
			name: "sleeve",
			mat: "body",
			thick: 0,
			edge: k.onArm,
			paint: roundArm(k, (_p, _n, o, t, a) => {
				o.side = apart(a, ARM_SEAM) * 0.045;
				o.wear = 0.5 * smooth(0.24, 0.29, t) * smooth(0.34, 0.29, t) * smooth(1, 2.2, Math.abs(a));
			}),
		},
		{
			name: "leg",
			mat: "body",
			thick: 0,
			edge: k.onLeg,
			paint: roundLeg(k, (_p, _n, o, t, a) => {
				o.side = apart(a, LEG_SEAM) * 0.075;
				o.front = apart(a, 0) * 0.075;
				o.wear = 0.6 * smooth(0.38, 0.41, t) * smooth(0.46, 0.43, t) * smooth(1.1, 0.2, Math.abs(a));
			}),
		},
	];
}

/** Nowhere near a line: there's none to cut along. */
const NONE = Number.NaN;
const near = (d: number, most: number) => (Math.abs(d) < most ? d : NONE);

/**
 * The skin of trunk, arms and legs, as far down the legs as `leg` (metres). `collar`: what comes down over it from the head,
 * more than 0 inside that; it goes on under there for `under` metres.
 */
export function bodyPiece(
	k: Kit,
	layers: Layer[],
	o: { leg: number; collar: Field; under: number; want: Field },
): Piece {
	const { bind } = k;
	/** As far down the arms as this. */
	const arm = 0.4;
	const cell = 0.0225;
	return {
		name: "body",
		seams: [
			(x, y, z) =>
				y < 1.33 && x > 0.07 * k.w && k.onArm(x, y, z) < 0 && k.onLeg(x, y, z) < 0
					? near((Math.atan2(x, z) - flank(y)) * 0.15, 0.05)
					: NONE,
			(x, y, z) => (k.onArm(x, y, z) > 0 ? near(round(k.arm([x, y, z])[1], ARM_SEAM) * 0.045, 0.03) : NONE),
			(x, y, z) => (k.onLeg(x, y, z) > 0 ? near(round(k.leg([x, y, z])[1], LEG_SEAM) * 0.075, 0.05) : NONE),
		],
		clay: k.form.all.f,
		lattice: {
			x: halfLines(Math.max(bind.elbow[0], bind.fist[0]) + 0.09, cell),
			y: lines(0.89 - o.leg * 0.985 - 0.05, 1.54, (v) => (v > 1.0 ? cell : cell * 1.12)),
			z: lines(-0.21, 0.23, cell),
		},
		ends: (x, y, z) => {
			if (y > 1.4) return Math.min(1.5 - y, o.under - o.collar(x, y, z));
			const under = y < 1.36 ? 0.1 : Math.min(0.1, o.under - o.collar(x, y, z));
			if (x > bind.elbow[0] - 0.1 && y > 0.8) return Math.min(under, arm - k.arm([x, y, z])[0]);
			if (y < 0.62) return Math.min(0.1, o.leg - k.leg([x, y, z])[0]);
			return under;
		},
		turn: 0.27,
		least: 0.0125,
		want: o.want,
		layers,
		even: 3,
	};
}

/** How far down the arm (metres from the shoulder) its wrist is: that's where a gauntlet ends, and the hand in it turns. */
export const wristAt = ({ bind }: Kit): number => BODY.upperArm + BODY.forearm - WRIST * bind.b;

/** The end of an arm (a gauntlet) from `cuff` down to the wrist. */
export function armPiece(k: Kit, cuff: (a: number) => number, layers: Layer[]): Piece {
	const { bind, form } = k;
	const [fx, fy, fz] = bind.fist;
	const [ex, ey, ez] = bind.elbow;
	const cell = 0.0135;
	const wrist = wristAt(k);
	return {
		name: "arm",
		clay: new Clay().add(0, form.arm).add(0.02, form.fist).f,
		lattice: {
			x: lines(ex - 0.12, fx + 0.1, cell),
			y: lines(fy - 0.11, ey + 0.1, cell),
			z: lines(ez - 0.09, fz + 0.11, cell),
		},
		ends: (x, y, z) => {
			const [t, a] = k.arm([x, y, z]);
			return t > 0.2 ? Math.min(t - cuff(a), wrist - t) : -0.1;
		},
		hem: 0.007,
		turn: 0.33,
		least: 0.007,
		even: 1,
		layers,
	};
}

/** A hand of one shape, all of it on that shape's own bone: its wrist is in the end of the gauntlet, and turns there. */
export function handPiece(k: Kit, shape: HandShape, layers: Layer[]): Piece {
	const { bind, form } = k;
	const big = form.fig.hand;
	const clay = handOf(bind, big, shape);
	const bone = boneAt(`${shape}L`);
	// (Fingers are thin: cells as fine as they need, and none of them halved after that. A big hand in no more of them than a
	// small one.)
	const cell = 0.0096 * Math.max(1, big);
	const box = [-0.1, 0.05].flatMap((x) =>
		[-0.105, 0.155].flatMap((y) =>
			[-0.065, 0.095].map((z) => out({ ...bind.fore, o: bind.fist }, [x * big, y * big, z * big])),
		),
	);
	const along = (i: 0 | 1 | 2) => lines(Math.min(...box.map((p) => p[i])), Math.max(...box.map((p) => p[i])), cell);
	return {
		name: shape,
		clay: clay.f,
		around: new Clay().add(0, form.arm).add(0, clay).f,
		carry: (_p, w) => {
			w.fill(0);
			w[bone] = 1;
		},
		lattice: { x: along(0), y: along(1), z: along(2) },
		ends: () => 1,
		turn: 3,
		least: 1,
		even: 0,
		layers,
	};
}

/** The end of a leg (a boot) from `top` down; none of it's higher than `high`. */
export function bootPiece(k: Kit, top: (a: number) => number, high: number, layers: Layer[]): Piece {
	const { bind, form } = k;
	const [ax] = bind.ankle;
	const cell = 0.017;
	return {
		name: "boot",
		clay: new Clay().add(0, form.leg).add(0.02, form.foot).f,
		lattice: {
			x: lines(ax - 0.13, ax + 0.14, cell),
			y: lines(-0.012, high, (v) => (v < 0.13 ? cell * 0.9 : cell * 1.15)),
			z: lines(-0.2, 0.19, cell),
		},
		ends: (x, y, z) => {
			const [t, a] = k.leg([x, y, z]);
			return y > high + 0.05 ? -0.1 : Math.min(0.1, t - top(a));
		},
		hem: 0.007,
		turn: 0.32,
		least: 0.0095,
		even: 2,
		layers,
	};
}

/** Painting round a limb: `more` is told how far down it a point is, and how far round. */
type Along = (p: P, n: P, o: Paint, t: number, a: number) => void;
const roundLimb =
	(where: (p: P) => [number, number], more?: Along): Brush =>
	(p, n, o) => {
		const [t, a] = where(p);
		o.u = a * ROUND;
		o.v = -t;
		more?.(p, n, o, t, a);
	};
export const roundArm = (k: Kit, more?: Along): Brush => roundLimb(k.arm, more);
export const roundLeg = (k: Kit, more?: Along): Brush => roundLimb(k.leg, more);

/** The emblem: a badge with a raised rim, `size` across, its middle `y` high. `half` is the left half of its outline, for a size of 1. */
export function emblem(half: readonly Dot[], size: number, y: number): { layers: Layer[]; want: Field } {
	const f = shape(both(half.map(([px, py, s]) => [px * size, py * size, s ?? 1])));
	const edge: Field = (x, yy, z) => (z > 0 ? f(x, yy - y) : -0.05);
	const paint =
		(wear: number, tint: P): Brush =>
		(p, _n, o) => {
			o.u = p[0];
			o.v = p[1];
			o.wear = wear;
			o.tint = tint;
		};
	return {
		layers: [
			{ name: "badge rim", mat: "accent", thick: 0.0036, roll: 0.6, edge, paint: paint(0.65, [1, 1, 1]) },
			{
				name: "badge",
				mat: "accent",
				thick: 0.0016,
				roll: 0.3,
				edge: (x, yy, z) => edge(x, yy, z) - 0.0052,
				paint: paint(0.15, [0.62, 0.6, 0.56]),
			},
		],
		want: (x, yy, z) => {
			if (z < 0 || Math.abs(yy - y) > size * 0.6 || x > size * 0.6) return 1;
			const d = f(x, yy - y);
			return d > -0.004 && d < 0.009 ? 0.0052 : 1;
		},
	};
}

interface Belt {
	/** How high its middle is, how deep it is, how much higher it is in front than behind, and how thick. */
	y: number;
	high: number;
	tilt: number;
	thick: number;
	mat: string;
	/** Its buckle: the left half of its outline, and how far it stands out from the belt. */
	buckle: { half: readonly Dot[]; thick: number };
}

/** A belt: a stiff band round the waist, standing off the muscle, with a buckle in front. */
export function belt(k: Kit, o: Belt): Piece {
	const rows = k.form.fig.trunk;
	// (Round the outside of everything there: never in under the muscle.)
	const ring = (y: number): Section => {
		const i = Math.max(
			1,
			rows.findIndex((r) => r[0] > y),
		);
		const [a, b] = [rows[i - 1] as (typeof rows)[number], rows[i] as (typeof rows)[number]];
		const s = clamp((y - a[0]) / (b[0] - a[0]), 0, 1);
		const half = mix(a[1], b[1], s) + 0.0075 * k.w;
		return [y, half, half, mix(a[2], b[2], s) + 0.0085 + 0.004 * k.form.fig.cut, mix(a[3], b[3], s) + 0.0105, 2.3];
	};
	const clay = new Clay()
		.add(0, loft(WORLD, [o.y - 0.09, o.y - 0.045, o.y, o.y + 0.045, o.y + 0.09].map(ring), 0.02))
		.add(0.02, k.form.all);
	const buckle = shape(both(o.buckle.half));
	const inBuckle: Field = (x, y, z) => (z > 0 ? buckle(x, y - o.y - o.tilt * z) : -0.05);
	return {
		name: "belt",
		clay: clay.f,
		lattice: { x: halfLines(0.24, 0.02), y: lines(o.y - 0.08, o.y + 0.08, 0.0125), z: lines(-0.16, 0.18, 0.02) },
		ends: (x, y, z) => Math.max(o.high / 2 - Math.abs(y - o.y - o.tilt * z), inBuckle(x, y, z)),
		hem: 0.03,
		turn: 0.24,
		least: 0.01,
		want: (x, y, z) => (z > 0 && x < 0.07 && Math.abs(inBuckle(x, y, z)) < 0.004 ? 0.0055 : 1),
		even: 2,
		layers: [
			{
				name: "belt",
				mat: o.mat,
				thick: o.thick,
				roll: 0.85,
				paint: (p, _n, w) => {
					w.u = k.trunk(p) * 0.15;
					w.v = p[1];
					w.wear = 0.35;
				},
			},
			{
				name: "buckle",
				mat: "accent",
				thick: o.thick + o.buckle.thick,
				roll: 0.8,
				edge: inBuckle,
				paint: (p, _n, w) => {
					w.u = p[0];
					w.v = p[1];
					w.wear = 0.55;
				},
			},
		],
	};
}

/** The line their cape hangs from, behind the shoulders (see `Cape.pin`), wrapped in cloth: the left half of it, from the middle. */
export function capeLine({ bind, cape }: Form): Shape {
	const line = topEdge({ ...cape, bulk: bind.b, flesh: "skin" }, 25)
		.slice(0, 13)
		.reverse();
	return cord(
		[0, 6, 9, 11, 12].map((n): P => {
			const { side, up, back } = line[n] as (typeof line)[number];
			return [side, bind.shoulder[1] + up, -back];
		}),
		[0.0115, 0.0115, 0.01, 0.007, 0.002],
	);
}

/**
 * The yoke of a cape: its own cloth over the shoulders, from a clasp each side of the neck (`clasp` its size, `out` how far
 * out it is) back to the line the cape hangs from, which it hides.
 */
export function yoke(
	k: Kit,
	collar: Field,
	carry: Carry,
	o: { out: number; clasp: { r: number; thick: number } },
): Piece {
	const { bind, form, w } = k;
	const y0 = bind.shoulder[1] + 0.03;
	const clay = new Clay().add(0, new Clay().add(0, form.trunk).add(0.024, form.neck).add(0.034, form.arm));
	clay.add(0.05, capeLine(form));
	clay.add(0.04, egg(WORLD, [0.1 * w, 1.408, -0.052], [0.075 * w, 0.022, 0.05]));
	// (It spans the dip between the shoulder blades, as cloth does.)
	clay.add(0.04, egg(WORLD, [0, 1.388, -0.072], [0.075 * w, 0.055, 0.0445]));
	/** Round the neck: how far round from the front, and how far out. */
	const at = (x: number, z: number): [a: number, r: number] => [Math.atan2(x, z + 0.012), Math.hypot(x, z + 0.012)];
	/** The cloth's surface straight under a place on the plan. */
	const on = (a: number, r: number): P => {
		const x = Math.sin(a) * r;
		const z = Math.cos(a) * r - 0.012;
		let y = 1.5;
		while (y > 1.25 && clay.f(x, y, z) > 0) y -= 0.001;
		return [x, y, z];
	};
	// The strap: along a line over the shoulder, widening from a round end under the clasp.
	const from = 0.62;
	const start = from + 0.2;
	const along = Array.from({ length: 8 }, (_, i) => {
		const t = i / 7;
		return {
			p: on(start + (1.95 - start) * t, (o.out + 0.036 * smooth(0, 0.8, t)) * w),
			half: 0.0225 + 0.046 * w * smooth(0.05, 0.85, t),
		};
	});
	const clip = (along[0] as { p: P }).p;
	const strap = (x: number, y: number, z: number): number => {
		let best = -0.05;
		for (let i = 0; i < along.length - 1; i++) {
			const a = along[i] as { p: P; half: number };
			const b = along[i + 1] as { p: P; half: number };
			const [ex, ey, ez] = sub(b.p, a.p);
			const [px, py, pz] = [x - a.p[0], y - a.p[1], z - a.p[2]];
			const t = clamp((px * ex + py * ey + pz * ez) / (ex * ex + ey * ey + ez * ez), 0, 1);
			best = Math.max(best, a.half + (b.half - a.half) * t - Math.hypot(px - ex * t, py - ey * t, pz - ez * t));
		}
		return best;
	};
	const inClasp: Field = (x, y, z) => o.clasp.r - Math.hypot(x - clip[0], y - clip[1], z - clip[2]);
	const chest = boneAt("chest");
	return {
		name: "yoke",
		clay: clay.f,
		// Behind, it goes with the chest and not with the shoulders, as the line the cape hangs from does.
		carry: (p, s) => {
			carry(p, s);
			const u = smooth(1.35, 1.95, at(p[0], p[2])[0]);
			for (let i = 0; i < s.length; i++) s[i] = (s[i] as number) * (1 - u);
			s[chest] = (s[chest] as number) + u;
		},
		lattice: {
			x: halfLines(0.27 * Math.max(1, w), 0.0155),
			y: lines(1.33, 1.5, 0.014),
			z: lines(-0.15, 0.13, 0.0155),
		},
		ends: (x, y, z) => {
			// (Behind, down to just under the cape's line.)
			const back = Math.min(y - (y0 - 0.026), 0.05);
			return Math.min(mix(strap(x, y, z), back, smooth(1.75, 2.15, at(x, z)[0])), 0.017 - collar(x, y, z));
		},
		hem: 0.016,
		turn: 0.24,
		least: 0.01,
		want: (x, y, z) => (Math.abs(inClasp(x, y, z)) < 0.006 ? 0.0048 : 1),
		even: 2,
		layers: [
			{
				name: "yoke",
				mat: "cloak",
				thick: (p) => {
					const [a, r] = at(p[0], p[2]);
					// Soft rolls running round from the clasp to the back, and there hanging from shoulder to shoulder.
					const behind = smooth(1.6, 2.2, a);
					const down = r - 0.085 * w + behind * (y0 - p[1] + (1.5 * p[0] * p[0]) / w);
					const wave = 0.5 + 0.5 * Math.cos((down * Math.PI * 2) / 0.042 + 0.9 * Math.sin(a * 1.5));
					return 0.0042 + 0.0045 * (1 + 0.5 * behind) * wave * wave * smooth(from + 0.1, from + 0.7, a);
				},
				roll: 0.8,
				paint: (p, _n, s) => {
					s.u = at(p[0], p[2])[0] * 0.12;
					s.v = p[1] - p[2];
					s.wear = 0.25;
				},
			},
			{
				name: "clasp",
				mat: "accent",
				thick: o.clasp.thick + 0.004,
				roll: 0.9,
				edge: inClasp,
				paint: (p, _n, s) => {
					s.u = p[0] + 0.31;
					s.v = p[2] + 0.17;
					s.wear = 0.5;
				},
			},
		],
	};
}
