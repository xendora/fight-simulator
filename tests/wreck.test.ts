import * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Blood } from "../src/anim/blood";
import { FloorDamage } from "../src/anim/floorDamage";
import { groundOf } from "../src/anim/groundOf";
import { Paving } from "../src/anim/paving";
import { PavingDamage } from "../src/anim/pavingDamage";
import { Stains } from "../src/anim/stains";
import { WallDents } from "../src/anim/wallDents";
import { cityArena, STARTS, standingAt } from "../src/content/city";
import type { PropKind } from "../src/content/props";
import { WRECK } from "../src/content/wreck";
import { CityView } from "../src/render/cityView";
import type { Debris } from "../src/render/debris";
import { GroundMarks } from "../src/render/groundMarks";
import { holds } from "../src/replay/play";
import { lastRound, readTape, type Tape, writeTape } from "../src/replay/tape";
import { type Destruction, FITTED, GONE, INTACT, LOOSE } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";
import { LAIN, layOf, lieOf, startIn, TURNS, type Wreck, wreckOf } from "../src/sim/wreck";
import { standInCanvas } from "./support/canvas";
import { everyKind, unfought } from "./support/fights";
import { WHOLE_ROUNDS } from "./support/limits";

/** A round goes on in the street as the one before it left it (src/sim/wreck.ts, src/content/wreck.ts). */

beforeAll(standInCanvas);
const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Both stand there for so many ticks. */
const wait = (sim: Sim, ticks: number) => {
	for (let t = 0; t < ticks; t++) sim.step([NEUTRAL, NEUTRAL]);
};

interface Street {
	sim: Sim;
	d: Destruction;
	props: Props;
	/** One of the things in the street, the nth of its kind. */
	one: (kind: PropKind, nth?: number) => number;
}

/** A round at one of the STARTS, in the street as another left it. */
async function round(start: number, wreck: Wreck | null = null, brickwork = false, seed = 9): Promise<Street> {
	const sim = await Sim.create({ arena: cityArena({ start, brickwork }), seed, wreck });
	sims.push(sim);
	const props = sim.props as Props;
	const one = (kind: PropKind, nth = 0) => {
		const of = Array.from({ length: props.count }, (_, i) => i).filter((i) => props.kind(i) === kind);
		return of[nth] as number;
	};
	return { sim, d: sim.destruction as Destruction, props, one };
}

/** A hole knocked in a wall, that way. */
const hole = (d: Destruction, sim: Sim, x: number, y: number, z: number, dx: number, dz: number) =>
	d.smash({ x, y, z }, { x: dx, y: 0, z: dz }, 20, sim.rng);

/** Holes in a few buildings, a floor and all it held brought down, and most of what can happen to a thing in the street. */
async function wrecked(brickwork = false): Promise<Street> {
	const street = await round(0, null, brickwork);
	const { sim, d, props, one } = street;
	hole(d, sim, -19, 1.6, -15, 0, -1);
	hole(d, sim, -14, 1.6, -19, -1, 0);
	for (let x = 15; x < 23; x += 1.2) hole(d, sim, x, 1.2, -14, 0, -1);
	hole(d, sim, 19, 1.6, 14.5, 0, 1);
	const at = (i: number) => ({ ...props.position(i) });
	const push = (i: number, x: number, z: number) =>
		props.hit(i, at(i), { x: x * props.mass(i), y: 0, z: z * props.mass(i) }, 1);
	const none = { x: 0, y: 0, z: 0 };
	// A car blown up, another cut in two, and one only shoved; a lamp post snapped, a hydrant knocked off, a crate smashed
	// and another sent sliding.
	props.catchFire(one("car", 0), 0);
	props.slice(one("car", 1), at(one("car", 1)), 1, 0);
	push(one("car", 2), 3, 1);
	props.hit(one("lamp"), { ...at(one("lamp")), y: 4 }, { x: 300, y: 0, z: 200 }, 9999);
	props.hit(one("hydrant"), at(one("hydrant")), none, 9999);
	props.hit(one("crate", 0), at(one("crate", 0)), none, 9999);
	push(one("crate", 1), 4, 2);
	wait(sim, 420);
	return street;
}

