import type { App } from "../app";
import { comboPaths, MOVES } from "../content/moves";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

interface Side {
	name: HTMLElement;
	/** Who's playing it: you, the AI (and how good), or the dummy (and its mode). */
	who: HTMLElement;
	fill: HTMLElement;
	ghost: HTMLElement;
	combo: HTMLElement;
	ghostHp: number;
	ghostHold: number;
	comboTimer: number;
}

/** Health bars, combo counter and call-outs, in plain HTML over the game. */
export class Hud {
	private readonly sides: [Side, Side];
	private readonly callout: HTMLElement;
	private readonly banner: HTMLElement;
	private readonly moves: HTMLElement;
	private calloutTimer = 0;

	constructor(
		el: HTMLElement,
		private readonly app: App,
	) {
		el.innerHTML = `
			<div class="hud-bars">
				<div class="hud-side p1"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div><span class="hud-who"></span></div>
				<div class="hud-side p2"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div><span class="hud-who"></span></div>
			</div>
			<div class="hud-combo p1"></div>
			<div class="hud-combo p2"></div>
			<div class="hud-callout"></div>
			<div class="hud-banner"></div>
			<div class="hud-moves" hidden></div>`;
		const side = (cls: string): Side => {
			const root = el.querySelector(`.hud-side.${cls}`) as HTMLElement;
			return {
				name: root.querySelector(".hud-name") as HTMLElement,
				who: root.querySelector(".hud-who") as HTMLElement,
				fill: root.querySelector(".hud-fill") as HTMLElement,
				ghost: root.querySelector(".hud-ghost") as HTMLElement,
				combo: el.querySelector(`.hud-combo.${cls}`) as HTMLElement,
				ghostHp: 1,
				ghostHold: 0,
				comboTimer: 0,
			};
		};
		this.sides = [side("p1"), side("p2")];
		this.callout = el.querySelector(".hud-callout") as HTMLElement;
		this.banner = el.querySelector(".hud-banner") as HTMLElement;
		this.moves = el.querySelector(".hud-moves") as HTMLElement;
		this.moves.innerHTML = moveListHtml();
		this.reset(app.sim);
		app.restartListeners.push((sim) => this.reset(sim));
		app.eventListeners.push((events, a) => this.handle(events, a.sim));
	}

	private reset(sim: Sim): void {
		for (const [i, s] of this.sides.entries()) {
			const def = sim.fighters[i]?.def;
			if (!def) continue;
			s.name.textContent = def.name;
			s.name.style.color = hex(def.look.accent);
			s.fill.style.background = hex(def.look.primary);
			s.ghostHp = 1;
			s.combo.textContent = "";
		}
		this.banner.textContent = "";
		this.banner.classList.remove("show");
		this.callout.classList.remove("show");
	}

	private handle(events: readonly SimEvent[], sim: Sim): void {
		for (const e of events) {
			if (e.type === "hit") {
				if (e.move === "pounce") this.say("POUNCE!", sim.fighters[e.attacker].def.look.accent);
				const s = this.sides[e.attacker];
				if (e.combo >= 2) {
					s.combo.innerHTML = `<b>${e.combo}</b> HITS<small>${e.comboDamage} dmg</small>`;
					this.pop(s.combo);
					s.comboTimer = 1.4;
				}
				if (e.counter) this.say("COUNTER!", 0xff7a2e);
			} else if (e.type === "comboEnd") {
				// The combo's payoff: its hits' damage plus the bonus for being a combo.
				const s = this.sides[e.attacker];
				s.combo.innerHTML = `<b>${e.hits}</b> HITS<small>${e.damage} + <em>${e.bonus} bonus</em> = ${e.damage + e.bonus}</small>`;
				this.pop(s.combo);
				s.comboTimer = 2.2;
			} else if (e.type === "attack") {
				const technique = MOVES[e.move].technique;
				if (technique) this.say(`${technique.toUpperCase()}!`, sim.fighters[e.who].def.look.accent);
			} else if (e.type === "parry") {
				this.say("PARRY!", 0x4ff3ff, false, `${sim.fighters[e.attacker].def.name} is stunned`);
			} else if (e.type === "finish") {
				const label = e.finish === "legSmash" ? "LEG SMASH" : e.finish.toUpperCase();
				this.say(`${label}!`, sim.fighters[e.who].def.look.accent);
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
			} else if (e.type === "ko") {
				this.banner.textContent = "K.O.";
				this.pop(this.banner);
				this.banner.classList.add("show");
			}
		}
	}

