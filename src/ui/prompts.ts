import type { App } from "../app";
import { fighterHeight } from "../content/fighters";
import { swingOf } from "../content/swings";
import type { Device } from "../input/inHand";
import { type Action, keyFor } from "../input/keyboard";
import { canBurst } from "../sim/burst";
import type { SimEvent } from "../sim/events";
import type { FighterState } from "../sim/fighter";
import { canBreak } from "../sim/grab";
import type { Sim } from "../sim/sim";
import { pop } from "./pop";

/** How far off something to pick up is pointed out, in the lesson on it (metres). */
const LIFT_FROM = 14;
/** What's said over it goes over their own head too, if they're no further to one side of it than this (a share of the picture's width). */
const LIFT_CLEAR = 0.08;

/** What whoever's playing is told how to do, till they've done it once (`Profile.tried`). */
export type Taught = "Burst" | "Lift" | "Throw" | "Swing";

/** Which of those this was, if it was one, and who did it. */
export function taught(e: Readonly<SimEvent>): { who: 0 | 1; what: Taught } | null {
	if (e.type === "burst") return { who: e.who, what: "Burst" };
	if (e.type === "propLift") return { who: e.who, what: "Lift" };
	if (e.type === "propThrow") return e.kicked ? null : { who: e.who, what: "Throw" };
	if (e.type === "swing") return { who: e.who, what: "Swing" };
	return null;
}

/** A line somewhere in the picture, there while it says something. (The page is only touched when what it says changes.) */
class Line {
	private text = "";

	constructor(readonly el: HTMLElement) {}

	get up(): boolean {
		return this.text !== "";
	}

	write(html: string): void {
		if (html === this.text) return;
		this.text = html;
		this.el.hidden = html === "";
		if (!html) return;
		this.el.innerHTML = html;
		pop(this.el);
	}

	/** Its place in the picture (shares of it, from the top left). */
	at(x: number, y: number): void {
		this.el.style.left = `${x * 100}%`;
		this.el.style.top = `${y * 100}%`;
	}
}

/**
 * What whoever plays one of the two is told to press, just as it would do something: the super hurl when it's there,
 * what there is to do with what's in their hands, what gets them out of somebody else's, and over what Grab would pick up
 * from where they stand, the key for that. In the keys of what they're playing with.
 */
export class Prompts {
	/** The super hurl, or what's in their hands. */
	private readonly line: Line;
	/** What gets them out of a grab (or a combo), over their head while it would work. */
	private readonly breaker: Line;
	/** And over what's there to be picked up. */
	private readonly lifter: Line;
	private readonly all: readonly Line[];
	/** For how long more the super hurl is said to be there, once the meter fills. */
	private superFor = 0;
	private wasReady = false;
	/** What they've got to press it on (not said: whatever's in hand). */
	private on: Device | undefined;

	/** The page's part of it, for each side. */
	static html(cls: string): string {
		return `<div class="hud-prompt ${cls}" hidden></div><div class="hud-break ${cls}" hidden></div><div class="hud-lift ${cls}" hidden></div>`;
	}

	/** @param knows have they done this before now? (Till they have, they're told how.) */
	constructor(
		root: HTMLElement,
		private readonly app: App,
		private readonly who: 0 | 1,
		private readonly knows: (what: Taught) => boolean,
	) {
		const line = (which: string) => new Line(root.querySelector(`.hud-${which}.p${who + 1}`) as HTMLElement);
		this.line = line("prompt");
		this.breaker = line("break");
		this.lifter = line("lift");
		this.all = [this.line, this.breaker, this.lifter];
	}

	reset(): void {
		this.superFor = 0;
		this.wasReady = false;
	}

	/** Is something said over their head? */
	get overhead(): boolean {
		return this.breaker.up;
	}

	/** Called every frame. `playing`: there's somebody there to tell, and something still to be done. */
	update(sim: Sim, playing: boolean, dt: number, on?: Device): void {
		this.on = on;
		const me = sim.fighters[this.who];
		const them = sim.fighters[(1 - this.who) as 0 | 1];
		if (!playing) {
			this.ready(sim, me, dt);
			for (const l of this.all) l.write("");
			return;
		}
		this.line.write(this.forSuper(sim, me, dt));
		this.breakOut(sim, me, them);
		this.pickUp(sim, me);
	}

