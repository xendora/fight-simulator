import { afterEach, describe, expect, it } from "vitest";
import { Clearance } from "../src/anim/clearance";
import { BRICK, type CityDef, cityArena, storeys } from "../src/content/city";
import { TEAR } from "../src/content/power";
import { type Destruction, GONE, INTACT, LOOSE } from "../src/sim/destruction";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** A city fight with brickwork on, the fighters at the given spots and nobody in the street. */
async function city(a: [number, number], b: [number, number], seed = 1, brickwork = true): Promise<Sim> {
	const arena = cityArena({ brickwork });
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, seed });
	sims.push(sim);
	for (const p of sim.crowd?.people.slice(0, sim.crowd.street) ?? []) {
		p.x = 27;
		p.z = 27 - (p.look % 7) * 0.3;
		p.nature = "busy";
	}
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

function run(sim: Sim, ticks: number, p1: (t: number) => InputFrame = () => NEUTRAL): void {
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), NEUTRAL]);
		sim.drainEvents();
	}
}

const dest = (sim: Sim) => sim.destruction as Destruction;
const standing = (d: Destruction) => (i: number) => d.state(i) === INTACT;

/** The laid chunks of the Apartments' wall onto the plaza (its back wall, along x at z = −14.25). */
function plazaWall(d: Destruction): number[] {
	const out: number[] = [];
	for (let i = 0; i < d.brickFirst; i++) {
		const def = d.def(i);
		if (d.masonry?.laid(i) && Math.abs(def.center.z + 14.25) < 0.01) out.push(i);
	}
	return out;
}

/** Knock a hole in the Apartments' wall onto the plaza, from the plaza side. */
function knock(sim: Sim, at = { x: 19.4, y: 1.3, z: -14.25 }, speed = 12, hole?: number): number {
	return dest(sim).smash(at, { x: 0, y: 0, z: -1 }, speed, new Rng(3), hole);
}

