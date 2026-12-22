import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";

/**
 * The shapes of the cars and vans, made in code once at the start. Five
 * kinds: a saloon, a hatchback, an estate, a taxi (a saloon with its sign on
 * the roof) and a van, each to a real car's proportions and made to the box
 * the simulation gives it, never reaching past it: what's drawn is where the
 * car is.
 *
 * The body is lofted, not extruded: a cross-section at every ring along the
 * car, each worked out from the side profile (how high the top and bottom
 * are there, the wheel arches cut up into the bottom), the plan (narrower to
 * the ends, the corners rounded off) and the section (tucked in at the sill,
 * fullest at the shoulder, rounding over onto a crowned bonnet and boot).
 * The cabin is lofted over it the same way: its sides lean in (tumblehome),
 * its roof is crowned, and the windscreen and the back window are part of
 * the same skin, raked and curved with it. The glass is flush in it, framed
 * in black; the B-pillars are black. Lights wrap round the corners; grille,
 * plates, handles, mirrors on stalks, wipers, roof rails (on the estate), the
 * taxi's sign, the van's rails and rear doors are set on it. The shut lines
 * are painted by the paint's shader (see `seams`), not built.
 *
 * It's not empty: seats with headrests, a dashboard, a steering wheel, the
 * console, the floor, the door cards and the headlining (the inside of the
 * shell: every car material is drawn both sides, the back face in the
 * colour of what's inside, see `CarModel`), an engine under the bonnet, a
 * boot floor, and the van's cargo bay. Coarse, since it's seen through glass
 * or in a cut.
 *
 * Three meshes a car (see `CarModel`): the lower body (paint, lights), the
 * cabin with what's in it (paint, glass, lights) and the four wheels (tyre,
 * paint). "Paint" is one material for everything solid: each point carries
 * its colour and how it's finished (`FINISH`: in the car's paint, or its own
 * colour as black plastic, chrome, rubber, cloth...), so a car is still one
 * shader program and few draws. The body and the cabin are dented as one
 * piece each, so what's set in them goes with them.
 */

export type CarBody = "sedan" | "hatch" | "estate" | "taxi" | "van";

/** A car's kind, by what it is and its colour: a van is a van, a taxi's yellow a taxi; the rest by colour. */
export function bodyFor(van: boolean, color: number): CarBody {
	if (van) return "van";
	if (color === TAXI) return "taxi";
	const kinds: readonly CarBody[] = ["sedan", "hatch", "estate"];
	return kinds[Math.floor(Math.abs(Math.sin(color * 0.000317) * 9301)) % kinds.length] as CarBody;
}

/** The taxis' yellow (see `cityProps`). */
const TAXI = 0xf2c21a;

/** What each group of a mesh is drawn in. */
export const LOWER = { paint: 0, lights: 1 } as const;
export const CABIN = { paint: 0, glass: 1, lights: 2 } as const;
export const WHEELS = { tyre: 0, paint: 1 } as const;

/**
 * How a point is finished: painted (1: in the car's paint, its own colour then only what's seen inside it; 0: in
 * its own colour), roughness and metalness (if not painted), and whether it's outside (1: dirty, weathered) or in.
 */
export type Finish = readonly [number, number, number, number];
export const FINISH = {
	paint: [1, 0.4, 0.2, 1],
	black: [0, 0.62, 0, 1],
	gloss: [0, 0.2, 0.1, 1],
	chrome: [0, 0.14, 1, 1],
	alloy: [0, 0.28, 0.9, 1],
	steel: [0, 0.5, 0.5, 1],
	plastic: [0, 0.38, 0, 1],
	rubber: [0, 0.85, 0, 1],
	cloth: [0, 0.95, 0, 0],
	vinyl: [0, 0.5, 0, 0],
	engine: [0, 0.55, 0.6, 0],
} as const satisfies Record<string, Finish>;

/** Colours (sRGB). */
const COL = {
	under: 0x161718,
	gloss: 0x0b0b0c,
	black: 0x1b1c1e,
	well: 0x0a0a0b,
	chrome: 0xc4c8cc,
	plate: 0xe4e0d2,
	rearPlate: 0xe3c33a,
	letters: 0x141416,
	amber: 0xc9821f,
	reverse: 0xd6d6d2,
	door: 0x3d3a36,
	lining: 0x958f85,
	bay: 0x262626,
	carpet: 0x1d1c1b,
	seat: 0x2b2c2f,
	taxiSeat: 0x5a4a38,
	dash: 0x1c1d1f,
	vanDash: 0x3a3b3e,
	block: 0x45484b,
	cover: 0x18191a,
	battery: 0x131313,
	red: 0x9c1a16,
	ply: 0x9a7a4e,
	card: 0x9b7c55,
	alloy: 0xa9adb2,
	steel: 0x2e3032,
	cap: 0xaeb2b6,
	disc: 0x6b6966,
	caliper: 0x7d1a18,
	tyre: 0x18181a,
	head: 0xfff4c2,
	headDim: 0x8c8676,
	tail: 0xd01212,
	tailDim: 0x5a0d0d,
} as const;

export interface CarShapes {
	lower: THREE.BufferGeometry;
	cabin: THREE.BufferGeometry;
	wheels: THREE.BufferGeometry;
	/** Each wheel's middle (in the car's frame), and which of them each vertex of `wheels` belongs to. */
	wheelAt: THREE.Vector3[];
	wheelOf: Uint8Array;
	/** The top of the body (the belt line) and of the roof, in the car's frame. */
	belt: number;
	roofTop: number;
	/** How big a wheel is. */
	tyre: number;
	/** Where the shut lines are, for the paint's shader (see `CarModel`), in the frame `inThing` reads. */
	seams: Seams;
}

/**
 * The shut lines, in the car's frame with y up from the ground (metres). `side`: up to four gaps across the
 * doors (z; far off for none). `door`: the doors' bottom edge (y), how high the gaps run (y), and along what
 * stretch of the car the bottom edge runs (z from, z to). `top`: the bonnet's back and front edges (z), half its
 * width, and the boot lid's front edge (z; far behind for none). `back`: the lid's or the rear doors' bottom edge
 * on the back (y), half their width, whether they're split down the middle (1), and half the boot lid's width on top.
 */
export interface Seams {
	side: THREE.Vector4;
	door: THREE.Vector4;
	top: THREE.Vector4;
	back: THREE.Vector4;
}

type Pt = readonly [number, number];
type Side = "g" | "t" | "p";

/** A kind of car, in metres, for the box it was drawn to (`ref`); y is up from the ground. */
interface Spec {
	ref: Vec3;
	/** Tyre radius and width; where the axles are along it, and how far the arch stands off the tyre. */
	r: number;
	w: number;
	front: number;
	rear: number;
	arch: number;
	/** How high the sills are, and the body's bottom at the very front and back. */
	sill: number;
	nose: number;
	tail: number;
	/** Half the body's width (the mirrors reach past it), and how round its corners are seen from above. */
	body: number;
	plan: Pt;
	/** The top of the body from the front back (z, y), then the cabin's top from the windscreen's foot to its end. */
	top: readonly Pt[];
	roof: readonly Pt[];
	/** Where the windscreen meets the roof, and where the back window is (from, to), if it has one. */
	screen: number;
	backGlass: Pt | null;
	/** The side windows from the front back: glass, black trim or paint. */
	sides: readonly (readonly [number, number, Side])[];
	/** How far in from the body the cabin stands, how much it leans in to the roof, its crown and the bonnet's. */
	shIn: number;
	tumble: number;
	crown: number;
	deck: number;
	seams: { side: number[]; door: number[]; top: number[]; back: number[] };
	/** Alloy wheels (spokes), or steel ones with a hubcap. */
	spokes: number;
	/** Where the B-pillar is (the seats are set by it). */
	pillar: number;
}

