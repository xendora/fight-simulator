import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { BRICK, type ChunkDef, cityArena, type StructureDef, WALL_THICK } from "../src/content/city";
import { SPARES_LAID } from "../src/render/cityView";
import { lieOf, openingOf, type Piece, ragged, SET_BACK, SIDE, setBack, setsBack } from "../src/render/ragged";
import { windowBlock, windowTurn } from "../src/render/windowBlock";
import { Masonry } from "../src/sim/masonry";

const structures = cityArena().structures;
const windows = structures.flatMap((structure) =>
	structure.chunks.filter((c) => c.kind === "window").map((def, k) => ({ def, structure, k })),
);
const recessed = windows.filter(({ structure }) => setsBack(structure));
const outOf = (def: ChunkDef, s: StructureDef) => {
	const n = lieOf(def.half).n as "x" | "z";
	return def.center[n] >= s.center[n] ? 1 : -1;
};

type Corner = [number, number, number];
type Triangle = [Corner, Corner, Corner];

/** The block's triangles: their corners. */
function triangles(g: THREE.BufferGeometry): Triangle[] {
	const p = g.getAttribute("position");
	const index = g.getIndex() as THREE.BufferAttribute;
	const at = (i: number): Corner => {
		const v = index.getX(i);
		return [p.getX(v), p.getY(v), p.getZ(v)];
	};
	return Array.from({ length: index.count / 3 }, (_, t) => [at(t * 3), at(t * 3 + 1), at(t * 3 + 2)]);
}

/** Whether a point is inside a closed shape: how many of its faces are over it. */
function inside(shape: readonly Triangle[], x: number, y: number, z: number): boolean {
	let over = 0;
	for (const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] of shape) {
		const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
		if (Math.abs(area) < 1e-9) continue;
		const s = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
		const t = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
		if (s < 0 || t < 0 || s + t > 1) continue;
		if (s * ay + t * by + (1 - s - t) * cy > y) over++;
	}
	return over % 2 === 1;
}

