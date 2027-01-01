/**
 * The people in the street, and survival's shades: what the fight does to them, and what they do to it.
 */

import { CROWD, HARM, harmOf } from "../../content/crowd";
import { BURST } from "../../content/flow";
import { SUPER, SUPER_HURL } from "../../content/grabs";
import { LASH, range, TEAR } from "../../content/power";
import { FIRE, PROP_SPECS, SHOCK } from "../../content/props";
import { BRUTE, SHADE, type ShadeKind, SLINGER } from "../../content/shades";
import * as maths from "../../maths";
import { activeHitbox, type CombatContext, isAttacking } from "../combat";
import { INTACT } from "../destruction";
import type { SimEvent } from "../events";
import { centreOffset, type FighterState, forwardOf, movedBy, sentBy } from "../fighter";
import { alongLash } from "../lash";
import type { PropBox } from "../props";
import { shadeLands, topOf } from "../shadeBlows";
import { swingFrame, swingLands, swungAt } from "../swing";
import { tearing } from "../tear";
import { DT } from "../time";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { debrisOnCrowd } from "./falling";
import { solidAlong } from "./lines";

/** Ticks from a call to the shades being let go (they rise out of the ground in that time). */
const SHADES_RISE = 45;

/**
 * The street's people, a tick on: they run from the fighters and from
 * whatever just happened (this tick's events), and keep out of the props.
 */
