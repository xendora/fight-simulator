import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { CAUSES } from "../src/content/coach";
import { GUARD } from "../src/content/flow";
import { LESSONS, type Lesson, type LessonCheck } from "../src/content/lessons";
import { SITUATIONS } from "../src/content/situations";
import { LESSON_PAUSE, LessonRun } from "../src/progress/lesson";
import { DUMMY_MODES, TrainingDummy } from "../src/sim/ai/trainingDummy";
import type { SimEvent } from "../src/sim/events";
import type { FighterState } from "../src/sim/fighter";
import { guardGone } from "../src/sim/guard";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Player 1, as far as a lesson looks: where they are, and whether they're on the ground. */
const me = (x: number, z: number, grounded = true) => ({ pos: { x, y: 0, z }, grounded }) as unknown as FighterState;
const at = (title: string) => {
	const run = new LessonRun();
	while (run.lesson && run.lesson.title !== title) run.next();
	return run;
};
const hit = (move: string, combo = 1, attacker: 0 | 1 = 0) =>
	({ type: "hit", attacker, victim: 1 - attacker, move, combo }) as unknown as SimEvent;

describe("the guided first fight", () => {
	it("teaches every button, and ends with a parry, a throw and a super hurl among them", () => {
		const checks = LESSONS.map((l) => l.check);
		for (const c of [
			"punch",
			"kick",
			"block",
			"parry",
			"dodge",
			"jump",
			"throw",
			"thing",
			"tear",
			"clap",
			"breakOut",
			"superHurl",
		] as const)
			expect(checks).toContain(c);
		expect(checks.at(-1)).toBe("superHurl");
		// (Each says what to press, in the keys as they're set: no key written in by hand.)
		for (const l of LESSONS)
			for (const say of [l.say, ...Object.values(l.own ?? {})]) expect(say).not.toMatch(/\b[JKILUN]\b|Shift|Space/);
	});

	it("counts only what the player does, and what the lesson asks for", () => {
		const punch = at("Punch");
		const p = me(0, 0);
		expect(punch.watch([hit("frontKick"), hit("jab", 1, 1)], p)).toBe(null);
		expect(punch.watch([hit("jab")], p)).toBe("counted");
		expect(punch.watch([hit("cross", 2), hit("hook", 3)], p)).toBe("done");
		const kick = at("Kick");
		kick.watch([hit("jab")], p);
		expect(kick.count).toBe(0);
		kick.watch([hit("frontKick")], p);
		expect(kick.count).toBe(1);
		const string = at("A string");
		string.watch([hit("jab", 1), hit("cross", 2)], p);
		expect(string.count).toBe(0);
		expect(string.watch([hit("hook", 3)], p)).toBe("done");
		const parry = at("Parry");
		expect(parry.watch([{ type: "parry", attacker: 0, victim: 1 } as unknown as SimEvent], p)).toBe(null);
		expect(parry.watch([{ type: "parry", attacker: 1, victim: 0 } as unknown as SimEvent], p)).toBe("done");
		const out = at("Break out");
		expect(out.watch([{ type: "burst", who: 1 } as unknown as SimEvent], p)).toBe(null);
		expect(out.watch([{ type: "burst", who: 0 } as unknown as SimEvent], p)).toBe("counted");
		expect(out.watch([{ type: "burst", who: 0 } as unknown as SimEvent], p)).toBe("done");
		const thing = at("Pick up and throw");
		expect(thing.watch([hit("jab"), hit("hipThrow"), hit("thrownProp", 1, 1)], p)).toBe(null);
		expect(thing.watch([hit("thrownProp")], p)).toBe("done");
		for (const move of ["swing", "explosion"]) expect(at("Pick up and throw").watch([hit(move)], p)).toBe("done");
		const hurl = at("Super hurl");
		expect(hurl.watch([{ type: "superHurl", who: 0 } as unknown as SimEvent], p)).toBe("done");
	});

	it("counts metres walked, and jumps as they come down (a soft landing is no event)", () => {
		const walk = at("Move");
		for (let x = 0; x <= 3.5; x += 0.5) walk.watch([], me(x, 0));
		expect(walk.count).toBe(3);
		walk.watch([], me(4.2, 0));
		expect(walk.doneFor).toBe(0);
		const jump = at("Jump");
		for (const grounded of [true, false, false, true, true, false, true]) jump.watch([], me(0, 0, grounded));
		expect(jump.doneFor).toBe(0);
	});

	it("shows a lesson done for a moment, then moves on; and is over after the last", () => {
		const run = new LessonRun();
		for (let x = 0; x <= 5; x++) run.watch([], me(x, 0));
		expect(run.doneFor).toBe(0);
		expect(run.update(LESSON_PAUSE / 2)).toBe(false);
		expect(run.update(LESSON_PAUSE)).toBe(true);
		expect(run.lesson?.title).toBe("Punch");
		while (!run.over) run.next();
		expect(run.lesson).toBe(null);
	});

	it("there's something to pick up and throw where the lessons are, and going by what's pointed out is enough", async () => {
		const sim = await Sim.create({ arena: cityArena(), seed: 1 });
		sims.push(sim);
		const dummy = new TrainingDummy(1);
		const run = at("Pick up and throw");
		dummy.mode = run.lesson?.dummy ?? "stand";
		const [p1, p2] = sim.fighters;
		for (let t = 0; t < 60 * 20 && run.doneFor !== 0; t++) {
			let p = NEUTRAL;
			// (To what it points out; Grab once it says that would pick it up; and Kick with it overhead.)
			const there = sim.liftable(p1, 14);
			const at = there < 0 ? null : sim.props?.position(there);
			if (p1.action.kind === "carry") p = makeInput(0, 0, Button.Kick);
			else if (sim.liftable(p1) >= 0) p = makeInput(0, 0, Button.Grab);
			else if (at) {
				const d = Math.hypot(at.x - p1.pos.x, at.z - p1.pos.z);
				p = makeInput((at.x - p1.pos.x) / d, (at.z - p1.pos.z) / d, 0);
			}
			sim.step([t % 2 === 0 || p.moveX || p.moveZ ? p : NEUTRAL, dummy.think(p2, p1)]);
			run.watch(sim.drainEvents(), p1);
		}
		expect(run.doneFor).toBe(0);
	});

	it("the dummy to break out of throws three punches run together, and that's long enough to do it in", async () => {
		const arena = testArena();
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: 3 },
		];
		const sim = await Sim.create({ arena, seed: 2, rules: { freeSuper: true } });
		sims.push(sim);
		const dummy = new TrainingDummy(2);
		dummy.mode = "string";
		const run = at("Break out");
		const longest = { combo: 0, outs: 0 };
		/** A beginner: they notice the second blow of a string, and take a quarter of a second to press for it. */
		let press = -1;
		for (let t = 0; t < 60 * 25 && run.doneFor !== 0; t++) {
			const [p1, p2] = sim.fighters;
			sim.step([t === press ? makeInput(0, 0, Button.Block | Button.Grab) : NEUTRAL, dummy.think(p2, p1)]);
			const events = sim.drainEvents();
			for (const e of events) {
				if (e.type === "hit" && e.victim === 0) {
					longest.combo = Math.max(longest.combo, e.combo);
					if (e.combo === 2) press = t + 15;
				}
				if (e.type === "burst") longest.outs++;
			}
			run.watch(events, p1);
		}
		expect(run.doneFor).toBe(0);
		expect(longest.outs).toBeGreaterThanOrEqual(2);
	});

	it("the dummy the lessons block, parry and dodge against walks up and throws one punch every two seconds", async () => {
		const arena = testArena();
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: 5 },
		];
		const sim = await Sim.create({ arena, seed: 2 });
		sims.push(sim);
		const dummy = new TrainingDummy(2);
		dummy.mode = "jab";
		const punches: number[] = [];
		for (let t = 0; t < 60 * 9; t++) {
			const [p1, p2] = sim.fighters;
			sim.step([NEUTRAL, dummy.think(p2, p1)]);
			for (const e of sim.drainEvents()) if (e.type === "attack" && e.who === 1) punches.push(sim.tick);
		}
		const [p1, p2] = sim.fighters;
		expect(Math.hypot(p1.pos.x - p2.pos.x, p1.pos.z - p2.pos.z)).toBeLessThan(2);
		expect(punches.length).toBeGreaterThanOrEqual(3);
		expect(punches.length).toBeLessThanOrEqual(4);
		for (let i = 1; i < punches.length; i++)
			expect((punches[i] as number) - (punches[i - 1] as number)).toBeGreaterThan(100);
	});
});

