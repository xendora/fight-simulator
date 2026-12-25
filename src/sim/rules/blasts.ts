/**
 * What goes off (cars, drums, pumps, live cable), what it leaves burning, and the water that puts that out.
 */

import { strengthOf, units } from "../../content/damage";
import { BLAST, FIRE, JET, PROP_SPECS, type PropSpec, SHOCK } from "../../content/props";
import * as maths from "../../maths";
import { type CombatContext, clearOfFlames, hurt, outOfTheWay } from "../combat";
import { centreOffset, type FighterState, forwardOf, setAction } from "../fighter";
import { chip, guardSays, wearGuard } from "../guard";
import type { Props } from "../props";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { putDown } from "./carrying";
import { blastProps, blastWalls, propWasHit } from "./strikes";

/** Burning wrecks and fuel drums whose time has come: each blows up. */
export function explosions(sim: Works, ctx: CombatContext): void {
	const props = sim.props;
	if (!props) return;
	for (const i of props.burnFuses()) {
		const { explodes: boom, shocks } = PROP_SPECS[props.kind(i)];
		if (shocks) shock(sim, i, shocks, ctx);
		if (!boom || !props.present(i)) continue;
		const point = props.position(i);
		// (Whoever broke it did this, and whatever it sets off in its turn.)
		const by = props.brokenBy(i);
		// Whoever was carrying it has it go off in their hands.
		for (const f of sim.fighters) if (f.holding === i) f.holding = -1;
		props.blownUp(i);
		ctx.events.push({
			type: "explosion",
			tick: ctx.tick,
			prop: i,
			point,
			radius: boom.radius,
			power: boom.damage / 3,
			by,
		});
		for (const f of sim.fighters) blastFighter(sim, f, point, boom.radius, boom.damage, by, ctx);
		blastProps(sim, point, boom.radius, BLAST.propFling, BLAST.propFling * 0.8, units(boom.damage), i, by);
		blastWalls(sim, point, boom.radius * BLAST.wreckShare, BLAST.debrisSpeed, by);
		// It leaves its fuel burning on the ground under it, and the wreck of it, if there's one.
		if (point.y < FIRE.low) sim.fires.light({ x: point.x, y: 0, z: point.z }, -1, by);
		if (props.present(i)) sim.fires.light(point, i, by);
	}
}

/**
 * A junction box goes off (see SHOCK): through everyone near it with their feet on the ground (or lying on it), the one
 * whose doing it is as much as the other; and whoever has just gone into it, on their feet or off them.
 */
function shock(sim: Works, i: number, live: NonNullable<PropSpec["shocks"]>, ctx: CombatContext): void {
	const props = sim.props as Props;
	const into = sim.inTheBox;
	sim.inTheBox = -1;
	if (!props.present(i)) return;
	const point = props.position(i);
	const by = props.brokenBy(i);
	const { radius } = live;
	ctx.events.push({ type: "shock", tick: ctx.tick, prop: i, point, radius, by });
	for (const f of sim.fighters) {
		if (f.koed) continue;
		if (f.index !== into) {
			const lying = f.action.kind === "knockdown" || f.action.kind === "getup";
			if (!f.grounded || (!lying && outOfTheWay(f))) continue;
			if (f.pos.y > point.y + SHOCK.high || point.y > f.pos.y + 2 * SHOCK.high) continue;
			if (props.distanceTo(i, { x: f.pos.x, y: Math.min(point.y, f.pos.y + 1), z: f.pos.z }) > radius) continue;
		}
		shocked(sim, f, point, live, by, ctx);
	}
}

/** It goes through one of them: hurt, and dazed on their feet; or lying there, only hurt. */
function shocked(
	sim: Works,
	f: FighterState,
	from: Readonly<Vec3>,
	{ damage: worth, stuns }: NonNullable<PropSpec["shocks"]>,
	by: 0 | 1 | null,
	ctx: CombatContext,
): void {
	if (f.holding >= 0) putDown(sim, f, by);
	const other = (1 - f.index) as 0 | 1;
	const dealt = hurt(f, units(worth), ctx);
	const back = maths.hypot(f.pos.x - from.x, f.pos.z - from.z) || 1;
	const dirX = (f.pos.x - from.x) / back;
	const dirZ = (f.pos.z - from.z) / back;
	const strength = strengthOf(worth);
	const mid = f.pos.y + centreOffset(f.def);
	const point = { x: f.pos.x, y: mid, z: f.pos.z };
	const down = f.hp <= 0;
	if (down) {
		f.koed = true;
		setAction(f, "launched");
		f.vel.x = (dirX * 4) / f.def.weight;
		f.vel.z = (dirZ * 4) / f.def.weight;
		f.vel.y = 4 / f.def.weight;
		f.grounded = false;
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: other });
	} else if (f.action.kind !== "knockdown" && f.action.kind !== "getup") {
		setAction(f, "stunned", stuns);
		f.action.shocked = true;
		f.vel.x = 0;
		f.vel.y = Math.min(0, f.vel.y);
		f.vel.z = 0;
	}
	f.hitStop = SHOCK.freeze;
	f.lastHit = { tick: ctx.tick, dirX, dirZ, strength, height: mid - f.pos.y, blocked: false, by };
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: other,
		victim: f.index,
		by,
		move: "shock",
		damage: dealt,
		counter: false,
		launch: down,
		combo: f.comboHits,
		comboDamage: f.comboDamage,
		dazed: !down,
		point,
		strength,
	});
}

