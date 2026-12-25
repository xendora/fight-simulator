import type { Soft } from "../../anim/gives";
import type { P } from "../../anim/points";
import type { Carried, Picture } from "../picture";
import type { Dressed } from "./dress";

/** What a body's parts are made of: each is drawn in a material of its own (see `heroBody.ts`). */
export const STUFFS = [
	"body",
	"trunks",
	"leather",
	"cowl",
	"veil",
	"iron",
	"accent",
	"skin",
	"sole",
	"cloak",
	"lens",
	"lining",
] as const;
export type Stuff = (typeof STUFFS)[number];

/** A mesh on a body's bones: each point three numbers of where it is, and four bones with a share each (of 65535). */
export interface Hung {
	position: Float32Array;
	bone: Uint16Array;
	weight: Uint16Array;
	index: Uint16Array;
}

/** A body as it's handed to whatever draws it. */
export interface BodySkin extends Hung {
	normal: Float32Array;
	uv: Float32Array;
	/** For each point, `suit` and then `tint` (see `Dressed`): four of each, of 32767. */
	worn: Int16Array;
	/** The triangles are in runs, each all of one stuff. */
	runs: { stuff: Stuff; start: number; count: number }[];
	/** Something plainer about as big, to throw its shadow; and is that all of them there is? (See `together`.) */
	shadow: Hung;
	whole: boolean;
	/** Which of the points are which piece's (what isn't one of `PIECES` is a plate: see plates.ts). */
	parts: { name: PieceName; start: number; count: number }[];
	/** What of it gives way to things (see `Gives`). */
	soft: Soft[];
}

/** The pieces a body's dressed in, by name. */
const PIECES = ["plate", "body", "belt", "arm", "fist", "grip", "open", "boot", "yoke", "head"] as const;
export type PieceName = (typeof PIECES)[number];

/** The parts of a skin that are plain numbers, in the order they're packed in. */
const HUNG = [
	["position", Float32Array],
	["bone", Uint16Array],
	["weight", Uint16Array],
	["index", Uint16Array],
] as const;
const SKIN = [...HUNG, ["normal", Float32Array], ["uv", Float32Array], ["worn", Int16Array]] as const;

type Numbers = Float32Array | Uint16Array | Int16Array;

/** Numbers as a picture's texels (four bytes each; made up to a whole one). */
function asPicture(numbers: Numbers): Carried {
	const texels = new Uint8Array(Math.ceil(numbers.byteLength / 4) * 4);
	texels.set(new Uint8Array(numbers.buffer, numbers.byteOffset, numbers.byteLength));
	return { width: texels.length / 4, height: 1, texels };
}

/** Shares that come to one, as whole numbers that come to 65535. */
export function shares(weight: ArrayLike<number>): Uint16Array {
	const out = new Uint16Array(weight.length);
	for (let i = 0; i < out.length; i += 4) {
		let left = 65535;
		for (let k = 3; k > 0; k--) {
			const v = Math.round((weight[i + k] as number) * 65535);
			out[i + k] = v;
			left -= v;
		}
		out[i] = left;
	}
	return out;
}

/** A body's skin, with numbers no finer than they need be. */
export function skinOf(d: Dressed, shadow: Hung, whole = true): BodySkin {
	const n = d.position.length / 3;
	const worn = new Int16Array(n * 8);
	const sixteen = (v: number) => Math.round(Math.min(1, Math.max(-1, v)) * 32767);
	for (let i = 0; i < n; i++)
		for (let k = 0; k < 4; k++) {
			worn[i * 8 + k] = sixteen(d.suit[i * 4 + k] as number);
			worn[i * 8 + 4 + k] = sixteen(d.tint[i * 4 + k] as number);
		}
	const index: number[] = [];
	const runs: BodySkin["runs"] = [];
	for (const stuff of STUFFS) {
		const list = d.groups.get(stuff);
		if (!list?.length) continue;
		runs.push({ stuff, start: index.length, count: list.length });
		for (const i of list) index.push(i);
	}
	return {
		position: Float32Array.from(d.position),
		normal: Float32Array.from(d.normal),
		uv: Float32Array.from(d.uv),
		worn,
		bone: Uint16Array.from(d.bone),
		weight: shares(d.weight),
		index: Uint16Array.from(index),
		runs,
		shadow,
		whole,
		parts: d.parts.map(({ name, start, count }) => ({
			name: PIECES.includes(name as PieceName) ? (name as PieceName) : "plate",
			start,
			count,
		})),
		soft: d.soft,
	};
}

/**
 * A body as pictures, which is what's carried from a painter to the page, and kept for the next visit (see easel.ts): what
 * there is of it and how much of everything, and then everything there is.
 */
export function packed(skin: BodySkin): Carried[] {
	const parts: Numbers[] = [...SKIN.map(([k]) => skin[k]), ...HUNG.map(([k]) => skin.shadow[k])];
	const { runs, parts: pieces, soft } = skin;
	const about = [
		runs.length,
		...runs.flatMap((r) => [STUFFS.indexOf(r.stuff), r.start, r.count]),
		pieces.length,
		...pieces.flatMap((p) => [PIECES.indexOf(p.name), p.start, p.count]),
		soft.length,
		...soft.flatMap((s) => [s.on.length, ...s.on, s.own, ...s.grows, s.from, ...s.root, s.points.length, ...s.points]),
		skin.whole ? 1 : 0,
		...parts.map((p) => p.length),
	];
	return [asPicture(Float32Array.from(about)), ...parts.map(asPicture)];
}

