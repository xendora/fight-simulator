import type { App } from "../app";
import { CUES } from "../audio/cues";
import { BULLET_TIME, bulletBudget, LAST_BULLET } from "../content/bulletTime";
import { DAMAGE } from "../content/damage";
import { type FighterDef, fighterHeight, type Moveset } from "../content/fighters";
import { BURST, GUARD } from "../content/flow";
import { FINISHES, OWN_FINISH, type OwnFinish, SUPER, SUPER_HURL } from "../content/grabs";
import { atLevel, levelNumber } from "../content/levels";
import {
	type ComboPath,
	comboPaths,
	comboPays,
	hasMove,
	MOVES,
	type MoveId,
	type StringContext,
} from "../content/moves";
import { OUTLINES } from "../content/outlines";
import { GATHER, isOwnPower, OWN_POWER, type OwnPower, POWER_NAMES, TEAR } from "../content/power";
import { OWN_ICONS, POWERS } from "../content/powerIcons";
import { PUNT, SHIELD, SLING } from "../content/props";
import { SWINGS } from "../content/swings";
import { turnLine } from "../content/turns";
import { type Device, inHand } from "../input/inHand";
import {
	type Action,
	breakKeys,
	hurlKeys,
	keyFor,
	keysOf,
	keysVersion,
	moveKeys,
	oneKeyFor,
	withKeys,
} from "../input/keyboard";
import { roomAt } from "../input/touch";
import { setOwnPower, thumbPicture } from "../input/touchPictures";
import type { ScreenBox } from "../render/damageNumbers";
import { KO_CLEAR } from "../render/impact";
import { look, muted } from "../render/look";
import type { SimEvent } from "../sim/events";
import { superParts } from "../sim/fighter";
import { guardGone } from "../sim/guard";
import type { Sim } from "../sim/sim";
import { CALLS, type Call, Callouts, callsOf, staleCall } from "./callouts";
import { pop } from "./pop";
import { Prompts, type Taught, taught } from "./prompts";
import { PLAYERS } from "./seats";
import { pageSize } from "./size";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
/** Who one of the AI is, under their name. */

/** Seconds before the player's told again that they're landing the same thing over and over. */
const STALE_AGAIN = 5;
/** Seconds before another press that comes to nothing is answered. */
const REFUSE_AGAIN = 0.5;
/** With two people playing: seconds into a round that which of them is whose is still written over them. */
const TAGGED = 1.6;
/**
 * How far in from the edge of the picture the arrow to an opponent out of it is (in the HUD's own size: `--u` in
 * style.css): at the sides, along the top (and how far in from the sides it stays there), and along the bottom.
 */
const EDGE = { side: 40, top: 168, bars: 330, foot: 118 } as const;

interface Side {
	root: HTMLElement;
	name: HTMLElement;
	/** Who's playing it: you, the AI (and how good), or the dummy (and its mode). */
	who: HTMLElement;
	/** Rounds won this match, as filled and empty marks. */
	pips: HTMLElement;
	fill: HTMLElement;
	ghost: HTMLElement;
	/** The super meter under the health bar: how much of it is filled, and the whole parts of that, which are there to spend. */
	meter: HTMLElement;
	meterFill: HTMLElement;
	meterParts: HTMLElement;
	/** What's left of their guard, beside that: only there while it's worn (see GUARD), and for a moment as it breaks. */
	guard: HTMLElement;
	guardFill: HTMLElement;
	guardBroke: number;
	combo: HTMLElement;
	/** The moves that rest between uses, an icon each (in the order of `POWERS`), and whose own the hero's own is. */
	powers: HTMLElement;
	power: PowerIcon[];
	own: OwnPower | null;
	/** The places for what's called out on this side, and which of them each last showed (the plain look's). */
	calls: { el: HTMLElement; id: number }[];
	/** How full each bar was last drawn (percent), so the page is only touched when that changes. */
	drawn: { hp: number; ghost: number; meter: number; parts: number; guard: number };
	ghostHp: number;
	ghostHold: number;
	comboTimer: number;
	/** Before whoever plays it is told again that they're landing the same thing over and over, or why a press came to nothing. */
	staleTimer: number;
	refuseTimer: number;
}

/** Health bars, combo counter and call-outs, in plain HTML over the game. */
export class Hud {
	private readonly sides: [Side, Side];
	/** What's called out, on the side of whoever did it (the plain look; the comic one shouts it all in the middle). */
	private readonly calls = new Callouts();
	/** Where the buttons on a touch screen are, while they're there (see `room`). */
	private buttons: readonly ScreenBox[] = [];
	private readonly callout: HTMLElement;
	private readonly banner: HTMLElement;
	private readonly timer: HTMLElement;
	private readonly root: HTMLElement;
	private calloutTimer = 0;
	/** The gritty look's HUD: quieter words, no exclamation marks, off-white with a muted accent. */
	private readonly plain = look().hud === "plain";
	/** The two of them are marked in their sides' colours, not their own (see `colour`). */
	private sided = false;
	/** What the banner last said (so it pops once per message). */
	private bannerKey = "";
	/** Real seconds more that a knockout has the picture to itself (see `KO_CLEAR`): till then nothing is said. */
	private clearFor = 0;
	/** What whoever plays each side is told to press, as it would do something. */
	private readonly prompts: readonly [Prompts, Prompts];
	/** With two playing, which of them is whose, over their heads (see `tagThem`). */
	private readonly tags: readonly HTMLElement[];
	/** Has the player done this before now? (Till they have, they're told how: see `Prompts`.) And now they have. */
	knows: (what: Taught) => boolean = () => false;
	onLearned: (what: Taught) => void = () => {};
	/** With two playing, nothing's known of either: what each of them has done since they sat down. */
	private readonly done: readonly [Set<Taught>, Set<Taught>] = [new Set(), new Set()];
	/** The keys the power icons were last labelled with. */
	private keysAs = "";
	/** Points to the opponent from the edge of the picture when they're out of it (see `GameView.pointer`). */
	private readonly pointer: HTMLElement;
	/** Whose turn it is, in training (see `turnSaid`), and which exchange that was after (-1: nothing's said). */
	private readonly turn: HTMLElement;
	private turnAt = -1;

