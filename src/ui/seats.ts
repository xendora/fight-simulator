import type { PlaysOn } from "../input/inHand";

/** Whose each side is, with two people playing. */
export const PLAYERS = ["Player 1", "Player 2"] as const;

/** What can be pressed there, on whatever there is to press it with: a direction, what picks, and what goes back. */
export type SeatKey = "left" | "right" | "pick" | "back";

/** One side of the fight, before it: what whoever's there plays with (null: nobody is), as which hero, and if they're ready. */
export interface Seat {
	on: PlaysOn | null;
	hero: number;
	ready: boolean;
}

/** What a press came to, for the sound it makes. */
export type Pressed = "move" | "pick" | "back";

/**
 * Two people sitting down to fight each other. Each takes a side by pressing a button on what they're going to play
 * with; from then on that's theirs: left and right choose their hero, what picks says they're ready, and what goes
 * back takes that back, and then gives the side up. Neither can touch what the other has chosen.
 *
 * A plain state machine: the menu tells it who has pressed what, and draws how it stands (`twoScreen`).
 */
export class Seats {
	readonly seats: readonly [Seat, Seat];

	/** @param heroes how many there are to choose from */
	constructor(
		private readonly heroes: number,
		first = 0,
		second = 1,
	) {
		const seat = (hero: number): Seat => ({ on: null, hero: hero % heroes, ready: false });
		this.seats = [seat(first), seat(second)];
	}

	/** Which side this is being played on (null: neither, yet). */
	side(on: PlaysOn): 0 | 1 | null {
		const i = this.seats.findIndex((s) => s.on === on);
		return i < 0 ? null : (i as 0 | 1);
	}

	/** The first side nobody has taken (null: they both are). */
	get free(): 0 | 1 | null {
		const i = this.seats.findIndex((s) => s.on === null);
		return i < 0 ? null : (i as 0 | 1);
	}

	/** Both there, and both ready: what each plays with, and as whom (null: not yet). */
	get set(): { on: [PlaysOn, PlaysOn]; heroes: [number, number] } | null {
		const [one, two] = this.seats;
		if (one.on === null || two.on === null || !one.ready || !two.ready) return null;
		return { on: [one.on, two.on], heroes: [one.hero, two.hero] };
	}

	/** Take a side with this. False if somebody has it. (From the other side, they've changed over.) */
	sit(on: PlaysOn, side: 0 | 1): boolean {
		const seat = this.seats[side];
		if (seat.on !== null) return false;
		const was = this.side(on);
		if (was !== null) this.leave(was);
		Object.assign(seat, { on, ready: false });
		return true;
	}

	/** Nobody's at this side any more. */
	leave(side: 0 | 1): void {
		Object.assign(this.seats[side], { on: null, ready: false });
	}

	/** Play this side as this hero (nothing, once they've said they're ready). */
	choose(side: 0 | 1, hero: number): boolean {
		const seat = this.seats[side];
		if (seat.ready) return false;
		seat.hero = (hero + this.heroes) % this.heroes;
		return true;
	}

	/** Something pressed on this. Null: nobody's playing on it, so it's for the screen's own buttons, as on any other. */
	press(on: PlaysOn, key: SeatKey): Pressed | null {
		const side = this.side(on);
		if (side === null) return null;
		const seat = this.seats[side];
		if (key === "pick") {
			seat.ready = true;
			return "pick";
		}
		if (key === "back") {
			if (seat.ready) seat.ready = false;
			else this.leave(side);
			return "back";
		}
		return this.choose(side, seat.hero + (key === "right" ? 1 : -1)) ? "move" : "back";
	}

	/** Back from a fight, to choose again: still there, but not ready yet. */
	again(): void {
		for (const s of this.seats) s.ready = false;
	}
}
