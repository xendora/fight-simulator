import type { Moveset } from "../../content/fighters";
import { MOVES, type MoveId, startersOf } from "../../content/moves";
import { CHARGE, GATHER, isOwnPower } from "../../content/power";
import { type Act, type Beat, type Finish, MOVIE, type Scene, type Shot } from "../../content/scenes";
import * as maths from "../../maths";
import { lyingOpen } from "../combat";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Props } from "../props";
import { Rng } from "../rng";
import type { Rules } from "../sim";
import { DRIVE_REACH, Hands, RUN_FROM, type SpringThen, type Surroundings, stringNamed } from "./hands";
import { Trade, type TradeNote } from "./trade";

const TICKS = 60;

/** The button for each way of finishing a grab. */
const FINISH_BUTTON: Record<Finish, number> = {
	throw: Button.Punch,
	takedown: Button.Kick,
	hurl: Button.Grab,
	superHurl: Button.Jump,
	headbutt: Button.Tear,
	own: Button.Clap,
	drive: Button.Dodge,
};

/** How far from them each kind of act is started (metres): it walks in (or out) to this first. */
const START_AT = {
	/** A string started with the stick toward them rushes in; the rest want them close. */
	rush: 2.2,
	close: 1.3,
	air: 2,
	grab: 1.05,
	charge: 1.3,
	stomp: 3.2,
	pounce: 3.6,
	tear: 4,
	clap: 4,
	drop: 2.4,
	/** Up a wall, for a kick off it at them. */
	wall: 4.2,
	/** A glide is started from this far, and a run from `RUN_FROM` and a bit. */
	glide: 6.2,
	run: RUN_FROM + 1.2,
} as const;

/** A super hurl's flight this near (metres) the wall it's flying at is at its end: the blow that knocks out. */
const FLIGHT_END = 3;

/** Near enough to where it was walking to. */
const THERE = 0.3;

/** Both dash in at each other from further off than this (metres). */
const MEET_DASH = 4;

/** Among the shades: near enough one to strike it, and how far off one is gone after. */
const FELL = { reach: 1.6, after: 9 } as const;
/** What can be done to the shades besides a string. */
const FELLING = new Set(["clap", "stomp", "tear"]);

/** This long an act may take, for those that take longer than most (seconds). */
function runsFor(a: Act): number {
	if (a.do === "wait" || a.do === "leave") return a.seconds;
	return a.do === "trade" || a.do === "fell" ? MOVIE.tradeLimit : 0;
}

/** The other one is on their feet and can be struck as someone standing. */
function standing(f: Readonly<FighterState>): boolean {
	const k = f.action.kind;
	return f.grounded && k !== "knockdown" && k !== "getup" && k !== "launched" && k !== "ko" && k !== "held";
}

/** The last blow of a string has just sent the other one up, and they can go after them out of it. */
function launched(self: Readonly<FighterState>, other: Readonly<FighterState>): boolean {
	const a = self.action;
	if (a.kind !== "attack" || !a.connected || !self.grounded || other.action.kind !== "launched") return false;
	const move = MOVES[a.move as MoveId];
	return move.jumpCancel === true && a.frame >= move.startup + move.active;
}

/** The strings an act by one of them (`by`) names for one of them (`who`) (to check a scene before it's played). */
function stringsIn(act: Act, by: 0 | 1, who: 0 | 1): string[] {
	if (act.do === "string") return who === by ? [act.inputs] : [];
	if (act.do === "trade") return act.goes.flatMap((g) => (g.who === who ? [g.inputs] : []));
	if (act.do === "meet") return [act.inputs[who === by ? 0 : 1]];
	if (act.do === "fell") return who === by ? act.strings.filter((s) => !FELLING.has(s)) : [];
	if (who !== by) return [];
	if (act.do === "air") return act.spring && act.spring !== "grab" ? [act.inputs, act.spring] : [act.inputs];
	return [];
}

/**
 * Is every string the scene asks for one its fighter has? Returns what's
 * wrong with it (empty: nothing).
 */
