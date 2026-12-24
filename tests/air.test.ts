import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena, type StructureDef } from "../src/content/city";
import { units } from "../src/content/damage";
import { type FighterDef, heroes } from "../src/content/fighters";
import { AIR_JUMP, MOBILITY, SPRINGBOARD } from "../src/content/flow";
import { PLUMMET } from "../src/content/grabs";
import { type AttackButton, comboPaths, MOVES, type MoveId } from "../src/content/moves";
import { KNOCKDOWN, lyingOpen, MAX_AIR_MOVES, starterFor } from "../src/sim/combat";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { createFighter, type FighterState, jumpSpeed, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { angleDelta } from "../src/sim/vec";
import { byWall, duel, play } from "./support/strings";

/** The moves of the air (see the brief in moves.ts: STARTERS, and grabs.ts PLUMMET, flow.ts SPRINGBOARD). */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Kestrel at `a` and Basalt at `b` ([x, z] or [x, z, y]) in the plain test arena, or in the city. */
async function place(a: readonly number[], b: readonly number[], city = false): Promise<Sim> {
	const arena = city ? cityArena() : testArena();
	arena.spawns = [
		{ x: a[0] as number, y: a[2] ?? 0, z: a[1] as number },
		{ x: b[0] as number, y: b[2] ?? 0, z: b[1] as number },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

type Script = (t: number) => InputFrame;
const idle: Script = () => NEUTRAL;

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

const path = (inputs: string) => {
	const p = comboPaths().find((c) => c.inputs === inputs);
	if (!p) throw new Error(`no string ${inputs}`);
	return p;
};

/** Up in the air where they are (or `y`), moving at `vel`. */
function airborne(f: FighterState, y: number, vel: readonly [number, number, number] = [0, 0, 0]): void {
	f.pos.y = y;
	f.prevPos.y = y;
	f.vel = { x: vel[0], y: vel[1], z: vel[2] };
	f.grounded = false;
	f.coyote = 0;
}

/** Lying knocked down, open to being punished there. */
function knockDown(f: FighterState, ticks = KNOCKDOWN): void {
	setAction(f, "knockdown", ticks);
	f.vel = { x: 0, y: 0, z: 0 };
}

const [KESTREL, BASALT] = heroes() as [FighterDef, FighterDef];

describe("an aimed dive", () => {
	it("never goes faster than the dive does, even started right on top of them", async () => {
		const kick = MOVES.flyingKick.dive;
		if (!kick) throw new Error("the flying kick doesn't dive");
		const speed = Math.hypot(kick.forward, kick.down);
		// From just over them to a good way in front, level and from above: the foot past them in the nearest.
		for (const gap of [0.3, 0.5, 0.8, 1.5, 3]) {
			for (const up of [0.4, 0.9, 1.6, 2.5]) {
				const sim = await place([-gap, 0, 0], [0, 0.15, 0]);
				const [me] = sim.fighters;
				me.pos.y = up;
				me.grounded = false;
				setAction(me, "attack", 33, "flyingKick");
				let fastest = 0;
				for (let t = 0; t < 12; t++) {
					sim.step([NEUTRAL, NEUTRAL]);
					const v = me.action.diveVel;
					if (v) fastest = Math.max(fastest, Math.hypot(v.x, v.y, v.z));
				}
				expect(fastest, `${gap} m off, ${up} m up`).toBeLessThanOrEqual(speed + 1e-6);
			}
		}
	});
});

describe("where each air move starts", () => {
	/** Kestrel 2.5 m up and Basalt standing 1.5 m ahead (+x), unless the test says otherwise. */
	const pair = () => {
		const me = createFighter(0, KESTREL, { x: 0, y: 2.5, z: 0 }, Math.PI / 2);
		const them = createFighter(1, BASALT, { x: 1.5, y: 0, z: 0 }, -Math.PI / 2);
		me.grounded = false;
		return { me, them };
	};
	const start = (me: FighterState, them: FighterState, button: AttackButton, stickX = 0) =>
		starterFor(me, them, button, stickX, 0);

	it("in the air, the stick away from them with Punch is the Skyward Elbow; Kick is still the Flying kick", () => {
		const { me, them } = pair();
		expect(start(me, them, "Punch", -1)).toBe("skywardElbow");
		expect(start(me, them, "Kick", -1)).toBe("flyingKick");
		// The stick toward them, across, or not at all: the usual.
		expect(start(me, them, "Punch", 1)).toBe("airPunch");
		expect(start(me, them, "Punch", 0)).toBe("airPunch");
		expect(starterFor(me, them, "Punch", 0, 1)).toBe("airPunch");
		expect(start(me, them, "Kick", 0)).toBe("flyingKick");
		// Away from them is away from where they are, not a fixed way: from their other side it's +x.
		const behind = createFighter(1, BASALT, { x: -1.5, y: 0, z: 0 }, Math.PI / 2);
		expect(start(me, behind, "Punch", 1)).toBe("skywardElbow");
	});

	it("gliding, Punch is the Stoop (Kick is the usual)", () => {
		const { me, them } = pair();
		me.gliding = true;
		expect(start(me, them, "Punch")).toBe("stoop");
		expect(start(me, them, "Punch", -1)).toBe("stoop");
		expect(start(me, them, "Kick")).toBe("flyingKick");
	});

	it("on a wall, Kick is the Ricochet; Punch is the usual air punch", () => {
		const { me, them } = pair();
		me.wallRun = { x: -1, z: 0 };
		expect(start(me, them, "Kick")).toBe("ricochet");
		expect(start(me, them, "Punch")).toBe("airPunch");
	});

	it("over someone lying open, Kick is the Millstone; over anyone else, the usual Flying kick", () => {
		const { me, them } = pair();
		knockDown(them);
		expect(lyingOpen(them)).toBe(true);
		expect(start(me, them, "Kick")).toBe("millstone");
		expect(start(me, them, "Punch")).toBe("airPunch");
		// Already punished on the floor in this knockdown: the usual.
		them.action.floorPunished = true;
		expect(lyingOpen(them)).toBe(false);
		expect(start(me, them, "Kick")).toBe("flyingKick");
		them.action.floorPunished = false;
		// Too low over them, or too far across.
		me.pos.y = 0.7;
		expect(start(me, them, "Kick")).toBe("flyingKick");
		me.pos.y = 2.5;
		them.pos.x = 2.6;
		expect(start(me, them, "Kick")).toBe("flyingKick");
		them.pos.x = 1.5;
		// Standing, or getting up.
		setAction(them, "free");
		expect(start(me, them, "Kick")).toBe("flyingKick");
		setAction(them, "getup", 40);
		expect(start(me, them, "Kick")).toBe("flyingKick");
		// Knocked out isn't open either.
		knockDown(them);
		them.koed = true;
		expect(start(me, them, "Kick")).toBe("flyingKick");
	});

	it("none of them comes out with no air moves left", () => {
		const { me, them } = pair();
		me.airMoves = MAX_AIR_MOVES;
		expect(start(me, them, "Punch", -1)).toBeNull();
		me.gliding = true;
		expect(start(me, them, "Punch")).toBeNull();
		me.gliding = false;
		me.wallRun = { x: -1, z: 0 };
		expect(start(me, them, "Kick")).toBeNull();
		me.wallRun = null;
		knockDown(them);
		expect(start(me, them, "Kick")).toBeNull();
		// (One left is enough.)
		me.airMoves = MAX_AIR_MOVES - 1;
		expect(start(me, them, "Kick")).toBe("millstone");
	});

	it("each comes out of the buttons in a fight, one air move each", async () => {
		for (const inputs of ["air ←P", "glide P", "wall K", "downed K"]) {
			const p = path(inputs);
			const sim =
				p.context === "wall" ? await byWall(3, "Kestrel") : await duel(p.context === "glide" ? 10 : 1.2, "Kestrel");
			const [me] = sim.fighters;
			let used = -1;
			const started: string[] = [];
			const pressAt = { air: 10, glide: 4, wall: 10, downed: 1.5 }[p.context as "air"];
			play(sim, p, 0, pressAt, (events) => {
				for (const e of of(events, "attack")) {
					started.push(e.move);
					used = me.airMoves;
				}
			});
			expect(started, inputs).toEqual(p.moves);
			expect(used, inputs).toBe(1);
		}
	});
});

describe("Skyward Elbow", () => {
	it("launches someone standing, up into the air", async () => {
		const sim = await duel(1.2, "Kestrel");
		const [, them] = sim.fighters;
		let rose = 0;
		const events: SimEvent[] = [];
		play(sim, path("air ←P"), 0, 10, (e) => {
			events.push(...e);
			rose = Math.max(rose, them.pos.y);
		});
		events.push(...run(sim, 90, idle, idle, () => (rose = Math.max(rose, them.pos.y))));
		const hit = of(events, "hit").find((h) => h.move === "skywardElbow");
		expect(hit?.launch).toBe(true);
		// Off their feet: down in a knockdown when they land.
		expect(of(events, "knockdown").map((k) => k.who)).toEqual([1]);
		// Lifted well clear of the floor (a standing body launched is only nudged up a little by most strikes).
		expect(rose).toBeGreaterThan(0.5);
	});

	it("lifts someone falling back up again", async () => {
		const sim = await duel(1.1, "Kestrel");
		const [me, them] = sim.fighters;
		// Both in the air: they're falling from a juggle, a little above, and the elbow goes up into them.
		airborne(me, 1.2, [0, 4, 0]);
		airborne(them, 1.8, [0, -4, 0]);
		setAction(them, "launched");
		let after: number | null = null;
		const events = run(
			sim,
			40,
			(t) => makeInput(t === 0 ? -1 : 0, 0, t === 0 ? Button.Punch : 0),
			idle,
			() => {
				if (after === null && them.hitStop === 0 && me.action.connected) after = them.vel.y;
			},
		);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["skywardElbow"]);
		// Going up after it, not down.
		expect(after).toBeGreaterThan(3);
	});

	it("is followed up: Punch is the Meteor Fist, Kick the Flying kick, and both land", async () => {
		for (const [inputs, next] of [
			["air ←P P", "meteorFist"],
			["air ←P K", "flyingKick"],
		] as const) {
			const sim = await duel(1.2, "Kestrel");
			const hits = play(sim, path(inputs), 0, 10);
			expect(hits, inputs).toEqual(["skywardElbow", next]);
		}
	});
});

describe("Stoop", () => {
	/**
	 * Kestrel leaps (a 3.2 m jump) along `dir` and glides on, Jump held; Punch once `press` says. (His second jump
	 * already gone: Jump in the air is that first, and a glide after it.)
	 */
	function glideAt(
		sim: Sim,
		dir: readonly [number, number],
		press: (me: FighterState) => boolean,
		each?: (t: number) => void,
	): SimEvent[] {
		const [me] = sim.fighters;
		let pressed = -1;
		return run(
			sim,
			220,
			(t) => {
				if (t < 48) return makeInput(0, 0, Button.Jump);
				if (t === 49) me.airJumps = AIR_JUMP.most;
				let buttons = t > 49 && pressed < 0 ? Button.Jump : 0;
				if (pressed < 0 && me.gliding && press(me)) {
					pressed = t;
					buttons |= Button.Punch;
				}
				return makeInput(pressed < 0 ? dir[0] : 0, pressed < 0 ? dir[1] : 0, buttons);
			},
			idle,
			each,
		);
	}

	it("with nobody ahead, flies level on along the glide", async () => {
		// Gliding away from them (−x): they're behind, and well out of its reach.
		const sim = await place([0, 0], [10, 0]);
		const [me] = sim.fighters;
		const dive: { x: number; y: number }[] = [];
		let glided = 0;
		const events = glideAt(
			sim,
			[-1, 0],
			// (Long enough to have turned to the way the glide goes.)
			() => ++glided > 20,
			() => {
				const a = me.action;
				// (Once it's up to speed: it takes a few frames to get there from the glide.)
				if (a.kind === "attack" && a.move === "stoop" && a.frame > (MOVES.stoop.dive?.from ?? 0) + 4) {
					dive.push({ x: me.vel.x, y: me.vel.y });
				}
			},
		);
		expect(of(events, "attack").map((e) => e.move)).toEqual(["stoop"]);
		expect(dive.length).toBeGreaterThan(5);
		for (const v of dive) {
			// The way the glide was going, at the Stoop's speed, and all but level.
			expect(v.x).toBeCloseTo(-(MOVES.stoop.dive?.forward ?? 0), 1);
			expect(v.y).toBeCloseTo(-(MOVES.stoop.dive?.down ?? 0), 1);
		}
		expect(of(events, "hit")).toEqual([]);
	});

	it("aims at someone ahead and a little above it: up on a block", async () => {
		// The test arena's block at (−16, 12) is 3 m tall; Basalt stands on it by its east edge, and Kestrel
		// glides at it from the east, a little below the top of it.
		const sim = await place([-6, 12], [-13.5, 12, 3]);
		const [me, them] = sim.fighters;
		const block = them.pos.y;
		expect(block).toBeGreaterThan(2.9);
		let aimedUp = false;
		let pressedY = 0;
		const events = glideAt(
			sim,
			[-1, 0],
			(f) => f.pos.x - them.pos.x < 4,
			() => {
				const a = me.action;
				if (a.kind === "attack" && a.frame === 1) pressedY = me.pos.y;
				if (a.kind === "attack" && a.diveVel && a.diveVel.y > 0) aimedUp = true;
			},
		);
		// No higher than the top of the block when it went: it climbed to them.
		expect(pressedY).toBeLessThan(block + 0.1);
		expect(aimedUp).toBe(true);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["stoop"]);
		expect(of(events, "hit")[0]?.launch).toBe(true);
	});

	it("aims at someone ahead and above it in the air", async () => {
		const sim = await place([0, 0], [14, 0]);
		const [me, them] = sim.fighters;
		let up = 0;
		const events = glideAt(
			sim,
			[1, 0],
			(f) => {
				// Up ahead as it's pressed, 4 m off and a metre higher: a jump at the right moment.
				them.pos.x = f.pos.x + 4;
				airborne(them, f.pos.y + 1, [0, 5, 0]);
				return true;
			},
			() => {
				const v = me.action.diveVel;
				if (v && !up) up = v.y;
			},
		);
		expect(up).toBeGreaterThan(0);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["stoop"]);
	});
});

