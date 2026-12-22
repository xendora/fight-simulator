import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { DAMAGE } from "../src/content/damage";
import { SUPER, SUPER_HURL, WALL_HIT } from "../src/content/grabs";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { TrainingDummy } from "../src/sim/ai/trainingDummy";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { farWall } from "../src/sim/grab";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { type Rules, Sim } from "../src/sim/sim";
import { WHOLE_ROUNDS } from "./support/limits";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function fight(
	city: boolean,
	a: [number, number],
	b: [number, number],
	rules: Partial<Rules> = { freeSuper: true },
): Promise<Sim> {
	const arena = city ? cityArena() : testArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, rules });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

interface Run {
	events: SimEvent[];
	/** The furthest the one grabbed moved, and the most they turned, in any one tick. */
	farthestStep: number;
	sharpestTurn: number;
	/** The furthest the grabber turned in one tick. */
	swing: number;
}

/** Grab, then press a finish a moment after the catch, and watch what follows. */
function grabThen(sim: Sim, finish: number, ticks = 420): Run {
	const run: Run = { events: [], farthestStep: 0, sharpestTurn: 0, swing: 0 };
	let caught = -1;
	const [g, v] = sim.fighters;
	const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
	for (let t = 0; t < ticks; t++) {
		let input: InputFrame = NEUTRAL;
		if (t === 0) input = makeInput(0, 0, Button.Grab);
		if (caught >= 0 && t === caught + 14) input = makeInput(0, 0, finish);
		sim.step([input, NEUTRAL]);
		for (const e of sim.drainEvents()) {
			run.events.push(e);
			if (e.type === "grabbed") caught = t;
		}
		run.farthestStep = Math.max(run.farthestStep, Math.hypot(v.pos.x - v.prevPos.x, v.pos.z - v.prevPos.z));
		run.swing = Math.max(run.swing, turn(g.prevFacing, g.facing));
		if (v.action.kind === "held") run.sharpestTurn = Math.max(run.sharpestTurn, turn(v.prevFacing, v.facing));
	}
	return run;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

const intact = (sim: Sim) => {
	const d = sim.destruction;
	let n = 0;
	for (let i = 0; i < (d?.count ?? 0); i++) if (d?.state(i) === INTACT) n++;
	return n;
};

describe("the super hurl", () => {
	it("aims at the boundary wall furthest away", () => {
		expect(farWall(-10, 0, 30)).toEqual({ x: 1, z: 0 });
		expect(farWall(12, 3, 30)).toEqual({ x: -1, z: 0 });
		expect(farWall(2, -20, 30)).toEqual({ x: 0, z: 1 });
		expect(farWall(-3, 14, 30)).toEqual({ x: 0, z: -1 });
		// Dead centre, every wall is as far: always the same one.
		expect(farWall(0, 0, 30)).toEqual(farWall(0, 0, 30));
		expect(farWall(0, 0, undefined)).toBeNull();
	});

	it("Jump while holding swings them round and lets go at the far wall, through everything on the way", async () => {
		const sim = await fight(true, [-10.6, 0], [-9.4, 0]);
		const [g, v] = sim.fighters;
		const whole = intact(sim);
		const hp = v.hp;
		const run = grabThen(sim, Button.Jump);

		expect(of(run.events, "finish").map((e) => e.finish)).toEqual(["superHurl"]);
		const let_go = of(run.events, "superHurl")[0];
		expect(let_go).toBeDefined();
		// The furthest wall from x = −10 is the one at +x: that's the way they went, and where they ended up.
		expect(let_go?.dirX).toBe(1);
		expect(v.pos.x).toBeGreaterThan(sim.arena.halfSize - 1);
		expect(Math.abs(v.pos.z)).toBeLessThan(1.5);
		// The thrower stayed where they were.
		expect(Math.hypot(g.pos.x + 10.6, g.pos.z)).toBeLessThan(1);

		// A building stood in the way (the diner), and street furniture: all of it broken through.
		expect(whole - intact(sim)).toBeGreaterThan(10);
		expect(of(run.events, "propHit").filter((e) => e.broke).length).toBeGreaterThan(0);

		// What it cost them: the letting go, each wall, each thing, and the wall at the end most of all.
		const hits = of(run.events, "hit").filter((e) => e.move === "superHurl");
		expect(hits.length).toBeGreaterThanOrEqual(4);
		const heaviest = Math.max(...hits.map((e) => e.damage));
		expect(heaviest).toBe(hits[hits.length - 1]?.damage);
		expect(heaviest).toBe(SUPER_HURL.damage.end * DAMAGE.unit * g.def.power);
		// (Never more than one combo may take.)
		expect(hp - v.hp).toBeGreaterThan(4 * DAMAGE.unit);
		expect(hp - v.hp).toBeLessThanOrEqual(DAMAGE.comboCap * v.def.maxHp);

		// The wall cracked, and left them dazed: back on their feet, they stood stunned.
		expect(of(run.events, "wallCrack").length).toBe(1);
		expect(of(run.events, "wallCrack")[0]?.strength).toBe(1);
		expect(of(run.events, "dazed").length).toBe(1);
	});

	it("leaves them stunned once they're up, then free", async () => {
		const sim = await fight(true, [0, 10], [1.2, 10]);
		const v = sim.fighters[1];
		const seen: string[] = [];
		let caught = -1;
		for (let t = 0; t < 420; t++) {
			let input: InputFrame = NEUTRAL;
			if (t === 0) input = makeInput(0, 0, Button.Grab);
			if (caught >= 0 && t === caught + 14) input = makeInput(0, 0, Button.Jump);
			sim.step([input, NEUTRAL]);
			for (const e of sim.drainEvents()) if (e.type === "grabbed") caught = t;
			if (seen[seen.length - 1] !== v.action.kind) seen.push(v.action.kind);
		}
		expect(seen).toEqual(["free", "held", "launched", "knockdown", "getup", "stunned", "free"]);
	});

	it("is a smooth swing and a flight that gets up to speed: nothing snaps", async () => {
		const sim = await fight(true, [-10.6, 0], [-9.4, 0]);
		const run = grabThen(sim, Button.Jump);
		const top = SUPER_HURL.speed / 60;
		expect(run.farthestStep).toBeGreaterThan(top * 0.9);
		expect(run.farthestStep).toBeLessThan(top * 1.1);
		// The swing whips up, but it is a turn, not a jump.
		expect(run.swing).toBeGreaterThan(0.15);
		expect(run.swing).toBeLessThan(0.5);
	});

	it("can't be turned aside: a fuel drum blowing up on the way hurts nobody in flight", async () => {
		// From here the far wall is at +z, and there are fuel drums by the start of the street.
		const sim = await fight(true, [5, -12], [6.2, -12]);
		const v = sim.fighters[1];
		const run = grabThen(sim, Button.Jump);
		expect(v.pos.z).toBeGreaterThan(sim.arena.halfSize - 1);
		expect(Math.abs(v.pos.x - 5)).toBeLessThan(1.5);
		// Every blow in the flight was the flight's own.
		const flight = of(run.events, "hit").filter((e) => e.victim === 1);
		const until = of(run.events, "wallCrack")[0]?.tick ?? 0;
		expect(flight.filter((e) => e.tick <= until).every((e) => e.move === "superHurl")).toBe(true);
	});

	it("needs the meter: without it Jump does nothing, and the hold ends in an ordinary throw", async () => {
		const sim = await fight(true, [-10.6, 0], [-9.4, 0], {});
		const run = grabThen(sim, Button.Jump, 200);
		expect(of(run.events, "superHurl").length).toBe(0);
		expect(of(run.events, "finish").map((e) => e.finish)).toEqual(["throw"]);
		expect(sim.fighters[1].pos.x).toBeLessThan(0);
	});

	it("is paid for with a meter that fills by dealing damage and by taking it, and empties when used", async () => {
		const sim = await fight(true, [-10.6, 0], [-9.4, 0], {});
		const [g, v] = sim.fighters;
		expect(g.super).toBe(0);
		// A throw: the thrower's meter gains by the share of health taken, the thrown one's by less.
		grabThen(sim, Button.Punch, 160);
		const share = (v.def.maxHp - v.hp) / v.def.maxHp;
		expect(share).toBeGreaterThan(0);
		expect(g.super).toBeCloseTo(share * SUPER.dealt, 6);
		expect(v.super).toBeCloseTo(share * SUPER.taken, 6);
		expect(g.super).toBeLessThan(1);

		// Full, it pays for the move, and is spent.
		g.super = 1;
		// (Back where they began, facing each other.)
		const again = await fight(true, [-10.6, 0], [-9.4, 0], {});
		again.fighters[0].super = 1;
		const run = grabThen(again, Button.Jump);
		expect(of(run.events, "superHurl").length).toBe(1);
		// (Spent as they were let go; what the flight then did to them has begun filling it again.)
		const dealt = (again.fighters[1].def.maxHp - again.fighters[1].hp) / again.fighters[1].def.maxHp;
		expect(again.fighters[0].super).toBeCloseTo(Math.min(1, dealt * SUPER.dealt), 6);
	});

	it("replays exactly", async () => {
		const hashes: string[] = [];
		for (let n = 0; n < 2; n++) {
			const sim = await fight(true, [5, -12], [6.2, -12]);
			grabThen(sim, Button.Jump, 300);
			hashes.push(sim.hash());
		}
		expect(hashes[0]).toBe(hashes[1]);
	});
});

describe("who uses the super hurl", () => {
	it(
		"the practice dummy goes for it, wherever it's there to be had",
		async () => {
			let hurls = 0;
			for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
				const sim = await Sim.create({ arena: cityArena(), seed, rules: { freeSuper: true } });
				sims.push(sim);
				const dummies = [new TrainingDummy(seed * 7), new TrainingDummy(seed * 13)];
				for (const d of dummies) d.mode = "attack";
				for (let t = 0; t < 60 * 40; t++) {
					const [a, b] = sim.fighters;
					const props = sim.props ?? undefined;
					sim.step([
						(dummies[0] as TrainingDummy).think(a, b, props),
						(dummies[1] as TrainingDummy).think(b, a, props),
					]);
					// (Its opponent, another dummy, often breaks free of the swing: the scripted cases in
					// clipping.moves.test.ts are what see the whole of the move through.)
					hurls += of(sim.drainEvents(), "finish").filter((e) => e.finish === "superHurl").length;
					for (const f of sim.fighters) {
						if (f.koed) continue;
						f.hp = f.def.maxHp;
					}
				}
			}
			expect(hurls).toBeGreaterThan(0);
		},
		WHOLE_ROUNDS,
	);

	it("the AI does, once its meter is full: its next grab is the one", async () => {
		const arena = cityArena();
		arena.spawns = [
			{ x: -2, y: 0, z: 6 },
			{ x: 2, y: 0, z: 6 },
		];
		const sim = await Sim.create({ arena, seed: 4 });
		sims.push(sim);
		const ai = new FighterAI(4, "hard", sim);
		// Against someone who only blocks, it grabs.
		const wall = new TrainingDummy(4);
		wall.mode = "block";
		let hurls = 0;
		let spent = false;
		for (let t = 0; t < 60 * 60 && hurls === 0; t++) {
			const [a, b] = sim.fighters;
			// (A full meter, until it's used.)
			if (b.action.kind !== "superHurl") b.super = 1;
			sim.step([wall.think(a, b), ai.think(b, a)]);
			for (const e of sim.drainEvents()) {
				if (e.type === "superHurl" && e.who === 1) {
					hurls++;
					// (Paid for: the meter went with the swing. What the flight deals starts it filling again.)
					spent = b.super < 1;
				}
			}
			a.hp = a.def.maxHp;
		}
		expect(hurls).toBe(1);
		expect(spent).toBe(true);
	});
});

