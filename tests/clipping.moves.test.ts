import { describe, expect, it } from "vitest";
import { Animator } from "../src/anim/animator";
import type { CapePlace } from "../src/anim/cape";
import { capeOf } from "../src/anim/capeSheet";
import { CLEAR_TOLERANCE, Clearance } from "../src/anim/clearance";
import { posePair, SKIN } from "../src/anim/pair";
import { newJoints } from "../src/anim/skeleton";
import { type ArenaDef, testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { MOVES, totalFrames } from "../src/content/moves";
import { GATHER, OWN_POWER } from "../src/content/power";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { DT } from "../src/sim/time";
import { deepest, scarfIn } from "./support/clipping";
import { WHOLE_ROUNDS } from "./support/limits";

/**
 * Getting back into it, scripted (see RECOVER): the dummies flip, roll and
 * spring up too, but where they happen to be. Here it's done hard up against
 * things: flung at a wall, a block, a car or a room's furniture, and turned
 * over or rolled out of it there; and springing up, ducking and being parried
 * beside them.
 */
describe("getting back into it never draws anyone inside anything", () => {
	// (Player 1 first, then player 2, who is knocked away from them: toward whatever is behind.)
	const spots: [string, boolean, [number, number], [number, number], number?][] = [
		["in the open", false, [-1, 0], [0.1, 0]],
		["with a boundary wall behind", false, [26.6, 0], [27.7, 0]],
		["with a corner behind", false, [27.2, 27.2], [28, 28]],
		["with a block behind", false, [-10, -3.2], [-10, -4.3]],
		["in the street, with a parked car behind", true, [12.5, -1.6], [12.5, -2.7]],
		["with the apartments' wall behind", true, [11.8, -19], [12.9, -19]],
		["in a ground-floor room", true, [16.2, -17.4], [17.2, -16.8]],
		["upstairs on a floor slab", true, [16.2, -17.4], [17.2, -16.8], 3.4],
	];
	const launchers = ["uppercut", "craneKick", "whirlwindKick", "sideKick", "sweep", "axeKick", "cross"] as const;

	it.each(spots)(
		"%s",
		async (where, city, a, b, up = 0) => {
			const problems: string[] = [];
			const seen = new Set<string>();
			for (const move of launchers) {
				for (const [press, stick] of [
					[3, 0],
					[14, 1],
					[14, -1],
				] as const) {
					const arena: ArenaDef = city ? cityArena() : testArena();
					arena.spawns = [
						{ x: a[0], y: up, z: a[1] },
						{ x: b[0], y: up, z: b[1] },
					];
					const sim = await Sim.create({ arena, seed: 1 });
					const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
					const animators = [new Animator(), new Animator()] as const;
					const bothJoints = [newJoints(), newJoints()];
					const shifts = [
						{ x: 0, y: 0, z: 0 },
						{ x: 0, y: 0, z: 0 },
					] as const;
					const [me] = sim.fighters;
					const away = Math.atan2(b[0] - a[0], b[1] - a[1]);
					let hit = -1;
					for (let t = 0; t < 150; t++) {
						if (t === 12) setAction(me, "attack", totalFrames(MOVES[move]), move);
						const since = hit < 0 ? -1 : t - hit;
						// (Standing there for it; then the stick away from them, or toward them, or let go.)
						const push = hit < 0 ? 0 : stick;
						const x = Math.sin(away) * push;
						const z = Math.cos(away) * push;
						// A press of Dodge on the way (and again lying there, to spring up); parrying the cross; then a duck.
						const parry = move === "cross" && t >= 12 + MOVES.cross.startup - 3 && t < 24;
						const button = parry
							? Button.Block
							: since === press || (since > 30 && since % 12 === 0) || t === 140
								? Button.Dodge
								: 0;
						sim.step([NEUTRAL, makeInput(x, z, button)]);
						if (hit < 0 && sim.drainEvents().some((e) => e.type === "hit" || e.type === "parry")) hit = t;
						const poses = posePair(sim.fighters, animators, DT, shifts);
						for (const f of sim.fighters) {
							seen.add(f.action.kind === "getup" && f.action.spring ? "spring" : f.action.kind);
							const pose = poses[f.index];
							const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
							const joints = bothJoints[f.index] as ReturnType<typeof newJoints>;
							const shift = shifts[f.index];
							const depth = clearance.fit(pose, f.def.look.bulk, at, joints, shift);
							if (depth > CLEAR_TOLERANCE) {
								problems.push(
									`${move}, pressed ${press} ticks after, stick ${stick}, tick ${t}: ${f.def.name} ${f.action.kind} frame ${f.action.frame}: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`,
								);
							}
						}
					}
					expect(hit, `${move} landed`).toBeGreaterThan(0);
					sim.dispose();
				}
			}
			// (Under a ceiling there isn't the height to turn over: it brings them down first, and they roll.)
			const under = where.includes("room") || where.includes("floor slab");
			for (const k of ["roll", "spring", "duck", "deflected", ...(under ? [] : ["recover"])]) {
				expect([...seen], k).toContain(k);
			}
			expect(problems.slice(0, 10)).toEqual([]);
		},
		WHOLE_ROUNDS,
	);
});

/**
 * Breaking out of being hit, scripted (see BURST): arms flung wide with a wall, a car or a room's furniture right
 * there, off the ground and on it, and whoever was hitting them thrown back against whatever is behind them.
 */
describe("breaking out of a combo never draws anyone inside anything", () => {
	// (Player 1, who strikes, then player 2, who breaks out of it.)
	const spots: [string, boolean, [number, number], [number, number], number?][] = [
		["in the open", false, [-1, 0], [0.1, 0]],
		["with a boundary wall behind them", false, [26.6, 0], [27.7, 0]],
		["with a boundary wall behind the other", false, [27.7, 0], [26.6, 0]],
		["in a corner", false, [27.2, 27.2], [28, 28]],
		["beside a block", false, [-10.8, -4.3], [-9.7, -4.3]],
		["in the street, with a parked car behind them", true, [12.5, -1.6], [12.5, -2.7]],
		["in the street, with a parked car behind the other", true, [12.5, -2.7], [12.5, -1.6]],
		["in a ground-floor room", true, [16.2, -17.4], [17.2, -16.8]],
		["upstairs on a floor slab", true, [16.2, -17.4], [17.2, -16.8], 3.4],
	];
	const blows = ["jab", "hook", "frontKick", "lowKick", "uppercut", "craneKick", "sideKick", "sweep"] as const;

	it.each(spots)(
		"%s",
		async (_where, city, a, b, up = 0) => {
			const problems: string[] = [];
			const seen = { ground: 0, air: 0 };
			// Every hero does it, thrown clear of the next one.
			for (const [n, move] of blows.entries()) {
				for (const press of [1, 9]) {
					const arena: ArenaDef = city ? cityArena() : testArena();
					arena.spawns = [
						{ x: a[0], y: up, z: a[1] },
						{ x: b[0], y: up, z: b[1] },
					];
					const [me, them] = [n + 1, n].map((i) => heroes()[i % heroes().length] as FighterDef) as [
						FighterDef,
						FighterDef,
					];
					const sim = await Sim.create({ arena, seed: 1, fighters: [me, them] });
					const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
					const animators = [new Animator(), new Animator()] as const;
					const bothJoints = [newJoints(), newJoints()];
					const shifts = [
						{ x: 0, y: 0, z: 0 },
						{ x: 0, y: 0, z: 0 },
					] as const;
					sim.fighters[1].super = 1;
					let hit = -1;
					for (let t = 0; t < 110; t++) {
						if (t === 12) setAction(sim.fighters[0], "attack", totalFrames(MOVES[move]), move);
						const out = hit >= 0 && t - hit === press;
						sim.step([NEUTRAL, out ? makeInput(0, 0, Button.Block | Button.Grab) : NEUTRAL]);
						for (const e of sim.drainEvents()) {
							if (e.type === "hit" && hit < 0) hit = t;
							if (e.type === "burst") seen[e.air ? "air" : "ground"]++;
						}
						const poses = posePair(sim.fighters, animators, DT, shifts);
						for (const f of sim.fighters) {
							const pose = poses[f.index];
							const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
							const joints = bothJoints[f.index] as ReturnType<typeof newJoints>;
							const depth = clearance.fit(pose, f.def.look.bulk, at, joints, shifts[f.index]);
							if (depth > CLEAR_TOLERANCE) {
								problems.push(
									`${move}, pressed ${press} ticks after, tick ${t}: ${f.def.name} ${f.action.kind} frame ${f.action.frame}: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`,
								);
							}
						}
					}
					expect(hit, `${move} landed`).toBeGreaterThan(0);
					sim.dispose();
				}
			}
			expect(seen.ground).toBeGreaterThan(0);
			expect(seen.air).toBeGreaterThan(0);
			expect(problems.slice(0, 10)).toEqual([]);
		},
		WHOLE_ROUNDS,
	);
});

/**
 * Dashing in, scripted (see DASH): flat out along the ground at three times
 * a run, past the corner of a block or a car, at someone with their back to
 * a wall, down the length of a room; and what comes out of it there, or
 * nothing, or a step aside that leaves the wall to run into.
 */
describe("a dash never draws anyone inside anything", () => {
	const ways: [string, boolean, [number, number], [number, number], number?][] = [
		["in the open", false, [-6, 0], [2, 0]],
		["at someone against a boundary wall", false, [20, 0], [28.9, 0]],
		["along a boundary wall", false, [18, 28.9], [27, 28.9]],
		["into a corner", false, [21, 21], [28.8, 28.8]],
		["past the corner of a block", false, [-14, -6.45], [-5, -6.45]],
		["past a parked car", true, [8.5, -2.4], [15.6, -2.4]],
		["at someone against the apartments", true, [4, -19], [12.9, -19]],
		["down a ground-floor room", true, [14, -23], [14, -18.6]],
		["upstairs, along a floor slab and through a doorway", true, [17, -20], [17, -16], 3.4],
	];

	it.each(ways)(
		"%s",
		async (where, city, a, b, up = 0) => {
			const problems: string[] = [];
			let dashes = 0;
			for (const [what, press, toward] of [
				["nothing", 0, 0],
				["a jab", Button.Punch, 0],
				["a side kick", Button.Kick, 1],
				["a grab", Button.Grab, 0],
				["a duck", Button.Dodge, 0],
			] as const) {
				for (const aside of [false, true]) {
					const arena: ArenaDef = city ? cityArena() : testArena();
					arena.spawns = [
						{ x: a[0], y: up, z: a[1] },
						{ x: b[0], y: up, z: b[1] },
					];
					const sim = await Sim.create({ arena, seed: 1 });
					const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
					const animators = [new Animator(), new Animator()] as const;
					const bothJoints = [newJoints(), newJoints()];
					const shifts = [
						{ x: 0, y: 0, z: 0 },
						{ x: 0, y: 0, z: 0 },
					] as const;
					const far = Math.hypot(b[0] - a[0], b[1] - a[1]);
					const x = (b[0] - a[0]) / far;
					const z = (b[1] - a[1]) / far;
					for (let t = 0; t < 80; t++) {
						const on = t === 17 || t === 18;
						const mine =
							t < 12
								? NEUTRAL
								: t < 15
									? makeInput(x, z, Button.Dodge)
									: on
										? makeInput(x * toward, z * toward, press)
										: t === 15
											? makeInput(x, z, 0)
											: NEUTRAL;
						// (Stepping out of the way as they come, or standing there for it.)
						const theirs = aside && t === 20 ? makeInput(-z, x, Button.Dodge) : NEUTRAL;
						sim.step([mine, theirs]);
						dashes += sim.drainEvents().filter((e) => e.type === "dash").length;
						const poses = posePair(sim.fighters, animators, DT, shifts);
						for (const f of sim.fighters) {
							const pose = poses[f.index];
							const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
							const joints = bothJoints[f.index] as ReturnType<typeof newJoints>;
							const shift = shifts[f.index];
							const depth = clearance.fit(pose, f.def.look.bulk, at, joints, shift);
							if (depth > CLEAR_TOLERANCE) {
								problems.push(
									`${what}${aside ? ", stepped round" : ""}, tick ${t}: ${f.def.name} ${f.action.kind} frame ${f.action.frame}: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`,
								);
							}
						}
					}
					sim.dispose();
				}
			}
			expect(dashes, `${where}: dashes`).toBeGreaterThan(0);
			expect(problems.slice(0, 10)).toEqual([]);
		},
		WHOLE_ROUNDS,
	);
});

/** How many times a scarf has been seen out of her hand (see `watch`). */
const scarves = { seen: 0 };
/** Both fighters and their capes, posed as the game draws them each time it's called: whatever of them is inside anything is noted. */
function watch(sim: Sim, arena: ArenaDef, problems: string[]): (t: number) => void {
	const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
	const animators = [new Animator(), new Animator()] as const;
	const bothJoints = [newJoints(), newJoints()] as const;
	const shifts = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: 0 },
	] as const;
	const capes = sim.fighters.map((f) => capeOf(f.def));
	const places: CapePlace[] = [];
	return (t) => {
		const poses = posePair(sim.fighters, animators, DT, shifts);
		for (const f of sim.fighters) {
			const pose = poses[f.index];
			const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
			const joints = bothJoints[f.index];
			const shift = shifts[f.index];
			const depth = clearance.fit(pose, f.def.look.bulk, at, joints, shift);
			const what = `${f.def.name} ${f.action.kind}${f.action.finish ? `:${f.action.finish}` : ""} frame ${f.action.frame}`;
			if (depth > CLEAR_TOLERANCE) {
				problems.push(`tick ${t}: ${what}: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`);
			}
			const placed = { ...at, x: at.x + shift.x, y: at.y + shift.y, z: at.z + shift.z };
			places[f.index] = placed;
			const cape = capes[f.index];
			if (!cape) continue;
			cape.update(DT, joints, placed, clearance, f);
			const deep = deepest(cape.sheet.points, clearance);
			if (deep > CLEAR_TOLERANCE) problems.push(`tick ${t}: ${what}: cape ${(deep * 100).toFixed(1)} cm inside`);
		}
		for (const f of sim.fighters) {
			const deep = scarfIn(f.index, sim.fighters, capes, bothJoints, places, clearance);
			if (deep === null) continue;
			scarves.seen++;
			if (deep > CLEAR_TOLERANCE)
				problems.push(`tick ${t}: ${f.def.name} ${f.action.kind}: scarf ${(deep * 100).toFixed(1)} cm inside`);
		}
	};
}