const CAR_REF: Vec3 = { x: 0.95, y: 0.72, z: 2.15 };
const VAN_REF: Vec3 = { x: 1.05, y: 1.0, z: 2.5 };

const NOSE: readonly Pt[] = [
	[2.15, 0.64],
	[2.12, 0.705],
	[2.05, 0.755],
	[1.8, 0.79],
	[1.3, 0.83],
	[0.95, 0.865],
];
const SCREEN: readonly Pt[] = [
	[0.95, 0.865],
	[0.6, 1.07],
	[0.25, 1.3],
	[0.08, 1.38],
	[-0.1, 1.415],
];
const CAR_SEAMS = {
	side: [0.93, -0.25, -0.95, 99],
	door: [0.29, 0.86, -0.95, 0.93],
};

const SEDAN: Spec = {
	ref: CAR_REF,
	r: 0.335,
	w: 0.215,
	front: 1.36,
	rear: -1.32,
	arch: 0.065,
	sill: 0.21,
	nose: 0.3,
	tail: 0.33,
	body: 0.9,
	plan: [0.36, 0.3],
	top: [...NOSE, [-1.36, 0.905], [-1.42, 0.93], [-1.9, 0.945], [-2.06, 0.935], [-2.12, 0.89], [-2.15, 0.8]],
	roof: [...SCREEN, [-0.6, 1.425], [-0.85, 1.39], [-1.05, 1.26], [-1.25, 1.06], [-1.36, 0.905]],
	screen: 0.12,
	backGlass: [-0.82, -1.34],
	sides: [
		[0.95, 0.72, "t"],
		[0.72, -0.21, "g"],
		[-0.21, -0.29, "t"],
		[-0.29, -0.98, "g"],
		[-0.98, -1.36, "p"],
	],
	shIn: 0.93,
	tumble: 0.17,
	crown: 0.035,
	deck: 0.03,
	seams: { ...CAR_SEAMS, top: [0.985, 2.07, 0.76, -1.4], back: [0.7, 0.74, 0, 0.74] },
	spokes: 5,
	pillar: -0.25,
};

const HATCH: Spec = {
	...SEDAN,
	top: [...NOSE, [-2.06, 0.91], [-2.12, 0.89], [-2.15, 0.83]],
	roof: [...SCREEN, [-1.35, 1.405], [-1.55, 1.375], [-1.8, 1.22], [-2.0, 1.05], [-2.06, 0.99]],
	backGlass: [-1.53, -2.03],
	sides: [
		[0.95, 0.72, "t"],
		[0.72, -0.2, "g"],
		[-0.2, -0.28, "t"],
		[-0.28, -1.08, "g"],
		[-1.08, -2.06, "p"],
	],
	seams: { ...CAR_SEAMS, top: [0.985, 2.07, 0.76, -1.53], back: [0.55, 0.68, 0, 0.62] },
	spokes: 6,
};

const ESTATE: Spec = {
	...HATCH,
	roof: [...SCREEN, [-1.8, 1.405], [-1.93, 1.38], [-2.0, 1.28], [-2.04, 1.1], [-2.06, 0.99]],
	backGlass: [-1.92, -2.05],
	sides: [
		[0.95, 0.72, "t"],
		[0.72, -0.2, "g"],
		[-0.2, -0.28, "t"],
		[-0.28, -0.98, "g"],
		[-0.98, -1.06, "t"],
		[-1.06, -1.86, "g"],
		[-1.86, -2.06, "p"],
	],
	seams: { ...CAR_SEAMS, top: [0.985, 2.07, 0.76, -1.92], back: [0.55, 0.7, 0, 0.62] },
	spokes: 7,
};

/** A taxi: the saloon, its roof a little lower so its sign fits in the box. */
const TAXI_SPEC: Spec = {
	...SEDAN,
	roof: SEDAN.roof.map(([z, y]) => [z, y > 1.25 ? 1.25 + (y - 1.25) * 0.5 : y] as Pt),
	spokes: 0,
};

const VAN: Spec = {
	ref: VAN_REF,
	r: 0.36,
	w: 0.235,
	front: 1.72,
	rear: -1.62,
	arch: 0.07,
	sill: 0.3,
	nose: 0.38,
	tail: 0.4,
	body: 1.0,
	plan: [0.32, 0.1],
	top: [
		[2.5, 0.84],
		[2.47, 0.95],
		[2.38, 1.03],
		[2.1, 1.08],
		[1.95, 1.1],
		[-2.46, 1.1],
		[-2.48, 1.07],
		[-2.5, 1.0],
	],
	roof: [
		[1.95, 1.1],
		[1.75, 1.36],
		[1.5, 1.68],
		[1.32, 1.88],
		[1.18, 1.955],
		[0.9, 1.975],
		[-2.3, 1.975],
		[-2.46, 1.96],
	],
	screen: 1.3,
	backGlass: null,
	sides: [
		[1.95, 1.84, "t"],
		[1.84, 1.04, "g"],
		[1.04, 0.95, "t"],
		[0.95, -2.46, "p"],
	],
	shIn: 0.975,
	tumble: 0.07,
	crown: 0.02,
	deck: 0.025,
	seams: {
		side: [1.92, 1.0, -0.4, 99],
		door: [0.4, 1.9, -0.4, 1.92],
		top: [1.98, 2.44, 0.86, -99],
		back: [0.45, 0.94, 1, 0],
	},
	spokes: 0,
	pillar: 1.0,
};

const SPECS: Record<CarBody, Spec> = { sedan: SEDAN, hatch: HATCH, estate: ESTATE, taxi: TAXI_SPEC, van: VAN };

const tint = new THREE.Color();
const ab = new THREE.Vector3();
const ac = new THREE.Vector3();
const nn = new THREE.Vector3();

/**
 * A mesh being made: points with their colour and finish, and triangles in groups. A loft's points are shared by
 * its triangles (one skin, shaded smooth, dented as one); a part made by three.js keeps its own (a box its sharp
 * edges).
 */
class Shape {
	readonly pos: number[] = [];
	private readonly uv: number[] = [];
	private readonly col: number[] = [];
	private readonly fin: number[] = [];
	private readonly groups: number[][];

	constructor(groups: number) {
		this.groups = Array.from({ length: groups }, () => []);
	}

	v(x: number, y: number, z: number, color: number, finish: Finish): number {
		this.pos.push(x, y, z);
		// (Laid across the side and the top alike: only the glass reads it, for its cracks.)
		this.uv.push((x + z) * 0.9, y * 0.9);
		tint.setHex(color);
		this.col.push(tint.r, tint.g, tint.b);
		this.fin.push(finish[0], finish[1], finish[2], finish[3]);
		return this.pos.length / 3 - 1;
	}

	/** A triangle; if `from` is given, turned to face away from that point (outward). */
	tri(group: number, a: number, b: number, c: number, from?: THREE.Vector3): void {
		const p = (i: number) => this.pos[i] as number;
		ab.set(p(b * 3) - p(a * 3), p(b * 3 + 1) - p(a * 3 + 1), p(b * 3 + 2) - p(a * 3 + 2));
		ac.set(p(c * 3) - p(a * 3), p(c * 3 + 1) - p(a * 3 + 1), p(c * 3 + 2) - p(a * 3 + 2));
		nn.crossVectors(ab, ac);
		if (nn.lengthSq() < 1e-12) return;
		if (from) {
			const mx = (p(a * 3) + p(b * 3) + p(c * 3)) / 3 - from.x;
			const my = (p(a * 3 + 1) + p(b * 3 + 1) + p(c * 3 + 1)) / 3 - from.y;
			const mz = (p(a * 3 + 2) + p(b * 3 + 2) + p(c * 3 + 2)) / 3 - from.z;
			if (nn.x * mx + nn.y * my + nn.z * mz < 0) {
				(this.groups[group] as number[]).push(a, c, b);
				return;
			}
		}
		(this.groups[group] as number[]).push(a, b, c);
	}

