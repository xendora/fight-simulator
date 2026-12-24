import * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { type ChunkDef, cityArena } from "../src/content/city";
import { CityView } from "../src/render/cityView";
import { neighbours } from "../src/render/ragged";
import { type Destruction, FITTED, INTACT } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { standInCanvas } from "./support/canvas";
import { WHOLE_CITY } from "./support/limits";

/**
 * A wall that comes down goes on being that wall till it lands: drawn by its building's own meshes, in the building's own
 * materials, painted from where it was built. This builds the city's view with nothing to draw it on, brings some of a
 * building down in a real fight, and looks at every instance of the buildings' meshes frame by frame.
 */

beforeAll(standInCanvas);

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function city(brickwork = false): Promise<{ sim: Sim; d: Destruction; view: CityView }> {
	const whole = cityArena({ brickwork });
	// (With nothing at the foot of the apartments' wall onto the plaza, which is the one that's brought down: there's a
	// junction box there, and what comes down on that lands a metre and a half up.)
	const atItsFoot = ({ x, z }: { x: number; z: number }) => Math.abs(x - 19) < 6 && z > -14 && z < -11;
	const arena = { ...whole, props: whole.props?.filter((p) => !atItsFoot(p.at)) };
	const sim = await Sim.create({ arena, seed: 1 });
	sims.push(sim);
	const d = sim.destruction as Destruction;
	return { sim, d, view: new CityView(arena, d) };
}

const camera = new THREE.PerspectiveCamera();
camera.position.set(0, 30, 0);
const look = (view: CityView) => view.update(1, camera, [], 1 / 60);

/** Everything there is in a view: what it's drawn with. */
function made(view: CityView): Set<unknown> {
	const all = new Set<unknown>();
	view.group.traverse((o) => {
		all.add(o);
		if (o instanceof THREE.Mesh) all.add(o.geometry).add(o.material);
	});
	return all;
}

