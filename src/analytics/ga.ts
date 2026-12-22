import { readSetting, type Store, writeSetting } from "../progress/profile";
import type { Params, Send } from "./tracker";

/**
 * Google Analytics 4, where the figures go (see `tracker.ts` for what they
 * are). Nothing of it is in the page until a measurement ID is built in
 * (`VITE_GA_ID`, set where the game is published: see `pages.yml`), so the
 * game run from source, the tests and anyone's fork send nothing. Its script
 * is fetched only after the game has started, and only if the player hasn't
 * said no.
 */

/** The measurement ID this build was given ("G-XXXXXXXXXX"), or null for none. */
export function measurementId(given: unknown = import.meta.env.VITE_GA_ID): string | null {
	return typeof given === "string" && /^G-[A-Z0-9]{4,}$/.test(given) ? given : null;
}

/** Where the player's choice is kept ("on" or "off"). */
export const STATS_KEY = "fight.stats";

/** Whether the browser asks, for its user, not to be tracked. */
export function asksNotTo(nav: { globalPrivacyControl?: unknown; doNotTrack?: unknown } = navigator): boolean {
	return nav.globalPrivacyControl === true || nav.doNotTrack === "1";
}

/** What the page needs of the browser to send anything: handed in, so a test can stand in for it. */
export interface Page {
	/** Add Google's script to the page. */
	load(src: string): void;
	/** The window's own properties: Google's script reads `dataLayer`, and `ga-disable-<id>` to send nothing. */
	globals: Record<string, unknown>;
}

const browserPage = (): Page => ({
	load: (src) => {
		const s = document.createElement("script");
		s.async = true;
		s.src = src;
		document.head.append(s);
	},
	globals: window as unknown as Record<string, unknown>,
});

/**
 * The player's figures, sent or not as they choose (Options). On unless they've said otherwise, or their browser
 * asks for them not to be tracked.
 */
export class Usage {
	on: boolean;
	private loaded = false;

	constructor(
		readonly id: string,
		private readonly store: Store | null,
		private readonly page: Page = browserPage(),
		asked: boolean = asksNotTo(),
	) {
		const chosen = readSetting(store, STATS_KEY);
		this.on = chosen ? chosen === "on" : !asked;
		this.apply();
	}

	/** The player's choice, kept. */
	set(on: boolean): void {
		this.on = on;
		writeSetting(this.store, STATS_KEY, on ? "on" : "off");
		this.apply();
	}

	/** An event, if they're being sent. */
	readonly send: Send = (event: string, params: Params) => {
		if (this.on) this.gtag("event", event, params);
	};

	private apply(): void {
		// (Google's own switch: with it set, its script sends nothing and keeps nothing.)
		this.page.globals[`ga-disable-${this.id}`] = !this.on;
		if (!this.on || this.loaded) return;
		this.loaded = true;
		// Only how the game is used is measured: nothing for advertising, ever.
		this.gtag("consent", "default", {
			ad_storage: "denied",
			ad_user_data: "denied",
			ad_personalization: "denied",
			analytics_storage: "granted",
		});
		this.gtag("js", new Date());
		this.gtag("config", this.id, { allow_google_signals: false, allow_ad_personalization_signals: false });
		this.page.load(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(this.id)}`);
	}

	/** Google's queue: its script takes each entry as the arguments of a call, so that is what is pushed. */
	private gtag(..._call: unknown[]): void {
		const g = this.page.globals;
		const layer = Array.isArray(g.dataLayer) ? g.dataLayer : [];
		g.dataLayer = layer;
		// biome-ignore lint/complexity/noArguments: gtag.js reads only `arguments` objects from its queue, not arrays
		layer.push(arguments);
	}
}
