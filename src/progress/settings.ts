/**
 * Settings, and whatever else is kept between visits, in the browser's local storage: through these, never directly, since
 * it can be missing, blocked or full. (Apart from the profile, so that the page's first script can read one too.)
 */

/** The few calls of `localStorage` used, so tests can hand in their own. */
export interface Store {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

/** Local storage if the browser lets us have it (a private window, or a blocked one, may not). */
export function browserStore(): Store | null {
	try {
		const s = globalThis.localStorage;
		if (!s) return null;
		const probe = "fight.probe";
		s.setItem(probe, "1");
		s.removeItem(probe);
		return s;
	} catch {
		return null;
	}
}

/** Read a setting, or null if storage isn't there or won't say. */
export function readSetting(store: Store | null, key: string): string | null {
	try {
		return store?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

/** Write a setting; quietly nothing if storage isn't there or is full. */
export function writeSetting(store: Store | null, key: string, value: string): boolean {
	try {
		store?.setItem(key, value);
		return store !== null;
	} catch {
		return false;
	}
}
