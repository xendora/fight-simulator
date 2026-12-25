import type { App } from "../app";
import { inHand } from "../input/inHand";
import { keyFor, keysVersion } from "../input/keyboard";
import { fromWhere } from "./fightsScreen";

/**
 * Along the foot of the picture, in watching a fight again: that it's no fight of now, where it's being watched from, and
 * which buttons do anything.
 */
export class WatchTag {
	private readonly el: HTMLElement;
	private at = "";

	constructor(
		root: HTMLElement,
		private readonly app: App,
	) {
		this.el = document.createElement("div");
		this.el.className = "hud-keys hud-watch";
		this.el.hidden = true;
		this.el.addEventListener("click", (e) => {
			if (!(e.target as HTMLElement).closest("button")) return;
			app.watchNext();
			app.human.byTouch();
		});
		root.append(this.el);
	}

	/** Called every frame. */
	update(): void {
		const run = this.app.watching;
		// (Not over the end of it, which has words of its own.)
		const on = run !== null && !run.over && !this.app.match?.decided;
		if (this.el.hidden === on) this.el.hidden = !on;
		if (!on) return;
		const at = `${run.from} ${run.at} ${keysVersion}`;
		if (this.at === at) return;
		this.at = at;
		const key = (k: string, what: string) => `<span class="hud-key"><kbd>${k}</kbd> ${what}</span>`;
		// (On a touch screen it's a button itself, and the rest is the pause button's.)
		const does =
			inHand() === "touch"
				? '<button type="button">Next view</button>'
				: `${key(keyFor("Punch"), "Next view")}${key(keyFor("pause"), "More")}`;
		this.el.innerHTML = `<span><b>Replay</b> · ${fromWhere(run.from, run.tape)}</span>${does}`;
	}
}
