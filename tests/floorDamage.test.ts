import { describe, expect, it } from "vitest";
import {
	boardShift,
	FLOOR_DAMAGE,
	FLOOR_LAYOUT,
	FloorDamage,
	floorCellOf,
	groundBytes,
	groundKeeps,
	INDOOR_GIVE,
	indoorGround,
	readUpper,
	type Standing,
} from "../src/anim/floorDamage";
import { DAMAGE_GRID, STAGE } from "../src/anim/pavingDamage";
import { Terrain } from "../src/anim/terrain";
import { type BuildingUse, cityArena, footprints, type StructureDef } from "../src/content/city";
import { FLOORS } from "../src/render/facade";

const city = cityArena();
const named = (name: string) => {
	const b = city.structures.findIndex((s) => s.name === name);
	return { b, s: city.structures[b] as StructureDef };
};
const fresh = (standing?: Standing) => {
	const n = DAMAGE_GRID.size;
	const sheet = { data: new Uint8Array(n * n * 4), version: 0 };
	return { sheet, floors: new FloorDamage(city.structures, sheet, standing) };
};
/** The middle of a building's space. */
const middleOf = (s: StructureDef) => {
	const sp = (s.inside as NonNullable<StructureDef["inside"]>).space;
	return { x: (sp.min.x + sp.max.x) / 2, z: (sp.min.z + sp.max.z) / 2 };
};
const texelAt = (x: number, z: number) => {
	const G = DAMAGE_GRID;
	return Math.floor((z + G.half) / G.texel) * G.size + Math.floor((x + G.half) / G.texel);
};

