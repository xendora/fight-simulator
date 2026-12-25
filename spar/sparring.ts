import { Animator } from "../src/anim/animator";
import { Clearance } from "../src/anim/clearance";
import { groundOf } from "../src/anim/groundOf";
import { posePair, SKIN, standOn } from "../src/anim/pair";
import { type Joints, newJoints } from "../src/anim/skeleton";
import type { Difficulty } from "../src/content/ai";
import type { ArenaDef } from "../src/content/arena";
import { testArena } from "../src/content/arena";
import { cityArena, isCity, startFor } from "../src/content/city";
import { bodyScale, defaultPair, type FighterDef } from "../src/content/fighters";
import { MOVES, type MoveId, STARTERS } from "../src/content/moves";
import { MATCH } from "../src/match";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { SimEvent } from "../src/sim/events";
import { ACTION_BUFFER_TICKS, type FighterState } from "../src/sim/fighter";
import { Button, type InputFrame } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { DT } from "../src/sim/time";
import { angleDelta } from "../src/sim/vec";
import { airBetween, insideEachOther, turnOf } from "./touch";

/**
 * Sparring: AI-vs-AI fights with no graphics, measuring how the combat
 * feels. Each problem found is noted with the seed and tick, so the moment
 * can be replayed and watched.
 */

export const FEEL = {
	/** A hand or foot moving further than this in one tick (in the body's own frame) is a pop, not a motion. */
	limbPop: 0.32,
	/** The same for the head, chest and hips. */
	corePop: 0.16,
	/** Moving further than this in one tick without the speed to explain it is a teleport. */
	snap: 0.3,
	/** Turning further than this in one tick is a snap (radians). */
	turnSnap: 0.3,
	/** No attack from either for this long is a lull (ticks). */
	lull: 150,
	/** What struck this near the body it hit (one surface to the other, metres) is touching it... */
	touch: 0.01,
	/** ...and further off than this, it's a hit on nobody. */
	contactGap: 0.15,
	/** One body's middle further than this into the other's is drawn inside it (metres). */
	overlap: 0.03,
	/** Pushing the stick this long without getting anywhere is stuck (ticks). */
	stuck: 60,
	/** After a hit, the victim's head and chest should move at least this much within the reaction window (metres). */
	minReaction: 0.06,
} as const;

export interface Moment {
	seed: number;
	tick: number;
	who: string;
	what: string;
	amount: number;
}

export interface ImpactSample {
	move: MoveId | "other";
	damage: number;
	hitStop: number;
	knockback: number;
	reaction: number;
	launch: boolean;
}

export interface MatchResult {
	seed: number;
	levels: [Difficulty, Difficulty];
	heroes: [string, string];
	winner: 0 | 1 | null;
	ticks: number;
	hpLeft: [number, number];
	counts: Record<string, number>;
	/** What each side started: strings, grabs, charges... */
	used: [Record<string, number>, Record<string, number>];
	moveStarts: Record<string, number>;
	moveConnects: Record<string, number>;
	lulls: number[];
	pops: Moment[];
	impactSnaps: Moment[];
	snaps: Moment[];
	drops: Moment[];
	gaps: Moment[];
	/** Every strike that landed or was blocked, and the air there was between it and them at its nearest (see `airBetween`). */
	touches: { move: MoveId; blocked: boolean; air: number }[];
	overlaps: Moment[];
	stuck: Moment[];
	flatHits: Moment[];
	impacts: ImpactSample[];
	/** Ticks from one attack start to the next, either side. */
	tempo: number[];
}

export interface SparOptions {
	seed: number;
	levels?: [Difficulty, Difficulty];
	/** Fighter defs, in order (default: the two heroes). */
	fighters?: [FighterDef, FighterDef];
	place?: "open" | "city";
	/** In the city: brick walls laid brick by brick (see `BRICK`). */
	bricks?: boolean;
	/** Start each on the other's side (the sides of a place differ: what's near, what's behind). */
	swapSides?: boolean;
	/** Longest the match runs (ticks). */
	maxTicks?: number;
	/** Measure poses (slower). */
	feel?: boolean;
	/** Health refills, so the fight goes on to maxTicks (for feel runs). */
	endless?: boolean;
	/** Called after every tick with the fight as it stands and that tick's events: for looking closely at a moment a report named. */
	watch?: (sim: Sim, events: readonly SimEvent[]) => void;
}

