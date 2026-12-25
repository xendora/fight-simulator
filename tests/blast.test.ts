import * as THREE from "three/webgpu";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BLAST_LOOK } from "../src/content/blast";
import { BLOW_LIGHT } from "../src/content/heat";
import { PROP_SPECS } from "../src/content/props";
import { BlowLight } from "../src/render/blowLight";
import { Effects } from "../src/render/effects";
import { QUALITIES } from "../src/render/quality";
import type { Alight } from "../src/render/weather";
import { standInCanvas } from "./support/canvas";

/** Something blowing up lights the street, is as big as it hurts, and leaves smoke standing; and none of it strobes (see BLAST_LOOK). */

beforeAll(standInCanvas);

let n = 1;
beforeEach(() => {
	n = 1;
	vi.spyOn(Math, "random").mockImplementation(() => {
		n = (n * 16807) % 2147483647;
		return n / 2147483647;
	});
});
afterEach(() => {
	vi.restoreAllMocks();
});

const TICK = 1 / 60;
const EYE = new THREE.Vector3(0, 2, 12);
const HERE = { x: 0, y: 0.7, z: 0 };
const { car, van, barrel: drum, pump } = PROP_SPECS;
const wide = (spec: typeof car) => spec.explodes?.radius ?? 0;

describe("the light of a blast", () => {
	/** How bright it is on something `far` from it, m. */
	const at = (l: BlowLight, far: number) => {
		const c = new THREE.Color(0, 0, 0);
		l.near(HERE.x - far, HERE.y + BLAST_LOOK.light.up, HERE.z, c);
		return c.r;
	};

	it("lights a wall twice as far off as it hurts, all but, in orange; a blow doesn't get half so far", () => {
		const l = new BlowLight();
		l.strike(HERE.x, 0, HERE.z, EYE, 0xffffff, 1);
		l.update(0);
		expect(at(l, 9)).toBe(0);
		l.reset();
		expect(l.blast(HERE, wide(car), EYE, 1)).toBe(true);
		l.update(0);
		expect(at(l, 9)).toBeGreaterThan(0.05);
		expect(at(l, 4)).toBeGreaterThan(at(l, 9) * 3);
		expect(l.light.color.r).toBeGreaterThan(2 * l.light.color.g);
		// (And a petrol pump's goes further.)
		l.reset();
		l.blast(HERE, wide(pump), EYE, 1);
		l.update(0);
		expect(at(l, 13)).toBeGreaterThan(0);
	});

	it("dies down while the fireball burns, and is out a second or two after", () => {
		const l = new BlowLight();
		l.blast(HERE, wide(car), EYE, 1);
		const after: number[] = [];
		for (let i = 0; i < 180; i++) {
			l.update(TICK);
			after.push(l.light.intensity);
			if (i > 0) expect(l.light.intensity).toBeLessThanOrEqual(after[i - 1] as number);
		}
		const bright = after[0] as number;
		expect(after[35]).toBeLessThan(bright * 0.55);
		expect(after[35]).toBeGreaterThan(bright * 0.2);
		expect(after[150]).toBeLessThan(bright * 0.02);
	});

	/** As they come, one every so often, each a blast or a blow by turns: how often the light on the street jumps up in any one second. */
	const jumps = (every: number, blasts: (n: number) => boolean) => {
		const l = new BlowLight();
		const rises: number[] = [];
		let next = 0;
		let k = 0;
		for (let t = 0; t < 20; t += TICK) {
			const was = l.light.intensity;
			if (t >= next) {
				next += every;
				if (blasts(k++)) l.blast({ x: (k % 5) * 2, y: 0.7, z: 0 }, 5.5 + (k % 3), EYE, 1);
				else l.strike(k % 4, 0, 1, EYE, 0x35c8ff, 0.4 + 0.1 * (k % 6));
			}
			l.update(TICK);
			// (More than it may climb, coming up slowly.)
			const slow = BLAST_LOOK.light.swells.by * TICK * BLAST_LOOK.light.bright * 1.01;
			if (l.light.intensity > was + slow || l.light.intensity > was * 1.5 + slow) rises.push(t);
		}
		return Math.max(0, ...rises.map((t) => rises.filter((x) => x >= t && x < t + 1).length));
	};

	it("never strobes: no more than two flares a second, however many things go up, or blows come between", () => {
		for (const every of [0.05, 0.11, 0.18, 0.26, 0.34, 0.5]) {
			expect(
				jumps(every, () => true),
				`a blast every ${every} s`,
			).toBeLessThanOrEqual(2);
			expect(
				jumps(every, (k) => k % 3 === 0),
				`a blast in three, ${every} s apart`,
			).toBeLessThanOrEqual(2);
		}
	});

	it("just after a blow's flare it comes up out of the dark instead, slowly, and nothing flares again till it has rested", () => {
		const l = new BlowLight();
		expect(l.strike(HERE.x, 0, HERE.z, EYE, 0xffffff, 1)).toBe(true);
		for (let i = 0; i < 6; i++) l.update(TICK);
		expect(l.blast(HERE, wide(car), EYE, 1)).toBe(false);
		let was = 0;
		let top = 0;
		let waited = 0;
		for (; waited < 3; waited += TICK) {
			l.update(TICK);
			const { level } = l.flare;
			expect(level - was).toBeLessThanOrEqual(BLAST_LOOK.light.swells.by * TICK + 1e-9);
			was = level;
			top = Math.max(top, level);
			if (l.flare.free) break;
		}
		expect(top).toBeCloseTo(BLAST_LOOK.light.swells.to, 5);
		expect(waited).toBeGreaterThan(
			BLAST_LOOK.light.swells.to / BLAST_LOOK.light.swells.by + BLOW_LIGHT.rest - 3 * TICK,
		);
	});

	it("keeps the light till it's all but out, and then a blow has it back, as it was", () => {
		const l = new BlowLight();
		l.blast(HERE, wide(car), EYE, 1);
		for (let i = 0; i < 40; i++) l.update(TICK);
		const where = l.light.position.clone();
		expect(l.strike(6, 0, 6, EYE, 0x35c8ff, 1)).toBe(false);
		expect(l.light.position.equals(where)).toBe(true);
		for (let i = 0; i < 120; i++) l.update(TICK);
		expect(l.strike(6, 0, 6, EYE, 0x35c8ff, 1)).toBe(true);
		l.update(0);
		expect(l.light.intensity).toBeCloseTo(BLOW_LIGHT.bright, 5);
		expect(l.light.color.b).toBeGreaterThan(l.light.color.r);
	});
});