	constructor(
		el: HTMLElement,
		private readonly app: App,
	) {
		// (In the plain look the hits and the call-outs are part of their side, under the rest of it.)
		const combo = (cls: string) => `<div class="hud-combo ${cls}"></div>`;
		const calls = `<div class="hud-calls">${`<div class="hud-call"></div>`.repeat(CALLS.rows)}</div>`;
		const sideHtml = (cls: string) =>
			`<div class="hud-side ${cls}"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div><div class="hud-row"><div class="hud-super"><div class="hud-super-fill"></div><div class="hud-super-parts"></div><span class="hud-super-label">SUPER</span></div><div class="hud-guard"><span class="hud-guard-label">GUARD</span><div class="hud-guard-bar"><div class="hud-guard-fill"></div></div></div></div><span class="hud-line"><span class="hud-who"></span><span class="hud-pips"></span></span>${powersHtml()}${this.plain ? combo(cls) + calls : ""}</div>`;
		el.innerHTML = `
			<div class="hud-bars">
				${sideHtml("p1")}
				<div class="hud-timer"></div>
				${sideHtml("p2")}
			</div>
			<div class="hud-turn" hidden><b></b><small></small></div>
			${this.plain ? "" : `${combo("p1")}${combo("p2")}<div class="hud-callout"></div>`}
			<div class="hud-banner"></div>
			${Prompts.html("p1")}${Prompts.html("p2")}
			${PLAYERS.map((name, i) => `<div class="hud-tag" style="--side:${hex(OUTLINES.colours[i as 0 | 1])}">${name}</div>`).join("")}
			<div class="hud-foe" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3l11 9-11 9 3-9z"/></svg></div>`;
		const side = (cls: string): Side => {
			const root = el.querySelector(`.hud-side.${cls}`) as HTMLElement;
			return {
				root,
				name: root.querySelector(".hud-name") as HTMLElement,
				who: root.querySelector(".hud-who") as HTMLElement,
				pips: root.querySelector(".hud-pips") as HTMLElement,
				fill: root.querySelector(".hud-fill") as HTMLElement,
				ghost: root.querySelector(".hud-ghost") as HTMLElement,
				meter: root.querySelector(".hud-super") as HTMLElement,
				meterFill: root.querySelector(".hud-super-fill") as HTMLElement,
				meterParts: root.querySelector(".hud-super-parts") as HTMLElement,
				guard: root.querySelector(".hud-guard") as HTMLElement,
				guardFill: root.querySelector(".hud-guard-fill") as HTMLElement,
				guardBroke: 0,
				combo: el.querySelector(`.hud-combo.${cls}`) as HTMLElement,
				powers: root.querySelector(".hud-powers") as HTMLElement,
				power: [...root.querySelectorAll<HTMLElement>(".hud-power")].map((icon) => ({
					el: icon,
					count: icon.querySelector(".hud-power-n") as HTMLElement,
					key: icon.querySelector("kbd") as HTMLElement,
					left: -1,
					fill: -1,
					seconds: "",
					state: "",
					pays: false,
				})),
				own: null,
				calls: [...root.querySelectorAll<HTMLElement>(".hud-call")].map((row) => ({ el: row, id: 0 })),
				drawn: { hp: -1, ghost: -1, meter: -1, parts: -1, guard: -1 },
				ghostHp: 1,
				ghostHold: 0,
				comboTimer: 0,
				staleTimer: 0,
				refuseTimer: 0,
			};
		};
		this.sides = [side("p1"), side("p2")];
		this.callout = (el.querySelector(".hud-callout") ?? document.createElement("div")) as HTMLElement;
		this.banner = el.querySelector(".hud-banner") as HTMLElement;
		this.timer = el.querySelector(".hud-timer") as HTMLElement;
		const prompts = (who: 0 | 1) =>
			new Prompts(el, app, who, (what) => (app.forTwo ? this.done[who].has(what) : this.knows(what)));
		this.prompts = [prompts(0), prompts(1)];
		this.tags = [...el.querySelectorAll<HTMLElement>(".hud-tag")];
		this.pointer = el.querySelector(".hud-foe") as HTMLElement;
		this.turn = el.querySelector(".hud-turn") as HTMLElement;
		this.root = el;
		this.reset(app.sim);
		app.restartListeners.push((sim) => this.reset(sim));
		app.eventListeners.push((events, a) => this.handle(events, a.sim));
	}

	/** The player's own power icons: on a touch screen they're buttons (see `TouchPad`). */
	get mine(): HTMLElement {
		return this.sides[0].powers;
	}

	/**
	 * What the buttons on a touch screen leave of it (null: they're not there): how many call-outs there's room for on
	 * each side, and where the buttons are, the furthest over first (the damage numbers go beside them).
	 */
	set room(left: { rows: readonly [number, number]; buttons: readonly ScreenBox[] } | null) {
		this.calls.room = left?.rows ?? [CALLS.rows, CALLS.rows];
		this.buttons = left?.buttons ?? [];
		this.keepClear();
	}

	private reset(sim: Sim): void {
		for (const [i, s] of this.sides.entries()) {
			const def = sim.fighters[i]?.def;
			if (!def) continue;
			s.name.textContent = def.name;
			if (!this.plain) s.fill.style.background = hex(def.look.primary);
			s.ghostHp = 1;
			s.guardBroke = 0;
			s.staleTimer = 0;
			s.refuseTimer = 0;
			s.combo.textContent = "";
			// (One of the icons is the hero's own power: its drawing and its name go with who they are.)
			const own = OWN_POWER[def.moveset];
			// (The player's own is named for it on a touch screen, too. Behind the title nobody is playing.)
			if (i === 0 && !this.app.backdrop) setOwnPower(own);
			if (own === s.own) continue;
			s.own = own;
			const icon = s.powers.querySelector(".hud-power.clap") as HTMLElement;
			(icon.querySelector("svg") as SVGElement).innerHTML = OWN_ICONS[own];
			(icon.querySelector(".hud-power-name") as HTMLElement).textContent = POWER_NAMES[own].short;
		}
		this.colour(sim);
		this.calls.clear();
		for (const p of this.prompts) p.reset();
		if (!this.app.forTwo) for (const d of this.done) d.clear();
		this.banner.textContent = "";
		this.banner.classList.remove("show");
		this.bannerKey = "";
		this.callout.classList.remove("show");
		this.clearFor = 0;
		this.root.classList.remove("hush");
	}

	/**
	 * Whose is whose, by colour: a small mark by each name (the plain look's bars are off-white; the comic one's name
	 * itself), and the arrow to the opponent. Their own colours, or their sides' if there's a line round each of them in
	 * those (see `OUTLINES`), or two people playing, whoever they've chosen to be.
	 */
	private colour(sim: Sim): void {
		this.sided = this.bySide;
		const of = (i: 0 | 1) => {
			if (this.sided) return hex(OUTLINES.colours[i]);
			const own = sim.fighters[i].def.look.accent;
			return hex(this.plain ? muted(own, 0.6) : own);
		};
		for (const [i, s] of this.sides.entries()) {
			const { style } = s.name;
			if (this.plain) style.setProperty("--hero", of(i as 0 | 1));
			else style.color = of(i as 0 | 1);
		}
		this.pointer.style.setProperty("--foe", of(1));
	}

	private get bySide(): boolean {
		return this.app.settings.outlines || this.app.forTwo;
	}

