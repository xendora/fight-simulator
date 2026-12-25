import { describe, expect, it } from "vitest";
import { Paving, type StoneKind } from "../src/anim/paving";
import { PAVING_DAMAGE, PavingDamage, STAGE, type StoneState } from "../src/anim/pavingDamage";
import { Terrain } from "../src/anim/terrain";
import { cityArena, footprints } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { HEAT } from "../src/content/heat";
import { PROP_SPECS } from "../src/content/props";
import { heatOver } from "../src/heat";
import { blowUnder, type Dig, GROUND_MARKS, type GroundImpact, groundImpacts } from "../src/render/groundImpacts";
import type { SimEvent } from "../src/sim/events";
import { createFighter, type FighterState } from "../src/sim/fighter";

/**
 * Wherever an impact raises dust off the street, the street under it takes
 * it too: the small ones crack the stone they land on (and add up), the big
 * ones dig and break the stones round them.
 */

const city = cityArena();
const paving = new Paving(city);

/** A spot well inside ground of a kind (every stone within `room` of it the same kind). */
function spotOf(kind: StoneKind, room = 2): { x: number; z: number } {
	for (let z = -26; z < 26; z += 0.5) {
		for (let x = -26; x < 26; x += 0.5) {
			let all = true;
			for (let a = 0; a < 16 && all; a++) {
				const ang = (a / 16) * Math.PI * 2;
				for (const r of [0, room / 2, room]) {
					if (paving.kindAt(x + Math.cos(ang) * r, z + Math.sin(ang) * r) !== kind) all = false;
				}
			}
			if (all) return { x, z };
		}
	}
	throw new Error(`no ${kind} ground`);
}

/** A spot on a kerb stone. */
function kerbSpot(): { x: number; z: number } {
	for (let z = -26; z < 26; z += 0.05) {
		for (let x = -26; x < 26; x += 0.5) if (paving.kindAt(x, z) === "kerb") return { x, z };
	}
	throw new Error("no kerb");
}

const fresh = () => {
	const terrain = new Terrain(city.halfSize, footprints(city.structures));
	return new PavingDamage(paving, terrain, undefined, footprints(city.structures));
};

/** Something has visibly happened to it: cracked across, or out of true. */
const shows = (s: StoneState) => s.stage > STAGE.place || s.crack > 0.01;

const KINDS = ["sett", "flag", "plaza"] as const;
const spots = { sett: spotOf("sett"), flag: spotOf("flag"), plaza: spotOf("plaza", 3), kerb: kerbSpot() };

describe("a small impact on the street", () => {
	it("cracks the stone it lands on (knocks a sett loose), however small, and breaks nothing", () => {
		for (const kind of [...KINDS, "kerb"] as const) {
			for (const size of [0, 0.5, 1]) {
				const at = spots[kind];
				const d = fresh();
				d.mark(at.x, at.z, size);
				const under = d.stateAt(at.x, at.z) as StoneState;
				expect(under, `${kind} ${size}`).toBeDefined();
				if (kind === "sett") expect(under.stage).toBe(STAGE.rocked);
				else expect(under.crack, `${kind} ${size}`).toBeGreaterThan(0.1);
				for (const s of d.stones.values()) {
					expect(s.stage, `${kind} ${size}`).toBeLessThanOrEqual(STAGE.rocked);
				}
				expect(d.pieces.length).toBe(0);
			}
		}
	});

	it("the smallest touches a stone or two (a few setts), no more", () => {
		for (const kind of KINDS) {
			const at = spots[kind];
			const d = fresh();
			d.mark(at.x, at.z, 0);
			const seen = [...d.stones.values()].filter(shows).length;
			expect(seen, kind).toBeGreaterThanOrEqual(1);
			expect(seen, kind).toBeLessThanOrEqual(kind === "sett" ? 6 : 2);
		}
	});

	it("does more the bigger it is", () => {
		for (const kind of KINDS) {
			const at = spots[kind];
			const small = fresh();
			small.mark(at.x, at.z, 0);
			const big = fresh();
			big.mark(at.x, at.z, 1);
			const total = (d: PavingDamage) => [...d.stones.values()].reduce((n, s) => n + s.level, 0);
			expect(total(big), kind).toBeGreaterThan(total(small) * 1.5);
		}
	});

	it("adds up, one on another in one place: cracked more, then rocked, then broken", () => {
		for (const kind of ["flag", "plaza"] as const) {
			const at = spots[kind];
			const d = fresh();
			let crack = 0;
			let rockedBy = 0;
			let brokenBy = 0;
			for (let k = 1; k <= 12; k++) {
				d.mark(at.x, at.z, 0);
				const s = d.stateAt(at.x, at.z) as StoneState;
				expect(s.crack, kind).toBeGreaterThanOrEqual(crack);
				crack = s.crack;
				if (!rockedBy && s.stage >= STAGE.rocked) rockedBy = k;
				if (!brokenBy && s.stage >= STAGE.shattered) brokenBy = k;
			}
			// (A second cracks it again; a few rock it; more break it.)
			expect(rockedBy, kind).toBeGreaterThanOrEqual(2);
			expect(rockedBy, kind).toBeLessThanOrEqual(4);
			expect(brokenBy, kind).toBeGreaterThan(rockedBy);
			expect(brokenBy, kind).toBeLessThanOrEqual(8);
		}
		// Setts: knocked loose, then sunk, then popped out.
		const at = spots.sett;
		const d = fresh();
		for (let k = 0; k < 10; k++) d.mark(at.x, at.z, 0);
		expect((d.stateAt(at.x, at.z) as StoneState).stage).toBeGreaterThanOrEqual(STAGE.shattered);
	});

	it("is never hard enough to heave a slab up", () => {
		expect(PAVING_DAMAGE.mark.power[1]).toBeLessThan(PAVING_DAMAGE.heave.from);
	});

	it("cracks the same stones the same way every time", () => {
		const run = () => {
			const d = fresh();
			const at = spots.flag;
			for (let k = 0; k < 9; k++) d.mark(at.x + (k % 3) * 0.37, at.z + Math.floor(k / 3) * 0.29, k / 8, 1, -2);
			return [...d.stones.values()].map((s) => `${s.key}:${s.stage}:${s.crack.toFixed(5)}:${s.dir}`).join("|");
		};
		expect(run()).toBe(run());
	});
});

