import { afterEach, describe, expect, it } from "vitest";
import { FEEL } from "../spar/sparring";
import { type ArenaDef, testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { type FighterDef, heroes } from "../src/content/fighters";
import { AIR_JUMP } from "../src/content/flow";
import { GATHER } from "../src/content/power";
import type { ActionKind } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { type Body, DrawnPair } from "./support/drawn";

/**
 * A body goes from one thing to the next: fast, but no part of it leaps from one frame to another (see FEEL, and
 * `npm run spar` with SPAR_FEEL, which counts these over whole fights). Each of these once did.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const [KESTREL, BASALT, VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];
/** The hero after this one in the list. */
const other = (def: FighterDef) => heroes()[(heroes().indexOf(def) + 1) % heroes().length] as FighterDef;

const LIMBS = ["fistL", "fistR", "ankleL", "ankleR", "elbowL", "elbowR", "kneeL", "kneeR"] as const;
const CORE = ["pelvis", "abs", "chest", "head"] as const;

interface Scene {
	pair: [FighterDef, FighterDef];
	/** How far apart they start (m), or where, in the city. */
	gap?: number;
	city?: [readonly [number, number], readonly [number, number]];
	ticks: number;
	/** What each does, `t` ticks in. */
	p1?: (t: number, sim: Sim) => InputFrame;
	p2?: (t: number, sim: Sim) => InputFrame;
	/** The first of them is looked at from when, and only while they're doing one of these. */
	from?: number;
	kinds: readonly ActionKind[];
}

/** Everything that leapt: which part of them, how far, and when. (And that they did do each of what was to be seen.) */
async function leaps({ pair, gap = 6, city, ticks, p1, p2, from = 0, kinds }: Scene): Promise<string[]> {
	const arena: ArenaDef = city ? cityArena() : testArena();
	const [a, b] = city ?? [
		[-gap / 2, 0],
		[gap / 2, 0],
	];
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, fighters: pair });
	sims.push(sim);
	const drawn = new DrawnPair(sim, arena);
	const f = sim.fighters[0];
	const out: string[] = [];
	const did = new Set<ActionKind>();
	const was = new Map<keyof Body, Vec3>();
	const step = new Map<keyof Body, number>();
	for (let t = -10; t < ticks; t++) {
		sim.step([t < 0 ? NEUTRAL : (p1?.(t, sim) ?? NEUTRAL), t < 0 ? NEUTRAL : (p2?.(t, sim) ?? NEUTRAL)]);
		sim.drainEvents();
		drawn.pose();
		did.add(f.action.kind);
		// (Against the body's own travel: a jump's take-off is no leap.)
		const [x, y, z] = [f.pos.x - f.prevPos.x, f.pos.y - f.prevPos.y, f.pos.z - f.prevPos.z];
		for (const part of [...LIMBS, ...CORE]) {
			const now = drawn.bodies[0][part];
			const then = was.get(part);
			const far = then ? Math.hypot(now.x - then.x - x, now.y - then.y - y, now.z - then.z - z) : 0;
			const most = (CORE as readonly string[]).includes(part) ? FEEL.corePop : FEEL.limbPop;
			const leapt = far > most && far > 2.5 * Math.max(step.get(part) ?? 0, 0.04);
			if (leapt && t >= from && kinds.includes(f.action.kind)) {
				out.push(`${part} ${Math.round(far * 100)} cm at ${t}, ${f.action.kind} ${f.action.frame}`);
			}
			was.set(part, { ...now });
			step.set(part, far);
		}
	}
	for (const kind of kinds) expect(did, `${f.def.name}: ${kind}`).toContain(kind);
	return out;
}

/** A button held from `at` for so many ticks (1: a tap), with the stick to +x (toward the other) so far. */
const press =
	(button: number, at = 0, held = 1, x = 0) =>
	(t: number): InputFrame =>
		t >= at && t < at + held ? makeInput(x, 0, button) : NEUTRAL;

