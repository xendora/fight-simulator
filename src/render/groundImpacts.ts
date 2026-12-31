import { strengthOf } from "../content/damage";
import { PLUMMET } from "../content/grabs";
import { HEAT } from "../content/heat";
import { MOVES, type MoveId } from "../content/moves";
import { heatOver } from "../heat";
import type { SimEvent } from "../sim/events";
import { type FighterState, forwardOf } from "../sim/fighter";
import { NOT_BLOWS, showWeight } from "./impact";

/**
 * What the fight's impacts do to the ground under them, worked out from its
 * events: wherever one raises dust off the street, the street under it takes
 * it too. A big one digs a hole and breaks the stones round it (`dig`); a
 * small one only cracks the stone it lands on, or knocks a sett loose
 * (`crack`: see `PavingDamage.mark`), and over and over in one place those add
 * up. Each goes with its dust: the same events, under the same conditions
 * (the dust under a blow, which a fight's heat brings on, the ground's with
 * it), so the two always come together. Only at street level: what lands on
 * a floor upstairs or a roof breaks that, not the street.
 *
 * Plain, and from the events and where the fighters are, never from
 * `Math.random`, so a fight played again (a knockout's clip) breaks the same
 * stones.
 */

/** A hole dug and the stones round it broken (see `GameView.breakGround`). */
export interface Dig {
	kind: "dig";
	x: number;
	z: number;
	/** How high the ground it's on is (0 in the street; a floor's top, upstairs: see `upstairs`). */
	y: number;
	radius: number;
	depth: number;
	/** How broken and blackened. */
	scorch: number;
	/** The way what hit it was going (m/s). */
	vx: number;
	vz: number;
	/** How hard (0..1). */
	power: number;
	/** How far out it burns the ground (a blast's soot, in streaks; metres: see `Terrain.burn`), or 0. */
	burn: number;
}

/** The stone something lands on cracked, no hole dug, `size` 0..1 (see `PavingDamage.mark`). */
export interface Crack {
	kind: "crack";
	x: number;
	z: number;
	y: number;
	size: number;
	vx: number;
	vz: number;
}

export type GroundImpact = Dig | Crack;

/** The small impacts' sizes (0..1, from the least of each to the most), next to the dust each raises (see src/render/effects.ts). */
export const GROUND_MARKS = {
	/** A blow this heavy (and up) raises a ring of dust round the feet of whoever it lands on, and of two strikes that meet. */
	ring: { from: 0.7, size: [0.35, 0.8] },
	/** Pushing off into a dash (and the dust of it blown back), before the fight is hot enough to dig. */
	pushOff: 0.3,
	/** A dash coming to a stop, its weight going into the ground ahead. */
	stop: 0.25,
	/** Rolling up out of a fall. */
	roll: 0.4,
	/** A landing too light to dig a hole (under `land.dig`), from the least to the most. */
	land: { dig: 0.25, size: [0.15, 0.6] },
	/** Something out of the street coming down on it (a car, a crate): a hole from `dig` up, a cracked stone under it. */
	prop: { dig: 0.45, size: [0.2, 0.7] },
	/** Part of a building landing on the street, too light to dig (from `collapse.from` to `collapse.dig`). */
	collapse: { from: 0.05, dig: 0.25, size: [0.25, 0.7] },
	/** What comes off a wall a body was flung into lands at its foot, this far out from it (metres). */
	wall: { out: 1.2, size: [0.25, 0.7] },
	/** A body sliding across the ground: a scrape every so far. */
	slide: 0.35,
	/** A knockout's burst of dust off the ground under them: a shallow hole. */
	knockout: { radius: 0.8, depth: 0.04, scorch: 0.3, power: 0.45 },
	/** Where a thunderclap from the air comes down on it: a hole blown in it, and what comes out of that thrown on ahead (m/s). */
	clapLands: { radius: [0.7, 1.35], depth: [0.07, 0.24], scorch: 0.35, goes: 4, power: [0.4, 0.9] },
	/**
	 * A fault line: where the fists went in, and the trench it breaks as it runs, a hole a step, each overlapping the one
	 * before, by how strong it still is there. It wanders this far to either side of the way it's going (metres).
	 */
	fault: {
		in: { radius: [0.6, 0.95], depth: [0.1, 0.26], power: [0.5, 0.85] },
		run: { radius: [0.48, 0.78], depth: [0.09, 0.24], power: [0.46, 0.82], scorch: 0.3, goes: 3 },
		wanders: 0.17,
	},
	/**
	 * What blows up digs a hole and burns the ground round it (shares of the blast's own radius), if it was no
	 * higher over it than `up` (metres). A blast is at the middle of whatever blew up, so a van standing in the
	 * street goes off a metre over it: `streetLevel`, which is for feet, is too low for it.
	 */
	blast: { up: 1.6, radius: 0.42, depth: 0.42, burn: 0.92 },
} as const;

