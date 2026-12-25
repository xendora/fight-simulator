import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { FINISHES, THROW_ONTO } from "../src/content/grabs";
import { plainArena } from "../src/content/plain";
import { PROP_SPECS, type PropKind } from "../src/content/props";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** Kestrel takes hold of Basalt, in front of him (+z), and throws him: he goes over behind him (-z). */
async function toss(sim: Sim, stick: [number, number] = [0, 0], button: number = Button.Punch) {
	const [me, them] = sim.fighters;
	for (let i = 0; i < 5; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	const events: SimEvent[] = [];
	let pressed = false;
	let turned = 0;
	let onto = false;
	let was = me.facing;
	for (let t = 0; t < 130; t++) {
		const press: boolean = me.action.kind === "hold" && me.action.frame > 4 && !pressed;
		pressed ||= press;
		const input = t === 0 ? makeInput(0, 0, Button.Grab) : makeInput(stick[0], stick[1], press ? button : 0);
		sim.step([pressed && !press ? NEUTRAL : input, NEUTRAL]);
		events.push(...sim.drainEvents());
		if (me.action.kind === "throw") {
			const turn = me.facing - was;
			turned = Math.max(turned, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))));
			onto ||= me.action.onto !== undefined;
		}
		was = me.facing;
	}
	expect(pressed).toBe(true);
	return { events, lost: them.def.maxHp - them.hp, turned, onto, moves: of(events, "hit").map((e) => e.move) };
}

/** On bare ground, with one of these this far behind him (from its near side), so far round from straight behind. */
async function by(kind: PropKind | null, gap = 1.2, round = 0) {
	const [kestrel, basalt] = heroes();
	const arena = plainArena();
	if (kind) {
		const at = Math.PI + round;
		const out = gap + kestrel.radius + PROP_SPECS[kind].half.x;
		arena.props = [{ kind, at: { x: Math.sin(at) * out, z: Math.cos(at) * out }, yaw: at + Math.PI / 2 }];
	}
	arena.spawns = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: 1.1 },
	];
	const sim = await Sim.create({ arena, fighters: [kestrel, basalt] });
	sims.push(sim);
	return sim;
}

describe("a hip throw finishes on what's near", () => {
	it("a car, a van, a post: thrown into it, it's dented or snapped, and it hurts them on top of the landing", async () => {
		const open = await toss(await by(null));
		expect(open.moves).toEqual(["throw"]);
		for (const kind of ["car", "van", "lamp", "light", "pump"] as const) {
			const { events, lost, moves } = await toss(await by(kind));
			expect(moves, kind).toEqual(["wallSlam", "throw"]);
			expect(lost, kind).toBeGreaterThan(open.lost * 1.5);
			const [hit] = of(events, "propHit");
			expect(hit?.by, kind).toBe(0);
			expect(hit?.broke, kind).toBe(PROP_SPECS[kind].breaks === "snap");
		}
	});

	it("a little round from straight behind too, turning no faster than a throw turns anyway", async () => {
		const open = await toss(await by(null));
		for (const round of [-0.8, 0.8]) {
			const { moves, turned } = await toss(await by("car", 1.5, round));
			expect(moves, `${round}`).toEqual(["wallSlam", "throw"]);
			expect(turned, `${round}`).toBeLessThan(open.turned + THROW_ONTO.turn + 0.01);
		}
	});

	it("not something too far, too far round, or that they'd go over", async () => {
		for (const [kind, gap, round] of [
			["car", 3.6, 0],
			["lamp", 1.2, 1.5],
			["crate", 1.2, 0],
		] as const) {
			const { moves } = await toss(await by(kind, gap, round));
			expect(moves, `${kind} ${gap} ${round}`).toEqual(["throw"]);
		}
	});

	it("through a building's window, but not at a wall with none in it", async () => {
		const [kestrel, basalt] = heroes();
		const start = async () => {
			const arena = cityArena();
			arena.props = [];
			arena.crowd = 0;
			const sim = await Sim.create({ arena, fighters: [kestrel, basalt] });
			sims.push(sim);
			return sim;
		};
		// A window and a plain piece of wall at street level, in a front that faces the street: found on the first.
		// (Nothing can be looked along till the physics has been stepped once.)
		const look = await start();
		look.step([NEUTRAL, NEUTRAL]);
		const d = look.destruction;
		if (!d) throw new Error("no buildings");
		const found: Partial<Record<"window" | "wall", { at: [number, number]; out: [number, number] }>> = {};
		for (let i = 0; i < d.count && !(found.window && found.wall); i++) {
			const def = d.def(i);
			if (d.state(i) !== INTACT || (def.kind !== "window" && def.kind !== "wall")) continue;
			// (The row of windows over the street, and the same row of wall.)
			if (def.center.y < 1.2 || def.center.y > 1.9 || found[def.kind]) continue;
			for (const [x, z] of [
				[1, 0],
				[-1, 0],
				[0, 1],
				[0, -1],
			] as const) {
				// Six metres of street in front of it, and it's what's found from there, all the way round.
				const from = { x: def.center.x + x * 1.9, y: 0, z: def.center.z + z * 1.9 };
				if (look.solidAlong(from, x, z, 6) < 6 || look.solidAlong(from, -x, -z, 3) > 1.9) continue;
				const way = Math.atan2(-x, -z);
				let things = 0;
				for (let k = -8; k <= 8; k++)
					if (look.ontoAlong(from, Math.sin(way + k / 8), Math.cos(way + k / 8), 3) < 3) things++;
				if (def.kind === "wall" ? things > 0 : look.ontoAlong(from, -x, -z, 3) >= 3) continue;
				found[def.kind] = { at: [from.x, from.z], out: [x, z] };
				break;
			}
		}
		for (const kind of ["window", "wall"] as const) {
			const spot = found[kind];
			if (!spot) throw new Error(`no ${kind}`);
			const sim = await start();
			const [me, them] = sim.fighters;
			me.pos.x = spot.at[0];
			me.pos.z = spot.at[1];
			me.facing = Math.atan2(spot.out[0], spot.out[1]);
			them.pos.x = me.pos.x + spot.out[0] * 1.1;
			them.pos.z = me.pos.z + spot.out[1] * 1.1;
			const { events, moves, onto } = await toss(sim);
			const through = of(events, "smash").filter((e) => e.chunks > 0 && e.through === 1);
			if (kind === "window") {
				expect(through.length).toBeGreaterThan(0);
				expect(through[0]?.glass).toBe(true);
				expect(moves[0]).toBe("wallSlam");
			} else {
				// (It's a throw like any other: this close to a wall they may come up against it.)
				expect(onto).toBe(false);
				expect(through).toHaveLength(0);
			}
		}
	});

	it("the hurl goes the way it's aimed, whatever's by them", async () => {
		const { events } = await toss(await by("lamp", 1.5, -0.7), [0, 0], Button.Grab);
		expect(of(events, "propHit")).toHaveLength(0);
		expect(FINISHES.throw.damage).toBeGreaterThan(1);
	});
});
