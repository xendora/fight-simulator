import { CATALOGUE } from "./catalogue";
import type { Done, Order } from "./easel";
import { type Carried, canvasesTold, carried } from "./picture";
import { openStore } from "./store";

/**
 * A painter, in a worker of its own: it's told what to paint, and sends each picture back as it's done, or as it finds it
 * kept from the last visit. When it has done them all, and what it painted is kept in its turn, it goes.
 */
const studio = self as unknown as {
	onmessage: ((order: MessageEvent<Order>) => void) | null;
	postMessage(done: Done, handed: Transferable[]): void;
	close(): void;
	location: Location;
};

/** The build that painted something: this script's name has a mark of all that's in it. (On the development server it hasn't, and nothing's kept.) */
const build = /-([\w-]{8})\.js$/.exec(studio.location.pathname)?.[1] ?? null;

studio.onmessage = async ({ data: { names, tidy } }) => {
	const store = await openStore(build);
	const told = canvasesTold();
	for (const name of names) {
		let pictures: Carried[] | null = (await store?.take(name)) ?? null;
		const kept = pictures !== null;
		const painting = CATALOGUE.get(name);
		if (!pictures && painting && (told || !painting.canvas)) {
			try {
				pictures = painting.paint().map(carried);
				store?.keep(name, pictures);
			} catch {
				pictures = null;
			}
		}
		// (Handed over, not copied.)
		studio.postMessage({ name, pictures, kept }, pictures?.map((p) => p.texels.buffer) ?? []);
	}
	await store?.finish(tidy);
	studio.close();
};
