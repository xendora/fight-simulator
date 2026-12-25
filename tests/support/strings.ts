import { afterEach } from "vitest";
import { testArena } from "../../src/content/arena";
import { cityArena } from "../../src/content/city";
import { type FighterDef, heroes } from "../../src/content/fighters";
import { type ComboPath, MOVES, type MoveId, type StringContext } from "../../src/content/moves";
import { KNOCKDOWN } from "../../src/sim/combat";
import type { SimEvent } from "../../src/sim/events";
import { type FighterState, runUp, setAction } from "../../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../../src/sim/input";
import { Sim } from "../../src/sim/sim";

/** Playing the strings of the move list by hand, for tests: one hero against the other standing still. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

export type Attacker = "Kestrel" | "Basalt" | "Vesper";

async function settle(sim: Sim): Promise<Sim> {
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

/** The attacker, and the next hero as who they strike (Kestrel strikes Basalt, Basalt and Vesper strike Kestrel). */
const pair = (attacker: Attacker): [FighterDef, FighterDef] => {
	const all = heroes();
	const me = all.find((h) => h.name === attacker) ?? all[0];
	const them = me === all[0] ? all[1] : all[0];
	return [me, them];
};

/** The two heroes `gap` metres apart in the plain test arena, player 1 at −x (or this one as whoever they strike). */
export async function duel(gap: number, attacker: Attacker, against?: FighterDef): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const [me, them] = pair(attacker);
	return settle(await Sim.create({ arena, fighters: [me, against ?? them] }));
}

/**
 * The apartments' west wall in the city is at x = 14.5 (see mobility.test.ts):
 * player 1 stands just off it, the opponent `gap` metres further west on the
 * open street, behind them as they face the wall.
 */
export const WALL = { x: 12.6, z: -19 } as const;

/** In the city: player 1 by the apartments' wall, the opponent `gap` metres back from them. */
export async function byWall(gap: number, attacker: Attacker): Promise<Sim> {
	const arena = cityArena();
	arena.spawns = [
		{ x: WALL.x, y: 0, z: WALL.z },
		{ x: WALL.x - gap, y: 0, z: WALL.z },
	];
	return settle(await Sim.create({ arena, fighters: pair(attacker) }));
}

/** Where a string of this context is played from: by a wall for one started on it, in the open otherwise. */
export function stage(context: StringContext, gap: number, attacker: Attacker): Promise<Sim> {
	return context === "wall" ? byWall(gap, attacker) : duel(gap, attacker);
}

/** One way of playing a string: how far apart they start, when its first button is pressed and how late the rest. */
export interface Case {
	gap: number;
	pressAt: number;
	late: number;
}

const every = (gaps: readonly number[], pressAt: readonly number[], late: readonly number[]): Case[] =>
	gaps.flatMap((gap) => pressAt.flatMap((p) => late.map((l) => ({ gap, pressAt: p, late: l }))));

/**
 * The ways a string is played in the tests that play them all
 * (connect.test.ts plays every one): set each up with `stage(path.context,
 * gap)` and play it with `play(sim, path, late, pressAt)`.
 */
export function cases(path: ComboPath): Case[] {
	switch (path.context) {
		case "ground":
			return every([1.0, 1.3, 1.6], [0], [0, 6]);
		case "air":
			// (An upward elbow, from a hop: from a full jump it goes over the head of someone standing.)
			return hops(path) ? every([1.2, 1.6], [8, 11], [0]) : every([1.2, 1.8, 2.4], [10, 13], [0]);
		case "run":
			// Sprinting in from `RUNWAY` further off, the first button pressed as far from them as they started.
			return [1.4, 2.0, 2.6].flatMap((gap) => [0, 6].map((late) => ({ gap: gap + RUNWAY, pressAt: gap, late })));
		case "glide":
			// Gliding at them from a 3.2 m jump, pressed 2 to 5 m off.
			return every([8, 10, 13], [2, 3.5, 5], [0]);
		case "wall":
			// Them 4 and 5 m off the wall, pressed low on it and higher up.
			return every([2, 3], [5, 20], [0]);
		case "downed":
			return every([1.2, 2.4, 3.2], [1.5, 2.2], [0]);
		case "floor":
			// Beside them lying down, near and as far as the floor strikes reach (2 m), pressed as they land and later.
			return every([1.0, 1.5, 1.9], [0, 20], [0]);
		case "mount":
			// A pounce from near, mid and long range, pressed on the first frame it can be and later on top.
			return every([2.5, 4, 6], [MOUNT_FROM, 14], [0]);
	}
}

/** An air string started with the stick away from them is played from a hop (see `HOP_CROUCH`). */
const hops = (path: ComboPath) => path.context === "air" && path.inputs.startsWith("air ←");

function ready(f: FighterState): boolean {
	const a = f.action;
	if (a.kind === "free") return true;
	if (a.kind !== "attack") return false;
	const m = MOVES[a.move as MoveId];
	return (a.connected && a.hits >= (m.hits ?? 1)) || a.frame >= m.startup + m.active;
}

/** Ticks crouched charging a jump before the air strings: a 3.2 m jump. */
const CROUCH = 48;
/** And before one started with the stick back, the Skyward Elbow, which goes up: a hop (`MIN_HOP`). */
const HOP_CROUCH = 6;

/** How far back a running string starts from where its first button is pressed: a run-up well past `SPRINT.from`. */
export const RUNWAY = 7;

/** The first frame on top of them after a pounce that Punch rains elbows down (see Hailfall). */
export const MOUNT_FROM = 6;

/** How high over someone lying down a string started over them is pressed (they must be 0.8 m over them). */
const OVER = 1.2;