/**
 * The super hurl, scripted: the dummies only use it now and then, and it
 * goes through more of the city than anything else does. The one swung, the
 * swing, the flight through walls and cars, the wall at the end and the
 * getting up after are all watched, for both fighters and their capes.
 */
describe("the super hurl never draws anyone inside anything", () => {
	const starts: [string, boolean, [number, number], [number, number]][] = [
		["across the plaza and through the diner", true, [-10.6, 0], [-9.4, 0]],
		["down the street past the fuel drums", true, [5, -12], [6.2, -12]],
		["from the plaza through the petrol station", true, [0, 10], [1.2, 10]],
		["out of a corner of the test arena, past its blocks", false, [-26, -26], [-24.8, -26]],
		["along the test arena's wall", false, [-28.8, 6], [-28.8, 7.2]],
	];

	it.each(starts)(
		"%s",
		async (_where, city, a, b) => {
			const arena: ArenaDef = city ? cityArena() : testArena();
			arena.spawns = [
				{ x: a[0], y: 0, z: a[1] },
				{ x: b[0], y: 0, z: b[1] },
			];
			const problems: string[] = [];
			const sim = await Sim.create({ arena, seed: 1, rules: { freeSuper: true } });
			const look = watch(sim, arena, problems);
			let caught = -1;
			let hurled = false;
			for (let t = 0; t < 460; t++) {
				let input: InputFrame = NEUTRAL;
				if (t === 12) input = makeInput(0, 0, Button.Grab);
				if (caught >= 0 && t === caught + 14) input = makeInput(0, 0, Button.Jump);
				sim.step([input, NEUTRAL]);
				for (const e of sim.drainEvents()) {
					if (e.type === "grabbed") caught = t;
					if (e.type === "superHurl") hurled = true;
				}
				look(t);
			}
			sim.dispose();
			expect(hurled).toBe(true);
			expect(problems.slice(0, 10)).toEqual([]);
		},
		WHOLE_ROUNDS,
	);
});

