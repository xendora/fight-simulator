import type { App } from "../app";
import { DAMAGE } from "../content/damage";
import { type FighterDef, fighterHeight, type Moveset } from "../content/fighters";
import { FINISHES, SUPER_HURL } from "../content/grabs";
import { type ComboPath, comboPaths, hasMove, MOVES, type StringContext } from "../content/moves";
import { CLAP, TEAR } from "../content/power";
import { keyFor, keysOf, keysVersion, moveKeys, oneKeyFor } from "../input/keyboard";
import { KO_CLEAR } from "../render/impact";
import { look, muted } from "../render/look";
import { runBoost } from "../sim/combat";
import type { SimEvent } from "../sim/events";
import { canBreak } from "../sim/grab";
import type { Sim } from "../sim/sim";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

interface Side {
	name: HTMLElement;
	/** Who's playing it: you, the AI (and how good), or the dummy (and its mode). */
	who: HTMLElement;
	/** Rounds won this match, as filled and empty marks. */
	pips: HTMLElement;
	fill: HTMLElement;
	ghost: HTMLElement;
	/** The super meter under the health bar, and the part of it that's filled. */
	meter: HTMLElement;
	meterFill: HTMLElement;
	combo: HTMLElement;
	/** The moves that rest between uses, an icon each (in the order of `POWERS`). */
	powers: HTMLElement;
	power: PowerIcon[];
	ghostHp: number;
	ghostHold: number;
	comboTimer: number;
}

/** Health bars, combo counter and call-outs, in plain HTML over the game. */
export class Hud {
	private readonly sides: [Side, Side];
	private readonly callout: HTMLElement;
	private readonly banner: HTMLElement;
	private readonly timer: HTMLElement;
	private readonly root: HTMLElement;
	private calloutTimer = 0;
	/** Seconds before it's said again that the player is landing the same thing over and over. */
	private staleTimer = 0;
	/** The gritty look's HUD: quieter words, no exclamation marks, off-white with a muted accent. */
	private readonly plain = look().hud === "plain";
	/** What the banner last said (so it pops once per message). */
	private bannerKey = "";
	/** Real seconds more that a knockout has the picture to itself (see `KO_CLEAR`): till then nothing is said. */
	private clearFor = 0;
	/** What to press for the super hurl, when it's there to use; and for how long more it's said, once it fills. */
	private readonly prompt: HTMLElement;
	private promptText = "";
	/** The key to break out of a grab with, over the player's head while it would work. */
	private readonly breaker: HTMLElement;
	private superFor = 0;
	private wasReady = false;
	/** The keys the power icons were last labelled with. */
	private keysAt = -1;

