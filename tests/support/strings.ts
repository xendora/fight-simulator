import { afterEach } from "vitest";
import { testArena } from "../../src/content/arena";
import { heroes } from "../../src/content/fighters";
import { type ComboPath, MOVES, type MoveId } from "../../src/content/moves";
import type { SimEvent } from "../../src/sim/events";
import { type FighterState, runUp } from "../../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../../src/sim/input";
import { Sim } from "../../src/sim/sim";

/** Playing the strings of the move list by hand, for tests: one hero against the other standing still. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

export type Attacker = "Kestrel" | "Basalt";

export async function duel(gap: number, attacker: Attacker): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const [kestrel, basalt] = heroes();
	const sim = await Sim.create({ arena, fighters: attacker === "Kestrel" ? [kestrel, basalt] : [basalt, kestrel] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

function ready(f: FighterState): boolean {
	const a = f.action;
	if (a.kind === "free") return true;
	if (a.kind !== "attack") return false;
	const m = MOVES[a.move as MoveId];
	return (a.connected && a.hits >= (m.hits ?? 1)) || a.frame >= m.startup + m.active;
}

/** Ticks crouched charging a jump before the air strings: a 3.2 m jump. */
const CROUCH = 48;

/** How far back a running string starts from where its first button is pressed: a run-up well past `SPRINT.from`. */
export const RUNWAY = 7;

/**
 * Player 1 enters the string, pressing each button once the previous move
 * can be followed up, `late` ticks after that. In the air, they charge a
 * jump, leap toward the opponent and press the first button `pressAt` ticks
 * after take-off. Off a run (start them `RUNWAY` further apart), they sprint
 * at the opponent (the stick toward them, Dodge held) and press the first
 * button, Dodge still held, once within `pressAt` metres of them. Returns the
 * moves that hit, in order; `see` is shown every tick's events.
 */
export function play(
	sim: Sim,
	path: ComboPath,
	late: number,
	pressAt = 0,
	see?: (events: readonly SimEvent[]) => void,
): MoveId[] {
	const air = path.context === "air";
	const running = path.context === "run";
	const tokens = path.inputs.replace(/^(air|run) /, "").split(" ");
	const [me, them] = sim.fighters;
	const hits: MoveId[] = [];
	let i = 0;
	let rest = 0;
	let wait = 0;
	let waitingOn: FighterState["action"] | null = null;
	for (let t = 0; t < 360; t++) {
		const takeoff = air ? CROUCH : 0;
		let buttons = air && t < CROUCH ? Button.Jump : 0;
		// Leap toward them (no creeping closer while crouched).
		let stick = air && t >= CROUCH ? 1 : 0;
		// Sprinting in, until the first button.
		const run = running && i === 0;
		if (run) {
			buttons |= Button.Dodge;
			stick = 1;
		}
		if (waitingOn && me.action !== waitingOn) {
			waitingOn = null;
			wait = late;
		}
		if (rest > 0) rest--;
		else if (
			!waitingOn &&
			i < tokens.length &&
			(run ? me.action.kind === "free" && runUp(me) > 0 && them.pos.x - me.pos.x <= pressAt : t >= takeoff + pressAt) &&
			ready(me) &&
			(!air || !me.grounded) &&
			wait-- <= 0
		) {
			const tok = tokens[i++] as string;
			buttons |= tok.endsWith("P") ? Button.Punch : Button.Kick;
			// Player 1 stands at −x, so toward the opponent is +x.
			if (!air && !run) stick = tok.startsWith("→") ? 1 : tok.startsWith("←") ? -1 : 0;
			waitingOn = me.action;
			rest = 1;
		}
		sim.step([makeInput(stick, 0, buttons), NEUTRAL]);
		const events = sim.drainEvents();
		see?.(events);
		for (const e of events) if (e.type === "hit" && e.attacker === 0) hits.push(e.move as MoveId);
		if (i >= tokens.length && me.action.kind !== "attack" && me.grounded && t > 20) break;
	}
	return hits;
}