describe("Ricochet", () => {
	/** Kestrel runs up the apartments' wall and presses Kick `up` ticks up it; Basalt is `gap` + 1.9 m out from the wall. */
	function offWall(sim: Sim, up: number, each?: (t: number) => void): SimEvent[] {
		const [me] = sim.fighters;
		let pressed = false;
		return run(
			sim,
			160,
			(t) => {
				if (pressed) return NEUTRAL;
				const kick = me.wallRun !== null && me.wallTicks >= up;
				if (kick) pressed = true;
				return makeInput(1, 0, (t >= 20 && t < 23 ? Button.Jump : 0) | (kick ? Button.Kick : 0));
			},
			idle,
			each,
		);
	}

	it("kicks back off the wall, turns to them no faster than its turn, and connects some metres out", async () => {
		const sim = await byWall(3, "Kestrel");
		const [me, them] = sim.fighters;
		// Standing nearly five metres out from the apartments' wall (its face is at x = 14.5).
		expect(14.5 - them.pos.x).toBeGreaterThan(4.5);
		const first = { x: 0, y: 0 };
		let fastest = 0;
		let started = false;
		const events = offWall(sim, 10, () => {
			const a = me.action;
			if (a.kind !== "attack" || a.move !== "ricochet") return;
			started = true;
			if (a.frame === 1) {
				first.x = me.vel.x;
				first.y = me.vel.y;
			}
			if (a.frame <= MOVES.ricochet.startup)
				fastest = Math.max(fastest, Math.abs(angleDelta(me.prevFacing, me.facing)));
		});
		expect(started).toBe(true);
		// Off the wall (at +x): away from it, and up.
		const kick = MOBILITY.wallRun.kick;
		expect(first.x).toBeCloseTo(-kick[0], 1);
		expect(first.y).toBeGreaterThan(kick[1] * 0.7 - 1);
		// Turned round to them (they were behind), never more than its turn in a tick.
		expect(fastest).toBeLessThanOrEqual((MOVES.ricochet.turnToFoe ?? 0) + 1e-6);
		const hit = of(events, "hit").find((h) => h.move === "ricochet");
		expect(hit?.launch).toBe(true);
	});

	it("turns round from facing the wall over its wind-up, not in one snap", async () => {
		const sim = await byWall(2, "Kestrel");
		const [me] = sim.fighters;
		const turns: number[] = [];
		offWall(sim, 30, () => {
			const a = me.action;
			if (a.kind === "attack" && a.move === "ricochet" && a.frame >= 1 && a.frame <= MOVES.ricochet.startup) {
				turns.push(angleDelta(me.prevFacing, me.facing));
			}
		});
		const total = Math.abs(turns.reduce((s, d) => s + d, 0));
		// Half a turn, from the wall to them, over several ticks.
		expect(total).toBeGreaterThan(2.5);
		expect(turns.filter((d) => Math.abs(d) > 0.01).length).toBeGreaterThanOrEqual(Math.ceil(2.5 / 0.28));
		for (const d of turns) expect(Math.abs(d)).toBeLessThanOrEqual((MOVES.ricochet.turnToFoe ?? 0) + 1e-6);
	});
});

