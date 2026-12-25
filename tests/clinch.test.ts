import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { units } from "../src/content/damage";
import { type FighterDef, heroes } from "../src/content/fighters";
import { GUARD } from "../src/content/flow";
import { CLINCH, DRIVE, FAREWELL, FINISHES, GRAB, OWN_FINISH, type OwnFinish, VICE } from "../src/content/grabs";
import { MOVES } from "../src/content/moves";
import { POUNCE } from "../src/content/power";
import { KNOCKDOWN, lyingOpen, starterFor } from "../src/sim/combat";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { createFighter, type FighterState, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { angleDelta } from "../src/sim/vec";
import { MOUNT_FROM } from "./support/strings";

/**
 * Striking someone on the floor (Gavel, Pestle, Hailfall), in the clinch
 * (Skull Bell, and each hero's own: Piston Knees, Stone Vice, Long Farewell)
 * and Wall Drive: see moves.ts STARTERS.floor and .mount, and grabs.ts CLINCH,
 * OWN_FINISH and DRIVE.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const [KESTREL, BASALT, VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];
type Hero = "Kestrel" | "Basalt" | "Vesper";
const PAIRS: Record<Hero, [FighterDef, FighterDef]> = {
	Kestrel: [KESTREL, BASALT],
	Basalt: [BASALT, KESTREL],
	Vesper: [VESPER, KESTREL],
};

/** Player 1 (`first`, Kestrel unless said) at `a`, another hero at `b` ([x, z]), in the test arena or the city. */
async function place(
	a: readonly [number, number],
	b: readonly [number, number],
	first: Hero = "Kestrel",
	city = false,
) {
	const arena = city ? cityArena() : testArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, fighters: PAIRS[first], seed: 1 });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

/** The two `gap` metres apart along x about `x` in the test arena, player 1 at −x. */
const duel = (gap = 1.2, first: Hero = "Kestrel", x = 0) => place([x - gap / 2, 0], [x + gap / 2, 0], first);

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

/** When the finish is pressed after the grab (as grabs.test.ts does): held, the catch's freeze over. */
const PRESS = 14;

/** Grab on tick 0, and `button` (with the stick at `stick`) on `PRESS`. */
const clinch =
	(button: number, stick: readonly [number, number] = [0, 0]): Script =>
	(t) =>
		t === 0 ? makeInput(0, 0, Button.Grab) : t === PRESS ? makeInput(stick[0], stick[1], button) : NEUTRAL;

const gapOf = (sim: Sim) => {
	const [a, b] = sim.fighters;
	return Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
};

/** Lying knocked down, open to a floor strike. */
function knockDown(f: FighterState, ticks = KNOCKDOWN * 5): void {
	setAction(f, "knockdown", ticks);
	f.vel = { x: 0, y: 0, z: 0 };
}

/** Up in the air where they are, still. */
function airborne(f: FighterState, y: number): void {
	f.pos.y = y;
	f.prevPos.y = y;
	f.vel = { x: 0, y: 0, z: 0 };
	f.grounded = false;
	f.coyote = 0;
}

