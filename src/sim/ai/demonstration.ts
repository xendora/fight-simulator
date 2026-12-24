import type { ComboPath } from "../../content/moves";
import * as maths from "../../maths";
import type { FighterState } from "../fighter";
import { type InputFrame, makeInput, NEUTRAL } from "../input";
import { Rng } from "../rng";
import { Hands, type Surroundings } from "./hands";

/** How near it walks up before the first press (metres between the two), and how long it stands there first (ticks). */
const FROM = { near: 1.3, wait: 24 } as const;
/** Ticks in all before it gives up (something's in the way). */
const GIVE_UP = 900;

/**
 * "Show me": a string played once by the player's own fighter, on someone standing still, by the same input frames
 * they'd play it with. Up to them, a moment for whoever's watching, the string; and once it's over, `null`: the
 * fighter is the player's again.
 */
export class Demonstration {
	private readonly hands: Hands;
	private waited = 0;
	private ticks = 0;
	private begun = false;

	constructor(
		readonly path: ComboPath,
		world?: Surroundings,
	) {
		this.hands = new Hands(new Rng(1), world);
	}

	think(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
		if (++this.ticks > GIVE_UP) return null;
		if (!this.begun) {
			const dx = other.pos.x - self.pos.x;
			const dz = other.pos.z - self.pos.z;
			const d = maths.hypot(dx, dz);
			if (d > FROM.near) return makeInput(dx / d, dz / d, 0);
			if (++this.waited < FROM.wait) return NEUTRAL;
			this.begun = true;
			this.hands.string(this.path);
		}
		const playing = this.hands.play(self, other);
		if (playing) return playing;
		// (The last of it still has to be got over.)
		return self.action.kind === "free" ? null : NEUTRAL;
	}
}
