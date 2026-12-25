import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { PROP_SPECS } from "../src/content/props";
import { type CarBody, type CarShapes, carShapes, FINISH, LAMP_SET } from "../src/render/carShapes";

const KINDS: readonly CarBody[] = ["sedan", "hatch", "estate", "taxi", "police", "van"];
/** Those with something lit on their roof. */
const TOPPED: readonly CarBody[] = ["taxi", "police"];
const halfOf = (kind: CarBody) => (kind === "van" ? PROP_SPECS.van.half : PROP_SPECS.car.half);

function points(g: THREE.BufferGeometry): THREE.Vector3[] {
	const p = g.getAttribute("position") as THREE.BufferAttribute;
	return Array.from({ length: p.count }, (_, i) => new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)));
}

/** The triangles of a geometry drawn in a group of it (by its material's index). */
function trianglesIn(g: THREE.BufferGeometry, material: number): number {
	return g.groups.filter((x) => x.materialIndex === material).reduce((n, x) => n + x.count / 3, 0);
}

/** What a line straight at a car meets: how far into its box, what it is, how it's finished, and if it's square on. */
interface Met {
	deep: number;
	what: string;
	finish: readonly number[];
	square: boolean;
}
/** The colour of a thing, whatever its shading: a car's paint, a plate, a lens and glass are each one. */
function whatIs(material: number, lens: number, colour: THREE.Color, finish: readonly number[]): string {
	if (material === lens) return "lens";
	if (material > 0) return "glass";
	if (finish[0] === 1) return "paint";
	return finish[2] === FINISH.plate[2] ? "plate" : colour.getHexString();
}

/**
 * What lines straight at a car from one side meet, nearest first (a line every centimetre one way and half a
 * centimetre the other, or further apart than that by `apart`): at it along `axis` (0 across it, 1 up, 2 along it),
 * from its far end (1) or its near one (-1). Not its wheels.
 */
function linesAt(s: CarShapes, half: THREE.Vector3Like, axis: 0 | 1 | 2, side: 1 | -1, apart = 1) {
	const lines = new Map<string, { a: number; b: number; met: Met[] }>();
	const [u, v] = [(axis + 1) % 3, (axis + 2) % 3] as [0 | 1 | 2, 0 | 1 | 2];
	const [du, dv] = [0.01 * apart, 0.005 * apart];
	const depth = [half.x, half.y, half.z][axis] as number;
	const [A, B, C, colour] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Color()];
	for (const [g, lens] of [
		[s.lower, 1],
		[s.cabin, 2],
	] as const) {
		const at = g.getAttribute("position") as THREE.BufferAttribute;
		const col = g.getAttribute("color") as THREE.BufferAttribute;
		const fin = g.getAttribute("finish") as THREE.BufferAttribute;
		const index = g.index as THREE.BufferAttribute;
		for (const group of g.groups)
			for (let t = group.start; t < group.start + group.count; t += 3) {
				const [i, j, k] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
				A.fromBufferAttribute(at, i);
				B.fromBufferAttribute(at, j);
				C.fromBufferAttribute(at, k);
				const [au, av] = [A.getComponent(u), A.getComponent(v)];
				const [bu, bv] = [B.getComponent(u), B.getComponent(v)];
				const [cu, cv] = [C.getComponent(u), C.getComponent(v)];
				const area = (bu - au) * (cv - av) - (cu - au) * (bv - av);
				if (Math.abs(area) < 1e-9) continue;
				const finish = [fin.getX(i), fin.getY(i), fin.getZ(i), fin.getW(i)];
				const square = B.clone().sub(A).cross(C.clone().sub(A)).normalize().getComponent(axis) ** 2 > 0.98;
				const what = whatIs(group.materialIndex ?? 0, lens, colour.fromBufferAttribute(col, i), finish);
				// (Off the round numbers things are set at, so that no line runs along an edge.)
				for (let m = Math.ceil(Math.min(au, bu, cu) / du - 0.137); (m + 0.137) * du < Math.max(au, bu, cu); m++)
					for (let n = Math.ceil(Math.min(av, bv, cv) / dv - 0.291); (n + 0.291) * dv < Math.max(av, bv, cv); n++) {
						const [p, q] = [(m + 0.137) * du, (n + 0.291) * dv];
						const wb = ((p - au) * (cv - av) - (cu - au) * (q - av)) / area;
						const wc = ((bu - au) * (q - av) - (p - au) * (bv - av)) / area;
						if (wb <= 0 || wc <= 0 || wb + wc >= 1) continue;
						const w = A.getComponent(axis) * (1 - wb - wc) + B.getComponent(axis) * wb + C.getComponent(axis) * wc;
						const key = `${m},${n}`;
						const line = lines.get(key) ?? { a: p, b: q, met: [] };
						line.met.push({ deep: depth - side * w, what, finish, square });
						lines.set(key, line);
					}
			}
	}
	for (const l of lines.values()) l.met.sort((x, y) => x.deep - y.deep);
	return lines;
}