describe("what Punch and Kick are beside someone lying down", () => {
	/** `who` on the ground at the origin facing +x, the other `gap` metres along +x. */
	const pair = (gap: number, who = KESTREL) => {
		const me = createFighter(0, who, { x: 0, y: 0, z: 0 }, Math.PI / 2);
		const them = createFighter(1, who === KESTREL ? BASALT : KESTREL, { x: gap, y: 0, z: 0 }, -Math.PI / 2);
		me.grounded = true;
		them.grounded = true;
		return { me, them };
	};

	it("beside someone lying open, Punch is the Gavel and Kick the Pestle, whatever the stick", () => {
		const { me, them } = pair(1.2);
		knockDown(them);
		expect(lyingOpen(them)).toBe(true);
		for (const stick of [-1, 0, 1]) {
			expect(starterFor(me, them, "Punch", stick, 0), `stick ${stick}`).toBe("gavel");
			expect(starterFor(me, them, "Kick", stick, 0), `stick ${stick}`).toBe("pestle");
		}
		expect(starterFor(me, them, "Punch", 0, 1)).toBe("gavel");
	});

	it("within 2 m of them (for a standard body; a bigger one reaches further)", () => {
		for (const who of [KESTREL, BASALT]) {
			const reach = 2 * (who === BASALT ? 1.0555 : 1);
			const near = pair(reach - 0.05, who);
			knockDown(near.them);
			expect(starterFor(near.me, near.them, "Punch", 0, 0), who.name).toBe("gavel");
			expect(starterFor(near.me, near.them, "Kick", 0, 0), who.name).toBe("pestle");
			const far = pair(reach + 0.05, who);
			knockDown(far.them);
			expect(starterFor(far.me, far.them, "Punch", 0, 0), who.name).toBe("jab");
			expect(starterFor(far.me, far.them, "Kick", 0, 0), who.name).toBe("frontKick");
		}
	});

	it("not beside someone punished on the floor already, getting up, standing or knocked out: the usual", () => {
		const { me, them } = pair(1.2);
		const usual = () => [starterFor(me, them, "Punch", 0, 0), starterFor(me, them, "Kick", 0, 0)];
		knockDown(them);
		them.action.floorPunished = true;
		expect(usual()).toEqual(["jab", "frontKick"]);
		setAction(them, "getup", 40);
		expect(usual()).toEqual(["jab", "frontKick"]);
		setAction(them, "free");
		expect(usual()).toEqual(["jab", "frontKick"]);
		setAction(them, "hitstun", 20);
		expect(usual()).toEqual(["jab", "frontKick"]);
		knockDown(them);
		them.koed = true;
		expect(usual()).toEqual(["jab", "frontKick"]);
		them.koed = false;
		// Nor from well above or below them (a ledge): only beside them.
		me.pos.y = 1;
		expect(usual()).toEqual(["jab", "frontKick"]);
	});

	it("after a pounce lands, Punch is Hailfall, and not before the mount's 6th frame", async () => {
		for (const at of [1, 3, MOUNT_FROM, 12]) {
			const sim = await duel(3);
			const [me, them] = sim.fighters;
			// The pounce (toward + Grab), then Punch on frame `at` on top of them.
			let mountFrame = -1;
			let pressed = false;
			let startedAt = -1;
			const events = run(
				sim,
				120,
				(t) => {
					if (t === 0) return makeInput(1, 0, Button.Grab);
					if (!pressed && me.action.kind === "pounceMount" && me.hitStop === 0 && me.action.frame >= at) {
						pressed = true;
						return makeInput(0, 0, Button.Punch);
					}
					return NEUTRAL;
				},
				idle,
				() => {
					if (me.action.kind === "pounceMount") mountFrame = me.action.frame;
					else if (me.action.kind === "attack" && startedAt < 0) startedAt = mountFrame;
				},
			);
			expect(of(events, "hit").map((h) => h.move)).toEqual(["pounce", "hailfall", "hailfall", "hailfall"]);
			// (A press before then is kept, and comes out on the first frame it can.)
			expect(startedAt, `pressed on frame ${at}`).toBe(Math.max(at, MOUNT_FROM));
			expect(them.action.kind === "knockdown" || them.action.kind === "getup").toBe(true);
		}
	});

	it("on top of someone no longer lying open, Punch is no Hailfall", async () => {
		const sim = await duel(3);
		const [me, them] = sim.fighters;
		const events = run(
			sim,
			60,
			(t) => {
				if (t === 0) return makeInput(1, 0, Button.Grab);
				return me.action.kind === "pounceMount" && t % 2 === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
			},
			idle,
			() => {
				if (them.action.kind === "knockdown") them.action.floorPunished = true;
			},
		);
		// (A press kept until the mount is over comes out as the usual jab, and misses them lying there.)
		expect(of(events, "attack").filter((e) => e.who === 0 && e.move === "hailfall")).toEqual([]);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["pounce"]);
	});
});

