import { BONES, BodyBones, carriedPoint } from "../../src/anim/bones";
import type { CapePlace } from "../../src/anim/cape";
import type { Clearance } from "../../src/anim/clearance";
import { Gives } from "../../src/anim/gives";
import { libraryOf } from "../../src/anim/library";
import { type Joints, newJoints, solveSkeleton } from "../../src/anim/skeleton";
import type { Emblem, FighterDef } from "../../src/content/fighters";
import { makeBody } from "../../src/paint/body/make";
import type { Stuff } from "../../src/paint/body/pack";
import { bodyOf } from "../../src/render/heroBody";

/** So many of a skin's own points are looked at: some 3 cm from one to the next. */
const POINTS = 1500;

/** Every way there is to go a little way off (from the middle of a cube to its corners, its edges and its faces). */
const WAYS = [-1, 0, 1].flatMap((x) =>
	[-1, 0, 1].flatMap((y) =>
		[-1, 0, 1].flatMap((z) => {
			const l = Math.hypot(x, y, z);
			return l ? [[x / l, y / l, z / l] as const] : [];
		}),
	),
);

/** Some of a body's own points, spread evenly over it, as they're carried by its bones. */
interface Skin {
	position: Float32Array;
	bone: Uint16Array;
	weight: Float32Array;
	/** The way each of them faces, as it was made; and what it's made of. */
	normal: Float32Array;
	stuff: Stuff[];
	/** Those of them that are under their own cape's yoke, or their hood's mantle, or what they wear there instead, as seen from behind. (Not of a whole one.) */
	covered: boolean[];
}

/** Whether any of these points of a body is right behind another (as it was made, facing +z). */
function under(p: ArrayLike<number>, i: number, those: readonly number[]): boolean {
	const [x, y, z] = [0, 1, 2].map((a) => p[i * 3 + a] as number) as [number, number, number];
	return those.some(
		(k) => (p[k * 3 + 2] as number) < z && Math.hypot((p[k * 3] as number) - x, (p[k * 3 + 1] as number) - y) < 0.012,
	);
}

const made = new Map<string, Skin>();
const bodies = new Map<Emblem, ReturnType<typeof makeBody>>();

/** A hero's body as it's made (the first time it's asked for: it takes a second or two). */
export function bodyFor({ look: { emblem } }: Readonly<FighterDef>): ReturnType<typeof makeBody> {
	const body = bodies.get(emblem) ?? makeBody(emblem);
	bodies.set(emblem, body);
	return body;
}

/** Their body as the gritty look draws it, with whatever they wear over it: some of its points, or all there are of them (`whole`). */
export function skinFor({ look: { emblem, gear } }: Readonly<FighterDef>, whole = false): Skin {
	const which = `${gear?.name ?? emblem}${whole}`;
	const there = made.get(which);
	if (there) return there;
	const { skin: d } = bodyOf(emblem, gear);
	// Each the furthest from all those there are.
	const pick = whole ? Array.from({ length: d.position.length / 3 }, (_, i) => i) : [0];
	const far = new Float64Array(d.position.length / 3).fill(Number.POSITIVE_INFINITY);
	while (pick.length < POINTS) {
		const last = (pick.at(-1) as number) * 3;
		let best = 0;
		for (let i = 0; i < far.length; i++) {
			let q = 0;
			for (let a = 0; a < 3; a++) q += ((d.position[i * 3 + a] as number) - (d.position[last + a] as number)) ** 2;
			if (q < (far[i] as number)) far[i] = q;
			if ((far[i] as number) > (far[best] as number)) best = i;
		}
		pick.push(best);
	}
	const of = (list: ArrayLike<number>, each: number) =>
		pick.flatMap((i) => Array.from({ length: each }, (_, k) => list[i * each + k] as number));
	const whose = new Map<number, Stuff>();
	const cloak: number[] = [];
	for (const { stuff, start, count } of d.runs)
		for (const i of d.index.subarray(start, start + count)) {
			whose.set(i, stuff);
			if (stuff === "cloak") cloak.push(i);
		}
	for (const { name, start, count } of d.parts)
		if (name === "plate") for (let i = start; i < start + count; i++) cloak.push(i);
	const skin = {
		position: Float32Array.from(of(d.position, 3)),
		bone: Uint16Array.from(of(d.bone, 4)),
		// (Shares of 65535, as it's packed.)
		weight: Float32Array.from(of(d.weight, 4), (w) => w / 65535),
		normal: Float32Array.from(of(d.normal, 3)),
		stuff: pick.map((i) => whose.get(i) as Stuff),
		covered: whole ? [] : pick.map((i) => under(d.position, i, cloak)),
	};
	made.set(which, skin);
	return skin;
}

/** A body's points where a pose puts them (its own frame), and its triangles, with what each of those is. */
export function posed(def: Readonly<FighterDef>) {
	const { dressed: d } = bodyFor(def);
	const index: number[] = [];
	const stuff: Stuff[] = [];
	for (const [what, list] of d.groups) {
		for (const i of list) index.push(i);
		for (let t = 0; t < list.length; t += 3) stuff.push(what as Stuff);
	}
	const bones = new BodyBones(def.look.bulk);
	const joints = newJoints();
	const points = new Float32Array(d.position.length);
	const p = { x: 0, y: 0, z: 0 };
	const lib = libraryOf(def.look).poses;
	/** (With their mouth as it's asked for: how far the jaw has dropped, and the lips are off the teeth.) */
	const into = (name: string, [jaw, teeth]: readonly [number, number] = [0, 0]) => {
		// (Straight into it, not on the way there from the last.)
		joints.settled = false;
		for (let k = 0; k < 3; k++) solveSkeleton(lib[name as keyof typeof lib], def.look.bulk, joints);
		bones.face(jaw, teeth);
		bones.pose(joints);
		for (let i = 0; i < points.length / 3; i++) {
			carriedPoint(d, i, bones.matrices, p);
			points.set([p.x, p.y, p.z], i * 3);
		}
	};
	return { index, stuff, joints, bones, points, into, names: Object.keys(lib) };
}