	/** A quad (a, b, c, d round it), as two triangles turned away from `from`. */
	quad(group: number, [a, b, c, d]: readonly number[], from: THREE.Vector3): void {
		this.tri(group, a as number, b as number, c as number, from);
		this.tri(group, a as number, c as number, d as number, from);
	}

	/** A part made by three.js, in one colour and finish; `flip` turns its faces over (a mirrored copy). */
	add(g: THREE.BufferGeometry, group: number, color: number, finish: Finish, flip = false): void {
		const P = g.getAttribute("position") as THREE.BufferAttribute;
		const first = this.pos.length / 3;
		for (let i = 0; i < P.count; i++) this.v(P.getX(i), P.getY(i), P.getZ(i), color, finish);
		const index = g.index ? Array.from(g.index.array) : Array.from({ length: P.count }, (_, i) => i);
		const out = this.groups[group] as number[];
		for (let t = 0; t < index.length; t += 3) {
			const a = first + (index[t] as number);
			const b = first + (index[t + 1] as number);
			const c = first + (index[t + 2] as number);
			if (flip) out.push(a, c, b);
			else out.push(a, b, c);
		}
	}

	/** The mesh, its groups in order (none for a group with nothing in it: it would be a draw of nothing). */
	build(): THREE.BufferGeometry {
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
		g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
		g.setAttribute("finish", new THREE.Float32BufferAttribute(this.fin, 4));
		const index: number[] = [];
		for (const [slot, tris] of this.groups.entries()) {
			if (tris.length === 0) continue;
			g.addGroup(index.length, tris.length, slot);
			for (const i of tris) index.push(i);
		}
		g.setIndex(index);
		g.computeVertexNormals();
		return g;
	}
}

