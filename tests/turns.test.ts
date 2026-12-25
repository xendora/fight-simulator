import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { type FighterDef, heroes } from "../src/content/fighters";
import { hasMove, MOVES, type MoveId, totalFrames } from "../src/content/moves";
import { turnLine } from "../src/content/turns";
import { type Turn, Turns } from "../src/progress/turns";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Openings } from "../src/sim/openings";
import { Sim } from "../src/sim/sim";

/**
 * Whose turn it is: said in training after every exchange (`Turns`), and in a fight when a blow finds someone still
 * getting over one of theirs that came to nothing (`Openings`, the `punish` of a `hit`).
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const [kestrel, basalt] = heroes();

async function duel(gap: number, fighters: [FighterDef, FighterDef] = [kestrel, basalt], freeSuper = false) {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena, fighters, rules: { refillHealth: true, freeSuper } });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

type Script = (t: number, sim: Sim) => InputFrame;
const nothing: Script = () => NEUTRAL;
const block: Script = () => makeInput(0, 0, Button.Block);
/** Buttons pressed on these ticks (each for a tick). */
const taps =
	(at: Record<number, number>): Script =>
	(t) =>
		at[t] ? makeInput(0, 0, at[t] as number) : NEUTRAL;

/** Player 1's string, a button for each blow: the next pressed as the last gets there, on them or on their guard. */
function string(...buttons: number[]): Script {
	let at = 0;
	let last: FighterState["action"] | null = null;
	return (_, sim) => {
		const { action } = sim.fighters[0];
		if (at > 0 && (action === last || action.kind !== "attack" || !action.connected)) return NEUTRAL;
		last = action;
		return makeInput(0, 0, buttons[at++] ?? 0);
	};
}

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** A guard put up just as a jab comes. */
const parry: Script = (t) => (t >= 3 && t < 10 ? makeInput(0, 0, Button.Block) : NEUTRAL);

/** So many ticks of the two of them, watched: what happened, and all that was said of whose turn it was. */
function play(sim: Sim, ticks: number, one: Script, two: Script, turns = new Turns()) {
	const events: SimEvent[] = [];
	const said: (Turn & { at: number })[] = [];
	for (let t = 0; t < ticks; t++) {
		const was = turns.version;
		sim.step([one(t, sim), two(t, sim)]);
		turns.watch(sim.tick - 1, sim.fighters, sim.peekEvents());
		events.push(...sim.drainEvents());
		if (turns.version !== was && turns.last) said.push({ ...turns.last, at: sim.tick });
	}
	return { events, said, turns };
}

const strike = (f: FighterState, move: MoveId) => setAction(f, "attack", totalFrames(MOVES[move]), move);

/** The strikes this hero has that are thrown from the ground at someone on their feet. */
const groundStrikes = (hero: FighterDef) =>
	(Object.keys(MOVES) as MoveId[]).filter((id) => !MOVES[id].air && !MOVES[id].downed && hasMove(hero.moveset, id));

