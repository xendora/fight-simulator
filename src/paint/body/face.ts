import { cross, type Frame, type P, unit } from "../../anim/points";
import { Clay, cord, egg, furrow, type Shape, WORLD } from "./clay";

/** How high the middle of the head is, in the pose a body is made in. */
export const HEAD_AT = 1.59;
export const HEAD: Frame = { ...WORLD, o: [0, HEAD_AT, 0] };
export const onHead = (x: number, y: number, z: number): P => [x, HEAD_AT + y, z];

/** What's kept of a face in `suit` (see `Dressed`) goes from −1 to 1: an eye's own measure goes a little past that, so it's halved. */
export const IN_FACE = 0.5;

/** How a face is made: 1 each for a lean, strong man's. */
export interface Face {
	/** How wide and heavy the jaw is, and how far the chin comes forward. */
	jaw: number;
	chin: number;
	/** How heavy the brow and the cheekbones are. */
	brow: number;
	cheek: number;
	nose: number;
	/** How much of the nose's wings and nostrils there is (under a mask: little). */
	wings: number;
	lips: number;
	/** The skull's own size. */
	wide: number;
	long: number;
	high: number;
}
export const MAN: Face = { jaw: 1, chin: 1, brow: 1, cheek: 1, nose: 1, wings: 1, lips: 1, wide: 1, long: 1, high: 1 };

