import { BUZZ, type Felt, RUMBLE, type Shake } from "../content/rumble";
import { showWeight } from "../render/impact";
import type { SimEvent } from "../sim/events";

/** What an event is to the fighter `me` is playing, and how heavy it was (0..1). Null: nothing they'd feel. */
function feltOf(e: SimEvent, me: 0 | 1): [Felt, number] | null {
	switch (e.type) {
		case "hit": {
			const weight = showWeight(e.move, e.strength);
			if (e.victim === me) return [e.move === "wallSlam" ? "wall" : "taken", weight];
			// (What the place does to the other is theirs only if it was their doing.)
			return (e.by === undefined ? e.attacker : e.by) === me ? ["given", weight] : null;
		}
		case "block":
			return [e.victim === me ? "guarded" : "stopped", e.strength];
		case "parry":
			// (Something they threw, turned aside over there, is nothing in their hands.)
			if (e.move === "thrownProp" && e.victim !== me) return null;
			return [e.victim === me ? "parried" : "turned", e.strength];
		case "catch":
			return e.who === me ? ["parried", 0.4 + 0.5 * e.strength] : null;
		case "land":
			return e.who === me ? ["landed", e.strength] : null;
		case "stompImpact":
			return e.who === me ? ["landed", e.power] : null;
		case "fault":
			return e.who === me ? ["landed", 0.3 + 0.7 * e.power] : null;
		case "burst":
			return e.who === me ? ["burst", 1] : null;
		case "ko":
			return [e.victim === me ? "lost" : "won", 1];
		default:
			return null;
	}
}

/** How hard a shake is felt, to put one before another. */
const force = (s: Shake) => s.strong + s.weak / 2;

/** What `me` feels of a frame's events: the hardest there is among them. */
export function shakeOf(events: readonly SimEvent[], me: 0 | 1 = 0): Shake | null {
	let hardest: Shake | null = null;
	for (const e of events) {
		const felt = feltOf(e, me);
		if (!felt) continue;
		const { light, heavy } = RUMBLE[felt[0]];
		// (By the square of its weight: a jab's is already 0.4 of the heaviest there is, and has to feel far less.)
		const t = Math.min(1, Math.max(0, felt[1])) ** 2;
		const shake = {
			strong: light.strong + (heavy.strong - light.strong) * t,
			weak: light.weak + (heavy.weak - light.weak) * t,
			ms: Math.round(light.ms + (heavy.ms - light.ms) * t),
		};
		if (!hardest || force(shake) > force(hardest)) hardest = shake;
	}
	return hardest;
}

/** What's being shaken does one at a time, and the last it's asked for: so a lighter one never cuts a harder one short. */
class Turn {
	/** The shake that's on: how hard, and till when. */
	private on = { force: 0, until: 0 };

	/** @param now a clock (ms) */
	constructor(private readonly now: () => number) {}

	/** May this one be asked for, for so long? (It's taken to be, then.) */
	take(s: Shake, ms: number): boolean {
		const t = this.now();
		if (t < this.on.until && force(s) < this.on.force) return false;
		this.on = { force: force(s), until: t + ms };
		return true;
	}
}

/**
 * The gamepad shaking in the player's hands. It goes by the fight's events and nothing else, and only in a fight of
 * their own that they're playing with one (game.ts sees to that). Not every gamepad can, nor every browser: then
 * nothing comes of it, and nobody's told.
 */
export class PadRumble {
	private readonly turn: Turn;

	/** @param now a clock (ms) */
	constructor(now: () => number = () => performance.now()) {
		this.turn = new Turn(now);
	}

	/** Shake it. */
	shake(pad: Gamepad | null, s: Shake | null): void {
		const actuator: GamepadHapticActuator | null | undefined = pad?.vibrationActuator;
		if (!s || typeof actuator?.playEffect !== "function" || !this.turn.take(s, s.ms)) return;
		try {
			const params = { startDelay: 0, duration: s.ms, strongMagnitude: s.strong, weakMagnitude: s.weak };
			// (It may say no only later: the pad has gone, or can't.)
			Promise.resolve(actuator.playEffect("dual-rumble", params)).catch(() => {});
		} catch {}
	}
}

/** Can this one buzz in the hand at all? (An iPhone's browser won't.) */
export const canBuzz = (): boolean => typeof navigator.vibrate === "function";

/** The phone they're playing on, shaking in their hands: by the same events, under the same switch, as long as it's hard. */
export class PhoneBuzz {
	private readonly turn: Turn;

	/** @param now a clock (ms) */
	constructor(now: () => number = () => performance.now()) {
		this.turn = new Turn(now);
	}

	shake(s: Shake | null): void {
		if (!s || !canBuzz()) return;
		const ms = Math.round(BUZZ.least + BUZZ.more * force(s));
		if (this.turn.take(s, ms)) navigator.vibrate(ms);
	}
}