	private key(action: Action): string {
		return `<kbd>${keyFor(action, this.on)}</kbd>`;
	}

	/** Is the super hurl there? (And for a few seconds from when the meter fills, that's worth saying.) */
	private ready(sim: Sim, me: Readonly<FighterState>, dt: number): boolean {
		const free = sim.rules.freeSuper === true;
		const ready = (free || me.super >= 1) && sim.tick >= me.superRest;
		if (ready && !this.wasReady && !free) this.superFor = 4;
		this.wasReady = ready;
		this.superFor = Math.max(0, this.superFor - dt);
		return ready;
	}

	/**
	 * The super hurl, said out loud: as the meter fills, for a few seconds, and while they hold the other one with it
	 * ready, which is the moment to press. (Easy to miss among the icons; in training, where it's always ready, only the
	 * second.) With something in their hands, what can be done with that.
	 */
	private forSuper(sim: Sim, me: Readonly<FighterState>, dt: number): string {
		const ready = this.ready(sim, me, dt);
		if (me.action.kind === "carry") return this.inHands(me);
		if (!ready) return "";
		if (me.action.kind === "hold") return `${this.key("Jump")} super hurl`;
		return this.superFor > 0 ? `Super hurl ready · ${this.key("Grab")} grab them, then ${this.key("Jump")}` : "";
	}

	/** With something overhead: what can be done with it, each till they've done it once. */
	private inHands(me: Readonly<FighterState>): string {
		const says: string[] = [];
		if (me.holdingKind && swingOf(me.holdingKind) && !this.knows("Swing")) says.push(`${this.key("Punch")} swing it`);
		if (!this.knows("Throw")) says.push(`${this.key("Kick")} throw it`);
		return says.join(" · ");
	}

	/**
	 * Caught, and there's still time to break out of it: the key for it, over their head. In a combo, with enough of the
	 * meter to break out of that, the same: but only till they've done it, or it would be there for a quarter of every
	 * fight.
	 */
	private breakOut(sim: Sim, me: Readonly<FighterState>, them: Readonly<FighterState>): void {
		const text = canBreak(me, them)
			? `${this.key("Grab")} break free`
			: this.outOfCombo(sim, me)
				? `${this.key("Block")}+${this.key("Grab")} break out`
				: "";
		if (text) {
			const at = this.app.view.toScreen({ ...me.pos, y: me.pos.y + fighterHeight(me.def) + 0.35 });
			this.breaker.at(at.x, at.y);
		}
		this.breaker.write(text);
	}

	/** Is this the moment to tell them about breaking out of a combo? (From its second blow: one is no combo.) */
	private outOfCombo(sim: Sim, me: Readonly<FighterState>): boolean {
		if (me.comboHits < 2 || this.knows("Burst")) return false;
		return canBurst(me, { tick: sim.tick, freeSuper: sim.rules.freeSuper === true });
	}

	/**
	 * Over the nearest thing Grab would pick up from where they stand, the key for it: in so many words till they've done
	 * it once, and then the key alone, for which thing it would be. In the lesson on it the nearest one is pointed out
	 * from a good way off.
	 */
	private pickUp(sim: Sim, me: Readonly<FighterState>): void {
		let i = sim.liftable(me);
		let text = "";
		if (i >= 0) text = `${this.key("Grab")}${this.knows("Lift") ? "" : " pick up"}`;
		else if (this.app.mode === "lesson" && this.app.lesson?.lesson?.check === "thing") {
			i = sim.liftable(me, LIFT_FROM);
			if (i >= 0) text = "Pick this up";
		}
		const at = i >= 0 ? sim.props?.position(i) : null;
		const on = at && this.app.view.inPicture({ ...at, y: (sim.props?.top(i) ?? at.y) + 0.2 });
		if (!on) text = "";
		else {
			// (Never over whoever it's for, standing on this side of it: over their head, then.)
			const head = this.app.view.toScreen({ ...me.pos, y: me.pos.y + fighterHeight(me.def) + 0.1 });
			const across = Math.abs(on.x - head.x) < LIFT_CLEAR;
			this.lifter.at(on.x, across ? Math.min(on.y, head.y) : on.y);
		}
		this.lifter.write(text);
	}
}
