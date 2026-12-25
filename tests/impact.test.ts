import { type InstancedMesh, PerspectiveCamera, Vector3 } from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Animator } from "../src/anim/animator";
import { poseOrder } from "../src/anim/pair";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { strengthOf } from "../src/content/damage";
import { type FighterDef, heroes } from "../src/content/fighters";
import { FLOW } from "../src/content/flow";
import { LIGHT_STOP, MOVES, type MoveDef, type MoveId, totalFrames } from "../src/content/moves";
import { CLAP, OWN_POWER } from "../src/content/power";
import { Effects } from "../src/render/effects";
import { FighterView } from "../src/render/fighterView";
import { type Blow, driven, heft, IMPACTS, Impact, REST, SEEN } from "../src/render/impact";
import { useLook } from "../src/render/look";
import { Shockwaves } from "../src/render/shockwave";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";

/** How blows are told apart: an ordinary one hardly stops anyone, a heavy one is held, and knocks the colour out of the picture. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
	useLook("gritty");
});

async function duel(gap = 1.2, fighters?: [FighterDef, FighterDef]): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena, fighters });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

const all = Object.values(MOVES);
/** Strikes that take them off their feet, or are for someone off them already. */
const floors = (m: MoveDef) => Boolean(m.launch || m.knockdown || m.downed || m.spike);
const TICK = 1 / 60;

describe("how long a blow holds them", () => {
	it("an ordinary blow hardly at all, a heavy one a good while", () => {
		// (Basalt's own are heavy whatever they do: it's what a light blow can't stop him through. See ARMOUR.)
		const ordinary = all.filter((m) => !floors(m) && m.damage <= 1.5 && m.part !== "head" && m.only !== "basalt");
		expect(ordinary.length).toBeGreaterThan(6);
		for (const m of ordinary) expect(m.hitStop, m.name).toBeLessThanOrEqual(LIGHT_STOP);
		for (const m of all.filter((m) => m.damage >= 2)) expect(m.hitStop, m.name).toBeGreaterThanOrEqual(9);
	});

	it("a blow on a guard never holds them longer than the same blow landing", async () => {
		for (const id of ["jab", "frontKick", "tigerPalm"] as MoveId[]) {
			const held = async (guard: boolean) => {
				const sim = await duel();
				const [a, b] = sim.fighters;
				// (Guarding a while already: a guard just gone up would parry it.)
				for (let t = 0; guard && t < 20; t++) sim.step([NEUTRAL, makeInput(0, 0, Button.Block)]);
				setAction(a, "attack", totalFrames(MOVES[id]), id);
				for (let t = 0; t < 30; t++) {
					sim.step([NEUTRAL, makeInput(0, 0, guard ? Button.Block : 0)]);
					if (sim.drainEvents().some((e) => e.type === (guard ? "block" : "hit"))) return b.hitStop;
				}
				throw new Error(`${id} never landed`);
			};
			expect(await held(true), id).toBeLessThanOrEqual(await held(false));
		}
	});

	it("a string is as easy to press as if it did: the next press carries it on for a while after each blow", async () => {
		// Each press as late as it may be: the jab, the cross and the low kick freeze nobody, and are over soon.
		for (const [first, second, button] of [
			["jab", "cross", Button.Punch],
			["jab", "lowKick", Button.Kick],
			["cross", "hook", Button.Punch],
			["lowKick", "craneKick", Button.Kick],
		] as const) {
			const sim = await duel();
			setAction(sim.fighters[0], "attack", totalFrames(MOVES[first]), first);
			let landed = -1;
			const started: string[] = [];
			for (let t = 0; t < 60; t++) {
				const press = landed >= 0 && t === landed + FLOW.stringFor - 1;
				sim.step([makeInput(0, 0, press ? button : 0), NEUTRAL]);
				for (const e of sim.drainEvents()) {
					if (e.type === "hit" && landed < 0) landed = t;
					if (e.type === "attack") started.push(e.move);
				}
			}
			expect(started, `${first}, then pressed late`).toEqual([second]);
		}
		// (A fifth of a second and more: about as quick as anyone presses buttons without hurrying.)
		expect(FLOW.stringFor * TICK).toBeGreaterThan(0.2);
	});

	it("a light strike snaps back: it isn't left hanging out there", async () => {
		const out = async (id: MoveId, joint: "fistL" | "fistR") => {
			const sim = await duel(1);
			const animator = new Animator();
			const joints = newJoints();
			const [a] = sim.fighters;
			const reach = () => {
				joints.step = TICK;
				return solveSkeleton(animator.update(a, 1, TICK), a.def.look.bulk, joints)[joint].z;
			};
			for (let t = 0; t < 40; t++) reach();
			const home = reach();
			setAction(a, "attack", totalFrames(MOVES[id]), id);
			const path: number[] = [];
			for (let t = 0; t < 50; t++) {
				sim.step([NEUTRAL, NEUTRAL]);
				path.push(reach() - home);
			}
			const peak = Math.max(...path);
			return path.filter((z) => z > 0.75 * peak).length;
		};
		// (Ticks with the fist at three quarters of its reach or more: a hand-drawn jab is out for two frames of film, five of these.)
		expect(await out("jab", "fistL")).toBeLessThanOrEqual(9);
		expect(await out("cross", "fistR")).toBeLessThanOrEqual(10);
	});
});