export function stepCrowd(sim: Works): void {
	const crowd = sim.crowd;
	if (!crowd) return;
	for (let k = sim.events.length - 1; k >= 0; k--) {
		const e = sim.events[k] as SimEvent;
		if (e.tick !== sim.tick) break;
		// People take fright at anything loud (what they do about it goes by what it was), and are thrown down by a blast.
		if (e.type === "explosion") crowd.scare("blast", e.point, e.radius * 3.5, e.radius * 0.9, e.by);
		else if (e.type === "shock") crowd.scare("blast", e.point, SHOCK.scares, e.radius, e.by, SHOCK.crowd);
		else if (e.type === "stompImpact")
			crowd.scare("loud", e.point, e.radius * 2.2, e.radius * 0.75, e.who, range(HARM.stomp, e.power));
		// (A thunderclap: whoever is in the wave's way is its own business: see `waveOn`.)
		else if (e.type === "clap" || e.type === "fault") crowd.scare("loud", e.point, e.reach * 1.4);
		// (Someone breaking out: whoever is right there is thrown off their feet, and the other's shades are done for.)
		else if (e.type === "burst") crowd.throwBack(e.point, BURST.reach, e.who);
		else if (e.type === "smash" && e.chunks > 0)
			crowd.scare("collapse", e.point, 8, 1.6, e.by, range(HARM.wall, e.strength));
		else if (e.type === "fittingLand" && e.strength >= 0.25) crowd.scare("collapse", e.point, 5);
		else if ((e.type === "hit" && e.strength >= 0.6) || (e.type === "propHit" && e.broke))
			crowd.scare("blow", e.point, 6);
		// A good blow gets a cheer from whoever landed it has on their side.
		if (e.type === "hit" && e.strength >= 0.45 && e.damage > 0) crowd.cheerFor(e.attacker);
	}
	// Whoever is in the way of the fight is hurt by it, or killed (see HARM): by a strike...
	for (const f of sim.fighters) {
		const hb = f.action.kind === "attack" ? activeHitbox(f) : null;
		if (hb) {
			const worth = hb.move.damage * (1 + (f.action.power ?? 0)) * f.def.power;
			const speed = 5 + 4 * hb.move.damage;
			const harm = HARM.strike[0] + HARM.strike[1] * worth;
			const way = forwardOf(f);
			crowd.strike(hb.center, hb.radius + 0.15, way.x, way.z, speed, f.index, f.index, speed >= BRUTE.felled, harm);
		}
		// ...by whatever is being swung, all along it...
		if (f.action.kind === "swing" && f.holding >= 0 && f.holdingKind && swingLands(f.holdingKind, swingFrame(f))) {
			const { at, way, out } = swungAt(f, f.holdingKind, swingFrame(f));
			const l = maths.hypot(way.x, way.z) || 1;
			const { half, mass } = PROP_SPECS[f.holdingKind];
			const long = Math.max(half.x, half.y, half.z);
			const harm = harmOf(HARM.swing, mass);
			for (const k of long > 0.6 ? [-0.7, 0, 0.7] : [0]) {
				const p = { x: at.x + out.x * long * k, y: at.y, z: at.z + out.z * long * k };
				crowd.strike(p, 0.55, way.x / l, way.z / l, 9, f.index, f.index, true, harm);
			}
		}
		// ...by the end of a scarf lashed out, all the way it came this tick...
		const { lash } = f.action;
		if (f.action.kind === "lash" && lash && !lash.turned && lash.at > lash.was) {
			const { dirX, dirZ } = lash;
			const l = maths.hypot(dirX, dirZ) || 1;
			const parts = Math.max(1, Math.ceil((lash.at - lash.was) / 0.5));
			for (let k = 1; k <= parts; k++) {
				const p = alongLash(lash, lash.was + ((lash.at - lash.was) * k) / parts);
				crowd.strike(p, LASH.wide + 0.1, dirX / l, dirZ / l, LASH.crowd, f.index);
			}
		}
		// ...by someone tearing through...
		if (tearing(f)) {
			const mid = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
			crowd.strike(mid, TEAR.hole * 0.8, f.action.dirX ?? 0, f.action.dirZ ?? 0, 8, f.index, f.index, true);
		}
		// ...by a body flung the length of the block (everyone along the line of a super hurl: whoever's in the way of
		// the body itself, and whoever it goes close by)...
		if (f.action.kind === "launched" && f.action.rocket) {
			const mid = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
			const { dirX = 0, dirZ = 0 } = f.action;
			const harm = harmOf(SUPER_HURL.speed, HARM.body);
			crowd.strike(mid, SUPER_HURL.bore, dirX, dirZ, 9, undefined, sentBy(f), true, harm, f.def.radius);
		}
	}
	// ...and by anything thrown, for as long as it's still going (a car goes on after it has hit someone).
	const flying = sim.props;
	for (let i = 0; flying && i < flying.count; i++) {
		const by = flying.threw(i);
		if (by < 0 || !flying.present(i)) continue;
		const v = flying.velocity(i);
		const speed = maths.hypot(v.x, v.z);
		if (speed < CROWD.bowlSpeed) {
			flying.settled(i);
			continue;
		}
		const half = flying.half(i);
		crowd.strike(
			flying.position(i),
			Math.max(half.x, half.z),
			v.x / speed,
			v.z / speed,
			Math.min(9, speed * 0.6),
			undefined,
			by === 0 ? 0 : 1,
			true,
			harmOf(speed, flying.mass(i)),
		);
	}
	// ...and by falling masonry.
	debrisOnCrowd(sim, crowd);
	// Anyone leaning out of a window that's no longer there goes down with it.
	const d = sim.destruction;
	if (d) {
		for (let k = crowd.street; k < crowd.people.length; k++) {
			const perch = (crowd.people[k] as (typeof crowd.people)[number]).perch;
			if (perch >= 0 && d.state(perch) !== INTACT) crowd.fall(k, sim.wreckedBy[d.structureOf(perch)]);
		}
	}
	const props = sim.props;
	const boxes = props ? props.solidBoxes(sim.crowdBoxes) : 0;
	// (Which way round each is, once: everybody in the street asks it of every one of them.)
	const turns = sim.crowdTurns;
	for (let i = 0; i < boxes; i++) {
		const { q } = sim.crowdBoxes[i] as PropBox;
		const yaw = maths.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
		turns[2 * i] = maths.cos(yaw);
		turns[2 * i + 1] = maths.sin(yaw);
	}
	crowd.step(
		DT,
		sim.fighters.map((f) => ({
			x: f.pos.x,
			y: f.pos.y,
			z: f.pos.z,
			speed: maths.hypot(f.vel.x, f.vel.z),
			by: movedBy(f),
			radius: f.def.radius,
			tall: 2 * centreOffset(f.def),
			facing: forwardOf(f),
			ahead: toward(sim, f),
		})),
		(p, r, out) => {
			out.x = 0;
			out.y = 0;
			out.z = 0;
			let moved = false;
			for (let i = 0; i < boxes; i++) {
				const b = sim.crowdBoxes[i] as PropBox;
				// (Only what's at their height; and flat on the ground is near enough: its turn about up.)
				if (Math.abs(p.y - b.center.y) > b.half.y + r) continue;
				const c = turns[2 * i] as number;
				const s = turns[2 * i + 1] as number;
				const dx = p.x + out.x - b.center.x;
				const dz = p.z + out.z - b.center.z;
				const lx = dx * c - dz * s;
				const lz = dx * s + dz * c;
				const ox = b.half.x + r - Math.abs(lx);
				const oz = b.half.z + r - Math.abs(lz);
				if (ox <= 0 || oz <= 0) continue;
				// Out through the nearer side.
				let px = ox < oz ? Math.sign(lx || 1) * ox : 0;
				let pz = ox < oz ? 0 : Math.sign(lz || 1) * oz;
				// (What's left of a car cut in two: only the part that's there, and out past the cut if that's nearer.)
				const cut = b.cut;
				const level = cut ? maths.hypot(cut.x, cut.z) : 0;
				if (cut && level > 0.3) {
					const past = (cut.x * lx + cut.z * lz + cut.d) / level + r;
					if (past <= 0) continue;
					if (past < Math.min(ox, oz)) {
						px = (-cut.x / level) * past;
						pz = (-cut.z / level) * past;
					}
				}
				out.x += px * c + pz * s;
				out.z += -px * s + pz * c;
				moved = true;
			}
			// (Nobody walks into burning fuel.)
			for (const b of sim.fires.list) {
				if (b.prop >= 0 || p.y > 1) continue;
				const dx = p.x + out.x - b.at.x;
				const dz = p.z + out.z - b.at.z;
				const d = maths.hypot(dx, dz) || 1e-3;
				const past = FIRE.fuel.radius + r - d;
				if (past <= 0) continue;
				out.x += (dx / d) * past;
				out.z += (dz / d) * past;
				moved = true;
			}
			return moved;
		},
		undefined,
		(p, x, z, max) => solidAlong(sim, p, x, z, max),
		alight(sim),
	);
	for (const k of crowd.takeFallen(sim.fallen)) {
		const p = crowd.people[k] as (typeof crowd.people)[number];
		// (Where the middle of them lies.)
		const point = { x: p.x, y: p.y, z: p.z };
		sim.events.push({ type: "bystanderDown", tick: sim.tick, who: k, point, by: p.doomedBy });
	}
	for (const k of crowd.takeHurt(sim.fallen)) {
		const p = crowd.people[k] as (typeof crowd.people)[number];
		const point = { x: p.x, y: p.y, z: p.z };
		sim.events.push({ type: "bystanderHurt", tick: sim.tick, who: k, point, by: p.hurtBy });
	}
	for (const { k, how, lands } of crowd.shades.takeNews(sim.shadeNews)) {
		const p = crowd.people[k] as (typeof crowd.people)[number];
		const point = { x: p.x, y: p.y, z: p.z };
		const kind = p.haunt?.kind ?? "claw";
		const soon = lands > 0 ? { lands: Math.round(lands / DT) } : {};
		const by = how === "hit" ? { by: p.doomedBy } : {};
		sim.events.push({ type: "shade", tick: sim.tick, who: k, kind, how, ...soon, ...by, point });
		// (Each one put down is worth a little of the meter to whoever it was after, if it was them that did it.)
		const earned = how === "hit" && sim.rules.shades && p.doomedBy === p.shade;
		const foe = earned ? sim.fighters[p.shade as 0 | 1] : null;
		if (foe && !foe.koed) foe.super = Math.min(1, foe.super + SUPER.shade);
	}
	for (const { from, x, y, z } of crowd.shades.takeBroken(sim.shadeOut))
		sim.events.push({ type: "shade", tick: sim.tick, who: from, kind: "slinger", how: "out", point: { x, y, z } });
}

