import { describe, expect, it } from "vitest";
import * as maths from "../src/maths";
import { Rng } from "../src/sim/rng";

/** The simulation's own sums, against the browser's: near enough the same, and the same in the odd corners. */
describe("the simulation's own sums", () => {
	const rng = new Rng(7);
	const some = (from: number, to: number) => Array.from({ length: 4000 }, () => from + (to - from) * rng.next());
	/** No further apart than a few of the last digits a number of that size has. */
	const same = (mine: number, theirs: number, of: string) => {
		const off = Math.abs(mine - theirs) / Math.max(1, Math.abs(theirs));
		if (!(off < 1e-15 * 4)) throw new Error(`${of}: ${mine} for ${theirs}`);
	};

	it("come to what the browser's do, to the last few digits", () => {
		for (const x of [...some(-7, 7), ...some(-4000, 4000), 0, Math.PI, Math.PI / 2, -Math.PI / 4]) {
			same(maths.sin(x), Math.sin(x), `sin ${x}`);
			same(maths.cos(x), Math.cos(x), `cos ${x}`);
			same(maths.atan(x), Math.atan(x), `atan ${x}`);
		}
		for (const x of [...some(-1.2, 1.2), 0.5, 1]) same(maths.tan(x), Math.tan(x), `tan ${x}`);
		for (const x of [...some(-1, 1), -1, 0, 1]) {
			same(maths.asin(x), Math.asin(x), `asin ${x}`);
			same(maths.acos(x), Math.acos(x), `acos ${x}`);
		}
		const [a, b, c] = [some(-40, 40), some(-40, 40), some(-40, 40)];
		for (let i = 0; i < a.length; i++) {
			const [x, y, z] = [a[i], b[i], c[i]] as [number, number, number];
			same(maths.atan2(y, x), Math.atan2(y, x), `atan2 ${y} ${x}`);
			same(maths.hypot(x, y), Math.hypot(x, y), `hypot ${x} ${y}`);
			same(maths.hypot(x, y, z), Math.hypot(x, y, z), `hypot ${x} ${y} ${z}`);
			same(maths.exp(x / 4), Math.exp(x / 4), `exp ${x / 4}`);
			same(maths.log(Math.abs(x)), Math.log(Math.abs(x)), `log ${Math.abs(x)}`);
			same(maths.pow(Math.abs(x) / 40, 0.4 + Math.abs(y) / 20), (Math.abs(x) / 40) ** (0.4 + Math.abs(y) / 20), "pow");
			same(maths.cbrt(x), Math.cbrt(x), `cbrt ${x}`);
		}
	});

	it("agree with them on the sign of a nought, on whole powers, and where there's no answer", () => {
		for (const y of [0, -0, 1, -1]) {
			for (const x of [0, -0, 1, -1]) expect(maths.atan2(y, x), `${y}, ${x}`).toBe(Math.atan2(y, x));
		}
		expect(maths.sin(0)).toBe(0);
		expect(maths.cos(0)).toBe(1);
		expect(maths.hypot(3, 4)).toBe(5);
		expect([maths.pow(0.5, 3), maths.pow(2, -2), maths.pow(7, 0), maths.pow(0, 0.4), maths.pow(-3, 2)]).toEqual([
			0.125, 0.25, 1, 0, 9,
		]);
		expect(maths.exp(0)).toBe(1);
		expect(maths.exp(Number.NEGATIVE_INFINITY)).toBe(0);
		expect(maths.log(1)).toBe(0);
		expect(maths.log(0)).toBe(Number.NEGATIVE_INFINITY);
		for (const f of [maths.sin, maths.cos, maths.log, maths.exp]) expect(f(Number.NaN)).toBeNaN();
		expect(maths.log(-1)).toBeNaN();
		expect(maths.atan2(Number.NaN, 1)).toBeNaN();
	});
});
