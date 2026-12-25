/**
 * What's in somebody's hands, swung.
 */

import { strengthOf, units } from "../../content/damage";
import { CARRY, landsAs, type PropKind } from "../../content/props";
import { isPost, SWUNG, swingOf } from "../../content/swings";
import * as maths from "../../maths";
import type { CombatContext } from "../combat";
import { INTACT } from "../destruction";
import { centreOffset, type FighterState, freeAction } from "../fighter";
import { RAPIER } from "../physics";
import type { Props } from "../props";
import { type Swung, swingFrame, swingOnto, swungAt } from "../swing";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { emptyHands, putDown } from "./carrying";
import { nearestOn } from "./lines";
import { PROP_HITSTOP, propWasHit, smashAt } from "./strikes";

/** What's being swung is tried for what's in its way at so many places a tick. */
const SWING_STEPS = 5;
/** Broken over someone (or on the ground), a crate is done for: more damage than it can take (units of X). */
const BROKEN_OVER = 10;

/**
 * Swinging what they've picked up (see SWINGS). It goes along its path by hand, too fast for the physics to say
 * what's in its way, so that's worked out here, a part of the tick at a time: standing walls and the arena's own keep
 * it from being wound back any further, and on its way round it breaks through what it can and is stopped by the
 * rest; loose things are sent flying, once each; and then there's whoever it's meant for.
 */
export function swingOn(sim: Works, f: FighterState, ctx: CombatContext): void {
	const props = sim.props as Props;
	const i = f.holding;
	const a = f.action;
	const kind = a.swung;
	const s = kind && swingOf(kind);
	if (!kind || !s) {
		putDown(sim, f);
		return;
	}
	props.swinging(i, true);
	const now = swingFrame(f);
	const put = (at: number) => {
		const swung = swungAt(f, kind, at);
		props.place(i, swung.at, swung.q);
		return swung;
	};
	// (Only what's built is in its way going back, as it is to something carried: it goes past anything loose.)
	const clear = (at: number) => swingMeets(sim, i, swungAt(f, kind, at)).every((m) => m.prop !== undefined);
	if (now <= s.startup) {
		// Wound back, as far as there's room for it.
		if (!clear(now)) {
			const was = Math.min(a.checked?.wound ?? 1, Math.max(0, now - 1) / s.startup);
			let k = 1;
			for (; k > -0.1; k -= 0.25) {
				a.checked = { wound: was * Math.max(0, k) };
				if (clear(now)) break;
			}
			if (k <= -0.1) {
				// (No room for it at all: it's out of their hands.)
				putDown(sim, f);
				f.action = freeAction();
				return;
			}
		}
		put(now);
		return;
	}
	if (now > s.startup + s.active) {
		// Back up over their head. (Something in its way: they let go of it.)
		if (clear(now)) put(now);
		else putDown(sim, f);
		return;
	}
	// On its way. (Once it's been stopped it stays where that was.)
	const opp = sim.fighters[1 - f.index] as FighterState;
	const from = Math.max(s.startup, now - 1);
	let was = from;
	for (let n = 1; n <= SWING_STEPS && a.checked?.stopped === undefined; n++) {
		const at = from + ((now - from) * n) / SWING_STEPS;
		const swung = swungAt(f, kind, at);
		if (swingThrough(sim, f, i, kind, swung, was)) {
			a.checked = { ...a.checked, stopped: (was - s.startup) / s.active };
			break;
		}
		if (!a.connected && swingTouches(sim, i, swung, opp)) {
			// (The moment it touches them: it's held on that.)
			let on = at;
			let off = was;
			for (let m = 0; m < 5; m++) {
				const mid = (off + on) / 2;
				if (swingTouches(sim, i, swungAt(f, kind, mid), opp)) on = mid;
				else off = mid;
			}
			if (swingLandsOn(sim, f, opp, i, kind, off, ctx)) return;
		}
		was = at;
	}
	if (f.holding !== i) return;
	const swung = put(now);
	if (now >= s.startup + s.active && s.how !== "round") swingDown(sim, f, i, kind, swung);
}

