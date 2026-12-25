import { afterEach, describe, expect, it } from "vitest";
import { libraryOf } from "../src/anim/library";
import { jointOf, MOVE_ANIMS, sampleKeys, strikingLimb } from "../src/anim/moveAnims";
import { OWN } from "../src/anim/ownPoses";
import type { Pose } from "../src/anim/pose";
import { POSES } from "../src/anim/poses";
import { type Joints, newJoints, solveSkeleton } from "../src/anim/skeleton";
import { type FighterDef, heroes } from "../src/content/fighters";
import { MOVES, type MoveId } from "../src/content/moves";
import { plainArena } from "../src/content/plain";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { DrawnPair } from "./support/drawn";
import { everyone, flourishesOf } from "./support/everyone";

/**
 * Each of them moves in a way of their own (src/content/motion.ts, src/anim/library.ts): doing the same thing, no two are
 * drawn doing it alike. All of it is measured on the standard body, so being bigger is no difference.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** What tells people apart at a distance: where the head is, and the hands. */
const SEEN = ["head", "fistL", "fistR"] as const;
type Seen = Record<(typeof SEEN)[number], Vec3>;

/** What somebody's told to do, and what of it is looked at: their joints at each of these ticks. */
interface Doing {
	/** Their own buttons, by the tick; and the other one's, who's this far off. */
	mine?: (t: number) => InputFrame;
	theirs?: (t: number) => InputFrame;
	apart?: number;
	/** Something done to them, a moment in. */
	start?: (sim: Sim) => void;
	ticks: number;
	seen: (sim: Sim, t: number) => boolean;
}

const press =
	(at: number, button: number, x = 0, z = 0) =>
	(t: number) =>
		t === at ? makeInput(x, z, button) : NEUTRAL;
const action = (kind: string) => (sim: Sim) => sim.fighters[0].action.kind === kind;

const DOING: Record<string, Doing> = {
	standing: { ticks: 120, seen: (_, t) => t > 30 },
	running: { mine: () => makeInput(0, -1, 0), ticks: 90, seen: (_, t) => t > 40 },
	sprinting: { mine: () => makeInput(0, -1, Button.Dodge), ticks: 130, seen: (_, t) => t > 80 },
	"on their guard": { mine: () => makeInput(0, 0, Button.Block), ticks: 60, seen: (_, t) => t > 25 },
	"throwing a jab": { mine: press(30, Button.Punch), ticks: 60, seen: action("attack") },
	kicking: { mine: press(30, Button.Kick), ticks: 60, seen: action("attack") },
	"in the air": { mine: press(30, Button.Jump), ticks: 70, seen: (sim) => !sim.fighters[0].grounded },
	"coming down": {
		mine: press(30, Button.Jump),
		ticks: 110,
		seen: (sim, t) => t > 34 && sim.fighters[0].grounded && t < 95,
	},
	dodging: { mine: press(30, Button.Dodge, 1, 0), ticks: 60, seen: action("dodge") },
	"hit by a jab": { theirs: press(30, Button.Punch), apart: 1.2, ticks: 60, seen: action("hitstun") },
	dazed: { start: (sim) => setAction(sim.fighters[0], "stunned", 60), ticks: 60, seen: action("stunned") },
	"getting up": { start: (sim) => setAction(sim.fighters[0], "knockdown", 20), ticks: 90, seen: action("getup") },
};

/** Player 1 as `def`, doing that: how they were drawn, at each tick that's looked at. */
async function drawn(def: FighterDef, what: Doing): Promise<Joints[]> {
	const arena = plainArena();
	const apart = what.apart ?? 7;
	arena.spawns = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: apart },
	];
	// (Hit by the same hands, whoever they are.)
	const sim = await Sim.create({ arena, fighters: [def, heroes()[0] as FighterDef] });
	sims.push(sim);
	const pair = new DrawnPair(sim, sim.arena);
	const out: Joints[] = [];
	for (let t = 0; t < what.ticks; t++) {
		if (t === 5) what.start?.(sim);
		sim.step([what.mine?.(t) ?? NEUTRAL, what.theirs?.(t) ?? NEUTRAL]);
		sim.drainEvents();
		pair.pose();
		if (what.seen(sim, t)) out.push(structuredClone(pair.joints[0]) as Joints);
	}
	return out;
}