/** Where everything's burning: fuel, wrecks, and whatever's about to blow up. */
function alight(sim: Works): readonly Readonly<Vec3>[] {
	const out = sim.burningAt;
	out.length = 0;
	for (const f of sim.fires.list) out.push(f.at);
	const props = sim.props;
	for (let i = 0; props && i < props.count; i++) if (props.burning(i)) out.push(props.position(i));
	return out;
}

/** The way from a fighter to the other one, along the ground (a unit vector): the way the player's camera looks. */
function toward(sim: Works, f: Readonly<FighterState>): { x: number; z: number } {
	const other = sim.fighters[f.index === 0 ? 1 : 0];
	const x = other.pos.x - f.pos.x;
	const z = other.pos.z - f.pos.z;
	const d = maths.hypot(x, z) || 1;
	return { x: x / d, z: z / d };
}

/**
 * Which of the shades at them a fighter turns to face, if any: the nearest. In survival, only one nearer than the
 * opponent, who is still at them too; and on guard, whichever has a blow about to get there, unless the opponent's
 * at them this moment.
 */
export function minds(sim: Works, f: FighterState, other: FighterState): Vec3 | null {
	const shades = sim.crowd?.shades;
	if (!shades) return null;
	const near = shades.nearest(f.index, f.pos, SHADE.minds);
	if (!sim.rules.shades) return near;
	const far = maths.hypot(other.pos.x - f.pos.x, other.pos.z - f.pos.z);
	const k = f.action.kind;
	if ((k === "guard" || k === "blockstun") && !(far < SHADE.minds && isAttacking(other))) {
		const next = shades.coming(f.index, f.pos, SHADE.looks);
		if (next) return { x: next.x, y: f.pos.y, z: next.z };
	}
	return near && maths.hypot(near.x - f.pos.x, near.z - f.pos.z) <= far - 0.3 ? near : null;
}

