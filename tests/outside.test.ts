import * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { type ChunkDef, cityArena, FITTINGS, footprints, type StructureDef, tallest } from "../src/content/city";
import { fighterHeight, heroes } from "../src/content/fighters";
import { CANVAS, COMES_OFF, FRONTS, OUTSIDE, type OutsideKind, outOf, SKYLIGHTS } from "../src/content/outside";
import { CityView } from "../src/render/cityView";
import { Debris } from "../src/render/debris";
import { fittingParts, STREET_DOORS, wreckParts } from "../src/render/furniture";
import { useLook } from "../src/render/look";
import { ROOF } from "../src/render/roofCover";
import { frontOf, signPlans } from "../src/render/signPlans";
import { type Destruction, FITTED, GONE, LOOSE } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { centreOffset, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { noteDebris } from "../src/sim/rules/falling";
import { Sim } from "../src/sim/sim";
import type { Works } from "../src/sim/works";
import { ChaseShot } from "./support/camera";
import { standInCanvas } from "./support/canvas";
import { WHOLE_CITY } from "./support/limits";

/**
 * What's on the outside of the buildings: awnings, air conditioners and drainpipes on their walls, vents, fans, tanks
 * and aerials on their roofs. It's in nobody's way: whoever or whatever touches one knocks it off, before it can be
 * drawn inside it, and then it falls, on whoever's under it.
 */

beforeAll(standInCanvas);

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const city = cityArena();
const named = (name: string) => city.structures.find((s) => s.name === name) as StructureDef;
/** Everything on the outside of the buildings: which building's, and which of the city's chunks. */
const all = city.structures.flatMap((s, n) => {
	const first = city.structures.slice(0, n).reduce((sum, b) => sum + b.chunks.length, 0);
	return s.chunks.flatMap((c, k) => (c.outside ? [{ s, c, i: first + k }] : []));
});
/** Those of a kind, on a building. */
const which = (building: string, kind: OutsideKind) =>
	all.filter((o) => o.s.name === building && o.c.fitting === kind).map((o) => ({ ...o.c.center, i: o.i, c: o.c }));
const highest = Math.max(...heroes().map(fighterHeight));

async function at(
	a: readonly [x: number, z: number, y?: number],
	b: readonly [x: number, z: number, y?: number],
	{ props = [], bare = false, vesper = false }: { props?: typeof city.props; bare?: boolean; vesper?: boolean } = {},
): Promise<{ sim: Sim; d: Destruction }> {
	const arena = cityArena();
	arena.crowd = 0;
	arena.props = props;
	// (The city with nothing on the outside of it.)
	if (bare)
		arena.structures = arena.structures.map((s) => ({ ...s, chunks: s.chunks.filter((c) => c.outside === undefined) }));
	arena.spawns = [
		{ x: a[0], y: a[2] ?? 0, z: a[1] },
		{ x: b[0], y: b[2] ?? 0, z: b[1] },
	];
	const [kestrel, , tall] = heroes();
	const one = vesper && tall ? tall : kestrel;
	const sim = await Sim.create({ arena, seed: 1, fighters: [one, one] });
	sims.push(sim);
	return { sim, d: sim.destruction as Destruction };
}

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** Knocks this off its building, as the first fighter would by going by it so fast: their doing, and it spares nobody. */
function knockOff(sim: Sim, i: number, vel = { x: 0, y: 0, z: 0 }): void {
	const d = sim.destruction as Destruction;
	expect(d.brush(d.def(i).center, 0, 0.05, vel, sim.rng)).toBe(1);
	expect(d.loosened).toEqual([i]);
	noteDebris(sim as Works, 0, null);
}

/** How near this fighter comes to anything on the outside of a building that's still up (0: touching it). */
function gap(sim: Sim, who: 0 | 1): number {
	const f = sim.fighters[who];
	const d = sim.destruction as Destruction;
	const r = f.def.radius;
	let least = Number.POSITIVE_INFINITY;
	for (const { c, i } of all) {
		if (d.state(i) !== FITTED) continue;
		const dx = Math.max(0, Math.abs(f.pos.x - c.center.x) - c.half.x);
		const dz = Math.max(0, Math.abs(f.pos.z - c.center.z) - c.half.z);
		const top = f.pos.y + 2 * centreOffset(f.def) - r;
		const dy = Math.max(0, c.center.y - c.half.y - top, f.pos.y + r - c.center.y - c.half.y);
		least = Math.min(least, Math.hypot(dx, dy, dz) - r);
	}
	return least;
}

/** Plays it on, and says what happened, what came off (in order), and how near anyone came to one still up. */
function play(
	sim: Sim,
	ticks: number,
	press: (t: number) => InputFrame = () => NEUTRAL,
	theirs: (t: number) => InputFrame = () => NEUTRAL,
	each?: (t: number) => void,
) {
	const d = sim.destruction as Destruction;
	const events: SimEvent[] = [];
	const off: number[] = [];
	const near: [number, number] = [9, 9];
	for (let t = 0; t < ticks; t++) {
		sim.step([press(t), theirs(t)]);
		events.push(...sim.drainEvents());
		if (d.count === city.structures.reduce((n, s) => n + s.chunks.length, 0)) {
			for (const { i } of all) if (d.state(i) !== FITTED && !off.includes(i)) off.push(i);
			for (const who of [0, 1] as const) near[who] = Math.min(near[who], gap(sim, who));
		}
		each?.(t);
	}
	return { events, off, near };
}

describe("what's on the outside of the buildings", () => {
	it("is on every one of them that has a front, and no two are fitted out alike", () => {
		expect(all.length).toBeGreaterThan(90);
		for (const name of Object.keys(FRONTS)) expect(named(name), name).toBeDefined();
		const count = (s: StructureDef) =>
			Object.keys(OUTSIDE).map((kind) => s.chunks.filter((c) => c.outside && c.fitting === kind).length);
		const fitted = city.structures.filter((s) => s.inside);
		for (const s of fitted) expect(Math.max(...count(s)), s.name).toBeGreaterThan(0);
		expect(new Set(fitted.map((s) => count(s).join())).size).toBe(fitted.length);
		// Every kind there is is up somewhere; and each shop's awnings are a canvas of its own.
		for (const kind of Object.keys(OUTSIDE))
			expect(
				all.some((o) => o.c.fitting === kind),
				kind,
			).toBe(true);
		const shops = fitted.filter((s) => s.chunks.some((c) => c.fitting === "awning"));
		expect(shops.length).toBeGreaterThanOrEqual(4);
		const canvas = shops.map((s) => new Set(s.chunks.filter((c) => c.fitting === "awning").map((c) => c.tint)));
		for (const c of canvas) expect(c.size).toBe(1);
		expect(new Set(canvas.map((c) => [...c][0])).size).toBe(shops.length);
		expect(CANVAS.length).toBe(shops.length);
		// The same every time.
		expect(cityArena().structures.map((s) => s.chunks.length)).toEqual(city.structures.map((s) => s.chunks.length));
	});

	it("hangs on a wall or stands on a roof, with nothing else where it is", () => {
		for (const { s, c } of all) {
			const what = `${s.name}: ${c.fitting} at ${c.center.x}, ${c.center.y}, ${c.center.z}`;
			const [nx, nz] = outOf(c.turn ?? 0);
			// What it's on: right behind it, or right under it, across all of it.
			const back = (u: number, v: number) =>
				c.outside === "hung"
					? {
							x: c.center.x - nx * (c.half.x + 0.05) + (nx === 0 ? u * (c.half.x - 0.02) : 0),
							y: c.center.y + v * (c.half.y - 0.02),
							z: c.center.z - nz * (c.half.z + 0.05) + (nz === 0 ? u * (c.half.z - 0.02) : 0),
						}
					: {
							x: c.center.x + u * (c.half.x - 0.02),
							y: c.center.y - c.half.y - 0.05,
							z: c.center.z + v * (c.half.z - 0.02),
						};
			const inside = (b: ChunkDef, p: { x: number; y: number; z: number }) =>
				Math.abs(p.x - b.center.x) <= b.half.x + 1e-6 &&
				Math.abs(p.y - b.center.y) <= b.half.y + 1e-6 &&
				Math.abs(p.z - b.center.z) <= b.half.z + 1e-6;
			for (const u of [-1, 1])
				for (const v of [-1, 1])
					expect(
						s.chunks.some((b) => b.kind !== "fitting" && inside(b, back(u, v))),
						`${what}: something at its corner ${u}, ${v}`,
					).toBe(true);
			// And nothing of any building where it is itself, nor another of its sort.
			for (const b of city.structures.flatMap((x) => x.chunks)) {
				if (b === c) continue;
				const into = Math.min(
					c.half.x + b.half.x - Math.abs(c.center.x - b.center.x),
					c.half.y + b.half.y - Math.abs(c.center.y - b.center.y),
					c.half.z + b.half.z - Math.abs(c.center.z - b.center.z),
				);
				expect(into, `${what}, and ${b.fitting ?? b.kind} at ${b.center.x}, ${b.center.y}, ${b.center.z}`).toBeLessThan(
					0.011,
				);
			}
		}
	});

	it("keeps clear of doors, signs and windows (an awning's over one), and out of the way down the street", () => {
		for (const { s, c } of all.filter((o) => o.c.outside === "hung")) {
			const what = `${s.name}: ${c.fitting} at ${c.center.x}, ${c.center.y}, ${c.center.z}`;
			const [nx, nz] = outOf(c.turn ?? 0);
			const low = c.center.y - c.half.y;
			const high = c.center.y + c.half.y;
			// Nobody on their feet has one at the height of their head; and a drainpipe hardly stands out at all.
			const out = 2 * Math.abs(nx * c.half.x + nz * c.half.z);
			if (low < highest + 0.25) expect(out, what).toBeLessThan(0.2);
			const across = (x: number, z: number) => (nx === 0 ? x : z);
			const [mid, wide] = [across(c.center.x, c.center.z), across(c.half.x, c.half.z)];
			/** Is this stretch of the same wall behind it? */
			const over = (at: number, half: number, y0: number, y1: number) =>
				Math.min(mid + wide, at + half) - Math.max(mid - wide, at - half) > 0.001 &&
				Math.min(high, y1) - Math.max(low, y0) > 0.001;
			const front = frontOf(s);
			const same = Math.abs(front.out[0] - nx) + Math.abs(front.out[1] - nz) < 0.01;
			if (same && front.door) {
				const a = front.at(front.door.a, 0);
				const b = front.at(front.door.b, 0);
				const [from, to] = [across(a[0], a[2]), across(b[0], b[2])];
				expect(over((from + to) / 2, Math.abs(to - from) / 2, 0, front.door.y1), `${what}, at the door`).toBe(false);
			}
			if (same)
				for (const p of signPlans(s)) {
					const [x, y, z] = p.corner;
					const middle = across(x + (p.right[0] * p.size[0]) / 2, z + (p.right[1] * p.size[0]) / 2);
					expect(over(middle, p.size[0] / 2, y, y + p.size[1]), `${what}, over the sign ${p.key}`).toBe(false);
				}
			for (const w of s.chunks) {
				if (w.kind !== "window" || nx * (c.center.x - w.center.x) + nz * (c.center.z - w.center.z) < 0) continue;
				const [side, thick] = nx === 0 ? [w.half.x, w.half.z] : [w.half.z, w.half.x];
				if (side < thick) continue;
				const y0 = w.center.y - w.half.y;
				if (c.fitting === "awning") {
					// (Over the glass of the window it's for, and no lower on it than its top metre.)
					if (over(across(w.center.x, w.center.z), side, y0, y0 + 2 * w.half.y))
						expect(w.center.y, what).toBeGreaterThan(low - 0.9);
				} else {
					expect(over(across(w.center.x, w.center.z), side, y0, y0 + 2 * w.half.y), `${what}, over a window`).toBe(
						false,
					);
				}
			}
		}
		// Nor does anybody start a round, or anything stand in the street, where there's one within reach.
		for (const { x, z } of [...city.spawns, ...city.props.map((p) => p.at)])
			for (const { c } of all) {
				if (c.center.y - c.half.y > 2.25) continue;
				expect(Math.hypot(x - c.center.x, z - c.center.z)).toBeGreaterThan(0.6);
			}
	});

	it("leaves room for the skylights, which lie flat, and are only painted", () => {
		let some = 0;
		for (const [name, front] of Object.entries(FRONTS)) {
			const s = named(name);
			const lights = front.skylights ?? [];
			expect(lights.length, name).toBeLessThanOrEqual(SKYLIGHTS);
			for (const [k, [x, z, wide, deep]] of lights.entries()) {
				some++;
				// Inside the coping round the edge, and clear of the foot of whatever's up there.
				const room = ROOF.coping + ROOF.light.round;
				expect(s.size.x / 2 - Math.abs(x) - wide / 2, name).toBeGreaterThan(room);
				expect(s.size.z / 2 - Math.abs(z) - deep / 2, name).toBeGreaterThan(room);
				for (const c of s.chunks.filter((c) => c.outside === "stood")) {
					const dx = Math.abs(c.center.x - s.center.x - x) - c.half.x - wide / 2;
					const dz = Math.abs(c.center.z - s.center.z - z) - c.half.z - deep / 2;
					expect(Math.max(dx, dz), `${name}: skylight ${k} and a ${c.fitting}`).toBeGreaterThan(0.05);
				}
				if (s.top) {
					const { center, size } = s.top;
					const dx = Math.abs(center.x - s.center.x - x) - size.x / 2 - wide / 2;
					const dz = Math.abs(center.z - s.center.z - z) - size.z / 2 - deep / 2;
					expect(Math.max(dx, dz), name).toBeGreaterThan(0.05);
				}
				for (const [a, b, w, d] of lights.slice(k + 1))
					expect(Math.max(Math.abs(a - x) - (w + wide) / 2, Math.abs(b - z) - (d + deep) / 2), name).toBeGreaterThan(
						0.1,
					);
			}
		}
		expect(some).toBeGreaterThan(6);
	});

	it("is drawn where the simulation has it, on its wall and not in it, in few enough boxes", () => {
		let boxes = 0;
		const corner = new THREE.Vector3();
		for (const kind of Object.keys(OUTSIDE) as OutsideKind[]) {
			const { w, h, d } = FITTINGS[kind];
			const ways = kind === "awning" ? CANVAS.length : 3;
			for (let tint = 0; tint < ways; tint++) {
				const def = {
					center: { x: 0, y: 0, z: 0 },
					half: { x: w / 2, y: h / 2, z: d / 2 },
					kind: "fitting",
					fitting: kind,
					outside: "hung",
					tint,
				} as const;
				for (const [parts, high] of [
					[fittingParts(def), h],
					[wreckParts(def), h * OUTSIDE[kind].wreck[1]],
				] as const) {
					for (const { place } of parts) {
						for (let k = 0; k < 8; k++) {
							corner.set(k & 1 ? 0.5 : -0.5, k & 2 ? 0.5 : -0.5, k & 4 ? 0.5 : -0.5).applyMatrix4(place);
							// (A drainpipe has a box at its head for the gutter to run into, and a foot that turns out and down.)
							const slack = kind === "pipe" ? 0.075 : 0.03;
							expect(Math.abs(corner.x) * w - w / 2, `${kind}, to the side`).toBeLessThan(slack);
							expect(Math.abs(corner.y) * high - high / 2, `${kind}, up or down`).toBeLessThan(slack);
							expect(-corner.z * d - d / 2, `${kind}, into the wall`).toBeLessThan(0.01);
							expect(corner.z * d - d / 2, `${kind}, out from it`).toBeLessThan(0.05);
						}
						expect(place.determinant()).toBeGreaterThan(1e-7);
					}
				}
				// (One for one, so the same boxes are moved from the one to the other.)
				expect(wreckParts(def)).toHaveLength(fittingParts(def).length);
			}
		}
		for (const { c } of all) boxes += fittingParts(c).length;
		// (A dozen triangles each: less than two cars' worth.)
		expect(boxes * 12).toBeLessThan(2 * 5150 * 1.5);
	});
});

describe("the block's outline", () => {
	it("has a stepped top on the hotel, a hut on the apartments' roof and a lower wing on the bank", () => {
		const [hotel, flats, bank, wing] = ["Hotel", "Apartments", "Bank", "Bank wing"].map(named) as [
			StructureDef,
			StructureDef,
			StructureDef,
			StructureDef,
		];
		for (const s of [hotel, flats]) {
			const { top } = s;
			if (!top) throw new Error(`nothing on top of the ${s.name}`);
			expect(tallest(s), s.name).toBe(top.height);
			expect(top.height - s.height, s.name).toBeGreaterThan(2);
			// It stands in from the edges it isn't over by enough to walk past it, and is ordinary walls and a roof.
			for (const k of ["x", "z"] as const)
				for (const side of [-1, 1]) {
					const edge = s.size[k] / 2 - side * (top.center[k] - s.center[k]) - top.size[k] / 2;
					expect(edge < 0.01 || edge > 0.95, `${s.name}, ${k} ${side}: ${edge}`).toBe(true);
				}
			const up = s.chunks.filter((c) => c.center.y > s.height + 0.05 && !c.outside);
			expect(new Set(up.map((c) => c.kind)), s.name).toEqual(new Set(["wall", "trim", "roof"]));
			expect(up.length).toBeGreaterThan(12);
		}
		for (const s of city.structures) if (s !== hotel && s !== flats) expect(tallest(s), s.name).toBe(s.height);
		// The wing's a building of its own beside it, wall to wall, and about two thirds as tall.
		expect(wing.partOf).toBe("Bank");
		expect(wing.center.z + wing.size.z / 2).toBeCloseTo(bank.center.z - bank.size.z / 2, 6);
		expect(wing.center.x).toBe(bank.center.x);
		expect(wing.size.x).toBe(bank.size.x);
		expect(wing.height / bank.height).toBeLessThan(0.75);
		// No window of the one looks into the other.
		const join = wing.center.z + wing.size.z / 2;
		for (const s of [bank, wing])
			for (const c of s.chunks)
				if (c.kind === "window" && c.center.y - c.half.y < wing.height)
					expect(Math.abs(c.center.z - join) - c.half.z, `${s.name} ${c.center.x}, ${c.center.y}`).toBeGreaterThan(
						0.45,
					);
		// People go round it, as they do any building; and it has a door of its own colour.
		expect(footprints(city.structures).some((b) => b.x === wing.center.x && b.z === wing.center.z)).toBe(true);
		expect(STREET_DOORS["Bank wing"]).not.toBe(STREET_DOORS.Bank);
	});

	it("can be stood on, and got off again: nobody's shut in up there", async () => {
		for (const [name, x, z] of [
			["Hotel", 7.5, -23.5],
			["Apartments", 16, -15.6],
			["Bank wing", -22.6, -4],
		] as const) {
			const s = named(name);
			const { sim } = await at([x, z, tallest(s) + 0.3], [0, 0]);
			play(sim, 40);
			const me = sim.fighters[0];
			expect(me.pos.y, name).toBeGreaterThan(tallest(s) - 0.05);
			expect(me.grounded, name).toBe(true);
			// Off the edge of it on every side, to the roof below or the street.
			for (const [dx, dz] of [
				[1, 0],
				[-1, 0],
				[0, 1],
				[0, -1],
			] as const) {
				Object.assign(me.pos, { x, y: tallest(s) + 0.05, z });
				setAction(me, "free");
				Object.assign(me.vel, { x: 0, y: 0, z: 0 });
				let low = me.pos.y;
				const walk = () => makeInput(dx, dz, 0);
				play(sim, 120, walk, undefined, () => {
					low = Math.min(low, me.pos.y);
				});
				// (But up against the bank's own wall, over the wing.)
				if (name === "Bank wing" && dz === 1) expect(me.pos.z).toBeCloseTo(-1 - me.def.radius, 1);
				else expect(low, `${name}, ${dx} ${dz}`).toBeLessThan(tallest(s) - 1);
			}
		}
	});
});

describe("what holds it up", () => {
	it("is what's right behind it, or under it: it goes with that, and with nothing else", async () => {
		// (An air conditioner on the apartments' front, and the wall two floors under it; then the wall it's on.)
		const [unit] = which("Apartments", "aircon").filter((o) => o.y > 9 && o.z > -14);
		if (!unit) throw new Error("no air conditioner up there");
		const { sim, d } = await at([0, 0], [2, 0]);
		const into = { x: 0, y: 0, z: -1 };
		expect(d.smash({ x: unit.x, y: 1.4, z: -14.1 }, into, 9, sim.rng, 0.6)).toBeGreaterThan(0);
		play(sim, 40);
		expect(d.state(unit.i)).toBe(FITTED);
		// (Clear of the thing itself, so that it's the want of a wall that brings it down.)
		const behind = d.structures
			.flatMap((s) => s.chunks)
			.findIndex(
				(c) =>
					c.kind !== "fitting" &&
					Math.abs(c.center.x - unit.x) <= c.half.x &&
					Math.abs(c.center.y - unit.y) <= c.half.y &&
					Math.abs(c.center.z - unit.z) < 0.6,
			);
		expect(d.smash(d.def(behind).center, { x: 0, y: 0, z: 1 }, 9, sim.rng, 0.02)).toBe(1);
		expect(d.state(unit.i)).toBe(FITTED);
		const { off } = play(sim, 60);
		expect(off).toContain(unit.i);
	});

	it("a hut on a roof takes the tank on top of it down with it", async () => {
		const [tank] = which("Apartments", "tank");
		if (!tank) throw new Error("no tank");
		const { sim, d } = await at([0, 0], [2, 0]);
		const { top } = named("Apartments");
		if (!top) throw new Error("no hut");
		const { center: c, size } = top;
		const mid = top.base + 0.6;
		for (const [x, z] of [
			[c.x - size.x / 2, c.z],
			[c.x + size.x / 2, c.z],
			[c.x, c.z - size.z / 2],
			[c.x, c.z + size.z / 2],
		] as const)
			d.smash({ x, y: mid, z }, { x: c.x - x, y: 0, z: c.z - z }, 14, sim.rng, 1.4);
		const { off, events } = play(sim, 300);
		expect(off).toContain(tank.i);
		// (Down from its height it's in splinters, and it's heard: from there it's 6.9 m/s at the most, and less where it
		// comes down among what's left of the hut.)
		expect(d.state(tank.i)).toBe(GONE);
		expect(d.inPieces(tank.i)).toBe(true);
		expect(of(events, "fittingLand").some((e) => e.made === "wood" && e.strength > 0.4)).toBe(true);
	});
});

describe("it comes off at a touch", () => {
	const kiosk = which("Kiosk", "awning")[0] as (typeof all)[number]["c"]["center"] & { i: number };

	it("but not of somebody walking by under it, whoever they are", async () => {
		const { sim, d } = await at([-4, -17.9], [9, -10], { vesper: true });
		const { off, near } = play(sim, 150, () => makeInput(1, 0, 0));
		expect(sim.fighters[0].pos.x).toBeGreaterThan(3);
		expect(off).toEqual([]);
		expect(near[0]).toBeGreaterThan(COMES_OFF.near);
		// A hop up into it, and it's down.
		const again = await at([kiosk.x, -17.9], [9, -10]);
		const hop = play(again.sim, 60, (t) => (t > 5 && t < 9 ? makeInput(0, 0, Button.Jump) : NEUTRAL));
		expect(hop.off).toEqual([kiosk.i]);
		expect(d.state(kiosk.i)).toBe(FITTED);
		// It's said whose doing it was, and what it's made of; and nothing of the building broke.
		expect(of(hop.events, "smash")).toMatchObject([{ by: 0, chunks: 0, made: "canvas", glass: false }]);
	});

	it("of somebody running up the wall, and it's no more in their way than if it weren't there", async () => {
		const up = (t: number) => makeInput(0, -1, t > 8 && t < 40 ? Button.Jump : 0);
		const path = async (bare: boolean) => {
			const { sim } = await at([16, -12.4], [16, 0], { bare });
			const way: number[] = [];
			const { off, near } = play(sim, 170, up, undefined, () => {
				const { pos } = sim.fighters[0];
				way.push(pos.x, pos.y, pos.z);
			});
			return { off, near, way };
		};
		const [with_, without] = [await path(false), await path(true)];
		const units = with_.off.filter((i) => all.find((o) => o.i === i)?.c.fitting === "aircon");
		expect(units.length).toBeGreaterThanOrEqual(2);
		expect(Math.max(...with_.way.filter((_, k) => k % 3 === 1))).toBeGreaterThan(12.4);
		for (const [k, v] of with_.way.entries()) expect(Math.abs(v - (without.way[k] as number))).toBeLessThan(1e-3);
		// Each was off before they were anywhere near inside it.
		expect(with_.near[0]).toBeGreaterThan(0.2);
	});

	it("of somebody flung along the front, or gliding, dashing or tearing past", async () => {
		// Flung: level, close in along the apartments' front, a floor up.
		const flung = await at([0, 0], [12, -13.4]);
		const f = flung.sim.fighters[1];
		const first = play(flung.sim, 90, undefined, undefined, (t) => {
			if (t !== 4) return;
			f.pos = { x: 12.5, y: 3, z: -13.45 };
			setAction(f, "launched");
			f.vel = { x: 14, y: 3, z: 0 };
			f.grounded = false;
		});
		expect(first.off.length).toBeGreaterThanOrEqual(2);
		expect(first.near[1]).toBeGreaterThan(0.05);
		// Gliding down past the corner shop's side, onto its awnings.
		const glide = await at([-13.4, -10], [9, 9]);
		const g = glide.sim.fighters[0];
		const second = play(
			glide.sim,
			120,
			(t) => makeInput(0, -1, t > 4 ? Button.Jump : 0),
			undefined,
			(t) => {
				if (t !== 4) return;
				g.pos = { x: -13.3, y: 4.2, z: -13.5 };
				g.vel = { x: 0, y: -1, z: -6 };
				g.grounded = false;
			},
		);
		expect(second.off.length).toBeGreaterThan(0);
		expect(second.near[0]).toBeGreaterThan(0.05);
		// Dashing: past a drainpipe, with a hand's breadth to spare.
		const [pipe] = which("Corner shop", "pipe").filter((o) => o.z > -15 && o.y < 2);
		if (!pipe) throw new Error("no drainpipe");
		const dash = await at([pipe.x - 0.2, -5], [pipe.x + 0.3, -13.8]);
		const third = play(dash.sim, 60, (t) =>
			t === 4 || t === 5 ? makeInput(0, -1, Button.Dodge) : t > 5 ? makeInput(0, -1, 0) : NEUTRAL,
		);
		expect(third.off).toContain(pipe.i);
		// And torn through: the wall has a hole in it, and what was on that is down with it.
		const tear = await at([-19.5, -11], [9, 9]);
		const fourth = play(tear.sim, 90, (t) => (t === 4 ? makeInput(0, -1, Button.Tear) : NEUTRAL));
		expect(fourth.off.length).toBeGreaterThan(0);
		expect(of(fourth.events, "smash")[0]?.chunks).toBeGreaterThan(3);
	});

	it("of any blow, however light, and whatever's swung, thrown, blown or let off near it", async () => {
		const [pipe] = which("Corner shop", "pipe").filter((o) => o.z > -15 && o.y < 2);
		if (!pipe) throw new Error("no drainpipe");
		// A jab, from as far off as one reaches.
		const jab = await at([pipe.x, -13.75], [pipe.x, -26]);
		const jabbed = play(jab.sim, 40, (t) => (t === 6 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		expect(jabbed.off).toEqual([pipe.i]);
		expect(of(jabbed.events, "smash")).toMatchObject([{ by: 0, chunks: 0, made: "tin" }]);

		// A crate thrown at somebody standing by the wall.
		const crate = { kind: "crate", at: { x: 1.2, z: -8 }, yaw: 0 } as const;
		const thrown = await at([0.2, -8], [-1.5, -17.6], { props: [crate] });
		const threw = play(thrown.sim, 160, (t) =>
			t === 2 ? makeInput(0, 0, Button.Grab) : t === 60 ? makeInput(0, 0, Button.Kick) : NEUTRAL,
		);
		expect(of(threw.events, "propThrow")).toHaveLength(1);

		// A blast's reach, and a wave's.
		const blast = await at([0, 0], [2, 0]);
		blast.d.blast({ x: kiosk.x, y: 1.2, z: -16.6 }, 2.2, 6, blast.sim.rng);
		expect(blast.d.state(kiosk.i)).toBe(LOOSE);
		const clap = await at([kiosk.x, -14.5], [kiosk.x, -26]);
		const clapped = play(clap.sim, 110, (t) => (t < 80 ? makeInput(0, 0, Button.Clap) : NEUTRAL));
		expect(clapped.off).toContain(kiosk.i);
	});
});

describe("what comes off falls", () => {
	/** An air conditioner over the apartments' front, a floor up. */
	const unit = which("Apartments", "aircon").find(
		(o) => o.y < 5 && o.z > -14 && o.x < 17,
	) as (typeof all)[number]["c"]["center"] & { i: number };
	/** Something's knocked off the front (by the first of them, who's nowhere near) with somebody standing where it'll land. */
	async function under(theirs: (t: number) => InputFrame = () => NEUTRAL, i = unit.i, out = 1) {
		const from = (all.find((o) => o.i === i) as (typeof all)[number]).c;
		const { sim, d } = await at([0, 10], [from.center.x, from.center.z + out]);
		const { events } = play(sim, 110, undefined, theirs, (t) => {
			if (t === 20) knockOff(sim, i);
		});
		return { sim, d, me: sim.fighters[1], events };
	}

	it("and hurts whoever's under it, by what it weighs, and says what it was and whose doing", async () => {
		const { me, events, d } = await under();
		const [hit] = of(events, "hit");
		expect(hit).toMatchObject({ victim: 1, by: 0, move: "debris", made: "tin", launch: false });
		expect(hit?.damage).toBeGreaterThan(5);
		expect(me.hp).toBeLessThan(me.def.maxHp);
		expect(of(events, "hit")).toHaveLength(1);
		// It lands beside them, and is heard.
		expect(of(events, "fittingLand")).toMatchObject([{ made: "tin", by: 0 }]);
		expect(d.state(unit.i)).toBe(LOOSE);

		// A drainpipe's hardly anything; a tank on the head puts them on their back.
		const [pipe] = which("Apartments", "pipe").filter((o) => o.y > 5 && o.y < 8 && o.z > -14);
		if (!pipe) throw new Error("no length of drainpipe up there");
		const light = await under(undefined, pipe.i);
		expect(of(light.events, "hit")).toHaveLength(1);
		expect(of(light.events, "hit")[0]?.damage).toBeLessThan(0.75 * (hit?.damage as number));
	});

	it("a guard takes a share of it, a dodge none, and whoever knocked it off with their own body isn't hurt", async () => {
		const guard = await under(() => makeInput(0, 0, Button.Block));
		expect(of(guard.events, "hit")).toEqual([]);
		expect(of(guard.events, "block")).toMatchObject([{ victim: 1, move: "debris" }]);
		// (Jumped up into by the one it's over.)
		const { sim } = await at([unit.x, unit.z + 0.3], [0, 10]);
		const { events, off } = play(sim, 120, (t) => (t > 5 && t < 40 ? makeInput(0, 0, Button.Jump) : NEUTRAL));
		expect(off).toContain(unit.i);
		expect(of(events, "hit")).toEqual([]);
		expect(sim.fighters[0].hp).toBe(sim.fighters[0].def.maxHp);
	});

	it("folds up or stays as it was, and lies there as debris that's in nobody's way", async () => {
		for (const [building, kind] of [
			["Corner shop", "awning"],
			["Apartments", "aircon"],
			["Corner shop", "fan"],
		] as const) {
			const [one] = which(building, kind);
			if (!one) throw new Error(`no ${kind}`);
			const { sim, d } = await at([0, 0], [2, 0]);
			knockOff(sim, one.i);
			const { half } = one.c;
			const [along, up, out] = OUTSIDE[kind].wreck;
			const now = d.size(one.i);
			expect(now.y).toBeCloseTo(half.y * up, 6);
			expect(now.x * now.z).toBeCloseTo(half.x * half.z * along * out, 6);
			play(sim, 200);
			expect(d.state(one.i)).toBe(LOOSE);
			// (At rest on the ground, or on the roof it stood on.)
			const y = d.now[one.i * 7 + 1] as number;
			const floor = kind === "fan" ? named("Corner shop").height : 0;
			expect(y).toBeGreaterThan(floor - 0.05);
			expect(y).toBeLessThan(floor + 1);
		}
		// (Somebody walks across where an awning came down.)
		const [awning] = which("Kiosk", "awning");
		if (!awning) throw new Error("no awning");
		const { sim } = await at([awning.x - 1.6, awning.z], [9, 9]);
		knockOff(sim, awning.i);
		play(sim, 60);
		play(sim, 60, () => makeInput(1, 0, 0));
		expect(sim.fighters[0].pos.x).toBeGreaterThan(awning.x + 1);
	});
});

describe("what's on the outside, as drawn", { timeout: WHOLE_CITY }, () => {
	const camera = new THREE.PerspectiveCamera();
	camera.position.set(0, 5, 0);
	/** How many boxes of what's out in the street are at any size, and where the nearest to a place is. */
	function boxes(view: CityView): THREE.Vector3[] {
		const out: THREE.Vector3[] = [];
		const m = new THREE.Matrix4();
		const mesh = view.group.getObjectByName("stands") as THREE.InstancedMesh;
		for (let i = 0; i < mesh.count; i++) {
			mesh.getMatrixAt(i, m);
			if (Math.abs(m.determinant()) > 1e-9) out.push(new THREE.Vector3().setFromMatrixPosition(m));
		}
		return out;
	}

	/**
	 * Taken for a ceiling, an awning had the camera come in low behind a player with their back to the wall, as in a room:
	 * right up against them, where neither all of them nor the other one was to be seen.
	 */
	it.each([
		["a shop's awning, the other out in the street", [-18, -14.2], [-18.6, -9.5]],
		["one round the corner", [-13.2, -16], [-8.5, -16]],
		["an air conditioner", [16, -13.6], [16, -9]],
	] as const)("leaves the camera out of doors, both of them in the picture, under %s", async (_what, me, them) => {
		const { sim } = await at(me, them);
		const shot = new ChaseShot(sim, sim.arena);
		const sees = (p: { x: number; y: number; z: number }, high: number) => {
			shot.camera.updateMatrixWorld();
			const v = new THREE.Vector3(p.x, p.y + high, p.z).project(shot.camera);
			return Math.max(Math.abs(v.x), Math.abs(v.y)) <= 1 && v.z < 1;
		};
		for (let t = 0; t < 180; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			sim.drainEvents();
			shot.frame();
			expect(shot.cam.under).toBe(0);
			if (t < 60) continue;
			const [a, b] = sim.fighters;
			expect(sees(a.pos, 0) && sees(a.pos, 1.75), `all of the player, at tick ${t}`).toBe(true);
			expect(sees(b.pos, 1), `the other one, at tick ${t}`).toBe(true);
		}
	});

	it("is there from the start, goes where the simulation sends it, and is back for the next fight, with nothing made", async () => {
		useLook("gritty");
		const { sim, d } = await at([0, 0], [2, 0]);
		const view = new CityView(city, d);
		const debris = new Debris();
		view.debris = debris;
		const look = () => view.update(1, camera, [], 1 / 60);
		look();
		const made = new Set<unknown>();
		const list = (into: Set<unknown>) =>
			view.group.traverse((o) => {
				into.add(o);
				if (o instanceof THREE.Mesh) into.add(o.geometry).add(o.material);
			});
		list(made);
		const [awning] = which("Kiosk", "awning");
		const [tank] = which("Apartments", "tank");
		if (!awning || !tank) throw new Error("nothing up");
		const near = (p: { x: number; y: number; z: number }, far: number) =>
			boxes(view).filter((b) => b.distanceTo(new THREE.Vector3(p.x, p.y, p.z)) < far).length;
		const n = fittingParts(awning.c).length;
		expect(near(awning, 1)).toBeGreaterThanOrEqual(n);
		// (The camera can't see through canvas: it goes round it, or under. Nor over a tank.)
		const [out, in_] = [new THREE.Vector3(awning.x, awning.y, -15), new THREE.Vector3(awning.x, awning.y, -18.4)];
		expect(view.clearTo(out, in_)).toBeLessThan(0.95);
		// (But under one there's sky all round it: it's no ceiling, as a floor is.)
		const [under, over] = [new THREE.Vector3(awning.x, 1.3, awning.z), new THREE.Vector3(awning.x, 5.3, awning.z)];
		expect(view.clearTo(under, over)).toBeLessThan(0.5);
		expect(view.clearTo(under, over, true)).toBe(1);

		knockOff(sim, awning.i);
		play(sim, 60);
		look();
		expect(near(awning, 1)).toBe(0);
		const lies = {
			x: d.now[awning.i * 7] as number,
			y: d.now[awning.i * 7 + 1] as number,
			z: d.now[awning.i * 7 + 2] as number,
		};
		expect(near(lies, 1)).toBe(n);
		expect(view.clearTo(out, in_)).toBe(1);

		// A tank that falls to the street goes to pieces there, in staves.
		const before = debris.count;
		knockOff(sim, tank.i, { x: 0, y: 0, z: 25 });
		play(sim, 200);
		look();
		expect(d.inPieces(tank.i)).toBe(true);
		expect(debris.count).toBeGreaterThan(before + 20);
		expect(near(tank, 3)).toBe(0);

		const next = await at([0, 0], [2, 0]);
		view.rebind(next.d);
		look();
		expect(near(awning, 1)).toBeGreaterThanOrEqual(n);
		expect(near(tank, 1.5)).toBeGreaterThan(10);
		const after = new Set<unknown>();
		list(after);
		expect(after).toEqual(made);
	});
});
