import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { strengthOf } from "../src/content/damage";
import { heroes, type Moveset } from "../src/content/fighters";
import { type ComboPath, comboPaths, hasMove, MOVES, type MoveId } from "../src/content/moves";
import type { SimEvent } from "../src/sim/events";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import {
	type Beat,
	BULLET,
	type BulletKind,
	beatIn,
	FINISH_SLOWMO,
	HIT_SLOWMO,
	KO_SLOWMO,
	SlowMotion,
	speedAt,
} from "../src/slowmo";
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
	it("an ordinary hit doesn't, however far into a combo, nor a counter-hit or a broken guard", () => {
		expect(beatIn([hit({})])).toBeNull();
		for (const combo of [2, 3, 4, 6, 9]) expect(beatIn([hit({ combo })]), `hit ${combo}`).toBeNull();
		expect(beatIn([hit({ counter: true })])).toBeNull();
		expect(
			beatIn([{ type: "guardBreak", tick: 0, attacker: 0, victim: 1, point: { x: 0, y: 1, z: 0 }, worn: false }]),
		).toBeNull();
	});

	it("only the heaviest blows do", () => {
		expect(beatIn([hit({ strength: 1 })])).toBe("heavy");
		// (A blow that's merely heavy is held, and has its impact frame: see impact.test.ts. Time runs on.)
		expect(beatIn([hit({ strength: 0.9 })])).toBeNull();
	});

	it("a plummet's landing does, every one, as a heavy blow", () => {
		// (Its strength is a grab finish's 0.8, under `heavy`, however hard it came down.)
		expect(beatIn([hit({ move: "plummet", strength: 0.8, damage: 80 })])).toBe("heavy");
		expect(beatIn([hit({ strength: 0.8 })])).toBeNull();
	});

	it("blows in the clinch are only as big as they are", () => {
		expect(beatIn([hit({ move: "headbutt", strength: 0.5, ender: true, dazed: true })])).toBeNull();
		expect(beatIn([hit({ move: "knees", strength: 0.24, ender: true })])).toBeNull();
		expect(beatIn([hit({ move: "drive", strength: 0.4, ender: true })])).toBeNull();
	});

	it("the last move of a string does, landing as part of a combo", () => {
		const last = ender();
		expect(beatIn([hit({ move: last, combo: 2 })])).toBe("finisher");
		// (On its own it's just a hit.)
		expect(beatIn([hit({ move: last, combo: 1 })])).toBeNull();
	});

	it("a hit that did no damage doesn't, except the wall at the end of a super hurl", () => {
		expect(beatIn([hit({ strength: 1, damage: 0 })])).toBeNull();
		expect(beatIn([hit({ move: "superHurl", strength: 1, damage: 0 })])).toBe("wall");
		// (The walls and cars on the way are not the end.)
		expect(beatIn([hit({ move: "superHurl", strength: 0.7, combo: 3 })])).toBeNull();
	});
});

