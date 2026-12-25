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
 * And what's only wanted in some fights (an opponent's gear) is asked for once there might be one (`paintSoon`), and waited
 * for as that's built (`paintedSoon`).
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

/**
 * Where each picture came from: `ahead`, painted by a worker; `kept`, from the last visit; `here`, on the page's thread; and
 * `soon`, whichever way it came, not wanted till later on.
 */
export const paintedBy = {
	ahead: [] as string[],
	kept: [] as string[],
	here: [] as string[],
	soon: [] as string[],
};

/** A picture the views need: what was painted ahead under that name, or else `paint`ed now. (It's handed over once.) */
export function painted(name: string, paint: () => Picture[]): Picture[] {
	const there = ready.get(name);
	if (there) {
		ready.delete(name);
		return there;
	}
	paintedBy.here.push(name);
	// (On its way after all: it isn't waited for.)
	coming.get(name)?.over();
	coming.delete(name);
	return paint();
}

function settled(name: string): void {
	if (!wanted.delete(name)) return;
	for (const tell of waiting) tell();
}

/**
 * A painter with these to paint. `got` is told of each as it comes, and `over` that it's done with, however it went: that
 * one, or all of those that are left.
 */
function painter(order: Order, got: (done: Done, pictures: Picture[]) => void, over: (name: string) => void): void {
	const givenUp = () => {
		for (const name of order.names) over(name);
	};
	try {
		const worker = new Worker(new URL("./studio.ts", import.meta.url), { type: "module" });
		worker.onmessage = ({ data }: MessageEvent<Done>) => {
			if (data.pictures) got(data, data.pictures);
			over(data.name);
		};
		worker.onerror = givenUp;
		worker.onmessageerror = givenUp;
		worker.postMessage(order);
	} catch {
		givenUp();
	}
}

/** Have a look's pictures painted ahead. Called once, as soon as there's a page. */
export function paintAhead(look: LookName, names: readonly string[] = WANTED[look]): void {
	const count = Math.min(WORKERS, Math.max(1, (navigator.hardwareConcurrency ?? 4) - 1), names.length);
	for (let k = 0; k < count; k++) {
		const hand = names.filter((_, i) => i % count === k);
		for (const name of hand) wanted.add(name);
		const got = ({ name, kept }: Done, pictures: Picture[]) => {
			if (!wanted.has(name)) return;
			ready.set(name, pictures);
			paintedBy[kept ? "kept" : "ahead"].push(name);
		};
		painter({ names: hand, tidy: k === 0 }, got, settled);
	}
}

/** What's been asked for since, and is still to come; and all that ever was, which nobody asks for twice. */
const coming = new Map<string, { here: Promise<void>; over: () => void }>();
const asked = new Set<string>();

/** Have these painted meanwhile, in this order: they'll be wanted before long. (Any that have been asked for already are let be.) */
export function paintSoon(names: readonly string[]): void {
	const fresh = names.filter((name) => !asked.has(name));
	if (fresh.length === 0) return;
	for (const name of fresh) {
		asked.add(name);
		let over = () => {};
		const here = new Promise<void>((so) => {
			over = so;
		});
		coming.set(name, { here, over });
	}
	const over = (name: string) => {
		coming.get(name)?.over();
		coming.delete(name);
	};
	const got = ({ name }: Done, pictures: Picture[]) => {
		// (Not if it's been painted here, for want of it.)
		if (!coming.has(name)) return;
		ready.set(name, pictures);
		paintedBy.soon.push(name);
	};
	painter({ names: fresh, tidy: false }, got, over);
}

/** Once these have come, or it's clear that they won't: whoever asks for one then has it painted there and then. */
export async function paintedSoon(names: readonly string[]): Promise<void> {
	paintSoon(names);
	const all = Promise.all(names.map((name) => coming.get(name)?.here));
	let patience: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([
		all,
		new Promise((late) => {
			patience = setTimeout(late, PATIENCE * 1000);
		}),
	]);
	clearTimeout(patience);
	for (const name of names) coming.delete(name);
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
