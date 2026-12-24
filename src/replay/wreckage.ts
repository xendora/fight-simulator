import { LAYS, SHIFTED, type Shifted, TURNS, type Wreck } from "../sim/wreck";
import { type BitReader, type BitWriter, COUNT } from "./bits";

/**
 * What a round started out from, written down (see tape.ts): the holes, the rubble and the wrecks of the rounds before it
 * (`Wreck`). Told by what has changed since the round before in the same tape, where there is one: what was down then
 * still is, and most of what lay about lies where it did.
 */

/** Writing or reading, it's gone through the same way (see tape.ts). */
type Bits = BitWriter | BitReader;

/** So many blocks, bits of rubble and things there can be: any more, and it was never a street of ours. */
const MOST = { chunk: 20_000, down: 12_000, thing: 400, metres: 60 };

/** Numbers that only ever go up, by how far each is past the last (null: there can't be so many, or so high). */
function rising(bits: Bits, model: number, list: readonly number[], most: number, top: number): number[] | null {
	const many = bits.count(model, list.length);
	if (many > most) return null;
	const out: number[] = [];
	let at = -1;
	for (let k = 0; k < many; k++) {
		at += 1 + bits.count(model + COUNT, (list[k] ?? 0) - at - 1);
		if (at > top) return null;
		out.push(at);
	}
	return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * All of it, put down or found out (undefined: it can't be anything of ours; null: there was none, and it's all as it was
 * built). `before` is what the round before it in the same tape started out from.
 */
export function wreckage(bits: Bits, names: number, now: Wreck | null, before: Wreck | null): Wreck | null | undefined {
	const name = (i: number) => names + i * COUNT;
	const YES = name(0);
	if (!bits.bit(YES, now !== null)) return null;
	// What's down: all that was, and what has come down since.
	const was = new Set(before?.down);
	const goesOn = bits.bit(YES + 1, now !== null && [...was].every((i) => now.down.includes(i)));
	const fresh = rising(bits, name(1), now?.down.filter((i) => !goesOn || !was.has(i)) ?? [], MOST.down, MOST.chunk);
	if (!fresh) return undefined;
	const down = goesOn ? [...was, ...fresh].sort((a, b) => a - b) : fresh;

	// Which of it lies about, and how.
	const lay = new Map(before?.lying.map((l) => [l.chunk, l]));
	const lies = new Map(now?.lying.map((l) => [l.chunk, l]));
	const lying: Wreck["lying"][number][] = [];
	for (const chunk of down) {
		const l = lies.get(chunk);
		const old = lay.get(chunk);
		if (!bits.bit(YES + 2 + (old ? 1 : goesOn && was.has(chunk) ? 2 : 0), l !== undefined)) continue;
		if (old && bits.bit(YES + 5, same(l, old))) {
			lying.push(old);
			continue;
		}
		const at = {
			x: bits.signed(name(3), l?.x),
			z: bits.signed(name(3), l?.z),
			y: bits.count(name(5), l?.y),
			up: bits.number(name(6), 3, l?.up),
			turn: bits.number(name(7), 5, l?.turn),
		};
		if (Math.max(Math.abs(at.x), Math.abs(at.z), at.y) > MOST.metres * 8 || at.up > 5 || at.turn >= TURNS)
			return undefined;
		lying.push({ chunk, ...at });
	}

	const cracked = rising(bits, name(8), now?.cracked ?? [], MOST.down, MOST.chunk);

	// Walls laid in brick: which halves are left, each likely to be if the one under it is, and the one beside it.
	const walls = rising(bits, name(10), now?.laid.map((l) => l.chunk) ?? [], MOST.down, MOST.chunk);
	if (!cracked || !walls) return undefined;
	const old = new Map(before?.laid.map((l) => [l.chunk, l.left]));
	const laid: Wreck["laid"][number][] = [];
	for (const [k, chunk] of walls.entries()) {
		const left = now?.laid[k]?.left ?? "";
		const had = old.get(chunk);
		if (had !== undefined && bits.bit(YES + 6, left === had)) {
			laid.push({ chunk, left: had });
			continue;
		}
		const fours = [...left].map((c) => Number.parseInt(c, 16));
		const units: number[] = [];
		for (let n = 0; n < UNITS; n++) {
			const there = (((fours[n >> 2] ?? 0) >> (3 - (n % 4))) & 1) === 1;
			const under = units[n - ACROSS] ?? 1;
			const beside = n % ACROSS > 0 ? (units[n - 1] as number) : 1;
			units.push(bits.bit(name(12) + under * 2 + beside, there) ? 1 : 0);
		}
		let text = "";
		for (let n = 0; n < UNITS; n += 4)
			text += units
				.slice(n, n + 4)
				.reduce((sum, u) => sum * 2 + u, 0)
				.toString(16);
		laid.push({ chunk, left: text });
	}

	// The street's things: each by its number, and the other half of one that's been cut in two after it.
	const whole = rising(
		bits,
		name(13),
		now?.things.filter((t) => !t.half).map((t) => t.prop) ?? [],
		MOST.thing,
		MOST.thing,
	);
	if (!whole) return undefined;
	const things: Shifted[] = [];
	for (const prop of whole) {
		for (const half of [false, true]) {
			const find = (w: Wreck | null) => w?.things.find((t) => t.prop === prop && t.half === half);
			const t = find(now);
			if (half && !bits.bit(YES + 7, t !== undefined)) break;
			const it = thing(bits, name(15), YES + 8, prop, half, t, find(before));
			if (!it) return undefined;
			things.push(it);
		}
	}
	return { down, lying, cracked, laid, things };
}

/** A laid chunk's halves: so many across, and in all (see `Masonry`). */
const ACROSS = 8;
const UNITS = 96;

function thing(
	bits: Bits,
	names: number,
	YES: number,
	prop: number,
	half: boolean,
	now: Shifted | undefined,
	before: Shifted | undefined,
): Shifted | null {
	if (before && bits.bit(YES, same(now, before))) return before;
	const name = (i: number) => names + i * COUNT;
	const there = bits.bit(YES + 1, now !== undefined && now.at !== null);
	const four = (model: number, v: readonly number[] | null | undefined) =>
		[0, 1, 2, 3].map((k) => bits.signed(model + k * COUNT, v?.[k])) as [number, number, number, number];
	if (!there)
		return { prop, half, at: null, lay: [0, 0, 0, LAYS], health: 0, broken: true, burnt: false, worn: 0, cut: null };
	const at = [0, 1, 2].map((k) => bits.signed(name(k % 2), now?.at?.[k])) as [number, number, number];
	// (Mostly it's still upright, only turned.)
	const upright = bits.bit(YES + 2, now?.lay[0] === 0 && now.lay[2] === 0);
	const lay: [number, number, number, number] = upright
		? [0, bits.signed(name(2), now?.lay[1]), 0, bits.signed(name(3), now?.lay[3])]
		: four(name(2), now?.lay);
	const broken = bits.bit(YES + 3, now?.broken);
	const health = bits.count(name(6), now?.health);
	const burnt = bits.bit(YES + 4, now?.burnt);
	const worn = bits.bit(YES + 5, (now?.worn ?? 0) > 0) ? bits.count(name(7), now?.worn) : 0;
	const cut = bits.bit(YES + 6, now !== undefined && now.cut !== null) ? four(name(2), now?.cut) : null;
	const far = Math.max(...at.map(Math.abs), Math.abs(cut?.[3] ?? 0)) > MOST.metres * SHIFTED;
	if (far || Math.max(...lay.map(Math.abs), ...(cut ?? []).slice(0, 3).map(Math.abs)) > LAYS + 1) return null;
	return { prop, half, at, lay, health, broken, burnt, worn, cut };
}