export function checkScene(scene: Scene, sets: readonly [Moveset, Moveset]): string[] {
	const wrong: string[] = [];
	for (const [i, beat] of scene.beats.entries()) {
		for (const who of [0, 1] as const) {
			for (const inputs of stringsIn(beat.act, beat.who, who)) {
				if (!stringNamed(sets[who], inputs)) wrong.push(`beat ${i + 1}: fighter ${who} has no string "${inputs}"`);
			}
		}
	}
	if (!scene.beats.some((b) => b.finish)) wrong.push("no beat finishes the fight");
	return wrong;
}

type Phase = "pause" | "ready" | "acting";

/**
 * Plays a scene (see `src/content/scenes.ts`): both fighters' parts, beat
 * by beat, through the input frames a person would press. Each beat waits
 * for the one before to be over (its fighter back on their feet with
 * nothing under way), then a breath, then its fighter gets into place and
 * does what it says, while the other one stands, guards or dodges. A beat
 * that can't get done is given up after `MOVIE.beatLimit`, so a scene never
 * stalls. Like everything in the simulation it replays exactly.
 */
export class Choreography {
	/** The beat being played (-1: not started; `scene.beats.length`: all played). */
	beat = -1;
	/** The tick the current beat started on (got past its pause). */
	beatTick = 0;
	/** Has the beat got past its pause and approach, and started what it does? */
	phase: Phase = "pause";
	/** What each beat came to: whether it was done or given up, and when (for tests and tuning). */
	readonly log: { beat: number; started: number; ended: number; done: boolean }[] = [];
	private readonly hands: [Hands, Hands];
	/** Ticks into the current phase. */
	private t = 0;
	/** The actor has been doing something other than standing since its act began. */
	private left = false;
	/** A press that is the whole of the act (a tear, a pounce): pressed. */
	private pressed = false;
	/** The other one's dodge for this beat, once used. */
	private dodged = false;
	/** The last tick seen, and the one the current beat was come to on (its pause included). */
	private tick = 0;
	private entered = 0;
	/** The trade under way, and what became of each blow of all of them so far. */
	private trade: Trade | null = null;
	readonly notes: (TradeNote & { beat: number })[] = [];
	/** Among the shades: which string is next. */
	private felling = 0;

	constructor(
		readonly scene: Scene,
		seed: number,
		private readonly world?: Surroundings,
	) {
		const rng = new Rng(seed ^ 0x51ced);
		this.hands = [new Hands(rng, world), new Hands(rng, world)];
		// (What a scene has them lift, it has them throw.)
		for (const h of this.hands) h.swings = 0;
	}

	/** The beat being played, if any. */
	get current(): Beat | undefined {
		return this.scene.beats[this.beat];
	}

	/** Every beat has been played. */
	get over(): boolean {
		return this.beat >= this.scene.beats.length;
	}

	/** The finish has begun. */
	get finishing(): boolean {
		const at = this.scene.beats.findIndex((b) => b.finish);
		return at >= 0 && (this.beat > at || (this.beat === at && this.phase === "acting"));
	}

	/**
	 * May a blow knock someone out this tick? Only once the finish has begun,
	 * and then not a super hurl's letting go or what it bores through on the
	 * way, only the wall at the end of it: the flight is the finish. (The
	 * rules are the app's to set from this: see `App.nextInputs`.)
	 */
	mayKnockOut(fighters: readonly Readonly<FighterState>[], half: number): boolean {
		if (!this.finishing) return false;
		// (Being swung round, and let go: not yet.)
		if (fighters.some((f) => f.action.kind === "superHurl" || f.action.kind === "held")) return false;
		return fighters.every((f) => {
			const a = f.action;
			if (a.kind !== "launched" || !a.rocket) return true;
			// Flying: only once the boundary wall it's flying at is close ahead.
			const dx = a.dirX ?? 0;
			const dz = a.dirZ ?? 0;
			const ahead = (p: number, d: number) =>
				Math.abs(d) < 1e-3 ? Number.POSITIVE_INFINITY : ((d > 0 ? half : -half) - p) / d;
			return Math.min(ahead(f.pos.x, dx), ahead(f.pos.z, dz)) < FLIGHT_END;
		});
	}