describe("whose turn it is, in training", () => {
	for (const me of heroes()) {
		it(`is as a stopwatch has it, for every one of ${me.name}'s ground strikes, landed and on a guard`, async () => {
			const them = me === kestrel ? basalt : kestrel;
			for (const move of groundStrikes(me)) {
				const { hitbox } = MOVES[move];
				const far = Math.max(hitbox.at[2], hitbox.to?.[2] ?? 0);
				for (const guard of [false, true]) {
					const setUp = async () => {
						const sim = await duel(Math.min(1.5, Math.max(1, far + 0.35)), [me, them]);
						for (let t = 0; t < 20; t++) sim.step([NEUTRAL, guard ? block(t, sim) : NEUTRAL]);
						sim.drainEvents();
						strike(sim.fighters[0], move);
						return sim;
					};
					// Timed: whoever threw it asks for a guard from the moment it's on them, and the other is seen to be let go of.
					const timed = await setUp();
					let last = 0;
					const free = [0, 0];
					for (let t = 0; t < 320; t++) {
						timed.step([last ? block(t, timed) : NEUTRAL, guard ? block(t, timed) : NEUTRAL]);
						if (timed.drainEvents().some((e) => e.type === "hit" || e.type === "block")) {
							last = timed.tick;
							free.fill(0);
							continue;
						}
						if (!last) continue;
						const [a, b] = timed.fighters;
						if (!free[0] && a.action.kind !== "attack") free[0] = timed.tick;
						if (!free[1] && b.hitStop === 0 && (b.action.kind === "free" || b.action.kind === "guard"))
							free[1] = timed.tick;
					}
					const by = (free[1] ?? 0) - (free[0] ?? 0);
					// Said: with nobody pressing anything.
					const { turns } = play(await setUp(), 320, nothing, guard ? block : nothing);
					const what = `${move} ${guard ? "on a guard" : "landed"}`;
					expect(turns.last, what).not.toBeNull();
					expect(turns.last?.blow, what).toEqual({ by: 0, move, how: guard ? "blocked" : "landed" });
					expect(turns.last?.first, what).toBe(by === 0 ? null : by > 0 ? 0 : 1);
					expect(turns.last?.by, what).toBe(Math.abs(by));
				}
			}
		}, 120_000);
	}

	it("is said once a string is over, not after each blow of it", async () => {
		const sim = await duel(1.1);
		const { events, said } = play(sim, 120, string(Button.Punch, Button.Punch), nothing);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["jab", "cross"]);
		expect(said).toHaveLength(1);
		expect(said[0]).toMatchObject({ first: 0, blow: { by: 0, move: "cross", how: "landed" }, down: null });
		// The jab alone leaves them less time.
		const jab = play(await duel(1.1), 120, taps({ 0: Button.Punch }), nothing).said;
		expect(jab).toHaveLength(1);
		expect(jab[0]?.by).toBeLessThan(said[0]?.by as number);
	});

	it("with someone put down, whose it is is said at once, and how long they had when they're up", async () => {
		const sim = await duel(1.1);
		strike(sim.fighters[0], "sweep");
		const { events, said } = play(sim, 320, nothing, nothing);
		const hit = of(events, "hit")[0]?.tick ?? 0;
		expect(said.map((s) => [s.first, s.by === null, s.down])).toEqual([
			[0, true, 1],
			[0, false, 1],
		]);
		expect((said[0]?.at ?? 999) - hit).toBeLessThan(40);
		expect(said[1]?.by).toBeGreaterThan(40);
		expect((said[1]?.at ?? 0) - (said[0]?.at ?? 0)).toBeGreaterThan(30);
	});

	it("counts blows that meet, a parry, a grab broken and breaking out as exchanges, too", async () => {
		const press = taps({ 0: Button.Punch });
		const met = play(await duel(1.1), 60, press, press).said;
		expect(met).toHaveLength(1);
		expect(met[0]).toMatchObject({ first: null, by: 0, blow: { by: null, how: "met" } });

		const parried = play(await duel(1.1), 90, press, parry).said;
		expect(parried).toHaveLength(1);
		expect(parried[0]).toMatchObject({ first: 1, blow: { by: 0, move: "jab", how: "parried" } });
		expect(parried[0]?.by).toBeGreaterThan(10);

		const grab = await duel(1.1);
		let caught = -1;
		const breaks: Script = (t, sim) => {
			if (caught < 0 && sim.fighters[1].action.kind === "held") caught = t;
			return caught >= 0 && t === caught + 4 ? makeInput(0, 0, Button.Grab) : NEUTRAL;
		};
		const broke = play(grab, 120, taps({ 0: Button.Grab }), breaks).said;
		expect(broke.at(-1)).toMatchObject({ blow: { by: 1, how: "brokeFree" } });

		const three = string(Button.Punch, Button.Punch, Button.Punch);
		const out = play(await duel(1.1, [kestrel, basalt], true), 160, three, (t) =>
			t === 26 ? makeInput(0, 0, Button.Block | Button.Grab) : NEUTRAL,
		);
		expect(of(out.events, "burst")).toHaveLength(1);
		expect(out.said.at(-1)).toMatchObject({ blow: { by: 1, how: "brokeOut" } });
		// (Whoever breaks out is free no sooner than the other.)
		expect(out.said.at(-1)?.first).not.toBe(1);
	});

	it("goes by what they do about it: a flip out of a flight gives them their turn sooner", async () => {
		const flown = async (them: Script) => {
			const sim = await duel(1.1);
			strike(sim.fighters[0], "whirlwindKick");
			return play(sim, 400, nothing, them).said.at(-1)?.by ?? 0;
		};
		const lay = await flown(nothing);
		const flipped = await flown((t) => (t % 2 === 0 ? makeInput(0, 0, Button.Jump) : NEUTRAL));
		expect(flipped).toBeGreaterThan(0);
		expect(flipped).toBeLessThan(lay - 20);
	});

	it("says nothing of what the place does to them, or after a knockout, and is quiet again for a new round", async () => {
		const sim = await duel(1.1);
		const turns = new Turns();
		sim.step([NEUTRAL, NEUTRAL]);
		const at = sim.tick - 1;
		const hit = {
			type: "hit",
			tick: at,
			attacker: 0,
			victim: 1,
			damage: 9,
			combo: 1,
			comboDamage: 9,
			strength: 0.5,
			counter: false,
			launch: false,
			force: 1,
			point: { x: 0, y: 1, z: 0 },
		} as const;
		for (const move of ["explosion", "debris", "collapse", "wallSlam", "shade"] as const) {
			turns.watch(at, sim.fighters, [{ ...hit, move }]);
		}
		expect(turns.last).toBeNull();
		turns.watch(at, sim.fighters, [{ ...hit, move: "jab" }]);
		expect(turns.last).toMatchObject({ blow: { move: "jab" } });
		turns.reset();
		expect(turns.last).toBeNull();
		sim.fighters[1].koed = true;
		turns.watch(at, sim.fighters, [{ ...hit, move: "jab" }]);
		expect(turns.last).toBeNull();
	});

	it("is said in plain words, to whoever is playing", () => {
		const jab = { by: 0, move: "jab", how: "landed" } as const;
		const line = (turn: Partial<Turn>) => {
			const { text, sub } = turnLine({ first: 0, by: 9, blow: jab, down: null, ...turn }, "Basalt");
			return `${text}. ${sub}.`;
		};
		expect(line({})).toBe("You're free first, by 9 ticks. Your Jab landed.");
		expect(line({ first: 1, by: 1, blow: { ...jab, how: "blocked" } })).toBe(
			"Basalt's free first, by 1 tick. Basalt blocked your Jab.",
		);
		expect(line({ first: null, by: 0, blow: { by: null, how: "met" } })).toBe(
			"You're both free at once. Your blows met.",
		);
		expect(line({ by: null, blow: { ...jab, move: "uppercut" }, down: 1 })).toBe(
			"You're free first. Your Uppercut put Basalt down.",
		);
		expect(line({ blow: { by: 1, move: "jab", how: "parried" } })).toBe(
			"You're free first, by 9 ticks. You parried Basalt's Jab.",
		);
		expect(line({ first: 1, blow: { by: 1, move: "sweep", how: "landed" }, down: 0 })).toMatch(/put you down\.$/);
		expect(line({ blow: { by: 0, how: "brokeFree" } })).toMatch(/You broke free\.$/);
		expect(line({ blow: { by: 1, how: "brokeOut" } })).toMatch(/Basalt broke out\.$/);
	});
});