/** Somebody at a drill, each tick: how it stands, and `go`: the stick that share of the way at the dummy, and these buttons. */
interface Now {
	me: Readonly<FighterState>;
	dummy: Readonly<FighterState>;
	d: number;
	events: readonly SimEvent[];
	go: (toward: number, buttons?: number) => InputFrame;
}
type Player = (now: Now) => InputFrame;

const { Punch, Kick, Grab, Block, Dodge } = Button;

/** How many ticks in a row something has been so. */
const ticksOf = () => {
	let n = 0;
	return (so: boolean) => {
		n = so ? n + 1 : 0;
		return n;
	};
};

/** Up to the dummy, and there these over and over: so many ticks of these buttons, and of the stick at it (or away). */
const upClose = (...steps: [ticks: number, buttons: number, toward?: number][]): Player => {
	let at = 0;
	const played = steps.flatMap((s) => Array.from({ length: s[0] }, () => s));
	return ({ d, go }) => {
		if (at === 0 && d > 1.6) return go(1);
		const [, buttons, toward = 0] = played[at] as [number, number, number?];
		at = (at + 1) % played.length;
		return go(toward, buttons);
	};
};

/** A string on the dummy, up close: each button as the blow before it lands. */
const string = (...buttons: number[]): Player => {
	let [at, since] = [0, 99];
	return ({ d, events, go }) => {
		since++;
		if (events.some((e) => e.type === "hit" && e.attacker === 0)) since = 0;
		else if (since > 40) [at, since] = [0, 0];
		if (at === 0 && d > 1.5) return go(1);
		if (since === 2) at++;
		return go(0, since > 2 && since < 6 ? (buttons[at - 1] ?? 0) : 0);
	};
};

