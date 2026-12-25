import { afterEach, describe, expect, it } from "vitest";
import { groundOf } from "../src/anim/groundOf";
import { Treads } from "../src/anim/treads";
import { type CityDef, cityArena, SMASH, type StructureDef } from "../src/content/city";
import { type FighterDef, heroes } from "../src/content/fighters";
import { GRAB } from "../src/content/grabs";
import { alongFlight, type Flight, feetOn, runOf, STAIRS, upWay } from "../src/content/stairs";
import { type Leg, Ways } from "../src/sim/ai/ways";
import type { Destruction } from "../src/sim/destruction";
import { type FighterState, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { DrawnPair } from "./support/drawn";
import { ON_IT, soles } from "./support/feet";
import { WHOLE_CITY } from "./support/limits";

/**
 * Stairs: how anybody gets upstairs on their own two feet (src/content/stairs.ts, `onStairs` in rules/moving.ts), drawn
 * with each foot on a tread (src/anim/treads.ts), and the way through a building by them (src/sim/ai/ways.ts).
 */

const city = cityArena();
const all = heroes();
/** Kept off whatever they're on by this much. */
const SKIN = 0.02;

interface Way {
	s: StructureDef;
	f: Flight;
	name: string;
}
const FLIGHTS: Way[] = city.structures.flatMap((s) =>
	(s.inside?.flights ?? []).map((f) => ({ s, f, name: `the ${s.name}'s, up from storey ${f.storey}` })),
);
const flight = (building: string, storey = 0) =>
	FLIGHTS.find((w) => w.s.name === building && w.f.storey === storey) as Way;

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** So far along a flight and out from the middle of it: where that is, and how high somebody's feet are on it there. */
function at(f: Flight, along: number, out: number, def: FighterDef, up = 0): Vec3 {
	const [ux, uz] = upWay(f.up);
	const [ox, oz] = upWay(f.off);
	const on = feetOn(f, along, out, def.radius, SKIN, SMASH.inset)?.up ?? f.foot.y;
	const y = along >= runOf(f) ? f.head.y : Math.max(on, f.foot.y);
	return { x: f.foot.x + ux * along + ox * out, y: y + up, z: f.foot.z + uz * along + oz * out };
}

/** The street with nothing in it but the buildings, and somebody put there; the other's somewhere else, out of the way. */
async function put(def: FighterDef, me: Vec3, them: Vec3 = { x: 0, y: 0, z: 12 }, other = all[1] as FighterDef) {
	const arena: CityDef = { ...city, props: [], crowd: 0, spawns: [me, them] };
	const sim = await Sim.create({
		arena,
		fighters: [def, other],
		seed: 1,
		rules: { noKoBefore: 1e9 },
	});
	sims.push(sim);
	return { sim, me: sim.fighters[0], them: sim.fighters[1], d: sim.destruction as Destruction };
}

const wait = (sim: Sim, ticks: number, press: readonly [InputFrame, InputFrame] = [NEUTRAL, NEUTRAL]) => {
	for (let t = 0; t < ticks; t++) sim.step(press);
};

describe("a flight of stairs", () => {
	it("goes up from every storey to the next, wherever there's a room for one", () => {
		const count = Object.fromEntries(city.structures.map((s) => [s.name, s.inside?.flights.length ?? 0]));
		expect(count).toMatchObject({ Apartments: 3, Offices: 1, Warehouse: 1, Bank: 2, Hotel: 4, Bookshop: 1 });
		// (The Bank's lower wing has no room for one: a hole in its ceiling, as they all once had.)
		expect(FLIGHTS).toHaveLength(12);
		for (const { s, f, name } of FLIGHTS) {
			const floors = s.inside?.floors as number[];
			expect(f.foot.y, name).toBeCloseTo(floors[f.storey] as number, 6);
			expect(f.head.y, name).toBeCloseTo(floors[f.storey + 1] as number, 6);
			expect(f.steps * f.rise, name).toBeCloseTo(f.head.y - f.foot.y, 6);
			// No steeper than anybody can run up, and no step higher than a stride's.
			expect(f.rise, name).toBeLessThanOrEqual(STAIRS.rise);
			expect(f.rise / f.tread, name).toBeLessThanOrEqual(STAIRS.steepest + 1e-9);
		}
	});

	it("is solid steps, each over the back of the one before, with no way to see through between them", () => {
		for (const { s, f, name } of FLIGHTS) {
			const steps = s.chunks.filter((c) => c.kind === "stair" && c.stair?.flight === f.storey);
			expect(steps, name).toHaveLength(f.steps - 1);
			for (const [n, c] of steps.entries()) {
				const { along, out } = alongFlight(f, c.center.x, c.center.z);
				expect(along, name).toBeCloseTo((n + 0.5) * f.tread, 6);
				expect(out, name).toBeCloseTo(0, 6);
				expect(c.center.y + c.half.y, name).toBeCloseTo(f.foot.y + (n + 1) * f.rise, 6);
				const last = steps[n - 1];
				if (last) expect(c.center.y - c.half.y, name).toBeLessThan(last.center.y + last.half.y);
			}
		}
	});

	it("has room over all of it for the tallest of them, right up to the landing", async () => {
		const { sim, me } = await put(all[2] as FighterDef, { x: 0, y: 0, z: 0 });
		wait(sim, 1);
		for (const def of all) {
			Object.assign(me, { def });
			for (const { f, name } of FLIGHTS) {
				for (let along = 0; along < runOf(f) - 0.3; along += 0.1) {
					for (const out of [0, f.wide / 2 - def.radius]) {
						Object.assign(me.pos, at(f, along, out, def));
						expect(sim.headroom(me, 1), `${def.name} ${along.toFixed(1)} m up ${name}`).toBeGreaterThan(0.03);
					}
				}
			}
		}
	});
});

describe("going up and down them", () => {
	it.each(FLIGHTS.map((w, i) => [w.name, w, i] as const))(
		"%s: up it and down it again, with nothing in the way",
		{
			timeout: WHOLE_CITY,
		},
		async (_, { f }, n) => {
			const [ux, uz] = upWay(f.up);
			const [ox, oz] = upWay(f.off);
			for (const [h, def] of all.entries()) {
				// Each of them another way, by turns: at a stroll, a run or a sprint; from in front of it, or from the side.
				const [pace, held] = (
					[
						[0.45, 0],
						[1, 0],
						[1, Button.Dodge],
					] as const
				)[(n + h) % 3] as readonly [number, number];
				const side = (n + h) % 2 === 1;
				const said = `${def.name}, at ${pace}${held ? " and sprinting" : ""}${side ? ", from the side" : ""}`;
				const { sim, me } = await put(def, side ? at(f, -0.35, f.wide / 2 + 0.9, def) : at(f, -0.28, 0, def));
				let on = !side;
				let air = 0;
				let jerk = 0;
				/** A tick that way along it (1: up), keeping to the middle; and how long till they're there. */
				const go = (way: 1 | -1, there: () => boolean) => {
					for (let t = 0; t < 360; t++) {
						if (there()) return t;
						const { out } = alongFlight(f, me.pos.x, me.pos.z);
						if (Math.abs(out) < 0.25) on = true;
						const across = Math.max(-1, Math.min(1, out * 2));
						const x = (on ? ux * way : 0) - ox * across;
						const z = (on ? uz * way : 0) - oz * across;
						const l = Math.hypot(x, z) || 1;
						const was = { ...me.pos };
						sim.step([makeInput((x / l) * pace, (z / l) * pace, held), NEUTRAL]);
						if (!me.grounded) air++;
						const along = Math.hypot(me.pos.x - was.x, me.pos.z - was.z);
						jerk = Math.max(jerk, Math.abs(me.pos.y - was.y) - along);
					}
					return Number.POSITIVE_INFINITY;
				};
				// (At a run, a flight is some half a second.)
				const most = 60 + (60 * 1.6 * runOf(f)) / (def.runSpeed * pace);
				expect(
					go(1, () => me.pos.y > f.head.y - 0.2),
					`${said}, up`,
				).toBeLessThan(most);
				wait(sim, 20);
				expect(me.pos.y, `${said}, stood at the head of it`).toBeGreaterThan(f.head.y - 0.35);
				expect(
					go(-1, () => me.pos.y < f.foot.y + 0.3),
					`${said}, down`,
				).toBeLessThan(most);
				// Their feet never leave it, and it's a slope to them: they go up no faster than along (but for stepping onto it).
				expect(air, `${said}: ticks in the air`).toBeLessThanOrEqual(2);
				expect(jerk, `${said}: the most they went up and not along in a tick`).toBeLessThan(STAIRS.rises + 0.01);
			}
		},
	);

	it("at the head of one they get off to the side of it, whichever way they're going", {
		timeout: WHOLE_CITY,
	}, async () => {
		for (const [n, { f, name }] of FLIGHTS.entries()) {
			const def = all[n % 3] as FighterDef;
			const [ux, uz] = upWay(f.up);
			const [ox, oz] = upWay(f.off);
			for (const degrees of [0, 30, 60]) {
				const { sim, me } = await put(def, at(f, runOf(f) - 0.4, 0, def, 0.02));
				wait(sim, 25, [makeInput(ux, uz, 0), NEUTRAL]);
				const a = (degrees * Math.PI) / 180;
				const way = makeInput(ox * Math.cos(a) + ux * Math.sin(a), oz * Math.cos(a) + uz * Math.sin(a), 0);
				let t = 0;
				while (t < 60 && alongFlight(f, me.pos.x, me.pos.z).out < f.wide / 2 + 0.4) {
					sim.step([way, NEUTRAL]);
					t++;
				}
				expect(t, `${def.name}, ${degrees} degrees round from square to ${name}`).toBeLessThan(60);
				expect(Math.abs(me.pos.y - f.head.y), name).toBeLessThan(0.05);
			}
		}
	});

	it("stood still on one, they stay where they are", async () => {
		const { f } = flight("Hotel", 1);
		for (const def of all) {
			for (const along of [0.4, 1.3, 2.4]) {
				const { sim, me } = await put(def, at(f, along, 0, def, 0.02));
				wait(sim, 10);
				const was = { ...me.pos };
				wait(sim, 90);
				expect(Math.hypot(me.pos.x - was.x, me.pos.y - was.y, me.pos.z - was.z), def.name).toBeLessThan(0.005);
				expect([me.action.kind, me.grounded]).toEqual(["free", true]);
			}
		}
	});

	it("each foot that's down is on a tread, and stays there till it's picked up again", {
		timeout: WHOLE_CITY,
	}, async () => {
		const ground = groundOf(city);
		for (const [w, def, pace] of [
			[flight("Hotel", 1), all[0], 0.35],
			[flight("Apartments", 1), all[1], 0.35],
			[flight("Warehouse"), all[2], 0.35],
			[flight("Offices"), all[0], 1],
		] as const) {
			const { f, name } = w as Way;
			const who = def as FighterDef;
			const treads = new Treads(f);
			const [ux, uz] = upWay(f.up);
			const { sim, me } = await put(who, at(f, -0.28, 0, who));
			const pair = new DrawnPair(sim, city, ground);
			const down: [Vec3 | null, Vec3 | null] = [null, null];
			let falls = 0;
			let most = 0;
			for (let t = 0; t < 300 && me.pos.y < f.head.y - 0.3; t++) {
				sim.step([makeInput(ux * pace, uz * pace, 0), NEUTRAL]);
				pair.pose();
				if (me.pos.y < f.foot.y + 0.3) continue;
				for (const [i, sole] of soles(pair).entries()) {
					const over = sole.y - treads.at(sole.x, sole.z);
					expect(over, `${who.name}'s foot in ${name}`).toBeGreaterThan(-0.02);
					const was = down[i as 0 | 1];
					if (over > ON_IT) down[i as 0 | 1] = null;
					else if (!was) {
						down[i as 0 | 1] = { ...sole };
						falls++;
					} else most = Math.max(most, Math.hypot(sole.x - was.x, sole.z - was.z));
				}
			}
			expect(most, `the most a foot of ${who.name}'s slid on ${name}`).toBeLessThan(0.1);
			expect(falls, `${who.name} up ${name}`).toBeGreaterThan(pace < 1 ? 3 : 0);
		}
	});
});

describe("fighting on them", () => {
	const HOTEL = flight("Hotel", 2);
	const [ux, uz] = upWay(HOTEL.f.up);

	/** What became of somebody, tick by tick, till they lie or stand still, or it's been so long. */
	const watch = (sim: Sim, who: Readonly<FighterState>, ticks: number, press: () => [InputFrame, InputFrame]) => {
		const seen = new Set<string>();
		const lay: number[] = [];
		for (let t = 0; t < ticks; t++) {
			sim.step(press());
			seen.add(who.action.kind);
			if (who.action.kind === "knockdown") lay.push(who.pos.y);
		}
		return { seen, lay };
	};

	it("whoever's put down on one goes on down it to the foot, and lies there", async () => {
		for (const def of all) {
			const { sim, me } = await put(def, at(HOTEL.f, 2.2, 0, def, 0.02));
			wait(sim, 10);
			setAction(me, "launched");
			me.vel.y = 3;
			me.grounded = false;
			const { lay } = watch(sim, me, 240, () => [NEUTRAL, NEUTRAL]);
			expect(lay.length, def.name).toBeGreaterThan(10);
			for (const y of lay) expect(y - HOTEL.f.foot.y, def.name).toBeLessThan(0.25);
		}
	});

	it.each([
		["from above", 1],
		["from below", -1],
	] as const)("caught on one %s, they're thrown down it, if they don't break out of it first", async (_, above) => {
		for (const breaks of [false, true]) {
			const [kestrel, basalt] = all as [FighterDef, FighterDef];
			const [low, high] = [1.2, 2.2];
			const { sim, me, them } = await put(
				kestrel,
				at(HOTEL.f, above > 0 ? high : low, 0, kestrel, 0.02),
				at(HOTEL.f, above > 0 ? low : high, 0, basalt, 0.02),
				basalt,
			);
			wait(sim, 10);
			let held = 0;
			const { seen, lay } = watch(sim, them, 260, () => {
				if (them.action.kind === "held") held++;
				const reach = makeInput(-ux * above, -uz * above, sim.tick < 14 ? Button.Grab : 0);
				return [reach, breaks && held > 3 && held < 6 ? makeInput(0, 0, Button.Grab) : NEUTRAL];
			});
			expect(held, "caught").toBeGreaterThan(2);
			if (breaks) {
				expect(held).toBeLessThan(GRAB.breakWindow);
				expect(seen.has("launched")).toBe(false);
				continue;
			}
			expect(held).toBeGreaterThanOrEqual(GRAB.breakWindow);
			expect(seen.has("launched")).toBe(true);
			// Whoever's thrown lies on the floor at the foot of it.
			expect(lay.length).toBeGreaterThan(10);
			for (const y of lay) expect(y - HOTEL.f.foot.y).toBeLessThan(0.25);
			expect(me.action.kind).toBe("free");
		}
	});

	it("a break in the ground runs up one and down it, and sends up whoever's on it", async () => {
		// (Whoever has that power is a couple of steps below them, and then a few above.)
		const [other, basalt] = all as [FighterDef, FighterDef];
		for (const { f, name } of FLIGHTS.filter((w) => w.f.storey === 0)) {
			for (const [from, to] of [
				[0.4, 2.2],
				[2.4, 0.7],
			] as const) {
				const { sim, them } = await put(basalt, at(f, from, 0, basalt), at(f, to, 0, other), other);
				wait(sim, 10);
				const run: Vec3[] = [];
				let hit = false;
				for (let t = 0; t < 40; t++) {
					sim.step([makeInput(0, 0, t < 6 ? Button.Clap : 0), NEUTRAL]);
					for (const e of sim.drainEvents()) {
						if (e.type === "faultRun") run.push({ ...e.point });
						else if (e.type === "hit" && e.move === "fault" && e.victim === 1) hit = true;
					}
				}
				const said = `${name}, ${from < to ? "up" : "down"}`;
				expect(hit, said).toBe(true);
				expect(them.action.kind, said).not.toBe("free");
				// It's on the slope of them all the way.
				expect(run.length, said).toBeGreaterThan(0);
				for (const p of run) {
					const { along } = alongFlight(f, p.x, p.z);
					if (along < 0 || along > runOf(f)) continue;
					expect(Math.abs(p.y - f.foot.y - (along / f.tread + 1) * f.rise), said).toBeLessThan(0.1);
				}
			}
		}
	});

	it("breaks as any block does, and is no way up with steps gone from the middle of it", async () => {
		const { f } = flight("Apartments", 1);
		const { sim, d } = await put(all[0] as FighterDef, { x: 0, y: 0, z: 0 });
		wait(sim, 1);
		const { x, y, z } = at(f, 1.7, 0, all[0] as FighterDef);
		const there = d.flightAt(x, y, z) as Flight;
		expect(there.storey).toBe(1);
		expect(d.canClimb(there)).toBe(true);
		d.smash({ x, y, z }, { x: 0, y: -1, z: 0 }, 20, sim.rng);
		expect(d.canClimb(there)).toBe(false);
	});
});

describe("the way through a building", () => {
	const middle = (r: { min: { x: number; z: number }; max: { x: number; z: number } }) => ({
		x: (r.min.x + r.max.x) / 2,
		z: (r.min.z + r.max.z) / 2,
	});

	/** Somebody sent there by the way-finder alone: how long it took (ticks), and by what. */
	async function send(def: FighterDef, from: Vec3, to: Vec3, first?: (d: Destruction, sim: Sim) => void) {
		const { sim, me, d } = await put(def, { ...from, y: from.y + 0.05 });
		first?.(d, sim);
		const ways = new Ways(sim);
		const by = new Set<Leg["by"]>();
		let jump = 0;
		let falling = false;
		for (let t = 0; t < 1500; t++) {
			if (Math.hypot(me.pos.x - to.x, me.pos.z - to.z) < 1.3 && Math.abs(me.pos.y - to.y) < 0.6) return { t, by };
			// (In the street, with none of the building's walls between, it's straight there.)
			const leg = ways.leg(me.pos, to) ?? { ...to, by: "foot" as const };
			if (me.grounded) falling = leg.by === "drop";
			by.add(leg.by);
			if (leg.by === "jump" && me.grounded && jump === 0) jump = 70;
			if (jump > 0) jump--;
			const dx = leg.x - me.pos.x;
			const dz = leg.z - me.pos.z;
			const l = Math.hypot(dx, dz) || 1;
			// (Up through a hole it's straight up, and over once they're through it; and down through one, straight down.)
			const still = jump > 0 || (!me.grounded && (falling || (leg.by === "jump" && me.pos.y < leg.y + 0.2)));
			sim.step([still ? makeInput(0, 0, jump > 0 ? Button.Jump : 0) : makeInput(dx / l, dz / l, 0), NEUTRAL]);
		}
		return { t: Number.POSITIVE_INFINITY, by };
	}

	it.each(city.structures.filter((s) => s.inside).map((s) => [s.name, s] as const))(
		"%s: in from the street to every room there is, and out again",
		{ timeout: WHOLE_CITY },
		async (_, s) => {
			const inside = s.inside as NonNullable<StructureDef["inside"]>;
			const door = inside.door as NonNullable<typeof inside.door>;
			const street = { x: door.x + door.nx * 4, y: 0, z: door.z + door.nz * 4 };
			for (const [n, room] of inside.rooms.entries()) {
				const goal = { ...middle(room), y: room.floor };
				const def = all[n % 3] as FighterDef;
				const said = `${def.name}, room ${n} on storey ${room.storey}`;
				const [into, out] = [await send(def, street, goal), await send(def, goal, street)];
				expect(into.t, `${said}: in`).toBeLessThan(1200);
				expect(out.t, `${said}: out`).toBeLessThan(1200);
				if (room.storey > 0 && inside.flights.length > 0) expect([...into.by], said).toContain("stairs");
			}
		},
	);

	it("with the stairs broken, is up through the hole over them with a jump", async () => {
		const { s, f } = flight("Hotel");
		const inside = s.inside as NonNullable<StructureDef["inside"]>;
		const room = inside.rooms.find((r) => r.storey === 1 && r.min.x > f.head.x) ?? inside.rooms[1];
		const goal = { ...middle(room as NonNullable<typeof room>), y: f.head.y };
		const from = { ...at(f, -0.3, f.wide / 2 + 0.7, all[0] as FighterDef) };
		const { t, by } = await send(all[0] as FighterDef, from, goal, (d, sim) => {
			for (const along of [0.7, 1.7, 2.7])
				d.smash(at(f, along, 0, all[0] as FighterDef), { x: 0, y: -1, z: 0 }, 20, sim.rng);
		});
		expect(t).toBeLessThan(1200);
		expect([...by]).toContain("jump");
		expect([...by]).not.toContain("stairs");
	});
});
