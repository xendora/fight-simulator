import * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { groundKeeps } from "../src/anim/floorDamage";
import { type ChunkDef, cityArena, footprints, keptOut, STEEL, type StructureDef } from "../src/content/city";
import { fighterHeight, heroes } from "../src/content/fighters";
import { CityView } from "../src/render/cityView";
import { Debris } from "../src/render/debris";
import { useLook } from "../src/render/look";
import type { Crowd } from "../src/sim/crowd";
import { type Destruction, FITTED, GONE, INTACT, LOOSE } from "../src/sim/destruction";
import { type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";
import { WHOLE_CITY } from "./support/limits";

/**
 * The newsstand and the bus shelter in the plaza: posts and a roof, open to the street. The one has a stall and racks
 * under it whose papers fly as somebody goes into them, the other a bench and sheets of glass between its posts.
 */

beforeAll(standInCanvas);

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const city = cityArena();
const named = (name: string) => city.structures.find((s) => s.name === name) as StructureDef;
const [stand, shelter] = [named("Newsstand"), named("Bus shelter")];
/** The first of a structure's chunks among all the city's. */
const firstOf = (s: StructureDef) =>
	city.structures.slice(0, city.structures.indexOf(s)).reduce((n, b) => n + b.chunks.length, 0);
/** Which of the city's chunks these are. */
const which = (s: StructureDef, is: (c: ChunkDef) => boolean): number[] =>
	s.chunks.flatMap((c, k) => (is(c) ? [firstOf(s) + k] : []));
const panes = which(shelter, (c) => c.pane === true);
const feet = (s: StructureDef) => which(s, (c) => c.kind === "column" && c.center.y < 1);
const roofs = (s: StructureDef) => which(s, (c) => c.kind === "trim" || c.kind === "roof");

async function at(a: [number, number], b: [number, number]): Promise<{ sim: Sim; d: Destruction }> {
	const arena = cityArena();
	arena.crowd = 0;
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, seed: 1 });
	sims.push(sim);
	return { sim, d: sim.destruction as Destruction };
}

const run = (sim: Sim, ticks: number, p1: InputFrame = NEUTRAL) => {
	for (let t = 0; t < ticks; t++) sim.step([p1, NEUTRAL]);
	return sim.drainEvents();
};
const states = (d: Destruction, of: readonly number[]) => of.map((i) => d.state(i));
/** Breaks these chunks, and nothing else, by a hard knock right on each. */
const breakAll = (sim: Sim, d: Destruction, of: readonly number[]) => {
	for (const i of of) {
		// (A post cracks before it gives.)
		for (let n = 0; n < 2 && d.state(i) === INTACT; n++)
			d.smash(d.def(i).center, { x: 0, y: 0, z: 0 }, 9, sim.rng, 0.02);
	}
};

