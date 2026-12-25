import { dFdx, dFdy, Fn, float, If, mix, step, texture, vec2, vec4 } from "three/tsl";
import type * as THREE from "three/webgpu";
import { painted } from "../paint/easel";
import { CELL, paintInsets, STEEPEST } from "../paint/insets";
import type { Picture } from "../paint/picture";
import { textureOf } from "./pictures";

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

let sheet: THREE.Texture | null = null;

/** The sheet, made the first time it's asked for. */
export function insetSheet(): THREE.Texture {
	sheet ??= textureOf(painted("street insets", paintInsets)[0] as Picture, { anisotropy: 4 });
	return sheet;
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