describe("what a heavy blow does to the picture", () => {
	const WHERE = { x: 1, y: 1.4, z: -2 };
	const WAY = { x: 0, y: 0, z: -1 };
	const blow = (weight: number, more: Partial<Blow> = {}): Blow => ({
		victim: 1,
		weight,
		move: "hook",
		by: 0,
		at: WHERE,
		way: WAY,
		reach: 1.4,
		...more,
	});
	/** A knockout as it's told of: by itself, without where. */
	const KO: Blow = { victim: 1, weight: 1, move: "ko", ko: true };
	const styled = (style: keyof typeof IMPACTS) => {
		const impact = new Impact();
		impact.style = IMPACTS[style];
		return impact;
	};
	/** Sixty frames a second of it, all of this landing on the first, and the one hit held for so many of them. */
	const play = (impact: Impact, landing: Blow[], frozen = 12, frames = 90) =>
		Array.from({ length: frames }, (_, f) => {
			if (f === 0) for (const b of landing) impact.landed(b);
			const gone = impact.update(TICK, () => f < frozen) !== null;
			const { drained, whole, negative, still } = impact;
			return { f, drained, whole, negative, still, gone };
		});
	const negatives = (seen: ReturnType<typeof play>) => seen.filter((s) => s.negative).map((s) => s.f);

	it("starts on the very frame it lands, however long slow motion draws out the freeze, and the colour only comes back", () => {
		for (const style of ["fight", "duel"] as const) {
			for (const frozen of [0, 9, 26, 80]) {
				const seen = play(styled(style), [blow(1)], frozen);
				expect(seen[0]?.drained, `${style}, held ${frozen} frames`).toBe(1);
				for (let f = 1; f < seen.length; f++)
					expect(seen[f]?.drained).toBeLessThanOrEqual(seen[f - 1]?.drained as number);
				// (Long enough to be seen, and back within a third of a second.)
				expect(seen.filter((s) => s.drained === 1).length * TICK).toBeGreaterThan(0.08);
				expect((seen.filter((s) => s.drained > 0).at(-1)?.f as number) * TICK).toBeLessThan(0.33);
				expect(seen.findIndex((s) => s.gone)).toBe(frozen);
			}
		}
	});

	it("is for a heavy blow: not an ordinary one, or a car blowing up, or a wall coming down", () => {
		for (const id of ["jab", "cross", "hook", "roundhouse", "frontKick"] as const)
			expect(play(styled("fight"), [blow(strengthOf(MOVES[id].damage))])[0]?.drained, id).toBe(0);
		for (const move of ["explosion", "collapse", "debris", "thrownProp"])
			for (const style of ["fight", "duel"] as const)
				expect(play(styled(style), [blow(1, { move })])[0]?.drained, move).toBe(0);
	});

	it("is only round the blow, but for the biggest: a knockout, and in a duel the last of an exchange", () => {
		expect(play(styled("fight"), [blow(1)])[0]?.whole).toBe(false);
		expect(play(styled("fight"), [blow(0.9, { last: true })])[0]?.whole).toBe(false);
		expect(play(styled("duel"), [blow(1)])[0]?.whole).toBe(false);
		expect(play(styled("duel"), [blow(0.7, { last: true })])[0]?.whole).toBe(true);
		// (Whatever did it: a jab will do, or a blast. And it lasts longest.)
		for (const style of ["fight", "duel"] as const) {
			const ko = play(styled(style), [KO, blow(0.4)]);
			expect(ko[0]).toMatchObject({ drained: 1, whole: true });
			expect(play(styled(style), [KO, blow(1, { move: "explosion" })])[0]?.whole).toBe(true);
			const last = play(styled(style), [blow(1, { last: true })]);
			expect(ko.filter((s) => s.drained > 0).length).toBeGreaterThan(last.filter((s) => s.drained > 0).length);
		}
	});

	it("turns white and black only in a duel, for a moment, and not until the blow has been seen", () => {
		expect(negatives(play(styled("fight"), [KO]))).toEqual([]);
		expect(negatives(play(styled("duel"), [blow(1)]))).toEqual([]);
		const last = play(styled("duel"), [blow(0.7, { last: true })]);
		expect(negatives(last)).toEqual([4, 5]);
		expect(negatives(play(styled("duel"), [KO, blow(1)]))).toEqual([4, 5, 6, 7]);
		// It's held still from the blow till that's over, and shaken then.
		expect(last.filter((s) => s.still).map((s) => s.f)).toEqual([0, 1, 2, 3, 4, 5]);
		// (At thirty frames a second, as a film is: seen for two, then one the other way round.)
		const film = styled("duel");
		film.landed(blow(0.7, { last: true }));
		const on = Array.from({ length: 12 }, () => {
			film.update(1 / 30, () => true);
			return film.negative;
		});
		expect(on.indexOf(true)).toBe(Math.round(SEEN * 30));
		expect(on.filter(Boolean).length).toBe(1);
	});

	it("knows whose blow it is, where it landed and how it drove them, a knockout's too, whether that's told of before it or after", () => {
		const of = (...landing: Blow[]) => {
			const impact = styled("fight");
			play(impact, landing, 12, 1);
			return impact.blow;
		};
		const known = { by: 0, at: WHERE, way: WAY, reach: 1.4 };
		expect(of(blow(1))).toMatchObject(known);
		// (Before is the usual way round.)
		expect(of(KO, blow(0.4))).toMatchObject({ ...known, ko: true });
		expect(of(blow(0.4), KO)).toMatchObject({ ...known, ko: true });
		// (A blow on the other one is no part of it.)
		expect(of(blow(0.4, { victim: 0 }), KO)).toEqual(KO);
	});

	it("a bigger one takes over from a smaller, and a smaller never cuts a bigger short", () => {
		const impact = styled("duel");
		const then = (first: Blow, second: Blow) => {
			impact.reset();
			impact.landed(first);
			for (let f = 0; f < 9; f++) impact.update(TICK, () => false);
			impact.landed(second);
			impact.update(TICK, () => false);
			return impact.whole;
		};
		expect(then(blow(1), blow(1, { last: true }))).toBe(true);
		expect(then(blow(1), KO)).toBe(true);
		expect(then(blow(1, { last: true }), blow(1))).toBe(true);
		expect(then(KO, blow(1))).toBe(true);
	});

	it("heavy blows one on another don't each have one: there's half a second from one to the next, over by then or not", () => {
		for (const style of ["fight", "duel"] as const)
			for (const apart of [0.05, 0.2, 0.3, 0.45, 0.55]) {
				const impact = styled(style);
				const gap = Math.round(apart / TICK);
				impact.landed(blow(1));
				for (let f = 0; f < gap; f++) impact.update(TICK, () => false);
				expect(impact.moments).toBe(1);
				impact.landed(blow(1, { victim: 0 }));
				impact.update(TICK, () => false);
				expect(impact.moments, `${style}, ${apart} s on`).toBe(apart < REST.moment ? 1 : 2);
			}
	});

	it("never strobes, however fast the heaviest blows come: two negatives in any one second at the most", () => {
		for (const every of [6, 11, 20, 31, 47]) {
			for (const what of [blow(1, { last: true }), { ...KO, at: WHERE }]) {
				const impact = styled("duel");
				const began: number[] = [];
				let white = 0;
				for (let f = 0; f < 60 * 15; f++) {
					if (f % every === 0) impact.landed(what);
					const was = impact.negatives;
					impact.update(TICK, () => f % every < 3);
					if (impact.negatives > was) began.push(f);
					if (impact.negative) white++;
				}
				const most = Math.max(0, ...began.map((f) => began.filter((g) => g >= f && g < f + 60).length));
				// (Three a second, over enough of the picture, is where flashing starts to be a danger to some people.)
				expect(most, `every ${every} frames${what.ko ? ", knockouts" : ""}`).toBeLessThanOrEqual(2);
				expect(white / (60 * 15)).toBeLessThan(0.15);
				expect(impact.moments).toBeGreaterThan(5);
			}
		}
		expect(REST.negative).toBeGreaterThanOrEqual(0.5);
	});

	it("can be turned off: the blow is still held and let go of, but the picture is left alone", () => {
		for (const style of ["fight", "duel"] as const) {
			const impact = styled(style);
			impact.flashes = false;
			const seen = play(impact, [KO, blow(1, { last: true })]);
			expect(seen.some((s) => s.drained > 0 || s.negative || s.still)).toBe(false);
			expect(seen.findIndex((s) => s.gone)).toBe(12);
			expect([impact.moments, impact.negatives]).toEqual([0, 0]);
		}
	});

	it("says what it let go of, once", () => {
		const impact = new Impact();
		impact.landed(blow(0.8));
		expect(impact.update(TICK, () => true)).toBeNull();
		expect(impact.update(TICK, () => false)).toMatchObject({ victim: 1, weight: 0.8 });
		expect(impact.update(TICK, () => false)).toBeNull();
	});

	it("a new fight starts with all its colour", () => {
		for (const style of ["fight", "duel"] as const) {
			const impact = styled(style);
			impact.landed(KO);
			impact.update(TICK, () => false);
			expect(impact.drained).toBe(1);
			impact.reset();
			expect([impact.drained, impact.whole, impact.negative, impact.still]).toEqual([0, false, false, false]);
			// (And none of the wait there'd be for another negative in the same one.)
			expect(negatives(play(impact, [KO])).length).toBe(style === "duel" ? 4 : 0);
		}
	});

	it("a string's blows weigh what they should: nothing for a jab, everything for the heaviest", () => {
		expect(heft(strengthOf(MOVES.jab.damage))).toBe(0);
		expect(heft(strengthOf(MOVES.cross.damage))).toBe(0);
		expect(heft(1)).toBe(1);
		expect(heft(0.8)).toBeGreaterThan(heft(0.7));
	});

	it("in a fight, starts on the tick the blow lands, and they're let go on the tick its freeze is over", async () => {
		const sim = await duel();
		const impact = new Impact();
		setAction(sim.fighters[0], "attack", totalFrames(MOVES.whirlwindKick), "whirlwindKick");
		let landed = -1;
		let gone = -1;
		let went = -1;
		for (let t = 0; t < 60 && went < 0; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			for (const e of sim.drainEvents()) {
				if (e.type !== "hit" || landed >= 0) continue;
				landed = t;
				impact.landed({ victim: e.victim, weight: e.strength, move: e.move, at: e.point });
			}
			if (impact.update(TICK, (who) => sim.fighters[who].hitStop > 0)) went = t;
			if (gone < 0 && impact.drained > 0) gone = t;
		}
		expect(landed).toBeGreaterThan(0);
		expect(gone).toBe(landed);
		expect(went - landed).toBe(MOVES.whirlwindKick.hitStop);
	});
});

