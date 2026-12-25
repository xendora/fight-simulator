import { afterEach, describe, expect, it } from "vitest";
import { spar } from "../spar/sparring";
import { testArena } from "../src/content/arena";
import { type FighterDef, heroes, type Moveset } from "../src/content/fighters";
import { AIR_JUMP, ARMOUR } from "../src/content/flow";
import { comboPaths, followsOf, LIGHT_STOP, MOVES, MOVESETS, type MoveId, startersOf } from "../src/content/moves";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { Hands, stringsFor } from "../src/sim/ai/hands";
import { MAX_AIR_MOVES } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";
import { DrawnPair } from "./support/drawn";
import { WHOLE_ROUNDS } from "./support/limits";

/**
 * Each hero fights their own way: strikes nobody else has, on the buttons everybody has (see `startersOf` and
 * `followsOf`), and a rule of their own. Kestrel jumps again off the ground, Basalt comes on through a light blow with a
 * heavy one of his, and Vesper reaches further than anyone. (How each finishes a grab is in clinch.test.ts.)
 */

const [KESTREL, BASALT, VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Two of them `gap` metres apart on open ground, the first at −x facing the other. */
async function meet(first: FighterDef, second: FighterDef, gap: number): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena, fighters: [first, second] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

type Script = (t: number) => InputFrame;
const idle: Script = () => NEUTRAL;
const press = (button: number, at = 0, x = 0, z = 0): Script => {
	return (t) => (t === at ? makeInput(x, z, button) : NEUTRAL);
};

function run(sim: Sim, ticks: number, p1: Script, p2: Script = idle, each?: (t: number) => void): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), p2(t)]);
		events.push(...sim.drainEvents());
		each?.(t);
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

describe("a hero's own strikes", () => {
	it("are on the same buttons as anyone's: something of their own comes out of at least two of the six", () => {
		for (const set of MOVESETS) {
			const { ground } = startersOf(set);
			const all = [...Object.values(ground.Punch), ...Object.values(ground.Kick)] as MoveId[];
			const others = MOVESETS.filter((s) => s !== set).map((s) => {
				const g = startersOf(s).ground;
				return new Set([...Object.values(g.Punch), ...Object.values(g.Kick)] as MoveId[]);
			});
			expect(all, set).toHaveLength(6);
			expect(all.filter((m) => others.every((o) => !o.has(m))).length, set).toBeGreaterThanOrEqual(2);
		}
	});

	it("are about a third of all they have, and nobody else's string goes through one", () => {
		for (const set of MOVESETS) {
			const paths = comboPaths(set);
			const has = new Set(paths.flatMap((p) => p.moves));
			const own = [...has].filter((m) => MOVES[m].only === set);
			expect(own.length / has.size, set).toBeGreaterThan(0.25);
			for (const m of has) expect(MOVES[m].only ?? set, `${set}: ${m}`).toBe(set);
		}
	});

	it("follow on from the ones they share: what a button leads to is that hero's, one blow a button", () => {
		let differ = 0;
		for (const id of Object.keys(MOVES) as MoveId[]) {
			const each = MOVESETS.map((set) => followsOf(set, id));
			for (const follows of each) {
				const buttons = follows.map((c) => c.button);
				expect(new Set(buttons).size, id).toBe(buttons.length);
			}
			if (new Set(each.map((f) => f.map((c) => `${c.button} ${c.to}`).join())).size > 1) differ++;
		}
		expect(differ).toBeGreaterThan(5);
	});
});

