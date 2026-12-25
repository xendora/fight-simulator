import { handheld } from "../input/touchScreen";

/** What there may be to hold the picture sideways by (`lock`: not everywhere, and only with the whole screen). */
type Turning = ScreenOrientation & { lock?: (way: "landscape") => Promise<void> };

/**
 * A fight on a phone has the whole of its screen, held sideways: asked for from the tap that starts one, since a browser
 * will only do it for a press of something. Where it can't be had (an iPhone has neither), or it isn't allowed, nothing's
 * said, and nothing's lost by it.
 */
async function fillScreen(): Promise<void> {
	try {
		if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
		if (document.fullscreenElement) await (screen.orientation as Turning | undefined)?.lock?.("landscape");
	} catch {
		// (Not here, then.)
	}
}

/**
 * A finger on this is the game's, and nothing of what a phone would do with one: scrolling, zooming at two taps, going
 * back a page from the edge of the screen, or a magnifying glass or a menu at a long press. (A touch that was a long
 * time in getting here, on a slow machine, has been let through already: asked to stop it all the same, the browser
 * only complains in its console.)
 */
export function fingersOff(el: HTMLElement): void {
	el.addEventListener("touchstart", (e) => e.cancelable && e.preventDefault(), { passive: false });
}

/** Is there a page of our own in the browser's history for Back to go back from? */
let held = false;

/** A tap has begun a fight (or gone on with one): from here on it's a fight on a phone. */
export function intoFight(): void {
	if (!handheld()) return;
	void fillScreen();
	if (held) return;
	held = true;
	history.pushState(null, "");
}

/**
 * Back, on a phone, is a swipe in from the edge of the screen, which is where the thumbs are: in a fight it's the pause
 * button, and only from a menu does it leave the page, as anywhere. And whoever has left the full screen, by that or by
 * a swipe from the top, hasn't a thumb on anything.
 */
export function onLeaving(pause: () => void): void {
	window.addEventListener("popstate", () => {
		if (!held) return;
		held = false;
		pause();
	});
	document.addEventListener("fullscreenchange", () => {
		if (!document.fullscreenElement && handheld()) pause();
	});
}