/** Somebody's skin, as it's drawn: whose it is, and what carries it. (What an opponent wears over it gives way to things: see `Gives`.) */
export class DrawnSkin {
	readonly skin: Skin;
	private readonly bones: BodyBones;
	private readonly gives: Gives | null;
	private readonly p = { x: 0, y: 0, z: 0 };
	private readonly push = { x: 0, y: 0, z: 0 };
	private readonly near = { x: 0, y: 0, z: 0 };
	/** The point found deepest by the last `inside`. */
	where = 0;

	/** @param whole every point of it, where a few hundred of them wouldn't do */
	constructor(def: Readonly<FighterDef>, whole = false) {
		this.skin = skinFor(def, whole);
		this.bones = new BodyBones(def.look.bulk);
		const { skin } = bodyOf(def.look.emblem, def.look.gear);
		this.gives = skin.soft.length > 0 ? new Gives(skin, skin.soft) : null;
	}

	/** Each of its points, in the world, with the body drawn there (and what's worn over it out of whatever's in the way, if it's said what is). */
	each(
		joints: Joints,
		at: Readonly<CapePlace>,
		look: (p: { x: number; y: number; z: number }, i: number) => void,
		clearance?: Clearance,
	): void {
		const { skin, bones, p } = this;
		bones.pose(joints);
		this.gives?.hang(bones);
		if (clearance) this.gives?.keepOut(bones, at, clearance);
		const c = Math.cos(at.yaw) * at.scale;
		const s = Math.sin(at.yaw) * at.scale;
		for (let i = 0; i < skin.position.length / 3; i++) {
			carriedPoint(skin, i, bones.matrices, p);
			const { x, y, z } = p;
			p.x = at.x + x * c + z * s;
			p.y = at.y + y * at.scale;
			p.z = at.z - x * s + z * c;
			look(p, i);
		}
	}

	/** How deep in anything solid the worst of it is: how far it'd be to anywhere outside, for the point that's furthest from it (metres). */
	inside(joints: Joints, at: Readonly<CapePlace>, clearance: Clearance): number {
		const open = { x: at.x, y: at.y + 0.9 * at.scale, z: at.z };
		let worst = 0;
		let push = clearance.around(open, 1.4 * at.scale);
		let first = true;
		const look = (p: { x: number; y: number; z: number }, i: number) => {
			// (`around` is good till it's next asked, which what they wear has just done.)
			if (first) push = clearance.around(open, 1.4 * at.scale);
			first = false;
			if (!push(p, 0, this.push, open)) return;
			let deep = Math.hypot(this.push.x, this.push.y, this.push.z);
			if (deep <= worst) return;
			// (That's the way out toward the rest of them. A toe just past the edge of a kerb is as near the road.)
			for (let k = worst; k < deep; k += 0.0025) {
				const out = WAYS.some(([x, y, z]) => {
					Object.assign(this.near, { x: p.x + x * k, y: p.y + y * k, z: p.z + z * k });
					return !push(this.near, 0, this.push, open);
				});
				if (out) deep = k;
			}
			if (deep <= worst) return;
			worst = deep;
			this.where = i;
		};
		this.each(joints, at, look, clearance);
		return worst;
	}

	/** What that point is part of, for a test's message. */
	get part(): string {
		return BONES[this.boneOf(this.where)] ?? "worn";
	}

	/** Which bone has most of a point. */
	boneOf(i: number): number {
		let k = i * 4;
		for (let q = k + 1; q < i * 4 + 4; q++)
			if ((this.skin.weight[q] as number) > (this.skin.weight[k] as number)) k = q;
		return this.skin.bone[k] as number;
	}
}

type V = { x: number; y: number; z: number };

/** How far the nearest two points of these are from each other (metres; no further than 20 cm is looked). */
export function between(mine: readonly V[], theirs: readonly V[]): number {
	const CELL = 0.02;
	const cell = (p: V, dx = 0, dy = 0, dz = 0) =>
		`${Math.floor(p.x / CELL) + dx},${Math.floor(p.y / CELL) + dy},${Math.floor(p.z / CELL) + dz}`;
	const cells = new Map<string, V[]>();
	for (const p of theirs) {
		const at = cell(p);
		const list = cells.get(at);
		if (list) list.push(p);
		else cells.set(at, [p]);
	}
	let near = 0.2;
	for (let ring = 0; ring <= 10 && near > (ring - 1) * CELL; ring++)
		for (const p of mine)
			for (let x = -ring; x <= ring; x++)
				for (let y = -ring; y <= ring; y++)
					for (let z = -ring; z <= ring; z++) {
						if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== ring) continue;
						for (const q of cells.get(cell(p, x, y, z)) ?? [])
							near = Math.min(near, Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
					}
	return near;
}