describe("strikes on the floor", () => {
	/**
	 * Kestrel (or `first`) `gap` metres from the other hero, who lies down
	 * open; `button` pressed at once. `struck` is their action just after the blow.
	 */
	async function floorStrike(button: number, gap = 1.3, first: Hero = "Kestrel") {
		const sim = await duel(gap, first);
		const [, them] = sim.fighters;
		knockDown(them);
		let struck: FighterState["action"] | null = null;
		const hp = them.hp;
		const events = run(
			sim,
			60,
			(t) => makeInput(0, 0, t === 0 ? button : 0),
			idle,
			() => {
				if (!struck && them.hp < hp) struck = { ...them.action };
			},
		);
		return { sim, events, struck: struck as FighterState["action"] | null };
	}

	it.each([
		["Gavel", Button.Punch, "gavel"],
		["Pestle", Button.Kick, "pestle"],
	] as const)("the %s keeps them down, punished there, and the floor takes it", async (_name, button, move) => {
		for (const first of ["Kestrel", "Basalt"] as const) {
			const { sim, events, struck } = await floorStrike(button, 1.3, first);
			const [me, them] = sim.fighters;
			const hits = of(events, "hit");
			expect(
				hits.map((h) => h.move),
				first,
			).toEqual([move]);
			expect(hits[0]?.damage).toBe(Math.round(units(MOVES[move].damage) * me.def.power));
			expect(hits[0]?.launch).toBe(false);
			// Down in a fresh knockdown from the blow, punished there.
			expect(struck?.kind).toBe("knockdown");
			expect(struck?.duration).toBe(KNOCKDOWN);
			expect(struck?.floorPunished).toBe(true);
			// The ground takes it, under them.
			const slam = of(events, "slam");
			expect(slam).toHaveLength(1);
			expect(Math.hypot((slam[0]?.point.x ?? 0) - them.pos.x, (slam[0]?.point.z ?? 0) - them.pos.z)).toBeLessThan(0.5);
		}
	});

	it("after a sweep, the Gavel lands on them where they lie", async () => {
		const sim = await duel(1.2, "Vesper");
		const [me, them] = sim.fighters;
		let pressed = false;
		const events = run(sim, 120, (t) => {
			// Back + Kick: Vesper's sweep; then Punch the moment they're lying open and she can act.
			if (t === 0) return makeInput(-1, 0, Button.Kick);
			if (!pressed && lyingOpen(them) && me.action.kind === "free") {
				pressed = true;
				return makeInput(0, 0, Button.Punch);
			}
			return NEUTRAL;
		});
		expect(of(events, "attack").map((e) => e.move)).toEqual(["sweep", "gavel"]);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["sweep", "gavel"]);
		expect(of(events, "slam")).toHaveLength(1);
	});

	it("Hailfall lands all three elbows, 8 frames apart, each keeping them down", async () => {
		for (const first of ["Kestrel", "Basalt"] as const) {
			const sim = await duel(3, first);
			const [me, them] = sim.fighters;
			const frames: number[] = [];
			const events = run(
				sim,
				120,
				(t) => {
					if (t === 0) return makeInput(1, 0, Button.Grab);
					return me.action.kind === "pounceMount" && t % 2 === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
				},
				// (Pressing to get up all the while they're down: the elbows come too fast for it.)
				(t) => makeInput(0, 0, t % 2 === 0 && them.action.kind !== "free" ? Button.Jump : 0),
				() => {
					if (me.action.kind === "attack" && me.hitStop > 0 && frames.at(-1) !== me.action.frame) {
						frames.push(me.action.frame);
					}
				},
			);
			const elbows = of(events, "hit").filter((h) => h.move === "hailfall");
			expect(elbows, first).toHaveLength(3);
			for (const e of elbows) {
				expect(e.damage).toBe(Math.round(units(MOVES.hailfall.damage) * me.def.power));
				expect(e.launch).toBe(false);
			}
			const start = MOVES.hailfall.startup;
			const every = MOVES.hailfall.hitEvery ?? 0;
			expect(frames).toEqual([start, start + every, start + 2 * every]);
			// One slam each, after the pounce's own.
			expect(of(events, "slam")).toHaveLength(4);
			expect(them.action.kind === "knockdown" ? them.action.floorPunished : true).toBe(true);
		}
	});

	/**
	 * Basalt lying down, punished there by `how` (or not), Kestrel free again
	 * beside them, and their knockdown long enough to try everything on them.
	 */
	async function punished(how: "gavel" | "pestle" | "hailfall" | null) {
		const sim = await duel(how === "hailfall" ? 3 : 1.3);
		const [me, them] = sim.fighters;
		if (how === "hailfall") {
			run(sim, 110, (t) =>
				t === 0
					? makeInput(1, 0, Button.Grab)
					: me.action.kind === "pounceMount" && t % 2 === 0
						? makeInput(0, 0, Button.Punch)
						: NEUTRAL,
			);
		} else {
			knockDown(them);
			if (how) run(sim, 50, (t) => makeInput(0, 0, t === 0 ? (how === "gavel" ? Button.Punch : Button.Kick) : 0));
		}
		expect(them.action.kind).toBe("knockdown");
		expect(Boolean(them.action.floorPunished)).toBe(how !== null);
		them.action.duration = 400;
		setAction(me, "free");
		me.airMoves = 0;
		return { sim, me, them, hp: them.hp };
	}

	it.each([["gavel"], ["pestle"], ["hailfall"]] as const)(
		"after the %s, no second floor strike, stomp, Millstone or leg smash lands in that knockdown",
		async (how) => {
			// A second floor strike: Punch and Kick beside them are the usual, and miss.
			const again = async (button: number) => {
				const { sim, me, them, hp } = await punished(how);
				me.pos.x = them.pos.x - 1.2;
				const events = run(sim, 40, (t) => makeInput(0, 0, t === 0 ? button : 0));
				expect(of(events, "attack").map((e) => e.move)).toEqual([button === Button.Punch ? "jab" : "frontKick"]);
				return hp - them.hp;
			};
			expect(await again(Button.Punch)).toBe(0);
			expect(await again(Button.Kick)).toBe(0);
			// A stomp, straight down beside them.
			const { sim: s1, me: m1, them: t1, hp: h1 } = await punished(how);
			airborne(m1, 3);
			m1.pos.x = t1.pos.x - 0.3;
			m1.pos.z = t1.pos.z;
			const stomp = run(s1, 30, (t) => makeInput(0, 0, t === 0 ? Button.Dodge : 0));
			expect(of(stomp, "stompImpact")).toHaveLength(1);
			expect(h1 - t1.hp).toBe(0);
			// The Millstone: Kick over them is the usual flying kick, and passes.
			const { sim: s2, me: m2, them: t2, hp: h2 } = await punished(how);
			airborne(m2, 2.5);
			m2.pos.x = t2.pos.x - 0.4;
			m2.pos.z = t2.pos.z;
			const mill = run(s2, 60, (t) => makeInput(0, 0, t === 0 ? Button.Kick : 0));
			expect(of(mill, "attack").map((e) => e.move)).toEqual(["flyingKick"]);
			expect(h2 - t2.hp).toBe(0);
			// A grab at their feet (lying on their back, their feet point the way they face).
			const { sim: s3, me: m3, them: t3 } = await punished(how);
			m3.pos.x = t3.pos.x + Math.sin(t3.facing) * 1.6;
			m3.pos.z = t3.pos.z + Math.cos(t3.facing) * 1.6;
			m3.facing = t3.facing + Math.PI;
			const grab = run(s3, 12, (t) => makeInput(0, 0, t === 0 ? Button.Grab : 0));
			expect(of(grab, "grabbed")).toHaveLength(0);
		},
	);

	it("before it, the same stomp and leg smash land (so the tests above mean something)", async () => {
		const { sim, me, them, hp } = await punished(null);
		airborne(me, 3);
		me.pos.x = them.pos.x - 0.3;
		run(sim, 30, (t) => makeInput(0, 0, t === 0 ? Button.Dodge : 0));
		expect(hp - them.hp).toBeGreaterThan(0);
		const { sim: s3, me: m3, them: t3 } = await punished(null);
		m3.pos.x = t3.pos.x + Math.sin(t3.facing) * 1.6;
		m3.pos.z = t3.pos.z + Math.cos(t3.facing) * 1.6;
		m3.facing = t3.facing + Math.PI;
		const grab = run(s3, 12, (t) => makeInput(0, 0, t === 0 ? Button.Grab : 0));
		expect(of(grab, "grabbed")).toHaveLength(1);
	});
});

