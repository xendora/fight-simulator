import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { heroes } from "../src/content/fighters";
import { type ComboPath, comboPaths, MOVES, type MoveId } from "../src/content/moves";
import type { FighterState } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/**
 * Every string in the move list, done by either hero against the other
 * standing still, must land every hit: from close, mid and long range on
 * the ground, and from a jump toward them in the air.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

type Attacker = "Kestrel" | "Basalt";

async function duel(gap: number, attacker: Attacker): Promise<Sim> {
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

/**
 * Player 1 enters the string, pressing each button once the previous move
 * can be followed up, `late` ticks after that. In the air, they charge a
 * jump, leap toward the opponent and press the first button `pressAt` ticks
 * after take-off.
 */
function play(sim: Sim, path: ComboPath, late: number, pressAt = 0): MoveId[] {
	const air = path.inputs.startsWith("air");
	const tokens = path.inputs.replace(/^air /, "").split(" ");
	const [me] = sim.fighters;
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
		if (waitingOn && me.action !== waitingOn) {
			waitingOn = null;
			wait = late;
		}
		if (rest > 0) rest--;
		else if (
			!waitingOn &&
			i < tokens.length &&
			t >= takeoff + pressAt &&
			ready(me) &&
			(!air || !me.grounded) &&
			wait-- <= 0
		) {
			const tok = tokens[i++] as string;
			buttons |= tok.endsWith("P") ? Button.Punch : Button.Kick;
			// Player 1 stands at −x, so toward the opponent is +x.
			if (!air) stick = tok.startsWith("→") ? 1 : tok.startsWith("←") ? -1 : 0;
			waitingOn = me.action;
			rest = 1;
		}
		sim.step([makeInput(stick, 0, buttons), NEUTRAL]);
		for (const e of sim.drainEvents()) if (e.type === "hit" && e.attacker === 0) hits.push(e.move as MoveId);
		if (i >= tokens.length && me.action.kind !== "attack" && me.grounded && t > 20) break;
	}
	return hits;
}

const expected = (path: ComboPath) => path.moves.flatMap((m) => Array<MoveId>(MOVES[m].hits ?? 1).fill(m));
const label = (p: ComboPath) => p.inputs.replace(/P/g, "J");

const ground = comboPaths().filter((p) => !p.inputs.startsWith("air"));
const air = comboPaths().filter((p) => p.inputs.startsWith("air"));
const attackers: Attacker[] = ["Kestrel", "Basalt"];

describe.each(attackers)("%s: every ground string lands every hit", (attacker) => {
	it.each(ground.map((p) => [label(p), p] as const))("%s", async (_name, path) => {
		for (const gap of [1.0, 1.3, 1.6]) {
			for (const late of [0, 6]) {
				const hits = play(await duel(gap, attacker), path, late);
				expect(hits, `from ${gap} m, pressing ${late} ticks late`).toEqual(expected(path));
			}
		}
	});
});

describe.each(attackers)("%s: every air string lands every hit from a jump toward them", (attacker) => {
	it.each(air.map((p) => [label(p), p] as const))("%s", async (_name, path) => {
		for (const gap of [1.2, 1.8, 2.4]) {
			for (const pressAt of [10, 13]) {
				const hits = play(await duel(gap, attacker), path, 0, pressAt);
				expect(hits, `from ${gap} m, pressed ${pressAt} ticks into the jump`).toEqual(expected(path));
			}
		}
	});
});
