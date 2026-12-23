import type { Blow, Turn } from "../progress/turns";
import { FINISHES, type GrabFinish } from "./grabs";
import { MOVES, type MoveId } from "./moves";

/** What isn't a strike or a grab's finish with a name of its own, as it's said after "Your". */
const CALLED: Partial<Record<Extract<Blow, { move: unknown }>["move"], string>> = {
	stomp: "Stomp",
	pounce: "Pounce",
	legSmash: "Leg smash",
	plummet: "Plummet",
	drive: "Wall Drive",
	superHurl: "Super hurl",
	thrownProp: "throw",
	swing: "swing",
	tear: "Tear",
	clap: "Thunderclap",
};

const nameOf = (move: Extract<Blow, { move: unknown }>["move"]): string =>
	MOVES[move as MoveId]?.name ?? FINISHES[move as GrabFinish]?.name ?? CALLED[move] ?? "blow";

/** What it came of, said to whoever's playing (they're the first fighter); `them` is the other one's name. */
function cameOf(blow: Blow, down: Turn["down"], them: string): string {
	switch (blow.how) {
		case "met":
			return "Your blows met";
		case "brokeFree":
			return `${blow.by === 0 ? "You" : them} broke free`;
		case "brokeOut":
			return `${blow.by === 0 ? "You" : them} broke out`;
	}
	const name = nameOf(blow.move);
	if (blow.how !== "landed")
		return blow.by === 0 ? `${them} ${blow.how} your ${name}` : `You ${blow.how} ${them}'s ${name}`;
	const what = blow.by === 0 ? `Your ${name}` : `${them}'s ${name}`;
	return down === 1 - blow.by ? `${what} put ${blow.by === 0 ? them : "you"} down` : `${what} landed`;
}

/** Whose turn it is, in training: who's free first and by how many ticks, and under it, what that came of. */
export function turnLine(turn: Turn, them: string): { text: string; sub: string } {
	const { first, by } = turn;
	const ticks = by === null ? "" : `, by ${by} ${by === 1 ? "tick" : "ticks"}`;
	const text =
		first === null ? "You're both free at once" : `${first === 0 ? "You're" : `${them}'s`} free first${ticks}`;
	return { text, sub: cameOf(turn.blow, turn.down, them) };
}