describe("Skull Bell in the clinch (Tear while holding)", () => {
	it("lands on its 8th frame for 1.25 X, and lets them go dazed on their feet, a step back", async () => {
		for (const first of ["Kestrel", "Basalt"] as const) {
			const sim = await duel(1.2, first);
			const [me, them] = sim.fighters;
			let heldGap = 0;
			let frame = -1;
			let after: FighterState["action"] | null = null;
			let lay = false;
			const events = run(sim, 80, clinch(Button.Tear), idle, (t) => {
				if (t === PRESS - 1) heldGap = gapOf(sim);
				if (frame < 0 && them.hp < them.def.maxHp) {
					frame = me.action.frame;
					after = { ...them.action };
				}
				lay ||= !them.grounded || them.action.kind === "knockdown" || them.action.kind === "launched";
			});
			expect(
				of(events, "finish").map((e) => e.finish),
				first,
			).toEqual(["headbutt"]);
			const hits = of(events, "hit");
			expect(hits.map((h) => h.move)).toEqual(["headbutt"]);
			expect(hits[0]?.damage).toBe(Math.round(units(FINISHES.headbutt.damage) * me.def.power));
			expect(FINISHES.headbutt.damage).toBe(1.25);
			expect(frame).toBe(FINISHES.headbutt.impact);
			expect(FINISHES.headbutt.impact).toBe(8);
			const a = after as FighterState["action"] | null;
			expect(a?.kind).toBe("stunned");
			expect(a?.duration).toBe(CLINCH.daze);
			expect(CLINCH.daze).toBe(36);
			expect(lay).toBe(false);
			// Let go, and pushed back from where they were held.
			expect(gapOf(sim)).toBeGreaterThan(heldGap + 0.15);
			expect(gapOf(sim)).toBeGreaterThanOrEqual(me.def.radius + them.def.radius - 0.02);
		}
	});

	it("a blow on them while they're dazed is a counter-hit", async () => {
		const sim = await duel(1.2);
		const [me] = sim.fighters;
		let pressed = false;
		const events = run(sim, 90, (t) => {
			if (t <= PRESS) return clinch(Button.Tear)(t);
			if (!pressed && me.action.kind === "free") {
				pressed = true;
				return makeInput(0, 0, Button.Punch);
			}
			return NEUTRAL;
		});
		const jab = of(events, "hit").find((h) => h.move === "jab");
		expect(jab?.counter).toBe(true);
	});

	it("a second one within CLINCH.rest only staggers them; after it, dazes again", async () => {
		const sim = await duel(1.2);
		const [me, them] = sim.fighters;
		/** Grab and headbutt once Kestrel and they are both free to; what it left them in, and whether its hit said it dazed. */
		const again = () => {
			let start = -1;
			let left: FighterState["action"] | null = null;
			const hp = them.hp;
			const events = run(
				sim,
				90,
				(t) => {
					if (start < 0 && me.action.kind === "free" && them.action.kind === "free") start = t;
					if (start < 0) return NEUTRAL;
					return clinch(Button.Tear)(t - start);
				},
				idle,
				() => {
					if (!left && them.hp < hp) left = { ...them.action };
				},
			);
			const hits = of(events, "hit").filter((h) => h.move === "headbutt");
			expect(hits).toHaveLength(1);
			return { left: left as FighterState["action"] | null, dazed: hits[0]?.dazed === true };
		};
		const first = again();
		expect(first.left?.kind).toBe("stunned");
		expect(first.dazed).toBe(true);
		const second = again();
		expect(second.left?.kind).toBe("hitstun");
		expect(second.left?.duration).toBe(CLINCH.stagger);
		expect(second.dazed).toBe(false);
		expect(CLINCH.stagger).toBe(24);
		// Rested.
		run(sim, CLINCH.rest, idle);
		const third = again();
		expect(third.left?.kind).toBe("stunned");
		expect(third.dazed).toBe(true);
		expect(third.left?.duration).toBe(CLINCH.daze);
	});

	it("can knock them out", async () => {
		const sim = await duel(1.2);
		const [, them] = sim.fighters;
		them.hp = 10;
		const events = run(sim, 60, clinch(Button.Tear));
		expect(of(events, "ko")).toHaveLength(1);
		expect(them.koed).toBe(true);
		expect(sim.winner).toBe(0);
	});
});

/** Grab, and Clap: what landed, on which frames, what it left them in, how far off, and who was free first (ticks). */
async function own(first: Hero, guard = false) {
	const sim = await duel(1.2, first);
	const [me, them] = sim.fighters;
	const kind = OWN_FINISH[me.def.moveset];
	const frames: number[] = [];
	const lifted = { most: 0, near: 9 };
	let after: FighterState["action"] | null = null;
	let worn = 0;
	let [mine, theirs] = [-1, -1];
	const events = run(sim, 140, clinch(Button.Clap), guard ? () => makeInput(0, 0, Button.Block) : idle, (t) => {
		if (me.action.kind === kind && me.hitStop > 0 && frames.at(-1) !== me.action.frame) frames.push(me.action.frame);
		if (them.action.kind === "held" && me.action.kind === kind) lifted.near = Math.min(lifted.near, gapOf(sim));
		if (!after && them.action.kind !== "held" && t > PRESS) {
			after = { ...them.action };
			worn = them.guardWorn;
		}
		if (t <= PRESS) return;
		if (mine < 0 && me.action.kind === "free") mine = t;
		if (theirs < 0 && ["free", "guard"].includes(them.action.kind)) theirs = t;
	});
	return {
		sim,
		kind,
		frames,
		after: after as FighterState["action"] | null,
		worn,
		near: lifted.near,
		gap: gapOf(sim),
		first: theirs - mine,
		hits: of(events, "hit"),
		finishes: of(events, "finish").map((e) => e.finish),
	};
}