	/**
	 * Set the fight's rules for this tick: the scene's share of the damage and
	 * nobody knocked out, until the finish may knock out (see `mayKnockOut`);
	 * then the finish's blows do all a combo can.
	 */
	setRules(
		rules: Pick<Rules, "damageScale" | "noKoBefore" | "sentOff" | "atEase">,
		fighters: readonly Readonly<FighterState>[],
		half: number,
	): void {
		const may = this.mayKnockOut(fighters, half);
		rules.sentOff = this.scene.sentOff;
		rules.atEase = true;
		rules.damageScale = may ? MOVIE.finishDamage : this.scene.damage;
		rules.noKoBefore = may ? 0 : Number.MAX_SAFE_INTEGER;
	}

	/** Both fighters' inputs for this tick. */
	think(
		tick: number,
		f0: Readonly<FighterState>,
		f1: Readonly<FighterState>,
		props?: Readonly<Props>,
	): [InputFrame, InputFrame] {
		this.tick = tick;
		const both = [f0, f1] as const;
		if (this.beat < 0) this.next();
		const beat = this.current;
		if (!beat) return [NEUTRAL, NEUTRAL];
		this.t++;
		const self = both[beat.who];
		const other = both[1 - beat.who] as Readonly<FighterState>;
		const out: [InputFrame, InputFrame] = [NEUTRAL, NEUTRAL];
		const trading = this.trade?.think(both);
		if (this.trade && !trading) {
			this.noted();
			this.end(true);
		} else if (trading) {
			out[0] = trading[0];
			out[1] = trading[1];
		} else {
			out[beat.who] = this.act(beat, self, other, props);
			out[1 - beat.who] = this.react(beat, other, self);
		}
		// Given up on: too long about it (the scene goes on regardless).
		const limit = runsFor(beat.act) + (beat.pause ?? 0) + MOVIE.beatLimit;
		if (tick - this.entered > limit * TICKS) this.end(false);
		return out;
	}

	/** The go of a trade being played, if any: which, and how it's to be shot. */
	get go(): { at: number; shot?: Shot } | null {
		const t = this.trade;
		return t ? { at: t.at, shot: t.go?.shot } : null;
	}

	private noted(): void {
		if (this.trade) for (const n of this.trade.notes) this.notes.push({ ...n, beat: this.beat });
		this.trade = null;
	}

	/** On to the next beat. */
	private next(): void {
		this.noted();
		this.beat++;
		this.phase = "pause";
		this.t = 0;
		this.left = false;
		this.pressed = false;
		this.dodged = false;
		this.beatTick = this.tick;
		this.entered = this.tick;
		for (const h of this.hands) h.cancel();
	}

	private end(done: boolean): void {
		this.log.push({ beat: this.beat, started: this.beatTick, ended: this.tick, done });
		this.next();
	}

	/** The beat's own fighter. */
	private act(
		beat: Beat,
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		props?: Readonly<Props>,
	): InputFrame {
		const hands = this.hands[beat.who];
		const a = beat.act;
		if (a.do === "rise") {
			if (this.t === 1) this.world?.revive?.(beat.who);
			if (this.t > 1 && self.action.kind === "free") this.end(true);
			return NEUTRAL;
		}
		if (this.phase === "pause") {
			// The breath before it, once whoever was busy is back on their feet (or lying where a beat wants them).
			const settled = self.action.kind === "free" && self.grounded;
			if (!settled) this.t = 0;
			if (this.t < (beat.pause ?? 0) * TICKS) return NEUTRAL;
			this.phase = "ready";
			this.t = 0;
			this.beatTick = this.tick;
		}
		if (this.phase === "ready") {
			const ready = this.getReady(a, self, other);
			if (ready !== true) return ready;
			this.phase = "acting";
			this.t = 0;
			const first = this.start(a, self, other, props);
			if (first) return first;
		}
		if (self.action.kind !== "free" || !self.grounded) this.left = true;
		if (a.do === "fell") return this.fell(a, self, other);
		const playing = hands.play(self, other, props);
		if (playing) return playing;
		const frame = this.during(a, self, other);
		if (frame) return frame;
		// Over once its fighter is back on its feet with nothing left to press (and was doing something).
		const busy = hands.busy || hands.fetching >= 0 || self.holding >= 0;
		const still = self.action.kind === "free" && self.grounded;
		const lasts = a.do === "wait" || a.do === "circle" || a.do === "leave";
		const long = this.t > (lasts ? a.seconds * TICKS : 0);
		if (!busy && still && long && (this.left || this.t > 45 || lasts || a.do === "walk")) this.end(true);
		return NEUTRAL;
	}