/** The attributes every mesh drawn in the car's paint has (a shard knocked off, too: see `CarModel`). */
export function carAttributes(g: THREE.BufferGeometry, color: number, finish: Finish): THREE.BufferGeometry {
	const n = (g.getAttribute("position") as THREE.BufferAttribute).count;
	tint.setHex(color);
	const col = new Float32Array(n * 3);
	const fin = new Float32Array(n * 4);
	for (let i = 0; i < n; i++) {
		col.set([tint.r, tint.g, tint.b], i * 3);
		fin.set(finish, i * 4);
	}
	g.setAttribute("color", new THREE.BufferAttribute(col, 3));
	g.setAttribute("finish", new THREE.BufferAttribute(fin, 4));
	return g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
	new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** A box with rounded edges and corners (a superellipsoid: coarse, for cushions, mirrors, the taxi's sign). */
function soft(w: number, h: number, d: number, round = 0.35): THREE.BufferGeometry {
	const g = new THREE.SphereGeometry(1, 8, 4);
	const P = g.getAttribute("position") as THREE.BufferAttribute;
	const f = (v: number) => Math.sign(v) * Math.abs(v) ** round;
	for (let i = 0; i < P.count; i++) P.setXYZ(i, (f(P.getX(i)) * w) / 2, (f(P.getY(i)) * h) / 2, (f(P.getZ(i)) * d) / 2);
	g.deleteAttribute("normal");
	g.deleteAttribute("uv");
	return mergeVertices(g, 1e-5);
}

/** A shape turned about the x axis (a wheel's): `profile` is (radius, along the axle), out from the car at +x. */
function lathe(
	profile: readonly Pt[],
	segments: number,
	tread?: { rows: number[]; depth: number },
): THREE.BufferGeometry {
	const g = new THREE.LatheGeometry(
		profile.map(([r, a]) => new THREE.Vector2(r, a)),
		segments,
	);
	if (tread) {
		// Every other block of the tread stands proud: the tyre's grip, and its outline isn't a smooth circle.
		const P = g.getAttribute("position") as THREE.BufferAttribute;
		for (let i = 0; i <= segments; i++) {
			if (i % 2 === 0) continue;
			for (const j of tread.rows) {
				const k = i * profile.length + j;
				const s = 1 - tread.depth / Math.hypot(P.getX(k), P.getZ(k));
				P.setXYZ(k, P.getX(k) * s, P.getY(k), P.getZ(k) * s);
			}
		}
	}
	// (Turned round three.js's y; the wheel's axle is x. One point where its seam meets, so it's shaded smooth.)
	g.rotateZ(-Math.PI / 2);
	g.deleteAttribute("normal");
	g.deleteAttribute("uv");
	return mergeVertices(g, 1e-5);
}

/** The shapes of a car of this kind, made to its box (`half`: half its width, height and length), centred on it. */
export function carShapes(body: CarBody, half: Readonly<Vec3>): CarShapes {
	const s = SPECS[body];
	const van = body === "van";
	const L = s.ref.z;
	const zf = (s.roof[0] as Pt)[0];
	const zb = (s.roof[s.roof.length - 1] as Pt)[0];
	const archR = s.r + s.arch;
	// (The ends of the body stand a little in from the box's, so what's on the front and back stays in it.)
	const LE = L - 0.012;

	/** A line from the front back (z falling), read at z. */
	const along = (pts: readonly Pt[], z: number): number => {
		const first = pts[0] as Pt;
		const last = pts[pts.length - 1] as Pt;
		if (z >= first[0]) return first[1];
		if (z <= last[0]) return last[1];
		for (let i = 0; i < pts.length - 1; i++) {
			const a = pts[i] as Pt;
			const b = pts[i + 1] as Pt;
			if (z <= a[0] && z >= b[0]) return a[1] + ((b[1] - a[1]) * (z - a[0])) / (b[0] - a[0] || 1);
		}
		return last[1];
	};
	const top = (z: number) => along(s.top, z);
	const roofAt = (z: number) => along(s.roof, z);
	/** The bottom of the body: the sills, rising to the ends, and the arches cut up into it. */
	const bottom = (z: number): number => {
		let y = s.sill;
		const fa = s.front + archR;
		const ra = s.rear - archR;
		if (z > fa) y += (s.nose - s.sill) * ((z - fa) / (L - fa)) ** 2;
		if (z < ra) y += (s.tail - s.sill) * ((ra - z) / (L + ra)) ** 2;
		for (const axle of [s.front, s.rear]) {
			const d = z - axle;
			if (Math.abs(d) < archR) y = Math.max(y, s.sill + 0.95 * Math.sqrt(archR * archR - d * d));
		}
		return y;
	};
	/** Half the body's width: a little narrower to the ends, its corners rounded off. */
	const width = (z: number): number => {
		let w = s.body * (1 - 0.025 * (z / L) ** 2);
		const [rf, rr] = s.plan;
		const u = z > L - rf ? (z - (L - rf)) / rf : z < -L + rr ? (-L + rr - z) / rr : 0;
		const rad = z > 0 ? rf : rr;
		if (u > 0) w -= rad * (1 - Math.sqrt(Math.max(0, 1 - Math.min(1, u) ** 2)));
		return w;
	};
	/** How crowned the bonnet and boot are here: flat where the cabin stands on them. */
	const crownAt = (z: number) => s.deck * (z <= zf && z >= zb ? 0 : Math.min(1, (z > zf ? z - zf : zb - z) / 0.25));

	// The lower body's section at z: one side from the bottom's middle round to the top's (k 0..10), the other
	// mirrored. 0-2 underneath (to the sill), 2-7 the side, 8 the edge of the bonnet, boot or the cabin's foot.
	const K = 10;
	const DECK = 8;
	const lowerHalf = (z: number): Pt[] => {
		const yb = bottom(z);
		const yt = top(z);
		const hw = width(z);
		const H = yt - yb;
		const xF = hw * s.shIn;
		const c = crownAt(z);
		return [
			[0, yb],
			[hw - 0.06, yb + 0.004],
			[hw * 0.955, yb + Math.min(0.05, 0.25 * H)],
			[hw * 0.985, yb + 0.3 * H],
			[hw, yb + 0.55 * H],
			[hw * 0.993, yb + 0.8 * H],
			[hw * 0.975, yt - Math.min(0.03, 0.12 * H)],
			[hw * 0.952, yt - Math.min(0.008, 0.03 * H)],
			[xF, yt],
			[0.5 * xF, yt + c * 0.75],
			[0, yt + c],
		];
	};
	const loop = (side: readonly Pt[]): Pt[] => {
		const n = side.length - 1;
		const out: Pt[] = [...side];
		for (let k = n - 1; k >= 1; k--) out.push([-(side[k] as Pt)[0], (side[k] as Pt)[1]]);
		return out;
	};
	/** A point on the lower body's surface: at z, `k` of the way round one side (fractional), x signed by `sx`. */
	const onLower = (z: number, k: number, sx: number): THREE.Vector3 => {
		const sec = lowerHalf(Math.max(-L, Math.min(L, z)));
		const i = Math.min(K - 1, Math.max(0, Math.floor(k)));
		const t = k - i;
		const a = sec[i] as Pt;
		const b = sec[i + 1] as Pt;
		return new THREE.Vector3(sx * (a[0] + (b[0] - a[0]) * t), a[1] + (b[1] - a[1]) * t, z);
	};

	// The cabin's section at z: from the foot of one side over the roof to the other's. p0 the belt, p1-p2 the
	// side glass, p2-p3 its frame, p3-p5 round the corner (a pillar), p5-p7 the roof (or the windscreen).
	const HC = Math.max(...s.roof.map(([z, y]) => y - top(z)));
	const cabinHalf = (z: number): Pt[] => {
		const belt = top(z);
		const xb = width(z) * s.shIn;
		const roof = roofAt(z);
		const h = Math.max(0, roof - belt);
		const k = Math.min(1, h / HC);
		const xAt = (y: number) => xb - (s.tumble * (y - belt)) / HC;
		const crown = s.crown * k;
		const rc = 0.075 * k;
		const ry = 0.05 * k;
		const y1 = belt + 0.045 * k;
		const y2 = roof - 0.12 * k;
		const y3 = roof - crown - ry;
		const x3 = xAt(y3);
		const xE = x3 - rc;
		return [
			[xb, belt],
			[xAt(y1), y1],
			[xAt(y2), y2],
			[x3, y3],
			[x3 - rc * (1 - Math.SQRT1_2), y3 + ry * Math.SQRT1_2],
			[xE, roof - crown],
			[0.5 * xE, roof - crown * 0.25],
			[0, roof],
		];
	};

	// The rings along the car, front to back: closer round the nose and tail, the arches, and wherever a window,
	// pillar or the cabin starts or ends.
	const must: number[] = [LE, -LE, zf, zb, s.screen];
	if (s.backGlass) must.push(...s.backGlass);
	for (const [a, b] of s.sides) must.push(a, b);
	const may: number[] = [];
	for (const phi of [0, 0.45, 0.85, 1.2]) {
		may.push(L - s.plan[0] + s.plan[0] * Math.sin(phi), -L + s.plan[1] - s.plan[1] * Math.sin(phi));
	}
	for (const axle of [s.front, s.rear])
		for (let i = 0; i <= 6; i++) may.push(axle + archR * Math.cos((i / 6) * Math.PI));
	for (const [z] of [...s.top, ...s.roof]) may.push(z);
	const keep: number[] = [];
	for (const z of must.sort((a, b) => b - a)) if (!keep.some((k) => Math.abs(k - z) < 0.012)) keep.push(z);
	for (const z of may) if (!keep.some((k) => Math.abs(k - z) < 0.025)) keep.push(z);
	keep.sort((a, b) => b - a);
	const zs: number[] = [];
	for (const [i, z] of keep.entries()) {
		zs.push(z);
		const next = keep[i + 1];
		if (next === undefined) break;
		const n = Math.ceil((z - next) / 0.21);
		for (let j = 1; j < n; j++) zs.push(z + ((next - z) * j) / n);
	}
	const inCabin = (z: number) => z <= zf + 1e-6 && z >= zb - 1e-6;

	const lower = new Shape(2);
	const cabin = new Shape(3);
	const from = new THREE.Vector3();

	/** A loft: the same points of each ring along `rings`, joined; `slot` says what each quad is drawn in (-1: none). */
	const loft = (
		sh: Shape,
		rings: readonly number[],
		section: (z: number) => Pt[],
		cols: readonly number[],
		color: (z: number, col: number) => number,
		finish: Finish,
		centre: (z: number) => number,
		slot: (z: number, c: number) => number,
	) => {
		const rows = rings.map((z) => {
			const sec = section(z);
			return cols.map((c) => {
				const p = sec[c] as Pt;
				return sh.v(p[0], p[1], z, color(z, c), finish);
			});
		});
		for (let i = 0; i < rings.length - 1; i++) {
			const z = ((rings[i] as number) + (rings[i + 1] as number)) / 2;
			from.set(0, centre(z), z);
			const a = rows[i] as number[];
			const b = rows[i + 1] as number[];
			for (let c = 0; c < cols.length - 1; c++) {
				const g = slot(z, c);
				if (g < 0) continue;
				sh.tri(g, a[c] as number, a[c + 1] as number, b[c + 1] as number, from);
				sh.tri(g, a[c] as number, b[c + 1] as number, b[c] as number, from);
			}
		}
	};
	/** A ring closed over by a flat face (the front, the back), seen from `side` (+1 the front). */
	const cap = (sh: Shape, z: number, ring: readonly Pt[], cy: number, color: number, side: number) => {
		const c = sh.v(0, cy, z, color, FINISH.paint);
		const idx = ring.map((p) => sh.v(p[0], p[1], z, color, FINISH.paint));
		from.set(0, cy, z - side);
		for (let i = 0; i < idx.length - 1; i++) sh.tri(LOWER.paint, c, idx[i] as number, idx[i + 1] as number, from);
	};

	// The lower body: black underneath and up to the sill, painted above (open on top under the cabin).
	const lowerLoop = (z: number) => loop(lowerHalf(z));
	const lowerMid = (z: number) => (bottom(z) + top(z)) / 2;
	const kOf = (j: number) => (j <= K ? j : 2 * K - j);
	const under = [2 * K - 2, 2 * K - 1, 0, 1, 2];
	loft(
		lower,
		zs,
		lowerLoop,
		under,
		() => COL.under,
		FINISH.black,
		lowerMid,
		() => LOWER.paint,
	);
	const sides = Array.from({ length: 2 * K - 3 }, (_, i) => i + 2);
	loft(
		lower,
		zs,
		lowerLoop,
		sides,
		(z) => (inCabin(z) ? COL.door : COL.bay),
		FINISH.paint,
		lowerMid,
		(z, c) => (inCabin(z) && Math.min(kOf(sides[c] as number), kOf(sides[c + 1] as number)) >= DECK ? -1 : LOWER.paint),
	);
	{
		const front = lowerLoop(LE);
		cap(lower, LE, [...front, front[0] as Pt], lowerMid(LE), COL.bay, 1);
		const back = lowerLoop(-LE);
		cap(lower, -LE, [...back, back[0] as Pt], lowerMid(-LE), COL.bay, -1);
	}

	// The cabin: its glass and their frames in bands down each side, stretch by stretch; and over the top.
	const cabinRing = (z: number): Pt[] => {
		const side = cabinHalf(z);
		return [
			...side,
			...side
				.slice(0, 7)
				.reverse()
				.map(([x, y]) => [-x, y] as Pt),
		];
	};
	const cabinZs = zs.filter(inCabin);
	const cabinFoot = (z: number) => top(z) - 0.3;
	for (const [z0, z1, kind] of s.sides) {
		const rings = cabinZs.filter((z) => z <= z0 + 1e-6 && z >= z1 - 1e-6);
		if (rings.length < 2) continue;
		const finish = kind === "p" ? FINISH.paint : FINISH.gloss;
		const color = kind === "p" ? COL.lining : COL.gloss;
		for (const cols of [
			[0, 1, 2, 3],
			[14, 13, 12, 11],
		])
			loft(
				cabin,
				rings,
				cabinRing,
				cols,
				() => color,
				finish,
				cabinFoot,
				(_, c) => (c === 1 && kind === "g" ? CABIN.glass : CABIN.paint),
			);
	}
	const glassOver = (z: number) => z > s.screen || (s.backGlass !== null && z < s.backGlass[0] && z > s.backGlass[1]);
	loft(
		cabin,
		cabinZs,
		cabinRing,
		[3, 4, 5, 6, 7, 8, 9, 10, 11],
		() => COL.lining,
		FINISH.paint,
		cabinFoot,
		(z, c) => (c >= 2 && c <= 5 && glassOver(z) ? CABIN.glass : CABIN.paint),
	);
	for (const z of [zf, zb]) {
		if (roofAt(z) - top(z) < 0.005) continue;
		const ring = cabinRing(z);
		const c = cabin.v(0, top(z), z, COL.lining, FINISH.paint);
		const idx = ring.map((p) => cabin.v(p[0], p[1], z, COL.lining, FINISH.paint));
		from.set(0, top(z), z === zf ? z - 1 : z + 1);
		for (let i = 0; i < idx.length - 1; i++) cabin.tri(CABIN.paint, c, idx[i] as number, idx[i + 1] as number, from);
		if (van && z === zb) {
			// The rear doors' windows.
			for (const sx of [1, -1]) {
				const y0 = 1.32;
				const y1 = roofAt(z) - 0.14;
				const quad = [
					cabin.v(sx * 0.12, y0, z - 0.004, COL.gloss, FINISH.gloss),
					cabin.v(sx * 0.82, y0, z - 0.004, COL.gloss, FINISH.gloss),
					cabin.v(sx * 0.8, y1, z - 0.004, COL.gloss, FINISH.gloss),
					cabin.v(sx * 0.12, y1, z - 0.004, COL.gloss, FINISH.gloss),
				];
				from.set(0, 1.5, 0);
				cabin.quad(CABIN.glass, quad, from);
			}
		}
	}

	// Lights: wrapped round the corners and on along the face, brightest in the middle. A grid laid on the body
	// (stood off it a little), its last row in on the face.
	for (const sx of [1, -1]) {
		for (const end of [1, -1]) {
			const zEnd = end * LE;
			const deep = end > 0 ? 0.3 : 0.22;
			const [k0, k1] = van ? (end > 0 ? [5.2, 7.2] : [3.4, 5.4]) : end > 0 ? [4.9, 7.4] : [4.8, 7.3];
			const xIn = sx * (end > 0 ? (van ? 0.62 : 0.32) : van ? 0.8 : 0.36);
			const inside = new THREE.Vector3(0, lowerMid(zEnd), zEnd - end * 0.6);
			const [bright, dim] = end > 0 ? [COL.head, COL.headDim] : [COL.tail, COL.tailDim];
			// (On the body's own rings and section points, so the lens lies over its skin, never cut through by it.)
			const along = zs.filter((z) => Math.abs(z - zEnd) <= deep + 1e-6).sort((p, q) => end * (p - q));
			const ks = [k0, ...Array.from({ length: Math.floor(k1) - Math.ceil(k0) + 1 }, (_, i) => Math.ceil(k0) + i), k1];
			const cols = ks.filter((k, i) => i === 0 || k - (ks[i - 1] as number) > 0.05);
			const rows: number[][] = [];
			for (let i = 0; i <= along.length; i++) {
				const row: number[] = [];
				for (const [j, k] of cols.entries()) {
					const color = i >= 1 && j >= 1 && j < cols.length - 1 ? bright : dim;
					if (i === along.length) {
						const edge = onLower(zEnd, k, sx);
						row.push(lower.v(xIn, edge.y, zEnd + end * 0.005, color, FINISH.plastic));
						continue;
					}
					const p = onLower(along[i] as number, k, sx);
					const lift = p.clone().sub(inside).normalize().multiplyScalar(0.005);
					row.push(lower.v(p.x + lift.x, p.y + lift.y, p.z + lift.z, color, FINISH.plastic));
				}
				rows.push(row);
			}
			for (let i = 0; i < rows.length - 1; i++)
				for (let j = 0; j < cols.length - 1; j++) {
					const a = rows[i] as number[];
					const b = rows[i + 1] as number[];
					lower.quad(LOWER.lights, [a[j], a[j + 1], b[j + 1], b[j]] as number[], inside);
				}
		}
	}

	// The front: grille, intake, plate, fog lights; the back: plate, diffuser, reverse lights, exhaust.
	{
		const yb = bottom(LE);
		const yt = top(LE);
		const zF = LE + 0.002;
		const gw = van ? 0.62 : 0.3;
		const face = (w: number, h: number, x: number, y: number, color: number, finish: Finish, d = 0.016) =>
			lower.add(box(w, h, d, x, y, zF - d / 2 + 0.006), LOWER.paint, color, finish);
		face(gw * 2, van ? 0.2 : 0.1, 0, yt - (van ? 0.14 : 0.075), COL.gloss, FINISH.gloss);
		for (const dy of van ? [-0.07, 0, 0.07] : [-0.025, 0.025])
			face(gw * 2 - 0.02, 0.012, 0, yt - (van ? 0.14 : 0.075) + dy, COL.chrome, FINISH.chrome, 0.02);
		face(van ? 1.3 : 0.86, 0.08, 0, yb + 0.07, COL.black, FINISH.black);
		face(0.52, 0.11, 0, yb + 0.18, COL.plate, FINISH.plastic, 0.02);
		face(0.4, 0.035, 0, yb + 0.18, COL.letters, FINISH.plastic, 0.024);
		for (const sx of [1, -1]) face(0.1, 0.045, sx * (van ? 0.78 : 0.56), yb + 0.08, COL.headDim, FINISH.gloss, 0.02);
		const ybk = bottom(-LE);
		const ytk = top(-LE);
		const zB = -LE - 0.002;
		const back = (w: number, h: number, x: number, y: number, color: number, finish: Finish, d = 0.016) =>
			lower.add(box(w, h, d, x, y, zB + d / 2 - 0.006), LOWER.paint, color, finish);
		back(0.52, 0.11, 0, van ? ybk + 0.25 : ybk + 0.25, COL.rearPlate, FINISH.plastic, 0.02);
		back(0.4, 0.035, 0, van ? ybk + 0.25 : ybk + 0.25, COL.letters, FINISH.plastic, 0.024);
		back(van ? 1.9 : 1.2, 0.07, 0, ybk + 0.045, COL.black, FINISH.black);
		if (van) back(1.96, 0.12, 0, ybk + 0.14, COL.black, FINISH.black, 0.1);
		else for (const sx of [1, -1]) back(0.1, 0.04, sx * 0.48, ytk - 0.09, COL.reverse, FINISH.plastic, 0.02);
		// The exhaust, under the bumper on one side.
		const pipe = new THREE.CylinderGeometry(0.035, 0.035, 0.16, 8, 1, true).rotateX(Math.PI / 2);
		lower.add(pipe.translate(van ? 0.5 : 0.42, ybk - 0.03, -L + 0.08), LOWER.paint, COL.chrome, FINISH.chrome);
	}

	// Along the sides: door handles, indicators, the van's rail.
	const sideX = (z: number, y: number): number => {
		const sec = lowerHalf(z);
		for (let k = 2; k < DECK; k++) {
			const a = sec[k] as Pt;
			const b = sec[k + 1] as Pt;
			if (y >= a[1] && y <= b[1]) return a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1] || 1);
		}
		return (sec[4] as Pt)[0];
	};
	const handles = van ? [s.pillar + 0.25, -0.32] : [s.pillar + 0.1, s.pillar - 0.62];
	for (const sx of [1, -1]) {
		for (const z of handles) {
			const y = top(z) - (van ? 0.14 : 0.085);
			const x = sideX(z, y);
			lower.add(box(0.03, 0.032, 0.16, sx * (x + 0.006), y, z), LOWER.paint, COL.black, FINISH.paint);
		}
		const zr = s.front - archR - 0.12;
		const yr = top(zr) - 0.16;
		lower.add(box(0.012, 0.025, 0.06, sx * (sideX(zr, yr) + 0.003), yr, zr), LOWER.paint, COL.amber, FINISH.plastic);
		if (van) {
			// The sliding door's rail, behind it, along the window line.
			const y = 1.42;
			const x = width(-1.4) * s.shIn - (s.tumble * (y - 1.1)) / HC;
			cabin.add(box(0.025, 0.035, 1.9, sx * (x + 0.012), y, -1.4), CABIN.paint, COL.black, FINISH.black);
		}
	}

	// The wheel wells: a dark wall behind each wheel, so an arch reads as a hole.
	for (const axle of [s.front, s.rear])
		for (const sx of [1, -1]) {
			const inner = s.body - 0.12 - s.w / 2 - 0.02;
			lower.add(
				box(0.24, archR * 0.92, archR * 1.8, sx * (inner - 0.12), s.sill + archR * 0.46, axle),
				LOWER.paint,
				COL.well,
				FINISH.black,
			);
		}

	// Mirrors on stalks, at the foot of the windscreen; wipers; the scuttle.
	{
		const z = zf - (van ? 0.15 : 0.13);
		const y = top(z) + (van ? 0.16 : 0.1);
		const xs = width(z) * s.shIn - (s.tumble * (y - top(z))) / HC;
		const reach = s.ref.x - 0.005;
		for (const sx of [1, -1]) {
			const hw = van ? 0.11 : 0.085;
			const xm = Math.min(reach - hw / 2 - 0.004, xs + 0.12);
			cabin.add(box(xm - xs, 0.03, 0.05, sx * (xs + (xm - xs) / 2), y - 0.02, z), CABIN.paint, COL.black, FINISH.black);
			const housing = soft(hw, van ? 0.2 : 0.11, 0.12).translate(sx * xm, y, z);
			cabin.add(housing, CABIN.paint, COL.black, FINISH.paint);
			const g = new THREE.PlaneGeometry(hw * 0.8, van ? 0.17 : 0.085).rotateY(Math.PI).translate(sx * xm, y, z - 0.062);
			cabin.add(g, CABIN.glass, COL.gloss, FINISH.gloss);
		}
		// Wipers, lying at the foot of the windscreen; a black scuttle under them.
		const zw = zf - 0.06;
		const yw = roofAt(zw) + 0.01;
		for (const x of [0.32, -0.22]) {
			const wiper = new THREE.BoxGeometry(0.5, 0.012, 0.018).rotateY(x > 0 ? 0.08 : 0.12).translate(x, yw, zw);
			cabin.add(wiper, CABIN.paint, COL.black, FINISH.black);
		}
		lower.add(
			box(width(zf) * 1.6, 0.012, 0.08, 0, top(zf + 0.04) + 0.004, zf + 0.04),
			LOWER.paint,
			COL.black,
			FINISH.black,
		);
	}

	// On the roof: the estate's rails, the taxi's sign, a saloon's aerial.
	const roofY = (x: number, z: number) => {
		const sec = cabinHalf(z);
		const xE = (sec[5] as Pt)[0];
		const roof = roofAt(z);
		return roof - s.crown * Math.min(1, (Math.abs(x) / xE) ** 2);
	};
	if (body === "estate") {
		for (const sx of [1, -1]) {
			const x = sx * 0.55;
			const z0 = -0.15;
			const z1 = -1.72;
			const y = Math.min(roofY(x, z0), roofY(x, z1)) + 0.035;
			cabin.add(box(0.035, 0.022, z0 - z1, x, y + 0.004, (z0 + z1) / 2), CABIN.paint, COL.chrome, FINISH.alloy);
			for (const z of [z0 + 0.03, z1 - 0.03])
				cabin.add(box(0.04, 0.05, 0.08, x, roofY(x, z) + 0.022, z), CABIN.paint, COL.black, FINISH.black);
		}
	}
	if (body === "taxi") {
		const z = -0.35;
		const y = roofY(0, z);
		cabin.add(box(0.5, 0.025, 0.14, 0, y + 0.01, z), CABIN.paint, COL.black, FINISH.black);
		cabin.add(soft(0.62, 0.075, 0.18, 0.3).translate(0, y + 0.058, z), CABIN.lights, COL.head, FINISH.plastic);
	}

	// Inside.
	if (van) vanInside(s, lower, cabin, top, roofAt, width);
	else carInside(s, body, lower, cabin, top, roofAt, width);

	// Wheels, in their arches (one geometry for the four: each vertex knows its own).
	const wheels = new Shape(2);
	const wheelAt: THREE.Vector3[] = [];
	const ofWheel: number[] = [];
	const one = wheel(s);
	for (const sx of [1, -1])
		for (const axle of [s.front, s.rear]) {
			const c = new THREE.Vector3(sx * (s.body - 0.115), s.r, axle);
			const first = wheels.pos.length / 3;
			for (const p of one) {
				const g = p.geo.clone();
				if (sx < 0) g.scale(-1, 1, 1);
				g.translate(c.x, c.y, c.z);
				wheels.add(g, p.slot, p.color, p.finish, sx < 0);
			}
			for (let i = first; i < wheels.pos.length / 3; i++) ofWheel.push(wheelAt.length);
			wheelAt.push(c);
		}

	// From the box it was drawn to, to the one it's in (centred on it).
	const scale = new THREE.Vector3(half.x / s.ref.x, half.y / s.ref.y, half.z / s.ref.z);
	const place = (g: THREE.BufferGeometry) => {
		g.translate(0, -s.ref.y, 0);
		g.scale(scale.x, scale.y, scale.z);
		g.computeVertexNormals();
		return g;
	};
	for (const c of wheelAt) c.set(c.x * scale.x, (c.y - s.ref.y) * scale.y, c.z * scale.z);
	const sm = s.seams;
	const seams: Seams = {
		side: new THREE.Vector4(...(sm.side.map((v) => v * scale.z) as [number, number, number, number])),
		door: new THREE.Vector4(
			(sm.door[0] as number) * scale.y,
			(sm.door[1] as number) * scale.y,
			(sm.door[2] as number) * scale.z,
			(sm.door[3] as number) * scale.z,
		),
		top: new THREE.Vector4(
			(sm.top[0] as number) * scale.z,
			(sm.top[1] as number) * scale.z,
			(sm.top[2] as number) * scale.x,
			(sm.top[3] as number) * scale.z,
		),
		back: new THREE.Vector4(
			(sm.back[0] as number) * scale.y,
			(sm.back[1] as number) * scale.x,
			sm.back[2] as number,
			(sm.back[3] as number) * scale.x,
		),
	};
	const beltMin = Math.min(...cabinZs.map(top));
	const roofMax = Math.max(...s.roof.map((p) => p[1]));
	return {
		lower: place(lower.build()),
		cabin: place(cabin.build()),
		wheels: place(wheels.build()),
		wheelAt,
		wheelOf: Uint8Array.from(ofWheel),
		belt: (beltMin - s.ref.y) * scale.y,
		roofTop: (roofMax - s.ref.y) * scale.y,
		tyre: s.r * scale.y,
		seams,
	};
}