describe("Kestrel's second jump", () => {
	const hop: Script = (t) => (t === 0 || t === 13 ? makeInput(0, 0, Button.Jump) : NEUTRAL);

	it("is a jump again off nothing: as high again from there, once until they've landed", async () => {
		const top = async (script: Script, who = KESTREL) => {
			const sim = await meet(who, BASALT, 6);
			let high = 0;
			const events = run(sim, 90, script, idle, () => {
				high = Math.max(high, sim.fighters[0].pos.y);
			});
			expect(sim.fighters[0].grounded).toBe(true);
			return { high, hops: of(events, "airJump").length };
		};
		const once = await top(press(Button.Jump));
		const twice = await top(hop);
		expect(once.hops).toBe(0);
		expect(twice.hops).toBe(1);
		expect(twice.high).toBeGreaterThan(once.high + 1.5);
		// (Asked for over and over: still only the one.)
		const thrice = await top((t) =>
			t === 0 || t === 13 || t === 24 || t === 32 ? makeInput(0, 0, Button.Jump) : NEUTRAL,
		);
		expect(thrice.hops).toBe(AIR_JUMP.most);
		// Nobody else has one.
		for (const who of [BASALT, VESPER]) expect((await top(hop, who)).hops, who.name).toBe(0);
	});

	it("goes off the way the stick points, whichever way they were going, and straight up with none", async () => {
		for (const [x, z] of [
			[1, 0],
			[-1, 0],
			[0, 1],
			[0, 0],
		] as const) {
			const sim = await meet(KESTREL, BASALT, 8);
			// Off the ground going toward the other one; and then this way.
			run(sim, 20, (t) => makeInput(1, 0, t === 0 ? Button.Jump : 0));
			const [me] = sim.fighters;
			const events = run(sim, 1, () => makeInput(x, z, Button.Jump));
			expect(of(events, "airJump")).toHaveLength(1);
			const pace = me.def.runSpeed * AIR_JUMP.speed;
			expect(me.vel.x).toBeCloseTo(x * pace, 0);
			expect(me.vel.z).toBeCloseTo(z * pace, 0);
			expect(me.vel.y).toBeGreaterThan(8);
		}
	});

	it("gives an air move back, and there's another after they've been on the ground", async () => {
		const sim = await meet(KESTREL, BASALT, 8);
		const [me] = sim.fighters;
		run(sim, 12, press(Button.Jump));
		me.airMoves = MAX_AIR_MOVES;
		const again = run(sim, 1, press(Button.Jump));
		expect(of(again, "airJump")).toHaveLength(1);
		expect(me.airMoves).toBe(MAX_AIR_MOVES - 1);
		run(sim, 90, idle);
		expect(me.grounded).toBe(true);
		expect(me.airJumps).toBe(0);
		expect(of(run(sim, 60, hop), "airJump")).toHaveLength(1);
	});

	it("takes them over someone's head, to come down behind them with a strike", async () => {
		for (const gap of [1.6, 2.8, 4]) {
			for (const path of stringsFor("kestrel").air.filter((p) => p.moves.length === 2)) {
				const sim = await meet(KESTREL, BASALT, gap);
				const [me, them] = sim.fighters;
				const hands = new Hands(new Rng(3));
				hands.takeOff({ path, crouch: 12, over: true });
				const events = run(sim, 110, () => hands.play(me, them) ?? NEUTRAL);
				const what = `${path.inputs} from ${gap} m`;
				expect(of(events, "airJump"), what).toHaveLength(1);
				// (All of it lands, and by the time it does they're on the other side.)
				expect(
					of(events, "hit").map((e) => e.move),
					what,
				).toEqual(path.moves);
				expect(me.pos.x, what).toBeGreaterThan(them.pos.x - (path.moves[1] === "flyingKick" ? 6 : 0));
			}
		}
	});

	it("is right over in the air, once, and they come out of it the right way up", async () => {
		const arena = testArena();
		arena.spawns = [
			{ x: -3, y: 0, z: 0 },
			{ x: 3, y: 0, z: 0 },
		];
		const sim = await Sim.create({ arena, fighters: [KESTREL, BASALT] });
		sims.push(sim);
		const drawn = new DrawnPair(sim, arena);
		const settle = () => {
			sim.step([NEUTRAL, NEUTRAL]);
			drawn.pose();
		};
		for (let i = 0; i < 20; i++) settle();
		sim.drainEvents();
		let upside = 0;
		let turns = 0;
		let was = true;
		let worst = 0;
		const [body] = drawn.bodies;
		let head = { ...body.head };
		let last = { ...sim.fighters[0].pos };
		run(sim, 80, hop, idle, () => {
			drawn.pose();
			const up = body.head.y > body.pelvis.y;
			if (!up) upside++;
			if (up && !was) turns++;
			was = up;
			// (How far the head has gone in a tick, against the body it's on.)
			const { pos } = sim.fighters[0];
			const by = Math.hypot(
				body.head.x - head.x - (pos.x - last.x),
				body.head.y - head.y - (pos.y - last.y),
				body.head.z - head.z - (pos.z - last.z),
			);
			worst = Math.max(worst, by);
			head = { ...body.head };
			last = { ...pos };
			expect(drawn.deep[0]).toBeLessThan(0.005);
		});
		expect(turns).toBe(1);
		expect(upside).toBeGreaterThan(5);
		expect(upside).toBeLessThan(16);
		expect(worst).toBeLessThan(0.33);
		expect(was).toBe(true);
	});

	it(
		"the AI goes up again with it: over what's coming, or after them; and nobody else's AI tries",
		async () => {
			const up = new Map<Moveset, number>();
			for (let seed = 1; seed <= 6; seed++) {
				for (const pair of [
					[KESTREL, BASALT],
					[KESTREL, VESPER],
				] as const) {
					await spar({
						seed,
						levels: ["normal", "normal"],
						maxTicks: 40 * 60,
						fighters: [...pair],
						watch: (sim, events) => {
							for (const e of events) {
								if (e.type !== "airJump") continue;
								const { moveset } = sim.fighters[e.who].def;
								up.set(moveset, (up.get(moveset) ?? 0) + 1);
							}
						},
					});
				}
			}
			expect(up.get("kestrel") ?? 0).toBeGreaterThan(5);
			expect(up.size).toBe(1);
		},
		WHOLE_ROUNDS,
	);
});