/**
 * A car a blast has thrown, coming down on someone flat on their back at the foot of a wall, scripted: there's the wall
 * the one side of them and the car the other, and no room to draw them in (see `ON_FIGHTER.lying`). It lands on them as
 * they lie, and as they start to get up.
 */
describe("a car that comes down on someone lying there is never drawn through them", () => {
	it.each(heroes().map((h) => [h.name, h] as const))(
		"%s",
		async (_name, hero) => {
			const arena: ArenaDef = cityArena();
			arena.spawns = [
				{ x: 0, y: 0, z: -12 },
				{ x: 5.2, y: 0, z: 29.5 },
			];
			const problems: string[] = [];
			const sim = await Sim.create({ arena, seed: 1, fighters: [heroes()[0], hero] });
			const look = watch(sim, arena, problems);
			const props = sim.props as NonNullable<typeof sim.props>;
			const them = sim.fighters[1];
			const car = props.colliderOf(0)?.parent();
			expect(props.kind(0)).toBe("car");
			let near = 0;
			for (const yaw of [Math.PI / 2, 0]) {
				for (const off of [-0.7, 0, 0.6]) {
					for (const after of [6, 38]) {
						Object.assign(them.pos, { x: 5.2, y: 0, z: 29.5 });
						them.facing = Math.PI;
						setAction(them, "knockdown", 40);
						let closest = Infinity;
						for (let t = 0; t < after + 45; t++) {
							if (t <= after) {
								const there = t === after;
								car?.setTranslation({ x: 5.2 + off, y: there ? 1.7 : 6, z: there ? 26.9 : 0 }, true);
								car?.setRotation({ x: 0.1, y: Math.sin(yaw / 2), z: 0.05, w: Math.cos(yaw / 2) }, true);
								car?.setLinvel(there ? { x: -0.5, y: -1.5, z: 5 } : { x: 0, y: 0, z: 0 }, true);
								car?.setAngvel({ x: -0.6, y: 0.4, z: 0.3 }, true);
							}
							sim.step([NEUTRAL, NEUTRAL]);
							sim.drainEvents();
							closest = Math.min(closest, props.distanceTo(0, { x: 5.2, y: 0.3, z: 28.6 }));
							// (The first few frames are them being put there.)
							if (t > 4) look(t);
						}
						if (closest < 0.8) near++;
					}
				}
			}
			sim.dispose();
			expect(near).toBe(12);
			expect(problems.slice(0, 10)).toEqual([]);
		},
		WHOLE_ROUNDS,
	);
});

