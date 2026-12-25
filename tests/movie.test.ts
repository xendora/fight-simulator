import { PerspectiveCamera, type Vector3 } from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import { heroes } from "../src/content/fighters";
import { ROSTER } from "../src/content/ladder";
import { PIT, pitArena } from "../src/content/pit";
import { PROP_SPECS } from "../src/content/props";
import { MOVIE, SCENES, type Scene, SHOT_KINDS } from "../src/content/scenes";
import { benchFor, castFor, movieRules, stageFor } from "../src/content/stage";
import { muxMp4, readBoxes } from "../src/movie/mp4";
import { type Blocker, blockedAlong, CUTTING, Director, frameShot, keepIn, placeClear } from "../src/render/director";
import { IMPACTS, Impact } from "../src/render/impact";
import { Choreography, checkScene } from "../src/sim/ai/choreographer";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { LAID } from "../src/sim/rules/laid";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { WHOLE_ROUNDS } from "./support/limits";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Play a scene as the app does (its rules set each tick by the script); what happened, and how it ended. */
async function play(scene: Scene, each?: (sim: Sim, script: Choreography) => void) {
	// (As the app sets it up: where the scene is, and who's in it.)
	const sim = await Sim.create({
		seed: scene.seed,
		fighters: castFor(scene, heroes()),
		bench: benchFor(scene),
		arena: stageFor(scene),
		rules: movieRules(scene),
	});
	sims.push(sim);
	const script = new Choreography(scene, scene.seed, sim);
	const events: SimEvent[] = [];
	let koTick = -1;
	let koBeat = -1;
	while (sim.tick < MOVIE.longest * 60) {
		script.setRules(sim.rules, sim.fighters, sim.arena.halfSize);
		sim.step(script.think(sim.tick, sim.fighters[0], sim.fighters[1], sim.props ?? undefined));
		each?.(sim, script);
		for (const e of sim.drainEvents()) {
			events.push(e);
			if (e.type === "ko" && koTick < 0) {
				koTick = sim.tick;
				koBeat = script.beat;
			}
		}
		// (A script can go on past the knockout: it's played to its end.)
		const more = scene.beats.slice(scene.beats.findIndex((b) => b.finish) + 1).length > 0;
		if (koTick >= 0 && sim.tick > koTick + 60 && (!more || script.over)) break;
	}
	return { sim, script, events, koTick, koBeat };
}