describe("Basalt coming on through a light blow", () => {
	/** `me` starts a heavy strike, and is hit by a jab part way through its wind-up. */
	async function through(who: FighterDef, blow: { from: number; x: number }, jabAt: number) {
		const sim = await meet(who, KESTREL, 1.3);
		const [me, them] = sim.fighters;
		const events = run(sim, 60, press(blow.from, 0, blow.x), press(Button.Punch, jabAt));
		return { sim, me, them, events };
	}
	/** His heavy kick at someone in front of him. */
	const HEAVY = { from: Button.Kick, x: 1 };

	it("the blow hurts, but it doesn't stop him: his own still lands", async () => {
		const { events } = await through(BASALT, HEAVY, 1);
		const [jab, his] = of(events, "hit");
		expect(jab?.victim).toBe(0);
		expect(jab?.damage).toBeGreaterThan(0);
		expect(jab?.launch).toBe(false);
		expect(his?.attacker).toBe(0);
		expect(MOVES[his?.move as MoveId].hitStop).toBeGreaterThan(LIGHT_STOP);
		const said = of(events, "armour");
		expect(said).toHaveLength(1);
		expect(said[0]).toMatchObject({ who: 0, attacker: 1, move: his?.move });
		// (And it isn't called a counter-hit, since it stopped nothing.)
		expect(jab?.counter).toBe(false);
	});

	it("anyone else is stopped by it", async () => {
		for (const who of [KESTREL, VESPER]) {
			const { events } = await through(who, HEAVY, 1);
			expect(of(events, "armour"), who.name).toHaveLength(0);
			const [first] = of(events, "hit");
			expect(first?.victim, who.name).toBe(0);
			expect(first?.counter, who.name).toBe(true);
		}
	});

	it("is one blow's worth, a strike: the second stops him", async () => {
		const sim = await meet(BASALT, KESTREL, 1.3);
		const [me, them] = sim.fighters;
		sim.step([makeInput(1, 0, Button.Kick), NEUTRAL]);
		const { move } = me.action;
		// (Two jabs in the time of one wind-up: nobody's hands are that quick, so it's set by hand.)
		let struck = 0;
		const events = run(sim, 40, idle, idle, () => {
			if (struck < 2 && them.action.kind === "free" && me.action.move === move) {
				setAction(them, "attack", 40);
				them.action.move = "jab";
				them.action.frame = MOVES.jab.startup - 1;
				struck++;
			}
			if (struck === 1 && them.action.landed && them.hitStop === 0) setAction(them, "free");
		});
		const hits = of(events, "hit").filter((e) => e.victim === 0);
		expect(hits.length).toBeGreaterThanOrEqual(2);
		expect(of(events, "armour")).toHaveLength(1);
		expect(of(events, "hit").filter((e) => e.attacker === 0)).toHaveLength(0);
	});

	it("isn't against a heavy blow, nor while he only holds his own back", async () => {
		// A heavy one lands first (down on a leg, so his own doesn't meet it): it stops him as it stops anybody.
		const sim = await meet(BASALT, BASALT, 1.2);
		const events = run(sim, 60, press(Button.Kick, 6, 1), press(Button.Kick, 0, 1));
		expect(of(events, "armour")).toHaveLength(0);
		expect(of(events, "hit")[0]).toMatchObject({ victim: 0, move: "bedrock" });
		// Held back, he's as open as anyone is: that's the price of it.
		const held = await meet(BASALT, KESTREL, 1.3);
		const hold: Script = () => makeInput(1, 0, Button.Kick);
		const caught = run(held, 60, hold, press(Button.Punch, 24));
		expect(of(caught, "armour")).toHaveLength(0);
		expect(of(caught, "hit")[0]?.victim).toBe(0);
		expect(held.fighters[0].action.charging).not.toBe(true);
	});

	it("isn't out of being grabbed, and a light strike of his has none of it", async () => {
		const sim = await meet(BASALT, KESTREL, 1.2);
		const events = run(sim, 40, press(Button.Kick, 6, 1), press(Button.Grab));
		expect(of(events, "grabbed")).toHaveLength(1);
		const light = await through(BASALT, { from: Button.Punch, x: 0 }, 0);
		expect(MOVES[startersOf("basalt").ground.Punch.neutral].hitStop).toBeLessThanOrEqual(LIGHT_STOP);
		expect(of(light.events, "armour")).toHaveLength(0);
	});

	it("holds the two of them on it only a moment", async () => {
		const sim = await meet(BASALT, KESTREL, 1.3);
		const [me, them] = sim.fighters;
		let most = 0;
		run(sim, 20, press(Button.Kick, 0, 1), press(Button.Punch, 1), () => {
			if (me.action.shrugged && !me.action.landed) most = Math.max(most, me.hitStop, them.hitStop);
		});
		expect(most).toBe(ARMOUR.stop);
		expect(ARMOUR.stop).toBeLessThan(8);
	});

	it(
		"the AI makes use of it: he starts a heavy one into theirs, and comes through a jab in most fights",
		async () => {
			// (He does in two fights in five: over only a dozen or two of them, it was luck whether it came to a third.)
			const FIGHTS = 40;
			let fights = 0;
			let shrugged = 0;
			for (let seed = 1; seed <= FIGHTS; seed++) {
				let here = 0;
				await spar({
					seed,
					levels: ["normal", "normal"],
					maxTicks: 40 * 60,
					fighters: [BASALT, seed % 2 ? KESTREL : VESPER],
					watch: (sim, events) => {
						for (const e of events) if (e.type === "armour" && sim.fighters[e.who].def.moveset === "basalt") here++;
					},
				});
				shrugged += here;
				if (here > 0) fights++;
			}
			expect(fights).toBeGreaterThanOrEqual(FIGHTS / 3);
			expect(shrugged).toBeGreaterThan(FIGHTS * 0.45);
		},
		WHOLE_ROUNDS,
	);
});

