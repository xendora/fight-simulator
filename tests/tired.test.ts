import { afterEach, describe, expect, it } from "vitest";
import type { Step } from "../src/anim/gait";
import { type FighterDef, heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { DrawnPair } from "./support/drawn";
import { everyone } from "./support/everyone";
import { ON_IT, Prints, soles } from "./support/feet";

/** How it's going shows on them (`SPENT` in src/anim/animator.ts, `LIMP` in gait.ts): from half their health down. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Player 1 with this share of their health left, long enough for it to show, and the other one this far off along +z. */
async function field(def: FighterDef, left: number, apart = 9) {
	const arena = plainArena();
	arena.spawns = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: apart },
	];
	const sim = await Sim.create({ arena, fighters: [def, heroes()[0] as FighterDef] });
	sims.push(sim);
	const pair = new DrawnPair(sim, arena);
	const [me, them] = sim.fighters;
	me.hp = me.def.maxHp * left;
	const step = (input = NEUTRAL) => {
		sim.step([input, NEUTRAL]);
		pair.pose();
	};
	for (let t = 0; t < 240; t++) step();
	/** Put back in the middle, with room to go. */
	const back = (z: number) => {
		me.pos.x = me.prevPos.x = 0;
		me.pos.z = me.prevPos.z = z;
		them.pos.z = them.prevPos.z = z + 60;
		for (let t = 0; t < 12; t++) step();
	};
	return { sim, pair, me, step, back };
}

/** Standing there for so long: how they were, tick by tick. */
async function stood(def: FighterDef, left: number, ticks = 300) {
	const { pair, step } = await field(def, left);
	const out: { head: Vec3; chest: Vec3; pelvis: Vec3; fistL: Vec3; fistR: Vec3 }[] = [];
	for (let t = 0; t < ticks; t++) {
		step();
		const { head, chest, pelvis, fistL, fistR } = pair.joints[0];
		out.push(structuredClone({ head, chest, pelvis, fistL, fistR }));
	}
	return out;
}
const mean = (l: readonly number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);

describe("nearly done", () => {
	it("they stand lower and bent, their hands down, for anybody; and with half their health or more there's nothing to see", async () => {
		for (const def of everyone()) {
			const fresh = await stood(def, 1, 120);
			const half = await stood(def, 0.5, 120);
			for (const [t, a] of fresh.entries()) {
				const b = half[t] as typeof a;
				for (const k of ["head", "fistL", "fistR"] as const)
					expect(Math.hypot(a[k].x - b[k].x, a[k].y - b[k].y, a[k].z - b[k].z), `${def.name}, ${t}`).toBeLessThan(1e-6);
			}
			const done = await stood(def, 0.08, 120);
			const of = (js: typeof fresh) => ({
				head: mean(js.map((j) => j.head.y)),
				hands: mean(js.map((j) => (j.fistL.y + j.fistR.y) / 2)),
				bent: mean(js.map((j) => Math.atan2(j.chest.z - j.pelvis.z, j.chest.y - j.pelvis.y))),
			});
			const [a, b] = [of(fresh), of(done)];
			expect(a.head - b.head, `${def.name}: the head`).toBeGreaterThan(0.045);
			expect(((b.bent - a.bent) * 180) / Math.PI, `${def.name}: bent`).toBeGreaterThan(9);
			// (One or two of the named opponents have their hands low as it is.)
			if (heroes().includes(def)) expect(a.hands - b.hands, `${def.name}: the hands`).toBeGreaterThan(0.2);
		}
	});

	it("they breathe quicker and harder", async () => {
		for (const def of heroes()) {
			// (Their hands go up and down with it: how often they come up past the middle, and how far.)
			const breath = async (left: number) => {
				const at = (await stood(def, left, 600)).map((j) => j.chest.z - j.pelvis.z);
				const slow = at.map((_, i) => mean(at.slice(Math.max(0, i - 6), i + 7)));
				const middle = mean(slow);
				let ups = 0;
				for (let i = 1; i < slow.length; i++)
					if ((slow[i - 1] as number) < middle && (slow[i] as number) >= middle) ups++;
				return ups / (slow.length / 60);
			};
			expect(await breath(0.05), def.name).toBeGreaterThan(0.65);
			expect(await breath(0.05), def.name).toBeGreaterThan(1.5 * (await breath(1)));
		}
	});

	it("they limp, with a foot on the ground still where it was put; at a third of their health they don't yet", async () => {
		for (const def of heroes()) {
			for (const [pace, held] of [
				[0.3, 0],
				[1, 0],
				[1, Button.Dodge],
			] as const) {
				const run = async (left: number) => {
					const { sim, pair, step, back } = await field(def, left);
					back(-14);
					const prints = new Prints();
					const down: [tick: number, foot: 0 | 1][] = [];
					/** How far over to their left the head is of the hips, with each foot under them. */
					const over: [number[], number[]] = [[], []];
					for (let t = 0; t < (pace < 1 ? 220 : 110); t++) {
						step(makeInput(0, pace, held));
						const steps = pair.steps().filter((s) => s.who === 0);
						if (t < 40) continue;
						const at = soles(pair, sim);
						prints.look(at);
						// (Which foot it was: the one that's there.)
						const off = (s: Step, i: 0 | 1) => Math.hypot(at[i].x - s.at.x, at[i].z - s.at.z);
						for (const s of steps) down.push([t, off(s, 0) < off(s, 1) ? 0 : 1]);
						const j = pair.joints[0];
						for (const i of [0, 1] as const)
							if (at[i].y < ON_IT && at[i ? 0 : 1].y >= ON_IT) over[i].push(j.head.x - j.pelvis.x);
					}
					/** From a left foot coming down to the right, against from the right to the left. */
					const gaps: [number[], number[]] = [[], []];
					for (const [n, [t, foot]] of down.entries()) {
						const next = down[n + 1];
						if (next && next[1] !== foot) gaps[foot].push(next[0] - t);
					}
					return { prints, uneven: mean(gaps[0]) / mean(gaps[1]), over: mean(over[0]) - mean(over[1]) };
				};
				const what = `${def.name}, ${pace}${held ? ", sprinting" : ""}`;
				const fresh = await run(0.3);
				const lame = await run(0.05);
				expect(fresh.uneven, what).toBeGreaterThan(0.8);
				expect(fresh.uneven, what).toBeLessThan(1.25);
				expect(lame.uneven, what).toBeGreaterThan(1.25);
				// (Down on that side, over the leg they're sparing.)
				expect(lame.over - fresh.over, `${what}: over to that side`).toBeGreaterThan(0.03);
				expect(lame.prints.slides.length, what).toBeGreaterThanOrEqual(2);
				expect(Math.max(...lame.prints.slides), `${what}: a foot slid`).toBeLessThan(0.025);
			}
		}
	});

	it("what they strike with gets where it always did", async () => {
		for (const def of heroes()) {
			for (const button of [Button.Punch, Button.Kick]) {
				const strike = async (left: number) => {
					const { sim, pair, step } = await field(def, left, 1.3);
					step(makeInput(0, 0, button));
					let nearest = Number.POSITIVE_INFINITY;
					let hit = false;
					for (let t = 0; t < 20 && !hit; t++) {
						step();
						hit = sim.drainEvents().some((e) => e.type === "hit");
						const j = pair.joints[0];
						nearest = Math.max(j.fistL.z, j.fistR.z, j.ankleL.z, j.ankleR.z);
					}
					expect(hit).toBe(true);
					return nearest;
				};
				expect(Math.abs((await strike(0.05)) - (await strike(1))), def.name).toBeLessThan(0.03);
			}
		}
	});
});
