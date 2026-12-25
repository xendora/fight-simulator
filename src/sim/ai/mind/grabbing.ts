/**
 * With them in its hands: how it finishes a grab, and which way it throws.
 */

import { AI_RANGE, type AiFinish, HERO_STYLE, VARIETY } from "../../../content/ai";
import { CLINCH, FINISHES, HIP_THROW, HURL, isOwnFinish, THROW_ONTO, VICE } from "../../../content/grabs";
import { FIRE } from "../../../content/props";
import * as maths from "../../../maths";
import type { FighterState } from "../../fighter";
import { Button, type InputFrame, makeInput } from "../../input";
import { DRIVE_REACH } from "../hands";
import type { Mind } from "../mind";
import { hurlReady, weighted } from "./choosing";
import { BUILDING_RANGE, buildingBehind, HERD_RANGE, wallBehind } from "./moving";
import type { Seen } from "./seeing";
import { SHOW_FINISHES } from "./showing";
import { freshString, noteString, pickString, startFrom } from "./strings";

/** The button for each of those (in the same order). */
const FINISH_BUTTONS = [Button.Punch, Button.Kick, Button.Grab, Button.Tear, Button.Clap, Button.Dodge] as const;

/** With a hold of someone and a car, a post or a window right there, how much it fancies a hip throw into it (against about 1 for each other way of finishing). */
const THROWN_INTO = 2.2;

/**
 * Grab them, meaning to finish it the way that suits (see `finishFor`);
 * after a takedown, now and then, down on them with a floor strike while
 * they lie there (it knows it put them down, and where).
 */
export function grabWith(ai: Mind, self: Readonly<FighterState>, seen: Seen): void {
	const { button, aim } = finishFor(ai, self, seen);
	ai.hands.grab(button, aim ?? undefined);
	if (button !== Button.Kick) return;
	const floor = ai.strings.floor;
	const unshown = floor.filter((p) => !ai.shown.has(p.inputs));
	const keen = ai.showcase ? (unshown.length > 0 ? 1 : 0.3) : 0.5 * ai.level.comboFinish * ai.level.aggression;
	if (floor.length === 0 || !ai.rng.chance(keen)) return;
	const path = ai.showcase ? freshString(ai, floor) : pickString(ai, floor, false);
	ai.hands.andThen(path);
	noteString(ai, path);
}

/**
 * How to finish a grab, and where to aim it. Up close, with judgement:
 * a hip throw (into a wall behind us, if there is one), a takedown, the
 * headbutt to daze them for a string (less once it has lately: a second
 * only staggers), its hero's own for damage that leaves it safe, and a Wall
 * Drive into something solid near (a building's wall, most of all, to
 * put them through it; more in a corner), or a tackle in the open
 * (from on top of them, the elbows). Not the way it did last time, if it
 * can help it (see `VARIETY.finish`). Showing off: whichever way hasn't
 * been seen yet.
 */
