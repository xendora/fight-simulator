import type * as THREE from "three/webgpu";
import { KERB } from "../anim/kerbs";
import { TERRAIN } from "../anim/terrain";

/** How far the picture may yet be turned, once what's in it has been picked (radians: `SHAKE`, `ROLL`), by a blow. */
export const SHAKEN = 0.055;
/** The lowest anything can be, or any shadow fall: the bottom of the deepest hole there can be in a road (metres). */
export const DEEPEST = TERRAIN.maxDepth + KERB.down;
/** How far a shadow's edge is blurred, at the most (metres: the sun's map is coarse on lower settings). */
const BLUR = 0.2;

/** Numbers to a side: which way is in from it (a unit long), how far in the middle of the block is, and `falls`. */
const EACH = 5;
/** Its left, right, top and bottom, and the camera's own back. */
const SIDES = 5;
const OVERHEAD = { x: 0, y: 1, z: 0 } as const;

/**
 * What can be in a frame's picture. It's worked out once a frame, as soon as the camera's where it will be for it, and
 * whatever has very much of something to be drawn asks, bit by bit, and leaves out what can't be seen: three.js only
 * asks it of a whole mesh, and a mesh here is all there is of a thing in the street.
 *
 * It never leaves out what is in the picture, however little of it: a blow still turns the camera after this
 * (`SHAKEN`), and what's near an edge counts. With no camera (a test, or nothing drawn yet) everything's in it.
 */
export class InPicture {
	/** Whether there's a camera, and where. */
	private taken = false;
	private readonly camera = { x: 0, y: 0, z: 0 };
	/**
	 * Its sides. The last number of each is `falls`: how much further in from it a shadow gets for each metre it comes
	 * down, along the sun's light (or further out: less than 0).
	 */
	private readonly sides = new Float64Array(SIDES * EACH);
	/** How far past each side the middle of a square of the ground can be with some of it still in (see `ground`). */
	private readonly past = new Float64Array(SIDES);
	/** How far a shadow goes, along x and z, for each metre it comes down. */
	private alongX = 0;
	private alongZ = 0;
	/** How much of the picture's height a metre takes, a metre off. */
	private metre = 1;

	/** This frame's picture is taken with this, as it stands now, and the sun's over there (straight up, if it isn't said). */
	by(camera: THREE.Camera | null, sun: Readonly<{ x: number; y: number; z: number }> = OVERHEAD): this {
		this.taken = camera !== null;
		if (!camera) return this;
		camera.updateMatrixWorld();
		const m = camera.matrixWorld.elements as readonly number[];
		const p = camera.projectionMatrix.elements as readonly number[];
		const [across, up] = [p[0] as number, p[5] as number];
		// (Its middle needn't be the window's: see `GameView.room`.)
		const [right, over] = [p[8] as number, p[9] as number];
		this.camera.x = m[12] as number;
		this.camera.y = m[13] as number;
		this.camera.z = m[14] as number;
		this.metre = up / 2;
		this.alongX = -sun.x / sun.y;
		this.alongZ = -sun.z / sun.y;
		// (The camera's own axes are the first three columns of its matrix: across, up, and backwards.)
		this.side(0, m, 0, 0);
		this.side(1, m, 0, across / (1 - right));
		this.side(2, m, 0, -across / (1 + right));
		this.side(3, m, 4, up / (1 - over));
		this.side(4, m, 4, -up / (1 + over));
		return this;
	}

	/** One of its sides: which way is in from it is forwards, and so much along one of the camera's axes for each metre of that. */
	private side(side: number, m: readonly number[], axis: number, lean: number): void {
		const { sides, camera, alongX, alongZ } = this;
		const long = Math.hypot(1, lean);
		const x = (lean * (m[axis] as number) - (m[8] as number)) / long;
		const y = (lean * (m[axis + 1] as number) - (m[9] as number)) / long;
		const z = (lean * (m[axis + 2] as number) - (m[10] as number)) / long;
		const n = side * EACH;
		sides[n] = x;
		sides[n + 1] = y;
		sides[n + 2] = z;
		sides[n + 3] = -(x * camera.x + y * camera.y + z * camera.z);
		sides[n + 4] = x * alongX - y + z * alongZ + SHAKEN * Math.hypot(alongX, 1, alongZ);
	}