describe("each hero's own way of finishing a grab (Clap while holding)", () => {
	it("is a different one for each of them, and named as it", async () => {
		const ways = heroes().map((h) => OWN_FINISH[h.moveset]);
		expect(new Set(ways).size).toBe(heroes().length);
		for (const first of ["Kestrel", "Basalt", "Vesper"] as const) {
			const { finishes, hits, kind } = await own(first);
			expect(finishes, first).toEqual([kind]);
			expect(new Set(hits.map((h) => h.move)), first).toEqual(new Set([kind]));
			expect(hits.at(-1)?.ender, first).toBe(true);
		}
	});

	it("leaves whoever did it free first, but gives them no blow for nothing", async () => {
		for (const first of ["Kestrel", "Basalt", "Vesper"] as const) {
			const r = await own(first);
			expect(r.after?.kind, first).toBe("hitstun");
			expect(r.first, `${first}: ticks free before them`).toBeGreaterThan(0);
			// (Their guard's up before the quickest thing that reaches them from there lands.)
			const { startup } = MOVES[first === "Vesper" ? "lunge" : "jab"];
			expect(r.first, `${first}: ticks free before them`).toBeLessThan(startup + 4);
		}
	});

	it("Stone Vice: held close, squeezed twice for 1 X each, and set down with half their guard gone", async () => {
		const r = await own("Basalt", true);
		const [me, them] = r.sim.fighters;
		expect(r.frames).toEqual([...VICE.squeezes]);
		expect(r.hits.map((h) => h.damage)).toEqual(
			VICE.squeezes.map(() => Math.round(units(FINISHES.vice.damage) * me.def.power)),
		);
		// Closer than anyone's held for anything else, and no closer than two bodies can be drawn chest to chest.
		expect(r.near).toBeLessThan(0.45);
		expect(r.near).toBeGreaterThan(0.25);
		expect(r.after?.duration).toBe(VICE.stun);
		expect(r.worn).toBeCloseTo(GUARD.holds * VICE.guard, 5);
		// They end up right in front of him, on their feet.
		expect(them.grounded).toBe(true);
		expect(r.gap).toBeLessThan(1.6);
	});

	it("Long Farewell: one blow, and they end up where Vesper's lunge reaches them and nothing of theirs reaches her", async () => {
		const r = await own("Vesper");
		expect(r.frames).toEqual([FINISHES.farewell.impact]);
		expect(r.after?.duration).toBe(FAREWELL.stun);
		expect(r.gap).toBeGreaterThan(2.6);
		expect(r.gap).toBeLessThan(3.6);
		// Pressed as soon as she's free, the lunge gets there.
		const sim = await duel(1.2, "Vesper");
		const [me] = sim.fighters;
		let pressed = false;
		const events = run(sim, 120, (t) => {
			if (t <= PRESS) return clinch(Button.Clap)(t);
			if (!pressed && me.action.kind === "free") {
				pressed = true;
				return makeInput(1, 0, Button.Punch);
			}
			return NEUTRAL;
		});
		expect(of(events, "hit").map((h) => h.move)).toEqual(["farewell", "lunge"]);
	});

	it("can knock them out, in his arms too", async () => {
		for (const first of ["Kestrel", "Basalt", "Vesper"] as const) {
			const sim = await duel(1.2, first);
			const [me, them] = sim.fighters;
			them.hp = 10;
			const events = run(sim, 90, clinch(Button.Clap));
			expect(of(events, "ko"), first).toHaveLength(1);
			expect(them.koed, first).toBe(true);
			expect(me.action.kind, first).toBe("free");
			expect(them.action.kind, first).toBe("ko");
		}
	});
});

