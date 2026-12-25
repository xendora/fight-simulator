import { boneAt } from "../../anim/bones";
import { add, cross, dot, type Frame, lerp, mix, mul, type P, smooth, sub, unit } from "../../anim/points";
import { GEAR, type GearName } from "../../content/gear";
import { bump, type Field, facing, out } from "./clay";
import type { Carry } from "./dress";
import { HEAD_AT, onHead } from "./face";
import type { Form } from "./form";
import { heronsHead, nightjarsHead, rampartsHead } from "./gearHeads";
import type { HeadDesign } from "./heads";
import type { Plate } from "./plates";

/**
 * What the ladder's opponents wear over a hero's body (see `GEAR`): each a few plates laid on it, and for some of them a head
 * of their own. All of it's in the pose a body is made in, the left half and its mirror.
 */
export interface Made {
	head?: () => HeadDesign;
	plates: (form: Form) => Plate[];
}

/** Goes with these bones, so much with each. */
const go = (...bones: (string | readonly [string, number])[]): Carry => {
	const list = bones.map((b) => (typeof b === "string" ? ([b, 1] as const) : b));
	return (_p, w) => {
		w.fill(0);
		for (const [name, much] of list) w[boneAt(name)] = much;
	};
};
const HEAD = go("head");
const CHEST = go("chest");
/** (Along the middle of the forearm, where it's half way through its twist.) */
const FORE = go("foreMidL");
const SHIN = go("shinL");

/** A place on a limb: so far down it, so far round (degrees: 0 its front, 90 the outside, 180 behind), and so far out from its middle. */
const round = (f: Frame, y: number, turn: number, r: number): P => {
	const a = (turn * Math.PI) / 180;
	return out(f, [Math.sin(a) * r, y, Math.cos(a) * r]);
};
const way = (f: Frame, p: P): P => sub(out(f, p), f.o);

/** The same limb, looked at from another side: what was outside (x) is so far round it now (degrees, as for `round`). */
const turnedTo = (f: Frame, turn: number): Frame => {
	const a = ((turn - 90) * Math.PI) / 180;
	return {
		...f,
		x: sub(mul(f.x, Math.cos(a)), mul(f.z, Math.sin(a))),
		z: add(mul(f.z, Math.cos(a)), mul(f.x, Math.sin(a))),
	};
};

/** Something stiff: with anything in its way it's pushed in, all of it, and doesn't fold (see `Plate.gives`). */
const stiff = (lot: string, both = false): Plate["gives"] => ({ with: lot, both, much: () => 1 });

/** Something long that comes to a point: a flame, a feather. From its root, `long` the way it goes, bent more and more by `bend`. */
interface Tongue {
	root: P;
	way: P;
	/** Across it (it's turned square to the way it goes), and half as wide as this at its root. */
	side: P;
	wide: number;
	long: number;
	bend?: P;
	/** How full it is: 1 narrows evenly to its point, more keeps its width longer. */
	full?: number;
	thick?: number;
	/** How thick it still is at its tip, as a share of that. */
	left?: number;
	mat: string;
	on: Carry;
	one?: boolean;
	/** Those it folds down with, and on both sides of the head at once? */
	lot: string;
	both?: boolean;
	tint?: readonly [root: P, tip: P];
	cols?: number;
	rows?: number;
	edge?: number;
}
const WHITE: P = [1, 1, 1];
function tongue(name: string, t: Tongue): Plate {
	const along = unit(t.way);
	const side = unit(sub(t.side, mul(along, dot(t.side, along))));
	const bend = t.bend ?? [0, 0, 0];
	const full = t.full ?? 1.7;
	const [root, tip] = t.tint ?? [WHITE, WHITE];
	const thick = t.thick ?? 0.011;
	return {
		name,
		mat: t.mat,
		at: (u, v) =>
			add(
				add(t.root, mul(side, (2 * u - 1) * t.wide * Math.max(0, 1 - v ** full))),
				add(mul(along, t.long * v), mul(bend, v * v)),
			),
		thick: (_u, v) => thick * mix(1, t.left ?? 0.35, Math.sqrt(v)),
		cols: t.cols ?? 1,
		rows: t.rows ?? 4,
		edge: t.edge ?? 0.0045,
		carry: t.on,
		one: t.one,
		gives: { with: t.lot, both: t.both },
		paint: (o, _u, v) => {
			o.tint = lerp(root, tip, smooth(0, 0.75, v));
			o.wear = 0.2 + 0.5 * v;
		},
	};
}

