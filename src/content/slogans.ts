/**
 * What the crowd's banners say. People who stop to watch a fight have often
 * picked a side, and hold a banner up for their fighter: each is given one
 * of that fighter's slogans (by the crowd's own seeded generator, so the
 * same fight has the same banners).
 *
 * Twenty a hero, in two lines broken where they'd be said (`\n`), each line
 * short enough that its letters are big ones: they're read from across the
 * street, where a cloth is seventy pixels wide. `CROWD.slogans` is how many
 * each has.
 */
export const SLOGANS: Readonly<Record<string, readonly string[]>> = {
	// The fast one, in teal with a long gold cape: wind, wings, speed.
	Kestrel: [
		"KESTREL\nFLIES!",
		"TALONS\nOUT!",
		"WINGS OF\nTHE CITY",
		"FLY HIGH,\nKESTREL!",
		"TOO FAST\nTO HIT",
		"CAPE\nGOALS",
		"THE TEAL\nDEAL",
		"DON'T\nBLINK!",
		"ROCKS\nDON'T FLY",
		"SWOOP!\nTHERE IT IS",
		"KESTREL 1\nGRAVITY 0",
		"HAWK EYES,\nFAST HANDS",
		"GOLD CAPE,\nGOLD HEART",
		"CATCH ME\nIF YOU CAN",
		"THE WIND\nHITS BACK",
		"LIGHT AS A\nHAYMAKER",
		"BIRD IS\nTHE WORD",
		"SKY'S ON\nOUR SIDE",
		"HOVER\nAND OUT",
		"I ♥\nKESTREL",
	],
	// The heavy one, in red and slate: stone, weight, things that don't move.
	Basalt: [
		"BASALT\nROCKS!",
		"SOLID AS\nBASALT",
		"ROCK\nBEATS BIRD",
		"WILL NOT\nBE MOVED",
		"BUILT LIKE\nA QUARRY",
		"GRAVITY'S\nFAVOURITE",
		"STONE COLD\nCHAMP",
		"BASALT\nLIFTS CARS",
		"BIG RED\nWINS",
		"DODGE A\nMOUNTAIN?",
		"BASALT 1\nWALL 0",
		"HARD ROCK\nFAN CLUB",
		"PEBBLES\nFOR BASALT",
		"LAVA YOU,\nBASALT",
		"IGNEOUS\nAND FAMOUS",
		"THE ROCK\nSTAYS",
		"CRUSH IT,\nBASALT!",
		"TAKE IT\nFOR GRANITE",
		"HEAVY\nIS GOOD",
		"I ♥\nBASALT",
	],
	// The tall one, hooded, in deep teal with a long bone scarf: dusk, the evening star, reach.
	Vesper: [
		"VESPER\nRISES!",
		"OUT OF\nYOUR REACH",
		"NIGHT FALLS\nON YOU",
		"EVENING\nSTAR",
		"LONG LEGS,\nSHORT FIGHT",
		"SEE YOU\nAT DUSK",
		"VESPER 1\nDAYLIGHT 0",
		"TALL\nORDER",
		"REACH FOR\nTHE STARS",
		"LIGHTS\nOUT!",
		"LONG\nSHADOWS",
		"HOODS\nUP!",
		"A LEG\nAND A HALF",
		"KICKED THE\nSUN DOWN",
		"KEEP YOUR\nDISTANCE",
		"TOO TALL\nTO TOPPLE",
		"STAR LIGHT,\nSTAR BRIGHT",
		"FIRST STAR\nTONIGHT",
		"VESPER\nSEES YOU",
		"I ♥\nVESPER",
	],
};

/** Slogans about one opponent: whom, and what that banner says against anybody else. */
export const ABOUT: Readonly<Record<string, { rival: string; otherwise: string }>> = {
	"ROCKS\nDON'T FLY": { rival: "Basalt", otherwise: "WHO NEEDS\nSTAIRS?" },
	"ROCK\nBEATS BIRD": { rival: "Kestrel", otherwise: "ROCK BEATS\nEVERYTHING" },
};

/** A hero's slogans against `rival` (or, for anyone without their own, something that goes on any banner). */
export function slogansFor(hero: string, rival?: string): readonly string[] {
	const own = SLOGANS[hero];
	if (!own) return [`GO\n${hero.toUpperCase()}!`, `${hero.toUpperCase()}\nWINS!`, `I ♥\n${hero.toUpperCase()}`];
	return own.map((s) => {
		const about = ABOUT[s];
		return about && about.rival !== rival ? about.otherwise : s;
	});
}