describe("hitting a wall that holds", () => {
	it("hurts, cracks the wall, and leaves them dazed: a hurl into the boundary wall", async () => {
		// A hurl goes over the thrower's hip: behind them. The wall at −x is four metres back.
		const sim = await fight(false, [-26, 0], [-24.8, 0], {});
		const v = sim.fighters[1];
		const kinds: string[] = [];
		const events: SimEvent[] = [];
		let caught = -1;
		for (let t = 0; t < 400; t++) {
			let input: InputFrame = NEUTRAL;
			if (t === 0) input = makeInput(0, 0, Button.Grab);
			if (caught >= 0 && t === caught + 14) input = makeInput(0, 0, Button.Grab);
			sim.step([input, NEUTRAL]);
			for (const e of sim.drainEvents()) {
				events.push(e);
				if (e.type === "grabbed") caught = t;
			}
			if (kinds[kinds.length - 1] !== v.action.kind) kinds.push(v.action.kind);
		}
		expect(of(events, "hit").some((e) => e.move === "wallSlam" && e.damage > 0)).toBe(true);
		const crack = of(events, "wallCrack")[0];
		expect(crack).toBeDefined();
		// On the wall's face, which looks back into the arena.
		expect(crack?.point.x).toBeLessThan(-sim.arena.halfSize + 0.3);
		expect(crack?.normal.x).toBeGreaterThan(0.9);
		const dazed = of(events, "dazed")[0];
		expect(dazed?.frames).toBeGreaterThanOrEqual(WALL_HIT.stun[0]);
		expect(dazed?.frames).toBeLessThanOrEqual(WALL_HIT.stun[1]);
		expect(kinds).toContain("stunned");
		expect(kinds.indexOf("stunned")).toBeGreaterThan(kinds.indexOf("getup"));
		expect(kinds[kinds.length - 1]).toBe("free");
	});

	it("doesn't stun twice in a row: a wall is not a trap", async () => {
		const sim = await fight(false, [-26, 0], [-24.8, 0], {});
		const [g, v] = sim.fighters;
		const dazes: number[] = [];
		for (let round = 0; round < 2; round++) {
			let caught = -1;
			for (let t = 0; t < 320; t++) {
				let input: InputFrame = NEUTRAL;
				if (t === 0) input = makeInput(0, 0, Button.Grab);
				if (caught >= 0 && t === caught + 14) input = makeInput(0, 0, Button.Grab);
				sim.step([input, NEUTRAL]);
				for (const e of sim.drainEvents()) {
					if (e.type === "grabbed") caught = t;
					if (e.type === "dazed") dazes.push(sim.tick);
				}
			}
			// Stand them up face to face again where they began, and go again.
			v.pos.x = -24.8;
			v.pos.z = 0;
			g.pos.x = -26;
			g.pos.z = 0;
			g.facing = Math.PI / 2;
			v.facing = -Math.PI / 2;
			v.hp = v.def.maxHp;
			for (let i = 0; i < 20; i++) sim.step([NEUTRAL, NEUTRAL]);
			sim.drainEvents();
		}
		expect(dazes.length).toBe(1);
		expect(v.wallRest - (dazes[0] ?? 0)).toBeGreaterThanOrEqual(WALL_HIT.rest - 1);
	});

	it("a heavy strike on the wall cracks it; a light one doesn't", async () => {
		// Their opponent has their back to the wall at −x: what goes for them goes for the wall behind them.
		const sim = await fight(false, [-28.4, 0], [-29.5, 0], {});
		const cracks = (button: number, hold: number) => {
			const events: SimEvent[] = [];
			for (let t = 0; t < 160; t++) {
				sim.step([t < hold ? makeInput(0, 0, button) : NEUTRAL, NEUTRAL]);
				events.push(...sim.drainEvents());
			}
			return of(events, "wallCrack");
		};
		// A jab: nothing.
		expect(cracks(Button.Punch, 2).length).toBe(0);
		// A kick held to full charge: the wall cracks where the foot met it, once.
		const charged = cracks(Button.Kick, 100);
		expect(charged.length).toBe(1);
		expect(charged[0]?.point.x).toBeLessThanOrEqual(-sim.arena.halfSize);
		expect(charged[0]?.normal.x).toBeGreaterThan(0.5);
		expect(charged[0]?.strength).toBeLessThan(0.8);
	});
});
