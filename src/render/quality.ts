/** How much drawing work to spend. Nothing here touches the simulation: every setting plays the same fight. */
export type QualityName = "low" | "medium" | "high";

export const QUALITY_NAMES: readonly QualityName[] = ["low", "medium", "high"];

export interface Quality {
	name: QualityName;
	/**
	 * The most screen pixels drawn per CSS pixel (sharp screens have 2 or 3). Under 1, the picture is drawn
	 * smaller than the page and scaled up to it: blurrier, and far less for the graphics card to do. (The HUD and
	 * menus are the page's own, and stay sharp.)
	 */
	pixelRatio: number;
	/** The most pixels it draws, however big the window is (see `pixelRatioFor`; and `FEWEST_PIXELS`, however small). */
	pixels: number;
	/** Width of the sun's shadow map in pixels. */
	shadowMap: number;
	/** What's drawn into it: everything, or only what's big (see src/render/shadows.ts). There's always a shadow. */
	shadows: "all" | "big";
	/** Ink outlines round heroes, cars and props. */
	outlines: boolean;
	/** The share of rain's streaks drawn, when it rains (fewer, each a little stronger: see `Rain.setShare`). */
	rain: number;
	/** The share of the clouds of dust off a building that comes down (each puff is a good part of the picture: see `CLOUDS`). */
	dust: number;
}

export const QUALITIES: Record<QualityName, Quality> = {
	// (Low was once drawn at the page's own size, as High is on most laptop screens, and saved a tenth of the
	// graphics card's time: three-quarters across and down is some 56% of the pixels.)
	low: {
		name: "low",
		pixelRatio: 0.75,
		pixels: 1920 * 1080,
		shadowMap: 1024,
		shadows: "big",
		outlines: false,
		rain: 0.35,
		dust: 0.4,
	},
	medium: {
		name: "medium",
		pixelRatio: 1.5,
		pixels: 2800 * 1575,
		shadowMap: 1024,
		shadows: "all",
		outlines: true,
		rain: 0.65,
		dust: 0.7,
	},
	high: {
		name: "high",
		pixelRatio: 2,
		pixels: 3840 * 2160,
		shadowMap: 2048,
		shadows: "all",
		outlines: true,
		rain: 1,
		dust: 1,
	},
};

/**
 * The fewest pixels worth drawing, on any setting, where the screen has them. (A phone's page is a small one, and its
 * screen three times as sharp: at three-quarters of the page the whole fight was 633 pixels across, and in blocks. This
 * is still well under what the next setting up draws on the smallest there are.)
 */
export const FEWEST_PIXELS = 300_000;

/**
 * How many pixels to draw across for each of the page's own, on a screen that has `screen` of them: the setting's, or
 * fewer in a window so big that it'd come to more than the setting draws at all, or more in one so small that there'd be
 * next to nothing of it. (A 4K screen's page can be as many pixels as the screen: without that, medium drew just as many
 * there as high did, and low more than high does on most.) `share`: only so much of that, but never fewer than low draws
 * (see `Optimiser`).
 */
export function pixelRatioFor(q: Quality, width: number, height: number, screen: number, share = 1): number {
	const page = Math.max(1, width * height);
	const wanted = Math.max(q.pixelRatio, Math.sqrt(FEWEST_PIXELS / page));
	const all = Math.min(screen, wanted, Math.sqrt(q.pixels / page));
	if (share >= 1) return all;
	return Math.min(all, Math.max(all * share, pixelRatioFor(QUALITIES.low, width, height, screen)));
}

/** What the player picked: one of the settings, or leave it to the game. */
export type QualityChoice = QualityName | "auto";

export const QUALITY_CHOICES: readonly QualityChoice[] = ["auto", "low", "medium", "high"];

/** Frames slower than this many milliseconds on the whole mean the machine isn't keeping up (about 46 a second). */
const TOO_SLOW = 21.5;
/** Slower than this (some 18 a second), and one setting down won't do: straight to the lowest. */
const FAR_TOO_SLOW = 55;
/**
 * How much of the game is looked at before deciding, in milliseconds, and how much is enough when it's far too slow.
 * (Counted in frames, a machine was left waiting the longer the slower it was: at six frames a second, for most of a
 * minute.)
 */