describe("the newsstand and the bus shelter", () => {
	it("are posts and a roof, open to the street, high enough for anyone to stand up in", () => {
		const tallest = Math.max(...heroes().map(fighterHeight));
		for (const s of [stand, shelter]) {
			expect(s.open, s.name).toBe(true);
			expect(new Set(s.chunks.map((c) => c.kind)), s.name).toEqual(
				new Set(["column", "trim", "fitting", ...(s === shelter ? ["window"] : [])]),
			);
			expect(s.grid.wallTop, s.name).toBeGreaterThan(tallest + 0.3);
		}
		// The one has papers on every side of it, the other glass on three and somewhere to sit.
		expect(stand.chunks.filter((c) => c.fitting === "stall")).toHaveLength(1);
		expect(stand.chunks.filter((c) => c.fitting === "rack").length).toBeGreaterThanOrEqual(6);
		expect(shelter.chunks.filter((c) => c.fitting).map((c) => c.fitting)).toEqual(["bench"]);
		expect(panes).toHaveLength(5);
		// (Its glass is thin to look at, and no thicker than its posts are to walk into by much.)
		for (const c of shelter.chunks.filter((c) => c.pane))
			expect(2 * Math.min(c.half.x, c.half.z)).toBeCloseTo(STEEL.pane, 6);
	});

	it("are street underneath, but for right at their posts: people go round them all the same", () => {
		const [closed, kept] = [footprints(city.structures), keptOut(city.structures)];
		const over = (list: typeof closed, s: StructureDef) =>
			list.some((b) => Math.abs(b.x - s.center.x) < 0.01 && Math.abs(b.z - s.center.z) < 0.01);
		for (const s of [stand, shelter]) {
			expect(over(closed, s), s.name).toBe(false);
			expect(over(kept, s), s.name).toBe(true);
		}
		// (Under the petrol station's canopy there's nothing to go round but posts.)
		expect(over(kept, named("Forecourt"))).toBe(false);
		// No post is left hanging over a crater.
		const keeps = groundKeeps(city.structures);
		for (const s of [stand, shelter, named("Forecourt")]) {
			const here = keeps.filter(
				(k) => Math.abs(k.x - s.center.x) < s.size.x / 2 + 0.01 && Math.abs(k.z - s.center.z) < s.size.z / 2 + 0.01,
			);
			expect(here, s.name).toHaveLength(feet(s).length);
			for (const i of feet(s)) {
				const c = s.chunks[i - firstOf(s)] as ChunkDef;
				expect(here.some((k) => Math.hypot(k.x - c.center.x, k.z - c.center.z) < 1e-6)).toBe(true);
			}
		}
	});

	it("nobody out for a walk goes through either of them", async () => {
		const sim = await Sim.create({ arena: cityArena(), seed: 3 });
		sims.push(sim);
		// (The street's own people, walking about with nothing solid to stop them. Not told to go round, some of them
		// would be through both inside twenty seconds, whatever the seed.)
		const crowd = sim.crowd as Crowd;
		const through = new Set<string>();
		for (let t = 0; t < 60 * 40; t++) {
			crowd.step(1 / 60, [], () => false);
			for (const p of crowd.people)
				for (const s of [stand, shelter])
					if (Math.abs(p.x - s.center.x) < s.size.x / 2 - 0.05 && Math.abs(p.z - s.center.z) < s.size.z / 2 - 0.05)
						through.add(s.name);
		}
		expect([...through]).toEqual([]);
	});

	it("can be walked into: up to the glass at a shelter's back, and through a stand's racks", async () => {
		const back = Math.min(...shelter.chunks.filter((c) => c.pane).map((c) => c.center.x + c.half.x));
		const a = await at([10.4, 4], [0, -2]);
		run(a.sim, 90, makeInput(-1, 0, 0));
		const me = a.sim.fighters[0];
		expect(me.pos.x).toBeGreaterThan(back);
		expect(me.pos.x).toBeLessThan(back + 0.6);
		expect(Math.abs(me.pos.z - 4)).toBeLessThan(0.3);
		// (The bench goes over as he does. The glass stands.)
		expect(
			states(
				a.d,
				which(shelter, (c) => c.fitting === "bench"),
			),
		).toEqual([LOOSE]);
		expect(new Set(states(a.d, panes))).toEqual(new Set([INTACT]));

		const b = await at([-7, 9.4], [0, -2]);
		const racks = which(stand, (c) => c.fitting === "rack");
		expect(new Set(states(b.d, racks))).toEqual(new Set([FITTED]));
		run(b.sim, 120, makeInput(0, -1, 0));
		expect(b.sim.fighters[0].pos.z).toBeLessThan(stand.center.z);
		expect(states(b.d, racks).filter((s) => s === LOOSE).length).toBeGreaterThan(1);
		expect(new Set(states(b.d, roofs(stand)))).toEqual(new Set([INTACT]));
	});

	it("a shelter's glass holds nothing up, leaves nothing solid, and goes with its posts", async () => {
		const { sim, d } = await at([0, -4], [0, -2]);
		breakAll(sim, d, panes);
		expect(new Set(states(d, panes))).toEqual(new Set([GONE]));
		run(sim, 120);
		for (const of of [roofs(shelter), feet(shelter)]) expect(new Set(states(d, of))).toEqual(new Set([INTACT]));

		const again = await at([0, -4], [0, -2]);
		const down = feet(shelter).filter((i) => again.d.def(i).center.x < shelter.center.x);
		expect(down).toHaveLength(4);
		// (One post of it gone, the sheet of glass on either side of it still has the other.)
		breakAll(again.sim, again.d, [down[1] as number]);
		run(again.sim, 60);
		expect(new Set(states(again.d, panes))).toEqual(new Set([INTACT]));
		breakAll(again.sim, again.d, [down[2] as number]);
		run(again.sim, 60);
		expect(states(again.d, panes).filter((s) => s !== INTACT)).toHaveLength(1);
	});

	it("stand with any one post gone, and come down with the two along a side", async () => {
		for (const s of [stand, shelter]) {
			const all = feet(s);
			const front = Math.max(...all.map((i) => (s.chunks[i - firstOf(s)] as ChunkDef).center.x));
			const two = all.filter((i) => (s.chunks[i - firstOf(s)] as ChunkDef).center.x > front - 0.01);
			expect(two).toHaveLength(2);
			const { sim, d } = await at([0, -4], [0, -2]);
			breakAll(sim, d, [two[0] as number]);
			run(sim, 120);
			expect(new Set(states(d, roofs(s))), s.name).toEqual(new Set([INTACT]));
			breakAll(sim, d, [two[1] as number]);
			run(sim, 120);
			expect(new Set(states(d, roofs(s))).has(INTACT), s.name).toBe(false);
		}
	});
});