/**
 * Flung into a wall that holds, scripted: fights meet one now and then, mostly with their back to it. Every hero
 * meets each of these every way round, and from a knock to flat out, and is watched until they're up again.
 */
describe("being flung into a wall never draws anyone inside anything", () => {
	// (Where they're flung from, and which way.)
	const walls: [string, boolean, [number, number], [number, number]][] = [
		["a boundary wall", false, [26, 22], [1, 0]],
		["a corner", false, [27, 27], [0.75, 0.66]],
		["a block", false, [12, -8], [0, -1]],
		["the apartments' wall", true, [13, -19], [1, 0]],
	];

	it.each(walls)(
		"%s",
		async (where, city, from, way) => {
			const problems: string[] = [];
			let flat = 0;
			for (const def of heroes()) {
				// (A building's wall holds only against the slowest there is that's hurt by it: any faster is through it.)
				for (const speed of city ? [6.2, 6.8, 13] : [9, 13, 22]) {
					// (Which way they face, against the way they're going: backward into it, forward, and side on.)
					for (const turn of [0, 0.5, 1, 1.5]) {
						const arena: ArenaDef = city ? cityArena() : testArena();
						arena.spawns = [
							{ x: from[0] - way[0] * 6, y: 0, z: from[1] - way[1] * 6 },
							{ x: from[0], y: 0, z: from[1] },
						];
						const other = heroes().find((h) => h !== def) as FighterDef;
						const sim = await Sim.create({ arena, seed: 1, fighters: [other, def] });
						const look = watch(sim, arena, problems);
						const them = sim.fighters[1];
						let met = false;
						for (let t = 0; t < 150; t++) {
							if (t === 6) {
								setAction(them, "launched");
								them.vel.x = way[0] * speed;
								them.vel.y = 4;
								them.vel.z = way[1] * speed;
								them.facing = Math.atan2(-way[0], -way[1]) + turn * Math.PI;
								them.prevFacing = them.facing;
							}
							sim.step([NEUTRAL, NEUTRAL]);
							sim.drainEvents();
							if (them.action.wall) met = true;
							look(t);
						}
						if (met) flat++;
						sim.dispose();
					}
				}
			}
			expect(problems.slice(0, 10)).toEqual([]);
			expect(flat, `times flat against ${where}`).toBeGreaterThan(city ? 8 : 20);
		},
		WHOLE_ROUNDS,
	);
});

