import type { LookName } from "../content/looks";
import type { Picture } from "./picture";

/**
 * Painting the game's textures before they're wanted, and not on the page's own thread. It's seconds of work, and with
 * nowhere else to do it the player sat through every one of them, on every visit. Now a few workers (studio.ts) start on
 * it as the page opens, while the game itself is still being fetched; and what they've painted is kept for the next visit
 * (store.ts), which then only has to read it.
 *
 * A view asks for what it wants by name (`painted`), and says how to paint it: if it's there it's handed over, and
 * otherwise it's painted there and then. So nothing here has to work for the game to: with no workers, or with any of
 * them gone wrong, it only takes longer.
 *
 * What's painted ahead is in `WANTED`; how each is painted, in catalogue.ts, which nothing on the page has any need of.
 */

/** What each look has painted ahead, the longest to paint first (so they're dealt out evenly). */
export const WANTED: Readonly<Record<LookName, readonly string[]>> = {
	gritty: [
		"body diamond",
		"body chevron",
		"body star",
		"street mask",
		"rubble",
		"street insets",
		"fabrics",
		"walls brick:0",
		"walls brick:1",
		"walls brick:2",
		"walls glass:0",
		"walls glass:1",
		"walls stucco:0",
		"walls stucco:1",
		"walls concrete:0",
		"surface concrete",
		"wall detail",
		"wall fracture",
		"surface brick",
		"suit rib",
		"surface wood",
		"suit wounds",
		"suit grime",
		"surface granite",
		"surface rust",
		"suit weave",
		"suit paint",
		"surface paint",
		"suit leather",
		"suit grip",
		"suit cloth",
		"surface cloth",
		"surface rubber",
		"suit rubber",
	],
	comic: ["walls brick", "walls stucco", "walls concrete", "walls glass"],
};

/** What a worker is asked for, and what it answers for each of them (no pictures: it couldn't). */
export interface Order {
	names: readonly string[];
	/** Throw out what an older build of the game kept. */
	tidy: boolean;
}
export interface Done {
	name: string;
	pictures: Picture[] | null;
	/** Had from the last visit, not painted. */
	kept: boolean;
}

/** How many workers there are at most. (Each has the game's painting to read in: more would be no quicker.) */
const WORKERS = 3;
/** Seconds with nothing arriving before the page stops waiting, and paints what's missing itself. */
const PATIENCE = 20;

const ready = new Map<string, Picture[]>();
const wanted = new Set<string>();
/** Told as each comes, or is given up. */
const waiting = new Set<() => void>();

/** Where each picture came from: `ahead`, painted by a worker; `kept`, from the last visit; `here`, on the page's thread. */
export const paintedBy = { ahead: [] as string[], kept: [] as string[], here: [] as string[] };

/** A picture the views need: what was painted ahead under that name, or else `paint`ed now. (It's handed over once.) */
export function painted(name: string, paint: () => Picture[]): Picture[] {
	const there = ready.get(name);
	if (there) {
		ready.delete(name);
		return there;
	}
	paintedBy.here.push(name);
	return paint();
}

function settled(name: string): void {
	if (!wanted.delete(name)) return;
	for (const tell of waiting) tell();
}

/** Have a look's pictures painted ahead. Called once, as soon as there's a page. */
export function paintAhead(look: LookName, names: readonly string[] = WANTED[look]): void {
	const count = Math.min(WORKERS, Math.max(1, (navigator.hardwareConcurrency ?? 4) - 1), names.length);
	for (let k = 0; k < count; k++) {
		const hand = names.filter((_, i) => i % count === k);
		for (const name of hand) wanted.add(name);
		const givenUp = () => {
			for (const name of hand) settled(name);
		};
		try {
			const worker = new Worker(new URL("./studio.ts", import.meta.url), { type: "module" });
			worker.onmessage = ({ data }: MessageEvent<Done>) => {
				if (data.pictures && wanted.has(data.name)) {
					ready.set(data.name, data.pictures);
					paintedBy[data.kept ? "kept" : "ahead"].push(data.name);
				}
				settled(data.name);
			};
			worker.onerror = givenUp;
			worker.onmessageerror = givenUp;
			worker.postMessage({ names: hand, tidy: k === 0 } satisfies Order);
		} catch {
			givenUp();
		}
	}
}

/**
 * Once everything asked for has come (or it's clear that it won't: what's missing is then painted as it's wanted). `so`
 * is told how much of it there is, 0 to 1, as it comes.
 */
export function paintingsReady(so: (share: number) => void = () => {}): Promise<void> {
	const all = wanted.size;
	return new Promise((resolve) => {
		let patience: ReturnType<typeof setTimeout> | undefined;
		const enough = () => {
			clearTimeout(patience);
			waiting.delete(look);
			wanted.clear();
			resolve();
		};
		const look = () => {
			so(all > 0 ? 1 - wanted.size / all : 1);
			clearTimeout(patience);
			if (wanted.size === 0) enough();
			else patience = setTimeout(enough, PATIENCE * 1000);
		};
		waiting.add(look);
		look();
	});
}
