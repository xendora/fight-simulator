import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { LESSONS } from "../src/content/lessons";
import { LESSON_PAUSE, LessonRun } from "../src/progress/lesson";
import { TrainingDummy } from "../src/sim/ai/trainingDummy";
import type { SimEvent } from "../src/sim/events";
import type { FighterState } from "../src/sim/fighter";
import { NEUTRAL } from "../src/sim/input";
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
		for (const c of ["punch", "kick", "block", "parry", "dodge", "jump", "throw", "tear", "clap", "superHurl"] as const)
			expect(checks).toContain(c);
		expect(checks.at(-1)).toBe("superHurl");
		// (Each says what to press, in the keys as they're set: no key written in by hand.)
		for (const l of LESSONS) expect(l.say).not.toMatch(/\b[JKILUN]\b|Shift|Space/);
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