/** And as it was. */
export function unpacked(pictures: readonly Picture[]): BodySkin {
	const bytes = (i: number) => (pictures[i] as Carried).texels;
	const about = new Float32Array(bytes(0).buffer, bytes(0).byteOffset, bytes(0).byteLength / 4);
	let next = 0;
	const one = () => about[next++] as number;
	/** So many of them, after how many there are. */
	const list = <T>(of: () => T): T[] => Array.from({ length: one() }, of);
	const three = (): P => [one(), one(), one()];
	const runs = list(() => ({ stuff: STUFFS[one()] as Stuff, start: one(), count: one() }));
	const parts = list(() => ({ name: PIECES[one()] as PieceName, start: one(), count: one() }));
	const soft = list(
		(): Soft => ({ on: list(one), own: one(), grows: three(), from: one(), root: three(), points: list(one) }),
	);
	const whole = one() === 1;
	let at = 0;
	const read = <T extends Numbers>(Of: new (b: ArrayBuffer, o: number, l: number) => T): T => {
		const { buffer, byteOffset } = bytes(++at);
		return new Of(buffer, byteOffset, one());
	};
	const some = (list: typeof SKIN | typeof HUNG) =>
		Object.fromEntries(list.map(([k, Of]) => [k, read(Of as new (b: ArrayBuffer, o: number, l: number) => Numbers)]));
	const skin = some(SKIN) as unknown as Pick<BodySkin, (typeof SKIN)[number][0]>;
	return { ...skin, runs, parts, soft, whole, shadow: some(HUNG) as unknown as Hung };
}

/** Two lists of numbers in one, the second's all so much more. */
function joined<T extends Numbers>(Of: new (n: number) => T, a: T, b: T, more = 0): T {
	const all = new Of(a.length + b.length);
	all.set(a);
	all.set(more ? b.map((v) => v + more) : b, a.length);
	return all;
}

/** Two meshes on the same bones, as one. */
export function hungWith(a: Hung, b: Hung): Hung {
	return {
		position: joined(Float32Array, a.position, b.position),
		bone: joined(Uint16Array, a.bone, b.bone),
		weight: joined(Uint16Array, a.weight, b.weight),
		index: joined(Uint16Array, a.index, b.index, a.position.length / 3),
	};
}

/** A skin without some of its pieces (and as if there had never been any). */
export function less(skin: BodySkin, without: readonly PieceName[]): BodySkin {
	const gone = skin.parts.filter((p) => without.includes(p.name));
	if (gone.length === 0) return skin;
	/** Where each point is now: nowhere, or as many places on as there are gone before it. */
	const to = new Int32Array(skin.position.length / 3);
	let kept = 0;
	for (let i = 0; i < to.length; i++) to[i] = gone.some((p) => i >= p.start && i < p.start + p.count) ? -1 : kept++;
	const left = <T extends Numbers>(list: T, each: number): T =>
		list.filter((_, k) => (to[Math.floor(k / each)] as number) >= 0) as T;
	const now = (list: Iterable<number>) => [...list].map((i) => to[i] as number).filter((i) => i >= 0);
	const index: number[] = [];
	const runs: BodySkin["runs"] = [];
	for (const { stuff, start, count } of skin.runs) {
		const own = now(skin.index.subarray(start, start + count));
		if (own.length > 0) runs.push({ stuff, start: index.length, count: own.length });
		for (const i of own) index.push(i);
	}
	return {
		position: left(skin.position, 3),
		normal: left(skin.normal, 3),
		uv: left(skin.uv, 2),
		worn: left(skin.worn, 8),
		bone: left(skin.bone, 4),
		weight: left(skin.weight, 4),
		index: Uint16Array.from(index),
		runs,
		parts: skin.parts.filter((p) => !gone.includes(p)).map((p) => ({ ...p, start: to[p.start] as number })),
		soft: skin.soft.map((s) => ({ ...s, points: now(s.points) })).filter((s) => s.points.length > 0),
		shadow: skin.shadow,
		whole: skin.whole,
	};
}

/** A body in what's worn over it, as one skin, without those pieces of the body that aren't there with it. */
export function together(whole: BodySkin, gear: BodySkin, without: readonly PieceName[]): BodySkin {
	const body = less(whole, without);
	const n = body.position.length / 3;
	const index: number[] = [];
	const runs: BodySkin["runs"] = [];
	for (const stuff of STUFFS) {
		const start = index.length;
		for (const [skin, more] of [
			[body, 0],
			[gear, n],
		] as const)
			for (const r of skin.runs)
				if (r.stuff === stuff) for (const i of skin.index.subarray(r.start, r.start + r.count)) index.push(i + more);
		if (index.length > start) runs.push({ stuff, start, count: index.length - start });
	}
	return {
		position: joined(Float32Array, body.position, gear.position),
		normal: joined(Float32Array, body.normal, gear.normal),
		uv: joined(Float32Array, body.uv, gear.uv),
		worn: joined(Int16Array, body.worn, gear.worn),
		bone: joined(Uint16Array, body.bone, gear.bone),
		weight: joined(Uint16Array, body.weight, gear.weight),
		index: Uint16Array.from(index),
		runs,
		parts: [...body.parts, ...gear.parts.map((p) => ({ ...p, start: p.start + n }))],
		soft: gear.soft.map((s) => ({ ...s, points: s.points.map((i) => i + n) })),
		shadow: gear.whole ? gear.shadow : hungWith(body.shadow, gear.shadow),
		whole: true,
	};
}