const stands = (d: Destruction, i: number) => d.state(i) === INTACT || d.state(i) === FITTED;
const every = (d: Destruction) => Array.from({ length: d.brickFirst }, (_, i) => i);
const place = (d: Destruction, i: number) => {
	const [x, y, z] = d.now.subarray(i * 7) as unknown as [number, number, number];
	return { x, y, z };
};
const apart = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
	Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe("what a round leaves of the street", () => {
	it("is nothing at all where nothing was broken", async () => {
		const { sim } = await round(3);
		wait(sim, 60);
		expect(wreckOf(sim, standingAt(5))).toBeNull();
	});

	it.each([false, true])("is there at the next, where it came to rest (brickwork: %s)", async (brickwork) => {
		const was = await wrecked(brickwork);
		const left = wreckOf(was.sim, standingAt(4)) as Wreck;
		const now = await round(4, left, brickwork);
		expect(left.down.length).toBeGreaterThan(80);
		// What stood stands, and what was down is down: to the block, and among bricks to the half-brick.
		for (const i of every(was.d)) expect(stands(now.d, i), `block ${i}`).toBe(stands(was.d, i));
		for (const i of every(was.d)) {
			expect(now.d.cracked(i)).toBe(was.d.cracked(i));
			if (stands(was.d, i)) expect(now.d.parts(i)?.length).toBe(was.d.parts(i)?.length);
		}
		// About half the rubble has been cleared, and the rest lies where it did.
		const lay = every(was.d).filter((i) => was.d.state(i) === LOOSE);
		const lies = every(now.d).filter((i) => now.d.state(i) === LOOSE);
		expect(lay.length).toBeGreaterThan(20);
		expect(lies.length / lay.length).toBeGreaterThan(WRECK.left - 0.2);
		expect(lies.length / lay.length).toBeLessThan(WRECK.left + 0.2);
		// (But for what lay on something that's been cleared: that has come down.)
		const moved = lies.map((i) => apart(place(now.d, i), place(was.d, i))).sort((a, b) => a - b);
		expect(moved[moved.length >> 1]).toBeLessThan(0.1);
		expect(moved.at(-1)).toBeLessThan(1.5);
		// And so do the street's things: each is there or it isn't, broken or not, and where it was.
		for (let i = 0; i < was.props.count; i++) {
			const said = `${was.props.kind(i)} ${i}`;
			expect(now.props.present(i), said).toBe(was.props.present(i));
			if (!was.props.present(i)) continue;
			expect(apart(now.props.position(i), was.props.position(i)), said).toBeLessThan(0.3);
			expect([now.props.broken(i), now.props.exploded(i), now.props.sliced(i)], said).toEqual([
				was.props.broken(i),
				was.props.exploded(i),
				was.props.sliced(i),
			]);
			expect(now.props.health(i), said).toBeCloseTo(was.props.health(i), 0);
			expect(now.props.solid(i), said).toBe(was.props.solid(i));
		}
		// (The main under the hydrant still runs.)
		expect([...now.sim.jets.open()]).toEqual([was.props.def(was.one("hydrant")).at]);
	});

	it("has come to rest before anybody's there: nothing moves, and nothing's told of it", async () => {
		const { sim, d, props } = await round(4, wreckOf((await wrecked()).sim, standingAt(4)));
		expect(sim.peekEvents()).toEqual([]);
		const loose = every(d).filter((i) => d.state(i) === LOOSE);
		const lay = loose.map((i) => place(d, i));
		const stood = Array.from({ length: props.count }, (_, i) => ({ ...props.position(i) }));
		wait(sim, 60);
		for (const [k, i] of loose.entries()) expect(apart(place(d, i), lay[k] as THREE.Vector3)).toBeLessThan(0.02);
		for (const [i, at] of stood.entries())
			if (props.present(i)) expect(apart(props.position(i), at), `${props.kind(i)} ${i}`).toBeLessThan(0.02);
		expect(sim.drainEvents().filter((e) => e.type === "smash" || e.type === "collapse")).toEqual([]);
	});

	it(
		"isn't in the way of where the next one starts, wherever that is",
		async () => {
			// Rubble, a wreck, a post and a crate right where they'd stand, or between them.
			for (const start of STARTS.keys()) {
				const { sim, d, props, one } = await round((start + 3) % STARTS.length);
				const [a, b] = standingAt(start);
				const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
				d.smash({ x: -19, y: 1.6, z: -15 }, { x: 0, y: 0, z: -1 }, 20, sim.rng);
				d.smash({ x: 19, y: 1.6, z: -14 }, { x: 0, y: 0, z: -1 }, 20, sim.rng);
				const loose = every(d).filter((i) => d.state(i) === LOOSE);
				expect(loose.length).toBeGreaterThan(5);
				const upright = { x: 0, y: 0, z: 0, w: 1 };
				const [wreck, crate] = [one("car", 3), one("crate", 4)];
				props.hit(wreck, props.position(wreck), { x: 0, y: 0, z: 0 }, 9999);
				props.douse(wreck);
				props.put(wreck, { x: a.x, y: 0.8, z: a.z }, upright);
				props.put(crate, { x: mid.x, y: 2.2, z: mid.z }, upright);
				sim.step([NEUTRAL, NEUTRAL]);
				const left = wreckOf(sim, [a, b]) as Wreck;
				const next = await round(start, left);
				// The wreck's gone, and the crate is back where it was put.
				expect(next.props.present(wreck)).toBe(false);
				expect(next.props.present(crate)).toBe(true);
				const { at } = next.props.def(crate);
				expect(Math.hypot(next.props.position(crate).x - at.x, next.props.position(crate).z - at.z)).toBeLessThan(0.05);
				for (const l of left.lying) {
					const { center } = next.d.def(l.chunk);
					const p = { x: center.x + l.x / LAIN, z: center.z + l.z / LAIN };
					for (const s of [a, b, mid])
						expect(Math.hypot(p.x - s.x, p.z - s.z)).toBeGreaterThan(WRECK.clear.rubble - 0.2);
				}
				for (const f of next.sim.fighters) {
					const s = [a, b][f.index] as typeof a;
					expect(Math.hypot(f.pos.x - s.x, f.pos.z - s.z)).toBeLessThan(1e-6);
				}
			}
		},
		WHOLE_ROUNDS,
	);

	it("goes on from round to round: what was down stays down, and there's less and less of the rubble there was", async () => {
		const first = wreckOf((await wrecked()).sim, standingAt(4)) as Wreck;
		const { sim, d } = await round(4, first, false, 10);
		wait(sim, 30);
		d.smash({ x: 14, y: 1.6, z: 19 }, { x: 1, y: 0, z: 0 }, 20, sim.rng);
		wait(sim, 240);
		const second = wreckOf(sim, standingAt(3)) as Wreck;
		expect(second.down.length).toBeGreaterThan(first.down.length);
		expect(second.down).toEqual(expect.arrayContaining([...first.down]));
		const old = new Set(first.lying.map((l) => l.chunk));
		const still = second.lying.filter((l) => old.has(l.chunk)).length;
		expect(still / old.size).toBeGreaterThan(WRECK.left - 0.25);
		expect(still / old.size).toBeLessThan(WRECK.left + 0.2);
		// (Nothing that's gone for good comes back.)
		const were = new Set(first.down.filter((i) => !old.has(i)));
		expect(second.lying.filter((l) => were.has(l.chunk))).toEqual([]);
	});

	it(
		"can be anything at all, from somebody's own idea of a fight, and there's still a round to be had",
		async () => {
			const rng = new Rng(3);
			const some = <T>(most: number, of: () => T) => Array.from({ length: rng.int(0, most) }, of);
			const any = (most: number) => rng.int(-most, most);
			for (let n = 0; n < STARTS.length; n++) {
				const chunk = () => rng.int(0, 4500);
				const lump = () => ({
					chunk: chunk(),
					x: any(480),
					z: any(480),
					y: rng.int(0, 480),
					up: rng.int(0, 5),
					turn: rng.int(0, 31),
				});
				const four = (last: number) => [any(128), any(128), any(128), any(last)] as [number, number, number, number];
				const thing = () => ({
					prop: rng.int(0, 90),
					half: rng.chance(0.3),
					at: rng.chance(0.2) ? null : ([any(1900), rng.int(-300, 1900), any(1900)] as [number, number, number]),
					lay: four(128),
					health: rng.int(0, 3000),
					broken: rng.chance(0.5),
					burnt: rng.chance(0.3),
					worn: rng.int(0, 5),
					cut: rng.chance(0.3) ? four(1900) : null,
				});
				const nonsense: Wreck = {
					down: some(n * 500, chunk),
					lying: some(200, lump),
					cracked: some(50, chunk),
					laid: some(50, () => ({ chunk: chunk(), left: "0123456789abcdef01234567" })),
					things: some(80, thing),
				};
				const { sim, props } = await round(n, nonsense, n % 2 === 1);
				wait(sim, 90);
				for (const f of sim.fighters) expect(Number.isFinite(f.pos.x + f.pos.y + f.pos.z)).toBe(true);
				for (let i = 0; i < props.count; i++)
					if (props.present(i)) expect(Number.isFinite(props.position(i).y)).toBe(true);
			}
		},
		WHOLE_ROUNDS,
	);

	it("starts beside a building, and not up on the roof of it, once that isn't all there where they'd be", async () => {
		const place = STARTS.findIndex((s) => s.roof);
		const { of, up, gone } = STARTS[place]?.roof ?? { of: "", up: 0, gone: 0 };
		const [one, two] = standingAt(place);
		const down = { x: 0, y: -1, z: 0 };
		const { sim, d } = await round(place);
		const s = d.structures.find((b) => b.name === of) as (typeof d.structures)[number];
		expect(startIn(sim, place)).toBe(place);
		// (A hole in the far corner of it, or all the walls of another building down, is nothing to them.)
		const corner = {
			x: s.center.x + (one.x > two.x ? -1 : 1) * (s.size.x / 2 - 0.8),
			z: s.center.z + (one.z > two.z ? 1 : -1) * (s.size.z / 2 - 0.8),
		};
		d.smash({ ...corner, y: up }, down, 20, sim.rng);
		hole(d, sim, -19, 1.6, -15, 0, -1);
		expect(startIn(sim, place)).toBe(place);
		// (Nor is it to a round anywhere else.)
		for (const n of STARTS.keys()) if (n !== place) expect(startIn(sim, n)).toBe(n);
		// Between them, or under one of them, and it's the street by it.
		for (const at of [one, { x: (one.x + two.x) / 2, z: (one.z + two.z) / 2 }]) {
			const street = await round(place);
			street.d.smash({ x: at.x, y: up, z: at.z }, down, 20, street.sim.rng);
			expect(startIn(street.sim, place)).toBe(gone);
			// (And there it's as any round is: on the ground, and what's come down is down.)
			const next = await round(gone, wreckOf(street.sim, standingAt(gone)));
			wait(next.sim, 60);
			for (const f of next.sim.fighters) expect([f.action.kind, f.pos.y < 0.05]).toEqual(["free", true]);
		}
		// With what holds it up gone it's all on its way down, though none of it has moved yet.
		const falls = await round(place);
		for (let x = s.center.x - 5.6; x < s.center.x + 6; x += 1.1)
			for (const z of [-1, 1])
				falls.d.smash({ x, y: 1.2, z: s.center.z + (z * s.size.z) / 2 }, { x: 0, y: 0, z: -z }, 20, falls.sim.rng);
		for (let z = s.center.z - 4; z < s.center.z + 4.5; z += 1.1)
			for (const x of [-1, 1])
				falls.d.smash({ x: s.center.x + (x * s.size.x) / 2, y: 1.2, z }, { x: -x, y: 0, z: 0 }, 20, falls.sim.rng);
		wait(falls.sim, 2);
		expect(startIn(falls.sim, place)).toBe(gone);
	});

	it("is told near enough by the side that's up and how far round it is", () => {
		for (let up = 0; up < 6; up++)
			for (let turn = 0; turn < TURNS; turn++) expect(lieOf(layOf({ up, turn }))).toEqual({ up, turn });
		// (Leaning a little, or turned a little, it's the nearest of them.)
		const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 1, -0.15, "YXZ"));
		const near = layOf(lieOf(q));
		expect(new THREE.Quaternion(near.x, near.y, near.z, near.w).angleTo(q)).toBeLessThan(0.4);
	});
});

