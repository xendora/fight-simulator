import { handheld } from "../input/touchScreen";

/** What there may be to keep Esc for the page by, with the whole screen had (not in every browser). */
type Keeping = Navigator & { keyboard?: { lock?: (keys: string[]) => Promise<void> } };

/** Can the whole screen be had, and is it theirs to ask for? (On a phone every fight has it, asked for or not: `intoFight`.) */
export const offersWholeScreen = (): boolean => document.fullscreenEnabled === true && !handheld();

/**
 * Give the game the whole of the screen. A browser will only do it for a press of something, and may not at all: then
 * nothing's said, and nothing's lost by it. Says whether it has it.
 */
export async function wholeScreen(): Promise<boolean> {
	try {
		if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
	} catch {
		// (Not here, then.)
	}
	return document.fullscreenElement !== null;
}

/**
 * "Fullscreen" is on, and a fight's begun, or gone on with (or it has only just been turned on). Esc is the browser's way
 * out of the whole screen, and the game's pause: where it can be kept for the game it pauses, and held down it's the way
 * out. Anywhere else it does both (see `onLeaving`), and going on with the fight has the whole screen again.
 */
export async function fillScreen(): Promise<void> {
	// (With nothing just pressed it would only be refused, and the browser say so in its console.)
	if (!offersWholeScreen() || navigator.userActivation?.isActive === false) return;
	if (!(await wholeScreen())) return;
	try {
		await (navigator as Keeping).keyboard?.lock?.(["Escape"]);
	} catch {
		// (Esc leaves it, then.)
	}
}

/** Back in its window. */
export async function backInWindow(): Promise<void> {
	try {
		if (document.fullscreenElement) await document.exitFullscreen();
	} catch {
		// (It had gone already.)
	}
}
