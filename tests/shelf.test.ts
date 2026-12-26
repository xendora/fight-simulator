import { describe, expect, it } from "vitest";
import { REPLAYS } from "../src/content/replays";
import type { Store } from "../src/progress/settings";
import { fightIn, linkSaid, linkTo } from "../src/replay/link";
import { Shelf } from "../src/replay/shelf";
import { readTape, type Tape, writeTape } from "../src/replay/tape";
import { makeInput } from "../src/sim/input";
import { everyKind } from "./support/fights";
import { WHOLE_ROUNDS } from "./support/limits";

/** A browser's storage, with room for so many letters. */
function storage(room = Number.POSITIVE_INFINITY): Store & { held: Map<string, string> } {
	const held = new Map<string, string>();
	return {
		held,
		getItem: (key) => held.get(key) ?? null,
		setItem: (key, value) => {
			if (value.length > room) throw new Error("QuotaExceededError");
			held.set(key, value);
		},
	};
}
const texts = (shelf: Shelf) => shelf.fights.map((s) => s.text);
const kept = (shelf: Shelf) => shelf.fights.filter((s) => s.kept).map((s) => s.text);

describe("the player's fights", () => {
	it("are the last ten, the latest first, and whatever they've said to keep besides", () => {
		const store = storage();
		const shelf = new Shelf(store);
		for (let i = 1; i <= 5; i++) shelf.put(`fight ${i}`);
		expect(shelf.keep("fight 2", true)).toBe(true);
		for (let i = 6; i <= 25; i++) shelf.put(`fight ${i}`);
		const last = Array.from({ length: REPLAYS.last }, (_, i) => `fight ${25 - i}`);
		expect(texts(shelf)).toEqual([...last, "fight 2"]);
		expect(kept(shelf)).toEqual(["fight 2"]);
		// (And they're there at the next visit.)
		expect(texts(new Shelf(store))).toEqual(texts(shelf));
		// Let go of again, it's as old as it is.
		shelf.keep("fight 2", false);
		expect(texts(shelf)).toEqual(last);
		shelf.drop("fight 25");
		expect(texts(shelf)).toEqual(last.slice(1));
	});

	it("are kept up to twenty at once, and one more is refused", () => {
		const shelf = new Shelf(storage());
		for (let i = 0; i < REPLAYS.kept; i++) {
			shelf.put(`fight ${i}`);
			expect(shelf.keep(`fight ${i}`, true)).toBe(true);
		}
		shelf.put("one more");
		expect(shelf.keep("one more", true)).toBe(false);
		// (One that's kept already can be kept: nothing's asked for.)
		expect(shelf.keep("fight 3", true)).toBe(true);
		shelf.keep("fight 3", false);
		expect(shelf.keep("one more", true)).toBe(true);
		expect(kept(shelf)).toHaveLength(REPLAYS.kept);
	});

	it("are each there once, the last one watched or fought at the top, and still kept if it was", () => {
		const shelf = new Shelf(storage());
		for (const f of ["a", "b", "c"]) shelf.put(f, f === "a");
		shelf.keep("a", true);
		shelf.put("a");
		expect(shelf.fights).toEqual([
			{ text: "a", kept: true, sent: true },
			{ text: "c", kept: false, sent: false },
			{ text: "b", kept: false, sent: false },
		]);
	});

	it("have what another tab has put there since", () => {
		const store = storage();
		const [one, two] = [new Shelf(store), new Shelf(store)];
		one.put("here");
		two.put("there");
		one.put("here again");
		expect(texts(one)).toEqual(["here again", "there", "here"]);
	});

	it("go the oldest first where there's no room for them all, but never the latest, nor one that's kept", () => {
		const store = storage(200);
		const shelf = new Shelf(store);
		const fight = (i: number) => `${i}`.padEnd(40, ".");
		shelf.put(fight(1));
		shelf.keep(fight(1), true);
		for (let i = 2; i <= 8; i++) shelf.put(fight(i));
		const next = texts(new Shelf(store));
		expect(next[0]).toBe(fight(8));
		expect(next.at(-1)).toBe(fight(1));
		expect(next.length).toBeGreaterThan(2);
		expect(next.length).toBeLessThan(6);
		// (For this visit they're all there still.)
		expect(texts(shelf).length).toBeGreaterThanOrEqual(next.length);
	});

	it("are there for the visit where nothing can be stored, and whatever's stored is no trouble", () => {
		for (const store of [null, storage(0)]) {
			const shelf = new Shelf(store);
			shelf.put("a");
			shelf.put("b");
			expect(texts(shelf)).toEqual(["b", "a"]);
		}
		for (const odd of ["", "{", "7", "null", '{"a":1}', '[1,null,["x"],["y",2],["z","k"]]']) {
			const store = storage();
			store.held.set("fight.fights", odd);
			expect(texts(new Shelf(store))).toEqual(odd.includes("z") ? ["z"] : []);
		}
	});
});

