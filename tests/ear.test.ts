import { PerspectiveCamera } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { defaultPair } from "../src/content/fighters";
import { EAR, heardAt, walled } from "../src/render/ear";
import { INTACT } from "../src/sim/destruction";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";

/** A camera at eye level, turned `yaw` round from looking along −z and tilted down a little, as in a fight. */
function camera(yaw: number, aspect = 16 / 9): PerspectiveCamera {
	const c = new PerspectiveCamera(50, aspect, 0.1, 500);
	c.position.set(12, 1.7, -7);
	c.rotation.set(-0.1, yaw, 0, "YXZ");
	c.updateMatrixWorld();
	return c;
}

/** A point this far from the camera, `round` degrees to the right of straight ahead. */
function point(c: PerspectiveCamera, yaw: number, round: number, far: number) {
	const a = yaw - (round * Math.PI) / 180;
	return { x: c.position.x - Math.sin(a) * far, y: 1, z: c.position.z - Math.cos(a) * far };
}

describe("where a sound is heard", () => {
	it("on the side it's on, all the way round the camera, and never in the other ear", () => {
		for (const yaw of [0, 0.7, 2.4, -1.9])
			for (let round = 0; round < 360; round += 15)
				for (const far of [3, 9, 30]) {
					const c = camera(yaw);
					const { pan, behind } = heardAt(point(c, yaw, round, far), c);
					const where = `${round}° round, ${far} m off, turned ${yaw}`;
					expect(Math.abs(pan), where).toBeLessThanOrEqual(0.85);
					if (round % 180 === 0) expect(Math.abs(pan), where).toBeLessThan(0.02);
					else if (round < 180) expect(pan, where).toBeGreaterThan(0.1);
					else expect(pan, where).toBeLessThan(-0.1);
					// (Straight to the side is neither, near enough.)
					if (round % 180 !== 90) expect(behind ?? false, where).toBe(round > 90 && round < 270);
				}
	});

	it("goes round smoothly: a step of a degree never jumps it across", () => {
		const c = camera(0.3);
		let last = heardAt(point(c, 0.3, 0, 6), c).pan;
		for (let round = 1; round <= 360; round++) {
			const { pan } = heardAt(point(c, 0.3, round, 6), c);
			expect(Math.abs(pan - last), `${round}° round`).toBeLessThan(0.05);
			last = pan;
		}
	});

	it("sits in front as it does on screen, and gets quieter further off", () => {
		const c = camera(0);
		const at = (round: number, far: number) => heardAt(point(c, 0, round, far), c);
		expect(at(10, 8).pan).toBeGreaterThan(0);
		expect(at(25, 8).pan).toBeGreaterThan(at(10, 8).pan);
		expect(at(0, 5).level).toBeGreaterThan(at(0, 25).level);
		expect(at(0, 300).level).toBeGreaterThan(0.3);
		// (Right on top of the camera, or nowhere at all: heard, in the middle.)
		const here = heardAt(c.position, c);
		expect(here.pan).toBeCloseTo(0);
		expect(here.level).toBe(1);
		expect(heardAt({ x: Number.NaN, y: 0, z: 0 }, c)).toMatchObject({ pan: 0, level: 1 });
	});

	it("gets duller further off, and no blow in a fight is touched by it", () => {
		const c = camera(0);
		const at = (far: number) => heardAt(point(c, 0, 0, far), c);
		// (The two of them are never further off than this while they're at it: see CHASE.maxDistance.)
		for (const far of [3, 6, 8]) expect(at(far).level).toBeCloseTo(1, 2);
		for (const far of [3, 8, 13]) expect(at(far).cut).toBeUndefined();
		expect(at(13).level).toBeGreaterThan(0.8);
		let last = at(14);
		for (const far of [20, 30, 45]) {
			const now = at(far);
			expect(now.level, `${far} m`).toBeLessThan(last.level);
			expect(now.cut, `${far} m`).toBeLessThan(last.cut ?? Number.POSITIVE_INFINITY);
			last = now;
		}
	});

	it("is hardly told apart shot by shot in a movie: near or far, it's much as loud", () => {
		const c = camera(0);
		const film = (far: number) => heardAt(point(c, 0, 0, far), c, false, EAR.film);
		// (From in close to right across the street, some 3 dB, and none of its edge gone.)
		expect(film(30).level / film(4).level).toBeGreaterThan(0.66);
		expect(film(20).cut).toBeUndefined();
		expect(film(30).cut).toBeGreaterThan(12000);
	});

	it("is quieter and duller behind a wall, wherever it is", () => {
		const c = camera(0.4);
		for (const round of [0, 40, 180])
			for (const far of [4, 12, 40]) {
				const open = heardAt(point(c, 0.4, round, far), c);
				const shut = heardAt(point(c, 0.4, round, far), c, true);
				expect(shut.level).toBeLessThan(0.6 * open.level);
				expect(shut.cut).toBeLessThan(1000);
				expect(shut.pan).toBe(open.pan);
			}
	});
});