describe("Piston Knees (Clap while holding: Kestrel's)", () => {
	it("three knees on frames 8, 16 and 24 for 0.6 X each, then a shove into a 20-frame stagger", async () => {
		{
			const first = "Kestrel";
			const sim = await duel(1.2, first);
			const [me, them] = sim.fighters;
			const frames: number[] = [];
			let after: FighterState["action"] | null = null;
			let heldGap = 0;
			let lay = false;
			const events = run(sim, 100, clinch(Button.Clap), idle, (t) => {
				if (t === PRESS - 1) heldGap = gapOf(sim);
				if (me.action.kind === "knees" && me.hitStop > 0 && frames.at(-1) !== me.action.frame) {
					frames.push(me.action.frame);
				}
				if (!after && them.action.kind !== "held" && t > PRESS) after = { ...them.action };
				lay ||= !them.grounded || them.action.kind === "knockdown" || them.action.kind === "launched";
			});
			expect(
				of(events, "finish").map((e) => e.finish),
				first,
			).toEqual(["knees"]);
			const knees = of(events, "hit").filter((h) => h.move === "knees");
			expect(knees.map((h) => h.move)).toEqual(["knees", "knees", "knees"]);
			expect(frames).toEqual([...CLINCH.knees]);
			expect(CLINCH.knees).toEqual([8, 16, 24]);
			for (const k of knees) expect(k.damage).toBe(Math.round(units(FINISHES.knees.damage) * me.def.power));
			expect(FINISHES.knees.damage).toBe(0.6);
			// The last ends it.
			expect(knees.map((k) => k.ender)).toEqual([false, false, true]);
			const a = after as FighterState["action"] | null;
			expect(a?.kind).toBe("hitstun");
			expect(a?.duration).toBe(CLINCH.shoveStun);
			expect(CLINCH.shoveStun).toBe(20);
			expect(lay).toBe(false);
			// Shoved off, further than they were held.
			expect(gapOf(sim)).toBeGreaterThan(heldGap + 0.25);
		}
	});

	it("is one combo of three, which pays its bonus", async () => {
		const sim = await duel(1.2);
		const events = run(sim, 100, clinch(Button.Clap));
		const knees = of(events, "hit").filter((h) => h.move === "knees");
		expect(knees.map((k) => k.combo)).toEqual([1, 2, 3]);
		const end = of(events, "comboEnd").find((e) => e.hits === 3);
		const raw = knees.reduce((s, k) => s + k.damage, 0);
		expect(end?.damage).toBe(raw);
		expect(end?.bonus).toBeGreaterThan(0);
	});

	it("leaves the knee-er free first, with them still in reach of a kick", async () => {
		const sim = await duel(1.2);
		const [me] = sim.fighters;
		let pressed = false;
		const events = run(sim, 120, (t) => {
			if (t <= PRESS) return clinch(Button.Clap)(t);
			if (!pressed && me.action.kind === "free") {
				pressed = true;
				return makeInput(0, 0, Button.Kick);
			}
			return NEUTRAL;
		});
		const kick = of(events, "hit").find((h) => h.move === "frontKick");
		expect(kick).toBeDefined();
		expect(kick?.launch).toBe(false);
	});
});

