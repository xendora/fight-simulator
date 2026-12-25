import { BONES, BodyBones, carriedPoint } from "../../src/anim/bones";
import type { CapePlace } from "../../src/anim/cape";
import type { Clearance } from "../../src/anim/clearance";
import { libraryOf } from "../../src/anim/library";
import { type Joints, newJoints, solveSkeleton } from "../../src/anim/skeleton";
import type { Emblem, FighterDef } from "../../src/content/fighters";
import { makeBody } from "../../src/paint/body/make";
import type { Stuff } from "../../src/paint/body/pack";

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
	/** Those of them that are under their own cape's yoke, or their hood's mantle, as seen from behind. (Not of a whole one.) */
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

/** A hero's body as the gritty look has it: some of its points, or all there are of them (`whole`). */
export function skinFor(def: Readonly<FighterDef>, whole = false): Skin {
	const which = `${def.look.emblem}${whole}`;
	const there = made.get(which);
	if (there) return there;
	const { dressed: d } = bodyFor(def);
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
	for (const [stuff, list] of d.groups) for (const i of list) whose.set(i, stuff as Stuff);
	const skin = {
		position: Float32Array.from(of(d.position, 3)),
		bone: Uint16Array.from(of(d.bone, 4)),
		weight: Float32Array.from(of(d.weight, 4)),
		normal: Float32Array.from(of(d.normal, 3)),
		stuff: pick.map((i) => whose.get(i) as Stuff),
		covered: whole ? [] : pick.map((i) => under(d.position, i, d.groups.get("cloak") ?? [])),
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

/** Somebody's skin, as it's drawn: whose it is, and what carries it. */
export class DrawnSkin {
	readonly skin: Skin;
	private readonly bones: BodyBones;
	private readonly p = { x: 0, y: 0, z: 0 };
	private readonly push = { x: 0, y: 0, z: 0 };
	private readonly near = { x: 0, y: 0, z: 0 };
	/** The point found deepest by the last `inside`. */
	where = 0;

	/** @param whole every point of it, where a few hundred of them wouldn't do */
	constructor(def: Readonly<FighterDef>, whole = false) {
		this.skin = skinFor(def, whole);
		this.bones = new BodyBones(def.look.bulk);
	}

	/** Each of its points, in the world, with the body drawn there. */
	each(
		joints: Joints,
		at: Readonly<CapePlace>,
		look: (p: { x: number; y: number; z: number }, i: number) => void,
	): void {
		const { skin, bones, p } = this;
		bones.pose(joints);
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
		const push = clearance.around(open, 1.4 * at.scale);
		let worst = 0;
		this.each(joints, at, (p, i) => {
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
		});
		return worst;
	}

	/** What that point is part of, for a test's message. */
	get part(): string {
		return String(BONES[this.boneOf(this.where)]);
	}

	/** Which bone has most of a point. */
	boneOf(i: number): number {
		let k = i * 4;
		for (let q = k + 1; q < i * 4 + 4; q++)
			if ((this.skin.weight[q] as number) > (this.skin.weight[k] as number)) k = q;
		return this.skin.bone[k] as number;
	}
}
