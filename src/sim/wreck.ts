import { STARTS, standingAt } from "../content/city";
import { PROP_SPECS, type PropDef } from "../content/props";
import { WRECK } from "../content/wreck";
import * as maths from "../maths";
import { INTACT } from "./destruction";
import { Rng } from "./rng";
import type { Sim } from "./sim";
import type { Vec3 } from "./vec";

/**
 * The street as one round leaves it, for the next round of the match to be built from: what's down, what's lying where,
 * and what has become of the things in it. All of it whole numbers, so it's the same however it has been kept (a fight
 * written down has it too: see src/replay/tape.ts), and a round built from it plays again to the last bit.
 */
export interface Wreck {
	/** The chunks of the buildings that aren't in their places any more, by number. */
	readonly down: readonly number[];
	/** Those of them that lie about. */
	readonly lying: readonly Lain[];
	/** The chunks of posts that are cracked, and still standing. */
	readonly cracked: readonly number[];
	/** Walls laid in brick with bricks out of them: which of a chunk's half-bricks are left (see `Masonry.left`). */
	readonly laid: readonly { readonly chunk: number; readonly left: string }[];
	/** The things in the street that aren't as they were put there. */
	readonly things: readonly Shifted[];
}

/** How a box lies: which of its own sides is up (0 to 5: +x, −x, +y, −y, +z, −z), and how far round it's turned (see TURNS). */
export interface Lie {
	readonly up: number;
	readonly turn: number;
}

/** A lump of rubble (or a piece of furniture, or what came off the outside of a building) lying where it came to rest. */
export interface Lain extends Lie {
	readonly chunk: number;
	/** How far its middle is from where it was built, along x and z; and its underside over the ground (LAIN of a metre). */
	readonly x: number;
	readonly z: number;
	readonly y: number;
}

/** A thing in the street that has been moved, broken or taken away. */
export interface Shifted {
	/** Which: its place in the city's list of them, or after all of those, in the list of what has come since (`CityDef.cordon`). */
	readonly prop: number;
	/** The other half of it, cut in two. */
	readonly half: boolean;
	/** Where its middle is in the street (SHIFTED of a metre), and how it lies (a rotation, x y z w, in LAYS); null: it's gone. */
	readonly at: readonly [number, number, number] | null;
	readonly lay: readonly [number, number, number, number];
	readonly health: number;
	readonly broken: boolean;
	/** A wreck that has burnt out. */
	readonly burnt: boolean;
	/** How often it has been swung into something (a post). */
	readonly worn: number;
	/** Cut in two: the plane, in its own frame (its normal in LAYS, and how far off its middle in SHIFTED). */
	readonly cut: readonly [number, number, number, number] | null;
}

/** The parts of a metre a lump's place is told in, and a thing's; the parts of a turn; and of a rotation's four numbers. */
export const LAIN = 8;
export const SHIFTED = 32;
export const TURNS = 32;
export const LAYS = 128;

const HALF = maths.sin(Math.PI / 4);
/** The rotations that put each side of a box up (as `Lie.up` counts them). */
const SIDE_UP = [
	[0, 0, HALF, HALF],
	[0, 0, -HALF, HALF],
	[0, 0, 0, 1],
	[1, 0, 0, 0],
	[-HALF, 0, 0, HALF],
	[HALF, 0, 0, HALF],
] as const;

interface Quat {
	x: number;
	y: number;
	z: number;
	w: number;
}

/** How something lies, near enough: whichever side of it is most nearly up, and how far round it's turned about that. */
export function lieOf({ x, y, z, w }: Readonly<Quat>): Lie {
	// (Which way is up, in its own frame.)
	const up = [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)] as const;
	let axis = 1;
	for (const k of [0, 2]) if (Math.abs(up[k] as number) > Math.abs(up[axis] as number)) axis = k;
	const side = axis * 2 + ((up[axis] as number) < 0 ? 1 : 0);
	// (And where one of its other axes points, along the ground: its own z on end, or else its own x.)
	const round =
		axis === 0
			? maths.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y))
			: maths.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z));
	const turn = Math.round((round / (2 * Math.PI)) * TURNS);
	return { up: side, turn: ((turn % TURNS) + TURNS) % TURNS };
}