function finishFor(
	ai: Mind,
	self: Readonly<FighterState>,
	seen: Seen,
): { button: number; aim: { x: number; z: number } | null } {
	const drive = driveAim(ai, self);
	if (ai.showcase) {
		const unseen = FINISH_BUTTONS.filter((_, i) => !ai.shown.has(SHOW_FINISHES[i] as string));
		// (The first of those not yet seen; then the one that puts them down in front of it, while there's a floor
		// strike still to be seen; and all seen, each in turn.)
		const floor = ai.strings.floor.some((p) => !ai.shown.has(p.inputs));
		const next = floor ? Button.Kick : FINISH_BUTTONS[ai.grabsShown++ % FINISH_BUTTONS.length];
		const button = (unseen[0] ?? next) as number;
		return { button, aim: button === Button.Dodge ? (drive?.aim ?? null) : null };
	}
	const lv = ai.level;
	const away = { x: self.pos.x - seen.pos.x, z: self.pos.z - seen.pos.z };
	// A hip throw lands them behind us: into the wall, if there is one.
	const wallBehindMe = wallBehind(ai, self.pos, away.x, away.z) < 3 || buildingBehind(ai, self.pos, away.x, away.z) < 4;
	const dazes = ai.tick >= ai.headbuttAt + CLINCH.rest;
	const w: [AiFinish, number][] = [
		// (And into a car, a post or a window, if there's one there to be thrown into.)
		["throw", thingBy(ai, self) ? THROWN_INTO : wallBehindMe ? 1.5 : 0.8],
		["takedown", 0.8],
		// (Dazed, they're open to a string it can count on finishing: the better it finishes them, the more.)
		["headbutt", (0.4 + 0.6 * lv.comboFinish) * (dazes ? 1 : 0.3)],
		// (Damage with no opening left after it: the more careful it is, the more.)
		["own", 0.55 + 0.4 * (1 - lv.aggression)],
		[
			"drive",
			drive
				? 0.75 * (0.5 + lv.aggression) * (drive.building ? 1.4 : 1) * (drive.corner ? 1.3 : 1)
				: 0.3 * lv.comboFinish,
		],
	];
	const style = lv.style;
	const theirs = HERO_STYLE[self.def.moveset];
	for (const e of w) {
		for (const was of ai.lastFinishes) if (was === e[0]) e[1] *= VARIETY.finish;
		e[1] *= (theirs[e[0]] ?? 1) * (style?.[e[0]] ?? 1);
	}
	const way = weighted(ai, w);
	const button = (FINISH_BUTTONS[SHOW_FINISHES.indexOf(`finish:${way}` as (typeof SHOW_FINISHES)[number])] ??
		Button.Punch) as number;
	return { button, aim: way === "drive" ? (drive?.aim ?? null) : null };
}

/** The way to the nearest thing for a hip throw to finish on (see THROW_ONTO), if there's one by them. */
export function thingBy(ai: Mind, self: Readonly<FighterState>): { x: number; z: number } | null {
	const world = ai.world;
	if (!world?.ontoAlong) return null;
	let near: number = THROW_ONTO.near;
	let aim: { x: number; z: number } | null = null;
	for (let i = 0; i < 24; i++) {
		const a = (i / 24) * Math.PI * 2;
		const x = maths.sin(a);
		const z = maths.cos(a);
		const far = world.ontoAlong(self.pos, x, z, near);
		if (far >= near) continue;
		near = far;
		aim = { x, z };
	}
	if (aim || world.rules?.harmlessFire) return aim;
	// (Or fuel it has seen burning, about where a throw puts them down.)
	for (const f of world.fires?.list ?? []) {
		const x = f.at.x - self.pos.x;
		const z = f.at.z - self.pos.z;
		const d = maths.hypot(x, z);
		if (f.prop >= 0 || f.age < ai.delay || Math.abs(d - HIP_THROW.lands) > FIRE.fuel.radius * 0.8) continue;
		return { x: x / d, z: z / d };
	}
	return aim;
}

/**
 * A Wall Drive from here: the way to the nearest solid thing within its
 * run (a building's wall before anything else near as near: through it
 * they go), and whether that is a building's wall, and whether it's
 * backed into a corner (something solid near on two sides). Null with
 * nothing near enough, or no way of telling.
 */
function driveAim(
	ai: Mind,
	self: Readonly<FighterState>,
): { aim: { x: number; z: number }; building: boolean; corner: boolean } | null {
	const world = ai.world;
	if (!world) return null;
	let best: { aim: { x: number; z: number }; building: boolean } | null = null;
	let bestD = DRIVE_REACH;
	let sides = 0;
	for (let i = 0; i < 16; i++) {
		const ang = (i / 16) * Math.PI * 2;
		const x = maths.sin(ang);
		const z = maths.cos(ang);
		const d = world.solidAlong(self.pos, x, z, DRIVE_REACH);
		const b = world.buildingAlong?.(self.pos, x, z, DRIVE_REACH) ?? DRIVE_REACH;
		// (A quarter of the way round: one of four sides.)
		if (i % 4 === 0 && Math.min(d, b) < DRIVE_REACH * 0.6) sides++;
		const building = b <= d + 0.3;
		const score = Math.min(d, b) - (building ? 1.5 : 0);
		if (Math.min(d, b) < DRIVE_REACH && score < bestD) {
			bestD = score;
			best = { aim: { x, z }, building };
		}
	}
	return best ? { ...best, corner: sides >= 2 } : null;
}

