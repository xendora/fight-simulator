/**
 * What it has picked, begun.
 */

import { AI_RANGE, BIG_MOVES, CLAP_ALOFT, DASH_IN, HOP_AGAIN, METER, OWN_MOVES, VARIETY } from "../../../content/ai";
import { MOVES, startersOf } from "../../../content/moves";
import { CHARGE, CLAP, FAULT, GATHER, isOwnPower, LASH, OWN_POWER } from "../../../content/power";
import { type FighterState, fullJumpTicks } from "../../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../../input";
import type { Props } from "../../props";
import type { Mind } from "../mind";
import { aerialStep, airString, startAerial } from "./air";
import { hurlReady, type Option } from "./choosing";
import { grabWith, herd } from "./grabbing";
import { defend } from "./guarding";
import { press } from "./meeting";
import { buildingBehind, changeLevel, moveFor, roofBy, tearAt, wallBehind } from "./moving";
import { BUSY, RUSHED, type Seen, unseen } from "./seeing";
import { SHOW_GRAB } from "./showing";
import { pickString, startFrom, startString } from "./strings";
import { fetch } from "./things";

/** The options that are attacks (as against moving about or guarding): the ones it mixes up. */
const ATTACKS: ReadonlySet<Option> = new Set<Option>([
	"string",
	"rush",
	"dash",
	"grab",
	"charge",
	"stomp",
	"pounce",
	"fetch",
	"jumpIn",
	"tear",
	"clap",
	"aerial",
	"roof",
	"runUp",
]);