describe("brickwork", () => {
	it("is off unless asked for: then brick walls break a chunk at a time, as ever", async () => {
		const sim = await city([0, -16], [3, -16], 1, false);
		const d = dest(sim);
		expect(d.masonry).toBeNull();
		expect(d.brickCount).toBe(0);
		knock(sim);
		for (let i = 0; i < d.count; i++) expect(d.parts(i)).toBeNull();
	});

	it("lays the walls of every brick building, and their courses line up with the painted ones", async () => {
		const plan = cityArena({ brickwork: true });
		const brick = plan.structures.filter((s) => s.palette === "brick");
		expect(brick.map((s) => s.name).sort()).toEqual(["Apartments", "Bookshop", "Corner shop", "Diner", "Warehouse"]);
		// (The wall is painted a storey of three rows to a tile: brick walls must have three rows to a storey.)
		for (const s of brick) expect(storeys(s.height).perStorey).toBe(3);
		const sim = await city([0, -16], [3, -16]);
		const d = dest(sim);
		let laid = 0;
		for (const s of brick) for (const c of s.chunks) if (c.kind === "wall" || c.kind === "window") laid++;
		expect(d.masonry?.laidCount).toBe(laid);
		// Windows are laid too (the brick round them); nothing else is.
		for (let i = 0; i < d.brickFirst; i++) {
			const kind = d.def(i).kind;
			const brickBuilding = d.structures[d.structureOf(i)]?.palette === "brick";
			expect(d.masonry?.laid(i)).toBe(brickBuilding && (kind === "wall" || kind === "window"));
		}
	});

	it("a blow takes out the bricks it reaches, not whole chunks, and leaves what's beyond it", async () => {
		const sim = await city([0, -16], [3, -16]);
		const d = dest(sim);
		const m = d.masonry;
		if (!m) throw new Error("no masonry");
		const point = { x: 19.4, y: 1.3, z: -14.25 };
		expect(knock(sim, point, 9)).toBeGreaterThan(0);
		let partial = 0;
		for (const i of plazaWall(d)) {
			const share = d.state(i) === INTACT ? m.share(i) : 0;
			if (share > 0 && share < 1) partial++;
			const def = d.def(i);
			const far = Math.hypot(def.center.x - point.x, def.center.y - point.y) - Math.hypot(def.half.x, def.half.y);
			// (Well beyond the blow, and above the steps a hole closes over in: untouched.)
			if (far > 2.6 || def.center.y < point.y - 2) {
				expect(d.state(i)).toBe(INTACT);
				expect(m.share(i)).toBe(1);
			}
		}
		expect(partial).toBeGreaterThanOrEqual(2);
		expect(d.brickCountLoose).toBeGreaterThan(10);
		expect(d.brickCountLoose).toBeLessThanOrEqual(BRICK.perBlow);
	});

	it("is laid in running bond: a brick on an odd course straddles two chunks and comes out of both", async () => {
		const sim = await city([0, -16], [3, -16]);
		const d = dest(sim);
		const m = d.masonry;
		if (!m) throw new Error("no masonry");
		knock(sim, { x: 19.4, y: 1.3, z: -14.25 }, 9);
		knock(sim, { x: 16.2, y: 5.4, z: -14.25 }, 8);
		const wall = plazaWall(d);
		let checked = 0;
		for (const a of wall) {
			const da = d.def(a);
			const b = wall.find((j) => {
				const db = d.def(j);
				return Math.abs(db.center.y - da.center.y) < 0.01 && Math.abs(db.center.x - da.center.x - 2 * da.half.x) < 0.01;
			});
			if (b === undefined || d.state(a) !== INTACT || d.state(b) !== INTACT) continue;
			const row = Math.round((da.center.y - da.half.y) / (2 * da.half.y));
			for (let c = 0; c < BRICK.courses; c++) {
				if (((row * BRICK.courses + c) & 1) === 0) continue;
				// The last half of one and the first of the next are one brick.
				expect(m.has(a, BRICK.halves - 1, c)).toBe(m.has(b, 0, c));
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(50);
	});

	it("a hole closes over in steps: no brick is left with nothing under it", async () => {
		const sim = await city([0, -16], [3, -16]);
		const d = dest(sim);
		const m = d.masonry;
		if (!m) throw new Error("no masonry");
		knock(sim, { x: 19.4, y: 1.3, z: -14.25 }, 14);
		expect(m.hanging(standing(d))).toBe(0);
		// Over the hole, each course reaches half a brick further in than the one under it: a stepped edge.
		run(sim, 120);
		expect(m.hanging(standing(d))).toBe(0);
	});

	it("what's left of a wall is solid, to fighters and the camera, and the hole is open", async () => {
		const sim = await city([0, -16], [3, -16]);
		const d = dest(sim);
		knock(sim, { x: 19.4, y: 1.3, z: -14.25 }, 14);
		// Through the middle of the hole, at chest height: nothing in the way to the far side of the wall.
		expect(sim.solidAlong({ x: 19.4, y: 0.2, z: -12 }, 0, -1, 4)).toBe(4);
		// Beside it, the wall is still there: what's left of it stops a ray at its face.
		const beside = sim.solidAlong({ x: 15.6, y: 0.2, z: -12 }, 0, -1, 4);
		// (The wall's face is at z = −14, 2 m off.)
		expect(beside).toBeGreaterThan(1.95);
		expect(beside).toBeLessThan(2.1);
		// And clearance knows the shape that's left: a point just inside the wall's face beside the hole is pushed out.
		// (Once the bricks that came out of the hole have come down out of it.)
		run(sim, 120);
		const clearance = new Clearance(sim.arena, d, sim.props ?? undefined);
		const out = { x: 0, y: 0, z: 0 };
		expect(clearance.pushOut({ x: 15.6, y: 1.2, z: -14.1 }, 0.1, out)).toBe(true);
		expect(clearance.pushOut({ x: 19.4, y: 1.2, z: -14.1 }, 0.1, out)).toBe(false);
	});

	it("loose bricks are bodies: they come down, lie on the ground, and there are never more than so many", async () => {
		const sim = await city([0, -16], [3, -16]);
		const d = dest(sim);
		for (const [x, y] of [
			[19.4, 1.3],
			[16.2, 1.3],
			[21.8, 4.2],
			[16.4, 4.6],
			[19.2, 7.6],
			[22, 1.2],
			[17.6, 10.2],
		] as const) {
			knock(sim, { x, y, z: -14.25 }, 16);
			run(sim, 20);
		}
		run(sim, 300);
		let lying = 0;
		const roof = (sim.arena as CityDef).structures.find((s) => s.name === "Apartments")?.height as number;
		for (let k = 0; k < d.brickCount; k++) {
			const i = d.brickFirst + k;
			if (d.state(i) !== LOOSE) continue;
			const y = d.now[i * 7 + 1] as number;
			// (On the ground or on each other: never in it. Or up on the roof, for what comes off the hut that stands there.)
			expect(y).toBeGreaterThan(0);
			if (y < 1 || (y > roof && y < roof + 1)) lying++;
		}
		expect(d.brickCountLoose).toBeLessThanOrEqual(BRICK.live);
		expect(d.brickCountLoose).toBeGreaterThan(BRICK.live / 2);
		expect(lying).toBeGreaterThan(d.brickCountLoose * 0.8);
	});

	it("a fighter walking through loose bricks shoves them aside", async () => {
		const sim = await city([19.4, -12.4], [3, -16]);
		const d = dest(sim);
		knock(sim, { x: 19.4, y: 1.3, z: -14.25 }, 9);
		run(sim, 180);
		const before = new Float32Array(d.now);
		// Walk out from the wall, back toward the plaza, through where they fell.
		run(sim, 90, () => makeInput(0, 1, 0));
		run(sim, 90, () => makeInput(0, -1, 0));
		let moved = 0;
		for (let k = 0; k < d.brickCount; k++) {
			const o = (d.brickFirst + k) * 7;
			if (
				Math.hypot((d.now[o] as number) - (before[o] as number), (d.now[o + 2] as number) - (before[o + 2] as number)) >
				0.05
			)
				moved++;
		}
		expect(moved).toBeGreaterThan(0);
	});

	it("a wall left with too little of itself goes altogether, and what it held comes down after", async () => {
		const sim = await city([0, -16], [3, -16]);
		const d = dest(sim);
		const m = d.masonry;
		if (!m) throw new Error("no masonry");
		knock(sim, { x: 19.4, y: 1.3, z: -14.25 }, 20);
		for (const i of plazaWall(d)) {
			if (d.state(i) === INTACT) expect(m.share(i)).toBeGreaterThanOrEqual(BRICK.keep);
		}
		expect(plazaWall(d).some((i) => d.state(i) === GONE)).toBe(true);
	});

	it("tearing through a brick wall leaves a hole they go through, in and out", async () => {
		// In the street beside the corner shop (brick now; its east wall is at x = −14), facing it.
		const sim = await city([-11.5, -17.2], [20, 20]);
		const [me] = sim.fighters;
		const whole = TEAR.startup + TEAR.frames + TEAR.recovery;
		run(sim, whole + 6, (t) => (t === 0 ? makeInput(-1, 0, Button.Tear) : NEUTRAL));
		expect(me.pos.x).toBeLessThan(-15);
		expect(Math.abs(me.pos.z + 17.2)).toBeLessThan(0.3);
		expect(dest(sim).brickCountLoose).toBeGreaterThan(0);
		run(sim, TEAR.rest, () => NEUTRAL);
		run(sim, whole + 6, (t) => (t === 0 ? makeInput(-1, 0, Button.Tear) : NEUTRAL));
		expect(me.pos.x).toBeLessThan(-23);
	});

	it("a window is one piece: a blow that reaches it breaks all of it, the brick round it comes out a brick at a time, and what's over it stands", async () => {
		const sim = await city([0, -16], [3, -16]);
		const d = dest(sim);
		const m = d.masonry;
		if (!m) throw new Error("no masonry");
		// The apartments' plaza wall: windows in every other column (x = 16, 18, 20, 22) on rows 1 and 2.
		const at = (x: number, y: number) =>
			plazaWall(d).find(
				(i) => Math.abs(d.def(i).center.x - x) < 0.01 && Math.abs(d.def(i).center.y - y) < 0.01,
			) as number;
		const lower = at(18, 1.5);
		const upper = at(18, 2.5);
		const over = at(18, 3.5);
		expect(d.def(lower).kind).toBe("window");
		expect(m.paneBroken(lower)).toBe(false);
		// A small blow on the glass low down: the whole window goes, up into the chunk over it, and no brick does.
		knock(sim, { x: 18, y: 1.6, z: -14.25 }, 12, 0.15);
		expect(m.paneBroken(lower)).toBe(true);
		expect(m.paneBroken(upper)).toBe(true);
		// Both its chunks still stand, as the brick round the opening.
		for (const i of [lower, upper]) {
			expect(d.state(i)).toBe(INTACT);
			expect(m.share(i)).toBe(1);
			expect(d.parts(i)).not.toBeNull();
		}
		// A small blow at its side: the brick of the jamb comes out a brick at a time.
		knock(sim, { x: 17.6, y: 1.6, z: -14.25 }, 12, 0.3);
		expect(d.state(lower)).toBe(INTACT);
		expect(m.share(lower)).toBeLessThan(1);
		expect(m.share(lower)).toBeGreaterThan(0.6);
		// Over it, the lintel holds: the row above is all there.
		expect(m.share(over)).toBe(1);
		expect(m.hanging(standing(d))).toBe(0);
		// And a window next door is untouched.
		expect(m.paneBroken(at(22, 1.5))).toBe(false);
	});

	it("a wall with bricks out of it falls as what's left of it, and lands as bricks", async () => {
		const sim = await city([0, -16], [3, -16]);
		const d = dest(sim);
		const m = d.masonry;
		if (!m) throw new Error("no masonry");
		// A few bricks out of a wall high up on the apartments' plaza side.
		knock(sim, { x: 15, y: 7.3, z: -14.25 }, 12, 0.35);
		run(sim, 5);
		const wall = plazaWall(d);
		const broken = wall.find((i) => d.state(i) === INTACT && d.parts(i) !== null && d.def(i).kind === "wall");
		if (broken === undefined) throw new Error("no wall with bricks out of it");
		const def = d.def(broken);
		const whole = wall.find(
			(i) =>
				d.state(i) === INTACT &&
				d.parts(i) === null &&
				d.def(i).kind === "wall" &&
				Math.abs(d.def(i).center.y - def.center.y) < 0.01 &&
				Math.abs(d.def(i).center.x - def.center.x) < 1.5,
		);
		if (whole === undefined) throw new Error("no whole wall beside it");
		const shape = d.parts(broken)?.length ?? 0;
		// The two come away together, as a section.
		(d as unknown as { drop(chunks: number[], rng: Rng): void }).drop([broken, whole], new Rng(2));
		expect(d.joined(broken)).toBe(true);
		expect(d.joined(whole)).toBe(true);
		// Falling, the broken one is still the shape it was (what's drawn and what's solid).
		expect(d.parts(broken)?.length).toBe(shape);
		const bricks = d.brickCountLoose;
		let landed = false;
		for (let t = 0; t < 240 && !landed; t++) {
			run(sim, 1);
			landed = !d.joined(broken);
		}
		expect(landed).toBe(true);
		// It broke up into its bricks where it landed; the whole one is a lump of rubble.
		expect(d.state(broken)).toBe(GONE);
		expect(d.brickCountLoose).toBeGreaterThan(bricks);
		expect(d.state(whole)).toBe(LOOSE);
		// And nothing lies about that is a broken wall drawn whole.
		for (let i = 0; i < d.brickFirst; i++) {
			if (d.state(i) === LOOSE && !d.joined(i) && m.laid(i)) expect(d.parts(i)).toBeNull();
		}
	});

	it("replays exactly, bricks and all", async () => {
		const play = async () => {
			const sim = await city([17, -12.6], [21, -12.6], 4);
			const inputs = (t: number) => (t % 40 < 20 ? makeInput(0, -1, t % 40 === 5 ? Button.Kick : 0) : NEUTRAL);
			knock(sim, { x: 19.4, y: 1.3, z: -14.25 }, 14);
			run(sim, 300, inputs);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});