describe("movies", () => {
	it("every scene asks only for strings its fighters have, and has a finish", () => {
		for (const scene of SCENES) {
			const [a, b] = castFor(scene, heroes());
			const bench = benchFor(scene).map((d) => d.moveset);
			expect(checkScene(scene, [a.moveset, b.moveset], bench), scene.id).toEqual([]);
		}
	});

	for (const scene of SCENES) {
		it(`${scene.id} plays every beat through, and ends in a knockout at its finish`, {
			timeout: WHOLE_ROUNDS,
		}, async () => {
			const { script, events, koTick, koBeat } = await play(scene);
			// (Every beat got done: none was given up on for taking too long.)
			expect(script.log.filter((l) => !l.done).map((l) => l.beat)).toEqual([]);
			expect(koTick).toBeGreaterThan(0);
			const finish = scene.beats.findIndex((b) => b.finish);
			expect(koBeat).toBeGreaterThanOrEqual(finish);
			// Nobody went down before it.
			const kos = events.filter((e) => e.type === "ko");
			expect(kos.length).toBe(scene.beats.filter((b) => b.finish).length);
			// And the strikes it asks for land: most of the beats that attack hit someone.
			const hits = events.filter((e) => e.type === "hit").length;
			expect(hits).toBeGreaterThan(scene.beats.length);
		});
	}

	it("a rumble: one against one all through, a knockout on the last blow of each fight, and the dead stay where they fell", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const scene = SCENES.find((s) => s.cast) as Scene;
		const names = [...castFor(scene, heroes()), ...benchFor(scene)].map((d) => d.name);
		// (Everybody there is.)
		expect(new Set(names).size).toBe(heroes().length + ROSTER.length);
		const fell = new Map<string, Vec3>();
		// (How long, in ticks, each of them has been stood on one of the dead.)
		const on = [0, 0];
		let longest = 0;
		const { sim, script, events } = await play(scene, (now) => {
			expect(now.fighters.length).toBe(2);
			for (const { def, pos } of now.laid) {
				const was = fell.get(def.name) ?? { ...pos };
				fell.set(def.name, was);
				expect(pos, def.name).toEqual(was);
			}
			for (const [i, f] of now.fighters.entries()) {
				const still = f.action.kind === "free" && f.grounded && f.pos.y < 0.3;
				const near = now.laid.some(({ pos }) => Math.hypot(f.pos.x - pos.x, f.pos.z - pos.z) < LAID.clear - 0.4);
				on[i] = still && near ? (on[i] as number) + 1 : 0;
				longest = Math.max(longest, on[i] as number);
			}
		});
		// Nobody stands on them for more than it takes to step off.
		expect(longest).toBeLessThan(40);
		// Whoever's knocked out is, on the last blow of the string that was to do it, and one more comes in after each but the last.
		const order = events.filter((e) => e.type === "ko" || e.type === "enter").map((e) => e.type);
		expect(order).toEqual([...Array(names.length - 2)].flatMap(() => ["ko", "enter"]).concat("ko"));
		const finishes = scene.beats.flatMap((b, i) => (b.finish ? [i] : []));
		for (const [i, ko] of events.filter((e) => e.type === "ko").entries()) {
			const beat = script.log.find((l) => l.beat === finishes[i]);
			expect(ko.tick).toBeGreaterThanOrEqual(beat?.started ?? Number.POSITIVE_INFINITY);
			expect(ko.tick).toBeLessThanOrEqual((beat?.ended ?? 0) + 1);
		}
		// Everybody's lying there but the one who's left.
		const [last, beaten] = sim.fighters;
		expect([...sim.laid.map((f) => f.def.name), last.def.name, beaten.def.name].sort()).toEqual([...names].sort());
		expect(sim.fighters.map((f) => f.koed)).toEqual([false, true]);
		expect(sim.winner).toBe(0);
		expect(sim.bench.length).toBe(0);
		// And they've been through what stands about in the pit: walls down, things thrown and things blown up.
		const { destruction } = sim;
		const gone = destruction ? [...Array(destruction.count).keys()].filter((i) => destruction.state(i) !== INTACT) : [];
		expect(gone.length).toBeGreaterThan(20);
		for (const type of ["propThrow", "explosion", "collapse"] as const)
			expect(
				events.some((e) => e.type === type),
				type,
			).toBe(true);
	});

	it("the pit's things are clear of each other, of its walls, and of the middle", () => {
		const { structures, props, halfSize } = pitArena();
		const feet = [
			...structures.map((b) => {
				const x = b.chunks.flatMap((c) => [c.center.x - c.half.x, c.center.x + c.half.x]);
				const z = b.chunks.flatMap((c) => [c.center.z - c.half.z, c.center.z + c.half.z]);
				return { name: b.name, x: [Math.min(...x), Math.max(...x)], z: [Math.min(...z), Math.max(...z)] };
			}),
			...props.map((p, i) => {
				const { half } = PROP_SPECS[p.kind];
				const [c, n] = [Math.abs(Math.cos(p.yaw)), Math.abs(Math.sin(p.yaw))];
				const [hx, hz] = [half.x * c + half.z * n, half.x * n + half.z * c];
				return { name: `${p.kind} ${i}`, x: [p.at.x - hx, p.at.x + hx], z: [p.at.z - hz, p.at.z + hz] };
			}),
		] as { name: string; x: [number, number]; z: [number, number] }[];
		for (const [i, a] of feet.entries()) {
			for (const v of [...a.x, ...a.z]) expect(Math.abs(v), a.name).toBeLessThan(halfSize);
			const near = (r: [number, number]) => Math.max(0, r[0], -r[1]);
			expect(Math.hypot(near(a.x), near(a.z)), a.name).toBeGreaterThan(PIT.clear - 0.9);
			for (const b of feet.slice(i + 1)) {
				const over = (p: [number, number], q: [number, number]) => Math.min(p[1], q[1]) - Math.max(p[0], q[0]);
				expect(Math.min(over(a.x, b.x), over(a.z, b.z)), `${a.name}, ${b.name}`).toBeLessThan(0.01);
			}
		}
	});

	it("a rumble keeps both of them in the picture, in every shot of the two of them", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const scene = SCENES.find((s) => s.cast) as Scene;
		const director = new Director();
		director.reset();
		director.cutting = CUTTING.rumble;
		const camera = new PerspectiveCamera(50, 1920 / 800, 0.1, 500);
		const point = camera.position.clone();
		const seen = { frames: 0, out: 0 };
		let beat = -1;
		let past = 0;
		await play(scene, (sim, script) => {
			if (script.beat !== beat && script.current) {
				beat = script.beat;
				if (script.current.shot) director.cue(script.current.shot, script.current.who);
			}
			if (++past % 2 !== 0) return;
			const [a, b] = sim.fighters;
			const cuts = director.cuts;
			director.update(
				camera,
				{ feet: [a.pos, b.pos], height: [1.8, 1.8], flying: [null, null], dead: sim.laid.map((l) => l.pos) },
				1 / 30,
			);
			const shot = director.shot?.kind;
			if (cuts !== director.cuts || !["profile", "orbit", "twoShot", "tracking", "wide", "field"].includes(shot ?? ""))
				return;
			camera.updateMatrixWorld();
			seen.frames++;
			for (const f of sim.fighters)
				for (const up of [0, 1.8]) {
					const { x, y, z } = point.set(f.pos.x, f.pos.y + up, f.pos.z).project(camera);
					if (Math.abs(x) > 1 || Math.abs(y) > 1 || z > 1) seen.out++;
				}
		});
		expect(seen.frames).toBeGreaterThan(1500);
		expect(seen.out).toBe(0);
	});

	it("a trade is both of them at it: several blows a second, met in every way there is, the lead going back and forth", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const scene = SCENES.find((s) => s.beats.some((b) => b.act.do === "trade")) as Scene;
		const { script, events } = await play(scene);
		const trades = script.log.filter((l) => scene.beats[l.beat]?.act.do === "trade");
		expect(trades.length).toBeGreaterThan(5);
		const within = (e: SimEvent) => trades.some((l) => e.tick >= l.started && e.tick <= l.ended);
		const blows = events.filter((e) => e.type === "attack" && within(e));
		const seconds = trades.reduce((sum, l) => sum + (l.ended - l.started) / 60, 0);
		expect(blows.length / seconds).toBeGreaterThan(3);
		for (const how of ["hit", "block", "parry", "slip"]) {
			expect(events.filter((e) => e.type === how && within(e)).length, how).toBeGreaterThan(5);
		}
		// Every go was played, and one after another they're as often as not the other one's.
		for (const l of trades) {
			const act = (scene.beats[l.beat] as Scene["beats"][number]).act;
			if (act.do !== "trade") continue;
			const played = new Set(script.notes.filter((n) => n.beat === l.beat).map((n) => n.go));
			expect(played.size, `beat ${l.beat + 1}`).toBe(act.goes.length);
		}
		const who = script.notes.map((n) => n.who);
		expect(who.filter((w, i) => i > 0 && w !== who[i - 1]).length).toBeGreaterThan(30);
	});

	it("shades come when they're called, are fought through to the last, and go back to dust; they hurt nobody", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const scene = SCENES.find((s) => s.shades) as Scene;
		const { sim, events } = await play(scene);
		const of = (how: string) => events.filter((e) => e.type === "shade" && e.how === how).length;
		const called = scene.beats.reduce((n, b) => n + (b.act.do === "call" ? b.act.shades : 0), 0);
		expect(called).toBeGreaterThanOrEqual(40);
		expect(of("rise")).toBe(called);
		expect(of("hit")).toBe(called);
		expect(of("gone")).toBe(called);
		expect(sim.crowd?.shades.up()).toBe(0);
		// (They aren't people: nobody's death is reported, and no blow of theirs is.)
		expect(events.some((e) => e.type === "bystanderDown")).toBe(false);
	});

	it("a scene can go on past the knockout: the winner walks off, and the one who lost is on his feet again", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const scene = SCENES.find((s) => s.beats.some((b) => b.act.do === "rise")) as Scene;
		const { sim, script, koTick } = await play(scene);
		expect(script.over).toBe(true);
		expect(script.log.filter((l) => !l.done)).toEqual([]);
		expect(sim.tick).toBeGreaterThan(koTick + 300);
		expect(sim.winner).toBe(0);
		expect(sim.fighters[1].koed).toBe(false);
		expect(sim.fighters[1].action.kind).toBe("free");
	});

	it("nobody goes anywhere near what holds the plain in (it isn't drawn)", { timeout: WHOLE_ROUNDS }, async () => {
		const scene = SCENES.find((s) => s.place === "plain") as Scene;
		const { sim, events } = await play(scene);
		expect(events.some((e) => e.type === "wallCrack")).toBe(false);
		for (const f of sim.fighters)
			expect(Math.max(Math.abs(f.pos.x), Math.abs(f.pos.z))).toBeLessThan(sim.arena.halfSize - 20);
	});

	it("the same scene plays out the same way every time", { timeout: WHOLE_ROUNDS }, async () => {
		const scene = SCENES[0] as Scene;
		const one = await play(scene);
		const two = await play(scene);
		expect(two.koTick).toBe(one.koTick);
		expect(two.sim.hash()).toBe(one.sim.hash());
	});

	it("a super hurl knocks out against the wall at the end of its flight, not as it's let go", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const scene = SCENES.find((s) =>
			s.beats.some((b) => b.finish && b.act.do === "grab" && b.act.finish === "superHurl"),
		);
		if (!scene) return;
		const { events, koTick } = await play(scene);
		const hurl = events.find((e) => e.type === "superHurl");
		expect(hurl).toBeDefined();
		expect(koTick).toBeGreaterThan((hurl as SimEvent).tick + 10);
	});
});

