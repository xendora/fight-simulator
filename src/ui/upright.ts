import type { App } from "../app";
import { inHand } from "../input/inHand";
import { touchOnly } from "../input/touchScreen";
import { SIZE } from "./size";

/** Seconds a phone's sideways again before the fight goes on: long enough to have hold of it. */
const TURNED = 0.7;

/**
 * A phone held upright. A fight's played across the width of the picture, and there isn't that much of it: so it waits,
 * with one line saying what to do about it, and goes on by itself a moment after the phone's been turned. (The menus are
 * as good either way up.)
 */
export class Upright {
	/** Is the fight waiting for that? */
	waits = false;
	private turned = 0;

	constructor(
		private readonly el: HTMLElement,
		private readonly app: App,
	) {}

	/** Called every frame, with the real seconds since the last. */
	update(dt: number): void {
		const { app } = this;
		const wrong = innerHeight > innerWidth && innerWidth < SIZE.room[0] && (inHand() === "touch" || touchOnly());
		const fight = !app.human.inMenu && app.mode !== "attract";
		// (With a menu up it's the menu's to say whether it goes on.)
		if (!fight) this.waits = false;
		else if (wrong) {
			this.waits = true;
			this.turned = 0;
		} else if (this.waits) {
			this.turned += dt;
			if (this.turned >= TURNED) {
				this.waits = false;
				app.settings.paused = false;
			}
		}
		if (this.waits) app.settings.paused = true;
		const said = this.waits && wrong;
		if (this.el.hidden === said) this.el.hidden = !said;
	}
}