const WINDOW = 2500;
const SHORT_WINDOW = 1500;
/** The fewest frames to go by, however long they are. */
const FEWEST = 5;
/** How much is left alone at the start, and after a change, while it settles. */
const SETTLE = 750;
/**
 * A frame this long is a stall (a switched tab, a new fight being built), not the machine's speed; but more than so
 * many of them one after another are just that. (All of them were once let go by, so the slowest machines of all never
 * got any help.)
 */
const STALL = 200;
const STALLS = 3;
/** A step down has helped if frames then take no more than this share of what they did. */
const HELPED = 0.9;

/**
 * Picks the setting when it's left on auto: steps down whenever a couple of
 * seconds of frames are slow on the whole, all the way at once if they're far
 * too slow. If not even the lowest makes the frames come faster, something
 * other than the drawing is setting the pace (a browser held to 30 frames a
 * second to save power, a slow processor): it steps back up and leaves the
 * setting alone. It never otherwise steps up, so it can't flicker between two
 * settings; the next visit starts one above where this one ended (`startAt`).
 */
export class AutoQuality {
	level: QualityName;
	private readonly seen: number[] = [];
	/** How long the frames seen took together, and whether they've had their first look. */
	private time = 0;
	private looked = false;
	private settling = SETTLE;
	/** The long frames in a row so far, while they may be only a stall, and whether there have been too many for that. */
	private readonly held: number[] = [];
	private crawling = false;
	/** The setting stepped down from, and how long its frames took: to see whether the step helped. */
	private from: { level: QualityName; ms: number } | null = null;
	private done = false;
	private told: QualityName | null = null;

	/**
	 * @param start the setting to start on
	 * @param onFound told each setting that's been tried and kept, or come down to (for the next visit)
	 */
	constructor(
		start: QualityName = "high",
		private readonly onFound: (level: QualityName) => void = () => {},
	) {
		this.level = start;
	}

	/** Take one frame's real length in milliseconds. Returns the new setting when it changes. */
	frame(ms: number): QualityName | null {
		if (this.done || !(ms > 0)) return null;
		if (ms <= STALL) {
			this.crawling = false;
			this.held.length = 0;
		}
		if (ms <= STALL || this.crawling) return this.take(ms);
		this.held.push(ms);
		if (this.held.length <= STALLS) return null;
		// (One too many for a stall: that's how fast it goes, and the ones let go by count after all.)
		this.crawling = true;
		let to: QualityName | null = null;
		for (const late of this.held.splice(0)) to = this.take(late) ?? to;
		return to;
	}

	private take(ms: number): QualityName | null {
		if (this.settling > 0) {
			this.settling -= ms;
			return null;
		}
		this.seen.push(ms);
		this.time += ms;
		if (this.seen.length < FEWEST || this.time < (this.looked ? WINDOW : SHORT_WINDOW)) return null;
		const sorted = this.seen.slice().sort((a, b) => a - b);
		const median = sorted[sorted.length >> 1] as number;
		if (this.time < WINDOW && median <= FAR_TOO_SLOW) {
			this.looked = true;
			return null;
		}
		this.seen.length = 0;
		this.time = 0;
		this.looked = false;
		const from = this.from;
		const slow = median > TOO_SLOW;
		if (slow && from && median > from.ms * HELPED) {
			// No better for it. Medium needn't be (on a screen with no more pixels than the page has, it draws as many as
			// high does): the lowest is still worth a try. No better for that either: back up, and stop trying.
			if (this.level !== "low") return this.change("low");
			this.done = true;
			return this.change(from.level);
		}
		this.from = null;
		if (this.level === "low") this.done = true;
		if (!slow || this.level === "low") {
			this.tell();
			return null;
		}
		this.from = { level: this.level, ms: median };
		return this.change(this.level === "high" && median <= FAR_TOO_SLOW ? "medium" : "low");
	}

	private change(to: QualityName): QualityName {
		this.level = to;
		this.settling = SETTLE;
		this.tell();
		return to;
	}

	private tell(): void {
		if (this.told === this.level) return;
		this.told = this.level;
		this.onFound(this.level);
	}
}

/**
 * The setting to start on when it's left to the game: one above what the last visit came down to (it may have been
 * having a bad day), and never above `most` (all a small machine is started on).
 */
export function startAt(found: string | null, most: QualityName): QualityName {
	const last = QUALITY_NAMES.indexOf(found as QualityName);
	return last < 0 ? most : (QUALITY_NAMES[Math.min(last + 1, QUALITY_NAMES.indexOf(most))] as QualityName);
}
