import { afterEach, describe, expect, it } from "vitest";
import { libraryOf } from "../src/anim/library";
import { FOOT, onFloor, TOES } from "../src/anim/limbs";
import { MOVE_ANIMS, SOLES, sampleKeys, strikingLimb } from "../src/anim/moveAnims";
import { type Joints, newJoints, type Q, rotateBy, solveSkeleton } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { type FighterDef, heroes } from "../src/content/fighters";
import { MOVES, type MoveId } from "../src/content/moves";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { DrawnPair } from "./support/drawn";
import { everyone, posesOf } from "./support/everyone";

/** How the pieces of an arm and a leg are turned on their joints (src/anim/limbs.ts), and the feet on the shins. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const DEG = 180 / Math.PI;
const O = { x: 0, y: 0, z: 0 };
const less = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>) => a.x * b.x + a.y * b.y + a.z * b.z;
const unit = (a: Readonly<Vec3>): Vec3 => {
	const l = Math.hypot(a.x, a.y, a.z) || 1;
	return { x: a.x / l, y: a.y / l, z: a.z / l };
};
const between = (a: Readonly<Vec3>, b: Readonly<Vec3>) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * DEG;
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => ({
	x: a.y * b.z - a.z * b.y,
	y: a.z * b.x - a.x * b.z,
	z: a.x * b.y - a.y * b.x,
});
const way = (q: Readonly<Q>, x: number, y: number, z: number) => rotateBy(q, x, y, z, { ...O });

/** How far round its bone a limb's pad is from the outside of the bend (degrees); null for one as good as straight. */
function padOff(root: Vec3, mid: Vec3, end: Vec3, lower: Readonly<Q>, pad: 1 | -1): number | null {
	const u = unit(less(mid, root));
	const f = unit(less(end, mid));
	const d = dot(u, f);
	const out = { x: u.x - f.x * d, y: u.y - f.y * d, z: u.z - f.z * d };
	if (Math.hypot(out.x, out.y, out.z) < 0.33) return null;
	return between(unit(out), way(lower, 0, 0, pad));
}

const SIDES = ["L", "R"] as const;
/** The four pads of a body, how far off each is. */
const pads = (j: Readonly<Joints>) =>
	SIDES.flatMap((s) => [
		{ of: `elbow${s}`, off: padOff(j[`shoulder${s}`], j[`elbow${s}`], j[`fore${s}`], j[`qFore${s}`], 1) },
		{ of: `knee${s}`, off: padOff(j[`hip${s}`], j[`knee${s}`], j[`ankle${s}`], j[`qShin${s}`], -1) },
	]);
/** How far a foot is from square to its shin (degrees). */
const footOff = (j: Readonly<Joints>, s: "L" | "R") =>
	between(way(j[`qFoot${s}`], 0, 1, 0), unit(less(j[`knee${s}`], j[`ankle${s}`])));

describe("an elbow and a knee", () => {
	it("have their point on the outside of the bend, in every pose anybody has", () => {
		for (const def of everyone()) {
			for (const [name, pose] of posesOf(def)) {
				const j = solveSkeleton(pose, def.look.bulk, newJoints());
				for (const { of, off } of pads(j)) expect(off ?? 0, `${def.name} ${name} ${of}`).toBeLessThan(1);
			}
		}
	});
});

describe("a foot", () => {
	it("is never in the floor, and flat on it where a pose has it standing", () => {
		for (const def of everyone()) {
			for (const [name, pose] of posesOf(def)) {
				const j = solveSkeleton(pose, def.look.bulk, newJoints());
				for (const s of SIDES) {
					const ankle = j[`ankle${s}`];
					const what = `${def.name} ${name} ${s}`;
					if (ankle.y >= FOOT.down + FOOT.round) expect(onFloor(ankle, j[`qFoot${s}`]), what).toBe(true);
					// (Under a shin that's upright, and no higher than a foot is thick. Sat there with their ankles crossed,
					// nobody's standing on them: they lie on their sides.)
					const shin = unit(less(j[`knee${s}`], ankle));
					if (ankle.y < 0.081 && shin.y > 0.5 && j.pelvis.y > 0.3)
						expect(way(j[`qFoot${s}`], 0, 1, 0).y, what).toBeGreaterThan(0.99);
				}
			}
		}
	});

	it("lands a kick with what of it the kick says: the sole or the heel going in along the leg, or the instep", () => {
		for (const id of Object.keys(MOVES) as MoveId[]) {
			const move = MOVES[id];
			if (move.part !== "foot") continue;
			const s = strikingLimb(id) === "footL" ? "L" : "R";
			const at = sampleKeys(MOVE_ANIMS[id], move.startup).b;
			for (const def of everyone()) {
				const what = `${def.name}'s ${id}`;
				const pose = libraryOf(def.look).poses[at];
				const j = solveSkeleton(pose, def.look.bulk, newJoints());
				const toes = pose[`toes${s}`];
				// (A pose that says nothing of its foot has it hanging: nothing anybody kicks with.)
				expect(toes, what).not.toBe(TOES);
				expect(footOff(j, s), what).toBeCloseTo(Math.abs(toes), 0);
				if (SOLES.has(id)) expect(footOff(j, s), what).toBeLessThan(20);
			}
		}
	});
});

