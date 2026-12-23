import type { App } from "../app";
import { CUES } from "../audio/cues";
import type { Difficulty } from "../content/ai";
import { DAMAGE } from "../content/damage";
import { type FighterDef, fighterHeight, type Moveset } from "../content/fighters";
import { BURST, GUARD } from "../content/flow";
import { FINISHES, OWN_FINISH, type OwnFinish, SUPER, SUPER_HURL } from "../content/grabs";
import { levelNumber } from "../content/levels";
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
import { CLAP, TEAR } from "../content/power";
import { PUNT } from "../content/props";
import { SWINGS, swingOf } from "../content/swings";
import { turnLine } from "../content/turns";
import { keyFor, keysOf, keysVersion, moveKeys, oneKeyFor, withKeys } from "../input/keyboard";
import type { ScreenBox } from "../render/damageNumbers";
import { KO_CLEAR } from "../render/impact";
import { look, muted } from "../render/look";
import { canBurst } from "../sim/burst";
import type { SimEvent } from "../sim/events";
import { type FighterState, superParts } from "../sim/fighter";
import { canBreak } from "../sim/grab";
import { guardGone } from "../sim/guard";
import type { Sim } from "../sim/sim";
import { CALLS, type Call, Callouts, callsOf, staleCall } from "./callouts";
import { pageSize } from "./size";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
/** Who one of the AI is, under their name. */
const atLevel = (level: Difficulty) => `AI · level ${levelNumber(level)}`;

/** Seconds before the player's told again that they're landing the same thing over and over. */
const STALE_AGAIN = 5;
/** Seconds before another press that comes to nothing is answered. */
const REFUSE_AGAIN = 0.5;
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
	/** The moves that rest between uses, an icon each (in the order of `POWERS`). */
	powers: HTMLElement;
	power: PowerIcon[];
	/** The places for what's called out on this side, and which of them each last showed (the plain look's). */
	calls: { el: HTMLElement; id: number }[];
	/** How full each bar was last drawn (percent), so the page is only touched when that changes. */
	drawn: { hp: number; ghost: number; meter: number; parts: number; guard: number };
	ghostHp: number;
	ghostHold: number;
	comboTimer: number;
}