/** Swung, it has reached the opponent, on this frame (whole or part). True if that's the end of it for this tick. */
function swingLandsOn(
	sim: Works,
	f: FighterState,
	opp: FighterState,
	i: number,
	kind: PropKind,
	frame: number,
	ctx: CombatContext,
): boolean {
	const props = sim.props as Props;
	const s = swingOf(kind) as NonNullable<ReturnType<typeof swingOf>>;
	const a = f.action;
	const swung = swungAt(f, kind, frame);
	const chest = { x: opp.pos.x, y: opp.pos.y + 1.35 * centreOffset(opp.def), z: opp.pos.z };
	const point = swingNearest(sim, i, swung, chest);
	const came = swingOnto(f, opp, kind, point, swung, props.mass(i), ctx);
	if (!came) return false;
	props.put(i, swung.at, swung.q);
	const { way, out } = swung;
	const until = ctx.tick + f.hitStop + 1;
	if (came === "parry") {
		// Turned aside, and out of their hands: back past whoever swung it.
		emptyHands(f);
		props.leave(i, { x: way.x * 3 - out.x * 2, y: 3, z: way.z * 3 - out.z * 2 }, { x: 0, y: 4, z: 0 }, f.index, until);
		return true;
	}
	a.behind = a.frame - frame;
	const progress = (frame - s.startup) / s.active;
	if (came === "block") a.checked = { ...a.checked, stopped: progress };
	else a.checked = { ...a.checked, landed: progress };
	if (s.how === "down") {
		// Down on them, and on after them, as a thrown car goes on.
		emptyHands(f);
		const on = came === "hit" ? 3.5 : 1;
		props.leave(
			i,
			{ x: out.x * on, y: -1.5, z: out.z * on },
			{ x: out.z * 0.8, y: 0, z: -out.x * 0.8 },
			f.index,
			until,
		);
	}
	const strength = strengthOf(s.damage);
	const spent = s.how === "over" ? BROKEN_OVER : SWUNG.wear;
	const hit = props.wear(i, point, units(spent));
	propWasHit(sim, i, point, strength, { damage: hit.damage, broke: hit.broke && !isPost(kind) }, f.index);
	if (hit.broke && f.holding === i) {
		// (Smashed; or a post, bent double: no more use.)
		emptyHands(f);
		if (props.present(i)) props.leave(i, { x: way.x * 4, y: 2, z: way.z * 4 }, { x: 0, y: 5, z: 0 }, f.index, until);
	}
	return true;
}

/** Brought down on nobody: a crate breaks on the ground, and a car is left where it is. */
function swingDown(sim: Works, f: FighterState, i: number, kind: PropKind, swung: Readonly<Swung>): void {
	const props = sim.props as Props;
	const over = swingOf(kind)?.how === "over";
	const landed = f.action.checked?.stopped === undefined;
	emptyHands(f);
	props.put(i, swung.at, swung.q);
	props.release(i, { x: 0, y: 0, z: 0 }, f.index, sim.tick, false);
	if (!landed) return;
	const point = { x: swung.at.x, y: f.pos.y, z: swung.at.z };
	const strength = landsAs(kind, 1);
	sim.events.push({ type: "propLand", tick: sim.tick, prop: i, point, strength, by: f.index });
	const hit = props.hit(i, point, { x: 0, y: 0, z: 0 }, units(over ? BROKEN_OVER : SWUNG.wear));
	propWasHit(sim, i, point, strength, hit, f.index);
}

/**
 * What something swung meets, there: walls it breaks through (a few chunks of them: `SWUNG.holes`), other props sent
 * flying. True if it's stopped by it: the arena's own walls, more of a building than it can break, a car. (`before`
 * is the frame it was last clear on.)
 */
