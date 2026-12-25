import { afterEach, describe, expect, it } from "vitest";
import {
	type ChunkDef,
	cityArena,
	type FittingKind,
	INTERIOR,
	type Rect,
	SMASH,
	STREET_DOOR,
	STRUCTURE,
	type StructureDef,
} from "../src/content/city";
import { fighterHeight, heroes } from "../src/content/fighters";
import { SUPER_HURL } from "../src/content/grabs";
import { CHARGE, TEAR } from "../src/content/power";
import { FITTED, frameOf, INTACT, LOOSE, settle } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, setAction } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/**
 * Buildings are homes, not shells: floors, rooms, doorways, stairs and
 * furniture (the first half of this file), and they stand and come down as
 * buildings do: by what holds what up (the second half).
 */

const city = cityArena();
const named = (name: string): StructureDef => city.structures.find((s) => s.name === name) as StructureDef;
const inside = (s: StructureDef) => s.inside as NonNullable<StructureDef["inside"]>;
const lived = city.structures.filter((s) => s.inside);
const tallest = Math.max(...heroes().map(fighterHeight));
const widest = Math.max(...heroes().map((h) => h.radius * 2));

/** Doors, and the windows over them: the fittings indoors that aren't furniture. (Those outside: outside.test.ts.) */
const DOORS: (FittingKind | undefined)[] = ["door", "transom"];
const furniture = (c: ChunkDef) => c.kind === "fitting" && !c.outside && !DOORS.includes(c.fitting);

const upright = (c: ChunkDef) =>
	c.kind === "wall" || c.kind === "window" || c.kind === "partition" || c.kind === "column";
const top = (c: ChunkDef) => c.center.y + c.half.y;
const bottom = (c: ChunkDef) => c.center.y - c.half.y;
/** How far two chunks are into each other (negative: apart). */
const overlap = (a: ChunkDef, b: ChunkDef) =>
	Math.min(
		a.half.x + b.half.x - Math.abs(a.center.x - b.center.x),
		a.half.y + b.half.y - Math.abs(a.center.y - b.center.y),
		a.half.z + b.half.z - Math.abs(a.center.z - b.center.z),
	);
const rectOf = (c: ChunkDef): Rect => ({
	min: { x: c.center.x - c.half.x, z: c.center.z - c.half.z },
	max: { x: c.center.x + c.half.x, z: c.center.z + c.half.z },
});
const within = (c: ChunkDef, r: Rect, slack = 0) =>
	c.center.x - c.half.x >= r.min.x - slack &&
	c.center.x + c.half.x <= r.max.x + slack &&
	c.center.z - c.half.z >= r.min.z - slack &&
	c.center.z + c.half.z <= r.max.z + slack;
/** Does any part of a chunk lie in a box (a rectangle on the ground, between two heights)? */
const crosses = (c: ChunkDef, r: Rect, y0: number, y1: number, slack = 0.01) =>
	c.center.x + c.half.x > r.min.x + slack &&
	c.center.x - c.half.x < r.max.x - slack &&
	c.center.z + c.half.z > r.min.z + slack &&
	c.center.z - c.half.z < r.max.z - slack &&
	top(c) > y0 + slack &&
	bottom(c) < y1 - slack;

