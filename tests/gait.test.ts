import { afterEach, describe, expect, it } from "vitest";
import { strideAt } from "../src/anim/gait";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { DrawnPair } from "./support/drawn";
import { between, Prints, soles } from "./support/feet";

/** How their feet carry them (src/anim/gait.ts): what's on the ground stays where it was put. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const DEG = Math.PI / 180;

/** Player 1 in the middle, facing along +z, the other one nine metres off that way (or round them, by the tick). */
async function field(def: FighterDef) {
	const sim = await Sim.create({
		arena: plainArena(),
		fighters: [def, heroes()[0] === def ? heroes()[1] : heroes()[0]],
	});
	sims.push(sim);
	const pair = new DrawnPair(sim, sim.arena);
	const [me, them] = sim.fighters;
	const start = (x: number, z: number) => {
		me.pos.x = me.prevPos.x = x;
		me.pos.z = me.prevPos.z = z;
		me.facing = me.prevFacing = 0;
	};
	/** A tick, with the other one kept that far off, this far round from +z (degrees). */
	const step = (input = NEUTRAL, round = 0) => {
		them.pos.x = them.prevPos.x = me.pos.x + 9 * Math.sin(round * DEG);
		them.pos.z = them.prevPos.z = me.pos.z + 9 * Math.cos(round * DEG);
		sim.step([input, NEUTRAL]);
		pair.pose();
	};
	return { sim, pair, me, them, start, step };
}

const WAYS = [0, 45, 90, 180, 270] as const;
const mean = (l: readonly number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);

describe("a foot on the ground", () => {
	for (const def of heroes()) {
		it(`stays where it was put, at any pace and whichever way ${def.name} goes`, async () => {
			for (const [pace, held] of [
				[0.3, 0],
				[1, 0],
				[1, Button.Dodge],
			] as const) {
				for (const way of WAYS) {
					const what = `${pace}${held ? ", sprinting" : ""}, ${way} degrees`;
					const { sim, pair, start, step } = await field(def);
					const s = Math.sin(way * DEG);
					const c = Math.cos(way * DEG);
					// (As much room as there is, the way they're going.)
					start(-12 * s, -12 * c);
					for (let t = 0; t < 12; t++) step();
					const prints = new Prints();
					let shins = Number.POSITIVE_INFINITY;
					for (let t = 0; t < 95; t++) {
						step(makeInput(s * pace, c * pace, held));
						// (A sprint starts with a dodge, which is looked at below.)
						if (t < 36) continue;
						prints.look(soles(pair, sim));
						shins = Math.min(shins, between(pair.joints[0], ["kneeL", "ankleL"], ["kneeR", "ankleR"]));
					}
					expect(prints.slides.length, what).toBeGreaterThanOrEqual(2);
					expect(mean(prints.slides), what).toBeLessThan(0.012);
					expect(Math.max(...prints.slides), what).toBeLessThan(0.025);
					// (Two shins are 11 cm through: any nearer and the one's in the other.)
					expect(shins, what).toBeGreaterThan(0.11);
				}
			}
		});
	}

	it("stays put while they turn, walking round somebody and standing in front of them", async () => {
		for (const def of heroes()) {
			for (const [x, z] of [
				[0, 0.4],
				[0.4, 0],
				[0, 0],
			] as const) {
				const what = `${def.name}, ${x}, ${z}`;
				const { sim, pair, me, start, step } = await field(def);
				start(0, 0);
				for (let t = 0; t < 12; t++) step();
				const prints = new Prints();
				for (let t = 0; t < 150; t++) {
					const c = Math.cos(me.facing);
					const s = Math.sin(me.facing);
					step(makeInput(x * c + z * s, z * c - x * s, 0), 2 * t);
					prints.look(soles(pair, sim));
				}
				// (It steps round, and doesn't turn like a figure on a stand.)
				expect(prints.slides.length, what).toBeGreaterThan(5);
				expect(mean(prints.slides), what).toBeLessThan(0.015);
				expect(Math.max(...prints.slides), what).toBeLessThan(0.05);
			}
		}
	});

	it("is on its sole or its toes however low their knee comes over it, backing round somebody at a sprint", async () => {
		// (With the shin more than 72 degrees over, the foot once turned right over for a frame, and back.)
		for (const def of heroes()) {
			for (const [way, turning] of [
				[135, -3],
				[180, 3],
			] as const) {
				const what = `${def.name}, ${way} degrees`;
				const { sim, pair, start, step } = await field(def);
				start(0, 0);
				const prints = new Prints();
				for (let t = 0; t < 110; t++) {
					const round = (turning * t) / 60 / DEG;
					const to = (round + way) * DEG;
					step(t < 12 ? NEUTRAL : makeInput(Math.sin(to), Math.cos(to), Button.Dodge), round);
					if (t >= 36) prints.look(soles(pair, sim));
				}
				expect(prints.slides.length, what).toBeGreaterThan(3);
				expect(Math.max(...prints.all()), what).toBeLessThan(0.03);
			}
		}
	});
});

