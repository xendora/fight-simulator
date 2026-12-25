import * as THREE from "three/webgpu";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cityArena, type Made } from "../src/content/city";
import { CLOUD_KINDS, CLOUDS, type CloudKind, DUST } from "../src/content/dust";
import { CityView } from "../src/render/cityView";
import { type Air, airIn } from "../src/render/dust";
import { type Dusty, Effects } from "../src/render/effects";
import { type LightName, lightNamed } from "../src/render/look";
import { QUALITIES } from "../src/render/quality";
import { LAMPS_AT, StreetLamps } from "../src/render/weather";
import type { Destruction } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";
import { WHOLE_CITY } from "./support/limits";

/** Dust is in the light it's in, in the colour of what it came off, and a building coming down raises a cloud of it. */

beforeAll(standInCanvas);

// (What the effects do by chance, the same every time.)
let n = 1;
beforeEach(() => {
	n = 1;
	vi.spyOn(Math, "random").mockImplementation(() => {
		n = (n * 16807) % 2147483647;
		return n / 2147483647;
	});
});
const sims: Sim[] = [];
afterEach(() => {
	vi.restoreAllMocks();
	for (const s of sims.splice(0)) s.dispose();
});

async function city(): Promise<{ sim: Sim; d: Destruction; view: CityView }> {
	const arena = cityArena();
	const sim = await Sim.create({ arena, seed: 1 });
	sims.push(sim);
	const d = sim.destruction as Destruction;
	return { sim, d, view: new CityView(arena, d) };
}

const camera = new THREE.PerspectiveCamera();
camera.position.set(0, 30, 0);
const TICK = 1 / 60;

interface Puff {
	x: number;
	y: number;
	z: number;
	size: number;
	/** Its colour in white light, how thick it is, and how much of the sun gets to it. */
	r: number;
	g: number;
	b: number;
	thick: number;
	sun: number;
}

/** Every puff of dust that's drawn. */
function puffs(effects: Effects): Puff[] {
	const mesh = effects.group.getObjectByName("dust") as THREE.InstancedMesh;
	const m = mesh.instanceMatrix.array;
	const { tint, near } = mesh.userData as { tint: Float32Array; near: Float32Array };
	const all: Puff[] = [];
	for (let i = 0; i < mesh.count; i++) {
		const at = (k: number) => m[i * 16 + k] as number;
		const [r, g, b, a] = tint.subarray(i * 4) as unknown as [number, number, number, number];
		const size = Math.hypot(at(0), at(1), at(2));
		all.push({ x: at(12), y: at(13), z: at(14), size, r, g, b, thick: Math.abs(a), sun: near[i * 4 + 3] as number });
	}
	return all.filter((p) => p.thick > 0);
}

const bits = (made: Made, count: number, along = 0.8): Dusty[] =>
	Array.from({ length: count }, (_, i) => ({ x: i * along, y: 0.5, z: 0, homeX: 0, homeZ: -4, made }));

