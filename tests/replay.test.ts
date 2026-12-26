import { describe, expect, it } from "vitest";
import type { Step } from "../src/content/answer";
import { heroes } from "../src/content/fighters";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { suitsFor, wearing } from "../src/content/suits";
import * as maths from "../src/maths";
import { BitReader, BitWriter } from "../src/replay/bits";
import { readInputs, writeInputs } from "../src/replay/inputs";
import { holds } from "../src/replay/play";
import { checkOf, glanceAt, lastRound, readTape, sameRules, type Tape, writeTape } from "../src/replay/tape";
import { endIn } from "../src/round";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Rng } from "../src/sim/rng";
import type { InputPair } from "../src/sim/sim";
import { everyKind, unfought } from "./support/fights";
import { WHOLE_ROUNDS } from "./support/limits";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * Somebody on a stick: it wanders, is let go of and pushed all the way; and buttons go down and up (bullet time's only
 * for the first of them, and only if they have it).
 */
function onStick(ticks: number, seed: number, slows = false): InputPair[] {
	const rng = new Rng(seed);
	let [way, far, buttons] = [0, 0, 0];
	const all = Object.values(Button).filter((b) => slows || b !== Button.Slow);
	const next = () => {
		way += (rng.next() - 0.5) * 0.3;
		if (rng.next() < 0.03) far = [0, 0.4, 1, 1][rng.int(0, 3)] as number;
		if (rng.next() < 0.06) buttons ^= all[rng.int(0, all.length - 1)] as number;
		return makeInput(maths.sin(way) * far, maths.cos(way) * far, buttons);
	};
	return Array.from({ length: ticks }, () => [next(), rng.next() < 0.5 ? unslowed(next()) : NEUTRAL] as const);
}
const unslowed = (i: InputFrame): InputFrame => ({ ...i, buttons: i.buttons & ~Button.Slow });

describe("bits", () => {
	it("come back as they were put down, whatever they are", () => {
		const rng = new Rng(3);
		for (let round = 0; round < 20; round++) {
			const values = Array.from({ length: 1500 }, () => {
				const kind = rng.int(0, 3);
				const most = [1, 255, 2 ** 31 - 1, 40][kind] as number;
				return { kind, v: kind === 3 ? rng.int(-most, most) : rng.int(0, most) };
			});
			const w = new BitWriter();
			for (const { kind, v } of values)
				if (kind === 0) w.bit(1, v === 1);
				else if (kind === 1) w.number(1000, 8, v);
				else if (kind === 2) w.count(2000, v);
				else w.signed(3000, v);
			const r = new BitReader(w.bytes());
			const back = values.map(({ kind }) =>
				kind === 0 ? (r.bit(1) ? 1 : 0) : kind === 1 ? r.number(1000, 8) : kind === 2 ? r.count(2000) : r.signed(3000),
			);
			expect(back).toEqual(values.map(({ v }) => v));
			expect(r.past).toBe(false);
		}
	});
});

describe("what was pressed", () => {
	it("comes back as it was, tick for tick, from a stick as from the keys", () => {
		for (const seed of [1, 2, 3, 4]) {
			const slows = seed > 2;
			const log = onStick(1800, seed, slows);
			const w = new BitWriter();
			writeInputs(w, log, slows);
			const back = readInputs(new BitReader(w.bytes()), 18_000, slows);
			expect(back).toEqual(log);
		}
	});

	it("never has a minus nought in it, which text has no way to say", () => {
		for (const x of [-0, -0.001, -0.0039, 0.001])
			for (const z of [-0, -0.001, 0.0039]) {
				const i = makeInput(x, z, 0);
				expect(Object.is(i.moveX, -0) || Object.is(i.moveZ, -0)).toBe(false);
			}
		// (A pad's stick at rest is a hair to one side or the other, and the AI's way round somebody may be straight ahead.)
		const log = onStick(3000, 9);
		expect(JSON.parse(JSON.stringify(log))).toEqual(log);
	});
});

