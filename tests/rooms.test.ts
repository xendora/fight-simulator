import * as THREE from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import {
	type ChunkDef,
	cityArena,
	FITTINGS,
	type FittingKind,
	INTERIOR,
	STREET_DOOR,
	type StructureDef,
} from "../src/content/city";
import { isOutside } from "../src/content/outside";
import { BY_STAIRS, KITS, type Kit, ROOMS, type RoomKind, SETS, STOCKED } from "../src/content/rooms";
import { CityView } from "../src/render/cityView";
import { fittingParts, furnitureParts } from "../src/render/furniture";
import { type Destruction, FITTED, LOOSE } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";
import { WHOLE_CITY } from "./support/limits";

/**
 * Each kind of building can be told from inside, by what's in its rooms: what
 * there is of it, how it's laid out, and what's drawn of it. (That none of it
 * is in anything else, or in a doorway, is in buildings.test.ts; and what's
 * on the outside of a building, in outside.test.ts.)
 */

const city = cityArena();
const lived = city.structures.filter((s) => s.inside);
const inside = (s: StructureDef) => s.inside as NonNullable<StructureDef["inside"]>;
const bottom = (c: ChunkDef) => c.center.y - c.half.y;
const isDoor = (c: ChunkDef) => c.fitting === "door" || c.fitting === "transom";
/** What stands in each room of a building, storey by storey. */
const roomsOf = (s: StructureDef) =>
	inside(s).rooms.map((r) => ({
		storey: r.storey,
		things: s.chunks.filter(
			(c) =>
				c.kind === "fitting" &&
				!isDoor(c) &&
				Math.abs(bottom(c) - r.floor) < 0.01 &&
				c.center.x > r.min.x &&
				c.center.x < r.max.x &&
				c.center.z > r.min.z &&
				c.center.z < r.max.z,
		),
	}));

/** The way something faces, by its `turn`: into the room, for what stands against a wall. */
const FACING = [
	[0, 1],
	[1, 0],
	[0, -1],
	[-1, 0],
] as const;

/** Which kit each building has. */
const KIT: Record<string, Kit> = {
	"Corner shop": "grocer",
	Apartments: "flats",
	Offices: "offices",
	Warehouse: "depot",
	Kiosk: "kiosk",
	Bank: "bank",
	Diner: "diner",
	"Petrol station": "station",
	Hotel: "hotel",
	Bookshop: "books",
	"Bank wing": "strongroom",
};

/** What's found in these buildings, and nowhere else in the city: between them, enough to say which one you're in. */
const FOUND: Partial<Record<FittingKind, readonly string[]>> = {
	bath: ["Apartments"],
	reception: ["Hotel"],
	bed: ["Apartments", "Hotel"],
	goods: ["Corner shop", "Kiosk", "Petrol station"],
	till: ["Bookshop", "Corner shop", "Kiosk", "Petrol station"],
	rack: ["Kiosk", "Newsstand"],
	display: ["Bookshop"],
	shelf: ["Apartments", "Bookshop"],
	booth: ["Diner"],
	settle: ["Diner"],
	stool: ["Diner"],
	bar: ["Diner"],
	grill: ["Diner"],
	teller: ["Bank"],
	safe: ["Bank wing"],
	desk: ["Bank", "Bank wing", "Offices", "Warehouse"],
	racking: ["Warehouse"],
	jack: ["Warehouse"],
};

