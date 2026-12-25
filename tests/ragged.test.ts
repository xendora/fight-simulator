import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { BRICK, type ChunkDef, cityArena, type StructureDef } from "../src/content/city";
import { BITE, lieOf, neighbours, type Piece, ragged, SET_BACK, SIDE, setsBack } from "../src/render/ragged";
import { Rest } from "../src/render/rest";

const structures = cityArena().structures;
const named = (name: string) => structures.find((s) => s.name === name) as StructureDef;
const ALL = SIDE.back | SIDE.on | SIDE.below | SIDE.above;

/** Every block of the city with a side of its own to break. */
const blocks = structures.flatMap((structure) =>
	structure.chunks
		.map((def, k) => ({ def, structure, k }))
		.filter(({ def }) => def.kind !== "fitting" && def.kind !== "column" && !def.pane),
);

/** Where a point is in the plane of a block: from its back bottom corner, along it and up it. */
function inPlane(def: ChunkDef, u: number, v: number) {
	const lie = lieOf(def.half);
	const p = { ...def.center };
	p[lie.u] += u - def.half[lie.u];
	p[lie.v] += v - def.half[lie.v];
	return p;
}

/** Whether there's anything of a block left at a point of its plane, so deep into it (a share, from its outer face). */
function there(pieces: Piece[], def: ChunkDef, out: number, u: number, v: number, deep: number): boolean {
	const lie = lieOf(def.half);
	const p = inPlane(def, u, v);
	p[lie.n] += out * def.half[lie.n] * (1 - 2 * deep);
	return pieces.some((q) => {
		const du = p[lie.u] - q.center[lie.u];
		const dv = p[lie.v] - q.center[lie.v];
		const [c, s] = [Math.cos(q.turn ?? 0), Math.sin(q.turn ?? 0)];
		return (
			Math.abs(du * c + dv * s) <= q.half[lie.u] + 1e-9 &&
			Math.abs(-du * s + dv * c) <= q.half[lie.v] + 1e-9 &&
			Math.abs(p[lie.n] - q.center[lie.n]) <= q.half[lie.n] + 1e-9
		);
	});
}

