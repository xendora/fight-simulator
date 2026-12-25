import { marks, PICKED } from "./content/choosing";
import type { Beat } from "./content/scenes";
import { SHOWN_AFTER } from "./content/shows";
import type { Suit } from "./content/suits";
import type { LightName } from "./render/look";
import { STILL } from "./round";
import { Choreography } from "./sim/ai/choreographer";
import { Button, makeInput, NEUTRAL } from "./sim/input";
import type { Sim } from "./sim/sim";

/** Who's to be seen there: a hero (by place in the list) in a suit of theirs, whoever they'd meet, and the light it would be in. */
export interface Standing {
	readonly hero: number;
	/** (Null: their own colours.) */
	readonly suit: Readonly<Suit> | null;
	/** Another hero, by place, or a named opponent, by id (null: the hero after them in the list). */
	readonly against: number | string | null;
	readonly light: LightName | null;
	/** What they're to show on them, off the move list (see `beatsFor`; left out: nothing, they only stand there). */
	readonly shows?: string;
}

export const sameStanding = (a: Readonly<Standing>, b: Readonly<Standing>): boolean =>
	a.hero === b.hero &&
	a.suit?.id === b.suit?.id &&
	a.against === b.against &&
	a.light === b.light &&
	a.shows === b.shows;

/** A blow that carries them further than this (m) they hop back for. */
const HOPS = 1;

/**
 * Who's on the stage behind the select screen (see `CHOOSING`). It's a round of the simulation like any other, with
 * nobody playing it: each of them stands on their mark and faces the way they were put there, where in a fight they'd
 * turn to each other. Picked, whoever's being chosen throws the hardest blow they have at whoever's looking. One that
 * carries them they hop back for, to come down on their mark with it; one that doesn't, they throw where they stand.
 */
export class Choosing {
	/** They've thrown it, and stand there again (till whoever's asked puts it back). */
	thrown = false;
	private doing: "stands" | "hops" | "throws" = "stands";
	/** Picked, and it's still to be thrown. */
	private due = false;
	/** For how long they've been hopping back (ticks); and how much of the way the blow would carry them it's to. */
	private hopping = 0;
	private share = 0;

	constructor(private readonly sim: Sim) {
		this.face();
	}

	/** They've been picked. */
	pick(): void {
		this.due = true;
	}

	/** One tick on. */
	step(): void {
		const { sim } = this;
		const [me] = sim.fighters;
		const { carries } = PICKED[me.def.moveset];
		// (On their feet, with nothing to do.)
		if (me.action.kind === "free" && me.grounded) {
			if (this.doing === "throws") {
				this.doing = "stands";
				this.thrown = true;
			}
			if (this.doing === "hops" && this.hopping > 1) this.throw();
			else if (this.doing === "stands" && this.due) {
				this.due = false;
				this.hopping = 0;
				if (carries > HOPS) this.doing = "hops";
				else this.throw();
			}
		}
		const { x, z } = me.pos;
		sim.step(this.doing === "hops" ? [this.hop(), NEUTRAL] : STILL);
		if (this.doing === "throws") {
			me.pos.x = x + (me.pos.x - x) * this.share;
			me.pos.z = z + (me.pos.z - z) * this.share;
		}
		this.face();
	}

	/** The blow, from wherever they are: as far as brings them back to their mark, however far it carries. */
	private throw(): void {
		const [me] = this.sim.fighters;
		const [mark] = marks();
		const { move, carries } = PICKED[me.def.moveset];
		this.doing = "throws";
		this.share = Math.hypot(mark.x - me.pos.x, mark.z - me.pos.z) / carries;
		this.sim.show(0, move);
	}

	/** What's pressed to hop back: Dodge, with the stick away from whoever's looking. (Held all the way: let go of, it could be a dash.) */
	private hop() {
		const [{ facing }] = marks();
		const first = this.hopping++ === 0;
		return makeInput(first ? -Math.sin(facing) : 0, first ? -Math.cos(facing) : 0, Button.Dodge);
	}

	/** Each of them faces the way they were put. */
	private face(): void {
		for (const [i, { facing }] of marks().entries()) {
			const f = this.sim.fighters[i as 0 | 1];
			f.facing = f.prevFacing = facing;
		}
	}
}

/**
 * "Show me", off the move list: one thing done, by whoever's list it is, to somebody who only stands there. It's a round
 * like any other as well, played to a script of a beat or two (see `beatsFor`); over, they stand where it has left them.
 */
export class Showing {
	private readonly script: Choreography;
	/** They stand there for a moment first. */
	private waits = SHOWN_AFTER;

	constructor(
		private readonly sim: Sim,
		beats: readonly Beat[],
	) {
		this.script = new Choreography(
			{ id: "shown", title: "", tagline: "", seed: 1, damage: 1, beats: [...beats] },
			1,
			sim,
		);
	}

	/** It has been done. */
	get over(): boolean {
		return this.script.over;
	}

	/** One tick on. */
	step(): void {
		const { sim, script } = this;
		const [me, them] = sim.fighters;
		sim.step(this.waits-- > 0 ? STILL : script.think(sim.tick, me, them, sim.props ?? undefined));
	}
}
