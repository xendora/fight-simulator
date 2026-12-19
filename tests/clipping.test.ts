import { describe, expect, it } from "vitest";
import { Animator } from "../src/anim/animator";
import { Cape, capeInputs, newCapeInputs } from "../src/anim/cape";
import { CLEAR_TOLERANCE, Clearance } from "../src/anim/clearance";
import { POSES } from "../src/anim/poses";
import { limpFrame, Ragdoll } from "../src/anim/ragdoll";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";
import { type ArenaDef, testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { MOVES, totalFrames } from "../src/content/moves";
import { TrainingDummy } from "../src/sim/ai/trainingDummy";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";
import { DT } from "../src/sim/time";
import type { Vec3 } from "../src/sim/vec";

/**
 * No part of a fighter is ever drawn inside the floor, a wall or a block.
 *
 * Every pose, every move and every transition between them must keep this.
 * New moves and poses are covered automatically: the fights below are two
 * attack-mode dummies using the whole move list (strings, charges, grabs,
 * throws, pounces, leg smashes, stomps, jumps, knockdowns, get-ups) in the
 * open, against a wall, in a corner and beside a block, every hero in turn
 * (`lineup`). If something isn't reached by the dummies, add a scripted case
 * here.
 */

/**
 * Who fights in a scene's fight with this seed: the first two heroes with the first seed, and after that the third
 * against one or the other of them (by the scene, `at`, as well), so that each hero's own moves and build are seen
 * in every kind of place.
 */
function lineup(seed: number, at: number): [FighterDef, FighterDef] {
	const [kestrel, basalt, vesper] = heroes() as [FighterDef, FighterDef, FighterDef];
	if (seed === 1) return [kestrel, basalt];
	return (seed + at) % 2 === 0 ? [vesper, kestrel] : [basalt, vesper];
}

/** The drawing lifts the body by the character controller's skin; keep in step with render/fighterView.ts. */
const SKIN = 0.02;
/** Authored poses may touch the floor, but not sink into it by more than this. */
const POSE_TOLERANCE = 0.01;
/** On open ground, clearance should only ever need small corrections; a big one means a pose or move is badly made. */
const OPEN_GROUND_MAX_SHIFT = 0.35;

/** What a scene needs done to it before the fight: a car cut corner to corner, its halves where they came to rest. */
function prepare(where: string, sim: Sim): void {
	if (where.includes("brickwork")) {
		// Holes knocked in the brick walls beside them, from their side: loose bricks lie about where they fight,
		// and what's left of the walls is all steps and teeth.
		const d = sim.destruction;
		const rng = new Rng(9);
		const holes = where.includes("corner shop")
			? [
					[
						{ x: -14.25, y: 1.2, z: -17.2 },
						{ x: 1, y: 0, z: 0 },
					],
					[
						{ x: -14.25, y: 2.6, z: -19.8 },
						{ x: 1, y: 0, z: 0 },
					],
				]
			: [
					[
						{ x: 14.75, y: 1.2, z: -15.6 },
						{ x: -1, y: 0, z: 0 },
					],
					[
						{ x: 15.8, y: 1.4, z: -14.25 },
						{ x: 0, y: 0, z: 1 },
					],
					[
						{ x: 14.75, y: 3.5, z: -18 },
						{ x: -1, y: 0, z: 0 },
					],
				];
		for (const [at, dir] of holes) d?.smash(at as Vec3, dir as Vec3, 11, rng);
		for (let t = 0; t < 120; t++) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		return;
	}
	if (!where.endsWith("a car cut in two")) return;
	// (The first car is parked at (12.5, −5.5).)
	sim.props?.slice(0, { x: 12.5, y: 0, z: -5.5 }, 0.6, 0.8);
	for (let t = 0; t < 90; t++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
}

describe("no clipping", () => {
	it("a car cut in two is solid where it's still there, and nowhere else", () => {
		// What's left of a 2 m cube is its +x side; the cut runs a little off its middle.
		const half = {
			center: { x: 0, y: 1, z: 0 },
			half: { x: 1, y: 1, z: 1 },
			q: { x: 0, y: 0, z: 0, w: 1 },
			cut: { x: 1, y: 0, z: 0, d: 0.2 },
		};
		const c = new Clearance(testArena(), undefined, {
			solidBoxes: (out) => {
				out[0] = half;
				return 1;
			},
		});
		// (Read the moving solids, as fitting a body does.)
		const read = () => c.deepest(newJoints(), 1, { x: 30, y: 0, z: 30, yaw: 0, scale: 1 }, { x: 0, y: 0, z: 0 });
		read();
		const out = { x: 0, y: 0, z: 0 };
		// Where the other half was: nothing there now.
		expect(c.pushOut({ x: -0.7, y: 1, z: 0 }, 0.1, out)).toBe(false);
		// Just inside the cut: out through it, the short way (not across the whole box).
		expect(c.pushOut({ x: -0.1, y: 1, z: 0 }, 0.1, out)).toBe(true);
		expect(out.x).toBeCloseTo(-0.2, 5);
		expect(Math.abs(out.y) + Math.abs(out.z)).toBeLessThan(1e-9);
		// Deep in what's left, near its far side: out that side, as for any box.
		expect(c.pushOut({ x: 0.9, y: 1, z: 0 }, 0.1, out)).toBe(true);
		expect(out.x).toBeCloseTo(0.2, 5);
		// The cut the other way round: the other half, and the same spot is now inside it.
		half.cut = { x: -1, y: 0, z: 0, d: -0.2 };
		read();
		expect(c.pushOut({ x: -0.7, y: 1, z: 0 }, 0.1, out)).toBe(true);
		expect(c.pushOut({ x: 0.9, y: 1, z: 0 }, 0.1, out)).toBe(false);
	});

	it("every authored pose stands clear of the floor, on either build", () => {
		const c = new Clearance(testArena());
		const j = newJoints();
		const bad: string[] = [];
		for (const [name, p] of Object.entries(POSES)) {
			for (const def of heroes()) {
				// (Each pose by itself: nothing carried over from the last.)
				j.settled = false;
				solveSkeleton(p, def.look.bulk, j);
				const at = { x: 0, y: 0, z: 0, yaw: 0, scale: bodyScale(def) };
				const d = c.deepest(j, def.look.bulk, at, { x: 0, y: 0, z: 0 });
				if (d > POSE_TOLERANCE)
					bad.push(`${name} (${def.name}): ${c.deepestPart} ${(d * 100).toFixed(1)} cm into the floor`);
			}
		}
		expect(bad).toEqual([]);
	});

	// (Where each of the two starts: x and z, and for the last of these, how far up.)
	const places: [string, [number, number], [number, number], number?][] = [
		["in the open", [-1, 0], [1, 0]],
		["against a boundary wall", [27.5, 0], [29, 0]],
		["in a corner", [28, 28], [29, 29.2]],
		["beside a block", [-10, -5.6], [-10, -6.6]],
		["in the city, by a building they smash", [0, -15.5], [0, -17]],
		["in the city, by the tall apartments", [14, -14], [14.5, -15.5]],
		["in the city, among cars, crates and a lamp post", [9.5, -7], [11, -9.5]],
		["in the city, beside a car cut in two", [14.6, -7.6], [15.4, -8.8]],
		["in the city, between the kiosk and the hotel, by a fuel drum", [4.3, -18], [4.6, -16.2]],
		["in the city, in the plaza by the newsstand, a bench and a hydrant", [-5, 9], [-3.4, 10]],
		// Indoors: among the walls, doors and furniture of a ground-floor room, and on a floor slab upstairs.
		["in the city, in a ground-floor room of the apartments", [16.4, -17.2], [17.6, -16]],
		["in the city, upstairs in the apartments", [16.4, -17.2], [17.6, -16], 3.4],
		// With brickwork on: among loose bricks and walls with bricks knocked out of them.
		["in the city with brickwork, by the brick apartments", [14, -14], [14.2, -15.4]],
		["in the city with brickwork, by the corner shop", [-12.6, -17.2], [-11.4, -17.6]],
	];

	it.each(places)(
		"a long fight %s never draws anyone inside anything",
		async (where, a, b, up = 0) => {
			const arena: ArenaDef = where.startsWith("in the city")
				? cityArena({ brickwork: where.includes("brickwork") })
				: testArena();
			arena.spawns = [
				{ x: a[0], y: up, z: a[1] },
				{ x: b[0], y: up, z: b[1] },
			];
			// (Each fighter's own, as in the game: a limb's bend is kept from one frame to the next.)
			const bothJoints = [newJoints(), newJoints()];
			const shifts = [
				{ x: 0, y: 0, z: 0 },
				{ x: 0, y: 0, z: 0 },
			];
			const open = where === "in the open";
			const problems: string[] = [];
			// Indoors, a fight is watched for as long as it stays in the building it started in (out in the
			// street it is one of the fights above): more of them, so there's enough of it.
			const home = where.includes("the apartments") ? (cityArena().structures[1]?.inside?.space ?? null) : null;
			let indoors = 0;
			const at = places.findIndex((p) => p[0] === where);
			for (const seed of home ? [1, 2, 3, 4, 5, 6] : [1, 2]) {
				const sim = await Sim.create({ arena, seed, rules: { freeSuper: true }, fighters: lineup(seed, at) });
				prepare(where, sim);
				// Buildings count as solid while intact, and stop counting as they break.
				const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
				const dummies = [new TrainingDummy(seed * 7, sim), new TrainingDummy(seed * 13, sim)];
				for (const d of dummies) d.mode = "attack";
				const animators = [new Animator(), new Animator()];
				// Capes are part of the fighter: they're kept out of everything too.
				const capes = sim.fighters.map((f) => {
					const c = f.def.look.cape;
					return c ? new Cape({ length: c.length, width: 0.9, flare: c.flare }) : null;
				});
				const capeIn = newCapeInputs();
				const push = { x: 0, y: 0, z: 0 };
				for (let t = 0; t < 60 * 40; t++) {
					const [f0, f1] = sim.fighters;
					const props = sim.props ?? undefined;
					sim.step([
						(dummies[0] as TrainingDummy).think(f0, f1, props),
						(dummies[1] as TrainingDummy).think(f1, f0, props),
					]);
					sim.drainEvents();
					// Keep the fight going.
					for (const f of sim.fighters) {
						f.hp = f.def.maxHp;
						f.koed = false;
					}
					sim.winner = null;
					if (home) {
						const left = sim.fighters.some(
							(f) =>
								f.pos.x < home.min.x ||
								f.pos.x > home.max.x ||
								f.pos.z < home.min.z ||
								f.pos.z > home.max.z ||
								f.pos.y < up - 1.5,
						);
						if (left) break;
						indoors++;
					}
					for (const f of sim.fighters) {
						const pose = (animators[f.index] as Animator).update(f, 1, DT);
						const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
						const joints = bothJoints[f.index] as ReturnType<typeof newJoints>;
						const shift = shifts[f.index] as { x: number; y: number; z: number };
						const depth = clearance.fit(pose, f.def.look.bulk, at, joints, shift);
						const what = `${f.def.name} ${f.action.kind}${f.action.move ? `:${f.action.move}` : ""}${f.action.finish ? `:${f.action.finish}` : ""} frame ${f.action.frame}`;
						if (depth > CLEAR_TOLERANCE) {
							problems.push(
								`seed ${seed} tick ${t}: ${what}: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`,
							);
						}
						const cape = capes[f.index];
						if (cape) {
							const placed = { ...at, x: at.x + shift.x, y: at.y + shift.y, z: at.z + shift.z };
							capeInputs(joints, placed, f.def.look.bulk, capeIn);
							cape.step(DT, capeIn, at.scale, (p, r, out, toward) => clearance.pushOut(p, r, out, toward));
							for (let i = 0; i < cape.points.length; i += 3) {
								const p = {
									x: cape.points[i] as number,
									y: cape.points[i + 1] as number,
									z: cape.points[i + 2] as number,
								};
								if (!clearance.pushOut(p, 0, push)) continue;
								const deep = Math.hypot(push.x, push.y, push.z);
								if (deep > CLEAR_TOLERANCE) {
									problems.push(`seed ${seed} tick ${t}: ${what}: cape ${(deep * 100).toFixed(1)} cm inside`);
									break;
								}
							}
						}
						const moved = Math.hypot(shift.x, shift.y, shift.z);
						// (Hurled into a boundary wall, a body is against a wall, not on open ground: being kept out
						// of it is what clearance is for, and it is still checked for being drawn inside it above.)
						const atWall = arena.halfSize - Math.max(Math.abs(f.pos.x), Math.abs(f.pos.z)) < 1.5;
						// (Nor is it one that has come down against a block: the same goes for that.)
						const atBlock = arena.blocks.some(
							(b) =>
								(b.kind === "block" || b.kind === "ramp") &&
								Math.abs(f.pos.x - b.center.x) < b.half.x + 1.5 &&
								Math.abs(f.pos.z - b.center.z) < b.half.z + 1.5,
						);
						if (open && !atWall && !atBlock && moved > OPEN_GROUND_MAX_SHIFT) {
							problems.push(
								`seed ${seed} tick ${t}: ${what}: needed moving ${(moved * 100).toFixed(0)} cm on open ground`,
							);
						}
					}
				}
				sim.dispose();
			}
			expect(problems.slice(0, 10)).toEqual([]);
			if (home) expect(indoors).toBeGreaterThan(60 * 20);
		},
		60_000,
	);

	it.each(places)(
		"a knocked-out body gone limp %s stays out of everything",
		async (where, a, b, up = 0) => {
			const arena: ArenaDef = where.startsWith("in the city")
				? cityArena({ brickwork: where.includes("brickwork") })
				: testArena();
			arena.spawns = [
				{ x: a[0], y: up, z: a[1] },
				{ x: b[0], y: up, z: b[1] },
			];
			const problems: string[] = [];
			let knockouts = 0;
			const at = places.findIndex((p) => p[0] === where);
			for (const seed of [1, 2, 3]) {
				const sim = await Sim.create({ arena, seed, rules: { freeSuper: true }, fighters: lineup(seed, at) });
				prepare(where, sim);
				const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
				const dummies = [new TrainingDummy(seed * 7, sim), new TrainingDummy(seed * 13, sim)];
				for (const d of dummies) d.mode = "attack";
				const animators = [new Animator(), new Animator()];
				const joints = [newJoints(), newJoints()];
				const limpShifts = [
					{ x: 0, y: 0, z: 0 },
					{ x: 0, y: 0, z: 0 },
				];
				const place = { x: 0, y: 0, z: 0, yaw: 0, scale: 1 };
				let limp: { who: 0 | 1; body: Ragdoll; ticks: number } | null = null;
				// Fight a while, then the next hit on player 2 is the knockout; watch the body for five seconds.
				const weakenAt = 200 + seed * 150;
				for (let t = 0; t < 60 * 60 && (!limp || limp.ticks < 300); t++) {
					const [f0, f1] = sim.fighters;
					const props = sim.props ?? undefined;
					sim.step([
						(dummies[0] as TrainingDummy).think(f0, f1, props),
						(dummies[1] as TrainingDummy).think(f1, f0, props),
					]);
					sim.drainEvents();
					if (!limp) {
						f0.hp = f0.def.maxHp;
						f1.hp = t >= weakenAt ? Math.min(f1.hp, 1) : f1.def.maxHp;
					}
					for (const f of sim.fighters) {
						const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
						const j = joints[f.index] as ReturnType<typeof newJoints>;
						const shift = limpShifts[f.index] as { x: number; y: number; z: number };
						if (limp && limp.who === f.index) {
							// As the game draws it (see FighterView): towed while the simulation still carries the body.
							const moving = f.action.kind === "launched" || Math.hypot(f.vel.x, f.vel.z) > 0.6;
							place.yaw = at.yaw;
							place.scale = at.scale;
							const depth = limpFrame(limp.body, DT, moving ? at : null, clearance, f.def.look.bulk, place, j, shift);
							limp.ticks++;
							if (depth > CLEAR_TOLERANCE) {
								problems.push(
									`seed ${seed} tick ${t}: limp ${f.def.name} ${limp.ticks} ticks in: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`,
								);
							}
							continue;
						}
						const pose = (animators[f.index] as Animator).update(f, 1, DT);
						clearance.fit(pose, f.def.look.bulk, at, j, shift);
						if (f.koed && !limp) {
							const hit = f.lastHit;
							const power = hit ? 2 + 5 * hit.strength : 2;
							const spin = hit ? { x: hit.dirX * power, y: 1.5, z: hit.dirZ * power } : { x: 0, y: 0, z: 0 };
							const from = { ...at, x: at.x + shift.x, y: at.y + shift.y, z: at.z + shift.z };
							limp = {
								who: f.index,
								body: new Ragdoll(j, from, f.def.look.bulk, f.vel, spin, f.def.gravity),
								ticks: 0,
							};
							knockouts++;
						}
					}
				}
				sim.dispose();
			}
			expect(knockouts).toBeGreaterThan(0);
			expect(problems.slice(0, 10)).toEqual([]);
		},
		60_000,
	);
});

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
					const animators = [new Animator(), new Animator()];
					const bothJoints = [newJoints(), newJoints()];
					const shifts = [
						{ x: 0, y: 0, z: 0 },
						{ x: 0, y: 0, z: 0 },
					];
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
						for (const f of sim.fighters) {
							seen.add(f.action.kind === "getup" && f.action.spring ? "spring" : f.action.kind);
							const pose = (animators[f.index] as Animator).update(f, 1, DT);
							const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
							const joints = bothJoints[f.index] as ReturnType<typeof newJoints>;
							const shift = shifts[f.index] as { x: number; y: number; z: number };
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
		60_000,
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
		["past a parked car", true, [8.5, -2.4], [17, -2.4]],
		["at someone against the apartments", true, [4, -19], [12.9, -19]],
		["down a ground-floor room", true, [14, -23], [14, -18.6]],
		["upstairs, along a floor slab", true, [16, -20], [16, -16], 3.4],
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
					const animators = [new Animator(), new Animator()];
					const bothJoints = [newJoints(), newJoints()];
					const shifts = [
						{ x: 0, y: 0, z: 0 },
						{ x: 0, y: 0, z: 0 },
					];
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
						for (const f of sim.fighters) {
							const pose = (animators[f.index] as Animator).update(f, 1, DT);
							const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
							const joints = bothJoints[f.index] as ReturnType<typeof newJoints>;
							const shift = shifts[f.index] as { x: number; y: number; z: number };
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
		60_000,
	);
});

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
			const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
			const animators = [new Animator(), new Animator()];
			const bothJoints = [newJoints(), newJoints()];
			const shifts = [
				{ x: 0, y: 0, z: 0 },
				{ x: 0, y: 0, z: 0 },
			];
			const capes = sim.fighters.map((f) => {
				const c = f.def.look.cape;
				return c ? new Cape({ length: c.length, width: 0.9, flare: c.flare }) : null;
			});
			const capeIn = newCapeInputs();
			const push = { x: 0, y: 0, z: 0 };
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
				for (const f of sim.fighters) {
					const pose = (animators[f.index] as Animator).update(f, 1, DT);
					const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
					const joints = bothJoints[f.index] as ReturnType<typeof newJoints>;
					const shift = shifts[f.index] as { x: number; y: number; z: number };
					const depth = clearance.fit(pose, f.def.look.bulk, at, joints, shift);
					const what = `${f.def.name} ${f.action.kind}${f.action.finish ? `:${f.action.finish}` : ""} frame ${f.action.frame}`;
					if (depth > CLEAR_TOLERANCE) {
						problems.push(`tick ${t}: ${what}: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`);
					}
					const cape = capes[f.index];
					if (!cape) continue;
					const placed = { ...at, x: at.x + shift.x, y: at.y + shift.y, z: at.z + shift.z };
					capeInputs(joints, placed, f.def.look.bulk, capeIn);
					cape.step(DT, capeIn, at.scale, (p, r, out, toward) => clearance.pushOut(p, r, out, toward));
					for (let i = 0; i < cape.points.length; i += 3) {
						const p = { x: cape.points[i] as number, y: cape.points[i + 1] as number, z: cape.points[i + 2] as number };
						if (!clearance.pushOut(p, 0, push)) continue;
						const deep = Math.hypot(push.x, push.y, push.z);
						if (deep > CLEAR_TOLERANCE) {
							problems.push(`tick ${t}: ${what}: cape ${(deep * 100).toFixed(1)} cm inside`);
							break;
						}
					}
				}
			}
			sim.dispose();
			expect(hurled).toBe(true);
			expect(problems.slice(0, 10)).toEqual([]);
		},
		60_000,
	);
});