describe("the director", () => {
	const subjects = {
		feet: [
			{ x: -2, y: 0, z: 0 },
			{ x: 2, y: 0, z: 0 },
		] as [Vec3, Vec3],
		height: [1.8, 1.9] as [number, number],
		flying: [null, { x: 1, z: 0 }] as [null, { x: number; z: number }],
	};

	it("every shot looks toward the fighter it's on, from somewhere else", () => {
		for (const kind of SHOT_KINDS) {
			for (const side of [1, -1] as const) {
				const take = { kind, on: 1 as const, t: 1, hold: 2, side, baseX: 1, baseZ: 0, scripted: false };
				const f = frameShot(take, subjects);
				const away = Math.hypot(f.eye.x - f.look.x, f.eye.y - f.look.y, f.eye.z - f.look.z);
				// (Even the closest, on the eyes, is most of a metre off.)
				expect(away, kind).toBeGreaterThan(0.6);
				// (Looking at them or the two of them, within a few metres of the one it's on.)
				const on = subjects.feet[1];
				expect(Math.hypot(f.look.x - on.x, f.look.z - on.z), kind).toBeLessThan(5);
				expect(f.eye.y, kind).toBeGreaterThan(0);
			}
		}
	});

	it("never goes into a wall: it comes in to this side of it", () => {
		// A wall across x = 3 (the camera wants to be beyond it).
		const sight = (from: Readonly<Vec3>, to: Readonly<Vec3>) => {
			if ((from.x - 3) * (to.x - 3) >= 0) return 1;
			return (3 - from.x) / (to.x - from.x);
		};
		const f = { eye: { x: 10, y: 2, z: 0 }, look: { x: 0, y: 1, z: 0 }, fov: 40, roll: 0 };
		placeClear(f, sight);
		expect(f.eye.x).toBeLessThan(3);
		expect(f.eye.x).toBeGreaterThan(2);
	});

	it("turns to whoever a shot must have in it, opens the lens if it has to, and leaves a good shot alone", () => {
		const shot = () => ({ eye: { x: 0, y: 1, z: 10 }, look: { x: 0, y: 1, z: 0 }, fov: 30, roll: 0 });
		const inIt = (f: ReturnType<typeof shot>, p: Vec3) => {
			const camera = new PerspectiveCamera(f.fov, 2.4, 0.1, 100);
			camera.position.set(f.eye.x, f.eye.y, f.eye.z);
			camera.lookAt(f.look.x, f.look.y, f.look.z);
			camera.updateMatrixWorld();
			const v = camera.position.clone().set(p.x, p.y, p.z).project(camera);
			return Math.max(Math.abs(v.x), Math.abs(v.y));
		};
		const near = [
			{ x: -1, y: 0, z: 0 },
			{ x: 1, y: 1.8, z: 0 },
		];
		const kept = shot();
		keepIn(kept, near, 2.4);
		expect(kept).toEqual(shot());
		// Off to one side: turned to, through the same lens.
		const aside = near.map((p) => ({ ...p, x: p.x + 7 }));
		const turned = shot();
		keepIn(turned, aside, 2.4);
		expect(turned.fov).toBe(30);
		for (const p of aside) expect(inIt(turned, p)).toBeLessThan(0.85);
		// One of them high over the other: a wider one.
		const high = [near[0] as Vec3, { x: 1, y: 8, z: 0 }];
		const wide = shot();
		keepIn(wide, high, 2.4);
		expect(wide.fov).toBeGreaterThan(35);
		for (const p of high) expect(inIt(wide, p)).toBeLessThan(0.85);
		// And small in it, with so much of it asked to be theirs: a longer one.
		const long = shot();
		keepIn(long, near, 2.4, 0.9);
		expect(long.fov).toBeLessThan(20);
		for (const p of near) expect(inIt(long, p)).toBeLessThan(0.85);
	});

	it("goes round to where it sees them both, if there is something in front of one of them", () => {
		const director = new Director();
		director.reset();
		director.cutting = CUTTING.rumble;
		const camera = new PerspectiveCamera(50, 2.4, 0.1, 100);
		const feet: [Vec3, Vec3] = [
			{ x: -1.5, y: 0, z: 0 },
			{ x: 1.5, y: 0, z: 0 },
		];
		const s = { feet, height: [1.8, 1.8] as [number, number], flying: [null, null] as [null, null] };
		const run = () => {
			for (let i = 0; i < 60; i++) director.update(camera, s, 1 / 30);
			return camera.position.clone();
		};
		director.cue({ kind: "profile", hold: 60 }, 0);
		const open = run();
		// A van's end between it and one of them.
		const at = open.clone().lerp(camera.position.clone().set(1.5, 1, 0), 0.5);
		const van: Blocker = { x: at.x, z: at.z, yaw: 0, halfX: 0.7, halfZ: 0.7, bottom: 0, top: 2 };
		director.blocked = (from, to) => blockedAlong(from, to, [van], 1);
		const round = run();
		expect(round.distanceTo(open)).toBeGreaterThan(0.5);
		for (const f of feet)
			for (const y of [0.8, 1.6]) expect(blockedAlong({ ...f, y }, round, [van], 1), `${f.x} ${y}`).toBe(1);
	});

	it("shoots the two of them from one side of the line, whichever of them the shot is on", () => {
		const director = new Director();
		director.reset();
		director.cutting = CUTTING.exchange;
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
		const sides = new Set<number>();
		for (const on of [0, 1, 0, 1] as const) {
			for (const kind of ["profile", "twoShot"] as const) {
				director.cue({ kind, hold: 1 }, on);
				for (let f = 0; f < 40; f++) director.update(camera, { ...subjects, flying: [null, null] }, 1 / 60);
				expect(director.shot?.kind).toBe(kind);
				sides.add(Math.sign(camera.position.z));
			}
		}
		expect(sides.size).toBe(1);
	});

	it("keeps a script's shot on till the next comes, in an exchange, rather than cut away for a moment", () => {
		const director = new Director();
		director.reset();
		director.cutting = CUTTING.exchange;
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
		director.cue({ kind: "alone", hold: 1 }, 1);
		for (let f = 0; f < 90; f++) director.update(camera, { ...subjects, flying: [null, null] }, 1 / 60);
		expect(director.shot?.kind).toBe("alone");
	});

	it("takes another shot than one that a wall pushes right up against them", () => {
		// The two of them along an alley: from the side there's no room for the shot that's asked for, only for one along it.
		const alley = (from: Readonly<Vec3>, to: Readonly<Vec3>) => {
			const over = Math.max(Math.abs(from.z), Math.abs(to.z)) - 0.9;
			return over <= 0 ? 1 : 1 - over / Math.abs(to.z - from.z);
		};
		const director = new Director();
		director.reset();
		director.sight = alley;
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
		director.cue({ kind: "profile", hold: 2 }, 0);
		for (let f = 0; f < 60; f++) director.update(camera, { ...subjects, flying: [null, null] }, 1 / 60);
		expect(director.shot?.kind).toBe("overShoulder");
		expect(Math.abs(camera.position.z)).toBeLessThan(0.9);
		for (const { x, z } of subjects.feet)
			expect(Math.hypot(camera.position.x - x, camera.position.z - z)).toBeGreaterThan(1.1);
		// (In a room with no room anywhere, it's the one asked for, and it isn't given up again and again for another.)
		director.reset();
		director.sight = (from, to) => Math.min(1, 0.7 / Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z));
		director.cue({ kind: "profile", hold: 2 }, 0);
		for (let f = 0; f < 110; f++) director.update(camera, { ...subjects, flying: [null, null] }, 1 / 60);
		expect(director.cuts).toBeLessThan(3);
	});

	it("looks somebody in the face only with their head up: the script's shot of one waits for that", () => {
		const up = { x: 2, y: 1.75, z: 0 };
		const lying = { x: 2.9, y: 0.22, z: 0 };
		const seen = (head: Vec3) => ({
			...subjects,
			heads: [{ x: -2, y: 1.65, z: 0 }, head] as [Vec3, Vec3],
			flying: [null, null] as [null, null],
		});
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
		const director = new Director();
		const run = (head: Vec3, frames: number) => {
			for (let f = 0; f < frames; f++) director.update(camera, seen(head), 1 / 60);
		};
		const off = (at: Vec3) => Math.hypot(camera.position.x - at.x, camera.position.y - at.y, camera.position.z - at.z);
		director.reset();
		director.cutting = CUTTING.duel;
		director.cue({ kind: "profile", hold: 1 }, 0);
		run(up, 60);
		// Flat on their back as it's asked for: it stays side-on till they're up, and then it's their face, for as long as it was to be.
		director.cue({ kind: "eyes", hold: 1 }, 1);
		run(lying, 90);
		expect(director.cuts).toBe(1);
		expect(off(lying)).toBeGreaterThan(3);
		run(up, 30);
		expect(director.cuts).toBe(2);
		expect(off(up)).toBeLessThan(1.1);
		// Knocked down in the middle of one, it's another shot of them, and no other of a face.
		director.cue({ kind: "eyes", hold: 3 }, 1);
		run(up, 60);
		run(lying, 90);
		expect(["eyes", "closeUp"]).not.toContain(director.shot?.kind);
		expect(off(lying)).toBeGreaterThan(1.1);
		// (Knocked out, there's a shot of it from over them.)
		director.reset();
		const out = { ...seen(lying), gaze: [null, { x: 0, y: 1, z: 0 }] as [null, Vec3] };
		director.cue({ kind: "eyes", hold: 1 }, 1);
		for (let f = 0; f < 30; f++) director.update(camera, out, 1 / 60);
		expect(director.shot?.kind).toBe("eyes");
		expect(camera.position.y).toBeGreaterThan(0.9);
	});

	it("comes in front of a car in the way, or rises to look over it", () => {
		const car: Blocker = { x: 5, z: 0, yaw: 0, halfX: 1, halfZ: 2, bottom: 0, top: 1.5 };
		const blocked = (from: Readonly<Vec3>, to: Readonly<Vec3>) => blockedAlong(from, to, [car], 1);
		expect(blocked({ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 })).toBeCloseTo(0.4, 5);
		expect(blocked({ x: 0, y: 1, z: 0 }, { x: 10, y: 5, z: 0 })).toBe(1);
		// Near the camera, far from them: it comes in front of it.
		const near2 = (from: Readonly<Vec3>, to: Readonly<Vec3>) => blockedAlong(from, to, [{ ...car, x: 15 }], 1);
		const far = { eye: { x: 20, y: 1, z: 0 }, look: { x: 0, y: 1, z: 0 }, fov: 40, roll: 0 };
		placeClear(far, null, near2);
		expect(far.eye.x).toBeLessThan(14);
		expect(far.eye.y).toBe(1);
		expect(near2(far.look, far.eye)).toBe(1);
		// Right by them, so that in front of it would be on top of them: it looks over it.
		const close = (from: Readonly<Vec3>, to: Readonly<Vec3>) => blockedAlong(from, to, [{ ...car, x: 2 }], 1);
		const near = { eye: { x: 7, y: 1, z: 0 }, look: { x: 0, y: 1, z: 0 }, fov: 40, roll: 0 };
		placeClear(near, null, close);
		expect(close(near.look, near.eye)).toBe(1);
		expect(near.eye.x).toBe(7);
		expect(near.eye.y).toBeGreaterThan(1.5);
		// So near them, and so tall, that neither will do: it stays, for another shot to be found, and isn't on top of them.
		const tall = { ...car, x: 0.8, halfX: 0.4, top: 20 };
		const past = { eye: { x: 7, y: 1, z: 0 }, look: { x: 0, y: 1, z: 0 }, fov: 40, roll: 0 };
		expect(placeClear(past, null, (from, to) => blockedAlong(from, to, [tall], 1))).toBeLessThan(0.6);
		expect(past.eye).toEqual({ x: 7, y: 1, z: 0 });
	});
});

