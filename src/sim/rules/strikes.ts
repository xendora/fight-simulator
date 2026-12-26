/**
 * What a blow does to whatever else it reaches: the street's things, the buildings, the walls round it all. And what
 * everything else that hits those comes to in the end (`propWasHit`, `smashAt`).
 */

import { SMASH } from "../../content/city";
import { units } from "../../content/damage";
import { bodyScale } from "../../content/fighters";
import { MOVES, type MoveId } from "../../content/moves";
import { range, STOMP } from "../../content/power";
import { CATCH, PROP_SPECS } from "../../content/props";
import * as maths from "../../maths";
import { activeHitbox, type CombatContext } from "../combat";
import type { Smashing } from "../destruction";
import { type FighterState, forwardOf } from "../fighter";
import type { Props } from "../props";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { noteDebris, sayOff } from "./falling";

/**
 * A thump by a manhole cover blows it out of the road (see `blastProps`): one that would throw something up there at
 * this speed (m/s), and then this many times faster than that, but no more than `most`; `out` along the ground, and going
 * over and over (`over`, radians a second).
 */
const BLOWN = { from: 2.6, up: 1.7, most: 9, out: 0.6, over: 7 } as const;
/** A cover on its way at somebody, struck out of the air: it's off up over whoever threw it (m/s, along the ground and up), and nobody's any more. */
const BATTED = { along: 5, up: 7 } as const;

/** Impulse (kg·m/s) per unit of X a strike shoves a prop with, and the most speed it can give one. */
const STRIKE_SHOVE = 260;
const MAX_SHOVE_SPEED = 9;
/** Freeze on striking a prop. */
export const PROP_HITSTOP = 5;

/**
 * Strikes that meet a prop instead of the opponent: it's dented and
 * shoved, and the blow stops there (a short freeze, as on a hit).
 */
export function strikeProps(sim: Works): void {
	const props = sim.props;
	if (!props) return;
	for (const f of sim.fighters) {
		const a = f.action;
		if (f.hitStop > 0 || a.kind !== "attack" || a.connected) continue;
		const hb = activeHitbox(f);
		if (!hb) continue;
		// Something light on its way at them is broken on whatever they meet it with (see CATCH).
		const on = props.touching(hb.center, hb.radius + CATCH.meet, 1 - f.index);
		const met = on >= 0 && props.mass(on) <= CATCH.mass && props.personOf(on) < 0;
		const i = met ? on : props.touching(hb.center, hb.radius);
		if (i < 0) continue;
		const move = MOVES[a.move as MoveId];
		const boost = a.power === undefined ? 1 : 1 + a.power;
		const damage = units(move.damage) * f.def.power * boost;
		const fwd = { x: maths.sin(f.facing), z: maths.cos(f.facing) };
		// A shove that a crate feels and a car barely does.
		const push = Math.min(STRIKE_SHOVE * move.damage * boost, props.mass(i) * MAX_SHOVE_SPEED);
		// (An iron cover isn't: it's knocked out of the way.)
		const iron = met && PROP_SPECS[props.kind(i)].shield === true;
		if (iron) {
			const { along, up } = BATTED;
			props.release(i, { x: fwd.x * along, y: up, z: fwd.z * along }, f.index, sim.tick, false);
		}
		const hard = met && !iron ? Math.max(damage, props.health(i)) : damage;
		const hit = props.hit(i, hb.center, { x: fwd.x * push, y: push * 0.25, z: fwd.z * push }, hard);
		a.connected = true;
		a.hits++;
		f.hitStop = PROP_HITSTOP;
		propWasHit(sim, i, hb.center, Math.min(1, (move.damage * boost) / 2.5), hit, f.index);
	}
}

/** A stomp's blast: props round it are thrown up and out and damaged, and a strong one blows the walls out. */
export function stompBlast(sim: Works, point: Vec3, radius: number, power: number, by: FighterState): void {
	blastProps(
		sim,
		point,
		radius,
		1 + 4 * power,
		1.5 + 4.5 * power,
		units(range(STOMP.damage, power)) * by.def.power,
		-1,
		by.index,
	);
	if (power >= SMASH.stompBreaks) blastWalls(sim, point, radius * SMASH.stompShare, 6 + 8 * power, by.index);
}

/**
 * A blast at a point: props within `radius` are thrown outward and upward
 * (at these speeds, m/s, at its heart) and damaged, less the further off.
 * `skip` is a prop to leave out (the one that blew up); `by`, whose doing
 * it is.
 */