/** Where the head and the hands are while they're at it, one tick with another. */
function mean(js: readonly Joints[]): Seen {
	const out = {} as Seen;
	for (const name of SEEN) {
		const sum = { x: 0, y: 0, z: 0 };
		for (const j of js) for (const k of ["x", "y", "z"] as const) sum[k] += j[name][k] / js.length;
		out[name] = sum;
	}
	return out;
}
const apart = (a: Readonly<Vec3>, b: Readonly<Vec3>) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** The most any of what's looked at is from where the other has it (m). */
const unlike = (a: Seen, b: Seen) => Math.max(...SEEN.map((n) => apart(a[n], b[n])));

describe("how they move", () => {
	for (const [what, doing] of Object.entries(DOING)) {
		it(`is their own, ${what}`, async () => {
			const seen: [string, Seen][] = [];
			for (const def of heroes()) {
				const js = await drawn(def, doing);
				expect(js.length, `${def.name}, ${what}`).toBeGreaterThan(5);
				seen.push([def.name, mean(js)]);
			}
			for (const [i, [name, a]] of seen.entries())
				for (const [other, b] of seen.slice(i + 1))
					expect(unlike(a, b), `${name} and ${other}, ${what}`).toBeGreaterThan(0.05);
		});
	}
});

/** A pose's hands and feet, and the joint each puts there. */
const ENDS = [
	["handL", "fistL"],
	["handR", "fistR"],
	["footL", "ankleL"],
	["footR", "ankleR"],
] as const;
/** A pose as somebody's body has it. */
const solved = (p: Readonly<Pose>, def: FighterDef): Joints => solveSkeleton(p, def.look.bulk, newJoints());
const standing = (def: FighterDef) => solved(libraryOf(def.look).poses.guard, def);

describe("how they carry themselves", () => {
	it("is a named opponent's own, on whoever's body they have", () => {
		const all = everyone();
		for (const [i, a] of all.entries())
			for (const b of all.slice(i + 1))
				expect(unlike(standing(a), standing(b)), `${a.name} and ${b.name}`).toBeGreaterThan(0.05);
	});

	it("leaves what strikes where everybody has it, so it lands on its hitbox", () => {
		for (const def of everyone()) {
			for (const id of Object.keys(MOVES) as MoveId[]) {
				const at = sampleKeys(MOVE_ANIMS[id], MOVES[id].startup).b;
				const joint = jointOf(strikingLimb(id));
				const of = (p: Readonly<Pose>) => solved(p, def)[joint] as Vec3;
				const far = apart(of(libraryOf(def.look).poses[at]), of(POSES[at]));
				expect(far, `${def.name}'s ${id}`).toBeLessThan(0.012);
			}
		}
	});

	it("asks no arm or leg for more than it can reach, in the poses written for them", () => {
		for (const def of everyone()) {
			const own = libraryOf(def.look);
			const written = OWN[own.motion.ways](own.poses.guard);
			const poses = [
				["guard", own.poses.guard],
				["nearly done", own.spent],
				...Object.entries(written.poses),
				...written.climb,
				...flourishesOf(def),
			] as const;
			for (const [name, p] of poses) {
				// (On their back, where a hand is put turns with the body.)
				if (p.bodyPitch) continue;
				const j = solved(p, def);
				for (const [end, joint] of ENDS) {
					const [x, y, z] = p[end];
					expect(apart(j[joint], { x, y: y + p.lift, z }), `${def.name}, ${name}: ${end}`).toBeLessThan(0.02);
				}
			}
		}
	});

	it("has the same blow throw Basalt about less than the others", async () => {
		// How far a hook to the head takes it from where it was, against the hips. (Not by much: whoever it is, a blow
		// has to be seen to land on them. See blows.test.ts.)
		const thrown: number[] = [];
		for (const def of heroes()) {
			const js = await drawn(def, { ...DOING["hit by a jab"], ticks: 46, seen: (_, t) => t >= 30 } as Doing);
			const from = js[0] as Joints;
			const at = (j: Joints) => ({ x: j.head.x - j.pelvis.x, y: j.head.y - j.pelvis.y, z: j.head.z - j.pelvis.z });
			thrown.push(Math.max(...js.map((j) => apart(at(j), at(from)))));
		}
		const [kestrel, basalt, vesper] = thrown as [number, number, number];
		expect(basalt / kestrel).toBeLessThan(0.87);
		expect(basalt / vesper).toBeLessThan(0.93);
		// (But it's seen on him all the same.)
		expect(basalt).toBeGreaterThan(0.04);
	});
});