describe("what's left of a block beside a gap", () => {
	it("never sticks out of the block it's what's left of", () => {
		for (const { def, structure, k } of blocks) {
			const lie = lieOf(def.half);
			for (const open of [SIDE.back, SIDE.above, SIDE.on | SIDE.below, ALL]) {
				for (const q of ragged(def, structure, open, k % 2 ? 1 : -1, k)) {
					const [c, s] = [Math.abs(Math.cos(q.turn ?? 0)), Math.abs(Math.sin(q.turn ?? 0))];
					const u = q.half[lie.u] * c + q.half[lie.v] * s;
					const v = q.half[lie.u] * s + q.half[lie.v] * c;
					expect(Math.abs(q.center[lie.u] - def.center[lie.u]) + u).toBeLessThan(def.half[lie.u] + 1e-6);
					expect(Math.abs(q.center[lie.v] - def.center[lie.v]) + v).toBeLessThan(def.half[lie.v] + 1e-6);
					expect(Math.abs(q.center[lie.n] - def.center[lie.n]) + q.half[lie.n]).toBeLessThan(def.half[lie.n] + 1e-6);
				}
			}
		}
	});

	it("is broken all along the side with the gap, and whole everywhere else", () => {
		const deepest = Math.max(BITE.skin, BITE.behind, BITE.under);
		for (const { def, structure, k } of blocks) {
			if (def.kind === "window") continue;
			const lie = lieOf(def.half);
			const wide = 2 * def.half[lie.u];
			const tall = 2 * def.half[lie.v];
			// (Laid in brick, it goes by whole half bricks: three of them at the most.)
			const brick = structure.palette === "brick" && def.kind === "wall";
			const deep = brick ? (3 * wide) / BRICK.halves : deepest;
			if (wide < 3 * deep) continue;
			const pieces = ragged(def, structure, SIDE.on, 1, k);
			let gone = 0;
			for (let i = 0; i < 24; i++) {
				const v = ((i + 0.5) / 24) * tall;
				for (const through of [0.1, 0.9]) {
					if (!there(pieces, def, 1, wide - 0.004, v, through)) gone++;
					for (const u of [0.002, wide / 2, wide - deep - 0.01])
						expect(there(pieces, def, 1, u, v, through)).toBe(true);
				}
			}
			// (On the side that's open, hardly any of the edge is as it was built.)
			expect(gone).toBeGreaterThan(brick ? 14 : 30);
		}
	});

	it("leaves a window its whole frame", () => {
		const P = BRICK.pane;
		for (const { def, structure, k } of blocks) {
			if (def.kind !== "window" || structure.palette === "glass") continue;
			const lie = lieOf(def.half);
			const wide = 2 * def.half[lie.u];
			const tall = 2 * def.half[lie.v] * structure.grid.band;
			// (The window runs over two blocks, one over the other.)
			const bottom = def.center.y - def.half.y - (def.sill ? 0 : tall / 2);
			const pieces = ragged(def, structure, ALL, 1, k);
			for (let i = 0; i <= 10; i++) {
				for (let j = 0; j <= 10; j++) {
					const u = (P.x0 + ((P.x1 - P.x0) * i) / 10) * wide;
					const y = bottom + (P.y0 + ((P.y1 - P.y0) * j) / 10) * tall;
					const v = y - (def.center.y - def.half.y);
					if (v < 0 || v > 2 * def.half[lie.v]) continue;
					// (It's set back in the wall, behind its opening: see windowBlock.test.ts.)
					const deep = setsBack(structure) ? [SET_BACK / (2 * def.half[lie.n]) + 0.02, 0.9] : [0.1, 0.9];
					for (const through of deep) expect(there(pieces, def, 1, u, v, through)).toBe(true);
				}
			}
		}
	});

	it("comes away by the brick where it's brick, and in jags where it isn't", () => {
		const shop = named("Corner shop");
		const wall = shop.chunks.findIndex((c) => c.kind === "wall");
		const def = shop.chunks[wall] as ChunkDef;
		const lie = lieOf(def.half);
		const course = (2 * def.half[lie.v]) / BRICK.courses;
		const half = (2 * def.half[lie.u]) / BRICK.halves;
		const edges = new Set<number>();
		for (const q of ragged(def, shop, SIDE.back, 1, 3)) {
			expect(q.turn ?? 0).toBe(0);
			const c0 = (q.center[lie.v] - q.half[lie.v] - (def.center[lie.v] - def.half[lie.v])) / course;
			const h0 = (q.center[lie.u] - q.half[lie.u] - (def.center[lie.u] - def.half[lie.u])) / half;
			// Its courses and its bricks are the wall's own (a box may run a little on behind the next).
			expect(Math.abs(c0 - Math.round(c0))).toBeLessThan(1e-6);
			expect(Math.abs(h0 - Math.round(h0))).toBeLessThan(1e-6);
			edges.add(Math.round(h0));
		}
		// Teeth: some bricks run further out than others.
		expect(edges.size).toBeGreaterThan(2);

		const bank = named("Bank");
		const k = bank.chunks.findIndex((c) => c.kind === "wall");
		const turns = ragged(bank.chunks[k] as ChunkDef, bank, SIDE.back, 1, 3).map((q) => q.turn ?? 0);
		expect(turns.filter((t) => Math.abs(t) > 0.1).length).toBeGreaterThan(5);
	});

	it("is the same every time, and a broken side stays as it broke when another opens", () => {
		const bank = named("Bank");
		const k = bank.chunks.findIndex((c) => c.kind === "wall");
		const def = bank.chunks[k] as ChunkDef;
		const lie = lieOf(def.half);
		expect(ragged(def, bank, SIDE.back, 1, k)).toEqual(ragged(def, bank, SIDE.back, 1, k));
		for (const [structure, i] of [
			[bank, k],
			[named("Corner shop"), named("Corner shop").chunks.findIndex((c) => c.kind === "wall")],
		] as const) {
			const d = structure.chunks[i] as ChunkDef;
			const before = ragged(d, structure, SIDE.back, 1, i);
			const after = ragged(d, structure, SIDE.back | SIDE.on, 1, i);
			for (let j = 0; j < 40; j++) {
				const v = ((j + 0.5) / 40) * 2 * d.half[lie.v];
				for (const u of [0.01, 0.05, 0.1, 0.15])
					expect(there(after, d, 1, u, v, 0.1)).toBe(there(before, d, 1, u, v, 0.1));
			}
		}
	});

	it("is a few boxes, however much of it has gone", () => {
		let [one, most] = [0, 0];
		for (const { def, structure, k } of blocks) {
			one += ragged(def, structure, SIDE.back, 1, k).length;
			most = Math.max(most, ragged(def, structure, ALL, 1, k).length);
		}
		expect(one / blocks.length).toBeLessThan(13);
		expect(most).toBeLessThan(55);
	});
});