/** The line over the middle of a head from the brow to the nape, a little under what's on it, and the way out from it there. */
const CROWN: readonly P[] = [
	[0, 0.036, 0.082],
	[0, 0.078, 0.058],
	[0, 0.099, 0.012],
	[0, 0.095, -0.042],
	[0, 0.063, -0.086],
	[0, 0.022, -0.1],
];
function crown(t: number): { at: P; out: P } {
	const k = Math.min(CROWN.length - 1.001, Math.max(0, t * (CROWN.length - 1)));
	const i = Math.floor(k);
	const [a, b] = [CROWN[i] as P, CROWN[i + 1] as P];
	const go = unit(sub(b, a));
	const at = lerp(a, b, k - i);
	return { at: onHead(...at), out: [0, -go[2], go[1]] };
}

/**
 * Down the skin of a body from a place on it, straight out the way it's `heading` (level) and never round to either side of
 * that, a step at a time: where that goes, and how the skin faces there.
 */
function drape(f: Field, from: P, heading: P, steps: number, step: number): { p: P; n: P }[] {
	const list: { p: P; n: P }[] = [];
	const aside: P = [heading[2], 0, -heading[0]];
	let p = from;
	for (let i = 0; i <= steps; i++) {
		const n: P = [0, 0, 0];
		let up: P = [0, 1, 0];
		for (let k = 0; k < 4; k++) {
			facing(f, ...p, n, 0.008);
			up = unit(sub(n, mul(aside, dot(n, aside))));
			p = sub(p, mul(up, f(...p)));
		}
		list.push({ p, n: up });
		// (Square to that, the way that goes out or down.)
		p = add(p, mul(cross(aside, up), step));
	}
	return list;
}

const FIRE = [
	[1, 0.36, 0.2],
	[1, 1, 0.82],
] as const satisfies readonly [P, P];

/** Tinder: tongues of flame along the head and off the shoulders, and flaring off the tops of the gauntlets and the boots. */
function flames({ bind }: Form): Plate[] {
	const list: Plate[] = [];
	// (All of them up, as flames go, and leaning back.)
	for (const [i, [t, long, wide, back]] of (
		[
			[0.08, 0.075, 0.023, 0.34],
			[0.24, 0.118, 0.033, 0.46],
			[0.43, 0.15, 0.038, 0.44],
			[0.63, 0.142, 0.038, 0.38],
			[0.83, 0.108, 0.031, 0.26],
		] as const
	).entries()) {
		const { at, out: from } = crown(t);
		list.push(
			tongue(`flame ${i}`, {
				root: sub(at, mul(from, 0.008)),
				way: add(mul(from, 0.35), [0, 1, -back]),
				side: [0, 0, 1],
				wide,
				long,
				bend: [0, 0.012, -0.03 + 0.05 * (i % 2)],
				mat: "accent",
				on: HEAD,
				one: true,
				lot: "crest",
				thick: 0.036,
				left: 0.12,
				edge: 0.014,
				rows: 5,
				tint: FIRE,
			}),
		);
	}
	for (const [i, [x, y, z, long, wide]] of (
		[
			[0.038, 0.084, 0.034, 0.08, 0.024],
			[0.046, 0.09, -0.012, 0.112, 0.03],
			[0.045, 0.082, -0.06, 0.1, 0.027],
			[0.07, 0.054, -0.024, 0.074, 0.025],
		] as const
	).entries())
		list.push(
			tongue(`side flame ${i}`, {
				root: onHead(x, y - 0.006, z),
				way: [0.42, 1, -0.42],
				side: [-0.25, 0, 1],
				wide,
				long,
				bend: [-0.022, 0.012, i % 2 ? 0.012 : -0.026],
				mat: "accent",
				on: HEAD,
				lot: "side flames",
				thick: 0.026,
				left: 0.15,
				edge: 0.01,
				tint: FIRE,
			}),
		);
	const off = (
		f: Frame,
		y: number,
		turns: readonly (readonly [number, number, number])[],
		r: number,
		on: Carry,
		name: string,
	) => {
		for (const [i, [turn, long, wide]] of turns.entries()) {
			const a = (turn * Math.PI) / 180;
			const from = way(f, [Math.sin(a), 0, Math.cos(a)]);
			list.push(
				tongue(`${name} ${i}`, {
					root: round(f, y, turn, r),
					way: add(mul(f.y, -1), mul(from, 0.32)),
					side: way(f, [Math.cos(a), 0, -Math.sin(a)]),
					wide,
					long,
					bend: add(mul(from, 0.035), mul(f.y, -0.01)),
					mat: "accent",
					on,
					lot: name,
					thick: 0.02,
					left: 0.2,
					edge: 0.008,
					tint: FIRE,
				}),
			);
		}
	};
	for (const [i, [z, long, wide, back]] of (
		[
			[0.044, 0.1, 0.027, 0.05],
			[0.002, 0.148, 0.034, 0.3],
			[-0.044, 0.122, 0.031, 0.62],
		] as const
	).entries())
		list.push(
			tongue(`shoulder flame ${i}`, {
				root: add(bind.shoulder, [0.016 + 0.006 * (i % 2), 0.034, z]),
				way: [0.5, 1, -back],
				side: [-0.3, 0.1, 1],
				wide,
				long,
				bend: [-0.028, 0.02, -0.012],
				mat: "accent",
				on: go(["clavL", 0.65], ["upperL", 0.35]),
				lot: "shoulder flames",
				thick: 0.026,
				left: 0.15,
				edge: 0.01,
				tint: FIRE,
			}),
		);
	off(
		bind.fore,
		0.115,
		[
			[56, 0.115, 0.026],
			[98, 0.17, 0.033],
			[142, 0.16, 0.031],
		],
		0.051,
		FORE,
		"cuff flame",
	);
	off(
		bind.shin,
		0.2,
		[
			[34, 0.12, 0.03],
			[80, 0.17, 0.036],
			[126, 0.16, 0.034],
		],
		0.057,
		SHIN,
		"boot flame",
	);
	return list;
}

