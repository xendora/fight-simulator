import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { type FighterDef, heroes } from "../src/content/fighters";
import { SUPER, WALL_BACK, WALL_HIT } from "../src/content/grabs";
import { plainArena } from "../src/content/plain";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/**
 * Where you stand when you send someone into a wall that holds is worth something (WALL_BACK): near enough, and
 * they come back off it to you, once a combo, to go on hitting. Further off, they're left dazed at the foot of it.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
const all = heroes();
const WALL = 30;

/** One of them with their back to the east wall, this far off it, and the other in front of them. */
async function backs(gap: number, who = 0, foe = 1) {
	const arena = testArena();
	arena.spawns = [
		{ x: WALL - gap - 1.2, y: 0, z: 22 },
		{ x: WALL - gap, y: 0, z: 22 },
	];
	const sim = await Sim.create({ arena, fighters: [all[who] as FighterDef, all[foe] as FighterDef] });
	sims.push(sim);
	return sim;
}

type Say = (sim: Sim, t: number, off: number) => InputFrame;
/** A kick charged to the full sends them off, and then whatever's asked for. (`off`: ticks since they came back off it.) */
function kicked(sim: Sim, ticks: number, me: Say, them: Say = () => NEUTRAL) {
	const events: SimEvent[] = [];
	let off = -1;
	const track: { t: number; x: number; y: number; kind: string; apart: number }[] = [];
	for (let t = 0; t < ticks; t++) {
		const since = off < 0 ? -1 : t - off;
		sim.step([t < 80 ? makeInput(0, 0, Button.Kick) : me(sim, t, since), them(sim, t, since)]);
		const now = sim.drainEvents();
		if (now.some((e) => e.type === "offWall")) off = t;
		events.push(...now);
		const [a, b] = sim.fighters;
		track.push({ t, x: b.pos.x, y: b.pos.y, kind: b.action.kind, apart: Math.abs(b.pos.x - a.pos.x) });
	}
	return { events, track, off };
}
const still: Say = () => NEUTRAL;