describe("floors indoors breaking", () => {
	it("are laid as the walls' shader lays them", () => {
		for (const use of Object.keys(FLOORS) as BuildingUse[]) {
			expect(FLOOR_LAYOUT[use].cell).toEqual(FLOORS[use].cell);
			expect(FLOOR_LAYOUT[use].stagger).toBe(FLOORS[use].stagger);
		}
	});

	it("finds one cell under every point, the same all over it, and its neighbours different", () => {
		for (const use of Object.keys(FLOOR_LAYOUT) as BuildingUse[]) {
			for (let k = 0; k < 400; k++) {
				const x = -20 + ((k * 7.31) % 40);
				const z = -20 + ((k * 3.17) % 40);
				const c = floorCellOf(use, x, z);
				expect(Math.abs(x - c.cx)).toBeLessThanOrEqual(c.hx + 1e-9);
				expect(Math.abs(z - c.cz)).toBeLessThanOrEqual(c.hz + 1e-9);
				// Its middle is on it too.
				expect(floorCellOf(use, c.cx, c.cz).id).toBe(c.id);
			}
		}
		// Boards' end joints are staggered: neighbouring columns aren't moved along alike.
		const shifts = new Set<number>();
		for (let i = 0; i < 20; i++) shifts.add(Math.round(boardShift(i * 17 + 5) * 100));
		expect(shifts.size).toBeGreaterThan(12);
	});

	it("breaks a room's floor cell by cell, on and on, and never anything out of doors", () => {
		for (const name of ["Corner shop", "Apartments", "Offices", "Warehouse"]) {
			const { s } = named(name);
			const { floors, sheet } = fresh();
			const m = middleOf(s);
			const stages: number[] = [];
			for (let k = 0; k < 8; k++) {
				const changes = floors.hit(m.x, 0, m.z, 0.9, 0.9);
				expect(changes, name).not.toBeNull();
				stages.push(floors.stateAt(m.x, 0, m.z)?.stage ?? -1);
			}
			// One way only, and well on by the end (a slab is never gone: it's the building's own).
			for (let k = 1; k < stages.length; k++) expect(stages[k]).toBeGreaterThanOrEqual(stages[k - 1] as number);
			expect(stages.at(-1), name).toBe(s.use === "store" ? STAGE.shattered : STAGE.gone);
			// As the street's shader reads a stone: the cell's middle texel says its stage.
			const st = floors.stateAt(m.x, 0, m.z);
			expect(st).toBeDefined();
			const c = (st as NonNullable<typeof st>).cell;
			const t = texelAt(c.cx, c.cz);
			expect(Array.from(sheet.data.slice(t * 4, t * 4 + 4))).toEqual(groundBytes(st as NonNullable<typeof st>));
			expect(sheet.version).toBeGreaterThan(0);
			// Nothing written outside the room.
			const sp = (s.inside as NonNullable<StructureDef["inside"]>).space;
			const G = DAMAGE_GRID;
			for (let j = 0; j < G.size; j++) {
				for (let i = 0; i < G.size; i++) {
					if (sheet.data[(j * G.size + i) * 4 + 3] === 0 && sheet.data[(j * G.size + i) * 4] === 0) continue;
					const x = -G.half + (i + 0.5) * G.texel;
					const z = -G.half + (j + 0.5) * G.texel;
					expect(x > sp.min.x && x < sp.max.x && z > sp.min.z && z < sp.max.z).toBe(true);
				}
			}
		}
		const { floors } = fresh();
		expect(floors.hit(0, 0, -12, 1, 1)).toBeNull();
		expect(floors.hit(0, 0, 0, 1, 1)).toBeNull();
	});

	it("is cracked by a small impact under it, but never shattered by one at once", () => {
		for (const name of ["Corner shop", "Apartments", "Offices", "Warehouse"]) {
			const { s } = named(name);
			const r = (s.inside as NonNullable<StructureDef["inside"]>).rooms.find((q) => q.storey === 0) as NonNullable<
				StructureDef["inside"]
			>["rooms"][number];
			const m = { x: (r.min.x + r.max.x) / 2, z: (r.min.z + r.max.z) / 2 };
			const { floors } = fresh();
			for (const size of [0, 1]) {
				floors.reset();
				expect(floors.mark(m.x, 0, m.z, size)).not.toBeNull();
				const st = floors.stateAt(m.x, 0, m.z);
				expect(st?.crack, name).toBeGreaterThan(0);
				expect(st?.stage, name).toBeLessThan(STAGE.shattered);
			}
			// Over and over in one place, they add up.
			for (let k = 0; k < 12; k++) floors.mark(m.x, 0, m.z, 0.6);
			expect(floors.stateAt(m.x, 0, m.z)?.stage, name).toBeGreaterThanOrEqual(STAGE.rocked);
		}
		expect(fresh().floors.mark(0, 0, -12, 1)).toBeNull();
	});

	it("splits a board along its length", () => {
		const { s } = named("Apartments");
		const { floors } = fresh();
		const m = middleOf(s);
		floors.hit(m.x, 0, m.z + 2, 1, 0.6);
		let boards = 0;
		for (const c of floors.cells.values()) {
			if (c.crack <= 0) continue;
			boards++;
			expect(Math.abs(Math.sin(c.dir))).toBeCloseTo(1, 6);
		}
		expect(boards).toBeGreaterThan(3);
	});

	it("marks a floor slab upstairs on its own storey, unseen by the street, and lets it go when the slab does", () => {
		const { s, b } = named("Apartments");
		let standing = true;
		const { floors, sheet } = fresh(() => standing);
		const m = middleOf(s);
		const top = (s.inside as NonNullable<StructureDef["inside"]>).floors[2] as number;
		const changes = floors.hit(m.x + 1, top, m.z, 1, 0.9);
		expect(changes).not.toBeNull();
		expect(floors.where(m.x + 1, top, m.z)).toEqual({ building: b, storey: 2, top });
		let marked = 0;
		for (const c of floors.cells.values()) {
			expect(c.storey).toBe(2);
			for (const t of c.texels) {
				const [r, g, bb, a] = Array.from(sheet.data.slice(t * 4, t * 4 + 4)) as [number, number, number, number];
				// (The street's shader reads it as a stone in its place, uncracked.)
				expect(r).toBe(0);
				expect(g).toBeLessThan(32);
				const read = readUpper(r, g, bb, a);
				expect(read?.storey).toBe(2);
				expect(read?.stage).toBe(c.stage);
				marked++;
			}
		}
		expect(marked).toBeGreaterThan(20);
		// Not on the storey under it, nor in the stairwell.
		expect(floors.stateAt(m.x + 1, (s.inside as NonNullable<StructureDef["inside"]>).floors[1] as number, m.z)).toBe(
			undefined,
		);
		const well = (s.inside as NonNullable<StructureDef["inside"]>).well as NonNullable<
			NonNullable<StructureDef["inside"]>["well"]
		>;
		expect(floors.hit((well.min.x + well.max.x) / 2, top, (well.min.z + well.max.z) / 2, 0.3, 0.5)).toBeNull();
		// The slab breaks: its marks go with it.
		standing = false;
		floors.prune();
		expect(floors.cells.size).toBe(0);
		expect(sheet.data.every((v) => v === 0)).toBe(true);
		expect(floors.hit(m.x + 1, top, m.z, 1, 0.9)).toBeNull();
	});

	it("shows whichever storey's cell is further gone, where two are broken over the same spot", () => {
		const { s } = named("Apartments");
		const { floors, sheet } = fresh();
		const m = middleOf(s);
		for (let k = 0; k < 6; k++) floors.hit(m.x, 0, m.z, 0.9, 0.9);
		const ground = floors.stateAt(m.x, 0, m.z) as NonNullable<ReturnType<typeof floors.stateAt>>;
		const t = texelAt(ground.cell.cx, ground.cell.cz);
		const before = Array.from(sheet.data.slice(t * 4, t * 4 + 4));
		const top = (s.inside as NonNullable<StructureDef["inside"]>).floors[1] as number;
		floors.hit(m.x, top, m.z, 0.5, 0.2);
		expect(Array.from(sheet.data.slice(t * 4, t * 4 + 4))).toEqual(before);
	});

	it("breaks the same cells the same way every time, and mends them for a new fight", () => {
		const a = fresh();
		const b = fresh();
		const hits = [
			[17, 0, -17, 1.1, 0.8, 3, 0],
			[17.4, 0, -16.6, 0.6, 0.5, 0, 0],
			[-19, 0, -18, 1.4, 1, 0, -6],
			[19, 3.3, -18, 1, 0.7, 0, 0],
		] as const;
		for (const [x, y, z, r, p, vx, vz] of hits) {
			a.floors.hit(x, y, z, r, p, vx, vz);
			b.floors.hit(x, y, z, r, p, vx, vz);
		}
		expect(Buffer.from(a.sheet.data).equals(Buffer.from(b.sheet.data))).toBe(true);
		a.floors.reset();
		expect(a.sheet.data.every((v) => v === 0)).toBe(true);
		expect(a.floors.cells.size).toBe(0);
	});

	it("lets the ground storey's floor be dented, shallowly, but never under its walls or in a doorway", () => {
		const keeps = groundKeeps(city.structures);
		const t = new Terrain(city.halfSize, keeps, undefined, indoorGround(city.structures));
		const street = new Terrain(city.halfSize, footprints(city.structures));
		const { s } = named("Corner shop");
		// (The middle of a room on the ground storey.)
		const r = (s.inside as NonNullable<StructureDef["inside"]>).rooms.find((q) => q.storey === 0) as NonNullable<
			StructureDef["inside"]
		>["rooms"][number];
		const m = { x: (r.min.x + r.max.x) / 2, z: (r.min.z + r.max.z) / 2 };
		t.crater(m.x, m.z, 0.8, 0.2);
		street.crater(0, -12, 0.8, 0.2);
		expect(t.heightAt(m.x, m.z)).toBeLessThan(-0.02);
		expect(t.heightAt(m.x, m.z)).toBeGreaterThan(street.heightAt(0, -12) * INDOOR_GIVE * 1.4);
		// Under each wall between rooms, and each doorway: not dug, however hard it's hit there.
		let checked = 0;
		for (const c of s.chunks) {
			const door = c.kind === "fitting" && c.fitting === "door";
			if (c.kind !== "partition" && !door) continue;
			if (c.center.y - c.half.y > 0.3) continue;
			t.crater(c.center.x, c.center.z, 1.2, 0.5);
			expect(t.heightAt(c.center.x, c.center.z)).toBe(0);
			checked++;
		}
		expect(checked).toBeGreaterThan(3);
		// The street door's threshold too.
		const door = (s.inside as NonNullable<StructureDef["inside"]>).door as NonNullable<
			NonNullable<StructureDef["inside"]>["door"]
		>;
		t.crater(door.x - door.nx * 0.3, door.z - door.nz * 0.3, 1, 0.5);
		expect(t.heightAt(door.x - door.nx * 0.25, door.z - door.nz * 0.25)).toBe(0);
		// And the floor's never dug deeper than its share of the deepest.
		for (let k = 0; k < 30; k++) t.crater(m.x, m.z, 1, 0.5);
		expect(t.heightAt(m.x, m.z)).toBeGreaterThanOrEqual(-0.9 * INDOOR_GIVE - 1e-6);
		expect(FLOOR_DAMAGE.stages.slab[2]).toBe(Number.POSITIVE_INFINITY);
	});
});
