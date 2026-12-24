import { REPLAYS } from "../content/replays";
import { readSetting, type Store, writeSetting } from "../progress/settings";

/** A fight on the shelf: all of it, as text (see tape.ts). */
export interface Shelved {
	readonly text: string;
	/** The player has said to keep it: it doesn't go as others come. */
	readonly kept: boolean;
	/** It's somebody else's: it came by a link. */
	readonly sent: boolean;
}

const SHELF_KEY = "fight.fights";

/** How they're stored: the text of each, and a letter for what's true of it. */
type Stored = [text: string, how: string];

function readShelf(text: string | null): Shelved[] | null {
	try {
		const all: unknown = JSON.parse(text ?? "[]");
		if (!Array.isArray(all)) return null;
		return all.flatMap((s: unknown) => {
			const [fight, how] = Array.isArray(s) ? (s as Stored) : [];
			if (typeof fight !== "string" || typeof how !== "string") return [];
			return [{ text: fight, kept: how.includes("k"), sent: how.includes("s") }];
		});
	} catch {
		return null;
	}
}
const written = (all: readonly Shelved[]): string =>
	JSON.stringify(all.map((s): Stored => [s.text, `${s.kept ? "k" : ""}${s.sent ? "s" : ""}`]));

/**
 * The player's last fights, the latest first, and any they've said to keep: in the browser's own storage, apart from
 * their profile (there's far more in a fight than in everything else that's kept, and nothing's lost if one won't fit).
 */
export class Shelf {
	/** What's on it, for this visit: where there's no storage, or it's full, that's all there is. */
	private here: Shelved[];

	constructor(private readonly store: Store | null) {
		this.here = readShelf(readSetting(store, SHELF_KEY)) ?? [];
	}

	get fights(): readonly Shelved[] {
		return this.here;
	}

	find(text: string): Shelved | undefined {
		return this.here.find((s) => s.text === text);
	}

	/** Put a fight on it, as the latest of them. */
	put(text: string, sent = false): void {
		this.change((all) => [all.find((s) => s.text === text) ?? { text, kept: false, sent }, ...without(all, text)]);
	}

	/** Keep one, or not after all. False if there are as many kept already as there's room for. */
	keep(text: string, kept: boolean): boolean {
		this.again();
		if (kept && this.here.filter((s) => s.kept && s.text !== text).length >= REPLAYS.kept) return false;
		this.change((all) => all.map((s) => (s.text === text ? { ...s, kept } : s)));
		return true;
	}

	/** Take one off it. */
	drop(text: string): void {
		this.change((all) => without(all, text));
	}

	/** As it is now: another tab may have been played in since. */
	private again(): void {
		const now = readSetting(this.store, SHELF_KEY);
		if (now !== null) this.here = readShelf(now) ?? this.here;
	}

	private change(how: (all: readonly Shelved[]) => Shelved[]): void {
		this.again();
		let others = 0;
		// (The last so many of those they haven't said to keep.)
		this.here = how(this.here).filter((s) => s.kept || ++others <= REPLAYS.last);
		// With no room for them all, those that would have gone first do: as many as it takes.
		let fits = this.here;
		while (!writeSetting(this.store, SHELF_KEY, written(fits)) && this.store) {
			const last = fits.map((s) => s.kept).lastIndexOf(false);
			if (last < 1) break;
			fits = fits.filter((_, i) => i !== last);
		}
	}
}

const without = (all: readonly Shelved[], text: string) => all.filter((s) => s.text !== text);