/** Magpie: a beak, a ruff of feathers over the shoulders, white on black, and more of them along the forearms. */
function feathers(form: Form): Plate[] {
	const list: Plate[] = [
		{
			// (A cone from between the eyes, bent down to its tip.)
			name: "beak",
			mat: "iron",
			at: (u, v) => {
				const a = -u * Math.PI * 2;
				const k = (1 - v ** 1.35) * (1 - 0.12 * v);
				const mid = [0, 0.006 - 0.034 * v ** 1.5, 0.076 + 0.076 * v] as const;
				return onHead(Math.sin(a) * 0.03 * k, mid[1] + Math.cos(a) * 0.036 * k, mid[2] + Math.cos(a) * -0.012 * k);
			},
			thick: 0.004,
			cols: 14,
			rows: 6,
			edge: 0.0018,
			round: true,
			carry: HEAD,
			one: true,
			paint: (o, u, v) => {
				o.tint = [0.3, 0.3, 0.33];
				o.wear = 0.25 + 0.5 * v + 0.25 * Math.max(0, Math.cos(u * Math.PI * 2));
			},
		},
	];
	const f = form.whole.f;
	/**
	 * A row of feathers all the way round the neck and down over the shoulders: one piece, each feather a ridge of it and a
	 * point of its edge. (Laid along the skin it lies on, from `r` out from the neck's middle.)
	 */
	const row = (
		name: string,
		mat: string,
		n: number,
		r: number,
		far: (turn: number) => number,
		up: number,
		lift: number,
		tint: P,
		share: number,
	) => {
		const steps = 6;
		const lines = new Map<number, { p: P; n: P }[]>();
		/** (The body's field is its left half: the right's the same line the other way about.) */
		const lineAt = (u: number): { p: P; n: P }[] => {
			const key = Math.round((u < 0 ? u + 1 : u) * 4096) % 4096;
			let line = lines.get(key);
			if (line) return line;
			if (key > 2048) {
				const flip = ([x, y, z]: P): P => [-x, y, z];
				line = lineAt(1 - key / 4096).map(({ p, n }) => ({ p: flip(p), n: flip(n) }));
			} else {
				const a = (key / 4096) * Math.PI * 2;
				const heading: P = [Math.sin(a), 0, Math.cos(a)];
				let q: P = [heading[0] * r, 1.5, heading[2] * r - 0.012];
				while (f(...q) > 0 && q[1] > 1.3) q = [q[0], q[1] - 0.002, q[2]];
				line = drape(f, q, heading, steps, far((key * 360) / 4096) / steps);
			}
			lines.set(key, line);
			return line;
		};
		const feather = (u: number) => Math.abs(Math.cos(u * n * Math.PI));
		list.push({
			name,
			mat,
			at: (u, v) => {
				const ridge = feather(u);
				// (Its point: the edge comes in between one feather and the next.)
				const k = Math.min(steps - 0.001, v * steps * mix(0.72, 1, ridge ** 0.7));
				const i = Math.floor(k);
				const line = lineAt(u);
				const [m, o] = [line[i], line[i + 1]] as [{ p: P; n: P }, { p: P; n: P }];
				const q = lerp(m.p, o.p, k - i);
				return add(q, mul(unit(lerp(m.n, o.n, k - i)), up + lift * v * v + 0.011 * (ridge - 0.5) * smooth(0, 0.4, v)));
			},
			thick: 0.006,
			cols: n * 4,
			rows: 5,
			edge: 0.0028,
			round: true,
			carry: CHEST,
			one: true,
			close: true,
			gives: { with: "ruff", much: (v) => v * share },
			paint: (o, u, v) => {
				const k = mix(0.6, 1, feather(u)) * mix(0.7, 1, smooth(0, 0.6, v));
				o.tint = [tint[0] * k, tint[1] * k, tint[2] * k];
				o.wear = 0.15;
			},
		});
	};
	// (Shorter over the shoulders, where the arms are.)
	row(
		"ruff under",
		"body",
		18,
		0.084,
		(turn) => mix(0.19, 0.125, bump(turn - 92, 62)),
		0.012,
		0.034,
		[0.8, 0.8, 0.86],
		1,
	);
	row("ruff over", "trunks", 16, 0.07, (turn) => mix(0.128, 0.094, bump(turn - 92, 62)), 0.024, 0.034, WHITE, 0.7);
	// And a wing's worth of them along each forearm, longest at the elbow: out to the side, and under it with his hands up.
	const wing = (name: string, mat: string, off: number, k: number, tint: P): Plate => ({
		name,
		mat,
		at: (u, v) => {
			const point = Math.abs(Math.cos(u * 5 * Math.PI));
			const long = mix(0.07, 0.21, u ** 0.8) * k * mix(0.74, 1, point ** 0.7);
			const turn = 150 + off * 260;
			const root = round(form.bind.fore, mix(0.235, 0.02, u), turn, 0.04);
			const tip = round(form.bind.fore, mix(0.235, 0.02, u) - 0.62 * long, turn, 0.04 + 0.78 * long);
			const side = way(form.bind.fore, [Math.cos((turn * Math.PI) / 180), 0, -Math.sin((turn * Math.PI) / 180)]);
			return add(lerp(root, tip, v), mul(side, off + 0.006 * (point - 0.5) * v));
		},
		thick: (_u, v) => 0.007 - 0.003 * v,
		cols: 20,
		rows: 3,
		edge: 0.0025,
		carry: FORE,
		gives: { with: "wing", much: (v) => v * k },
		paint: (o, u, v) => {
			const c = mix(0.62, 1, Math.abs(Math.cos(u * 5 * Math.PI))) * mix(0.75, 1, v);
			o.tint = [tint[0] * c, tint[1] * c, tint[2] * c];
		},
	});
	list.push(wing("wing", "body", 0, 1, [0.8, 0.8, 0.86]), wing("wing over", "trunks", 0.008, 0.62, WHITE));
	return list;
}

