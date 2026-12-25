/**
 * What's in somebody's hands: got hold of, held, kept out of the walls, worn on an arm, put down.
 */

import { strengthOf, units } from "../../content/damage";
import { bodyScale } from "../../content/fighters";
import { SUPER } from "../../content/grabs";
import { CARRY, CATCH, canLift, onTheArm, PROP_SPECS, SHIELD, THROW } from "../../content/props";
import { between, carriedAs, type Quat, turnBetween } from "../../content/swings";
import * as maths from "../../maths";
import { caughtAt, caughtGone, sinceCaught } from "../catching";
import { type CombatContext, wantsPounce } from "../combat";
import type { Person } from "../crowd";
import { INTACT } from "../destruction";
import { centreOffset, type FighterState, faceToward, forwardOf, freeAction, sentBy } from "../fighter";
import { byTheAnkle } from "../grab";
import { shielded } from "../guard";
import { heldTurn, heldUp, type Lifted, liftedAt, slungAt, squareOn } from "../lifting";
import { RAPIER } from "../physics";
import type { Props } from "../props";
import { refuse } from "../refused";
import { armTurn, onArm, takenUp } from "../shield";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { solidAlong } from "./lines";
import { propWasHit } from "./strikes";
import { swingOn } from "./swinging";

/**
 * The nearest thing they can lift, no further off them than this (metres; -1: nothing). And something only a stronger
 * one could, there too.
 */
function nearestLift(sim: Works, f: Readonly<FighterState>, within: number): { best: number; heavy: number } {
	const props = sim.props as Props;
	let best = -1;
	let bestD = f.def.radius + within;
	let heavy = -1;
	const feet = { x: f.pos.x, y: f.pos.y + 0.4, z: f.pos.z };
	for (let i = 0; i < props.count; i++) {
		if (!props.loose(i)) continue;
		const kind = props.kind(i);
		const can = canLift(kind, f.def);
		if (!can && PROP_SPECS[kind].lift === "no") continue;
		const d = props.distanceTo(i, feet);
		if (d > (can ? bestD : f.def.radius + within)) continue;
		if (!can) heavy = i;
		else {
			best = i;
			bestD = d;
		}
	}
	return { best, heavy };
}

/**
 * What a press of Grab would pick up for them from where they stand, for the player to be told (-1: nothing; nor is
 * a bystander said to be there for it). Or, with `within`, the nearest thing to be had for the walk.
 */
export function liftable(sim: Works, f: FighterState, within?: number): number {
	const opp = sim.fighters[f.index === 0 ? 1 : 0];
	if (!sim.props || f.holding >= 0 || !f.grounded || f.action.kind !== "free") return -1;
	if (within === undefined) {
		if (nearEnoughToGrab(sim, f, opp)) return -1;
		// (On their way at the opponent, it would be a pounce.)
		const pace = maths.hypot(f.vel.x, f.vel.z);
		if (pace > 1 && wantsPounce(f, opp, f.vel.x / pace, f.vel.z / pace)) return -1;
	}
	const { best } = nearestLift(sim, f, within ?? THROW.reach);
	return best >= 0 && sim.props.personOf(best) < 0 ? best : -1;
}

/** Is Grab for the opponent, from there, and not for whatever's lying about? (Lying there, if it's to be the ankle.) */
function nearEnoughToGrab(sim: Works, f: FighterState, opp: FighterState): boolean {
	if (opp.action.kind === "knockdown") return byTheAnkle(f, opp, (p, x, z, max) => solidAlong(sim, p, x, z, max));
	return maths.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z) < THROW.clearOf;
}

/**
 * Pick up the nearest prop the fighter can lift, unless the opponent is close enough to grab instead: where it is and
 * how it lies, and the way they turn to it.
 */
export function pickUp(sim: Works, f: FighterState, opp: FighterState): Lifted | null {
	const props = sim.props;
	if (!props || f.holding >= 0) return null;
	if (nearEnoughToGrab(sim, f, opp)) return null;
	const { best, heavy } = nearestLift(sim, f, THROW.reach);
	if (best < 0) {
		if (heavy >= 0) refuse(f, "lift", "heavy", { tick: sim.tick, events: sim.events }, 0, heavy);
		return null;
	}
	// (A bystander becomes a prop the moment they're picked up.)
	props.summon(best);
	const at = props.position(best);
	const lay = props.lay(best);
	const near = props.nearest(best, { x: f.pos.x, y: f.pos.y + 0.4, z: f.pos.z });
	// (They turn to it as they bend for it: see holdProps.)
	const way = squareOn(props.kind(best), lay, near, at, f.pos);
	takeHold(sim, f, best, lay, way);
	sim.events.push({ type: "propLift", tick: sim.tick, who: f.index, prop: best });
	return { ...at, lay, way };
}