/** Someone doing what each drill (or situation) says, no quicker than a person is. */
const DOES: Partial<Record<LessonCheck, () => Player>> = {
	block: () => (now) => now.go(0, Block),
	stopAndBlock: () => upClose([4, Punch], [9, 0], [4, Punch], [8, 0], [64, Block], [1, 0]),
	strikeAndGo: () => upClose([4, Punch], [9, 0], [4, Punch], [9, 0], [4, Dodge, -1], [70, 0]),
	hitBack: () => {
		// (Their guard up, till a quarter of a second after they've felt one on it.)
		let since = 99;
		return ({ events, go }) => {
			since = events.some((e) => e.type === "block" && e.victim === 0) ? 0 : since + 1;
			return go(0, since < 13 || since > 30 ? Block : since > 15 && since < 20 ? Punch : 0);
		};
	},
	throw: () => {
		const [up, holding] = [ticksOf(), ticksOf()];
		return ({ me, dummy, d, go }) => {
			const held = holding(me.action.kind === "hold");
			if (held) return go(0, held % 8 < 3 ? Punch : 0);
			const seen = up(dummy.action.kind === "guard");
			return d > 1.4 ? go(1) : go(0, seen > 15 && seen % 40 < 3 ? Grab : 0);
		};
	},
	getAway: () => {
		const winding = ticksOf();
		return ({ dummy, go }) => {
			const seen = winding(dummy.action.kind === "attack" && dummy.action.charging === true);
			return seen > 14 && seen < 19 ? go(-1, Dodge) : go(0);
		};
	},
	leaveGuard: () => {
		// (Behind their guard; and a fifth of a second after it has gone orange, away.)
		const low = ticksOf();
		return ({ me, go }) => {
			const seen = low(guardGone(me) >= GUARD.low);
			return seen > 12 && seen < 24 ? go(-1, seen % 6 < 3 ? Dodge : 0) : go(0, Block);
		};
	},
	breakFree: () => {
		const caught = ticksOf();
		return ({ me, go }) => {
			const felt = caught(me.action.kind === "held");
			return go(0, felt > 8 && felt < 12 ? Grab : 0);
		};
	},
	recover: () => {
		const flying = ticksOf();
		return ({ me, go }) => {
			const felt = flying(me.action.kind === "launched");
			return go(0, felt > 14 && felt < 19 ? Dodge : 0);
		};
	},
	dashAndBlock: () => {
		// Off to a few metres; in on a dash; and a tenth of a second into that, their guard up.
		let doing: "back" | "in" = "back";
		let [t, dashed] = [0, 0];
		return ({ me, d, go }) => {
			t++;
			if (doing === "back" && d > 5.5) [doing, t, dashed] = ["in", 0, 0];
			else if (doing === "in" && t > 70) doing = "back";
			if (doing === "back") return go(-1);
			if (me.action.kind === "dash" || dashed > 0) dashed++;
			return t < 4 ? go(1, Dodge) : dashed > 5 ? go(0, Block) : go(1);
		};
	},
	parrySecond: () => {
		// (Behind their guard; and a fifth of a second after they've felt the first on it, pressed again.)
		let since = 99;
		return ({ events, go }) => {
			since = since > 60 && events.some((e) => e.type === "block" && e.victim === 0) ? 0 : since + 1;
			return go(0, since < 12 ? 0 : Block);
		};
	},
	punishWhirlwind: () => punishes(14),
	meetRising: () => meets(36, 0),
};

