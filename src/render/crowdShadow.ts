import * as THREE from "three/webgpu";
import type { Hair, Long, Wear } from "./crowdBodies";
import { Row } from "./crowdParts";
import { unseenMany } from "./shadows";

/**
 * What stands for a part of somebody in the sun's map: a barrel (see `barrel`) that goes `w` out to each side and `d`
 * to the front and the back, `h` long, its middle at `y` and `z` in the part's own frame. `over`: wide end down.
 */
export interface StandIn {
	w: number;
	d: number;
	h: number;
	y: number;
	z: number;
	over?: boolean;
}

/**
 * Everybody's shadow is thrown by these and not by what they're drawn with, however near they are and whatever the
 * graphics setting: so it stays as it is while somebody goes from being drawn in full to being drawn simply (`Part`),
 * and it's a third of the triangles, all in two draws. The numbers were found by trying: as little as can be of each
 * part's outline is wrong, from any side (it's some 6 mm on a whole person, and the finest thing in the map is 35 mm).
 * A hand is part of its forearm, and hair part of the head, but for long hair and the peak of a cap.
 */
export const STAND_INS = {
	torso: {
		shirt: [{ w: 0.185, d: 0.116, h: 0.815, y: 0.23, z: 0 }],
		jacket: [{ w: 0.193, d: 0.128, h: 0.855, y: 0.215, z: 0 }],
		coat: [{ w: 0.196, d: 0.127, h: 0.75, y: 0.26, z: 0 }],
		dress: [{ w: 0.17, d: 0.106, h: 0.71, y: 0.28, z: 0 }],
		hoodie: [{ w: 0.193, d: 0.128, h: 0.875, y: 0.22, z: 0 }],
	},
	skirt: {
		dress: [
			{ w: 0.245, d: 0.235, h: 0.365, y: -0.34, z: -0.005, over: true },
			{ w: 0.195, d: 0.145, h: 0.33, y: -0.07, z: -0.005, over: true },
		],
		coat: [
			{ w: 0.22, d: 0.19, h: 0.335, y: -0.31, z: -0.005, over: true },
			{ w: 0.19, d: 0.14, h: 0.29, y: -0.065, z: -0.005, over: true },
		],
	},
	thigh: [{ w: 0.073, d: 0.068, h: 0.544, y: -0.196, z: 0 }],
	shin: [{ w: 0.051, d: 0.051, h: 0.51, y: -0.191, z: 0 }],
	head: [{ w: 0.087, d: 0.112, h: 0.335, y: 0.137, z: -0.01 }],
	hair: {
		short: [],
		long: [{ w: 0.1, d: 0.052, h: 0.31, y: 0.04, z: -0.06 }],
		// (Its peak.)
		cap: [{ w: 0.09, d: 0.065, h: 0.02, y: 0.22, z: 0.1 }],
		beanie: [],
	},
	upperArm: [{ w: 0.052, d: 0.047, h: 0.376, y: -0.142, z: 0 }],
	forearm: [{ w: 0.038, d: 0.038, h: 0.424, y: -0.161, z: 0 }],
	shoe: [{ w: 0.05, d: 0.11, h: 0.06, y: -0.053, z: 0.035 }],
	// (The camera on somebody's shoulder.)
	camera: [{ w: 0.055, d: 0.25, h: 0.25, y: 0.11, z: 0.07 }],
} as const satisfies {
	torso: Record<Wear, readonly StandIn[]>;
	skirt: Record<Long, readonly StandIn[]>;
	hair: Record<Hair, readonly StandIn[]>;
	[part: string]: readonly StandIn[] | Record<string, readonly StandIn[]>;
};

/**
 * How many sides a barrel has; how far in from its ends it's widest and narrowest, as a share of its length; and how
 * wide it is at the narrow one, as a share of the other.
 */
const BARREL = { sides: 6, end: 0.12, narrows: 0.8 } as const;

/** The one shape they all are: a unit long, up y, a point at each end, and narrower toward its foot (as limbs are). */
export function barrel(): THREE.BufferGeometry {
	const { sides, end, narrows } = BARREL;
	const at: number[] = [0, 0.5, 0];
	const index: number[] = [];
	// (As wide, seen from most ways round, as something round would be.)
	const out = Math.PI / sides / Math.sin(Math.PI / sides);
	for (const [y, r] of [
		[0.5 - end, out],
		[end - 0.5, out * narrows],
	] as const)
		for (let k = 0; k < sides; k++) {
			const a = ((k + 0.5) / sides) * Math.PI * 2;
			at.push(Math.sin(a) * r, y, Math.cos(a) * r);
		}
	at.push(0, -0.5, 0);
	const foot = 1 + 2 * sides;
	for (let k = 0; k < sides; k++) {
		const [a, b] = [1 + k, 1 + ((k + 1) % sides)];
		const [c, d] = [a + sides, b + sides];
		index.push(0, a, b, a, c, b, b, c, d, foot, d, c);
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
	geo.setIndex(index);
	geo.computeVertexNormals();
	return geo;
}

/** The most stand-ins anyone has: big (torso, a skirt's two, the legs' four), and the rest (head, hair, arms, shoes, a camera). */
const MOST = { big: 7, rest: 9 } as const;

/** Everybody's stand-ins, laid afresh each frame (`empty`, `put` for each part of each of them, `fill`). */
export class CrowdShadow {
	/** What's big enough to have a shadow on every setting; and the rest, which has none on Low. */
	readonly big: Row;
	readonly rest: Row;

	constructor(people: number) {
		const shape = barrel();
		this.big = new Row(unseenMany(shape, people * MOST.big, true));
		this.rest = new Row(unseenMany(shape, people * MOST.rest, false));
	}

	empty(): void {
		this.big.count = this.rest.count = 0;
	}

	/** What stands for a part that's here. */
	put(at: Readonly<THREE.Matrix4>, by: readonly StandIn[], row: Row): void {
		const to = row.mesh.instanceMatrix.array;
		const m = at.elements as readonly number[];
		for (const s of by) {
			// (The other way up is half a turn round its x: it goes on facing out.)
			const up = s.over ? -1 : 1;
			let o = row.count++ * 16;
			for (let k = 0; k < 4; k++, o++) {
				const y = m[4 + k] as number;
				const z = m[8 + k] as number;
				to[o] = (m[k] as number) * s.w;
				to[o + 4] = y * s.h * up;
				to[o + 8] = z * s.d * up;
				to[o + 12] = (m[12 + k] as number) + y * s.y + z * s.z;
			}
		}
	}

	fill(): void {
		this.big.fill();
		this.rest.fill();
	}

	showExtras(on: boolean): void {
		this.big.showExtras(on);
		this.rest.showExtras(on);
	}
}
