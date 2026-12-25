import { REPLAYS } from "../content/replays";
import { lastRound, type Tape, writeTape } from "./tape";

const NAME = "fight=";

interface Link {
	link: string;
	/** All of the fight's in it, or else its last round alone. */
	whole: boolean;
	/** It's too long to go in just any chat's message. */
	long: boolean;
}

/**
 * An address that opens the game on a fight, for whoever has it. The fight's all in the address itself, after the #:
 * that part stays in the browser, so nothing's kept anywhere and no server hears of it. Too long to go in a message,
 * it's the last round of it alone, the one that decided it (which can be too long by itself, begun in a street that's
 * been fought in); unless they want it all, however long.
 */
export function linkTo(tape: Tape, here: string, however = false): Link {
	const page = here.replace(/[?#].*$/s, "");
	const to = (t: Tape, whole: boolean): Link => {
		const link = `${page}#${NAME}${writeTape(t)}`;
		return { link, whole, long: link.length > REPLAYS.link };
	};
	const all = to(tape, true);
	return however || !all.long || tape.rounds.length === 1 ? all : to(lastRound(tape), false);
}

/** What's said of one, copied. (`again`: they've asked for all of the fight.) */
export function linkSaid({ whole, long }: Pick<Link, "whole" | "long">, again = false): string {
	const some = "some chats won't take it";
	if (whole && again) return `Copied: all of it.${long ? ` It's a long link, and ${some}.` : ""}`;
	if (whole) return long ? `Copied. It's a long link, and ${some}.` : "Copied. Whoever opens the link can watch it.";
	const last = long ? `. It's a long one, and ${some}.` : ", short enough for any chat.";
	return `Copied: a link to its last round${last} Press again for all of it.`;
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
