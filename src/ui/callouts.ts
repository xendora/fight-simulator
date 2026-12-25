import { DAMAGE } from "../content/damage";
import type { FighterDef } from "../content/fighters";
import { FINISHES } from "../content/grabs";
import { MOVES } from "../content/moves";
import { OWN_POWER, POWER_NAMES } from "../content/power";
import { PROP_SPECS, PUNT, SHIELD, SLING } from "../content/props";
import { SWINGS } from "../content/swings";
import { runBoost } from "../sim/combat";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import { PLAYERS } from "./seats";

/**
 * What the HUD calls out as a fight goes on ("Counter", "Parry", a technique's name), and which of it is up.
 *
 * It's worth nothing if it can't be read. So in the plain look each is on the side of whoever did it, where the player
 * learns to look, is up for long enough, and only what matters most gets in when there's more than there's room for.
 * (There was one line in the middle for the lot: over one a second, up for most of a fight, and nearly half of them gone
 * inside half a second.) The comic look still shouts them all in the middle, as they come.
 */
export interface Call {
	/** Whose side it's on: whoever did it (null: both of them did). */
	side: 0 | 1 | null;
	text: string;
	/** A line under it. */
	sub?: string;
	/** Said under it where it's on nobody's side, in the middle: who it was. */
	by?: string;
	/** The colour it's marked with. */
	color: number;
	/** How much it matters, 1 to 3. */
	rank: number;
	/** Said smaller. */
	small?: boolean;
	/** In the comic look: shouted ("COUNTER!"), or hardly said ("missed parry"). In capitals otherwise. */
	tone?: "shout" | "mutter";
}

const COLOURS = {
	hard: 0xff7a2e,
	parry: 0x4ff3ff,
	clash: 0xffe9b0,
	quiet: 0xbbbbbb,
	plain: 0xdfe6ea,
	steel: 0xe8e2d0,
	white: 0xffffff,
	saved: 0x9fe08a,
	live: 0xa8d0ff,
} as const;

/** What the HUD calls a grab's finish ("legSmash": "Leg smash"). */
function finishLabel(finish: Extract<SimEvent, { type: "finish" }>["finish"]): string {
	switch (finish) {
		case "legSmash":
			return "Leg smash";
		case "superHurl":
			return "Super hurl";
		case "headbutt":
		case "knees":
		case "vice":
		case "farewell":
			return FINISHES[finish].name;
		case "drive":
			return "Wall drive";
		default:
			return finish.charAt(0).toUpperCase() + finish.slice(1);
	}
}

/** Why a press came to nothing (see the `refused` event), in a few words; `def` is whoever pressed it. */
export function refusal(e: Extract<SimEvent, { type: "refused" }>, def: Readonly<FighterDef>): string {
	const own = POWER_NAMES[OWN_POWER[def.moveset]].short;
	switch (e.why) {
		case "heavy":
			return `Too heavy for ${def.name}`;
		case "meter":
			return e.what === "burst" || e.what === "slow" ? "Not enough super" : "Super isn't full";
		case "caught":
			return "No way out of that";
		case "air":
			return `${own} from the ground`;
		case "once":
			return `${own}: once a jump`;
		default:
			return `${{ tear: "Tear", clap: own, hurl: "Hurl", lift: "Lift", burst: "Break-out", slow: "Bullet time" }[e.what]} is resting`;
	}
}

/**
 * What an event is called, if it's called anything. With somebody playing (`mine`: they're the first fighter) it's
 * said to them: what was done to them says so, and only their own moves are named, or the names of what's coming at
 * them would crowd out what they need to know. (`every`: all of it, as the comic look has it.) With two people playing
 * each other (`both`) there's no "you": it's all by name, as with nobody playing, but each is still told what became
 * of a press of theirs.
 */
