import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { heroes } from "../src/content/fighters";
import { type ComboPath, MOVES, type MoveId } from "../src/content/moves";
import { fullStringsFor } from "../src/progress/tally";
import { TrainingDummy } from "../src/sim/ai/trainingDummy";
import type { SimEvent } from "../src/sim/events";
import type { FighterState } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { type Attacker, type Case, cases, duel, play, stage } from "./support/strings";
import { Thumbs } from "./support/thumbs";

/**
 * What can be done with two thumbs on a phone, no quicker than thumbs are (see support/thumbs.ts): every string there
 * is, from everywhere they're started, and what takes two buttons at once or one in a hurry.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** From here on what player 1's given to press is pressed by thumbs, and what comes of that is what the fight gets. */
function byThumb(sim: Sim): Sim {
	const thumbs = new Thumbs();
	const step = sim.step.bind(sim);
	sim.step = ([mine, theirs]) => step([thumbs.play(mine, sim.fighters[0]), theirs]);
	return sim;
}

/** What lands of a string played so. */
async function landed(who: Attacker, path: ComboPath, { gap, late, pressAt }: Case): Promise<MoveId[]> {
	const sim = byThumb(await stage(path.context, gap, who));
	const hits: MoveId[] = [];
	const see = (events: readonly SimEvent[]) => {
		for (const e of events) if (e.type === "hit" && e.attacker === 0 && e.move in MOVES) hits.push(e.move as MoveId);
	};
	play(sim, path, late, pressAt, see);
	// (They're a little behind what they've been told.)
	for (let t = 0; t < 90; t++) {
		sim.step([NEUTRAL, NEUTRAL]);
		see(sim.drainEvents());
	}
	return hits;
}