/** A building's meshes: those that say where each of their instances was built (see `Rest`). */
const walls = (view: CityView): THREE.InstancedMesh[] =>
	view.group.children.filter(
		(o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.geometry.hasAttribute("shift"),
	);

interface Drawn {
	mesh: THREE.InstancedMesh;
	chunk: number;
	/** Its middle as it was built, and where that is now; and how much of the chunk it is. */
	built: THREE.Vector3;
	now: THREE.Vector3;
	volume: number;
	/** It has come away from its building: there's no light in its windows any more. */
	away: boolean;
}

/** Every instance that's drawn of the buildings, by the chunk it was built as part of: worked back as the shader does. */
function drawn(view: CityView, d: Destruction): Map<number, Drawn[]> {
	const out = new Map<number, Drawn[]>();
	const m = new THREE.Matrix4();
	const [p, s, v] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
	const [q, turn] = [new THREE.Quaternion(), new THREE.Quaternion()];
	const chunks: number[] = [];
	for (let i = 0; i < d.brickFirst; i++) if (d.def(i).kind !== "fitting") chunks.push(i);
	// (By square of ground, or it's four thousand chunks for each of six thousand instances.)
	const at = new Map<string, number[]>();
	const square = (x: number, z: number) => `${Math.floor(x)},${Math.floor(z)}`;
	for (const i of chunks) {
		const { center: c, half: h } = d.def(i);
		for (let x = Math.floor(c.x - h.x - 0.01); x <= Math.floor(c.x + h.x + 0.01); x++)
			for (let z = Math.floor(c.z - h.z - 0.01); z <= Math.floor(c.z + h.z + 0.01); z++) {
				const list = at.get(square(x, z)) ?? [];
				list.push(i);
				at.set(square(x, z), list);
			}
	}
	for (const mesh of walls(view)) {
		const turns = mesh.geometry.getAttribute("turn");
		const shifts = mesh.geometry.getAttribute("shift");
		for (let k = 0; k < mesh.count; k++) {
			mesh.getMatrixAt(k, m);
			// (Hidden ones are drawn at no size.)
			const volume = Math.abs(m.determinant());
			if (volume < 1e-9) continue;
			m.decompose(p, q, s);
			turn.fromBufferAttribute(turns as THREE.BufferAttribute, k).invert();
			v.fromBufferAttribute(shifts as THREE.BufferAttribute, k);
			const built = p.clone().sub(v).applyQuaternion(turn);
			const inside = (i: number) => {
				const { center: c, half: h } = d.def(i);
				return (["x", "y", "z"] as const).every((a) => Math.abs(built[a] - c[a]) <= h[a] + 1e-3);
			};
			const chunk = (at.get(square(built.x, built.z)) ?? []).find(inside);
			if (chunk === undefined) throw new Error(`instance ${k} is no part of the city`);
			const list = out.get(chunk) ?? [];
			list.push({ mesh, chunk, built, now: p.clone(), volume, away: (shifts?.getW(k) ?? 0) > 3.5 });
			out.set(chunk, list);
		}
	}
	return out;
}

/** Break just what `which` picks of the apartments, and leave what that held up to come down. */
function bringDown(sim: Sim, d: Destruction, which: (c: ChunkDef) => boolean, hole = 0.01): void {
	for (let i = 0; i < d.count; i++) {
		if (d.structureOf(i) !== 1 || d.state(i) !== INTACT || !which(d.def(i))) continue;
		d.smash(d.def(i).center, { x: 0, y: 0, z: 1 }, 14, sim.rng, hole);
	}
}

/** The apartments' wall onto the plaza: its ground storey, and the floors that tie in the rest of it. */
const foot = (c: ChunkDef) => c.center.z > -15 && c.center.y < 2.2;
const ties = (c: ChunkDef) => c.kind === "floor" && c.center.z + c.half.z > -14.6;
const under = (c: ChunkDef) => foot(c) || ties(c);

describe("a wall on its way down", { timeout: WHOLE_CITY }, () => {
	it.each([
		["", false],
		[" (and so is one laid brick by brick)", true],
	])(
		"is drawn by its building's own meshes, windows and all, from where it was built, till it lands%s",
		async (_, brickwork) => {
			const { sim, d, view } = await city(brickwork);
			for (let i = 0; i < 5; i++) sim.step([NEUTRAL, NEUTRAL]);
			look(view);
			const before = made(view);
			// (A building has one material for its walls, floors and roof, and one for its windows.)
			const kind = (i: number) => `${d.structureOf(i)} ${d.def(i).kind === "window"}`;
			const wears = new Map([...drawn(view, d)].map(([i, list]) => [kind(i), (list[0] as Drawn).mesh.material]));
			// (A wall laid in brick only loses the bricks that are hit.)
			bringDown(sim, d, under, brickwork ? 1 : undefined);
			let falls = 0;
			let windows = 0;
			let furthest = 0;
			let turned = 0;
			const at = new THREE.Vector3();
			const q = new THREE.Quaternion();
			for (let t = 0; t < 200; t++) {
				sim.step([NEUTRAL, NEUTRAL]);
				sim.drainEvents();
				look(view);
				if (t % 4) continue;
				const all = drawn(view, d);
				for (let i = 0; i < d.brickFirst; i++) {
					const def = d.def(i);
					if (def.kind === "fitting") continue;
					const list = all.get(i) ?? [];
					if (d.state(i) === INTACT || d.state(i) === FITTED) {
						expect(list.some((part) => part.away)).toBe(false);
						continue;
					}
					// (Broken up, it's rubble: none of it is drawn as part of the building.)
					if (!d.joined(i)) {
						expect(list).toEqual([]);
						continue;
					}
					expect(list.length).toBeGreaterThan(0);
					falls++;
					if (def.kind === "window") windows++;
					const o = i * 7;
					at.fromArray(d.now, o);
					q.fromArray(d.now, o + 3);
					furthest = Math.max(furthest, at.distanceTo(new THREE.Vector3(def.center.x, def.center.y, def.center.z)));
					turned = Math.max(turned, 2 * Math.acos(Math.min(1, Math.abs(q.w))));
					for (const part of list) {
						// Whole or in pieces, in what it was drawn in as it stood.
						expect(part.mesh.material).toBe(wears.get(kind(i)));
						expect(part.away).toBe(true);
						// Where the simulation has it, turned as it is there (but for hanging a little out of true: see `hang`).
						const should = part.built
							.clone()
							.sub(new THREE.Vector3(def.center.x, def.center.y, def.center.z))
							.applyQuaternion(q)
							.add(at);
						expect(should.distanceTo(part.now)).toBeLessThan(0.35);
					}
					// (All of it, or most: its broken side is ragged, in pieces that lap over each other a little.)
					const whole = 8 * def.half.x * def.half.y * def.half.z;
					const share = def.kind === "window" ? 1 : list.reduce((n, part) => n + part.volume, 0) / whole;
					expect(share).toBeGreaterThan(d.parts(i) ? 0 : 0.5);
					expect(share).toBeLessThan(1.3);
				}
			}
			expect(falls).toBeGreaterThan(100);
			expect(windows).toBeGreaterThan(20);
			// (It did fall, and turn as it went.)
			expect(furthest).toBeGreaterThan(2);
			expect(turned).toBeGreaterThan(0.1);
			// Nothing was made for it.
			expect(made(view)).toEqual(before);
		},
	);

	it("never takes the broken edges from what's left standing", async () => {
		const { sim, d, view } = await city();
		look(view);
		// (Far more of it at once than a fight breaks: a building has only so many spare pieces to draw broken edges with.)
		for (let i = 0; i < d.count; i += 120) d.smash(d.def(i).center, { x: 0, y: 1, z: 1 }, 18, sim.rng);
		for (let i = 0; i < 9; i++) {
			d.smash({ x: 14.6 + i, y: 1, z: -14.1 }, { x: 0, y: 1, z: -1 }, 20, sim.rng);
			d.smash({ x: 14.6, y: 1, z: -14.6 - i }, { x: -1, y: 1, z: 0 }, 20, sim.rng);
		}
		let falling = 0;
		for (let t = 0; t < 240; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			sim.drainEvents();
			look(view);
			let now = 0;
			for (let i = 0; i < d.count; i++) if (d.joined(i)) now++;
			falling = Math.max(falling, now);
		}
		expect(falling).toBeGreaterThan(150);
		const all = drawn(view, d);
		let first = 0;
		let edges = 0;
		for (const structure of cityArena().structures) {
			for (const [k, list] of neighbours(structure).entries()) {
				if (d.state(first + k) === INTACT) continue;
				for (const { chunk } of list) {
					if (d.state(first + chunk) !== INTACT) continue;
					edges++;
					expect((all.get(first + chunk) ?? []).length, `${structure.name}'s block ${chunk}`).toBeGreaterThan(1);
				}
			}
			first += structure.chunks.length;
		}
		expect(edges).toBeGreaterThan(200);
	});

	it("throws its windows' glass where they land, once each", async () => {
		const { sim, d, view } = await city();
		look(view);
		const thrown: Vec3[] = [];
		view.onGlass = (at) => thrown.push({ x: at.x, y: at.y, z: at.z });
		bringDown(sim, d, under);
		look(view);
		const fell = new Set<number>();
		// (Those broken outright throw theirs from the wall.)
		const outright = thrown.length;
		for (let t = 0; t < 260; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			for (let i = 0; i < d.count; i++) if (d.def(i).kind === "window" && d.joined(i)) fell.add(i);
			look(view);
		}
		expect(fell.size).toBeGreaterThan(4);
		const late = thrown.slice(outright);
		const gone = [...fell].filter((i) => !d.joined(i));
		expect(late.length).toBeGreaterThanOrEqual(gone.length);
		// (Every window in it was at least a storey up, and most of them came down to the ground.)
		const lows = late.filter((p) => p.y < 1.6).length;
		expect(lows).toBeGreaterThan(gone.length / 2);
	});
});