describe("dust in its light", { timeout: WHOLE_CITY }, () => {
	const bright = (c: Readonly<THREE.Color>) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

	/** What a puff gives back, over all of it that's seen from a way off and a little above, by the material's own sums. */
	function puffIn(air: Air, sun: number): number {
		const { lit } = DUST;
		const between = ([a, b]: readonly [number, number], t: number) => a + (b - a) * t;
		const [toward, normal, side, up] = [0, 1, 2, 3].map(() => new THREE.Vector3()) as [
			THREE.Vector3,
			THREE.Vector3,
			THREE.Vector3,
			THREE.Vector3,
		];
		let sum = 0;
		let count = 0;
		for (let turn = 0; turn < 8; turn++) {
			toward.set(Math.cos((turn * Math.PI) / 4), 0.35, Math.sin((turn * Math.PI) / 4)).normalize();
			side.set(-toward.z, 0, toward.x).normalize();
			up.crossVectors(toward, side).negate();
			for (let u = -0.95; u < 1; u += 0.1)
				for (let v = -0.95; v < 1; v += 0.1) {
					const r = Math.hypot(u, v);
					if (r > 1) continue;
					normal
						.copy(side)
						.multiplyScalar(u)
						.addScaledVector(up, v)
						.addScaledVector(toward, Math.sqrt(1 - r * r));
					const high = Math.max(0, air.toSun.y);
					const falls = high + (1 - high) * lit.side;
					const sunny = sun * falls * between(lit.sun, normal.dot(air.toSun) * 0.5 + 0.5);
					const sky = Math.min(1, between(lit.sky, normal.y * 0.5 + 0.5));
					sum += bright(air.sun) * sunny + bright(air.ground) * (1 - sky) + bright(air.sky) * sky;
					count++;
				}
		}
		return sum / count;
	}

	it("is as light as flat ground of its own colour, in every light, in the sun and out of it", () => {
		const names: (LightName | null)[] = [null, "day", "evening", "night", "rain", "nightRain"];
		const levels: number[] = [];
		for (const name of names) {
			const air = airIn(lightNamed(name));
			for (const sun of [1, 0]) {
				const ground = bright(air.sun) * Math.max(0, air.toSun.y) * sun + bright(air.sky);
				const ratio = puffIn(air, sun) / ground;
				expect(ratio, `${name ?? "afternoon"}, ${sun ? "sun" : "shade"}`).toBeGreaterThan(0.8);
				expect(ratio, `${name ?? "afternoon"}, ${sun ? "sun" : "shade"}`).toBeLessThan(1.2);
			}
			levels.push(puffIn(air, 1));
		}
		// (Or it glows: by night there's a fraction of the light there is by day, whatever's lit by it.)
		const [afternoon, , , night, , nightRain] = levels as [number, number, number, number, number, number];
		expect(night).toBeLessThan(afternoon * 0.4);
		expect(nightRain).toBeLessThan(afternoon * 0.4);
	});

	it("has the street lamps on it at night, near one, and none of them by day", () => {
		const lamps = new StreetLamps();
		const was = LAMPS_AT.map((l) => l.value.clone());
		for (const l of LAMPS_AT) l.value.set(0, 0, 0);
		(LAMPS_AT[0] as (typeof LAMPS_AT)[number]).value.set(10, 1, 10);
		const at = (x: number) => {
			const c = new THREE.Color(0, 0, 0);
			lamps.near(x, 1, 10, c);
			return c;
		};
		lamps.set(1);
		expect(bright(at(10))).toBeGreaterThan(0.2);
		expect(at(10).r).toBeGreaterThan(2 * at(10).b);
		expect(bright(at(14))).toBeLessThan(bright(at(10)) / 2);
		expect(bright(at(20))).toBe(0);
		lamps.set(0);
		expect(bright(at(10))).toBe(0);
		for (const [i, l] of LAMPS_AT.entries()) l.value.copy(was[i] as THREE.Vector3);
	});

	it("is out of the sun behind what stands, and in it once that's down", async () => {
		const { sim, d, view } = await city();
		const to = new THREE.Vector3(0, 0.4, 1).normalize();
		const inside = [-15.2, 1.3, -16] as const;
		expect(view.sunned(...inside, to), "behind the corner shop's front").toBe(false);
		expect(view.sunned(-15.2, 1.3, -13, to), "in front of it").toBe(true);
		d.smash({ x: -15.2, y: 1.5, z: -15 }, { x: 0, y: 0, z: -1 }, 18, sim.rng);
		expect(view.sunned(...inside, to), "with a hole in it").toBe(true);
		// The walls round the block, too, as high as they are.
		const edge = cityArena().halfSize - 1.5;
		const low = new THREE.Vector3(1, 0.3, 0).normalize();
		expect(view.sunned(edge, 0.5, 10, low), "at the foot of the wall").toBe(false);
		expect(view.sunned(edge, 7, 10, low), "above it").toBe(true);
	});

	it("knows of each puff whether the sun gets to it", () => {
		const effects = new Effects();
		effects.light = { near: () => {}, sunned: (x) => (x > 6 ? 1 : 0) };
		effects.raise("landed", bits("brick", 16, 0.8));
		// (A few are asked for as they start, the rest as they go.)
		for (let i = 0; i < 90; i++) effects.update(TICK, TICK, camera);
		const all = puffs(effects);
		expect(all.filter((p) => p.x > 8 && p.sun > 0.8).length).toBeGreaterThan(3);
		expect(all.filter((p) => p.x < 4 && p.sun < 0.2).length).toBeGreaterThan(3);
	});
});