describe("the newsstand and the bus shelter, as drawn", { timeout: WHOLE_CITY }, () => {
	const camera = new THREE.PerspectiveCamera();
	camera.position.set(0, 5, 0);

	async function drawn(): Promise<{ sim: Sim; d: Destruction; view: CityView; debris: Debris; look: () => void }> {
		useLook("gritty");
		const { sim, d } = await at([0, -4], [0, -2]);
		const view = new CityView(city, d);
		const debris = new Debris();
		view.debris = debris;
		const look = () => view.update(1, camera, [], 1 / 60);
		look();
		return { sim, d, view, debris, look };
	}

	/** Everything there is in a view: what it's drawn with. */
	function made(view: CityView): Set<unknown> {
		const all = new Set<unknown>();
		view.group.traverse((o) => {
			all.add(o);
			if (o instanceof THREE.Mesh) all.add(o.geometry).add(o.material);
		});
		return all;
	}

	/** How much glass there is: the area of each sheet of it. */
	function sheets(view: CityView): number[] {
		const mesh = view.group.getObjectByName("panes") as THREE.Mesh;
		const p = mesh.geometry.getAttribute("position");
		const v = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i);
		return Array.from({ length: p.count / 4 }, (_, k) =>
			v(4 * k + 1)
				.sub(v(4 * k))
				.cross(v(4 * k + 3).sub(v(4 * k)))
				.length(),
		);
	}

	/** Every box there is of what stands in the street, by where its middle is. */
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

	it("a sheet of glass is there till it's broken, and back for the next fight, with nothing made", async () => {
		const { sim, d, view, debris, look } = await drawn();
		const before = made(view);
		const whole = sheets(view);
		expect(whole).toHaveLength(panes.length);
		for (const area of whole) expect(area).toBeGreaterThan(1.5);
		const all = boxes(view).length;

		const i = panes[1] as number;
		breakAll(sim, d, [i]);
		look();
		expect(sheets(view).map((a) => a > 0)).toEqual(panes.map((_, k) => k !== 1));
		// (Its rails go with it, and it falls as shards.)
		expect(boxes(view).length).toBe(all - 2);
		expect(debris.count).toBeGreaterThan(20);
		expect(made(view)).toEqual(before);

		const next = await at([0, -4], [0, -2]);
		view.rebind(next.d);
		look();
		expect(sheets(view)).toEqual(whole);
		expect(boxes(view).length).toBe(all);
		expect(made(view)).toEqual(before);
	});

	it("a rack's papers fly off it as it's knocked, come down slowly, and are back for the next fight", async () => {
		const { sim, d, view, debris, look } = await drawn();
		const all = boxes(view).length;
		// (One of them, walked into from in front.)
		const rack = d.def(which(stand, (c) => c.fitting === "rack")[0] as number);
		const feet = { x: rack.center.x, y: 0, z: rack.center.z - 0.3 };
		expect(d.knock(feet, 1.8, 0.35, { x: 0, y: 0, z: 3 }, sim.rng)).toBe(1);
		look();
		// (Each cover on it, with the band across its top, is a sheet in the air.)
		const gone = all - boxes(view).length;
		expect(gone).toBeGreaterThan(2 * 12);
		expect(debris.count).toBeGreaterThanOrEqual(gone / 2);
		const next = await at([0, -4], [0, -2]);
		view.rebind(next.d);
		look();
		expect(boxes(view).length).toBe(all);
	});

	it("the camera sees through the glass and past the posts, but not through a roof", async () => {
		const { view, d } = await drawn();
		const { x, z } = shelter.center;
		const from = (y: number) => new THREE.Vector3(x + 4, y, z);
		const to = (y: number) => new THREE.Vector3(x - 4, y, z);
		expect(view.clearTo(from(1.4), to(1.4))).toBe(1);
		// (Straight across a post, too: along its two front ones.)
		const post = d.def(feet(shelter).at(-1) as number).center;
		expect(view.clearTo(new THREE.Vector3(post.x + 3, 1.4, post.z), new THREE.Vector3(post.x - 0.4, 1.4, post.z))).toBe(
			1,
		);
		const roof = shelter.height - 0.1;
		expect(view.clearTo(from(roof), to(roof))).toBeLessThan(0.5);
	});
});

describe("a sheet of paper in the air", () => {
	it("falls slowly, and not far from where it was thrown", () => {
		const falls = (float?: number) => {
			const debris = new Debris();
			debris.fling({
				...{ x: 0, y: 1.5, z: 0, vx: 3, vy: 1, vz: 0 },
				...{ size: 0.2, long: 1.4, flat: 0.05, spin: 4, float },
				color: new THREE.Color(1, 1, 1),
				stuff: "cloth",
			});
			let t = 0;
			while (debris.inFlight > 0 && t < 10) {
				debris.update(1 / 60);
				t += 1 / 60;
			}
			const m = new THREE.Matrix4();
			debris.mesh.getMatrixAt(0, m);
			return { t, far: new THREE.Vector3().setFromMatrixPosition(m).x };
		};
		const [paper, stone] = [falls(1.5), falls()];
		expect(paper.t).toBeGreaterThan(1);
		expect(paper.t).toBeLessThan(4);
		expect(paper.far).toBeLessThan(2.6);
		expect(stone.t).toBeLessThan(paper.t * 1.5);
	});
});
