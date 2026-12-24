import { GUARD } from "../content/flow";
import { LESSONS, type Lesson } from "../content/lessons";
import { KICKING_PARTS, MOVES, type MoveId } from "../content/moves";
import { isOwnPower } from "../content/power";
import type { SimEvent } from "../sim/events";
import type { FighterState } from "../sim/fighter";

/** Seconds a lesson done is shown as done, before the next. */
export const LESSON_PAUSE = 1.4;

/** Ticks one thing may come after another and still be straight after it (see `leads`): a strike wound up all the way, and a bit. */
const STRAIGHT_AFTER = 60;

/** How soon after they're up a blow has to land to have met them as they rose (ticks). */
const AS_THEY_RISE = 15;

/** The hits something out of the street does, whoever sent it. */
const THINGS: ReadonlySet<string> = new Set(["thrownProp", "swing", "explosion", "shock"]);

/**
 * The guided first fight (see LESSONS), a drill, a lesson on its own (see
 * CAUSES), or the situations (see SITUATIONS): which lesson the player is on,
 * how much of it they've done, and when it's done. It only watches: the
 * fight's own events, how far player 1 has walked, and when the other one got
 * up. (Like a combo trial, it's no part of the simulation, and changes nothing
 * in it.)
 */
export class LessonRun {
	step = 0;
	count = 0;
	/** Seconds since this lesson was done (-1: not yet). */
	doneFor = -1;
	private walked = 0;
	private from: { x: number; z: number } | null = null;
	/** Off the ground, as last seen (a jump counts as it comes down: only a hard landing is an event). */
	private aloft = false;
	/** The tick of what the next thing has to come straight after, for the lessons in which something does. */
	private ledAt = Number.NEGATIVE_INFINITY;
	/** The last tick the other one was seen getting to their feet. */
	private risingAt = Number.NEGATIVE_INFINITY;

	constructor(
		readonly lessons: readonly Lesson[] = LESSONS,
		readonly me: 0 | 1 = 0,
	) {}

	get lesson(): Lesson | null {
		return this.lessons[this.step] ?? null;
	}

	/** All of them done. */
	get over(): boolean {
		return this.step >= this.lessons.length;
	}

	/** The other one, as they are before each tick: no event says that somebody has got up. */
	look(tick: number, them: Readonly<FighterState>): void {
		if (them.action.kind === "getup") this.risingAt = tick;
	}

	/**
	 * A frame's events, and where player 1 is now: "counted" when one more of it is done, "done" when the
	 * lesson is, or null.
	 */
	watch(events: readonly SimEvent[], me: Readonly<FighterState>): "counted" | "done" | null {
		const lesson = this.lesson;
		if (!lesson || this.doneFor >= 0) return null;
		const was = this.count;
		if (lesson.check === "move") {
			if (this.from) this.walked += Math.hypot(me.pos.x - this.from.x, me.pos.z - this.from.z);
			this.from = { x: me.pos.x, z: me.pos.z };
			this.count = Math.min(lesson.need, Math.floor(this.walked));
		}
		if (lesson.check === "jump") {
			if (this.aloft && me.grounded) this.count = Math.min(lesson.need, this.count + 1);
			this.aloft = !me.grounded;
		}
		for (const e of events) {
			if (this.counts(lesson, e)) {
				this.count = Math.min(lesson.need, this.count + 1);
				// (What led up to it is used up: one dodge gets them away from one blow, not three.)
				this.ledAt = Number.NEGATIVE_INFINITY;
			}
			if (this.leads(lesson, e)) this.ledAt = e.tick;
			// (Hit in between, whatever they do next isn't it.)
			else if (e.type === "hit" && e.victim === this.me) this.ledAt = Number.NEGATIVE_INFINITY;
		}
		if (this.count >= lesson.need) {
			this.doneFor = 0;
			return "done";
		}
		return this.count > was ? "counted" : null;
	}