interface Part {
	geo: THREE.BufferGeometry;
	slot: number;
	color: number;
	finish: Finish;
}

/**
 * One wheel, at the middle, its outside at +x: a tyre with its shoulders, sidewalls and tread; an alloy rim with
 * its spokes (or a steel one with a hubcap); and the brake disc and caliper behind.
 */
function wheel(s: Spec): Part[] {
	const { r, w } = s;
	const out: Part[] = [];
	const tyre = lathe(
		[
			[0.64 * r, -0.42 * w],
			[0.86 * r, -0.5 * w],
			[r, -0.36 * w],
			[r, 0.36 * w],
			[0.86 * r, 0.5 * w],
			[0.64 * r, 0.42 * w],
		],
		16,
		{ rows: [2, 3], depth: 0.009 },
	);
	out.push({ geo: tyre, slot: WHEELS.tyre, color: COL.tyre, finish: FINISH.rubber });
	const disc = (radius: number, at: number, segments: number) =>
		new THREE.CircleGeometry(radius, segments).rotateY(Math.PI / 2).translate(at, 0, 0);
	const alloy = s.spokes > 0;
	if (alloy) {
		out.push({
			geo: lathe(
				[
					[0.665 * r, 0.42 * w],
					[0.62 * r, 0.47 * w],
					[0.56 * r, 0.32 * w],
					[0.58 * r, -0.3 * w],
				],
				14,
			),
			slot: WHEELS.paint,
			color: COL.alloy,
			finish: FINISH.alloy,
		});
		const n = s.spokes;
		for (let k = 0; k < n; k++) {
			const a = (k / n) * Math.PI * 2;
			const len = 0.42 * r;
			const thin = n > 6;
			const spoke = new THREE.BoxGeometry(0.045, len, (thin ? 0.06 : 0.11) * r);
			spoke.translate(0.4 * w, 0.17 * r + len / 2, 0);
			spoke.rotateX(a);
			out.push({ geo: spoke, slot: WHEELS.paint, color: COL.alloy, finish: FINISH.alloy });
		}
		const hub = new THREE.CylinderGeometry(0.17 * r, 0.2 * r, 0.05, 10, 1, true).rotateZ(-Math.PI / 2);
		out.push({ geo: hub.translate(0.42 * w, 0, 0), slot: WHEELS.paint, color: COL.alloy, finish: FINISH.alloy });
		out.push({ geo: disc(0.17 * r, 0.42 * w + 0.025, 10), slot: WHEELS.paint, color: COL.alloy, finish: FINISH.alloy });
		out.push({ geo: disc(0.08 * r, 0.42 * w + 0.027, 6), slot: WHEELS.paint, color: COL.black, finish: FINISH.gloss });
	} else {
		out.push({
			geo: lathe(
				[
					[0.665 * r, 0.42 * w],
					[0.6 * r, 0.46 * w],
					[0.5 * r, 0.35 * w],
					[0.3 * r, 0.4 * w],
				],
				14,
			),
			slot: WHEELS.paint,
			color: COL.steel,
			finish: FINISH.steel,
		});
		out.push({
			geo: lathe(
				[
					[0.3 * r, 0.4 * w],
					[0.24 * r, 0.48 * w],
					[0.001, 0.52 * w],
				],
				10,
			),
			slot: WHEELS.paint,
			color: COL.cap,
			finish: FINISH.chrome,
		});
		for (let k = 0; k < 6; k++) {
			const a = (k / 6) * Math.PI * 2 + 0.3;
			const hole = new THREE.PlaneGeometry(0.08 * r, 0.09 * r).rotateY(Math.PI / 2);
			hole.translate(0.39 * w, 0.43 * r, 0).rotateX(a);
			out.push({ geo: hole, slot: WHEELS.paint, color: COL.well, finish: FINISH.black });
		}
	}
	// Behind the spokes: the disc, the caliper over it, and a dark backplate so nothing's seen through.
	out.push({ geo: disc(0.5 * r, 0.03, 12), slot: WHEELS.paint, color: COL.disc, finish: FINISH.steel });
	const caliper = new THREE.BoxGeometry(0.03, 0.1 * r, 0.3 * r).translate(0.048, 0.42 * r, 0).rotateX(-0.6);
	out.push({ geo: caliper, slot: WHEELS.paint, color: alloy ? COL.caliper : COL.black, finish: FINISH.plastic });
	out.push({ geo: disc(0.6 * r, -0.3 * w, 10), slot: WHEELS.paint, color: COL.well, finish: FINISH.black });
	return out;
}