describe("Vesper's reach", () => {
	/** The furthest off (metres between their middles) this lands on someone standing there, pressed from a standstill. */
	async function reaches(who: FighterDef, button: number, x: number): Promise<number> {
		let far = 0;
		for (let gap = 1.2; gap < 6; gap += 0.1) {
			const sim = await meet(who, who === BASALT ? KESTREL : BASALT, gap);
			const events = run(sim, 34, press(button, 0, x));
			if (of(events, "hit").length === 0) break;
			far = gap;
			sims.pop()?.dispose();
		}
		return far;
	}

	it("gets there from half a metre further off than anyone's, on Punch toward them and on Kick", async () => {
		for (const [button, x] of [
			[Button.Punch, 1],
			[Button.Kick, 0],
		] as const) {
			const hers = await reaches(VESPER, button, x);
			for (const who of [KESTREL, BASALT]) {
				expect(hers, `${who.name}, button ${button}`).toBeGreaterThan((await reaches(who, button, x)) + 0.4);
			}
		}
	});

	it("costs her time up close: what reaches furthest is slower to land than anyone's", () => {
		const slow = (set: Moveset, button: "Punch" | "Kick", way: "neutral" | "toward") =>
			MOVES[startersOf(set).ground[button][way]].startup;
		for (const set of ["kestrel", "basalt"] as const) {
			expect(slow("vesper", "Punch", "toward")).toBeGreaterThan(slow(set, "Punch", "toward"));
			expect(slow("vesper", "Kick", "neutral")).toBeGreaterThan(slow(set, "Kick", "neutral"));
		}
	});
});

