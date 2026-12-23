import { describe, expect, it } from "vitest";
import { airBetween, insideEachOther } from "../spar/touch";
import { blowWay, type Zone, zoneOf } from "../src/anim/reactions";
import { testArena } from "../src/content/arena";
import { bodyScale, heroes } from "../src/content/fighters";
import { type ComboPath, comboPaths, MOVES, type MoveId } from "../src/content/moves";
import { DrawnPair } from "./support/drawn";
import { type Attacker, duel, play } from "./support/strings";

/**
 * What a blow looks like as it lands: what strikes touches whoever it hit, and what it does to them says
 * where it landed, from which side, and how hard. Every string on the ground, by every hero, with the two of
 * them posed as the game draws them.
 */

type Way = { x: number; z: number };

/** One blow that landed. */
interface Blow {
	move: MoveId;
	/** The air left between what struck and the body, while they were held on it (m; below zero, pressed in). */
	air: number;
	/** Where it landed on them. */
	zone: Zone;
	strength: number;
	/** Which way it went over the ground (a unit long): x is away from whoever threw it, z to either side. */
	way: Way;
	/** It left them on their feet. */
	standing: boolean;
	/** How far it moved their head, their hips and a knee the way it went, from where each was as it landed. */
	head: number;
	/** ...and how far the head came to that side (or the other), the same; and how far out that was from where it rests. */
	aside: number;
	out: number;
	hips: number;
	/** How far either knee moved, whichever way. */
	knee: number;
	/** How far the way it went it had the head from where it rests. */
	thrown: number;
}

/** A string as it was drawn: its blows, and the furthest one of them was ever inside the other while it was thrown (m), and in which strike. */
interface Thrown {
	blows: Blow[];
	inside: number;
	during: MoveId | null;
}

async function blowsOf(path: ComboPath, attacker: Attacker, gap: number): Promise<Thrown> {
	const sim = await duel(gap, attacker);
	const drawn = new DrawnPair(sim, testArena());
	for (let i = 0; i < 20; i++) drawn.pose();
	const [me, them] = sim.fighters;
	const JOINTS = ["head", "pelvis", "kneeL", "kneeR"] as const;
	// (Against their own place, so being pushed back isn't being rocked.)
	const at = () =>
		JOINTS.map((n) => {
			const p = drawn.bodies[1][n];
			return { x: p.x - them.pos.x, y: p.y - them.pos.y, z: p.z - them.pos.z };
		});
	const along = (p: Way, way: Way) => p.x * way.x + p.z * way.z;
	const rest = at()[0] as Way;
	let before = at();
	let from = before;
	let held = 0;
	const blows: Blow[] = [];
	let inside = Number.NEGATIVE_INFINITY;
	let during: MoveId | null = null;
	play(sim, path, 0, 0, (events) => {
		for (const e of events) {
			if (e.type !== "hit" || e.attacker !== 0 || !(e.move in MOVES) || !them.lastHit) continue;
			const w = blowWay(them.lastHit, { x: 0, y: 0, z: 0 });
			const flat = Math.hypot(w.x, w.z) || 1;
			from = before;
			held = them.hitStop + 1;
			blows.push({
				move: e.move as MoveId,
				air: Number.POSITIVE_INFINITY,
				zone: zoneOf(them.lastHit.height / bodyScale(them.def)),
				strength: them.lastHit.strength,
				way: { x: w.x / flat, z: w.z / flat },
				standing: them.action.kind === "hitstun" || them.action.kind === "stunned",
				head: Number.NEGATIVE_INFINITY,
				aside: Number.NEGATIVE_INFINITY,
				out: Number.NEGATIVE_INFINITY,
				hips: Number.NEGATIVE_INFINITY,
				knee: 0,
				thrown: Number.NEGATIVE_INFINITY,
			});
		}
		drawn.pose();
		if (me.action.kind === "attack") {
			const deep = insideEachOther(drawn.bodies[0], me, drawn.bodies[1], them);
			if (deep > inside) {
				inside = deep;
				during = me.action.move as MoveId;
			}
		}
		const now = at();
		const b = blows.at(-1);
		if (b) {
			if (held-- > 0) b.air = Math.min(b.air, airBetween(b.move, drawn.bodies[0], me, drawn.bodies[1], them));
			const moved = now.map((p, i) => {
				const o = from[i] as (typeof from)[number];
				return { x: p.x - o.x, y: p.y - o.y, z: p.z - o.z };
			}) as [Blow["way"] & { y: number }, Way, Way & { y: number }, Way & { y: number }];
			b.head = Math.max(b.head, along(moved[0], b.way));
			b.aside = Math.max(b.aside, moved[0].z * Math.sign(b.way.z));
			b.hips = Math.max(b.hips, along(moved[1], b.way));
			b.knee = Math.max(b.knee, ...[moved[2], moved[3]].map((p) => Math.hypot(p.x, p.y, p.z)));
			const head = now[0] as Way;
			b.thrown = Math.max(b.thrown, along({ x: head.x - rest.x, z: head.z - rest.z }, b.way));
			b.out = Math.max(b.out, (head.z - rest.z) * Math.sign(b.way.z));
		}
		before = now;
	});
	return { blows, inside, during };
}