/**
 * Each hero's own power, scripted: with a wall, a corner or a car right in front of them, behind them and beside
 * them, and in a room, tapped and held to the full; and whoever it catches there with them.
 */
describe("a hero's own power never draws anyone inside anything", () => {
	// (Where whoever does it stands, then the other one, toward whom they face.)
	const spots: [string, boolean, [number, number], [number, number], number?][] = [
		["in the open", false, [-3, 0], [0.4, 0]],
		["with a boundary wall behind them", false, [-28.9, 4], [-26, 4]],
		["with a boundary wall behind the other", false, [25.6, 4], [28.6, 4]],
		["along a boundary wall", false, [24, 28.9], [27.4, 28.9]],
		["out of a corner", false, [-28.8, -28.8], [-26.6, -26.6]],
		["beside a block", false, [-10.8, -4.3], [-8, -4.3]],
		["in the street, with a parked car behind the other", true, [12.5, 0.6], [12.5, -2.7]],
		["in the street, with a parked car behind them", true, [12.5, -2.7], [12.5, 0.6]],
		["with the apartments' wall behind the other", true, [9.8, -19], [12.9, -19]],
		["in a ground-floor room", true, [16.2, -17.4], [18.4, -16.8]],
		["upstairs on a floor slab", true, [16.2, -17.4], [18.4, -16.8], 3.4],
	];

	it.each(spots)(
		"%s",
		async (_where, city, a, b, up = 0) => {
			const problems: string[] = [];
			for (const [n, def] of heroes().entries()) {
				for (const held of [1, GATHER.startup + GATHER.max + 10]) {
					const arena: ArenaDef = city ? cityArena() : testArena();
					arena.spawns = [
						{ x: a[0], y: up, z: a[1] },
						{ x: b[0], y: up, z: b[1] },
					];
					const them = heroes()[(n + 1) % heroes().length] as FighterDef;
					const sim = await Sim.create({ arena, seed: 1, fighters: [def, them] });
					const look = watch(sim, arena, problems);
					scarves.seen = 0;
					let went = 0;
					for (let t = 0; t < 12 + held + 100; t++) {
						sim.step([t >= 12 && t < 12 + held ? makeInput(0, 0, Button.Clap) : NEUTRAL, NEUTRAL]);
						went += sim.drainEvents().filter((e) => e.type === OWN_POWER[def.moveset]).length;
						look(t);
					}
					sim.dispose();
					expect(went, `${def.name}, held ${held}`).toBe(1);
					// (Hers is watched for as long as there's any of it to be seen: what's drawn of it, like a cape.)
					expect(scarves.seen > 15, `${def.name}, held ${held}`).toBe(OWN_POWER[def.moveset] === "lash");
				}
			}
			expect(problems.slice(0, 10)).toEqual([]);
		},
		WHOLE_ROUNDS,
	);

	/** And the one that can be done off the ground: off a hop and a proper jump, tapped and held (which a hop is over before). */
	it.each(spots)(
		"%s, from the air",
		async (_where, city, a, b, up = 0) => {
			const problems: string[] = [];
			const all = heroes();
			const n = all.findIndex((h) => OWN_POWER[h.moveset] === "clap");
			for (const [crouch, held, aloft] of [
				[4, 1, true],
				[4, 60, false],
				[30, 1, true],
				[30, 60, true],
			] as const) {
				const arena: ArenaDef = city ? cityArena() : testArena();
				arena.spawns = [
					{ x: a[0], y: up, z: a[1] },
					{ x: b[0], y: up, z: b[1] },
				];
				const pair = [all[n], all[(n + 1) % all.length]] as [FighterDef, FighterDef];
				const sim = await Sim.create({ arena, seed: 1, fighters: pair });
				const look = watch(sim, arena, problems);
				const me = sim.fighters[0];
				let pressed = -1;
				const went: boolean[] = [];
				for (let t = 0; t < 12 + crouch + 150; t++) {
					if (pressed < 0 && t > 12 + crouch && !me.grounded && me.vel.y < 1.5) pressed = t;
					const jump = t >= 12 && t < 12 + crouch ? Button.Jump : 0;
					sim.step([makeInput(0, 0, pressed >= 0 && t < pressed + held ? Button.Clap : jump), NEUTRAL]);
					for (const e of sim.drainEvents()) if (e.type === "clap") went.push((e.down ?? 0) > 0);
					look(t);
				}
				sim.dispose();
				expect(went, `a crouch of ${crouch}, held ${held}`).toEqual([aloft]);
			}
			expect(problems.slice(0, 10)).toEqual([]);
		},
		WHOLE_ROUNDS,
	);
});

