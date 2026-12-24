import * as maths from "../maths";

/**
 * How colours are seen, and how unlike each other two of them are to everybody who may be looking: one man in twelve
 * can't tell red from green, and what's far apart to everyone else can be the same colour to them.
 */

type Three = readonly [number, number, number];

/** What each kind of sight makes of a colour (linear RGB): every colour, and with none of one of the three kinds of cone (Machado, Oliveira and Fernandes, 2009). */
export const SIGHTS: Readonly<Record<string, readonly [Three, Three, Three]>> = {
	"every colour": [
		[1, 0, 0],
		[0, 1, 0],
		[0, 0, 1],
	],
	"no red cones": [
		[0.152286, 1.052583, -0.204868],
		[0.114503, 0.786281, 0.099216],
		[-0.003882, -0.048116, 1.051998],
	],
	"no green cones": [
		[0.367322, 0.860646, -0.227968],
		[0.280085, 0.672501, 0.047413],
		[-0.01182, 0.04294, 0.968881],
	],
	"no blue cones": [
		[1.255528, -0.076749, -0.178779],
		[-0.078411, 0.930809, 0.147602],
		[0.004733, 0.691367, 0.3039],
	],
};

const by = (m: readonly [Three, Three, Three], [x, y, z]: Three): Three => {
	const row = (r: Three) => r[0] * x + r[1] * y + r[2] * z;
	return [row(m[0]), row(m[1]), row(m[2])];
};

const linear = (hex: number, shift: number) => {
	const c = ((hex >> shift) & 255) / 255;
	return c <= 0.04045 ? c / 12.92 : maths.pow((c + 0.055) / 1.055, 2.4);
};

const XYZ: readonly [Three, Three, Three] = [
	[0.4124, 0.3576, 0.1805],
	[0.2126, 0.7152, 0.0722],
	[0.0193, 0.1192, 0.9505],
];

/** A colour as this sight has it: how light it is (0 to 100), how red or green, and how yellow or blue. */
export function seenAs(sight: readonly [Three, Three, Three], hex: number): Three {
	const [r, g, b] = by(sight, [linear(hex, 16), linear(hex, 8), linear(hex, 0)]);
	const held = (v: number) => Math.min(1, Math.max(0, v));
	const [x, y, z] = by(XYZ, [held(r), held(g), held(b)]);
	const f = (v: number) => (v > 0.008856 ? maths.cbrt(v) : 7.787 * v + 16 / 116);
	const [fx, fy, fz] = [f(x / 0.95047), f(y), f(z / 1.08883)];
	return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** How unlike two colours are to whoever finds them most alike (2 can just be seen, side by side; 100 is black and white). */
export function unlike(a: number, b: number): number {
	let least = Number.POSITIVE_INFINITY;
	for (const sight of Object.values(SIGHTS)) {
		const [p, q] = [seenAs(sight, a), seenAs(sight, b)];
		least = Math.min(least, maths.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
	}
	return least;
}
