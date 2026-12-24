import * as THREE from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import { CrowdFeet, newStance, SOLE } from "../src/anim/crowdFeet";
import { groundOf } from "../src/anim/groundOf";
import { KERB, KERB_STONE, type KerbStretch, kerbShape, kerbStretches, Levels } from "../src/anim/kerbs";
import { FOOT } from "../src/anim/limbs";
import { type GroundRect, PAVING, Paving, pavements } from "../src/anim/paving";
import { PavingDamage, STAGE } from "../src/anim/pavingDamage";
import { newLie, Terrain } from "../src/anim/terrain";
import type { Mark } from "../src/anim/traces";
import { cityArena, footprints } from "../src/content/city";
import { CROWD } from "../src/content/crowd";
import { bodyScale, heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { Debris } from "../src/render/debris";
import { GroundMarks } from "../src/render/groundMarks";
import { KerbView } from "../src/render/kerbView";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import type { PropBox } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import { DrawnPair } from "./support/drawn";
import { between, Prints, soles } from "./support/feet";

/** The kerb between the roads and what's beside them, and everything that goes over it or lies across it. */

const DOWN = KERB.down;
const DEG = Math.PI / 180;
const DT = 1 / 60;
const city = cityArena();
const paving = new Paving(city);
const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Ground with a road down one side of it: pavement as far as x = 0, and road from there on. */
const halfRoad = () => new Terrain(20, [], undefined, [], new Levels(20, [{ x0: -20, z0: -20, x1: 0, z1: 20 }]));

describe("how low the ground lies", () => {
	it("is one or the other, everywhere: the pavements and the plaza where the simulation has its floor, the roads a kerb under", () => {
		const ground = groundOf(city);
		const p = PAVING.plazaHalf;
		const up = [...pavements(city), { x0: -p, z0: -p, x1: p, z1: p }];
		const on = (r: GroundRect, x: number, z: number) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1;
		const wrong: string[] = [];
		let [roads, raised] = [0, 0];
		for (let x = -29.4; x < 29.5; x += 0.37) {
			for (let z = -29.4; z < 29.5; z += 0.37) {
				const high = up.some((r) => on(r, x, z));
				const y = ground.heightAt(x, z);
				if (y !== (high ? 0 : -DOWN)) wrong.push(`${y} at ${x}, ${z}`);
				// (And it goes with what the street is laid with there.)
				const { kind } = paving.stoneAt(x, z);
				if (kind === "sett" ? high : kind !== "cover" && !high) wrong.push(`${kind} at ${x}, ${z}`);
				if (high) raised++;
				else roads++;
			}
		}
		expect(wrong).toEqual([]);
		expect(Math.min(roads, raised)).toBeGreaterThan(5000);
	});

	it("takes somebody over an edge smoothly, and something hard all at once", () => {
		const levels = halfRoad().levels as Levels;
		expect(levels.glide(-KERB.glide - 0.01, 0)).toBeCloseTo(0, 9);
		expect(levels.glide(KERB.glide + 0.01, 0)).toBeCloseTo(-DOWN, 9);
		expect(levels.glide(0, 0)).toBeCloseTo(-DOWN / 2, 6);
		let last = 0;
		for (let x = -1; x <= 1; x += 0.02) {
			const y = levels.glide(x, 0);
			expect(y).toBeLessThanOrEqual(last + 1e-9);
			// (No steeper than a ramp anybody walks up without a thought.)
			expect(last - y).toBeLessThan(0.02 * 0.11);
			last = y;
		}
		expect(levels.lead(-0.01, 0)).toBeCloseTo(0, 9);
		expect(levels.lead(KERB.lead + 0.001, 0)).toBeCloseTo(-DOWN, 6);
		// (Well up in the air, it's over no edge of anything: as anybody goes.)
		expect(levels.hard(0.1, 0, KERB.clear)).toBeCloseTo(levels.glide(0.1, 0), 6);
	});
});

describe("the kerb stones", () => {
	const levels = groundOf(city).levels as Levels;
	const stretches = kerbStretches(levels, paving);

	it("are all along the edge of what's up, each on a stone of the street's own, and once over", () => {
		// The edge, square by square: a side of one that's up with one that isn't beyond it.
		let edge = 0;
		for (let j = 0; j < levels.n; j++)
			for (let i = 0; i < levels.n; i++)
				for (const [a, b] of [
					[1, 0],
					[-1, 0],
					[0, 1],
					[0, -1],
				] as const)
					if (levels.isHigh(i, j) && !levels.isHigh(i + a, j + b)) edge += levels.cell;
		expect(stretches.reduce((sum, s) => sum + s.to - s.from, 0)).toBeCloseTo(edge, 6);
		for (const s of stretches) {
			// (What's let into the plaza goes right up to its edge here and there: a grate, or a bed of blisters.)
			expect(["kerb", "cover"], `at ${s.x}, ${s.z}`).toContain(s.stone.kind);
			expect(levels.highAt(s.x, s.z)).toBe(true);
		}
	});

	it("are shapes that face out, up, and never out over the road", () => {
		for (const stones of [true, false]) {
			const lines = kerbStretches(levels, paving, stones);
			const { position, normal, index, first, count } = kerbShape(levels, lines, stones);
			const at = (k: number) => new THREE.Vector3().fromArray(position, k * 3);
			const n = (k: number) => new THREE.Vector3().fromArray(normal, k * 3);
			for (let t = 0; t < index.length; t += 3) {
				const [a, b, c] = [index[t], index[t + 1], index[t + 2]] as [number, number, number];
				const out = at(b)
					.sub(at(a))
					.cross(at(c).sub(at(a)));
				if (out.length() < 1e-9) continue;
				out.normalize();
				for (const k of [a, b, c]) expect(out.dot(n(k)), `corner ${k}`).toBeGreaterThan(0.5);
			}
			for (const [i, s] of lines.entries()) {
				const start = first[i] as number;
				let low = 0;
				for (let k = start; k < start + (count[i] as number); k++) {
					const p = at(k);
					const inward = (s.edge - (s.alongX ? p.z : p.x)) * s.out;
					expect(inward).toBeGreaterThan(0);
					expect(inward).toBeLessThanOrEqual(PAVING.kerb.width);
					expect(p.y).toBeLessThanOrEqual(1e-9);
					low = Math.min(low, p.y);
				}
				// (Well into the road, however that's dug.)
				expect(low).toBeCloseTo(-KERB_STONE.deep, 6);
			}
		}
	});

	it("come out of their beds with the ground, and leave a bank down to the road; and are back for the next fight", () => {
		const terrain = groundOf(city);
		const own = terrain.levels as Levels;
		const damage = new PavingDamage(paving, terrain, undefined, footprints(city.structures));
		const view = new KerbView(terrain, own, paving, new THREE.MeshBasicMaterial(), true, true);
		const mesh = view.group.children[0] as THREE.Mesh;
		const drawn = () => (mesh.geometry.getAttribute("position").array as Float32Array).slice();
		const whole = drawn();
		// (A long straight edge of the plaza, away from its corners and what's let in: its south side.)
		const at = { x: 4.5, z: PAVING.plazaHalf - 0.1 };
		expect(paving.stoneAt(at.x, at.z).kind).toBe("kerb");
		expect(own.bankAt(at.x, at.z)).toBe(false);
		terrain.crater(at.x, at.z, 1.3, 0.45);
		damage.hit(at.x, at.z, 1.3, 1);
		view.take([0, terrain.n, 0, terrain.n], null, null);
		const gone = [...damage.stones.values()].filter((s) => s.stone.kind === "kerb" && s.stage >= STAGE.lifted);
		expect(gone.length).toBeGreaterThan(0);
		for (const { stone } of gone) expect(own.bankAt(stone.cx, stone.cz), `${stone.cx}, ${stone.cz}`).toBe(true);
		// What's there now goes down to the road without a step.
		let last = terrain.heightAt(at.x, PAVING.plazaHalf - 0.25);
		for (let z = PAVING.plazaHalf - 0.25; z < PAVING.plazaHalf + 0.02; z += 0.01) {
			const y = terrain.heightAt(at.x, z);
			expect(Math.abs(y - last), `at ${z}`).toBeLessThan(0.02);
			last = y;
		}
		// And nothing's drawn of the stones that were there: each of theirs is all in one place.
		const now = drawn();
		const lines = kerbStretches(own, paving);
		const { first, count } = kerbShape(own, lines);
		let folded = 0;
		for (const [i, s] of lines.entries()) {
			const from = (first[i] as number) * 3;
			const points = Array.from({ length: count[i] as number }, (_, k) => [
				...now.subarray(from + k * 3, from + k * 3 + 3),
			]);
			const flat = points.every((p) => p.every((v, c) => v === (points[0] as number[])[c]));
			expect(flat, `at ${s.x}, ${s.z}`).toBe(own.bankAt(s.x, s.z));
			if (flat) folded++;
		}
		expect(folded).toBeGreaterThan(0);

		terrain.reset();
		view.take([0, terrain.n, 0, terrain.n], null, null);
		expect(own.bankAt(at.x, at.z)).toBe(false);
		expect(drawn()).toEqual(whole);
	});
});

describe("the triangles the kerb stones are drawn in", () => {
	const triangles = (mesh: THREE.Mesh) => {
		const { array } = mesh.geometry.index as THREE.BufferAttribute;
		const { start, count } = mesh.geometry.drawRange;
		expect(start).toBe(0);
		return Array.from({ length: count / 3 }, (_, t) => [...array.slice(t * 3, t * 3 + 3)] as [number, number, number]);
	};
	const made = (stones: boolean) => {
		const terrain = groundOf(city);
		const levels = terrain.levels as Levels;
		const view = new KerbView(terrain, levels, paving, new THREE.MeshBasicMaterial(), stones, stones);
		const [mesh, faces] = view.group.children as [THREE.Mesh, THREE.Mesh];
		const lines = kerbStretches(levels, paving, stones);
		const shape = kerbShape(levels, lines, stones);
		/** The stretch each of its points is of, and all of its own triangles: its sides', and each end's. */
		const whose = lines.flatMap((_, n) => Array.from({ length: shape.count[n] as number }, () => n));
		const own = (n: number, end?: 0 | 1) => {
			const [from, done] = [shape.from[n] as number, shape.from[n + 1] as number];
			const at = end === undefined ? from : end === 0 ? from + shape.sides : done - shape.end;
			const many = (end === undefined ? shape.sides : shape.end) / 3;
			return Array.from({ length: many }, (_, t) => [...shape.index.slice(at + t * 3, at + t * 3 + 3)]);
		};
		return { terrain, levels, view, mesh, faces, lines, shape, whose, own };
	};
	type Made = ReturnType<typeof made>;

	/** Every stretch is covered by what's drawn, all round it and from end to end, and by no more than one triangle anywhere. */
	const expectOnce = ({ mesh, faces, lines, shape, whose, own }: Made) => {
		// Laid flat: how far along its line a point is, and which of the corners round its section.
		const pos = shape.position;
		type Spot = [along: number, round: number];
		const flat = (p: number, s: KerbStretch, first: number): Spot => [
			pos[p * 3 + (s.alongX ? 0 : 2)] as number,
			(p - first) >> 1,
		];
		const on = new Map<string, Spot[][]>();
		const strip = (s: KerbStretch, round: number) => {
			const key = `${s.alongX} ${s.out} ${s.edge} ${round}`;
			if (!on.has(key)) on.set(key, []);
			return on.get(key) as Spot[][];
		};
		const most = Math.max(...own(0).flat()) + 1;
		for (const t of triangles(mesh)) {
			if (t.some((p) => p - (shape.first[whose[p] as number] as number) >= most)) continue;
			const at = t.map((p) =>
				flat(p, lines[whose[p] as number] as KerbStretch, shape.first[whose[p] as number] as number),
			);
			strip(lines[whose[t[0]] as number] as KerbStretch, Math.min(...at.map((c) => c[1]))).push(at);
		}
		for (const t of triangles(faces)) {
			// (Four points to each of them: the two ends of its foot, and of its top.)
			const at = t.map((p): Spot => {
				const s = lines[p >> 2] as KerbStretch;
				return [p & 1 ? s.to : s.from, (p & 3) >> 1];
			});
			strip(lines[t[0] >> 2] as KerbStretch, -1).push(at);
		}
		const across = (a: Spot, b: Spot, [x, y]: Spot) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
		const holds = ([a, b, c]: Spot[], p: Spot) => {
			const ways = [across(a as Spot, b as Spot, p), across(b as Spot, c as Spot, p), across(c as Spot, a as Spot, p)];
			return ways.every((v) => v > 0) || ways.every((v) => v < 0);
		};
		const wrong: string[] = [];
		for (const [n, s] of lines.entries()) {
			const first = shape.first[n] as number;
			const rounds = [...new Set(own(n).map((t) => Math.min(...t.map((p) => (p - first) >> 1))))];
			for (const round of [...rounds, -1]) {
				// (Halfway from one corner of the section to the next, at one end of it and at the other.)
				const end = (e: 0 | 1) => {
					if (round < 0) return e ? s.to : s.from;
					const corner = first + round * 2 + e;
					return (flat(corner, s, first)[0] + flat(corner + 2, s, first)[0]) / 2;
				};
				const [a, b] = [end(0), end(1)];
				if (b - a < 1e-6) continue;
				for (const f of [0.03, 0.51, 0.97]) {
					const p: Spot = [a + (b - a) * f, Math.max(0, round) + 0.5];
					const many = strip(s, round).filter((t) => holds(t, p)).length;
					if (many !== 1)
						wrong.push(`${many} at ${p[0].toFixed(2)} on the ${s.alongX ? "x" : "z"} edge ${s.edge}, ${round}`);
				}
			}
		}
		expect(wrong).toEqual([]);
	};
	const spelt = (t: readonly number[][]) => t.map((c) => c.join(" "));

	it("are a few: they're one straight run from each corner to the next, all of it, as long as nothing has touched them", () => {
		for (const stones of [true, false]) {
			const m = made(stones);
			const corners = m.lines.filter((s) => s.cut0 !== 0).length;
			expect(corners).toBeLessThan(m.lines.length / 10);
			expect(triangles(m.mesh).length).toBe((corners * m.shape.sides) / 3);
			expect(triangles(m.faces).length).toBe(corners * 2);
			expectOnce(m);
		}
	});

	it("are each stone's own where it's been dug, burnt or stained, both its ends with them; till it's put back", () => {
		for (const stones of [true, false]) {
			const m = made(stones);
			const { terrain, view, lines, shape, own } = m;
			const row = terrain.n + 1;
			const asLaid = spelt(triangles(m.mesh));
			const all = [0, terrain.n, 0, terrain.n] as const;
			// Dug at the plaza's south side; and at an end of a stone, burnt at its north side and with something spilt at its
			// east (where that shows).
			const p = PAVING.plazaHalf;
			const endOn = (alongX: boolean, edge: number) => {
				const n = lines.findIndex((s) => s.alongX === alongX && s.edge === edge && s.from > 2 && s.cut0 === 0);
				return shape.grid[shape.first[n] as number] as number;
			};
			const [burnt, spilt] = [endOn(true, -p), endOn(false, p)];
			terrain.crater(4.5, p - 0.1, 1.1, 0.3);
			view.take(all, null, null);
			const color = new Float32Array(row * row * 3).fill(1);
			color[burnt * 3 + 1] = 0.6;
			view.take(all, color, null);
			const stains = new Uint8Array(row * row * 4);
			stains[spilt * 4 + 2] = 9;
			view.take(all, null, stains);

			const touched = lines.map((_, n) =>
				[...shape.grid.slice(shape.first[n], (shape.first[n] as number) + (shape.count[n] as number))].some(
					(g) => terrain.heights[g] !== 0 || g === burnt || (stones && g === spilt),
				),
			);
			const byItself = touched.filter(Boolean).length;
			expect(byItself).toBeGreaterThan(stones ? 6 : 10);
			expect(byItself).toBeLessThan(lines.length / 8);

			expectOnce(m);
			const drawn = new Set(spelt(triangles(m.mesh)));
			for (const [n, s] of lines.entries()) {
				if (touched[n]) for (const t of spelt(own(n))) expect(drawn, `${n}`).toContain(t);
				if (!stones) continue;
				// (An end's only seen where the stone against it isn't in its place.)
				for (const e of [0, 1] as const) {
					if ((e ? s.cut1 : s.cut0) !== 0) continue;
					const seen = touched[n] || touched[e ? n + 1 : n - 1];
					for (const t of spelt(own(n, e))) expect(drawn.has(t), `end ${e} of ${n}`).toBe(seen);
				}
			}

			terrain.reset();
			color.fill(1);
			stains.fill(0);
			view.take(all, color, stains);
			expect(spelt(triangles(m.mesh))).toEqual(asLaid);
			expectOnce(m);
		}
	});
});

describe("something lying across a kerb", () => {
	const ground = halfRoad();
	const lie = newLie();
	/**
	 * A box turned so far round, its middle so far out over the road: how high its underside is over the ground at each of
	 * so many points of it (each way, end to end; `long`: as far out along it as that), as it's laid there; and its lean (degrees).
	 */
	const laid = (x: number, half: THREE.Vector3, yaw: number, points: number, long = 1) => {
		const at = { x, y: half.y, z: 0.3 };
		ground.lay(at, half, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw * DEG), lie);
		const now = new THREE.Quaternion(lie.q.x, lie.q.y, lie.q.z, lie.q.w);
		expect(now.length()).toBeCloseTo(1, 6);
		const across = Array.from({ length: points }, (_, i) => (2 * i) / (points - 1) - 1);
		const over = across.flatMap((i) =>
			across.map((k) => {
				const p = new THREE.Vector3(i * half.x, -half.y, k * half.z * long).applyQuaternion(now);
				return at.y + lie.up + p.y - ground.heightAt(at.x + p.x, at.z + p.z);
			}),
		);
		const up = new THREE.Vector3(0, 1, 0);
		return { least: Math.min(...over), lean: up.clone().applyQuaternion(now).angleTo(up) / DEG };
	};

	it("lies flat with its middle on the pavement, and out over the road leans on the edge, with nothing of it in the ground", () => {
		for (const half of [new THREE.Vector3(0.9, 0.42, 0.28), new THREE.Vector3(0.38, 0.38, 0.38)]) {
			for (const yaw of [0, 25, 45, 90, 160]) {
				for (let x = -1.2; x <= 1.2; x += 0.05) {
					const { least, lean } = laid(x, half, yaw, 13);
					const what = `${half.x} m, turned ${yaw}, its middle at ${x.toFixed(2)}`;
					// (But for a finger's breadth, one way or the other, as the last of it leaves the edge.)
					expect(least, what).toBeGreaterThan(-0.009);
					expect(least, what).toBeLessThan(0.015);
					if (x < 0) expect(lean, what).toBeCloseTo(0, 5);
					expect(lean, what).toBeLessThan(12.5);
				}
			}
		}
		// (End on to the road and half a metre out, a barrier's down on that at its far end, up on the edge by the near one.)
		const { lean } = laid(0.45, new THREE.Vector3(0.9, 0.42, 0.28), 0, 13);
		expect(lean).toBeGreaterThan(3);
		expect(lean).toBeLessThan(4);
	});

	it("a car's on its wheels, whichever side of the edge its middle is", () => {
		const half = new THREE.Vector3(0.95, 0.72, 2.15);
		for (const yaw of [0, 40, 90, 200]) {
			for (let x = -2.4; x <= 2.4; x += 0.1) {
				const { least, lean } = laid(x, half, yaw, 2, KERB.wheels.at);
				const what = `turned ${yaw}, its middle at ${x.toFixed(1)}`;
				expect(least, what).toBeGreaterThan(-0.016);
				expect(least, what).toBeLessThan(0.006);
				expect(lean, what).toBeLessThan(3);
			}
		}
		for (const x of [-0.6, 0.6]) expect(laid(x, half, 90, 2, KERB.wheels.at).lean).toBeCloseTo(1.64, 1);
	});

	it("nothing the street starts with is in the ground, nor over it", async () => {
		const sim = await Sim.create({ arena: city, seed: 1 });
		sims.push(sim);
		const { props } = sim;
		if (!props) throw new Error("no props");
		const own = groundOf(city);
		for (let t = 0; t < 30; t++) sim.step([NEUTRAL, NEUTRAL]);
		const boxes: PropBox[] = [];
		const looked = props.solidBoxes(boxes);
		for (const box of boxes.slice(0, looked)) {
			own.lay(box.center, box.half, box.q, lie);
			const q = new THREE.Quaternion(lie.q.x, lie.q.y, lie.q.z, lie.q.w);
			const long = box.half.z > KERB.wheels.from ? KERB.wheels.at : 1;
			const over = [-1, 1].flatMap((i) =>
				[-1, 1].map((k) => {
					const p = new THREE.Vector3(i * box.half.x, -box.half.y, k * box.half.z * long).applyQuaternion(q);
					const [x, y, z] = [box.center.x + p.x, box.center.y + lie.up + p.y, box.center.z + p.z];
					return y - own.heightAt(x, z);
				}),
			);
			const what = `half ${box.half.x} by ${box.half.z} at ${box.center.x.toFixed(1)}, ${box.center.z.toFixed(1)}`;
			expect(Math.min(...over), what).toBeGreaterThan(-0.03);
			expect(Math.min(...over), what).toBeLessThan(0.03);
		}
		expect(looked).toBeGreaterThan(40);
	});
});