describe("what the AI fancies goes by whose body it's in", () => {
	/** How often each kind of strike is started, of all of them, by each of the two. */
	async function mixOf(pair: readonly [FighterDef, FighterDef]): Promise<Map<string, number>[]> {
		const mixes = [new Map<string, number>(), new Map<string, number>()];
		for (let seed = 1; seed <= 6; seed++) {
			await spar({
				seed,
				levels: ["normal", "normal"],
				maxTicks: 40 * 60,
				fighters: [...pair],
				watch: (_sim, events) => {
					for (const e of events) {
						if (e.type !== "attack") continue;
						const mix = mixes[e.who] as Map<string, number>;
						mix.set(e.move, (mix.get(e.move) ?? 0) + 1);
					}
				},
			});
		}
		return mixes;
	}
	/** How alike two mixes are, 0 to 1 (1: the same share of everything). */
	function alike(a: Map<string, number>, b: Map<string, number>): number {
		let dot = 0;
		let na = 0;
		let nb = 0;
		for (const k of new Set([...a.keys(), ...b.keys()])) {
			const x = a.get(k) ?? 0;
			const y = b.get(k) ?? 0;
			dot += x * y;
			na += x * x;
			nb += y * y;
		}
		return dot / Math.sqrt(na * nb);
	}

	it(
		"no two heroes are played alike",
		async () => {
			for (const pair of [
				[KESTREL, BASALT],
				[BASALT, VESPER],
				[VESPER, KESTREL],
			] as const) {
				const [a, b] = await mixOf(pair);
				// (It was 0.98 and 0.99, when all but two or three of their strikes were the same ones.)
				expect(
					alike(a as Map<string, number>, b as Map<string, number>),
					pair.map((f) => f.name).join(" "),
				).toBeLessThan(0.8);
			}
		},
		WHOLE_ROUNDS,
	);
});

describe("someone up in the air as a strike comes at them", () => {
	it("Kestrel's AI goes up over it, if it hasn't struck first", async () => {
		const over = async (who: FighterDef) => {
			let up = 0;
			let waited = 0;
			for (let seed = 1; seed <= 24; seed++) {
				const sim = await meet(who, BASALT, 2.2);
				const [me, them] = sim.fighters as [FighterState, FighterState];
				const ai = new FighterAI(seed, "hard");
				me.pos.y = 1.4;
				me.prevPos.y = 1.4;
				me.vel = { x: 1.5, y: 1, z: 0 };
				me.grounded = false;
				me.coyote = 0;
				let went = false;
				let struck = false;
				for (let t = 0; t < MOVES.headstone.startup && !went && !struck; t++) {
					sim.step([ai.think(me, them), t === 0 ? makeInput(-1, 0, Button.Kick) : NEUTRAL]);
					went = sim.drainEvents().some((e) => e.type === "airJump");
					struck = me.action.kind !== "free";
				}
				if (went) up++;
				if (!struck) waited++;
			}
			return { up, waited };
		};
		const his = await over(KESTREL);
		expect(his.waited).toBeGreaterThan(3);
		expect(his.up / his.waited).toBeGreaterThan(0.6);
		expect((await over(VESPER)).up).toBe(0);
	});
});
