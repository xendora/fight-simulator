import type { App } from "../app";
import { wordsOf } from "../content/lessons";
import { type ThumbButton, TOUCH } from "../content/touch";
import { inHand } from "../input/inHand";
import { type Insets, layTouch, roomAt, type TouchLayout } from "../input/touch";
import { POWER_ICONS, THUMB_LETTERS, thumbLetter } from "../input/touchPictures";
import { hasTouch } from "../input/touchScreen";
import { CALLS } from "./callouts";
import type { Hud } from "./hud";
import { fingersOff } from "./phone";
import { hurlReady, wayOut } from "./prompts";

/** What each edge of the screen keeps for itself, as the page's styles have it on the layer: see `.touch` in style.css. */
function insetsOf(el: HTMLElement): Insets {
	const s = getComputedStyle(el);
	const px = (v: string) => Number.parseFloat(v) || 0;
	return { top: px(s.paddingTop), right: px(s.paddingRight), bottom: px(s.paddingBottom), left: px(s.paddingLeft) };
}

/**
 * Where the HUD has something to say, down the page (px): the combo with the first call-out under it, and the second;
 * and a round being called.
 */
const SAID = { first: [60, 142], second: [142, 172], call: [134, 212] } as const;

/** Put something round where it goes. */
function place(el: HTMLElement, x: number, y: number, r: number): void {
	Object.assign(el.style, { left: `${x - r}px`, top: `${y - r}px`, width: `${2 * r}px`, height: `${2 * r}px` });
}

/**
 * The stick and the buttons on a touch screen (see input/touch.ts for what they do, content/touch.ts for where they
 * are): a layer over the picture that hears every finger put down on it, for as long as there's a fight on of the
 * player's own and no menu up. They're drawn only once it's the screen they're playing with, so nobody with a keyboard
 * or a gamepad ever sees them; a tap on the picture brings them out, and a key puts them away.
 *
 * The powers' buttons are the HUD's own icons for them, moved here meanwhile: how long each has to rest, and how
 * near the meter is to it, is on the button itself. The rest of the HUD keeps clear of the lot (`body.thumbs`, and what
 * `makeRoom` tells it), with a menu up as well, so nothing jumps about behind one.
 */
export class TouchPad {
	private readonly stick: HTMLElement;
	private readonly knob: HTMLElement;
	private readonly buttons = new Map<ThumbButton, HTMLElement>();
	/** Where the powers' icons live the rest of the time. */
	private readonly home: { side: HTMLElement; before: Node | null };
	private layout: TouchLayout | null = null;
	private laidFor = "";
	private safe: Insets | null = null;
	private shown = false;
	private atRest = false;
	/** Which of the buttons the lesson that's on names (they're ringed). */
	private lesson: unknown = null;

	constructor(
		private readonly el: HTMLElement,
		private readonly app: App,
		private readonly hud: Hud,
	) {
		const powers = hud.mine;
		this.home = { side: powers.parentElement as HTMLElement, before: powers.nextSibling };
		const six = Object.keys(THUMB_LETTERS) as ThumbButton[];
		el.innerHTML = `<div class="touch-stick"><i></i></div>${six.map((b) => `<div class="touch-button">${thumbLetter(b)}<small>${b}</small></div>`).join("")}`;
		this.stick = el.querySelector(".touch-stick") as HTMLElement;
		this.knob = el.querySelector(".touch-stick i") as HTMLElement;
		for (const [i, b] of el.querySelectorAll<HTMLElement>(".touch-button").entries())
			this.buttons.set(six[i] as ThumbButton, b);
		for (const [id, button] of Object.entries(POWER_ICONS))
			this.buttons.set(button, powers.querySelector(`.hud-power.${id}`) as HTMLElement);
		if (hasTouch()) this.listen();
	}

	/** Every finger on the layer, till it comes up or is lost. (A mouse is no finger: whoever has one has keys.) */
	private listen(): void {
		const { el } = this;
		const { touch } = this.app.human;
		const hear = (
			type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
			does: (e: PointerEvent) => void,
		) =>
			el.addEventListener(type, (e) => {
				if (e.pointerType !== "mouse") does(e);
			});
		hear("pointerdown", (e) => touch.down(e.pointerId, e.clientX, e.clientY));
		hear("pointermove", (e) => touch.move(e.pointerId, e.clientX, e.clientY));
		hear("pointerup", (e) => touch.up(e.pointerId));
		hear("pointercancel", (e) => touch.up(e.pointerId));
		fingersOff(el);
		el.addEventListener("contextmenu", (e) => e.preventDefault());
		// (Turned right round, the page is the same size, and the notch is at the other end of it.)
		for (const turned of ["resize", "orientationchange"]) window.addEventListener(turned, () => (this.safe = null));
		// (Nobody there to have a finger on anything.)
		window.addEventListener("blur", () => touch.drop());
		document.addEventListener("visibilitychange", () => touch.drop());
	}