const camera = new THREE.PerspectiveCamera();
camera.position.set(0, 2, 14);

interface Bit {
	x: number;
	y: number;
	size: number;
}
/** What's drawn of the fireball, and of the smoke (each written so far under nought: see `Motes`). */
function drawn(effects: Effects, what: "sparks" | "dust"): Bit[] {
	const mesh = effects.group.getObjectByName(what) as THREE.InstancedMesh;
	const m = mesh.instanceMatrix.array;
	const { tint } = mesh.userData as { tint: Float32Array };
	const all: Bit[] = [];
	for (let i = 0; i < mesh.count; i++) {
		const k = (j: number) => m[i * 16 + j] as number;
		if ((tint[i * 4 + 3] as number) > -4) continue;
		all.push({ x: k(12), y: k(13), size: Math.hypot(k(0), k(1), k(2)) });
	}
	return all;
}
const run = (effects: Effects, seconds: number, each: (t: number) => void = () => {}) => {
	for (let t = 0; t < seconds; t += TICK) {
		effects.update(TICK, TICK, camera);
		each(t + TICK);
	}
};

describe("a fireball and its smoke", () => {
	/** How far across the fireball gets, and how long it burns. */
	const ball = (radius: number) => {
		const effects = new Effects();
		effects.blast(HERE, radius, true);
		let across = 0;
		let burns = 0;
		run(effects, 4, (t) => {
			const all = drawn(effects, "sparks");
			if (all.length === 0) return;
			burns = t;
			// (The cards' edges are bare: what's seen of one is about two thirds of it.)
			const reach = (way: 1 | -1) => Math.max(...all.map((b) => b.x * way + b.size * 0.33));
			across = Math.max(across, reach(1) + reach(-1));
		});
		return { across, burns };
	};

	it("is about as wide as a car's blast hurts, a drum's smaller and a pump's bigger, and burns for a second or two", () => {
		const [d, c, v, p] = [drum, car, van, pump].map((s) => ball(wide(s))) as [
			ReturnType<typeof ball>,
			ReturnType<typeof ball>,
			ReturnType<typeof ball>,
			ReturnType<typeof ball>,
		];
		expect(c.across).toBeGreaterThan(5);
		expect(c.across).toBeLessThan(9);
		expect(c.burns).toBeGreaterThan(1.1);
		expect(c.burns).toBeLessThan(2.2);
		expect(d.across).toBeLessThan(c.across * 0.9);
		expect(v.across).toBeGreaterThan(c.across * 1.05);
		expect(p.across).toBeGreaterThan(c.across * 1.2);
	});

	it("leaves a column of smoke still standing after five seconds, higher than a house's first floor, and gone after eleven", () => {
		const effects = new Effects();
		effects.blast(HERE, wide(car), true);
		run(effects, 5);
		const smoke = drawn(effects, "dust");
		expect(smoke.length).toBeGreaterThan(15);
		expect(Math.max(...smoke.map((b) => b.y))).toBeGreaterThan(6);
		expect(Math.min(...smoke.map((b) => b.y))).toBeLessThan(2);
		run(effects, 6);
		expect(drawn(effects, "dust")).toHaveLength(0);
	});

	it("what's burning smokes for as long as it burns, and stops", () => {
		const effects = new Effects();
		const wreck: Alight = { at: new THREE.Vector3(3, 0.5, 0), key: 4, level: 1, wavers: 1 };
		run(effects, 6, () => effects.burning([wreck], TICK));
		expect(drawn(effects, "dust").length).toBeGreaterThan(8);
		run(effects, 5);
		expect(drawn(effects, "dust")).toHaveLength(0);
		// (Fuel on the ground is the blast's own column: a second one on top of it would be twice as thick.)
		run(effects, 3, () => effects.burning([{ ...wreck, key: -7 }], TICK));
		expect(drawn(effects, "dust")).toHaveLength(0);
	});

	it("only so much smoke at once, however much goes up, and less on a lower graphics setting", () => {
		const most = (name: keyof typeof QUALITIES) => {
			const effects = new Effects();
			effects.share = QUALITIES[name].dust;
			const wrecks = Array.from({ length: 6 }, (_, i) => ({
				at: new THREE.Vector3(i * 4, 0.5, 0),
				key: i,
				level: 1,
				wavers: 1,
			}));
			let seen = 0;
			run(effects, 12, (t) => {
				if (Math.round(t / TICK) % 60 === 0) effects.blast({ x: t, y: 0.7, z: 0 }, 6, true);
				effects.burning(wrecks, TICK);
				for (const w of wrecks) effects.wisps?.(w.at, false);
				seen = Math.max(seen, drawn(effects, "dust").length);
			});
			return seen;
		};
		const [low, high] = [most("low"), most("high")];
		// (What a blast gives off at once comes whatever there is.)
		expect(high).toBeLessThanOrEqual(BLAST_LOOK.smoke.most * 1.35);
		expect(high).toBeGreaterThan(BLAST_LOOK.smoke.most * 0.6);
		expect(low).toBeLessThan(high * 0.6);
	});

	it("nothing's left of it for the next fight", () => {
		const effects = new Effects();
		effects.blast(HERE, wide(car), true);
		run(effects, 1);
		effects.clear();
		run(effects, 1);
		expect(drawn(effects, "dust")).toHaveLength(0);
		expect(drawn(effects, "sparks")).toHaveLength(0);
	});
});