describe("Millstone", () => {
	/**
	 * Kestrel `up` metres over Basalt lying open, 0.4 m short of them, and Kick.
	 * `struck` is Basalt's action just after the blow.
	 */
	async function over(up: number): Promise<{ sim: Sim; events: SimEvent[]; struck: FighterState["action"] | null }> {
		const sim = await duel(0.4, "Kestrel");
		const [me, them] = sim.fighters;
		knockDown(them, 200);
		airborne(me, up);
		let struck: FighterState["action"] | null = null;
		const events = run(
			sim,
			90,
			(t) => makeInput(0, 0, t === 0 ? Button.Kick : 0),
			idle,
			() => {
				if (!struck && them.hp < them.def.maxHp) struck = { ...them.action };
			},
		);
		return { sim, events, struck };
	}

	it("hits someone lying open, keeps them down, punished there, and the floor takes it", async () => {
		const { sim, events, struck } = await over(2.5);
		const [, them] = sim.fighters;
		const hits = of(events, "hit");
		expect(hits.map((h) => h.move)).toEqual(["millstone"]);
		expect(hits[0]?.launch).toBe(false);
		expect(hits[0]?.ender).toBe(true);
		// Down, in a fresh knockdown from the blow (not what was left of the first), punished there.
		const s = struck as FighterState["action"] | null;
		expect(s?.kind).toBe("knockdown");
		expect(s?.duration).toBe(KNOCKDOWN);
		expect(s?.floorPunished).toBe(true);
		expect(lyingOpen(them) || them.action.kind !== "knockdown").toBe(true);
		// The ground takes it under them.
		const slam = of(events, "slam");
		expect(slam).toHaveLength(1);
		expect(Math.hypot((slam[0]?.point.x ?? 0) - them.pos.x, (slam[0]?.point.z ?? 0) - them.pos.z)).toBeLessThan(0.5);
	});

	it("passes through someone standing", async () => {
		// Started over them lying, but they're up before it comes down.
		const sim = await duel(0.4, "Kestrel");
		const [me, them] = sim.fighters;
		knockDown(them, 200);
		airborne(me, 2.5);
		const events = run(
			sim,
			90,
			(t) => makeInput(0, 0, t === 0 ? Button.Kick : 0),
			idle,
			(t) => {
				if (t === 1) setAction(them, "free");
			},
		);
		expect(of(events, "attack").map((e) => e.move)).toEqual(["millstone"]);
		expect(of(events, "hit")).toEqual([]);
		expect(them.hp).toBe(them.def.maxHp);
		expect(them.action.kind).toBe("free");
		expect(me.grounded).toBe(true);
	});

	it("hits harder from higher up", async () => {
		const damage = async (up: number) => of((await over(up)).events, "hit")[0]?.damage ?? 0;
		const low = await damage(1.5);
		const high = await damage(5);
		const power = KESTREL.power;
		expect(low).toBeGreaterThanOrEqual(units(MOVES.millstone.damage) * power);
		expect(high).toBeGreaterThan(low + units(0.4) * power);
		// No more than its most.
		expect(high).toBeLessThanOrEqual(units(MOVES.millstone.damage + (MOVES.millstone.fall?.most ?? 0)) * power + 1e-6);
	});

	it("missed, leaves 24 frames of landing", async () => {
		const sim = await duel(0.4, "Kestrel");
		const [me, them] = sim.fighters;
		knockDown(them, 200);
		airborne(me, 2.5);
		let landing = 0;
		run(
			sim,
			90,
			(t) => makeInput(0, 0, t === 0 ? Button.Kick : 0),
			idle,
			(t) => {
				// Punished already by something else as it comes down: it can't touch them.
				if (t === 1) them.action.floorPunished = true;
				if (me.action.kind === "landing") landing++;
			},
		);
		expect(MOVES.millstone.landing).toBe(24);
		expect(landing).toBe(24);
	});

	it("leaves them punished on the floor: no stomp or leg smash on them again before they're up", async () => {
		/** Basalt lying down, Millstoned or not, and Kestrel free to move again beside them. */
		const lying = async (millstoned: boolean) => {
			const sim = await duel(0.4, "Kestrel");
			const [me, them] = sim.fighters;
			knockDown(them, 200);
			if (millstoned) {
				airborne(me, 2.5);
				const hit = run(sim, 40, (t) => makeInput(0, 0, t === 0 ? Button.Kick : 0));
				expect(of(hit, "hit").map((h) => h.move)).toEqual(["millstone"]);
				expect(them.action.kind).toBe("knockdown");
				expect(them.action.floorPunished).toBe(true);
			}
			setAction(me, "free");
			me.airMoves = 0;
			return { sim, me, them, hp: them.hp };
		};
		// A stomp, straight down beside them.
		const stomp = async (millstoned: boolean) => {
			const { sim, me, them, hp } = await lying(millstoned);
			airborne(me, 3);
			me.pos.x = them.pos.x - 0.3;
			const events = run(sim, 30, (t) => makeInput(0, 0, t === 0 ? Button.Dodge : 0));
			expect(of(events, "stompImpact")).toHaveLength(1);
			return hp - them.hp;
		};
		expect(await stomp(false)).toBeGreaterThan(0);
		expect(await stomp(true)).toBe(0);
		// A grab at their feet (lying on their back facing Kestrel, their feet are toward her).
		const legSmash = async (millstoned: boolean) => {
			const { sim, me, them } = await lying(millstoned);
			me.pos.y = them.pos.y;
			me.grounded = true;
			me.vel = { x: 0, y: 0, z: 0 };
			me.pos.x = them.pos.x - 1;
			const events = run(sim, 12, (t) => makeInput(0, 0, t === 0 ? Button.Grab : 0));
			return of(events, "grabbed").length;
		};
		expect(await legSmash(false)).toBe(1);
		expect(await legSmash(true)).toBe(0);
	});
});

