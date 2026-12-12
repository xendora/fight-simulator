import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { units } from "../src/content/damage";
import { FINISHES, HIP_THROW, HURL } from "../src/content/grabs";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function fight(city: boolean, a: [number, number], b: [number, number]): Promise<Sim> {
	const arena = city ? cityArena() : testArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

/** Grab, then finish with a button a moment after the catch. Returns the events and how fast the victim ever went. */
function grabThen(sim: Sim, finish: number, ticks = 200): { events: SimEvent[]; fastest: number } {
	const events: SimEvent[] = [];
	let fastest = 0;
	let caught = -1;
	for (let t = 0; t < ticks; t++) {
		let input: InputFrame = NEUTRAL;
		if (t === 0) input = makeInput(0, 0, Button.Grab);
		if (caught >= 0 && t === caught + 14) input = makeInput(0, 0, finish);
		sim.step([input, NEUTRAL]);
		for (const e of sim.drainEvents()) {
			events.push(e);
			if (e.type === "grabbed") caught = t;
		}
		const v = sim.fighters[1];
		fastest = Math.max(fastest, Math.hypot(v.vel.x, v.vel.z));
	}
	return { events, fastest };
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

const intact = (sim: Sim) => {
	const d = sim.destruction;
	let n = 0;
	for (let i = 0; i < (d?.count ?? 0); i++) if (d?.state(i) === INTACT) n++;
	return n;
};

describe("the hurl", () => {
	it("Grab again while holding lets them go far harder than a throw: they fly a long way and slide on", async () => {
		const thrown = await fight(false, [-0.6, 0], [0.6, 0]);
		const hip = grabThen(thrown, Button.Punch);
		const hipFar = Math.hypot(thrown.fighters[1].pos.x - thrown.fighters[0].pos.x, thrown.fighters[1].pos.z);

		const hurled = await fight(false, [-0.6, 0], [0.6, 0]);
		const hurl = grabThen(hurled, Button.Grab);
		const hurlFar = Math.hypot(hurled.fighters[1].pos.x - hurled.fighters[0].pos.x, hurled.fighters[1].pos.z);

		expect(hip.fastest).toBeLessThan(HIP_THROW.speed.fwd * 1.3);
		expect(hurl.fastest).toBeGreaterThan(HURL.speed.fwd * 0.85);
		expect(hipFar).toBeLessThan(5);
		expect(hurlFar).toBeGreaterThan(9);
		// Both are thrown the same way (over the hip: behind the thrower).
		expect(Math.sign(hurled.fighters[1].pos.x - hurled.fighters[0].pos.x)).toBe(
			Math.sign(thrown.fighters[1].pos.x - thrown.fighters[0].pos.x),
		);
		// In the open a hurl does less than a throw: just the coming down.
		const dealt = (events: SimEvent[]) => of(events, "hit").reduce((s, e) => s + e.damage, 0);
		expect(dealt(hurl.events)).toBe(units(HURL.damage));
		expect(dealt(hip.events)).toBe(units(FINISHES.throw.damage));
		// And they end up down, having come to a stop.
		expect(hurled.fighters[1].action.kind).toMatch(/knockdown|getup|free/);
		expect(Math.hypot(hurled.fighters[1].vel.x, hurled.fighters[1].vel.z)).toBeLessThan(0.5);
	});

	it("into a building they go through the wall, and it costs them more than a throw would", async () => {
		// Facing away from the kiosk (its front wall is at z = -18.5) with the opponent in front: over the hip is into it.
		const sim = await fight(true, [0, -16.4], [0, -15.2]);
		const walls = intact(sim);
		const hp = sim.fighters[1].hp;
		const { events } = grabThen(sim, Button.Grab, 260);
		const smashes = of(events, "smash").filter((e) => e.chunks > 0);
		expect(smashes.length).toBeGreaterThanOrEqual(1);
		expect(intact(sim)).toBeLessThan(walls - 2);
		const hits = of(events, "hit");
		expect(hits.some((e) => e.move === "wallSlam")).toBe(true);
		expect(hits.some((e) => e.move === "throw")).toBe(true);
		// The wall's share is by how fast they hit it; the whole comes to more than a hip throw's slam.
		const lost = hp - sim.fighters[1].hp;
		expect(lost).toBeGreaterThan(units(FINISHES.throw.damage));
		// They were carried into (or right through) the kiosk.
		expect(sim.fighters[1].pos.z).toBeLessThan(-18.5);
	});

	it("plays out the same every time", async () => {
		const play = async () => {
			const sim = await fight(true, [0, -16.4], [0, -15.2]);
			grabThen(sim, Button.Grab, 260);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});