describe("car shapes", () => {
	for (const kind of KINDS) {
		const half = halfOf(kind);
		const s = carShapes(kind, half);
		const all = [s.lower, s.cabin, s.wheels];

		it(`a ${kind} stays inside the box the simulation gives it`, () => {
			for (const g of all)
				for (const p of points(g)) {
					expect(Math.abs(p.x)).toBeLessThanOrEqual(half.x + 1e-6);
					expect(Math.abs(p.y)).toBeLessThanOrEqual(half.y + 1e-6);
					expect(Math.abs(p.z)).toBeLessThanOrEqual(half.z + 1e-6);
				}
		});

		it(`a ${kind}'s skin faces out: the roof up, the doors out to the side`, () => {
			const cabin = points(s.cabin);
			const nc = s.cabin.getAttribute("normal") as THREE.BufferAttribute;
			// The highest point on the middle of the roof (not the taxi's sign, nor the estate's rails: they're near it).
			let top = -1;
			for (const [i, p] of cabin.entries())
				if (Math.abs(p.x) < 0.02 && (top < 0 || p.y > (cabin[top] as THREE.Vector3).y)) top = i;
			if (kind !== "taxi") expect(nc.getY(top)).toBeGreaterThan(0.8);
			// The furthest point out along the side, halfway up the body, by the doors.
			const lower = points(s.lower);
			const nl = s.lower.getAttribute("normal") as THREE.BufferAttribute;
			let side = 0;
			for (const [i, p] of lower.entries())
				if (Math.abs(p.z) < 0.3 && p.y < s.belt - 0.1 && p.x > (lower[side] as THREE.Vector3).x) side = i;
			expect(nl.getX(side)).toBeGreaterThan(0.7);
		});

		it(`a ${kind} isn't empty: there are seats in it, and an engine under its bonnet`, () => {
			const ground = -half.y;
			// Seats: points of the cabin's mesh well inside it, below the belt line (the shell has none there).
			const seats = points(s.cabin).filter((p) => Math.abs(p.x) < half.x * 0.6 && p.y < s.belt - 0.15);
			expect(seats.length).toBeGreaterThan(30);
			// An engine: points of the body's mesh well inside it, in front of the cabin.
			const engine = points(s.lower).filter(
				(p) => Math.abs(p.x) < 0.3 && p.z > half.z * 0.45 && p.y > ground + 0.4 && p.y < s.belt - 0.1,
			);
			expect(engine.length).toBeGreaterThan(8);
		});

		it(`a ${kind}'s front and back are in layers: whatever's over something else stands clear of it`, () => {
			for (const end of [1, -1] as const) {
				const lines = [...linesAt(s, half, 2, end).values()];
				expect(lines.length).toBeGreaterThan(5000);
				const seen = new Set<string>();
				const close: string[] = [];
				for (const { a, b, met } of lines) {
					const [first, next] = met as [Met, Met | undefined];
					seen.add(first.what);
					// (Nearer than that, two colours show through each other: number plates were a jagged black wedge.)
					if (next && next.what !== first.what && first.square && next.square && next.deep - first.deep < 0.0035)
						close.push(`${first.what} over ${next.what} at ${a.toFixed(2)}, ${b.toFixed(2)}`);
				}
				expect(close).toEqual([]);
				for (const what of ["paint", "plate", "lens"]) expect(seen).toContain(what);
			}
		});

		it(`a ${kind}'s lamps are set into its corners, in a dark bowl`, () => {
			const skin = 0.012 * (half.z / (kind === "van" ? 2.5 : 2.15));
			for (const end of [1, -1] as const) {
				const lines = [...linesAt(s, half, 2, end).values()];
				const lens = lines.flatMap(({ a, met }) =>
					met[0]?.what === "lens" ? [{ x: a, deep: met[0].deep - skin }] : [],
				);
				// (On both sides of it, the shallowest of each as deep as they're set, and none of it nearer the skin.)
				for (const sx of [1, -1]) {
					const of = lens.filter((l) => l.x * sx > 0).map((l) => l.deep);
					expect(of.length).toBeGreaterThan(80);
					expect(Math.min(...of)).toBeGreaterThan(LAMP_SET.deep * 0.8);
					expect(Math.min(...of)).toBeLessThan(LAMP_SET.deep * 1.2);
				}
			}
			// And they're round the corner: seen from the side, too, with the bowl round them.
			for (const side of [1, -1] as const) {
				const seen = [...linesAt(s, half, 0, side).values()].map(({ met }) => (met[0] as Met).what);
				expect(seen.filter((what) => what === "lens").length).toBeGreaterThan(60);
				expect(seen.filter((what) => what === "0a0a0b").length).toBeGreaterThan(20);
			}
		});

		it(`nothing from inside a ${kind} comes through its skin`, () => {
			const through: string[] = [];
			for (const axis of [0, 1, 2] as const)
				for (const side of [1, -1] as const)
					for (const { a, b, met } of linesAt(s, half, axis, side, 2).values()) {
						// (What's in it is cloth, vinyl or ply: neither outside nor metal, as an engine seen from below is.)
						const k = met.findIndex((m) => m.finish[0] === 0 && m.finish[3] === 0 && m.finish[2] === 0);
						if (k < 0) continue;
						// (And it isn't right up against its sides, or it would as they buckled.)
						const clear = k === 0 ? -1 : (met[k] as Met).deep - (met[k - 1] as Met).deep;
						if (clear < (axis === 0 ? 0.012 : 0))
							through.push(`${(met[k] as Met).what} along ${axis} from ${side} at ${a.toFixed(2)}, ${b.toFixed(2)}`);
					}
			expect(through).toEqual([]);
		});

		it(`a ${kind} has something underneath: axles, and an exhaust all the way along, clear of the road`, () => {
			const at = points(s.lower);
			const fin = s.lower.getAttribute("finish") as THREE.BufferAttribute;
			const col = s.lower.getAttribute("color") as THREE.BufferAttribute;
			const things = new Map<string, THREE.Vector3[]>();
			for (const [i, p] of at.entries()) {
				if (Math.abs(fin.getW(i) - FINISH.under[3]) > 1e-6) continue;
				expect(p.y + half.y).toBeGreaterThan(0.1);
				expect(Math.abs(p.x)).toBeLessThan(half.x * 0.85);
				const what = new THREE.Color().fromBufferAttribute(col, i).getHexString();
				things.set(what, [...(things.get(what) ?? []), p]);
			}
			expect(things.size).toBeGreaterThanOrEqual(5);
			// (The exhaust: from under the engine to the tail.)
			const long = [...things.values()].filter((of) => {
				const z = of.map((p) => p.z);
				return Math.max(...z) > 1.1 && Math.min(...z) < -half.z + 0.35;
			});
			expect(long.length).toBeGreaterThanOrEqual(1);
			// And it's seen: looked at from below, not all one sheet.
			const seen = new Map<string, number>();
			for (const { met } of linesAt(s, half, 1, -1, 2).values()) {
				const what = (met[0] as Met).what;
				seen.set(what, (seen.get(what) ?? 0) + 1);
			}
			for (const what of things.keys()) expect(seen.get(what) ?? 0, what).toBeGreaterThan(30);
		});

		it(`a ${kind}'s plates can be read from in front and behind`, () => {
			const at = points(s.lower);
			const fin = s.lower.getAttribute("finish") as THREE.BufferAttribute;
			const col = s.lower.getAttribute("color") as THREE.BufferAttribute;
			for (const end of [1, -1]) {
				const plate = at.flatMap((p, i) =>
					fin.getZ(i) === FINISH.plate[2] && p.z * end > 0
						? [{ p, across: col.getX(i), up: col.getY(i), back: col.getZ(i) }]
						: [],
				);
				expect(plate.length).toBeGreaterThan(4);
				const [low, high] = [Math.min(...plate.map((v) => v.p.y)), Math.max(...plate.map((v) => v.p.y))];
				const wide = Math.max(...plate.map((v) => Math.abs(v.p.x)));
				for (const { p, across, up, back } of plate) {
					// (Someone in front of it has the car's right on their left; someone behind it, the other way round.)
					expect(across).toBeCloseTo(0.5 + (end * p.x) / (2 * wide), 5);
					expect(up).toBeCloseTo((p.y - low) / (high - low), 5);
					expect(back).toBe(end > 0 ? 0 : 1);
				}
			}
		});

		it(`a ${kind} is a few draws, every one of them in the car's materials, on a budget`, () => {
			// The body: paint and lights; the cabin: paint, glass (and what's lit on its roof); the wheels: tyres and paint.
			expect(s.lower.groups.map((g) => g.materialIndex)).toEqual([0, 1]);
			expect(s.cabin.groups.map((g) => g.materialIndex)).toEqual(TOPPED.includes(kind) ? [0, 1, 2] : [0, 1]);
			expect(s.wheels.groups.map((g) => g.materialIndex)).toEqual([0, 1]);
			expect(trianglesIn(s.cabin, 1)).toBeGreaterThan(40);
			// Every point says what it's made of (one shader for all of it: see `CarModel`).
			for (const g of all) {
				expect(g.getAttribute("color")).toBeDefined();
				expect(g.getAttribute("finish")?.itemSize).toBe(4);
				expect(g.index).not.toBeNull();
			}
			// The browser tests draw every car on a software renderer: keep them in bounds.
			const tris = all.reduce((n, g) => n + (g.index as THREE.BufferAttribute).count / 3, 0);
			const verts = all.reduce((n, g) => n + g.getAttribute("position").count, 0);
			expect(tris).toBeLessThan(5400);
			expect(verts).toBeLessThan(5000);
		});
	}

	it("has two lamps on the roof of one of the police's, one each side, and on nobody else's", () => {
		for (const kind of KINDS) {
			const { lower, cabin } = carShapes(kind, halfOf(kind));
			const of = (g: THREE.BufferGeometry) => {
				const finish = g.getAttribute("finish") as THREE.BufferAttribute;
				return points(g).filter((_, i) => finish.getZ(i) === FINISH.beacon[2]);
			};
			expect(of(lower)).toHaveLength(0);
			const lamps = of(cabin);
			if (kind !== "police") expect(lamps).toHaveLength(0);
			else
				for (const side of [1, -1]) {
					const one = lamps.filter((p) => p.x * side > 0);
					expect(one.length).toBeGreaterThan(20);
					expect(Math.min(...one.map((p) => Math.abs(p.x)))).toBeGreaterThan(0.05);
					expect(Math.min(...one.map((p) => p.y)) + halfOf(kind).y).toBeGreaterThan(1.3);
				}
		}
	});

	it("puts each wheel's points with its own wheel", () => {
		const s = carShapes("sedan", PROP_SPECS.car.half);
		const p = points(s.wheels);
		expect(s.wheelOf.length).toBe(p.length);
		for (const [i, q] of p.entries()) {
			const c = s.wheelAt[s.wheelOf[i] as number] as THREE.Vector3;
			expect(q.distanceTo(c)).toBeLessThan(s.tyre + 0.05);
		}
	});
});