describe("a wall between", () => {
	it("is one a sound can't get round: whole, and no column or doorway", () => {
		const ear = { x: 0, y: 1.7, z: 0 };
		const p = { x: 0, y: 1, z: 12 };
		/** A wall across the way, half way there, from one side to another, with a gap in it maybe. */
		const wall = (from: number, to: number, gap?: [number, number]) => (a: typeof ear, b: typeof ear) => {
			const x = a.x + (b.x - a.x) * ((6 - a.z) / (b.z - a.z));
			return b.z > 6 && x > from && x < to && !(gap && x > gap[0] && x < gap[1]);
		};
		expect(walled(wall(-9, 9), ear, p)).toBe(true);
		// A column, a stub of a wall, and a doorway a step to one side of the straight way there.
		expect(walled(wall(-0.3, 0.3), ear, p)).toBe(false);
		expect(walled(wall(-0.5, 9), ear, p)).toBe(false);
		expect(walled(wall(-9, 9, [0.5, 1.5]), ear, p)).toBe(false);
		// Whatever hits the near side of a wall is on this side of it.
		expect(walled(wall(-9, 9), ear, { x: 0, y: 1, z: 6.5 })).toBe(false);
		// (Nowhere at all, and right where they are.)
		expect(walled(wall(-9, 9), ear, { x: Number.NaN, y: 0, z: 0 })).toBe(false);
		expect(walled(wall(-9, 9), ear, ear)).toBe(false);
	});

	it("muffles what goes on in a building till somebody makes a hole in it", async () => {
		const arena = cityArena({ start: 0 });
		const sim = await Sim.create({ seed: 1, fighters: defaultPair(), arena });
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		try {
			const between = d.between.bind(d);
			// A plain stretch of outside wall at street level, with room behind it and the street in front.
			let found = 0;
			for (let i = 0; i < d.count && found < 6; i++) {
				const c = d.def(i);
				if (c.kind !== "wall" || d.state(i) !== INTACT || c.center.y > 1) continue;
				const out = Math.min(c.half.x, c.half.z) === c.half.x ? { x: 1, z: 0 } : { x: 0, z: 1 };
				for (const side of [1, -1]) {
					const ear = { x: c.center.x + out.x * 5 * side, y: 1.7, z: c.center.z + out.z * 5 * side };
					const inside = { x: c.center.x - out.x * 3 * side, y: 1, z: c.center.z - out.z * 3 * side };
					const near = { x: c.center.x + out.x * 0.7 * side, y: 1, z: c.center.z + out.z * 0.7 * side };
					// (Only where that wall is all there is in the way: nothing in front of it, and nothing past it.)
					if (!walled(between, ear, inside) || between(ear, near)) continue;
					const past = { x: c.center.x - out.x * 0.7 * side, y: 1.2, z: c.center.z - out.z * 0.7 * side };
					if (between(past, inside)) continue;
					d.smash(c.center, { x: -out.x * side, y: 0, z: -out.z * side }, 30, new Rng(1), 1.6);
					if (d.state(i) === INTACT) continue;
					expect(walled(between, ear, inside), `chunk ${i}, broken`).toBe(false);
					found++;
					break;
				}
			}
			expect(found).toBeGreaterThan(2);
		} finally {
			sim.dispose();
		}
	});
});