describe("Wall Drive (Dodge while holding)", () => {
	/** Kestrel at `at` holding Basalt `gap` m along `dir` (unit, [x, z]), facing them; Dodge with the stick at `stick`. */
	async function drive(opts: {
		at?: readonly [number, number];
		dir?: readonly [number, number];
		stick?: readonly [number, number];
		city?: boolean;
		ticks?: number;
		victim?: Script;
		each?: (sim: Sim, t: number) => void;
	}) {
		const at = opts.at ?? [0, 0];
		const dir = opts.dir ?? [1, 0];
		const sim = await place(at, [at[0] + dir[0] * 1.2, at[1] + dir[1] * 1.2], "Kestrel", opts.city);
		const events = run(sim, opts.ticks ?? 120, clinch(Button.Dodge, opts.stick ?? [0, 0]), opts.victim, (t) =>
			opts.each?.(sim, t),
		);
		return { sim, events };
	}

	it("turns to the way the stick points, no more than 0.3 rad a frame, and runs that way", async () => {
		// (Facing +x: a quarter turn, 0.93 rad, 2.5 rad, and a half turn: the wind-up has time for all of it.)
		for (const stick of [
			[0, 1],
			[0.6, -0.8],
			[-0.8, 0.6],
			[-1, 0],
		] as const) {
			let fastest = 0;
			let ran = { x: 0, z: 0 };
			let from = { x: 0, z: 0 };
			const { sim, events } = await drive({
				stick,
				ticks: 60,
				each: (s, t) => {
					const g = s.fighters[0];
					if (g.action.kind === "drive") fastest = Math.max(fastest, Math.abs(angleDelta(g.prevFacing, g.facing)));
					if (t === PRESS + DRIVE.windup + 1) from = { x: g.pos.x, z: g.pos.z };
					if (t === PRESS + DRIVE.windup + 11) ran = { x: g.pos.x - from.x, z: g.pos.z - from.z };
				},
			});
			expect(of(events, "finish").map((e) => e.finish)).toEqual(["drive"]);
			expect(fastest, `stick ${stick}`).toBeLessThanOrEqual(DRIVE.turn + 1e-6);
			expect(DRIVE.turn).toBeLessThanOrEqual(0.3);
			// Ten frames of running, at its speed, the stick's way.
			const len = Math.hypot(ran.x, ran.z);
			expect(len).toBeCloseTo((DRIVE.speed * 10) / 60, 1);
			expect((ran.x * stick[0] + ran.z * stick[1]) / len).toBeGreaterThan(0.99);
			void sim;
		}
	});

	it("with the stick let go, it goes the way the grabber faces", async () => {
		let dirX = 0;
		const { events } = await drive({
			ticks: 40,
			each: (s, t) => {
				if (t === PRESS + DRIVE.windup + 10) dirX = s.fighters[0].vel.x;
			},
		});
		expect(of(events, "finish").map((e) => e.finish)).toEqual(["drive"]);
		expect(dirX).toBeCloseTo(DRIVE.speed, 3);
	});

	it("carries them in front, facing the driver", async () => {
		let checked = 0;
		await drive({
			stick: [0, 1],
			ticks: 70,
			each: (s) => {
				const [g, v] = s.fighters;
				if (g.action.kind !== "drive" || g.action.frame < DRIVE.windup + 2 || v.action.kind !== "held") return;
				const fx = Math.sin(g.facing);
				const fz = Math.cos(g.facing);
				const dx = v.pos.x - g.pos.x;
				const dz = v.pos.z - g.pos.z;
				// Ahead of them, and not off to the side.
				expect(dx * fx + dz * fz).toBeGreaterThan(0.45);
				expect(Math.abs(dx * fz - dz * fx)).toBeLessThan(0.15);
				expect(Math.abs(angleDelta(v.facing, g.facing + Math.PI))).toBeLessThan(0.05);
				checked++;
			},
		});
		expect(checked).toBeGreaterThan(20);
	});

	it("with nothing in the way, a tackle: down for 52 frames, 1.5 X, the driver on top, and Hailfall can follow", async () => {
		const sim = await place([-0.6, 0], [0.6, 0]);
		const [me, them] = sim.fighters;
		let downFor = 0;
		let mounted = false;
		const events = run(
			sim,
			160,
			(t) => {
				if (t <= PRESS) return clinch(Button.Dodge)(t);
				return me.action.kind === "pounceMount" && t % 2 === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
			},
			idle,
			() => {
				if (!downFor && them.action.kind === "knockdown") downFor = them.action.duration;
				mounted ||= me.action.kind === "pounceMount";
			},
		);
		const hits = of(events, "hit");
		expect(hits.map((h) => h.move)).toEqual(["drive", "hailfall", "hailfall", "hailfall"]);
		expect(hits[0]?.damage).toBe(Math.round(units(DRIVE.tackle) * me.def.power));
		expect(DRIVE.tackle).toBe(1.5);
		expect(downFor).toBe(DRIVE.down);
		expect(DRIVE.down).toBe(52);
		expect(mounted).toBe(true);
		// The tackle's slam, then each elbow's.
		expect(of(events, "slam")).toHaveLength(4);
		expect(of(events, "knockdown").map((e) => e.who)).toEqual([1]);
		// Run all the way: the length of its run at its speed, near enough.
		expect(them.pos.x).toBeGreaterThan(0.6 + (DRIVE.speed * DRIVE.run) / 60 - 1);
		expect(POUNCE.mount).toBeGreaterThan(MOUNT_FROM);
	});

	it("into a boundary wall: let go into it, 1 X and the slam, the wall cracked, and back off it to the driver", async () => {
		// The test arena's east wall is at x = 30.
		const sim = await place([24.4, 0], [25.6, 0]);
		const [me, them] = sim.fighters;
		const seen: string[] = [];
		const events = run(sim, 200, clinch(Button.Dodge), idle, () => {
			if (seen.at(-1) !== them.action.kind) seen.push(them.action.kind);
		});
		const hits = of(events, "hit");
		expect(hits.map((h) => h.move)).toEqual(["drive", "wallSlam"]);
		expect(hits[0]?.damage).toBe(Math.round(units(DRIVE.damage) * me.def.power));
		expect(DRIVE.damage).toBe(1);
		expect(hits[1]?.damage).toBeGreaterThan(0);
		expect(of(events, "wallCrack")).toHaveLength(1);
		expect((of(events, "wallCrack")[0]?.point.x ?? 0) > 29).toBe(true);
		// (The driver's right there: see WALL_BACK. From further off, they'd be left dazed.)
		expect(of(events, "offWall").map((e) => e.who)).toEqual([1]);
		expect(of(events, "dazed")).toHaveLength(0);
		expect(seen.slice(0, 4)).toEqual(["free", "held", "launched", "knockdown"]);
		// The driver ran on behind them, and never into the wall.
		expect(me.pos.x).toBeGreaterThan(25.6);
		expect(me.pos.x).toBeLessThan(30 - me.def.radius + 0.01);
	});

	it("into a building's wall: through it, and the driver runs on after them", async () => {
		// The kiosk's front wall is at z = -18.5. (Off x = 0, the line between two of its chunks: see the report.)
		let standing = 0;
		let released = { x: 0, z: 0 };
		let after = 0;
		let lastZ = 0;
		const { sim, events } = await drive({
			at: [0.3, -13],
			dir: [0, -1],
			stick: [0, -1],
			city: true,
			ticks: 90,
			each: (s, t) => {
				const d = s.destruction;
				if (!d) throw new Error("no buildings");
				if (t === 0) for (let i = 0; i < d.count; i++) if (d.state(i) === INTACT) standing++;
				const g = s.fighters[0];
				if (s.fighters[1].action.kind === "launched" && released.z === 0) released = { x: g.pos.x, z: g.pos.z };
				if (released.z !== 0 && g.action.kind === "drive" && g.pos.z < lastZ - 1e-4) after++;
				lastZ = g.pos.z;
			},
		});
		const [me, them] = sim.fighters;
		const d = sim.destruction;
		if (!d) throw new Error("no buildings");
		let now = 0;
		for (let i = 0; i < d.count; i++) if (d.state(i) === INTACT) now++;
		expect(of(events, "hit").map((h) => h.move)).toEqual(["drive", "wallSlam"]);
		expect(of(events, "smash").filter((e) => e.chunks > 0).length).toBeGreaterThanOrEqual(1);
		expect(now).toBeLessThan(standing);
		// Through and inside.
		expect(them.pos.z).toBeLessThan(-19.2);
		// The driver ran on after letting go, toward the hole.
		// (Until they're down just ahead of the driver: not on top of them.)
		expect(after).toBeGreaterThan(4);
		expect(me.pos.z).toBeLessThan(released.z - 0.3);
	});

	it("into a car: it's dented and shoved, and they're hurt by it", async () => {
		// The red car parked at (12.5, -5.5), side on: its near side is at x = 11.55.
		let car = -1;
		let from = { x: 0, z: 0 };
		let health = 0;
		const { sim, events } = await drive({
			at: [5, -5.5],
			city: true,
			ticks: 90,
			each: (s, t) => {
				const props = s.props;
				if (!props || t > 0) return;
				for (let i = 0; i < props.count; i++) {
					const p = props.position(i);
					if (props.kind(i) === "car" && Math.hypot(p.x - 12.5, p.z + 5.5) < 0.5) car = i;
				}
				from = { ...props.position(car) };
				health = props.health(car);
			},
		});
		const props = sim.props;
		if (!props) throw new Error("no props");
		expect(car).toBeGreaterThanOrEqual(0);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["drive", "wallSlam"]);
		expect(of(events, "propHit").map((e) => e.prop)).toContain(car);
		expect(props.health(car)).toBeLessThan(health);
		expect(props.position(car).x).toBeGreaterThan(from.x + 0.02);
	});
});