const LIMBS = ["fistL", "fistR", "ankleL", "ankleR", "elbowL", "elbowR", "kneeL", "kneeR"] as const;
const CORE = ["head", "chest", "pelvis"] as const;
const TORSO = ["pelvis", "abs", "chest", "head"] as const;
const ALL = [...LIMBS, ...TORSO] as const;
/** The rest of what a body's surface is worked out from (see `airBetween`). */
const REST = ["neck", "shoulderL", "shoulderR", "foreL", "foreR", "hipL", "hipR"] as const;
/** Being hit, launched, dazed: the first frames snap on purpose. */
const REACTIONS = new Set([
	"hitstun",
	"launched",
	"stunned",
	"deflected",
	"blockstun",
	"knockdown",
	"held",
	"stompLand",
	"pounceMount",
]);
/**
 * Contact is between bodies on purpose in these (a grab in the air, and driving down the one it caught, too;
 * striking in the clinch, and running someone along in a Wall Drive).
 */
const HANDS_ON = new Set([
	"hold",
	"held",
	"throw",
	"takedown",
	"headbutt",
	"knees",
	"vice",
	"farewell",
	"drive",
	"legSmash",
	"pounceMount",
	"pounce",
	"grab",
	"airGrab",
	"plummet",
]);
/**
 * A head or shoulder strike that has landed, or one on someone lying down (a knee dropped on them, an elbow
 * or a heel from beside them, elbows from on top of them): the bodies meet on purpose (the head or shoulder
 * on the other, or the one striking down on top of them).
 */
const butting = (f: Readonly<FighterState>) => {
	if (f.action.kind !== "attack") return false;
	const move = MOVES[f.action.move as MoveId];
	// (A strike from on top of them after a pounce is started there, astride them: on purpose from the first frame.)
	if (MOUNTED.has(move.id)) return true;
	if (!f.action.connected) return false;
	return move.part === "head" || move.part === "shoulder" || move.downed === true;
};
const MOUNTED: ReadonlySet<MoveId> = new Set(Object.values(STARTERS.mount));

type P = { x: number; y: number; z: number };
type Walled = { on?: FighterState["action"]["wall"]; for: number };

/** `down`: how low the ground there has them, on a road. */
function toWorld(j: P, f: Readonly<FighterState>, shift: P, down: number): P {
	const c = Math.cos(f.facing);
	const s = Math.sin(f.facing);
	const k = bodyScale(f.def);
	return {
		x: f.pos.x + shift.x + (j.x * c + j.z * s) * k,
		y: f.pos.y - SKIN + down + shift.y + j.y * k,
		z: f.pos.z + shift.z + (-j.x * s + j.z * c) * k,
	};
}