/** It's in their hands from now on: how it lay, and the way they'll be facing with it. */
export function takeHold(sim: Works, f: FighterState, i: number, lay: Readonly<Quat>, way: number): void {
	const props = sim.props as Props;
	props.lift(i, f.index);
	f.holding = i;
	f.holdingKind = props.kind(i);
	f.shield = 0;
	f.shieldTook = 0;
	f.holdingTurn = onTheArm(f.holdingKind) ? armTurn(f, lay) : heldTurn(props.kind(i), lay, props.yaw(i), way);
	f.holdingPerson = props.personOf(i) >= 0;
	props.placed(i, f.heldAt);
	f.heldWas.set(f.heldAt);
}

/** Where a fighter holds a bystander: up by the neck, at arm's length, feet off the ground (on the way there, lifting them). */
function neckPoint(sim: Works, f: FighterState, who: Readonly<Person>): Vec3 {
	const props = sim.props as Props;
	const s = bodyScale(f.def);
	const fwd = forwardOf(f);
	const at = {
		x: f.pos.x + fwd.x * THROW.neck.reach * s,
		y: f.pos.y + THROW.neck.height * s - THROW.neck.at * who.scale + props.half(f.holding).y,
		z: f.pos.z + fwd.z * THROW.neck.reach * s,
	};
	const from = f.action.lifted ?? f.action.caught;
	if (f.action.kind !== "lift" || !from) return at;
	const t = Math.min(1, f.action.frame / f.action.duration);
	const k = t * t * (3 - 2 * t);
	return { x: from.x + (at.x - from.x) * k, y: from.y + (at.y - from.y) * k, z: from.z + (at.z - from.z) * k };
}

/** Put what they hold where their hands have it this tick, over their head or on its way there. False if a wall keeps it from them. */
function holdIt(sim: Works, f: FighterState): boolean {
	const i = f.holding;
	const a = f.action;
	const yaw = f.facing + f.holdingTurn;
	if (onTheArm(f.holdingKind)) {
		let has = onArm(f);
		if (a.kind === "lift" && a.lifted) has = takenUp(f, a.lifted, a.lifted.lay, a.frame / a.duration);
		else if (a.kind === "lift" && a.caught) {
			// (Out of the air, it's straight onto their arm.)
			has = takenUp(f, a.caught, a.caught.lay, sinceCaught(f) / (CATCH.freeze + CATCH.take), 0);
		}
		return carryTo(sim, i, has.at, yaw, has.q);
	}
	if (a.kind === "lift" && a.lifted) {
		const { at, q } = liftedAt(f, a.lifted, a.frame / a.duration);
		return carryTo(sim, i, at, yaw, q);
	}
	if (a.kind === "lift" && a.caught) {
		const since = sinceCaught(f);
		const q = carriedAs(f.holdingKind ?? "crate", yaw);
		return carryTo(sim, i, caughtAt(f, a.caught, since), yaw, between(a.caught.lay, q, caughtGone(since).into));
	}
	if (a.kind === "throwProp" && f.holdingKind && PROP_SPECS[f.holdingKind].slung) {
		const { at, q } = slungAt(f);
		return carryTo(sim, i, at, yaw, q);
	}
	return carryTo(sim, i, heldUp(f, 2 * centreOffset(f.def)), yaw);
}

/** Nothing in their hands any more. */
export function emptyHands(f: FighterState): void {
	f.holding = -1;
	f.holdingKind = null;
	f.shield = 0;
}

/** Carried props go with their fighter; one knocked out of their hands falls. */
export function holdProps(sim: Works, ctx: CombatContext): void {
	const props = sim.props;
	if (!props) return;
	for (const f of sim.fighters) {
		const i = f.holding;
		if (i < 0) continue;
		const k = f.action.kind;
		if (!props.present(i) || props.heldBy(i) !== f.index) {
			emptyHands(f);
			if (k === "lift" || k === "carry" || k === "throwProp") f.action = freeAction();
			continue;
		}
		if (k === "swing") {
			swingOn(sim, f, ctx);
			continue;
		}
		// (Back over their head after a swing.)
		if (k === "carry" && f.action.frame <= 1) props.swinging(i, false);
		// Turning to it while bending to pick it up (at their usual turning speed).
		const { lifted } = f.action;
		if (k === "lift" && lifted) {
			const { x, y, z } = f.pos;
			faceToward(f, { x: x + maths.sin(lifted.way), y, z: z + maths.cos(lifted.way) });
		}
		const who = sim.crowd?.people[props.personOf(i)];
		// (On the arm, it stays there behind a guard: it's what does the guarding.)
		const up = shielded(f);
		f.shield = Math.min(1, Math.max(0, f.shield + (up ? 1 / SHIELD.raise : -1 / SHIELD.lower)));
		if (f.shieldTook > 0) wearShield(sim, f);
		if (f.holding < 0) continue;
		if (k !== "lift" && k !== "carry" && k !== "throwProp" && !up) putDown(sim, f, stoppedBy(sim, f));
		// (Someone held by the neck faces whoever has them.)
		else if (who) props.carry(i, neckPoint(sim, f, who), f.facing + Math.PI);
		else if (!holdIt(sim, f)) {
			// A wall kept it from them: it's out of their hands, where it is.
			props.release(i, { x: 0, y: 0, z: 0 }, f.index, sim.tick, false);
			emptyHands(f);
			f.action = freeAction();
		}
		if (f.holding < 0) continue;
		f.heldWas.set(f.heldAt);
		props.placed(i, f.heldAt);
	}
}

