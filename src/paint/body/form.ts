import { type Bind, bindOf } from "../../anim/bones";
import type { CapeSpec } from "../../anim/cape";
import { type Frame, mix, type P, smooth } from "../../anim/points";
import { Clay, cord, egg, furrow, loft, out, rod, type Section, WORLD } from "./clay";
import { fistOf, footOf } from "./ends";

/**
 * A body's shape: the muscle on its bones, in the pose a body is made in (see `bindOf` in src/anim/bones.ts). All for the
 * left side; the right is its mirror.
 */

/** How a body is built: each figure 1 for the build as drawn below (a lean, strong man at Kestrel's size). */
export interface Figure {
	/** The width between its joints (the skeleton's bulk). */
	b: number;
	/** The trunk under the muscle: each row a height, half-width, how far forward and back, and how square. */
	trunk: [y: number, half: number, front: number, back: number, square: number][];
	/** Limbs' thickness, and how far each muscle stands out. */
	arm: number;
	forearm: number;
	thigh: number;
	shin: number;
	neck: number;
	delt: number;
	trap: number;
	pec: number;
	lat: number;
	glute: number;
	/** How deep the cuts between the muscles are (0: none, cloth over it). */
	cut: number;
	/** A woman's chest. */
	bust: number;
	hand: number;
	foot: number;
	/** How thick the soles they stand on are (metres): their feet are that much off the ground. */
	sole: number;
}

/** What a body's made of, kept apart so that what's worn (and which bone carries what) can go by it. */
export interface Form {
	fig: Figure;
	bind: Bind;
	/** The cape that hangs from their shoulders. */
	cape: Cut;
	/** All of it but the head, hands and feet. */
	all: Clay;
	trunk: Clay;
	neck: Clay;
	arm: Clay;
	leg: Clay;
	fist: Clay;
	foot: Clay;
	/** Everything but the head. */
	whole: Clay;
}

/** How a cape's cut (see `CapeSpec`). */
export type Cut = Omit<CapeSpec, "bulk" | "flesh">;