/** Ticks after the start a string started on a wall hops at it (Jump held for three). */
const HOP = 20;

/** The buttons of a string, without the word for where it's started. */
export const tokensOf = (path: ComboPath) =>
	path.inputs.replace(/^(air|run|glide|wall|downed|floor|mount) /, "").split(" ");

/**
 * Player 1 enters the string, pressing each button once the previous move
 * can be followed up, `late` ticks after that. Where the first button is
 * pressed depends on where the string starts (`path.context`; set each up
 * with `stage`):
 *
 * - on the ground: at once;
 * - in the air: they charge a jump, leap toward the opponent and press it
 *   `pressAt` ticks after take-off (with the stick away from them for a
 *   string that starts "←", from a hop: see `cases`);
 * - off a run (start them `RUNWAY` further apart): they sprint at the
 *   opponent (the stick toward them, Dodge held) and press it, Dodge still
 *   held, once within `pressAt` metres of them;
 * - gliding (start them well apart): they leap at the opponent, hold Jump
 *   again as they come down, and press it once gliding within `pressAt`
 *   metres of them;
 * - on a wall (`byWall`): they run at the wall, away from the opponent, hop
 *   and run up it, and press it `pressAt` ticks up the wall;
 * - over someone lying down: the opponent is knocked down as player 1
 *   leaves the ground in a leap at them (`KNOCKDOWN` frames, as a sweep
 *   leaves them), and it's pressed once `OVER` above them and within `pressAt` metres across;
 * - on the floor beside them: the opponent is knocked down where they stand,
 *   `gap` metres off, and it's pressed `pressAt` ticks later;
 * - on top of them: player 1 pounces at them (toward + Grab) and presses it
 *   on the `pressAt`th frame on top of them once it lands.
 *
 * Returns the moves that hit, in order; `see` is shown every tick's events.
 */
export function play(
	sim: Sim,
	path: ComboPath,
	late: number,
	pressAt = 0,
	see?: (events: readonly SimEvent[]) => void,
): MoveId[] {
	const context = path.context;
	const leaping = context === "air" || context === "glide" || context === "downed";
	const tokens = tokensOf(path);
	const crouch = hops(path) ? HOP_CROUCH : CROUCH;
	const [me, them] = sim.fighters;
	const hits: MoveId[] = [];
	let i = 0;
	let rest = 0;
	let wait = 0;
	let waitingOn: FighterState["action"] | null = null;
	for (let t = 0; t < 420; t++) {
		const first = i === 0;
		let buttons = leaping && t < crouch ? Button.Jump : 0;
		// Leap toward them (no creeping closer while crouched).
		let stick = leaping && t >= crouch && (first || context === "air") ? 1 : 0;
		if (context === "floor" && t === 0) setAction(them, "knockdown", KNOCKDOWN * 3);
		// The pounce, from where they stand.
		if (context === "mount" && t === 0) {
			buttons |= Button.Grab;
			stick = 1;
		}
		if (context === "downed" && t === crouch) {
			// (They've just been swept off their feet; and they stay down long enough for the
			// highest jump to come down on them, which is what's being tested here, not the timing.)
			setAction(them, "knockdown", KNOCKDOWN * 3);
		}
		// Coming down from the leap, Jump held again: a glide.
		if (context === "glide" && first && t > crouch + 1) buttons |= Button.Jump;
		// Sprinting in, until the first button.
		const run = context === "run" && first;
		if (run) {
			buttons |= Button.Dodge;
			stick = 1;
		}
		// At the wall (away from them, at +x), a hop, and up it.
		if (context === "wall" && first) {
			stick = 1;
			if (t >= HOP && t < HOP + 3) buttons |= Button.Jump;
		}
		if (waitingOn && me.action !== waitingOn) {
			waitingOn = null;
			wait = late;
		}
		const across = Math.hypot(them.pos.x - me.pos.x, them.pos.z - me.pos.z);
		const time = !first
			? true
			: context === "air"
				? t >= crouch + pressAt
				: context === "run"
					? me.action.kind === "free" && runUp(me) > 0 && across <= pressAt
					: context === "glide"
						? me.gliding && across <= pressAt
						: context === "wall"
							? me.wallRun !== null && me.wallTicks >= pressAt
							: context === "downed"
								? !me.grounded && me.pos.y - them.pos.y > OVER && across <= pressAt
								: context === "floor"
									? t >= pressAt
									: context === "mount"
										? me.action.kind === "pounceMount" && me.action.frame >= pressAt
										: true;
		if (rest > 0) rest--;
		else if (
			!waitingOn &&
			i < tokens.length &&
			time &&
			(ready(me) || (first && context === "mount")) &&
			(context !== "air" || !me.grounded) &&
			wait-- <= 0
		) {
			const tok = tokens[i++] as string;
			buttons |= tok.endsWith("P") ? Button.Punch : Button.Kick;
			// Player 1 stands at −x, so toward the opponent is +x (off the ground, only a "←" says anything).
			if (context === "ground") stick = tok.startsWith("→") ? 1 : tok.startsWith("←") ? -1 : 0;
			else if (tok.startsWith("←")) stick = -1;
			waitingOn = me.action;
			rest = 1;
		}
		sim.step([makeInput(stick, 0, buttons), NEUTRAL]);
		const events = sim.drainEvents();
		see?.(events);
		// (Strikes only: not a wall they were sent into.)
		for (const e of events) if (e.type === "hit" && e.attacker === 0 && e.move in MOVES) hits.push(e.move as MoveId);
		if (i >= tokens.length && me.action.kind !== "attack" && me.grounded && t > 20) break;
	}
	return hits;
}
