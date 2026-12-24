import { afterEach, describe, expect, it, vi } from "vitest";
import { testArena } from "../src/content/arena";
import { MOVES, type MoveId, totalFrames } from "../src/content/moves";
import { BUZZ, RUMBLE, type Shake } from "../src/content/rumble";
import { PadRumble, PhoneBuzz, shakeOf } from "../src/input/rumble";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** What the gamepad does as blows land (see content/rumble.ts), without a browser. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** What the player (player 1) feels of one strike: theirs, or one thrown at them, with the other guarding or not. */
async function strike(move: MoveId, by: 0 | 1, guarded = false): Promise<Shake> {
	const arena = testArena();
	arena.spawns = [
		{ x: -0.55, y: 0, z: 0 },
		{ x: 0.55, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	const guard = guarded ? makeInput(0, 0, Button.Block) : NEUTRAL;
	for (let i = 0; i < 40; i++) sim.step([by === 0 ? NEUTRAL : guard, by === 0 ? guard : NEUTRAL]);
	sim.drainEvents();
	setAction(sim.fighters[by], "attack", totalFrames(MOVES[move]), move);
	for (let i = 0; i < 40; i++) {
		sim.step([by === 0 ? NEUTRAL : guard, by === 0 ? guard : NEUTRAL]);
		const felt = shakeOf(sim.drainEvents());
		if (felt) return felt;
	}
	throw new Error(`${move} was never felt`);
}

const force = (s: Shake) => s.strong + s.weak / 2;
const at = { x: 0, y: 1, z: 0 };
const hit = (over: Partial<Extract<SimEvent, { type: "hit" }>>): SimEvent => ({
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
	point: at,
	strength: 0.2,
	...over,
});

describe("what's felt of a fight", () => {
	it("a heavy blow is felt harder than a light one, and one taken harder than the same one given", async () => {
		const weights = ["jab", "hook", "whirlwindKick"] as const;
		for (const by of [0, 1] as const) {
			const felt = [];
			for (const move of weights) felt.push(await strike(move, by));
			for (const [i, s] of felt.entries()) {
				if (i === 0) continue;
				expect(force(s), `${weights[i]} by ${by}`).toBeGreaterThan(force(felt[i - 1] as Shake) * 1.25);
				expect(s.ms).toBeGreaterThan((felt[i - 1] as Shake).ms);
			}
		}
		for (const move of weights) {
			const [given, taken] = [await strike(move, 0), await strike(move, 1)];
			expect(force(taken), move).toBeGreaterThan(force(given) * 1.4);
			expect(taken.ms).toBeGreaterThan(given.ms);
		}
	});

	it("a blow on a guard is felt too, less than one that lands", async () => {
		for (const by of [0, 1] as const) {
			const [landed, stopped] = [await strike("hook", by), await strike("hook", by, true)];
			expect(force(stopped)).toBeLessThan(force(landed));
			expect(force(stopped)).toBeGreaterThan(0);
		}
	});

	it("so are a parry, a hard landing, a wall and a knockout; and of a moment's worth, only the hardest", () => {
		const parry = (victim: 0 | 1): SimEvent => ({
			type: "parry",
			tick: 0,
			attacker: victim === 0 ? 1 : 0,
			victim,
			move: "jab",
			point: at,
			strength: 0.2,
			reeling: false,
		});
		// (One of theirs is mostly a buzz; being turned aside is more of a thump.)
		const [theirs, turned] = [shakeOf([parry(0)]) as Shake, shakeOf([parry(1)]) as Shake];
		expect(theirs.weak).toBeGreaterThan(theirs.strong * 2);
		expect(turned.strong).toBeGreaterThan(theirs.strong);
		const land = (strength: number, who: 0 | 1 = 0) =>
			shakeOf([{ type: "land", tick: 0, who, point: at, strength }]) as Shake;
		expect(force(land(1))).toBeGreaterThan(force(land(0.1)));
		const wall = shakeOf([hit({ attacker: 1, victim: 0, move: "wallSlam", strength: 0.6 })]) as Shake;
		expect(force(wall)).toBeGreaterThan(force(shakeOf([hit({ attacker: 1, victim: 0, strength: 0.6 })]) as Shake));
		const lost: SimEvent = { type: "ko", tick: 0, victim: 0, winner: 1 };
		const won: SimEvent = { type: "ko", tick: 0, victim: 1, winner: 0 };
		expect(force(shakeOf([lost]) as Shake)).toBeGreaterThan(force(shakeOf([won]) as Shake));
		// (The knockout comes with the blow that did it.)
		expect(shakeOf([won, hit({ strength: 0.4 })])).toEqual(shakeOf([won]));
		expect(shakeOf([hit({ strength: 0.4 }), won])).toEqual(shakeOf([won]));
	});

	it("nothing of what isn't theirs: the other one's landing, a wall nobody sent them into, someone in the crowd", () => {
		expect(shakeOf([])).toBeNull();
		expect(shakeOf([{ type: "land", tick: 0, who: 1, point: at, strength: 1 }])).toBeNull();
		expect(shakeOf([hit({ move: "explosion", by: null, strength: 1 })])).toBeNull();
		expect(shakeOf([hit({ move: "explosion", by: 0, strength: 1 })])).not.toBeNull();
		expect(shakeOf([{ type: "bystanderDown", tick: 0, who: 3, point: at, by: 0 }])).toBeNull();
	});

	it("is always something a gamepad can do: each motor from 0 to 1, long enough to be felt, and never long", () => {
		for (const [name, { light, heavy }] of Object.entries(RUMBLE))
			for (const s of [light, heavy]) {
				for (const motor of [s.strong, s.weak]) {
					expect(motor, name).toBeGreaterThanOrEqual(0);
					expect(motor, name).toBeLessThanOrEqual(1);
				}
				expect(s.ms, name).toBeGreaterThanOrEqual(40);
				expect(s.ms, name).toBeLessThanOrEqual(700);
			}
	});
});

describe("the gamepad in their hands", () => {
	const fake = (playEffect?: unknown) =>
		({ vibrationActuator: playEffect === undefined ? null : { playEffect } }) as unknown as Gamepad;
	const light: Shake = { strong: 0.1, weak: 0.2, ms: 60 };
	const heavy: Shake = { strong: 1, weak: 0.8, ms: 300 };

	it("shakes with both its motors, and a light blow never cuts a heavy one short", () => {
		let now = 0;
		const rumble = new PadRumble(() => now);
		const play = vi.fn(() => Promise.resolve("complete"));
		const pad = fake(play);
		rumble.shake(pad, heavy);
		expect(play).toHaveBeenLastCalledWith("dual-rumble", {
			startDelay: 0,
			duration: 300,
			strongMagnitude: 1,
			weakMagnitude: 0.8,
		});
		now = 100;
		rumble.shake(pad, light);
		expect(play).toHaveBeenCalledTimes(1);
		// (As heavy a one does: the last to land is the one that's felt.)
		rumble.shake(pad, heavy);
		expect(play).toHaveBeenCalledTimes(2);
		now = 500;
		rumble.shake(pad, light);
		expect(play).toHaveBeenCalledTimes(3);
		rumble.shake(pad, null);
		expect(play).toHaveBeenCalledTimes(3);
	});

	it("that can't shake, or won't, says nothing about it", async () => {
		const failed = vi.fn();
		process.on("unhandledRejection", failed);
		try {
			const pads = [
				null,
				fake(),
				fake(null),
				{} as Gamepad,
				fake(() => {
					throw new Error("no such effect");
				}),
				fake(() => Promise.reject(new Error("the pad has gone"))),
				fake(() => undefined),
			];
			for (const pad of pads) expect(() => new PadRumble(() => 0).shake(pad, heavy)).not.toThrow();
			await new Promise((r) => setTimeout(r, 20));
			expect(failed).not.toHaveBeenCalled();
		} finally {
			process.off("unhandledRejection", failed);
		}
	});
});

describe("the phone in their hands", () => {
	const light: Shake = { strong: 0.1, weak: 0.2, ms: 60 };
	const heavy: Shake = { strong: 1, weak: 0.8, ms: 300 };
	afterEach(() => vi.unstubAllGlobals());

	it("has the one motor, on or off: how hard a blow was is how long for, and never long", () => {
		const buzzed: number[] = [];
		vi.stubGlobal("navigator", { vibrate: (ms: number) => buzzed.push(ms) });
		let now = 0;
		const phone = new PhoneBuzz(() => now);
		const all = Object.values(RUMBLE).flatMap(({ light, heavy }) => [light, heavy]);
		for (const s of [light, heavy, ...all]) {
			now += 1000;
			phone.shake(s);
		}
		expect(buzzed).toHaveLength(2 + all.length);
		expect(buzzed[1]).toBeGreaterThan(2 * (buzzed[0] as number));
		expect(Math.min(...buzzed)).toBeGreaterThanOrEqual(BUZZ.least);
		expect(Math.max(...buzzed)).toBeLessThanOrEqual(90);
	});

	it("a light blow never cuts a heavy one short, and one with nothing to do says nothing", () => {
		const buzzed: number[] = [];
		vi.stubGlobal("navigator", { vibrate: (ms: number) => buzzed.push(ms) });
		let now = 0;
		const phone = new PhoneBuzz(() => now);
		phone.shake(null);
		expect(buzzed).toEqual([]);
		phone.shake(heavy);
		now += 10;
		phone.shake(light);
		expect(buzzed).toHaveLength(1);
		now += 500;
		phone.shake(light);
		expect(buzzed).toHaveLength(2);
	});

	it("an iPhone's browser won't: nothing's asked of it", () => {
		vi.stubGlobal("navigator", {});
		expect(() => new PhoneBuzz(() => 0).shake(heavy)).not.toThrow();
	});
});
