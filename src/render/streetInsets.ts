import { dFdx, dFdy, Fn, float, If, mix, step, texture, vec2, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import { stoneHash } from "../anim/paving";
import type { InsetKind } from "../content/streetMarks";

/**
 * What's let into the street, close up (see `INSETS` in
 * src/content/streetMarks.ts): one small sheet of four pictures, a round
 * cover in its frame, a square one of two leaves, a gutter's grate and a slab
 * with blisters, worked out in code the first time it's asked for and kept.
 * R and G are which way the surface leans, B how light or dark it is, and A
 * how much of it is there (none in a grate's slots and a cover's keyholes).
 * The street's shader reads it only where there's something let in, and so
 * does a cover's or a slab's own once it's out of its bed.
 */

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;

/** The pictures, as they're numbered: two rows of two on the sheet. */
export const INSET_PICTURES: readonly InsetKind[] = ["blisters", "manhole", "hatch", "grate"];

/** How many texels across a picture is, and how steep the steepest slope on it is (added to the way up). */
const CELL = 256;
const STEEPEST = 1.1;

/** What a picture is at a point: how high (metres), how light (0.5: as its colour), and whether it's a hole. */
interface Relief {
	height: number;
	tone: number;
	hole: boolean;
}

/** From 1 to 0 as `d` goes from `a` to `b`. */
const falls = (a: number, b: number, d: number) => {
	const t = Math.max(0, Math.min(1, (d - a) / (b - a)));
	return 1 - t * t * (3 - 2 * t);
};
const wrap = (v: number) => v - Math.floor(v);

/** Smooth noise (0..1), `cells` of it across a picture. */
function noise(u: number, v: number, cells: number, salt: number): number {
	const [x, y] = [u * cells, v * cells];
	const [i, j] = [Math.floor(x), Math.floor(y)];
	const [s, t] = [x - i, y - j].map((f) => f * f * (3 - 2 * f)) as [number, number];
	const at = (a: number, b: number) => stoneHash(i + a, j + b, 16 + salt);
	return (at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t;
}

/** Each picture, at (u, v) from its middle (−1..1 each way; a grate's long way is u), and its size (metres). */
const PICTURES: Readonly<Record<InsetKind, { size: number; at: (u: number, v: number) => Relief }>> = {
	// Six by six domes, flat on top, on a slab worn smooth between them.
	blisters: {
		size: 0.4,
		at: (u, v) => {
			const r = Math.hypot(wrap(u * 3) - 0.5, wrap(v * 3) - 0.5);
			const dome = falls(0.17, 0.29, r);
			return { height: 0.005 * dome, tone: 0.44 + 0.1 * dome + 0.06 * (noise(u, v, 5, 0) - 0.5), hole: false };
		},
	},
	// A round lid in a square frame bedded in concrete: raised studs inside a plain rim, a boss, two keyholes.
	manhole: {
		size: 0.72,
		at: (u, v) => {
			const r = Math.hypot(u, v);
			const square = Math.max(Math.abs(u), Math.abs(v));
			const rust = 0.1 * (noise(u, v, 4, 1) - 0.5) + 0.06 * (noise(u, v, 19, 2) - 0.5);
			if (square > 0.965) return { height: -0.008, tone: 0.16, hole: false };
			// (The frame, and the concrete in its corners.)
			if (r > 0.96) return { height: 0.0005 * noise(u, v, 40, 3), tone: 0.86 + 2 * rust, hole: false };
			if (r > 0.9) return { height: 0.002, tone: 0.5 + rust, hole: false };
			if (r > 0.875) return { height: -0.008, tone: 0.1, hole: false };
			if (r > 0.79) return { height: 0.004, tone: 0.56 + rust, hole: false };
			const key = Math.max((Math.abs(Math.abs(u) - 0.62) - 0.055) / 0.05, (Math.abs(v) - 0.03) / 0.05);
			if (key < 0) return { height: -0.012, tone: 0.08, hole: true };
			const ring = falls(0.012, 0.03, Math.abs(r - 0.33));
			const boss = falls(0.2, 0.23, r);
			const stud = Math.max(Math.abs(wrap(u * 4.5) - 0.5), Math.abs(wrap(v * 4.5) - 0.5));
			const raised = Math.max(ring, boss, r > 0.4 && r < 0.76 ? falls(0.3, 0.37, stud) : 0);
			return { height: 0.004 * raised, tone: 0.34 + 0.24 * raised + rust, hole: false };
		},
	},
	// Two leaves of tread plate in a frame, their join down the middle, and a slot in each corner to lift them by.
	hatch: {
		size: 0.8,
		at: (u, v) => {
			const square = Math.max(Math.abs(u), Math.abs(v));
			const rust = 0.1 * (noise(u, v, 4, 4) - 0.5) + 0.06 * (noise(u, v, 19, 5) - 0.5);
			if (square > 0.965) return { height: -0.008, tone: 0.16, hole: false };
			if (square > 0.9) return { height: 0.002, tone: 0.54 + rust, hole: false };
			if (square > 0.88 || Math.abs(u) < 0.012) return { height: -0.006, tone: 0.1, hole: false };
			const slot = Math.max(
				(Math.abs(Math.abs(u) - 0.16) - 0.05) / 0.04,
				(Math.abs(Math.abs(v) - 0.76) - 0.018) / 0.04,
			);
			if (slot < 0) return { height: -0.012, tone: 0.08, hole: true };
			// (The plate's bars: short, raised, each lying across the ones beside it.)
			const [a, b] = [Math.floor(u * 7), Math.floor(v * 7)];
			const [p, q] = [wrap(u * 7) - 0.5, wrap(v * 7) - 0.5];
			const [along, over] = (a + b) % 2 === 0 ? [p + q, p - q] : [p - q, p + q];
			const bar = falls(0.8, 1, Math.hypot(along / 0.52, over / 0.2));
			return { height: 0.003 * bar, tone: 0.36 + 0.24 * bar + rust, hole: false };
		},
	},
	// Bars across a gutter's pot, the dark between them.
	grate: {
		size: 0.4,
		at: (u, v) => {
			const rust = 0.12 * (noise(u, v, 4, 6) - 0.5);
			if (Math.max(Math.abs(u), Math.abs(v)) > 0.955) return { height: -0.006, tone: 0.14, hole: false };
			const across = Math.abs(wrap(u * 3.5) - 0.5);
			if (Math.abs(v) < 0.76 && Math.abs(u) < 0.88 && across < 0.27) return { height: -0.014, tone: 0.05, hole: true };
			return { height: 0.002, tone: 0.5 + rust, hole: false };
		},
	},
};

let sheet: THREE.DataTexture | null = null;

/** The sheet, made the first time it's asked for. */
export function insetSheet(): THREE.DataTexture {
	if (sheet) return sheet;
	const size = CELL * 2;
	const out = new Uint8Array(size * size * 4);
	const heights = new Float32Array(CELL * CELL);
	for (const [n, kind] of INSET_PICTURES.entries()) {
		const picture = PICTURES[kind];
		const from = (n % 2) * CELL + Math.floor(n / 2) * CELL * size;
		const at = (i: number) => ((i + 0.5) / CELL) * 2 - 1;
		for (let j = 0; j < CELL; j++) {
			for (let i = 0; i < CELL; i++) {
				const { height, tone, hole } = picture.at(at(i), at(j));
				heights[j * CELL + i] = height;
				const k = (from + j * size + i) * 4;
				out[k + 2] = Math.round(Math.max(0, Math.min(1, tone)) * 255);
				out[k + 3] = hole ? 0 : 255;
			}
		}
		// (Each way, how far it falls from the texel before to the one after: the way it leans.)
		const across = (2 * picture.size) / CELL;
		const h = (i: number, j: number) =>
			heights[Math.max(0, Math.min(CELL - 1, j)) * CELL + Math.max(0, Math.min(CELL - 1, i))] as number;
		const lean = (fall: number) => {
			const s = Math.max(-STEEPEST, Math.min(STEEPEST, fall / across));
			return Math.round((s / STEEPEST) * 127) + 128;
		};
		for (let j = 0; j < CELL; j++) {
			for (let i = 0; i < CELL; i++) {
				const k = (from + j * size + i) * 4;
				out[k] = lean(h(i - 1, j) - h(i + 1, j));
				out[k + 1] = lean(h(i, j - 1) - h(i, j + 1));
			}
		}
	}
	const tex = new THREE.DataTexture(out, size, size, THREE.RGBAFormat);
	tex.colorSpace = THREE.NoColorSpace;
	tex.generateMipmaps = true;
	tex.magFilter = THREE.LinearFilter;
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.anisotropy = 4;
	tex.needsUpdate = true;
	sheet = tex;
	return tex;
}

/** What the picture of something let in says at a point of it. */
export interface InsetNodes {
	/** Which way it leans here (world x and z, added to the way up). */
	tilt: V2;
	/** What its colour is multiplied by. */
	tone: F;
	/** How much of a hole there is through it here. */
	hole: F;
}

/**
 * The picture (`picture`: its number) of what's let in at a point `P` of the
 * ground (x, z), `uv` of the way across it and `half` its size each way
 * (metres), read only where `there` is over a half. (One longer along z than
 * along x is its picture turned.)
 */
export function insetNodes(P: V2, uv: V2, half: V2, picture: F, there: F): InsetNodes {
	const turned = step(half.x.add(0.01), half.y);
	const read = Fn(() => {
		const out = vec4(0.5, 0.5, 0.5, 1).toVar();
		const on = there.toVar();
		const cell = vec2(picture.mod(2), picture.div(2).floor());
		// (Kept half a texel inside its own picture.)
		const across = mix(uv, uv.yx, turned).clamp(0.5 / CELL, 1 - 0.5 / CELL);
		const at = cell.add(across).div(2).toVar();
		// How much of the sheet a pixel covers: worked out from the ground, which runs on over the edges of these.
		const per = vec2(0.25, 0.25).div(half);
		const covers = (ground: V2) => mix(ground.mul(per), ground.mul(per).yx, turned);
		const gx = covers(dFdx(P)).toVar();
		const gy = covers(dFdy(P)).toVar();
		If(on.greaterThan(0.5), () => {
			out.assign(texture(insetSheet(), at).grad(gx, gy));
		});
		return out;
	})() as THREE.Node<"vec4">;
	const lean = read.xy
		.sub(128 / 255)
		.mul(255 / 127)
		.mul(STEEPEST);
	return {
		tilt: mix(lean, lean.yx, turned).mul(there),
		tone: mix(float(1), read.z.mul(2), there),
		hole: float(1).sub(read.w).mul(there),
	};
}