	private say(text: string, color: number, small = false, sub?: string): void {
		this.callout.textContent = text;
		if (sub) {
			const line = document.createElement("small");
			line.textContent = sub;
			this.callout.append(line);
		}
		this.callout.style.color = hex(color);
		this.callout.classList.toggle("small", small);
		this.pop(this.callout);
		this.callout.classList.add("show");
		this.calloutTimer = sub ? 1.4 : 0.9;
	}

	/** Show or hide the move list. */
	toggleMoveList(): void {
		this.moves.hidden = !this.moves.hidden;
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
		const who = [
			set.watch ? `AI · ${set.difficulty}` : "You",
			set.opponent === "ai" ? `AI · ${set.difficulty}` : `Dummy · ${set.opponent}`,
		];
		for (const [i, s] of this.sides.entries()) {
			const label = who[i] as string;
			if (s.who.textContent !== label) s.who.textContent = label;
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
			if (s.comboTimer > 0) {
				s.comboTimer -= dt;
				if (s.comboTimer <= 0) s.combo.textContent = "";
			}
		}
		if (this.calloutTimer > 0) {
			this.calloutTimer -= dt;
			if (this.calloutTimer <= 0) this.callout.classList.remove("show");
		}
	}
}

/** The move list, generated from the move data so it never goes stale. */
function moveListHtml(): string {
	const paths = comboPaths();
	// Only full strings: a path that another path extends is shown as part of that one.
	const full = paths.filter((p) => !paths.some((q) => q !== p && q.inputs.startsWith(`${p.inputs} `)));
	const row = (inputs: string, moves: string) => `<tr><td class="keys">${inputs}</td><td>${moves}</td></tr>`;
	const name = (id: keyof typeof MOVES) => {
		const m = MOVES[id];
		return m.technique ? `<b>${m.technique}</b>` : m.name;
	};
	const rows = full.map((p) => row(p.inputs.replace(/P/g, "J"), p.moves.map(name).join(" › ")));
	return `<h2>Move list <small>M to close</small></h2>
		<p>J punch · K kick · → toward / ← away from the opponent · <b>bold</b> = kung fu technique.
		Press the next button as the previous strike lands. After a launcher (Uppercut, Crane Kick) press Space to chase them into the air.</p>
		<p>Combos pay: when two or more hits in a row end, the combo deals half its damage again as a bonus (one combo can take at most 40% of their health).</p>
		<table>${rows.join("")}</table>
		<h2>Grabs</h2>
		<p>I grabs. A grab beats a block but loses to any strike. While holding them, push W A S D toward where you
		want a throw to land. Caught? Tap I straight away to break free.</p>
		<table>${row("I J", "Grab › <b>Throw</b> (hip throw: over your back, they land behind you)")}${row("I K", "Grab › <b>Takedown</b> (slam them down in front of you, more damage)")}${row("→ I", "<b>Pounce</b> from 2–6 m away: leap at them and tackle them flat. Goes through a block; a strike or dodge stops it, and a miss leaves you sprawled")}${row("I at their feet", "<b>Leg smash</b> on a fallen opponent: smash them down behind you, then in front, then throw them away (once per knockdown)")}${row("I by a crate", "<b>Pick it up</b> (crates, barriers; Basalt can lift a car), then J or K to throw it at them, I to set it down. They can block it or dodge it")}</table>
		<h2>Power moves</h2>
		<p>You can walk while holding a charged strike. Charged strikes can still be parried, grabbed, or hit out of the wind-up. A stomp leaves you open as you get up.</p>
		<table>${row("hold J / K", "<b>Charge</b> any starter: up to double damage. Full power breaks a guard and knocks them down")}${row("hold Space", "<b>Charged jump</b>: crouch, let go to leap. Height grows with the hold: 2 m at ½ s, 4 m at 1 s, 8 m at 2 s")}${row("air Shift", "<b>Stomp</b>: hold to hang and gather, let go to plunge. Power: 65% from the height you started at (most from 8 m), 35% from the hold (most at 1 s)")}</table>`;
}