/** A bare head and face, down to where the neck begins. */
export function skull(f: Face): Clay {
	const c = new Clay();
	const e = (at: P, r: P, turn: P = [0, 0, 0]): Shape => egg(HEAD, at, r, turn);
	const w = f.wide;
	const l = f.long;
	const h = f.high;
	// The skull, and the face hung from the front of it.
	c.add(0, e([0, 0.026 * h, -0.014 * l], [0.0755 * w, 0.084 * h, 0.092 * l]));
	c.add(0.03, e([0, 0.036 * h, 0.028 * l], [0.064 * w, 0.064 * h, 0.06 * l]));
	c.add(0.03, e([0, -0.028, 0.03], [0.057 * w, 0.07, 0.058]));
	// The back of the neck's own muscles run up into it.
	c.add(0.03, e([0, -0.03, -0.05], [0.05 * w, 0.05, 0.036]));
	// The jaw: from under the ear, round its corner, to the chin.
	const j = f.jaw;
	const k = 1 + (j - 1) * 0.4;
	c.add(
		0.018,
		cord(
			[
				onHead(0.061 * w, -0.012, -0.004),
				onHead(0.0505 * w * k, -0.057, 0.012),
				onHead(0.036 * w * j, -0.0815, 0.048),
				onHead(0.012, -0.0885, 0.066 * f.chin),
			],
			[0.013, 0.0165 * k, 0.0155 * j, 0.0155],
		),
	);
	c.add(0.012, e([0.0085 * j, -0.0885, 0.0715 * f.chin], [0.0165 * j, 0.0145, 0.0145]));
	// The mouth's own barrel, over the teeth.
	c.add(0.016, e([0, -0.061, 0.06], [0.034, 0.028, 0.03]));
	// Cheekbones, brow.
	c.add(
		0.014,
		cord(
			[onHead(0.066 * w, -0.008, 0.012), onHead(0.055 * w, -0.017, 0.05), onHead(0.033, -0.023, 0.073)],
			[0.009, 0.0125 * f.cheek, 0.009],
		),
	);
	c.add(
		0.014,
		cord(
			[onHead(0.008, 0.021, 0.086), onHead(0.034, 0.0265, 0.081), onHead(0.059 * w, 0.017, 0.054)],
			[0.009, 0.0115 * f.brow, 0.0095 * f.brow],
		),
	);
	// The hollows of the eyes.
	c.cut(0.012, e([0.032, 0.002, 0.096], [0.0195, 0.0125, 0.018], [0, 12, 4]));
	c.add(0.006, e([0.0315, 0.001, 0.071], [0.0155, 0.0125, 0.0125]));
	// The nose.
	const n = f.nose;
	c.add(
		0.009,
		cord([onHead(0, 0.016, 0.088), onHead(0, -0.012, 0.0975), onHead(0, -0.0335, 0.107 * n)], [0.0085, 0.0078, 0.007]),
	);
	c.add(0.006, e([0, -0.0355, 0.1035 * n], [0.0078, 0.007, 0.0086]));
	const v = f.wings;
	c.add(0.008, e([0.0098, -0.0385, 0.0915], [0.0068 * v, 0.0064 * v, 0.0095]));
	if (v > 0.8) c.cut(0.003, e([0.006, -0.0455, 0.0985], [0.0032, 0.004, 0.0052]));
	// The lips, the line between them, and the hollows round them.
	const s = f.lips;
	c.add(
		0.005,
		cord(
			[onHead(0, -0.057, 0.088), onHead(0.012, -0.0563, 0.087), onHead(0.0255, -0.0625, 0.077)],
			[0.0052 * s, 0.0054 * s, 0.002],
		),
	);
	c.add(
		0.005,
		cord(
			[onHead(0, -0.069, 0.087), onHead(0.012, -0.068, 0.085), onHead(0.024, -0.0635, 0.0775)],
			[0.0066 * s, 0.0056 * s, 0.002],
		),
	);
	c.mark(
		furrow(
			[onHead(0, -0.062, 0.0935), onHead(0.013, -0.0617, 0.09), onHead(0.0265, -0.0627, 0.0795)],
			0.0055,
			0.0042 * Math.min(1, s),
			0,
		),
		furrow([onHead(0.026, -0.0625, 0.0795), onHead(0.0295, -0.066, 0.0755)], 0.007, 0.0012 * Math.min(1, s), 0.2),
		// Under the lower lip, above the chin; and the line from the nose to the mouth's corner.
		furrow([onHead(0, -0.08, 0.0865), onHead(0.014, -0.0785, 0.0815)], 0.0085, 0.0028 * Math.min(1, s), 0),
		furrow(
			[onHead(0.0165, -0.0365, 0.0865), onHead(0.0275, -0.0485, 0.078), onHead(0.034, -0.0615, 0.0695)],
			0.009,
			0.0014 * Math.min(1, s),
			0.35,
		),
		furrow([onHead(0, -0.0455, 0.0965), onHead(0, -0.053, 0.0945)], 0.0045, 0.0012 * Math.min(1, s), 0),
	);
	// Under the jaw, up behind the chin.
	c.cut(0.014, e([0, -0.124, 0.03], [0.05 * w * k, 0.026, 0.046], [-14, 0, 0]));
	// The hollow of the cheek, under the bone.
	c.cut(0.016, e([0.0615 * w, -0.044, 0.049], [0.012, 0.018, 0.02], [0, 0, -14]));
	return c;
}

/** All of it within what clearance allows a head (metres from its middle). */
export const within = (most: number): Shape => ({
	c: HEAD.o,
	r: most,
	f: (x, y, z) => Math.hypot(x, y - HEAD.o[1], z) - most,
});

/** A blade: a rod flattened hard along `flat`, standing up along a line (a crest, a fin). */
export function blade(line: P[], high: number[], thick: number[], up: P): Shape {
	// (As a cord squeezed sideways: the field is worked out in a space stretched across the blade.)
	const u = unit(up);
	const from = line[0] as P;
	const to = line.at(-1) as P;
	const side = unit(cross(u, [to[0] - from[0], to[1] - from[1], to[2] - from[2]]));
	const k = Math.max(...high) / Math.max(...thick);
	const squash = cord(
		line.map((p) => p),
		high,
	);
	return {
		c: squash.c,
		r: squash.r,
		f: (x, y, z) => {
			const o = line[0] as P;
			const d = (x - o[0]) * side[0] + (y - o[1]) * side[1] + (z - o[2]) * side[2];
			const m = d * (k - 1);
			return squash.f(x + side[0] * m, y + side[1] * m, z + side[2] * m) * (0.35 + 0.65 / k);
		},
	};
}