const dist3 = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** (In the city, where a match's round with this seed would start.) */
function placeFor(where: "open" | "city", bricks: boolean, seed: number): ArenaDef {
	if (where === "city") return cityArena({ brickwork: bricks, start: startFor(seed) });
	const arena = testArena();
	arena.spawns = [
		{ x: -3, y: 0, z: 6 },
		{ x: 3, y: 0, z: 6 },
	];
	return arena;
}

export async function spar(o: SparOptions): Promise<MatchResult> {
	const levels = o.levels ?? ["normal", "normal"];
	const defs = o.fighters ?? defaultPair();
	const place = o.place ?? "city";
	const arena = placeFor(place, o.bricks ?? false, o.seed);
	if (o.swapSides) arena.spawns = [arena.spawns[1], arena.spawns[0]] as typeof arena.spawns;
	// (Blows do what they do in a match.)
	const sim = await Sim.create({ seed: o.seed, arena, fighters: defs, rules: { damageScale: MATCH.damage } });
	const ais = [new FighterAI(o.seed * 7 + 1, levels[0], sim), new FighterAI(o.seed * 13 + 5, levels[1], sim)] as const;
	const maxTicks = o.maxTicks ?? 60 * 120;
	const feel = o.feel ?? false;
	const animators = [new Animator(), new Animator()] as const;
	const clearance = feel ? new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined) : null;
	const ground = feel && isCity(arena) ? groundOf(arena) : null;
	if (clearance) clearance.ground = ground;
	const joints = [newJoints(), newJoints()];
	const prevWorld: (Record<string, P> | null)[] = [null, null];
	const prevStep: Record<string, number>[] = [{}, {}];
	const contacts: { a: 0 | 1; v: 0 | 1; left: number; best: number; move: MoveId; kind: "hit" | "block" }[] = [];
	const shift = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: 0 },
	] as const;

	const r: MatchResult = {
		seed: o.seed,
		levels,
		heroes: [defs[0].name, defs[1].name],
		winner: null,
		ticks: 0,
		hpLeft: [0, 0],
		counts: {},
		used: [{}, {}],
		moveStarts: {},
		moveConnects: {},
		lulls: [],
		pops: [],
		impactSnaps: [],
		snaps: [],
		drops: [],
		gaps: [],
		touches: [],
		overlaps: [],
		stuck: [],
		flatHits: [],
		impacts: [],
		tempo: [],
	};
	const count = (k: string, n = 1) => {
		r.counts[k] = (r.counts[k] ?? 0) + n;
	};
	const note = (list: Moment[], who: Readonly<FighterState>, what: string, amount: number) => {
		if (list.length < 400) list.push({ seed: o.seed, tick: sim.tick, who: who.def.name, what, amount });
	};
	const describe = (f: Readonly<FighterState>) =>
		`${f.action.kind}${f.action.move ? `:${f.action.move}` : ""}${f.action.finish ? `:${f.action.finish}` : ""}@${f.action.frame}`;

	let lastAttack = 0;
	/** How far each moved in its last two ticks, the later first (m). */
	const lastMoved: [number, number][] = [
		[0, 0],
		[0, 0],
	];
	/** Each fighter's hit-stop as the last tick ended (more than 0: frozen through this one). */
	const stopped = [0, 0];
	const lastTurn = [0, 0];
	const prevInput: InputFrame[] = [
		{ moveX: 0, moveZ: 0, buttons: 0 },
		{ moveX: 0, moveZ: 0, buttons: 0 },
	];
	/** Presses waiting to turn into an action: the action then, what, and ticks it has had to (frozen ones don't count). */
	const pending: { waited: number; action: FighterState["action"]; what: string; state: string }[][] = [[], []];
	const pushing = [
		{ ticks: 0, x: 0, z: 0 },
		{ ticks: 0, x: 0, z: 0 },
	];
	/** Hits whose reaction is being watched: victim, the pose before, ticks left. */
	const watching: { v: 0 | 1; before: P[]; left: number; sample: ImpactSample; peak: number }[] = [];
	const prevAction: (FighterState["action"] | null)[] = [null, null];
	/** The wall each has been flung into, and ticks since. */
	const walled: [Walled, Walled] = [{ for: 0 }, { for: 0 }];

	for (let t = 0; t < maxTicks; t++) {
		const [f0, f1] = sim.fighters;
		const props = sim.props ?? undefined;
		const inputs: [InputFrame, InputFrame] = [ais[0].think(f0, f1, props), ais[1].think(f1, f0, props)];

		// Presses (new buttons this tick), to check they turn into something.
		for (const f of sim.fighters) {
			const now = inputs[f.index];
			const fresh = now.buttons & ~(prevInput[f.index] as InputFrame).buttons;
			for (const [name, bit] of [
				["Punch", Button.Punch],
				["Kick", Button.Kick],
				["Grab", Button.Grab],
				["Dodge", Button.Dodge],
			] as const) {
				// (A press while held is an escape attempt: a late one fails, on purpose.)
				if (fresh & bit && f.grounded && f.action.kind !== "held") {
					(pending[f.index] as (typeof pending)[number]).push({
						waited: 0,
						action: f.action,
						what: name,
						state: describe(f),
					});
				}
			}
			prevInput[f.index] = now;
			// Pushing the stick and not getting anywhere.
			const p = pushing[f.index] as (typeof pushing)[number];
			if (Math.hypot(now.moveX, now.moveZ) > 0.6 && f.action.kind === "free" && f.grounded) {
				if (p.ticks === 0) {
					p.x = f.pos.x;
					p.z = f.pos.z;
				}
				p.ticks++;
				if (p.ticks === FEEL.stuck && Math.hypot(f.pos.x - p.x, f.pos.z - p.z) < 0.25) {
					note(r.stuck, f, `stuck at (${f.pos.x.toFixed(1)}, ${f.pos.z.toFixed(1)})`, p.ticks);
				}
			} else p.ticks = 0;
		}

		const doing = ais.map((ai) => ai.doing);
		const before = sim.fighters.map(
			(f) =>
				`${f.action.kind}${f.action.kind === "attack" && f.action.move ? (f.action.frame < MOVES[f.action.move].startup ? ":startup" : ":after") : ""}`,
		);
		sim.step(inputs);
		const events = sim.drainEvents();
		o.watch?.(sim, events);
		for (const e of events) {
			if (e.type !== "hit") continue;
			count(`hitWhile:${before[e.victim]}`);
			if (before[e.victim] === "free" || before[e.victim] === "attack:startup")
				count(`openedBy:${before[e.victim]}/${doing[e.victim]}`);
		}
		if (o.endless) {
			for (const f of sim.fighters) {
				if (f.hp < f.def.maxHp * 0.3) f.hp = f.def.maxHp;
				f.koed = false;
			}
			sim.winner = null;
		}

		for (const e of events) {
			count(e.type);
			if (e.type === "attack") {
				if (sim.tick - lastAttack > FEEL.lull && lastAttack > 0) r.lulls.push(sim.tick - lastAttack);
				r.tempo.push(sim.tick - lastAttack);
				lastAttack = sim.tick;
				r.moveStarts[e.move] = (r.moveStarts[e.move] ?? 0) + 1;
				(r.used[e.who] as Record<string, number>)[e.move] =
					((r.used[e.who] as Record<string, number>)[e.move] ?? 0) + 1;
			}
			if (e.type === "propThrow" && e.kicked) count("propKick");
			if (
				e.type === "grab" ||
				e.type === "pounce" ||
				e.type === "stomp" ||
				e.type === "propThrow" ||
				e.type === "swing"
			) {
				lastAttack = sim.tick;
				const who = "who" in e ? (e.who as number) : -1;
				if (who === 0 || who === 1)
					(r.used[who] as Record<string, number>)[e.type] = ((r.used[who] as Record<string, number>)[e.type] ?? 0) + 1;
			}
			if ((e.type === "hit" || e.type === "block" || e.type === "parry") && e.move in MOVES) {
				r.moveConnects[e.move] = (r.moveConnects[e.move] ?? 0) + 1;
			}
			if (e.type === "comboEnd") count(`combo${Math.min(6, e.hits)}`);
			if (e.type === "smash" && e.chunks > 0) count("smashThrough");
		}

		// Did the presses turn into anything?
		for (const f of sim.fighters) {
			const list = pending[f.index] as (typeof pending)[number];
			for (let i = list.length - 1; i >= 0; i--) {
				const p = list[i] as (typeof list)[number];
				if (f.action !== p.action) list.splice(i, 1);
				else if (f.hitStop === 0 && ++p.waited > ACTION_BUFFER_TICKS + 2) {
					// (A press while knocked down and still sliding is remembered: they get up when they've stopped. And one
					// on the way in on a dash keeps until they're there.)
					if (f.action.kind === "dash") continue;
					if (!f.action.riseAsked) {
						note(r.drops, f, `${p.what} pressed during ${p.state}, nothing happened`, 1);
					}
					list.splice(i, 1);
				}
			}
		}

		for (const f of sim.fighters) {
			// Teleports and snapped turns.
			const turnedBefore = lastTurn[f.index] as number;
			const moved = Math.hypot(f.pos.x - f.prevPos.x, f.pos.y - f.prevPos.y, f.pos.z - f.prevPos.z);
			// (How it was moving is the faster of its last two ticks: a stomp is brought up short by a floor for the tick it
			// breaks it in, and then comes on down as fast as it was.)
			const lately = lastMoved[f.index] as [number, number];
			const before = Math.max(...lately);
			// (Frozen in hit-stop, a body goes on afterwards as fast as it was going: how it was moving is
			// what it was doing before the freeze. A dash that lands a hit is the one fast enough to show it.)
			const frozen = (stopped[f.index] as number) > 0;
			stopped[f.index] = f.hitStop;
			if (!frozen) lastMoved[f.index] = [moved, lately[0]];
			// A sudden leap, out of keeping with how it was moving (a fast swing or fall is fine).
			if (moved > FEEL.snap && moved > 2.5 * Math.max(before, 0.04)) {
				// (Knocked down or sent flying, the moment it happens: part of the impact, like a turn is.)
				const struck = REACTIONS.has(f.action.kind) && f.action.frame <= 1;
				note(struck ? r.impactSnaps : r.snaps, f, `moved ${moved.toFixed(2)} m in a tick during ${describe(f)}`, moved);
			}
			const turned = Math.abs(angleDelta(f.prevFacing, f.facing));
			lastTurn[f.index] = turned;
			if (turned > FEEL.turnSnap && turned > 2.5 * Math.max(turnedBefore, 0.05)) {
				// Turned by being hit, tackled or grabbed, the moment it happens: part of the impact.
				const struck = REACTIONS.has(f.action.kind) && f.action.frame <= 1;
				note(
					struck ? r.impactSnaps : r.snaps,
					f,
					`turned ${((turned * 180) / Math.PI).toFixed(0)}° in a tick during ${describe(f)}`,
					turned,
				);
			}
		}

		if (feel && clearance) {
			const world: Record<string, P>[] = [{}, {}];
			const poses = posePair(sim.fighters, animators, DT, shift, null, ground);
			for (const f of sim.fighters) {
				const i = f.index;
				const pose = poses[i];
				const { down } = standOn(ground, f);
				const at = { x: f.pos.x, y: f.pos.y - SKIN + down, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
				clearance.fit(pose, f.def.look.bulk, at, joints[i] as Joints, shift[i] as P);
				const j = joints[i] as Joints;
				const w = world[i] as Record<string, P>;
				for (const n of ALL) w[n] = toWorld(j[n], f, shift[i] as P, down);
				for (const n of REST) w[n] = toWorld(j[n], f, shift[i] as P, down);
				for (const [n, p] of Object.entries(turnOf(j))) w[n] = toWorld(p, f, shift[i] as P, down);
				// (When the whole drawn body has been moved clear of something, say so: that's the cause to look at.)
				const cleared = (who: number) => {
					const sh = shift[who] as P;
					const far = Math.hypot(sh.x, sh.y, sh.z);
					return far > 0.1
						? ` [drawn ${(far * 100).toFixed(0)} cm clear of something at ${f.pos.x.toFixed(1)}, ${f.pos.y.toFixed(1)}, ${f.pos.z.toFixed(1)}]`
						: "";
				};
				// Pops: a body part leaping out of the motion it was in (fast but smooth motion is fine).
				const prev = prevWorld[i];
				const steps = prevStep[i] as Record<string, number>;
				const was = prevAction[i];
				const changed = was !== f.action ? `${was ? `${was.kind}${was.move ? `:${was.move}` : ""}` : "?"} → ` : "";
				if (prev) {
					// Relative to the body's own travel (a jump's launch isn't a pop).
					const wall = walled[i];
					if (f.action.wall !== wall.on) {
						wall.on = f.action.wall;
						wall.for = 0;
					}
					const flat = wall.on ? ++wall.for : Number.POSITIVE_INFINITY;
					const rx = f.pos.x - f.prevPos.x;
					const ry = f.pos.y - f.prevPos.y;
					const rz = f.pos.z - f.prevPos.z;
					for (const n of ALL) {
						const a = w[n] as P;
						const b = prev[n] as P;
						const d = Math.hypot(a.x - b.x - rx, a.y - b.y - ry, a.z - b.z - rz);
						const limit = (CORE as readonly string[]).includes(n) ? FEEL.corePop : FEEL.limbPop;
						const before = steps[n] ?? 0;
						if (d > limit && d > 2.5 * Math.max(before, 0.04)) {
							// Snapping into a hit, a launch or a parried daze is the impact itself, on purpose. So is
							// being flattened against a wall.
							const struck = (REACTIONS.has(f.action.kind) && f.action.frame <= 2) || flat <= 3;
							note(
								struck ? r.impactSnaps : r.pops,
								f,
								`${n} jumped ${(d * 100).toFixed(0)} cm (was moving ${(before * 100).toFixed(0)}): ${changed}${describe(f)}${cleared(f.index)}`,
								d,
							);
						}
						steps[n] = d;
					}
				}
				prevWorld[i] = { ...w };
				prevAction[i] = f.action;
			}
			// Hits that don't touch: the nearest what struck gets to the body while it's held on the blow.
			for (const e of events) {
				if (e.type !== "hit" && e.type !== "block") continue;
				if (!(e.move in MOVES)) continue;
				const v = sim.fighters[e.victim] as FighterState;
				contacts.push({
					a: e.attacker,
					v: e.victim,
					left: v.hitStop + 1,
					best: Number.POSITIVE_INFINITY,
					move: e.move as MoveId,
					kind: e.type,
				});
			}
			for (let c = contacts.length - 1; c >= 0; c--) {
				const h = contacts[c] as (typeof contacts)[number];
				const a = sim.fighters[h.a] as FighterState;
				const v = sim.fighters[h.v] as FighterState;
				const air = airBetween(h.move, world[h.a] as Record<string, P>, a, world[h.v] as Record<string, P>, v);
				h.best = Math.min(h.best, air);
				if (--h.left > 0) continue;
				r.touches.push({ move: h.move, blocked: h.kind === "block", air: h.best });
				if (h.best > FEEL.contactGap) {
					note(
						r.gaps,
						a,
						`${h.move} ${h.kind} landed with the strike ${(h.best * 100).toFixed(0)} cm off ${v.def.name}`,
						h.best,
					);
				}
				contacts.splice(c, 1);
			}
			// Bodies drawn inside each other.
			const [a, b] = sim.fighters;
			if (!HANDS_ON.has(a.action.kind) && !HANDS_ON.has(b.action.kind) && !butting(a) && !butting(b)) {
				const inside = insideEachOther(world[0] as Record<string, P>, a, world[1] as Record<string, P>, b);
				if (inside > FEEL.overlap) {
					note(
						r.overlaps,
						a,
						`bodies ${(inside * 100).toFixed(0)} cm inside each other: ${describe(a)} vs ${describe(b)}`,
						inside,
					);
				}
			}
			// How far each hit visibly knocks the victim's head and chest, in the world, just after the freeze.
			for (const e of events) {
				if (e.type !== "hit") continue;
				const v = sim.fighters[e.victim] as FighterState;
				const wv = world[e.victim] as Record<string, P>;
				watching.push({
					v: e.victim,
					before: [{ ...(wv.head as P) }, { ...(wv.chest as P) }],
					left: v.hitStop + 10,
					peak: 0,
					sample: {
						move: e.move in MOVES ? (e.move as MoveId) : "other",
						damage: e.damage,
						hitStop: v.hitStop,
						knockback: Math.hypot(v.vel.x, v.vel.z, Math.max(0, v.vel.y)),
						reaction: 0,
						launch: e.launch,
					},
				});
			}
			for (let k = watching.length - 1; k >= 0; k--) {
				const h = watching[k] as (typeof watching)[number];
				const wv = world[h.v] as Record<string, P>;
				const moved = Math.max(dist3(wv.head as P, h.before[0] as P), dist3(wv.chest as P, h.before[1] as P));
				h.peak = Math.max(h.peak, moved);
				if (--h.left <= 0) {
					h.sample.reaction = h.peak;
					r.impacts.push(h.sample);
					if (h.peak < FEEL.minReaction) {
						note(
							r.flatHits,
							sim.fighters[h.v] as FighterState,
							`${h.sample.move} for ${h.sample.damage} barely moved them (${(h.peak * 100).toFixed(0)} cm)`,
							h.peak,
						);
					}
					watching.splice(k, 1);
				}
			}
		}

		if (sim.winner !== null) {
			r.winner = sim.winner;
			// Let the knockout play out a little (it's part of the feel), then stop.
			if (!feel) break;
		}
		r.ticks = sim.tick;
		if (sim.winner !== null && r.ticks > maxTicks) break;
	}
	r.ticks = sim.tick;
	r.hpLeft = [sim.fighters[0].hp, sim.fighters[1].hp];
	sim.dispose();
	return r;
}