/** Somewhere at street level, as a body or an impact stands (a floor upstairs, a roof, a car's top isn't). */
const streetLevel = (y: number) => y < 0.6;
const range = (r: readonly [number, number], k: number) => r[0] + (r[1] - r[0]) * Math.max(0, Math.min(1, k));

/** To one side or the other (−1..1), by where it is: no chance about it, so it's the same each time a fight is played. */
function wander(x: number, z: number): number {
	const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
	return (n - Math.floor(n)) * 2 - 1;
}

/** How much of a slam's crater a strike from the ground on someone lying there digs (see `floorStrike`). */
export const FLOOR_STRIKE_DIG = 0.5;

/** A strike on someone lying down from the ground beside or on top of them (not one dropped from the air). */
export function floorStrike(move: string): boolean {
	if (!(move in MOVES)) return false;
	const m = MOVES[move as MoveId];
	return m.downed === true && m.fall === undefined;
}

/** How hard a plummet hit the floor, 0 to 1, from its hit's strength (which grows with the fall: see `landThrow`). */
export function plummetHardness(strength: number): number {
	const least = strengthOf(PLUMMET.damage);
	const most = strengthOf(PLUMMET.damage + PLUMMET.most);
	return Math.min(1, Math.max(0, (strength - least) / Math.max(1e-6, most - least)));
}

/** Where a blow, a guard's block or a clash moves the ground under it, and how much (see HEAT and `blowUnder`). */
export interface Underfoot {
	/** Over where whoever took it stands (between the two of them, for a clash). */
	x: number;
	z: number;
	/** Whoever took it (null: a clash). */
	who: 0 | 1 | null;
	/** What they last stood on (the street is under 0.4). */
	stood: number;
	/** How heavy (0..1). */
	weight: number;
	/** What it does to the ground under it, before the heat (0..1): less on a guard, and in the air the less the higher. */
	power: number;
}

/**
 * The ground under a blow that lands, is blocked or meets another (null:
 * it's no blow to the ground, or it's in the air too high up to move it).
 */
export function blowUnder(
	e: SimEvent,
	fighters: readonly Readonly<FighterState>[],
	stoodOn: readonly number[],
): Underfoot | null {
	if (e.type !== "hit" && e.type !== "block" && e.type !== "clash") return null;
	if (e.type === "hit" && (NOT_BLOWS.has(e.move) || e.damage <= 0)) return null;
	const who = e.type === "clash" ? null : e.victim;
	const a = fighters[0] as Readonly<FighterState>;
	const b = fighters[1] as Readonly<FighterState>;
	const at = who === null ? { x: (a.pos.x + b.pos.x) / 2, z: (a.pos.z + b.pos.z) / 2 } : fighters[who]?.pos;
	if (!at) return null;
	const stood = stoodOn[who ?? 0] ?? 0;
	const up = who === null ? 0 : (fighters[who] as Readonly<FighterState>).pos.y - stood;
	const near = 1 - Math.max(0, up) / HEAT.above;
	if (near <= 0) return null;
	const weight = e.type === "hit" ? showWeight(e.move, e.strength) : e.strength;
	const power = (HEAT.least + (1 - HEAT.least) * weight) * (e.type === "block" ? HEAT.blocked : 1) * near;
	return { x: at.x, z: at.z, who, stood, weight, power };
}

/**
 * Every impact on the ground in a frame's events, into `out`: as hot as the
 * fight is (`heat`), with the fighters where they are and what each last
 * stood on (`stoodOn`). With `upstairs`, the same impacts on whatever is
 * above street level instead (a floor slab, a roof: see `FloorImpacts`), by
 * the same rules, each with the height it's at (`y`).
 */