describe("slow motion", () => {
	it("slows the clock for a beat, then lets it run", () => {
		const slow = new SlowMotion();
		expect(slow.scale).toBe(1);
		expect(slow.watch([hit({ strength: 1 })])).toBe("heavy");
		expect(slow.scale).toBe(HIT_SLOWMO.scale);
		for (let t = 0; t < HIT_SLOWMO.seconds - 2 * TICK; t += TICK) slow.advance(TICK);
		expect(slow.scale).toBe(HIT_SLOWMO.scale);
		for (let i = 0; i < 4; i++) slow.advance(TICK);
		expect(slow.scale).toBe(1);
	});

	it("rests after a beat, unless what lands next matters more", () => {
		const slow = new SlowMotion();
		slow.watch([hit({ strength: 1 })]);
		for (let t = 0; t < 0.6; t += TICK) slow.advance(TICK);
		// Another of the same, or a string's last move: not yet.
		expect(slow.watch([hit({ strength: 1 })])).toBeNull();
		expect(slow.watch([hit({ move: ender(), combo: 3 })])).toBeNull();
		// The wall at the end of a super hurl: yes.
		expect(slow.watch([hit({ move: "superHurl", strength: 1 })])).toBe("wall");
		expect(slow.beats).toBe(2);
		// And once rested, anything again.
		for (let t = 0; t < HIT_SLOWMO.wall.seconds + HIT_SLOWMO.rest + 0.1; t += TICK) slow.advance(TICK);
		expect(slow.watch([hit({ strength: 1 })])).toBe("heavy");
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
		expect(slow.watch([hit({ strength: 1 })])).toBe("heavy");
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

const setOf = (attacker: Attacker) => heroes().find((h) => h.name === attacker)?.moveset;
// Every string of two moves or more this hero has, done to its end (or, with `part`, broken off before it).
const shown = (attacker: Attacker, context: ComboPath["context"], part = false) => {
	const set = setOf(attacker);
	return comboPaths(set)
		.filter((p) => p.context === context && p.moves.length >= 2 && whole(p, set) !== part)
		.map((p) => [p.inputs.replace(/P/g, "J"), p] as const);
};
const attackers: Attacker[] = ["Kestrel", "Basalt", "Vesper"];

describe.each(attackers)("%s: every string played to its end slows time", (attacker) => {
	it.each(shown(attacker, "ground"))("%s", async (_name, path) => {
		const beats: Beat[] = [];
		const hits = play(await duel(1.3, attacker), path, 0, 0, watcher(new SlowMotion(), beats));
		expect(hits.length).toBeGreaterThanOrEqual(path.moves.length);
		// As its last move lands (or one of the heaviest on the way to it).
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

describe.each(attackers)("%s: a string broken off doesn't", (attacker) => {
	// (Unless one of the heaviest blows is in it.)
	const heaviest = (p: ComboPath) => p.moves.some((m) => strengthOf(MOVES[m].damage) >= HIT_SLOWMO.heavy);
	it.each(shown(attacker, "ground", true).filter(([, p]) => !heaviest(p)))("%s", async (_name, path) => {
		const beats: Beat[] = [];
		const hits = play(await duel(1.3, attacker), path, 0, 0, watcher(new SlowMotion(), beats));
		expect(hits.length).toBeGreaterThanOrEqual(path.moves.length);
		expect(beats).toEqual([]);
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

describe("bullet time (a rumble's)", () => {
	const bullets = () => {
		const slow = new SlowMotion();
		slow.bullet = true;
		return slow;
	};
	const kinds: BulletKind[] = ["windUp", "blow", "release", "wall", "ko"];

	it("all but stops, never quite, and comes back up to speed without a jolt", () => {
		for (const kind of kinds) {
			const curve = BULLET[kind];
			const end = curve.at(-1)?.[0] ?? 0;
			let [least, last] = [1, speedAt(curve, 0.2)];
			for (let t = 0.2; t <= end; t += 1 / 120) {
				const now = speedAt(curve, t);
				expect(now, `${kind} ${t}`).toBeGreaterThan(0);
				expect(Math.abs(now - last), `${kind} ${t}`).toBeLessThan(0.05);
				least = Math.min(least, now);
				last = now;
			}
			expect(least, kind).toBeLessThan(0.3);
			expect(speedAt(curve, end), kind).toBeCloseTo(1);
		}
	});

	it("slows for the last blow before it lands, holds till it does, and the knockout takes over", () => {
		const slow = bullets();
		for (let t = 0; t < 1.8; t += TICK) {
			slow.windUp();
			slow.advance(TICK);
		}
		expect(slow.moment?.kind).toBe("windUp");
		expect(slow.scale).toBeLessThan(0.3);
		slow.knockout(true);
		expect(slow.moment).toEqual({ id: 2, kind: "ko" });
		// (Nothing takes it over from there.)
		slow.windUp();
		slow.watch([hit({ strength: 1, launch: true, ender: true, combo: 4 })]);
		expect(slow.moment?.id).toBe(2);
		for (let t = 0; t < 4; t += TICK) slow.advance(TICK);
		expect(slow.scale).toBe(1);
	});

	it("doesn't wait for ever for a blow that never lands", () => {
		const slow = bullets();
		let held = 0;
		for (; held < 10 && (held < 0.5 || slow.scale < 0.9); held += TICK) {
			slow.windUp();
			slow.advance(TICK);
		}
		expect(held).toBeLessThan(5);
	});

	it("is nobody else's: with it off, there's no winding up", () => {
		const slow = new SlowMotion();
		slow.windUp();
		expect(slow.moment).toBeNull();
		expect(slow.scale).toBe(1);
	});
});
