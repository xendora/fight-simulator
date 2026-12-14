import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { heroes, type Moveset } from "../src/content/fighters";
import { type ComboPath, comboPaths, hasMove, MOVES, type MoveId } from "../src/content/moves";
import type { SimEvent } from "../src/sim/events";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { type Beat, beatIn, FINISH_SLOWMO, HIT_SLOWMO, KO_SLOWMO, SlowMotion } from "../src/slowmo";
import { type Attacker, duel, play, RUNWAY } from "./support/strings";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const TICK = 1 / 60;

/** A hit event, with whatever about it matters to the test. */
function hit(over: Partial<Extract<SimEvent, { type: "hit" }>>): SimEvent {
	// (A strike with nothing to follow it ends its string, as combat marks it; anyone's follow-up counts here.)
	const move = over.move ?? "jab";
	const ender = move in MOVES && (MOVES[move as MoveId].cancels ?? []).length === 0;
	return {
		ender,
		type: "hit",
		tick: 0,
		attacker: 0,
		victim: 1,
		move: "jab",
		damage: 10,
		counter: false,
		launch: false,
		combo: 1,
		comboDamage: 10,
		point: { x: 0, y: 1, z: 0 },
		strength: 0.2,
		...over,
	};
}

/**
 * Is this the whole of a string (nothing follows its last move), and not just
 * the start of a longer one? For a hero with a set of moves, nothing of theirs.
 */
const whole = (p: ComboPath, set?: Moveset) =>
	(MOVES[p.moves[p.moves.length - 1] as MoveId].cancels ?? []).every((c) => set !== undefined && !hasMove(set, c.to));

/** A move that ends a string. */
function ender(): MoveId {
	const path = comboPaths().find((p) => p.moves.length >= 2 && whole(p));
	if (!path) throw new Error("no string of two moves or more");
	return path.moves[path.moves.length - 1] as MoveId;
}

describe("which blows slow time", () => {
	it("an ordinary hit doesn't", () => {
		expect(beatIn([hit({})])).toBeNull();
		expect(beatIn([hit({ combo: 2 })])).toBeNull();
	});

	it("a counter-hit, a broken guard, a heavy blow and every third hit of a combo do", () => {
		expect(beatIn([hit({ counter: true })])).toBe("counter");
		expect(beatIn([{ type: "guardBreak", tick: 0, attacker: 0, victim: 1, point: { x: 0, y: 1, z: 0 } }])).toBe(
			"guardBreak",
		);
		expect(beatIn([hit({ strength: 0.9 })])).toBe("heavy");
		expect(beatIn([hit({ combo: 3 })])).toBe("combo");
		expect(beatIn([hit({ combo: 4 })])).toBeNull();
		expect(beatIn([hit({ combo: 6 })])).toBe("combo");
	});

	it("a plummet's landing does, every one, as a heavy blow", () => {
		// (Its strength is a grab finish's 0.8, under `heavy`, however hard it came down.)
		expect(beatIn([hit({ move: "plummet", strength: 0.8, damage: 80 })])).toBe("heavy");
		expect(beatIn([hit({ strength: 0.8 })])).toBeNull();
	});

	it("a headbutt in the clinch does (it dazes them), though its damage is light", () => {
		expect(beatIn([hit({ move: "headbutt", strength: 0.5, ender: true, dazed: true })])).toBe("daze");
		// (It matters more than a counter-hit in the same frame.)
		expect(beatIn([hit({ counter: true }), hit({ move: "headbutt", strength: 0.5, dazed: true })])).toBe("daze");
		// The knees and the drive's release are only as big as their blows.
		expect(beatIn([hit({ move: "knees", strength: 0.24, ender: true })])).toBeNull();
		expect(beatIn([hit({ move: "drive", strength: 0.4, ender: true })])).toBeNull();
		// (Dazed all the same when the combo has already taken all it may.)
		expect(beatIn([hit({ move: "headbutt", strength: 0.5, damage: 0, dazed: true })])).toBe("daze");
	});

	it("a headbutt that only staggers them (dazed too lately) doesn't", () => {
		expect(beatIn([hit({ move: "headbutt", strength: 0.5 })])).toBe(null);
	});

	it("the last move of a string does, landing as part of a combo", () => {
		const last = ender();
		expect(beatIn([hit({ move: last, combo: 2 })])).toBe("finisher");
		// (On its own it's just a hit.)
		expect(beatIn([hit({ move: last, combo: 1 })])).toBeNull();
	});

	it("a hit that did no damage doesn't, except the wall at the end of a super hurl", () => {
		expect(beatIn([hit({ combo: 3, damage: 0 })])).toBeNull();
		expect(beatIn([hit({ move: "superHurl", strength: 1, damage: 0 })])).toBe("wall");
		// (The walls and cars on the way are not the end.)
		expect(beatIn([hit({ move: "superHurl", strength: 0.7, combo: 3 })])).toBeNull();
	});
});

