import type { App } from "../app";
import { DIFFICULTIES, type Difficulty } from "../content/ai";
import type { FighterDef } from "../content/fighters";
import { MATCH } from "../match";

type Screen = "none" | "title" | "select" | "controls" | "pause" | "result";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** What to tell a player choosing between the heroes: one line, and three bars out of 5. */
const BLURB: Record<string, { line: string; speed: number; power: number; health: number }> = {
	Kestrel: { line: "Fast and light. Gets in first, and gets out again.", speed: 5, power: 3, health: 3 },
	Basalt: { line: "Hits harder, takes more, and can pick up a car.", speed: 3, power: 5, health: 5 },
};

const LEVEL_NOTE: Record<Difficulty, string> = {
	easy: "Slow to react, drops its combos. A good place to learn.",
	normal: "Blocks, punishes mistakes and uses the city.",
	hard: "Quick reactions, parries slow strikes, learns your habits fast.",
};

const CONTROLS: [string, string][] = [
	["W A S D", "Move"],
	["Space", "Jump (hold to leap higher, up to 8 m)"],
	["J / K", "Punch / kick (hold to charge; → or ← with it for other starters)"],
	["I", "Grab, then J throw or K takedown · → I pounce · by a crate: pick it up"],
	["L", "Block (tap just before a hit lands to parry)"],
	["Shift", "Dodge · in the air: stomp (hold for more power)"],
	["M", "Full move list"],
	["Esc", "Pause"],
];

/**
 * The game's menus, in plain HTML over the fight: title, choosing a fighter
 * and the AI's level, the pause menu, the controls, and the result of a
 * match. Buttons work with the mouse, or with W/S or the arrow keys and
 * Enter (or J).
 */
export class Menu {
	screen: Screen = "none";
	private readonly el: HTMLElement;
	private hero: 0 | 1 = 0;
	private level: Difficulty = "normal";
	/** Where "back" from the controls goes. */
	private controlsFrom: Screen = "title";
	private shownResult = false;
	/** Called when a button is pressed or the choice moves (for sounds). */
	onSound: ((what: "move" | "pick" | "back") => void) | null = null;
	/** Called to show or hide the full move list. */
	onMoveList: (() => void) | null = null;

	constructor(
		el: HTMLElement,
		private readonly app: App,
	) {
		this.el = el;
		this.level = app.settings.difficulty;
		el.addEventListener("click", (e) => {
			const b = (e.target as HTMLElement).closest("button");
			if (b?.dataset.do) this.act(b.dataset.do, b.dataset.arg);
		});
		window.addEventListener("keydown", (e) => this.key(e));
	}

	/** Is a menu up (so game keys should be left alone)? */
	get open(): boolean {
		return this.screen !== "none";
	}

	show(screen: Screen): void {
		this.screen = screen;
		this.el.hidden = screen === "none";
		this.el.dataset.screen = screen;
		this.el.innerHTML = this.html(screen);
		const first = this.el.querySelector<HTMLButtonElement>("button[data-first]") ?? this.el.querySelector("button");
		first?.focus();
	}

	/** Called every frame: brings up the result when a match ends. */
	update(): void {
		const m = this.app.match;
		if (m?.phase === "matchOver" && !this.shownResult) {
			this.shownResult = true;
			this.show("result");
		}
		if (m?.phase !== "matchOver") this.shownResult = false;
	}

	/** Esc: pause a fight, or go back a screen. */
	escape(): void {
		const mode = this.app.mode;
		if (this.screen === "none" && (mode === "match" || mode === "training")) {
			if (this.app.match?.phase === "matchOver") return;
			this.app.settings.paused = true;
			this.show("pause");
		} else if (this.screen === "pause") this.act("resume");
		else if (this.screen === "controls") this.act("back");
		else if (this.screen === "select") this.act("title");
	}

	private key(e: KeyboardEvent): void {
		if (!this.open || e.ctrlKey || e.metaKey || e.altKey) return;
		const buttons = [...this.el.querySelectorAll<HTMLButtonElement>("button")];
		const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
		const row = (b: HTMLButtonElement | undefined) => b?.dataset.row ?? "";
		const step = (by: number, sameRow: boolean) => {
			if (buttons.length === 0) return;
			let i = Math.max(0, at);
			for (let n = 0; n < buttons.length; n++) {
				i = (i + by + buttons.length) % buttons.length;
				const same = row(buttons[i]) === row(buttons[at]);
				if (at < 0 || same === sameRow) break;
			}
			buttons[i]?.focus();
			this.onSound?.("move");
		};
		if (e.code === "ArrowDown" || e.code === "KeyS") step(1, false);
		else if (e.code === "ArrowUp" || e.code === "KeyW") step(-1, false);
		else if (e.code === "ArrowRight" || e.code === "KeyD") step(1, true);
		else if (e.code === "ArrowLeft" || e.code === "KeyA") step(-1, true);
		else if (e.code === "KeyJ" && at >= 0) buttons[at]?.click();
		else return;
		e.preventDefault();
	}