/**
 * Survival's shades (see `Rules.shades`): called up in ranks behind whoever's they are, and let go once they've
 * risen. Every blow of theirs that gets to the one they're after does what it does (`shadeLands`), and what a guard
 * timed right does back is done here: a claw's shade is put down, a brute goes on past, blown, and a slinger's fire
 * goes back at them.
 */
export function shadesCome(sim: Works, ctx: CombatContext): void {
	const shades = sim.crowd?.shades;
	if (!shades) return;
	const blows = shades.takeBlows(sim.shadeBlows);
	const rule = sim.rules.shades;
	shades.fair = rule !== undefined;
	if (!rule) return;
	const caller = sim.fighters[rule.caller];
	const foe = sim.fighters[1 - rule.caller] as FighterState;
	const t = sim.tick;
	const fighting = sim.winner === null && !caller.koed && !foe.koed;
	const up = shades.up();
	if (fighting && t >= rule.first && (t - rule.first) % rule.every === 0 && up * 2 < rule.count) {
		const { x, z } = caller.pos;
		const more = (kind: ShadeKind, most = 0) => Math.max(0, most - shades.up(foe.index, kind));
		const brutes = more("brute", rule.brutes);
		const slingers = more("slinger", rule.slingers);
		shades.summon(rule.count - up, { x, z }, foe.pos.x - x, foe.pos.z - z, foe.index, brutes, slingers);
		sim.shadesGo = t + SHADES_RISE;
	}
	if (t === sim.shadesGo) shades.charge();
	if (!fighting) return;
	const by = rule.caller;
	const chest = foe.pos.y + centreOffset(foe.def) * 1.3;
	for (const { k, kind, x, z, ...way } of blows) {
		const d = maths.hypot(foe.pos.x - x, foe.pos.z - z) || 1;
		const claw = kind === "claw";
		// (By the time it's home they may have gone; and anyone tearing through goes through these too.)
		if ((claw && d > SHADE.reach + foe.def.radius) || foe.pos.y > 1.2 || tearing(foe)) continue;
		const to = { x: (foe.pos.x - x) / d, z: (foe.pos.z - z) / d };
		const point = { x: x + to.x * 0.6, y: chest, z: z + to.z * 0.6 };
		const { x: dirX, z: dirZ } = claw ? to : { x: way.dirX, z: way.dirZ };
		const met = shadeLands(foe, { kind, by, dirX, dirZ, point }, rule, ctx);
		if (met === "missed") continue;
		if (met === "parried") shades.turned(k, to.x, to.z, foe.index);
		else if (!claw) shades.arrived(k, met === "guarded");
		if (foe.koed) return;
	}
	// Their fire, at whoever it's for; or, sent back, at whoever called them up, if that's who's in its way.
	for (const b of [...shades.bolts]) {
		const f = b.back ? caller : foe;
		const top = topOf(f);
		const near = maths.hypot(f.pos.x - b.x, f.pos.z - b.z) < SLINGER.radius + f.def.radius;
		if (!near || b.y < f.pos.y || tearing(f)) continue;
		const point = { x: b.x, y: b.y, z: b.z };
		if (b.y > top) {
			// (Over their head: they ducked it.)
			if (f.action.kind === "duck" && !b.over)
				ctx.events.push({ type: "slip", tick: t, attacker: by, who: f.index, move: "shade", point });
			b.over = true;
			continue;
		}
		const speed = maths.hypot(b.vx, b.vz) || 1;
		const from = (b.back ? foe : caller).index;
		const on = { kind: "slinger", by: from, dirX: b.vx / speed, dirZ: b.vz / speed, point, back: b.back } as const;
		const met = shadeLands(f, on, rule, ctx);
		if (met === "missed") continue;
		if (met === "parried" && !b.back) shades.returned(b);
		else shades.spend(b, true);
		if (f.koed) return;
	}
}
