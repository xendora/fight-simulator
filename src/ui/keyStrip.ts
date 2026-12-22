import type { App } from "../app";
import { type Action, keyFor, keysVersion } from "../input/keyboard";
import type { Keeper } from "../progress/keeper";
import { Button } from "../sim/input";

/** What a fight is fought with, in the order it's shown: the power icons say the rest. */
const MAIN = ["Punch", "Kick", "Grab", "Block", "Jump", "Dodge"] as const satisfies readonly Action[];
/** It's there for a player's first few fights, and no more. */
const FIRST_FIGHTS = 5;

/**
 * Which key is which, along the foot of the picture, for somebody who has only just come: the six a fight is fought
 * with, each there until it has been used once, and then gone for good (`Profile.tried`).
 */
export class KeyStrip {
	private readonly el: HTMLElement;
	private keys: HTMLElement[] = [];
	private keysAt = -1;

	constructor(
		root: HTMLElement,
		private readonly app: App,
		private readonly keeper: Keeper,
	) {
		this.el = document.createElement("div");
		this.el.className = "hud-keys";
		this.el.hidden = true;
		root.append(this.el);
	}

	/** Is it for this player, in this fight, now? (The lessons and the trials say what to press themselves.) */
	private get wanted(): boolean {
		const { app, keeper } = this;
		if (!app.theirs || (app.mode !== "match" && app.mode !== "training")) return false;
		if (keeper.profile.last.begun > FIRST_FIGHTS || app.sim.fighters.some((f) => f.koed)) return false;
		return app.match?.phase !== "roundOver" && MAIN.some((a) => !keeper.profile.tried.includes(a));
	}

	/** Called every frame. */
	update(): void {
		const { app, keeper } = this;
		// (Pressed with a fight on, a key's been used, in a lesson as much as anywhere. Between rounds it's for the next.)
		const pressed = app.takePresses();
		if (pressed && (app.match?.phase ?? "fight") === "fight")
			for (const a of MAIN) if (pressed & Button[a]) keeper.used(a);
		const on = this.wanted;
		if (this.el.hidden === on) this.el.hidden = !on;
		if (!on) return;
		if (this.keysAt !== keysVersion) {
			this.keysAt = keysVersion;
			this.el.innerHTML = MAIN.map((a) => `<span class="hud-key"><kbd>${keyFor(a)}</kbd> ${a}</span>`).join("");
			this.keys = [...this.el.querySelectorAll<HTMLElement>(".hud-key")];
		}
		for (const [i, key] of this.keys.entries()) {
			const used = keeper.profile.tried.includes(MAIN[i] as Action);
			if (key.classList.contains("used") !== used) key.classList.toggle("used", used);
		}
	}
}
