import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena, SMASH } from "../src/content/city";
import { DAMAGE, units } from "../src/content/damage";
import { type FighterDef, heroes, type Moveset } from "../src/content/fighters";
import { FLOW, SPRINT } from "../src/content/flow";
import { opponentDef, ROSTER } from "../src/content/ladder";
import {
	type ComboPath,
	comboPaths,
	hasMove,
	LIGHT_STOP,
	MOVES,
	MOVESETS,
	type MoveId,
	STARTERS,
	startersOf,
} from "../src/content/moves";
import { runBoost } from "../src/sim/combat";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { runUp } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { type Attacker, duel, play, RUNWAY } from "./support/strings";

/**
 * Off a run (Battering Ram, Comet Knee), and each hero's own strikes: the
 * way in each of them has (Talon and Osprey, Rush Elbow and Headstone, Lunge
 * and Side Kick), what follows it, and their hardest blows (Scissor Knee and
 * Twin Comet, Avalanche and Stone Brow, Nightfall and Long Shadow).
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

type Hit = Extract<SimEvent, { type: "hit" }>;

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** Player 1 (`first`) at −x, the other `gap` metres along +x, on the clear line down the middle of the test arena. */
async function apart(gap: number, first?: FighterDef, from = -26): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: from, y: 0, z: 0 },
		{ x: from + gap, y: 0, z: 0 },
	];
	const [kestrel, basalt] = heroes();
	const sim = await Sim.create({ arena, fighters: [first ?? kestrel, first?.name === "Kestrel" ? basalt : kestrel] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

/** Run player 1's inputs for so many ticks; the other stands still. */
function run(sim: Sim, ticks: number, p1: (t: number) => InputFrame, p2: (t: number) => InputFrame = () => NEUTRAL) {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), p2(t)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

/** Sprint toward +x (Dodge held, the stick pushed) for so many ticks. */
const sprintFor = (sim: Sim, ticks: number) => run(sim, ticks, () => makeInput(1, 0, Button.Dodge));

/** A string from the move list, by its inputs: this hero's (the same presses are another string for the next hero). */
function path(inputs: string, set?: Moveset): ComboPath {
	const p = comboPaths(set).find((c) => c.inputs === inputs);
	if (!p) throw new Error(`no string ${inputs} for ${set}`);
	return p;
}
const setOf = (hero: Attacker) => heroes().find((h) => h.name === hero)?.moveset;

/**
 * Player 1 plays a string at the other standing still (off a run, pressing
 * the first button `gap` metres from them), then waits a second and a half
 * for it to play out. Every tick's events, and the moves started.
 */
async function perform(attacker: Attacker, inputs: string, gap = 1.3) {
	const p = path(inputs, setOf(attacker));
	const running = p.context === "run";
	const sim = await duel(running ? gap + RUNWAY : gap, attacker);
	const ticks: SimEvent[][] = [];
	play(sim, p, 0, running ? gap : 0, (e) => ticks.push([...e]));
	for (let t = 0; t < 90; t++) {
		sim.step([NEUTRAL, NEUTRAL]);
		ticks.push(sim.drainEvents());
	}
	const flat = ticks.flat();
	return { sim, ticks, events: flat, moves: of(flat, "attack").map((e) => e.move) };
}

describe("striking off a run", () => {
	it.each([
		["Punch", Button.Punch],
		["Kick", Button.Kick],
	] as const)("%s while sprinting starts the running strike, whatever the stick", async (name, button) => {
		for (const stick of [1, 0, -1]) {
			const sim = await apart(40);
			const [me] = sim.fighters;
			sprintFor(sim, 40);
			expect(runUp(me)).toBeGreaterThan(0);
			const events = run(sim, 2, (t) => makeInput(t === 0 ? stick : 0, 0, t === 0 ? button : 0));
			expect(
				of(events, "attack").map((e) => e.move),
				`stick ${stick}`,
			).toEqual([STARTERS.run[name]]);
			expect(me.action.runUp).toBeGreaterThan(0);
		}
	});

	it("without a run, the same presses are the ordinary starters", async () => {
		for (const [name, button] of [
			["Punch", Button.Punch],
			["Kick", Button.Kick],
		] as const) {
			const sim = await apart(40);
			// Walking at them, then toward + the button.
			run(sim, 40, () => makeInput(1, 0, 0));
			const events = run(sim, 2, (t) => makeInput(1, 0, t === 0 ? button : 0));
			expect(of(events, "attack").map((e) => e.move)).toEqual([startersOf("kestrel").ground[name].toward]);
		}
		expect(startersOf("kestrel").ground.Punch.toward).toBe("talon");
	});

	it("is ordinary again once the run is lost", async () => {
		const pressAfter = async (stopped: number) => {
			const sim = await apart(40);
			sprintFor(sim, 40);
			run(sim, stopped, () => NEUTRAL);
			const events = run(sim, 2, (t) => makeInput(0, 0, t === 0 ? Button.Punch : 0));
			return of(events, "attack")[0]?.move;
		};
		// A moment after stopping, still the running strike...
		expect(await pressAfter(SPRINT.keep - 4)).toBe(STARTERS.run.Punch);
		// ...and once the run is gone, the ordinary one.
		expect(await pressAfter(SPRINT.keep)).toBe(startersOf("kestrel").ground.Punch.neutral);
	});

	it("in the air off a run, it's the air strike (carrying the run)", async () => {
		const sim = await apart(40);
		const [me] = sim.fighters;
		sprintFor(sim, 40);
		// A hop, Dodge still held: Jump tapped, then the kick once off the ground.
		let kicked = -1;
		let ran: number | undefined;
		let started: MoveId | undefined;
		for (let t = 0; t < 40 && started === undefined; t++) {
			let buttons = Button.Dodge;
			if (t === 0) buttons |= Button.Jump;
			if (kicked < 0 && !me.grounded) {
				buttons |= Button.Kick;
				kicked = t;
			}
			sim.step([makeInput(1, 0, buttons), NEUTRAL]);
			started = of(sim.drainEvents(), "attack")[0]?.move;
			if (started) ran = me.action.runUp;
		}
		expect(kicked).toBeGreaterThan(0);
		expect(started).toBe(STARTERS.air.Kick);
		expect(ran).toBeGreaterThan(0);
	});

	it("a running strike can't be charged: held, it goes as it is", async () => {
		for (const [name, button] of [
			["Punch", Button.Punch],
			["Kick", Button.Kick],
		] as const) {
			const sim = await apart(40);
			const [me] = sim.fighters;
			sprintFor(sim, 40);
			const id = STARTERS.run[name];
			const events = run(sim, MOVES[id].startup + 4, () => makeInput(0, 0, button));
			expect(of(events, "attack").map((e) => e.move)).toEqual([id]);
			expect(of(events, "chargeStart")).toHaveLength(0);
			expect(me.action.charging).toBeFalsy();
			// Past its wind-up, not held at the end of it.
			expect(me.action.frame).toBeGreaterThan(MOVES[id].startup);
		}
		// (Where a standing one, held as long, is.)
		const sim = await apart(40);
		const events = run(sim, MOVES.jab.startup + 30, () => makeInput(0, 0, Button.Punch));
		expect(of(events, "chargeStart")).toHaveLength(1);
	});

	it("Battering Ram carries the run's damage; what follows it doesn't get the run again", async () => {
		for (const [attacker, next] of [
			["Basalt", "ramsHead"],
			["Vesper", "riposte"],
		] as const) {
			const { sim, events } = await perform(attacker, "run P P", 2);
			const [me] = sim.fighters;
			const hits = of(events, "hit").filter((h) => h.attacker === 0);
			expect(
				hits.map((h) => h.move),
				attacker,
			).toEqual(["batteringRam", next]);
			const [ram, head] = hits as [Hit, Hit];
			expect(ram.runUp).toBeGreaterThan(0);
			expect(ram.damage).toBe(
				Math.round(units(MOVES.batteringRam.damage) * me.def.power * runBoost(ram.runUp ?? 0).damage),
			);
			expect(head.runUp).toBeUndefined();
			expect(head.counter).toBe(false);
			expect(head.damage).toBe(Math.round(units(MOVES[next].damage) * me.def.power));
		}
	});

	it("Battering Ram is a shove, not a launch: they reel on their feet", async () => {
		for (const attacker of ["Kestrel", "Basalt"] as const) {
			const { sim, ticks } = await perform(attacker, "run P", 2);
			const [, them] = sim.fighters;
			const at = ticks.findIndex((e) => of(e, "hit").some((h) => h.move === "batteringRam"));
			expect(at).toBeGreaterThanOrEqual(0);
			const hit = of(ticks[at] ?? [], "hit")[0] as Hit;
			expect(hit.runUp).toBeLessThan(SPRINT.floors);
			expect(hit.launch).toBe(false);
			// (Replayed: the victim's state each tick after it isn't kept, so look at the events.)
			const after = ticks.slice(at).flat();
			expect(of(after, "knockdown")).toHaveLength(0);
			expect(them.grounded).toBe(true);
			expect(MOVES.batteringRam.launch).toBeFalsy();
			expect(MOVES.batteringRam.knockdown).toBeFalsy();
		}
	});

	it("Battering Ram, at its damage, breaks a building wall it runs into", async () => {
		expect(MOVES.batteringRam.damage).toBeGreaterThanOrEqual(SMASH.strikeBreaks);
		// Sprinting at the kiosk's front wall (z = -18.5) from 9 m out, the opponent behind the kiosk.
		const arena = cityArena();
		arena.spawns = [
			{ x: 0, y: 0, z: -9.5 },
			{ x: 0, y: 0, z: -26.5 },
		];
		const sim = await Sim.create({ arena, seed: 1 });
		sims.push(sim);
		for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		const d = sim.destruction;
		if (!d) throw new Error("no buildings");
		const standing = () => {
			let n = 0;
			for (let i = 0; i < d.count; i++) if (d.state(i) === INTACT) n++;
			return n;
		};
		const walls = standing();
		const [me] = sim.fighters;
		let pressed = false;
		const events = run(sim, 120, () => {
			if (pressed) return NEUTRAL;
			if (runUp(me) > 0 && me.pos.z + 18.5 < 2.2) {
				pressed = true;
				return makeInput(0, -1, Button.Dodge | Button.Punch);
			}
			return makeInput(0, -1, Button.Dodge);
		});
		expect(of(events, "attack").map((e) => e.move)).toEqual(["batteringRam"]);
		expect(of(events, "smash").filter((e) => e.chunks > 0)).toHaveLength(1);
		expect(standing()).toBeLessThan(walls);
	});
});

describe("the close strikes", () => {
	it("Ram's Head staggers longest of anything that leaves them standing", () => {
		const standing = Object.values(MOVES).filter((m) => !m.launch && !m.knockdown && !m.air);
		expect(Math.max(...standing.map((m) => m.hitstun))).toBe(MOVES.ramsHead.hitstun);
		expect(MOVES.ramsHead.launch).toBeFalsy();
		expect(MOVES.ramsHead.knockdown).toBeFalsy();
	});

	it("Ram's Head leaves them on their feet in a long stagger, still in reach", async () => {
		for (const attacker of ["Basalt"] as const) {
			for (const inputs of ["→P P P", "run P P"]) {
				const sim = await duel(inputs.startsWith("run") ? 2 + RUNWAY : 1.3, attacker);
				const [me, them] = sim.fighters;
				let struck = -1;
				let t = 0;
				let lying = false;
				let farthest = 0;
				let stagger = 0;
				let worn = 1;
				play(sim, path(inputs, "basalt"), 0, inputs.startsWith("run") ? 2 : 0, (events) => {
					t++;
					const head = of(events, "hit").find((h) => h.move === "ramsHead");
					if (head) {
						struck = t;
						expect(head.launch).toBe(false);
						// (Hitstun shortens as a combo runs on: by the hits before this one.)
						worn = Math.max(FLOW.comboFloor, 1 - FLOW.comboDecay * (head.combo - 1));
					}
					if (struck < 0) return;
					if (them.action.kind === "hitstun") stagger = Math.max(stagger, them.action.duration);
					lying ||= them.action.kind === "launched" || them.action.kind === "knockdown" || !them.grounded;
					farthest = Math.max(farthest, Math.hypot(them.pos.x - me.pos.x, them.pos.z - me.pos.z));
				});
				const why = `${attacker} ${inputs}`;
				expect(struck, why).toBeGreaterThan(0);
				expect(lying, why).toBe(false);
				expect(stagger, why).toBe(Math.round(MOVES.ramsHead.hitstun * worn));
				// No further than any ground string is sure to land from (connect.test.ts).
				expect(farthest, why).toBeLessThanOrEqual(1.6);
			}
		}
	});

	it("Turning Elbow floors them on a hit", async () => {
		for (const attacker of ["Basalt"] as const) {
			const { ticks } = await perform(attacker, "P P K P");
			const at = ticks.findIndex((e) => of(e, "hit").some((h) => h.move === "turningElbow"));
			expect(at, attacker).toBeGreaterThanOrEqual(0);
			const hit = of(ticks[at] ?? [], "hit").find((h) => h.move === "turningElbow") as Hit;
			expect(hit.launch).toBe(true);
			expect(of(ticks.slice(at).flat(), "knockdown").filter((k) => k.who === 1)).toHaveLength(1);
		}
	});

	it("Turning Elbow on a guard leaves its fighter free to act before the one blocking", async () => {
		for (const attacker of ["Basalt"] as const) {
			const sim = await duel(1.3, attacker);
			const [me, them] = sim.fighters;
			// Already holding block well before the string (pressing it as the first blow comes in would parry it).
			run(
				sim,
				20,
				() => NEUTRAL,
				() => makeInput(0, 0, Button.Block),
			);
			let blocked = -1;
			let meFree = -1;
			let themFree = -1;
			let t = 0;
			const step = sim.step.bind(sim);
			sim.step = (inputs) => step([inputs[0], makeInput(0, 0, Button.Block)]);
			play(sim, path("P P K P", "basalt"), 0, 0, (events) => {
				t++;
				if (of(events, "block").some((b) => b.move === "turningElbow")) blocked = t;
				if (blocked < 0) return;
				if (meFree < 0 && me.action.kind !== "attack") meFree = t;
				if (themFree < 0 && them.action.kind !== "blockstun") themFree = t;
			});
			// (Play stops once the string is done; step on until the blocker is out of it.)
			for (let i = 0; i < 60 && (meFree < 0 || themFree < 0); i++) {
				sim.step([NEUTRAL, NEUTRAL]);
				t++;
				if (meFree < 0 && me.action.kind !== "attack") meFree = t;
				if (themFree < 0 && them.action.kind !== "blockstun") themFree = t;
			}
			expect(blocked, attacker).toBeGreaterThan(0);
			expect(meFree, attacker).toBeGreaterThan(0);
			expect(meFree, attacker).toBeLessThan(themFree);
		}
	});

	it("Anvil Elbow drives someone folded over a stamp down into a knockdown, not away", async () => {
		for (const attacker of ["Basalt"] as const) {
			const { sim, ticks } = await perform(attacker, "←K P");
			const [me, them] = sim.fighters;
			const at = ticks.findIndex((e) => of(e, "hit").some((h) => h.move === "anvilElbow"));
			expect(at, attacker).toBeGreaterThanOrEqual(0);
			const after = ticks.slice(at);
			const down = after.findIndex((e) => of(e, "knockdown").some((k) => k.who === 1));
			expect(down, attacker).toBeGreaterThanOrEqual(0);
			// Slammed: on the floor within a moment of it (the hit-stop and a short drop)...
			expect(down, attacker).toBeLessThanOrEqual(MOVES.anvilElbow.hitStop + 12);
			// ...and close by, not flung across the street.
			expect(Math.abs(them.pos.x - me.pos.x), attacker).toBeLessThan(2.5);
		}
	});

	it("Rising Knee launches, and Comet Knee off a run does too", async () => {
		for (const [attacker, inputs, move] of [
			["Kestrel", "←P K", "risingKnee"],
			["Kestrel", "run K", "cometKnee"],
			["Basalt", "run K", "cometKnee"],
			["Vesper", "run K", "cometKnee"],
		] as const) {
			const { events } = await perform(attacker, inputs, 2);
			const hit = of(events, "hit").find((h) => h.move === move);
			expect(hit?.launch, `${attacker} ${inputs}`).toBe(true);
		}
	});
});

describe("the ways in", () => {
	/** How far off this strike still catches someone standing still, thrown from where they stand (metres). */
	async function reaches(attacker: Attacker, id: MoveId): Promise<number> {
		const inputs = comboPaths(setOf(attacker)).find((p) => p.context === "ground" && p.moves[0] === id)?.inputs;
		if (!inputs) throw new Error(`${attacker} can't start with ${id}`);
		let far = 0;
		for (let gap = 1.2; gap < 5; gap += 0.1) {
			const sim = await duel(gap, attacker);
			const press = inputs.split(" ")[0] as string;
			const way = press.startsWith("→") ? 1 : press.startsWith("←") ? -1 : 0;
			const button = press.endsWith("P") ? Button.Punch : Button.Kick;
			const events = run(sim, 40, (t) => (t === 0 ? makeInput(way, 0, button) : NEUTRAL));
			expect(of(events, "attack")[0]?.move).toBe(id);
			if (of(events, "hit").length > 0) far = gap;
		}
		return far;
	}
	const inWith = (set: Moveset) => startersOf(set).ground;

	it("Kestrel's is the quickest, Basalt's comes on through a light blow, and Vesper's gets there from furthest off", async () => {
		const [k, b, v] = MOVESETS.map((set) => MOVES[inWith(set).Punch.toward]) as [
			(typeof MOVES)[MoveId],
			(typeof MOVES)[MoveId],
			(typeof MOVES)[MoveId],
		];
		expect([k.id, b.id, v.id]).toEqual(["talon", "rushElbow", "lunge"]);
		expect(k.startup).toBeLessThan(Math.min(b.startup, v.startup));
		expect(b.hitStop).toBeGreaterThan(LIGHT_STOP);
		expect(Math.max(k.hitStop, v.hitStop)).toBeLessThanOrEqual(LIGHT_STOP);
		// (A hero's kick that way is slower and heavier than their punch; and none of the three is another's.)
		for (const set of MOVESETS) {
			const { Punch, Kick } = inWith(set);
			expect(MOVES[Kick.toward].startup, set).toBeGreaterThanOrEqual(MOVES[Punch.toward].startup);
			expect(MOVES[Kick.toward].opens, set).toBe("risky");
		}
	});

	it("Vesper has half a metre on the others with the front kick everybody starts with, and as much on the way in", async () => {
		const kick = await Promise.all(
			(["Kestrel", "Basalt", "Vesper"] as const).map((a) => reaches(a, inWith(setOf(a) as Moveset).Kick.neutral)),
		);
		const lunge = await Promise.all(
			(["Kestrel", "Basalt", "Vesper"] as const).map((a) => reaches(a, inWith(setOf(a) as Moveset).Punch.toward)),
		);
		expect(kick[2] as number, `front kick: ${kick}`).toBeGreaterThan(
			Math.max(kick[0] as number, kick[1] as number) + 0.4,
		);
		expect(lunge[2] as number, `→P: ${lunge}`).toBeGreaterThan(Math.max(lunge[0] as number, lunge[1] as number) + 0.4);
	});

	it("Talon gets there under a jab's worth of time after it, and leaves them near enough for the flurry", async () => {
		const { events } = await perform("Kestrel", "→P P", 1.6);
		const hits = of(events, "hit").map((h) => h.move);
		expect(hits).toEqual(["talon", ...Array(MOVES.mantisFlurry.hits ?? 1).fill("mantisFlurry")]);
	});

	it("Osprey, Windhover and Headstone put them off their feet: away, up, and down", async () => {
		const leaves = async (attacker: Attacker, inputs: string, move: MoveId) => {
			const { ticks, sim } = await perform(attacker, inputs, 1.5);
			const hit = of(ticks.flat(), "hit").find((h) => h.move === move) as Hit;
			expect(hit, `${attacker} ${inputs}`).toBeDefined();
			const [me, them] = sim.fighters;
			return { hit, gone: Math.hypot(them.pos.x - me.pos.x, them.pos.z - me.pos.z), events: ticks.flat() };
		};
		const away = await leaves("Kestrel", "→K", "osprey");
		const down = await leaves("Basalt", "→K", "headstone");
		expect(away.hit.launch).toBe(true);
		expect(MOVES.windhover.knockback[1]).toBeGreaterThan(2 * MOVES.osprey.knockback[1]);
		expect(away.gone).toBeGreaterThan(down.gone + 1);
		expect(of(down.events, "knockdown").filter((k) => k.who === 1)).toHaveLength(1);
		expect(MOVES.headstone.pins).toBe(true);
	});

	it("Windhover takes him up over them and back, and Ricochet is there out of the top of it", async () => {
		const sim = await duel(1.3, "Kestrel");
		const [me] = sim.fighters;
		const from = me.pos.x;
		let high = 0;
		let back = 0;
		const events: SimEvent[] = [];
		play(sim, path("←K K", "kestrel"), 0, 0, (e) => {
			events.push(...e);
			if (me.action.move === "windhover") {
				high = Math.max(high, me.pos.y);
				back = Math.max(back, from - me.pos.x);
			}
		});
		expect(high).toBeGreaterThan(0.5);
		expect(back).toBeGreaterThan(0.2);
		expect(of(events, "attack").map((e) => e.move)).toEqual(["windhover", "ricochet"]);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["windhover", "ricochet"]);
	});

	it("Keystone and Bedrock are heavy ones, and leave them where Basalt's next reaches them", async () => {
		for (const id of ["rushElbow", "keystone", "bedrock", "headstone"] as const)
			expect(MOVES[id].hitStop, id).toBeGreaterThan(LIGHT_STOP);
		for (const [inputs, moves] of [
			["→P P K", ["rushElbow", "keystone", "headstone"]],
			["←K K", ["bedrock", "headstone"]],
		] as const) {
			const { events } = await perform("Basalt", inputs, 1.5);
			expect(
				of(events, "hit").map((h) => h.move),
				inputs,
			).toEqual(moves);
		}
	});
});

describe("each hero's own", () => {
	const own: Record<Moveset, { inputs: string; move: MoveId }[]> = {
		basalt: [
			{ inputs: "run P P K", move: "avalanche" },
			{ inputs: "→P P P K", move: "avalanche" },
			{ inputs: "K P", move: "stoneBrow" },
		],
		kestrel: [
			{ inputs: "run K K", move: "twinComet" },
			{ inputs: "run P P K K", move: "scissorKnee" },
			{ inputs: "→P P K K", move: "scissorKnee" },
			{ inputs: "←P K K", move: "scissorKnee" },
		],
		vesper: [
			{ inputs: "run P P P K", move: "nightfall" },
			{ inputs: "→P P P K", move: "nightfall" },
			{ inputs: "←P K", move: "nightfall" },
			{ inputs: "run P K", move: "longShadow" },
		],
	};

	it("have the hardest single blows there are among them, and only theirs", () => {
		for (const [set, list] of Object.entries(own)) {
			for (const { move } of list) {
				expect(MOVES[move].only).toBe(set);
				expect(MOVES[move].damage).toBe(DAMAGE.heaviest);
			}
		}
		// (And nothing as hard is everybody's.)
		const hardest = (Object.keys(MOVES) as MoveId[]).filter((id) => MOVES[id].damage === DAMAGE.heaviest);
		expect(new Set(hardest)).toEqual(new Set(Object.values(own).flatMap((l) => l.map((o) => o.move))));
		expect(heroes().map((h) => h.moveset)).toEqual(["kestrel", "basalt", "vesper"]);
		expect(hasMove("basalt", "avalanche")).toBe(true);
		expect(hasMove("kestrel", "avalanche")).toBe(false);
		for (const set of MOVESETS) expect(hasMove(set, "hook"), set).toBe(true);
	});

	it("are about a third of what there is for each of them, nine a hero, and no strike is left to nobody", () => {
		const mine = MOVESETS.map((set) => (Object.keys(MOVES) as MoveId[]).filter((id) => MOVES[id].only === set));
		for (const [i, set] of MOVESETS.entries()) {
			const all = (Object.keys(MOVES) as MoveId[]).filter((id) => hasMove(set, id));
			expect(
				(mine[i] as MoveId[]).filter((id) => hasMove(set, id)),
				set,
			).toHaveLength(9);
			expect(9 / all.length, set).toBeGreaterThan(0.25);
		}
	});

	it.each([
		["Basalt", "basalt"],
		["Kestrel", "kestrel"],
		["Vesper", "vesper"],
	] as const)("%s gets theirs", async (attacker, set) => {
		for (const { inputs, move } of own[set]) {
			const { moves } = await perform(attacker, inputs, 2);
			expect(moves, inputs).toEqual(path(inputs, set).moves);
			expect(moves.at(-1)).toBe(move);
		}
	});

	it("the hardest come on the end of a string, and from standing never on one button alone", () => {
		// (Whoever only ever presses Punch, or only Kick, never gets one of these.)
		let seen = 0;
		for (const p of comboPaths()) {
			const at = p.moves.findIndex((m) => MOVES[m].damage === DAMAGE.heaviest);
			if (at < 0) continue;
			seen++;
			expect(at, p.inputs).toBe(p.moves.length - 1);
			if (p.context === "ground") expect(/P/.test(p.inputs) && /K/.test(p.inputs), p.inputs).toBe(true);
		}
		expect(seen).toBeGreaterThan(8);
	});

	it.each([
		["Kestrel", "basalt"],
		["Kestrel", "vesper"],
		["Basalt", "kestrel"],
		["Basalt", "vesper"],
		["Vesper", "kestrel"],
		["Vesper", "basalt"],
	] as const)("%s pressing %s's gets nothing of them", async (attacker, theirs) => {
		const set = setOf(attacker) as Moveset;
		// (Every string of theirs with one of their own in it, pressed as they'd press it.)
		for (const p of comboPaths(theirs).filter((q) => q.only && (q.context === "ground" || q.context === "run"))) {
			const running = p.context === "run";
			const sim = await duel(running ? 2 + RUNWAY : 1.3, attacker);
			const moves: MoveId[] = [];
			play(sim, p, 0, running ? 2 : 0, (events) => {
				for (const e of of(events, "attack")) if (e.who === 0) moves.push(e.move);
			});
			const why = `${attacker} ${p.inputs}: ${moves}`;
			expect(moves.length, why).toBeGreaterThan(0);
			for (const m of moves) expect(hasMove(set, m), why).toBe(true);
		}
	});

	it("a named opponent has the moves of the hero they're built on", async () => {
		const base = ROSTER[0];
		if (!base) throw new Error("no opponents");
		const onBasalt = opponentDef({ ...base, body: 1 });
		const onKestrel = opponentDef({ ...base, body: 0 });
		expect(onBasalt.moveset).toBe("basalt");
		expect(onKestrel.moveset).toBe("kestrel");
		for (const o of ROSTER) expect(opponentDef(o).moveset).toBe(heroes()[o.body]?.moveset);
		// And in a fight: Stone Brow after a front kick.
		const sim = await apart(1.3, onBasalt);
		const events: SimEvent[] = [];
		play(sim, path("K P", "basalt"), 0, 0, (e) => events.push(...e));
		expect(of(events, "attack").map((e) => e.move)).toEqual(["frontKick", "stoneBrow"]);
	});
});

describe("every move", () => {
	it("says what it lands with, and none hits harder than the heaviest blow", () => {
		const parts = new Set(["fist", "foot", "elbow", "knee", "head", "shoulder"]);
		for (const id of Object.keys(MOVES) as MoveId[]) {
			expect(parts.has(MOVES[id].part), id).toBe(true);
			expect(MOVES[id].damage, id).toBeLessThanOrEqual(DAMAGE.heaviest);
		}
		// The new parts each have a strike.
		const used = new Set(Object.values(MOVES).map((m) => m.part));
		for (const p of parts) expect(used.has(p as never), p).toBe(true);
	});
});
