import type { RigidBody } from "@dimforge/rapier3d-simd-compat";
import { afterEach, describe, expect, it } from "vitest";
import type { Step } from "../src/content/answer";
import { type CityDef, cityArena, keptOut, STARTS, standingAt } from "../src/content/city";
import { CROWD, OFFICER } from "../src/content/crowd";
import { DASH } from "../src/content/flow";
import { POLICE } from "../src/content/police";
import { PROP_SPECS, type PropDef } from "../src/content/props";
import { MATCH } from "../src/match";
import { FightTally } from "../src/progress/tally";
import { bodyFor } from "../src/render/carShapes";
import { readTape, writeTape } from "../src/replay/tape";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { canDash } from "../src/sim/combat";
import type { Crowd, Person } from "../src/sim/crowd";
import { type Destruction, LOOSE } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import type { PropBox, Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { offLine, offStood, type Wreck, wreckOf } from "../src/sim/wreck";
import { ChaseShot, citySight, hides, SideShot } from "./support/camera";
import { unfought } from "./support/fights";

/** The police: two of their cars, a few low barriers, and officers who keep to their posts, once the city has answered (5.30). */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

interface Setting {
	seed?: number;
	side?: boolean;
	wreck?: Wreck | null;
	/** With none of it there at all, not even a slot. */
	never?: boolean;
}
async function round(
	answer: Step,
	start: number,
	{ seed = 5, side = false, wreck = null, never = false }: Setting = {},
) {
	const arena = cityArena({ start, side }) as CityDef;
	if (answer) arena.answer = answer;
	if (never) arena.cordon = undefined;
	const sim = await Sim.create({ seed, arena, rules: { seenFrom: side ? "side" : 0 }, wreck });
	sims.push(sim);
	const props = sim.props as Props;
	const { things, posts } = arena.cordon ?? { things: [], posts: [] };
	// (The street's own come first, whatever comes later is last in the list: a car's other half after that.)
	const halves = things.filter((d) => PROP_SPECS[d.kind].breaks === "wreck").length;
	const first = props.count - things.length - halves;
	const people = (sim.crowd as Crowd).people as Person[];
	const officers = people.filter((p) => p.job === "police");
	return { arena, sim, props, things, posts, first, people, officers };
}
/** One of the street's things, set down there (a little over the ground). */
function put({ props }: Pick<Awaited<ReturnType<typeof round>>, "props">, i: number, x: number, z: number): void {
	const { body } = (props as unknown as { list: { body: RigidBody | null }[] }).list[i] as { body: RigidBody | null };
	body?.setTranslation({ x, y: props.half(i).y + 0.05, z }, true);
	body?.setLinvel({ x: 0, y: 0, z: 0 }, true);
}
const wait = (sim: Sim, ticks: number) => {
	for (let t = 0; t < ticks; t++) sim.step([NEUTRAL, NEUTRAL]);
};
const places = STARTS.map((s, i) => [s.by, i] as const);
const far = (a: Readonly<{ x: number; z: number }>, b: Readonly<{ x: number; z: number }>) =>
	Math.hypot(a.x - b.x, a.z - b.z);
/** Points all round something stood there, on the ground. */
function edgeOf({ kind, at, yaw }: PropDef): { x: number; z: number }[] {
	const { half } = PROP_SPECS[kind];
	const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
	const out: { x: number; z: number }[] = [];
	for (let k = -6; k <= 6; k++)
		for (const e of [-1, 1])
			for (const [x, z] of [
				[(k / 6) * half.x, e * half.z],
				[e * half.x, (k / 6) * half.z],
			] as const)
				out.push({ x: at.x + x * c + z * s, z: at.z - x * s + z * c });
	return out;
}

describe("the police, till they've come", () => {
	it("aren't there, and the round is the one it always was, to the last bit", async () => {
		for (const [start, answer] of [
			[1, 0],
			[4, 1],
		] as const) {
			const [now, before] = [await round(answer, start), await round(answer, start, { never: true })];
			const ai = [now, before].map(
				({ sim }) => [new FighterAI(3, "normal", sim), new FighterAI(4, "hard", sim)] as const,
			);
			for (let t = 0; t < 500; t++)
				for (const [k, { sim }] of [now, before].entries()) {
					const [a, b] = sim.fighters;
					const [one, two] = ai[k] as (typeof ai)[number];
					sim.step([one.think(a, b, sim.props ?? undefined), two.think(b, a, sim.props ?? undefined)]);
				}
			expect(now.sim.hash()).toBe(before.sim.hash());
			expect(now.people).toEqual(before.people);
			expect(now.officers).toHaveLength(0);
			for (let i = now.first; i < now.props.count; i++) expect(now.props.present(i)).toBe(false);
			expect(wreckOf(now.sim, standingAt(2))?.things.filter((s) => s.prop >= now.arena.props.length) ?? []).toEqual([]);
		}
	});

	it("have a place kept for each thing of theirs, last in the list, and always the same ones", async () => {
		const [none, some] = [await round(0, 3), await round(2, 7)];
		expect(some.props.count).toBe(none.props.count);
		for (let i = 0; i < none.props.count; i++) expect(some.props.kind(i)).toBe(none.props.kind(i));
		expect(none.things.map((d) => d.kind)).toEqual(["car", "car", "trestle", "trestle", "trestle", "trestle"]);
		for (const [n, d] of some.things.entries()) {
			expect(some.props.present(some.first + n)).toBe(true);
			expect(some.props.def(some.first + n)).toBe(d);
			if (d.kind === "car") expect([d.color, bodyFor(false, d.color ?? 0)]).toEqual([POLICE.paint, "police"]);
		}
		// (And nobody else's car is one of theirs.)
		for (const d of some.arena.props) if (d.color !== undefined) expect(bodyFor(false, d.color)).not.toBe("police");
	});
});

describe("where they stand", () => {
	it.each(places)("by the %s: out of everybody's way, with room round each thing", async (_, start) => {
		for (const side of [false, true]) {
			const { arena, sim, props, things, posts, first, people, officers } = await round(2, start, { side });
			const [one, two] = arena.spawns;
			const up = STARTS[start]?.roof ? 100 : 0;
			// (Up on a roof they've the street to themselves.)
			for (const d of things)
				for (const p of edgeOf(d)) expect(offLine(p.x, p.z, one, two) + up, `${d.kind} of theirs`).toBeGreaterThan(5);
			for (const p of posts) expect(offLine(p.x, p.z, one, two) + up).toBeGreaterThan(5);
			// Nothing of theirs in anything, nor hard up against it.
			const solid = keptOut(arena.structures);
			for (const [n, d] of things.entries())
				for (const p of edgeOf(d)) {
					expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeLessThan(arena.halfSize - 0.3);
					for (const b of solid)
						expect(
							Math.hypot(Math.max(0, Math.abs(p.x - b.x) - b.hx), Math.max(0, Math.abs(p.z - b.z) - b.hz)),
						).toBeGreaterThan(0.5);
					for (let i = 0; i < props.count; i++)
						if (i !== first + n && props.present(i))
							expect(props.distanceTo(i, { ...p, y: 0.4 }), `${d.kind} ${n} by a ${props.kind(i)}`).toBeGreaterThan(
								0.25,
							);
				}
			// Each of them at a post, with nobody stood in any of it.
			expect(officers).toHaveLength(posts.length);
			for (const [n, p] of posts.entries()) expect(far(officers[n] as Person, p)).toBe(0);
			for (const p of people)
				if (p.mood === "walk" || p.mood === "watch")
					expect(Math.min(...things.map((d) => offStood(d, p.x, p.z)))).toBeGreaterThan(CROWD.radius);
			// And none of it has stirred for being stood there.
			wait(sim, 120);
			for (const [n, d] of things.entries()) expect(far(props.position(first + n), d.at)).toBeLessThan(0.02);
			for (const [n, p] of posts.entries()) expect(far(officers[n] as Person, p)).toBeLessThan(OFFICER.off);
		}
	});

	it.each(places)("by the %s: the two of them start as they always did", async (_, start) => {
		const { sim, arena } = await round(2, start);
		wait(sim, 30);
		const room = (p: Vec3, x: number, z: number, max: number) => sim.solidAlong(p, x, z, max);
		const [me, them] = sim.fighters;
		expect(canDash(me, them.pos, room) && canDash(them, me.pos, room)).toBe(true);
		expect(DASH.from).toBeLessThan(far(me.pos, them.pos));
		// (At eye level, whoever the camera's behind.)
		for (const who of [0, 1] as const)
			for (const sweep of [-1, 1]) {
				const shot = new ChaseShot(sim, arena, who);
				shot.cam.sweepIn(sweep);
				let steepest = 0;
				for (let t = 0; t < (MATCH.announce + MATCH.ready) * 60; t++) {
					shot.frame();
					steepest = Math.max(steepest, shot.tilt);
				}
				expect(steepest).toBeLessThan(25);
			}
		const beside = await round(2, start, { side: true });
		for (const sweep of [-1, 1]) {
			const shot = new SideShot(beside.sim, beside.arena);
			shot.cam.sweepIn(sweep);
			for (let t = 0; t < (MATCH.announce + MATCH.ready) * 60; t++) {
				shot.frame();
				expect(shot.cam.hides(0) || shot.cam.hides(1)).toBe(false);
			}
			expect(shot.tilt).toBeLessThan(20);
		}
	});

	it.each(places)("by the %s: whoever the camera's behind sees one of their cars as it starts", async (_, start) => {
		const { sim, arena, props, first } = await round(2, start);
		const sight = citySight(arena, sim);
		const others: PropBox[] = [];
		others.length = props.solidBoxes(others);
		let best = 0;
		for (const sweep of [-1, 1]) {
			const shot = new ChaseShot(sim, arena, 0);
			shot.cam.sweepIn(sweep);
			for (let t = 0; t < MATCH.announce * 60; t++) shot.frame();
			const eye = { ...shot.camera.position };
			for (const i of [first, first + 1]) {
				const at = props.position(i);
				// (Its roof, along its length: that's where its lamps are.)
				let seen = 0;
				for (const [dx, dz] of [
					[0, 0],
					[0.6, 0],
					[-0.6, 0],
					[0, 0.6],
					[0, -0.6],
				] as const) {
					const p = { x: at.x + dx, y: 1.55, z: at.z + dz };
					const hidden = others.some((b) => far(b.center, at) > 0.5 && hides(b, p, eye));
					if (shot.where(p) && sight(p, eye) >= 1 && !hidden) seen++;
				}
				best = Math.max(best, seen / 5);
			}
		}
		expect(best).toBeGreaterThanOrEqual(0.4);
	});

	it.each(places)("by the %s: out of the way of the car that drives off", async (_, start) => {
		const { arena, things } = await round(2, start);
		const { car, way } = arena.getaway as NonNullable<CityDef["getaway"]>;
		const from = arena.props[car] as PropDef;
		const wide = PROP_SPECS[from.kind].half.x;
		const line = [[from.at.x, from.at.z], ...way] as [number, number][];
		for (let k = 0; k + 1 < line.length; k++) {
			const [[ax, az], [bx, bz]] = [line[k], line[k + 1]] as [[number, number], [number, number]];
			for (let u = 0; u <= 1; u += 0.02)
				for (const d of things) expect(offStood(d, ax + (bx - ax) * u, az + (bz - az) * u)).toBeGreaterThan(wide + 0.3);
		}
	});
});

describe("a street that has been fought in", () => {
	it("is cleared where they're to stand, and only there", async () => {
		// A round by the kiosk with a crate where each of two things of theirs is to be in the next one, and another at a post.
		const was = await round(0, 0);
		const { things, posts } = await round(2, 1);
		const post = posts[0] as { x: number; z: number };
		const [car, , board] = things as [PropDef, PropDef, PropDef];
		const all = Array.from({ length: was.props.count }, (_, i) => i);
		const [crate, other, spare] = all.filter((i) => was.props.kind(i) === "crate") as [number, number, number];
		put(was, crate, car.at.x + 0.4, car.at.z);
		put(was, other, board.at.x, board.at.z + 0.1);
		put(was, spare, post.x, post.z);
		wait(was.sim, 240);
		const left = wreckOf(was.sim, standingAt(1)) as Wreck;
		const lies = (i: number) => left.things.find((s) => s.prop === i)?.at;
		expect([lies(crate), lies(other), lies(spare)].every(Boolean)).toBe(true);
		// ...and a lump of a wall in each of their places, and a step away from it.
		const d = was.sim.destruction as Destruction;
		const chunks = left.down.length ? left.down : [];
		const [near, off] = [40, 41];
		expect(d.def(near).kind).toBe("wall");
		const lay = (chunk: number, x: number, z: number) => {
			const { center } = d.def(chunk);
			return { chunk, x: Math.round((x - center.x) * 8), y: 2, z: Math.round((z - center.z) * 8), up: 0, turn: 0 };
		};
		const wreck: Wreck = {
			...left,
			down: [...chunks, near, off].sort((a, b) => a - b),
			lying: [lay(near, car.at.x, car.at.z + 0.5), lay(off, car.at.x - 3, car.at.z)],
		};
		const [none, now] = [await round(0, 1, { wreck }), await round(2, 1, { wreck })];
		const there = ({ props }: typeof now) => [crate, other, spare].map((i) => props.present(i));
		expect(there(none)).toEqual([true, true, true]);
		expect(there(now)).toEqual([false, false, true]);
		const loose = ({ sim }: typeof now) => [near, off].map((c) => (sim.destruction as Destruction).state(c) === LOOSE);
		expect(loose(none)).toEqual([true, true]);
		expect(loose(now)).toEqual([false, true]);
		for (const [n, t] of now.things.entries()) expect(far(now.props.position(now.first + n), t.at)).toBeLessThan(0.02);
		// (Whoever's post it is stands by the crate, not in it.)
		const { x, z } = now.officers[0] as Person;
		expect(now.props.distanceTo(spare, { x, y: 0.3, z })).toBeGreaterThan(CROWD.radius);
		expect(far({ x, z }, post)).toBeLessThan(1.5);
	});

	it("has whatever has been moved or broken of theirs where it was left, and the rest at their new place", async () => {
		const was = await round(2, 1);
		const { props, sim, first, arena } = was;
		const push = (i: number, x: number, z: number) =>
			props.hit(i, { ...props.position(i) }, { x: x * props.mass(i), y: 0, z: z * props.mass(i) }, 1);
		// One of the cars cut in two, a barrier smashed, and another kicked across the street.
		props.slice(first, { ...props.position(first) }, 0, 1);
		props.hit(first + 2, props.position(first + 2), { x: 0, y: 0, z: 0 }, 9999);
		push(first + 3, 3, -3);
		wait(sim, 300);
		const left = wreckOf(sim, standingAt(4)) as Wreck;
		const count = arena.props.length;
		const theirs = left.things.filter((s) => s.prop >= count);
		expect(theirs.map((s) => [s.prop - count, s.half, s.at !== null]).sort()).toEqual([
			[0, false, true],
			[0, true, true],
			[2, false, false],
			[3, false, true],
		]);
		// (It goes in a tape like anything else in the street.)
		const tape = unfought(0, 2);
		const [r0, r1] = tape.rounds as [(typeof tape.rounds)[number], (typeof tape.rounds)[number]];
		const text = writeTape({ ...tape, rounds: [r0, { ...r1, start: { ...r1.start, wreck: left } }] });
		const back = readTape(text);
		expect(typeof back !== "string" && back.rounds[1]?.start.wreck).toEqual(left);
		const now = await round(3, 4, { wreck: left });
		const at = (n: number) => now.props.position(now.first + n);
		expect(now.props.cutOf(now.first)).not.toBeNull();
		expect(far(at(0), props.position(first))).toBeLessThan(0.4);
		expect(now.props.present(now.first + 2)).toBe(false);
		expect(far(at(3), props.position(first + 3))).toBeLessThan(0.3);
		for (const n of [1, 4, 5]) expect(far(at(n), (now.things[n] as PropDef).at)).toBeLessThan(0.02);
		// A round with none of them in it hears nothing of all that.
		const none = await round(0, 4, { wreck: left });
		for (let i = none.first; i < none.props.count; i++) expect(none.props.present(i)).toBe(false);
	});

	it("has one of theirs that's in the way of the next two towed off", async () => {
		const was = await round(2, 1);
		const { sim, first, arena } = was;
		const [one] = standingAt(6);
		put(was, first + 1, one.x, one.z);
		wait(sim, 200);
		const left = wreckOf(sim, standingAt(6)) as Wreck;
		expect(left.things.find((s) => s.prop === arena.props.length + 1)?.at).toBeNull();
		const now = await round(3, 6, { wreck: left });
		expect(now.props.present(now.first + 1)).toBe(false);
	});
});

describe("their officers", () => {
	it("keep to their posts through all that goes on further off, and come back to them once it has moved on", async () => {
		const { sim, posts, officers } = await round(2, 0);
		const crowd = sim.crowd as Crowd;
		const [p] = officers as [Person];
		const [post] = posts as [{ x: number; z: number }];
		// (A wall comes down across the street: everybody else has gone, and they've their eyes on it.)
		crowd.scare("collapse", { x: post.x + 9, y: 0, z: post.z + 2 }, 14, 0, null);
		wait(sim, 60);
		expect([p.mood, p.act]).toEqual(["walk", null]);
		expect(far(p, post)).toBeLessThan(OFFICER.off);
		const [a, b] = sim.fighters;
		const mid = { x: (a.pos.x + b.pos.x) / 2, z: (a.pos.z + b.pos.z) / 2 };
		const off = Math.atan2(mid.x - p.x, mid.z - p.z) - p.heading;
		if (far(p, mid) < 20) expect(Math.abs(Math.atan2(Math.sin(off), Math.cos(off)))).toBeLessThan(0.6);
		// Right by them, they get out of it like anybody.
		crowd.scare("blast", { x: p.x + 1.5, y: 0, z: p.z }, 5, 0, null);
		let furthest = 0;
		for (let t = 0; t < 300; t++) {
			wait(sim, 1);
			furthest = Math.max(furthest, far(p, post));
		}
		expect(furthest).toBeGreaterThan(3);
		for (let t = 0; t < 60 * 25 && !p.settled; t++) wait(sim, 1);
		expect(p.settled).toBe(true);
		expect(far(p, post)).toBeLessThan(OFFICER.off);
	});

	it("never cheer, hold a banner, sit in the car that drives off, or go to a body", async () => {
		for (const [, start] of places) {
			const { sim, people, officers } = await round(3, start, { seed: start + 2 });
			const driver = sim.getaway?.driver ?? -1;
			expect(people[driver]?.job ?? null).toBeNull();
			if (start % 4) continue;
			const [p] = officers as [Person];
			const dead = people.find((o) => !o.job && o.mood === "walk") as Person;
			Object.assign(dead, { x: p.x + 1.5, z: p.z, mood: "dead" });
			for (let t = 0; t < 600; t += 20) {
				wait(sim, 20);
				for (const o of officers) expect([o.fan, o.banner, o.cheer, o.mood === "mourn"]).toEqual([-1, 0, 0, false]);
			}
		}
	});

	it("are hurt like anybody else, and whoever did it is told so: they're in the toll", async () => {
		const { sim, officers, people } = await round(2, 1);
		const [p] = officers as [Person];
		const tally = new FightTally();
		tally.begin(0);
		(sim.crowd as Crowd).scare("blast", { x: p.x, y: 0, z: p.z }, 6, 2, 0, 30);
		const lost: number[] = [];
		for (let t = 0; t < 240; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			const events = sim.drainEvents();
			tally.watch(events, sim.tick);
			for (const e of events) if (e.type === "bystanderDown" && e.by === 0) lost.push(e.who);
		}
		expect(tally.stats.toll.lost[0]).toBe(lost.length);
		expect(lost).toContain(people.indexOf(p));
		expect(p.mood).toBe("dead");
	});
});
