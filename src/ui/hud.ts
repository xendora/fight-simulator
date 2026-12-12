import type { App } from "../app";
import { comboPaths, MOVES } from "../content/moves";
import { MATCH } from "../match";
import { runBoost } from "../sim/combat";
import type { SimEvent } from "../sim/events";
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
	private readonly timer: HTMLElement;
	private readonly root: HTMLElement;
	private calloutTimer = 0;
	/** What the banner last said for the match (so it pops once per message). */
	private bannerKey = "";

	constructor(
		el: HTMLElement,
		private readonly app: App,
	) {
		el.innerHTML = `
			<div class="hud-bars">
				<div class="hud-side p1"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div><div class="hud-super"><div class="hud-super-fill"></div><span class="hud-super-label">SUPER</span></div><span class="hud-who"></span><span class="hud-pips"></span></div>
				<div class="hud-timer"></div>
				<div class="hud-side p2"><span class="hud-name"></span><div class="hud-track"><div class="hud-ghost"></div><div class="hud-fill"></div></div><div class="hud-super"><div class="hud-super-fill"></div><span class="hud-super-label">SUPER</span></div><span class="hud-who"></span><span class="hud-pips"></span></div>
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
				pips: root.querySelector(".hud-pips") as HTMLElement,
				fill: root.querySelector(".hud-fill") as HTMLElement,
				ghost: root.querySelector(".hud-ghost") as HTMLElement,
				meter: root.querySelector(".hud-super") as HTMLElement,
				meterFill: root.querySelector(".hud-super-fill") as HTMLElement,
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
		this.timer = el.querySelector(".hud-timer") as HTMLElement;
		this.root = el;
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
		this.bannerKey = "";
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
				// Off a sprint: what the run added.
				if (e.runUp !== undefined && e.runUp >= 0.2 && e.damage > 0) {
					const more = Math.round((runBoost(e.runUp).damage - 1) * 100);
					this.say("RUNNING START!", sim.fighters[e.attacker].def.look.accent, false, `+${more}% damage`);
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
				const label =
					e.finish === "legSmash" ? "LEG SMASH" : e.finish === "superHurl" ? "SUPER HURL" : e.finish.toUpperCase();
				this.say(`${label}!`, sim.fighters[e.who].def.look.accent);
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
			} else if (e.type === "ko" && !this.app.match) {
				// (In a match, the banner follows the round: see matchBanner.)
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

	/** Keep the big banner in step with the match (each message pops in once). */
	private matchBanner(sim: Sim): void {
		if (!this.app.match) {
			this.bannerKey = "";
			return;
		}
		const b = bannerFor(this.app, sim);
		const key = b ? `${b.text}|${b.sub ?? ""}` : "";
		if (key === this.bannerKey) return;
		this.bannerKey = key;
		this.banner.classList.toggle("show", b !== null);
		if (!b) return;
		this.banner.textContent = b.text;
		if (b.sub) {
			const line = document.createElement("small");
			line.textContent = b.sub;
			this.banner.append(line);
		}
		this.banner.classList.toggle("calm", Boolean(b.calm));
		this.pop(this.banner);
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
		const mode = this.app.mode;
		const match = this.app.match;
		// Behind the title screen there's no HUD: just the fight.
		this.root.classList.toggle("attract", mode === "attract");
		const who = [
			mode === "cinematic" ? "AI" : set.watch || mode === "attract" ? `AI · ${set.difficulty}` : "You",
			mode === "cinematic"
				? "AI"
				: set.opponent === "ai" || mode !== "training"
					? `AI · ${set.difficulty}`
					: `Dummy · ${set.opponent}`,
		];
		const left = this.app.timeLeft;
		const time = left === null ? "" : String(left);
		if (this.timer.textContent !== time) this.timer.textContent = time;
		this.timer.classList.toggle("low", left !== null && left <= 10);
		this.matchBanner(sim);
		for (const [i, s] of this.sides.entries()) {
			const label = who[i] as string;
			if (s.who.textContent !== label) s.who.textContent = label;
			const pips = match
				? "●".repeat(match.wins[i] ?? 0) + "○".repeat(Math.max(0, MATCH.roundsToWin - (match.wins[i] ?? 0)))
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

/** The banner for a match: the round being announced, "Fight!", how the round ended, who won. */
function bannerFor(app: App, sim: Sim): { text: string; sub?: string; calm?: boolean } | null {
	const m = app.match;
	if (!m) return null;
	if (m.phase === "intro") {
		if (m.call === "fight") return { text: "FIGHT!" };
		const deciding = m.wins[0] === MATCH.roundsToWin - 1 && m.wins[1] === MATCH.roundsToWin - 1;
		return { text: deciding ? "FINAL ROUND" : `ROUND ${m.round}`, calm: true };
	}
	if (m.phase === "fight") return m.clock < 0.6 ? { text: "FIGHT!" } : null;
	const last = m.last;
	if (!last) return null;
	if (m.phase === "roundOver" && m.clock < 1.7) {
		if (last.how === "ko") return { text: "K.O.", sub: last.perfect ? "PERFECT" : undefined };
		return { text: last.how === "time" ? "TIME UP" : "DRAW" };
	}
	if (m.decided && m.phase === "roundOver") {
		const lead = m.wins[0] === m.wins[1] ? null : m.wins[0] > m.wins[1] ? 0 : 1;
		return lead === null
			? { text: "DRAW", calm: true }
			: { text: `${sim.fighters[lead].def.name.toUpperCase()} WINS`, calm: true };
	}
	if (m.phase === "roundOver" && last.winner !== null) {
		return { text: `${sim.fighters[last.winner].def.name.toUpperCase()}`, sub: "takes the round", calm: true };
	}
	return null;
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
		want a throw to land. Caught? Tap I straight away to break free. Anyone sent flying into a wall that holds
		(the walls round the block always do) gets up dazed.</p>
		<table>${row("I J", "Grab › <b>Throw</b> (hip throw: over your back, they land behind you)")}${row("I K", "Grab › <b>Takedown</b> (slam them down in front of you, more damage)")}${row("I I", "Grab › <b>Hurl</b>: the throw let go far harder. Little damage in the open, but they go through walls, and every wall hurts: aim it at a building")}${row("I Space", "Grab › <b>Super hurl</b>, when your SUPER bar is full (it fills as you deal damage and as you take it; in training it's always full). You swing them round and let go at the far wall: they go through every building, car and crate on the way, each one hurting, hit the wall hardest of all, and get up dazed")}${row("→ I", "<b>Pounce</b> from 2–6 m away: leap at them and tackle them flat. Goes through a block; a strike or dodge stops it, and a miss leaves you sprawled")}${row("I at their feet", "<b>Leg smash</b> on a fallen opponent: smash them down behind you, then in front, then throw them away (once per knockdown)")}${row("I by a crate", "<b>Pick it up</b> (crates, bins, benches, fuel drums, and cars; Basalt can lift a van too), then J or K to throw it at them, I to set it down. They can block it or dodge it. A fuel drum blows up where it lands")}${row("I by a bystander", "<b>Pick them up</b> and throw them the same way: it leaves your opponent dazed where they stand")}</table>
		<h2>Power moves</h2>
		<p>You can walk while holding a charged strike. Charged strikes can still be parried, grabbed, or hit out of the wind-up. A stomp leaves you open as you get up.</p>
		<table>${row("hold J / K", "<b>Charge</b> any starter: up to double damage. Full power breaks a guard and knocks them down")}${row("U", "<b>Tear through</b>: a dash that goes straight through whatever is in the way, along the way you push (or the way you face). On the ground or in the air. A hole in a wall the size of you: the way out of a building, or into one. A car or a van is cut in two. Crates, bins and benches are sent flying, and so are the pieces of wall: any of it that hits your opponent hurts them, and so does the dash itself (a guard holds it). A moment's rest before the next")}${row("hold Shift + move", "<b>Sprint</b>: Shift dodges at once; keep it held with a direction pushed and you come out of the dodge at a sprint, more than half as fast again. The strike you land off the run (or the pounce, or a flying kick if you jump) hits harder the longer you ran: up to double damage after 2 s, and from 1½ s it knocks them off their feet")}${row("hold Space", "<b>Charged jump</b>: crouch, let go to leap. Height grows with the hold: 2 m at ½ s, 4 m at 1 s, 8 m at 2 s")}${row("air: hold Space", "<b>Glide</b>: once you're falling, hold Space to sink slowly and be carried the way you push")}${row("air: push at a wall", "<b>Wall-run</b>: jump at a building and keep pushing into its wall to run up it and over onto the roof. Space kicks off")}${row("air Shift", "<b>Stomp</b>: hold to hang and gather, let go to plunge. Power: 65% from the height you started at (most from 8 m), 35% from the hold (most at 1 s)")}</table>`;
}
