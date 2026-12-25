import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { units } from "../src/content/damage";
import { heroes } from "../src/content/fighters";
import { SPRINT } from "../src/content/flow";
import { MOVES, STARTERS, startersOf } from "../src/content/moves";
import { runBoost } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { runUp } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

type Hit = Extract<SimEvent, { type: "hit" }>;

/** Player 1 at −x, the other `gap` metres along +x, on the clear line down the middle of the test arena. */
async function apart(gap: number, from = -26): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: from, y: 0, z: 0 },
		{ x: from + gap, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

/**
 * Run at them (sprinting, or not) and press a button once within `reach`.
 * Returns the hits that landed, and how long the sprint was when it was pressed.
 */
function runIn(sim: Sim, sprint: boolean, button: number, reach = 1.6): { hits: Hit[]; ran: number } {
	const [me, them] = sim.fighters;
	const hits: Hit[] = [];
	let pressed = -1;
	let ran = 0;
	for (let t = 0; t < 600; t++) {
		const dist = them.pos.x - me.pos.x;
		let input = pressed >= 0 ? NEUTRAL : makeInput(1, 0, sprint ? Button.Dodge : 0);
		if (pressed < 0 && dist <= reach && me.action.kind === "free") {
			ran = me.sprint;
			input = makeInput(1, 0, button);
			pressed = t;
		}
		sim.step([input, NEUTRAL]);
		for (const e of sim.drainEvents()) if (e.type === "hit" && e.attacker === 0) hits.push(e);
		if (pressed >= 0 && t > pressed + 90) break;
	}
	return { hits, ran };
}

describe("sprinting", () => {
	it("Dodge held with the stick pushed: a dodge first, then a run well faster than their own", async () => {
		const sim = await apart(50);
		const [me] = sim.fighters;
		const kinds = new Set<string>();
		let fastest = 0;
		for (let t = 0; t < 90; t++) {
			sim.step([makeInput(1, 0, Button.Dodge), NEUTRAL]);
			kinds.add(me.action.kind);
			if (me.action.kind === "free") fastest = Math.max(fastest, me.vel.x);
		}
		expect(kinds.has("dodge")).toBe(true);
		expect(fastest).toBeCloseTo(me.def.runSpeed * SPRINT.speed, 1);
		expect(me.sprint).toBeGreaterThan(30);
		// Letting go of Dodge: back to their own pace, and the run-up is lost a moment later.
		for (let t = 0; t < 40; t++) sim.step([makeInput(1, 0, 0), NEUTRAL]);
		expect(me.vel.x).toBeCloseTo(me.def.runSpeed, 1);
		expect(me.sprint).toBe(0);
	});

	it("needs the stick: Dodge held standing still is only the dodge", async () => {
		const sim = await apart(50);
		const [me] = sim.fighters;
		for (let t = 0; t < 80; t++) sim.step([makeInput(0, 0, Button.Dodge), NEUTRAL]);
		expect(me.sprint).toBe(0);
		expect(Math.hypot(me.vel.x, me.vel.z)).toBeLessThan(0.5);
	});

	it("the strike at the end of a run does more, the longer the run was", async () => {
		const walked = runIn(await apart(8), false, Button.Punch);
		const short = runIn(await apart(12), true, Button.Punch);
		const long = runIn(await apart(40), true, Button.Punch);
		const base = walked.hits[0];
		const some = short.hits[0];
		const most = long.hits[0];
		if (!base || !some || !most) throw new Error("a strike missed");
		// Walked in, it's the ordinary strike, with nothing of a run in it; off a run, the running one.
		expect(base.move).toBe(startersOf("kestrel").ground.Punch.toward);
		expect(base.runUp).toBeUndefined();
		expect(walked.ran).toBe(0);
		expect(some.move).toBe(STARTERS.run.Punch);
		expect(most.move).toBe(STARTERS.run.Punch);
		const [kestrel] = heroes();
		const plain = units(MOVES[STARTERS.run.Punch].damage) * kestrel.power;

		// A short run: part of the bonus, in step with how long it was.
		expect(short.ran).toBeGreaterThan(SPRINT.from);
		expect(short.ran).toBeLessThan(SPRINT.full);
		expect(some.runUp).toBeCloseTo(short.ran / SPRINT.full, 5);
		expect(some.damage).toBe(Math.round(plain * (1 + (SPRINT.damage - 1) * (short.ran / SPRINT.full))));
		// The longest run: the whole of it, and no more however far they came.
		expect(long.ran).toBeGreaterThan(SPRINT.full);
		expect(most.runUp).toBe(1);
		expect(most.damage).toBe(Math.round(plain * SPRINT.damage));
		expect(most.strength).toBeGreaterThan(some.strength);
		// And it knocks them off their feet, where a short one only shoves them.
		expect(base.launch).toBe(false);
		expect(some.launch).toBe(false);
		expect(most.launch).toBe(true);
	});

	it("only the first strike carries it", async () => {
		const sim = await apart(40);
		const [me, them] = sim.fighters;
		const hits: Hit[] = [];
		let presses = 0;
		for (let t = 0; t < 700 && hits.length < 2; t++) {
			const dist = them.pos.x - me.pos.x;
			let input = presses === 0 ? makeInput(1, 0, Button.Dodge) : NEUTRAL;
			// The run-up strike, then (once free again, and they're back on their feet) another from where they stand.
			const theyStand = them.action.kind === "free" && them.grounded;
			if (me.action.kind === "free" && dist <= 1.6 && (presses === 0 || (theyStand && t % 2 === 0))) {
				input = makeInput(presses === 0 ? 1 : 0, 0, Button.Punch);
				presses++;
			} else if (presses > 0 && me.action.kind === "free" && dist > 1.6) {
				input = makeInput(1, 0, 0);
			}
			sim.step([input, NEUTRAL]);
			for (const e of sim.drainEvents()) if (e.type === "hit" && e.attacker === 0) hits.push(e);
		}
		expect(hits.length).toBe(2);
		expect(hits[0]?.runUp).toBe(1);
		expect(hits[1]?.runUp).toBeUndefined();
	});

	it("is lost if nothing comes of it", async () => {
		const sim = await apart(50);
		const [me] = sim.fighters;
		for (let t = 0; t < 100; t++) sim.step([makeInput(1, 0, Button.Dodge), NEUTRAL]);
		expect(runUp(me)).toBeGreaterThan(0.5);
		// Stopped: still good for a few frames...
		for (let t = 0; t < SPRINT.keep - 2; t++) sim.step([NEUTRAL, NEUTRAL]);
		expect(runUp(me)).toBeGreaterThan(0.5);
		// ...and then gone.
		for (let t = 0; t < 4; t++) sim.step([NEUTRAL, NEUTRAL]);
		expect(runUp(me)).toBe(0);
	});

	it("a jump keeps it: a flying kick off a run carries the run", async () => {
		const sim = await apart(30);
		const [me, them] = sim.fighters;
		const hits: Hit[] = [];
		let kicked = false;
		for (let t = 0; t < 400 && hits.length === 0; t++) {
			const dist = them.pos.x - me.pos.x;
			// Dodge stays held throughout, as a player's finger would be: a hop as they close (Jump tapped), and
			// the kick on the way down.
			let buttons = Button.Dodge;
			if (dist < 4.4 && dist > 3.9 && me.grounded) buttons |= Button.Jump;
			else if (!me.grounded && !kicked && dist < 2.6) {
				buttons |= Button.Kick;
				kicked = true;
			}
			const input = makeInput(1, 0, buttons);
			sim.step([input, NEUTRAL]);
			for (const e of sim.drainEvents()) if (e.type === "hit" && e.attacker === 0) hits.push(e);
		}
		expect(kicked).toBe(true);
		expect(hits[0]?.move).toBe("flyingKick");
		expect(hits[0]?.runUp).toBeGreaterThan(0.5);
	});

	it("a pounce off a run hits harder too", async () => {
		const plain = runIn(await apart(9), false, Button.Grab, 4);
		const ran = runIn(await apart(40), true, Button.Grab, 4);
		const a = plain.hits.find((e) => e.move === "pounce");
		const b = ran.hits.find((e) => e.move === "pounce");
		if (!a || !b) throw new Error("a pounce missed");
		expect(b.runUp).toBe(1);
		expect(b.damage).toBe(Math.round(a.damage * runBoost(1).damage));
	});
});