	/** Does this event count toward the lesson? */
	private counts(lesson: Lesson, e: SimEvent): boolean {
		const me = this.me;
		switch (lesson.check) {
			case "punch":
			case "kick":
				// (Told apart by what lands: a fist or an elbow, a foot or a knee.)
				if (e.type !== "hit" || e.attacker !== me || !(e.move in MOVES)) return false;
				return KICKING_PARTS.has(MOVES[e.move as MoveId].part) === (lesson.check === "kick");
			case "string":
				return e.type === "hit" && e.attacker === me && e.combo >= 3;
			case "block":
				return e.type === "block" && e.victim === me;
			case "parry":
				return e.type === "parry" && e.victim === me;
			case "dodge":
				return e.type === "dodge" && e.who === me;
			case "throw":
				return e.type === "finish" && e.who === me && (e.finish === "throw" || e.finish === "takedown");
			case "thing":
				// (Thrown, kicked or swung at them; or gone off by them.)
				return e.type === "hit" && e.attacker === me && THINGS.has(e.move);
			case "tear":
				return e.type === "hit" && e.attacker === me && e.move === "tear";
			case "clap":
				return e.type === "hit" && e.attacker === me && isOwnPower(e.move);
			case "breakOut":
				return e.type === "burst" && e.who === me;
			case "superHurl":
				return e.type === "superHurl" && e.who === me;
			case "stopAndBlock":
			case "dashAndBlock":
				return this.stops(e) && this.straightAfter(e);
			case "hitBack":
				return e.type === "hit" && e.attacker === me && e.move in MOVES && this.straightAfter(e);
			case "strikeAndGo":
			case "getAway":
			case "leaveGuard":
				return e.type === "dodge" && e.who === me && !e.duck && this.straightAfter(e);
			case "breakFree":
				return e.type === "grabBreak" && e.who === me;
			case "recover":
				return e.type === "recover" && e.who === me;
			case "parrySecond":
				return e.type === "parry" && e.victim === me && this.straightAfter(e);
			case "punishWhirlwind":
				return e.type === "hit" && e.attacker === me && e.punish === "blocked" && this.straightAfter(e);
			case "meetRising":
				return e.type === "hit" && e.attacker === me && e.move in MOVES && e.tick - this.risingAt <= AS_THEY_RISE;
			default:
				return false;
		}
	}

	/**
	 * Is this what the lesson's own thing has to come straight after: a strike of their own, a blow blocked (and with
	 * little left of the guard for it), a dash?
	 */
	private leads(lesson: Lesson, e: SimEvent): boolean {
		const me = this.me;
		switch (lesson.check) {
			case "stopAndBlock":
			case "strikeAndGo":
				return e.type === "attack" && e.who === me;
			case "getAway":
				return e.type === "chargeStart" && e.who !== me;
			case "hitBack":
				return this.stops(e);
			case "leaveGuard":
				return e.type === "block" && e.victim === me && e.gone >= GUARD.low;
			case "dashAndBlock":
				return e.type === "dash" && e.who === me;
			case "parrySecond":
				// (On their guard, or on them: either way it's the next that's to be parried.)
				return (e.type === "block" || e.type === "hit") && e.victim === me;
			case "punishWhirlwind":
				return e.type === "block" && e.victim === me && e.move === "whirlwindKick";
			default:
				return false;
		}
	}

	private straightAfter(e: SimEvent): boolean {
		return e.tick - this.ledAt <= STRAIGHT_AFTER;
	}

	/** A blow on their guard (or, with the guard only just up, one parried: that's as good). */
	private stops(e: SimEvent): boolean {
		return (e.type === "block" || e.type === "parry") && e.victim === this.me;
	}

	/** Time going by (real seconds): a lesson done is shown as done for a moment, then it's the next. True when it moved on. */
	update(dt: number): boolean {
		if (this.doneFor < 0) return false;
		this.doneFor += dt;
		if (this.doneFor < LESSON_PAUSE) return false;
		this.next();
		return true;
	}

	/** On to the next lesson (this one done, or skipped). */
	next(): void {
		this.step++;
		this.count = 0;
		this.doneFor = -1;
		this.walked = 0;
		this.from = null;
		this.aloft = false;
		this.ledAt = Number.NEGATIVE_INFINITY;
	}
}