	/**
	 * Whether any of what's within `r` of here can be in it; or, with `shadow`, any of the shadow that throws, on
	 * whatever's in its way down to the ground.
	 */
	sees(x: number, y: number, z: number, r: number, shadow = false): boolean {
		if (!this.taken) return true;
		const { sides } = this;
		// (As far down as the top of it goes. It's all out if it's past one side where it is and at the end of that.)
		const down = shadow ? Math.max(0, y + r + DEEPEST) : 0;
		const reach = r + (shadow ? BLUR : 0) + this.shaken(x, y, z, r);
		for (let n = 0; n < SIDES * EACH; n += EACH) {
			const inside = this.inside(n, x, y, z) + reach;
			if (inside < 0 && inside + (sides[n + 4] as number) * down < 0) return false;
		}
		return true;
	}

	/** The same of an upright box, by its corners: closer than a ball round it, for something as long as a building. */
	seesBox({ min, max }: Readonly<THREE.Box3>, shadow = false): boolean {
		if (!this.taken) return true;
		const { sides } = this;
		const x = (min.x + max.x) / 2;
		const y = (min.y + max.y) / 2;
		const z = (min.z + max.z) / 2;
		const [wide, tall, deep] = [max.x - x, max.y - y, max.z - z];
		const down = shadow ? Math.max(0, max.y + DEEPEST) : 0;
		const room = (shadow ? BLUR : 0) + this.shaken(x, y, z, Math.hypot(wide, tall, deep));
		for (let n = 0; n < SIDES * EACH; n += EACH) {
			const reach =
				Math.abs(sides[n] as number) * wide +
				Math.abs(sides[n + 1] as number) * tall +
				Math.abs(sides[n + 2] as number) * deep;
			const inside = this.inside(n, x, y, z) + reach + room;
			if (inside < 0 && inside + (sides[n + 4] as number) * down < 0) return false;
		}
		return true;
	}

	/**
	 * Which squares of the ground can be, with as much as `up` above and below them: `across` of them each way, `long`
	 * metres across, the first of them from `from` on (along x, and z). Into `out`, a row along x at a time: 1 for each that
	 * can, and 0 for one that can't. Says whether any of that's other than it was.
	 */
	ground(out: Uint8Array, across: number, long: number, from: number, up: number): boolean {
		const { taken, sides, past } = this;
		for (let s = 0; s < SIDES; s++) {
			const n = s * EACH;
			const level = Math.abs(sides[n] as number) + Math.abs(sides[n + 2] as number);
			past[s] = (sides[n + 3] as number) + (level * long) / 2 + Math.abs(sides[n + 1] as number) * up;
		}
		let other = false;
		for (let k = 0; k < across * across; k++) {
			const x = from + ((k % across) + 0.5) * long;
			const z = from + (Math.floor(k / across) + 0.5) * long;
			const shaken = this.shaken(x, 0, z, long + up);
			let seen = 1;
			for (let s = 0; taken && s < SIDES && seen === 1; s++) {
				const n = s * EACH;
				const inside = (sides[n] as number) * x + (sides[n + 2] as number) * z + (past[s] as number);
				if (inside + shaken < 0) seen = 0;
			}
			if (out[k] === seen) continue;
			out[k] = seen;
			other = true;
		}
		return other;
	}

	/** How much of the picture's height a metre takes here (1: all of it). */
	size(x: number, y: number, z: number): number {
		return this.taken ? this.metre / Math.max(this.inside(0, x, y, z), 1e-3) : Number.POSITIVE_INFINITY;
	}

	/** How far in a point is from the side whose numbers start here. */
	private inside(n: number, x: number, y: number, z: number): number {
		const s = this.sides;
		return (s[n] as number) * x + (s[n + 1] as number) * y + (s[n + 2] as number) * z + (s[n + 3] as number);
	}

	/** How far a blow can yet move, in the picture, anything within `r` of here: the further off it is, the more. */
	private shaken(x: number, y: number, z: number, r: number): number {
		const dx = x - this.camera.x;
		const dy = y - this.camera.y;
		const dz = z - this.camera.z;
		return SHAKEN * (Math.sqrt(dx * dx + dy * dy + dz * dz) + r);
	}
}