describe("the inside of a building", () => {
	it("anything big enough to go into has floors, rooms, a street door and furniture", () => {
		expect(lived.map((s) => s.name)).toEqual([
			"Corner shop",
			"Apartments",
			"Offices",
			"Warehouse",
			"Kiosk",
			"Bank",
			"Diner",
			"Petrol station",
			"Hotel",
			"Bookshop",
			"Bank wing",
		]);
		for (const s of lived) {
			const i = inside(s);
			expect(i.floors[0], s.name).toBe(0);
			expect(i.door, s.name).not.toBeNull();
			for (let k = 0; k < i.floors.length; k++) {
				expect(i.rooms.filter((r) => r.storey === k).length, s.name).toBeGreaterThan(0);
				// Room to stand up in, on every storey.
				expect((i.ceilings[k] as number) - (i.floors[k] as number), s.name).toBeGreaterThan(tallest + 0.5);
			}
			expect(s.chunks.filter(furniture).length, s.name).toBeGreaterThanOrEqual(i.rooms.length);
		}
		// The tall ones have a home on every storey.
		expect(inside(named("Apartments")).floors).toHaveLength(4);
		expect(inside(named("Apartments")).rooms).toHaveLength(16);
		expect(inside(named("Hotel")).floors).toHaveLength(5);
		// A newsstand and a bus shelter are open to the street, with no rooms of their own (see streetStands.test.ts).
		expect(named("Newsstand").inside).toBeNull();
		expect(named("Bus shelter").inside).toBeNull();
	});

	it("there is a floor slab at every storey above the first, whole but for the opening over the stairs", () => {
		for (const s of lived) {
			const i = inside(s);
			const area = (r: Rect) => (r.max.x - r.min.x) * (r.max.z - r.min.z);
			for (let k = 1; k < i.floors.length; k++) {
				const slab = s.chunks.filter((c) => c.kind === "floor" && Math.abs(top(c) - (i.floors[k] as number)) < 1e-6);
				const covered = slab.reduce((sum, c) => sum + 4 * c.half.x * c.half.z, 0);
				expect(covered, `${s.name} storey ${k}`).toBeCloseTo(area(i.space) - area(i.openings[k - 1] as Rect), 5);
				for (const c of slab) {
					expect(within(c, i.space, 1e-6), s.name).toBe(true);
					expect(c.half.y * 2).toBeCloseTo(INTERIOR.slab, 6);
				}
			}
			expect(s.chunks.filter((c) => c.kind === "floor").length > 0).toBe(i.floors.length > 1);
		}
	});

	it("nothing in a building is inside anything else in it", () => {
		for (const s of city.structures) {
			const bad: string[] = [];
			for (let a = 0; a < s.chunks.length; a++) {
				for (let b = a + 1; b < s.chunks.length; b++) {
					const deep = overlap(s.chunks[a] as ChunkDef, s.chunks[b] as ChunkDef);
					if (deep > 0.005) {
						const [p, q] = [s.chunks[a] as ChunkDef, s.chunks[b] as ChunkDef];
						bad.push(`${p.fitting ?? p.kind} and ${q.fitting ?? q.kind}, ${(deep * 100).toFixed(1)} cm`);
					}
				}
			}
			expect(bad, s.name).toEqual([]);
		}
	});

	it("the street door is a gap a fighter fits through, on the side that faces the middle of the block", () => {
		for (const s of lived) {
			const door = inside(s).door as NonNullable<ReturnType<typeof inside>["door"]>;
			expect(door.width, s.name).toBeGreaterThan(widest);
			expect(door.height, s.name).toBeGreaterThan(tallest + 0.05);
			// Out of it is toward the plaza.
			expect(door.nx * -s.center.x + door.nz * -s.center.z, s.name).toBeGreaterThan(0);
			// Nothing of the building stands in it, the whole way through the wall.
			const alongX = door.nz !== 0;
			const hx = alongX ? door.width / 2 : 0.5;
			const hz = alongX ? 0.5 : door.width / 2;
			const gap: Rect = {
				min: { x: door.x - (alongX ? hx : door.nx > 0 ? 0.5 : 0), z: door.z - (alongX ? (door.nz > 0 ? 0.5 : 0) : hz) },
				max: { x: door.x + (alongX ? hx : door.nx > 0 ? 0 : 0.5), z: door.z + (alongX ? (door.nz > 0 ? 0 : 0.5) : hz) },
			};
			const blocking = s.chunks.filter((c) => c.kind !== "fitting" && crosses(c, gap, 0, door.height));
			expect(blocking, s.name).toEqual([]);
			// And there's a door in it.
			expect(s.chunks.some((c) => c.fitting === "door" && crosses(c, gap, 0, door.height))).toBe(true);
		}
	});

	it("the street door fills its opening, with a window over it where that's too tall for a door", () => {
		const over: string[] = [];
		for (const s of lived) {
			const door = inside(s).door as NonNullable<ReturnType<typeof inside>["door"]>;
			const alongX = door.nz !== 0;
			const from = (alongX ? door.x : door.z) - door.width / 2;
			// (In the wall of the doorway, not a room's.)
			const filling = s.chunks.filter(
				(c) =>
					DOORS.includes(c.fitting) &&
					Math.abs(alongX ? c.center.z - door.z : c.center.x - door.x) < 0.5 &&
					Math.abs(alongX ? c.center.x - door.x : c.center.z - door.z) < door.width / 2,
			);
			// No point of the opening is more than 5 cm from the door or the window over it: nothing to look in through.
			let open = 0;
			for (let u = 0.01; u < door.width; u += 0.02) {
				for (let y = 0.01; y < door.height; y += 0.02) {
					const near = filling.some((c) => {
						const du = Math.abs(from + u - (alongX ? c.center.x : c.center.z)) - (alongX ? c.half.x : c.half.z);
						const dy = Math.abs(y - c.center.y) - c.half.y;
						return Math.max(du, dy) < 0.02;
					});
					if (!near) open++;
				}
			}
			expect(open, s.name).toBe(0);
			// A leaf is a door's height, not a barn's; the handles of a pair are together in the middle.
			const leaves = filling.filter((c) => c.fitting === "door");
			for (const c of leaves) {
				expect(bottom(c), s.name).toBe(0);
				expect(top(c), s.name).toBeGreaterThan(tallest);
				expect(top(c), s.name).toBeLessThanOrEqual(STREET_DOOR.tallest);
			}
			const handles = leaves.map((c) => {
				// (A leaf's handle is to the right of its middle, looking the way it faces: +x at no turn, −z at one.)
				const right = [1, -1, -1, 1][(c.turn ?? 0) % 4] as number;
				return (alongX ? c.center.x - door.x : c.center.z - door.z) + right * 0.3;
			});
			if (leaves.length === 2) for (const h of handles) expect(Math.abs(h), s.name).toBeLessThan(0.3);
			if (filling.some((c) => c.fitting === "transom")) over.push(s.name);
			// Over it is plain wall, not one half of a window (but on a front that is all glass).
			if (s.palette === "glass") continue;
			const above = s.chunks.filter(
				(c) =>
					c.kind === "window" &&
					bottom(c) > door.height - 0.01 &&
					top(c) < s.grid.perStorey * s.grid.rowHeight + 0.01 &&
					Math.abs(alongX ? c.center.z - door.z : c.center.x - door.x) < 0.5 &&
					Math.abs(alongX ? c.center.x - door.x : c.center.z - door.z) < door.width / 2,
			);
			expect(above, s.name).toEqual([]);
		}
		expect(over).toEqual(["Warehouse", "Kiosk", "Bank", "Bookshop", "Bank wing"]);
	});

	it("the window over a street door hangs from the wall over it: it stays with the door gone, and goes with the wall", () => {
		const s = named("Warehouse");
		const at = s.chunks.findIndex((c) => c.fitting === "transom");
		const pane = s.chunks[at] as ChunkDef;
		const frame = frameOf(s);
		const held = new Uint8Array(s.chunks.length);
		const gone = new Set<number>();
		const up = (i: number) => !gone.has(i);
		const falls = () => {
			settle(frame, up, held);
			return held[at] === 255;
		};
		expect(falls()).toBe(false);
		for (const [i, c] of s.chunks.entries()) if (c.fitting === "door") gone.add(i);
		expect(falls()).toBe(false);
		// (What it hangs from: the wall just over it.)
		const above = s.chunks.flatMap((c, i) =>
			c.kind === "wall" && Math.abs(bottom(c) - top(pane)) < 0.05 && crosses(c, rectOf(pane), 0, 20) ? [i] : [],
		);
		expect(above).toHaveLength(2);
		gone.add(above[0] as number);
		expect(falls()).toBe(false);
		gone.add(above[1] as number);
		expect(falls()).toBe(true);
	});

	it("every room on a storey can be walked to from every other, through doorways a fighter fits", () => {
		for (const s of lived) {
			const i = inside(s);
			for (let k = 0; k < i.floors.length; k++) {
				const floor = i.floors[k] as number;
				const rooms = i.rooms.filter((r) => r.storey === k);
				const group = rooms.map((_, n) => n);
				const find = (n: number): number => (group[n] === n ? n : find(group[n] as number));
				// Each door between rooms joins the two it stands between.
				const doors = s.chunks.filter(
					(c) => c.fitting === "door" && Math.abs(bottom(c) - floor) < 1e-6 && within(c, i.space, 1e-6),
				);
				for (const d of doors) {
					const alongX = d.half.x > d.half.z;
					const sides = [-0.4, 0.4].map((off) => ({
						x: d.center.x + (alongX ? 0 : off),
						z: d.center.z + (alongX ? off : 0),
					}));
					const joined = sides.map((p) =>
						rooms.findIndex((r) => p.x > r.min.x && p.x < r.max.x && p.z > r.min.z && p.z < r.max.z),
					);
					expect(
						joined.every((n) => n >= 0),
						`${s.name} storey ${k}`,
					).toBe(true);
					group[find(joined[0] as number)] = find(joined[1] as number);
					// The doorway itself: clear of wall for the width and height a fighter needs.
					const gap: Rect = {
						min: {
							x: d.center.x - (alongX ? INTERIOR.doorWidth / 2 : 0.1),
							z: d.center.z - (alongX ? 0.1 : INTERIOR.doorWidth / 2),
						},
						max: {
							x: d.center.x + (alongX ? INTERIOR.doorWidth / 2 : 0.1),
							z: d.center.z + (alongX ? 0.1 : INTERIOR.doorWidth / 2),
						},
					};
					const blocking = s.chunks.filter(
						(c) => c.kind !== "fitting" && crosses(c, gap, floor, floor + INTERIOR.doorHeight),
					);
					expect(blocking, `${s.name} storey ${k}`).toEqual([]);
				}
				expect(new Set(rooms.map((_, n) => find(n))).size, `${s.name} storey ${k}`).toBe(1);
			}
		}
		expect(INTERIOR.doorWidth).toBeGreaterThan(widest + 0.3);
		expect(INTERIOR.doorHeight).toBeGreaterThan(tallest + 0.2);
	});

	it("each floor above the first has an opening a fighter fits through, with nothing in it but the stairs", () => {
		for (const s of lived) {
			const i = inside(s);
			expect(i.openings, s.name).toHaveLength(i.floors.length - 1);
			for (const [k, well] of i.openings.entries()) {
				expect(well.max.x - well.min.x, s.name).toBeGreaterThan(widest + 0.3);
				expect(well.max.z - well.min.z, s.name).toBeGreaterThan(widest + 0.3);
				// (What stands under a flight, on the floor below, is well under that.)
				const floor = i.floors[k + 1] as number;
				const inWay = s.chunks.filter(
					(c) => c.kind !== "stair" && crosses(c, well, floor - INTERIOR.slab - 0.3, floor + 1),
				);
				expect(
					inWay.map((c) => c.fitting ?? c.kind),
					s.name,
				).toEqual([]);
			}
		}
	});

	it("furniture stands on a floor, inside a room, clear of the doorways", () => {
		for (const s of lived) {
			const i = inside(s);
			const doors = s.chunks.filter((c) => c.fitting === "door");
			for (const c of s.chunks) {
				if (!furniture(c)) continue;
				const k = i.floors.findIndex((y) => Math.abs(y - bottom(c)) < 1e-6);
				expect(k, `${s.name} ${c.fitting}`).toBeGreaterThanOrEqual(0);
				expect(
					i.rooms.some((r) => r.storey === k && within(c, r)),
					`${s.name} ${c.fitting}`,
				).toBe(true);
				// Upstairs, it has slab under all of it.
				if (k > 0) {
					const under = s.chunks.filter((f) => f.kind === "floor" && Math.abs(top(f) - bottom(c)) < 1e-6);
					const held = under.reduce(
						(sum, f) =>
							sum +
							Math.max(
								0,
								Math.min(c.center.x + c.half.x, f.center.x + f.half.x) -
									Math.max(c.center.x - c.half.x, f.center.x - f.half.x),
							) *
								Math.max(
									0,
									Math.min(c.center.z + c.half.z, f.center.z + f.half.z) -
										Math.max(c.center.z - c.half.z, f.center.z - f.half.z),
								),
						0,
					);
					expect(held, `${s.name} ${c.fitting}`).toBeCloseTo(4 * c.half.x * c.half.z, 5);
				}
				// Nothing within a step of a door, either side of it.
				for (const d of doors) {
					if (Math.abs(bottom(d) - bottom(c)) > 0.5) continue;
					const alongX = d.half.x > d.half.z;
					const way: Rect = {
						min: { x: d.center.x - (alongX ? d.half.x : 0.8), z: d.center.z - (alongX ? 0.8 : d.half.z) },
						max: { x: d.center.x + (alongX ? d.half.x : 0.8), z: d.center.z + (alongX ? 0.8 : d.half.z) },
					};
					expect(crosses(c, way, bottom(c), top(c)), `${s.name} ${c.fitting} by a door`).toBe(false);
				}
			}
		}
	});

	it("the same city every time", () => {
		expect(JSON.stringify(cityArena().structures)).toBe(JSON.stringify(city.structures));
	});
});