describe("going over one", () => {
	/** Player 1, out on the plain with a pavement 3 m wide across their way, the other one 9 m off along +z. */
	async function crossing(hero: number, way: number) {
		const def = heroes()[hero] ?? heroes()[0];
		const arena = plainArena();
		const sim = await Sim.create({ arena, fighters: [def, heroes()[hero === 0 ? 1 : 0] ?? def] });
		sims.push(sim);
		const alongZ = way % 180 === 0;
		const rect = alongZ ? { x0: -60, z0: -1.5, x1: 60, z1: 1.5 } : { x0: -1.5, z0: -60, x1: 1.5, z1: 60 };
		const ground = new Terrain(60, [], undefined, [], new Levels(60, [rect]));
		return { def, sim, ground, pair: new DrawnPair(sim, arena, ground) };
	}

	for (const [n, def] of heroes().entries()) {
		it(`${def.name}'s feet are on it whichever way they go, never in it, and their hips go over it smoothly`, async () => {
			for (const [pace, held, speed] of [
				[0.3, 0, 2],
				[1, 0, 8],
				[1, Button.Dodge, 12],
			] as const) {
				for (const way of [0, 90, 180, 270]) {
					const what = `${pace}${held ? ", sprinting" : ""}, ${way} degrees`;
					const { sim, ground, pair } = await crossing(n, way);
					const [me, them] = sim.fighters;
					const [s, c] = [Math.sin(way * DEG), Math.cos(way * DEG)];
					const back = Math.min(14, speed * 1.1 + 2.2);
					me.pos.x = me.prevPos.x = -back * s;
					me.pos.z = me.prevPos.z = -back * c;
					me.facing = me.prevFacing = 0;
					const k = bodyScale(def);
					const prints = new Prints();
					let [deep, sunk, shins, fastest, crossed] = [0, 0, 9, 0, 0];
					let hips: number | null = null;
					for (let t = 0; t < 420; t++) {
						them.pos.x = them.prevPos.x = me.pos.x;
						them.pos.z = them.prevPos.z = me.pos.z + 9;
						sim.step([t < 12 ? NEUTRAL : makeInput(s * pace, c * pace, held), NEUTRAL]);
						pair.pose();
						const along = me.pos.x * s + me.pos.z * c;
						if (along > 3) break;
						if (t < 12 || along < -3) continue;
						crossed++;
						deep = Math.max(deep, pair.deep[0]);
						const feet = soles(pair).map((p) => ({ ...p, y: p.y - ground.underBall(p.x, p.z, FOOT.round * k) }));
						sunk = Math.min(sunk, ...feet.map((p) => p.y));
						prints.look(feet as [(typeof feet)[0], (typeof feet)[0]]);
						shins = Math.min(shins, between(pair.joints[0], ["kneeL", "ankleL"], ["kneeR", "ankleR"]));
						const now = pair.bodies[0].pelvis.y;
						if (hips !== null) fastest = Math.max(fastest, Math.abs(now - hips) * 60);
						hips = now;
					}
					expect(crossed, what).toBeGreaterThan(20);
					// Nothing of them's in the ground, a foot least of all.
					expect(deep, what).toBeLessThan(0.005);
					expect(sunk, what).toBeGreaterThan(-0.002);
					// What's on the ground stays there, near enough: a foot may be put a little aside of the edge.
					expect(prints.slides.length, what).toBeGreaterThanOrEqual(1);
					expect(Math.max(...prints.all()), what).toBeLessThan(0.03);
					expect(shins, what).toBeGreaterThan(0.08);
					// (They don't drop off it: at a sprint their hips go as fast as this up and down on the flat, and half as much again.)
					expect(fastest, what).toBeLessThan(speed < 3 ? 1.2 : 3);
				}
			}
		});
	}

	it("stood across one, they stand still: a foot down on each side, and neither of them stepping on and on", async () => {
		for (const n of heroes().keys()) {
			const { def, sim, ground, pair } = await crossing(n, 0);
			const [me, them] = sim.fighters;
			const round = FOOT.round * bodyScale(def);
			// (Their middle at the pavement's edge or a hand either side, square to it and at a slant.)
			for (const z of [1.4, 1.5, 1.6]) {
				for (const yaw of [-45, 0, 45]) {
					me.pos.x = me.prevPos.x = 0;
					me.pos.z = me.prevPos.z = z;
					them.pos.x = them.prevPos.x = 6 * Math.sin(yaw * DEG);
					them.pos.z = them.prevPos.z = z + 6 * Math.cos(yaw * DEG);
					me.facing = me.prevFacing = yaw * DEG;
					// (A second to get there from the last one, and then three.)
					let stepped = 0;
					for (let t = 0; t < 240; t++) {
						sim.step([NEUTRAL, NEUTRAL]);
						pair.pose();
						const own = pair.steps().filter((step) => step.who === 0).length;
						if (t >= 60) stepped += own;
					}
					const what = `${def.name}, ${z}, ${yaw}`;
					expect(stepped, what).toBeLessThan(2);
					const over = soles(pair).map((p) => p.y - ground.underBall(p.x, p.z, round));
					expect(Math.max(...over), what).toBeLessThan(0.012);
					expect(Math.min(...over), what).toBeGreaterThan(-0.002);
				}
			}
		}
	});

	it("a crater across one is as deep as any: whoever's in it stands as far down as they would with no kerb there", async () => {
		const { sim, ground: kerb, pair: onKerb } = await crossing(0, 0);
		const flat = new Terrain(60);
		const onFlat = new DrawnPair(sim, plainArena(), flat);
		const [me, them] = sim.fighters;
		// (On the edge, up from it, and down from it.)
		for (const z of [1.5, 1.25, 0.9, 1.8, 2.2]) {
			for (const ground of [kerb, flat]) {
				ground.reset();
				ground.crater(0, z, 1.4, 0.55);
			}
			me.pos.x = me.prevPos.x = them.pos.x = them.prevPos.x = 0;
			me.pos.z = me.prevPos.z = z;
			them.pos.z = them.prevPos.z = z + 9;
			for (let t = 0; t < 40; t++) {
				sim.step([NEUTRAL, NEUTRAL]);
				onKerb.pose();
				onFlat.pose();
			}
			const lower = onFlat.at[0].y - onKerb.at[0].y;
			expect(lower, `${z}`).toBeGreaterThan(-0.02);
			expect(lower, `${z}`).toBeLessThan(DOWN + 0.02);
			expect(onKerb.deep[0], `${z}`).toBeLessThan(0.005);
			for (const p of soles(onKerb)) expect(p.y - kerb.heightAt(p.x, p.z), `${z}`).toBeGreaterThan(-0.002);
		}
	});

	it("so are the street's people's", () => {
		const levels = halfRoad().levels as Levels;
		for (const [vx, vz] of [
			[CROWD.walkSpeed, 0],
			[-CROWD.walkSpeed, 0],
			[2.7, 1],
			[CROWD.runSpeed, 0],
		] as const) {
			const feet = new CrowdFeet(1);
			const out = newStance();
			const heading = Math.atan2(vx, vz);
			const going = { x: -Math.sign(vx) * 4, z: -4, heading, vx, vz, scale: 1, bad: -1, look: 2, levels, level: 0 };
			let [low, high, on] = [0, 0, 0];
			for (let n = 0; n < 600 && Math.abs(going.x) <= 4; n++) {
				going.x += vx * DT;
				going.z += vz * DT;
				going.level = levels.glide(going.x, going.z);
				feet.step(0, going, DT, out);
				if (Math.abs(going.x) > 1.5) continue;
				for (const k of [0, 1] as const) {
					if (!out.down[k] || Math.abs(out.tip[k]) > 0.02) continue;
					// (Flat on the ground: the highest there is under any of it.)
					const under = levels.underFoot(out.x[k], out.z[k], out.yaw[k], 1);
					const off = going.level + out.y[k] - SOLE - under;
					low = Math.min(low, off);
					high = Math.max(high, off);
					on++;
				}
			}
			const what = `${vx}, ${vz}`;
			expect(on, what).toBeGreaterThan(3);
			expect(low, what).toBeGreaterThan(-0.012);
			expect(high, what).toBeLessThan(0.02);
		}
	});
});

