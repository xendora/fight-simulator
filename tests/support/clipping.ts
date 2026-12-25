import { expect, it } from "vitest";
import { Animator } from "../../src/anim/animator";
import { CAPE_COLS, CAPE_ROWS, type Cape, type CapePlace } from "../../src/anim/cape";
import { capeOf, type WornCape } from "../../src/anim/capeSheet";
import { CLEAR_TOLERANCE, Clearance } from "../../src/anim/clearance";
import { groundOf } from "../../src/anim/groundOf";
import { posePair, SKIN, standOn } from "../../src/anim/pair";
import { limpFrame, Ragdoll } from "../../src/anim/ragdoll";
import { caughtIn, newCaught } from "../../src/anim/scarf";
import { type Joints, newJoints, rotateBy } from "../../src/anim/skeleton";
import type { Terrain } from "../../src/anim/terrain";
import { type ArenaDef, testArena } from "../../src/content/arena";
import { cityArena, isCity } from "../../src/content/city";
import { bodyScale, type FighterDef, heroes } from "../../src/content/fighters";
import { type Opponent, opponentDef, ROSTER } from "../../src/content/ladder";
import { POLICE } from "../../src/content/police";
import { TrainingDummy } from "../../src/sim/ai/trainingDummy";
import type { FighterState } from "../../src/sim/fighter";
import { shielded } from "../../src/sim/guard";
import { Button, makeInput, NEUTRAL } from "../../src/sim/input";
import type { Props } from "../../src/sim/props";
import { Rng } from "../../src/sim/rng";
import { Sim } from "../../src/sim/sim";
import { DT } from "../../src/sim/time";
import type { Vec3 } from "../../src/sim/vec";
import { WHOLE_ROUNDS } from "./limits";
import { DrawnSkin } from "./skins";

/** On open ground, clearance should only ever need small corrections; a big one means a pose or move is badly made. */
const OPEN_GROUND_MAX_SHIFT = 0.35;

/**
 * How deep in anything the skin itself may be (metres), as the gritty look draws it. It's kept out by the balls that stand
 * for it (see `Clearance`), and between two of those, and at the odd fold of a boot, it's a little outside them. And how
 * many ticks go by between one look at it and the next.
 */
const SKIN_DEEP = 0.02;
const SKIN_EVERY = 3;

/** A place to fight in: what it is, where each of the two starts (x and z), and how far up: both of them, or each. */
type Place = [string, [number, number], [number, number], (number | [number, number])?];

/** Where a scene's two start. */
const spawnsOf = ([, a, b, up = 0]: Place): [Vec3, Vec3] => {
	const [ya, yb] = typeof up === "number" ? [up, up] : up;
	return [
		{ x: a[0], y: ya, z: a[1] },
		{ x: b[0], y: yb, z: b[1] },
	];
};

/**
 * Where the fights are. Each group is played by a file of its own, `clipping.<group>.test.ts` (the arena's by
 * `clipping.test.ts`), so that they run side by side: together they are nearly a third of all the tests' time.
 */