	private handle(events: readonly SimEvent[], sim: Sim): void {
		if (events.some((e) => e.type === "ko")) {
			// (The frame it's in is taken off it, too, once it's drawn.)
			this.clearFor = KO_CLEAR + this.app.frameDt;
			this.root.classList.add("hush");
			this.callout.classList.remove("show");
			this.calls.clear();
		}
		const { theirs: mine, forTwo } = this.app;
		/** Is there somebody there to be told, on this side? */
		const told = (who: 0 | 1) => forTwo || (mine && who === 0);
		for (const e of events) {
			if (e.type === "refused") {
				// A press that came to nothing: why, and the icon it was for shakes its head. (Not at every press of many.)
				const s = this.sides[e.who];
				if (!told(e.who) || s.refuseTimer > 0) continue;
				s.refuseTimer = REFUSE_AGAIN;
				const icon = s.power[POWERS.findIndex((p) => p.id === e.what)];
				if (icon) pop(icon.el, "refused");
			}
			const learned = taught(e, sim);
			if (learned && forTwo) this.done[learned.who].add(learned.what);
			else if (learned && told(learned.who)) this.onLearned(learned.what);
			for (const call of callsOf(e, sim, mine, !mine || !this.plain, forTwo)) this.say(call);
			// Somebody landing the same thing over and over: what it's costing them, now and then.
			const stale = mine || forTwo ? staleCall(e, forTwo) : null;
			const worn = stale && this.sides[stale.side ?? 0];
			if (worn && worn.staleTimer <= 0) {
				worn.staleTimer = STALE_AGAIN;
				this.say(stale);
			}
			if (e.type === "hit" && e.combo >= 2) {
				const s = this.sides[e.attacker];
				s.combo.innerHTML = this.plain
					? `<b>${e.combo}</b> HITS · ${e.comboDamage}`
					: `<b>${e.combo}</b> HITS<small>${e.comboDamage} dmg</small>`;
				pop(s.combo);
				s.comboTimer = 1.4;
			} else if (e.type === "comboEnd") {
				// The combo's payoff: its hits' damage plus the bonus for being a combo.
				// (More of it, if what opened it was a risk: said, or nobody would know there's a reason to take one.)
				const s = this.sides[e.attacker];
				const what = e.bold && e.bonus > 0 ? "for the risk" : "bonus";
				s.combo.innerHTML = this.plain
					? `<b>${e.hits}</b> HITS · ${e.damage + e.bonus}<small>${e.damage} + ${e.bonus} ${what}</small>`
					: `<b>${e.hits}</b> HITS<small>${e.damage} + <em>${e.bonus} ${what}</em> = ${e.damage + e.bonus}</small>`;
				pop(s.combo);
				s.comboTimer = 2.2;
			} else if (e.type === "guardBreak") this.sides[e.victim].guardBroke = GUARD_BROKE;
		}
	}

	/** Something for the player that no event of the fight says ("Through the bank"), on their side. */
	tell(text: string): void {
		const color = this.app.sim.fighters[0].def.look.accent;
		this.say({ side: 0, text, color, rank: 3 });
	}

	private say(call: Call): void {
		if (this.clearFor > 0) return;
		if (this.plain) this.calls.say(call);
		else this.shout(call);
	}

	/** The comic look's way: all of them in the middle, in capitals, each over the last. */
	private shout({ text, sub, by, color, small, tone }: Call): void {
		const caps = text.toUpperCase();
		// ("missed parry": as it's written, but for the capital.)
		const quiet = text.charAt(0).toLowerCase() + text.slice(1);
		this.callout.textContent = tone === "mutter" ? quiet : tone === "shout" ? `${caps}!` : caps;
		const under = sub ?? by;
		if (under) this.under(this.callout, under);
		this.callout.style.color = hex(color);
		this.callout.classList.toggle("small", small === true);
		pop(this.callout);
		this.callout.classList.add("show");
		this.calloutTimer = under ? 1.4 : 0.9;
	}

	/** The plain look's: write whatever has changed of those that are up (see `Callouts`). */
	private callRows(dt: number): void {
		this.calls.update(dt);
		let changed = false;
		for (const [i, s] of this.sides.entries()) {
			for (const [k, row] of s.calls.entries()) {
				const up = this.calls.up[i as 0 | 1][k];
				if (row.id === (up?.id ?? 0)) continue;
				row.id = up?.id ?? 0;
				changed = true;
				row.el.classList.toggle("show", up !== null);
				// (One that goes fades out as it was.)
				if (!up) continue;
				const { text, sub, color, small } = up.call;
				row.el.textContent = text;
				if (sub) this.under(row.el, sub);
				row.el.style.setProperty("--tint", hex(muted(color, 0.6)));
				row.el.classList.toggle("small", small === true);
				pop(row.el);
			}
		}
		if (changed) this.keepClear();
	}

	/** Have the damage numbers keep out from behind the call-outs that are up (see `DamageNumbers`). */
	private keepClear(): void {
		const all = this.root.getBoundingClientRect();
		// (What's measured as laid out isn't as big as it's drawn: see `pageSize`.)
		const z = pageSize();
		const boxes: ScreenBox[] = [...this.buttons];
		for (const s of this.sides) {
			for (const { el } of s.calls) {
				const inside = el.parentElement;
				if (!el.classList.contains("show") || !inside) continue;
				// (Measured as laid out: one that has only just come up is still popping in.)
				const side = inside.getBoundingClientRect();
				const from = el.offsetParent === inside ? { offsetLeft: 0, offsetTop: 0 } : inside;
				const left = side.left + (el.offsetLeft - from.offsetLeft) * z;
				const top = side.top + (el.offsetTop - from.offsetTop) * z;
				boxes.push({
					left: left / all.width,
					right: (left + el.offsetWidth * z) / all.width,
					top: top / all.height,
					bottom: (top + el.offsetHeight * z) / all.height,
				});
			}
		}
		if (!this.turn.hidden) {
			const r = this.turn.getBoundingClientRect();
			const [left, right] = [r.left / all.width, r.right / all.width];
			boxes.push({ left, right, top: r.top / all.height, bottom: r.bottom / all.height });
		}
		this.app.view.effects.written = boxes;
	}

	/**
	 * In training, whose turn it is: after each exchange, who's free first and by how many ticks (see `Turns`), up
	 * under the middle of the bars, over everything that goes on. It's there till the next exchange is over.
	 */
	private turnSaid(sim: Sim): void {
		const { turns, tellsTurns } = this.app;
		const last = tellsTurns ? turns.last : null;
		const at = last ? turns.version : -1;
		if (at === this.turnAt) return;
		this.turnAt = at;
		this.turn.hidden = last === null;
		if (last) {
			const { text, sub } = turnLine(last, sim.fighters[1].def.name);
			const [line, under] = this.turn.children as unknown as [HTMLElement, HTMLElement];
			line.textContent = text;
			under.textContent = sub;
			this.turn.dataset.first = last.first === null ? "both" : last.first === 0 ? "you" : "them";
		}
		this.keepClear();
	}

	/** A line of smaller words under what an element says. */
	private under(el: HTMLElement, text: string): void {
		const line = document.createElement("small");
		line.textContent = text;
		el.append(line);
	}

