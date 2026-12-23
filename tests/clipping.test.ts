import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Clearance } from "../src/anim/clearance";
import { POSES } from "../src/anim/poses";
import { ROCKED } from "../src/anim/reactions";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { bodyScale, heroes } from "../src/content/fighters";
import { neverClip, PLACES } from "./support/clipping";

/**
 * No part of a fighter is ever drawn inside the floor, a wall or a block.
 *
 * Every pose, every move and every transition between them must keep this.
 * New moves and poses are covered automatically: the fights below are two
 * attack-mode dummies using the whole move list (strings, charges, grabs,
 * throws, pounces, leg smashes, stomps, jumps, knockdowns, get-ups) in the
 * open, against a wall, in a corner and beside a block, every hero in turn
 * (`lineup`). The places are in `support/clipping.ts`, each group of them played
 * by a file of its own. If something isn't reached by the dummies, add a
 * scripted case to `clipping.moves.test.ts`.
 */

/** Authored poses may touch the floor, but not sink into it by more than this. */
const POSE_TOLERANCE = 0.01;

describe("no clipping", () => {
	it("a car cut in two is solid where it's still there, and nowhere else", () => {
		// What's left of a 2 m cube is its +x side; the cut runs a little off its middle.
		const half = {
			center: { x: 0, y: 1, z: 0 },
			half: { x: 1, y: 1, z: 1 },
			q: { x: 0, y: 0, z: 0, w: 1 },
			cut: { x: 1, y: 0, z: 0, d: 0.2 },
		};
		const c = new Clearance(testArena(), undefined, {
			solidBoxes: (out) => {
				out[0] = half;
				return 1;
			},
		});
		// (Read the moving solids, as fitting a body does.)
		const read = () => c.deepest(newJoints(), 1, { x: 30, y: 0, z: 30, yaw: 0, scale: 1 }, { x: 0, y: 0, z: 0 });
		read();
		const out = { x: 0, y: 0, z: 0 };
		// Where the other half was: nothing there now.
		expect(c.pushOut({ x: -0.7, y: 1, z: 0 }, 0.1, out)).toBe(false);
		// Just inside the cut: out through it, the short way (not across the whole box).
		expect(c.pushOut({ x: -0.1, y: 1, z: 0 }, 0.1, out)).toBe(true);
		expect(out.x).toBeCloseTo(-0.2, 5);
		expect(Math.abs(out.y) + Math.abs(out.z)).toBeLessThan(1e-9);
		// Deep in what's left, near its far side: out that side, as for any box.
		expect(c.pushOut({ x: 0.9, y: 1, z: 0 }, 0.1, out)).toBe(true);
		expect(out.x).toBeCloseTo(0.2, 5);
		// The cut the other way round: the other half, and the same spot is now inside it.
		half.cut = { x: -1, y: 0, z: 0, d: -0.2 };
		read();
		expect(c.pushOut({ x: -0.7, y: 1, z: 0 }, 0.1, out)).toBe(true);
		expect(c.pushOut({ x: 0.9, y: 1, z: 0 }, 0.1, out)).toBe(false);
	});

	it("a bare point, of no size, is found inside a solid as a ball is (the capes are checked by their points)", () => {
		const c = new Clearance(testArena(), undefined, {
			solidBoxes: (out) => {
				out[0] = { center: { x: 0, y: 1, z: 0 }, half: { x: 1, y: 1, z: 1 }, q: { x: 0, y: 0, z: 0, w: 1 } };
				return 1;
			},
		});
		c.deepest(newJoints(), 1, { x: 30, y: 0, z: 30, yaw: 0, scale: 1 }, { x: 0, y: 0, z: 0 });
		const out = { x: 0, y: 0, z: 0 };
		expect(c.pushOut({ x: 0.98, y: 1, z: 0 }, 0, out)).toBe(true);
		expect(out.x).toBeCloseTo(0.02, 5);
		expect(c.pushOut({ x: 1.001, y: 1, z: 0 }, 0, out)).toBe(false);
	});

	it("every authored pose stands clear of the floor, on either build", () => {
		const c = new Clearance(testArena());
		const j = newJoints();
		const bad: string[] = [];
		// (And every way a blow rocks them, at its most.)
		for (const [name, p] of Object.entries({ ...POSES, ...ROCKED })) {
			for (const def of heroes()) {
				// (Each pose by itself: nothing carried over from the last.)
				j.settled = false;
				solveSkeleton(p, def.look.bulk, j);
				const at = { x: 0, y: 0, z: 0, yaw: 0, scale: bodyScale(def) };
				const d = c.deepest(j, def.look.bulk, at, { x: 0, y: 0, z: 0 });
				if (d > POSE_TOLERANCE)
					bad.push(`${name} (${def.name}): ${c.deepestPart} ${(d * 100).toFixed(1)} cm into the floor`);
			}
		}
		expect(bad).toEqual([]);
	});

	it("every group of places has a file that fights there", () => {
		for (const group of Object.keys(PLACES)) {
			const file = new URL(`clipping.${group === "arena" ? "" : `${group}.`}test.ts`, import.meta.url);
			expect(readFileSync(file, "utf8"), group).toContain(`neverClip("${group}")`);
		}
	});

	neverClip("arena");
});
