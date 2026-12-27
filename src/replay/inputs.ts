import * as maths from "../maths";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../sim/input";
import type { InputPair } from "../sim/sim";
import { type BitReader, type BitWriter, COUNT } from "./bits";

/** The stick's steps, as `makeInput` has them. */
const STEPS = 127;

/**
 * Every way the stick can be pushed all the way, going round: a key's always is, and so is every step the AI takes.
 * (They're the points on the grid that `makeInput` puts a full push on.) Written by its place in here, a way that turns
 * a little each tick, as they step round each other or the camera swings, is a small number each tick.
 */
const ROUND: readonly { readonly x: number; readonly z: number }[] = (() => {
	const all: { x: number; z: number }[] = [];
	const key = (p: { x: number; z: number }) => `${p.x} ${p.z}`;
	const had = new Set<string>();
	for (let i = 0; i < 8192; i++) {
		const way = (i / 8192) * 2 * Math.PI;
		const { moveX, moveZ } = makeInput(maths.sin(way), maths.cos(way), 0);
		const p = { x: Math.round(moveX * STEPS), z: Math.round(moveZ * STEPS) };
		if (had.has(key(p))) continue;
		had.add(key(p));
		all.push(p);
	}
	return all;
})();
const PLACE = new Map(ROUND.map((p, i) => [p.x * 256 + p.z, i]));

/** Names for the models: each player's are their own (one of them may be the AI, and the other on a stick). */
const MOVED = 0;
const HOW = 64;
const CHANGED = 128;
const STEP_X = COUNT;
const STEP_Z = 2 * COUNT;
const TURN = 3 * COUNT;
const WHICH = 8 * COUNT;
const SLOWED = 192;
const EACH = WHICH + 256 * 256;

/** The buttons every fight has, eight of them; and the ninth, that only some do (see `Rules.bulletTime`). */
const EIGHT = 0xff;

/** How the way they push changed: let go of, so far round from the last way, or anywhere (a stick not pushed all the way). */
const LET_GO = 0;
const TURNED = 1;
const ANYWHERE = 2;

/** What one player was doing the tick before, which is what the next is told by. */
class Hand {
	x = 0;
	z = 0;
	/** The last place on the round they pushed to, wherever they are now. */
	place = 0;
	buttons = 0;
	/** Whether the way they push changed in each of the last three ticks. */
	private lately = 0;
	/** How far round it went the last time. */
	private turn = 0;
	/** How long since a button went down or came up. */
	private since = 0;

	/** @param slows can they press for bullet time? (Where there's none, nothing's said of it.) */
	constructor(
		private readonly base: number,
		private readonly slows: boolean,
	) {}

	/** Write the next tick (`to`), or read it (null). */
	next(bits: BitWriter | BitReader, to: Readonly<InputFrame> | null): void {
		const x = to ? Math.round(to.moveX * STEPS) : 0;
		const z = to ? Math.round(to.moveZ * STEPS) : 0;
		const still = this.x === 0 && this.z === 0;
		const moved = bits.bit(this.base + MOVED + this.lately * 2 + (still ? 1 : 0), x !== this.x || z !== this.z);
		if (moved) this.move(bits, x, z, still);
		this.lately = ((this.lately << 1) | (moved ? 1 : 0)) & 7;
		const held = Math.min(7, 32 - Math.clz32(this.since));
		const eight = this.buttons & EIGHT;
		const others = this.buttons & ~EIGHT;
		const changed = bits.bit(
			this.base + CHANGED + held * 2 + (eight ? 1 : 0),
			to !== null && (to.buttons & EIGHT) !== eight,
		);
		this.since++;
		if (changed) {
			// (By what's held: mostly it's that being let go of.)
			const which = bits.number(this.base + WHICH + eight * 256, 8, ((to?.buttons ?? 0) & EIGHT) ^ eight);
			this.buttons = (eight ^ which) | others;
			this.since = 0;
		}
		if (this.slows) {
			const on = bits.bit(this.base + SLOWED + (others ? 1 : 0), ((to?.buttons ?? 0) & Button.Slow) !== 0);
			this.buttons = (this.buttons & EIGHT) | (on ? Button.Slow : 0);
		}
	}

	private move(bits: BitWriter | BitReader, x: number, z: number, still: boolean): void {
		const n = ROUND.length;
		const place = PLACE.get(x * 256 + z);
		const how = bits.number(
			this.base + HOW + (still ? 8 : 0),
			2,
			x === 0 && z === 0 ? LET_GO : place !== undefined ? TURNED : ANYWHERE,
		);
		if (how === LET_GO) this.x = this.z = 0;
		else if (how === TURNED) {
			let turn = ((((place ?? 0) - this.place) % n) + n) % n;
			if (turn > n / 2) turn -= n;
			// (Most likely on round the way it was going.)
			const was = still ? 0 : this.turn === 0 ? 1 : Math.abs(this.turn) > 12 ? 2 : this.turn < 0 ? 3 : 4;
			turn = bits.signed(this.base + TURN + was * COUNT, turn);
			this.turn = turn;
			this.place = (((this.place + turn) % n) + n) % n;
			({ x: this.x, z: this.z } = ROUND[this.place] as { x: number; z: number });
		} else {
			this.x += bits.signed(this.base + STEP_X, x - this.x);
			this.z += bits.signed(this.base + STEP_Z, z - this.z);
		}
	}

	/** Is it a way a stick can be pushed? (What's read may be anything.) */
	get fair(): boolean {
		return Math.abs(this.x) <= STEPS && Math.abs(this.z) <= STEPS;
	}

	get now(): InputFrame {
		if (this.x === 0 && this.z === 0 && this.buttons === 0) return NEUTRAL;
		return { moveX: this.x / STEPS, moveZ: this.z / STEPS, buttons: this.buttons };
	}
}

/** Put a round's presses down, both players' of every tick. (`slows`: the first of them has bullet time.) */
export function writeInputs(bits: BitWriter, log: readonly InputPair[], slows = false): void {
	const hands = [new Hand(0, slows), new Hand(EACH, false)] as const;
	bits.count(2 * EACH, log.length);
	for (const pair of log) for (const i of [0, 1] as const) hands[i].next(bits, pair[i]);
}

/** And read them back (null: what's there is no log of a round). */
export function readInputs(bits: BitReader, most: number, slows = false): InputPair[] | null {
	const hands = [new Hand(0, slows), new Hand(EACH, false)] as const;
	const ticks = bits.count(2 * EACH);
	if (ticks > most) return null;
	const log: InputPair[] = [];
	for (let t = 0; t < ticks; t++) {
		for (const h of hands) h.next(bits, null);
		if (bits.past || !hands.every((h) => h.fair)) return null;
		log.push([hands[0].now, hands[1].now]);
	}
	return log;
}