/** The rotation of something that lies like that. */
export function layOf({ up, turn }: Readonly<Lie>): Quat {
	const a = (turn * Math.PI) / TURNS;
	const s = maths.sin(a);
	const c = maths.cos(a);
	const [x, y, z, w] = (SIDE_UP[up] ?? SIDE_UP[2]) as readonly [number, number, number, number];
	return { x: c * x + s * z, y: c * y + s * w, z: c * z - s * x, w: c * w - s * y };
}

/**
 * Is this piece of rubble still there after the clearing up that follows a round? (By its number and the round's seed: not
 * the same ones each time, so of what has lain there through two of them there's a quarter left.)
 */
const kept = (chunk: number, seed: number): boolean => new Rng(Math.imul(seed, 0x9e3779b1) + chunk).next() < WRECK.left;

/** How far a point is from the line between two others, along the ground. */
export function offLine(
	x: number,
	z: number,
	a: Readonly<{ x: number; z: number }>,
	b: Readonly<{ x: number; z: number }>,
): number {
	const [dx, dz] = [b.x - a.x, b.z - a.z];
	const long = dx * dx + dz * dz;
	const t = long > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / long)) : 0;
	return maths.hypot(x - a.x - dx * t, z - a.z - dz * t);
}

/** How far it is along the ground from there to something that stands where it was put (0: it's under it). */
export function offStood({ kind, at, yaw }: Readonly<PropDef>, x: number, z: number): number {
	const { half } = PROP_SPECS[kind];
	const [s, c] = [maths.sin(yaw), maths.cos(yaw)];
	const [dx, dz] = [x - at.x, z - at.z];
	return maths.hypot(Math.max(0, Math.abs(dx * c - dz * s) - half.x), Math.max(0, Math.abs(dx * s + dz * c) - half.z));
}

/**
 * Where a round starts that goes on in this street, when it would have been at `start` (one of STARTS): there; or, if
 * that's up on a roof that isn't all there any more where the two of them would be, in the street beside it.
 */
export function startIn(sim: Sim, start: number): number {
	const { destruction: d } = sim;
	const roof = STARTS[start]?.roof;
	if (!roof || !d) return start;
	const [one, two] = standingAt(start);
	const [first, count] = d.chunksOf(d.structures.findIndex((s) => s.name === roof.of));
	for (let i = first; i < first + count; i++) {
		const { kind, center: c, half: h } = d.def(i);
		if ((kind !== "roof" && kind !== "trim") || c.y + h.y < roof.up - 0.1) continue;
		if (offLine(c.x, c.z, one, two) > WRECK.clear.roof + Math.max(h.x, h.z)) continue;
		if (d.state(i) !== INTACT || d.failing(i)) return roof.gone;
	}
	return start;
}

/**
 * What a round leaves of its street, for one that starts with the two of them at `spawns` (null: it's all as it was
 * built, or it isn't a street). What's on its way down is down; and there's room where they start.
 */
export function wreckOf(sim: Sim, [one, two]: readonly [Vec3, Vec3]): Wreck | null {
	const { destruction, props } = sim;
	if (!destruction || !props) return null;
	const { halfSize } = sim.arena;
	const left: Wreck = {
		...destruction.remains(
			(i, x, z) =>
				kept(i, sim.seed) &&
				Math.max(Math.abs(x), Math.abs(z)) < halfSize &&
				offLine(x, z, one, two) > WRECK.clear.rubble,
		),
		things: props.remains(one, two, halfSize),
	};
	return Object.values(left).some((of: readonly unknown[]) => of.length > 0) ? left : null;
}
