import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { heroes } from "../src/content/fighters";
import { DASH, FLOW, RECOVER } from "../src/content/flow";
import { SUPER } from "../src/content/grabs";
import { GATHER, OWN_POWER, STOMP, TEAR } from "../src/content/power";
import { canDash } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** The big moves start something: what a tear, a strong stomp and each hero's own power leave whoever they catch open to. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** The heroes, each against another: a light one against a heavy one, the other way round, and the third. */
const PAIRS = [
	[0, 1],
	[1, 0],
	[2, 1],
] as const;

/** Player 1 at −x and player 2 `gap` metres along +x from them, in the open. */
async function apart(gap: number, [a, b]: readonly [number, number] = [0, 1]): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -10, y: 0, z: 0 },
		{ x: -10 + gap, y: 0, z: 0 },
	];
	const all = heroes();
	const sim = await Sim.create({ arena, fighters: [all[a] ?? all[0], all[b] ?? all[1]] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

type Script = (t: number, sim: Sim) => InputFrame;
const nothing: Script = () => NEUTRAL;

/** Play until something says to stop (or so many ticks). */
function play(sim: Sim, ticks: number, p1: Script, p2: Script = nothing, until?: (sim: Sim) => boolean): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks && !until?.(sim); t++) {
		sim.step([p1(t, sim), p2(t, sim)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

/** One press on the first tick, with the stick along x. */
const press =
	(button: number, x = 0): Script =>
	(t) =>
		t === 0 ? makeInput(x, 0, button) : NEUTRAL;

/** Crouch for a jump so long, and at the top of it a stomp gathered for so long. */
function stomp(crouch: number, hold: number): Script {
	let from = -1;
	return (t, sim) => {
		const me = sim.fighters[0];
		if (t < crouch) return makeInput(0, 0, Button.Jump);
		if (from < 0 && !me.grounded && me.vel.y < 1) from = t;
		return from >= 0 && t - from < hold ? makeInput(0, 0, Button.Dodge) : NEUTRAL;
	};
}

const free = (sim: Sim) => sim.fighters[0].action.kind === "free" && sim.fighters[0].hitStop === 0;
const hitBy = (events: SimEvent[], move: string) => of(events, "hit").filter((e) => e.move === move);
/** Every way of starting a string from standing but the two that step back. */
const STARTS = [
	["P", Button.Punch, 0],
	["K", Button.Kick, 0],
	["→P", Button.Punch, 1],
	["→K", Button.Kick, 1],
] as const;

describe("a tear that runs into them", () => {
	it("ends there, and leaves them reeling on their feet: anything started after it lands, and it's one combo", async () => {
		for (const pair of PAIRS)
			for (const gap of [2.6, 5])
				for (const [name, button, x] of STARTS) {
					const sim = await apart(gap, pair);
					const [me, them] = sim.fighters;
					const tore = play(sim, 60, press(Button.Tear, 1), nothing, () => them.action.kind === "hitstun");
					expect(hitBy(tore, "tear")).toHaveLength(1);
					expect(them.action.thrownOff).toBe(true);
					expect(them.grounded).toBe(true);
					// (On this side of them still, not out behind them.)
					expect(me.pos.x).toBeLessThan(them.pos.x);
					play(sim, 60, nothing, nothing, free);
					const then = play(sim, 40, press(button, x));
					const first = of(then, "hit")[0];
					expect(first?.combo, `${me.def.name}: tear from ${gap} m, then ${name}`).toBe(2);
				}
	});

	it("someone who has been knocked about for a while already reels for less long", async () => {
		const reeled: number[] = [];
		for (const worn of [0, 6]) {
			const sim = await apart(4);
			const them = sim.fighters[1];
			const tear = press(Button.Tear, 1);
			const wearing: Script = (t, at) => {
				if (them.action.kind === "free") them.worn = worn;
				return tear(t, at);
			};
			play(sim, 60, wearing, nothing, () => them.action.kind === "hitstun");
			reeled.push(them.action.duration);
		}
		expect(reeled[0]).toBe(TEAR.reels);
		expect(reeled[1]).toBeLessThan(TEAR.reels);
		expect(reeled[1]).toBeGreaterThanOrEqual(Math.floor(TEAR.reels * FLOW.comboFloor));
	});

	it("up in the air, it knocks them up", async () => {
		const sim = await apart(4);
		const [me, them] = sim.fighters;
		for (const f of [me, them]) {
			f.pos.y = 2;
			f.vel.y = 4;
			f.grounded = false;
		}
		const events = play(sim, 40, press(Button.Tear, 1), nothing, () => them.action.kind === "launched");
		expect(hitBy(events, "tear")).toHaveLength(1);
		expect(them.action.popped).toBe(true);
		expect(them.vel.y).toBeGreaterThan(5);
	});
});

describe("a stomp", () => {
	it("a strong one brings the ground up under them: straight up, to be met on the way down", async () => {
		for (const pair of PAIRS) {
			const sim = await apart(1.8, pair);
			const [me, them] = sim.fighters;
			const at = them.pos.x;
			const events = play(sim, 200, stomp(40, 40), nothing, () => them.action.kind === "launched");
			expect(of(events, "stompImpact")[0]?.power).toBeGreaterThan(STOMP.pop.from);
			expect(them.action.popped).toBe(true);
			play(sim, 60, nothing, nothing, free);
			// (Out of the crater well before they're down again.)
			expect(them.pos.y).toBeGreaterThan(1);
			const then = play(sim, 50, press(Button.Punch, 1));
			expect(of(then, "hit")[0]?.combo, `${me.def.name}, a rush under them`).toBe(2);
			expect(Math.abs(them.pos.x - at)).toBeLessThan(6);
		}
	});

	it("a weak one flings them out along the ground, as ever, and leaves whoever did it in the crater", async () => {
		const sim = await apart(1.8);
		const them = sim.fighters[1];
		const events = play(sim, 120, stomp(12, 1), nothing, () => them.action.kind === "launched");
		expect(of(events, "stompImpact")[0]?.power).toBeLessThan(STOMP.pop.from);
		expect(them.action.popped).toBeUndefined();
		expect(Math.hypot(them.vel.x, them.vel.z)).toBeGreaterThan(STOMP.pop.out * 1.5);
		expect(sim.fighters[0].action.duration).toBeGreaterThanOrEqual(STOMP.recovery[0]);
	});
});

describe("a scarf round them", () => {
	it("leaves them reeling in front of her: anything started after it lands, and it's one combo", async () => {
		for (const [them, gap, held] of [
			[0, 2.6, 1],
			[1, 5, 1],
			[0, 7.4, GATHER.startup + GATHER.max],
		] as const)
			for (const [name, button, x] of STARTS) {
				const sim = await apart(gap, [2, them]);
				const [me, victim] = sim.fighters;
				expect(OWN_POWER[me.def.moveset]).toBe("lash");
				const hold: Script = (t) => (t < held ? makeInput(0, 0, Button.Clap) : NEUTRAL);
				const caught = play(sim, held + 90, hold, nothing, () => !!victim.action.thrownOff);
				expect(hitBy(caught, "lash")).toHaveLength(1);
				expect(victim.grounded).toBe(true);
				play(sim, 60, nothing, nothing, free);
				// (With as long as it takes to see it, and press something.)
				play(sim, 10, nothing);
				const then = play(sim, 40, press(button, x));
				expect(of(then, "hit")[0]?.combo, `${victim.def.name} from ${gap} m, then ${name}`).toBe(2);
			}
	});
});

/** The two whose own puts them up in the air. */
const UP = PAIRS.filter(([a]) => OWN_POWER[heroes()[a]?.moveset ?? "kestrel"] !== "lash");

describe("a hero's own power", () => {
	/** Held so long, then a dash in with something pressed on the way, as soon as there's the chance. */
	const thenDash = (held: number, button: number): Script => {
		let from = -1;
		return (t, sim) => {
			if (t < held) return makeInput(0, 0, Button.Clap);
			const them = sim.fighters[1];
			if (from < 0 && them.action.popped && free(sim)) from = t;
			if (from < 0) return NEUTRAL;
			if (t - from < 3) return makeInput(1, 0, Button.Dodge);
			return t - from < 8 ? makeInput(1, 0, 0) : makeInput(0, 0, t % 6 === 2 ? button : 0);
		};
	};

	it("sends them up where a dash in can meet them", async () => {
		expect(UP).toHaveLength(2);
		for (const pair of UP) {
			const sim = await apart(5, pair);
			const { name, moveset } = sim.fighters[0].def;
			const events = play(sim, 160, thenDash(1, Button.Punch));
			expect(hitBy(events, OWN_POWER[moveset]), name).toHaveLength(1);
			expect(of(events, "dash"), name).toHaveLength(1);
			expect(of(events, "hit")[1]?.combo, `${name}: a tap, a dash and a punch`).toBe(2);
		}
	});

	it("from the air, too: he's down and in at them on a dash before they've come down", async () => {
		const kestrel = heroes().findIndex((h) => OWN_POWER[h.moveset] === "clap");
		for (const foe of [1, 2]) {
			for (const gap of [2.5, 4, 6]) {
				const sim = await apart(gap, [kestrel, foe]);
				const [me, them] = sim.fighters;
				let pressed = false;
				// (A tap, at the top of a jump; and then as after one from the ground.)
				const after = thenDash(0, Button.Punch);
				const events = play(sim, 200, (t) => {
					if (t < 28) return makeInput(0, 0, Button.Jump);
					if (pressed) return me.grounded || me.action.kind === "attack" ? after(t, sim) : NEUTRAL;
					pressed = !me.grounded && me.vel.y < 1.5;
					return makeInput(0, 0, pressed ? Button.Clap : 0);
				});
				const what = `${them.def.name} from ${gap} m`;
				expect(of(events, "clap")[0]?.down, what).toBeGreaterThan(0);
				expect(hitBy(events, "clap"), what).toHaveLength(1);
				expect(of(events, "hit")[1]?.combo, `${what}: a tap, a dash and a punch`).toBe(2);
			}
		}
	});

	it("held to the full, too, and whoever let it go is soon free to go after them", async () => {
		for (const pair of UP) {
			const sim = await apart(6, pair);
			const [me, them] = sim.fighters;
			const hold: Script = () => makeInput(0, 0, Button.Clap);
			play(sim, GATHER.startup + GATHER.max + 60, hold, nothing, () => !!them.action.popped);
			play(sim, 60, nothing, nothing, free);
			expect(me.action.kind).toBe("free");
			// (Still on their way up.)
			expect(them.grounded, me.def.name).toBe(false);
			expect(them.vel.y, me.def.name).toBeGreaterThan(4);
		}
	});
});

describe("knocked up by one of those", () => {
	/** Someone knocked up by a stomp a moment ago, and what they press. */
	async function up(p2: Script): Promise<{ sim: Sim; events: SimEvent[] }> {
		const sim = await apart(1.8);
		const them = sim.fighters[1];
		play(sim, 200, stomp(40, 40), nothing, () => them.action.kind === "launched");
		them.super = 0;
		return { sim, events: play(sim, 70, nothing, p2) };
	}
	const mash: Script = (t) => makeInput(0, 0, t % 2 === 0 ? Button.Dodge : 0);

	it("there's no turning it over in the air, only rolling out of the landing", async () => {
		const { events } = await up(mash);
		expect(of(events, "recover").map((e) => e.how)).toEqual(["roll"]);
	});

	it("till something hits them again: then it's a flight like any other", async () => {
		const sim = await apart(1.8);
		const [me, them] = sim.fighters;
		play(sim, 200, stomp(40, 40), nothing, () => them.action.kind === "launched");
		play(sim, 60, nothing, nothing, free);
		const then = play(sim, 40, press(Button.Punch, 1), nothing, () => them.comboHits >= 2);
		expect(of(then, "hit")).toHaveLength(1);
		expect(them.action.popped).toBeUndefined();
		expect(me.action.kind).toBe("attack");
		// (Left alone after that one, they turn it over, if they're off the ground long enough.)
		them.pos.y = Math.max(them.pos.y, 2);
		const out = play(sim, RECOVER.after + 30, nothing, mash);
		expect(of(out, "recover")[0]?.how).toBe("flip");
	});

	it("and a part of the super meter breaks them out of it, as out of anything", async () => {
		const sim = await apart(1.8);
		const them = sim.fighters[1];
		play(sim, 200, stomp(40, 40), nothing, () => them.action.kind === "launched");
		them.super = SUPER.costs.burst / SUPER.parts + 0.01;
		const events = play(sim, 30, nothing, (t) => makeInput(0, 0, t > 2 ? Button.Block | Button.Grab : 0));
		expect(of(events, "burst")).toHaveLength(1);
	});

	it("a dash goes after them up there, though not after someone who only jumped as high", async () => {
		for (const popped of [true, false]) {
			const sim = await apart(6);
			const [me, them] = sim.fighters;
			setAction(them, popped ? "launched" : "free");
			if (popped) them.action.popped = true;
			them.pos.y = 2.4;
			them.vel.y = 8;
			them.grounded = false;
			expect(canDash(me, them.pos, undefined)).toBe(false);
			expect(canDash(me, them.pos, undefined, DASH.up)).toBe(true);
			const events = play(sim, 12, (t) => makeInput(1, 0, t < 3 ? Button.Dodge : 0));
			expect(of(events, "dash")).toHaveLength(popped ? 1 : 0);
		}
	});
});