describe("Plummet", () => {
	it("catches someone jumping, and drives them down onto their back in a knockdown", async () => {
		const sim = await duel(1.1, "Kestrel");
		const [me, them] = sim.fighters;
		let caught: FighterState["action"] | null = null;
		let landedAt = -1;
		const events = run(
			sim,
			160,
			(t) => makeInput(0, 0, t < 48 ? Button.Jump : t === 60 ? Button.Grab : 0),
			(t) => makeInput(0, 0, t < 48 ? Button.Jump : 0),
			(t) => {
				if (!caught && them.action.landKind === "plummet") caught = { ...them.action };
				if (landedAt < 0 && them.action.kind === "knockdown") landedAt = t;
			},
		);
		expect(of(events, "grab").map((g) => g.who)).toEqual([0]);
		expect(of(events, "grabbed")).toHaveLength(1);
		expect(of(events, "finish").map((f) => f.finish)).toEqual(["plummet"]);
		const c = caught as FighterState["action"] | null;
		expect(c?.kind).toBe("launched");
		expect(c?.spinFrom).toBe(PLUMMET.spinFrom);
		// On their back.
		expect(c?.spinTo).toBe(-90);
		expect(landedAt).toBeGreaterThan(0);
		const hit = of(events, "hit").find((h) => h.move === "plummet");
		expect(hit?.victim).toBe(1);
		expect(of(events, "knockdown").map((k) => k.who)).toContain(1);
		// The grabber came down after them, and is free again.
		expect(me.grounded).toBe(true);
		expect(me.action.kind).toBe("free");
	});

	it("catches someone launched by an uppercut", async () => {
		// Jab, cross, hook, uppercut; jump after them off the uppercut, and grab once level with them.
		const sim = await duel(1.2, "Kestrel");
		const [me, them] = sim.fighters;
		const events: SimEvent[] = [];
		let presses = 0;
		let jump = 0;
		let jumped = false;
		let grabbed = false;
		let waitingOn: FighterState["action"] | null = null;
		for (let t = 0; t < 220; t++) {
			let buttons = 0;
			const a = me.action;
			if (waitingOn && a !== waitingOn) waitingOn = null;
			const ready =
				a.kind === "free" || (a.kind === "attack" && a.connected && a.hits >= (MOVES[a.move as MoveId].hits ?? 1));
			if (presses < 4 && !waitingOn && ready) {
				buttons = Button.Punch;
				presses++;
				waitingOn = a;
			} else if (!jumped && a.move === "uppercut" && a.connected && a.frame >= 13) {
				jumped = true;
				jump = 14;
			} else if (
				jumped &&
				!grabbed &&
				!me.grounded &&
				me.action.kind === "free" &&
				Math.abs(them.pos.y - me.pos.y) < 0.6
			) {
				grabbed = true;
				buttons = Button.Grab;
			}
			if (jump > 0) {
				jump--;
				buttons |= Button.Jump;
			}
			sim.step([makeInput(0, 0, buttons), NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "hit").map((h) => h.move)).toEqual(["jab", "cross", "hook", "uppercut", "plummet"]);
		expect(grabbed).toBe(true);
		expect(of(events, "finish").map((f) => f.finish)).toEqual(["plummet"]);
	});

	it("doesn't catch someone on the ground, or someone already being thrown down", async () => {
		// Hopping at someone standing.
		const sim = await duel(1.0, "Kestrel");
		const [me] = sim.fighters;
		const standing = run(sim, 60, (t) => makeInput(0, 0, t < 6 ? Button.Jump : t === 10 ? Button.Grab : 0));
		expect(of(standing, "grab")).toHaveLength(1);
		expect(of(standing, "grabbed")).toEqual([]);
		expect(me.action.kind).not.toBe("plummet");

		// Up beside someone in the air, already on their way down from a throw.
		const thrown = await duel(1.0, "Kestrel");
		const [g, v] = thrown.fighters;
		airborne(g, 2, [0, 2, 0]);
		airborne(v, 2, [0, 2, 0]);
		setAction(v, "launched");
		v.action.landDamage = units(1);
		v.action.landKind = "throw";
		const events = run(thrown, 30, (t) => makeInput(0, 0, t === 0 ? Button.Grab : 0));
		expect(of(events, "grab")).toHaveLength(1);
		expect(of(events, "grabbed")).toEqual([]);
	});

	it("does 2 X times their power on landing, and more the further they're driven down", async () => {
		const landing = async (up: number, attacker: "Kestrel" | "Basalt" = "Kestrel") => {
			const sim = await duel(1.0, attacker);
			const [g, v] = sim.fighters;
			airborne(g, up, [0, 1, 0]);
			airborne(v, up, [0, 1, 0]);
			const events = run(sim, 120, (t) => makeInput(0, 0, t === 0 ? Button.Grab : 0));
			expect(of(events, "finish").map((f) => f.finish)).toEqual(["plummet"]);
			return of(events, "hit").find((h) => h.move === "plummet")?.damage ?? 0;
		};
		const power = KESTREL.power;
		const low = await landing(1);
		const high = await landing(6);
		expect(low).toBeGreaterThanOrEqual(units(PLUMMET.damage) * power - 1e-6);
		expect(low).toBeLessThan(units(PLUMMET.damage + 0.25) * power);
		expect(high).toBeGreaterThan(low + units(0.3) * power);
		expect(high).toBeLessThanOrEqual(units(PLUMMET.damage + PLUMMET.most) * power + 1e-6);
		// By the grabber's power (his isn't Kestrel's).
		const heavy = await landing(1, "Basalt");
		expect(BASALT.power).not.toBe(KESTREL.power);
		// (Health points are whole: within a point or so.)
		expect(Math.abs(heavy / BASALT.power - low / KESTREL.power)).toBeLessThan(1.5);
	});

	it("counts as one of a jump's air moves: with none left there's no air grab", async () => {
		const sim = await duel(1.0, "Kestrel");
		const [g, v] = sim.fighters;
		airborne(g, 2, [0, 1, 0]);
		airborne(v, 2, [0, 1, 0]);
		g.airMoves = MAX_AIR_MOVES;
		const events = run(sim, 20, (t) => makeInput(0, 0, t === 0 ? Button.Grab : 0));
		expect(of(events, "grab")).toEqual([]);
		expect(of(events, "grabbed")).toEqual([]);
		// And one used up when there is one.
		const again = await duel(1.0, "Kestrel");
		const [g2] = again.fighters;
		airborne(g2, 3, [0, 1, 0]);
		run(again, 2, (t) => makeInput(0, 0, t === 0 ? Button.Grab : 0));
		expect(g2.action.kind).toBe("airGrab");
		expect(g2.airMoves).toBe(1);
	});

	it("missed, they fall on with empty hands, and it's over when they land", async () => {
		// Nobody near: reaching out on the way down from a jump.
		const sim = await duel(4, "Kestrel");
		const [me] = sim.fighters;
		const seen: { kind: string; y: number; vy: number; grounded: boolean }[] = [];
		let pressed = false;
		const events = run(
			sim,
			140,
			(t) => {
				const press = !pressed && t > 48 && me.vel.y < 0 && me.pos.y < 2.6;
				if (press) pressed = true;
				return makeInput(0, 0, t < 48 ? Button.Jump : press ? Button.Grab : 0);
			},
			idle,
			() => seen.push({ kind: me.action.kind, y: me.pos.y, vy: me.vel.y, grounded: me.grounded }),
		);
		expect(of(events, "grab")).toHaveLength(1);
		expect(of(events, "grabbed")).toEqual([]);
		const reaching = seen.filter((s) => s.kind === "airGrab" && !s.grounded);
		expect(reaching.length).toBeGreaterThan(PLUMMET.startup + PLUMMET.active);
		// Falling all the while, not hung in the air.
		for (const s of reaching) expect(s.vy).toBeLessThan(0);
		// Over on landing (the tick after they touch down), not before.
		const last = seen.map((s) => s.kind).lastIndexOf("airGrab");
		expect(seen[last]?.grounded).toBe(true);
		expect(seen.slice(last + 1).every((s) => s.kind !== "airGrab" && s.grounded)).toBe(true);
		expect(me.action.kind).toBe("free");
	});

	it("in the city, driven down from high enough onto a floor slab, they go through it", async () => {
		// (A room is 2.7 m from floor to ceiling: caught in one, nobody is driven down fast enough to go
		// through its floor. From over the roof, they are: through the roof, and on through the floor below. Clear of the
		// hut at the head of the stairs, and the tank.)
		const city = cityArena();
		const apartments = city.structures.find((s) => s.name === "Apartments") as StructureDef;
		const floors = apartments.inside?.floors as readonly number[];
		const top = floors[floors.length - 1] as number;
		const roof = apartments.height;
		const sim = await place([20.2, -20.5, roof], [21.1, -20.5, roof], true);
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		const [g, v] = sim.fighters;
		expect(v.pos.y).toBeGreaterThan(roof - 0.2);
		const slabs = (): number => {
			let broken = 0;
			for (let i = 0; i < d.count; i++) {
				const c = d.def(i);
				if (c.kind === "floor" && Math.abs(c.center.y + c.half.y - top) < 0.01 && d.state(i) !== INTACT) broken++;
			}
			return broken;
		};
		expect(slabs()).toBe(0);
		// Both up over the roof, and caught.
		airborne(g, roof + 4, [0, 1, 0]);
		airborne(v, roof + 4, [0, 1, 0]);
		const events = run(sim, 200, (t) => makeInput(0, 0, t === 0 ? Button.Grab : 0));
		expect(of(events, "finish").map((f) => f.finish)).toEqual(["plummet"]);
		// Through the top floor's slab: down in the building, under it.
		expect(slabs()).toBeGreaterThan(0);
		expect(v.pos.y).toBeLessThan(top - 1);
		expect(of(events, "hit").some((h) => h.move === "plummet")).toBe(true);
	});
});

describe("Springboard", () => {
	/** Kestrel leaps at Basalt (1.8 m off) and air-punches; then Jump `jumpAt` ticks after the punch starts. */
	async function leapAndPunch(blocking: boolean, jumps: number[]): Promise<{ sim: Sim; events: SimEvent[] }> {
		const sim = await duel(1.8, "Kestrel");
		const [me] = sim.fighters;
		let started = -1;
		const events = run(
			sim,
			140,
			(t) => {
				if (started < 0 && me.action.kind === "attack") started = t;
				let buttons = t < 48 ? Button.Jump : t === 58 ? Button.Punch : 0;
				if (started >= 0 && jumps.includes(t - started)) buttons |= Button.Jump;
				return makeInput(t >= 48 && t < 58 ? 1 : 0, 0, buttons);
			},
			(t) => makeInput(0, 0, blocking && t > 10 ? Button.Block : 0),
		);
		return { sim, events };
	}

	it("after an air strike that hit, Jump hops them up and back, with an air move given back", async () => {
		const sim = await duel(1.8, "Kestrel");
		const [me] = sim.fighters;
		let started = -1;
		let sprung: { vy: number; vx: number; moves: number; before: number } | null = null;
		let before = 0;
		const events = run(
			sim,
			140,
			(t) => {
				if (started < 0 && me.action.kind === "attack") started = t;
				const landed = me.action.kind === "attack" && me.action.landed && me.hitStop === 0;
				const jump = started >= 0 && landed && !sprung;
				if (jump) before = me.airMoves;
				return makeInput(
					t >= 48 && t < 58 ? 1 : 0,
					0,
					(t < 48 ? Button.Jump : t === 58 ? Button.Punch : 0) | (jump ? Button.Jump : 0),
				);
			},
			idle,
			() => {
				if (!sprung && me.springs > 0) sprung = { vy: me.vel.y, vx: me.vel.x, moves: me.airMoves, before };
			},
		);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["airPunch"]);
		const s = of(events, "springboard");
		expect(s.map((e) => e.who)).toEqual([0]);
		const got = sprung as { vy: number; vx: number; moves: number; before: number } | null;
		expect(got).not.toBeNull();
		// Up as high as SPRINGBOARD.height takes them (gravity has had a tick), and back off them (−x).
		expect(got?.vy).toBeGreaterThan(jumpSpeed(KESTREL, SPRINGBOARD.height) - 1);
		expect(got?.vy).toBeLessThanOrEqual(jumpSpeed(KESTREL, SPRINGBOARD.height) + 1e-6);
		expect(got?.vx).toBeCloseTo(-SPRINGBOARD.back, 0);
		expect(got?.moves).toBe((got?.before ?? 0) - 1);
		expect(me.action.kind === "free" || me.action.kind === "attack").toBe(true);
	});

	it("only once a jump", async () => {
		const sim = await duel(1.8, "Kestrel");
		const [me, them] = sim.fighters;
		let strikes = 0;
		let lastAction: FighterState["action"] | null = null;
		let jumps = 0;
		const events = run(sim, 220, (t) => {
			if (t < 48) return makeInput(0, 0, Button.Jump);
			let buttons = 0;
			if (!me.grounded) {
				// Punch on the way up, then again on the way down onto them; Jump the moment each has hit.
				const second = strikes === 1 && me.vel.y < 0 && me.pos.y - them.pos.y < 2.5;
				if (me.action.kind === "free" && t >= 58 && (strikes === 0 || second)) {
					buttons |= Button.Punch;
					strikes++;
				}
				if (me.action.kind === "attack" && me.action.landed && me.action !== lastAction) {
					lastAction = me.action;
					buttons |= Button.Jump;
					jumps++;
				}
			}
			return makeInput(t < 58 ? 1 : 0, 0, buttons);
		});
		const hits = of(events, "hit").filter((h) => h.attacker === 0);
		expect(hits.map((h) => h.move)).toEqual(["airPunch", "airPunch"]);
		expect(jumps).toBe(2);
		expect(of(events, "springboard")).toHaveLength(1);
		// (Down again, they've another to spend in the next jump.)
		expect(me.grounded).toBe(true);
		expect(me.springs).toBe(0);
	});

	it("not off a blocked one, and not on the ground", async () => {
		const blocked = await leapAndPunch(true, [6, 8, 10, 12, 14]);
		expect(of(blocked.events, "block").length).toBeGreaterThan(0);
		expect(of(blocked.events, "hit")).toEqual([]);
		expect(of(blocked.events, "springboard")).toEqual([]);

		// A jab that hits, and Jump straight after: a jump, if anything, but no springboard.
		const sim = await duel(1.0, "Kestrel");
		const [me] = sim.fighters;
		const events = run(sim, 60, (t) => {
			const landed = me.action.kind === "attack" && me.action.landed;
			return makeInput(0, 0, (t === 0 ? Button.Punch : 0) | (landed ? Button.Jump : 0));
		});
		expect(of(events, "hit").map((h) => h.move)).toEqual(["jab"]);
		expect(of(events, "springboard")).toEqual([]);
		expect(me.springs).toBe(0);
	});
});

/** (The moves above are all in the move list, as strings of their own.) */
it("every air move here is a string in the move list", () => {
	const listed = new Set(comboPaths().flatMap((p) => p.moves));
	for (const id of ["skywardElbow", "stoop", "ricochet", "millstone"] as MoveId[])
		expect(listed.has(id), id).toBe(true);
});