describe("a fight written down", () => {
	/** One of each kind, each played once for all that's asked of them. */
	const tapes = new Map<number, Promise<Tape>>();
	const tape = (i: number) => {
		const made = tapes.get(i) ?? everyKind(i);
		tapes.set(i, made);
		return made;
	};

	it("comes back as it was, and plays to the same end to the last bit", { timeout: WHOLE_ROUNDS }, async () => {
		for (const i of [0, 1, 2, 3, 4]) {
			const was = await tape(i);
			const text = writeTape(was);
			// (All of it in letters a link carries as they are, and few enough of them for one.)
			expect(text).toMatch(/^[\w-]+$/);
			expect(text.length).toBeLessThan(1900);
			const back = readTape(text);
			expect(back).toEqual(was);
			expect(await holds(back as Tape)).toBe(true);
		}
	});

	it("is known not to have come out the same, where it didn't", { timeout: WHOLE_ROUNDS }, async () => {
		const was = await tape(4);
		const r = was.rounds[0] as Tape["rounds"][0];
		// (A second of what one of them pressed left out, half way through. A single press can be one that came to nothing; so can a second's, of someone who's lying there.)
		const from = Math.round(r.log.length / 2);
		const log = r.log.map((p, t): InputPair => (t >= from && t < from + 60 ? [p[0], NEUTRAL] : p));
		expect(await holds({ ...was, rounds: [{ ...r, log }] })).toBe(false);
	});

	it("says what it was without going through what was pressed", async () => {
		const was = await tape(2);
		const seen = glanceAt(writeTape(was)) as Tape;
		expect(seen.rounds.map((r) => r.log)).toEqual([[]]);
		expect({ ...seen, rounds: seen.rounds.map((r) => ({ ...r, log: 0 })) }).toEqual({
			...was,
			rounds: was.rounds.map((r) => ({ ...r, log: 0 })),
		});
	});

	it("knows everybody there is, in every suit they have", async () => {
		const was = await tape(0);
		const all = [
			...heroes().flatMap((h) => suitsFor(h.name).map((s) => wearing(h, s))),
			...ROSTER.map((o) => opponentDef(o)),
		];
		for (const def of all) {
			const rounds = was.rounds.map((r) => ({
				...r,
				log: [],
				start: { ...r.start, fighters: [def, def] as [typeof def, typeof def] },
			}));
			const back = readTape(writeTape({ ...was, rounds })) as Tape;
			expect(back.rounds[0]?.start.fighters).toEqual([def, def]);
		}
	});

	it("can be cut to its last round, with what each had won before it", async () => {
		const [a, b] = [await tape(0), await tape(4)];
		const [first, second] = [a.rounds[0], b.rounds[0]] as [Tape["rounds"][0], Tape["rounds"][0]];
		const won = (r: Tape["rounds"][0], winner: 0 | 1 | null) => ({ ...r, end: { ...r.end, winner } });
		const three = { ...a, rounds: [won(first, 0), won(second, 1), won(first, 0)] };
		const cut = lastRound(three);
		expect(cut.before).toEqual([1, 1]);
		expect(cut.toWin).toBe(2);
		expect(cut.rounds).toEqual([won(first, 0)]);
	});

	it("is refused, and never anything worse, if it isn't all there or was never one", async () => {
		const text = writeTape(await tape(0));
		const rng = new Rng(5);
		const letter = () => LETTERS[rng.int(0, 63)] as string;
		expect(readTape("")).toBe("broken");
		expect(readTape("hello there")).toBe("broken");
		for (let i = 0; i < 200; i++) {
			// (Cut short, as a chat may; and with a letter gone wrong.)
			expect(readTape(text.slice(0, rng.int(0, text.length - 1)))).toBe("broken");
			const at = rng.int(0, text.length - 1);
			const other = letter();
			if (other !== text[at]) expect(typeof readTape(text.slice(0, at) + other + text.slice(at + 1))).toBe("string");
		}
		// Somebody's own idea of one, with the right check on it: it's either no tape, or one that can be played.
		let read = 0;
		for (let i = 0; i < 8000; i++) {
			const cut = rng.int(9, 60);
			const rest = text.slice(5, cut) + Array.from({ length: rng.int(0, 300) }, letter).join("");
			const back = readTape(`${text[0]}${checkOf(rest)}${rest}`);
			if (typeof back === "string") continue;
			read++;
			expect(back.rounds.length).toBeGreaterThan(0);
			for (const r of back.rounds) {
				expect(r.log.length).toBeLessThanOrEqual(5 * 60 * 60);
				for (const p of r.log)
					for (const f of p) expect(Math.max(Math.abs(f.moveX), Math.abs(f.moveZ))).toBeLessThanOrEqual(1);
			}
		}
		expect(read).toBeGreaterThan(20);
	});

	it("from a game with other rules is told from one that's damaged", async () => {
		const text = writeTape(await tape(3));
		const rest = `else${text.slice(9)}`;
		const other = `${text[0]}${checkOf(rest)}${rest}`;
		expect(sameRules(text)).toBe(true);
		expect(sameRules(other)).toBe(false);
		// (It can still be read: whether it comes out as it did is found by playing it.)
		expect(typeof readTape(other)).toBe("object");
		// (Written another way, by a game before or after this one.)
		expect(readTape(`1${text.slice(1)}`)).toBe("broken");
		expect(readTape(`1${other.slice(1)}`)).toBe("old");
	});

	it("from before the city had an answer (see ANSWER) is read as ever, and has none", () => {
		// (Written by the game as it was then: three rounds, with five ticks to each.)
		const text = "2Crp3hereIVK-CosEpc3jKUYMDJRnk_HLvpDKS5TQhB2XnWyMiWEDZZVrESMyuDeyC5ft9i3MJg";
		const read = readTape(text);
		if (typeof read === "string") throw new Error(read);
		expect(read.rounds.map(({ start }) => [start.seed, start.start, start.round, start.answer])).toEqual([
			[7022, 2, 1, 0],
			[7023, 3, 2, 0],
			[7024, 4, 3, 0],
		]);
		expect(read.rounds.map((r) => r.log.length)).toEqual([5, 5, 5]);
	});

	it("has every press for bullet time in it, in a fight that has any", () => {
		const [was, none] = [unfought(0), unfought(4)];
		expect([was, none].map((t) => t.rounds[0]?.start.rules.bulletTime)).toEqual([24, undefined]);
		const log = onStick(600, 5, true);
		expect(log.some(([me]) => me.buttons & Button.Slow)).toBe(true);
		const pressed = { ...was, rounds: was.rounds.map((r) => ({ ...r, log })) };
		expect(readTape(writeTape(pressed))).toEqual(pressed);
	});

	it("from before there was bullet time (see BULLET_TIME) is read as ever, and has none", () => {
		// (Written by the game as it was then: two rounds, with every button gone down and come up.)
		const read = readTape("3G3QVhereACWK6PKyJhJSrAxGUTj9BtpJaWEMHAuhCe1I--81bT6aVZ4VZY7lGKv2bbyirR1ZOij6BiH0W-J2tJA");
		if (typeof read === "string") throw new Error(read);
		expect(read.rounds.map((r) => r.start.rules.bulletTime)).toEqual([undefined, undefined]);
		expect(read.rounds.map((r) => r.log.map(([me]) => me.buttons))).toEqual([
			[0, 1, 128, 0, 255],
			[0, 1, 128, 0, 255],
		]);
	});

	it("says how far the city had got to answering it, and in no room to speak of where that's as it always is", () => {
		const usual = unfought(2, 3);
		const at = (answers: readonly Step[]) => {
			const rounds = usual.rounds.map((r, k) => ({ ...r, start: { ...r.start, answer: answers[k] ?? 0 } }));
			const text = writeTape({ ...usual, rounds });
			const read = readTape(text);
			if (typeof read === "string") throw new Error(read);
			expect(read.rounds.map((r) => r.start.answer)).toEqual(answers);
			return text.length;
		};
		const least = at(usual.rounds.map((r) => r.start.answer));
		for (const odd of [
			[0, 0, 0],
			[3, 1, 2],
			[1, 3, 0],
		] as Step[][])
			expect(at(odd) - least).toBeLessThan(5);
	});
});

describe("the end of a round", () => {
	it("is whichever came first, the knockout or the clock, however many ticks there are in a frame", () => {
		const ko = { type: "ko", tick: 9, victim: 1, winner: 0 } as const;
		const time = { type: "timeUp", tick: 8, winner: 1 } as const;
		expect(endIn([time, ko])).toEqual({ how: "time", winner: 1 });
		expect(endIn([ko, time])).toEqual({ how: "ko", winner: 0 });
		expect(endIn([{ ...time, winner: null }])).toEqual({ how: "draw", winner: null });
		expect(endIn([])).toBeNull();
	});
});