type Line = (z: number) => number;

/** A car's inside: seats, dashboard, wheel, console, floor; an engine under the bonnet, a floor in the boot. */
function carInside(s: Spec, body: CarBody, lower: Shape, cabin: Shape, top: Line, roofAt: Line, width: Line): void {
	const zf = (s.roof[0] as Pt)[0];
	const zp = s.pillar;
	const seat = body === "taxi" ? COL.taxiSeat : COL.seat;
	const seatFinish = body === "taxi" ? FINISH.vinyl : FINISH.cloth;
	const add = (g: THREE.BufferGeometry, color: number, finish: Finish) => cabin.add(g, CABIN.paint, color, finish);
	const low = (g: THREE.BufferGeometry, color: number, finish: Finish) => lower.add(g, LOWER.paint, color, finish);
	// Floor (to the rear seats: the rear arches come up behind them).
	const rearArch = s.rear + s.r + s.arch;
	low(
		box(s.body * 1.72, 0.05, zf - 0.05 - rearArch, 0, s.sill + 0.035, (zf - 0.05 + rearArch) / 2),
		COL.carpet,
		FINISH.cloth,
	);
	// The front seats: a cushion, a back leaning back, a headrest.
	for (const sx of [1, -1]) {
		const x = sx * 0.38;
		add(soft(0.5, 0.14, 0.5).translate(x, 0.47, zp + 0.24), seat, seatFinish);
		const back = soft(0.5, 0.64, 0.13)
			.translate(0, 0.32, 0)
			.rotateX(-0.26)
			.translate(x, 0.5, zp - 0.05);
		add(back, seat, seatFinish);
		add(soft(0.26, 0.17, 0.1).translate(x, 1.21, zp - 0.24), seat, seatFinish);
	}
	// The rear bench and its headrests.
	const rz = rearArch + 0.04;
	add(soft(1.36, 0.14, 0.44).translate(0, 0.47, rz + 0.3), seat, seatFinish);
	add(
		soft(1.36, 0.56, 0.12)
			.translate(0, 0.28, 0)
			.rotateX(-0.32)
			.translate(0, 0.5, rz + 0.05),
		seat,
		seatFinish,
	);
	for (const x of [0.42, -0.42]) add(soft(0.24, 0.13, 0.09).translate(x, 1.05, rz - 0.11), seat, seatFinish);
	// Behind the bench: the parcel shelf (a saloon), or the boot's floor (a hatch, an estate).
	if (body === "sedan" || body === "taxi") {
		const z0 = rz - 0.15;
		const z1 = (s.roof[s.roof.length - 1] as Pt)[0] + 0.02;
		low(box(1.5, 0.02, z0 - z1, 0, top(z1) - 0.02, (z0 + z1) / 2), COL.carpet, FINISH.cloth);
		low(box(1.2, 0.02, 0.6, 0, 0.61, -1.75), COL.carpet, FINISH.cloth);
	} else {
		low(box(1.4, 0.025, 1.0, 0, 0.61, -1.55), COL.carpet, FINISH.cloth);
	}
	// The dashboard, the instruments' hood, the wheel and its column, the console and the gear lever.
	const belt = top(zf);
	const screenAt = (z: number) => roofAt(z) - 0.03;
	add(box(1.56, belt - 0.6, 0.12, 0, (belt + 0.6) / 2, zf - 0.08), COL.dash, FINISH.vinyl);
	const zd = zf - 0.32;
	add(box(1.52, screenAt(zf - 0.14) - 0.62, 0.36, 0, (screenAt(zf - 0.14) + 0.62) / 2, zd), COL.dash, FINISH.vinyl);
	add(box(0.32, 0.06, 0.16, 0.38, screenAt(zd - 0.08) - 0.04, zd - 0.08), COL.dash, FINISH.vinyl);
	const wheelZ = zd - 0.28;
	const wheelY = Math.min(0.92, screenAt(wheelZ) - 0.3);
	const rim = new THREE.TorusGeometry(0.17, 0.017, 3, 12).rotateX(0.5).translate(0.38, wheelY, wheelZ);
	add(rim, COL.black, FINISH.vinyl);
	add(box(0.12, 0.06, 0.05, 0.38, wheelY, wheelZ + 0.02).rotateX(0), COL.black, FINISH.vinyl);
	add(
		box(0.06, 0.06, 0.24, 0, 0, 0)
			.rotateX(0.5)
			.translate(0.38, wheelY - 0.06, wheelZ + 0.12),
		COL.black,
		FINISH.vinyl,
	);
	add(box(0.22, 0.24, zd - zp + 0.1, 0, 0.42, (zd + zp - 0.1) / 2), COL.dash, FINISH.vinyl);
	add(box(0.04, 0.1, 0.04, 0, 0.59, zp + 0.42), COL.black, FINISH.vinyl);
	// The rear-view mirror, the sun visors.
	add(box(0.24, 0.06, 0.025, 0, screenAt(s.screen + 0.05) - 0.06, s.screen + 0.04), COL.black, FINISH.vinyl);
	for (const sx of [1, -1])
		add(box(0.36, 0.014, 0.16, sx * 0.36, roofAt(s.screen) - 0.07, s.screen - 0.04), COL.lining, FINISH.cloth);
	// Armrests along the doors.
	for (const sx of [1, -1])
		for (const [z0, z1] of [
			[zp + 0.42, zp + 0.05],
			[zp - 0.15, zp - 0.62],
		] as const) {
			const z = ((z0 as number) + (z1 as number)) / 2;
			const x = width(z) * 0.955 - 0.06;
			low(box(0.05, 0.05, (z0 as number) - (z1 as number), sx * x, 0.66, z), COL.dash, FINISH.vinyl);
		}

	// Under the bonnet: the block and its cover, the air box, the radiator, the battery; the bulkhead behind.
	const L = s.ref.z;
	low(box(0.56, 0.3, 0.5, 0, 0.5, s.front - 0.06), COL.block, FINISH.engine);
	low(box(0.48, 0.07, 0.44, 0, 0.68, s.front - 0.06), COL.cover, FINISH.engine);
	low(box(0.28, 0.16, 0.3, -0.44, 0.63, s.front + 0.32), COL.black, FINISH.engine);
	low(box(1.1, 0.32, 0.06, 0, 0.52, L - 0.22), COL.block, FINISH.engine);
	low(box(0.22, 0.16, 0.18, 0.47, 0.62, s.front - 0.12), COL.battery, FINISH.engine);
	low(box(0.04, 0.02, 0.04, 0.42, 0.71, s.front - 0.08), COL.red, FINISH.engine);
	low(box(1.5, belt - 0.42, 0.03, 0, (belt + 0.42) / 2, zf + 0.015), COL.bay, FINISH.engine);
}

