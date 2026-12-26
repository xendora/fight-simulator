import type { App } from "../app";
import { fighterHeight } from "../content/fighters";
import { SUPER } from "../content/grabs";
import { PROP_SPECS } from "../content/props";
import { swingOf } from "../content/swings";
import { type Device, inHand } from "../input/inHand";
import { type Action, breakKeys, hurlKeys, keyFor } from "../input/keyboard";
import { roomAt, type TouchLayout } from "../input/touch";
import { canBurst } from "../sim/burst";
import type { SimEvent } from "../sim/events";
import { type FighterState, superParts } from "../sim/fighter";
import { canBreak } from "../sim/grab";
import type { Sim } from "../sim/sim";
import { pop } from "./pop";
import { pageSize } from "./size";

/** How far off something to pick up is pointed out, in the lesson on it (metres). */
const LIFT_FROM = 14;
/** What's said over it goes over their own head too, if they're no further to one side of it than this (a share of the picture's width). */
const LIFT_CLEAR = 0.08;

/** How high one of these lines is, at most (px). */
const LINE = 28;

/** What whoever's playing is told how to do, till they've done it once (`Profile.tried`). */
export type Taught = "Burst" | "Lift" | "Throw" | "Swing" | "Sling" | "Shield" | "Slow";

/** Which of those this was, if it was one, and who did it. */
export function taught(e: Readonly<SimEvent>, sim: Sim): { who: 0 | 1; what: Taught } | null {
	if (e.type === "burst") return { who: e.who, what: "Burst" };
	if (e.type === "bulletTime" && e.on) return { who: e.who, what: "Slow" };
	if (e.type === "propLift") return { who: e.who, what: "Lift" };
	if (e.type === "propThrow" && !e.kicked) {
		const slung = sim.props && PROP_SPECS[sim.props.kind(e.prop)].slung;
		return { who: e.who, what: slung ? "Sling" : "Throw" };
	}
	if (e.type === "swing") return { who: e.who, what: "Swing" };
	if (e.type === "block" && e.shield) return { who: e.victim, what: "Shield" };
	return null;
}

/** What there is to get out of just now, if anything: somebody's hands (while there's still time), or being hit. */
export function wayOut(sim: Sim, who: 0 | 1): "hold" | "combo" | null {
	const me = sim.fighters[who];
	if (canBreak(me, sim.fighters[(1 - who) as 0 | 1])) return "hold";
	return canBurst(me, { tick: sim.tick, freeSuper: sim.rules.freeSuper === true }) ? "combo" : null;
}

/** Is there all it takes for a super hurl, but for somebody to throw? */
export function hurlReady(sim: Sim, who: 0 | 1): boolean {
	const me = sim.fighters[who];
	return (sim.rules.freeSuper === true || me.super >= 1) && sim.tick >= me.superRest;
}

/** Is there bullet time to be had, this moment (only ever the first player's: see BULLET_TIME)? */
export function bulletReady(sim: Sim, who: 0 | 1): boolean {
	const me = sim.fighters[who];
	if (!sim.rules.bulletTime || who !== 0 || me.slowLeft > 0 || sim.tick < me.slowRest) return false;
	return superParts(me, sim.rules.freeSuper === true) >= SUPER.costs.slow;
}