describe("a round that goes on from another, written down", () => {
	it("starts from the same street, and costs little more", () => {
		const tape = unfought(0, 3);
		const things = [
			{
				prop: 4,
				half: false,
				at: [-321, 24, 660],
				lay: [0, 40, 0, -121],
				health: 250,
				broken: false,
				burnt: false,
				worn: 0,
				cut: null,
			},
			{
				prop: 5,
				half: false,
				at: [10, 23, -8],
				lay: [3, -9, 100, 78],
				health: 0,
				broken: true,
				burnt: true,
				worn: 0,
				cut: [126, 1, -20, -33],
			},
			{
				prop: 5,
				half: true,
				at: [44, 23, -8],
				lay: [0, 0, 0, 128],
				health: 0,
				broken: true,
				burnt: true,
				worn: 0,
				cut: [-126, -1, 20, 33],
			},
			{
				prop: 17,
				half: false,
				at: null,
				lay: [0, 0, 0, 128],
				health: 0,
				broken: true,
				burnt: false,
				worn: 0,
				cut: null,
			},
			{
				prop: 21,
				half: false,
				at: [640, 5, 0],
				lay: [90, 0, 0, 90],
				health: 0,
				broken: true,
				burnt: false,
				worn: 2,
				cut: null,
			},
		] as const;
		const one: Wreck = {
			down: [3, 4, 5, 90, 91, 1200, 3900],
			lying: [
				{ chunk: 4, x: -12, z: 7, y: 0, up: 2, turn: 9 },
				{ chunk: 1200, x: 0, z: -40, y: 27, up: 5, turn: 31 },
			],
			cracked: [700],
			laid: [{ chunk: 60, left: "ff3c0fffffffffffffffffff" }],
			things: [...things],
		};
		// (The next: more of the same, one of the things gone since, and a lump kicked on a little.)
		const two: Wreck = {
			down: [...one.down, 3901, 3920],
			lying: [{ ...(one.lying[0] as Wreck["lying"][number]), x: -3 }, one.lying[1] as Wreck["lying"][number]],
			cracked: [],
			laid: [...one.laid, { chunk: 61, left: "000000000000ffffffffffff" }],
			things: things.filter((t) => t.prop !== 4),
		};
		const starts = [null, one, two];
		const rounds = tape.rounds.map((r, k) => ({ ...r, start: { ...r.start, wreck: starts[k] ?? null } }));
		const text = writeTape({ ...tape, rounds });
		const back = readTape(text);
		if (typeof back === "string") throw new Error(back);
		expect(back.rounds.map((r) => r.start.wreck)).toEqual(starts);
		// (Told by what has changed: the second costs less than the first did.)
		const letters = (n: number) =>
			writeTape({ ...tape, rounds: rounds.map((r, k) => (k < n ? r : { ...r, start: { ...r.start, wreck: null } })) })
				.length;
		expect(letters(3) - letters(2)).toBeLessThan(letters(2) - letters(1));
	});

	it("comes out as it did, from a real fight of three rounds, in a few hundred letters more", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const tape = await everyKind(0, 3);
		const wrecks = tape.rounds.map((r) => r.start.wreck);
		expect(wrecks[0]).toBeNull();
		expect(wrecks[2]?.down.length).toBeGreaterThan(0);
		const text = writeTape(tape);
		const back = readTape(text);
		if (typeof back === "string") throw new Error(back);
		expect(back.rounds.map((r) => r.start.wreck)).toEqual(wrecks);
		// (The last round alone, as a link has it: all that the two before it did to the street, and it ends as it did.)
		const alone = readTape(writeTape(lastRound(tape))) as Tape;
		expect(alone.rounds.map((r) => r.start.wreck)).toEqual([wrecks[2]]);
		expect(await holds(alone)).toBe(true);
		const bare = writeTape({ ...tape, rounds: tape.rounds.map((r) => ({ ...r, start: { ...r.start, wreck: null } })) });
		expect(text.length - bare.length).toBeLessThan(1500);
	});
});