describe("getting along", () => {
	it("is on top of the ground, whichever way they sprint over it", async () => {
		// (On a line like this one the physics once let them into it, by a third of a metre.)
		for (const def of heroes()) {
			for (const way of [45, 225]) {
				const { me, start, step } = await field(def);
				const s = Math.sin(way * DEG);
				const c = Math.cos(way * DEG);
				start(-15 * s, -15 * c);
				for (let t = 0; t < 110; t++) {
					step(makeInput(t < 12 ? 0 : s, t < 12 ? 0 : c, Button.Dodge));
					expect(me.pos.y, `${def.name}, ${way} degrees, ${t}`).toBeGreaterThan(0.005);
				}
			}
		}
	});

	it("is by longer strides the faster they go, and never more than five steps a second at a run", async () => {
		for (const def of heroes()) {
			const { motion } = def.look;
			expect(strideAt(2, motion)).toBeLessThan(strideAt(5, motion));
			expect(strideAt(5, motion)).toBeLessThan(strideAt(12, motion));
			const { pair, me, start, step } = await field(def);
			start(0, -12);
			let steps = 0;
			let ticks = 0;
			for (let t = 0; t < 130; t++) {
				step(makeInput(0, t < 12 ? 0 : 1, 0));
				if (t < 40 || me.pos.z > 18) continue;
				steps += pair.steps().filter((s) => s.who === 0).length;
				ticks++;
			}
			const often = (60 * steps) / ticks;
			expect(often, def.name).toBeGreaterThan(3.4);
			expect(often, def.name).toBeLessThan(5);
		}
	});

	it("ends with their weight going on over their feet, and coming back", async () => {
		for (const def of heroes()) {
			// (Against one who only stood there: what's left is what the stop did.)
			const head = async (runs: boolean) => {
				const { sim, pair, me, start, step } = await field(def);
				start(0, -8);
				const at: number[] = [];
				let stopped = -1;
				for (let t = 0; t < 130; t++) {
					step(makeInput(0, runs && t >= 12 && t < 60 ? 1 : 0, 0));
					if (stopped < 0 && t >= 60 && Math.hypot(me.vel.x, me.vel.z) < 0.05) stopped = t;
					at.push(pair.joints[0].head.z);
				}
				sims.splice(sims.indexOf(sim), 1);
				sim.dispose();
				return { at, stopped };
			};
			const ran = await head(true);
			const stood = await head(false);
			const off = ran.at.map((z, t) => z - (stood.at[t] as number)).slice(ran.stopped);
			expect(Math.min(...off), def.name).toBeLessThan(-0.05);
			expect(Math.max(...off), def.name).toBeGreaterThan(0.02);
			for (const [t, z] of off.entries()) if (t > 30) expect(Math.abs(z), `${def.name}, ${t}`).toBeLessThan(0.012);
		}
	});
});

describe("a dodge", () => {
	it("is a leap: off the ground, and down on one foot and then the other, which stay there", async () => {
		for (const def of heroes()) {
			for (const way of [90, 180, 270]) {
				const what = `${def.name}, ${way} degrees`;
				const { sim, pair, me, start, step } = await field(def);
				start(0, 0);
				// (Stood long enough to have settled on their feet.)
				for (let t = 0; t < 12; t++) step();
				const prints = new Prints();
				const down: number[] = [];
				for (let t = 0; t < 24; t++) {
					step(t === 0 ? makeInput(Math.sin(way * DEG), Math.cos(way * DEG), Button.Dodge) : NEUTRAL);
					prints.look(soles(pair, sim));
					for (const _ of pair.steps().filter((s) => s.who === 0)) down.push(t);
				}
				expect(me.action.kind, what).toBe("free");
				expect(prints.up, what).toBeGreaterThanOrEqual(4);
				expect(prints.high, what).toBeGreaterThan(0.1 * bodyScale(def));
				expect(Math.max(...prints.all()), what).toBeLessThan(0.05);
				expect(down.length, what).toBeGreaterThanOrEqual(2);
				expect((down[1] as number) - (down[0] as number), what).toBeGreaterThanOrEqual(3);
			}
		}
	});
});
