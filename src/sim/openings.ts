import { MOVES, type MoveId } from "../content/moves";
import { isOwnPower, POWER_KINDS, TEAR } from "../content/power";
import type { SimEvent } from "./events";
import type { ActionKind, FighterState } from "./fighter";

/** What came of a blow that didn't land: a guard stopped it, it was turned aside, or it never got to them. */
export type Spent = "blocked" | "parried" | "missed";

/** In the middle of a blow of their own, or getting over it. Doing anything else, they're done with the last one. */
const AT_IT: ReadonlySet<ActionKind> = new Set<ActionKind>([
	"attack",
	"deflected",
	"landing",
	"tear",
	...POWER_KINDS,
	"stomp",
	"stompLand",
	"pounce",
	"pounceMiss",
]);

type Struck = Extract<SimEvent, { type: "hit" }>["move"];

/** Something of a fighter's own, that they're a while getting over? */
const isBlow = (move: Struck): boolean =>
	move in MOVES || move === "tear" || isOwnPower(move) || move === "stomp" || move === "pounce";

/** ...or something else they did to the other one: not a blast, a wall, falling masonry or a shade. */
const isTheirDoing = (move: Struck): boolean => isBlow(move) || move === "swing" || move === "thrownProp";

/** Past the blow itself, with the rest of it still to get over? */
function recovering(f: Readonly<FighterState>): boolean {
	const a = f.action;
	// (A scarf that has left her hand has still to get somewhere: it's over once it's on its way back.)
	if (a.kind === "lash") return a.lash?.turned !== undefined;
	if (isOwnPower(a.kind)) return a.power !== undefined && a.connected;
	switch (a.kind) {
		case "attack": {
			const move = MOVES[a.move as MoveId];
			return !a.charging && a.frame >= move.startup + move.active;
		}
		case "tear":
			return a.frame >= TEAR.startup + TEAR.frames;
		case "deflected":
		case "landing":
		case "stompLand":
		case "pounceMiss":
			return true;
		default:
			return false;
	}
}

/**
 * Who has left themselves open: still getting over a blow of their own that was blocked, parried or missed. A blow
 * that finds them so says it (`punish` on its `hit`), for whoever calls the fight, and whoever is learning it. It
 * does nothing more for that: it's only told.
 *
 * Never on a trade: of two blows that land together, each finds the other in the middle of theirs, not after it.
 */
export class Openings {
	/** What came of the last blow each threw (null: it landed, or met another, or they've done something else since). */
	private readonly came: [Spent | null, Spent | null] = [null, null];
	private readonly open: [Spent | null, Spent | null] = [null, null];

	/** A tick's blows are about to land: what is each of them getting over? */
	look(fighters: readonly Readonly<FighterState>[]): void {
		for (const f of fighters) {
			if (!AT_IT.has(f.action.kind)) this.came[f.index] = null;
			this.open[f.index] = recovering(f) ? this.came[f.index] : null;
		}
	}

	/** They have (the tick's events are the ones from `from` on): say which found someone so, and see what came of each. */
	mark(events: readonly SimEvent[], from: number): void {
		const { came, open } = this;
		for (let i = from; i < events.length; i++) {
			const e = events[i] as SimEvent;
			switch (e.type) {
				case "attack":
				case "tear":
				case "clapStart":
				case "stomp":
				case "pounce":
					came[e.who] = "missed";
					break;
				case "hit": {
					const spent = open[e.victim];
					if (spent && e.by !== null && isTheirDoing(e.move)) e.punish = spent;
					if (isBlow(e.move)) came[e.attacker] = null;
					break;
				}
				case "block":
					// (Of several, one that got through was no waste of the rest.)
					if (isBlow(e.move) && came[e.attacker]) came[e.attacker] = "blocked";
					break;
				case "parry":
					if (isBlow(e.move)) came[e.attacker] = "parried";
					break;
				case "clash":
					came[0] = null;
					came[1] = null;
					break;
			}
		}
	}
}