/** A line somewhere in the picture, there while it says something. (The page is only touched when what it says changes.) */
class Line {
	private text = "";
	/** Half as wide as it's drawn (px). */
	private half = 0;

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
		this.half = (this.el.offsetWidth / 2) * pageSize();
		pop(this.el);
	}

	/** Its place in the picture (shares of it, from the top left): beside the buttons on the screen, where they'd be over it. */
	at(x: number, y: number, page: TouchLayout | null): void {
		let across = x;
		if (page) {
			const [from, to] = roomAt(page, y * page.height - LINE / 2, LINE / 2);
			across = Math.max(from + this.half, Math.min(to - this.half, x * page.width)) / page.width;
		}
		this.el.style.left = `${across * 100}%`;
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
		if (!playing) {
			this.ready(sim, dt);
			for (const l of this.all) l.write("");
			return;
		}
		this.line.write(this.forSuper(sim, me, dt));
		this.breakOut(sim, me);
		this.pickUp(sim, me);
	}

	private key(action: Action): string {
		return `<kbd>${keyFor(action, this.on)}</kbd>`;
	}

	/** Is the super hurl there? (And for a few seconds from when the meter fills, that's worth saying.) */
	private ready(sim: Sim, dt: number): boolean {
		const ready = hurlReady(sim, this.who);
		if (ready && !this.wasReady && !sim.rules.freeSuper) this.superFor = 4;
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
		const ready = this.ready(sim, dt);
		if (me.action.kind === "carry") return this.inHands(me);
		if (!ready) return this.slower(sim);
		const [hold, hurl] = hurlKeys(this.on).map((k) => `<kbd>${k}</kbd>`);
		if (me.action.kind === "hold") return `${hurl} super hurl`;
		if (this.superFor <= 0) return "";
		// (On a touch screen it's the same button both times, and there's less room to say so.)
		return hold === hurl ? `Super hurl: ${hold} twice` : `Super hurl ready · ${hold} grab them, then ${hurl}`;
	}

	/** Bullet time, once there's a part of the meter to have it with: said till they've had it once. */
	private slower(sim: Sim): string {
		return bulletReady(sim, this.who) && !this.knows("Slow")
			? `${this.key("Slow")} bullet time: slow the fight down`
			: "";
	}

	/** With something in their hands (or on their arm): what can be done with it, each till they've done it once. */
	private inHands(me: Readonly<FighterState>): string {
		const kind = me.holdingKind;
		if (!kind) return "";
		const says: string[] = [];
		if (PROP_SPECS[kind].shield && !this.knows("Shield")) says.push(`Hold ${this.key("Block")} behind it`);
		if (swingOf(kind) && !this.knows("Swing")) says.push(`${this.key("Punch")} swing it`);
		if (PROP_SPECS[kind].slung) {
			if (!this.knows("Sling")) says.push(`${this.key("Kick")} sling it low`);
		} else if (!this.knows("Throw")) says.push(`${this.key("Kick")} throw it`);
		return says.join(" · ");
	}

	/**
	 * Caught, and there's still time to break out of it: the key for it, over their head. In a combo, with enough of the
	 * meter to break out of that, the same: but only till they've done it, or it would be there for a quarter of every
	 * fight.
	 */
	private breakOut(sim: Sim, me: Readonly<FighterState>): void {
		const way = wayOut(sim, this.who);
		const keys = breakKeys(this.on);
		// (Out of somebody's hands it's Grab alone. On a touch screen the one button's for either.)
		const text =
			way === "hold"
				? `<kbd>${keys.at(-1)}</kbd> break free`
				: // (And in a combo from its second blow: one is no combo.)
					way === "combo" && me.comboHits >= 2 && !this.knows("Burst")
					? `${keys.map((k) => `<kbd>${k}</kbd>`).join("+")} break out`
					: "";
		this.breaker.write(text);
		if (text) {
			const at = this.app.view.toScreen({ ...me.pos, y: me.pos.y + fighterHeight(me.def) + 0.35 });
			this.breaker.at(at.x, at.y, this.page);
		}
	}

	/** Where the buttons are, if they're what's played on. */
	private get page(): TouchLayout | null {
		return inHand() === "touch" ? this.app.human.touch.layout : null;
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
		this.lifter.write(on ? text : "");
		if (!on) return;
		// (Never over whoever it's for, standing on this side of it: over their head, then.)
		const head = this.app.view.toScreen({ ...me.pos, y: me.pos.y + fighterHeight(me.def) + 0.1 });
		const across = Math.abs(on.x - head.x) < LIFT_CLEAR;
		this.lifter.at(on.x, across ? Math.min(on.y, head.y) : on.y, this.page);
	}
}