/** Whether any of these boxes is at a point of a block's plane (metres from its back bottom corner), so deep in (metres). */
function there(pieces: readonly Piece[], def: ChunkDef, out: number, u: number, v: number, deep: number): boolean {
	const lie = lieOf(def.half);
	const p = { ...def.center };
	p[lie.u] += u - def.half[lie.u];
	p[lie.v] += v - def.half[lie.v];
	p[lie.n] += out * (def.half[lie.n] - deep);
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

describe("a window set back in its wall", () => {
	it("is cut 12 to 15 cm into every building with windows in its walls, and not into a glass front", () => {
		expect(SET_BACK).toBeGreaterThanOrEqual(0.12);
		expect(SET_BACK).toBeLessThanOrEqual(0.15);
		const which = structures.filter((s) => setsBack(s) && s.chunks.some((c) => c.kind === "window")).map((s) => s.name);
		for (const name of [
			"Corner shop",
			"Apartments",
			"Warehouse",
			"Kiosk",
			"Bank",
			"Diner",
			"Petrol station",
			"Bookshop",
		])
			expect(which).toContain(name);
		for (const { def, structure } of windows)
			expect(openingOf(def, structure) !== null).toBe(structure.palette !== "glass" && !def.pane);
	});

	it("is cut into the block and never out of it, where its frame's painted", () => {
		const shape = triangles(windowBlock());
		expect(shape.length).toBeLessThanOrEqual(28);
		for (const t of shape) for (const p of t) for (const c of p) expect(Math.abs(c)).toBeLessThan(0.5011);
		const P = BRICK.pane;
		const back = 0.5 - SET_BACK / WALL_THICK;
		for (let i = 0; i <= 12; i++) {
			for (let j = 0; j <= 12; j++) {
				const [x, y] = [(i / 12 - 0.5) * 0.97, (j / 12 - 0.5) * 0.97];
				// (The lower of the window's two blocks: up its height, half the window's.)
				const [u, v] = [x + 0.5, (y + 0.5) / 2];
				const open = u > P.x0 && u < P.x1 && v > P.y0 && v < P.y1;
				expect(inside(shape, x, y, 0.49)).toBe(!open);
				expect(inside(shape, x, y, back + 0.01)).toBe(!open);
				expect(inside(shape, x, y, back - 0.01)).toBe(true);
				expect(inside(shape, x, y, -0.49)).toBe(true);
			}
		}
	});

	it("looks out of its wall, and is one opening over its two blocks", () => {
		const shape = windowBlock().getAttribute("position");
		for (const { def, structure } of recessed) {
			const lie = lieOf(def.half);
			const out = outOf(def, structure);
			const q = windowTurn(lie.n as "x" | "z", out, !def.sill);
			const size = new THREE.Vector3(2 * def.half[lie.u], 2 * def.half.y, 2 * def.half[lie.n]);
			const o = openingOf(def, structure);
			if (!o) throw new Error("no opening");
			// The back of it, as it's drawn: a set depth behind the wall's face, and just where its boxes are cut round.
			const [us, vs]: [number[], number[]] = [[], []];
			const p = new THREE.Vector3();
			for (let i = 0; i < shape.count; i++) {
				if (Math.abs(shape.getZ(i) - (0.5 - SET_BACK / WALL_THICK)) > 1e-6) continue;
				p.fromBufferAttribute(shape, i).multiply(size).applyQuaternion(q);
				expect(out * p[lie.n]).toBeCloseTo(def.half[lie.n] - SET_BACK, 5);
				us.push(p[lie.u] + def.half[lie.u]);
				vs.push(p[lie.v] + def.half[lie.v]);
			}
			expect(Math.min(...us)).toBeCloseTo(o.u0, 5);
			expect(Math.max(...us)).toBeCloseTo(o.u1, 5);
			expect(Math.min(...vs)).toBeCloseTo(o.v0, 2);
			expect(Math.max(...vs)).toBeCloseTo(o.v1, 2);
			// (It goes on over the join: the lower's to the top of its block, the upper's from the foot of it.)
			if (def.sill) expect(o.v1).toBe(2 * def.half.y);
			else expect(o.v0).toBe(0);
		}
	});

	it("keeps its opening, and all of what's behind it, with a gap beside it", () => {
		for (const { def, structure, k } of recessed) {
			const o = openingOf(def, structure);
			if (!o) continue;
			for (const open of [SIDE.back, SIDE.on | SIDE.above, SIDE.back | SIDE.on | SIDE.below | SIDE.above]) {
				const pieces = ragged(def, structure, open, outOf(def, structure), k);
				for (let i = 1; i < 8; i++) {
					for (let j = 1; j < 8; j++) {
						const [u, v] = [o.u0 + ((o.u1 - o.u0) * i) / 8, o.v0 + ((o.v1 - o.v0) * j) / 8];
						for (const deep of [0.01, SET_BACK - 0.01])
							expect(there(pieces, def, outOf(def, structure), u, v, deep)).toBe(false);
						for (const deep of [SET_BACK + 0.01, 0.49])
							expect(there(pieces, def, outOf(def, structure), u, v, deep)).toBe(true);
					}
				}
			}
		}
	});

	it("keeps it in brickwork, however many bricks have come out", () => {
		const brick = structures.filter((s) => s.palette === "brick");
		const first: number[] = [];
		const defs: ChunkDef[] = [];
		for (const s of brick) {
			first.push(defs.length);
			defs.push(...s.chunks);
		}
		const m = new Masonry(brick, first, (i) => defs[i] as ChunkDef);
		let [boxes, blocks] = [0, 0];
		for (const [s, structure] of brick.entries()) {
			for (const [k, def] of structure.chunks.entries()) {
				if (def.kind !== "window" || k % 3) continue;
				const i = (first[s] as number) + k;
				const lie = lieOf(def.half);
				// (Bricks out of one side of it; and far enough in, the window with them.)
				const side = { ...def.center, [lie.u]: def.center[lie.u] + def.half[lie.u] };
				m.take(i, side, k % 2 ? 0.1 : 0.35, new Map());
				const parts = m.partsOf(i);
				if (!parts) continue;
				const out = outOf(def, structure);
				const pieces = setBack(parts, def, structure, out);
				const o = openingOf(def, structure);
				if (!o) throw new Error("no opening");
				blocks++;
				boxes += pieces.length;
				for (let a = 0; a < 16; a++) {
					for (let b = 0; b < 24; b++) {
						const [u, v] = [((a + 0.5) / 16) * 2 * def.half[lie.u], ((b + 0.5) / 24) * 2 * def.half[lie.v]];
						const cut = u > o.u0 && u < o.u1 && v > o.v0 && v < o.v1;
						const left = there(parts, def, out, u, v, 0.25);
						expect(there(pieces, def, out, u, v, 0.05)).toBe(left && !cut);
						expect(there(pieces, def, out, u, v, 0.3)).toBe(left);
					}
				}
			}
		}
		expect(blocks).toBeGreaterThan(20);
		// (There's a spare instance for each, however many windows are hit.)
		expect(boxes / blocks).toBeLessThan(SPARES_LAID.window);
	});
});