describe("a link to a fight", () => {
	const HERE = "https://somewhere.example/fight/?light=night&debug#fight=old";
	/** One of three rounds, as a match mostly is. */
	const three = (one: Tape): Tape => {
		const r = one.rounds[0] as Tape["rounds"][0];
		const won = (n: number, winner: 0 | 1) => ({
			...r,
			start: { ...r.start, round: n },
			end: { ...r.end, winner },
		});
		return { ...one, rounds: [won(1, 0), won(2, 1), won(3, 0)] };
	};

	it("has the fight in it, after the #, and none of the page's own settings", { timeout: WHOLE_ROUNDS }, async () => {
		const tape = await everyKind(1);
		const { link, whole, long } = linkTo(tape, HERE);
		expect([whole, long]).toEqual([true, false]);
		expect(link.length).toBeLessThanOrEqual(REPLAYS.link);
		expect(link).toMatch(/^https:\/\/somewhere\.example\/fight\/#fight=\d/);
		const { hash } = new URL(link);
		expect(readTape(fightIn(hash) as string)).toEqual(tape);
	});

	it("is the last round alone where all of it's too long for a message, unless they want it all", async () => {
		const tape = three(await everyKind(1));
		const { link, whole, long } = linkTo(tape, HERE);
		expect([whole, long]).toEqual([false, false]);
		expect(link.length).toBeLessThanOrEqual(REPLAYS.link);
		const back = readTape(fightIn(new URL(link).hash) as string) as Tape;
		expect(back.before).toEqual([1, 1]);
		expect(back.rounds).toEqual([tape.rounds[2]]);
		const all = linkTo(tape, HERE, true);
		expect([all.whole, all.long]).toEqual([true, true]);
		expect(all.link.length).toBeGreaterThan(REPLAYS.link);
		expect(readTape(fightIn(new URL(all.link).hash) as string)).toEqual(tape);
	});

	it("is said to be too long for some chats wherever it is, the last round's alone too", async () => {
		const tape = three(await everyKind(0));
		// (A last round that goes on and on, with something else pressed all the while.)
		const last = tape.rounds[2] as Tape["rounds"][0];
		const log = Array.from({ length: 6000 }, (_, i): (typeof last.log)[number] => [
			makeInput(i % 3 === 0 ? 1 : 0, i % 5 === 0 ? 1 : 0, 1 << (i % 7)),
			makeInput(0, i % 4 === 0 ? -1 : 0, 1 << (i % 6)),
		]);
		const long = { ...tape, rounds: [...tape.rounds.slice(0, 2), { ...last, log }] };
		const last1 = linkTo(long, HERE);
		expect([last1.whole, last1.long]).toEqual([false, true]);
		expect(last1.link.length).toBeGreaterThan(REPLAYS.link);
		const said = (whole: boolean, isLong: boolean, again?: boolean) => linkSaid({ whole, long: isLong }, again);
		for (const words of [said(false, true), said(true, true), said(true, true, true)])
			expect(words).toContain("some chats won't take it");
		for (const words of [said(false, false), said(true, false), said(true, false, true)])
			expect(words).not.toContain("won't");
		expect(said(false, false)).toContain("short enough for any chat");
		for (const words of [said(false, true), said(false, false)]) expect(words).toContain("Press again for all of it");
	});

	it("is found in the address however it has been passed on, and nothing else is taken for one", async () => {
		const text = writeTape(await everyKind(2));
		expect(fightIn(`#fight=${text}`)).toBe(text);
		// (With its letters written another way, or a space after it.)
		expect(fightIn(`#fight=${text.replaceAll("_", "%5F").replaceAll("-", "%2D")}`)).toBe(text);
		expect(fightIn(`#fight=${text}%20`)).toBe(text);
		expect(fightIn("")).toBeNull();
		expect(fightIn("#")).toBeNull();
		expect(fightIn("#menu")).toBeNull();
		// (One that's no text at all is given back as it is, and turned down where it's read.)
		expect(readTape(fightIn("#fight=%E0%A4%A") as string)).toBe("broken");
	});
});
