import type { Carried } from "./picture";

/**
 * Where what's been painted is kept from one visit to the next: the browser's own database, under the name of the build
 * that painted it (another build may paint it differently, so it's never handed another's). It's only ever a help: a
 * browser that hasn't got one, or won't open it, or has no room, has it painted again.
 */
const NAME = "fight.paintings";
const SHELF = "paintings";
/** Seconds a question may take before it's done without. (There are browsers whose database now and then never answers.) */
const PATIENCE = 2;
/** And seconds it's given to write everything down, with nobody waiting for it. */
const WRITING = 60;

export interface Store {
	/** What's kept under a name, or null. */
	take(name: string): Promise<Carried[] | null>;
	/** Keep it (as it is now: it can be handed on at once). */
	keep(name: string, pictures: readonly Carried[]): void;
	/** Once all that was put in it is there. `tidy`: and throw out what other builds left. */
	finish(tidy: boolean): Promise<void>;
}

/** What a request comes to; or an error, if it fails or never comes. */
function answer<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const late = setTimeout(() => reject(new Error("the database never answered")), PATIENCE * 1000);
		request.onsuccess = () => {
			clearTimeout(late);
			resolve(request.result);
		};
		request.onerror = () => {
			clearTimeout(late);
			reject(request.error);
		};
	});
}

/** Open the store for a build of the game (null: none, or it can't be). */
export async function openStore(build: string | null): Promise<Store | null> {
	if (!build || typeof indexedDB === "undefined") return null;
	let db: IDBDatabase;
	try {
		const opening = indexedDB.open(NAME, 1);
		opening.onupgradeneeded = () => opening.result.createObjectStore(SHELF);
		db = await answer(opening);
	} catch {
		return null;
	}
	const shelf = (mode: IDBTransactionMode) => db.transaction(SHELF, mode).objectStore(SHELF);
	let putting: Promise<unknown>[] = [];
	return {
		async take(name) {
			try {
				const there = (await answer(shelf("readonly").get([build, name]))) as Carried[] | undefined;
				return there ?? null;
			} catch {
				return null;
			}
		},
		keep(name, pictures) {
			try {
				const page = db.transaction(SHELF, "readwrite");
				// (Copied as it's put in, before this returns.)
				page.objectStore(SHELF).put(pictures, [build, name]);
				// (With no room for it, it's undone, and it isn't kept.)
				putting.push(
					new Promise((written) => {
						page.oncomplete = written;
						page.onabort = written;
					}),
				);
			} catch {
				// It has been closed: it isn't kept.
			}
		},
		async finish(tidy) {
			await Promise.race([Promise.all(putting), new Promise((late) => setTimeout(late, WRITING * 1000))]);
			putting = [];
			try {
				if (tidy) {
					const old = (await answer(shelf("readonly").getAllKeys())).filter((k) => !Array.isArray(k) || k[0] !== build);
					for (const key of old) await answer(shelf("readwrite").delete(key));
				}
				db.close();
			} catch {
				// Left as it is, for another visit.
			}
		},
	};
}
