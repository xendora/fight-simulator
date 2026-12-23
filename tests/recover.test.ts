import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { FLOW, RECOVER } from "../src/content/flow";
import { GRAB } from "../src/content/grabs";
import { MOVES, MOVESETS, type MoveId, startersOf, totalFrames } from "../src/content/moves";
import { GETUP, isInvulnerable, KNOCKDOWN } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { type ActionKind, type FighterState, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** Getting back into it after being knocked flying or down (see RECOVER). */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Two fighters facing each other, `gap` metres apart, settled on the ground. */
async function duel(gap = 1.2): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

interface Run {
	events: SimEvent[];
	/** Player 2's actions, in order, each once. */
	kinds: ActionKind[];
	/** Ticks from the blow that did it until they can act again (-1: not yet). */
	out: number;
	sim: Sim;
}

/**
 * Player 1 throws one strike at player 2, who then does what `them` says
 * (`since`: ticks since the blow landed).
 */
async function struck(move: MoveId, them: (since: number, sim: Sim) => InputFrame, ticks = 160): Promise<Run> {
	const sim = await duel(1.2);
	const [me, v] = sim.fighters;
	setAction(me, "attack", MOVES[move].startup + MOVES[move].active + MOVES[move].recovery, move);
	const events: SimEvent[] = [];
	const kinds: ActionKind[] = [];
	let hit = -1;
	let out = -1;
	for (let t = 0; t < ticks; t++) {
		sim.step([NEUTRAL, hit < 0 ? NEUTRAL : them(t - hit, sim)]);
		const now = sim.drainEvents();
		events.push(...now);
		if (hit < 0 && now.some((e) => e.type === "hit")) hit = t;
		if (hit >= 0 && kinds[kinds.length - 1] !== v.action.kind) kinds.push(v.action.kind);
		if (hit >= 0 && out < 0 && t > hit && v.action.kind === "free") out = t - hit;
	}
	expect(hit, `${move} landed`).toBeGreaterThanOrEqual(0);
	return { events, kinds, out, sim };
}

const dodgeAt =
	(when: number): ((since: number) => InputFrame) =>
	(since) =>
		since === when ? makeInput(0, 0, Button.Dodge) : NEUTRAL;
const nothing = () => NEUTRAL;

describe("knocked flying", () => {
	it("left alone, they go down, lie there and climb to their feet", async () => {
		const r = await struck("uppercut", nothing, 220);
		expect(r.kinds).toEqual(["launched", "knockdown", "getup", "free"]);
		expect(r.out).toBeGreaterThan(KNOCKDOWN + GETUP);
	});

	it("Dodge turns it over: out of it in the air, upright and free, in well under half the time", async () => {
		const left = await struck("uppercut", nothing, 220);
		const r = await struck("uppercut", dodgeAt(12));
		expect(r.kinds.slice(0, 3)).toEqual(["launched", "recover", "free"]);
		expect(of(r.events, "recover").map((e) => e.how)).toEqual(["flip"]);
		expect(of(r.events, "knockdown")).toHaveLength(0);
		expect(r.out).toBeLessThan(left.out * 0.5);
	});

	it("however early it's pressed, not before the flight has run a while: a quick follow-up still catches them", async () => {
		let at = -1;
		const r = await struck("uppercut", (since, sim) => {
			const a = sim.fighters[1].action;
			if (at < 0 && a.kind === "recover") at = since;
			return dodgeAt(2)(since);
		});
		expect(of(r.events, "recover")).toHaveLength(1);
		// (Counted from the blow, freeze and all.)
		expect(at).toBeGreaterThanOrEqual(RECOVER.after + MOVES.uppercut.hitStop);
	});

	it("Jump does it as well, and the stick carries them", async () => {
		const away = await struck("uppercut", (s) => (s >= 12 ? makeInput(1, 0, s === 12 ? Button.Jump : 0) : NEUTRAL), 70);
		const back = await struck(
			"uppercut",
			(s) => (s >= 12 ? makeInput(-1, 0, s === 12 ? Button.Jump : 0) : NEUTRAL),
			70,
		);
		expect(of(away.events, "recover")).toHaveLength(1);
		expect(away.sim.fighters[1].pos.x - back.sim.fighters[1].pos.x).toBeGreaterThan(1.5);
	});

	it("nothing can touch them for the first part of the flip; after that, anything can", async () => {
		const safe: boolean[] = [];
		await struck("uppercut", (since, sim) => {
			const v = sim.fighters[1];
			if (v.action.kind === "recover") safe[v.action.frame] = isInvulnerable(v);
			return dodgeAt(5)(since);
		});
		expect(safe.filter(Boolean).length).toBeGreaterThanOrEqual(RECOVER.flip.safe - 1);
		expect(safe[RECOVER.flip.frames - 1]).toBe(false);
	});

	it("mashing Dodge to get out of a flight doesn't end in a stomp", async () => {
		const mash = (every: number) => (since: number) => (since % every === 0 ? makeInput(0, 0, Button.Dodge) : NEUTRAL);
		for (const every of [4, 7, 11]) {
			const r = await struck("uppercut", mash(every), 90);
			expect(of(r.events, "recover"), `every ${every}`).toHaveLength(1);
			expect(of(r.events, "stomp"), `every ${every}`).toHaveLength(0);
		}
		// (A jump later, it's a stomp again.)
		const sim = await duel(6);
		const [me] = sim.fighters;
		const events: SimEvent[] = [];
		for (let t = 0; t < 70; t++) {
			sim.step([makeInput(0, 0, t < 30 ? Button.Jump : t === 45 ? Button.Dodge : 0), NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(me.jumps).toBe(1);
		expect(of(events, "stomp")).toHaveLength(1);
	});

	it("comes out of it with a jump's worth of air moves to spend", async () => {
		let struckBack = false;
		const r = await struck("uppercut", (since, sim) => {
			const v = sim.fighters[1];
			if (v.action.kind === "free" && !v.grounded && !struckBack) {
				struckBack = true;
				return makeInput(0, 0, Button.Kick);
			}
			return dodgeAt(5)(since);
		});
		expect(of(r.events, "attack").map((e) => [e.who, e.move])).toContainEqual([1, "flyingKick"]);
	});
});

describe("coming down", () => {
	it("too low to flip, a press rolls them out of the landing and back onto their feet", async () => {
		const r = await struck("sweep", dodgeAt(6));
		expect(r.kinds).toEqual(["launched", "roll", "free"]);
		expect(of(r.events, "recover").map((e) => e.how)).toEqual(["roll"]);
		expect(of(r.events, "knockdown")).toHaveLength(0);
	});

	it("knocked hard, they skid: further than from a soft landing, and no faster than a skid can be", async () => {
		const gone = async (move: MoveId) => {
			let from = 0;
			let fastest = 0;
			const r = await struck(move, (since, sim) => {
				const v = sim.fighters[1];
				if (v.action.kind === "roll") {
					if (v.action.frame <= 1) from = v.pos.x;
					fastest = Math.max(fastest, Math.hypot(v.vel.x, v.vel.z));
				}
				return dodgeAt(6)(since);
			});
			expect(r.kinds).toContain("roll");
			return { far: r.sim.fighters[1].pos.x - from, fastest };
		};
		const hard = await gone("whirlwindKick");
		const soft = await gone("sweep");
		expect(hard.far).toBeGreaterThan(soft.far + 0.5);
		expect(hard.fastest).toBeLessThanOrEqual(RECOVER.roll.speed[1] + 0.01);
	});

	it("the stick toward them keeps the roll short, and away makes it long", async () => {
		const end = async (stick: number) => {
			const r = await struck("sweep", (s) => makeInput(stick, 0, s === 6 ? Button.Dodge : 0), 45);
			expect(of(r.events, "recover")).toHaveLength(1);
			return r.sim.fighters[1].pos.x;
		};
		// (Player 1 is at −x: toward them is −1.)
		expect(await end(1)).toBeGreaterThan((await end(-1)) + 0.5);
	});

	it("not out of a blow that drives them into the ground: that's a knockdown", async () => {
		for (const move of ["axeKick", "hammerFist", "anvilElbow"] as const) {
			expect(MOVES[move].pins, move).toBe(true);
			const r = await struck(move, (s) => (s % 4 === 0 ? makeInput(0, 0, Button.Dodge) : NEUTRAL));
			expect(of(r.events, "recover"), move).toHaveLength(0);
			expect(of(r.events, "knockdown"), move).toHaveLength(1);
		}
	});

	it("nor out of a throw", async () => {
		const sim = await duel(1.1);
		const events: SimEvent[] = [];
		for (let t = 0; t < 140; t++) {
			const grab = t === 0 ? Button.Grab : t === 30 ? Button.Punch : 0;
			// (Not a press of Grab: that would break it.)
			sim.step([makeInput(0, 0, grab), t > 34 && t % 5 === 0 ? makeInput(0, 0, Button.Dodge) : NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "grabbed")).toHaveLength(1);
		expect(of(events, "recover")).toHaveLength(0);
		expect(of(events, "knockdown")).toHaveLength(1);
	});
});

describe("flat on their back", () => {
	it("a press springs them up off it, much quicker than climbing to their feet; without one, they climb", async () => {
		const up = async (press: boolean) => {
			const sim = await duel(6);
			const [me] = sim.fighters;
			setAction(me, "knockdown", KNOCKDOWN);
			let sprung = false;
			for (let t = 0; t < 120; t++) {
				sim.step([press && t === 2 ? makeInput(0, 0, Button.Punch) : NEUTRAL, NEUTRAL]);
				if (me.action.kind === "getup") sprung = Boolean(me.action.spring);
				// (Getting up either way, nothing touches them.)
				if (me.action.kind === "getup") expect(isInvulnerable(me)).toBe(true);
				if (me.action.kind === "free") return { ticks: t, sprung };
			}
			throw new Error("never got up");
		};
		const asked = await up(true);
		const left = await up(false);
		expect(asked.sprung).toBe(true);
		expect(left.sprung).toBe(false);
		expect(asked.ticks).toBeLessThanOrEqual(FLOW.quickRise + RECOVER.spring + 2);
		expect(left.ticks).toBeGreaterThanOrEqual(KNOCKDOWN + GETUP - 2);
		expect(asked.ticks).toBeLessThan(left.ticks / 2);
	});

	it("Block held as they come up is a guard on the very tick they're up: no opening strike gets through, only a grab", async () => {
		/** Down, and springing up with Block held; the other doing something that's out on tick `out`. When they're up, and what happened. */
		const rise = async (start?: (me: FighterState) => InputFrame | null, at = 0) => {
			const sim = await duel(1.1);
			const [me, them] = sim.fighters;
			setAction(them, "knockdown", KNOCKDOWN);
			const events: SimEvent[] = [];
			let up = -1;
			for (let t = 0; t < 80; t++) {
				const mine = (t === at && start?.(me)) || NEUTRAL;
				const down = them.action.kind === "knockdown";
				sim.step([mine, makeInput(0, 0, t === 2 ? Button.Dodge : down ? 0 : Button.Block)]);
				events.push(...sim.drainEvents());
				if (up < 0 && them.action.kind !== "knockdown" && them.action.kind !== "getup") up = t;
			}
			return { up, events };
		};
		const { up } = await rise();
		expect(up).toBeGreaterThan(RECOVER.spring);
		const starters = MOVESETS.map((set) => startersOf(set).ground);
		for (const id of new Set(starters.flatMap((g) => [...Object.values(g.Punch), ...Object.values(g.Kick)]))) {
			const move = MOVES[id];
			let blocked = 0;
			// From out a good while before they're up to out just after.
			for (let off = -12; off <= 6; off++) {
				const { events } = await rise(
					(me) => {
						setAction(me, "attack", totalFrames(move), id);
						return null;
					},
					up + off - move.startup,
				);
				expect(of(events, "hit"), `${id}, out ${off} ticks from when they're up`).toHaveLength(0);
				blocked += of(events, "block").length;
			}
			expect(blocked, id).toBeGreaterThan(5);
		}
		// (So there's still something to do to someone who only ever holds Block.)
		for (const off of [0, 2, 4]) {
			const { events } = await rise(() => makeInput(0, 0, Button.Grab), up + off - GRAB.startup);
			expect(of(events, "grabbed"), `a grab, out ${off} ticks from when they're up`).toHaveLength(1);
		}
	});

	it("there's still time to strike them where they lie before the quickest of them is up", () => {
		expect(MOVES.gavel.startup).toBeLessThan(FLOW.quickRise);
		expect(MOVES.pestle.startup).toBeLessThan(FLOW.quickRise);
	});
});