/** A fight between two of the AI, and what's drawn of it. */
async function fight(a: FighterDef, b: FighterDef, seed: number, ticks: number, look: (pair: DrawnPair) => void) {
	const sim = await Sim.create({ arena: testArena(), seed, fighters: [a, b] });
	sims.push(sim);
	const pair = new DrawnPair(sim, sim.arena);
	const ais = [new FighterAI(seed * 7, "normal", sim), new FighterAI(seed * 13, "normal", sim)] as const;
	const [p, q] = sim.fighters;
	for (let t = 0; t < ticks; t++) {
		sim.step([ais[0].think(p, q, sim.props ?? undefined), ais[1].think(q, p, sim.props ?? undefined)]);
		sim.drainEvents();
		for (const f of sim.fighters) f.hp = f.def.maxHp;
		pair.pose();
		look(pair);
	}
}

describe("in a fight", () => {
	it("no arm or leg goes over about itself between two frames, and feet go with their shins", async () => {
		const [kestrel, basalt, vesper] = heroes() as unknown as [FighterDef, FighterDef, FighterDef];
		const pieces = ["qArm", "qFore", "qThigh", "qShin"] as const;
		const over: Record<string, number> = {};
		const off = { elbow: 0, knee: 0, foot: 0, looks: 0 };
		for (const [n, [a, b]] of (
			[
				[kestrel, basalt],
				[vesper, kestrel],
				[basalt, vesper],
			] as const
		).entries()) {
			const last = new Map<string, { bone: Vec3; pad: Vec3 }>();
			await fight(a, b, 21 + n, 900, (pair) => {
				for (const i of [0, 1] as const) {
					const j = pair.joints[i];
					off.looks++;
					for (const { of, off: far } of pads(j)) if ((far ?? 0) > 30) off[of.startsWith("elbow") ? "elbow" : "knee"]++;
					for (const s of SIDES) {
						if (footOff(j, s) > 60) off.foot++;
						for (const piece of pieces) {
							// Which way its pad faces, against the body (a spin isn't the limb's own).
							const from = j.qBody;
							const back: Q = [-from[0], -from[1], -from[2], from[3]];
							const q = j[`${piece}${s}`];
							const bone = rotateBy(back, ...point(way(q, 0, 1, 0)), { ...O });
							const pad = rotateBy(back, ...point(way(q, 0, 0, 1)), { ...O });
							const key = `${i}${piece}${s}`;
							const was = last.get(key);
							last.set(key, { bone, pad });
							// (Only what's about its own length counts: a limb thrown across takes its pad along with it.)
							const along = was && carried(was.pad, was.bone, bone);
							if (along && turnedAbout(along, pad, bone) > 60) over[piece] = (over[piece] ?? 0) + 1;
						}
					}
				}
			});
		}
		const minutes = off.looks / 3600;
		// (It was 77 a minute for the upper arms, and 44 for the forearms.)
		for (const piece of pieces) expect((over[piece] ?? 0) / minutes, piece).toBeLessThan(3);
		expect(off.elbow / (2 * off.looks)).toBeLessThan(0.04);
		expect(off.knee / (2 * off.looks)).toBeLessThan(0.02);
		expect(off.foot / (2 * off.looks)).toBeLessThan(0.01);
	});
});

const point = (p: Readonly<Vec3>): [number, number, number] => [p.x, p.y, p.z];

/** What's square to `from`, taken along by the shortest way from there to `to`. */
function carried(p: Readonly<Vec3>, from: Readonly<Vec3>, to: Readonly<Vec3>): Vec3 {
	const n = cross(from, to);
	const a = cross(n, p);
	const b = cross(n, a);
	const k = 1 / Math.max(0.02, 1 + dot(from, to));
	return { x: p.x + a.x + b.x * k, y: p.y + a.y + b.y * k, z: p.z + a.z + b.z * k };
}

/** How far round `n` it is from one to the other, both square to it (degrees). */
const turnedAbout = (a: Readonly<Vec3>, b: Readonly<Vec3>, n: Readonly<Vec3>) =>
	Math.abs(Math.atan2(dot(n, cross(a, b)), dot(a, b))) * DEG;
