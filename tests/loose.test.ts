import type * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cityArena, SMASH } from "../src/content/city";
import { skipNothing } from "../src/render/nothing";
import type { Destruction } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import { initPhysics, RAPIER, stepWorld } from "../src/sim/physics";
import { Sim } from "../src/sim/sim";

/** What's loose in the street: that the physics is the physics, where it ends up, and how a blow has it turn. */

beforeAll(initPhysics);

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function city(): Promise<Sim> {
	const arena = cityArena();
	arena.crowd = 0;
	const sim = await Sim.create({ arena, seed: 1 });
	sims.push(sim);
	return sim;
}

/** The body a chunk has, knocked loose. */
function bodyOf(d: Destruction, i: number): InstanceType<typeof RAPIER.RigidBody> {
	const { body } =
		(d as unknown as { chunks: { body: InstanceType<typeof RAPIER.RigidBody> | null }[] }).chunks[i] ?? {};
	if (!body) throw new Error(`chunk ${i} isn't loose`);
	return body;
}

describe("the physics", () => {
	it("goes on just as Rapier's own step has it, whatever is put in and taken out", () => {
		const worlds = [0, 1].map(() => new RAPIER.World({ x: 0, y: -9.81, z: 0 }));
		const [ours, theirs] = worlds as [(typeof worlds)[0], (typeof worlds)[0]];
		const bodies = worlds.map((w) => {
			w.createCollider(RAPIER.ColliderDesc.cuboid(20, 0.5, 20).setTranslation(0, -0.5, 0));
			return [] as InstanceType<typeof RAPIER.RigidBody>[];
		});
		for (let t = 0; t < 400; t++) {
			for (const [k, w] of worlds.entries()) {
				const own = bodies[k] as (typeof bodies)[0];
				if (t % 9 === 0 && t < 200) {
					const body = w.createRigidBody(
						RAPIER.RigidBodyDesc.dynamic().setTranslation((t % 4) * 0.3, 3, (t % 5) * 0.2),
					);
					w.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.2, 0.25), body);
					own.push(body);
				}
				if (t % 31 === 30) w.removeRigidBody(own.shift() as (typeof own)[0]);
			}
			stepWorld(ours);
			theirs.step();
			if (t % 40 === 0) expect(ours.takeSnapshot()).toEqual(theirs.takeSnapshot());
		}
		expect(ours.bodies.len()).toBe(theirs.bodies.len());
		expect(ours.colliders.len()).toBe(theirs.colliders.len());
		for (const w of worlds) w.free();
	});

	it("has whatever goes over the walls come down in the street outside, and lie still", async () => {
		const sim = await city();
		const { halfSize } = sim.arena;
		const props = sim.props;
		const crate = Array.from({ length: props?.count ?? 0 }, (_, i) => i).find((i) => props?.kind(i) === "crate") ?? -1;
		const body = props?.colliderOf(crate)?.parent();
		if (!body) throw new Error("no crate in the street");
		body.setTranslation({ x: halfSize - 2, y: 6, z: 0 }, true);
		body.setLinvel({ x: 20, y: 3, z: 0 }, true);
		for (let t = 0; t < 600; t++) sim.step([NEUTRAL, NEUTRAL]);
		const at = body.translation();
		expect(at.x).toBeGreaterThan(halfSize + 1);
		expect(at.y).toBeGreaterThan(0);
		expect(at.y).toBeLessThan(1);
		expect(body.isSleeping()).toBe(true);
	});
});

describe("a blow to a building", () => {
	it("turns each piece by where it caught it: those to either side of it opposite ways", async () => {
		const sim = await city();
		const d = sim.destruction as Destruction;
		// The widest run of wall facing along z, hit in the middle at chest height.
		const wall = Array.from({ length: d.count }, (_, i) => i).filter((i) => {
			const c = d.def(i);
			return c.kind === "wall" && c.half.x > c.half.z;
		});
		const side = { left: [] as number[], right: [] as number[] };
		for (const i of wall) {
			if (side.left.length > 4 && side.right.length > 4) break;
			const { center: at, half } = d.def(i);
			if (at.y < 0.8 || at.y > 2.2) continue;
			const point = { x: at.x, y: at.y, z: at.z - half.z };
			if (d.smash(point, { x: 0, y: 0, z: 1 }, 20, sim.rng) === 0) continue;
			for (const k of d.loosened) {
				const c = d.def(k);
				if (c.kind !== "wall" || c.half.x < c.half.z || Math.abs(c.center.x - point.x) < c.half.x) continue;
				const turn = bodyOf(d, k).angvel();
				expect(Math.hypot(turn.x, turn.y, turn.z)).toBeLessThanOrEqual(SMASH.spin.most + 1e-3);
				(c.center.x < point.x ? side.left : side.right).push(turn.y);
			}
		}
		expect(side.left.length).toBeGreaterThan(2);
		expect(side.right.length).toBeGreaterThan(2);
		// (Sent off along +z, caught on its right-hand side: round one way. On its left: the other.)
		expect(Math.max(...side.left)).toBeLessThan(0);
		expect(Math.min(...side.right)).toBeGreaterThan(0);
	});
});

describe("what has nothing in it", () => {
	it("isn't drawn, and the rest is", () => {
		const drawn: string[] = [];
		const renderer = { renderObject: (o: { name: string }) => drawn.push(o.name) };
		skipNothing(renderer as unknown as THREE.WebGPURenderer);
		const draw = (name: string, count: number | undefined, range: number) =>
			(renderer.renderObject as (...a: unknown[]) => void)({ name, count }, null, null, {
				drawRange: { count: range },
			});
		draw("none of it", 0, Number.POSITIVE_INFINITY);
		draw("no triangles", undefined, 0);
		draw("one thing", undefined, Number.POSITIVE_INFINITY);
		draw("some of them", 3, Number.POSITIVE_INFINITY);
		expect(drawn).toEqual(["one thing", "some of them"]);
	});
});