export const PLACES = {
	arena: [
		["in the open", [-1, 0], [1, 0]],
		["against a boundary wall", [27.5, 0], [29, 0]],
		["in a corner", [28, 28], [29, 29.2]],
		["beside a block", [-10, -5.6], [-10, -6.6]],
	],
	buildings: [
		["in the city, by a building they smash", [0, -15.5], [0, -17]],
		["in the city, by the tall apartments", [14, -14], [14.5, -15.5]],
	],
	street: [
		["in the city, among cars, crates and a lamp post", [9.5, -7], [11, -9.5]],
		["in the city, beside a car cut in two", [14.6, -7.6], [15.4, -8.8]],
		["in the city, between the kiosk and the hotel, by a fuel drum", [4.3, -18], [4.6, -16.2]],
		["in the city, in the plaza by the newsstand, a bench and a hydrant", [-5, 9], [-3.4, 10]],
	],
	// Indoors: among the walls, doors and furniture of a ground-floor room, and on a floor slab upstairs.
	indoors: [
		["in the city, in a ground-floor room of the apartments", [16.4, -17.2], [17.6, -16]],
		["in the city, upstairs in the apartments", [16.4, -17.2], [17.6, -16], 3.4],
	],
	// With brickwork on: among loose bricks and walls with bricks knocked out of them.
	brickwork: [
		["in the city with brickwork, by the brick apartments", [14, -14], [14.2, -15.4]],
		["in the city with brickwork, by the corner shop", [-12.6, -17.2], [-11.4, -17.6]],
	],
	// Under a roof on posts, open to the street: among sheets of glass and a bench, and among racks and a stall.
	stands: [
		["in the city, in the bus shelter", [9, 2.9], [9, 4.3]],
		["in the city, in the newsstand", [-7.6, 5.7], [-6.7, 6.4]],
	],
	// Along fronts with things on them: under awnings, and by drainpipes.
	fronts: [
		["in the city, along the corner shop's front, under its awnings", [-20.6, -14.2], [-22, -13.6]],
		["in the city, along the diner's front, by its drainpipe", [16.1, -3.4], [16.4, -5.2]],
	],
	// Where the ground isn't all on one level: on the road and off it, over a kerb and back.
	kerbs: [
		["in the city, across the kerb between the plaza and the road", [1, -10.4], [1.4, -11.7]],
		["in the city, round a corner of a pavement, a barrier across its kerb", [3.2, -25.8], [4.2, -26.6]],
	],
	// On a flight of stairs, one of them a few steps up from the other: off the ground floor, and with a flight over it.
	stairs: [
		["in the city, on the stairs of the offices", [-22.33, 17.3], [-22.33, 16.1], [1.9, 3]],
		["in the city, on the stairs of the hotel, two storeys up", [7.17, -23.4], [7.17, -22.2], [8.7, 7.75]],
	],
	// Begun with what has a use of its own in use: a cover on one's arm, a motorbike in one's hands, a box about to go off, a
	// car with somebody in it who has had enough.
	things: [
		["in the city, one of them holding a manhole cover", [4.2, -14.5], [6, -12.6]],
		["in the city, one of them holding a motorbike", [17.6, 8.55], [19.8, 10.4]],
		["in the city, round a junction box as it goes off", [15.7, -3.3], [15.5, -1.9]],
		["in the city, in the way of a car that's pulling out", [-10.6, -11.1], [-11.4, -13.7]],
	],
	// With the police there: over and round their low barriers, and by one of their cars. (Last, so that who fights in each of
	// the others stays as it was: see `lineup`.)
	police: [["in the city, by the police's barriers and one of their cars", [20.1, -13.7], [21.7, -13.9]]],
} satisfies Record<string, Place[]>;

/** Every place there is, in order: which one it is has a say in who fights there. */
const ALL: Place[] = Object.values(PLACES).flat();

/**
 * Who fights in a scene's fight with this seed: the first two heroes with the first seed, and after that the third
 * against one or the other of them (by the scene, `at`, as well), so that each hero's own moves and build are seen
 * in every kind of place. And the second of them is one of the ladder's, on that hero's body: the same moves, with all
 * that they wear over it, each of them in his turn.
 */
function lineup(seed: number, at: number): [FighterDef, FighterDef] {
	const all = heroes();
	const [me, them] = seed === 1 ? [0, 1] : (seed + at) % 2 === 0 ? [2, 0] : [1, 2];
	const theirs = ROSTER.filter((o) => o.body === them);
	return [all[me] as FighterDef, opponentDef(theirs[((seed + at) >> 1) % theirs.length] as Opponent)];
}

/** Is something the police have brought (a barrier, or one of their cars) right by there? */
function besideTheirs(props: Props, at: Readonly<Vec3>): boolean {
	for (let i = 0; i < props.count; i++) {
		if (props.kind(i) !== "trestle" && props.def(i).color !== POLICE.paint) continue;
		if (props.present(i) && props.distanceTo(i, at) < 0.6) return true;
	}
	return false;
}