describe("the picture of a street that was wrecked before the round began", () => {
	it("has it all down from the first, and none of it is news", async () => {
		const { sim, d } = await round(4, wreckOf((await wrecked()).sim, standingAt(4)));
		const view = new CityView(cityArena({ start: 4 }), d);
		const thrown: string[] = [];
		view.debris = { burst: () => thrown.push("bits"), fling: () => thrown.push("paper") } as unknown as Debris;
		const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
		camera.position.set(0, 30, 0);
		const news = () => Object.values(view.broken).reduce((n, of) => n + of.length, 0);
		view.update(1, camera, [], 1 / 60);
		expect([thrown.length, news()]).toEqual([0, 0]);
		// (Every lump that lies there is drawn as one that has long come apart.)
		const gone = every(d).filter((i) => d.state(i) === GONE).length;
		expect(gone).toBeGreaterThan(20);
		// And what breaks from then on is.
		d.smash({ x: 14, y: 1.6, z: 19 }, { x: 1, y: 0, z: 0 }, 20, sim.rng);
		sim.step([NEUTRAL, NEUTRAL]);
		view.update(1, camera, [], 1 / 60);
		expect(thrown.length).toBeGreaterThan(0);
		expect(news()).toBeGreaterThan(0);
	});

	it("can have the ground put back as the round began on it, as often as it's played again", () => {
		const city = cityArena();
		const ground = groundOf(city);
		const paving = new PavingDamage(new Paving(city), ground);
		const floors = new FloorDamage(city.structures, paving);
		const stains = new Stains(ground);
		const walls = new WallDents(
			city.blocks.filter((b) => b.kind === "wall"),
			city.halfSize,
		);
		const blood = new Blood();
		const marks = new GroundMarks();
		const shop = city.structures.find((s) => s.name === "Corner shop") as (typeof city.structures)[number];
		/** A round's worth of damage, here and there. */
		const fight = (x: number) => {
			ground.crater(x, 1.5, 1.6, 0.3);
			paving.hit(x, 1.5, 1.6, 0.9, 3, 0);
			ground.burn(x + 2, -1, 2);
			floors.hit(shop.center.x + x * 0.1, 0, shop.center.z, 0.8, 0.9);
			stains.settle(x, 4, 2, 0.8, 0.5);
			stains.spread("oil", x, -4, 0.7);
			walls.dent({ x, y: 1.4, z: -city.halfSize }, 0.8, 0.12);
			blood.spill({ x, y: 1, z: 0 }, 1, 0, 60, 0, () => 0.4);
			blood.step(2, () => 0);
			const print = { of: "dust", shape: "left", x, z: 2, yaw: 1, long: 0.14, wide: 0.05, seed: 0.3 } as const;
			marks.lay({ ...print, much: 1, lasts: 20, run: 0 }, false, ground);
		};
		const all = [ground, paving, floors, stains, walls, blood, marks];
		const as = () =>
			JSON.stringify([
				[...ground.heights, ...ground.scorch, ...ground.soot].map((v) => Math.round(v * 1e4)),
				ground.craters,
				[...paving.data],
				[...paving.stones.values()].map(({ key, stage, level, crack, amount, sunk }) => [
					key,
					stage,
					level,
					crack,
					amount,
					sunk,
				]),
				paving.pieces.map(({ x, z, top, state }) => [x, z, top, paving.stones.get(state.key) === state]),
				[...floors.cells.values()].map(({ key, stage, level }) => [key, stage, level]),
				[...stains.bytes],
				walls.faces.map((f) => [...f.depths].map((v) => Math.round(v * 1e4))),
				walls.scars,
				[blood.stainCount, ...blood.stains],
				[marks.count, ...(marks.mesh.instanceMatrix.array as Float32Array)],
			]);
		fight(-6);
		const began = as();
		const back = all.map((it) => it.asItIs());
		for (const x of [-5.5, 7]) {
			fight(x);
			fight(x + 1);
			expect(as()).not.toBe(began);
			for (const put of back) put();
			expect(as()).toBe(began);
		}
		expect(paving.stones.size).toBeGreaterThan(5);
		expect(floors.cells.size).toBeGreaterThan(0);
		expect(walls.scars.length).toBeGreaterThan(0);
		expect(blood.stainCount).toBeGreaterThan(0);
	});
});
