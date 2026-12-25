import { DAMAGE } from "../content/damage";
import { SUPER_HURL } from "../content/grabs";
import { MOVES } from "../content/moves";
import { PROP_SPECS, THROW } from "../content/props";
import { swingOf } from "../content/swings";
import type { SimEvent } from "../sim/events";
import type { FighterState } from "../sim/fighter";
import type { Sim } from "../sim/sim";
import { TICK_RATE } from "../sim/time";
import type { Shout } from "./synth";

/**
 * When the heroes are heard (see `Synth.shout` for how). A strike doing `effort` units of X or more takes one, with
 * something swung in their hands too, and so does a charged one, a super hurl, or throwing anything this heavy (kg): it's said as the swing comes round, from
 * `before` frames before the blow can land, and not at all once there are fewer than `late` left. A blow this hard
 * (0..1) or harder is `pain`, said as it lets go of them; the one that knocks them out is a `cry`, so many seconds
 * after it. Nothing is said within `clear` seconds after any contact, nor with a strike `late` frames or less from
 * landing: a blow is heard by itself. And nobody says anything within `rest` seconds of the last thing they said, but
 * the cry. (From strikes of 1.6 units and blows of 0.6 there were 42 of them a minute between the two, which wears
 * thin; it's 29.)
 */
export const SHOUTS = {
	effort: 2,
	heavy: 500,
	before: 7,
	late: 4,
	pain: 0.7,
	cry: 0.16,
	clear: 0.07,
	rest: 0.8,
} as const;

/** How long a shout may still be going (s): a blow landing on them meanwhile knocks it out of them. */
const LASTS = 0.5;

/**
 * Something to be said: whose voice, what (`stop`: nothing more of what they're saying), how hard (0..1), and in how
 * long (s).
 */
export interface Said {
	who: 0 | 1;
	what: Shout | "stop";
	hard: number;
	delay: number;
}

/**
 * What each fighter has to say, and when: fed the fight's events and its frames, it answers with what's to be said
 * now.
 */
export class Voices {
	/** Seconds before each may say anything more; how long they may still be saying the last thing. */
	private readonly rest = [0, 0];
	private readonly saying = [0, 0];
	/** The pain each is about to give voice to: in how long, and how hard it was. */
	private readonly due: ({ left: number; hard: number } | null)[] = [null, null];
	/** Seconds since any blow last landed on anyone or anything of theirs. */
	private since = 1;
	private readonly out: Said[] = [];

	/** Something happened. */
	hear(e: SimEvent, sim: Sim): readonly Said[] {
		this.out.length = 0;
		if (e.type === "block" || e.type === "parry" || e.type === "clash") this.since = 0;
		else if (e.type === "hit") {
			this.since = 0;
			const who = e.victim;
			// (What they were saying is knocked out of them, so there's nothing over the contact.)
			if ((this.saying[who] as number) > 0) {
				this.saying[who] = 0;
				this.out.push({ who, what: "stop", hard: 0, delay: 0 });
			}
			const f = sim.fighters[who];
			const was = this.due[who];
			const hard = (e.strength - SHOUTS.pain) / (1 - SHOUTS.pain);
			// (Said once the last of what's landing on them has let go; the one that knocks them out is the cry's.)
			if (f && !f.koed && (was || hard >= 0)) {
				const held = (f.hitStop || 0) / TICK_RATE;
				this.due[who] = { left: Math.max(SHOUTS.clear, held), hard: Math.max(was?.hard ?? 0, hard) };
			}
		} else if (e.type === "ko") {
			this.due[e.victim] = null;
			this.rest[e.victim] = SHOUTS.rest;
			this.saying[e.victim] = 0;
			this.out.push({ who: e.victim, what: "cry", hard: 1, delay: SHOUTS.cry });
		}
		return this.out;
	}

	/** Each frame, once its events have been heard. */
	frame(sim: Sim, dt: number): readonly Said[] {
		this.out.length = 0;
		const clear = this.since >= SHOUTS.clear && !sim.fighters.some(landing);
		for (const f of sim.fighters) {
			const i = f.index;
			const due = this.due[i];
			if (due) due.left -= dt;
			// (Sent through walls by a super hurl, it's for when the last of them has hit them.)
			if (due && due.left <= 0 && clear && !f.action.rocket) {
				this.due[i] = null;
				this.say(i, "pain", due.hard);
			}
			const heave = clear ? heaveOf(f, sim) : null;
			if (heave && heave.left <= SHOUTS.before && heave.left >= SHOUTS.late) this.say(i, "effort", heave.hard);
			this.rest[i] = Math.max(0, (this.rest[i] as number) - dt);
			this.saying[i] = Math.max(0, (this.saying[i] as number) - dt);
		}
		this.since += dt;
		return this.out;
	}

	/** A new fight: nobody has said anything. */
	reset(): void {
		this.rest.fill(0);
		this.saying.fill(0);
		this.due.fill(null);
		this.since = 1;
	}

	private say(who: 0 | 1, what: Shout, hard: number): void {
		if ((this.rest[who] as number) > 0) return;
		this.rest[who] = SHOUTS.rest;
		this.saying[who] = LASTS;
		this.out.push({ who, what, hard, delay: 0 });
	}
}

/** Whether a strike of theirs is about to land, if it's going to. */
function landing(f: Readonly<FighterState>): boolean {
	const a = f.action;
	if (a.kind !== "attack" || !a.move || a.charging) return false;
	const move = MOVES[a.move];
	const left = move.startup - a.frame;
	return left < SHOUTS.late && left > -move.active && a.hits < (move.hits ?? 1);
}

/**
 * The big thing a fighter is in the middle of, if it is one: how many frames before it lands or lets go, and how hard
 * (0..1).
 */
function heaveOf(f: Readonly<FighterState>, sim: Sim): { left: number; hard: number } | null {
	const a = f.action;
	if (a.kind === "attack" && a.move && !a.charging) {
		const move = MOVES[a.move];
		const big = Math.min(1, (move.damage - SHOUTS.effort) / (DAMAGE.fullStrength - SHOUTS.effort));
		if (big < 0 && a.power === undefined) return null;
		return { left: move.startup - a.frame, hard: Math.min(1, Math.max(0.4 + 0.6 * big, a.power ?? 0)) };
	}
	if (a.kind === "superHurl") return { left: SUPER_HURL.release - a.frame, hard: 1 };
	if (a.kind === "throwProp" && f.holding >= 0 && sim.props) {
		const kg = PROP_SPECS[sim.props.kind(f.holding)].mass;
		return kg >= SHOUTS.heavy ? { left: (a.release ?? THROW.release[1]) - a.frame, hard: 0.7 } : null;
	}
	if (a.kind === "swing" && a.swung) {
		const swing = swingOf(a.swung);
		return swing && swing.damage >= SHOUTS.effort ? { left: swing.startup - a.frame, hard: 0.7 } : null;
	}
	return null;
}
