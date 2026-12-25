import type * as THREE from "three/webgpu";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { PLATE_NUMBERS } from "../src/content/plates";
import type { CarModel } from "../src/render/carModel";
import { ON_DOORS, plateCell } from "../src/render/carPlates";
import { useLook } from "../src/render/look";
import { PropView } from "../src/render/propView";
import type { Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";

let sim: Sim;
beforeAll(async () => {
	standInCanvas();
	useLook("gritty");
	sim = await Sim.create({ arena: cityArena(), seed: 1 });
});
afterAll(() => sim.dispose());

describe("number plates", () => {
	it("are numbers as they come, no two alike, and none of them spells anything", () => {
		expect(new Set(PLATE_NUMBERS).size).toBe(PLATE_NUMBERS.length);
		for (const number of PLATE_NUMBERS) expect(number).toMatch(/^[A-Z]{2}\d\d [B-DF-HJ-NP-TV-Z]{3}$/);
	});

	it("are all on the one sheet, none of them over another", () => {
		const cells = PLATE_NUMBERS.map((_, k) => plateCell(k));
		for (const [k, c] of cells.entries()) {
			for (const [from, size] of [
				[c.x, c.z],
				[c.y, c.w],
			] as const) {
				expect(from).toBeGreaterThanOrEqual(0);
				expect(from + size).toBeLessThanOrEqual(1);
			}
			for (const d of cells.slice(k + 1)) {
				const apart = Math.max(Math.abs(c.x - d.x) - c.z, Math.abs(c.y - d.y) - c.w);
				expect(apart).toBeGreaterThan(-1e-9);
			}
		}
	});

	it("have the word on the police's doors under them, clear of them all", () => {
		const low = Math.min(...PLATE_NUMBERS.map((_, k) => plateCell(k).y));
		expect(ON_DOORS.y).toBeGreaterThanOrEqual(0);
		expect(ON_DOORS.y + ON_DOORS.w).toBeLessThan(low);
		expect([ON_DOORS.x, ON_DOORS.x + ON_DOORS.z]).toEqual([0, 1]);
	});

	it("are each car's own, but for the two halves of one cut in two, which have the same", () => {
		const props = sim.props as Props;
		const view = new PropView(props);
		const { meshes } = view as unknown as { meshes: { car?: CarModel }[] };
		const own: number[] = [];
		let halves = 0;
		for (const [i, { car }] of meshes.entries()) {
			if (!car) continue;
			const whole = props.cutFrom(i);
			if (whole < 0) own.push(car.number);
			else {
				halves++;
				expect(car.number).toBe(meshes[whole]?.car?.number);
			}
			// (And it's what its paint draws.)
			const paint = (car as unknown as { paint: THREE.Material }).paint;
			expect(paint.userData.plate).toEqual(plateCell(car.number));
		}
		expect(own.length).toBeGreaterThan(10);
		expect(halves).toBe(own.length);
		expect(new Set(own).size).toBe(own.length);
		// (No more cars than there are numbers for.)
		expect(Math.max(...own)).toBeLessThan(PLATE_NUMBERS.length);
	});
});
