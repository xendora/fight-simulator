import * as THREE from "three/webgpu";
import { BRICK, WALL_THICK } from "../content/city";
import { SET_BACK } from "./ragged";

/**
 * A punched window is set back in its wall (`SET_BACK`), so there's a shadow in
 * its opening and the wall is seen to have a thickness. A window runs over two
 * blocks, one over the other (`ChunkDef.sill` is the lower), and both are drawn
 * by the one shape, made here: the lower one, a unit block with +z out of the
 * wall, its opening going on over the top of it into the other. The upper is
 * the same upside down (the opening's as far from the top as from the foot:
 * `BRICK.pane`).
 *
 * It's only ever cut into the block: to the fight the wall is solid out to its
 * face there as anywhere, so nothing may stand out from it. What's painted on
 * each of its faces goes by where they are, as everywhere on a building (see
 * `facade.ts`).
 */
export function windowBlock(): THREE.BufferGeometry {
	const P = BRICK.pane;
	const [x0, x1] = [P.x0 - 0.5, P.x1 - 0.5];
	const foot = 2 * P.y0 - 0.5;
	const back = 0.5 - SET_BACK / WALL_THICK;
	const position: number[] = [];
	const normal: number[] = [];
	const uv: number[] = [];
	const index: number[] = [];
	/** A flat face: its corners (counter-clockwise, seen from outside), and which of them its triangles join. */
	const face = (
		n: readonly [number, number, number],
		corners: readonly (readonly number[])[],
		join: readonly number[],
	) => {
		const first = position.length / 3;
		for (const c of corners) {
			position.push(...c);
			normal.push(...n);
			uv.push((c[0] as number) + 0.5, (c[1] as number) + 0.5);
		}
		for (const i of join) index.push(first + i);
	};
	const FOUR = [0, 1, 2, 0, 2, 3];
	// Its front and its top, round the opening: an upright U each, its triangles joining only its own corners (where one
	// ends part of the way along another's side, light comes through).
	const U = [0, 1, 4, 0, 4, 5, 0, 5, 7, 5, 6, 7, 1, 2, 4, 2, 3, 4];
	const h = 0.5;
	face(
		[0, 0, 1],
		[
			[-h, -h, h],
			[h, -h, h],
			[h, h, h],
			[x1, h, h],
			[x1, foot, h],
			[x0, foot, h],
			[x0, h, h],
			[-h, h, h],
		],
		U,
	);
	face(
		[0, 1, 0],
		[
			[h, h, -h],
			[-h, h, -h],
			[-h, h, h],
			[x0, h, h],
			[x0, h, back],
			[x1, h, back],
			[x1, h, h],
			[h, h, h],
		],
		U,
	);
	// Its back, its ends and its foot.
	face(
		[0, 0, -1],
		[
			[h, -h, -h],
			[-h, -h, -h],
			[-h, h, -h],
			[h, h, -h],
		],
		FOUR,
	);
	face(
		[-1, 0, 0],
		[
			[-h, -h, -h],
			[-h, -h, h],
			[-h, h, h],
			[-h, h, -h],
		],
		FOUR,
	);
	face(
		[1, 0, 0],
		[
			[h, -h, h],
			[h, -h, -h],
			[h, h, -h],
			[h, h, h],
		],
		FOUR,
	);
	face(
		[0, -1, 0],
		[
			[-h, -h, -h],
			[h, -h, -h],
			[h, -h, h],
			[-h, -h, h],
		],
		FOUR,
	);
	// The window at the back of its opening, the opening's two sides, and the sill. (Those that go on into the other
	// block run a hair over into it: they meet in the middle of the glass, where light through the join is seen.)
	const over = h + OVER;
	face(
		[0, 0, 1],
		[
			[x0, foot, back],
			[x1, foot, back],
			[x1, over, back],
			[x0, over, back],
		],
		FOUR,
	);
	face(
		[1, 0, 0],
		[
			[x0, foot, h],
			[x0, foot, back],
			[x0, over, back],
			[x0, over, h],
		],
		FOUR,
	);
	face(
		[-1, 0, 0],
		[
			[x1, foot, back],
			[x1, foot, h],
			[x1, over, h],
			[x1, over, back],
		],
		FOUR,
	);
	face(
		[0, 1, 0],
		[
			[x0, foot, h],
			[x1, foot, h],
			[x1, foot, back],
			[x0, foot, back],
		],
		FOUR,
	);
	const g = new THREE.BufferGeometry();
	g.setIndex(index);
	g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
	g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
	g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
	return g;
}

/** How far the glass and the sides of the opening run over into the window's other half (a share of the block's height). */
const OVER = 0.0006;

const UP = new THREE.Vector3(0, 1, 0);
const OUT = new THREE.Vector3(0, 0, 1);

/** How that block is turned to look out of its wall: along x or z, one way or the other; and its upper half, upside down. */
export function windowTurn(through: "x" | "z", out: 1 | -1, upper: boolean): THREE.Quaternion {
	const round = through === "z" ? (out > 0 ? 0 : Math.PI) : (out * Math.PI) / 2;
	const q = new THREE.Quaternion().setFromAxisAngle(UP, round);
	return upper ? q.multiply(new THREE.Quaternion().setFromAxisAngle(OUT, Math.PI)) : q;
}