describe("a duel's heaviest blows", () => {
	const TICK = 1 / 60;

	it("turn the whole picture white and black a few times in the film: the last of an exchange, and the knockout", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const scene = SCENES.find((s) => s.style === "duel") as Scene;
		const { events, koTick } = await play(scene);
		const impact = new Impact();
		impact.style = CUTTING.duel.impacts;
		const white: number[] = [];
		for (let tick = 0; tick <= koTick + 30; tick++) {
			for (const e of events) {
				if (e.tick !== tick) continue;
				if (e.type === "ko") impact.landed({ victim: e.victim, weight: 1, move: "ko", ko: true });
				// (What counts as the last of an exchange, as `GameView.handleWorld` has it.)
				else if (e.type === "hit" && e.damage > 0) {
					const last = e.ender === true && e.combo >= 2 && e.strength >= 0.7;
					impact.landed({ victim: e.victim, weight: e.strength, move: e.move, at: e.point, last, counter: e.counter });
				}
			}
			const before = impact.negatives;
			impact.update(TICK, () => false);
			if (impact.negatives > before) white.push(tick);
		}
		// (Not for every blow that counts: there are as many again that only take the colour from round them.)
		expect(white.length).toBeGreaterThanOrEqual(4);
		expect(white.length).toBeLessThanOrEqual(8);
		expect(impact.moments).toBeGreaterThan(white.length + 3);
		expect(white.at(-1) as number).toBeGreaterThan(koTick);
		// (A good way apart, all of them. Real time runs no faster than the ticks do.)
		for (let k = 1; k < white.length; k++)
			expect(((white[k] as number) - (white[k - 1] as number)) * TICK).toBeGreaterThan(1);
	});

	it("are the duel's own: the other style's are a fight's", () => {
		expect(CUTTING.duel.impacts).toBe(IMPACTS.duel);
		expect(CUTTING.action.impacts).toBe(IMPACTS.fight);
	});

	it("the camera's held still for one to be seen, and shaken by it after", () => {
		const director = new Director();
		director.reset();
		director.cutting = CUTTING.duel;
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
		const subjects = {
			feet: [
				{ x: -0.6, y: 0, z: 0 },
				{ x: 0.6, y: 0, z: 0 },
			] as [Vec3, Vec3],
			height: [1.8, 1.9] as [number, number],
			flying: [null, null] as [null, null],
		};
		const frame = (still: boolean) => {
			director.update(camera, subjects, TICK, still);
			return camera.position.clone();
		};
		for (let f = 0; f < 30; f++) frame(false);
		const hit: SimEvent = {
			type: "hit",
			tick: 0,
			attacker: 0,
			victim: 1,
			move: "hook",
			damage: 40,
			counter: false,
			launch: false,
			combo: 2,
			comboDamage: 80,
			point: { x: 0.4, y: 1.5, z: 0 },
			strength: 1,
			ender: true,
		};
		director.handle([hit]);
		const moves = (eyes: Vector3[]) => eyes.slice(1).map((eye, k) => eye.distanceTo(eyes[k] as Vector3));
		const held = Array.from({ length: 6 }, () => frame(true));
		expect(Math.max(...moves(held))).toBeLessThan(0.005);
		// (Centimetres, once it's back.)
		const after = [held.at(-1) as Vector3, ...Array.from({ length: 4 }, () => frame(false))];
		expect(Math.max(...moves(after))).toBeGreaterThan(0.02);
	});
});