	/** Keep the big banner in step with the match (each message pops in once). A knockout is seen before it's called. */
	private callBanner(sim: Sim): void {
		const b = this.clearFor > 0 ? null : bannerFor(this.app, sim);
		const key = b ? `${b.text}|${b.sub ?? ""}` : "";
		if (key === this.bannerKey) return;
		this.bannerKey = key;
		this.banner.classList.toggle("show", b !== null);
		if (!b) return;
		// (The plain look does without the comic one's exclamation marks.)
		this.banner.textContent = this.plain ? b.text.replace(/!$/, "") : b.text;
		if (b.sub) this.under(this.banner, b.sub);
		this.banner.classList.toggle("calm", Boolean(b.calm));
		this.banner.classList.toggle("low", Boolean(b.low));
		pop(this.banner);
	}

	/**
	 * The moves that rest between uses, on one side: each icon dark and
	 * sweeping round clockwise with the seconds left while it rests, lit when
	 * it can be used, and bright while it's being done. One that takes some of
	 * the super meter fills with it, and stays locked until that much is there;
	 * one that could be had again before its rest is up, for a part of the
	 * meter, has that part marked along its foot.
	 * (Nothing is written to the page unless what it shows has changed.)
	 */
	private powers(s: Side, sim: Sim, who: number, mine: boolean): void {
		const f = sim.fighters[who];
		if (!f) return;
		s.powers.classList.toggle("mine", mine);
		s.powers.classList.toggle("slows", who === 0 && Boolean(sim.rules.bulletTime));
		const kind = f.action.kind;
		const free = sim.rules.freeSuper === true;
		const parts = superParts(f, free);
		const filled = (cost: number) => (free ? 1 : (f.super * SUPER.parts) / cost);
		const { costs } = SUPER;
		const all: readonly (readonly [rest: number, total: number, doing: boolean, fill: number, pays?: boolean])[] = [
			[f.tearRest, TEAR.rest, kind === "tear", 1, parts >= costs.tear],
			[f.clapRest, GATHER.rest, isOwnPower(kind), 1, parts >= costs.clap],
			[f.slowRest, BULLET_TIME.rest, f.slowLeft > 0, filled(costs.slow)],
			[f.burstRest, BURST.rest, kind === "burst", filled(costs.burst)],
			[f.superRest, SUPER_HURL.rest, kind === "superHurl", filled(costs.hurl)],
		];
		for (const [k, [rest, total, doing, fill, there = false]] of all.entries()) {
			const p = s.power[k];
			if (!p) continue;
			const ticks = doing ? 0 : Math.max(0, rest - sim.tick);
			const left = Math.round(Math.min(1, ticks / total) * 100) / 100;
			const state = doing ? "doing" : ticks > 0 ? "resting" : fill < 1 ? "locked" : "ready";
			if (state !== p.state) {
				p.el.classList.remove("doing", "resting", "locked", "ready");
				p.el.classList.add(state);
				// There to use again: a flash, so it's seen without looking for it.
				if (state === "ready" && (p.state === "resting" || p.state === "locked")) pop(p.el);
				p.state = state;
			}
			const pays = there && state === "resting";
			if (pays !== p.pays) {
				p.el.classList.toggle("pays", pays);
				p.pays = pays;
			}
			if (left !== p.left) {
				p.el.style.setProperty("--left", String(left));
				p.left = left;
			}
			const filled = Math.round(Math.min(1, fill) * 50) / 50;
			if (filled !== p.fill) {
				p.el.style.setProperty("--fill", String(filled));
				p.fill = filled;
			}
			const seconds = ticks > 0 ? String(Math.ceil(ticks / 60)) : "";
			if (seconds !== p.seconds) {
				p.count.textContent = seconds;
				p.seconds = seconds;
			}
		}
	}

	/** The power icons' keys, as they're set (with two playing, each side's own: see `Pair.device`). */
	private labelKeys(on: readonly [Device, Device] | null): void {
		const as = `${keysVersion}:${on ?? ""}`;
		if (as === this.keysAs) return;
		this.keysAs = as;
		for (const [i, s] of this.sides.entries()) {
			const one = (a: Action) => oneKeyFor(a, on?.[i]);
			const keys = [
				one("Tear"),
				one("Clap"),
				one("Slow"),
				`${one("Block")}+${one("Grab")}`,
				`${one("Grab")} › ${one("Jump")}`,
			];
			for (const [k, p] of s.power.entries()) p.key.innerHTML = keys[k] ?? "";
		}
	}

	/**
	 * With two people playing, whose is whose: a tag over the head of each as a round starts, and over anybody that
	 * something in the street is hiding (see `GameView.lost`). Never while there's something to be pressed up there.
	 */
	private tagThem(sim: Sim): void {
		const { app } = this;
		const m = app.match;
		const opening = m !== null && (m.phase === "intro" || (m.phase === "fight" && m.clock < TAGGED));
		for (const [i, tag] of this.tags.entries()) {
			const f = sim.fighters[i as 0 | 1];
			const wanted = app.forTwo && !f.koed && this.clearFor <= 0 && (opening || app.view.lost[i as 0 | 1]);
			const head = { ...f.pos, y: f.pos.y + fighterHeight(f.def) + 0.3 };
			const at = wanted && !this.prompts[i as 0 | 1].overhead ? app.view.inPicture(head) : null;
			tag.classList.toggle("show", at !== null);
			if (!at) continue;
			tag.style.left = `${at.x * 100}%`;
			tag.style.top = `${at.y * 100}%`;
		}
	}