describe("what's in a building's rooms", () => {
	it("says what kind of building it is", () => {
		for (const [kind, names] of Object.entries(FOUND)) {
			const having = city.structures.filter((s) => s.chunks.some((c) => c.fitting === kind)).map((s) => s.name);
			expect(having.sort(), kind).toEqual(names);
		}
		expect(lived.map((s) => s.name).sort()).toEqual(Object.keys(KIT).sort());
	});

	it("has every room's main thing in it, on every storey, and more besides", () => {
		const first = (kind: RoomKind): FittingKind => {
			const name = ROOMS[kind][0];
			return name in SETS ? SETS[name as keyof typeof SETS].pieces[0][0] : (name as FittingKind);
		};
		for (const s of lived) {
			const plan: readonly (readonly RoomKind[])[] = KITS[KIT[s.name] as Kit];
			const rooms = roomsOf(s);
			for (const room of rooms) expect(room.things.length, s.name).toBeGreaterThanOrEqual(2);
			for (let k = 0; k < inside(s).floors.length; k++) {
				const here = plan[Math.min(k, plan.length - 1)] as readonly RoomKind[];
				const on = rooms.filter((r) => r.storey === k);
				// (The one with the stairs in it may be something else. A building with fewer rooms than its kit has the first
				// of them; and where every storey's alike, it's one place on at each.)
				const stairs = inside(s).flights.length > 0 ? BY_STAIRS[KIT[s.name] as Kit] : undefined;
				const others = on.length - (stairs ? 1 : 0);
				const from = plan.length === 1 ? k : 0;
				const due = Array.from({ length: others }, (_, n) => first(here[(from + n) % here.length] as RoomKind));
				if (stairs) due.push(first(stairs));
				for (const kind of new Set(due)) {
					const having = on.filter((r) => r.things.some((c) => c.fitting === kind)).length;
					expect(having, `${s.name} storey ${k}: ${kind}`).toBeGreaterThanOrEqual(due.filter((d) => d === kind).length);
				}
			}
		}
		// (Where there's no room for a set as it is, there's another of the same thing to have.)
		for (const [name, set] of Object.entries(SETS)) {
			if (!("or" in set)) continue;
			expect(SETS[set.or as keyof typeof SETS]?.pieces[0][0], name).toBe(set.pieces[0][0]);
		}
	});

	it("has nothing left half there: a booth has a bench, and shelves out on the floor stand back to back", () => {
		let booths = 0;
		let aisles = 0;
		for (const s of lived) {
			for (const { things } of roomsOf(s)) {
				/** Is there one of these hard up against a thing, off this side of it? */
				const beside = (c: ChunkDef, kind: FittingKind, x: number, z: number) =>
					things.some(
						(o) =>
							o !== c &&
							o.fitting === kind &&
							Math.abs(c.center.x + x * (c.half.x + 0.05) - o.center.x) < o.half.x &&
							Math.abs(c.center.z + z * (c.half.z + 0.05) - o.center.z) < o.half.z,
					);
				for (const c of things) {
					const [fx, fz] = FACING[c.turn as 0 | 1 | 2 | 3];
					if (c.fitting === "booth") {
						booths++;
						expect(beside(c, "settle", fz, fx) || beside(c, "settle", -fz, -fx), s.name).toBe(true);
					}
					if (c.fitting !== "goods") continue;
					const back = { x: c.center.x - fx * (c.half.x + 0.1), z: c.center.z - fz * (c.half.z + 0.1) };
					const r = inside(s).space;
					const walled =
						s.chunks.some(
							(o) =>
								o.kind === "partition" &&
								Math.abs(back.x - o.center.x) < o.half.x + 0.05 &&
								Math.abs(back.z - o.center.z) < o.half.z + 0.05,
						) || !(back.x > r.min.x && back.x < r.max.x && back.z > r.min.z && back.z < r.max.z);
					if (walled) continue;
					aisles++;
					expect(beside(c, "goods", -fx, -fz), `${s.name}: shelves with their back to the room`).toBe(true);
				}
			}
		}
		expect(booths).toBeGreaterThanOrEqual(3);
		expect(aisles).toBeGreaterThanOrEqual(4);
	});

	it("is no two alike of what has things on it, in any one room", () => {
		let pairs = 0;
		for (const s of lived) {
			for (const { things } of roomsOf(s)) {
				for (const [n, a] of things.entries()) {
					if (!STOCKED.has(a.fitting as FittingKind)) continue;
					for (const b of things.slice(n + 1)) {
						if (a.fitting !== b.fitting) continue;
						pairs++;
						expect(fittingParts(a), `${s.name}: two of ${a.fitting}`).not.toEqual(fittingParts(b));
					}
				}
			}
		}
		expect(pairs).toBeGreaterThan(40);
	});

	it("keeps out of the camera's way, and out of the windows' where it can", () => {
		// Indoors the camera comes no nearer than half a metre to the wall behind it. So what's over chest height is no
		// deeper than that, and a hand's breadth.
		for (const kind of Object.keys(FITTINGS) as FittingKind[]) {
			if (isOutside(kind)) continue;
			const { h, d } = FITTINGS[kind];
			for (const part of furnitureParts(kind)) {
				const e = part.place.elements;
				const high = ((e[13] as number) + (e[5] as number) / 2 + 0.5) * h;
				if (high < 1.3 || kind === "door" || kind === "transom") continue;
				const out = ((e[14] as number) + (e[10] as number) / 2 + 0.5) * d;
				expect(out, kind).toBeLessThan(0.6);
			}
		}
		// And what's tall enough to stand in front of a window goes where there's none, if it can. (With no regard for them,
		// more than one in three has something in front of it.)
		let windows = 0;
		let behind = 0;
		for (const s of lived) {
			const things = roomsOf(s).flatMap((r) => r.things);
			for (const w of s.chunks) {
				if (w.kind !== "window" || !w.sill) continue;
				windows++;
				const sill = w.center.y - w.half.y;
				const hidden = things.some(
					(c) =>
						c.center.y + c.half.y > sill + 0.2 &&
						bottom(c) < sill &&
						Math.abs(c.center.x - w.center.x) < c.half.x + w.half.x + (w.half.x < w.half.z ? 0.15 : -0.06) &&
						Math.abs(c.center.z - w.center.z) < c.half.z + w.half.z + (w.half.x < w.half.z ? -0.06 : 0.15),
				);
				if (hidden) behind++;
			}
		}
		expect(windows).toBeGreaterThan(100);
		expect(behind / windows).toBeLessThan(0.3);
	});
});