describe("a blow that finds someone getting over one of theirs", () => {
	/** Player 2's hits, as [what, what theirs had come to]. */
	const answers = (events: readonly SimEvent[]) =>
		of(events, "hit")
			.filter((h) => h.attacker === 1)
			.map((h) => [h.move, h.punish]);

	it("says so of one that was blocked", async () => {
		const sim = await duel(1.1);
		const whirlwind = string(Button.Punch, Button.Punch, Button.Kick, Button.Kick);
		// (All of it guarded, by a guard that's been up a while; and then a punch, tapped till it comes out.)
		for (let t = 0; t < 20; t++) sim.step([NEUTRAL, block(t, sim)]);
		sim.drainEvents();
		let stopped = -1;
		const { events } = play(sim, 150, whirlwind, (t) => {
			const [me, them] = sim.fighters;
			if (stopped < 0 && me.action.move === "whirlwindKick" && them.action.kind === "blockstun" && me.action.connected)
				stopped = t;
			if (stopped < 0 || t < stopped + 12) return makeInput(0, 0, Button.Block);
			return t % 3 === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
		});
		expect(of(events, "block").map((e) => e.move)).toEqual(["jab", "cross", "tigerPalm", "whirlwindKick"]);
		expect(answers(events)[0]).toEqual(["jab", "blocked"]);
	});

	it("of one that was parried", async () => {
		const { events } = play(await duel(1.1), 60, taps({ 0: Button.Punch }), (t, sim) =>
			t === 14 ? makeInput(0, 0, Button.Punch) : parry(t, sim),
		);
		expect(of(events, "parry")).toHaveLength(1);
		expect(answers(events)).toEqual([["jab", "parried"]]);
	});

	it("and of one that missed: ducked, fallen short, or thrown in the air and landed from", async () => {
		// (A backfist thrown over them, and a punch straight up out of the duck.)
		const backfist: Script = (t) => (t === 0 ? makeInput(-1, 0, Button.Punch) : NEUTRAL);
		const under = MOVES.spinBackfist.startup - 4;
		const one = play(await duel(1.1), 60, backfist, taps({ [under]: Button.Dodge, [under + 4]: Button.Punch }));
		expect(of(one.events, "slip")).toHaveLength(1);
		expect(answers(one.events)[0]).toEqual(["jab", "missed"]);

		// (Out of its reach; and there beside them while it's still being got over.)
		const short = await duel(5);
		const sideKick: Script = (t) => (t === 0 ? makeInput(1, 0, Button.Kick) : NEUTRAL);
		const over = MOVES.sideKick.startup + MOVES.sideKick.active + 2;
		const two = play(short, 60, sideKick, (t, sim) => {
			const [me, them] = sim.fighters;
			if (t === over) them.pos.x = me.pos.x + 1.1;
			return t === over + 1 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
		});
		expect(two.events.filter((e) => e.type === "hit" && e.attacker === 0)).toHaveLength(0);
		expect(answers(two.events)[0]).toEqual(["jab", "missed"]);

		// (A kick at nobody, from a hop; and there as they land out of it.)
		const air = await duel(6);
		const [me, them] = air.fighters;
		const hop: Script = (t) => makeInput(0, 0, t < 6 ? Button.Jump : t === 14 ? Button.Kick : 0);
		let there = false;
		const three = play(air, 90, hop, () => {
			if (there || me.action.kind !== "landing") return NEUTRAL;
			there = true;
			them.pos.x = me.pos.x + 1.1;
			return makeInput(0, 0, Button.Punch);
		});
		expect(answers(three.events)[0]).toEqual(["jab", "missed"]);
	});

	it("never on a trade: of every two strikes that land together, neither", async () => {
		let trades = 0;
		for (const one of groundStrikes(kestrel)) {
			for (const two of ["jab", "sweep", "whirlwindKick", "hammerFist"] as const) {
				const sim = await duel(1.1);
				const [a, b] = sim.fighters;
				// (So that they come round on the same tick.)
				const late = MOVES[one].startup - MOVES[two].startup;
				const events: SimEvent[] = [];
				for (let t = 0; t < 70; t++) {
					if (t === Math.max(0, -late)) strike(a, one);
					if (t === Math.max(0, late)) strike(b, two);
					sim.step([NEUTRAL, NEUTRAL]);
					events.push(...sim.drainEvents());
				}
				const hits = of(events, "hit").filter((h) => h.move in MOVES);
				if (new Set(hits.map((h) => h.attacker)).size === 2) trades++;
				expect(
					hits.filter((h) => h.punish),
					`${one} and ${two}`,
				).toEqual([]);
				sim.dispose();
				sims.splice(sims.indexOf(sim), 1);
			}
		}
		// (A good many of them do land together: it isn't that nothing traded.)
		expect(trades).toBeGreaterThan(5);
	}, 120_000);

	it("nor when theirs had landed, had met another or is still coming round; nor by a wall, a blast or a shade", async () => {
		const sim = await duel(1.1);
		const [me] = sim.fighters;
		const event = (e: object) => ({ tick: 0, ...e }) as SimEvent;
		const hit = (attacker: 0 | 1, move: string) =>
			event({ type: "hit", attacker, victim: 1 - attacker, move, damage: 5 });
		const threw = event({ type: "attack", who: 0, move: "hook" });
		/** Player 1 throws a hook, this comes of it, and so many frames into it they're hit with this. */
		const found = (came: SimEvent[], move = "jab", frame = MOVES.hook.startup + MOVES.hook.active) => {
			const openings = new Openings();
			strike(me, "hook");
			openings.look(sim.fighters);
			openings.mark([threw, ...came], 0);
			me.action.frame = frame;
			openings.look(sim.fighters);
			const back = hit(1, move) as Extract<SimEvent, { type: "hit" }>;
			// (Only the tick's own events are gone by.)
			openings.mark([threw, back], 1);
			return back.punish;
		};
		const blocked = event({ type: "block", attacker: 0, victim: 1, move: "hook" });
		expect(found([])).toBe("missed");
		expect(found([blocked])).toBe("blocked");
		expect(found([hit(0, "hook")])).toBeUndefined();
		expect(found([event({ type: "clash" })])).toBeUndefined();
		// (Before it has come round, that's a counter-hit, and called that.)
		expect(found([], "jab", MOVES.hook.startup - 1)).toBeUndefined();
		for (const move of ["explosion", "debris", "collapse", "wallSlam", "shade"])
			expect(found([blocked], move)).toBeUndefined();
		// What they did next is what counts: a dash's stumble or a hard landing is nobody's blow.
		const openings = new Openings();
		strike(me, "hook");
		openings.look(sim.fighters);
		openings.mark([threw], 0);
		setAction(me, "free", 0);
		openings.look(sim.fighters);
		setAction(me, "landing", 12);
		openings.look(sim.fighters);
		const back = hit(1, "jab") as Extract<SimEvent, { type: "hit" }>;
		openings.mark([back], 0);
		expect(back.punish).toBeUndefined();
	});
});
