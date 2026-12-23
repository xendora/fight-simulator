import { afterEach, describe, expect, it } from "vitest";
import { CLEAR_TOLERANCE } from "../src/anim/clearance";
import type { Flourish, FlourishKey, FlourishMark } from "../src/anim/flourish";
import { libraryOf } from "../src/anim/library";
import { type ArenaDef, testArena } from "../src/content/arena";
import { cityArena, STARTS } from "../src/content/city";
import { type FighterDef, heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { MATCH } from "../src/match";
import { frameShot } from "../src/render/director";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { type Body, DrawnPair } from "./support/drawn";
import { everyone } from "./support/everyone";
import { Prints, soles } from "./support/feet";
import { WHOLE_ROUNDS } from "./support/limits";

/**
 * How everybody comes in as a match is called, and what they do having won one (src/anim/flourish.ts and ownFlourishes.ts):
 * only to look at, and over as soon as there's anything else to do.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** From a round's being called till the fight starts, in ticks. */
const INTRO = Math.round((MATCH.announce + MATCH.ready) * 60);
/** On their guard: no hand, hip or head further than this from where it'd be with none of it (m); nor a foot than this, which stays where it was put down till it's well out of place. */
const AS_GOOD_AS = 0.06;
const STEP = 0.2;
/** Coming in where there's room, nobody has to be moved further than this out of anything (m). */
const MOVED = 0.35;

const [kestrel, basalt] = heroes() as [FighterDef, FighterDef];
const apart = (a: Readonly<Vec3>, b: Readonly<Vec3>) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

async function stage(fighters: [FighterDef, FighterDef], arena: ArenaDef = plainArena(), at?: ArenaDef["spawns"]) {
	arena.spawns = at ?? [
		{ x: 0, y: 0, z: -3 },
		{ x: 0, y: 0, z: 3 },
	];
	const sim = await Sim.create({ arena, fighters });
	sims.push(sim);
	return { sim, pair: new DrawnPair(sim, arena) };
}

/** How far the first of them is from how they'd stand with none of it: against one who has only stood there. */
const off = (pair: DrawnPair, stood: DrawnPair, ...parts: (keyof Body)[]) =>
	Math.max(...parts.map((e) => apart(pair.bodies[0][e], stood.bodies[0][e])));
/** Are they on their guard, as good as? */
function onGuard(pair: DrawnPair, stood: DrawnPair, what: string): void {
	expect(off(pair, stood, "head", "pelvis", "fistL", "fistR"), what).toBeLessThan(AS_GOOD_AS);
	expect(off(pair, stood, "ankleL", "ankleR"), `${what}: their feet`).toBeLessThan(STEP);
}

describe("coming in, and having won", () => {
	it("everybody has a way of coming in, back to their guard, and two of having won, a moment long each", () => {
		for (const def of everyone()) {
			const { flourishes, poses } = libraryOf(def.look);
			const { enter, wins } = flourishes;
			const all: [string, Flourish][] = [
				["coming in", enter],
				...wins.map((w): [string, Flourish] => ["having won", w]),
			];
			expect(all).toHaveLength(3);
			for (const [what, { keys }] of all) {
				const last = keys.at(-1) as FlourishKey;
				expect(keys[0]?.at, `${def.name}, ${what}`).toBe(0);
				for (const [i, k] of keys.slice(1).entries()) expect(k.at).toBeGreaterThan((keys[i] as FlourishKey).at);
				expect(last.at, `${def.name}, ${what}`).toBeGreaterThanOrEqual(1.5);
				expect(last.at, `${def.name}, ${what}`).toBeLessThanOrEqual(3);
			}
			expect(enter.keys.at(-1)?.pose).toBe(poses.guard);
			for (const w of wins) {
				expect(w.keys[0]?.pose).toBe(poses.guard);
				expect(w.holds).toBe(true);
			}
		}
	});

	it("both are on their guard as the fight starts, in the first round and a later one, and no foot slides", async () => {
		for (const def of everyone()) {
			for (const [turn, again] of [
				[0, false],
				[1, false],
				[0, true],
				[1, true],
			] as const) {
				const what = `${def.name}, ${turn ? "second" : "first"}${again ? ", again" : ""}`;
				const { sim, pair } = await stage([def, basalt]);
				const stood = new DrawnPair(sim, sim.arena);
				pair.animators[0].enter(turn, again);
				const prints = new Prints();
				const heard: FlourishMark[] = [];
				let furthest = 0;
				for (let t = 0; t < INTRO; t++) {
					sim.step([NEUTRAL, NEUTRAL]);
					pair.pose();
					stood.pose();
					heard.push(...pair.animators[0].marks);
					prints.look(soles(pair, sim));
					const moved = pair.shifts[0];
					furthest = Math.max(furthest, Math.hypot(moved.x, moved.y, moved.z));
				}
				expect(pair.animators[0].performing, what).toBe(false);
				onGuard(pair, stood, what);
				expect(Math.max(0, ...prints.all()), `${what}: a foot slid`).toBeLessThan(0.02);
				expect(furthest, `${what}: moved clear of the ground`).toBeLessThan(0.05);
				// (Whatever there is to hear of it, once each; coming in again starts after some of it.)
				const marks = libraryOf(def.look).flourishes.enter.keys.flatMap((k) => (k.mark ? [k.mark] : []));
				expect(new Set(heard).size, what).toBe(heard.length);
				if (!again) expect(heard, what).toEqual(marks);
			}
		}
	});

	it("whoever has won stands there till there's something else to do, and they stay as it leaves them", async () => {
		for (const def of everyone()) {
			for (const which of [0, 1] as const) {
				const what = `${def.name}, ${which + 1}`;
				const { sim, pair } = await stage([def, kestrel]);
				const stood = new DrawnPair(sim, sim.arena);
				pair.animators[0].win(which, 0.2);
				const prints = new Prints();
				const tick = (input = NEUTRAL) => {
					sim.step([input, NEUTRAL]);
					pair.pose();
					stood.pose();
					prints.look(soles(pair, sim));
				};
				for (let t = 0; t < 10; t++) tick();
				expect(pair.animators[0].performing, what).toBe(false);
				for (let t = 0; t < 230; t++) tick();
				expect(pair.animators[0].performing, what).toBe(true);
				expect(off(pair, stood, "head", "fistL", "fistR"), what).toBeGreaterThan(0.15);
				expect(Math.max(0, ...prints.all()), `${what}: a foot slid`).toBeLessThan(0.02);
				// Walking off, that's the end of it.
				for (let t = 0; t < 30; t++) tick(makeInput(1, 0, 0));
				expect(pair.animators[0].performing, what).toBe(false);
				expect(off(pair, stood, "head", "pelvis"), what).toBeLessThan(AS_GOOD_AS);
			}
		}
	});

	it("a press is the end of it, wherever they'd got to: on their guard in a moment, and never in two places at once", async () => {
		for (const def of heroes()) {
			for (const at of [5, 20, 30, 45, 70, 90]) {
				const what = `${def.name}, ${at} ticks in`;
				const { sim, pair } = await stage([def, basalt]);
				const stood = new DrawnPair(sim, sim.arena);
				pair.animators[0].enter(0, false);
				let before: Vec3 | null = null;
				let jump = 0;
				for (let t = 0; t < at + 24; t++) {
					if (t === at) pair.animators[0].leaveOff();
					sim.step([NEUTRAL, NEUTRAL]);
					pair.pose();
					stood.pose();
					const { head } = pair.bodies[0];
					if (before && t >= at) jump = Math.max(jump, apart(head, before));
					before = { ...head };
				}
				expect(pair.animators[0].performing, what).toBe(false);
				onGuard(pair, stood, what);
				// (Dropping in, from three metres up in a sixth of a second.)
				expect(jump, what).toBeLessThan(0.6);
			}
		}
	});

	it("the fight's first blow is thrown as it always is, whatever they were in the middle of", async () => {
		const { sim, pair } = await stage([kestrel, basalt], plainArena(), [
			{ x: 0, y: 0, z: -0.6 },
			{ x: 0, y: 0, z: 0.6 },
		]);
		pair.animators[0].enter(1, false);
		for (let t = 0; t < 40; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			pair.pose();
		}
		expect(pair.animators[0].performing).toBe(true);
		sim.step([makeInput(0, 0, Button.Punch), NEUTRAL]);
		pair.pose();
		expect(sim.fighters[0].action.kind).toBe("attack");
		expect(pair.animators[0].performing).toBe(false);
	});

	it(
		"nobody is in anything as they come in, or having won, in any place a match starts, nor hard up against a wall",
		async () => {
			const bad: string[] = [];
			const watch = async (
				where: string,
				fighters: [FighterDef, FighterDef],
				arena: ArenaDef,
				at: ArenaDef["spawns"],
			) => {
				for (const what of ["enter", 0, 1] as const) {
					const { sim, pair } = await stage(fighters, arena, at);
					for (const i of [0, 1] as const) {
						if (what === "enter") pair.animators[i].enter(i, false);
						else pair.animators[i].win(what, 0);
					}
					for (let t = 0; t < 180; t++) {
						sim.step([NEUTRAL, NEUTRAL]);
						pair.pose();
						for (const i of [0, 1] as const) {
							const name = `${where}: ${fighters[i].name}, ${what === "enter" ? what : `win ${what + 1}`}, tick ${t}`;
							const deep = pair.deep[i];
							if (deep > CLEAR_TOLERANCE) bad.push(`${name}: ${pair.part[i]} ${(deep * 100).toFixed(1)} cm inside`);
							const { x, y, z } = pair.shifts[i];
							const moved = Math.hypot(x, y, z);
							if (!where.startsWith("hard up") && moved > MOVED)
								bad.push(`${name}: moved ${(moved * 100).toFixed(0)} cm`);
						}
					}
				}
			};
			const all = heroes();
			for (const [n, { by, at }] of STARTS.entries()) {
				const pairing: [FighterDef, FighterDef] = [
					all[n % all.length] as FighterDef,
					all[(n + 1) % all.length] as FighterDef,
				];
				for (const fighters of [pairing, [pairing[1], pairing[0]] as [FighterDef, FighterDef]])
					await watch(`by the ${by}`, fighters, cityArena(), [
						{ x: at[0].x, y: 0, z: at[0].z },
						{ x: at[1].x, y: 0, z: at[1].z },
					]);
			}
			for (const [n, def] of all.entries()) {
				const other = all[(n + 1) % all.length] as FighterDef;
				await watch("hard up against a wall", [def, other], testArena(), [
					{ x: 29.4, y: 0, z: 0 },
					{ x: 26, y: 0, z: 1 },
				]);
				await watch("hard up in a corner", [def, other], testArena(), [
					{ x: 29.4, y: 0, z: 29.4 },
					{ x: 29.4, y: 0, z: 26.6 },
				]);
			}
			expect(bad.slice(0, 10)).toEqual([]);
		},
		WHOLE_ROUNDS,
	);
});

describe("the camera on them", () => {
	const subjects = {
		feet: [
			{ x: 0, y: 0, z: 0 },
			{ x: 5, y: 0, z: 0 },
		] as [Vec3, Vec3],
		height: [1.8, 1.9] as [number, number],
		flying: [null, null] as [null, null],
	};
	/** Where something is in the picture: across and up, -1 to 1. */
	const seen = (f: ReturnType<typeof frameShot>, p: Vec3, aspect = 16 / 9) => {
		const [dx, dy, dz] = [f.look.x - f.eye.x, f.look.y - f.eye.y, f.look.z - f.eye.z];
		const n = Math.hypot(dx, dy, dz);
		const [fx, fy, fz] = [dx / n, dy / n, dz / n];
		const flat = Math.hypot(fx, fz);
		const right = { x: -fz / flat, y: 0, z: fx / flat };
		const up = { x: -fx * (fy / flat), y: flat, z: -fz * (fy / flat) };
		const to = { x: p.x - f.eye.x, y: p.y - f.eye.y, z: p.z - f.eye.z };
		const ahead = to.x * fx + to.y * fy + to.z * fz;
		const half = Math.tan((f.fov * Math.PI) / 360);
		return {
			x: (to.x * right.x + to.z * right.z) / ahead / half / aspect,
			y: (to.x * up.x + to.y * up.y + to.z * up.z) / ahead / half,
		};
	};

	it("has all of whoever is coming in, on their own side of the picture: head and feet, clear of its middle", () => {
		for (const on of [0, 1] as const)
			for (const side of [1, -1] as const)
				for (const t of [0, 0.5, 1]) {
					const take = { kind: "entrance", on, t, hold: 1.5, side, baseX: 0, baseZ: 1, scripted: true } as const;
					const f = frameShot(take, subjects);
					const feet = subjects.feet[on];
					const at = [seen(f, feet), seen(f, { ...feet, y: subjects.height[on] })];
					for (const p of at) expect(Math.abs(p.y)).toBeLessThan(0.98);
					expect(Math.sign(f.aside ?? 0)).toBe(on === 0 ? -1 : 1);
				}
	});

	it("is in front of whoever has won, whichever way they're facing", () => {
		for (const way of [0, 1, 2, 3].map((n) => (n * Math.PI) / 2)) {
			const facing = { x: Math.sin(way), z: Math.cos(way) };
			for (const t of [0, 1, 4]) {
				const take = { kind: "victor", on: 1, t, hold: 9, side: 1, baseX: 0, baseZ: 1, scripted: true } as const;
				const f = frameShot(take, { ...subjects, facing: [facing, facing] });
				const { x, z } = subjects.feet[1];
				const [dx, dz] = [f.eye.x - x, f.eye.z - z];
				const ahead = (dx * facing.x + dz * facing.z) / Math.hypot(dx, dz);
				expect(ahead).toBeGreaterThan(Math.cos((45 * Math.PI) / 180));
				expect(Math.abs(seen(f, subjects.feet[1]).y)).toBeLessThan(0.98);
				expect(Math.abs(seen(f, { ...subjects.feet[1], y: 1.9 }).y)).toBeLessThan(0.98);
			}
		}
	});
});