describe("the way a blow drives them, which is the way it smears", () => {
	/** As a move sends someone facing it, straight on (its own knockback, forward and up). */
	const sent = (id: MoveId, times = 1) => {
		const [on, up] = MOVES[id].knockback;
		return driven(id, { x: on * times, y: up * times, z: 0 }, { x: 1, z: 0 });
	};

	it("straight on for a straight blow, up for one that lifts them, and down for one that puts them into the ground", () => {
		for (const id of ["hook", "sideKick", "whirlwindKick"] as const) {
			const { way } = sent(id);
			expect(way.x, id).toBeGreaterThan(0.9);
			expect(Math.abs(way.y), id).toBeLessThan(0.4);
		}
		for (const id of ["uppercut", "risingDragon"] as const) expect(sent(id).way.y, id).toBeGreaterThan(0.9);
		for (const m of all.filter((m) => m.pins || m.spike || m.downed))
			expect(sent(m.id).way.y, m.name).toBeLessThan(-0.9);
		for (const what of ["stomp", "takedown", "plummet"])
			expect(driven(what, { x: 0, y: 0, z: 0 }, { x: 1, z: 0 }).way.y, what).toBeLessThan(-0.9);
	});

	it("the way it struck, for one that doesn't send them anywhere", () => {
		expect(driven("headbutt", { x: 0, y: 0, z: 0 }, { x: 0, z: -1 }).way).toEqual({ x: 0, y: 0, z: -1 });
	});

	it("further the harder it sends them: a charge at a full run the furthest, and never out of bounds", () => {
		expect(sent("hook").reach).toBe(1);
		expect(sent("batteringRam").reach).toBeGreaterThan(sent("hook").reach);
		// (Off a full run it hits twice as hard.)
		expect(sent("batteringRam", 2).reach).toBeGreaterThan(1.6);
		for (const m of all)
			for (const times of [1, 2, 10]) expect(sent(m.id, times).reach, m.name).toBeLessThanOrEqual(1.8);
	});
});

