import { afterEach, describe, expect, it } from "vitest";
import { type MatchResult, spar } from "../spar/sparring";
import { AI_LEVELS, DIFFICULTIES } from "../src/content/ai";
import { testArena } from "../src/content/arena";
import { cityArena, startFor } from "../src/content/city";
import { type FighterDef, heroes } from "../src/content/fighters";
import { MOVES, type MoveId } from "../src/content/moves";
import { MATCH } from "../src/match";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { Hands } from "../src/sim/ai/hands";
import { TrainingDummy } from "../src/sim/ai/trainingDummy";
import { createFighter, type FighterState, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

describe("the AI opponent", () => {
	it("can't react faster than its reaction time", () => {
		const [kestrel, basalt] = heroes();
		for (const level of DIFFICULTIES) {
			let reacted = 0;
			for (let seed = 1; seed <= 30; seed++) {
				// Talked to directly, without a simulation: it stands 2 m from someone who stands
				// still a while, then starts a slow axe kick. A twin AI sees them stay still.
				// Until it can have seen the kick, it must press exactly what its twin presses.
				const me = createFighter(1, basalt, { x: 0, y: 0, z: 2 }, Math.PI);
				const them = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
				const still = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
				const ai = new FighterAI(seed, level);
				const twin = new FighterAI(seed, level);
				for (let t = 0; t < 90; t++) {
					ai.think(me, them);
					twin.think(me, still);
				}
				setAction(them, "attack", 40, "axeKick");
				for (let k = 0; k < 30; k++) {
					them.action.frame = k;
					const input = ai.think(me, them);
					const control = twin.think(me, still);
					if (k < AI_LEVELS[level].reaction[0]) {
						expect(input, `${level} seed ${seed}, ${k} ticks after the kick started`).toEqual(control);
					} else if (
						input.buttons & (Button.Block | Button.Dodge) &&
						!(control.buttons & (Button.Block | Button.Dodge))
					) {
						reacted++;
						break;
					}
				}
			}
			// The quickest sees the slow kick coming in time and acts on it most of the time.
			if (level === "hard") expect(reacted).toBeGreaterThan(15);
		}
	});

	it("nor to a dash: not till it can have seen it, and then it does something about it", () => {
		const [kestrel, basalt] = heroes();
		for (const level of DIFFICULTIES) {
			let answered = 0;
			for (let seed = 1; seed <= 30; seed++) {
				// As above, from 9 m, and then they set off at it on a dash (its twin sees them stay as they are).
				const me = createFighter(1, basalt, { x: 0, y: 0, z: 9 }, Math.PI);
				const them = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
				const still = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
				const ai = new FighterAI(seed, level);
				const twin = new FighterAI(seed, level);
				for (let t = 0; t < 90; t++) {
					ai.think(me, them);
					twin.think(me, still);
				}
				setAction(them, "dash", 40);
				for (let k = 0; k < 34; k++) {
					them.action.frame = k;
					const input = ai.think(me, them);
					const control = twin.think(me, still);
					if (k < AI_LEVELS[level].reaction[0]) {
						expect(input, `${level} seed ${seed}, ${k} ticks into the dash`).toEqual(control);
					} else if (input.buttons !== control.buttons && ai.doing.startsWith("defending")) {
						answered++;
						break;
					}
				}
			}
			// The quickest has an answer to it more often than not: a blow to run onto, a duck, a step aside or a guard.
			if (level === "hard") expect(answered).toBeGreaterThan(15);
		}
	});

	it("dashes in at every level, with something that lands as it gets there, and still does everything else", async () => {
		let everywhere = 0;
		for (const level of DIFFICULTIES) {
			const counts: Record<string, number> = {};
			let ticks = 0;
			let landed = 0;
			for (let seed = 1; seed <= 8; seed++) {
				const r = await spar({
					seed,
					levels: [level, level],
					maxTicks: 60 * 60,
					watch: (sim, events) => {
						for (const e of events) {
							if (e.type === "hit" && e.move in MOVES && sim.fighters[e.attacker].action.dashed) landed++;
						}
					},
				});
				ticks += r.ticks;
				for (const [k, n] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + n;
			}
			// (Two to ten a minute: often, but it isn't the only way it comes in.)
			const aMinute = (counts.dash ?? 0) / (ticks / 3600);
			expect(aMinute, level).toBeGreaterThan(2);
			expect(aMinute, level).toBeLessThan(13);
			expect(landed, level).toBeGreaterThan(0);
			everywhere += landed;
			// (It once crowded out everything else it does from out of reach: nobody threw a thing in ten fights.)
			expect(counts.propThrow ?? 0, level).toBeGreaterThan(0);
		}
		// (About one a fight, at any level; but eight fights at one of them can have as few as a couple.)
		expect(everywhere).toBeGreaterThan(8);
	}, 60_000);

	it("tries to parry its way out of a string on a guess: it presses the same whatever really comes next", () => {
		const [kestrel, basalt] = heroes();
		let tries = 0;
		for (let seed = 1; seed <= 60; seed++) {
			// Hit by a jab, close to. One of them follows it with a cross, one with a low kick, one with nothing at all.
			const inputs = (["cross", "lowKick", null] as const).map((next) => {
				const me = createFighter(1, basalt, { x: 0, y: 0, z: 1.1 }, Math.PI);
				const them = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
				const ai = new FighterAI(seed, "hard");
				for (let t = 0; t < 30; t++) ai.think(me, them);
				setAction(them, "attack", 17, "jab");
				them.action.frame = 6;
				them.action.connected = true;
				setAction(me, "hitstun", 20);
				me.comboHits = 1;
				const pressed: number[] = [];
				for (let t = 0; t < 18; t++) {
					if (t === 2 && next) setAction(them, "attack", 22, next);
					pressed.push(ai.think(me, them).buttons);
					me.action.frame++;
					them.action.frame++;
				}
				return pressed;
			});
			expect(inputs[1], `seed ${seed}`).toEqual(inputs[0]);
			expect(inputs[2], `seed ${seed}`).toEqual(inputs[0]);
			if (inputs[0]?.some((b) => b & Button.Block)) tries++;
		}
		// It does try, often, at this level; and only so often.
		expect(tries).toBeGreaterThan(10);
		expect(tries).toBeLessThan(50);
	});

	it("comes out of being hit behind its guard, on a guess: the same whatever they've just started", () => {
		const [kestrel, basalt] = heroes();
		/** Out of a hit with them `gap` metres off: the buttons it presses over the next moments, as they start this (or nothing). */
		const out = (level: "easy" | "hard", seed: number, gap: number, next: MoveId | null) => {
			const me = createFighter(1, basalt, { x: 0, y: 0, z: gap }, Math.PI);
			const them = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
			const ai = new FighterAI(seed, level);
			for (let t = 0; t < 30; t++) ai.think(me, them);
			setAction(me, "hitstun", 20);
			me.comboHits = 1;
			for (let t = 0; t < 20; t++) {
				ai.think(me, them);
				me.action.frame++;
			}
			setAction(me, "free");
			me.comboHits = 0;
			if (next) setAction(them, "attack", 30, next);
			const pressed: number[] = [];
			for (let t = 0; t < 8; t++) {
				pressed.push(ai.think(me, them).buttons);
				them.action.frame++;
			}
			return pressed;
		};
		const share = (level: "easy" | "hard", gap: number) => {
			let covered = 0;
			for (let seed = 1; seed <= 60; seed++) {
				const pressed = out(level, seed, gap, null);
				// (It hasn't had time to see any of these start.)
				for (const next of ["rushElbow", "axeKick"] as const)
					expect(out(level, seed, gap, next), `${level} seed ${seed}, ${next}`).toEqual(pressed);
				if (pressed.some((b) => b & Button.Block)) covered++;
			}
			return covered / 60;
		};
		const hard = share("hard", 1.3);
		expect(hard).toBeGreaterThan(0.7);
		expect(hard).toBeGreaterThan(share("easy", 1.3) + 0.2);
		// With them well out of reach there's nothing to cover up from.
		expect(share("hard", 6)).toBeLessThan(0.3);
	});

	it("holds its guard for as long as their string can go on, and hits back after the last blow of one", () => {
		const [kestrel, basalt] = heroes();
		/** A blow of theirs blocked: its buttons from the moment it's over that. */
		const blocking = (seed: number, blocked: MoveId) => {
			const me = createFighter(1, basalt, { x: 0, y: 0, z: 1.2 }, Math.PI);
			const them = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
			const ai = new FighterAI(seed, "hard");
			for (let t = 0; t < 30; t++) ai.think(me, them);
			const move = MOVES[blocked];
			setAction(them, "attack", 60, blocked);
			them.action.frame = move.startup;
			them.action.connected = true;
			setAction(me, "blockstun", move.blockstun);
			for (let t = 0; t < move.blockstun; t++) {
				ai.think(me, them);
				me.action.frame++;
				them.action.frame++;
			}
			setAction(me, "guard");
			me.action.frame = 14;
			const pressed: number[] = [];
			for (let t = 0; t < 4; t++) {
				pressed.push(ai.think(me, them).buttons);
				me.action.frame++;
				them.action.frame++;
			}
			return pressed;
		};
		let held = 0;
		let answered = 0;
		for (let seed = 1; seed <= 60; seed++) {
			// After a jab there's a cross to come, or a low kick; after an uppercut, nothing, and a long way down from it.
			if (blocking(seed, "jab").every((b) => b & Button.Block)) held++;
			if (blocking(seed, "uppercut").some((b) => b & (Button.Punch | Button.Kick))) answered++;
		}
		expect(held).toBeGreaterThan(35);
		expect(answered).toBeGreaterThan(40);
	});

	it("can't be beaten on normal by someone who only ever presses Punch; on easy it can", async () => {
		// Not one of them looks at what it's doing, only where it is. (About as fast as people press: seven a second.)
		const tap = (t: number) => t % 9 < 3;
		const way = (me: Readonly<FighterState>, them: Readonly<FighterState>) => {
			const x = them.pos.x - me.pos.x;
			const z = them.pos.z - me.pos.z;
			const d = Math.hypot(x, z) || 1;
			return { x: x / d, z: z / d, d };
		};
		type Player = (me: Readonly<FighterState>, them: Readonly<FighterState>, t: number) => InputFrame;
		const players: Record<string, Player> = {
			"walks up and punches": (me, them, t) => {
				const { x, z, d } = way(me, them);
				return makeInput(d > 1.6 ? x : 0, d > 1.6 ? z : 0, d < 2.4 && tap(t) ? Button.Punch : 0);
			},
			"never lets go of forward": (me, them, t) => {
				const { x, z, d } = way(me, them);
				return makeInput(x, z, d < 3.2 && tap(t) ? Button.Punch : 0);
			},
			"dashes in and punches": (me, them, t) => {
				const { x, z, d } = way(me, them);
				if (d > 3.2) return makeInput(x, z, t % 24 < 4 ? Button.Dodge : tap(t) ? Button.Punch : 0);
				return makeInput(0, 0, tap(t) ? Button.Punch : 0);
			},
		};
		const wins = async (level: "easy" | "normal", rounds: number) => {
			let won = 0;
			let played = 0;
			for (const play of Object.values(players)) {
				for (let seed = 1; seed <= rounds; seed++) {
					// (The AI as each hero in turn, and whoever presses Punch as the next.)
					const all = heroes();
					const playing = all[seed % all.length] as FighterDef;
					const presser = all[(seed + 1) % all.length] as FighterDef;
					const sim = await Sim.create({
						seed,
						arena: cityArena({ start: startFor(seed) }),
						fighters: [presser, playing],
						rules: { timeLimit: MATCH.roundSeconds * 60, damageScale: MATCH.damage },
					});
					const ai = new FighterAI(seed * 13 + 5, level, sim);
					const [me, them] = sim.fighters;
					while (sim.winner === null && !sim.timeUp) {
						sim.step([play(me, them, sim.tick), ai.think(them, me, sim.props ?? undefined)]);
						sim.drainEvents();
					}
					if (sim.winner === 0) won++;
					played++;
					sim.dispose();
				}
			}
			return won / played;
		};
		// (Over hundreds of rounds each, between them it's 29% on normal, where it was once 80% and more, and 85% on easy.)
		expect(await wins("normal", 16)).toBeLessThan(0.45);
		expect(await wins("easy", 6)).toBeGreaterThan(0.6);
	}, 120_000);

	it("gets back into it: recovers from being knocked flying, the more often the better it is", async () => {
		const share = async (level: "easy" | "hard") => {
			let out = 0;
			let down = 0;
			for (let seed = 1; seed <= 6; seed++) {
				const r = await spar({ seed, levels: [level, level], maxTicks: 60 * 60 });
				out += r.counts.recover ?? 0;
				down += r.counts.knockdown ?? 0;
			}
			return out / (out + down);
		};
		const easy = await share("easy");
		const hard = await share("hard");
		expect(easy).toBeGreaterThan(0.05);
		expect(hard).toBeGreaterThan(easy + 0.2);
	}, 60_000);

	it("trades blows: parries, ducks and strikes that meet all come up, and the lead changes hands", async () => {
		const counts: Record<string, number> = {};
		let changes = 0;
		let ticks = 0;
		for (let seed = 1; seed <= 8; seed++) {
			let last = -1;
			const r = await spar({
				seed,
				levels: ["hard", "hard"],
				maxTicks: 60 * 60,
				watch: (_sim, events) => {
					for (const e of events) {
						if (e.type === "dodge" && e.duck) counts.duck = (counts.duck ?? 0) + 1;
						if (e.type === "parry" && e.reeling) counts.turned = (counts.turned ?? 0) + 1;
						if (e.type !== "hit" || e.damage <= 0) continue;
						if (last >= 0 && last !== e.attacker) changes++;
						last = e.attacker;
					}
				},
			});
			ticks += r.ticks;
			for (const [k, n] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + n;
		}
		for (const k of ["parry", "turned", "duck", "clash"]) expect(counts[k] ?? 0, k).toBeGreaterThan(0);
		// (Before any of this, it changed hands every six seconds or so.)
		expect(ticks / 60 / changes).toBeLessThan(4.5);
	}, 60_000);

	it("learns that you block and grabs you more", async () => {
		const arena = testArena();
		arena.spawns = [
			{ x: -2, y: 0, z: 6 },
			{ x: 2, y: 0, z: 6 },
		];
		const sim = await Sim.create({ arena, seed: 4 });
		sims.push(sim);
		const ai = new FighterAI(4, "hard", sim);
		const wall = new TrainingDummy(4);
		wall.mode = "block";
		let grabs = 0;
		let strikes = 0;
		for (let t = 0; t < 60 * 40; t++) {
			const [a, b] = sim.fighters;
			sim.step([wall.think(a, b), ai.think(b, a)]);
			for (const e of sim.drainEvents()) {
				if (e.type === "grab" && e.who === 1) grabs++;
				if (e.type === "attack" && e.who === 1) strikes++;
			}
			for (const f of sim.fighters) {
				f.hp = f.def.maxHp;
				f.koed = false;
			}
			sim.winner = null;
		}
		expect(ai.habits.guard).toBeGreaterThan(0.5);
		expect(grabs).toBeGreaterThan(4);
		// Against a wall of blocks, grabbing (which beats a block) is a big part of what it does.
		expect(grabs / (grabs + strikes)).toBeGreaterThan(0.15);
	});

	it("gets better with difficulty", async () => {
		let hardWins = 0;
		// (Hard beats easy about seven fights in eight: a dozen fights, so one unlucky seed doesn't decide it.)
		for (let seed = 1; seed <= 12; seed++) {
			const r = await spar({ seed, levels: ["hard", "easy"], maxTicks: 60 * 90 });
			if (r.winner === 0) hardWins++;
		}
		expect(hardWins).toBeGreaterThanOrEqual(9);
	}, 60_000);

	it("gives up on something it can't get to (a fight never stalls against a wall)", async () => {
		// In this fight the hard one once set off for a crate the far side of the hotel, through a
		// hole in its wall, and stood pressed against the inside of it until the clock ran out.
		const r = await spar({ seed: 4, levels: ["hard", "easy"], maxTicks: 60 * 90 });
		expect(r.winner).not.toBeNull();
		expect(r.ticks).toBeLessThan(60 * 60);
	});

	it("fights the same way every time from the same start (replays hold)", async () => {
		const a = await spar({ seed: 3, maxTicks: 60 * 40 });
		const b = await spar({ seed: 3, maxTicks: 60 * 40 });
		expect(b.ticks).toBe(a.ticks);
		expect(b.hpLeft).toEqual(a.hpLeft);
		expect(b.counts).toEqual(a.counts);
	});

	it("uses the city: throws things, knocks you into them and through buildings", async () => {
		const results: MatchResult[] = [];
		for (let seed = 1; seed <= 10; seed++) results.push(await spar({ seed, maxTicks: 60 * 90 }));
		const count = (k: string) => results.reduce((s, r) => s + (r.counts[k] ?? 0), 0);
		expect(count("propThrow")).toBeGreaterThan(0);
		// Bodies knocked into the boundary walls hard enough to crack them.
		expect(count("wallCrack")).toBeGreaterThan(0);
		// Bodies sent through building walls, most fights.
		expect(count("smashThrough")).toBeGreaterThanOrEqual(5);
		// And all the rest: strings, grabs, stomps, blocks and parries.
		for (const k of ["attack", "grabbed", "stomp", "block", "parry"]) expect(count(k), k).toBeGreaterThan(0);
	}, 60_000);
});

describe("the AI gets about", () => {
	/** The opponent (who does nothing) put somewhere, the AI somewhere else: how the AI gets on over ten seconds. */
	const chase = async (them: [number, number, number], me: [number, number]) => {
		const arena = cityArena();
		arena.spawns = [
			{ x: them[0], y: 0, z: them[2] },
			{ x: me[0], y: 0, z: me[1] },
		];
		const sim = await Sim.create({ arena, seed: 3 });
		sims.push(sim);
		const [target, self] = sim.fighters;
		const ai = new FighterAI(3, "normal", sim);
		let highest = 0;
		let onWall = 0;
		let glided = 0;
		let nearest = Number.POSITIVE_INFINITY;
		let targetY = 0;
		for (let t = 0; t < 60 * 10; t++) {
			// (Held where they are for the first moments, so they're standing there when the AI looks.)
			if (t < 5) {
				target.pos.y = them[1];
				target.vel.y = 0;
			}
			sim.step([NEUTRAL, ai.think(self, target, sim.props ?? undefined)]);
			sim.drainEvents();
			target.hp = target.def.maxHp;
			highest = Math.max(highest, self.pos.y);
			if (self.wallRun) onWall++;
			if (self.gliding) glided++;
			if (t === 20) targetY = target.pos.y;
			if (Math.abs(self.pos.y - target.pos.y) < 1 && target.pos.y > them[1] - 1) {
				nearest = Math.min(nearest, Math.hypot(self.pos.x - target.pos.x, self.pos.z - target.pos.z));
			}
		}
		return { highest, onWall, glided, nearest, targetY };
	};

	it("runs up a wall to an opponent on the roof", async () => {
		// On the corner shop's roof (4.6 m up); the AI starts in the street beside it.
		const r = await chase([-19, 4.7, -19], [-11.5, -19]);
		expect(r.targetY).toBeGreaterThan(4.5);
		expect(r.onWall).toBeGreaterThan(10);
		expect(r.highest).toBeGreaterThan(4.5);
		// And gets to them while they're still up there.
		expect(r.nearest).toBeLessThan(2.5);
	});

	it("comes down off a roof to an opponent in the street, gliding if they're some way off", async () => {
		// The AI on the apartments' roof (12.4 m), the opponent out in the plaza.
		const arena = cityArena();
		arena.spawns = [
			{ x: 2, y: 0, z: -8 },
			{ x: 17, y: 0, z: -19 },
		];
		const sim = await Sim.create({ arena, seed: 3 });
		sims.push(sim);
		const [target, self] = sim.fighters;
		const ai = new FighterAI(3, "normal", sim);
		let glided = 0;
		let landed = -1;
		for (let t = 0; t < 60 * 10; t++) {
			if (t < 5) {
				self.pos.y = 12.6;
				self.vel.y = 0;
			}
			sim.step([NEUTRAL, ai.think(self, target, sim.props ?? undefined)]);
			sim.drainEvents();
			target.hp = target.def.maxHp;
			if (self.gliding) glided++;
			if (landed < 0 && t > 60 && self.grounded && self.pos.y < 1) landed = t;
		}
		// (It may well break the glide off to dive on them.)
		expect(glided).toBeGreaterThan(5);
		expect(landed).toBeGreaterThan(0);
		expect(Math.hypot(self.pos.x - target.pos.x, self.pos.z - target.pos.z)).toBeLessThan(8);
	});
});

describe("the AI doesn't stand there", () => {
	it("holding something with them on top of it: it's thrown at them, or if it would blow up, put down", () => {
		const [kestrel, basalt] = heroes();
		/** What it presses over a few ticks, carrying this with them so far off. */
		const pressed = (kind: "crate" | "barrel", gap: number) => {
			const me = createFighter(1, basalt, { x: 0, y: 0, z: gap }, Math.PI);
			const them = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
			setAction(me, "carry");
			me.holding = 0;
			const hands = new Hands(new Rng(5));
			hands.throwChance = 0;
			const props = { kind: () => kind } as unknown as Readonly<Props>;
			let buttons = 0;
			for (let t = 0; t < 4; t++) buttons |= hands.play(me, them, props)?.buttons ?? 0;
			return buttons;
		};
		expect(pressed("crate", 2)).toBe(Button.Punch);
		expect(pressed("barrel", 2)).toBe(Button.Grab);
		// With room to choose its moment, it takes it.
		expect(pressed("crate", 8)).toBe(0);
	});

	it("on a van's roof right over them, where nothing either throws reaches the other: it comes down", async () => {
		const arena = cityArena();
		const van = arena.props.find((p) => p.kind === "van");
		if (!van) throw new Error("no van");
		// (On the roof by its end, and they're at the foot of it.)
		arena.spawns = [
			{ x: van.at.x, y: 0, z: van.at.z + 3.1 },
			{ x: van.at.x, y: 2.1, z: van.at.z + 2.2 },
		];
		for (const seed of [1, 2, 3, 4]) {
			const sim = await Sim.create({ arena, seed });
			sims.push(sim);
			const [target, self] = sim.fighters;
			const ai = new FighterAI(seed, "normal", sim);
			let done = -1;
			for (let t = 0; t < 60 * 6 && done < 0; t++) {
				sim.step([NEUTRAL, ai.think(self, target, sim.props ?? undefined)]);
				const hit = sim.drainEvents().some((e) => e.type === "hit" && e.attacker === 1);
				if (hit || (self.grounded && self.pos.y < 0.5)) done = t;
			}
			expect(done, `seed ${seed}`).toBeGreaterThanOrEqual(0);
		}
	});
});

describe("combat repetitions: how fights feel", () => {
	it("nothing teleports, every hit lands visibly, and bodies stay out of each other", async () => {
		const results: MatchResult[] = [];
		// (Six fights: fewer, and one scrap up against a wall is too much of the sample. With four, any change
		// to the city that sends a fight somewhere else could swing the rate of pops by a quarter.)
		for (const seed of [1, 2, 3, 4, 5, 6]) {
			results.push(await spar({ seed, maxTicks: 60 * 40, feel: true, endless: true }));
		}
		const minutes = results.reduce((s, r) => s + r.ticks, 0) / 3600;
		const all = (k: "snaps" | "flatHits" | "overlaps" | "gaps" | "drops" | "pops") => results.flatMap((r) => r[k]);
		const hits = results.reduce((s, r) => s + (r.counts.hit ?? 0) + (r.counts.block ?? 0), 0);
		const show = (k: Parameters<typeof all>[0]) =>
			all(k)
				.slice(0, 5)
				.map((m) => `${m.who}: ${m.what} (seed ${m.seed} tick ${m.tick})`);
		// No teleports or instant turns.
		expect(show("snaps")).toEqual([]);
		// Every hit visibly rocks whoever it hits (a flurry's later blows, landing on someone
		// already reeling from the first, can come close to the line).
		expect(all("flatHits").length / hits, show("flatHits").join("\n")).toBeLessThan(0.03);
		// Presses always turn into something (or are buffered until they can).
		expect(show("drops").length, show("drops").join("\n")).toBeLessThan(4);
		// Rarely, and only briefly, are two bodies drawn inside each other.
		expect(all("overlaps").length / minutes).toBeLessThan(15);
		// The striking hand or foot touches what it hits, nearly always. (The misses left are mostly
		// on someone flying and tilted, whose drawn body is away from where an upright one would be.)
		expect(all("gaps").length / hits).toBeLessThan(0.15);
		// Body parts move smoothly; the few jumps left are fast swings (being swung by a leg).
		expect(all("pops").filter((m) => !m.what.includes("legSmash")).length / minutes).toBeLessThan(40);
	}, 60_000);
});
