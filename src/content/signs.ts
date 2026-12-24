/**
 * The signs on the city's shops: a board over the door with the shop's name, and on some a sign running down the
 * front, its letters one over another. Only to look at: the simulation never reads them. They're painted onto
 * the wall (`signNodes` in src/render/facade.ts; where on it is `signPlans` in src/render/signPlans.ts), so they
 * break with it, and their letters light up as the street lamps do (`WEATHER.lamps`), a little by day.
 *
 * Every sign is flat on its wall: painted, it's in nobody's way and costs next to nothing. What does stand out from
 * a front (awnings, air conditioners, drainpipes: content/outside.ts) hangs clear of them.
 */
export interface SignDef {
	/** The board's words. */
	text: string;
	/** Its paint, and its letters' (which light). */
	board: number;
	ink: number;
	/** A lit box: its board lights, and its letters stay dark. (Otherwise the letters light, and need a pale ink.) */
	box?: boolean;
	/** Letters with serifs (a bank, a bookshop), or plain heavy ones. */
	serif?: boolean;
	/** A sign down the front too, with these letters. */
	down?: string;
}

/** By building name (see `cityArena`). */
export const SIGNS: Readonly<Record<string, SignDef>> = {
	"Corner shop": { text: "CORNER SHOP", board: 0x22344a, ink: 0xf2e6c8, down: "OPEN" },
	Kiosk: { text: "KIOSK", board: 0x2f4a3a, ink: 0xe8d8a8 },
	Bookshop: { text: "BOOKS", board: 0x5a2a22, ink: 0xf0e2c0, serif: true },
	Diner: { text: "DINER", board: 0x8a2a2a, ink: 0xfff2d8, down: "EAT" },
	Bank: { text: "BANK", board: 0x3a3a38, ink: 0xd8d2c0, serif: true },
	Hotel: { text: "HOTEL", board: 0x1c2430, ink: 0xffcf6a, down: "HOTEL" },
	"Petrol station": { text: "FUEL", board: 0x1e4a8a, ink: 0xffe14a },
	Newsstand: { text: "NEWS", board: 0xc8b040, ink: 0x1a1a1a, box: true },
	Warehouse: { text: "WAREHOUSE", board: 0x3b352d, ink: 0xe8dcc0 },
};

/** How a sign's letters glow: by day, and at night (with every lamp lit). */
export const SIGN_GLOW = { day: 0.3, night: 1.1 };