export function callsOf(e: SimEvent, sim: Readonly<Sim>, mine: boolean, every = !mine, both = false): Call[] {
	const accent = (who: 0 | 1) => sim.fighters[who].def.look.accent;
	const name = (who: 0 | 1) => sim.fighters[who].def.name;
	/** Which of them it was, where that has to be written. (They may both be the same hero.) */
	const which = (who: 0 | 1) => (both ? PLAYERS[who] : name(who));
	const named = (who: 0 | 1) => every || who === 0;
	const shout = (side: 0 | 1 | null, text: string, color: number, rank: number, more: Partial<Call> = {}): Call[] => [
		{ side, text, color, rank, tone: "shout", ...more },
	];
	switch (e.type) {
		case "hit": {
			const { attacker: by, victim } = e;
			const out: Call[] = [];
			if (e.move === "pounce") out.push(...shout(by, "Pounce", accent(by), 2));
			// (Whoever broke the box: not if it was the one it has just gone through.)
			const box = e.move === "shock" ? (e.by ?? victim) : victim;
			if (box !== victim) out.push(...shout(box, named(box) ? "Live wire" : "Shocked you", COLOURS.live, 3));
			if (e.move === "headbutt") {
				const v = sim.fighters[victim];
				const sub = v.koed ? undefined : `${name(victim)} is ${v.action.kind === "stunned" ? "dazed" : "staggered"}`;
				out.push(...shout(by, finishLabel("headbutt"), accent(by), 3, { sub }));
			}
			// Off a sprint: what the run added.
			if (e.runUp !== undefined && e.runUp >= 0.2 && e.damage > 0 && named(by)) {
				const more = Math.round((runBoost(e.runUp).damage - 1) * 100);
				out.push(...shout(by, "Running start", accent(by), 2, { sub: `+${more}% damage` }));
			}
			// (Caught getting over a blow of their own that came to nothing: that's worth more to know than a counter, which
			// it often is as well.)
			if (e.punish) out.push(...shout(by, named(by) ? "Punish" : "Punished you", COLOURS.hard, 3));
			else if (e.counter) out.push(...shout(by, named(by) ? "Counter" : "Countered you", COLOURS.hard, 3));
			return out;
		}
		case "attack": {
			const technique = MOVES[e.move].technique;
			return technique && named(e.who) ? shout(e.who, technique, accent(e.who), 1) : [];
		}
		case "parry": {
			// (A light one is part of the exchange, and called as such. Out of the middle of being hit, or off a
			// heavy blow, it's worth a line.)
			const sub = e.reeling
				? `${name(e.victim)} turns it around`
				: e.strength >= 0.7
					? `${name(e.attacker)} is wide open`
					: undefined;
			if (e.move === "thrownProp")
				return shout(e.victim, named(e.victim) ? "Turned aside" : "Turned it aside", COLOURS.parry, 3);
			if (e.move === "shade") {
				const how = { claw: undefined, brute: "Wide open", slinger: "Sent back" }[e.shade ?? "claw"];
				return shout(e.victim, "Parry", COLOURS.parry, 2, { sub: how, small: how === undefined });
			}
			const text = named(e.victim) ? "Parry" : "Parried you";
			return shout(e.victim, text, COLOURS.parry, sub ? 3 : 2, { sub, small: sub === undefined });
		}
		case "clash":
			return shout(null, "Clash", COLOURS.clash, e.strength < 0.7 ? 1 : 2, { small: e.strength < 0.7 });
		case "slip":
			return [{ side: e.who, text: "Ducked", color: COLOURS.plain, rank: 1, small: true }];
		case "finish":
			// (The headbutt is called as it lands, when it's known whether it dazed them.)
			if (e.finish === "headbutt") return [];
			return shout(e.who, finishLabel(e.finish), accent(e.who), e.finish === "superHurl" ? 3 : 2);
		case "springboard":
			if (!named(e.who)) return [];
			return [{ side: e.who, text: "Springboard", color: accent(e.who), rank: 1, small: true }];
		case "armour":
			return shout(e.who, named(e.who) ? "Shrugged it off" : "Shrugged you off", accent(e.who), 2, { small: true });
		case "tear":
			return named(e.who) ? shout(e.who, "Tear through", accent(e.who), 1, { small: true }) : [];
		case "clap":
		case "fault":
		case "lash":
			return named(e.who) ? shout(e.who, POWER_NAMES[e.type].name, accent(e.who), 1, { small: true }) : [];
		case "propSliced":
			return shout(e.by, "Sliced", COLOURS.steel, 2);
		case "chargeRelease":
			return e.power >= 1 ? shout(e.who, "Full power", accent(e.who), 2, { small: true }) : [];
		case "guardBreak":
			return shout(e.attacker, named(e.attacker) ? "Guard break" : "Broke your guard", COLOURS.hard, 3);
		case "stompImpact":
			return e.power >= 0.2 ? shout(e.who, e.power >= 0.8 ? "Mega stomp" : "Stomp", accent(e.who), 2) : [];
		case "grabBreak":
			return shout(e.who, "Broke free", COLOURS.white, 3, { by: which(e.who) });
		case "swing":
			return named(e.who) ? shout(e.who, SWINGS[e.how].name, accent(e.who), 2) : [];
		case "propThrow": {
			const spec = sim.props ? PROP_SPECS[sim.props.kind(e.prop)] : null;
			const what = e.kicked ? PUNT.name : spec?.slung ? SLING.name : spec?.shield ? SHIELD.name : null;
			return what && named(e.who) ? shout(e.who, what, accent(e.who), 2) : [];
		}
		case "catch":
			// (One of the street's people: that they're saved says it.)
			if ((sim.props?.personOf(e.prop) ?? -1) >= 0) return [];
			return shout(e.who, named(e.who) ? "Caught it" : "Caught your throw", COLOURS.parry, 3);
		case "bystanderSaved": {
			// (It makes way for whatever matters more to the fight. Who's been killed is never said here: that's for the
			// morning paper, beside the result.)
			const sub = e.how === "caught" ? "Out of the air" : `Out of ${name((1 - e.by) as 0 | 1)}'s hands`;
			return named(e.by)
				? shout(e.by, "Saved", COLOURS.saved, 2, { sub })
				: shout(e.by, "Saved one from you", COLOURS.saved, 2);
		}
		case "burst":
			return shout(e.who, "Broke out", COLOURS.white, 3, { by: which(e.who) });
		case "offWall": {
			// (Said to whoever sent them there: it's an opening, and only for a moment.)
			const by = (1 - e.who) as 0 | 1;
			return named(by) ? shout(by, "Off the wall", accent(by), 2) : [];
		}
		case "parryWhiff":
			if (!named(e.who)) return [];
			return [{ side: e.who, text: "Missed parry", color: COLOURS.quiet, rank: 1, small: true, tone: "mutter" }];
		case "refused": {
			// (Only ever to whoever pressed it.)
			if (!both && (!mine || e.who !== 0)) return [];
			const text = refusal(e, sim.fighters[e.who].def);
			const by = both ? which(e.who) : undefined;
			return [{ side: e.who, text, by, color: COLOURS.quiet, rank: 2, small: true, tone: "mutter" }];
		}
		default:
			return [];
	}
}