	private act(what: string, arg?: string): void {
		const app = this.app;
		this.onSound?.(what === "back" || what === "title" ? "back" : "pick");
		switch (what) {
			case "select":
				this.show("select");
				break;
			case "hero":
				this.hero = Number(arg) === 1 ? 1 : 0;
				this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="hero"][data-arg="${this.hero}"]`)?.focus();
				break;
			case "level":
				this.level = (arg as Difficulty) ?? "normal";
				this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="level"][data-arg="${this.level}"]`)?.focus();
				break;
			case "fight":
				this.show("none");
				void app.startMatch(this.hero, this.level);
				break;
			case "rematch":
				this.show("none");
				void app.startMatch(app.playerHero, app.settings.difficulty);
				break;
			case "training":
				this.show("none");
				void app.startTraining();
				break;
			case "controls":
				this.controlsFrom = this.screen;
				this.show("controls");
				break;
			case "moves":
				this.onMoveList?.();
				break;
			case "back":
				this.show(this.controlsFrom);
				break;
			case "resume":
				app.settings.paused = false;
				this.show("none");
				break;
			case "sound":
			case "music": {
				app.settings[what] = !app.settings[what];
				localStorage.setItem(`fight.${what}`, app.settings[what] ? "on" : "off");
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="${what}"]`)?.focus();
				break;
			}
			case "title":
				this.show("title");
				void app.toTitle();
				break;
		}
	}

	private html(screen: Screen): string {
		const app = this.app;
		const btn = (
			label: string,
			action: string,
			opts: { arg?: string; first?: boolean; on?: boolean; row?: string } = {},
		) =>
			`<button data-do="${action}"${opts.arg !== undefined ? ` data-arg="${opts.arg}"` : ""}${opts.first ? " data-first" : ""}${opts.row ? ` data-row="${opts.row}"` : ""}${opts.on ? ' class="on"' : ""}>${label}</button>`;
		switch (screen) {
			case "title":
				return `<div class="menu-title"><h1>FIGHT<br><span>SIMULATOR</span></h1>
					<nav>${btn("Fight", "select", { first: true })}${btn("Training", "training")}${btn("Controls", "controls")}</nav>
					<p class="menu-hint">W S or ↑ ↓ to choose · Enter or J to pick</p></div>`;
			case "select": {
				const bar = (label: string, n: number) =>
					`<div class="stat"><span>${label}</span><i>${"<b></b>".repeat(n)}${"<s></s>".repeat(5 - n)}</i></div>`;
				const card = (def: FighterDef, i: number) => {
					const info = BLURB[def.name] ?? { line: "", speed: 3, power: 3, health: 3 };
					return `<button class="hero${this.hero === i ? " on" : ""}" data-do="hero" data-arg="${i}" data-row="hero" style="--c:${hex(def.look.primary)};--a:${hex(def.look.accent)}"${this.hero === i ? " data-first" : ""}>
						<strong>${def.name}</strong><em>${info.line}</em>
						${bar("Speed", info.speed)}${bar("Power", info.power)}${bar("Health", info.health)}</button>`;
				};
				return `<div class="menu-panel"><h2>Choose your fighter</h2>
					<div class="heroes">${app.fighterDefs.map(card).join("")}</div>
					<h2>Opponent</h2>
					<div class="levels">${DIFFICULTIES.map((d) => btn(d, "level", { arg: d, on: d === this.level, row: "level" })).join("")}</div>
					<p class="menu-note">${LEVEL_NOTE[this.level]} Best of ${MATCH.roundsToWin * 2 - 1} rounds, ${MATCH.roundSeconds} seconds each.</p>
					<nav class="row">${btn("Fight!", "fight", { row: "go" })}${btn("Back", "title", { row: "go" })}</nav></div>`;
			}
			case "controls":
				return `<div class="menu-panel"><h2>Controls</h2>
					<table>${CONTROLS.map(([k, v]) => `<tr><td class="keys">${k}</td><td>${v}</td></tr>`).join("")}</table>
					<p class="menu-note">A strike beats a grab, a block beats a strike, a grab beats a block. Two or more hits in a row pay a combo bonus.</p>
					<nav class="row">${btn("Back", "back", { first: true, row: "go" })}${btn("Full move list", "moves", { row: "go" })}</nav></div>`;
			case "pause":
				return `<div class="menu-panel narrow"><h2>Paused</h2>
					<nav>${btn("Resume", "resume", { first: true })}${btn("Controls", "controls")}${btn(
						`Sound: ${app.settings.sound ? "on" : "off"}`,
						"sound",
					)}${btn(`Music: ${app.settings.music ? "on" : "off"}`, "music")}${
						app.mode === "match" ? btn("Restart match", "rematch") : ""
					}${btn("Quit to title", "title")}</nav></div>`;
			case "result": {
				const m = app.match;
				if (!m) return "";
				const names = app.sim.fighters.map((f) => f.def.name);
				const head = m.winner === null ? "DRAW" : m.winner === 0 ? "YOU WIN" : "YOU LOSE";
				const rounds = m.results
					.map((r, i) => {
						const who = r.winner === null ? "Draw" : names[r.winner];
						const how = r.how === "ko" ? "knockout" : r.how === "time" ? "on time" : "time ran out";
						return `<tr><td class="keys">Round ${i + 1}</td><td>${who}${r.winner === null ? "" : ` · ${how}`}${r.perfect ? " · <b>perfect</b>" : ""}</td></tr>`;
					})
					.join("");
				return `<div class="menu-panel narrow result ${m.winner === 0 ? "won" : m.winner === 1 ? "lost" : ""}"><h1>${head}</h1>
					<p class="menu-note">${names[0]} ${m.wins[0]} – ${m.wins[1]} ${names[1]} · AI on ${app.settings.difficulty}</p>
					<table>${rounds}</table>
					<nav>${btn("Rematch", "rematch", { first: true })}${btn("Change fighter", "select")}${btn("Title", "title")}</nav></div>`;
			}
			default:
				return "";
		}
	}
}