/**
 * What a cover held up for a shield has stopped (see SHIELD): it's that much the worse for it, and in the end it cracks
 * right through. Something heavy enough at once knocks it off their arm.
 */
function wearShield(sim: Works, f: FighterState): void {
	const props = sim.props as Props;
	const i = f.holding;
	const worth = f.shieldTook;
	f.shieldTook = 0;
	const by = (1 - f.index) as 0 | 1;
	const point = props.position(i);
	const hit = props.hit(i, point, { x: 0, y: 0, z: 0 }, units(worth));
	propWasHit(sim, i, point, strengthOf(worth), hit, by);
	if (!hit.broke) {
		if (worth < SHIELD.drops) return;
		// Up off their arm, and away to that side of them.
		const { x, z } = forwardOf(f);
		props.release(i, { x: z * 3 - x * 1.5, y: 4, z: -x * 3 - z * 1.5 }, f.index, sim.tick, false);
	}
	emptyHands(f);
}

/** How far from over its carrier's head a prop can be and still be in their hands (along the ground). */
function carrySlack(sim: Works, i: number): number {
	const half = (sim.props as Props).halfHeld(i);
	return Math.max(CARRY.least, Math.min(half.x, half.z) - CARRY.margin);
}

/**
 * Move a carried prop to where it's held (`at`, pointing along `yaw`), as
 * far as walls let it. What a fighter carries is solid to the arena's
 * walls and to buildings, like they are: against one it stays where it
 * fits, sliding along it, and keeps the way it points while turning would
 * put it in the wall. (It's a kinematic body, which the physics would move
 * through anything.) Returns false if that leaves it too far from their
 * hands to be held. (`lying`: how it's to lie, on its way up into their hands, where it's level.)
 */
function carryTo(sim: Works, i: number, at: Vec3, yaw: number, lying?: Readonly<Quat>): boolean {
	const props = sim.props as Props;
	const half = props.half(i);
	const pos = props.position(i);
	let lay = props.lay(i);
	const shape = new RAPIER.Cuboid(half.x - CARRY.skin, half.y - CARRY.skin, half.z - CARRY.skin);
	if (!carryAlong(sim, pos, lay, shape, at.x, at.y, at.z)) {
		// Stopped: what's left of the way, a direction at a time (so it slides along what stopped it).
		carryAlong(sim, pos, lay, shape, pos.x, at.y, pos.z);
		carryAlong(sim, pos, lay, shape, at.x, pos.y, pos.z);
		carryAlong(sim, pos, lay, shape, pos.x, pos.y, at.z);
	}
	// It turns to the way they face, no faster than `CARRY.turn` (they turn slower than that, so it
	// keeps up; after a wall has held it back it comes round, not snaps round), and only into room.
	const to = lying ?? carriedAs(props.kind(i), yaw);
	const turn = turnBetween(lay, to);
	const next = turn <= CARRY.turn ? to : between(lay, to, CARRY.turn / turn);
	if (turn > 1e-6) {
		// (Turned, it must be as far off a wall as moving leaves it: a wall's chunks are a little
		// smaller than the wall drawn, so only touching them is already in it.)
		const room = CARRY.gap - CARRY.skin;
		const inTheWay = sim.world.intersectionWithShape(
			pos,
			next,
			new RAPIER.Cuboid(half.x + room, half.y + room, half.z + room),
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => stopsCarried(sim, c.handle),
		);
		if (!inTheWay) lay = next;
	}
	const off = maths.hypot(at.x - pos.x, at.z - pos.z);
	if (off > carrySlack(sim, i) + CARRY.lost || Math.abs(at.y - pos.y) > CARRY.low + CARRY.lost) return false;
	props.place(i, pos, lay);
	return true;
}

/**
 * Move a carried prop's place (`pos`, changed here) straight to a point,
 * or as far that way as it can go before a wall. Returns whether it got there.
 */