describe("slow motion", () => {
	it("slows the clock for a beat, then lets it run", () => {
		const slow = new SlowMotion();
		expect(slow.scale).toBe(1);
		expect(slow.watch([hit({ combo: 3 })])).toBe("combo");
		expect(slow.scale).toBe(HIT_SLOWMO.scale);
		for (let t = 0; t < HIT_SLOWMO.seconds - 2 * TICK; t += TICK) slow.advance(TICK);
		expect(slow.scale).toBe(HIT_SLOWMO.scale);
		for (let i = 0; i < 4; i++) slow.advance(TICK);
		expect(slow.scale).toBe(1);
	});

	it("rests after a beat, unless what lands next matters more", () => {
		const slow = new SlowMotion();
		slow.watch([hit({ counter: true })]);
		for (let t = 0; t < 0.6; t += TICK) slow.advance(TICK);
		// Another of the same: not yet.
		expect(slow.watch([hit({ combo: 3 })])).toBeNull();
		// The string's last move: yes.
		const last = ender();
		expect(slow.watch([hit({ move: last, combo: 3 })])).toBe("finisher");
		expect(slow.beats).toBe(2);
		// And once rested, anything again.
		for (let t = 0; t < HIT_SLOWMO.seconds + HIT_SLOWMO.rest + 0.1; t += TICK) slow.advance(TICK);
		expect(slow.watch([hit({ counter: true })])).toBe("counter");
	});

	it("a knockout slows it longest, and nothing cuts that short", () => {
		const slow = new SlowMotion();
		slow.knockout(false);
		expect(slow.scale).toBe(KO_SLOWMO.scale);
		expect(slow.watch([hit({ move: "superHurl", strength: 1 })])).toBeNull();
		expect(slow.scale).toBe(KO_SLOWMO.scale);
		slow.knockout(true);
		expect(slow.scale).toBe(FINISH_SLOWMO.scale);
		slow.reset();
		expect(slow.scale).toBe(1);
		expect(slow.watch([hit({ counter: true })])).toBe("counter");
	});
});

/**
 * Run a fight's ticks the way the game does, with slow motion on: each
 * tick takes longer in real time while the clock is slowed.
 */
function watcher(slow: SlowMotion, beats: Beat[]): (events: readonly SimEvent[]) => void {
	return (events) => {
		slow.advance(TICK / slow.scale);
		const beat = slow.watch(events);
		if (beat) beats.push(beat);
	};
}

// Every string done to its end, and every start of one that is three moves or more: those this hero has.
const shown = (attacker: Attacker, context: ComboPath["context"]) => {
	const set = heroes().find((h) => h.name === attacker)?.moveset;
	return comboPaths(set)
		.filter((p) => p.context === context && (p.moves.length >= 3 || (p.moves.length === 2 && whole(p, set))))
		.map((p) => [p.inputs.replace(/P/g, "J"), p] as const);
};
const attackers: Attacker[] = ["Kestrel", "Basalt"];

describe.each(attackers)("%s: every string that lands slows time", (attacker) => {
	it.each(shown(attacker, "ground"))("%s", async (_name, path) => {
		const beats: Beat[] = [];
		const hits = play(await duel(1.3, attacker), path, 0, 0, watcher(new SlowMotion(), beats));
		expect(hits.length).toBeGreaterThanOrEqual(path.moves.length);
		// As its third hit lands, or its last move does.
		expect(beats.length, `beats: ${beats.join(", ") || "none"}`).toBeGreaterThan(0);
	});

	it.each(shown(attacker, "air"))("%s", async (_name, path) => {
		const beats: Beat[] = [];
		const hits = play(await duel(1.8, attacker), path, 0, 10, watcher(new SlowMotion(), beats));
		expect(hits.length).toBeGreaterThanOrEqual(path.moves.length);
		expect(beats.length, `beats: ${beats.join(", ") || "none"}`).toBeGreaterThan(0);
	});

	it.each(shown(attacker, "run"))("%s", async (_name, path) => {
		const beats: Beat[] = [];
		// Sprinting at them, the first button pressed 2 m off.
		const hits = play(await duel(2 + RUNWAY, attacker), path, 0, 2, watcher(new SlowMotion(), beats));
		expect(hits.length).toBeGreaterThanOrEqual(path.moves.length);
		expect(beats.length, `beats: ${beats.join(", ") || "none"}`).toBeGreaterThan(0);
	});
});

describe("the super hurl", () => {
	it("slows time as they're let go, and again as they hit the far wall", async () => {
		const arena = cityArena();
		arena.spawns = [
			{ x: -10.6, y: 0, z: 0 },
			{ x: -9.4, y: 0, z: 0 },
		];
		const sim = await Sim.create({ arena, rules: { freeSuper: true } });
		sims.push(sim);
		for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		const slow = new SlowMotion();
		const beats: { beat: Beat; tick: number }[] = [];
		let caught = -1;
		let letGo = -1;
		let wall = -1;
		for (let t = 0; t < 420; t++) {
			const press = t === 0 ? Button.Grab : caught >= 0 && t === caught + 14 ? Button.Jump : 0;
			sim.step([makeInput(0, 0, press), NEUTRAL]);
			const events = sim.drainEvents();
			for (const e of events) {
				if (e.type === "grabbed") caught = t;
				if (e.type === "superHurl") letGo = t;
				if (e.type === "wallCrack" && e.strength >= 1) wall = t;
			}
			slow.advance(TICK / slow.scale);
			const beat = slow.watch(events);
			if (beat) beats.push({ beat, tick: t });
		}
		expect(letGo).toBeGreaterThan(0);
		expect(wall).toBeGreaterThan(letGo);
		expect(beats).toEqual([
			{ beat: "release", tick: letGo },
			{ beat: "wall", tick: wall },
		]);
	});
});