/**
 * Whoever's playing, landing the same thing over and over: what it's costing them (see `DAMAGE.stale`). (`both`: there
 * are two people playing, and not only the first of them.)
 */
export function staleCall(e: SimEvent, both = false): Call | null {
	if (e.type !== "hit" || (e.attacker !== 0 && !both) || e.counter) return null;
	const force = e.force ?? 1;
	if (force >= DAMAGE.stale.shown) return null;
	const sub = `${Math.round((1 - force) * 100)}% weaker: mix it up`;
	return { side: e.attacker, text: "Same again", sub, color: COLOURS.quiet, rank: 1, small: true };
}

export const CALLS = {
	/** So many at once on a side. */
	rows: 2,
	/** Each is up for at least so long (s); so long, if nothing else wants its place; and longer with a line under it to read. */
	least: 0.8,
	stays: 1.3,
	read: 1.9,
	/** One there's no room for waits so long (s) for some, and is then let go: any later, and it'd be about something else. */
	waits: 0.6,
} as const;

/** One that's up: for how long it has been, and a number of its own each time it's said (so it's written afresh). */
export interface Shown {
	call: Call;
	age: number;
	id: number;
}

/** Which call-outs are up on each side: a plain state machine, told what's said and how time goes. */
export class Callouts {
	/** By their places on each side, top first (null: nothing there). One stays in its place till it goes. */
	readonly up: readonly [(Shown | null)[], (Shown | null)[]] = [
		Array(CALLS.rows).fill(null),
		Array(CALLS.rows).fill(null),
	];
	/** How many of those places there's room for on each side: with buttons on the screen there may not be for all of them. */
	room: readonly [number, number] = [CALLS.rows, CALLS.rows];
	private readonly next: [{ call: Call; left: number } | null, { call: Call; left: number } | null] = [null, null];
	private said = 0;

	say(call: Call): void {
		if (call.side === null) {
			this.say({ ...call, side: 0 });
			this.say({ ...call, side: 1 });
			return;
		}
		if (this.put(call, call.side)) return;
		const waiting = this.next[call.side];
		if (!waiting || waiting.call.rank <= call.rank) this.next[call.side] = { call, left: CALLS.waits };
	}

	/** Find it a place: false if there's none to be had. */
	private put(call: Call, side: 0 | 1): boolean {
		const rows = this.up[side].slice(0, this.room[side]);
		// (The same again is up for longer, not twice.)
		let at = rows.findIndex((r) => r?.call.text === call.text);
		if (at < 0) at = rows.indexOf(null);
		if (at < 0) {
			// Whatever matters least, of those that have had their time, makes way for what matters as much.
			let least: Shown | null = null;
			for (const [i, r] of rows.entries()) {
				if (!r || r.age < CALLS.least || r.call.rank > call.rank) continue;
				if (least && (r.call.rank > least.call.rank || (r.call.rank === least.call.rank && r.age <= least.age)))
					continue;
				least = r;
				at = i;
			}
		}
		if (at < 0) return false;
		this.up[side][at] = { call, age: 0, id: ++this.said };
		return true;
	}

	/** Time goes on (the game's own seconds: a pause or slow motion leaves them up). */
	update(dt: number): void {
		for (const side of [0, 1] as const) {
			const rows = this.up[side];
			for (const [i, r] of rows.entries()) {
				if (!r) continue;
				r.age += dt;
				if (r.age >= (r.call.sub ? CALLS.read : CALLS.stays)) rows[i] = null;
			}
			const waiting = this.next[side];
			if (!waiting) continue;
			waiting.left -= dt;
			if (this.put(waiting.call, side) || waiting.left <= 0) this.next[side] = null;
		}
	}

	clear(): void {
		for (const side of [0, 1] as const) {
			this.up[side].fill(null);
			this.next[side] = null;
		}
	}
}
