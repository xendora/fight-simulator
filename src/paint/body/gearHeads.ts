import { type P, smooth } from "../../anim/points";
import { block, cord, egg, gem, loft } from "./clay";
import { HEAD, MAN, onHead, skull, within } from "./face";
import { brow, crest, eye, type HeadDesign, hood, on, opening, sharp, VEILED } from "./heads";

/**
 * The heads of those of the ladder's opponents who have one of their own (see gear.ts), each on a hero's own neck: so where
 * it ends is where that hero's does.
 */

/** Rampart's: a helm like a tower, flat on top and square, all iron, with a slit to see by. */
export function rampartsHead(): HeadDesign {
	const clay = skull({ ...MAN, wide: 0.9, long: 0.86, high: 0.8, nose: 0.8, wings: 0.2 });
	clay.add(
		0.004,
		gem(
			HEAD,
			[
				[[1, 0.02, 0], 0.0915],
				[[0.52, 0.02, 0.85], 0.1115],
				[[0.06, 0.04, 1], 0.1085],
				[[0.7, 0.02, -0.72], 0.1185],
				[[0, 0.02, -1], 0.1055],
				[[0, 1, 0], 0.106],
				[[0.2, -1, 0.1], 0.118],
				[[0, -0.5, 0.86], 0.129],
			],
			0.0045,
		),
	);
	const slit = (x: number, y: number): number =>
		Math.min(0.0072 - Math.abs(y - 0.004 - 0.05 * x), x - 0.0085, 0.069 - x);
	clay.cut(0.002, block(HEAD, [0.039, 0.0058, 0.112], [0.0305, 0.0074, 0.0235], 0.002, [0, 0, 3]));
	const worn = sharp(clay);
	return {
		clay,
		mask: { mat: "cowl", thick: 0.0022 },
		eyes: eye(0.036, 0.0052, 0.0195, 0.0058, 0.1, 0.1),
		more: [
			on(
				"helm",
				"iron",
				0.0034,
				(p) => p[1] + 0.104 + 0.02 * p[2],
				(p, _n, o) => {
					o.wear = Math.max(0.25, worn(p));
					// (Holes to breathe by, in rows, below the slit.)
					const [x, y, z] = p;
					const hole =
						z > 0.05 && y < -0.03 && y > -0.075 && x > 0.022
							? smooth(0.0042, 0.003, Math.hypot(((x + 0.006) % 0.0135) - 0.00675, ((y + 0.2) % 0.0135) - 0.00675))
							: 0;
					const k = 1 - 0.85 * hole;
					o.tint = [k, k, k];
				},
				0.5,
			),
			// (A cross of its trim over the face: a band round it under and over the slit, and a bar down the middle.)
			on(
				"cross",
				"accent",
				0.0064,
				(p) => {
					if (p[1] < -0.1 || p[1] > 0.101 || p[2] < -0.01) return -0.05;
					const band = 0.0185 - Math.abs(p[1] - 0.004 - 0.05 * p[0]);
					const bar = 0.0095 - p[0];
					return Math.min(Math.max(band, bar), -slit(p[0], p[1]) - 0.0015);
				},
				(_p, _n, o) => {
					o.wear = 0.55;
				},
			),
		],
		hem: brow().hem,
		turn: 0.26,
		square: true,
	};
}

/** Nightjar's: all of it masked, black, with a stripe through the eyes and back along the head, as a bird has; the eyes wide. */
export function nightjarsHead(): HeadDesign {
	const clay = skull({
		...MAN,
		wide: 0.95,
		long: 1.02,
		high: 0.96,
		jaw: 0.82,
		chin: 0.96,
		brow: 1.15,
		cheek: 1.25,
		nose: 0.93,
		wings: 0.25,
		lips: 0.16,
	});
	clay.add(0.02, egg(HEAD, [0, 0.022, -0.044], [0.062, 0.066, 0.068], [14, 0, 0]));
	// (The brow: from low between the eyes, up over them and back.)
	clay.add(
		0.006,
		cord(
			[
				onHead(0.003, 0.0125, 0.1),
				onHead(0.02, 0.021, 0.0955),
				onHead(0.042, 0.038, 0.0775),
				onHead(0.058, 0.058, 0.043),
				onHead(0.061, 0.072, 0.004),
			],
			[0.0045, 0.0066, 0.0074, 0.0078, 0.004],
		),
	);
	clay.keep(0.006, within(0.1208));
	/** From beside the nose, through the eye, and up and back to a point behind the temple. */
	const stripe: On = ([x, y, z]) => {
		const back = Math.max(0, 0.07 - z) + Math.max(0, x - 0.05) * 0.5;
		const wide = 0.0135 * smooth(0.008, 0.03, x) * (1 - 0.92 * smooth(0.03, 0.125, back));
		return z < -0.05 ? -0.05 : wide - Math.abs(y - 0.0045 - 0.12 * (x - 0.03) - 0.34 * back);
	};
	return {
		clay,
		mask: {
			mat: "cowl",
			thick: 0.003,
			paint: (p, _n, o) => {
				o.wear = 0.2 * smooth(0.06, 0.11, p[1]);
			},
		},
		eyes: eye(0.0345, 0.002, 0.0225, 0.0092, 0.3),
		more: [on("stripe", "accent", 0.0036, stripe)],
		hem: crest().hem,
		turn: 0.24,
	};
}
type On = (p: P) => number;