export function doOption(
	ai: Mind,
	o: Option,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	dist: number,
	props?: Readonly<Props>,
): InputFrame {
	const lv = ai.level;
	ai.intent = null;
	if (lv.signature?.options.includes(o)) ai.sigAt = ai.tick;
	if (o === "back" && ai.roomFor) {
		// Room for its own thing (a run, a dash through, the air, a wave): a hop back, quicker than walking.
		ai.roomFor = false;
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		ai.defence = press("dodge", ai.tick, ai.tick + 1, -dx / dist, -dz / dist);
		return defend(ai, self, other, seen);
	}
	if (ATTACKS.has(o)) {
		ai.lastAttacks.push(o);
		ai.did.add(o);
		if (ai.lastAttacks.length > VARIETY.attacks) ai.lastAttacks.shift();
	}
	if (o === "aerial") {
		startAerial(ai, self, seen);
		return aerialStep(ai, self, other);
	}
	if (o === "roof") {
		const way = roofBy(ai, self, seen);
		ai.roofAt = ai.tick;
		ai.hands.cancel();
		if (way) ai.levels.toRoof(ai.tick, way);
		return changeLevel(ai, self, other, seen) ?? NEUTRAL;
	}
	if (o === "runUp") {
		// (The hands see to the sprint: Dodge pressed from here, far off, and held until the strike.)
		ai.hands.cancel();
		startString(ai, pickString(ai, ai.strings.run, false));
		return ai.hands.play(self, other, props) ?? NEUTRAL;
	}
	switch (o) {
		case "dash":
			return dashAt(ai, self, other, seen, props);
		case "string":
		case "rush": {
			// (Showing off, the starters that step back are as good as any: they're all to be seen.)
			const pool = ai.strings.ground.filter((p) =>
				o === "string"
					? !p.inputs.startsWith("←") || ai.showcase || ai.rng.chance(VARIETY.stepBack)
					: p.inputs.startsWith("→"),
			);
			const wall = wallBehind(ai, seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.wall;
			const drive = buildingBehind(ai, seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.drive;
			startFrom(ai, self, pool, wall, drive);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		}
		case "grab":
			grabWith(ai, self, seen);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		case "weave":
			ai.defence = press("duck", ai.tick, ai.tick, 0, 0);
			return defend(ai, self, other, seen);
		case "charge": {
			const button = ai.rng.chance(0.5) ? Button.Punch : Button.Kick;
			const startup =
				MOVES[startersOf(self.def.moveset).ground[button === Button.Punch ? "Punch" : "Kick"].neutral].startup;
			// Harder AIs hold it to full power more often (and always with a building to send them through).
			const drive = buildingBehind(ai, seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.drive;
			const full = drive || ai.rng.chance(0.3 + 0.6 * lv.comboFinish);
			const hold = full ? CHARGE.max + ai.rng.int(0, 4) : ai.rng.int(12, CHARGE.max - 6);
			ai.hands.chargeUp(button, startup + hold, true);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		}
		case "stomp":
			ai.hands.stomp(
				ai.rng.int(...BIG_MOVES.stompCrouch),
				ai.rng.int(...BIG_MOVES.stompHold),
				0,
				true,
				ai.hops && ai.rng.chance(HOP_AGAIN.stomp),
			);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		case "pounce": {
			const dx = seen.pos.x - self.pos.x;
			const dz = seen.pos.z - self.pos.z;
			return makeInput(dx / dist, dz / dist, Button.Grab);
		}
		case "tear":
			return tearAt(self, (seen.pos.x - self.pos.x) / dist, (seen.pos.z - self.pos.z) / dist);
		case "clap": {
			// Up close it's a tap, to get them off us. From further off: held longer the further they are, and now and
			// then to full power (more often the better it is, and a clap when there's a building to put them through).
			const what = OWN_POWER[self.def.moveset];
			const own = OWN_MOVES[what];
			const { reach } = what === "fault" ? FAULT : what === "lash" ? LASH : CLAP;
			const drive =
				what === "clap" &&
				buildingBehind(ai, seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.drive;
			if (what === "clap") {
				// Or from the air, down at them: whichever of the two is the more called for, the likelier.
				const { along, down } = clapsNow(ai, self, seen, dist);
				if (down > 0 && ai.rng.chance(down / (along + down))) {
					const { crouch, hold } = CLAP_ALOFT;
					ai.hands.takeOff({ clap: ai.rng.int(...hold), crouch: ai.rng.int(...crouch) });
					return ai.hands.play(self, other, props) ?? NEUTRAL;
				}
			}
			const near = dist <= own.from;
			const full = !near && (drive || ai.rng.chance(own.full[0] + own.full[1] * lv.comboFinish));
			const least = Math.round(((dist + own.spare - reach[0]) / (reach[1] - reach[0])) * GATHER.max);
			const enough = Math.min(GATHER.max, Math.max(0, least));
			const more = Math.min(GATHER.max - 8, enough + own.over);
			const hold = near ? 0 : full ? GATHER.max + 4 : ai.rng.int(enough, Math.max(enough, more));
			ai.hands.chargeUp(Button.Clap, GATHER.startup + hold + 1);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		}
		case "fetch":
			if (props) fetch(ai, self, seen, props);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		case "jumpIn": {
			// A hop their way, and an air string as they come into reach: from further off, a higher hop, for
			// the time in the air to get there (about 6 m/s along; a hop h high is in the air 2·√(2h/g)).
			const air = Math.max(0, dist - 1.6) / 6;
			const high = ((self.def.gravity * air * air) / 8) * 1.2;
			const crouch = Math.round(Math.min(40, Math.max(8, (high / self.def.jumpHeight) * fullJumpTicks(self.def))));
			const over = ai.hops && (dist < AI_RANGE.close || ai.rng.chance(HOP_AGAIN.past));
			airString(ai, ai.strings.air, crouch, over);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		}
		default:
			ai.intent = { kind: o, ticks: ai.rng.int(12, 40) };
			if (o === "hover") ai.circleDir = herd(ai, self, seen) ?? (ai.rng.chance(0.5) ? 1 : -1);
			if (o === "approach") ai.circleDir = herd(ai, self, seen) ?? 0;
			if (o === "circle") ai.circleDir = ai.rng.chance(0.5) ? 1 : -1;
			return moveFor(ai, self, other, seen, dist);
	}
}

/**
 * How much it fancies a thunderclap now, from the ground and from the air (see CLAP_ALOFT). Neither with something
 * they've thrown on its way here. From the ground, not with them on their way in, or at a power of their own, which
 * would be here first; and more with a building behind them to send them through, or with them busy. In the air it's
 * over all of that but a scarf, which would have it down, and whatever they've got in their hands to throw: there's no
 * getting out of the way up there.
 */
export function clapsNow(
	ai: Mind,
	self: Readonly<FighterState>,
	seen: Seen,
	dist: number,
): { along: number; down: number } {
	if (seen.kind === "throwProp" || seen.kind === "punt") return { along: 0, down: 0 };
	const own = OWN_MOVES.clap;
	const dx = seen.pos.x - self.pos.x;
	const dz = seen.pos.z - self.pos.z;
	const coming = -(seen.vel.x * dx + seen.vel.z * dz) / dist > RUSHED;
	const busy = BUSY.has(seen.kind);
	const drive = buildingBehind(ai, seen.pos, dx, dz) < AI_RANGE.drive;
	const stands = dist > own.from && dist < own.to && !coming && !isOwnPower(seen.kind);
	const over = dist < CLAP_ALOFT.to && seen.kind !== "lash" && seen.kind !== "lift" && seen.holding < 0;
	// (Showing off, the one still to be seen.)
	const show = (what: string) => (unseen(ai, what) ? 4 : 1);
	return {
		along: stands ? own.keen * (busy ? BIG_MOVES.busy : 1) * (drive ? 1.5 : 1) * show("clap") : 0,
		down: over ? CLAP_ALOFT.keen * (coming || busy ? CLAP_ALOFT.caught : 1) * show("clap:air") : 0,
	};
}

/** In at them on a dash, with a string for them when it gets there, or a grab (more against someone who guards a lot). */
export function dashAt(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	props?: Readonly<Props>,
): InputFrame {
	ai.note = "dash";
	// (More so one that likes to get hold of people anyway.)
	const grab = DASH_IN.grab * (1 + DASH_IN.guarded * ai.habits.guard) * (ai.level.style?.grab ?? 1);
	const hurl = ai.showcase ? (ai.finishDue ? SHOW_GRAB : 0) : hurlReady(ai, self) ? METER.dash : 0;
	if (ai.rng.chance(Math.min(0.75, Math.max(grab, hurl)))) grabWith(ai, self, seen);
	else {
		const x = seen.pos.x - self.pos.x;
		const z = seen.pos.z - self.pos.z;
		const wall = wallBehind(ai, seen.pos, x, z) < AI_RANGE.wall;
		const drive = buildingBehind(ai, seen.pos, x, z) < AI_RANGE.drive;
		const pool = ai.strings.ground.filter((p) => !p.inputs.startsWith("←"));
		startString(ai, pickString(ai, pool, wall, drive));
	}
	ai.hands.dashIn();
	return ai.hands.play(self, other, props) ?? NEUTRAL;
}
