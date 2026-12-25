/**
 * Off the ground: jumping in, gliding, kicking off a wall, and going up after them.
 */

import { CLAP_ALOFT, HOP_AGAIN, MEET_IN_AIR } from "../../../content/ai";
import { AIR_JUMP, DASH } from "../../../content/flow";
import { type ComboPath, MOVES, type MoveId } from "../../../content/moves";
import { isOwnPower } from "../../../content/power";
import * as maths from "../../../maths";
import { canJumpAgain, MAX_AIR_MOVES } from "../../combat";
import { type FighterState, fullJumpTicks } from "../../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../../input";
import type { Props } from "../../props";
import { inSwoop, overDowned, type SpringThen } from "../hands";
import type { Mind } from "../mind";
import { canTearNow, weighted } from "./choosing";
import { quick } from "./guarding";
import { dashes } from "./moving";
import type { Seen } from "./seeing";
import { freshString, keepOf, noteString, pickString, startString, wholeStrings } from "./strings";

/**
 * In the air from some way off: decide how. Off a building's wall at
 * them, if one's near (a Ricochet), or up and gliding in to swoop on them
 * (a Stoop). Showing off, it's whatever of those hasn't been seen, or a
 * high jump (off a wall, if one's near) and a glide over to them, to
 * finish with an air string, a stomp or a tear through the air.
 */