	/**
	 * Getting into place for it: true once there. Walks in or out to where
	 * it's started from, once the other one is where it needs them (on their
	 * feet, or lying open for a blow on someone down).
	 */
	private getReady(a: Act, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | true {
		if (self.action.kind !== "free" || !self.grounded) return NEUTRAL;
		const onFloor = (a.do === "string" && a.inputs.startsWith("floor")) || a.do === "drop" || a.do === "smash";
		if (onFloor) {
			if (!lyingOpen(other) && !(other.action.kind === "launched" && !other.koed)) return NEUTRAL;
			return a.do === "drop" ? this.walkTo(self, other, START_AT.drop, 1) : true;
		}
		if (a.do === "wait" || a.do === "circle" || a.do === "lift" || a.do === "leave") return true;
		if (a.do === "call" || a.do === "fell") return true;
		if (a.do === "walk") return this.walkTo(self, other, a.to, 0);
		// Everything else is done to someone standing.
		if (!standing(other)) return NEUTRAL;
		switch (a.do) {
			case "trade":
			case "rise":
				// (Each go of a trade sees to its own distance.)
				return true;
			case "meet": {
				if (other.action.kind !== "free") return NEUTRAL;
				if (a.inputs[0].startsWith("run")) return true;
				const d = maths.hypot(other.pos.x - self.pos.x, other.pos.z - self.pos.z);
				return a.dash && d > MEET_DASH ? true : this.walkTo(self, other, START_AT.close, 1);
			}
			case "string": {
				if (a.dash) return true;
				if (a.inputs.startsWith("run")) return this.walkTo(self, other, START_AT.run, -1);
				return this.walkTo(self, other, a.inputs.startsWith("→") ? START_AT.rush : START_AT.close, 1);
			}
			case "air":
				return this.walkTo(self, other, START_AT.air, 1);
			case "glide":
				return this.walkTo(self, other, START_AT.glide, -1);
			case "wall":
				return this.walkTo(self, other, START_AT.wall, 1);
			case "grab":
				return this.walkTo(self, other, START_AT.grab, 1);
			case "charge":
				return this.walkTo(self, other, START_AT.charge, 1);
			case "stomp":
				return this.walkTo(self, other, START_AT.stomp, 0);
			case "pounce":
				return this.walkTo(self, other, START_AT.pounce, 0);
			case "tear":
				return this.walkTo(self, other, START_AT.tear, 0);
			case "clap":
				return this.walkTo(self, other, START_AT.clap, 0);
		}
	}

	/**
	 * Walk toward them (or away) until `to` metres from them. `only` 1: only
	 * ever in (already nearer will do); -1: only ever out; 0: either way.
	 */
	private walkTo(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		to: number,
		only: -1 | 0 | 1,
	): InputFrame | true {
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		const off = d - to;
		if (Math.abs(off) < THERE || (only === 1 && off < 0) || (only === -1 && off > 0)) return true;
		// (Not for ever: a wall in the way, and it starts from where it is.)
		if (this.t > 4 * TICKS) return true;
		const sign = off > 0 ? 1 : -1;
		return makeInput((sign * dx) / d, (sign * dz) / d, 0);
	}

	/** In place: start it. The first frame of it, if that's a press of its own. */
	private start(
		a: Act,
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		props?: Readonly<Props>,
	): InputFrame | null {
		const hands = this.hands[self.index];
		const set = self.def.moveset;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		switch (a.do) {
			case "string": {
				const path = stringNamed(set, a.inputs);
				if (path) hands.string(path);
				if (path && a.dash) hands.dashIn();
				return null;
			}
			case "trade": {
				this.trade = new Trade(a.goes, this.hands);
				return null;
			}
			case "meet": {
				for (const [who, f] of [
					[0, self],
					[1, other],
				] as const) {
					const path = stringNamed(f.def.moveset, a.inputs[who]);
					const theirs = this.hands[f.index];
					if (!path) continue;
					theirs.string(path);
					if (a.dash && d > MEET_DASH) theirs.dashIn();
				}
				return null;
			}
			case "call":
				hands.chargeUp(Button.Clap, GATHER.startup + 1);
				return null;
			case "fell":
				this.world?.crowd?.shades.charge();
				this.felling = 0;
				return null;
			case "air": {
				const path = stringNamed(set, a.inputs);
				const spring: SpringThen | null =
					a.spring === "grab" ? "grab" : a.spring ? (stringNamed(set, a.spring) ?? null) : null;
				if (path) hands.takeOff({ path, crouch: 18, spring });
				return null;
			}
			case "glide": {
				const path = stringNamed(set, "glide P");
				if (path) hands.takeOff({ path, crouch: 40, still: true });
				return null;
			}
			case "wall": {
				const at = hands.findWall(self, maths.atan2(-dx, -dz), 7);
				const path = stringNamed(set, at ? "wall K" : "air K");
				if (path) hands.takeOff(at ? { path, wall: at, climb: 8 } : { path, crouch: 18 });
				return null;
			}
			case "drop": {
				const path = stringNamed(set, "downed K");
				if (path) hands.takeOff({ path, crouch: 16 });
				return null;
			}
			case "grab": {
				const aim = a.finish === "drive" ? (this.nearestSolid(self) ?? undefined) : undefined;
				hands.grab(FINISH_BUTTON[a.finish], aim);
				return null;
			}
			case "charge": {
				const button = a.button === "punch" ? Button.Punch : Button.Kick;
				const move = MOVES[startersOf(set).ground[a.button === "punch" ? "Punch" : "Kick"].neutral];
				hands.chargeUp(button, move.startup + CHARGE.max + 2);
				return null;
			}
			case "stomp":
				hands.stomp(50, 20);
				return null;
			case "clap":
				hands.chargeUp(Button.Clap, GATHER.startup + Math.round(Math.max(0, Math.min(1, a.power)) * GATHER.max) + 1);
				return null;
			case "lift": {
				const prop = props ? hands.nearestLiftable(self, props, 12) : -1;
				if (prop >= 0) hands.fetching = prop;
				return null;
			}
			case "pounce":
			case "tear":
				this.pressed = true;
				return makeInput(dx / d, dz / d, a.do === "pounce" ? Button.Grab : Button.Tear);
			default:
				return null;
		}
	}

	/** In among the shades: at the nearest, with each string in turn, till there are as few left as the script wants. */
	private fell(a: Act & { do: "fell" }, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const hands = this.hands[self.index];
		const crowd = this.world?.crowd;
		const free = self.action.kind === "free" && self.grounded;
		if (!crowd || (crowd.shades.up() <= a.left && free)) {
			hands.cancel();
			this.end(true);
			return NEUTRAL;
		}
		const playing = hands.play(self, other);
		if (playing) return playing;
		if (!free) return NEUTRAL;
		const near = crowd.shades.nearest(self.index, self.pos, FELL.after);
		if (!near) return NEUTRAL;
		const dx = near.x - self.pos.x;
		const dz = near.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		const next = a.strings[this.felling % a.strings.length] as string;
		// (Facing it first: a strike goes the way they face.)
		const facing = (maths.sin(self.facing) * dx + maths.cos(self.facing) * dz) / d;
		if (d > (next === "tear" ? FELL.after : next === "clap" ? 4 : FELL.reach)) return makeInput(dx / d, dz / d, 0);
		if (facing < 0.8) return NEUTRAL;
		this.felling++;
		if (next === "tear") return makeInput(dx / d, dz / d, Button.Tear);
		if (next === "clap") hands.chargeUp(Button.Clap, GATHER.startup + Math.round(GATHER.max * 0.7));
		else if (next === "stomp") hands.stomp(16, 10, Number.POSITIVE_INFINITY);
		else {
			const path = stringNamed(self.def.moveset, next);
			if (path) hands.string(path);
		}
		return hands.play(self, other) ?? NEUTRAL;
	}

	/** While it's going on, what the hands don't do by themselves: circling, walking off, to their feet and hold of an ankle, and the elbows down off a pounce. */
	private during(a: Act, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
		if (a.do === "smash" && !this.left && lyingOpen(other)) return this.hands[self.index].legSmash(self, other);
		if (a.do === "string" && a.up && !this.pressed && launched(self, other)) {
			this.pressed = true;
			this.hands[self.index].takeOff({ grab: true });
			return makeInput(0, 0, Button.Jump);
		}
		if (a.do === "leave" && this.t <= a.seconds * TICKS) {
			const dx = self.pos.x - other.pos.x;
			const dz = self.pos.z - other.pos.z;
			const d = maths.hypot(dx, dz) || 1;
			return makeInput((dx / d) * 0.28, (dz / d) * 0.28, 0);
		}
		if (a.do === "call" && isOwnPower(self.action.kind) && self.action.connected && !this.pressed) {
			// It has gone off: there they are.
			this.pressed = true;
			this.world?.crowd?.shades.summon(
				a.shades,
				self.pos,
				other.pos.x - self.pos.x,
				other.pos.z - self.pos.z,
				other.index as 0 | 1,
			);
		}
		if (a.do === "circle" && this.t <= a.seconds * TICKS) {
			const dx = other.pos.x - self.pos.x;
			const dz = other.pos.z - self.pos.z;
			const d = maths.hypot(dx, dz) || 1;
			const way = a.way ?? 1;
			// Across, and a little in or out to keep the distance it started at.
			return makeInput((-dz / d) * way * 0.7, (dx / d) * way * 0.7, 0);
		}
		if (a.do === "pounce" && self.action.kind === "pounceMount" && !this.hands[self.index].busy) {
			const mount = stringNamed(self.def.moveset, "mount P");
			if (mount && lyingOpen(other) && this.pressed) {
				this.pressed = false;
				this.hands[self.index].string(mount);
				return this.hands[self.index].play(self, other) ?? NEUTRAL;
			}
		}
		return null;
	}

	/** The other one: on guard, slipping the blow, or just standing there taking it. */
	private react(beat: Beat, self: Readonly<FighterState>, them: Readonly<FighterState>): InputFrame {
		const how = beat.other ?? "ready";
		// (Both strike together: the other one's own hands.)
		if (beat.act.do === "meet" && this.phase === "acting") return this.hands[self.index].play(self, them) ?? NEUTRAL;
		if (this.phase === "pause" || self.action.kind === "ko") return NEUTRAL;
		// (On guard from before it comes: a guard put up just as a blow lands is a parry.)
		if (
			how === "guard" &&
			standing(self) &&
			(self.action.kind === "free" || self.action.kind === "guard" || self.action.kind === "blockstun")
		)
			return makeInput(0, 0, Button.Block);
		if (how === "dodge" && !this.dodged && self.action.kind === "free" && self.grounded) {
			const a = them.action;
			if (a.kind === "attack" && !a.connected && a.move) {
				const move = MOVES[a.move as keyof typeof MOVES];
				const coming = move.startup - a.frame;
				const near = maths.hypot(them.pos.x - self.pos.x, them.pos.z - self.pos.z) < 3.2;
				if (near && coming >= 2 && coming <= 6) {
					this.dodged = true;
					// Back and to one side, away from it.
					const dx = self.pos.x - them.pos.x;
					const dz = self.pos.z - them.pos.z;
					const d = maths.hypot(dx, dz) || 1;
					return makeInput((dx - dz * 0.8) / d, (dz + dx * 0.8) / d, Button.Dodge);
				}
			}
		}
		return NEUTRAL;
	}

	/** The way to the nearest solid thing (a wall, a car) within a Wall Drive's run, looking eight ways round. */
	private nearestSolid(self: Readonly<FighterState>): { x: number; z: number } | null {
		const world = this.world;
		if (!world) return null;
		let best: { x: number; z: number } | null = null;
		let near = DRIVE_REACH;
		for (let k = 0; k < 8; k++) {
			const x = maths.sin((k * Math.PI) / 4);
			const z = maths.cos((k * Math.PI) / 4);
			const d = world.solidAlong(self.pos, x, z, DRIVE_REACH);
			if (d < near) {
				near = d;
				best = { x, z };
			}
		}
		return best;
	}
}