/** Health bars, combo counter and call-outs, in plain HTML over the game. */
export class Hud {
	private readonly sides: [Side, Side];
	/** What's called out, on the side of whoever did it (the plain look; the comic one shouts it all in the middle). */
	private readonly calls = new Callouts();
	private readonly callout: HTMLElement;
	private readonly banner: HTMLElement;
	private readonly timer: HTMLElement;
	private readonly root: HTMLElement;
	private calloutTimer = 0;
	private staleTimer = 0;
	private refuseTimer = 0;
	/** The gritty look's HUD: quieter words, no exclamation marks, off-white with a muted accent. */
	private readonly plain = look().hud === "plain";
	/** The two of them are marked in their sides' colours, not their own (see `colour`). */
	private sided = false;
	/** What the banner last said (so it pops once per message). */
	private bannerKey = "";
	/** Real seconds more that a knockout has the picture to itself (see `KO_CLEAR`): till then nothing is said. */
	private clearFor = 0;
	/** What to press for the super hurl, when it's there to use; and for how long more it's said, once it fills. */
	private readonly prompt: HTMLElement;
	private promptText = "";
	/** What gets the player out of a grab (or a combo), over their head while it would work. */
	private readonly breaker: HTMLElement;
	private breakText = "";
	/** Over what Grab would pick up from where the player stands, the key for it (see `liftPrompt`). */
	private readonly lifter: HTMLElement;
	private liftText = "";
	/** Has the player done this before now? (Till they have, they're told how: see `breakPrompt`, `liftPrompt`.) And now they have. */
	knows: (what: Taught) => boolean = () => false;
	onLearned: (what: Taught) => void = () => {};
	private superFor = 0;
	private wasReady = false;
	/** The keys the power icons were last labelled with. */
	private keysAt = -1;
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
			`<div class="hud-side ${cls}"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div><div class="hud-row"><div class="hud-super"><div class="hud-super-fill"></div><div class="hud-super-parts"></div><span class="hud-super-label">SUPER</span></div><div class="hud-guard"><span class="hud-guard-label">GUARD</span><div class="hud-guard-bar"><div class="hud-guard-fill"></div></div></div></div><span class="hud-who"></span><span class="hud-pips"></span>${powersHtml()}${this.plain ? combo(cls) + calls : ""}</div>`;
		el.innerHTML = `
			<div class="hud-bars">
				${sideHtml("p1")}
				<div class="hud-timer"></div>
				${sideHtml("p2")}
			</div>
			<div class="hud-turn" hidden><b></b><small></small></div>
			${this.plain ? "" : `${combo("p1")}${combo("p2")}<div class="hud-callout"></div>`}
			<div class="hud-banner"></div>
			<div class="hud-prompt" hidden></div>
			<div class="hud-break" hidden></div>
			<div class="hud-lift" hidden></div>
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
				calls: [...root.querySelectorAll<HTMLElement>(".hud-call")].map((row) => ({ el: row, id: 0 })),
				drawn: { hp: -1, ghost: -1, meter: -1, parts: -1, guard: -1 },
				ghostHp: 1,
				ghostHold: 0,
				comboTimer: 0,
			};
		};
		this.sides = [side("p1"), side("p2")];
		this.callout = (el.querySelector(".hud-callout") ?? document.createElement("div")) as HTMLElement;
		this.banner = el.querySelector(".hud-banner") as HTMLElement;
		this.timer = el.querySelector(".hud-timer") as HTMLElement;
		this.prompt = el.querySelector(".hud-prompt") as HTMLElement;
		this.breaker = el.querySelector(".hud-break") as HTMLElement;
		this.lifter = el.querySelector(".hud-lift") as HTMLElement;
		this.pointer = el.querySelector(".hud-foe") as HTMLElement;
		this.turn = el.querySelector(".hud-turn") as HTMLElement;
		this.root = el;
		this.reset(app.sim);
		app.restartListeners.push((sim) => this.reset(sim));
		app.eventListeners.push((events, a) => this.handle(events, a.sim));
	}

	private reset(sim: Sim): void {
		for (const [i, s] of this.sides.entries()) {
			const def = sim.fighters[i]?.def;
			if (!def) continue;
			s.name.textContent = def.name;
			if (!this.plain) s.fill.style.background = hex(def.look.primary);
			s.ghostHp = 1;
			s.guardBroke = 0;
			s.combo.textContent = "";
		}
		this.colour(sim);
		this.calls.clear();
		this.staleTimer = 0;
		this.refuseTimer = 0;
		this.superFor = 0;
		this.wasReady = false;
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
	 * those (see `OUTLINES`).
	 */
	private colour(sim: Sim): void {
		this.sided = this.app.settings.outlines;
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

	private handle(events: readonly SimEvent[], sim: Sim): void {
		if (events.some((e) => e.type === "ko")) {
			// (The frame it's in is taken off it, too, once it's drawn.)
			this.clearFor = KO_CLEAR + this.app.frameDt;
			this.root.classList.add("hush");
			this.callout.classList.remove("show");
			this.calls.clear();
		}
		const mine = this.app.theirs;
		for (const e of events) {
			if (e.type === "refused") {
				// A press that came to nothing: why, and the icon it was for shakes its head. (Not at every press of many.)
				if (!mine || e.who !== 0 || this.refuseTimer > 0) continue;
				this.refuseTimer = REFUSE_AGAIN;
				const icon = this.sides[0].power[POWERS.findIndex((p) => p.id === e.what)];
				if (icon) this.pop(icon.el, "refused");
			}
			const learned = mine ? taught(e) : null;
			if (learned) this.onLearned(learned);
			for (const call of callsOf(e, sim, mine, !mine || !this.plain)) this.say(call);
			// The player, landing the same thing over and over: what it's costing them, now and then.
			const stale = mine && this.staleTimer <= 0 ? staleCall(e) : null;
			if (stale) {
				this.staleTimer = STALE_AGAIN;
				this.say(stale);
			}
			if (e.type === "hit" && e.combo >= 2) {
				const s = this.sides[e.attacker];
				s.combo.innerHTML = this.plain
					? `<b>${e.combo}</b> HITS · ${e.comboDamage}`
					: `<b>${e.combo}</b> HITS<small>${e.comboDamage} dmg</small>`;
				this.pop(s.combo);
				s.comboTimer = 1.4;
			} else if (e.type === "comboEnd") {
				// The combo's payoff: its hits' damage plus the bonus for being a combo.
				// (More of it, if what opened it was a risk: said, or nobody would know there's a reason to take one.)
				const s = this.sides[e.attacker];
				const what = e.bold && e.bonus > 0 ? "for the risk" : "bonus";
				s.combo.innerHTML = this.plain
					? `<b>${e.hits}</b> HITS · ${e.damage + e.bonus}<small>${e.damage} + ${e.bonus} ${what}</small>`
					: `<b>${e.hits}</b> HITS<small>${e.damage} + <em>${e.bonus} ${what}</em> = ${e.damage + e.bonus}</small>`;
				this.pop(s.combo);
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
		this.pop(this.callout);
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
				this.pop(row.el);
			}
		}
		if (changed) this.keepClear();
	}

	/** Have the damage numbers keep out from behind the call-outs that are up (see `DamageNumbers`). */
	private keepClear(): void {
		const all = this.root.getBoundingClientRect();
		// (What's measured as laid out isn't as big as it's drawn: see `pageSize`.)
		const z = pageSize();
		const boxes: ScreenBox[] = [];
		for (const [i, s] of this.sides.entries()) {
			for (const { el } of s.calls) {
				if (!el.classList.contains("show") || !el.parentElement) continue;
				// (Measured as laid out: one that has only just come up is still popping in.)
				const side = el.parentElement.getBoundingClientRect();
				const top = side.top + (el.offsetTop - el.parentElement.offsetTop) * z;
				boxes.push({
					left: (i === 0 ? side.left : side.right - el.offsetWidth * z) / all.width,
					right: (i === 0 ? side.left + el.offsetWidth * z : side.right) / all.width,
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
		this.pop(this.banner);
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
		const kind = f.action.kind;
		const free = sim.rules.freeSuper === true;
		const parts = superParts(f, free);
		const filled = (cost: number) => (free ? 1 : (f.super * SUPER.parts) / cost);
		const { costs } = SUPER;
		const all: readonly (readonly [rest: number, total: number, doing: boolean, fill: number, pays?: boolean])[] = [
			[f.tearRest, TEAR.rest, kind === "tear", 1, parts >= costs.tear],
			[f.clapRest, CLAP.rest, kind === "clap", 1, parts >= costs.clap],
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
				if (state === "ready" && (p.state === "resting" || p.state === "locked")) this.pop(p.el);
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

	/**
	 * The super hurl, said out loud: as the meter fills, for a few seconds, and while the player holds the
	 * other with it ready, which is the moment to press. (Easy to miss among the icons; in training, where it's
	 * always ready, only the second.) Also keeps the power icons' keys as the keys are set.
	 */
	private superPrompt(sim: Sim, playing: boolean, dt: number): void {
		if (this.keysAt !== keysVersion) {
			this.keysAt = keysVersion;
			const keys = [
				oneKeyFor("Tear"),
				oneKeyFor("Clap"),
				`${oneKeyFor("Block")}+${oneKeyFor("Grab")}`,
				`${oneKeyFor("Grab")} › ${oneKeyFor("Jump")}`,
			];
			for (const [k, p] of (this.sides[0].power ?? []).entries()) p.key.innerHTML = keys[k] ?? "";
		}
		const me = sim.fighters[0];
		const free = sim.rules.freeSuper === true;
		const ready = me !== undefined && (free || me.super >= 1) && sim.tick >= me.superRest;
		if (ready && !this.wasReady && !free) this.superFor = 4;
		this.wasReady = ready;
		this.superFor = Math.max(0, this.superFor - dt);
		const text = !playing
			? ""
			: me?.action.kind === "carry"
				? this.inHands(me)
				: !ready
					? ""
					: me?.action.kind === "hold"
						? `<kbd>${keyFor("Jump")}</kbd> super hurl`
						: this.superFor > 0
							? `Super hurl ready · <kbd>${keyFor("Grab")}</kbd> grab them, then <kbd>${keyFor("Jump")}</kbd>`
							: "";
		if (text === this.promptText) return;
		this.promptText = text;
		this.prompt.innerHTML = text;
		this.prompt.hidden = text === "";
		if (text) this.pop(this.prompt);
	}

	/**
	 * Caught, and there's still time to break out of it: the key for it, over the player's head. In a combo, with
	 * enough of the meter to break out of that, the same: but only till they've done it, or it would be there for a
	 * quarter of every fight.
	 */
	private breakPrompt(sim: Sim, playing: boolean): void {
		const [me, them] = sim.fighters;
		const text = !playing
			? ""
			: canBreak(me, them)
				? `<kbd>${keyFor("Grab")}</kbd> break free`
				: this.outOfCombo(sim, me)
					? `<kbd>${keyFor("Block")}</kbd>+<kbd>${keyFor("Grab")}</kbd> break out`
					: "";
		if (text) {
			const at = this.app.view.toScreen({ ...me.pos, y: me.pos.y + fighterHeight(me.def) + 0.35 });
			this.breaker.style.left = `${at.x * 100}%`;
			this.breaker.style.top = `${at.y * 100}%`;
		}
		if (text === this.breakText) return;
		this.breakText = text;
		this.breaker.hidden = text === "";
		if (!text) return;
		this.breaker.innerHTML = text;
		this.pop(this.breaker);
	}

	/** Is this the moment to tell the player about breaking out of a combo? (From its second blow: one is no combo.) */
	private outOfCombo(sim: Sim, me: Readonly<FighterState>): boolean {
		if (me.comboHits < 2 || this.knows("Burst")) return false;
		return canBurst(me, { tick: sim.tick, freeSuper: sim.rules.freeSuper === true });
	}

	/** With something overhead: what can be done with it, each till they've done it once. */
	private inHands(me: Readonly<FighterState>): string {
		const says: string[] = [];
		if (me.holdingKind && swingOf(me.holdingKind) && !this.knows("Swing"))
			says.push(`<kbd>${keyFor("Punch")}</kbd> swing it`);
		if (!this.knows("Throw")) says.push(`<kbd>${keyFor("Kick")}</kbd> throw it`);
		return says.join(" · ");
	}

	/**
	 * Over the nearest thing Grab would pick up from where the player stands, the key for it: in so many words till
	 * they've done it once, and then the key alone, for which thing it would be. In the lesson on it the nearest one is
	 * pointed out from a good way off.
	 */
	private liftPrompt(sim: Sim, playing: boolean): void {
		const [me] = sim.fighters;
		let i = playing ? sim.liftable(me) : -1;
		let text = "";
		if (i >= 0) text = `<kbd>${keyFor("Grab")}</kbd>${this.knows("Lift") ? "" : " pick up"}`;
		else if (playing && this.app.mode === "lesson" && this.app.lesson?.lesson?.check === "thing") {
			i = sim.liftable(me, LIFT_FROM);
			if (i >= 0) text = "Pick this up";
		}
		const at = i >= 0 ? sim.props?.position(i) : null;
		const on = at && this.app.view.inPicture({ ...at, y: (sim.props?.top(i) ?? at.y) + 0.2 });
		if (!on) text = "";
		else {
			// (Never over the player themself, standing on this side of it: over their head, then.)
			const head = this.app.view.toScreen({ ...me.pos, y: me.pos.y + fighterHeight(me.def) + 0.1 });
			const across = Math.abs(on.x - head.x) < LIFT_CLEAR;
			this.lifter.style.left = `${on.x * 100}%`;
			this.lifter.style.top = `${(across ? Math.min(on.y, head.y) : on.y) * 100}%`;
		}
		if (text === this.liftText) return;
		this.liftText = text;
		this.lifter.hidden = text === "";
		if (!text) return;
		this.lifter.innerHTML = text;
		this.pop(this.lifter);
	}

	/** Restart an element's pop-in animation (or another of its own). */
	private pop(el: HTMLElement, how = "pop"): void {
		el.classList.remove("pop", "refused");
		void el.offsetWidth;
		el.classList.add(how);
	}

	/** Point to the opponent when they're out of the picture, from the edge of it that they're past. */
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
		const px = Math.max(-most, Math.min(most, x * k));
		const py = Math.max(EDGE.top * u - h, Math.min(h - EDGE.foot * u, y * k));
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

	/** Called every frame. */
	update(sim: Sim, dt: number): void {
		const set = this.app.settings;
		const mode = this.app.mode;
		const match = this.app.match;
		if (this.sided !== set.outlines) this.colour(sim);
		// Behind the title screen there's no HUD: just the fight.
		this.root.classList.toggle("attract", mode === "attract");
		// (A movie has bars, titles and captions of its own: see MovieFrame.)
		this.root.classList.toggle("movie", mode === "movie");
		const who = [
			mode === "cinematic" ? "AI" : set.watch || mode === "attract" ? atLevel(set.difficulty) : "You",
			mode === "cinematic"
				? "AI"
				: set.opponent === "ai" || (mode !== "training" && mode !== "trial" && mode !== "lesson")
					? atLevel(this.app.foe?.rating ?? set.difficulty)
					: `Dummy · ${set.opponent}`,
		];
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
			// The player, with little left: their bar pulses. (Their heart is heard then too: see `Cues`.)
			s.root.classList.toggle("low", label === "You" && !over && hp < CUES.low);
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
			this.powers(s, sim, i, label === "You");
			if (i === 0) {
				this.superPrompt(sim, label === "You" && !over, dt);
				this.breakPrompt(sim, label === "You" && !over);
				this.liftPrompt(sim, label === "You" && !over);
			}
			if (s.comboTimer > 0) {
				s.comboTimer -= dt;
				if (s.comboTimer <= 0) s.combo.textContent = "";
			}
		}
		if (this.staleTimer > 0) this.staleTimer -= dt;
		if (this.refuseTimer > 0) this.refuseTimer -= dt;
		if (this.calloutTimer > 0) {
			this.calloutTimer -= dt;
			if (this.calloutTimer <= 0) this.callout.classList.remove("show");
		}
	}
}

/** Seconds a broken guard is still shown, empty. */
const GUARD_BROKE = 0.7;

/** How far off something to pick up is pointed out, in the lesson on it (metres). */
const LIFT_FROM = 14;
/** What's said over it goes over the player's head too, if they're no further to one side of it than this (a share of the picture's width). */
const LIFT_CLEAR = 0.08;

/** What the player is told how to do, till they've done it once (`Profile.tried`). */
export type Taught = "Burst" | "Lift" | "Throw" | "Swing";

/** Which of those this was, if it was the player doing it. */
function taught(e: Readonly<SimEvent>): Taught | null {
	if (e.type === "burst") return e.who === 0 ? "Burst" : null;
	if (e.type === "propLift") return e.who === 0 ? "Lift" : null;
	if (e.type === "propThrow") return e.who === 0 && !e.kicked ? "Throw" : null;
	if (e.type === "swing") return e.who === 0 ? "Swing" : null;
	return null;
}

interface PowerIcon {
	el: HTMLElement;
	/** The seconds left, written over it. */
	count: HTMLElement;
	/** Its key (shown on the player's side), as the keys are set. */
	key: HTMLElement;
	/** What it last showed (so the page is only touched when that changes). */
	left: number;
	fill: number;
	seconds: string;
	state: string;
	/** Resting, but there to be had again for a part of the meter. */
	pays: boolean;
}

/**
 * The moves that have to rest between uses, as the HUD shows them: a name,
 * the key (shown on the side a person plays), and a drawing (24 × 24, in
 * lines). In this order on the left side; mirrored on the right.
 */
const POWERS: readonly { id: string; name: string; icon: string }[] = [
	{
		// A dash, through a wall that's breaking.
		id: "tear",
		name: "Tear",
		icon: `<path d="M2 12h12M10 7l5 5-5 5"/><path d="M19 2v5l2.5 2.5L19 13v4l2 2v3"/>`,
	},
	{
		// Two hands meeting, and what comes off them.
		id: "clap",
		name: "Clap",
		icon: `<path d="M3 7l6.5 5L3 17M21 7l-6.5 5L21 17"/><path d="M12 2v4.5M12 17.5V22M7.5 3l1.2 2.6M16.5 3l-1.2 2.6M7.5 21l1.2-2.6M16.5 21l-1.2-2.6"/>`,
	},
	{
		// Arms flung wide, and what was round them flung back.
		id: "burst",
		name: "Break",
		icon: `<circle cx="12" cy="7" r="2.3"/><path d="M12 10.5V16M12 11.5L7 8.5M12 11.5l5-3M12 16l-3 5M12 16l3 5"/><path d="M4.5 17a10 10 0 0 1-1.7-9.5M19.5 17a10 10 0 0 0 1.7-9.5M1 4l3 1.4M23 4l-3 1.4"/>`,
	},
	{
		// A body let go, and the streaks behind it.
		id: "hurl",
		name: "Hurl",
		icon: `<circle cx="16.5" cy="7.5" r="3.6"/><path d="M2.5 20.5c3.6-1.2 6.8-3.6 9.6-7.3M2.5 14c2.2-.6 4.2-2 6-4M9 21.5c2.4-1.2 4.6-3.4 6.4-6.4"/>`,
	},
];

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
	if (m.decided && m.phase === "roundOver") {
		const lead = m.wins[0] === m.wins[1] ? null : m.wins[0] > m.wins[1] ? 0 : 1;
		return lead === null
			? { text: "DRAW", calm: true, low: true }
			: { text: `${sim.fighters[lead].def.name.toUpperCase()} WINS`, calm: true, low: true };
	}
	if (m.phase === "roundOver" && last.winner !== null) {
		return {
			text: `${sim.fighters[last.winner].def.name.toUpperCase()}`,
			sub: "takes the round",
			calm: true,
			low: true,
		};
	}
	return null;
}

/** What each hero's own way of finishing a grab is, as the move list tells whoever plays them (see OWN_FINISH). */
const OWN_SAID: Record<OwnFinish, string> = {
	knees: "three knees to the body and a shove away, staggering, at kick range",
	vice: "both arms round them, up off their feet, and squeezed, twice. You're the first of the two to be free, and half their guard has gone: go on at it",
	farewell:
		"a foot in the middle of them and the leg straightened. They go staggering back to where you can reach them and they can't reach you",
};

/** Whose own a set of moves is, as the move list says it ("basalt": "Basalt"). */
const ownerOf = (set: Moveset) => set.charAt(0).toUpperCase() + set.slice(1);

/**
 * The move list, generated from the move data so it never goes stale: the
 * strings this hero has (their own marked), grouped by where they start
 * (standing, in the air, running, gliding, up a wall, over a fallen
 * opponent, beside one, on top of one), each group under a line saying how to get there.
 */
export function moveListHtml(def: Readonly<FighterDef>): string {
	const set = def.moveset;
	const own = OWN_FINISH[set];
	const paths = comboPaths(set);
	// Only full strings: a path that another path extends is shown as part of that one.
	const full = paths.filter((p) => !paths.some((q) => q !== p && q.inputs.startsWith(`${p.inputs} `)));
	const row = (inputs: string, moves: string) => `<tr><td class="keys">${inputs}</td><td>${moves}</td></tr>`;
	const name = (id: keyof typeof MOVES) => {
		const m = MOVES[id];
		return m.technique ? `<b>${m.technique}</b>` : m.name;
	};
	// (Every key as it's set now: see `KEYS`.)
	const [P, K, G, L, J, D, T, C, MV] = [
		keyFor("Punch"),
		keyFor("Kick"),
		keyFor("Grab"),
		keyFor("Block"),
		keyFor("Jump"),
		keyFor("Dodge"),
		keyFor("Tear"),
		keyFor("Clap"),
		moveKeys(),
	];
	const line = (p: ComboPath, inputs = p.inputs) =>
		row(keysOf(inputs), p.moves.map(name).join(" › ") + (p.only ? ` <small>· ${ownerOf(p.only)}'s own</small>` : ""));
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
		<table>${of("ground")}</table>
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
		<table>${row(`${G} ${P}`, "Grab › <b>Throw</b> (hip throw: over your back, they land behind you). With a car, a post or a window that way, they're thrown into it")}${row(`${G} ${K}`, "Grab › <b>Takedown</b> (slam them down in front of you, more damage)")}${row(`${G} ${G}`, "Grab › <b>Hurl</b>: the throw let go far harder. Little damage in the open, but they go through walls, and every wall hurts: aim it at a building")}${row(`${G} ${T}`, `Grab › <b>${FINISHES.headbutt.name}</b>: a headbutt in the clinch. They're let go on their feet, dazed (a second one soon after only staggers them)`)}${row(`${G} ${oneKeyFor("Clap")}`, `Grab › <b>${FINISHES[own].name}</b>: ${OWN_SAID[own]}`)}${row(`${G} ${D}`, `Grab › <b>Wall Drive</b>: push ${MV} to aim, and run them into whatever is there: a building wall (through it), a car, the wall round the block. Nothing there, a tackle, and you land on top of them`)}${row(`${G} ${J}`, "Grab › <b>Super hurl</b>, for the whole of your SUPER bar. You swing them round and let go at the far wall: they go through every building, car and crate on the way, each one hurting, hit the wall hardest of all, and get up dazed")}${row(`air ${G}`, `<b>Plummet</b>: ${G} in the air, beside someone off the ground (jumping, striking in the air, or flying from a launcher): catch them and drive them down onto their back, harder the faster they hit. Caught a couple of metres or more over an upper floor, they go through it`)}${row(`→ ${G}`, "<b>Pounce</b> from 2–6 m away: leap at them and tackle them flat. Goes through a block; a strike or dodge stops it, and a miss leaves you sprawled")}${row(`${G} at their feet`, "<b>Leg smash</b> on a fallen opponent: smash them down behind you, then in front, then throw them away (once per knockdown)")}</table>
		<h2>Whatever's lying about</h2>
		<p>The street's full of things to hit them with. While you're carrying one, any blow that lands on you knocks it out of your hands.</p>
		<table>${row(`${G} by a crate`, `<b>Pick it up</b>: crates, bins, benches, barriers, fuel drums, a lamp post that's been snapped off, and cars (Basalt can lift a van too). ${G} again sets it down`)}${row(`carrying it, ${P}`, `<b>Swing it</b>, stepping in to reach them. A crate or a bin is broken over them and leaves them reeling (<b>${SWINGS.over.name}</b>); a bench or a post is swept round, and they can duck it (<b>${SWINGS.round.name}</b>); a barrier, a car or a van is brought down on them and left where it lands (<b>${SWINGS.down.name}</b>). A guard holds all of them, and a parry knocks it out of your hands`)}${row(`carrying it, ${K}`, "<b>Throw it</b>. They can block it or dodge it, and whatever else is in its way takes it: a car sets off a petrol pump. A fuel drum blows up on the first thing it meets")}${row(`${K} by a crate`, `<b>${PUNT.name}</b>: with them out of reach and something light at your feet (a crate, a bin, a bench, a fuel drum), kick it at them. Quicker than picking it up, and it does a little less`)}${row(`${G} by a bystander`, `<b>Pick them up</b>, then ${P} or ${K} to throw them: it leaves your opponent dazed where they stand`)}</table>
		<h2>The SUPER bar</h2>
		<p>It fills as you deal damage and, a little faster, as you take it, and it's in three parts to spend as you like (in training it's always full).</p>
		<table>${row(`${L}+${G}, being hit`, "One part: <b>Break out</b> of a combo. It throws the two of you apart, on the ground or in the air, and their combo pays no bonus. Not out of a hold, a throw or a daze, and it rests 4 s before the next")}${row(`${T} / ${C}, too soon`, "One part: a tear or a thunderclap <b>again at once</b>, while it's still resting: press for it all the same. A gold edge along its icon says you can")}${row(`${G} ${J}`, "All three: the <b>super hurl</b>")}</table>
		<h2>Getting out of trouble</h2>
		<p>Nothing here needs any of the bar, or a rest. It's all timing.</p>
		<table>${row(`${L}, just in time`, "<b>Parry</b>: press as a strike is about to land, and hold it there, and it's turned aside. Behind a guard, one try for each blow. They're left open for a moment, longer the heavier the blow: strike into it at once, because late in it they can guard again")}${row(`${L}, being hit`, "<b>Turn a string</b>: time it to meet the next blow and that one is parried instead. One try a combo")}${row(`${D}, behind a guard`, "<b>Get out from behind it</b>, pushing away. A guard wears: about two whole strings are through it, and overheads wear it twice as fast. What's left of yours shows by the SUPER bar once something has hit it, orange when it's nearly gone. Two seconds with nothing on it and it's whole")}${row(`${D}, no direction`, `<b>Duck</b>: under punches and high kicks. ${P} or ${K} comes straight up out of it. A kick to the body, a sweep, a knee, an overhead or a grab catches you down there`)}${row(`${D}, knocked flying`, `<b>Flip out of it</b> (${J} does too): press at any point and you turn over and come out upright in the air, with your air moves to spend. Too low for that, and you <b>roll</b> as you land: push away to go further, toward them to stay close. Put up there by a strong stomp, a thunderclap or a tear, you can't turn over till something hits you again`)}${row("any button, down", "<b>Spring up</b> off your back. A throw, or a blow that drives you into the ground, always puts you down first")}${row(`${P} / ${K}, together`, "<b>Clash</b>: two strikes about as heavy, thrown at once, meet and stop each other (as they will if you both dash in). Keep going: the next of your string follows straight on")}</table>
		<h2>Power moves</h2>
		<p>The tear, the thunderclap, the break-out and the super hurl each rest before the next: the icons under your health bar show how long is left.</p>
		<p>You can walk while holding a charged strike. Charged strikes can still be parried, grabbed, or hit out of the wind-up. A stomp that misses leaves you open as you get up. What a tear, a strong stomp or a thunderclap lands on is open to a string.</p>
		<table>${row(`hold ${P} / ${K}`, "<b>Charge</b> any starter: up to double damage. Full power breaks a guard and knocks them down")}${row(T, "<b>Tear through</b>: a dash that goes straight through whatever is in the way, along the way you push (or the way you face). On the ground or in the air. A hole in a wall the size of you: the way out of a building, or into one. A car or a van is cut in two. Crates, bins and benches are sent flying, and so are the pieces of wall: any of it that hits your opponent hurts them. It stops at your opponent and leaves them reeling on their feet, open to a string (a guard holds it; caught in the air, they're thrown up). It rests 2½ s before the next")}${row(`${C} (hold to charge)`, `<b>Thunderclap</b>: arms wide, then the hands together, and a shockwave goes out the way you face, spreading as it goes. Hold it to charge it, up to a little under a second: a tap reaches 6 m and shoves, a full one reaches 15 m. It hurls your opponent up and away, where a dash in can meet them (a guard holds, unless it was all but fully charged; a dodge, a jump over it or a standing wall between you saves them), throws crates, bins and benches as if you'd thrown them, shoves cars, sweeps rubble off the street, blows in the walls of buildings, and kills anyone in the street in its way. You stand still to gather it, and any hit stops it. It rests 6 s before the next`)}${row(`tap ${D} at them`, `<b>Dash in</b>: from out of a dodge's reach, let go of ${D} at once and you burst straight in at them, three times as fast as you run. ${P}, ${K} or ${G} pressed on the way comes out as you get there. ${oneKeyFor("Block")}, ${J} or another ${D} gets you out of it. Run onto a strike on the way and it hits harder; with a wall or a car between you it's only a dodge. It goes up after them, too, when it's your tear, stomp or thunderclap that put them in the air`)}${row(`hold ${D} + move`, `<b>Sprint</b>: ${D} dodges at once; keep it held with a direction pushed and you come out of the dodge at a sprint, more than half as fast again. The strike you land off the run (or the pounce, or a flying kick if you jump) hits harder the longer you ran: up to double damage after 2 s, and from 1½ s it knocks them off their feet`)}${row(`hold ${J}`, "<b>Charged jump</b>: crouch, let go to leap. Height grows with the hold: 2 m at ½ s, 4 m at 1 s, 8 m at 2 s")}${def.airJump ? row(`air ${J}`, "<b>Jump again</b>, up and the way you push. Once a jump, and it gives you an air move back") : ""}${row(`air: hold ${J}`, `<b>Glide</b>: once you're falling, hold ${J} to sink slowly and be carried the way you push${def.airJump ? " (with your second jump still to come, the press is that first: hold it on)" : ""}`)}${row("air: push at a wall", `<b>Wall-run</b>: jump at a building and keep pushing into its wall to run up it and over onto the roof. ${J} kicks off`)}${row(`air ${J}`, `<b>Springboard</b>: ${J} after an air strike lands: hop off them for one more (once a jump)`)}${row(`air ${D}`, "<b>Stomp</b>: hold to hang and gather, let go to plunge. Power: 65% from the height you started at (most from 8 m), 35% from the hold (most at 1 s). From a quarter of it up, whoever it catches goes straight up in the air: meet them as they come down")}</table>`;
}