/**
 * What's still burning (see FIRE): it burns whoever's in it, the one whose doing it is as much as the other, and what
 * stands beside it for long enough goes up too, by the doing of whoever started it.
 */
export function burn(sim: Works, ctx: CombatContext): void {
	const { fires, props } = sim;
	fires.step();
	if (props) douse(sim, ctx, props);
	if (!props || sim.rules.harmlessFire) return;
	for (const f of sim.fighters) {
		const last = fires.burnt[f.index];
		if (f.koed || clearOfFlames(f) || ctx.tick - last < FIRE.burn.every) continue;
		const fire = fires.list.find((b) => !b.doused && fires.short(b, f.pos, f.def.radius) < 0);
		if (!fire) continue;
		const at = { x: f.pos.x, y: f.pos.y + 0.1, z: f.pos.z };
		fires.burnt[f.index] = ctx.tick;
		// (Never the last of them: a round isn't decided by where someone happened to fall.)
		const worth = Math.round(units(FIRE.burn.damage) * (ctx.damageScale ?? 1));
		const damage = Math.min(worth, Math.max(0, f.hp - 1));
		f.hp -= damage;
		ctx.events.push({ type: "burn", tick: ctx.tick, victim: f.index, point: at, damage, by: fire.by });
	}
	for (const b of fires.list) {
		const since = b.age - FIRE.spread.after;
		if (b.doused || since < 0 || since % FIRE.spread.every !== 0) continue;
		for (let i = 0; i < props.count; i++) {
			if (i === b.prop || !props.present(i) || fires.from(b, i) > FIRE.spread.near) continue;
			if (!props.catchFire(i, FIRE.spread.fuse)) continue;
			propWasHit(sim, i, props.position(i), 0.2, { damage: 0, broke: true }, b.by, FIRE.spread.fuse);
		}
	}
}

/** The water of a broken main puts out what's burning near it, and what's about to go up (see JET). */
function douse(sim: Works, ctx: CombatContext, props: Props): void {
	const { near, by } = JET.douses;
	for (const { x, z } of sim.jets.open()) {
		for (const b of sim.fires.list) {
			if (sim.fires.distance(b, { x, y: b.at.y, z }) > near) continue;
			if (!b.doused) ctx.events.push({ type: "doused", tick: ctx.tick, prop: b.prop, point: { ...b.at } });
			b.doused = true;
			b.age += by;
		}
		for (let i = 0; i < props.count; i++) {
			if (!props.burning(i) || !props.present(i)) continue;
			const point = props.position(i);
			if (props.distanceTo(i, { x, y: point.y, z }) <= near && props.douse(i))
				ctx.events.push({ type: "doused", tick: ctx.tick, prop: i, point });
		}
	}
}

/** A fighter caught in a blast (`by` whose doing): hurt and thrown clear, less the further from it (blocked, they keep their feet). */
function blastFighter(
	sim: Works,
	f: FighterState,
	point: Vec3,
	radius: number,
	worth: number,
	by: 0 | 1 | null,
	ctx: CombatContext,
): void {
	if (outOfTheWay(f)) return;
	const mid = f.pos.y + centreOffset(f.def);
	let dx = f.pos.x - point.x;
	let dz = f.pos.z - point.z;
	const flat = maths.hypot(dx, dz);
	const d = maths.hypot(flat, mid - point.y);
	if (d > radius + f.def.radius) return;
	if (flat > 1e-3) {
		dx /= flat;
		dz /= flat;
	} else {
		const fwd = forwardOf(f);
		dx = -fwd.x;
		dz = -fwd.z;
	}
	const falloff = 1 - (1 - BLAST.edge) * Math.min(1, d / radius);
	const facing = forwardOf(f);
	const front = -(dx * facing.x + dz * facing.z) > 0.17;
	const other = (1 - f.index) as 0 | 1;
	const hitAt = { x: f.pos.x, y: mid, z: f.pos.z };
	const strength = Math.min(1, 0.5 + 0.5 * falloff);
	f.hitStop = 8;
	if (front && f.grounded && (f.action.kind === "guard" || f.action.kind === "blockstun")) {
		chip(f, units(worth) * falloff * BLAST.guarded * (ctx.damageScale ?? 1));
		setAction(f, "blockstun", 22);
		f.vel.x = dx * 5;
		f.vel.z = dz * 5;
		wearGuard(f, worth * falloff, ctx.tick);
		ctx.events.push({
			type: "block",
			tick: ctx.tick,
			attacker: other,
			victim: f.index,
			move: "explosion",
			point: hitAt,
			strength,
			...guardSays(f),
		});
		return;
	}
	// (Whatever they were carrying is dropped.)
	if (f.holding >= 0) putDown(sim, f, by);
	const dealt = hurt(f, units(worth) * falloff, ctx);
	setAction(f, "launched");
	f.vel.x = (dx * BLAST.fling[0] * falloff) / f.def.weight;
	f.vel.z = (dz * BLAST.fling[0] * falloff) / f.def.weight;
	f.vel.y = (BLAST.fling[1] * (0.6 + 0.4 * falloff)) / f.def.weight;
	f.grounded = false;
	if (f.hp <= 0) {
		f.koed = true;
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: other });
	}
	f.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: mid - f.pos.y, blocked: false, by };
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: other,
		victim: f.index,
		by,
		move: "explosion",
		damage: dealt,
		counter: false,
		launch: true,
		combo: f.comboHits,
		comboDamage: f.comboDamage,
		point: hitAt,
		strength,
	});
}