/** A dome over the point of a shoulder, going half way with the arm. `rim`: only this much of it, round its edge. */
function pauldron(mat: string, { shoulder, b }: Form["bind"], r: number, rim = 1): Plate {
	return {
		name: `pauldron ${mat}`,
		mat,
		at: (u, v) => {
			const a = u * Math.PI * 2;
			const c = v * rim * (Math.PI / 2);
			// (Leaning out: its top is out over the arm, not up by the ear.)
			const [x, y, z] = [Math.cos(a) * r * Math.cos(c), r * 0.86 * Math.sin(c), Math.sin(a) * r * Math.cos(c)];
			const lean = 0.62;
			return [
				shoulder[0] + 0.016 * b + x * Math.cos(lean) + y * Math.sin(lean),
				shoulder[1] - 0.012 + y * Math.cos(lean) - x * Math.sin(lean),
				z - 0.004,
			];
		},
		thick: rim < 1 ? 0.014 : 0.009,
		cols: 16,
		rows: rim < 1 ? 1 : 5,
		edge: 0.004,
		round: true,
		dome: rim === 1,
		carry: go(["chest", 0.25], ["clavL", 0.75]),
		gives: stiff("pauldron"),
		close: rim < 1,
	};
}

/** One of three lames over the front and the outside of a thigh, each hung from under the one above. */
function tasset({ hip, b }: Form["bind"], i: number): Plate {
	const top = hip[1] + 0.05 - 0.078 * i;
	return {
		name: `tasset ${i}`,
		mat: "iron",
		at: (u, v) => {
			// (From beside the middle in front, round the outside to behind.)
			const a = mix(-0.42, 2.45, u);
			const r = (0.112 + 0.01 * i + 0.012 * v) * b;
			const dip = 0.016 * Math.sin(Math.PI * u);
			return [hip[0] + 0.012 * b + Math.sin(a) * r, top - 0.098 * v - dip * v, Math.cos(a) * r * 1.06 + 0.004];
		},
		thick: 0.008,
		cols: 12,
		rows: 2,
		edge: 0.0035,
		carry:
			i === 0
				? go(["pelvis", 0.7], ["hipHalfL", 0.3])
				: go(["hipHalfL", 0.75 - 0.45 * (i - 1)], ["thighL", 0.25 + 0.45 * (i - 1)]),
		gives: stiff("tasset"),
		paint: (o, u, v) => {
			o.wear = Math.max(o.wear, 0.35 + 0.4 * v);
			const k = mix(0.8, 1, smooth(0, 0.5, v)) * (0.94 + 0.06 * Math.cos(u * 20));
			o.tint = [k, k, k];
		},
	};
}