export function sculpt(fig: Figure, cape: Cut): Form {
	const bind = bindOf(fig.b);
	const { arm: A, fore: R, thigh: T, shin: N, b } = { ...bind, b: fig.b };
	const w = b / 0.92;
	/** Somewhere on the trunk: across it by the width of the shoulders, up and forward in metres. */
	const at = (x: number, y: number, z: number): P => [x * w, y, z];

	// ---- The trunk.
	const rows: Section[] = fig.trunk.map(([y, half, front, back, sq]) => [y, half, half, front, back, sq]);
	const core = loft(WORLD, rows, 0.03);
	/** How far forward (or back) the trunk is at a height, for laying things on it. */
	const row = (y: number): [number, number, number] => {
		type Row = Figure["trunk"][number];
		const t = fig.trunk;
		let i = 0;
		while (i < t.length - 2 && y > (t[i + 1] as Row)[0]) i++;
		const p = t[i] as Row;
		const q = t[i + 1] as Row;
		const s = smooth(0, 1, (y - p[0]) / (q[0] - p[0]));
		return [mix(p[1], q[1], s), mix(p[2], q[2], s), mix(p[3], q[3], s)];
	};
	const front = (x: number, y: number): number => {
		const [h, f] = row(y);
		return f * Math.sqrt(Math.max(0.05, 1 - (x / h) ** 2.4));
	};
	const back = (x: number, y: number): number => {
		const [h, , k] = row(y);
		return -k * Math.sqrt(Math.max(0.05, 1 - (x / h) ** 2.4));
	};
	const trunk = new Clay().add(0, core);
	const p = fig.pec;
	const c = fig.cut;
	// The back: the lats from under the arms down to the waist, the blades, the long muscles either side of the spine.
	const l = fig.lat;
	if (l > 0) {
		trunk.add(
			0.03,
			egg(WORLD, at(0.108, 1.235, -0.044), [0.05 * w * l, 0.13, 0.052 * l], [6, 0, -14]),
			egg(WORLD, at(0.128, 1.31, -0.05), [0.044 * w * l, 0.06, 0.045 * l], [0, 0, -22]),
		);
	}
	// (Flatter on a leaner back.)
	const lean = Math.min(0.5, Math.max(0, 1 - l));
	trunk.add(
		0.022 + 0.022 * lean,
		// (Over the blades: the flat of them, and the muscle under it running out to the arm.)
		egg(WORLD, at(0.088, 1.335, -0.084 + 0.012 * lean), [0.056 * w, 0.046, 0.03 + 0.004 * l], [12, 12, 12]),
		egg(
			WORLD,
			at(0.112, 1.285, -0.078 + 0.022 * lean),
			[0.052 * w, 0.024 + 0.02 * lean, 0.026 + 0.004 * l],
			[0, 20, 24],
		),
	);
	trunk.add(
		0.02,
		cord(
			[
				[0.028 * w, 0.975, back(0.03, 0.985) + 0.021],
				[0.034 * w, 1.1, back(0.034, 1.1) + 0.02],
				[0.036 * w, 1.21, back(0.036, 1.21) + 0.021],
				[0.03 * w, 1.34, back(0.03, 1.34) + 0.016],
			],
			[0.022, 0.027, 0.026, 0.02],
		),
	);
	// The seat.
	const g = fig.glute;
	trunk.add(
		0.03,
		egg(WORLD, [0.072 * w, 0.9, -0.048 - 0.008 * g], [0.072 * w * g, 0.082 * g, 0.062 * g], [-14, 14, 8]),
		egg(WORLD, [0.104 * w, 0.95, -0.02], [0.046 * w, 0.085, 0.056], [0, 0, 4]),
	);
	// The chest.
	if (fig.bust > 0) {
		const s = fig.bust;
		trunk.add(0.034, egg(WORLD, at(0.07, 1.275, 0.062), [0.06 * s, 0.056 * s, 0.056 * s], [-10, 14, 0]));
		trunk.add(0.03, egg(WORLD, at(0.1, 1.335, 0.04), [0.07 * w, 0.034, 0.034], [0, 30, 24]));
	} else {
		const d = 0.05 * p;
		trunk.add(
			0.014,
			egg(WORLD, at(0.074, 1.292, 0.06 + 0.006 * p), [0.074 * w, 0.05 * (0.6 + 0.4 * p), d], [-8, 20, 10]),
		);
		trunk.add(0.026, egg(WORLD, at(0.092, 1.34, 0.04), [0.08 * w, 0.042, 0.038 * p], [0, 32, 26]));
		trunk.add(0.03, egg(WORLD, at(0.07, 1.372, 0.026), [0.075 * w, 0.034, 0.034], [0, 26, 10]));
	}
	// Down the sides: the serratus under the arms, the oblique over the hip.
	trunk.add(0.034, egg(WORLD, [0.094 * w, 1.065, 0.014], [0.036 * w, 0.062, 0.066], [0, 0, 8]));
	if (c > 0.6)
		for (const [i, y] of [1.245, 1.215, 1.187].entries()) {
			const x = (0.137 - i * 0.006) * w;
			trunk.add(
				0.026,
				cord(
					[
						[x, y + 0.012, 0.014],
						[x - 0.011 * w, y - 0.004, 0.052],
						[x - 0.034 * w, y - 0.017, 0.08],
					],
					[0.003, 0.0038 + 0.0008 * c, 0.0005],
				),
			);
		}
	// The stomach: four pairs, the lowest long.
	const slabs: [number, number, number][] = [
		[1.205, 0.024, 0.031],
		[1.158, 0.023, 0.032],
		[1.111, 0.023, 0.031],
		[1.045, 0.044, 0.029],
	];
	for (const [y, half, wide] of slabs) {
		const x = 0.031 * w;
		trunk.add(0.012, egg(WORLD, [x, y, front(x, y) - 0.006], [wide * w, half, 0.0085 + 0.0065 * c], [0, 10, 0]));
	}
	// Collarbones, the hollow between them, and the line down the breastbone and stomach.
	// (Just under the skin: they follow the chest they lie on.)
	trunk.add(
		0.03,
		cord(
			[
				[0.018 * w, 1.394, front(0.018 * w, 1.394) - 0.004],
				[0.075 * w, 1.402, front(0.075 * w, 1.402) + 0.002],
				[0.15 * w, 1.411, 0.012],
			],
			[0.008, 0.009, 0.009],
		),
	);
	const mid = (y: number, off = 0): P => [0, y, front(0, y) + off];
	trunk.mark(
		furrow([mid(1.38, 0.004), mid(1.32, 0.02), mid(1.25, 0.012)], 0.026, 0.0045 * c, 0.2),
		furrow([mid(1.23), mid(1.15), mid(1.07), mid(0.99)], 0.02, 0.003 * c, 0.15),
		furrow(
			[
				[0, 1.44, -0.075],
				[0, 1.34, back(0, 1.34) - 0.01],
				[0, 1.2, back(0, 1.2) - 0.004],
				[0, 1.08, back(0, 1.08) - 0.004],
				[0, 0.97, back(0, 0.97) - 0.004],
			],
			0.032,
			0.0065 * (0.5 + 0.5 * c),
			0.15,
		),
	);

	// ---- The neck, and the slope from it to the shoulder.
	const n = fig.neck;
	const neck = new Clay();
	neck.add(0, rod([0, 1.4, -0.022], [0, 1.57, -0.012], 0.057 * n, 0.051 * n));
	neck.add(
		0.02,
		// Behind the ear to the breastbone.
		cord(
			[
				[0.05 * n, 1.55, -0.018],
				[0.043 * n, 1.485, 0.008],
				[0.016, 1.408, 0.038 * n],
			],
			[0.012, 0.0125, 0.009],
		),
	);
	const t = fig.trap;
	neck.add(
		0.04,
		cord(
			[
				[0.02, 1.53, -0.038],
				[0.046 * n, 1.462 + 0.006 * t, -0.03],
				[0.105 * w, 1.418 + 0.008 * t, -0.022],
				[0.168 * w, 1.402, -0.012],
			],
			[0.026, 0.028 + 0.008 * t, 0.024 + 0.008 * t, 0.02],
		),
	);
	// (And down the back: a long kite from the neck to the middle of it, out to the shoulders.)
	const kite = new Clay().add(
		0.05,
		egg(WORLD, at(0.022, 1.41, -0.062), [0.034 * w, 0.07, 0.03 + 0.004 * t], [18, 0, 0]),
		egg(WORLD, at(0.066, 1.385, -0.064), [0.07 * w, 0.032, 0.03 + 0.006 * t], [0, 14, 10]),
		egg(WORLD, at(0.022, 1.28, -0.086), [0.03 * w, 0.1, 0.02], [0, 0, 5]),
	);
	trunk.add(0.034, kite);

	// ---- The arm.
	const arm = new Clay();
	const ax = fig.arm;
	const o = (f: Frame, x: number, y: number, z: number): P => out(f, [x, y, z]);
	arm.add(0, rod(o(A, 0, 0, 0), o(A, 0, 0.29, 0), 0.037 * ax, 0.033 * ax));
	arm.add(
		0.016,
		egg(A, [0.002, 0.16, 0.02 * ax], [0.03 * ax, 0.082, 0.031 * ax], [3, 0, 0]),
		egg(A, [0.013 * ax, 0.135, -0.02 * ax], [0.029 * ax, 0.092, 0.03 * ax], [-3, 0, 0]),
		egg(A, [-0.014 * ax, 0.15, -0.018 * ax], [0.027 * ax, 0.092, 0.028 * ax], [-3, 0, 0]),
		egg(A, [0.019 * ax, 0.215, 0.004], [0.017 * ax, 0.055, 0.022 * ax]),
	);
	const dl = fig.delt;
	const delt = new Clay();
	delt.add(
		0.012,
		egg(A, [0.012 * dl, 0.03, 0.0], [0.05 * dl, 0.092, 0.046 * dl], [0, 0, -4]),
		egg(A, [-0.004, 0.028, 0.028 * dl], [0.043 * dl, 0.08, 0.036 * dl], [6, 0, 2]),
		egg(A, [-0.004, 0.026, -0.03 * dl], [0.043 * dl, 0.076, 0.036 * dl], [-6, 0, 2]),
	);
	arm.add(0.014, delt);
	arm.mark(
		furrow([o(A, 0.052 * dl, 0.0, 0.02), o(A, 0.046 * dl, 0.075, 0.018), o(A, 0.03, 0.13, 0.012)], 0.012, 0.003 * c),
		furrow([o(A, 0.05 * dl, 0.0, -0.022), o(A, 0.046 * dl, 0.07, -0.018), o(A, 0.032, 0.13, -0.01)], 0.012, 0.003 * c),
		furrow(
			[o(A, 0.032 * ax, 0.13, 0.008), o(A, 0.034 * ax, 0.2, 0.012), o(A, 0.032 * ax, 0.25, 0.012)],
			0.012,
			0.0028 * c,
		),
		furrow(
			[o(A, -0.026 * ax, 0.09, 0.006), o(A, -0.03 * ax, 0.17, 0.002), o(A, -0.028 * ax, 0.25, 0.0)],
			0.013,
			0.0035 * c,
		),
	);
	// The elbow's point, and the forearm: thick just under the elbow, thin and wide at the wrist.
	const fx = fig.forearm;
	arm.add(0.014, rod(o(A, 0.002, 0.262, -0.018), o(R, 0.0, 0.03, -0.022), 0.015, 0.014));
	arm.add(0.016, egg(A, [0, 0.29, 0.0], [0.038 * ax, 0.032, 0.03]));
	arm.add(
		0.018,
		loft(
			R,
			[
				[-0.01, 0.03 * ax, 0.03 * ax, 0.03, 0.03, 2],
				[0.05, 0.039 * fx, 0.037 * fx, 0.037 * fx, 0.034 * fx, 2.2],
				[0.1, 0.037 * fx, 0.035 * fx, 0.037 * fx, 0.034 * fx, 2.2],
				[0.16, 0.029 * fx, 0.027 * fx, 0.033 * fx, 0.031 * fx, 2.2],
				[0.215, 0.022, 0.021, 0.029, 0.027, 2.3],
				[0.25, 0.022, 0.021, 0.029, 0.027, 2.3],
			],
			0.02,
		),
	);
	arm.add(
		0.014,
		cord(
			[
				o(A, 0.024, 0.225, 0.012),
				o(R, 0.022 * fx, 0.02, 0.026),
				o(R, 0.016 * fx, 0.09, 0.03 * fx),
				o(R, 0.006, 0.18, 0.024),
			],
			[0.011, 0.017 * fx, 0.017 * fx, 0.009],
		),
		egg(R, [-0.017 * fx, 0.07, 0.004], [0.026 * fx, 0.075, 0.032 * fx], [0, 0, 3]),
		egg(R, [0.02 * fx, 0.078, -0.012], [0.024 * fx, 0.072, 0.027 * fx], [0, 0, -3]),
	);

	// ---- The leg.
	const leg = new Clay();
	const q = fig.thigh;
	leg.add(0, rod(o(T, 0, 0.0, 0), o(T, 0, 0.42, -0.002), 0.062 * q, 0.042 * mix(1, q, 0.5)));
	leg.add(
		0.02,
		egg(T, [0.004, 0.19, 0.03 * q], [0.038 * q, 0.165, 0.039 * q], [-2, 0, 0]),
		egg(T, [0.036 * q, 0.185, 0.004], [0.04 * q, 0.165, 0.05 * q], [0, 0, 2]),
		egg(T, [-0.034 * q, 0.085, -0.004], [0.046 * q, 0.13, 0.056 * q], [0, 0, -6]),
		egg(T, [0.018 * q, 0.215, -0.034 * q], [0.031 * q, 0.15, 0.036 * q], [2, 0, 0]),
		egg(T, [-0.018 * q, 0.215, -0.034 * q], [0.03 * q, 0.15, 0.035 * q], [2, 0, 0]),
	);
	leg.add(
		0.014,
		egg(T, [-0.026 * q, 0.318, 0.022 * q], [0.027 * q, 0.062, 0.03 * q], [0, 0, 8]),
		egg(T, [0.024 * q, 0.3, 0.024 * q], [0.024 * q, 0.07, 0.027 * q], [0, 0, -6]),
	);
	leg.mark(
		furrow(
			[o(T, 0.046 * q, 0.08, 0.046 * q), o(T, 0.036 * q, 0.2, 0.058 * q), o(T, 0.012, 0.33, 0.056 * q)],
			0.024,
			0.0038 * c,
			0.45,
		),
		furrow(
			[o(T, -0.05 * q, 0.13, 0.036 * q), o(T, -0.03 * q, 0.23, 0.055 * q), o(T, -0.006, 0.34, 0.056 * q)],
			0.024,
			0.0038 * c,
			0.45,
		),
		furrow(
			[o(T, 0.066 * q, 0.1, -0.026 * q), o(T, 0.064 * q, 0.22, -0.024 * q), o(T, 0.046, 0.36, -0.02)],
			0.022,
			0.004 * c,
			0.4,
		),
		furrow([o(T, 0.0, 0.18, -0.07 * q), o(T, 0.0, 0.28, -0.066 * q), o(T, 0.0, 0.38, -0.046)], 0.018, 0.005 * c),
	);
	// The knee: its cap, and the bones either side of it.
	const s = fig.shin;
	leg.add(
		0.026,
		egg(N, [0, -0.01, 0.018], [0.027 * mix(1, s, 0.6), 0.036, 0.02]),
		egg(N, [0, 0.0, -0.006], [0.043 * mix(1, s, 0.6), 0.066, 0.036]),
		egg(N, [0, 0.06, 0.016], [0.02, 0.04, 0.018]),
	);
	leg.add(
		0.018,
		loft(
			N,
			[
				[0.0, 0.04, 0.04, 0.034, 0.036, 2],
				[0.07, 0.041 * s, 0.041 * s, 0.034, 0.04 * s, 2],
				[0.13, 0.041 * s, 0.041 * s, 0.033, 0.046 * s, 2],
				[0.2, 0.036 * s, 0.036 * s, 0.031, 0.04 * s, 2],
				[0.28, 0.03, 0.029, 0.028, 0.031, 2],
				[0.35, 0.027, 0.026, 0.026, 0.029, 2],
				[0.42, 0.03, 0.028, 0.029, 0.034, 2],
			],
			0.02,
		),
	);
	leg.add(
		0.014,
		egg(N, [-0.018 * s, 0.118, -0.03 * s], [0.03 * s, 0.088, 0.034 * s], [3, 0, 2]),
		egg(N, [0.019 * s, 0.105, -0.028 * s], [0.027 * s, 0.08, 0.031 * s], [3, 0, -2]),
		egg(N, [0.012, 0.13, 0.014], [0.021 * s, 0.12, 0.02]),
	);
	leg.mark(furrow([o(N, 0, 0.04, -0.06), o(N, 0, 0.12, -0.066 * s), o(N, 0, 0.19, -0.05)], 0.014, 0.0022 * c));

	// (Between the legs: a round arch, not a crease running up to nothing.)
	const arch = egg(WORLD, [0, 0.842, -0.006], [0.03 * w, 0.03, 0.05]);
	leg.add(0.03, arch);
	const all = new Clay().add(0, trunk).add(0.024, neck).add(0.03, arm).add(0.026, leg);
	const fist = fistOf(bind, fig.hand);
	const foot = footOf(bind, fig.foot, fig.sole);
	const whole = new Clay()
		.add(0, trunk)
		.add(0.024, neck)
		.add(0.03, new Clay().add(0, arm).add(0.02, fist))
		.add(0.026, new Clay().add(0, leg).add(0.02, foot));
	return { fig, bind, cape, all, trunk, neck, arm, leg, fist, foot, whole };
}
