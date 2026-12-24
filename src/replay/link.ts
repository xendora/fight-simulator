import { REPLAYS } from "../content/replays";
import { lastRound, type Tape, writeTape } from "./tape";

const NAME = "fight=";

/**
 * An address that opens the game on a fight, for whoever has it. The fight's all in the address itself, after the #:
 * that part stays in the browser, so nothing's kept anywhere and no server hears of it. Too long to go in a message,
 * it's the last round of it alone (`whole` false), the one that decided it; unless they want it all, however long.
 */
export function linkTo(tape: Tape, here: string, however = false): { link: string; whole: boolean } {
	const page = here.replace(/[?#].*$/s, "");
	const of = (t: Tape) => `${page}#${NAME}${writeTape(t)}`;
	const all = of(tape);
	if (however || all.length <= REPLAYS.link || tape.rounds.length === 1) return { link: all, whole: true };
	return { link: of(lastRound(tape)), whole: false };
}

/** The fight an address was made for (its part from the # on), as text: null if it wasn't. */
export function fightIn(hash: string): string | null {
	const at = hash.indexOf(NAME);
	if (at < 0) return null;
	const text = hash.slice(at + NAME.length);
	try {
		// (Some of what passes addresses on writes its letters another way; and may take what comes after along.)
		return decodeURIComponent(text).trim();
	} catch {
		return text;
	}
}