export function groundImpacts(
	events: readonly SimEvent[],
	fighters: readonly Readonly<FighterState>[],
	stoodOn: readonly number[],
	heat: number,
	out: GroundImpact[] = [],
	upstairs = false,
): GroundImpact[] {
	const M = GROUND_MARKS;
	// (Where it's at: the street, or above it. And what someone stood on: the street is under 0.4.)
	const street = upstairs ? (y: number) => y >= 0.6 : streetLevel;
	const low = (stood: number) => (upstairs ? stood >= 0.4 : stood < 0.4);
	// How high the ground each impact is on (set for each event as it's looked at).
	let y = 0;
	const dig = (
		x: number,
		z: number,
		radius: number,
		depth: number,
		scorch: number,
		vx = 0,
		vz = 0,
		power = 0.5,
		burn = 0,
	) => out.push({ kind: "dig", x, z, y, radius, depth, scorch, vx, vz, power, burn });
	const crack = (x: number, z: number, size: number, vx = 0, vz = 0) =>
		out.push({ kind: "crack", x, z, y, size: Math.max(0, Math.min(1, size)), vx, vz });
	const f = (who: 0 | 1) => fighters[who] as Readonly<FighterState>;
	// A strike from the ground on someone lying there (an elbow, a heel: see MoveDef.downed) presses them into
	// the ground less than a body coming down on it does, and some land again and again in one place.
	const pressed = events.some((e) => e.type === "hit" && floorStrike(e.move));
	for (const e of events) {
		switch (e.type) {
			case "hit":
			case "block":
			case "clash": {
				// The dust driven out from under a blow, late in a fight (see HEAT), and the ring of it a heavy blow
				// raises round the feet of whoever it lands on: the stone under them cracked, or under a heavy one,
				// hot enough, the paving broken.
				const under = blowUnder(e, fighters, stoodOn);
				y = under?.stood ?? 0;
				const dust = under && heat > 0 ? heatOver(heat, HEAT.from.dust) * under.power : 0;
				let ring = 0;
				let x = under?.x ?? 0;
				let z = under?.z ?? 0;
				if (e.type === "hit") {
					const v = f(e.victim);
					const weight = showWeight(e.move, e.strength);
					// (As Effects raises it: not for a knockout, which has a burst of its own, and only with their feet on
					// the ground or only just off it.)
					if (weight >= M.ring.from && !v.koed && (v.grounded || v.airTicks < 4) && street(v.pos.y)) {
						if (low(stoodOn[e.victim] ?? 0)) {
							ring = range(M.ring.size, (weight - M.ring.from) / (1 - M.ring.from));
							x = v.pos.x;
							z = v.pos.z;
						}
					}
				} else if (e.type === "clash" && e.strength >= M.ring.from && low(stoodOn[0] ?? 0)) {
					const a = f(0);
					const b = f(1);
					if (street(a.pos.y) && street(b.pos.y)) {
						ring = range(M.ring.size, (e.strength - M.ring.from) / (1 - M.ring.from));
						x = (a.pos.x + b.pos.x) / 2;
						z = (a.pos.z + b.pos.z) / 2;
					}
				}
				const onStreet = under !== null && low(under.stood);
				const breaks = under && onStreet ? heatOver(heat, HEAT.from.cracks) * under.power : 0;
				if (under && breaks > 0 && e.type !== "block" && under.weight >= HEAT.heavy) {
					dig(under.x, under.z, 0.5 + 0.6 * breaks, 0.02 + 0.06 * breaks, 0.3, 0, 0, 0.3 * breaks);
				} else if (ring > 0 || (dust > 0 && onStreet)) {
					crack(x, z, Math.max(ring, onStreet ? dust : 0));
				}
				if (e.type === "hit") {
					y = f(e.victim).pos.y;
					hitGround(e, fighters, dig, street);
				}
				break;
			}
			case "dash": {
				// Pushing off into a dash: the ground gives under the foot, more the hotter the fight.
				if (!low(e.point.y)) break;
				y = e.point.y;
				const give = heatOver(heat, HEAT.from.cracks);
				if (give > 0)
					dig(e.point.x, e.point.z, 0.4 + 0.2 * give, 0.015 + 0.03 * give, 0.25, -5 * e.dirX, -5 * e.dirZ, 0.25 * give);
				else crack(e.point.x, e.point.z, M.pushOff, -5 * e.dirX, -5 * e.dirZ);
				break;
			}
			case "lashHauled": {
				// Hauled in by a scarf, and dug in at the end of it: the dust off their heels, and the stone under them.
				const v = f(e.victim);
				y = v.pos.y;
				if (v.grounded && street(y)) crack(v.pos.x, v.pos.z, M.pushOff, 0, 0);
				break;
			}
			case "recover":
				// Rolling up out of a fall: the dust of it, and the stone they came down on.
				y = e.point.y;
				if (e.how === "roll" && street(e.point.y)) {
					const v = f(e.who).vel;
					crack(e.point.x, e.point.z, M.roll, v.x, v.z);
				}
				break;
			case "burst":
				// Breaking out of being hit: the ground they had their feet on gives under them, and cracks all round.
				y = f(e.who).pos.y;
				if (!e.air && street(y)) dig(e.point.x, e.point.z, 1.05, 0.05, 0.3, 0, 0, 0.35);
				break;
			case "stompImpact":
				y = e.point.y;
				if (street(e.point.y))
					dig(
						e.point.x,
						e.point.z,
						e.radius * 0.5,
						0.14 + 0.5 * e.power,
						0.5 + 0.5 * e.power,
						0,
						0,
						0.5 + 0.5 * e.power,
					);
				break;
			case "clap":
				// The street in front of a thunderclap is scoured: shallow, and longer the harder it was; what's
				// scoured out goes with the wave. (One from the air goes over it, till it comes down: `clapLands`.)
				y = e.point.y;
				if (e.down === undefined && (upstairs ? e.point.y >= 0.6 : e.point.y < 2.4)) {
					const v = 4 + 8 * e.power;
					for (let k = 1; k <= Math.round(1 + 3 * e.power); k++) {
						const out = 0.7 + k * 1.1;
						const x = e.point.x + e.dirX * out;
						const z = e.point.z + e.dirZ * out;
						dig(x, z, 0.7 + 0.25 * k, 0.03 + 0.06 * e.power, 0.3, e.dirX * v, e.dirZ * v, 0.3 + 0.3 * e.power);
					}
				}
				break;
			case "clapLands": {
				y = e.point.y;
				const { radius, depth, scorch, goes, power } = M.clapLands;
				const s = e.strength;
				if (!street(y)) break;
				dig(
					e.point.x,
					e.point.z,
					range(radius, s),
					range(depth, s),
					scorch,
					e.dirX * goes,
					e.dirZ * goes,
					range(power, s),
				);
				break;
			}
			case "fault": {
				// His fists going into the ground.
				y = e.point.y;
				const { radius, depth, power } = M.fault.in;
				const p = e.power;
				if (street(y)) dig(e.point.x, e.point.z, range(radius, p), range(depth, p), 0.35, 0, 0, range(power, p));
				break;
			}
			case "faultRun": {
				// And the street breaking open ahead of them, a step at a time.
				y = e.point.y;
				if (!street(y)) break;
				const { radius, depth, power, scorch, goes } = M.fault.run;
				const s = e.strength;
				const off = M.fault.wanders * wander(e.point.x, e.point.z);
				const x = e.point.x + e.dirZ * off;
				const z = e.point.z - e.dirX * off;
				dig(x, z, range(radius, s), range(depth, s), scorch, e.dirX * goes, e.dirZ * goes, range(power, s));
				break;
			}
			case "slam":
				y = e.point.y;
				if (street(e.point.y)) {
					const less = pressed ? FLOOR_STRIKE_DIG : 1;
					const s = e.strength;
					dig(e.point.x, e.point.z, 0.85 + 0.6 * s, (0.1 + 0.22 * s) * less, 0.45, 0, 0, (0.35 + 0.65 * s) * less);
				}
				break;
			case "land":
				y = e.point.y;
				if (street(e.point.y)) {
					const v = f(e.who).vel;
					const s = e.strength;
					if (s >= M.land.dig) dig(e.point.x, e.point.z, 0.45 + 0.55 * s, 0.04 + 0.14 * s, 0.3, v.x, v.z, s * 0.8);
					else crack(e.point.x, e.point.z, range(M.land.size, s / M.land.dig), v.x, v.z);
				}
				break;
			case "propLand":
			case "fittingLand": {
				y = e.point.y;
				if (!street(e.point.y)) break;
				const s = e.strength;
				// (Only something as heavy as a car lands as hard as that: and it goes in by its weight.)
				if (s >= M.prop.dig) dig(e.point.x, e.point.z, 0.45 + 0.8 * s, 0.03 + 0.16 * s * s, 0.3, 0, 0, 0.2 + 0.6 * s);
				else crack(e.point.x, e.point.z, range(M.prop.size, s / M.prop.dig));
				break;
			}
			case "knockdown": {
				// (Harder the faster they were going when they came down.)
				const v = f(e.who);
				y = v.pos.y;
				if (street(v.pos.y)) {
					const power = Math.min(0.7, 0.25 + Math.hypot(v.vel.x, v.vel.z) / 25);
					dig(v.pos.x, v.pos.z, 0.75, 0.07, 0.3, v.vel.x, v.vel.z, power);
				}
				break;
			}
			case "ko": {
				// A knockout's burst of dust off the ground under them.
				const v = f(e.victim);
				const K = M.knockout;
				y = v.pos.y;
				if (street(v.pos.y) && low(stoodOn[e.victim] ?? 0))
					dig(v.pos.x, v.pos.z, K.radius, K.depth, K.scorch, v.vel.x, v.vel.z, K.power);
				break;
			}
			case "explosion": {
				const B = M.blast;
				y = e.point.y;
				if (upstairs !== y < B.up)
					dig(e.point.x, e.point.z, e.radius * B.radius, B.depth, 1, 0, 0, 1, e.radius * B.burn);
				break;
			}
			case "collapse":
				// A section of wall or floor coming down on the street dents it, or only cracks what it lands on.
				y = e.point.y;
				if (e.landed && street(e.point.y)) {
					const s = e.strength;
					if (s >= M.collapse.dig) dig(e.point.x, e.point.z, 0.7 + 0.9 * s, 0.03 + 0.1 * s, 0.3, 0, 0, 0.3 * s);
					else if (s > M.collapse.from) {
						const k = (s - M.collapse.from) / (M.collapse.dig - M.collapse.from);
						crack(e.point.x, e.point.z, range(M.collapse.size, k));
					}
				}
				break;
			case "wallCrack": {
				// What comes off a wall a body was flung into falls to its foot (see `GameView.dent`).
				// (The boundary walls stand in the street.)
				if (upstairs) break;
				y = 0;
				const W = M.wall;
				crack(e.point.x + e.normal.x * W.out, e.point.z + e.normal.z * W.out, range(W.size, e.strength));
				break;
			}
		}
	}
	return out;
}

