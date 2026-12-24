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
	/** Something plainer about as big, to throw its shadow. */
	shadow: Hung;
}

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
export function skinOf(d: Dressed, shadow: Hung): BodySkin {
	const n = d.position.length / 3;
	const worn = new Int16Array(n * 8);
	const whole = (v: number) => Math.round(Math.min(1, Math.max(-1, v)) * 32767);
	for (let i = 0; i < n; i++)
		for (let k = 0; k < 4; k++) {
			worn[i * 8 + k] = whole(d.suit[i * 4 + k] as number);
			worn[i * 8 + 4 + k] = whole(d.tint[i * 4 + k] as number);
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
	};
}

/**
 * A body as pictures, which is what's carried from a painter to the page, and kept for the next visit (see easel.ts): its
 * runs and how much there is of everything, and then everything there is.
 */
export function packed(skin: BodySkin): Carried[] {
	const parts: Numbers[] = [...SKIN.map(([k]) => skin[k]), ...HUNG.map(([k]) => skin.shadow[k])];
	const about = [skin.runs.length, ...skin.runs.flatMap((r) => [STUFFS.indexOf(r.stuff), r.start, r.count])];
	about.push(...parts.map((p) => p.length));
	return [asPicture(Float32Array.from(about)), ...parts.map(asPicture)];
}

/** And as it was. */
export function unpacked(pictures: readonly Picture[]): BodySkin {
	const bytes = (i: number) => (pictures[i] as Carried).texels;
	const about = new Float32Array(bytes(0).buffer, bytes(0).byteOffset, bytes(0).byteLength / 4);
	const n = about[0] as number;
	const runs = Array.from({ length: n }, (_, i) => ({
		stuff: STUFFS[about[1 + i * 3] as number] as Stuff,
		start: about[2 + i * 3] as number,
		count: about[3 + i * 3] as number,
	}));
	let at = 0;
	const read = <T extends Numbers>(Of: new (b: ArrayBuffer, o: number, l: number) => T): T => {
		const long = about[1 + n * 3 + at++] as number;
		const { buffer, byteOffset } = bytes(at);
		return new Of(buffer, byteOffset, long);
	};
	const some = (list: typeof SKIN | typeof HUNG) =>
		Object.fromEntries(list.map(([k, Of]) => [k, read(Of as new (b: ArrayBuffer, o: number, l: number) => Numbers)]));
	const skin = some(SKIN) as unknown as Omit<BodySkin, "runs" | "shadow">;
	return { ...skin, runs, shadow: some(HUNG) as unknown as Hung };
}