/**
 * Along a front with things standing out from it (see content/outside.ts), scripted. They block nobody, and each comes off
 * as somebody gets to it: which has to be before any of them is drawn in it, however fast they come and whichever way
 * they're turned.
 */
describe("going along a front with things on it never draws anyone inside them", () => {
	/** Where they start, and what's done to them there: flung so fast (m/s, x, y and z), or these buttons pressed by them. */
	type Way = { from: [number, number]; flung?: [number, number, number]; pressed?: (t: number) => InputFrame };
	const upTheWall = (t: number) => makeInput(0, -1, t > 8 && t < 40 ? Button.Jump : 0);
	const ways: [string, Way[], number][] = [
		[
			"flung under the corner shop's awnings, and into its drainpipe",
			[9, 17].map((speed) => ({ from: [-15.8, -14.1], flung: [-speed, 7, -0.4] })),
			3,
		],
		["flung along the diner's", [9, 17].map((speed) => ({ from: [16.1, -6.4], flung: [0.4, 7, speed] })), 3],
		[
			"run up the tall wall, past its air conditioners",
			[16, 20, 22].map((x) => ({ from: [x, -12.4], pressed: upTheWall })),
			1,
		],
	];

	it.each(ways)(
		"%s",
		async (_where, each, least) => {
			const problems: string[] = [];
			for (const { from, flung, pressed } of each) {
				let off = 0;
				for (const def of heroes()) {
					for (const turn of flung ? [0, 0.5, 1, 1.5] : [0]) {
						const arena = cityArena();
						arena.spawns = [
							{ x: 0, y: 0, z: 0 },
							{ x: from[0], y: 0, z: from[1] },
						];
						const other = heroes().find((h) => h !== def) as FighterDef;
						const sim = await Sim.create({ arena, seed: 1, fighters: [other, def] });
						const look = watch(sim, arena, problems);
						const them = sim.fighters[1];
						for (let t = 0; t < 100; t++) {
							if (t === 6 && flung) {
								setAction(them, "launched");
								[them.vel.x, them.vel.y, them.vel.z] = flung;
								them.facing = Math.atan2(-flung[0], -flung[2]) + turn * Math.PI;
								them.prevFacing = them.facing;
							}
							sim.step([NEUTRAL, pressed?.(t) ?? NEUTRAL]);
							off += sim.drainEvents().filter((e) => e.type === "smash" && e.chunks === 0).length;
							look(t);
						}
						sim.dispose();
					}
				}
				expect(off, `things knocked off, from ${from}`).toBeGreaterThanOrEqual(least);
			}
			expect(problems.slice(0, 10)).toEqual([]);
		},
		WHOLE_ROUNDS,
	);
});
