import type { App } from "../app";
import { MOVES } from "../content/moves";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

interface Side {
	name: HTMLElement;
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
	private calloutTimer = 0;

	constructor(el: HTMLElement, app: App) {
		el.innerHTML = `
			<div class="hud-bars">
				<div class="hud-side p1"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div></div>
				<div class="hud-side p2"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div></div>
			</div>
			<div class="hud-combo p1"></div>
			<div class="hud-combo p2"></div>
			<div class="hud-callout"></div>
			<div class="hud-banner"></div>`;
		const side = (cls: string): Side => {
			const root = el.querySelector(`.hud-side.${cls}`) as HTMLElement;
			return {
				name: root.querySelector(".hud-name") as HTMLElement,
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
				const s = this.sides[e.attacker];
				if (e.combo >= 2) {
					s.combo.innerHTML = `<b>${e.combo}</b> HITS<small>${e.comboDamage} dmg</small>`;
					this.pop(s.combo);
					s.comboTimer = 1.4;
				}
				if (e.counter) this.say("COUNTER!", 0xff7a2e);
			} else if (e.type === "attack") {
				const technique = MOVES[e.move].technique;
				if (technique) this.say(`${technique.toUpperCase()}!`, sim.fighters[e.who].def.look.accent);
			} else if (e.type === "parry") {
				this.say("PARRY!", 0x4ff3ff);
			} else if (e.type === "parryWhiff") {
				this.say("missed parry", 0xbbbbbb, true);
			} else if (e.type === "ko") {
				this.banner.textContent = "K.O.";
				this.pop(this.banner);
				this.banner.classList.add("show");
			}
		}
	}

	private say(text: string, color: number, small = false): void {
		this.callout.textContent = text;
		this.callout.style.color = hex(color);
		this.callout.classList.toggle("small", small);
		this.pop(this.callout);
		this.callout.classList.add("show");
		this.calloutTimer = 0.9;
	}

	/** Restart an element's pop-in animation. */
	private pop(el: HTMLElement): void {
		el.classList.remove("pop");
		void el.offsetWidth;
		el.classList.add("pop");
	}

	/** Called every frame. */
	update(sim: Sim, dt: number): void {
		for (const [i, s] of this.sides.entries()) {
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