/**
 * Bulwark: a slab of a shield down each forearm, on the side of it that faces ahead in a guard; domes on the shoulders, a
 * collar up to the chin, a ridge over the helm and lames hung over the thighs.
 */
function shields({ bind }: Form): Plate[] {
	const { turn, out: far } = GEAR.bulwark.shield;
	const f = turnedTo(bind.fore, turn);
	const half = (v: number) => mix(0.028, 0.12, smooth(0, 0.42, v)) * (1 - 0.14 * smooth(0.86, 1, v));
	const slab = (name: string, mat: string, off: number, k: number, thick: number, edge: number): Plate => ({
		name,
		mat,
		at: (u, v) => {
			const t = 0.5 + (v - 0.5) * k;
			const z = (1 - 2 * u) * half(t) * (k < 1 ? k - 0.03 : 1);
			// (Up to the point of the elbow, and no further: he strikes with that.)
			return out(f, [far - 0.017 + off - 1.3 * z * z - 0.018 * t, mix(-0.045, 0.352, t), z]);
		},
		thick,
		cols: 6,
		rows: 9,
		edge,
		carry: FORE,
		close: k < 1,
		gives: stiff("shield"),
		paint: (o, u, v) => {
			o.wear = Math.max(o.wear, 0.35 + 0.25 * Math.sin(v * 9 + u * 5));
		},
	});
	return [
		slab("shield", "iron", 0, 1, 0.013, 0.004),
		slab("shield's face", "body", 0.0085, 0.86, 0.007, 0.0025),
		{
			name: "boss",
			mat: "accent",
			at: (u, v) => {
				const [a, b] = [2 * u - 1, 2 * v - 1];
				// (A diamond: a square stood on its corner.)
				const z = ((a - b) / 2) * 0.052;
				const y = ((a + b) / 2) * 0.095 + 0.13;
				return out(f, [far - 0.011 - 1.3 * z * z, y, z]);
			},
			thick: 0.008,
			cols: 3,
			rows: 3,
			edge: 0.003,
			carry: FORE,
			close: true,
			gives: stiff("shield"),
		},
		{
			// (Round the neck, lowest under the chin and flared behind.)
			name: "gorget",
			mat: "iron",
			at: (u, v) => {
				const a = u * Math.PI * 2;
				const front = 0.5 + 0.5 * Math.cos(a);
				const top = 1.55 - 0.03 * front;
				const y = mix(1.4 - 0.02 * front, top, v);
				const r = mix(0.168, 0.106 + 0.012 * (1 - front), v ** 0.45) + 0.009 * smooth(0.82, 1, v);
				return [Math.sin(a) * r, y, Math.cos(a) * r * (0.94 + 0.05 * v) - 0.014];
			},
			thick: 0.01,
			cols: 20,
			rows: 5,
			edge: 0.004,
			round: true,
			carry: go(["chest", 0.6], ["neck", 0.4]),
			one: true,
			close: true,
			gives: stiff("gorget"),
		},
		pauldron("iron", bind, 0.108),
		pauldron("accent", bind, 0.112, 0.16),
		...[0, 1, 2].map((i) => tasset(bind, i)),
		{
			name: "ridge",
			mat: "iron",
			at: (u, v) => {
				const { at, out: from } = crown(0.02 + 0.9 * u);
				const high = 0.062 * Math.sin(Math.PI * Math.min(1, 0.06 + 0.9 * u)) ** 0.8;
				return add(at, mul(from, -0.01 + (high + 0.01) * v));
			},
			thick: (_u, v) => 0.024 - 0.012 * v,
			cols: 10,
			rows: 2,
			edge: 0.004,
			carry: HEAD,
			one: true,
		},
	];
}