export function blastProps(
	sim: Works,
	point: Vec3,
	radius: number,
	out: number,
	up: number,
	damage: number,
	skip: number,
	by: 0 | 1 | null,
): void {
	const props = sim.props;
	if (!props) return;
	for (let i = 0; i < props.count; i++) {
		if (i === skip || !(props.present(i) || props.isSet(i))) continue;
		const p = props.position(i);
		const dx = p.x - point.x;
		const dz = p.z - point.z;
		const d = maths.hypot(dx, dz);
		if (d > radius || Math.abs(p.y - point.y) > 3) continue;
		const falloff = 1 - 0.5 * (d / radius);
		const m = props.mass(i);
		const quick = Math.sqrt(PROP_SPECS[props.kind(i)].falls ?? 1);
		const nx = d > 1e-3 ? dx / d : 0;
		const nz = d > 1e-3 ? dz / d : 0;
		if (props.isSet(i)) {
			// Out of the road, and up over it, if there's enough of a thump under it: at the other one, if it's a fighter's doing.
			if (up * falloff < BLOWN.from) continue;
			props.summon(i);
			const rises = Math.min(BLOWN.most, up * falloff * BLOWN.up);
			const vel = { x: nx * out * falloff * BLOWN.out, y: rises, z: nz * out * falloff * BLOWN.out };
			const over = { x: nz * BLOWN.over, y: 1, z: -nx * BLOWN.over };
			props.release(i, vel, by ?? -1, sim.tick, by !== null, over);
			propWasHit(sim, i, p, 0.6, { damage: 0, broke: false }, by);
			continue;
		}
		const hit = props.hit(
			i,
			{ x: p.x - nx * 0.3, y: p.y - 0.2, z: p.z - nz * 0.3 },
			// (As high whatever it falls at.)
			{ x: nx * m * out * falloff, y: m * up * falloff * quick, z: nz * m * out * falloff },
			damage * falloff,
		);
		propWasHit(sim, i, p, Math.min(1, 0.3 + 0.7 * falloff), hit, by);
	}
}

/** Tell the world a prop was hit, and by whose doing; and if that set it alight, that too. */
export function propWasHit(
	sim: Works,
	i: number,
	point: Vec3,
	strength: number,
	hit: { damage: number; broke: boolean },
	by: 0 | 1 | null,
	fuse = PROP_SPECS[(sim.props as Props).kind(i)].explodes?.fuse,
	ram = false,
): void {
	sim.events.push({
		type: "propHit",
		tick: sim.tick,
		prop: i,
		point: { ...point },
		strength,
		damage: hit.damage,
		broke: hit.broke,
		by,
		...(ram ? { ram } : {}),
	});
	// (Whatever comes of its breaking is theirs too: see `explosions`.)
	if (hit.broke) sim.props?.blame(i, by);
	if (hit.broke && fuse !== undefined) sim.events.push({ type: "ignite", tick: sim.tick, prop: i, fuse });
	const live = hit.broke ? (sim.props?.crackling(i) ?? -1) : -1;
	if (live >= 0) {
		const at = (sim.props as Props).position(i);
		sim.events.push({ type: "crackle", tick: sim.tick, prop: i, point: at, fuse: live });
	}
}

/** Blow out the building chunks round a point, by whose doing; tells the renderer and sound. */
export function blastWalls(sim: Works, point: Vec3, radius: number, speed: number, by: 0 | 1 | null): number {
	if (!sim.destruction) return 0;
	const broke = sim.destruction.blast(point, radius, speed, sim.rng);
	if (broke > 0) {
		noteDebris(sim, by);
		const of = sim.destruction.went();
		sim.events.push({ type: "smash", tick: sim.tick, point: { ...point }, strength: 1, chunks: broke, ...of, by });
	} else if (sim.destruction.tookOff) {
		noteDebris(sim, by);
		sayOff(sim, by);
	}
	return broke;
}

/**
 * A heavy strike that meets a wall knocks a hole in it (once per strike).
 * It doesn't stop the strike: whoever is behind the wall can still be hit.
 */