	/** Point to the opponent when they're out of the picture, from the edge of it that they're past (or this side of a thumb). */
	private pointOut(wanted: boolean): void {
		const { shown, x, y } = this.app.view.pointer;
		const on = wanted && shown;
		if (this.pointer.hidden === on) this.pointer.hidden = !on;
		if (!on) return;
		const w = this.root.clientWidth / 2;
		const h = this.root.clientHeight / 2;
		const z = pageSize();
		const u = Math.max(0.72, Math.min((h * z) / 360, (w * z) / 640, 3));
		// (In from the edge; clear of the clock along the top, and of the keys along the bottom; and by the side of the
		// bars, or in between what's under them.)
		const aside = Math.abs(x) * h > Math.abs(y) * w;
		const k = aside ? w / Math.abs(x) : h / Math.max(1e-6, Math.abs(y));
		const most = w - (aside || y > 0 ? EDGE.side : EDGE.bars) * u;
		const py = Math.max(EDGE.top * u - h, Math.min(h - EDGE.foot * u, y * k));
		const page = inHand() === "touch" ? this.app.human.touch.layout : null;
		const [from, to] = page ? roomAt(page, (h + py) * z, EDGE.side * u * z) : [0, 2 * w * z];
		const px = Math.max(-most, from / z - w + EDGE.side * u, Math.min(most, to / z - w - EDGE.side * u, x * k));
		const turn = Math.atan2(y, x);
		this.pointer.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) rotate(${turn.toFixed(3)}rad)`;
	}

	/** Draw a bar this full, if it isn't already. */
	private fill(s: Side, bar: keyof Side["drawn"], el: HTMLElement, share: number): void {
		const at = Math.round(share * 1000) / 10;
		if (s.drawn[bar] === at) return;
		s.drawn[bar] = at;
		el.style.width = `${at}%`;
	}

	/** What each of the two is called, over their name: the player, the AI at its level, or the dummy at what it's doing. */
	private get calledWhat(): readonly [string, string] {
		const { mode, settings, watching, foe, forTwo } = this.app;
		// (To somebody watching a fight again, whoever fought it is one of its players.)
		if (forTwo || watching?.tape.kind === "versus") return PLAYERS;
		if (watching) return ["Player", atLevel(watching.tape.level)];
		if (mode === "cinematic") return ["AI", "AI"];
		const { opponent, difficulty } = settings;
		const dummy = opponent !== "ai" && (mode === "training" || mode === "trial" || mode === "lesson");
		return [
			settings.watch || this.app.backdrop ? atLevel(difficulty) : "You",
			dummy ? `Dummy · ${opponent}` : atLevel(foe?.rating ?? difficulty),
		];
	}

	/** Called every frame. */
	update(sim: Sim, dt: number): void {
		const set = this.app.settings;
		const mode = this.app.mode;
		const match = this.app.match;
		const { forTwo } = this.app;
		if (this.sided !== this.bySide) this.colour(sim);
		this.root.classList.toggle("two", forTwo);
		// Behind the title screen there's no HUD: just the fight.
		this.root.classList.toggle("attract", this.app.backdrop);
		// (A movie has bars, titles and captions of its own: see MovieFrame.)
		this.root.classList.toggle("movie", mode === "movie");
		const who = this.calledWhat;
		const left = this.app.timeLeft;
		const time = left === null ? "" : String(left);
		if (this.timer.textContent !== time) this.timer.textContent = time;
		this.timer.classList.toggle("low", left !== null && left <= 10);
		if (this.clearFor > 0 && !set.paused) {
			this.clearFor -= this.app.frameDt;
			if (this.clearFor <= 0) this.root.classList.remove("hush");
		}
		this.callBanner(sim);
		// (Or out of time: nothing's to be pressed any more, and how it ended is written where the prompt would be.)
		const over = sim.fighters.some((f) => f.koed) || match?.phase === "roundOver";
		this.pointOut(who[0] === "You" && !over);
		if (this.plain) this.callRows(dt);
		this.turnSaid(sim);
		// (With two playing, each side is told in the keys of what's in their hands.)
		const { pair } = this.app;
		const on = pair && ([pair.device(0), pair.device(1)] as const);
		this.labelKeys(on);
		// (What pulses holds still for those who'd have nothing flash.)
		this.root.classList.toggle("steady", !set.flashes);
		for (const [i, s] of this.sides.entries()) {
			const label = who[i] as string;
			if (s.who.textContent !== label) s.who.textContent = label;
			const pips = match
				? "●".repeat(match.wins[i] ?? 0) + "○".repeat(Math.max(0, match.roundsToWin - (match.wins[i] ?? 0)))
				: "";
			if (s.pips.textContent !== pips) s.pips.textContent = pips;
			const f = sim.fighters[i];
			if (!f) continue;
			const hp = f.hp / f.def.maxHp;
			this.fill(s, "hp", s.fill, hp);
			/** Is there a person playing this side? */
			const played = forTwo || label === "You";
			// The player, with little left: their bar pulses. (Their heart is heard then too: see `Cues`.)
			s.root.classList.toggle("low", played && !over && hp < CUES.low);
			// The red "ghost" lingers, then drains down to the real value.
			if (hp < s.ghostHp) {
				if (s.ghostHold <= 0) s.ghostHold = 0.5;
				s.ghostHold -= dt;
				if (s.ghostHold <= 0) s.ghostHp = Math.max(hp, s.ghostHp - dt * 0.6);
			} else {
				s.ghostHp = hp;
				s.ghostHold = 0;
			}
			this.fill(s, "ghost", s.ghost, s.ghostHp);
			// The super meter: each whole part of it is lit, and all of it when it's full (in training it always is).
			const parts = superParts(f, sim.rules.freeSuper === true);
			this.fill(s, "meter", s.meterFill, sim.rules.freeSuper ? 1 : f.super);
			this.fill(s, "parts", s.meterParts, parts / SUPER.parts);
			s.meter.classList.toggle("full", parts >= SUPER.parts);
			// Their guard, while there's less than all of it; and empty for a moment as it's broken.
			const gone = guardGone(f);
			const broke = s.guardBroke > 0;
			if (broke) s.guardBroke -= dt;
			if (gone > 0 || broke) this.fill(s, "guard", s.guardFill, broke ? 0 : 1 - gone);
			s.guard.classList.toggle("shown", gone > 0 || broke);
			s.guard.classList.toggle("low", gone >= GUARD.low);
			s.guard.classList.toggle("broke", broke);
			this.powers(s, sim, i, played);
			this.prompts[i as 0 | 1].update(sim, played && !over, dt, on?.[i]);
			if (s.staleTimer > 0) s.staleTimer -= dt;
			if (s.refuseTimer > 0) s.refuseTimer -= dt;
			if (s.comboTimer > 0) {
				s.comboTimer -= dt;
				if (s.comboTimer <= 0) s.combo.textContent = "";
			}
		}
		this.tagThem(sim);
		if (this.calloutTimer > 0) {
			this.calloutTimer -= dt;
			if (this.calloutTimer <= 0) this.callout.classList.remove("show");
		}
	}
}

/** Seconds a broken guard is still shown, empty. */
const GUARD_BROKE = 0.7;

interface PowerIcon {
	el: HTMLElement;
	/** The seconds left, written over it. */
	count: HTMLElement;
	/** Its key (shown on the side somebody plays), as the keys are set. */
	key: HTMLElement;
	/** What it last showed (so the page is only touched when that changes). */
	left: number;
	fill: number;
	seconds: string;
	state: string;
	/** Resting, but there to be had again for a part of the meter. */
	pays: boolean;
}

function powersHtml(): string {
	const icon = (p: (typeof POWERS)[number]) =>
		`<div class="hud-power ${p.id} ready"><i class="hud-power-fill"></i><svg viewBox="0 0 24 24" aria-hidden="true">${p.icon}</svg><i class="hud-power-rest"></i><b class="hud-power-n"></b><kbd></kbd><span class="hud-power-name">${p.name}</span></div>`;
	return `<div class="hud-powers">${POWERS.map(icon).join("")}</div>`;
}

/**
 * The banner: the round being announced, "Fight!", how the round ended, who won. How it ended is said low in the
 * picture, under the two of them (`low`). Outside a match, only a knockout.
 */
function bannerFor(app: App, sim: Sim): { text: string; sub?: string; calm?: boolean; low?: boolean } | null {
	const m = app.match;
	if (!m) return sim.fighters.some((f) => f.koed) ? { text: "K.O.", low: true } : null;
	if (m.phase === "intro") {
		if (m.call === "fight") return { text: "FIGHT!" };
		// (Survival: the wave, and who it is.)
		const wave = app.kind === "survival" ? app.survival?.wave : undefined;
		if (wave) return { text: `WAVE ${wave.n}`, sub: wave.opponent.name, calm: true };
		const deciding = m.roundsToWin > 1 && m.wins[0] === m.roundsToWin - 1 && m.wins[1] === m.roundsToWin - 1;
		return { text: deciding ? "FINAL ROUND" : `ROUND ${m.round}`, calm: true };
	}
	if (m.phase === "fight") return m.clock < 0.6 ? { text: "FIGHT!" } : null;
	const last = m.last;
	if (!last) return null;
	// (A knockout's comes up late: see `KO_CLEAR`.)
	if (m.phase === "roundOver" && m.clock < (last.how === "ko" ? 2.1 : 1.7)) {
		if (last.how === "ko") return { text: "K.O.", sub: last.perfect ? "PERFECT" : undefined, low: true };
		return { text: last.how === "time" ? "TIME UP" : "DRAW", low: true };
	}
	// (Two people playing are called what they are: they may both be the same hero.)
	const called = (who: 0 | 1) => (app.forTwo ? PLAYERS[who] : sim.fighters[who].def.name).toUpperCase();
	if (m.decided && m.phase === "roundOver") {
		const lead = m.wins[0] === m.wins[1] ? null : m.wins[0] > m.wins[1] ? 0 : 1;
		return lead === null
			? { text: "DRAW", calm: true, low: true }
			: { text: `${called(lead)} WINS`, calm: true, low: true };
	}
	if (m.phase === "roundOver" && last.winner !== null)
		return { text: called(last.winner), sub: "takes the round", calm: true, low: true };
	return null;
}

/** What each hero's own way of finishing a grab is, as the move list tells whoever plays them (see OWN_FINISH). */
const OWN_SAID: Record<OwnFinish, string> = {
	knees: "three knees to the body and a shove away, staggering, at kick range",
	vice: "both arms round them, up off their feet, and squeezed, twice. You're the first of the two to be free, and half their guard has gone: go on at it",
	farewell:
		"a foot in the middle of them and the leg straightened. They go staggering back to where you can reach them and they can't reach you",
};

/** What each hero's own power does, the same way (see OWN_POWER). */
const POWER_SAID: Record<OwnPower, string> = {
	clap: "arms wide, then the hands together, and a shockwave goes out the way you face, spreading as it goes. Hold it to charge it, up to a little under a second: a tap reaches 6 m and shoves, a full one reaches 15 m. It hurls your opponent up and away, where a dash in can meet them (a guard holds, unless it was all but fully charged; a dodge, a jump over it or a standing wall between you saves them), throws crates, bins and benches as if you'd thrown them, shoves cars, sweeps rubble off the street and blows in the walls of buildings. Anyone in the street in its way is hurt, and close to you it kills them. You stand still to gather it, and any hit stops it",
	fault:
		"both fists up, then into the ground, and a line of the street breaks open and runs straight ahead. Hold it to charge it, up to a little under a second: a tap runs 6 m, a full one 14 m. Whoever's standing on it goes straight up in the air, where a dash in can meet them (jumped, it goes under them; a dodge or a step to the side is out of its way; a guard holds, much the worse for it, unless it was all but fully charged). It throws crates, bins and benches up and heaves cars over it. Anyone in the street who's standing on it is hurt, and right in front of a strong one they're killed. It ends at the first wall, and breaks a hole in the foot of that. Upstairs, a strong one breaks the floor it runs along. You stand still to gather it, and any hit stops it",
	lash: "your scarf goes out straight ahead at the height of their chest, and back again. Hold it to charge it, up to a little under a second: a tap reaches 5 m, a full one 8 m. Whoever it finds, on the ground or in the air, you haul in to arm's length, where they stand reeling, long enough for a string. It hardly hurts by itself. A guard is only tugged half the way to you (and holds); it goes over anyone ducking; a dodge is out of its way; anything solid between you stops it; and turned aside in time, it's torn out of your hand and you're wide open. It hurts anyone in the street in its way. You stand still to gather it, and any hit stops it",
};

/** And off the ground, for one that can be done there (see `CLAP.air`). */
const POWER_ALOFT: Partial<Record<OwnPower, string>> = {
	clap: "once a jump, the same thing down at them, wherever they are under you. You hang there as you gather it, for half a second at most. It throws them straight up while you come down, so go in on a dash and you're there before they land",
};

/** And what to do about each, coming at you: they're all to be got out of the way of (see `withKeys` for what's in braces). */
const POWER_ANSWERED: Record<OwnPower, string> = {
	clap: "A <b>thunderclap</b>, along the ground or down at you out of a jump: hold {Block}, unless it was all but fully charged, or {Dodge} just as it gets to you",
	fault:
		"A <b>fault line</b>: {Jump} just before it gets to you, and it goes under. A dodge or a step to the side is out of its way too, and a guard holds, much the worse for it",
	lash: "An <b>undertow</b>: duck ({Dodge} with the stick let go) as she lets go of it, and it goes over your head. A dodge is out of its way, a guard is only pulled half the way to her, and {Block} just as it gets to you tears it out of her hand",
};

/** Whose own a set of moves is, as the move list says it ("basalt": "Basalt"). */
const ownerOf = (set: Moveset) => set.charAt(0).toUpperCase() + set.slice(1);

/**
 * The move list, generated from the move data so it never goes stale: the
 * strings this hero has (their own marked), grouped by where they start
 * (standing, in the air, running, gliding, up a wall, over a fallen
 * opponent, beside one, on top of one), each group under a line saying how to get there.
 */
export function moveListHtml(def: Readonly<FighterDef>, shows = false): string {
	const set = def.moveset;
	const own = OWN_FINISH[set];
	// (The power on the Clap button, in the middle of a sentence: "your thunderclap".)
	const power = OWN_POWER[set];
	const theirs = POWER_NAMES[power].name.toLowerCase();
	const alone = Object.values(OWN_POWER).filter((p) => p === power).length === 1;
	const aloft = POWER_ALOFT[power];
	const paths = comboPaths(set);
	// Only full strings: a path that another path extends is shown as part of that one.
	const full = paths.filter((p) => !paths.some((q) => q !== p && q.inputs.startsWith(`${p.inputs} `)));
	// (What can be shown is a button, with its keys on it: see src/content/shows.ts.)
	let first = true;
	const row = (inputs: string, moves: string, show?: string) => {
		const keys =
			shows && show
				? `<button class="show" aria-pressed="false" data-do="showMove" data-arg="${show}"${first ? " data-first" : ""}><span class="unseen">Show me </span>${inputs}</button>`
				: inputs;
		first &&= !(shows && show);
		return `<tr><td class="keys">${keys}</td><td>${moves}</td></tr>`;
	};
	const name = (id: keyof typeof MOVES) => {
		const m = MOVES[id];
		return m.technique ? `<b>${m.technique}</b>` : m.name;
	};
	// (Every key as it's set now: see `KEYS`. A touch screen's button for this hero's own power is drawn as they have it.)
	const drawn = inHand() === "touch" ? thumbPicture("Clap", power) : null;
	const [P, K, G, L, J, D, T, C, MV] = [
		keyFor("Punch"),
		keyFor("Kick"),
		keyFor("Grab"),
		keyFor("Block"),
		keyFor("Jump"),
		keyFor("Dodge"),
		keyFor("Tear"),
		drawn ?? keyFor("Clap"),
		moveKeys(),
	];
	const line = (p: ComboPath, inputs = p.inputs) =>
		row(
			keysOf(inputs),
			p.moves.map(name).join(" › ") + (p.only ? ` <small>· ${ownerOf(p.only)}'s own</small>` : ""),
			p.inputs,
		);
	// Each context's strings, with the context's own word taken off the front (the heading says it).
	const of = (context: StringContext) =>
		full
			.filter((p) => p.context === context)
			.map((p) => line(p, p.inputs.replace(/^(air|run|glide|wall|downed|floor|mount) /, "")))
			.join("");
	const group = (context: StringContext, heading: string) => {
		const lines = of(context);
		return lines ? `<p>${heading}</p><table>${lines}</table>` : "";
	};
	const launchers = Object.values(MOVES)
		.filter((m) => m.jumpCancel && hasMove(set, m.id))
		.map((m) => m.technique ?? m.name)
		.join(", ");
	// What opens the combos that pay most, standing (see `comboPays`).
	const risks = paths
		.filter(
			(p) =>
				p.context === "ground" && p.moves.length === 1 && comboPays(p.moves[0] as MoveId) === DAMAGE.comboBonus.risky,
		)
		.map((p) => `${MOVES[p.moves[0] as MoveId].name}, ${keysOf(p.inputs)}`);
	return `<h2>Move list · ${def.name}</h2>
		<p><b>${def.way.title}.</b> ${withKeys(def.way.say)}</p>
		<p>${P} punch · ${K} kick · → toward / ← away from the opponent · <b>bold</b> = kung fu technique.
		Press the next button as the previous strike lands. After a launcher (${launchers}) press ${J} to chase them into the air.</p>
		<p>Combos pay: when two or more hits in a row end, the combo deals part of its damage again as a bonus, by what opened it: a quarter for a jab (${P}),
		half for most, and three quarters for a risk (${[...risks, "a blow you've charged"].join("; ")}). One combo can take at most 40% of their health.
		The same strike over and over doesn't: each time it's among the last ${DAMAGE.stale.memory} you landed it does ${Math.round(DAMAGE.stale.each * 100)}% less, and the number it leaves is grey.</p>
		${shows ? "<p><b>Press any of these, and it's shown.</b></p>" : ""}<table>${of("ground")}</table>
		${group("air", `In the air (${J}, then; ←${P} is ${P} with the stick away from them)`)}
		${group("run", `Running: hold ${D} with a direction, then`)}
		${group("glide", `Gliding (hold ${J} while falling), then`)}
		${group("wall", "Running up a wall, then")}
		${group("downed", "In the air over them while they're down, then")}
		${group("floor", "Beside them while they're down, then")}
		${group("mount", "On top of them after a pounce, then")}
		<h2>Grabs</h2>
		<p>${G} grabs. A grab beats a block, and a slower strike close up; a ${P} beats a grab. While holding them, push ${MV} toward where you
		want a throw to land. Caught? Tap ${G} straight away to break free, before the first blow lands. Anyone sent flying into a wall that holds
		(the walls round the block always do) comes back off it to you, once a combo, if you're near enough to go on hitting them. If you aren't, they
		get up dazed.</p>
		<table>${row(`${G} ${P}`, "Grab › <b>Throw</b> (hip throw: over your back, they land behind you). With a car, a post or a window that way, they're thrown into it", "throw")}${row(`${G} ${K}`, "Grab › <b>Takedown</b> (slam them down in front of you, more damage)", "takedown")}${row(`${G} ${G}`, "Grab › <b>Hurl</b>: the throw let go far harder. Little damage in the open, but they go through walls, and every wall hurts: aim it at a building", "hurl")}${row(`${G} ${T}`, `Grab › <b>${FINISHES.headbutt.name}</b>: a headbutt in the clinch. They're let go on their feet, dazed (a second one soon after only staggers them)`, "headbutt")}${row(`${G} ${drawn ?? oneKeyFor("Clap")}`, `Grab › <b>${FINISHES[own].name}</b>: ${OWN_SAID[own]}`, "ownFinish")}${row(`${G} ${D}`, `Grab › <b>Wall Drive</b>: push ${MV} to aim, and run them into whatever is there: a building wall (through it), a car, the wall round the block. Nothing there, a tackle, and you land on top of them`, "drive")}${row(hurlKeys().join(" "), "Grab › <b>Super hurl</b>, for the whole of your SUPER bar. You swing them round and let go at the far wall: they go through every building, car and crate on the way, each one hurting, hit the wall hardest of all, and get up dazed", "superHurl")}${row(`air ${G}`, `<b>Plummet</b>: ${G} in the air, beside someone off the ground (jumping, striking in the air, or flying from a launcher): catch them and drive them down onto their back, harder the faster they hit. Caught a couple of metres or more over an upper floor, they go through it`, "plummet")}${row(`→ ${G}`, "<b>Pounce</b> from 2–6 m away: leap at them and tackle them flat. Goes through a block; a strike or dodge stops it, and a miss leaves you sprawled", "pounce")}${row(`${G} at their feet`, "<b>Leg smash</b> on a fallen opponent: smash them down behind you, then in front, then throw them away (once per knockdown)", "legSmash")}</table>
		<h2>Whatever's lying about</h2>
		<p>The street's full of things to hit them with. While you're carrying one, any blow that lands on you knocks it out of your hands.</p>
		<table>${row(`${G} by a crate`, `<b>Pick it up</b>: crates, bins, benches, barriers, fuel drums, a lamp post that's been snapped off, and cars (Basalt can lift a van too). ${G} again sets it down`)}${row(`carrying it, ${P}`, `<b>Swing it</b>, stepping in to reach them. A crate or a bin is broken over them and leaves them reeling (<b>${SWINGS.over.name}</b>); a bench or a post is swept round, and they can duck it (<b>${SWINGS.round.name}</b>); a barrier, a car or a van is brought down on them and left where it lands (<b>${SWINGS.down.name}</b>). A guard holds all of them, and a parry knocks it out of your hands`)}${row(`carrying it, ${K}`, "<b>Throw it</b>. They can block it or dodge it, and whatever else is in its way takes it: a car sets off a petrol pump. A fuel drum blows up on the first thing it meets", "throwIt")}${row(`${K} by a crate`, `<b>${PUNT.name}</b>: with them out of reach and something light at your feet (a crate, a bin, a bench, a fuel drum), kick it at them. Quicker than picking it up, and it does a little less`)}${row(`${G} by a bystander`, `<b>Pick them up</b>, then ${P} or ${K} to throw them: it leaves your opponent dazed where they stand`)}${row(`${G} by a motorbike`, `Pick it up like the rest, but ${K} slings it along the ground (<b>${SLING.name}</b>): it has their legs, ducking or not. They can jump it`)}${row(`${G} by a manhole cover`, `<b>Pull it up</b>, onto your arm. Hold ${L} and nothing comes through it, though a grab goes round it, a blow charged all the way knocks it off your arm, and it takes only so much. ${P} or ${K} throws it flat, at their head (<b>${SHIELD.name}</b>)`)}${row("A green cabinet", "Full of live cable. Broken open (kicked, or with somebody sent into it) it goes off a moment later through everyone standing by it, you too: hurt, and dazed. Off the ground, nobody feels it")}</table>
		<h2>The SUPER bar</h2>
		<p>It fills as you deal damage and, a little faster, as you take it, and it's in three parts to spend as you like (in training it's always full).</p>
		<table>${row(`${breakKeys().join("+")}, being hit`, "One part: <b>Break out</b> of a combo. It throws the two of you apart, on the ground or in the air, and their combo pays no bonus. Not out of a hold, a throw or a daze, and it rests 4 s before the next")}${row(`${T} / ${C}, too soon`, `One part: a tear or your ${theirs} <b>again at once</b>, while it's still resting: press for it all the same. A gold edge along its icon says you can`)}${row(keyFor("Slow"), `One part: <b>Bullet time</b>. The whole fight slows for a moment, so you can see what's coming and answer it. Only you have it, never the AI, and only in fights up to level ${levelNumber(LAST_BULLET)}: ${bulletBudget()} of it for each part, less at every level`)}${row(hurlKeys().join(" "), "All three: the <b>super hurl</b>")}</table>
		<h2>Getting out of trouble</h2>
		<p>Nothing here needs any of the bar, or a rest. It's all timing.</p>
		<table>${row(`${L}, just in time`, "<b>Parry</b>: press as a strike is about to land, and hold it there, and it's turned aside. Behind a guard, one try for each blow. They're left open for a moment, longer the heavier the blow: strike into it at once, because late in it they can guard again", "parry")}${row(`${L}, being hit`, "<b>Turn a string</b>: time it to meet the next blow and that one is parried instead. One try a combo")}${row(`${D}, behind a guard`, "<b>Get out from behind it</b>, pushing away. A guard wears: about two whole strings are through it, and overheads wear it twice as fast. What's left of yours shows by the SUPER bar once something has hit it, orange when it's nearly gone. Two seconds with nothing on it and it's whole")}${row(`${D}, no direction`, `<b>Duck</b>: under punches and high kicks. ${P} or ${K} comes straight up out of it. A kick to the body, a sweep, a knee, an overhead or a grab catches you down there`, "duck")}${row(`${D}, knocked flying`, `<b>Flip out of it</b> (${J} does too): press at any point and you turn over and come out upright in the air, with your air moves to spend. Too low for that, and you <b>roll</b> as you land: push away to go further, toward them to stay close. Put up there by a strong stomp, a tear, a thunderclap or a fault line, you can't turn over till something hits you again`)}${row("any button, down", "<b>Spring up</b> off your back. A throw, or a blow that drives you into the ground, always puts you down first")}${row("their own power", `${Object.values(POWER_ANSWERED).map(withKeys).join(". ")}. Whichever it is, hit them while they gather it and it never comes`)}${row(`${P} / ${K}, together`, "<b>Clash</b>: two strikes about as heavy, thrown at once, meet and stop each other (as they will if you both dash in). Keep going: the next of your string follows straight on", "clash")}</table>
		<h2>Power moves</h2>
		<p>The tear, your ${theirs}, the break-out and the super hurl each rest before the next: the icons under your health bar show how long is left.</p>
		<p>You can walk while holding a charged strike. Charged strikes can still be parried, grabbed, or hit out of the wind-up. A stomp that misses leaves you open as you get up. What a tear, a strong stomp or your ${theirs} lands on is open to a string.</p>
		<table>${row(`hold ${P} / ${K}`, "<b>Charge</b> any starter: up to double damage. Full power breaks a guard and knocks them down", "charge")}${row(T, "<b>Tear through</b>: a dash that goes straight through whatever is in the way, along the way you push (or the way you face). On the ground or in the air. A hole in a wall the size of you: the way out of a building, or into one. A car or a van is cut in two. Crates, bins and benches are sent flying, and so are the pieces of wall: any of it that hits your opponent hurts them. It stops at your opponent and leaves them reeling on their feet, open to a string (a guard holds it; caught in the air, they're thrown up). It rests 2½ s before the next", "tear")}${row(`${C} (hold to charge)`, `<b>${POWER_NAMES[power].name}</b>${alone ? ` <small>· ${ownerOf(set)}'s own</small>` : ""}: ${POWER_SAID[power]}. It rests 6 s before the next`, "power")}${aloft ? row(`air ${C}`, `<b>${POWER_NAMES[power].name} from the air</b>: ${aloft}`) : ""}${row(`tap ${D} at them`, `<b>Dash in</b>: from out of a dodge's reach, let go of ${D} at once and you burst straight in at them, three times as fast as you run. ${P}, ${K} or ${G} pressed on the way comes out as you get there. ${oneKeyFor("Block")}, ${J} or another ${D} gets you out of it. Run onto a strike on the way and it hits harder; with a wall or a car between you it's only a dodge. It goes up after them, too, when it's your tear, stomp or ${theirs} that put them in the air`, "dash")}${row(`hold ${D} + move`, `<b>Sprint</b>: ${D} dodges at once; keep it held with a direction pushed and you come out of the dodge at a sprint, more than half as fast again. The strike you land off the run (or the pounce, or a flying kick if you jump) hits harder the longer you ran: up to double damage after 2 s, and from 1½ s it knocks them off their feet`, "sprint")}${row(`hold ${J}`, "<b>Charged jump</b>: crouch, let go to leap. Height grows with the hold: 2 m at ½ s, 4 m at 1 s, 8 m at 2 s")}${def.airJump ? row(`air ${J}`, "<b>Jump again</b>, up and the way you push. Once a jump, and it gives you an air move back") : ""}${row(`air: hold ${J}`, `<b>Glide</b>: once you're falling, hold ${J} to sink slowly and be carried the way you push${def.airJump ? " (with your second jump still to come, the press is that first: hold it on)" : ""}`, "glide")}${row("air: push at a wall", `<b>Wall-run</b>: jump at a building and keep pushing into its wall to run up it and over onto the roof. ${J} kicks off`, "wallRun")}${row(`air ${J}`, `<b>Springboard</b>: ${J} after an air strike lands: hop off them for one more (once a jump)`, "springboard")}${row(`air ${D}`, "<b>Stomp</b>: hold to hang and gather, let go to plunge. Power: 65% from the height you started at (most from 8 m), 35% from the hold (most at 1 s). From a quarter of it up, whoever it catches goes straight up in the air: meet them as they come down", "stomp")}</table>`;
}