/** A bar bent over each shoulder from the back to the chest, like the cage of a racing car; from so far along it to so far. */
function hoop(name: string, mat: string, b: number, r: number, from: number, to: number): Plate {
	const line: readonly P[] = [
		[0.112, 1.25, -0.128],
		[0.12, 1.4, -0.148],
		[0.128, 1.53, -0.118],
		[0.13, 1.585, -0.03],
		[0.13, 1.55, 0.066],
		[0.124, 1.44, 0.124],
		[0.114, 1.3, 0.142],
	];
	const at = (t: number): P => {
		const k = Math.min(line.length - 1.0001, Math.max(0, t * (line.length - 1)));
		const i = Math.floor(k);
		const [p0, p1, p2, p3] = [i - 1, i, i + 1, i + 2].map(
			(n) => line[Math.min(line.length - 1, Math.max(0, n))] as P,
		) as [P, P, P, P];
		const s = k - i;
		const one = (a: 0 | 1 | 2) =>
			0.5 *
			(2 * p1[a] +
				(p2[a] - p0[a]) * s +
				(2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * s * s +
				(3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * s * s * s);
		return [one(0) * b, one(1), one(2)];
	};
	return {
		name,
		mat,
		at: (u, v) => {
			const t = mix(from, to, v);
			const along = unit(sub(at(Math.min(1, t + 0.02)), at(Math.max(0, t - 0.02))));
			const aside = unit(cross([1, 0, 0], along));
			const a = -u * Math.PI * 2;
			return add(at(t), add([Math.cos(a) * r, 0, 0], mul(aside, Math.sin(a) * r)));
		},
		thick: 0.007,
		cols: 8,
		rows: Math.max(1, Math.round((to - from) * 14)),
		edge: 0.003,
		round: true,
		carry: CHEST,
		gives: stiff("cage", true),
		close: mat === "accent",
	};
}

/** Clamp: gauntlets and boots like four vices, a manacle round the neck in a cage of bars, and a bowl of iron over the head. */
function vices({ bind }: Form): Plate[] {
	const f = bind.fore;
	const tube = (
		name: string,
		mat: string,
		from: number,
		to: number,
		r: (v: number) => number,
		thick: number,
	): Plate => ({
		name,
		mat,
		at: (u, v) => round(f, mix(to, from, v), u * 360, r(v)),
		thick,
		cols: 16,
		rows: 3,
		edge: 0.004,
		round: true,
		carry: FORE,
		gives: stiff("vice"),
		close: mat === "accent",
		paint: (o, u) => {
			o.wear = Math.max(o.wear, 0.4 + 0.3 * Math.cos(u * Math.PI * 8));
		},
	});
	/** The same round the shins. */
	const boot = (
		name: string,
		mat: string,
		from: number,
		to: number,
		r: (v: number) => number,
		thick: number,
	): Plate => ({
		...tube(name, mat, from, to, r, thick),
		at: (u, v) => {
			const a = u * Math.PI * 2;
			return out(bind.shin, [Math.sin(a) * r(v), mix(to, from, v), Math.cos(a) * r(v) - 0.006]);
		},
		carry: SHIN,
		gives: stiff("boot"),
	});
	const jaw = (turn: number, name: string): Plate => {
		const a = (turn * Math.PI) / 180;
		const from: P = [Math.sin(a), 0, Math.cos(a)];
		return {
			name,
			mat: "iron",
			// (Out along the back of the hand and down the palm's side of it, hooked in at the end.)
			at: (u, v) => {
				const s = (2 * u - 1) * mix(0.032, 0.014, v);
				const r = 0.094 + 0.014 * Math.sin(Math.PI * v) - 0.03 * v ** 3;
				return out(f, [from[0] * r + Math.cos(a) * s, mix(0.13, 0.352, v), from[2] * r - Math.sin(a) * s]);
			},
			thick: 0.022,
			cols: 2,
			rows: 6,
			edge: 0.0035,
			carry: go(["foreMidL", 0.5], ["handL", 0.5]),
			gives: stiff("vice"),
		};
	};
	return [
		tube("vice", "iron", 0.02, 0.232, (v) => 0.082 + 0.018 * Math.sin(Math.PI * Math.min(1, v * 1.1)), 0.014),
		tube("vice ring", "accent", 0.012, 0.042, () => 0.098, 0.016),
		tube("vice end", "accent", 0.205, 0.236, () => 0.094, 0.016),
		// (From tight round the calf out over it, and in again at the ankle.)
		boot(
			"boot",
			"iron",
			0.07,
			0.35,
			(v) => 0.064 + 0.032 * Math.sin(Math.PI * Math.min(1, Math.max(0, v * 1.04))) ** 0.55,
			0.012,
		),
		boot("boot top", "accent", 0.118, 0.148, () => 0.098, 0.015),
		boot("boot foot", "accent", 0.268, 0.298, () => 0.098, 0.015),
		jaw(90, "jaw out"),
		jaw(-90, "jaw in"),
		{
			// (A manacle round the neck, on the shoulders.)
			name: "manacle",
			mat: "iron",
			at: (u, v) => {
				const a = u * Math.PI * 2;
				const r = 0.136 - 0.01 * v;
				return [Math.sin(a) * r * 1.06, 1.452 + 0.042 * v + 0.016 * Math.cos(a) * -1, Math.cos(a) * r - 0.016];
			},
			thick: 0.026,
			cols: 20,
			rows: 1,
			edge: 0.005,
			round: true,
			carry: CHEST,
			one: true,
			close: true,
			gives: stiff("cage", true),
		},
		hoop("hoop", "iron", bind.b, 0.021, 0, 1),
		hoop("hoop's foot", "accent", bind.b, 0.029, 0, 0.1),
		hoop("hoop's end", "accent", bind.b, 0.029, 0.9, 1),
		{
			// (Down to the brow, its rim thick.)
			name: "bowl",
			mat: "iron",
			at: (u, v) => {
				const a = u * Math.PI * 2;
				const b = v * (Math.PI / 2);
				return onHead(
					Math.sin(a) * 0.103 * Math.cos(b),
					0.034 + 0.088 * Math.sin(b),
					Math.cos(a) * 0.115 * Math.cos(b) - 0.006,
				);
			},
			thick: (_u, v) => 0.012 + 0.008 * smooth(0.2, 0, v),
			cols: 20,
			rows: 6,
			edge: 0.004,
			round: true,
			dome: true,
			carry: HEAD,
			one: true,
			gives: stiff("bowl"),
		},
	];
}

/** Comet: fins swept back off the head, the forearms and the calves. */
function fins({ bind }: Form): Plate[] {
	const { fore, shin } = bind;
	const blade = (name: string, at: Plate["at"], on: Carry, more: Partial<Plate> = {}): Plate => ({
		name,
		mat: "accent",
		at,
		thick: (_u, v) => 0.012 - 0.007 * v,
		cols: 7,
		rows: 3,
		edge: 0.004,
		carry: on,
		paint: (o, _u, v) => {
			const k = mix(0.55, 1, smooth(0, 0.5, v));
			o.tint = [k, k, k];
		},
		...more,
	});
	const swept =
		(
			f: Frame,
			turn: number,
			root: readonly [number, number],
			tip: readonly [number, number],
			r: readonly [number, number],
		) =>
		(u: number, v: number): P =>
			round(f, mix(mix(root[0], root[1], u), mix(tip[0], tip[1], u), v), turn, mix(r[0], r[1], v * (0.55 + 0.45 * u)));
	return [
		blade(
			"fin",
			(u, v) => {
				// (From nothing at the brow, up and back to a point behind the crown.)
				const { at } = crown(0.08 + 0.8 * u);
				const top = onHead(0, 0.052 + 0.132 * Math.sin((Math.PI / 2) * u ** 0.8), mix(0.088, -0.15, u ** 0.92));
				return lerp(add(at, [0, -0.008, 0]), top, v);
			},
			HEAD,
			{ one: true, thick: (u, v) => mix(0.024, 0.007, v) * (1 - 0.4 * u), cols: 14 },
		),
		blade(
			"winglet",
			(u, v) =>
				onHead(
					mix(0.074, 0.088 + 0.03 * u, v),
					mix(0.018, 0.034, u) + v * mix(0.012, 0.03, u),
					mix(0.044, -0.052, u) - v * mix(0.004, 0.1, u),
				),
			HEAD,
			{ cols: 6, thick: (_u, v) => mix(0.016, 0.006, v) },
		),
		blade("fore fin", swept(fore, 118, [0.215, 0.06], [0.12, -0.07], [0.046, 0.142]), FORE),
		blade("calf fin", swept(shin, 126, [0.31, 0.1], [0.2, -0.02], [0.044, 0.146]), SHIN),
	];
}

/** Something that flares out round a limb, like the cuff of a duellist's glove or the top of their boot; folded over at its edge. (`lot`: whose edge it is.) */
function flared(
	name: string,
	mat: string,
	f: Frame,
	from: number,
	to: number,
	r: readonly [number, number],
	on: Carry,
	lot?: string,
): Plate {
	return {
		name,
		mat,
		gives: lot ? { with: lot, much: (v) => 0.9 + 0.1 * v } : { with: name },
		close: lot !== undefined,
		at: (u, v) =>
			round(
				f,
				mix(from, to, v),
				u * (from > to ? 360 : -360),
				mix(r[0], r[1], v ** 1.5) + 0.004 * Math.cos(u * Math.PI * 2),
			),
		thick: (_u, v) => 0.007 + 0.005 * smooth(0.8, 1, v),
		cols: 16,
		rows: 4,
		edge: 0.003,
		round: true,
		carry: on,
		paint: (o, u, v) => {
			const k = 0.88 + 0.12 * Math.cos(u * Math.PI * 14) * (1 - v);
			o.tint = [k, k, k];
			o.wear = Math.max(o.wear, 0.55 * smooth(0.75, 1, v));
		},
	};
}

/** Heron: a wader's plume back over the crown, and a duellist's gloves and boots, flared at the top. */
function plume({ bind }: Form): Plate[] {
	const feathers = [
		[0, 0.27, 0.017, 0.062, -0.052],
		[0.013, 0.235, 0.014, 0.046, -0.066],
	].map(([x = 0, long = 0, wide = 0, rise = 0, fall = 0], i) =>
		tongue(`plume ${i}`, {
			root: onHead(x, 0.076, 0.052),
			way: [x * 1.6, rise * 4 + 0.32, -0.92],
			side: x === 0 ? [0, 1, 0] : [0.4, 1, 0],
			wide,
			long,
			bend: [x * 0.7, fall, 0.012],
			full: 3,
			thick: 0.012,
			rows: 7,
			mat: i === 0 ? "accent" : "trunks",
			on: HEAD,
			one: x === 0,
			lot: "plume",
			both: true,
		}),
	);
	return [
		...feathers,
		flared("cuff", "leather", bind.fore, 0.225, 0.045, [0.042, 0.092], FORE),
		flared("cuff's edge", "accent", bind.fore, 0.062, 0.04, [0.089, 0.098], FORE, "cuff"),
		flared("boot top", "leather", bind.shin, 0.2, 0.045, [0.05, 0.11], SHIN),
		flared("boot's edge", "accent", bind.shin, 0.062, 0.04, [0.106, 0.116], SHIN, "boot top"),
	];
}

/** Rampart: battlements on the shoulders. */
function walls({ bind }: Form): Plate[] {
	const b = bind.b;
	/** A block: from `lo` to `hi` (metres), leaning out a little. */
	const block = (name: string, lo: P, hi: P, mat = "iron"): Plate => ({
		name,
		mat,
		at: (u, v) => [
			mix(lo[0], hi[0], u) * b + 0.012 * v,
			mix(lo[1], hi[1], v) - 0.055 * smooth(0.12, 0.26, mix(lo[0], hi[0], u)),
			(lo[2] + hi[2]) / 2,
		],
		thick: hi[2] - lo[2],
		cols: 2,
		rows: 1,
		edge: 0.006,
		carry: go(["chest", 0.45], ["clavL", 0.55]),
		gives: stiff("walls"),
		close: mat === "accent",
		paint: (o, u, v) => {
			// (Coursed, like a wall.)
			const k = 0.86 + 0.14 * Math.sin(u * 5 + v * 7);
			o.tint = [k, k, k];
		},
	});
	return [
		block("rampart", [0.1, 1.42, -0.102], [0.256, 1.5, 0.1]),
		block("merlon front", [0.11, 1.494, 0.044], [0.25, 1.592, 0.1]),
		block("merlon back", [0.11, 1.494, -0.102], [0.25, 1.592, -0.046]),
		block("string course", [0.094, 1.434, -0.108], [0.262, 1.452, 0.106], "accent"),
	];
}

/** Nightjar: a fan of a collar standing up behind the head, its edge in points like the cape's, lined in the cape's own lining. */
function collar({ bind }: Form): Plate[] {
	const y0 = bind.shoulder[1] + 0.024;
	return [
		{
			name: "collar",
			mat: "lining",
			back: "cloak",
			at: (u, v) => {
				// (Round behind from one side of the neck to the other; highest behind.)
				const a = mix(0.66, 2 * Math.PI - 0.66, 1 - u);
				const from = Math.min(a, 2 * Math.PI - a);
				const open = smooth(0.66, 1.75, from);
				const point = 0.5 + 0.5 * Math.cos((u - 0.5) * 11 * 2 * Math.PI);
				const high = mix(0.028, 0.236, open) + 0.03 * open * point * v;
				const r = mix(0.106, 0.15 + 0.078 * open, v ** 0.85);
				return [Math.sin(a) * r, y0 - 0.014 * (1 - open) + high * v, Math.cos(a) * r * 0.84 - 0.016 - 0.008 * open * v];
			},
			thick: (_u, v) => 0.009 - 0.003 * v,
			cols: 44,
			rows: 5,
			edge: 0.004,
			carry: go(["chest", 0.7], ["neck", 0.3]),
			one: true,
			paint: (o, u, v, front) => {
				const point = 0.5 + 0.5 * Math.cos((u - 0.5) * 11 * 2 * Math.PI);
				// (Its ribs; and inside, darker down toward the neck.)
				const k = mix(1, mix(0.7, 1, point), v) * (front ? mix(0.45, 1, smooth(0.1, 0.8, v)) : 1);
				o.tint = [k, k, k];
				o.wear = Math.max(o.wear, 0.1);
				o.alt = 0.012 - 0.17 * (1 - v);
			},
		},
	];
}

export const GEAR_MADE: Readonly<Record<GearName, Made>> = {
	tinder: { plates: flames },
	magpie: { plates: feathers },
	bulwark: { plates: shields },
	clamp: { plates: vices },
	comet: { plates: fins },
	heron: { head: heronsHead, plates: plume },
	rampart: { head: rampartsHead, plates: walls },
	nightjar: { head: nightjarsHead, plates: collar },
};

/** (How high the middle of the head is, for whoever lays something on it by eye.) */
export const MIDDLE = HEAD_AT;