/**
 * Its own headbutt has landed (it felt it), leaving them dazed on their
 * feet a moment, every hit on them a counter-hit (unless it dazed them
 * lately: then they only stagger, and it's less keen): a string into
 * them as soon as it's free. After its hero's own finish, now and then, a
 * rushing string at them, where that sends them off staggering; or any,
 * where it leaves them right there with half a guard.
 */
export function afterClinch(ai: Mind, self: Readonly<FighterState>, seen: Seen): void {
	const a = self.action;
	if (a === ai.clinchFor) return;
	const butt = a.kind === "headbutt";
	let landed = false;
	if (butt || a.kind === "farewell") landed = a.frame >= FINISHES[a.kind as "headbutt"].impact && self.hitStop > 0;
	else if (a.kind === "knees") landed = a.hits >= CLINCH.knees.length;
	else if (a.kind === "vice") landed = a.frame >= VICE.release;
	if (!landed) return;
	ai.clinchFor = a;
	const dazed = butt && ai.tick >= ai.headbuttAt + CLINCH.rest;
	if (dazed) ai.headbuttAt = ai.tick;
	const lv = ai.level;
	const keen = ai.showcase
		? 1
		: dazed
			? 0.5 + 0.5 * lv.comboFinish
			: butt
				? 0.4 * lv.aggression
				: 0.6 * lv.comboFinish * lv.aggression;
	if (ai.hands.busy || !ai.rng.chance(keen)) return;
	ai.intent = null;
	ai.note = a.kind;
	// Showing off, with ways of finishing a grab still to be seen: hold of them again while they're dazed.
	const finishes = SHOW_FINISHES.some((x) => !ai.shown.has(x));
	if (dazed && ai.showcase && finishes) {
		grabWith(ai, self, seen);
		return;
	}
	const close = butt || a.kind === "vice";
	const pool = ai.strings.ground.filter((p) => (close ? !p.inputs.startsWith("←") : p.inputs.startsWith("→")));
	const wall = wallBehind(ai, seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.wall;
	startFrom(ai, self, pool, wall);
}

/** Its own grab finish, as it starts: one of the ways it last finished one (and when its last headbutt was). */
export function noteFinish(ai: Mind, self: Readonly<FighterState>): void {
	const a = self.action;
	if (a === ai.finishSeen) return;
	const k = a.kind;
	const way: AiFinish | null =
		k === "throw"
			? a.hurl
				? "hurl"
				: "throw"
			: k === "takedown" || k === "headbutt" || k === "drive"
				? k
				: isOwnFinish(k)
					? "own"
					: null;
	if (!way) return;
	ai.finishSeen = a;
	ai.lastFinishes.push(way);
	if (ai.lastFinishes.length > 2) ai.lastFinishes.shift();
}

/** Holding them: turn so the throw lands them in a wall or car, if one is near. */
export function aimThrow(ai: Mind, self: Readonly<FighterState>): InputFrame | null {
	const a = self.action;
	if (a.kind !== "hold") return null;
	if (ai.aimFor !== a) {
		ai.aimFor = a;
		ai.aim = null;
		ai.hurling = false;
		// Not a throw it means to finish with (a takedown, a headbutt, its own, a Wall Drive): nothing to aim
		// but a drive, at what's nearest now it has hold of them. (Unless it's the super hurl: see below.)
		const meant = ai.hands.finishing?.button;
		const throwing = meant === undefined || meant === Button.Punch || meant === Button.Grab;
		if (meant === Button.Dodge) {
			const drive = driveAim(ai, self);
			if (drive) ai.hands.aimFinish(drive.aim);
		}
		// The meter's full: this is what it's for (now, or they keep it for the next grab).
		// (Showing off: once, and again when the other ways of finishing a grab have had their turn.)
		ai.superHurling =
			hurlReady(ai, self) &&
			(ai.showcase ? !ai.shown.has("finish:superHurl") : ai.rng.chance(Math.max(0.5, ai.level.punish)));
		// A car, a post or a window right by them: thrown into that, there's no need of a hurl.
		// (Showing off, it's the list that says how this grab is finished, not what's standing near.)
		const thing = throwing && !ai.showcase && meant !== Button.Grab ? thingBy(ai, self) : null;
		if (thing) ai.aim = thing;
		// A building within a hurl's reach: send them into it (as often as this level punishes).
		else if (throwing && !ai.showcase && ai.world?.buildingAlong && ai.rng.chance(ai.level.punish)) {
			let near: number = HURL.reach;
			for (let i = 0; i < 16; i++) {
				const ang = (i / 16) * Math.PI * 2;
				const x = maths.sin(ang);
				const z = maths.cos(ang);
				const d = ai.world.buildingAlong(self.pos, x, z, HURL.reach);
				if (d < near) {
					near = d;
					ai.aim = { x, z };
					ai.hurling = true;
				}
			}
		}
		if (throwing && !ai.aim && ai.world && ai.level.punish >= 0.6) {
			let best = 3.5;
			for (let i = 0; i < 8; i++) {
				const ang = (i / 8) * Math.PI * 2;
				const x = maths.sin(ang);
				const z = maths.cos(ang);
				// A building wall counts for more than a car or lamp.
				const b = ai.world.buildingAlong?.(self.pos, x, z, 3.5) ?? 3.5;
				const d = Math.min(ai.world.solidAlong(self.pos, x, z, 3.5) + 1, b);
				if (d < best) {
					best = d;
					ai.aim = { x, z };
				}
			}
		}
	}
	// (A press every other frame, from a moment after the catch: the swing aims itself.)
	if (ai.superHurling) return makeInput(0, 0, a.frame >= 3 && a.frame % 2 === 1 ? Button.Jump : 0);
	if (!ai.aim) return null;
	// Facing away from where the stick points: the hip throw lands them that way.
	const want = maths.atan2(-ai.aim.x, -ai.aim.z);
	const off = Math.abs(maths.atan2(maths.sin(want - self.facing), maths.cos(want - self.facing)));
	// Lined up (or out of time): a hurl is let go with Grab; otherwise the hands finish as they'd planned.
	if (off < 0.25 || a.frame > 24) return ai.hurling ? makeInput(ai.aim.x, ai.aim.z, Button.Grab) : null;
	return makeInput(ai.aim.x, ai.aim.z, 0);
}

/**
 * Which way to circle so the opponent ends up with their back to the
 * nearest wall or car (to knock them into it): +1 or -1, or null if
 * there's nothing near enough to bother.
 */
export function herd(ai: Mind, self: Readonly<FighterState>, seen: Seen): number | null {
	const world = ai.world;
	if (!world) return null;
	// A building to put them through, if there's one in sight; otherwise the nearest wall or car.
	const look = (range: number, along: (x: number, z: number) => number) => {
		let best = range;
		let at: { x: number; z: number } | null = null;
		for (let i = 0; i < 16; i++) {
			const ang = (i / 16) * Math.PI * 2;
			const x = maths.sin(ang);
			const z = maths.cos(ang);
			const d = along(x, z);
			if (d < best) {
				best = d;
				at = { x, z };
			}
		}
		return at;
	};
	const target =
		(world.buildingAlong &&
			look(BUILDING_RANGE, (x, z) => world.buildingAlong?.(seen.pos, x, z, BUILDING_RANGE) ?? BUILDING_RANGE)) ??
		look(HERD_RANGE, (x, z) => world.solidAlong(seen.pos, x, z, HERD_RANGE));
	if (!target) return null;
	// From us through them should point at it: turn the way that closes the angle.
	const ux = seen.pos.x - self.pos.x;
	const uz = seen.pos.z - self.pos.z;
	const cross = ux * target.z - uz * target.x;
	const dot = ux * target.x + uz * target.z;
	// Lined up: hold the line (no circling).
	if (dot > 0 && Math.abs(cross) < 0.25 * maths.hypot(ux, uz)) return 0;
	// Circling sideways (perpendicular, by circleDir) moves us; moving us one way turns the line the other.
	return cross > 0 ? -1 : 1;
}