	/** Called every frame. `waits`: the fight's being held up (see `Upright`). */
	update(waits: boolean): void {
		const { app } = this;
		const { human, match, sim } = app;
		const theirs = hasTouch() && app.theirs;
		const up = theirs && !human.inMenu && !waits;
		if (this.el.hidden === up) {
			this.el.hidden = !up;
			human.touch.drop();
		}
		if (theirs) this.lay();
		this.show(theirs && inHand() === "touch");
		if (!this.shown || !up) return;
		// (With the round decided there's nothing to press but the picture, to get on; and a knockout has that to itself.)
		this.el.classList.toggle("away", match?.phase === "roundOver" || sim.fighters.some((f) => f.koed));
		this.drawStick();
		const lit = human.touch.lit();
		for (const [b, el] of this.buttons) el.classList.toggle("on", lit.has(b));
		// (There's no time to look for the way out of somebody's hands, nor of a combo till they've once found it: after
		// that it's only marked, or it'd be flaring up all fight long.)
		const way = wayOut(sim, 0);
		const out = this.buttons.get("Break");
		out?.classList.toggle("now", way !== null);
		out?.classList.toggle("known", way === "combo" && this.hud.knows("Burst"));
		this.buttons.get("Hurl")?.classList.toggle("now", human.touch.plight === "holding" && hurlReady(sim, 0));
		this.teach();
	}

	/** Bring them out, or put them away: the powers' icons go with them, and the HUD makes room. */
	private show(on: boolean): void {
		if (this.shown === on) return;
		this.shown = on;
		document.body.classList.toggle("thumbs", on);
		if (on) this.el.append(this.hud.mine);
		else this.home.side.insertBefore(this.hud.mine, this.home.before);
		this.makeRoom();
	}

	/** Put everything where it goes on the page as it is now (if it isn't there already). */
	private lay(): void {
		const { touchBig: big, touchLeft: left } = this.app.settings;
		const slows = Boolean(this.app.sim.rules.bulletTime);
		const key = `${innerWidth} ${innerHeight} ${big} ${left} ${slows}`;
		if (this.safe && key === this.laidFor) return;
		this.laidFor = key;
		this.safe = insetsOf(this.el);
		const all = layTouch(innerWidth, innerHeight, this.safe, { big, left });
		// (With no bullet time in this fight there's no button for it, and nothing where it would be.)
		const page = slows ? all : { ...all, spots: all.spots.filter((s) => s.button !== "Slow") };
		this.layout = this.app.human.touch.layout = page;
		for (const s of page.spots) {
			const el = this.buttons.get(s.button);
			if (el) place(el, s.x, s.y, s.r);
		}
		this.atRest = false;
		this.makeRoom();
	}

	/** Tell the HUD what there's room for beside them: how far in from either side it has to stay, and how much it can say. */
	private makeRoom(): void {
		const page = this.layout;
		if (!page) return;
		const { classList, style } = document.body;
		classList.toggle("thumbs-left", page.stick[0] > 0);
		const free = (from: number, to: number) => roomAt(page, (from + to) / 2, (to - from) / 2);
		const [from, to] = free(...SAID.first);
		// (And along the foot, from beside the stick: under it is the rest of the hand.)
		const [left, right] = free(page.rest.y, page.height);
		style.setProperty("--off-left", `${from}px`);
		style.setProperty("--off-right", `${page.width - to}px`);
		style.setProperty("--foot-from", `${left}px`);
		style.setProperty("--foot-to", `${right}px`);
		// (What's under the first has as much room as that has, or there's none of it. The comic look shouts there.)
		const [under, over] = free(...SAID.second);
		style.setProperty("--by-left", `${under}px`);
		style.setProperty("--by-right", `${page.width - over}px`);
		const [after, before] = free(...SAID.call);
		style.setProperty("--call-left", `${after}px`);
		style.setProperty("--call-right", `${page.width - before}px`);
		const across = (x: number) => Math.min(1, Math.max(0, x / page.width));
		this.hud.room = this.shown
			? {
					rows: [under > from ? 1 : CALLS.rows, over < to ? 1 : CALLS.rows],
					// (From the edge inward: what goes past one of them may come to the next.)
					buttons: [...page.spots]
						.sort((a, b) => Math.abs(b.x - page.width / 2) - Math.abs(a.x - page.width / 2))
						.map(({ x, y, r }) => ({
							left: across(x - r),
							right: across(x + r),
							top: (y - r) / page.height,
							bottom: (y + r) / page.height,
						})),
				}
			: null;
	}

	/** The stick's ring where the thumb was put down, and the knob under it; or where it waits for one, fainter. */
	private drawStick(): void {
		const at = this.app.human.touch.steering;
		const rest = this.layout?.rest;
		if (!rest || (!at && this.atRest)) return;
		this.atRest = !at;
		this.stick.classList.toggle("held", at !== null);
		place(this.stick, at?.x ?? rest.x, at?.y ?? rest.y, TOUCH.stick.r);
		this.knob.style.translate = at ? `${at.atX - at.x}px ${at.atY - at.y}px` : "none";
	}

	/** In a lesson, the buttons it names are ringed, and the stick, if that's what it's about. */
	private teach(): void {
		const { app } = this;
		const lesson = app.mode === "lesson" && app.lesson && app.lesson.doneFor < 0 ? app.lesson.lesson : null;
		if (lesson === this.lesson) return;
		this.lesson = lesson;
		const say = lesson ? wordsOf(lesson, app.sim.fighters[0].def.moveset, true).say : "";
		const named = new Set([...say.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
		this.stick.classList.toggle("named", named.has("Move"));
		for (const [b, el] of this.buttons) el.classList.toggle("named", named.has(b));
	}
}