export function startAerial(ai: Mind, self: Readonly<FighterState>, seen: Seen): void {
	ai.hands.cancel();
	ai.intent = null;
	const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
	const kick = ai.strings.wall[0];
	const swoop = ai.strings.glide[0];
	const fresh = (p: ComboPath | undefined): p is ComboPath => p !== undefined && !ai.shown.has(p.inputs);
	// Showing off, with a kick off a wall (or a run up one) still to be seen: it goes further for a wall.
	const wallWanted = ai.showcase && (fresh(kick) || !ai.everShown.has("wallRun"));
	// A building's wall within a short run, the nearest of the ways there are to look: up it first.
	const toward = maths.atan2(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
	const found = ai.hands.findWall(self, toward, wallWanted ? 14 : 7);
	let wall = found && found.d < 7 ? { x: found.x, z: found.z } : null;
	const ricochet = (climb: number) => {
		if (!found || !kick) return false;
		ai.aerialsShown++;
		ai.hands.takeOff({ path: kick, wall: { x: found.x, z: found.z }, climb });
		noteString(ai, kick);
		return true;
	};
	const glideIn = () => {
		if (!swoop) return false;
		ai.aerialsShown++;
		// (A jump of a metre and a half or so is enough to glide in from, on its way as it goes up; from further
		// off, higher: a glide carries about four metres for each it sinks, and the swoop wants them a few
		// metres ahead with it still well above them.)
		// (Whoever has a second jump in them needs hardly any of a crouch: the rest of the way's off the air.)
		const high = Math.min(self.def.jumpHeight, 1.5 + Math.max(0, dist - 5) / 4) - (ai.hops ? AIR_JUMP.height : 0);
		const crouch = Math.round((Math.max(0, high) / self.def.jumpHeight) * fullJumpTicks(self.def));
		ai.hands.takeOff({
			path: swoop,
			crouch: Math.max(ai.hops ? ai.rng.int(8, 14) : ai.rng.int(22, 30), crouch),
		});
		noteString(ai, swoop);
		return true;
	};
	if (!ai.showcase) {
		// (Close by one, it's up that: over them, and down on them from behind.)
		if (wall && dist < 9 && ((found?.d ?? 7) < 4.5 || ai.rng.chance(0.6)) && ricochet(ai.rng.int(6, 14))) return;
		if (glideIn()) return;
	} else {
		// Showing off: up a wall and off it at them (a run up it seen on the way), a tear through the air
		// (the plain way), a swoop out of a glide, whichever of those is still to be seen; then any of it.
		if (wallWanted && ricochet(12)) return;
		// (A swoop still to be seen: every other time, that, before the tear through the air is seen too. From
		// within a glide's reach.)
		const glideReach = dist < 12;
		if (fresh(swoop) && glideReach && ai.aerialsShown % 2 === 1 && glideIn()) return;
		if (ai.everShown.has("tear:air")) {
			if (fresh(swoop) && glideReach && glideIn()) return;
			const r = ai.rng.next();
			if (r < 0.3 && wall && ricochet(12)) return;
			if (r > 0.7 && glideReach && glideIn()) return;
		}
	}
	// (Once a wall-run has been seen, every other time it's the plain jump.)
	if (ai.everShown.has("wallRun") && ai.aerialsShown % 2 === 1) wall = null;
	// What to finish with: a tear through the air if that's not been seen, an air string if there's one
	// unplayed, and otherwise each in turn.
	const turn = (["kick", "stomp", "tear"] as const)[ai.aerialsShown % 3] ?? "kick";
	const finish = !ai.everShown.has("tear:air")
		? "tear"
		: ai.strings.air.some((p) => wholeStrings(ai, p) && !ai.shown.has(p.inputs))
			? "kick"
			: turn;
	ai.aerialsShown++;
	ai.aerial = { t: 0, crouch: wall ? 4 : ai.rng.int(50, 70), wall, climbed: 0, leapt: false, finish };
}

/**
 * The next tick of it: crouch and leap (or run at the wall, hop onto it,
 * run up it and kick off), glide over to them once falling, and finish
 * with an air string, a stomp or a tear through the air.
 */
export function aerialStep(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
	const plan = ai.aerial;
	if (!plan) return NEUTRAL;
	plan.t++;
	const dx = other.pos.x - self.pos.x;
	const dz = other.pos.z - self.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	const k = self.action.kind;
	const landed = plan.leapt && self.grounded && self.airTicks === 0;
	if (plan.t > 480 || (k !== "free" && k !== "stomp") || landed) {
		ai.aerial = null;
		return NEUTRAL;
	}
	if (!self.grounded) plan.leapt = true;
	if (self.grounded) {
		const wall = plan.wall;
		if (wall && !plan.leapt) {
			// Run at the wall, and hop as it's reached (two ticks of Jump, and let go).
			const gap = ai.world ? ai.world.solidAlong(self.pos, wall.x, wall.z, 3) : 0;
			if (plan.t > 150) plan.wall = null;
			return makeInput(wall.x, wall.z, gap < 1.1 && plan.t % 30 < 2 ? Button.Jump : 0);
		}
		// Crouch for the jump, creeping their way, then let go.
		return makeInput(dx / d, dz / d, plan.t <= plan.crouch ? Button.Jump : 0);
	}
	// On the wall: up it for a while, then kick off.
	const wall = plan.wall;
	if (wall && (self.wallRun || plan.climbed === 0) && plan.climbed < 45) {
		if (self.wallRun) plan.climbed++;
		else if (self.vel.y < -2) plan.wall = null;
		return makeInput(wall.x, wall.z, plan.climbed === 44 ? Button.Jump : 0);
	}
	// Rising: their way. Falling: gliding their way.
	if (self.vel.y > 0.5) return makeInput(dx / d, dz / d, 0);
	if (d < 2.6 || (self.pos.y - other.pos.y < 1.2 && self.gliding)) {
		// Over them (or nearly down): the finish.
		ai.aerial = null;
		if (plan.finish === "tear" && canTearNow(ai, self)) return makeInput(dx / d, dz / d, Button.Tear);
		if (plan.finish === "stomp" && self.pos.y - other.pos.y > 1.5) {
			ai.hands.stomp(0, ai.rng.int(10, 30));
			return ai.hands.play(self, other) ?? NEUTRAL;
		}
		startString(ai, freshString(ai, ai.strings.air));
		return ai.hands.play(self, other) ?? NEUTRAL;
	}
	return makeInput(dx / d, dz / d, Button.Jump);
}

/**
 * Up in the air where a string can meet them, as it last saw them: coming back off a wall it put them into (see
 * WALL_BACK), or knocked up by its stomp, its tear or its own power (`popped`). To where they're coming down (on a
 * dash, if that's some way off), and a string started so that its first blow meets them on the way.
 */
export function meetInAir(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	props?: Readonly<Props>,
): InputFrame | null {
	const { popped, offWall } = seen.action;
	if (seen.kind !== "launched" || !(offWall || popped) || !self.grounded) return null;
	if (ai.meetingFor !== seen.action) {
		ai.meetingFor = seen.action;
		const ready = ai.rng.chance(Math.min(1, ai.level.comboFinish * MEET_IN_AIR.keen));
		const pool = ai.strings.ground.filter((p) => p.moves.length >= 2 && quick(ai, p));
		ai.meetingWith = ready ? pickString(ai, pool, false) : null;
	}
	const path = ai.meetingWith;
	if (!path) return null;
	ai.intent = null;
	// Where they'll be as the first of it lands, if it's thrown now.
	const from = MOVES[path.moves[0] as MoveId].startup + 1;
	const t = Math.max(0, ai.tick - seen.tick + from - seen.still) / 60;
	const x = seen.pos.x + seen.vel.x * t - self.pos.x;
	const y = seen.pos.y + seen.vel.y * t - (other.def.gravity * t * t) / 2 - self.pos.y;
	const z = seen.pos.z + seen.vel.z * t - self.pos.z;
	const d = maths.hypot(x, z) || 1;
	if (y < -0.4) {
		// Too late for it: they're down.
		ai.meetingWith = null;
		return null;
	}
	ai.note = offWall ? "off wall" : "popped";
	// (Knocked up by it, they're further off, and a dash goes after them wherever they are: see DASH.up.)
	const dash = popped === true && d > DASH.from + 0.3 && dashes(ai, self, seen.pos, DASH.up);
	if (dash || (d <= MEET_IN_AIR.near && y <= MEET_IN_AIR.low)) {
		ai.meetingWith = null;
		startString(ai, path);
		if (dash) ai.hands.dashIn();
		return ai.hands.play(self, other, props) ?? NEUTRAL;
	}
	return d > MEET_IN_AIR.near * 0.8 ? makeInput(x / d, z / d, 0) : NEUTRAL;
}

/**
 * Its own launcher has sent them up: a jump straight out of it after them
 * (as often as it finishes what it starts), to finish in the air with an
 * air string (the Skyward Elbow's among them), or to grab them out of the
 * air and drive them down (a plummet: the more so with a floor under us to
 * put them through, or a long way up).
 */
export function chaseUp(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
	const a = self.action;
	if (a.kind !== "attack" || !a.connected || a === ai.chasedFor || !self.grounded) return null;
	if (other.action.kind !== "launched") return null;
	const move = MOVES[a.move as MoveId];
	if (!move.jumpCancel || a.frame < move.startup + move.active) return null;
	ai.chasedFor = a;
	if (!ai.rng.chance(ai.level.comboFinish * 0.8)) return null;
	// (Up off the street, there's a floor under us; and up there, they've further to come down.)
	const high = (self.pos.y > 1.5 ? 2.5 : 1) * (other.pos.y - self.pos.y > 2.5 ? 1.5 : 1);
	const plummet = ai.showcase ? (ai.everShown.has("plummet") ? 0.4 : 3) : 0.8 * high;
	const elbow = ai.strings.air.filter((p) => p.inputs.startsWith("air ←"));
	const how = weighted(ai, [
		["string", 1],
		["elbow", elbow.length > 0 ? 0.6 : 0],
		["grab", plummet],
	] as const);
	if (how === "grab") ai.hands.takeOff({ grab: true });
	else airString(ai, how === "elbow" ? elbow : ai.strings.air, 0);
	return makeInput(0, 0, Button.Jump);
}

/**
 * Up for an air string from the pool (from where it is, or after a crouch
 * of `crouch` ticks), pressed as they come into reach (`over`: from the far
 * side of them, see HOP_AGAIN); landing, a springboard off them for more now
 * and then.
 */
export function airString(ai: Mind, pool: readonly ComboPath[], crouch: number, over = false): void {
	const path = pickString(ai, pool, false);
	ai.hands.takeOff({
		path,
		crouch,
		keep: keepOf(ai, path),
		confirm: ai.level.hitConfirm,
		spring: springAfter(ai),
		over,
	});
	noteString(ai, path);
}

/**
 * What follows an air string that lands: a springboard off them for one
 * more (as often as it finishes what it starts), into a grab out of the
 * air or another air string. Null: none.
 */
function springAfter(ai: Mind): SpringThen | null {
	const unseen = ai.showcase && (!ai.everShown.has("springboard") || !ai.everShown.has("plummet"));
	if (!(unseen || ai.rng.chance(ai.level.comboFinish))) return null;
	const grab = ai.showcase && !ai.everShown.has("plummet") ? true : ai.rng.chance(0.4);
	return grab ? "grab" : pickString(ai, ai.strings.air, false);
}

/**
 * Off the ground and free (not in a plan): over them as they lie open
 * (as seen), a knee dropped on them; gliding with them ahead and in reach
 * (decided once a glide), a swoop.
 */
export function dropOn(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
): InputFrame | null {
	if (self.grounded) {
		ai.glideFor = -1;
		return null;
	}
	if (ai.hands.busy || self.action.kind !== "free" || self.airMoves >= MAX_AIR_MOVES) return null;
	const agg = ai.level.aggression;
	const drop = ai.strings.downed[0];
	if (drop && seen.kind === "knockdown" && !seen.floorPunished && overDowned(self, other)) {
		if (seen.action !== ai.droppedFor) {
			ai.droppedFor = seen.action;
			if (ai.rng.chance(ai.showcase && !ai.shown.has(drop.inputs) ? 1 : 0.4 + 0.5 * agg)) {
				startString(ai, drop);
				return ai.hands.play(self, other);
			}
		}
	}
	const swoop = ai.strings.glide[0];
	if (swoop && self.gliding) {
		if (ai.glideFor < 0) {
			ai.glideFor = self.jumps;
			ai.swoops = ai.rng.chance(ai.showcase ? 1 : 0.35 + 0.5 * agg);
		}
		if (ai.swoops && inSwoop(self, other)) {
			ai.swoops = false;
			startString(ai, swoop);
			return ai.hands.play(self, other);
		}
	}
	return null;
}

/**
 * Off the ground, and a strike of theirs seen coming at it: up over it, by whoever can, as often as it defends
 * itself. (Whatever it was up there for, it comes down from there to do.) Decided about once a strike.
 */
export function hopOver(ai: Mind, self: Readonly<FighterState>, seen: Seen): InputFrame | null {
	if (seen.kind !== "attack" || !seen.move || seen.connected || seen.action === ai.overIt) return null;
	if (!canJumpAgain(self)) return null;
	const dx = seen.pos.x - self.pos.x;
	const dz = seen.pos.z - self.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	if (d > HOP_AGAIN.over || Math.abs(seen.pos.y - self.pos.y) > HOP_AGAIN.over) return null;
	ai.overIt = seen.action;
	return ai.rng.chance(ai.level.defend) ? makeInput(dx / d, dz / d, Button.Jump) : null;
}

/**
 * Off the ground, with a strike of its own up there just landed and them going on up from it (it knows its own
 * blow): up again after them, by whoever can, for another string. It makes up its mind once each time it's up there.
 */
export function hopAfter(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
	const a = self.action;
	if (self.grounded) ai.hopped = false;
	if (a.kind === "attack" && a.landed && !self.grounded) ai.airHit = ai.tick;
	if (ai.hopped || ai.hands.busy || !canJumpAgain(self) || ai.tick - ai.airHit > HOP_AGAIN.after) return null;
	if (other.action.kind !== "launched") return null;
	const dx = other.pos.x - self.pos.x;
	const dz = other.pos.z - self.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	if (d > HOP_AGAIN.near || other.pos.y < self.pos.y - 0.5) return null;
	ai.hopped = true;
	if (!ai.rng.chance(ai.level.comboFinish)) return null;
	airString(ai, ai.strings.air, 0);
	return makeInput(dx / d, dz / d, Button.Jump);
}

/**
 * Off the ground, with its own power let go from up there and them sent up by it (it knows its own blow): in after
 * them. A swoop, out of a glide, now and then; otherwise down as fast as it falls, their way, and in on a dash from
 * there while they're still up (see `meetInAir`). It makes up its mind once each time.
 */
export function downAfter(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	props?: Readonly<Props>,
): InputFrame | null {
	const a = self.action;
	if (self.grounded) ai.fromAbove = null;
	else if (isOwnPower(a.kind) && a.aloft !== undefined) ai.fromAbove = "gone";
	if (!ai.fromAbove || a.kind !== "free" || ai.hands.busy) return null;
	if (other.action.kind !== "launched" || !other.action.popped) return null;
	const dx = other.pos.x - self.pos.x;
	const dz = other.pos.z - self.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	ai.note = "after it";
	if (ai.fromAbove === "gone") {
		ai.fromAbove = "falling";
		ai.intent = null;
		const swoop = ai.strings.glide[0];
		const { often, within } = CLAP_ALOFT.swoop;
		if (swoop && d < within && ai.rng.chance(often)) {
			ai.hands.takeOff({ path: swoop, crouch: 0 });
			noteString(ai, swoop);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		}
	}
	return makeInput(dx / d, dz / d, 0);
}
