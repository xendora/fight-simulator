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
	/** Width of the sun's shadow map in pixels; 0 for no shadows. */
	shadowMap: number;
	/** Ink outlines round heroes, cars and props. */
	outlines: boolean;
	/** The share of rain's streaks drawn, when it rains (fewer, each a little stronger: see `Rain.setShare`). */
	rain: number;
}

export const QUALITIES: Record<QualityName, Quality> = {
	// (Low was once drawn at the page's own size, as High is on most laptop screens, and saved a tenth of the
	// graphics card's time: three-quarters across and down is some 56% of the pixels.)
	low: { name: "low", pixelRatio: 0.75, shadowMap: 0, outlines: false, rain: 0.35 },
	medium: { name: "medium", pixelRatio: 1.5, shadowMap: 1024, outlines: true, rain: 0.65 },
	high: { name: "high", pixelRatio: 2, shadowMap: 2048, outlines: true, rain: 1 },
};

/** What the player picked: one of the settings, or leave it to the game. */
export type QualityChoice = QualityName | "auto";

export const QUALITY_CHOICES: readonly QualityChoice[] = ["auto", "low", "medium", "high"];

/** Frames slower than this many milliseconds on the whole mean the machine isn't keeping up (about 46 a second). */
const TOO_SLOW = 21.5;
/** Frames looked at before deciding, and frames left alone after a change while it settles. */
const WINDOW = 120;
const SETTLE = 45;
/** A frame this long is a stall (a switched tab, a new fight being built), not the machine's speed. */
const STALL = 200;
/** A step down has helped if frames then take no more than this share of what they did. */
const HELPED = 0.9;

/**
 * Picks the setting when it's left on auto: starts high and steps down
 * whenever two seconds of frames are slow on the whole. If a step down
 * doesn't make the frames come faster, something other than the drawing is
 * setting the pace (a browser held to 30 frames a second to save power, a
 * slow processor): it steps back up and leaves the setting alone. It never
 * otherwise steps up, so it can't flicker between two settings; the next
 * visit starts high again.
 */
export class AutoQuality {
	level: QualityName;
	private readonly seen: number[] = [];
	private settling = SETTLE;
	/** The setting just stepped down from, and how long its frames took: to see whether the step helped. */
	private from: { level: QualityName; ms: number } | null = null;
	private done = false;

	constructor(start: QualityName = "high") {
		this.level = start;
	}

	/** Take one frame's real length in milliseconds. Returns the new setting when it changes. */
	frame(ms: number): QualityName | null {
		if (this.done || !(ms > 0) || ms > STALL) return null;
		if (this.settling > 0) {
			this.settling--;
			return null;
		}
		this.seen.push(ms);
		if (this.seen.length < WINDOW) return null;
		const sorted = this.seen.slice().sort((a, b) => a - b);
		const median = sorted[sorted.length >> 1] as number;
		this.seen.length = 0;
		const from = this.from;
		this.from = null;
		if (from && median > from.ms * HELPED) {
			// No better for it: back up, and stop trying.
			this.level = from.level;
			this.done = true;
			return this.level;
		}
		if (this.level === "low") this.done = true;
		if (median <= TOO_SLOW || this.level === "low") return null;
		this.from = { level: this.level, ms: median };
		this.level = this.level === "high" ? "medium" : "low";
		this.settling = SETTLE;
		return this.level;
	}
}