describe("what's raised", { timeout: WHOLE_CITY }, () => {
	it("is in the colour of what broke", async () => {
		const { sim } = await city();
		const colour = (made: Made, how: (e: Effects) => void) => {
			const effects = new Effects();
			how(effects);
			effects.update(0, 0, camera);
			const all = puffs(effects);
			// (Just born, they've no thickness yet: a moment on.)
			for (let i = 0; i < 12; i++) effects.update(TICK, TICK, camera);
			const now = puffs(effects);
			expect(now.length, made).toBeGreaterThan(all.length);
			const mean = (k: "r" | "g" | "b") => now.reduce((s, p) => s + p[k], 0) / now.length;
			return { warm: mean("r") / mean("b"), light: mean("g") };
		};
		for (const [what, how] of [
			["a cloud", (made: Made) => (e: Effects) => e.raise("landed", bits(made, 12))],
			[
				"a blow to a wall",
				(made: Made) => (e: Effects) =>
					e.handle(
						[
							{
								type: "smash",
								tick: 0,
								point: { x: 0, y: 1, z: 0 },
								strength: 0.8,
								chunks: 3,
								made,
								glass: false,
								by: 0,
							},
						],
						sim,
					),
			],
		] as const) {
			const [brick, concrete, plaster] = (["brick", "concrete", "plaster"] as const).map((m) => colour(m, how(m))) as [
				{ warm: number; light: number },
				{ warm: number; light: number },
				{ warm: number; light: number },
			];
			expect(brick.warm, `${what}: brick is redder than concrete`).toBeGreaterThan(concrete.warm * 1.25);
			expect(plaster.light, `${what}: plaster is paler than either`).toBeGreaterThan(
				1.15 * Math.max(brick.light, concrete.light),
			);
		}
	});

	it("is less on a lower graphics setting, and only so much of it at once on any", () => {
		const most = (name: keyof typeof QUALITIES) => {
			const effects = new Effects();
			effects.share = QUALITIES[name].dust;
			let seen = 0;
			for (let i = 0; i < 40; i++) {
				effects.raise("landed", bits("concrete", 30));
				effects.raise("away", bits("concrete", 30));
				effects.update(TICK * 2, TICK * 2, camera);
				seen = Math.max(seen, puffs(effects).length);
			}
			return seen;
		};
		const [low, medium, high] = [most("low"), most("medium"), most("high")];
		expect(high).toBeGreaterThan(0.8 * DUST.most);
		expect(high).toBeLessThanOrEqual(DUST.most);
		expect(medium).toBeLessThan(0.8 * high);
		expect(low).toBeLessThan(0.5 * high);
		expect(low).toBeGreaterThan(0.25 * high);
	});

	it("is none for a chunk or two knocked out", () => {
		const effects = new Effects();
		for (const kind of CLOUD_KINDS) effects.raise(kind, bits("brick", CLOUDS[kind].from - 1));
		for (let i = 0; i < 12; i++) effects.update(TICK, TICK, camera);
		expect(puffs(effects)).toHaveLength(0);
	});
});

describe("a wall coming down", { timeout: WHOLE_CITY }, () => {
	it("raises a cloud wider than itself for three seconds, low, and still there after four", async () => {
		const { sim, d, view } = await city();
		const effects = new Effects();
		const look = () => view.update(1, camera, [], TICK);
		look();
		// The foot of the Apartments' front knocked out, from one side to the other.
		for (let i = 0; i < 9; i++) d.smash({ x: 14.6 + i, y: 1, z: -14.1 }, { x: 0, y: 1, z: -1 }, 20, sim.rng);
		const fell = { x: [99, -99], z: [99, -99] } as { x: [number, number]; z: [number, number] };
		const count: Record<CloudKind, number> = { landed: 0, away: 0, broke: 0 };
		let last = 0;
		const seen = (): Puff[] => puffs(effects).filter((p) => p.thick > 0.04);
		const span = (k: "x" | "z", all: readonly Puff[]) =>
			all.length === 0 ? 0 : Math.max(...all.map((p) => p[k])) - Math.min(...all.map((p) => p[k]));
		let highest = 0;
		for (let t = 0; t < 600 && (last === 0 || t <= last + 240); t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			look();
			for (const kind of CLOUD_KINDS) {
				count[kind] += view.broken[kind].length;
				effects.raise(kind, view.broken[kind]);
			}
			for (const b of view.broken.landed) {
				last = t;
				for (const k of ["x", "z"] as const) {
					fell[k][0] = Math.min(fell[k][0], b[k]);
					fell[k][1] = Math.max(fell[k][1], b[k]);
				}
			}
			effects.update(TICK, TICK, camera);
			if (last === 0 || t % 10 > 0) continue;
			const all = seen();
			highest = Math.max(highest, ...all.filter((p) => p.y < 90).map((p) => p.y));
			if (t > last + 20 && t <= last + 180) {
				const when = `${((t - last) / 60).toFixed(1)} s after`;
				expect(span("x", all), `${when}: along it`).toBeGreaterThan(fell.x[1] - fell.x[0]);
				expect(span("z", all), `${when}: out from it`).toBeGreaterThan(fell.z[1] - fell.z[0]);
			}
		}
		expect(last, "it came down").toBeGreaterThan(0);
		expect(count.away).toBeGreaterThan(12);
		expect(count.landed).toBe(count.away);
		expect(count.broke).toBeGreaterThan(4);
		// Four seconds on there's a good deal of it about yet, and all of it low.
		const after = seen();
		expect(after.length).toBeGreaterThan(10);
		expect(Math.max(...after.map((p) => p.y))).toBeLessThan(4.5);
		// (And nothing's told twice.)
		look();
		for (const kind of CLOUD_KINDS) expect(view.broken[kind]).toHaveLength(0);
	});
});
