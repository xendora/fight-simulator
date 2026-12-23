import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { heroes } from "../src/content/fighters";
import { DASH } from "../src/content/flow";
import { MOVES, STARTERS, startersOf } from "../src/content/moves";
import { plainArena } from "../src/content/plain";
import { dashSpeed, isInvulnerable, KNOCKDOWN, outOfTheWay } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { type ActionKind, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** Dashing in: Dodge tapped with the stick at an opponent out of reach (see DASH). */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Player 1 at −x and player 2 `gap` metres along +x from them, on the clear line down the middle of the test arena. */
async function apart(gap: number, o: { from?: number; z?: number; swap?: boolean } = {}): Promise<Sim> {
	const { from = -26, z = 0, swap = false } = o;
	const arena = testArena();
	arena.spawns = [
		{ x: from, y: 0, z },
		{ x: from + gap, y: 0, z },
	];
	const [a, b] = heroes();
	const sim = await Sim.create({ arena, fighters: swap ? [b, a] : [a, b] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

type Script = (t: number, sim: Sim) => InputFrame;
const nothing: Script = () => NEUTRAL;

/** Play so many ticks; what player 1 did (each action once, with the tick it began) and how fast they went at most. */
function play(sim: Sim, ticks: number, p0: Script, p1: Script = nothing) {
	const events: SimEvent[] = [];
	const did: [ActionKind, number][] = [];
	let top = 0;
	for (let t = 0; t < ticks; t++) {
		sim.step([p0(t, sim), p1(t, sim)]);
		events.push(...sim.drainEvents());
		const me = sim.fighters[0];
		if (did.at(-1)?.[0] !== me.action.kind) did.push([me.action.kind, t]);
		if (me.action.kind !== "launched") top = Math.max(top, Math.hypot(me.vel.x, me.vel.z));
	}
	return { events, did, kinds: did.map(([k]) => k), top };
}

/** Dodge tapped (held `hold` ticks) with the stick this way, and something pressed at `at` with the stick that way. */
const tap =
	(press = 0, o: { hold?: number; at?: number; stick?: number; x?: number; z?: number } = {}): Script =>
	(t) => {
		const { hold = 4, at = 7, stick = 0, x = 1, z = 0 } = o;
		if (t < hold) return makeInput(x, z, Button.Dodge);
		if (press && (t === at || t === at + 1)) return makeInput(stick, 0, press);
		return t === hold ? makeInput(x, z, 0) : NEUTRAL;
	};
const gapOf = (sim: Sim) =>
	Math.hypot(...(["x", "z"] as const).map((k) => sim.fighters[1].pos[k] - sim.fighters[0].pos[k]));

describe("dashing in", () => {
	it("goes the whole way on open ground, from anywhere on it and whichever way", async () => {
		// (Each of these once hopped up off flat ground on the way, and that ended it.)
		for (const [x, z, way, gap] of [
			[9.9, 15.7, 266, 8],
			[-14, 13.8, 314, 12.6],
			[-16.4, -8.7, 136, 9.5],
			[1.7, 16.6, 252, 6],
			[14.6, -1, 194, 12.6],
			[7.1, -4.8, 290, 11.2],
		] as const) {
			const arena = plainArena();
			const [dx, dz] = [Math.sin((way * Math.PI) / 180), Math.cos((way * Math.PI) / 180)];
			arena.spawns = [
				{ x, y: 0, z },
				{ x: x + dx * gap, y: 0, z: z + dz * gap },
			];
			const sim = await Sim.create({ arena });
			sims.push(sim);
			for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
			const [me] = sim.fighters;
			const stood = me.pos.y;
			let most = 0;
			play(sim, 45, (t, s) => {
				most = Math.max(most, Math.abs(me.pos.y - stood));
				return tap(0, { x: dx, z: dz })(t, s);
			});
			expect(gapOf(sim), `${way}° from ${x}, ${z}`).toBeLessThan(1.6);
			expect(most, `${way}° from ${x}, ${z}`).toBeLessThan(0.002);
		}
	});

	it("tapped at someone out of reach: all the way to arm's length, far faster than a sprint", async () => {
		for (const swap of [false, true]) {
			const sim = await apart(10, { swap });
			const [me] = sim.fighters;
			const r = play(sim, 45, tap());
			expect(r.kinds.slice(0, 3)).toEqual(["dodge", "dash", "free"]);
			expect(r.top).toBeCloseTo(dashSpeed(me), 0);
			expect(dashSpeed(me)).toBeGreaterThan(20);
			// There in under half a second, and no nearer than arm's length.
			const there = r.did[2]?.[1] ?? 99;
			expect(there).toBeLessThan(32);
			expect(gapOf(sim)).toBeLessThan(DASH.stop + 0.15);
			expect(gapOf(sim)).toBeGreaterThan(DASH.stop - 0.25);
			expect(of(r.events, "dash")[0]?.far).toBeGreaterThan(8);
		}
	});

	it("held on, it's a dodge and then a sprint, as ever", async () => {
		const sim = await apart(30);
		const r = play(sim, 60, () => makeInput(1, 0, Button.Dodge));
		expect(r.kinds).toEqual(["dodge", "free"]);
		expect(sim.fighters[0].sprint).toBeGreaterThan(20);
	});

	it("only a dodge: up close, not at them, nobody there to dash at, or let go of late", async () => {
		const only = async (gap: number, script: Script) => play(await apart(gap), 30, script).kinds;
		expect(await only(DASH.from - 0.3, tap())).not.toContain("dash");
		expect(await only(8, tap(0, { x: 0, z: 1 }))).not.toContain("dash");
		expect(await only(8, tap(0, { x: -1 }))).not.toContain("dash");
		expect(await only(8, tap(0, { hold: DASH.tap + 3 }))).not.toContain("dash");
		// (A little off line is near enough.)
		expect(await only(8, tap(0, { x: 0.95, z: 0.3 }))).toContain("dash");
	});

	it("not through anything: with something solid between them, only a dodge", async () => {
		// (The block that stands in for a car, waist high; and then past the end of it, with room for a shoulder and without.)
		const across = async (aside: number) => {
			const arena = testArena();
			const block = arena.blocks.find((b) => b.kind === "block" && b.half.y < 1);
			if (!block) throw new Error("no low block in the test arena");
			const { x, z } = block.center;
			const at = z + aside * (block.half.z + (aside ? 0.1 : 0));
			arena.spawns = [
				{ x: x - block.half.x - 2, y: 0, z: at + (aside > 1 ? 0.5 : 0) },
				{ x: x + block.half.x + 2, y: 0, z: at + (aside > 1 ? 0.5 : 0) },
			];
			const sim = await Sim.create({ arena });
			sims.push(sim);
			for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
			return play(sim, 40, tap());
		};
		expect((await across(0)).kinds).not.toContain("dash");
		expect((await across(1)).kinds).not.toContain("dash");
		const past = await across(1.01);
		expect(past.kinds.slice(0, 3)).toEqual(["dodge", "dash", "free"]);
	});

	it("as far as it goes: from too far off it stops short, and they carry on from there", async () => {
		const sim = await apart(DASH.most + 12);
		const r = play(sim, 60, tap());
		expect(r.kinds.slice(0, 3)).toEqual(["dodge", "dash", "free"]);
		expect(gapOf(sim)).toBeGreaterThan(6);
	});
});

describe("what comes out of a dash", () => {
	const strikes = [
		["Punch", "neutral", Button.Punch, 0],
		["Punch", "toward", Button.Punch, 1],
		["Kick", "neutral", Button.Kick, 0],
		["Kick", "toward", Button.Kick, 1],
	] as const;

	it("a strike pressed on the way lands as they get there, from any distance", async () => {
		for (const swap of [false, true]) {
			for (const gap of [3.6, 5, 8, 11]) {
				for (const [button, stick, press, way] of strikes) {
					const what = `${swap ? "Basalt" : "Kestrel"} ${stick} ${button} from ${gap} m`;
					const sim = await apart(gap, { swap });
					const r = play(sim, 50, tap(press, { stick: way }));
					const hit = of(r.events, "hit")[0];
					expect(hit?.move, what).toBe(startersOf(sim.fighters[0].def.moveset).ground[button][stick]);
					// (As quick as the way there and the strike's own wind-up: no waiting about at the end of it.)
					const least = (gap - 1.2) / (dashSpeed(sim.fighters[0]) / 60);
					const late = (hit?.tick ?? 999) - 10 - Math.max(least, 7 + MOVES[hit?.move as keyof typeof MOVES].startup);
					expect(late, what).toBeLessThan(9);
				}
			}
		}
	});

	it("a press as soon as it starts keeps till they're in reach", async () => {
		const sim = await apart(13);
		const r = play(sim, 60, tap(Button.Punch, { hold: 1, at: 2 }));
		expect(of(r.events, "hit")[0]?.move).toBe("jab");
	});

	it("at someone lying open, it's the strike for the floor, and it lands on them", async () => {
		const sim = await apart(8);
		const [me, them] = sim.fighters;
		setAction(them, "knockdown", KNOCKDOWN);
		const r = play(sim, 45, tap(Button.Punch));
		const hit = of(r.events, "hit")[0];
		expect(hit?.move).toBe(STARTERS.floor.Punch);
		expect(Math.hypot(them.pos.x - me.pos.x, them.pos.z - me.pos.z)).toBeGreaterThan(0.5);
	});

	it("and not at anyone knocked out", async () => {
		const sim = await apart(8);
		const [, them] = sim.fighters;
		them.hp = 0;
		them.koed = true;
		setAction(them, "ko");
		expect(play(sim, 30, tap()).kinds).not.toContain("dash");
	});

	it("a grab pressed on the way takes hold of them", async () => {
		const sim = await apart(7);
		const r = play(sim, 40, tap(Button.Grab));
		expect(r.kinds).toContain("hold");
		expect(r.kinds).not.toContain("pounce");
	});

	it("held, a strike out of one isn't charged: there's no stopping to gather", async () => {
		const sim = await apart(7);
		const r = play(sim, 45, (t) => (t < 4 ? makeInput(1, 0, Button.Dodge) : makeInput(0, 0, t > 6 ? Button.Punch : 0)));
		expect(of(r.events, "hit").length).toBeGreaterThan(0);
		expect(sim.fighters[0].action.power).toBeUndefined();
	});

	it("their weight stops with the blow, and goes on into whoever it landed on", async () => {
		const run = async (gap: number, script: Script) => {
			const sim = await apart(gap);
			let me = Number.NaN;
			let them = Number.NaN;
			play(sim, 70, (t, s) => {
				if (Number.isNaN(me) && s.fighters[0].action.connected) {
					me = s.fighters[0].pos.x;
					them = s.fighters[1].pos.x;
				}
				return script(t, s);
			});
			return { on: sim.fighters[0].pos.x - me, shoved: sim.fighters[1].pos.x - them };
		};
		const dashed = await run(8, tap(Button.Punch));
		const stood = await run(1.2, (t) => (t < 2 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		// (From 25 m/s: a step on at the most.)
		expect(dashed.on).toBeLessThan(0.6);
		expect(dashed.shoved).toBeGreaterThan(stood.shoved + 0.1);
	});

	it("what gets them out of it comes at once: a guard, a jump, a dodge to the side, a tear", async () => {
		const pressing = async (press: number, x = 0, z = 0) => {
			const sim = await apart(12);
			const r = play(sim, 14, (t) =>
				t < 4
					? makeInput(1, 0, Button.Dodge)
					: t === 9
						? makeInput(x, z, press)
						: t === 10
							? makeInput(x, z, 0)
							: NEUTRAL,
			);
			const i = r.kinds.indexOf("dash");
			return { next: r.kinds[i + 1], at: r.did[i + 1]?.[1], sim };
		};
		expect(await pressing(Button.Block)).toMatchObject({ next: "guard", at: 9 });
		expect(await pressing(Button.Dodge, 0, 1)).toMatchObject({ next: "dodge", at: 9 });
		expect(await pressing(Button.Dodge)).toMatchObject({ next: "duck", at: 9 });
		expect(await pressing(Button.Tear, 1)).toMatchObject({ next: "tear", at: 9 });
		const jump = await pressing(Button.Jump);
		expect(jump).toMatchObject({ next: "free", at: 9 });
		expect(jump.sim.fighters[0].grounded).toBe(false);
	});
});

describe("against a dash", () => {
	it("nothing protects them on the way: running onto a strike is a counter-hit", async () => {
		const sim = await apart(6);
		// A front kick thrown to be out just as they arrive, and nothing pressed by the one dashing.
		const r = play(sim, 40, tap(), (t) => (t === 4 || t === 5 ? makeInput(0, 0, Button.Kick) : NEUTRAL));
		const hit = of(r.events, "hit")[0];
		expect(hit?.attacker).toBe(1);
		expect(hit?.counter).toBe(true);
	});

	it("but a blast, or anything else that isn't the other fighter, they're as safe from as in a dodge", async () => {
		// The same press, at someone out of reach and (a twin) to the side: a dash and a plain dodge.
		const sim = await apart(12);
		const twin = await apart(12);
		const [me] = sim.fighters;
		const [other] = twin.fighters;
		let dashed = 0;
		for (let t = 0; t < 19; t++) {
			sim.step([tap()(t, sim), NEUTRAL]);
			twin.step([tap(0, { x: 0, z: 1 })(t, twin), NEUTRAL]);
			expect(other.action.kind).toBe("dodge");
			expect(outOfTheWay(me), `tick ${t}`).toBe(isInvulnerable(other));
			if (me.action.kind !== "dash") continue;
			dashed++;
			expect(isInvulnerable(me)).toBe(false);
		}
		expect(dashed).toBeGreaterThan(10);
	});

	it("a step to the side as they come, and the strike goes past them", async () => {
		const sim = await apart(7);
		const r = play(sim, 60, tap(Button.Kick, { stick: 1 }), (t) =>
			t === 12 || t === 13 ? makeInput(0, 1, Button.Dodge) : t < 40 && t > 13 ? makeInput(0, 1, 0) : NEUTRAL,
		);
		expect(of(r.events, "hit")).toHaveLength(0);
	});

	it("gone past them with nothing thrown, they're off balance for a moment", async () => {
		const sim = await apart(7);
		const r = play(sim, 60, tap(), (t) =>
			t === 10 ? makeInput(0, 1, Button.Dodge) : t < 40 && t > 10 ? makeInput(0, 1, 0) : NEUTRAL,
		);
		// (Either they pull up, or they've gone past: never still dashing after them round the corner.)
		const dash = r.did.find(([k]) => k === "dash");
		const next = r.did[r.did.findIndex(([k]) => k === "dash") + 1];
		expect((next?.[1] ?? 99) - (dash?.[1] ?? 0)).toBeLessThan(24);
	});

	it("a guard holds against it", async () => {
		const sim = await apart(7);
		const r = play(sim, 50, tap(Button.Punch), () => makeInput(0, 0, Button.Block));
		expect(of(r.events, "hit")).toHaveLength(0);
		expect(of(r.events, "block").length).toBeGreaterThan(0);
	});

	it("two dashing at each other with nothing thrown pull up at arm's length, neither off balance", async () => {
		const sim = await apart(10);
		const seen = new Set<ActionKind>();
		play(sim, 45, tap(), (t, s) => {
			for (const f of s.fighters) seen.add(f.action.kind);
			return t < 4 ? makeInput(-1, 0, Button.Dodge) : t === 4 ? makeInput(-1, 0, 0) : NEUTRAL;
		});
		expect([...seen].sort()).toEqual(["dash", "dodge", "free"]);
		expect(gapOf(sim)).toBeLessThan(DASH.stop + 0.3);
		expect(gapOf(sim)).toBeGreaterThan(DASH.stop - 0.5);
	});

	it("two dashing at each other meet in the middle, and the same strike from both meets too", async () => {
		const sim = await apart(10);
		const start = sim.fighters.map((f) => f.pos.x);
		const p1: Script = (t) =>
			t < 4 ? makeInput(-1, 0, Button.Dodge) : t === 7 || t === 8 ? makeInput(-1, 0, Button.Punch) : NEUTRAL;
		const r = play(sim, 40, tap(Button.Punch, { stick: 1 }), p1);
		expect(of(r.events, "clash")).toHaveLength(1);
		const went = sim.fighters.map((f, i) => Math.abs(f.pos.x - (start[i] as number)));
		expect(Math.abs((went[0] as number) - (went[1] as number))).toBeLessThan(1.5);
	});
});