/** What would come down (the chunks nothing holds up) if these chunks of a building were gone. */
function without(s: StructureDef, gone: (c: ChunkDef, i: number) => boolean): { fell: number[]; lost: Set<number> } {
	const frame = frameOf(s);
	const lost = new Set<number>();
	for (const [i, c] of s.chunks.entries()) if (gone(c, i)) lost.add(i);
	const held = new Uint8Array(s.chunks.length);
	settle(frame, (i) => !lost.has(i), held);
	const fell: number[] = [];
	for (let i = 0; i < held.length; i++) if (held[i] === 255 && !lost.has(i)) fell.push(i);
	return { fell, lost };
}

describe("looking for a wall", () => {
	it("from the street, a line at chest height is stopped by every building's walls, all but at the door", async () => {
		// (The AI goes by these. Chunks have a hair's breadth between them: one line at a metre up ran between
		// two rows of three of these buildings and out the far side, and it never knew they were there.)
		const sim = await Sim.create({ arena: city, seed: 1 });
		sims.push(sim);
		// (There's nothing to look at till the physics has been round once.)
		sim.step([NEUTRAL, NEUTRAL]);
		for (const s of lived) {
			let seen = 0;
			let looked = 0;
			for (const [nx, nz] of [
				[1, 0],
				[-1, 0],
				[0, 1],
				[0, -1],
			] as const) {
				const long = nx === 0 ? s.size.x : s.size.z;
				for (let u = 0.3; u < long - 0.3; u += 0.23) {
					// Two metres out from this wall, where they'd be standing, looking straight at it.
					const along = u - long / 2;
					const from = {
						x: s.center.x + nx * (s.size.x / 2 + 2) + (nx === 0 ? along : 0),
						y: 0.02,
						z: s.center.z + nz * (s.size.z / 2 + 2) + (nz === 0 ? along : 0),
					};
					looked++;
					if (sim.buildingAlong(from, -nx, -nz, 4) < 2.1) seen++;
				}
			}
			expect(seen / looked, s.name).toBeGreaterThan(0.85);
		}
	});
});