describe("the furniture, as it's drawn", () => {
	it("fits what it takes up, and stands against its wall, not in it", () => {
		for (const kind of Object.keys(FITTINGS) as FittingKind[]) {
			if (kind === "door" || kind === "transom" || isOutside(kind)) continue;
			const { w, h, d } = FITTINGS[kind];
			for (let variant = 0; variant < 8; variant++) {
				for (const { place } of furnitureParts(kind, variant)) {
					const e = place.elements;
					const span = (at: number, size: number, metres: number) =>
						[
							((e[at] as number) - (e[size] as number) / 2 + 0.5) * metres,
							((e[at] as number) + (e[size] as number) / 2 + 0.5) * metres,
						] as const;
					const [x, y, z] = [span(12, 0, w), span(13, 5, h), span(14, 10, d)];
					for (const [lo, hi] of [x, y, z]) expect(hi - lo, kind).toBeGreaterThan(0.001);
					expect(Math.min(x[0], w - x[1]), `${kind}, to the side`).toBeGreaterThan(-0.03);
					expect(y[0], `${kind}, under the floor`).toBeGreaterThan(-1e-6);
					expect(z[0], `${kind}, into the wall`).toBeGreaterThan(-0.03);
					expect(z[1] - d, `${kind}, out into the room`).toBeLessThan(0.05);
					// (A bed's headboard is over the bed.)
					expect(y[1] - h, `${kind}, over the top`).toBeLessThan(kind === "bed" ? 0.35 : 0.02);
				}
			}
		}
	});

	it("is plain boxes, few enough of them: a room's worth is fewer triangles than a car or two", () => {
		let all = 0;
		for (const s of lived) {
			for (const { things } of roomsOf(s)) {
				const boxes = things.reduce((n, c) => n + fittingParts(c).length, 0);
				all += boxes;
				expect(boxes, s.name).toBeLessThan(s.name === "Warehouse" ? 420 : 320);
			}
		}
		expect(all).toBeLessThan(5500);
	});

	it(
		"is drawn where it stands, with what's its own on it",
		async () => {
			standInCanvas();
			const sim = await Sim.create({ arena: city, seed: 1 });
			// biome-ignore lint/suspicious/noExplicitAny: what a view keeps to itself
			const v = new CityView(city, sim.destruction as Destruction) as any;
			for (const b of v.buildings) v.open(b);
			const [m, at, turn, size] = [
				new THREE.Matrix4(),
				new THREE.Vector3(),
				new THREE.Quaternion(),
				new THREE.Vector3(),
			];
			let seen = 0;
			for (const f of v.fittings) {
				const def = f.def as ChunkDef;
				if (!def.fitting || isDoor(def) || def.outside) continue;
				const { center: c, half: h } = def;
				for (const [k, { place }] of fittingParts(def).entries()) {
					(f.on.mesh as THREE.InstancedMesh).getMatrixAt(f.index + k, m);
					m.decompose(at, turn, size);
					const [x, y, z] = [Math.abs(at.x - c.x) - h.x, Math.abs(at.y - c.y) - h.y, Math.abs(at.z - c.z) - h.z];
					expect(Math.max(x, z), def.fitting).toBeLessThan(0.05);
					expect(y, def.fitting).toBeLessThan(0.3);
					// (The very boxes of what's on this one, and not another's.)
					expect(size.x * size.y * size.z, def.fitting).toBeCloseTo(place.determinant() * 8 * h.x * h.y * h.z, 5);
				}
				seen++;
			}
			expect(seen).toBeGreaterThan(250);
			sim.dispose();
		},
		WHOLE_CITY,
	);

	it("frames a door between two rooms, filling the doorway to a hair, with the leaf free to leave it", () => {
		const doors = lived.flatMap((s) =>
			s.chunks.filter((c) => c.fitting === "door" && c.tint !== STREET_DOOR.tint).map((c) => ({ s, c })),
		);
		expect(doors.length).toBeGreaterThan(30);
		for (const { s, c } of doors) {
			const { w, h, d } = FITTINGS.door;
			expect(2 * Math.max(c.half.x, c.half.z), s.name).toBeCloseTo(w, 6);
			let [wide, high, back, front] = [0, 0, 0, 0];
			for (const { place, sheets } of fittingParts(c)) {
				const e = place.elements;
				const right = (Math.abs(e[12] as number) + (e[0] as number) / 2) * w;
				const top = ((e[13] as number) + (e[5] as number) / 2 + 0.5) * h;
				// The leaf (with its panels and its handle) is what goes when it's knocked, and has room to.
				if (sheets === null) {
					expect(right, s.name).toBeLessThan(INTERIOR.doorWidth / 2 - 0.05);
					expect(top, s.name).toBeLessThan(INTERIOR.doorHeight - 0.05);
					continue;
				}
				wide = Math.max(wide, right);
				high = Math.max(high, top);
				back = Math.min(back, ((e[14] as number) - (e[10] as number) / 2) * d);
				front = Math.max(front, ((e[14] as number) + (e[10] as number) / 2) * d);
			}
			const close = (gap: number) => {
				expect(gap, s.name).toBeGreaterThan(0);
				expect(gap, s.name).toBeLessThan(0.01);
			};
			close(INTERIOR.doorWidth / 2 - wide);
			close(INTERIOR.doorHeight - high);
			// (As deep as the wall it's in, and just proud of it either side.)
			close(front - INTERIOR.partition / 2);
			close(-back - INTERIOR.partition / 2);
		}
		// And that's how big the doorways are: there's wall just past the frame, either side and over it.
		for (const { s, c } of doors) {
			const alongX = c.half.x > c.half.z;
			const solid = (along: number, y: number) =>
				s.chunks.some(
					(o) =>
						(o.kind === "partition" || o.kind === "wall") &&
						Math.abs(c.center.x + (alongX ? along : 0) - o.center.x) < o.half.x &&
						Math.abs(c.center.z + (alongX ? 0 : along) - o.center.z) < o.half.z &&
						Math.abs(y - o.center.y) < o.half.y,
				);
			const side = INTERIOR.doorWidth / 2 + 0.02;
			expect(solid(side, c.center.y) && solid(-side, c.center.y), s.name).toBe(true);
			expect(solid(0, bottom(c) + INTERIOR.doorHeight + 0.02), s.name).toBe(true);
		}
	});
});