describe("the ground under the fight's dust", () => {
	const [kestrel, basalt] = heroes();
	const pair = (): FighterState[] => {
		const a = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
		const b = createFighter(1, basalt, { x: 0, y: 0, z: 1.2 }, Math.PI);
		a.grounded = true;
		b.grounded = true;
		return [a, b];
	};
	const P = { x: 0, y: 1.2, z: 1.2 };
	const hit = (strength: number, move = "jab"): SimEvent =>
		({
			type: "hit",
			tick: 1,
			attacker: 0,
			victim: 1,
			move,
			damage: 10,
			counter: false,
			launch: false,
			combo: 1,
			comboDamage: 10,
			point: P,
			strength,
		}) as SimEvent;
	const impacts = (events: SimEvent[], heat: number, fighters = pair(), stood = [0, 0]): GroundImpact[] =>
		groundImpacts(events, fighters, stood, heat);

	it("a light blow cracks the ground under it exactly when it raises dust: with the fight hot enough", () => {
		expect(impacts([hit(0.2)], 0)).toEqual([]);
		expect(impacts([hit(0.2)], HEAT.from.dust)).toEqual([]);
		const heat = 0.3;
		const got = impacts([hit(0.2)], heat);
		expect(got.length).toBe(1);
		const g = got[0] as GroundImpact;
		expect(g.kind).toBe("crack");
		// The size of its dust (see `GameView.stir`), under whoever took it.
		const under = blowUnder(hit(0.2), pair(), [0, 0]);
		expect(g.kind === "crack" && g.size).toBeCloseTo(heatOver(heat, HEAT.from.dust) * (under?.power ?? 0), 6);
		expect(g.x).toBeCloseTo(0);
		expect(g.z).toBeCloseTo(1.2);
	});

	it("a heavy blow cracks the ground under their feet with the ring of dust it raises, hot or not", () => {
		const got = impacts([hit(0.8, "uppercut")], 0);
		expect(got.map((g) => g.kind)).toEqual(["crack"]);
		// Hot enough, it breaks the paving.
		expect(impacts([hit(0.8, "uppercut")], 1).map((g) => g.kind)).toEqual(["dig"]);
		// (But not in the air, too high up.)
		const up = pair();
		(up[1] as FighterState).grounded = false;
		(up[1] as FighterState).airTicks = 20;
		(up[1] as FighterState).pos.y = 3;
		expect(impacts([hit(0.8, "uppercut")], 0, up)).toEqual([]);
	});

	it("nothing on the street under a fight upstairs", () => {
		const up = pair();
		for (const f of up) f.pos.y = 3.2;
		expect(impacts([hit(0.9, "uppercut")], 1, up, [3.2, 3.2])).toEqual([]);
		const land: SimEvent = { type: "land", tick: 1, who: 0, point: { x: 0, y: 3.2, z: 0 }, strength: 0.1 };
		expect(impacts([land], 1, up, [3.2, 3.2])).toEqual([]);
	});

	it("asked about what's upstairs, finds the same impacts on a floor up there, each at its height, and none in the street", () => {
		const up = pair();
		for (const f of up) f.pos.y = 3.3;
		const above = (events: SimEvent[], heat: number, fighters = up, stood = [3.3, 3.3]) =>
			groundImpacts(events, fighters, stood, heat, [], true);
		const at = { x: 1, y: 3.3, z: 2 };
		const cases: [SimEvent, GroundImpact["kind"]][] = [
			[{ type: "dash", tick: 1, who: 0, point: at, dirX: 0, dirZ: 1, far: 4 }, "crack"],
			[{ type: "recover", tick: 1, who: 0, how: "roll", point: at }, "crack"],
			[{ type: "land", tick: 1, who: 0, point: at, strength: 0.1 }, "crack"],
			[{ type: "land", tick: 1, who: 0, point: at, strength: 0.6 }, "dig"],
			[{ type: "slam", tick: 1, point: at, strength: 0.5 }, "dig"],
			[{ type: "stompImpact", tick: 1, who: 0, point: at, power: 0.5, radius: 3 }, "dig"],
			[{ type: "faultRun", tick: 1, who: 0, point: at, dirX: 0, dirZ: 1, strength: 0.5, last: false }, "dig"],
			[{ type: "clapLands", tick: 1, who: 0, point: at, dirX: 0, dirZ: 1, strength: 0.5 }, "dig"],
			[{ type: "knockdown", tick: 1, who: 0 }, "dig"],
			[{ type: "explosion", tick: 1, prop: 0, point: at, radius: 5, power: 1, by: null }, "dig"],
		];
		for (const [e, kind] of cases) {
			const got = above([e], 0);
			expect(
				got.map((g) => g.kind),
				e.type,
			).toEqual([kind]);
			expect((got[0] as GroundImpact).y, e.type).toBeCloseTo(3.3, 6);
			// (And the street's own, asked about the same, has none of it.)
			expect(impacts([e], 0, up, [3.3, 3.3]), e.type).toEqual([]);
		}
		// A blow raises dust, and so cracks the floor, as on the street.
		expect(above([hit(0.2)], 0.3).map((g) => g.kind)).toEqual(["crack"]);
		expect(above([hit(0.8, "uppercut")], 1).map((g) => g.kind)).toEqual(["dig"]);
		// Nothing upstairs from what happens in the street, nor from a boundary wall.
		const wall: SimEvent = {
			type: "wallCrack",
			tick: 1,
			point: { x: 1, y: 1.4, z: 2 },
			normal: { x: 0, y: 0, z: 1 },
			strength: 0.3,
		};
		expect(above([hit(0.8, "uppercut"), wall], 1, pair(), [0, 0])).toEqual([]);
	});

	it("every other dust off the street has its ground impact, small or big as the dust", () => {
		const at = { x: 1, y: 0, z: 2 };
		const cases: [SimEvent, GroundImpact["kind"], number?][] = [
			[{ type: "dash", tick: 1, who: 0, point: at, dirX: 0, dirZ: 1, far: 4 }, "crack", GROUND_MARKS.pushOff],
			[{ type: "recover", tick: 1, who: 0, how: "roll", point: at }, "crack", GROUND_MARKS.roll],
			[{ type: "lashHauled", tick: 1, who: 1, victim: 0, point: at, short: false }, "crack", GROUND_MARKS.pushOff],
			[{ type: "land", tick: 1, who: 0, point: at, strength: 0 }, "crack", GROUND_MARKS.land.size[0]],
			[{ type: "land", tick: 1, who: 0, point: at, strength: 0.2 }, "crack"],
			[{ type: "land", tick: 1, who: 0, point: at, strength: 0.6 }, "dig"],
			[{ type: "collapse", tick: 1, point: at, chunks: 2, landed: true, strength: 0.1 }, "crack"],
			[{ type: "collapse", tick: 1, point: at, chunks: 9, landed: true, strength: 0.6 }, "dig"],
			[
				{ type: "wallCrack", tick: 1, point: { x: 1, y: 1.4, z: 2 }, normal: { x: 0, y: 0, z: 1 }, strength: 0.3 },
				"crack",
			],
			// (An awning off a shop, and a tank off a roof.)
			[{ type: "fittingLand", tick: 1, point: at, made: "canvas", strength: 0.1, by: 0 }, "crack"],
			[{ type: "fittingLand", tick: 1, point: at, made: "wood", strength: 1, by: 0 }, "dig"],
			[{ type: "slam", tick: 1, point: at, strength: 0.5 }, "dig"],
			[{ type: "stompImpact", tick: 1, who: 0, point: at, power: 0.5, radius: 3 }, "dig"],
			[{ type: "faultRun", tick: 1, who: 0, point: at, dirX: 0, dirZ: 1, strength: 0.5, last: false }, "dig"],
			[{ type: "clapLands", tick: 1, who: 0, point: at, dirX: 0, dirZ: 1, strength: 0.5 }, "dig"],
			[{ type: "knockdown", tick: 1, who: 0 }, "dig"],
			[{ type: "ko", tick: 1, victim: 1, winner: 0 }, "dig"],
			[{ type: "explosion", tick: 1, prop: 0, point: at, radius: 5, power: 1, by: null }, "dig"],
		];
		for (const [e, kind, size] of cases) {
			const got = impacts([e], 0);
			expect(
				got.map((g) => g.kind),
				e.type,
			).toEqual([kind]);
			const g = got[0] as GroundImpact;
			if (size !== undefined && g.kind === "crack") expect(g.size, e.type).toBeCloseTo(size, 6);
		}
		// A heavier light landing cracks more.
		const light = (s: number) => {
			const g = impacts([{ type: "land", tick: 1, who: 0, point: at, strength: s }], 0)[0] as GroundImpact;
			return g.kind === "crack" ? g.size : 1;
		};
		expect(light(0.2)).toBeGreaterThan(light(0.05));
		// What comes off a wall lands at its foot, out from it.
		const foot = impacts(
			[{ type: "wallCrack", tick: 1, point: { x: 1, y: 1.4, z: 2 }, normal: { x: 0, y: 0, z: 1 }, strength: 0.3 }],
			0,
		)[0] as GroundImpact;
		expect(foot.z).toBeCloseTo(2 + GROUND_MARKS.wall.out);
		// A thunderclap scours the street in front of whoever's standing in it; from over it, nothing till it comes down.
		const clap = {
			type: "clap",
			tick: 1,
			who: 0,
			dirX: 0,
			dirZ: 1,
			power: 0.4,
			reach: 9,
			speed: 28,
			height: 2,
		} as const;
		const scoured = (y: number, down?: number) =>
			impacts([{ ...clap, point: { x: 1, y, z: 2 }, ...(down !== undefined && { down }) }], 0).length;
		expect([scoured(1.3) > 0, scoured(1.9, 0.8), scoured(2.6, 1.1)]).toEqual([true, 0, 0]);
		// A flip in the air raises no dust, and breaks nothing.
		expect(impacts([{ type: "recover", tick: 1, who: 0, how: "flip", point: { x: 0, y: 1.5, z: 0 } }], 0)).toEqual([]);
	});

	it("whatever blows up standing in the street leaves a hole and a burn under it, as wide as its blast", () => {
		// (A blast is at the middle of what blew up, so a van's is a metre up: not where feet are.)
		const kinds = Object.values(PROP_SPECS).filter((s) => s.explodes);
		expect(kinds.map((s) => s.kind).sort()).toEqual(["barrel", "bike", "car", "pump", "van"]);
		const blast = (y: number, radius: number): SimEvent => ({
			type: "explosion",
			tick: 1,
			prop: 0,
			point: { x: 1, y, z: 2 },
			radius,
			power: 1,
			by: null,
		});
		let last = 0;
		for (const s of kinds.sort((a, b) => (a.explodes?.radius ?? 0) - (b.explodes?.radius ?? 0))) {
			const radius = s.explodes?.radius ?? 0;
			const got = impacts([blast(s.half.y, radius)], 0);
			expect(
				got.map((g) => g.kind),
				s.kind,
			).toEqual(["dig"]);
			const g = got[0] as Dig;
			expect(g.depth, s.kind).toBeGreaterThan(0.3);
			expect(g.radius, s.kind).toBeGreaterThan(last);
			// The burn goes well past the hole's edge, and no further than the blast.
			expect(g.burn, s.kind).toBeGreaterThan(g.radius * 1.6);
			expect(g.burn, s.kind).toBeLessThanOrEqual(radius);
			last = g.radius;
			// (None of it upstairs.)
			expect(groundImpacts([blast(s.half.y, radius)], pair(), [0, 0], 0, [], true), s.kind).toEqual([]);
		}
		// One going off high in the air, or on a roof, leaves the street alone.
		expect(impacts([blast(3, 5)], 0)).toEqual([]);
		// And nothing else burns the ground.
		const slam: SimEvent = { type: "slam", tick: 1, point: { x: 1, y: 0, z: 2 }, strength: 1 };
		expect((impacts([slam], 1)[0] as Dig).burn).toBe(0);
	});

	it("a dash pushing off, hot enough, digs as before", () => {
		const e: SimEvent = { type: "dash", tick: 1, who: 0, point: { x: 0, y: 0, z: 0 }, dirX: 1, dirZ: 0, far: 4 };
		expect(impacts([e], 1).map((g) => g.kind)).toEqual(["dig"]);
	});
});