function swingThrough(
	sim: Works,
	f: FighterState,
	i: number,
	kind: PropKind,
	swung: Readonly<Swung>,
	before: number,
): boolean {
	const s = swingOf(kind);
	const props = sim.props;
	if (!s || !props) return false;
	const a = f.action;
	const { way } = swung;
	const meets = swingMeets(sim, i, swung, a.swept);
	let stopped = false;
	let wall: Vec3 | null = null;
	for (const m of meets) {
		const middle = m.prop === undefined ? m.at : props.position(m.prop);
		const point = swingNearest(sim, i, swung, middle);
		if (m.prop !== undefined) {
			// (Once each a swing. Something light goes; a car hardly notices, and nor does a post in the ground till it snaps.)
			a.swept ??= [];
			a.swept.push(m.prop);
			const mass = props.mass(m.prop);
			const push = Math.min(mass, SWUNG.stops / 2) * s.shove;
			const hit = props.hit(m.prop, point, { x: way.x * push, y: push * 0.25, z: way.z * push }, units(s.damage * 0.6));
			propWasHit(sim, m.prop, point, strengthOf(s.damage), hit, f.index);
			if (mass > SWUNG.stops) stopped = true;
			continue;
		}
		if (m.chunk !== undefined && s.breaks > 0 && (a.holes ?? 0) < SWUNG.holes) {
			// (One already gone with the last.)
			if (sim.destruction?.state(m.chunk) !== INTACT) continue;
			a.holes = (a.holes ?? 0) + 1;
			if (smashAt(sim, point, way, s.breaks, f.index) > 0 && sim.destruction?.state(m.chunk) !== INTACT) continue;
		}
		stopped = true;
		wall = point;
	}
	if (!stopped) return false;
	f.hitStop = Math.max(f.hitStop, PROP_HITSTOP);
	a.connected = true;
	if (wall) {
		const back = { x: -way.x, y: 0, z: -way.z };
		const l = maths.hypot(back.x, back.z) || 1;
		const normal = { x: back.x / l, y: 0, z: back.z / l };
		sim.events.push({
			type: "wallCrack",
			tick: sim.tick,
			point: wall,
			normal,
			strength: 0.2 + 0.4 * strengthOf(s.damage),
		});
	}
	const at = wall ?? swung.at;
	const hit = props.wear(i, at, units(s.how === "over" ? BROKEN_OVER : SWUNG.wear));
	propWasHit(sim, i, at, strengthOf(s.damage), { damage: hit.damage, broke: hit.broke && !isPost(kind) }, f.index);
	if (hit.broke) {
		emptyHands(f);
		if (props.present(i)) {
			// (From where it had got to, not in what stopped it.)
			const short = swungAt(f, kind, before);
			props.put(i, short.at, short.q);
			props.leave(i, { x: -way.x * 2, y: 1, z: -way.z * 2 }, { x: 0, y: -3, z: 0 }, f.index, sim.tick + f.hitStop + 1);
		}
	}
	return true;
}

/** Everything solid that something swung is in, there: walls (a building's chunks, the arena's own), and other props (but not these). */
function swingMeets(
	sim: Works,
	i: number,
	swung: Readonly<Swung>,
	but?: readonly number[],
): { chunk?: number; prop?: number; at: Vec3 }[] {
	const props = sim.props as Props;
	const half = props.half(i);
	const handles: number[] = [];
	sim.world.intersectionsWithShape(
		swung.at,
		swung.q,
		new RAPIER.Cuboid(half.x - CARRY.skin, half.y - CARRY.skin, half.z - CARRY.skin),
		(c) => {
			handles.push(c.handle);
			return true;
		},
		RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
	);
	// (In a fixed order, whatever order the physics came on them in.)
	handles.sort((x, y) => x - y);
	const out: { chunk?: number; prop?: number; at: Vec3 }[] = [];
	const d = sim.destruction;
	for (const h of handles) {
		const prop = props.propOf(h);
		if (prop !== undefined) {
			if (prop !== i && props.present(prop) && !but?.includes(prop)) out.push({ prop, at: swung.at });
			continue;
		}
		if (sim.arenaWalls.has(h)) {
			out.push({ at: sim.world.getCollider(h)?.translation() ?? swung.at });
			continue;
		}
		const chunk = d?.chunkOf(h);
		// (Furniture flies, and rubble is no hindrance.)
		if (chunk !== undefined && d?.state(chunk) === INTACT) out.push({ chunk, at: d.def(chunk).center });
	}
	return out;
}

/** Is something swung on a fighter, there? Its box against the line up the middle of them. */
function swingTouches(sim: Works, i: number, swung: Readonly<Swung>, f: Readonly<FighterState>): boolean {
	const props = sim.props as Props;
	const place = swungPlace(sim, swung);
	const r = f.def.radius + SWUNG.touch;
	let from = f.pos.y + f.def.radius;
	let to = f.pos.y + 2 * centreOffset(f.def) - f.def.radius;
	const p = sim.probe;
	p.x = f.pos.x;
	p.z = f.pos.z;
	const away = (y: number) => {
		p.y = y;
		return props.distanceFrom(i, place, p);
	};
	// (It's convex: one height is nearest, found by thirds.)
	for (let n = 0; n < 10; n++) {
		const third = (to - from) / 3;
		const a = away(from + third);
		const b = away(to - third);
		if (Math.min(a, b) <= r) return true;
		if (a < b) to -= third;
		else from += third;
	}
	return false;
}

/** The nearest point of something swung to a place. */
function swingNearest(sim: Works, i: number, swung: Readonly<Swung>, to: Readonly<Vec3>): Vec3 {
	return nearestOn((sim.props as Props).half(i), swung.at, swung.q, to);
}

/** Where something swung is, as the props keep places. */
function swungPlace(sim: Works, { at, q }: Readonly<Swung>): Float32Array {
	const o = sim.swungBox;
	o[0] = at.x;
	o[1] = at.y;
	o[2] = at.z;
	o[3] = q.x;
	o[4] = q.y;
	o[5] = q.z;
	o[6] = q.w;
	return o;
}