/** Behind their guard for all of the string; and from so many ticks after they've felt the last of it, tapping Punch. */
const punishes = (after: number): Player => {
	let since = 99;
	return ({ events, go }) => {
		since = events.some((e) => e.type === "block" && e.victim === 0 && e.move === "whirlwindKick") ? 0 : since + 1;
		if (since > 70) return go(0, Block);
		return go(0, since >= after && (since - after) % 9 < 4 ? Punch : 0);
	};
};

/** Down with the dummy, up to it, and a punch: so many ticks after they've seen it start to get up, or to its feet. */
const meets = (rising: number, up: number): Player => {
	const down = string(Punch, Punch, Kick, Kick);
	const [seen, stands] = [ticksOf(), ticksOf()];
	let fell = false;
	return (now) => {
		const { dummy, d, go } = now;
		const k = dummy.action.kind;
		const [r, s] = [seen(k === "getup"), stands(fell && k !== "getup" && k !== "knockdown" && k !== "launched")];
		if (k === "knockdown") fell = true;
		if (!fell) return down(now);
		if (rising > 0 ? r >= rising && r < rising + 4 : s >= up && s < up + 4) return go(0, Punch);
		if (s > 60) fell = false;
		return d > 1.4 ? go(1) : go(0);
	};
};

/** ...and someone going on with what had been beating them. */
const MASHES = () => upClose([3, Punch], [6, 0]);
const GUARDS = () => (now: Now) => now.go(0, Block);
const STANDS = () => () => NEUTRAL;
const DOESNT: Partial<Record<LessonCheck, () => Player>> = {
	block: STANDS,
	stopAndBlock: MASHES,
	strikeAndGo: MASHES,
	hitBack: MASHES,
	throw: MASHES,
	getAway: GUARDS,
	leaveGuard: GUARDS,
	breakFree: GUARDS,
	recover: STANDS,
	dashAndBlock: () => {
		let t = 0;
		return ({ go }) => (t++ % 100 > 50 ? go(-1) : go(1, t % 26 < 4 ? Dodge : 0));
	},
	// (The guard kept up; the punch a quarter of a second late; and swinging once it's seen to be on its feet.)
	parrySecond: GUARDS,
	punishWhirlwind: () => punishes(45),
	meetRising: () => meets(0, 12),
};