/** Where somebody's drawn (as `FighterView` has it): on the ground as that is under them. */
function placeOf(f: Readonly<FighterState>, ground: Terrain | null): CapePlace {
	const { down } = standOn(ground, f);
	return { x: f.pos.x, y: f.pos.y - SKIN + down, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
}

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
	const [, held] = /holding a (?:manhole |motor)(\w+)/.exec(where) ?? [];
	if (held) {
		// The first of them picks up the one they're beside.
		const [me] = sim.fighters;
		for (let t = 0; t < 90 && me.action.kind !== "carry"; t++)
			sim.step([t === 0 ? makeInput(0, 0, Button.Grab) : NEUTRAL, NEUTRAL]);
		expect(me.holdingKind).toBe(held);
		sim.drainEvents();
		return;
	}
	if (where.includes("a junction box")) {
		const props = sim.props as Props;
		const by = sim.fighters[0].pos;
		let box = 0;
		while (props.kind(box) !== "junction" || Math.hypot(props.def(box).at.x - by.x, props.def(box).at.z - by.z) > 3)
			box++;
		props.hit(box, props.position(box), { x: 0, y: 0, z: 0 }, 9999);
		return;
	}
	if (where.includes("a car that's pulling out")) {
		sim.crowd?.scare("blast", (sim.props as Props).position(sim.getaway?.car ?? -1), 3);
		return;
	}
	if (!where.endsWith("a car cut in two")) return;
	// (The first car is parked at (12.5, −5.5).)
	sim.props?.slice(0, { x: 12.5, y: 0, z: -5.5 }, 0.6, 0.8);
	for (let t = 0; t < 90; t++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
}

/** Does this cape hang down its wearer's chest: is the middle of it in front of theirs? */
function downTheChest(cape: Cape, j: Readonly<Joints>, place: Readonly<CapePlace>): boolean {
	const i = (Math.floor(CAPE_ROWS / 2) * CAPE_COLS + Math.floor(CAPE_COLS / 2)) * 3;
	const x = (cape.points[i] as number) - place.x;
	const y = (cape.points[i + 1] as number) - place.y;
	const z = (cape.points[i + 2] as number) - place.z;
	const c = Math.cos(place.yaw);
	const s = Math.sin(place.yaw);
	const k = place.scale;
	const from = { x: (x * c - z * s) / k - j.chest.x, y: y / k - j.chest.y, z: (x * s + z * c) / k - j.chest.z };
	const way = { x: 0, y: 0, z: 0 };
	const ahead = rotateBy(j.qChest, 0, 0, 1, way);
	const front = from.x * ahead.x + from.y * ahead.y + from.z * ahead.z;
	const left = rotateBy(j.qChest, 1, 0, 0, way);
	const aside = Math.abs(from.x * left.x + from.y * left.y + from.z * left.z);
	return front > 0.05 && aside < 0.3;
}

const push = { x: 0, y: 0, z: 0 };
/** How deep in anything solid the worst of these points is (metres). */
export function deepest(points: ArrayLike<number>, clearance: Clearance): number {
	let worst = 0;
	for (let i = 0; i < points.length; i += 3) {
		const p = { x: points[i] as number, y: points[i + 1] as number, z: points[i + 2] as number };
		if (clearance.pushOut(p, 0, push)) worst = Math.max(worst, Math.hypot(push.x, push.y, push.z));
	}
	return worst;
}

const caught = newCaught();
/**
 * Whatever one of them has lashed out of her hand (see LASH), drawn once both of them are where they'll be drawn, as the
 * game does: how deep in anything solid the worst of it is (metres), or null, there's none out.
 */
export function scarfIn(
	who: 0 | 1,
	fighters: Sim["fighters"],
	capes: readonly (WornCape | null)[],
	joints: readonly Joints[],
	places: readonly CapePlace[],
	clearance: Clearance,
): number | null {
	const cape = capes[who];
	const them = fighters[1 - who] as (typeof fighters)[0];
	const there = joints[1 - who];
	const at = places[1 - who];
	if (!cape?.scarf || !there || !at) return null;
	caughtIn(there, at, them.def.look.bulk, caught);
	return cape.lash(DT, 1, fighters[who], caught, clearance) ? deepest(cape.scarf.points, clearance) : null;
}

/** Long fights in each of a group's places, and the limp body of someone knocked out there: neither is ever inside anything. */
export function neverClip(group: keyof typeof PLACES): void {
	const places: Place[] = PLACES[group];

	it.each(places)(
		"a long fight %s never draws anyone inside anything",
		async (...place) => {
			const [where] = place;
			const arena: ArenaDef = where.startsWith("in the city")
				? cityArena({ brickwork: where.includes("brickwork") })
				: testArena();
			arena.spawns = spawnsOf(place as Place);
			if (group === "police" && isCity(arena)) arena.answer = 2;
			// (What they're drawn on, as in the game: a city's roads lie lower than its pavements.)
			const ground = isCity(arena) ? groundOf(arena) : null;
			// (Each fighter's own, as in the game: a limb's bend is kept from one frame to the next.)
			const bothJoints = [newJoints(), newJoints()];
			const shifts = [
				{ x: 0, y: 0, z: 0 },
				{ x: 0, y: 0, z: 0 },
			] as const;
			const open = where === "in the open";
			const problems: string[] = [];
			// Indoors, a fight is watched for as long as it stays in the building it started in, and upstairs on that floor
			// (out in the street it is one of the fights above): more of them, so there's enough of it. One begun on some
			// stairs, only while it's still somewhere near them: more again.
			const stairs = where.includes("on the stairs");
			// (And one begun with something in hand, for as long as it takes to use it: more, and shorter, as well.)
			const things = group === "things";
			const used = { covered: 0, let: 0, swung: 0, shocked: 0, driven: 0, brought: 0 };
			const [, within] = /(?:room of|upstairs in|stairs of) the (\w+)/.exec(where) ?? [];
			const home = cityArena().structures.find((s) => s.name.toLowerCase() === within)?.inside ?? null;
			const least = stairs ? -1 : Math.min(...arena.spawns.map((s) => s.y)) - 1.5;
			let indoors = 0;
			let climbing = 0;
			// How long capes were watched, and for how much of it one hung down the chest, not the back.
			const worn = { ticks: 0, inFront: 0 };
			const at = ALL.findIndex((p) => p[0] === where);
			for (const seed of Array.from({ length: stairs || things ? 16 : home ? 6 : 2 }, (_, i) => i + 1)) {
				const sim = await Sim.create({ arena, seed, rules: { freeSuper: true }, fighters: lineup(seed, at) });
				prepare(where, sim);
				// Buildings count as solid while intact, and stop counting as they break.
				const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
				clearance.ground = ground;
				const dummies = [new TrainingDummy(seed * 7, sim), new TrainingDummy(seed * 13, sim)];
				for (const d of dummies) d.mode = "attack";
				const animators = [new Animator(), new Animator()] as const;
				// Capes are part of the fighter: they're kept out of everything too.
				const capes = sim.fighters.map((f) => capeOf(f.def));
				const skins = sim.fighters.map((f) => new DrawnSkin(f.def));
				const drawnAt: CapePlace[] = [];
				// (A motorbike they'd always sling: every other time, it's brought down first.)
				const down = where.endsWith("a motorbike") && seed % 2 === 0 ? 60 : 0;
				for (let t = 0; t < 60 * (stairs || things ? 10 : 40); t++) {
					const [f0, f1] = sim.fighters;
					const props = sim.props ?? undefined;
					sim.step([
						t < down
							? makeInput(0, 0, t === 10 ? Button.Punch : 0)
							: (dummies[0] as TrainingDummy).think(f0, f1, props),
						(dummies[1] as TrainingDummy).think(f1, f0, props),
					]);
					for (const e of sim.drainEvents()) {
						if (e.type === "propThrow" && !e.kicked) used.let++;
						else if (e.type === "swing") used.swung++;
						else if (e.type === "hit" && e.move === "shock") used.shocked++;
					}
					for (const f of sim.fighters) if (shielded(f)) used.covered++;
					if (sim.getaway?.phase === "going") used.driven++;
					if (props && sim.fighters.some((f) => besideTheirs(props, f.pos))) used.brought++;
					// Keep the fight going.
					for (const f of sim.fighters) {
						f.hp = f.def.maxHp;
						f.koed = false;
					}
					sim.winner = null;
					if (home) {
						const { min, max } = home.space;
						const left = sim.fighters.some(
							({ pos: { x, y, z } }) => x < min.x || x > max.x || z < min.z || z > max.z || y < least,
						);
						if (left) break;
						indoors++;
						if (sim.fighters.some((f) => sim.destruction?.flightAt(f.pos.x, f.pos.y, f.pos.z))) climbing++;
					}
					const poses = posePair(sim.fighters, animators, DT, shifts, null, ground);
					for (const f of sim.fighters) {
						const pose = poses[f.index];
						const at = placeOf(f, ground);
						const joints = bothJoints[f.index] as ReturnType<typeof newJoints>;
						const shift = shifts[f.index];
						const depth = clearance.fit(pose, f.def.look.bulk, at, joints, shift);
						const what = `${f.def.name} ${f.action.kind}${f.action.move ? `:${f.action.move}` : ""}${f.action.finish ? `:${f.action.finish}` : ""} frame ${f.action.frame}`;
						if (depth > CLEAR_TOLERANCE) {
							problems.push(
								`seed ${seed} tick ${t}: ${what}: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`,
							);
						}
						const placed = { ...at, x: at.x + shift.x, y: at.y + shift.y, z: at.z + shift.z };
						drawnAt[f.index] = placed;
						const skin = skins[f.index] as DrawnSkin;
						const inIt = t % SKIN_EVERY === 0 ? skin.inside(joints, placed, clearance) : 0;
						if (inIt > SKIN_DEEP)
							problems.push(
								`seed ${seed} tick ${t}: ${what}: ${skin.part}'s skin ${(inIt * 100).toFixed(1)} cm inside`,
							);
						const cape = capes[f.index];
						if (cape) {
							cape.update(DT, joints, placed, clearance, f);
							worn.ticks++;
							if (downTheChest(cape.cloth, joints, placed)) worn.inFront++;
							const deep = deepest(cape.sheet.points, clearance);
							if (deep > CLEAR_TOLERANCE)
								problems.push(`seed ${seed} tick ${t}: ${what}: cape ${(deep * 100).toFixed(1)} cm inside`);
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
					for (const f of sim.fighters) {
						const deep = scarfIn(f.index, sim.fighters, capes, bothJoints, drawnAt, clearance);
						if (deep !== null && deep > CLEAR_TOLERANCE)
							problems.push(
								`seed ${seed} tick ${t}: ${f.def.name} ${f.action.kind} frame ${f.action.frame}: scarf ${(deep * 100).toFixed(1)} cm inside`,
							);
					}
				}
				sim.dispose();
			}
			expect(problems.slice(0, 10)).toEqual([]);
			expect(worn.inFront / worn.ticks, "of the time, a cape hung down its wearer's chest").toBeLessThan(0.01);
			if (home) expect(indoors).toBeGreaterThan(60 * 20);
			if (stairs) expect(climbing).toBeGreaterThan(60 * 15);
			// (And what it was begun with was used.)
			if (where.endsWith("a manhole cover")) expect(Math.min(used.covered / 30, used.let)).toBeGreaterThan(5);
			if (where.endsWith("a motorbike")) expect(Math.min(used.swung, used.let)).toBeGreaterThan(5);
			if (where.includes("a junction box")) expect(used.shocked).toBeGreaterThan(10);
			if (where.includes("a car that's pulling out")) expect(used.driven).toBeGreaterThan(60 * 10);
			if (group === "police") expect(used.brought).toBeGreaterThan(60 * 5);
		},
		WHOLE_ROUNDS,
	);

	it.each(places)(
		"a knocked-out body gone limp %s stays out of everything",
		async (...place) => {
			const [where] = place;
			const arena: ArenaDef = where.startsWith("in the city")
				? cityArena({ brickwork: where.includes("brickwork") })
				: testArena();
			arena.spawns = spawnsOf(place as Place);
			if (group === "police" && isCity(arena)) arena.answer = 2;
			const ground = isCity(arena) ? groundOf(arena) : null;
			const problems: string[] = [];
			let knockouts = 0;
			const at = ALL.findIndex((p) => p[0] === where);
			for (const seed of [1, 2, 3]) {
				const sim = await Sim.create({ arena, seed, rules: { freeSuper: true }, fighters: lineup(seed, at) });
				prepare(where, sim);
				const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
				clearance.ground = ground;
				const dummies = [new TrainingDummy(seed * 7, sim), new TrainingDummy(seed * 13, sim)];
				for (const d of dummies) d.mode = "attack";
				const animators = [new Animator(), new Animator()] as const;
				const joints = [newJoints(), newJoints()] as const;
				const skins = sim.fighters.map((f) => new DrawnSkin(f.def));
				const limpShifts = [
					{ x: 0, y: 0, z: 0 },
					{ x: 0, y: 0, z: 0 },
				] as const;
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
					const down: { who: 0 | 1; body: Ragdoll; ticks: number } | null = limp;
					const poses = posePair(
						sim.fighters,
						animators,
						DT,
						limpShifts,
						down && { ...down, joints: joints[down.who], place },
						ground,
					);
					for (const f of sim.fighters) {
						const at = placeOf(f, ground);
						const j = joints[f.index];
						const shift = limpShifts[f.index];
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
							const skin = skins[f.index] as DrawnSkin;
							const inIt = t % SKIN_EVERY === 0 ? skin.inside(j, place, clearance) : 0;
							if (inIt > SKIN_DEEP)
								problems.push(
									`seed ${seed} tick ${t}: limp ${f.def.name} ${limp.ticks} ticks in: ${skin.part}'s skin ${(inIt * 100).toFixed(1)} cm inside`,
								);
							continue;
						}
						clearance.fit(poses[f.index], f.def.look.bulk, at, j, shift);
						// (Held on the blow till it lets go of them, and then limp.)
						if (!limp && animators[f.index].limp(f)) {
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
		WHOLE_ROUNDS,
	);
}