export function strikeWalls(sim: Works, ctx: CombatContext): void {
	const d = sim.destruction;
	if (!d) return;
	for (const f of sim.fighters) {
		const a = f.action;
		if (f.hitStop > 0 || a.kind !== "attack" || a.brokeWall) continue;
		const hb = activeHitbox(f);
		if (!hb) continue;
		const worth = hb.move.damage * (a.power === undefined ? 1 : 1 + a.power) * f.def.power;
		if (worth < SMASH.strikeBreaks || !d.touching(hb.center, hb.radius)) continue;
		a.brokeWall = true;
		const k = Math.min(1, (worth - SMASH.strikeBreaks) / (SMASH.fullStrike - SMASH.strikeBreaks));
		const fwd = forwardOf(f);
		const broke = d.blast(
			{ x: hb.center.x - fwd.x * 0.3, y: hb.center.y, z: hb.center.z - fwd.z * 0.3 },
			range(SMASH.strikeRadius, k) * bodyScale(f.def),
			7 + 9 * k,
			sim.rng,
			true,
		);
		if (broke > 0 || d.cracks || d.tookOff) noteDebris(sim, f.index);
		if (broke === 0 && !d.cracks) {
			sayOff(sim, f.index);
			continue;
		}
		f.hitStop = Math.max(f.hitStop, PROP_HITSTOP);
		ctx.events.push({
			type: "smash",
			tick: ctx.tick,
			point: { ...hb.center },
			strength: 0.4 + 0.6 * k,
			chunks: broke,
			...d.went(),
			by: f.index,
			...(d.cracks ? { cracked: true } : {}),
		});
	}
}

/** A heavy strike that lands on one of the arena's own walls: it can't break it, but it cracks it. */
export function strikeArenaWalls(sim: Works, ctx: CombatContext): void {
	for (const f of sim.fighters) {
		const a = f.action;
		if (f.hitStop > 0 || a.kind !== "attack" || a.brokeWall) continue;
		const hb = activeHitbox(f);
		if (!hb) continue;
		const worth = hb.move.damage * (a.power === undefined ? 1 : 1 + a.power) * f.def.power;
		if (worth < SMASH.strikeBreaks) continue;
		for (const block of sim.wallBlocks) {
			// The nearest point of the wall to the fist or foot.
			const c = block.center;
			const h = block.half;
			const point = {
				x: Math.max(c.x - h.x, Math.min(c.x + h.x, hb.center.x)),
				y: Math.max(c.y - h.y, Math.min(c.y + h.y, hb.center.y)),
				z: Math.max(c.z - h.z, Math.min(c.z + h.z, hb.center.z)),
			};
			let nx = hb.center.x - point.x;
			let ny = hb.center.y - point.y;
			let nz = hb.center.z - point.z;
			let gap = maths.hypot(nx, ny, nz);
			if (gap > hb.radius) continue;
			if (gap < 1e-6) {
				// The blow reached right into the wall: it's cracked where it went in, facing back at whoever struck it.
				nx = f.pos.x - point.x;
				ny = 0;
				nz = f.pos.z - point.z;
				gap = maths.hypot(nx, nz) || 1;
			}
			a.brokeWall = true;
			const k = Math.min(1, (worth - SMASH.strikeBreaks) / (SMASH.fullStrike - SMASH.strikeBreaks));
			ctx.events.push({
				type: "wallCrack",
				tick: ctx.tick,
				point,
				normal: { x: nx / gap, y: ny / gap, z: nz / gap },
				strength: 0.25 + 0.5 * k,
			});
			break;
		}
	}
}

/**
 * Break building chunks round a point; tells the renderer and sound. `by` is whose doing it is, and `through`
 * whose body went through (if it was one).
 */
export function smashAt(
	sim: Works,
	point: Vec3,
	dir: Vec3,
	speed: number,
	by: 0 | 1 | null,
	through?: 0 | 1,
	hole?: number,
	how?: Smashing,
): number {
	if (!sim.destruction) return 0;
	const broke = sim.destruction.smash(point, dir, speed, sim.rng, hole, how);
	const { cracks } = sim.destruction;
	if (broke === 0 && !cracks && sim.destruction.tookOff) {
		noteDebris(sim, by, through);
		sayOff(sim, by);
	}
	if (broke > 0 || cracks) {
		noteDebris(sim, by, through);
		sim.events.push({
			type: "smash",
			tick: sim.tick,
			point: { ...point },
			strength: Math.min(1, speed / SMASH.fullSpeed),
			chunks: broke,
			...sim.destruction.went(),
			by,
			...(through === undefined ? {} : { through }),
			...(cracks ? { cracked: true } : {}),
		});
	}
	return broke;
}