/** A van's inside: the cab's seats, dashboard and wheel, the bulkhead behind them, and the cargo bay. */
function vanInside(s: Spec, lower: Shape, cabin: Shape, top: Line, roofAt: Line, width: Line): void {
	const zf = (s.roof[0] as Pt)[0];
	const zb = (s.roof[s.roof.length - 1] as Pt)[0];
	const add = (g: THREE.BufferGeometry, color: number, finish: Finish) => cabin.add(g, CABIN.paint, color, finish);
	const low = (g: THREE.BufferGeometry, color: number, finish: Finish) => lower.add(g, LOWER.paint, color, finish);
	const zp = s.pillar;
	const bulk = zp - 0.66;
	// The cab: floor, the driver's seat and a bench for two.
	low(box(1.8, 0.05, 0.9, 0, s.sill + 0.04, bulk + 0.5), COL.carpet, FINISH.cloth);
	for (const [x, w] of [
		[0.5, 0.52],
		[-0.33, 0.8],
	] as const) {
		add(soft(w, 0.15, 0.5).translate(x, 0.7, zp - 0.12), COL.seat, FINISH.cloth);
		add(
			soft(w, 0.68, 0.14)
				.translate(0, 0.34, 0)
				.rotateX(-0.18)
				.translate(x, 0.74, zp - 0.4),
			COL.seat,
			FINISH.cloth,
		);
		add(soft(0.26, 0.17, 0.1).translate(x, 1.5, zp - 0.5), COL.seat, FINISH.cloth);
	}
	// The dashboard and the wheel, lying flatter than a car's.
	const belt = top(zf);
	add(box(1.86, 0.3, 0.34, 0, belt - 0.1, zf - 0.3), COL.vanDash, FINISH.vinyl);
	add(box(0.4, 0.1, 0.2, 0.5, belt + 0.12, zf - 0.55), COL.dash, FINISH.vinyl);
	add(new THREE.TorusGeometry(0.2, 0.018, 3, 12).rotateX(1.0).translate(0.5, 1.28, zp + 0.36), COL.black, FINISH.vinyl);
	add(new THREE.BoxGeometry(0.06, 0.06, 0.3).rotateX(1.0).translate(0.5, 1.2, zp + 0.48), COL.black, FINISH.vinyl);
	// The bulkhead, and behind it the cargo bay: a ply floor, ply lining, the arches, a few boxes.
	const roof = roofAt(bulk);
	add(box(1.8, roof - 0.5, 0.04, 0, (roof + 0.34) / 2, bulk), COL.door, FINISH.black);
	const floorY = 0.58;
	low(box(1.86, 0.04, bulk - zb - 0.04, 0, floorY, (bulk + zb) / 2), COL.ply, FINISH.cloth);
	for (const sx of [1, -1]) {
		const x = width(-1) * s.shIn - 0.05;
		add(box(0.02, 0.8, bulk - zb - 0.3, sx * x, floorY + 0.5, (bulk + zb) / 2), COL.ply, FINISH.cloth);
		low(box(0.3, 0.26, 0.9, sx * (width(s.rear) - 0.28), floorY + 0.13, s.rear), COL.door, FINISH.black);
	}
	low(box(0.55, 0.45, 0.5, 0.35, floorY + 0.245, -0.55), COL.card, FINISH.cloth);
	low(box(0.45, 0.35, 0.4, 0.4, floorY + 0.65, -0.6), COL.card, FINISH.cloth);
	low(box(0.6, 0.5, 0.5, -0.4, floorY + 0.27, -0.95), COL.card, FINISH.cloth);
	// Under the short bonnet: the engine.
	low(box(0.7, 0.38, 0.4, 0, 0.66, zf + 0.25), COL.block, FINISH.engine);
	low(box(1.5, 0.36, 0.06, 0, 0.66, s.ref.z - 0.12), COL.block, FINISH.engine);
	low(box(0.26, 0.18, 0.2, 0.6, 0.8, zf + 0.25), COL.battery, FINISH.engine);
}
