import { afterAll, describe, expect, it } from "vitest";
import { Answer, answerFor } from "../src/answer";
import { Sfx } from "../src/audio/sfx";
import { sirenAt } from "../src/audio/sirens";
import { ANSWER, SIRENS, type Step } from "../src/content/answer";
import { cityArena } from "../src/content/city";
import { defaultPair } from "../src/content/fighters";
import { HELICOPTER } from "../src/content/helicopter";
import { MATCH } from "../src/match";
import { TAPED_KINDS } from "../src/replay/tape";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** How the city answers a fight that goes on: how far it has got (`Answer`), and the sirens there are for it. */

const DT = 1 / 60;
const heated = (a: Answer, heat: number, seconds = 1) => {
	for (let t = 0; t < seconds; t += DT) a.update(DT, heat, false);
	return a.step;
};

describe("how far the city has got to answering a fight", () => {
	it("is nowhere as a match starts, and as far as there is by its third round", () => {
		expect([1, 2, 3, 4, 5].map((round) => answerFor("match", 0, round))).toEqual([0, 2, 3, 3, 3]);
		// (Two people playing have what anybody has.)
		expect([1, 2, 3].map((round) => answerFor("versus", 0, round))).toEqual([0, 2, 3]);
	});

	it("goes a step at a time over a long night, and today's fight, which is one round, has sirens", () => {
		expect([1, 2, 3, 4, 9].map((wave) => answerFor("survival", wave, 1))).toEqual([0, 1, 2, 3, 3]);
		expect([1, 2, 3, 4, 5, 8].map((rung) => answerFor("ladder", rung, 1))).toEqual([0, 1, 2, 2, 3, 3]);
		// (A rung of more than one round is as far on as either has it.)
		expect(answerFor("ladder", 1, 3)).toBe(3);
		expect(answerFor("ladder", 8, 1)).toBe(3);
		expect(answerFor("daily", 0, 1)).toBe(1);
	});

	it("never goes back, whatever the fight's for", () => {
		for (const kind of TAPED_KINDS)
			for (let n = 1; n < 12; n++) {
				expect(answerFor(kind, n + 1, 1)).toBeGreaterThanOrEqual(answerFor(kind, n, 1));
				expect(answerFor(kind, n, n + 1)).toBeGreaterThanOrEqual(answerFor(kind, n, n));
			}
	});

	it("within a round, comes on with the heat, but only by what nobody can touch", () => {
		const a = new Answer();
		a.reset(0);
		expect(heated(a, ANSWER.heat.sirens - 0.01)).toBe(0);
		expect(a.sirens).toBeNull();
		// However hot it gets, there are sirens, and nobody's here.
		expect(heated(a, 1, 60)).toBe(1);
		expect(a.sirens).toBeCloseTo(60, 0);
		a.reset(1);
		expect(heated(a, 1, 60)).toBe(1);
		// With the police here, the helicopter can still come; and then it stays.
		a.reset(2);
		expect(heated(a, ANSWER.heat.helicopter - 0.01, 60)).toBe(2);
		expect(heated(a, ANSWER.heat.helicopter)).toBe(3);
		expect(heated(a, 0)).toBe(3);
	});

	it("has a helicopter over it from the start of a round that comes so late, or from when it gets that hot", () => {
		const a = new Answer();
		a.reset(3);
		// (It has been there a good while: it doesn't come in from far off again each round.)
		expect(a.air).toBe(HELICOPTER.already);
		heated(a, 0, 2);
		expect(a.air).toBeCloseTo(HELICOPTER.already + 2, 1);
		a.reset(2);
		expect(heated(a, 0.1, 5)).toBe(2);
		expect(a.air).toBeNull();
		a.update(DT, ANSWER.heat.helicopter, false);
		expect(a.air).toBeLessThanOrEqual(DT);
		heated(a, 1, 3);
		expect(a.air).toBeCloseTo(3, 1);
		// The round's end doesn't have it gone, as it has the sirens; the next round is another matter, and training.
		a.update(DT, 1, true);
		expect(a.air).toBeGreaterThan(3);
		a.reset(2);
		expect(a.air).toBeNull();
		a.reset(null);
		heated(a, 1, 3);
		expect(a.air).toBeNull();
	});

	it("is none of a training session's, nor a film's; and a round that's over has no more of it", () => {
		const a = new Answer();
		a.reset(null);
		expect(heated(a, 1, 30)).toBe(0);
		expect(a.sirens).toBeNull();
		a.reset(2);
		a.update(DT, 0.2, false);
		expect(a.sirens).not.toBeNull();
		a.update(DT, 1, true);
		expect(a.sirens).toBeNull();
		// (Nor does the last blow bring the helicopter.)
		expect(a.step).toBe(2);
		a.reset(0);
		a.update(DT, 1, true);
		expect(a.step).toBe(0);
	});
});