const GAPS = [1.0, 1.3, 1.6] as const;

describe.each<Attacker>(["Kestrel", "Basalt", "Vesper"])("%s's blows, as they're drawn", (attacker) => {
	const paths = comboPaths(heroes().find((h) => h.name === attacker)?.moveset).filter((p) => p.context === "ground");

	it("each touches whoever it lands on, and throws them the way it went", async () => {
		const wrong: string[] = [];
		let seen = 0;
		for (const path of paths) {
			for (const gap of GAPS) {
				const { blows, inside, during } = await blowsOf(path, attacker, gap);
				if (inside > 0.035) {
					wrong.push(`${path.inputs} from ${gap} m: ${(inside * 100).toFixed(1)} cm inside them in its ${during}`);
				}
				for (const [i, b] of blows.entries()) {
					seen++;
					const say = (what: string) => wrong.push(`${path.inputs} from ${gap} m, blow ${i + 1} (${b.move}): ${what}`);
					const cm = (v: number) => `${(v * 100).toFixed(1)} cm`;
					if (b.air > 0.01) say(`${cm(b.air)} short of them`);
					if (!b.standing) continue;
					if (b.zone === "head") {
						if (b.head < 0.1) say(`their head went only ${cm(b.head)} the way it went`);
						// From the side, their head goes away to the other: a good hand's breadth for a hook. (Out there
						// already, off a blow just before it from the same side: a hand's breadth or so further.)
						const enough = 0.3 * b.strength;
						if (Math.abs(b.way.z) > 0.5 && b.aside < (b.out - b.aside > enough / 2 ? 0.1 : enough)) {
							say(`their head went only ${cm(b.aside)} aside, to ${cm(b.out)} out`);
						}
					}
					if (b.zone === "body" && b.hips < 0.05) say(`their hips went only ${cm(b.hips)} the way it went`);
					if (b.zone === "leg" && b.knee < 0.1) say(`their leg moved only ${cm(b.knee)}`);
					// A harder blow throws them further than any lighter one before it in the string.
					for (const earlier of blows.slice(0, i)) {
						if (b.zone !== "head" || earlier.zone !== "head" || !earlier.standing) continue;
						if (b.strength > earlier.strength && b.thrown < earlier.thrown - 0.01) {
							say(`threw their head ${cm(b.thrown)}, less than the lighter ${earlier.move}'s ${cm(earlier.thrown)}`);
						}
					}
				}
			}
		}
		expect(seen).toBeGreaterThan(paths.length * GAPS.length);
		expect(wrong).toEqual([]);
	});
});