describe("breaking free", () => {
	const FINISHED_WITH = {
		throw: Button.Punch,
		takedown: Button.Kick,
		hurl: Button.Grab,
		"super hurl": Button.Jump,
		headbutt: Button.Tear,
		own: Button.Clap,
		drive: Button.Dodge,
	};

	/**
	 * One grabs the other and presses `finish` so many ticks after the catch, and the one held presses Grab so many
	 * ticks after it. Did they break free, and before anything had landed on them?
	 */
	async function held(by: 0 | 1, finish: number, finishAt: number, breakAt: number, hero?: Hero): Promise<boolean> {
		const sim = await place([-0.6, 0], [0.6, 0], hero);
		const grabber = sim.fighters[by];
		const other = sim.fighters[1 - by] as FighterState;
		grabber.super = 1;
		let caught = -1;
		let struck = false;
		let broke = false;
		for (let t = 0; t < 60 && !broke; t++) {
			const since = caught < 0 ? -1 : t - caught;
			const grabs = t === 0 ? makeInput(0, 0, Button.Grab) : since === finishAt ? makeInput(0, 0, finish) : NEUTRAL;
			const breaks = since === breakAt ? makeInput(0, 0, Button.Grab) : NEUTRAL;
			sim.step(by === 0 ? [grabs, breaks] : [breaks, grabs]);
			for (const e of sim.drainEvents()) {
				if (e.type === "hit") struck = true;
				if (e.type === "grabBreak") broke = true;
			}
			if (caught < 0 && other.action.kind === "held") caught = t + 1;
		}
		expect(caught).toBeGreaterThan(0);
		if (broke) expect(struck).toBe(false);
		return broke;
	}

	it("works out of every finish till its first blow lands, or the time's up; the same whoever is holding whom", async () => {
		const window = GRAB.catchStop + GRAB.breakWindow;
		for (const [name, button] of Object.entries(FINISHED_WITH)) {
			for (const finishAt of [0, 4, 8, 14]) {
				// (A finish pressed in the catch's freeze starts as that ends.)
				const starts = Math.max(finishAt, GRAB.catchStop);
				// The headbutt and the first of a hero's own land before the time's up, if they're started soon enough.
				const till = (by: 0 | 1) => {
					const first = name === "headbutt" ? name : name === "own" ? OWN_FINISH[PAIRS.Kestrel[by].moveset] : null;
					return Math.min(window, first ? starts + FINISHES[first].impact + 1 : 99);
				};
				for (let breakAt = 0; breakAt < window + 4; breakAt++) {
					const what = `${name} pressed ${finishAt} ticks after the catch, Grab ${breakAt} after it`;
					expect(await held(0, button, finishAt, breakAt), `${what} (player 1 holding)`).toBe(breakAt < till(0));
					expect(await held(1, button, finishAt, breakAt), `${what} (player 2 holding)`).toBe(breakAt < till(1));
				}
			}
		}
	});
});

describe("the clinch replays exactly", () => {
	it.each([
		["Kestrel", ["knees", "knees", "knees"]],
		["Basalt", ["vice", "vice"]],
		["Vesper", ["farewell"]],
	] as [Hero, OwnFinish[]][])(
		"Skull Bell, %s's own, a drive and Hailfall give the same fight every time",
		async (hero, theirs) => {
			const play = async () => {
				const sim = await place([20, 0], [21.2, 0], hero);
				const [me] = sim.fighters;
				let start = 0;
				let step = 0;
				const plan = [Button.Tear, Button.Clap, Button.Dodge];
				const events = run(sim, 600, (t) => {
					// Each finish in turn, once both are free (and back within reach of them); then elbows if on top.
					if (me.action.kind === "pounceMount") return makeInput(0, 0, t % 2 ? Button.Punch : 0);
					if (
						step < plan.length &&
						me.action.kind === "free" &&
						sim.fighters[1].action.kind === "free" &&
						t > start + PRESS
					) {
						if (gapOf(sim) > 1.6) return makeInput(1, 0, 0);
						start = t;
						step++;
					}
					const b = plan[step - 1];
					if (b === undefined) return NEUTRAL;
					const k = t - start;
					return k === 0 ? makeInput(0, 0, Button.Grab) : k === PRESS ? makeInput(1, 0, b) : NEUTRAL;
				});
				const hits = of(events, "hit").map((h) => h.move);
				return { hash: sim.hash(), hits };
			};
			const first = await play();
			expect(first.hits).toEqual(["headbutt", ...theirs, "drive", "hailfall", "hailfall", "hailfall"]);
			expect((await play()).hash).toBe(first.hash);
		},
	);
});