/** What a blow that puts someone into the ground does to it: a grab's finish, and a plummet. */
function hitGround(
	e: Extract<SimEvent, { type: "hit" }>,
	fighters: readonly Readonly<FighterState>[],
	dig: (x: number, z: number, r: number, d: number, s: number, vx: number, vz: number, p: number) => void,
	street: (y: number) => boolean,
): void {
	const v = fighters[e.victim] as Readonly<FighterState>;
	const p = v.pos;
	if (!street(p.y)) return;
	if (e.move === "throw" || e.move === "takedown") {
		// A grab's finish puts them into the ground: a takedown hardest.
		const deep = 0.1 + 0.18 * e.strength;
		dig(p.x, p.z, e.move === "takedown" ? 1.2 : 1, deep, 0.45, v.vel.x, v.vel.z, 0.4 + 0.6 * e.strength);
	} else if (e.move === "plummet") {
		// Driven down out of the air: a wider, deeper hole than a takedown's, more so the further they fell, and
		// what it throws goes on the way they were driven.
		const hard = plummetHardness(e.strength);
		const fwd = forwardOf(fighters[e.attacker] as FighterState);
		const speed = PLUMMET.along + 2 * hard;
		dig(p.x, p.z, 1.2 + 0.4 * hard, 0.18 + 0.16 * hard, 0.5, fwd.x * speed, fwd.z * speed, 0.7 + 0.3 * hard);
	}
}
