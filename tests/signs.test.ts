import { describe, expect, it } from "vitest";
import { cityArena, type StructureDef } from "../src/content/city";
import { SIGNS } from "../src/content/signs";
import { type FrontRect, frontOf, SIGN_PLAN, type SignPlan, signPlans } from "../src/render/signPlans";

/**
 * The shops' signs: every one is somewhere it can be read, whole. Not
 * across a doorway (the Warehouse once read "AREHOUSE"), nor over a window
 * (whose frames and lit rooms showed through it).
 */

const city = cityArena();
const signed = Object.keys(SIGNS).map((name) => city.structures.find((s) => s.name === name) as StructureDef);

/** Where a sign is along its front, and up it. */
function rectOf(s: StructureDef, plan: SignPlan): FrontRect {
	const [x, y, z] = plan.corner;
	const a = (x - s.center.x) * plan.right[0] + (z - s.center.z) * plan.right[1];
	return { a, b: a + plan.size[0], y0: y, y1: y + plan.size[1] };
}
/** How far two are into each other (negative: apart). */
const into = (p: FrontRect, q: FrontRect) =>
	Math.min(Math.min(p.b, q.b) - Math.max(p.a, q.a), Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));

const brightness = (hex: number) => ((hex >> 16) * 0.3 + ((hex >> 8) & 255) * 0.59 + (hex & 255) * 0.11) / 255;

describe("shop signs", () => {
	it("are on buildings there are, a board on each and a sign down the front of those that have one", () => {
		for (const [i, name] of Object.keys(SIGNS).entries()) {
			const s = signed[i] as StructureDef;
			expect(s, name).toBeDefined();
			const keys = signPlans(s).map((p) => p.key);
			expect(keys, name).toEqual(SIGNS[name]?.down ? [name, `${name}:down`] : [name]);
		}
	});

	it("are whole: on the wall, clear of the doorway, of every window and of each other", () => {
		for (const s of signed) {
			const front = frontOf(s);
			// (Found where the building says they are: a shop has windows on its front, all but a stand open to the street.)
			expect(front.windows.length > 0, s.name).toBe(!s.open);
			expect(front.door !== null, s.name).toBe(s.inside !== null);
			const rects = signPlans(s).map((p) => rectOf(s, p));
			for (const r of rects) {
				expect(r.a, s.name).toBeGreaterThanOrEqual(-front.wide / 2);
				expect(r.b, s.name).toBeLessThanOrEqual(front.wide / 2);
				expect(r.y1, s.name).toBeLessThanOrEqual(s.height);
				if (front.door) expect(into(r, front.door), `${s.name}: across the door`).toBeLessThan(0);
				for (const w of front.windows) expect(into(r, w), `${s.name}: across a window`).toBeLessThan(0);
			}
			if (rects.length === 2) expect(into(rects[0] as FrontRect, rects[1] as FrontRect), s.name).toBeLessThan(0);
		}
	});

	it("are big enough to read, the board over the door", () => {
		for (const s of signed) {
			const front = frontOf(s);
			const [board, down] = signPlans(s).map((p) => rectOf(s, p));
			if (!board) throw new Error("no board");
			expect(board.y0, s.name).toBeGreaterThanOrEqual(SIGN_PLAN.lowest);
			// (With no wall to be on, it's on the edge of the roof.)
			if (s.open) expect(board.y0, s.name).toBeGreaterThanOrEqual(s.grid.wallTop);
			expect(board.y1 - board.y0, s.name).toBeGreaterThan(0.35);
			// (Wide enough for its letters: a third of a metre each.)
			const letters = (SIGNS[s.name]?.text ?? "").length;
			expect((board.b - board.a) / letters, s.name).toBeGreaterThan(0.33);
			if (front.door) {
				const middle = (front.door.a + front.door.b) / 2;
				expect(board.a, s.name).toBeLessThan(middle);
				expect(board.b, s.name).toBeGreaterThan(middle);
			}
			if (down) expect(down.y1 - down.y0, s.name).toBeGreaterThanOrEqual(SIGN_PLAN.least);
		}
	});

	it("light at night: pale letters on a dark board, or dark ones on a lit box", () => {
		for (const [name, sign] of Object.entries(SIGNS)) {
			const lights = brightness(sign.box ? sign.board : sign.ink);
			const dark = brightness(sign.box ? sign.ink : sign.board);
			expect(lights, name).toBeGreaterThan(0.6);
			expect(dark, name).toBeLessThan(0.4);
		}
	});
});