describe("the drills for what beat them, and the situations", () => {
	const drills = [...new Set(Object.values(CAUSES).map((c) => c.drill))];
	/** (One of the situations is a drill.) */
	const all: readonly Lesson[] = [
		...drills,
		...SITUATIONS.filter((s) => !drills.some((d) => d.check === s.check && d.dummy === s.dummy)),
	];

	/** A drill played, for so many seconds or till it's done: how long that took (null: it wasn't), and what went on. */
	async function drilled(drill: Lesson, player: Player, seconds: number) {
		const sim = await Sim.create({ arena: testArena(), seed: 5, rules: { refillHealth: true } });
		sims.push(sim);
		const dummy = new TrainingDummy(5);
		dummy.mode = drill.dummy;
		const run = new LessonRun([drill]);
		const [p1, p2] = sim.fighters;
		const all: SimEvent[] = [];
		let events: readonly SimEvent[] = [];
		for (let t = 0; t < seconds * 60; t++) {
			const [dx, dz] = [p2.pos.x - p1.pos.x, p2.pos.z - p1.pos.z];
			const d = Math.hypot(dx, dz);
			const go = (toward: number, buttons = 0) => makeInput((dx / d) * toward, (dz / d) * toward, buttons);
			const mine = player({ me: p1, dummy: p2, d, events, go });
			run.look(sim.tick, p2);
			sim.step([mine, dummy.think(p2, p1)]);
			events = sim.drainEvents();
			all.push(...events);
			run.watch(events, p1);
			if (run.doneFor === 0) return { took: t / 60, events: all, run };
		}
		return { took: null, events: all, run };
	}

	it.each(all.map((d) => [d.title, d] as const))(
		"%s: done by someone who does as it says, and never by one who goes on as they were",
		async (_title, drill) => {
			const { took, events, run } = await drilled(drill, (DOES[drill.check] as () => Player)(), 20);
			expect(took).not.toBeNull();
			// (It's a thing to have got the hang of, not a trial.)
			expect(took).toBeLessThan(12);
			// (The dummy has the one thing to do, and never turns the player's own blows aside.)
			expect(events.some((e) => e.type === "parry" && e.victim === 1)).toBe(false);
			expect(events.some((e) => e.type === "ko")).toBe(false);
			// And that's all of it: there's no next one.
			expect(run.update(LESSON_PAUSE + 0.1)).toBe(true);
			expect(run.over).toBe(true);
			const { took: never, run: still } = await drilled(drill, (DOESNT[drill.check] as () => Player)(), 20);
			expect(never).toBeNull();
			expect(still.count).toBe(0);
		},
	);

	it("say what to press as the lessons do, by its action's name; and training's number keys don't choose their dummies", () => {
		for (const drill of all) {
			expect(drill.say).not.toMatch(/\b[JKILUN]\b|Shift|Space/);
			expect(drill.say).toMatch(/\{\w+\}/);
			expect(DUMMY_MODES.includes(drill.dummy), drill.title).toBe(drill.dummy === "stand");
		}
	});

	it("one thing has to come straight after another, and counts once: a hit in between, and it doesn't", () => {
		const on = (check: LessonCheck) => new LessonRun([drills.find((d) => d.check === check) as Lesson]);
		const p = me(0, 0);
		const e = (type: string, tick: number, more: object) => ({ type, tick, ...more }) as unknown as SimEvent;
		const punch = (tick: number) => e("attack", tick, { who: 0, move: "jab" });
		const blocked = (tick: number) => e("block", tick, { attacker: 1, victim: 0 });
		const struck = (tick: number) => e("hit", tick, { attacker: 1, victim: 0, move: "jab", combo: 1 });
		const stop = on("stopAndBlock");
		// A blow blocked out of nowhere isn't it, nor is a second one on the same guard.
		stop.watch([blocked(10), punch(100), blocked(130), blocked(145)], p);
		expect(stop.count).toBe(1);
		stop.watch([punch(200), struck(210), blocked(220)], p);
		expect(stop.count).toBe(1);
		// (Long after it, it's nothing to do with it.)
		stop.watch([punch(300), blocked(400)], p);
		expect(stop.count).toBe(1);
		stop.watch([punch(500), blocked(530), punch(560), blocked(590)], p);
		expect(stop.doneFor).toBe(0);
		// A dodge away, not a duck, and not one out of nowhere.
		const go = on("strikeAndGo");
		const dodge = (tick: number, duck = false) => e("dodge", tick, { who: 0, duck });
		go.watch([dodge(10), punch(100), dodge(110, true), dodge(120), dodge(150)], p);
		expect(go.count).toBe(1);
	});
});