describe("nothing of a body leaps from one frame to the next", () => {
	it("Vesper's scarf leaving her hand, tapped or held, with somebody there or nobody", async () => {
		for (const gap of [4, 9]) {
			for (const held of [1, 25, 45, GATHER.startup + GATHER.max + 10]) {
				const seen = await leaps({
					pair: [VESPER, KESTREL],
					gap,
					ticks: held + 80,
					p1: press(Button.Clap, 0, held),
					kinds: ["lash"],
				});
				expect(seen, `${gap} m off, held ${held}`).toEqual([]);
			}
		}
	});

	it("Basalt getting up once his line has them, near or far, and going straight in after them", async () => {
		for (const gap of [2, 3, 4, 5]) {
			for (const held of [1, 40]) {
				for (const then of [NEUTRAL, makeInput(1, 0, Button.Dodge)]) {
					const seen = await leaps({
						pair: [BASALT, KESTREL],
						gap,
						ticks: held + 80,
						// (Pressed over and over, so it comes the moment he can.)
						p1: (t, sim) => {
							if (t < held) return makeInput(0, 0, Button.Clap);
							return sim.fighters[1].action.kind === "launched" && t % 2 === 0 ? then : NEUTRAL;
						},
						kinds: then === NEUTRAL ? ["fault", "free"] : ["fault", "free", "dodge"],
					});
					expect(seen, `${gap} m off, held ${held}`).toEqual([]);
				}
			}
		}
	});

	it("Kestrel gathering a thunderclap in the middle of a second jump: he goes on over, no faster", async () => {
		for (const at of [3, 6, 10, 15]) {
			for (const held of [1, 40]) {
				let up = -1;
				let hop = -1;
				const seen = await leaps({
					pair: [KESTREL, BASALT],
					gap: 5,
					ticks: 150,
					p1: (t, sim) => {
						const me = sim.fighters[0];
						if (t < 20) return makeInput(0, 0, Button.Jump);
						if (up < 0 && !me.grounded) up = t;
						if (hop < 0 && up >= 0 && t === up + 12) {
							hop = t;
							return makeInput(0, 0, Button.Jump);
						}
						return hop >= 0 && t >= hop + at && t < hop + at + held ? makeInput(0, 0, Button.Clap) : NEUTRAL;
					},
					kinds: ["clap"],
				});
				expect(seen, `${at} ticks into it, held ${held}`).toEqual([]);
			}
		}
	});

	/** Up on a good jump, and once they're on the way down, what `then` says. */
	const falling = (then: (since: number) => InputFrame) => {
		let from = -1;
		return (t: number, sim: Sim): InputFrame => {
			const me = sim.fighters[0];
			if (t < 40) return makeInput(0, 0, Button.Jump);
			// (His second jump already gone: Jump in the air is that first, and a glide after it.)
			me.airJumps = AIR_JUMP.most;
			if (from < 0 && !me.grounded && me.vel.y < -1) from = t;
			return from < 0 ? NEUTRAL : then(t - from);
		};
	};

	it("anyone lying down on the air for a glide, letting it go, or dropping out of it or a fall into a stomp", async () => {
		for (const def of heroes()) {
			const pair: [FighterDef, FighterDef] = [def, other(def)];
			const glides = (t: number) => t < 30;
			const seen = {
				glide: await leaps({
					pair,
					ticks: 130,
					p1: falling((t) => (glides(t) ? makeInput(1, 0, Button.Jump) : NEUTRAL)),
					from: 45,
					kinds: ["free"],
				}),
				"out of a glide": await leaps({
					pair,
					ticks: 160,
					p1: falling((t) => (glides(t) ? makeInput(1, 0, Button.Jump) : press(Button.Dodge, 30)(t))),
					kinds: ["stomp"],
				}),
				"out of a fall": await leaps({
					pair,
					ticks: 130,
					p1: falling(press(Button.Dodge)),
					kinds: ["stomp"],
				}),
			};
			expect(seen, def.name).toEqual({ glide: [], "out of a glide": [], "out of a fall": [] });
		}
	});

	it("a pounce, up out of the crouch and flat on nobody", async () => {
		for (const def of heroes()) {
			const seen = await leaps({
				pair: [def, other(def)],
				gap: 4,
				ticks: 90,
				p1: press(Button.Grab, 0, 1, 1),
				// (Out of its way while they crouch.)
				p2: (t) => (t >= 2 && t < 30 ? makeInput(0, 1, 0) : NEUTRAL),
				kinds: ["pounce", "pounceMiss"],
			});
			expect(seen, def.name).toEqual([]);
		}
	});

	it("running up to something, back to them, and bending to lift it", async () => {
		// (The first crate in the street.)
		const crate = { x: 8.5, z: -8.5 };
		for (const def of heroes()) {
			for (const far of [2, 3, 4]) {
				const seen = await leaps({
					pair: [def, other(def)],
					city: [
						[crate.x - far, crate.z],
						[0, crate.z],
					],
					ticks: 90,
					p1: (t, sim) => {
						const me = sim.fighters[0];
						if (me.action.kind !== "free") return NEUTRAL;
						const there = crate.x - me.pos.x < 1.25;
						return makeInput(1, 0, there && t % 2 ? Button.Grab : 0);
					},
					kinds: ["lift"],
				});
				expect(seen, `${def.name}, from ${far} m`).toEqual([]);
			}
		}
	});
});