function carryAlong(
	sim: Works,
	pos: Vec3,
	rot: { x: number; y: number; z: number; w: number },
	shape: InstanceType<typeof RAPIER.Cuboid>,
	x: number,
	y: number,
	z: number,
): boolean {
	const dx = x - pos.x;
	const dy = y - pos.y;
	const dz = z - pos.z;
	const far = maths.hypot(dx, dy, dz);
	// (One already in a wall, lifted from beside it, can still come out of it: only going in is stopped.)
	const hit =
		far < 1e-6
			? null
			: sim.world.castShape(
					pos,
					rot,
					{ x: dx, y: dy, z: dz },
					shape,
					CARRY.gap,
					1,
					false,
					RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
					undefined,
					undefined,
					undefined,
					(c) => stopsCarried(sim, c.handle),
				);
	if (!hit) {
		pos.x = x;
		pos.y = y;
		pos.z = z;
		return true;
	}
	// (The cast stops it the gap short of what it met. A little shorter still, measured square to that,
	// so that sliding along a wall from here it starts clear of the gap, not on its edge.)
	const n = hit.normal1;
	const square = Math.max(0.1, -(dx * n.x + dy * n.y + dz * n.z) / far);
	const share = Math.max(0, hit.time_of_impact * far - CARRY.clear / square) / far;
	pos.x += dx * share;
	pos.y += dy * share;
	pos.z += dz * share;
	return false;
}

/** Does a collider stop what a fighter carries? The arena's walls and blocks, and a building's standing chunks. */
export function stopsCarried(sim: Works, handle: number): boolean {
	if (sim.arenaWalls.has(handle)) return true;
	const d = sim.destruction;
	const chunk = d?.chunkOf(handle);
	return d !== null && d !== undefined && chunk !== undefined && d.state(chunk) === INTACT;
}

/**
 * A fighter can't walk on past where their hands would leave what they
 * carry: with it held back by a wall as far as it can be (`carrySlack`),
 * the part of their move that takes them further from it is dropped.
 */
export function tethered(sim: Works, f: FighterState, want: Vec3): Vec3 {
	const props = sim.props;
	const i = f.holding;
	if (!props || i < 0 || (f.action.kind !== "carry" && f.action.kind !== "throwProp")) return want;
	// (By the neck, or on the arm, it isn't over them to begin with.)
	if (f.holdingPerson || onTheArm(f.holdingKind)) return want;
	const p = props.position(i);
	const lx = f.pos.x - p.x;
	const lz = f.pos.z - p.z;
	const off = maths.hypot(lx, lz);
	if (off < carrySlack(sim, i)) return want;
	const further = (want.x * lx + want.z * lz) / off;
	if (further <= 0) return want;
	return { x: want.x - (lx / off) * further, y: want.y, z: want.z - (lz / off) * further };
}

/** Set the held prop down (or let it fall, if knocked out of their hands: `by` whoever's doing that was). */
export function putDown(sim: Works, f: FighterState, by: 0 | 1 | null = f.index): void {
	const props = sim.props;
	const i = f.holding;
	if (!props || i < 0) return;
	const fwd = forwardOf(f);
	props.release(i, { x: fwd.x * 1.5, y: 0.5, z: fwd.z * 1.5 }, f.index, sim.tick, false);
	emptyHands(f);
	if (by !== null && by !== f.index) saved(sim, props.personOf(i), by, "freed");
}

/** Whose doing it is that they've stopped what they were at: the other one's, if they've just been hit or grabbed. */
function stoppedBy(sim: Works, f: Readonly<FighterState>): 0 | 1 | null {
	if (f.action.kind === "held") return (1 - f.index) as 0 | 1;
	return f.lastHit && sim.tick - f.lastHit.tick <= 1 ? sentBy(f) : f.index;
}

/**
 * One of the street's people (`who`: their place in the crowd, or -1), saved by a fighter from the other one:
 * knocked out of their hands, or caught when they'd been thrown. It's told, those on that side cheer, and it's worth
 * a little of the meter, the first time for each of them (or two fighters could throw one back and forth for it).
 */
export function saved(sim: Works, who: number, by: 0 | 1, how: "freed" | "caught"): void {
	const crowd = sim.crowd;
	const p = crowd?.people[who];
	if (!crowd || !p || p.haunt) return;
	const f = sim.fighters[by];
	if (!p.saved && !f.koed) f.super = Math.min(1, f.super + SUPER.saved);
	p.saved = true;
	crowd.cheerFor(by);
	const point = { x: p.x, y: p.y + 0.85, z: p.z };
	sim.events.push({ type: "bystanderSaved", tick: sim.tick, who, point, by, how });
}