describe("two thumbs", () => {
	it.each(heroes().map((h) => [h.name as Attacker, h.moveset] as const))(
		"land every string of %s's whole: standing, off a run, in the air, off a wall, on someone lying down",
		async (who, set) => {
			const all = fullStringsFor(set);
			expect(all.length).toBeGreaterThan(20);
			for (const path of all) {
				const whole = path.moves.flatMap((m) => Array<MoveId>(MOVES[m].hits ?? 1).fill(m));
				for (const c of cases(path))
					expect(await landed(who, path, c), `${path.inputs}, ${JSON.stringify(c)}`).toEqual(whole);
			}
		},
		60_000,
	);

	/** Player 1 by the dummy, doing this; till this has happened (seconds in all; −1: it never did). */
	async function against(
		mode: TrainingDummy["mode"],
		press: (sim: Sim, events: readonly SimEvent[]) => number,
		so: (e: SimEvent) => boolean,
	): Promise<number> {
		const arena = testArena();
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: 1.2 },
		];
		const sim = byThumb(await Sim.create({ arena, seed: 2, rules: { freeSuper: true, refillHealth: true } }));
		sims.push(sim);
		const dummy = new TrainingDummy(2);
		dummy.mode = mode;
		let events: readonly SimEvent[] = [];
		for (let t = 0; t < 60 * 12; t++) {
			const [me, them] = sim.fighters;
			sim.step([makeInput(0, 0, press(sim, events)), dummy.think(them, me)]);
			events = sim.drainEvents();
			if (events.some(so)) return t / 60;
		}
		return -1;
	}

	it("break out of being hit: it's one button, and the thumb gets there in time", async () => {
		// (Somebody who has felt two blows of a string, and takes a quarter of a second over it.)
		let press = -1;
		const out = await against(
			"string",
			(sim, events) => {
				if (events.some((e) => e.type === "hit" && e.victim === 0 && e.combo === 2)) press = sim.tick + 15;
				return sim.tick === press ? Button.Block | Button.Grab : 0;
			},
			(e) => e.type === "burst" && e.who === 0,
		);
		expect(out).toBeGreaterThan(0);
	});

	/** How it stands, each tick, for whoever says what's to be pressed: the stick toward them (−1..1), and the buttons. */
	interface Now {
		t: number;
		me: Readonly<FighterState>;
	}
	const { Punch, Kick, Grab, Block, Jump, Dodge, Clap } = Button;
	/** A jump of 3.2 m, straight up or at them, and then this. */
	const jumping = (t: number, then: number, toward = 0): [number, number] =>
		t < 48 ? [0, Jump] : [t < 58 ? toward : 0, then];
	const held = (me: Now["me"]) => me.action.kind === "hold" && me.action.frame > 1;
	const quick: [
		what: string,
		gap: number,
		press: (now: Now) => [toward: number, buttons: number],
		so: (e: SimEvent) => boolean,
		theirs?: (t: number) => number,
	][] = [
		[
			"duck, straight out of a walk",
			6,
			({ t }) => [t < 40 ? 1 : 0, t === 40 ? Dodge : 0],
			(e) => e.type === "dodge" && !!e.duck,
		],
		[
			"dash in with a blow",
			6,
			({ t }) => [t < 8 ? 1 : 0, t === 0 ? Dodge : t === 6 ? Punch : 0],
			(e) => e.type === "hit",
		],
		["charge a kick", 1.2, ({ t }) => [0, t < 50 ? Kick : 0], (e) => e.type === "chargeRelease"],
		["pounce", 4, ({ t }) => [t < 2 ? 1 : 0, t === 0 ? Grab : 0], (e) => e.type === "pounce"],
		[
			"drive them into a wall, out of a grab",
			1,
			({ t, me }) => [held(me) ? 1 : 0, t === 0 ? Grab : held(me) ? Dodge : 0],
			(e) => e.type === "finish" && e.finish === "drive",
		],
		[
			"jump a second time",
			6,
			({ t, me }) => jumping(t, t > 55 && me.vel.y < 0 ? Jump : 0),
			(e) => e.type === "airJump",
		],
		[
			"clap off the ground",
			4,
			({ t }) => jumping(t, t < 90 ? Clap : 0),
			(e) => e.type === "clap" && e.down !== undefined,
		],
		[
			"catch somebody in the air and drive them down",
			1.1,
			({ t }) => jumping(t, t === 50 ? Grab : 0),
			(e) => e.type === "finish" && e.finish === "plummet",
			(t) => (t < 48 ? Jump : 0),
		],
		[
			"spring up off a blow in the air",
			1.8,
			({ t, me }) => jumping(t, t === 60 ? Punch : me.action.kind === "attack" && me.action.landed ? Jump : 0, 1),
			(e) => e.type === "springboard",
		],
		[
			"turn a blow aside, with the thumb where it rests",
			1.2,
			({ t }) => [0, t % 40 === 8 ? Block : 0],
			(e) => e.type === "parry" && e.victim === 0,
			(t) => (t % 40 === 12 ? Punch : 0),
		],
	];
	it.each(quick)("%s", async (_what, gap, press, so, theirs = () => 0) => {
		const sim = byThumb(await duel(gap, "Kestrel"));
		const [me] = sim.fighters;
		let seen = false;
		for (let t = 0; t < 240 && !seen; t++) {
			const [toward, buttons] = press({ t, me });
			sim.step([makeInput(toward, 0, buttons), makeInput(0, 0, theirs(t))]);
			seen = sim.drainEvents().some(so);
		}
		expect(seen).toBe(true);
	});

	it("take hold of them and throw them through everything", async () => {
		const thrown = await against(
			"stand",
			(sim) => {
				const { kind, frame } = sim.fighters[0].action;
				if (kind === "free" && sim.tick % 60 === 1) return Button.Grab;
				return kind === "hold" && frame === 2 ? Button.Jump : 0;
			},
			(e) => e.type === "superHurl" && e.who === 0,
		);
		expect(thrown).toBeGreaterThan(0);
	});
});