describe("the sirens", () => {
	const all = SIRENS.each.map((_, which) => which);
	const SEEDS = [1, 7, 90_131, 2 ** 31 - 5];
	const STEPS = [1, 2, 3] as Step[];

	it("are the same whenever a round's watched, and another round's are others", () => {
		const trips = (seed: number) => {
			const out: number[] = [];
			for (let t = 0; t < 200; t++) for (const which of all) out.push(sirenAt(which, t, 2, seed)?.x ?? 0);
			return out;
		};
		expect(trips(5)).toEqual(trips(5));
		expect(trips(5)).not.toEqual(trips(6));
	});

	it("come and go: there's often one about, now and then two, and some of the time none", () => {
		for (const seed of SEEDS) {
			const about = Array.from({ length: 1200 }, (_, t) => all.filter((k) => sirenAt(k, t, 1, seed)).length);
			const share = (n: number) => about.filter((x) => x === n).length / about.length;
			expect(share(0)).toBeGreaterThan(0.15);
			expect(share(1)).toBeGreaterThan(0.3);
			expect(share(3)).toBeLessThan(0.05);
		}
	});

	it("are far off beyond the walls till the police are here, and nearer from then on", () => {
		const nearest = (step: Step) =>
			Math.min(
				...SEEDS.flatMap((seed) =>
					all.flatMap((k) =>
						Array.from({ length: 900 }, (_, t) => {
							const s = sirenAt(k, t, step, seed);
							return s ? Math.hypot(s.x, s.z) : Number.POSITIVE_INFINITY;
						}),
					),
				),
			);
		const half = cityArena().halfSize;
		expect(nearest(1)).toBeGreaterThan(half * 3);
		expect(nearest(2)).toBeLessThan(half * 2.2);
		// (And never on the block's own streets.)
		expect(nearest(3)).toBeGreaterThan(half * Math.SQRT2);
	});

	it("rise and fall, and never jump, but for one that's cut off as it stops at a corner of the block", () => {
		let cut = 0;
		let jump = 0;
		let turned = 0;
		for (const seed of SEEDS)
			for (const step of STEPS)
				for (const k of all) {
					let was = 0;
					let coming = false;
					for (let t = 0; t < 300; t += DT) {
						const s = sirenAt(k, t, step, seed);
						coming = s?.comes ?? coming;
						const level = s?.level ?? 0;
						if (!(level >= 0 && level <= 1)) throw new Error(`as loud as ${level}`);
						const by = level - was;
						jump = Math.max(jump, Math.abs(by) - (coming && by < 0 ? DT / SIRENS.runsDown : 0));
						if (coming && was > 0.5 && by < -0.02) cut++;
						if (s && !s.comes) turned = Math.max(turned, Math.abs(s.turns - 1));
						was = level;
					}
				}
		expect(jump).toBeLessThan(0.01);
		// (It goes round a little faster as it comes nearer, and a little slower as it goes.)
		expect(turned).toBeGreaterThan(0.02);
		expect(turned).toBeLessThan(0.06);
		expect(cut).toBeGreaterThan(10);
	});

	it("with the police only now pulling up, the last of theirs is cut off as the round's called", () => {
		for (const seed of SEEDS) {
			const at = (t: number) => sirenAt(0, SIRENS.already[2] + t, 2, seed);
			expect(at(0.5)?.comes).toBe(true);
			expect(at(0.5)?.level).toBeGreaterThan(0.7);
			expect(at(MATCH.announce + 0.4)).toBeNull();
			const s = at(MATCH.announce);
			expect(s?.level).toBeLessThan(0.75);
			// (It's as good as run down as it stops.)
			expect(at(MATCH.announce + 0.25)?.turns).toBeLessThan(0.7);
		}
	});
});

describe("what's heard of them", () => {
	const sims: Sim[] = [];
	afterAll(() => {
		for (const s of sims) s.dispose();
	});
	const loops = SIRENS.each.map((s) => s.loop);

	it("goes by how far it has got, stops for a pause, and with the round", async () => {
		const arena = cityArena({ start: 0 });
		arena.crowd = 0;
		const sim = await Sim.create({ seed: 4, fighters: defaultPair(), arena });
		sims.push(sim);
		const sfx = new Sfx(new EventTarget() as unknown as Window);
		const locate = (p: { x: number }) => ({ pan: Math.sign(p.x), level: 1 });
		const heard = () => loops.reduce((sum, name) => sum + sfx.around[name].level, 0);
		const answer = new Answer();
		sfx.answer = answer;
		const frame = (dt = DT, over = false) => {
			sim.step([NEUTRAL, NEUTRAL]);
			answer.update(dt, 0, over);
			sfx.update(sim, dt, locate, { rain: 0, wet: 0, under: 0 });
			return heard();
		};
		answer.reset(0, 4);
		for (let t = 0; t < 30; t++) expect(frame()).toBe(0);
		answer.reset(2, 4);
		frame();
		const loud = heard();
		expect(loud).toBeGreaterThan(0.5);
		expect(sfx.around.wail.pan).not.toBe(0);
		expect(frame(0)).toBe(0);
		expect(frame()).toBeGreaterThan(0.5);
		expect(frame(DT, true)).toBe(0);
		// (Under a roof it's the dulled of it that's heard.)
		answer.reset(2, 4);
		answer.update(DT, 0, false);
		sfx.update(sim, DT, locate, { rain: 0, wet: 0, under: 1 });
		expect(sfx.around.wail.dull).toBe(1);
		expect(sfx.around.wail.level).toBeGreaterThan(0.5);
		// (A film with a sound of its own has none.)
		sfx.record(() => 0);
		sfx.setMovie("duel");
		sfx.update(sim, DT, locate, { rain: 0, wet: 0, under: 0 });
		expect(heard()).toBe(0);
	});
});