describe("what holds a building up", () => {
	// The apartments: 9 × 10 m at (19, −19), four storeys. Its back wall is at z = −24 (its outer face),
	// its west wall at x = 14.5. Inside, a wall across at z = −19 and one along the middle at x = 19.
	// (Its front wall has the street door in it: the back wall is plain.)
	const flats = named("Apartments");
	const front = (c: ChunkDef) => upright(c) && c.kind !== "partition" && Math.abs(c.center.z + 23.75) < 0.01;
	const west = (c: ChunkDef) => upright(c) && c.kind !== "partition" && Math.abs(c.center.x - 14.75) < 0.01;

	it("as built, everything is held up from the ground, with no span longer than its kind can carry", () => {
		for (const s of city.structures) {
			const frame = frameOf(s);
			for (const [i, c] of s.chunks.entries()) {
				expect(frame.built[i], `${s.name} ${c.fitting ?? c.kind}`).toBeLessThanOrEqual(STRUCTURE.span[c.kind]);
				expect(frame.limit[i]).toBe(STRUCTURE.span[c.kind]);
			}
		}
	});

	it("as built, every building bears its own weight, over what it stands on", () => {
		for (const s of city.structures) {
			const { fell } = without(s, () => false);
			expect(
				fell.map((i) => s.chunks[i]?.kind),
				s.name,
			).toEqual([]);
		}
	});

	it("a canopy left on one of its posts comes down; on two of its six, it stands", () => {
		const roof = named("Forecourt");
		const post = (c: ChunkDef) => c.kind === "column";
		const foot = (c: ChunkDef) => post(c) && bottom(c) < 0.05;
		const at = (c: ChunkDef, x: number, z: number) =>
			Math.abs(c.center.x - x) < 0.01 && Math.abs(c.center.z - z) < 0.01;
		// Every post knocked out at its foot but the one at (3, 17).
		const one = without(roof, (c) => foot(c) && !at(c, 3, 17));
		const left = roof.chunks.filter((_c, i) => !one.lost.has(i) && !one.fell.includes(i));
		// All that's left is the stump of that post.
		expect(left.map((c) => c.kind)).toEqual(["column"]);
		// ...and on two side by side, (0, 17) and (3, 17): the part of the roof over them stands, the rest goes.
		const two = without(roof, (c) => foot(c) && !at(c, 3, 17) && !at(c, 0, 17));
		const still = roof.chunks.filter((_c, i) => !two.lost.has(i) && !two.fell.includes(i));
		expect(still.filter((c) => c.kind === "roof" || c.kind === "trim").length).toBeGreaterThan(8);
		expect(still.filter(post).length).toBe(8);
	});

	it("a building left standing on one corner of its walls comes down, all but the stumps", () => {
		const kiosk = named("Kiosk");
		// The ground row of its walls, all but one corner.
		const ground = (c: ChunkDef) => (c.kind === "wall" || c.kind === "window") && bottom(c) < 0.05;
		const corner = (c: ChunkDef) =>
			c.center.x < kiosk.center.x - kiosk.size.x / 2 + 1.2 && c.center.z < kiosk.center.z - kiosk.size.z / 2 + 1.2;
		const { fell, lost } = without(kiosk, (c) => ground(c) && !corner(c));
		const left = kiosk.chunks.filter((c, i) => !lost.has(i) && !fell.includes(i) && c.kind !== "fitting");
		expect(left.length).toBeGreaterThan(0);
		expect(left.every((c) => bottom(c) < 0.05)).toBe(true);
		expect(fell.some((i) => kiosk.chunks[i]?.kind === "roof")).toBe(true);
	});

	it("a whole wall left on its own stands: a building's front can outlast the rest of it", () => {
		const kiosk = named("Kiosk");
		// Everything on the ground but its front wall (the one along z at its low edge).
		const front = (c: ChunkDef) => Math.abs(c.center.z - (kiosk.center.z - kiosk.size.z / 2 + 0.25)) < 0.01;
		const { fell, lost } = without(kiosk, (c) => bottom(c) < 0.05 && c.kind !== "fitting" && !front(c));
		const standingFront = kiosk.chunks.filter((c, i) => front(c) && upright(c) && !lost.has(i) && !fell.includes(i));
		expect(standingFront.length).toBeGreaterThan(kiosk.chunks.filter((c) => front(c) && upright(c)).length / 2);
	});

	// The floor slabs along the back wall, and in the corner where it meets the west wall.
	const behind = (c: ChunkDef) => c.kind === "floor" && c.center.z - c.half.z < -23.4;
	const inCorner = (c: ChunkDef) =>
		(behind(c) && c.center.x - c.half.x < 17.6) ||
		(c.kind === "floor" && c.center.x - c.half.x < 15.1 && c.center.z - c.half.z < -21.6);

	it("a wall carries what is over a narrow opening; over a wide one, it stands only while the floors behind tie it in", () => {
		// Three chunks out of the middle of the front wall, two rows up from the ground: it holds.
		const narrow = without(flats, (c) => front(c) && c.center.y < 2 && Math.abs(c.center.x - 19) < 1.4);
		expect(narrow.lost.size).toBe(6);
		expect(narrow.fell).toEqual([]);
		// Six: the wall over the middle of the gap has nothing under it. What hangs below the next floor
		// comes away; from that floor up, the slab ties the wall in, and it stands.
		const hole = (c: ChunkDef) => front(c) && c.center.y < 2 && Math.abs(c.center.x - 19.5) < 3;
		const tied = without(flats, hole);
		expect(tied.lost.size).toBe(12);
		const hung = tied.fell.map((i) => flats.chunks[i] as ChunkDef);
		expect(hung.length).toBeGreaterThan(0);
		for (const c of hung) {
			expect(front(c)).toBe(true);
			expect(top(c)).toBeLessThan((inside(flats).floors[1] as number) + 0.01);
			expect(Math.abs(c.center.x - 19.5)).toBeLessThan(1.1);
		}
		// With the floors behind it gone too, it has nothing to carry it, all the way up.
		const wide = without(flats, (c) => hole(c) || (behind(c) && Math.abs(c.center.x - 19.5) < 3.2));
		const down = wide.fell.map((i) => flats.chunks[i] as ChunkDef);
		expect(down.length).toBeGreaterThan(10);
		const wallDown = down.filter(front);
		expect(wallDown.length).toBeGreaterThan(10);
		// (Only over the middle: within two chunks of either side of the gap it still stands.)
		for (const c of wallDown) expect(Math.abs(c.center.x - 19.5)).toBeLessThan(1.1);
		expect(Math.max(...wallDown.map(top))).toBeCloseTo(flats.grid.wallTop, 5);
	});

	it("a corner knocked out, and the floors in it, brings down what is over it, where the same hole along the wall does not", () => {
		// Three chunks of the back wall and two of the side wall, at the corner where they meet.
		const hole = (c: ChunkDef) =>
			c.center.y < 2 && ((front(c) && c.center.x < 17.5) || (west(c) && c.center.z < -21.5));
		// (While the floors stand, they hold the corner over it from the first of them up.)
		const tied = without(flats, hole).fell.map((i) => flats.chunks[i] as ChunkDef);
		for (const c of tied) expect(top(c)).toBeLessThan((inside(flats).floors[1] as number) + 0.01);
		const corner = without(flats, (c) => hole(c) || inCorner(c));
		const down = corner.fell.map((i) => flats.chunks[i] as ChunkDef);
		// The corner itself, to the top of the building: a wall isn't carried round a corner.
		const column = down.filter((c) => front(c) && c.center.x < 15.5);
		expect(column).toHaveLength(10);
		// (And only that: the wall beside it, with something under it, stands.)
		expect(down.filter((c) => front(c) && c.center.x > 15.5)).toEqual([]);
		// The same three chunks from the middle of the wall: nothing falls (see the test above).
		const along = without(flats, (c) => front(c) && c.center.y < 2 && c.center.x > 16.5 && c.center.x < 19.5);
		expect(along.lost.size).toBe(6);
		expect(along.fell).toEqual([]);
	});

	it("a floor comes down where the walls it bore on have gone, and what stood on it with it", () => {
		const i = inside(flats);
		// Every wall between the rooms of the first storey: the floor over them now only has the outside walls.
		const gone = without(flats, (c) => c.kind === "partition" && c.center.y < (i.ceilings[0] as number));
		const down = gone.fell.map((n) => flats.chunks[n] as ChunkDef);
		const slab = down.filter((c) => c.kind === "floor");
		expect(slab.length).toBeGreaterThan(0);
		// Its middle goes: what is more than a panel in from an outside wall. The rest stays up.
		const first = flats.chunks.filter((c) => c.kind === "floor" && Math.abs(top(c) - (i.floors[1] as number)) < 1e-6);
		for (const c of first) {
			const edge = Math.min(
				c.center.x - c.half.x - i.space.min.x,
				i.space.max.x - c.center.x - c.half.x,
				c.center.z - c.half.z - i.space.min.z,
				i.space.max.z - c.center.z - c.half.z,
			);
			expect(slab.includes(c), `${edge.toFixed(2)} m from the wall`).toBe(
				edge > 2 * c.half.x + 0.1 && edge > 2 * c.half.z + 0.1,
			);
		}
		// The walls that stood on that part of the floor go with it.
		expect(down.some((c) => c.kind === "partition")).toBe(true);
		// The outside walls are untouched.
		expect(down.some((c) => c.kind === "wall" || c.kind === "window")).toBe(false);
	});

	it("a column knocked out brings down the floor it held, the column over it and the roof over that", () => {
		// The warehouse is a hall on columns: two a storey.
		const hall = named("Warehouse");
		const columns = hall.chunks.filter((c) => c.kind === "column");
		expect(columns.length).toBeGreaterThanOrEqual(8);
		const post = columns[0] as ChunkDef;
		// Just its foot.
		const gone = without(hall, (c) => c === post);
		const down = gone.fell.map((n) => hall.chunks[n] as ChunkDef);
		const same = (c: ChunkDef) =>
			Math.abs(c.center.x - post.center.x) < 0.01 && Math.abs(c.center.z - post.center.z) < 0.01;
		// The rest of it, on both storeys.
		expect(down.filter((c) => c.kind === "column" && same(c)).length).toBe(columns.filter(same).length - 1);
		expect(down.some((c) => c.kind === "floor")).toBe(true);
		expect(down.some((c) => c.kind === "roof")).toBe(true);
		// Not the whole building: the other column still holds its half.
		expect(down.filter((c) => c.kind === "column" && !same(c))).toEqual([]);
		expect(down.length).toBeLessThan(hall.chunks.length / 4);
		expect(down.some((c) => c.kind === "wall" || c.kind === "window")).toBe(false);
	});
});

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** A city fight with the two fighters at the given spots (x, z, and how high up). */
async function fight(a: [number, number, number?], b: [number, number, number?], seed = 1): Promise<Sim> {
	const arena = cityArena();
	arena.spawns = [
		{ x: a[0], y: a[2] ?? 0, z: a[1] },
		{ x: b[0], y: b[2] ?? 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, seed });
	sims.push(sim);
	for (let i = 0; i < 20; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

function run(sim: Sim, ticks: number, input: (t: number) => ReturnType<typeof makeInput> = () => NEUTRAL): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([input(t), NEUTRAL]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** Break just the chunks of a building (by its place in the city) that `which` picks. Returns them. */
function knockOut(sim: Sim, structure: number, which: (c: ChunkDef) => boolean): number[] {
	const d = sim.destruction;
	if (!d) throw new Error("no city");
	const out: number[] = [];
	for (let i = 0; i < d.count; i++) {
		if (d.structureOf(i) !== structure || d.state(i) !== INTACT || !which(d.def(i))) continue;
		d.smash(d.def(i).center, { x: 1, y: 0, z: 1 }, 14, sim.rng, 0.01);
		out.push(i);
	}
	return out;
}

function chunks(sim: Sim, structure: number, which: (c: ChunkDef) => boolean): number[] {
	const d = sim.destruction;
	if (!d) throw new Error("no city");
	const out: number[] = [];
	for (let i = 0; i < d.count; i++) if (d.structureOf(i) === structure && which(d.def(i))) out.push(i);
	return out;
}

function fling(f: FighterState, vx: number, vy: number, vz: number): void {
	setAction(f, "launched");
	f.vel.x = vx;
	f.vel.y = vy;
	f.vel.z = vz;
	f.grounded = false;
}

const FLATS = 1;
/** The apartments' back wall (the one with no door in it): its outer face is at z = −24. */
const backWall = (c: ChunkDef) => (c.kind === "wall" || c.kind === "window") && Math.abs(c.center.z + 23.75) < 0.01;
/** The floor slabs behind the middle of it, which tie it in. */
const floorBehind = (c: ChunkDef) =>
	c.kind === "floor" && c.center.z - c.half.z < -23.4 && Math.abs(c.center.x - 19.5) < 3.2;

const HALL = 3;
/** One of the two posts of the warehouse's hall, from the ground to the roof. */
const HALL_POST = { x: 17.17, z: 19 };
const hallPost = (c: ChunkDef) =>
	c.kind === "column" && Math.abs(c.center.x - HALL_POST.x) < 0.01 && Math.abs(c.center.z - HALL_POST.z) < 0.01;

describe("a building coming down", () => {
	it("a post cracks under one heavy blow, and the next breaks it and brings down the floor it held", async () => {
		// Up to the post, with the other one on the far side of it.
		const sim = await fight([HALL_POST.x, HALL_POST.z - 1], [HALL_POST.x, HALL_POST.z + 3]);
		const d = sim.destruction as NonNullable<Sim["destruction"]>;
		const post = chunks(sim, HALL, hallPost);
		const over = (kind: ChunkDef["kind"]) =>
			chunks(sim, HALL, (c) => c.kind === kind && Math.hypot(c.center.x - HALL_POST.x, c.center.z - HALL_POST.z) < 1.2);
		expect(post.length).toBeGreaterThan(4);
		const blow = (rest: number) => run(sim, rest, (t) => (t < CHARGE.max ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		const first = of(blow(110), "smash");
		expect(first).toHaveLength(1);
		expect(first[0]).toMatchObject({ chunks: 0, cracked: true, made: "concrete", by: 0 });
		// (All of it cracked, and all of it standing.)
		expect(post.every((i) => d.state(i) === INTACT && d.cracked(i))).toBe(true);
		const second = of(blow(110), "smash");
		expect(second.length).toBeGreaterThan(0);
		expect(second[0]?.chunks).toBeGreaterThan(0);
		run(sim, 120);
		// The post (all but a stump of it), the floor it held, and the roof over that.
		for (const lost of [post.filter((i) => bottom(d.def(i)) > 0.05), over("floor"), over("roof")]) {
			expect(lost.length).toBeGreaterThan(0);
			expect(lost.filter((i) => d.state(i) === INTACT)).toEqual([]);
		}
	});

	it("a post holds once against a blow or a thing thrown, however long that goes on into it; not a blast, a car or a tear", async () => {
		const at = { ...HALL_POST, y: 1 };
		const way = { x: 0, y: 0, z: 1 };
		const speed = SMASH.postHolds.speed - 1;
		const tried = async (what: (d: NonNullable<Sim["destruction"]>, sim: Sim) => void) => {
			const sim = await fight([0, 0], [0, 4]);
			const d = sim.destruction as NonNullable<Sim["destruction"]>;
			what(d, sim);
			return chunks(sim, HALL, hallPost).some((i) => d.state(i) !== INTACT) ? "broken" : "standing";
		};
		expect(await tried((d, sim) => d.smash(at, way, speed, sim.rng))).toBe("standing");
		expect(await tried((d, sim) => [1, 2].map(() => d.smash(at, way, speed, sim.rng)))).toBe("broken");
		expect(await tried((d, sim) => [1, 2, 3].map(() => d.smash(at, way, speed, sim.rng, undefined, { same: 7 })))).toBe(
			"standing",
		);
		expect(await tried((d, sim) => [7, 8].map((same) => d.smash(at, way, speed, sim.rng, undefined, { same })))).toBe(
			"broken",
		);
		expect(await tried((d, sim) => d.smash(at, way, speed, sim.rng, undefined, { outright: true }))).toBe("broken");
		expect(await tried((d, sim) => d.smash(at, way, TEAR.speed, sim.rng, TEAR.hole))).toBe("broken");
		expect(await tried((d, sim) => d.smash(at, way, SUPER_HURL.speed, sim.rng))).toBe("broken");
		expect(await tried((d, sim) => d.blast({ ...at, z: at.z - 1 }, 2, 12, sim.rng))).toBe("broken");
	});

	it("what has lost its support hangs a moment, cracked, then comes down in sections that break up where they land", async () => {
		const sim = await fight([0, 0], [4, 0]);
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		// The floors behind the apartments' back wall out at every storey (it stands without them), and then a gap in it at
		// the bottom, six chunks wide: that's the break, and everything over it is so far from it.
		knockOut(sim, FLATS, floorBehind);
		const over = chunks(sim, FLATS, (c) => backWall(c) && c.center.y > 2 && Math.abs(c.center.x - 19.5) < 1.1);
		for (const i of over) expect(d.failing(i)).toBe(false);
		const gap = knockOut(sim, FLATS, (c) => backWall(c) && c.center.y < 2 && Math.abs(c.center.x - 19.5) < 3);
		expect(gap).toHaveLength(12);
		expect(over).toHaveLength(20);
		// Still up, for now, and known to be going.
		for (const i of over) {
			expect(d.state(i)).toBe(INTACT);
			expect(d.failing(i)).toBe(true);
		}
		// The nearest to the gap goes first, the top of the wall last; and not chunk by chunk.
		const went = new Map<number, number>();
		let sections = 0;
		let together = 0;
		const events: SimEvent[] = [];
		for (let t = 0; t < 240; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
			for (const i of over) if (!went.has(i) && d.state(i) !== INTACT) went.set(i, t);
			sections = Math.max(sections, d.sections.filter((s) => s && s.count >= 2).length);
			together = Math.max(together, over.filter((i) => d.joined(i)).length);
		}
		expect(went.size).toBe(over.length);
		expect(Math.min(...went.values())).toBeGreaterThanOrEqual(STRUCTURE.wait);
		const lowest = over.reduce((a, b) => (d.def(a).center.y < d.def(b).center.y ? a : b));
		const highest = over.reduce((a, b) => (d.def(a).center.y > d.def(b).center.y ? a : b));
		expect(went.get(highest) as number).toBeGreaterThan((went.get(lowest) as number) + 10);
		expect(sections).toBeGreaterThan(0);
		expect(together).toBeGreaterThan(4);
		// It came away (told once a tick, however much went), and landed, and by the end it has all broken up.
		const fell = of(events, "collapse");
		expect(fell.filter((e) => !e.landed).reduce((sum, e) => sum + e.chunks, 0)).toBeGreaterThanOrEqual(over.length);
		expect(fell.some((e) => e.landed)).toBe(true);
		expect(over.filter((i) => d.joined(i))).toEqual([]);
		// Outward, into the street: not back into the building.
		const out = over.filter((i) => (d.now[i * 7 + 2] as number) < -23.8);
		expect(out.length).toBeGreaterThan(over.length / 2);
		// The wall either side of the gap is where it was.
		for (const i of chunks(sim, FLATS, (c) => backWall(c) && Math.abs(c.center.x - 19.5) > 3.1)) {
			expect(d.state(i)).toBe(INTACT);
		}
	});

	it("a floor that comes down takes the one below with it", async () => {
		const sim = await fight([0, 0], [4, 0]);
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		const i = inside(named("Apartments"));
		// The walls of the third storey hold the top floor's middle up: out they go.
		knockOut(
			sim,
			FLATS,
			(c) => c.kind === "partition" && c.center.y > (i.floors[2] as number) && c.center.y < (i.ceilings[2] as number),
		);
		const level = (k: number) =>
			chunks(sim, FLATS, (c) => c.kind === "floor" && Math.abs(top(c) - (i.floors[k] as number)) < 1e-6);
		const broken = (k: number) => level(k).filter((n) => d.state(n) !== INTACT).length;
		// (Nothing touched the floor they stood on.)
		expect(broken(2)).toBe(0);
		expect(level(3).some((n) => d.failing(n))).toBe(true);
		const events = run(sim, 60 * 6);
		expect(broken(3)).toBeGreaterThanOrEqual(4);
		// It landed on the floor below hard enough to go through it.
		expect(broken(2)).toBeGreaterThanOrEqual(3);
		const landed = of(events, "collapse").filter((e) => e.landed);
		expect(landed.some((e) => e.point.y > (i.floors[2] as number) - 0.5 && e.point.y < (i.floors[3] as number))).toBe(
			true,
		);
		// The outside walls stand through all of it.
		expect(chunks(sim, FLATS, (c) => c.kind === "wall").every((n) => d.state(n) === INTACT)).toBe(true);
	});

	it("comes down on whoever is under it: it hurts a fighter and throws them down, and a guard takes a share", async () => {
		const play = async (theirs: ReturnType<typeof makeInput>) => {
			// Player 2 in a ground-floor room of the apartments, by the walls that hold the floor over them up.
			const sim = await fight([0, 0], [18, -18]);
			const i = inside(named("Apartments"));
			knockOut(sim, FLATS, (c) => c.kind === "partition" && c.center.y < (i.ceilings[0] as number));
			const events: SimEvent[] = [];
			for (let t = 0; t < 150; t++) {
				sim.step([NEUTRAL, theirs]);
				events.push(...sim.drainEvents());
			}
			return { sim, events };
		};
		const { sim, events } = await play(NEUTRAL);
		const them = sim.fighters[1];
		const hits = of(events, "hit").filter((e) => e.move === "collapse");
		expect(hits).toHaveLength(1);
		expect(hits[0]?.victim).toBe(1);
		expect(hits[0]?.damage).toBeGreaterThan(0);
		expect(them.def.maxHp - them.hp).toBe(hits[0]?.damage);
		expect(hits[0]?.launch).toBe(true);
		// Guarding, it costs a share and they keep their feet; and it only ever hits them the once.
		const guarded = await play(makeInput(0, 0, Button.Block));
		const blocks = of(guarded.events, "block").filter((e) => e.move === "collapse");
		expect(blocks.length).toBeGreaterThan(0);
		expect(of(guarded.events, "hit").filter((e) => e.move === "collapse")).toHaveLength(0);
		const cost = guarded.sim.fighters[1].def.maxHp - guarded.sim.fighters[1].hp;
		expect(cost).toBeGreaterThan(0);
		expect(cost).toBeLessThan(hits[0]?.damage as number);
	});

	it("a wall coming down into the street kills whoever it lands on", async () => {
		const play = async (prepare: (sim: Sim) => void) => {
			const sim = await fight([0, 0], [4, 0]);
			knockOut(sim, FLATS, (c) => backWall(c) && c.center.y < 2 && Math.abs(c.center.x - 19.5) < 3);
			knockOut(sim, FLATS, floorBehind);
			const events: SimEvent[] = [];
			for (let t = 0; t < 240; t++) {
				prepare(sim);
				sim.step([NEUTRAL, NEUTRAL]);
				events.push(...sim.drainEvents());
			}
			return { sim, events };
		};
		const first = await play(() => {});
		// Where a section of it landed, out in the street: the next time round, someone is standing there.
		const landing = of(first.events, "collapse").find((e) => e.landed && e.strength > 0.2 && e.point.z < -24.4);
		if (!landing) throw new Error("nothing landed in the street");
		const dead = (first.sim.crowd as NonNullable<Sim["crowd"]>).dead;
		const again = await play((s) => {
			if (s.tick !== landing.tick - 1) return;
			const crowd = s.crowd as NonNullable<Sim["crowd"]>;
			const p = crowd.people.find((q) => q.mood === "walk" || q.mood === "watch" || q.mood === "flee");
			if (!p) throw new Error("nobody about");
			p.x = landing.point.x;
			p.z = landing.point.z;
			p.y = 0;
		});
		expect(of(again.events, "bystanderDown").length).toBeGreaterThan(of(first.events, "bystanderDown").length);
		expect((again.sim.crowd as NonNullable<Sim["crowd"]>).dead).toBeGreaterThan(dead);
	});

	it("replays exactly, sections and all", async () => {
		const play = async () => {
			const sim = await fight([0, -8], [18, -18], 5);
			knockOut(sim, FLATS, (c) => c.kind === "partition" && c.center.y < 3);
			knockOut(sim, FLATS, (c) => backWall(c) && c.center.y < 2 && Math.abs(c.center.x - 19.5) < 3);
			knockOut(sim, FLATS, floorBehind);
			run(sim, 300);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});

describe("fighting indoors", () => {
	// The kiosk: 6 × 5 m at (0, −21). Its door is in its front wall (z = −18.5), a metre wide, at x = 1.5.
	it("walking in at the street door knocks it off its hinges, and the furniture flying: none of it stops anyone", async () => {
		const sim = await fight([1.5, -16.5], [10, 0]);
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		const [me] = sim.fighters;
		const kiosk = 4;
		const things = chunks(sim, kiosk, (c) => c.kind === "fitting");
		expect(things.length).toBeGreaterThan(2);
		for (const i of things) expect(d.state(i)).toBe(FITTED);
		const door = things.find((i) => d.def(i).fitting === "door") as number;
		const events = run(sim, 80, () => makeInput(0, -1, 0));
		// In through the doorway, to the back wall: nothing was broken to get there.
		expect(me.pos.z).toBeLessThan(-22);
		expect(of(events, "smash").filter((e) => e.chunks > 0)).toEqual([]);
		expect(chunks(sim, kiosk, (c) => c.kind !== "fitting").every((i) => d.state(i) === INTACT)).toBe(true);
		expect(d.state(door)).toBe(LOOSE);
		// Round the room: whatever they walk into goes over.
		run(sim, 60, () => makeInput(-1, 0, 0));
		run(sim, 60, () => makeInput(0, 1, 0));
		run(sim, 60, () => makeInput(1, 0, 0));
		const knocked = things.filter((i) => d.state(i) === LOOSE);
		expect(knocked.length).toBeGreaterThan(1);
		for (const i of knocked) {
			const at = { x: d.now[i * 7] as number, z: d.now[i * 7 + 2] as number };
			expect(Math.hypot(at.x - d.def(i).center.x, at.z - d.def(i).center.z)).toBeGreaterThan(0.2);
		}
	});

	it("thrown in through an upstairs wall, they land on that storey's floor, in a room", async () => {
		const i = inside(named("Apartments"));
		const floor = i.floors[1] as number;
		// Outside the apartments' front wall, a storey up, and sent at it.
		const sim = await fight([0, 0], [17, -11.5, floor + 0.3]);
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		const [, them] = sim.fighters;
		them.pos.y = floor + 0.4;
		fling(them, 0, 3, -17);
		const events = run(sim, 120);
		expect(of(events, "smash").some((e) => e.chunks > 0)).toBe(true);
		expect(them.pos.z).toBeLessThan(-14.6);
		expect(them.pos.z).toBeGreaterThan(-23.5);
		expect(them.grounded).toBe(true);
		expect(Math.abs(them.pos.y - floor)).toBeLessThan(0.1);
		// The floor they're on is whole under them.
		const under = chunks(
			sim,
			FLATS,
			(c) =>
				c.kind === "floor" &&
				Math.abs(top(c) - floor) < 1e-6 &&
				Math.abs(c.center.x - them.pos.x) < c.half.x &&
				Math.abs(c.center.z - them.pos.z) < c.half.z,
		);
		expect(under).toHaveLength(1);
		expect(d.state(under[0] as number)).toBe(INTACT);
		// And they can get up and walk about on it.
		run(sim, 200, () => makeInput(0, 0, Button.Jump));
		expect(them.pos.y).toBeGreaterThan(floor - 0.1);
	});

	it("a knock off their feet leaves the floor alone; coming down hard enough goes through it, to the floor below", async () => {
		const i = inside(named("Apartments"));
		const [second, third] = [i.floors[1] as number, i.floors[2] as number];
		const upstairs = async () => {
			const sim = await fight([0, 0], [17, -17, third + 0.2]);
			run(sim, 30);
			return sim;
		};
		// Knocked into the air in a third-storey room, and down again.
		const sim = await upstairs();
		const [, them] = sim.fighters;
		expect(Math.abs(them.pos.y - third)).toBeLessThan(0.1);
		fling(them, 0, 8, 0);
		const gentle = run(sim, 120);
		expect(of(gentle, "smash").filter((e) => e.chunks > 0)).toEqual([]);
		expect(of(gentle, "hit")).toEqual([]);
		expect(Math.abs(them.pos.y - third)).toBeLessThan(0.1);
		// Driven down into it: through, and they stop on the storey below.
		const hard = await upstairs();
		const down = hard.fighters[1];
		fling(down, 0, -(SMASH.floorSpeed + 2), 0);
		const through = run(hard, 120);
		expect(of(through, "smash").filter((e) => e.chunks > 0)).toHaveLength(1);
		expect(Math.abs(down.pos.y - second)).toBeLessThan(0.1);
		expect(down.grounded).toBe(true);
	});
});