describe("walking about in it", () => {
	const sims: Sim[] = [];
	afterEach(() => {
		for (const s of sims.splice(0)) s.dispose();
	});

	it("goes over a rug, and sends what's standing on it flying", async () => {
		const arena = cityArena();
		const sim = await Sim.create({ arena, seed: 1 });
		sims.push(sim);
		const d = sim.destruction as NonNullable<typeof sim.destruction>;
		const f = sim.fighters[0];
		const all = arena.structures.flatMap((s) => s.chunks);
		const rug = all.findIndex((c) => c.fitting === "rug" && bottom(c) < 0.1);
		const at = (all[rug] as ChunkDef).center;
		const table = all.findIndex(
			(c) => c.fitting === "coffee" && Math.hypot(c.center.x - at.x, c.center.y - 0.21, c.center.z - at.z) < 0.6,
		);
		expect(table).toBeGreaterThan(0);
		f.pos = { x: at.x, y: 0, z: at.z };
		for (let t = 0; t < 30; t++) sim.step([NEUTRAL, NEUTRAL]);
		expect(d.state(table)).toBe(LOOSE);
		expect(d.state(rug)).toBe(FITTED);
	});

	it("sends what stands against a wall along it, not into it, to land where it was", async () => {
		const arena = cityArena();
		const sim = await Sim.create({ arena, seed: 1 });
		sims.push(sim);
		const d = sim.destruction as NonNullable<typeof sim.destruction>;
		const all = arena.structures.flatMap((s) => s.chunks);
		const sent: number[] = [];
		for (const [i, c] of all.entries()) {
			if (c.kind !== "fitting" || isDoor(c) || bottom(c) > 0.1 || c.half.y < 0.2 || c.turn === undefined) continue;
			const [x, z] = FACING[c.turn as 0 | 1 | 2 | 3];
			const deep = x === 0 ? c.half.z : c.half.x;
			const back = { x: c.center.x - x * (deep + 0.1), y: c.center.y, z: c.center.z - z * (deep + 0.1) };
			// (One out on the floor has nothing behind it. And only every other one: they'd be in each other's way.)
			if (d.state(i) !== FITTED || !d.touching(back, 0.1) || i % 2 === 0) continue;
			const feet = { x: c.center.x + x * (deep + 0.3), y: 0, z: c.center.z + z * (deep + 0.3) };
			d.knock(feet, 1.8, 0.4, { x: -x * 5, y: 0, z: -z * 5 }, sim.rng);
			if (d.state(i) === LOOSE) sent.push(i);
		}
		expect(sent.length).toBeGreaterThan(20);
		for (let t = 0; t < 90; t++) sim.step([NEUTRAL, NEUTRAL]);
		const far = sent.map((i) => {
			const c = d.def(i).center;
			return Math.hypot((d.now[i * 7] as number) - c.x, (d.now[i * 7 + 2] as number) - c.z);
		});
		// (Some are hemmed in, in a corner by something else. Sent into the wall, nine in ten hopped where they were.)
		expect(far.filter((m) => m > 0.4).length / far.length).toBeGreaterThan(0.55);
	});

	it("leaves no door stuck in its doorway", async () => {
		const arena = cityArena();
		const sim = await Sim.create({ arena, seed: 1 });
		sims.push(sim);
		const d = sim.destruction as NonNullable<typeof sim.destruction>;
		const doors = arena.structures
			.flatMap((s) => s.chunks)
			.map((c, i) => ({ c, i }))
			.filter(({ c }) => c.fitting === "door" && c.tint !== STREET_DOOR.tint && bottom(c) < 0.1);
		expect(doors.length).toBeGreaterThan(12);
		for (const [n, { c, i }] of doors.entries()) {
			const [x, z] = c.half.x > c.half.z ? [0, 1] : [1, 0];
			const speed = 2 + (n % 3) * 2.5;
			const feet = { x: c.center.x - 0.3 * x, y: 0, z: c.center.z - 0.3 * z };
			d.knock(feet, 1.8, 0.4, { x: x * speed, y: 0, z: z * speed }, sim.rng);
			expect(d.state(i)).toBe(LOOSE);
		}
		for (let t = 0; t < 20; t++) sim.step([NEUTRAL, NEUTRAL]);
		for (const { c, i } of doors) {
			const gone = Math.hypot((d.now[i * 7] as number) - c.center.x, (d.now[i * 7 + 2] as number) - c.center.z);
			expect(gone).toBeGreaterThan(0.3);
		}
	});
});