describe("which blocks end at which", () => {
	it("knows a wall's neighbours along it, over it and under it, and none across a doorway", () => {
		const shop = named("Corner shop");
		const beside = neighbours(shop);
		const chunks = shop.chunks;
		// Each of a block's neighbours has the side it names against it.
		for (const [i, list] of beside.entries()) {
			const gone = chunks[i] as ChunkDef;
			for (const { chunk, side } of list) {
				const def = chunks[chunk] as ChunkDef;
				const lie = lieOf(def.half);
				const axis = side === SIDE.back || side === SIDE.on ? lie.u : lie.v;
				const way = side === SIDE.back || side === SIDE.below ? -1 : 1;
				const edge = def.center[axis] + way * def.half[axis];
				expect(Math.abs(edge + way * 0.05 - gone.center[axis])).toBeLessThan(gone.half[axis]);
			}
		}
		// A block in the middle of a wall has all four, and each of them has it.
		const wall = chunks.findIndex(
			(c, i) => (c.kind === "wall" || c.kind === "window") && (beside[i]?.filter((b) => b.side).length ?? 0) >= 4,
		);
		expect(wall).toBeGreaterThanOrEqual(0);
		// The street door's sides are nobody's break: whatever goes, they never open.
		const door = shop.inside?.door;
		if (!door) throw new Error("no street door");
		const open = new Map<number, number>();
		for (const list of beside) for (const b of list) open.set(b.chunk, (open.get(b.chunk) ?? 0) | b.side);
		const along = door.nx ? "z" : "x";
		const across = door.nx ? "x" : "z";
		const jambs = chunks
			.map((c, i) => ({ c, i }))
			.filter(
				({ c }) =>
					c.kind !== "fitting" &&
					c.kind !== "partition" &&
					Math.abs(c.center[across] - door[across]) < 0.6 &&
					c.center.y < door.height &&
					Math.abs(Math.abs(c.center[along] - door[along]) - door.width / 2 - c.half[along]) < 0.05,
			);
		expect(jambs.length).toBeGreaterThan(1);
		for (const { c, i } of jambs) {
			const toDoor = c.center[along] < door[along] ? SIDE.on : SIDE.back;
			expect((open.get(i) ?? 0) & toDoor).toBe(0);
		}
	});

	it("knows them up to the roof's edge, and where a floor or a wall between rooms meets an outer one", () => {
		const homes = named("Apartments");
		const beside = neighbours(homes);
		const kinds = (kind: string) =>
			homes.chunks.flatMap((c, i) => (c.kind === kind ? (beside[i] ?? []).map((b) => homes.chunks[b.chunk]) : []));
		expect(kinds("trim").some((c) => c?.kind === "wall")).toBe(true);
		expect(kinds("wall").some((c) => c?.kind === "floor")).toBe(true);
		expect(kinds("wall").some((c) => c?.kind === "partition")).toBe(true);
	});
});

describe("where a block was built", () => {
	it("is worked back to from where it is now", () => {
		const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicNodeMaterial(), 3);
		const rest = new Rest(mesh);
		const turn = mesh.geometry.getAttribute("turn");
		const shift = mesh.geometry.getAttribute("shift");
		const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, 1.1, -0.7));
		const built = new THREE.Vector3(12.5, 3.5, -17);
		const now = new THREE.Vector3(10, 0.6, -13);
		rest.moved(1, q, built, now, "z");
		// What the material does: takes the shift off, and turns it back.
		const back = (p: THREE.Vector3) =>
			p
				.clone()
				.sub(new THREE.Vector3(shift.getX(1), shift.getY(1), shift.getZ(1)))
				.applyQuaternion(new THREE.Quaternion(turn.getX(1), turn.getY(1), turn.getZ(1), turn.getW(1)).invert());
		const corner = new THREE.Vector3(0.5, -0.25, 0.4);
		const seen = corner.clone().applyQuaternion(q).add(now);
		expect(back(seen).distanceTo(corner.clone().add(built))).toBeLessThan(1e-5);
		// One that hasn't moved is where it was, to the last bit; and only what changes is sent.
		expect([turn.getX(0), turn.getY(0), turn.getZ(0), turn.getW(0)]).toEqual([0, 0, 0, 1]);
		expect([shift.getX(0), shift.getY(0), shift.getZ(0)]).toEqual([0, 0, 0]);
		const sent = (turn as THREE.InstancedBufferAttribute).updateRanges;
		expect(sent).toEqual([{ start: 4, count: 4 }]);
		rest.still(0);
		expect((turn as THREE.InstancedBufferAttribute).updateRanges).toEqual([{ start: 4, count: 4 }]);
		rest.still(1);
		expect([turn.getW(1), shift.getX(1)]).toEqual([1, 0]);
	});
});