/** Heron's: a fencer's half mask, narrow and drawn back, and the hood's cloth lying as a mantle round the neck. */
export function heronsHead(): HeadDesign {
	const clay = skull({ ...VEILED, wide: 0.88, long: 0.95, high: 0.9, jaw: 0.8, nose: 0.95, wings: 0.5, lips: 0.9 });
	clay.add(0.02, egg(HEAD, [0, 0.022, -0.04], [0.055, 0.06, 0.064], [14, 0, 0]));
	clay.keep(0.006, within(0.1165));
	// The mantle: the cloth of a hood that's down, rolled round the neck and out over the shoulders.
	clay.add(
		0.016,
		loft(
			HEAD,
			[
				[-0.27, 0.17, 0.17, 0.056, 0.11, 2.1],
				[-0.215, 0.145, 0.145, 0.074, 0.112, 2.1],
				[-0.172, 0.118, 0.118, 0.084, 0.108, 2.1],
				[-0.146, 0.1, 0.1, 0.084, 0.1, 2.1],
				[-0.128, 0.086, 0.086, 0.076, 0.09, 2.1],
			],
			0.012,
		),
	);
	const roll = (radii: number[], ...at: P[]) =>
		clay.add(
			0.012,
			cord(
				at.map((p) => onHead(...p)),
				radii,
			),
		);
	roll(
		[0.013, 0.014, 0.014, 0.013, 0.013],
		[0, -0.142, 0.072],
		[0.052, -0.132, 0.054],
		[0.084, -0.12, 0],
		[0.062, -0.114, -0.062],
		[0, -0.112, -0.086],
	);
	roll(
		[0.009, 0.01, 0.01, 0.009],
		[0.02, -0.168, 0.074],
		[0.084, -0.158, 0.046],
		[0.114, -0.15, -0.016],
		[0.07, -0.148, -0.086],
	);
	const mantle = (p: P) => smooth(-0.1, -0.106, p[1]);
	const pleat = (p: P) => {
		const a = Math.atan2(p[0], p[2] + 0.012);
		const r = Math.hypot(p[0], p[2] + 0.012);
		const wave = 0.5 + 0.5 * Math.cos(a * 8.2 + 1.3 * Math.sin(a * 2.6) + r * 14);
		return wave * wave * smooth(0.088, 0.118, r);
	};
	const bare = opening(
		[
			[0, -0.0455],
			[0.012, -0.0435],
			[0.0225, -0.036],
			[0.042, -0.03, 0.3],
			[0.053, -0.052],
			[0.05, -0.085, 0.2],
			[0.03, -0.112, 0],
			[0, -0.116, 0],
		],
		0.08,
	);
	return {
		clay,
		cloth: true,
		mask: {
			mat: "cloak",
			thick: (p) => 0.0006 + smooth(1.5, 1.455, p[1]) * (0.0026 + 0.0095 * pleat(p)),
			paint: (p, _n, o) => {
				const k = 1 - 0.16 * smooth(-0.09, -0.18, p[1]);
				o.tint = [k, k, k];
				o.wear = 0.15;
			},
		},
		bare,
		eyes: eye(0.0305, 0.003, 0.0175, 0.0062, 0.24),
		more: [
			on("cap", "cowl", 0.0032, (p) => {
				const under = 0.05 * (1 - 2 * mantle(p));
				return p[1] > 0.02 || p[2] < -0.02 ? under : Math.min(under, -bare(p));
			}),
			// (A ridge of trim from the brow back, where the plume's set.)
			on("comb", "accent", 0.0046, (p) => {
				if (p[1] < 0.014) return -0.05;
				const a = Math.atan2(p[1] - 0.015, p[2]);
				return 0.0078 * smooth(0.2, 0.9, a) * smooth(3.1, 2.4, a) - p[0] + 0.0004;
			}),
		],
		hem: hood().hem,
		turn: 0.28,
	};
}