	constructor(
		el: HTMLElement,
		private readonly app: App,
	) {
		el.innerHTML = `
			<div class="hud-bars">
				<div class="hud-side p1"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div><div class="hud-super"><div class="hud-super-fill"></div><span class="hud-super-label">SUPER</span></div><span class="hud-who"></span><span class="hud-pips"></span>${powersHtml()}</div>
				<div class="hud-timer"></div>
				<div class="hud-side p2"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div><div class="hud-super"><div class="hud-super-fill"></div><span class="hud-super-label">SUPER</span></div><span class="hud-who"></span><span class="hud-pips"></span>${powersHtml()}</div>
			</div>
			<div class="hud-combo p1"></div>
			<div class="hud-combo p2"></div>
			<div class="hud-callout"></div>
			<div class="hud-banner"></div>
			<div class="hud-prompt" hidden></div>
			<div class="hud-break" hidden></div>`;
		const side = (cls: string): Side => {
			const root = el.querySelector(`.hud-side.${cls}`) as HTMLElement;
			return {
				name: root.querySelector(".hud-name") as HTMLElement,
				who: root.querySelector(".hud-who") as HTMLElement,
				pips: root.querySelector(".hud-pips") as HTMLElement,
				fill: root.querySelector(".hud-fill") as HTMLElement,
				ghost: root.querySelector(".hud-ghost") as HTMLElement,
				meter: root.querySelector(".hud-super") as HTMLElement,
				meterFill: root.querySelector(".hud-super-fill") as HTMLElement,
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
				})),
				ghostHp: 1,
				ghostHold: 0,
				comboTimer: 0,
			};
		};
		this.sides = [side("p1"), side("p2")];
		this.callout = el.querySelector(".hud-callout") as HTMLElement;
		this.banner = el.querySelector(".hud-banner") as HTMLElement;
		this.timer = el.querySelector(".hud-timer") as HTMLElement;
		this.prompt = el.querySelector(".hud-prompt") as HTMLElement;
		this.breaker = el.querySelector(".hud-break") as HTMLElement;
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
			if (this.plain) {
				// (The bars are off-white; the hero's colour is a small mark by the name.)
				s.name.style.setProperty("--hero", hex(muted(def.look.accent, 0.6)));
			} else {
				s.name.style.color = hex(def.look.accent);
				s.fill.style.background = hex(def.look.primary);
			}
			s.ghostHp = 1;
			s.combo.textContent = "";
		}
		this.staleTimer = 0;
		this.banner.textContent = "";
		this.banner.classList.remove("show");
		this.bannerKey = "";
		this.callout.classList.remove("show");
		this.clearFor = 0;
		this.root.classList.remove("hush");
	}

	private handle(events: readonly SimEvent[], sim: Sim): void {
		if (events.some((e) => e.type === "ko")) {
			// (The frame it's in is taken off it, too, once it's drawn.)
			this.clearFor = KO_CLEAR + this.app.frameDt;
			this.root.classList.add("hush");
			this.callout.classList.remove("show");
		}
		for (const e of events) {
			if (e.type === "hit") {
				if (e.move === "pounce") this.say("POUNCE!", sim.fighters[e.attacker].def.look.accent);
				if (e.move === "headbutt") {
					const v = sim.fighters[e.victim];
					const sub = v.koed ? undefined : `${v.def.name} is ${v.action.kind === "stunned" ? "dazed" : "staggered"}`;
					this.say(`${finishLabel("headbutt")}!`, sim.fighters[e.attacker].def.look.accent, false, sub);
				}
				const s = this.sides[e.attacker];
				if (e.combo >= 2) {
					s.combo.innerHTML = this.plain
						? `<b>${e.combo}</b> HITS · ${e.comboDamage}`
						: `<b>${e.combo}</b> HITS<small>${e.comboDamage} dmg</small>`;
					this.pop(s.combo);
					s.comboTimer = 1.4;
				}
				// Off a sprint: what the run added.
				if (e.runUp !== undefined && e.runUp >= 0.2 && e.damage > 0) {
					const more = Math.round((runBoost(e.runUp).damage - 1) * 100);
					this.say("RUNNING START!", sim.fighters[e.attacker].def.look.accent, false, `+${more}% damage`);
				}
				if (e.counter) this.say("COUNTER!", 0xff7a2e);
				// The player, landing the same thing over and over: what it's costing them, now and then.
				else if (
					e.attacker === 0 &&
					(e.force ?? 1) < DAMAGE.stale.shown &&
					this.staleTimer <= 0 &&
					this.app.mode !== "cinematic"
				) {
					this.staleTimer = 5;
					this.say("SAME AGAIN", 0xbbbbbb, true, `${Math.round((1 - (e.force ?? 1)) * 100)}% weaker: mix it up`);
				}
			} else if (e.type === "comboEnd") {
				// The combo's payoff: its hits' damage plus the bonus for being a combo.
				const s = this.sides[e.attacker];
				s.combo.innerHTML = this.plain
					? `<b>${e.hits}</b> HITS · ${e.damage + e.bonus}<small>${e.damage} + ${e.bonus} bonus</small>`
					: `<b>${e.hits}</b> HITS<small>${e.damage} + <em>${e.bonus} bonus</em> = ${e.damage + e.bonus}</small>`;
				this.pop(s.combo);
				s.comboTimer = 2.2;
			} else if (e.type === "attack") {
				const technique = MOVES[e.move].technique;
				if (technique) this.say(`${technique.toUpperCase()}!`, sim.fighters[e.who].def.look.accent);
			} else if (e.type === "parry") {
				// (A light one is part of the exchange, and called as such. Out of the middle of being hit, or off a
				// heavy blow, it's worth a line.)
				const sub = e.reeling
					? `${sim.fighters[e.victim].def.name} turns it around`
					: e.strength >= 0.7
						? `${sim.fighters[e.attacker].def.name} is wide open`
						: undefined;
				this.say("PARRY!", 0x4ff3ff, sub === undefined, sub);
			} else if (e.type === "clash") {
				this.say("CLASH!", 0xffe9b0, e.strength < 0.7);
			} else if (e.type === "slip") {
				this.say("DUCKED", 0xdfe6ea, true);
			} else if (e.type === "finish") {
				// (The headbutt is called as it lands, when it's known whether it dazed them.)
				if (e.finish !== "headbutt") this.say(`${finishLabel(e.finish)}!`, sim.fighters[e.who].def.look.accent);
			} else if (e.type === "springboard") {
				this.say("SPRINGBOARD", sim.fighters[e.who].def.look.accent, true);
			} else if (e.type === "tear") {
				this.say("TEAR THROUGH!", sim.fighters[e.who].def.look.accent, true);
			} else if (e.type === "propSliced") {
				this.say("SLICED!", 0xe8e2d0);
			} else if (e.type === "chargeRelease") {
				if (e.power >= 1) this.say("FULL POWER!", sim.fighters[e.who].def.look.accent, true);
			} else if (e.type === "guardBreak") {
				this.say("GUARD BREAK!", 0xff7a2e);
			} else if (e.type === "stompImpact") {
				if (e.power >= 0.2) this.say(e.power >= 0.8 ? "MEGA STOMP!" : "STOMP!", sim.fighters[e.who].def.look.accent);
			} else if (e.type === "grabBreak") {
				this.say("BREAK!", 0xffffff, false, `${sim.fighters[e.who].def.name} escaped the grab`);
			} else if (e.type === "parryWhiff") {
				this.say("missed parry", 0xbbbbbb, true);
			}
		}
	}

	private say(text: string, color: number, small = false, sub?: string): void {
		if (this.clearFor > 0) return;
		this.callout.textContent = this.terse(text);
		if (sub) {
			const line = document.createElement("small");
			line.textContent = sub;
			this.callout.append(line);
		}
		if (this.plain) this.callout.style.setProperty("--tint", hex(muted(color, 0.6)));
		else this.callout.style.color = hex(color);
		// (Plain call-outs are all small; the comic look's big ones are its own.)
		this.callout.classList.toggle("small", small || (this.plain && Boolean(sub)));
		this.pop(this.callout);
		this.callout.classList.add("show");
		this.calloutTimer = sub ? 1.4 : 0.9;
	}

	/** Keep the big banner in step with the match (each message pops in once). A knockout is seen before it's called. */
	private callBanner(sim: Sim): void {
		const b = this.clearFor > 0 ? null : bannerFor(this.app, sim);
		const key = b ? `${b.text}|${b.sub ?? ""}` : "";
		if (key === this.bannerKey) return;
		this.bannerKey = key;
		this.banner.classList.toggle("show", b !== null);
		if (!b) return;
		this.banner.textContent = this.terse(b.text);
		if (b.sub) {
			const line = document.createElement("small");
			line.textContent = b.sub;
			this.banner.append(line);
		}
		this.banner.classList.toggle("calm", Boolean(b.calm));
		this.banner.classList.toggle("low", Boolean(b.low));
		this.pop(this.banner);
	}

	/** A call-out as the look says it: the plain HUD drops the comic exclamation marks. */
	private terse(text: string): string {
		return this.plain ? text.replace(/!$/, "") : text;
	}

	/**
	 * The three moves that rest between uses, on one side: each icon dark and
	 * sweeping round clockwise with the seconds left while it rests, lit when
	 * it can be used, and bright while it's being done. The super hurl's also
	 * fills with the super meter, and stays locked until that is full.
	 * (Nothing is written to the page unless what it shows has changed.)
	 */
	private powers(s: Side, sim: Sim, who: number, meter: number, mine: boolean): void {
		const f = sim.fighters[who];
		if (!f) return;
		s.powers.classList.toggle("mine", mine);
		const kind = f.action.kind;
		const all: readonly (readonly [rest: number, total: number, doing: boolean, fill: number])[] = [
			[f.tearRest, TEAR.rest, kind === "tear", 1],
			[f.clapRest, CLAP.rest, kind === "clap", 1],
			[f.superRest, SUPER_HURL.rest, kind === "superHurl", meter],
		];
		for (const [k, [rest, total, doing, fill]] of all.entries()) {
			const p = s.power[k];
			if (!p) continue;
			const ticks = doing ? 0 : Math.max(0, rest - sim.tick);
			const left = Math.round(Math.min(1, ticks / total) * 100) / 100;
			const state = doing ? "doing" : ticks > 0 ? "resting" : fill < 1 ? "locked" : "ready";
			if (state !== p.state) {
				p.el.classList.remove("doing", "resting", "locked", "ready");
				p.el.classList.add(state);
				// Back from its rest: a flash, so it's seen without looking for it.
				if (state === "ready" && p.state === "resting") this.pop(p.el);
				p.state = state;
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
			const keys = [oneKeyFor("Tear"), oneKeyFor("Clap"), `${oneKeyFor("Grab")} › ${oneKeyFor("Jump")}`];
			for (const [k, p] of (this.sides[0].power ?? []).entries()) p.key.innerHTML = keys[k] ?? "";
		}
		const me = sim.fighters[0];
		const free = sim.rules.freeSuper === true;
		const ready = me !== undefined && (free || me.super >= 1) && sim.tick >= me.superRest;
		if (ready && !this.wasReady && !free) this.superFor = 4;
		this.wasReady = ready;
		this.superFor = Math.max(0, this.superFor - dt);
		const text =
			!playing || !ready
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

	/** Caught, and there's still time to break out of it: the key for it, over the player's head. */
	private breakPrompt(sim: Sim, playing: boolean): void {
		const [me, them] = sim.fighters;
		const caught = playing && canBreak(me, them);
		if (caught) {
			const at = this.app.view.toScreen({ ...me.pos, y: me.pos.y + fighterHeight(me.def) + 0.35 });
			this.breaker.style.left = `${at.x * 100}%`;
			this.breaker.style.top = `${at.y * 100}%`;
		}
		if (this.breaker.hidden !== caught) return;
		this.breaker.hidden = !caught;
		if (!caught) return;
		this.breaker.innerHTML = `<kbd>${keyFor("Grab")}</kbd> break free`;
		this.pop(this.breaker);
	}

	/** Restart an element's pop-in animation. */
	private pop(el: HTMLElement): void {
		el.classList.remove("pop");
		void el.offsetWidth;
		el.classList.add("pop");
	}

	/** Called every frame. */
	update(sim: Sim, dt: number): void {
		const set = this.app.settings;
		const mode = this.app.mode;
		const match = this.app.match;
		// Behind the title screen there's no HUD: just the fight.
		this.root.classList.toggle("attract", mode === "attract");
		// (A movie has bars, titles and captions of its own: see MovieFrame.)
		this.root.classList.toggle("movie", mode === "movie");
		const who = [
			mode === "cinematic" ? "AI" : set.watch || mode === "attract" ? `AI · ${set.difficulty}` : "You",
			mode === "cinematic"
				? "AI"
				: set.opponent === "ai" || (mode !== "training" && mode !== "trial" && mode !== "lesson")
					? this.app.foe
						? `AI · ${this.app.foe.rating}`
						: `AI · ${set.difficulty}`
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
		const over = sim.fighters.some((f) => f.koed);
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
			s.fill.style.width = `${hp * 100}%`;
			// The red "ghost" lingers, then drains down to the real value.
			if (hp < s.ghostHp) {
				if (s.ghostHold <= 0) s.ghostHold = 0.5;
				s.ghostHold -= dt;
				if (s.ghostHold <= 0) s.ghostHp = Math.max(hp, s.ghostHp - dt * 0.6);
			} else {
				s.ghostHp = hp;
				s.ghostHold = 0;
			}
			s.ghost.style.width = `${s.ghostHp * 100}%`;
			// The super meter: full, it lights up (in training it always is).
			const meter = sim.rules.freeSuper ? 1 : f.super;
			s.meterFill.style.width = `${meter * 100}%`;
			s.meter.classList.toggle("full", meter >= 1);
			this.powers(s, sim, i, meter, label === "You");
			if (i === 0) {
				this.superPrompt(sim, label === "You" && !over, dt);
				this.breakPrompt(sim, label === "You" && !over);
			}
			if (s.comboTimer > 0) {
				s.comboTimer -= dt;
				if (s.comboTimer <= 0) s.combo.textContent = "";
			}
		}
		if (this.staleTimer > 0) this.staleTimer -= dt;
		if (this.calloutTimer > 0) {
			this.calloutTimer -= dt;
			if (this.calloutTimer <= 0) this.callout.classList.remove("show");
		}
	}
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

/** What the HUD calls a grab's finish ("legSmash": "LEG SMASH"). */
export function finishLabel(finish: Extract<SimEvent, { type: "finish" }>["finish"]): string {
	switch (finish) {
		case "legSmash":
			return "LEG SMASH";
		case "superHurl":
			return "SUPER HURL";
		case "headbutt":
		case "knees":
			return FINISHES[finish].name.toUpperCase();
		case "drive":
			return "WALL DRIVE";
		default:
			return finish.toUpperCase();
	}
}

/** Whose own a set of moves is, as the move list says it ("basalt": "Basalt"). */
const ownerOf = (set: Moveset) => set.charAt(0).toUpperCase() + set.slice(1);

/**
 * The move list, generated from the move data so it never goes stale: the
 * strings this hero has (their own marked), grouped by where they start
 * (standing, in the air, running, gliding, up a wall, over a fallen
 * opponent, beside one, on top of one), each group under a line saying how to get there.
 */
export function moveListHtml(def: Readonly<FighterDef> | undefined): string {
	const set = def?.moveset;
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
	return `<h2>Move list${def ? ` · ${def.name}` : ""}</h2>
		<p>${P} punch · ${K} kick · → toward / ← away from the opponent · <b>bold</b> = kung fu technique.
		Press the next button as the previous strike lands. After a launcher (${launchers}) press ${J} to chase them into the air.</p>
		<p>Combos pay: when two or more hits in a row end, the combo deals half its damage again as a bonus (one combo can take at most 40% of their health).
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
		(the walls round the block always do) gets up dazed.</p>
		<table>${row(`${G} ${P}`, "Grab › <b>Throw</b> (hip throw: over your back, they land behind you)")}${row(`${G} ${K}`, "Grab › <b>Takedown</b> (slam them down in front of you, more damage)")}${row(`${G} ${G}`, "Grab › <b>Hurl</b>: the throw let go far harder. Little damage in the open, but they go through walls, and every wall hurts: aim it at a building")}${row(`${G} ${T}`, `Grab › <b>${FINISHES.headbutt.name}</b>: a headbutt in the clinch. They're let go on their feet, dazed (a second one soon after only staggers them)`)}${row(`${G} ${oneKeyFor("Clap")}`, `Grab › <b>${FINISHES.knees.name}</b>: three knees to the body and a shove away, staggering, at kick range`)}${row(`${G} ${D}`, `Grab › <b>Wall Drive</b>: push ${MV} to aim, and run them into whatever is there: a building wall (through it), a car, the wall round the block. Nothing there, a tackle, and you land on top of them`)}${row(`${G} ${J}`, "Grab › <b>Super hurl</b>, when your SUPER bar is full (it fills as you deal damage and as you take it; in training it's always full). You swing them round and let go at the far wall: they go through every building, car and crate on the way, each one hurting, hit the wall hardest of all, and get up dazed")}${row(`air ${G}`, `<b>Plummet</b>: ${G} in the air, beside someone off the ground (jumping, striking in the air, or flying from a launcher): catch them and drive them down onto their back, harder the faster they hit. Caught a couple of metres or more over an upper floor, they go through it`)}${row(`→ ${G}`, "<b>Pounce</b> from 2–6 m away: leap at them and tackle them flat. Goes through a block; a strike or dodge stops it, and a miss leaves you sprawled")}${row(`${G} at their feet`, "<b>Leg smash</b> on a fallen opponent: smash them down behind you, then in front, then throw them away (once per knockdown)")}${row(`${G} by a crate`, `<b>Pick it up</b> (crates, bins, benches, fuel drums, and cars; Basalt can lift a van too), then ${P} or ${K} to throw it at them, ${G} to set it down. They can block it or dodge it. A fuel drum blows up where it lands`)}${row(`${G} by a bystander`, "<b>Pick them up</b> and throw them the same way: it leaves your opponent dazed where they stand")}</table>
		<h2>Getting out of trouble</h2>
		<p>Nothing here needs a full bar or a rest. It's all timing.</p>
		<table>${row(`${L}, just in time`, "<b>Parry</b>: press as a strike is about to land, and hold it there, and it's turned aside. Behind a guard, one try for each blow. They're left open for a moment, longer the heavier the blow: strike into it at once, because late in it they can guard again")}${row(`${L}, being hit`, "<b>Turn a string</b>: time it to meet the next blow and that one is parried instead. One try a combo")}${row(`${D}, no direction`, `<b>Duck</b>: under punches and high kicks. ${P} or ${K} comes straight up out of it. A kick to the body, a sweep, a knee, an overhead or a grab catches you down there`)}${row(`${D}, knocked flying`, `<b>Flip out of it</b> (${J} does too): press at any point and you turn over and come out upright in the air, with your air moves to spend. Too low for that, and you <b>roll</b> as you land: push away to go further, toward them to stay close`)}${row("any button, down", "<b>Spring up</b> off your back. A throw, or a blow that drives you into the ground, always puts you down first")}${row(`${P} / ${K}, together`, "<b>Clash</b>: two strikes about as heavy, thrown at once, meet and stop each other (as they will if you both dash in). Keep going: the next of your string follows straight on")}</table>
		<h2>Power moves</h2>
		<p>The tear, the thunderclap and the super hurl each rest before the next: the three icons under your health bar show how long is left.</p>
		<p>You can walk while holding a charged strike. Charged strikes can still be parried, grabbed, or hit out of the wind-up. A stomp leaves you open as you get up.</p>
		<table>${row(`hold ${P} / ${K}`, "<b>Charge</b> any starter: up to double damage. Full power breaks a guard and knocks them down")}${row(T, "<b>Tear through</b>: a dash that goes straight through whatever is in the way, along the way you push (or the way you face). On the ground or in the air. A hole in a wall the size of you: the way out of a building, or into one. A car or a van is cut in two. Crates, bins and benches are sent flying, and so are the pieces of wall: any of it that hits your opponent hurts them, and so does the dash itself (a guard holds it). It rests 2½ s before the next")}${row(`${C} (hold to charge)`, `<b>Thunderclap</b>: arms wide, then the hands together, and a shockwave goes out the way you face, spreading as it goes. Hold it to charge it, up to a little under a second: a tap reaches 6 m and shoves, a full one reaches 15 m. It hurls your opponent (a guard holds, unless it was all but fully charged; a dodge, a jump over it or a standing wall between you saves them), throws crates, bins and benches as if you'd thrown them, shoves cars, sweeps rubble off the street, blows in the walls of buildings, and kills anyone in the street in its way. You stand still to gather it, and any hit stops it. It rests 6 s before the next`)}${row(`tap ${D} at them`, `<b>Dash in</b>: from out of a dodge's reach, let go of ${D} at once and you burst straight in at them, three times as fast as you run. ${P}, ${K} or ${G} pressed on the way comes out as you get there. ${oneKeyFor("Block")}, ${J} or another ${D} gets you out of it. Run onto a strike on the way and it hits harder; with a wall or a car between you it's only a dodge`)}${row(`hold ${D} + move`, `<b>Sprint</b>: ${D} dodges at once; keep it held with a direction pushed and you come out of the dodge at a sprint, more than half as fast again. The strike you land off the run (or the pounce, or a flying kick if you jump) hits harder the longer you ran: up to double damage after 2 s, and from 1½ s it knocks them off their feet`)}${row(`hold ${J}`, "<b>Charged jump</b>: crouch, let go to leap. Height grows with the hold: 2 m at ½ s, 4 m at 1 s, 8 m at 2 s")}${row(`air: hold ${J}`, `<b>Glide</b>: once you're falling, hold ${J} to sink slowly and be carried the way you push`)}${row("air: push at a wall", `<b>Wall-run</b>: jump at a building and keep pushing into its wall to run up it and over onto the roof. ${J} kicks off`)}${row(`air ${J}`, `<b>Springboard</b>: ${J} after an air strike lands: hop off them for one more (once a jump)`)}${row(`air ${D}`, "<b>Stomp</b>: hold to hang and gather, let go to plunge. Power: 65% from the height you started at (most from 8 m), 35% from the hold (most at 1 s)")}</table>`;
}