describe("sent into a wall that holds", () => {
	it.each([
		[0, 1],
		[1, 0],
		[2, 0],
		[0, 2],
	])("with whoever sent them near, they come back off it, in reach and in the air (%i sends %i)", async (who, foe) => {
		for (const gap of [1.5, 2.5, 3.5]) {
			const { events, track, off } = kicked(await backs(gap, who, foe), 200, still);
			expect(of(events, "offWall").map((e) => e.who)).toEqual([1]);
			expect(of(events, "dazed")).toHaveLength(0);
			// Held flat on it for a moment, then up off it and back the way they came.
			const after = track.filter((p) => p.t > off + WALL_BACK.freeze);
			expect(Math.max(...after.map((p) => p.y))).toBeGreaterThan(0.6);
			const lands = after.find((p) => p.kind !== "launched");
			expect(lands?.apart, `${gap} m`).toBeLessThan(1.4);
			expect(lands?.apart, `${gap} m`).toBeGreaterThan(0.5);
			// Long enough on the way for a step in and a blow.
			expect((lands?.t ?? 0) - off).toBeGreaterThan(24);
		}
	});

	it("and the string goes on: a blow that meets them is the same combo's", async () => {
		const jabs: Say = (sim, t) => {
			const [a, b] = sim.fighters;
			return Math.abs(b.pos.x - a.pos.x) < 1.6 && t % 6 < 2 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
		};
		const { events } = kicked(await backs(2), 220, jabs);
		const hits = of(events, "hit").map((e) => [e.move, e.combo]);
		expect(hits.slice(0, 4)).toEqual([
			["frontKick", 1],
			["wallSlam", 2],
			["jab", 3],
			["cross", 4],
		]);
	});

	it("once a combo: knocked back into it in the same one, they're not sent back again", async () => {
		// (Kicked straight back into it as they come off it.)
		const again: Say = (sim, t, off) => {
			const [a, b] = sim.fighters;
			if (off < 0) return NEUTRAL;
			return Math.abs(b.pos.x - a.pos.x) < 1.7 && t % 8 < 2 ? makeInput(1, 0, Button.Kick) : NEUTRAL;
		};
		const { events } = kicked(await backs(1.4), 260, again);
		expect(of(events, "hit").filter((e) => e.move === "wallSlam").length).toBeGreaterThan(0);
		const ends = of(events, "comboEnd").map((e) => e.tick);
		const offs = of(events, "offWall").map((e) => e.tick);
		const first = offs[0] ?? 0;
		expect(offs.filter((t) => t > first && t < (ends.find((e) => e > first) ?? Number.POSITIVE_INFINITY))).toEqual([]);
	});

	it("no flip or roll gets out of it, but the meter does", async () => {
		const mash: Say = (_sim, t, off) => (off > 0 && t % 4 < 2 ? makeInput(0, 0, Button.Dodge | Button.Jump) : NEUTRAL);
		const flipped = kicked(await backs(2.5), 200, still, mash);
		const flying = flipped.track.filter((p) => p.t > flipped.off && p.kind !== "launched");
		expect(flying[0]?.kind).toBe("knockdown");

		const sim = await backs(2.5);
		sim.fighters[1].super = SUPER.costs.burst / SUPER.parts;
		const burst: Say = (_sim, _t, off) => (off === 14 ? makeInput(0, 0, Button.Block | Button.Grab) : NEUTRAL);
		const out = kicked(sim, 200, still, burst);
		expect(out.track.some((p) => p.kind === "burst")).toBe(true);
	});

	it("with nobody near enough to make something of it, they're dazed instead", async () => {
		const sim = await backs(2.5);
		// (Whoever sent them is far off by the time they get there.)
		const events: SimEvent[] = [];
		for (let t = 0; t < 260; t++) {
			sim.step([t < 80 ? makeInput(0, 0, Button.Kick) : NEUTRAL, NEUTRAL]);
			const now = sim.drainEvents();
			if (now.some((e) => e.type === "hit" && e.move !== "wallSlam")) {
				sim.fighters[0].pos.x = WALL - WALL_BACK.near - 3;
				sim.fighters[1].vel.x = 18;
			}
			events.push(...now);
		}
		expect(of(events, "offWall")).toHaveLength(0);
		const [dazed] = of(events, "dazed");
		expect(dazed?.who).toBe(1);
		expect(dazed?.frames).toBeGreaterThanOrEqual(WALL_HIT.stun[0]);
	});

	it("nor off a throw: the wall at the end of a hurl dazes", async () => {
		const sim = await backs(1.2);
		// Turned round while held, so that they go over toward the wall.
		sim.fighters[0].pos.x = WALL - 2;
		sim.fighters[1].pos.x = WALL - 3.1;
		sim.fighters[0].facing = -Math.PI / 2;
		sim.fighters[1].facing = Math.PI / 2;
		const events: SimEvent[] = [];
		let pressed = false;
		for (let t = 0; t < 240; t++) {
			const { action } = sim.fighters[0];
			const press: boolean = action.kind === "hold" && action.frame > 4 && !pressed;
			pressed ||= press;
			sim.step([t === 0 || press ? makeInput(0, 0, Button.Grab) : NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "hit").some((e) => e.move === "wallSlam")).toBe(true);
		expect(of(events, "offWall")).toHaveLength(0);
		expect(of(events, "dazed").map((e) => e.who)).toEqual([1]);
	});

	it("a van's side does the same", async () => {
		const [kestrel, basalt] = all;
		const arena = plainArena();
		arena.props = [{ kind: "van", at: { x: 5, z: 0 }, yaw: Math.PI / 2 }];
		arena.spawns = [
			{ x: 0.9, y: 0, z: 0 },
			{ x: 2.1, y: 0, z: 0 },
		];
		const sim = await Sim.create({ arena, fighters: [kestrel as FighterDef, basalt as FighterDef] });
		sims.push(sim);
		const { events, track, off } = kicked(sim, 200, still);
		expect(of(events, "propHit").length).toBeGreaterThan(0);
		expect(of(events, "offWall").map((e) => e.who)).toEqual([1]);
		expect(track.find((p) => p.t > off + WALL_BACK.freeze && p.kind !== "launched")?.apart).toBeLessThan(1.4);
	});

	it("replays", async () => {
		const once = async () => {
			const sim = await backs(2.5);
			kicked(sim, 220, still);
			return sim.hash();
		};
		expect(await once()).toBe(await once());
	});
});