describe("what's thrown about on it", () => {
	it("a bit that slides into one comes back off it, and one that goes over the edge drops to the road", () => {
		const ground = halfRoad();
		const floor = (x: number, z: number) => ground.heightAt(x, z);
		for (const [from, way] of [
			[0.8, -1],
			[-0.8, 1],
		] as const) {
			const debris = new Debris();
			for (let n = 0; n < 40; n++) {
				debris.fling({
					x: from,
					y: floor(from, 0) + 0.06,
					z: -2 + n * 0.1,
					vx: way * 5,
					vy: 0,
					vz: 0,
					size: 0.06,
					long: 1.2,
					flat: 0.8,
					spin: 2,
					color: new THREE.Color(0.5, 0.5, 0.5),
				});
			}
			const at = new THREE.Vector3();
			const m = new THREE.Matrix4();
			const mesh = debris.mesh as THREE.InstancedMesh;
			const lies = () =>
				Array.from({ length: mesh.count }, (_, i) => {
					mesh.getMatrixAt(i, m);
					return { ...at.setFromMatrixPosition(m).clone(), size: m.determinant() };
				}).filter((b) => b.size > 1e-9);
			for (let t = 0; t < 240; t++) {
				debris.update(DT, floor);
				for (const b of lies()) expect(b.y, `at ${b.x}`).toBeGreaterThan(floor(b.x, b.z) - 0.002);
			}
			const rest = lies();
			expect(rest.length).toBeGreaterThan(20);
			// (Off the road, none of them gets up onto the pavement; off the pavement, they're on the road.)
			for (const b of rest) expect(way < 0 ? b.x : 1, "on the road").toBeGreaterThan(-0.05);
		}
	});

	it("a print up on the pavement knows it is, and lies there; one on the road, down there", () => {
		const marks = new GroundMarks();
		const ground = halfRoad();
		const print = (x: number): Mark => ({
			x,
			z: 0,
			yaw: 0,
			of: "oil",
			shape: "left",
			long: 0.145,
			wide: 0.058,
			much: 0.8,
			lasts: 40,
			seed: 0,
			run: 0,
		});
		for (const x of [-0.05, 0.05]) marks.lay(print(x), false, ground);
		const m = new THREE.Matrix4();
		const y = [0, 1].map((i) => {
			marks.mesh.getMatrixAt(i, m);
			return new THREE.Vector3().setFromMatrixPosition(m).y;
		}) as [number, number];
		expect(y[0] - y[1]).toBeCloseTo(DOWN, 6);
		const up = marks.mesh.geometry.getAttribute("markTimes");
		expect([up.getW(0), up.getW(1)]).toEqual([1, 0]);
	});
});