describe("nothing is drawn over a blow that lands", () => {
	beforeAll(standInCanvas);

	it("no glow there is bigger than a fist, however heavy it is, nor where two strikes meet, or one is turned aside", async () => {
		const sim = await duel();
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
		const point = { x: 0, y: 1.3, z: 0 };
		camera.position.set(0, point.y, 4);
		const blow = { tick: 0, attacker: 0, victim: 1, damage: 100, launch: false, combo: 1, comboDamage: 100 } as const;
		for (const strength of [0.2, 0.55, 0.85, 1])
			for (const e of [
				{ ...blow, type: "hit", move: "hook", counter: false, point, strength },
				{ ...blow, type: "hit", move: "hook", counter: true, point, strength },
				{ type: "clash", tick: 0, moves: ["hook", "hook"], point, strength },
				{ type: "parry", tick: 0, attacker: 1, victim: 0, move: "hook", point, strength, reeling: false },
			] satisfies SimEvent[]) {
				// (A parry's glint is a shade bigger: nothing landed, and it's how it's known for one.)
				const most = e.type === "parry" ? 0.16 : 0.1;
				const effects = new Effects();
				effects.handle([e], sim);
				const sparks = effects.group.getObjectByName("sparks") as InstancedMesh;
				// (A hundredth of a second at a time: slow motion can hold it there.)
				for (let f = 0; f < 8; f++) {
					effects.update(f === 0 ? 0 : 0.01, f === 0 ? 0 : 0.01, camera);
					for (let i = 0; i < sparks.count; i++) {
						// Each as it's drawn: so wide, and so long. (A spark's a streak, as thin as a wire.)
						const m = sparks.instanceMatrix.array.slice(i * 16, i * 16 + 8);
						const wide = Math.hypot(m[0] as number, m[1] as number, m[2] as number);
						const long = Math.hypot(m[4] as number, m[5] as number, m[6] as number);
						expect(Math.min(wide, long), `${e.type}, ${strength}`).toBeLessThanOrEqual(most);
					}
				}
			}
	});

	it("the light gathered on a charged fist or foot is out on the tick it lands, and stays out", async () => {
		for (const name of ["gritty", "comic"] as const)
			for (const button of [Button.Punch, Button.Kick]) {
				useLook(name);
				const sim = await duel();
				const views = sim.fighters.map((f) => new FighterView(f));
				const lit = () => views.some((v) => v.root.children.some((c) => c.name === "chargeGlow" && c.visible));
				let before = false;
				let landed = -1;
				for (let t = 0; t < 140 && (landed < 0 || t < landed + 30); t++) {
					sim.step([makeInput(0, 0, t < 60 ? button : 0), NEUTRAL]);
					if (sim.drainEvents().some((e) => e.type === "hit") && landed < 0) landed = t;
					// (Time as slow as a blow can make it: what fades by the clock hardly fades at all.)
					for (const [i, f] of sim.fighters.entries()) views[i]?.place(f, 1);
					const dt = landed < 0 ? TICK : TICK / 10;
					for (const i of poseOrder(sim.fighters)) views[i]?.update(sim.fighters[i], 1, dt, views[1 - i]?.drawn);
					if (landed < 0) before = lit();
					else expect(lit(), `${name}: ${t - landed} ticks after it landed`).toBe(false);
				}
				expect(landed, name).toBeGreaterThan(0);
				expect(before, name).toBe(true);
			}
	});

	it("the light gathered for a power goes on with the hands it's in, let go of, till it's out", async () => {
		for (const name of ["gritty", "comic"] as const)
			for (const def of heroes()) {
				useLook(name);
				const sim = await duel(9, [def, def]);
				const [me] = sim.fighters;
				const view = new FighterView(me);
				let [held, after] = [0, 0];
				for (let t = 0; t < 70; t++) {
					sim.step([makeInput(0, 0, t < 30 ? Button.Clap : 0), NEUTRAL]);
					sim.drainEvents();
					view.place(me, 1);
					view.update(me, 1, TICK);
					const fists = (["fistL", "fistR"] as const).map((f) => view.rig.localPosition(f, new Vector3()));
					for (const c of view.root.children) {
						if (c.name !== "chargeGlow" || !c.visible) continue;
						const off = Math.min(...fists.map((f) => f.distanceTo(c.position)));
						expect(off, `${name}, ${def.name}, ${t}: ${me.action.kind} ${me.action.frame}`).toBeLessThan(0.02);
						if (me.action.connected) after++;
						else held++;
					}
				}
				expect(held, `${name}, ${def.name}`).toBeGreaterThan(20);
				// (His goes into the ground with his fists, and is out there and then.)
				if (OWN_POWER[def.moveset] !== "fault") expect(after, `${name}, ${def.name}`).toBeGreaterThan(5);
			}
	});

	it("a thunderclap's wave goes on thin once it's over whoever it hits, and never comes back", async () => {
		const sim = await duel(4);
		const waves = new Shockwaves();
		const strength = () =>
			Math.max(...waves.group.children.map((m) => (m.visible ? (m.userData.strength as number) : 0)));
		const seen: number[] = [];
		let hit = -1;
		for (let t = 0; t < 160; t++) {
			sim.step([makeInput(0, 0, t < CLAP.startup + CLAP.max ? Button.Clap : 0), NEUTRAL]);
			const events = sim.drainEvents();
			waves.handle(events, sim.fighters);
			waves.update(TICK);
			if (events.some((e) => e.type === "hit" && e.move === "clap")) hit = t;
			seen.push(strength());
		}
		expect(hit).toBeGreaterThan(0);
		const full = seen[hit - 1] as number;
		expect(full).toBeGreaterThan(0.5);
		expect(seen[hit]).toBeGreaterThan(0);
		expect(Math.max(...seen.slice(hit))).toBeLessThan(full * 0.25);
		waves.dispose();
	});
});