describe("the film's file", () => {
	it("is an MP4 with one video track, its frames in one chunk and the index after", () => {
		const avcC = new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 0]);
		const samples = Array.from({ length: 5 }, (_, i) => ({
			data: new Uint8Array(100 + i).fill(i),
			duration: 3000,
			key: i === 0,
		}));
		const file = muxMp4({ width: 1920, height: 800, timescale: 90_000, avcC, samples });
		const boxes = readBoxes(file);
		expect(boxes.map((b) => b.type)).toEqual(["ftyp", "mdat", "moov"]);
		const find = (list: typeof boxes, path: string[]): (typeof boxes)[number] | undefined => {
			const [head, ...rest] = path;
			const b = list.find((x) => x.type === head);
			return rest.length === 0 || !b?.children ? b : find(b.children, rest);
		};
		for (const box of ["stsd", "stts", "stss", "stsc", "stsz", "stco"])
			expect(find(boxes, ["moov", "trak", "mdia", "minf", "stbl", box]), box).toBeDefined();
		// The frames are where the index says: just after mdat's header.
		const mdat = boxes[1] as (typeof boxes)[number];
		expect(mdat.size).toBe(8 + samples.reduce((n, s) => n + s.data.length, 0));
		const at = (boxes[0] as (typeof boxes)[number]).size + 8;
		expect(file[at]).toBe(0);
		expect(file[at + 100]).toBe(1);
	});
});
