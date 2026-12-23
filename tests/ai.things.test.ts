import { afterEach, describe, expect, it } from "vitest";
import { AI_LEVELS, type Difficulty, FETCH, FETCH_FIRST } from "../src/content/ai";
import { heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { PROP_SPECS, type PropDef, type PropKind } from "../src/content/props";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { Hands } from "../src/sim/ai/hands";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";

/** What the AI does with what's lying in the street, and about what the other one does with it. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const [kestrel, basalt] = heroes();

/** Bare ground with these things on it: player 1 at the middle, and the AI (Basalt) this far off along +z. */
async function facing(seed: number, far: number, props: PropDef[], swap = false): Promise<Sim> {
	const arena = plainArena();
	arena.props = props;
	arena.spawns = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: far },
	];
	const sim = await Sim.create({ arena, seed, fighters: swap ? [basalt, kestrel] : [kestrel, basalt] });
	sims.push(sim);
	return sim;
}

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** An AI some way into a fight (ticks): at the start of one it thinks less of going for things (see FETCH_FIRST). */
function warmedUp(seed: number, sim: Sim, tick: number = FETCH_FIRST.ticks + 60): FighterAI {
	const ai = new FighterAI(seed, "normal", sim);
	(ai as unknown as { tick: number }).tick = tick;
	return ai;
}

/** This kind right behind someone standing there, on the far side of them from the middle. */
const behind = (kind: PropKind, z: number): PropDef => ({
	kind,
	at: { x: 0, z: z + 0.9 + PROP_SPECS[kind].half.z },
	yaw: 0,
});

describe("the AI and what's lying about", () => {
	it("leaves a drum of fuel alone with them near enough to be on top of it by the time it's up", async () => {
		// (Picked up all the same, it could only be put down again: thrown at someone that near, it's on both of them.)
		const seen = async (kind: PropKind, far: number) => {
			const sim = await facing(1, far, [{ kind, at: { x: 1.4, z: far }, yaw: 0 }]);
			const [them, self] = sim.fighters;
			const props = sim.props as NonNullable<typeof sim.props>;
			const hands = new Hands(new Rng(1), sim);
			return [hands.nearestLiftable(self, props, 6), hands.nearestLiftable(self, props, 6, false, them.pos)];
		};
		expect(await seen("barrel", 6)).toEqual([0, -1]);
		expect(await seen("barrel", 14)).toEqual([0, 0]);
		// (A crate is only a crate.)
		expect(await seen("crate", 6)).toEqual([0, 0]);
	});

	it("goes for something right there more than for what it would have to walk to, till it's long gone without", async () => {
		/** Out of so many, the ones whose first thought is to go for it. */
		const wanted = async (off: number, tick: number) => {
			let n = 0;
			for (let seed = 1; seed <= 60; seed++) {
				const sim = await facing(seed, 7, [{ kind: "crate", at: { x: off, z: 7 }, yaw: 0 }]);
				const [them, self] = sim.fighters;
				const ai = warmedUp(seed, sim, tick);
				const mind = ai as unknown as {
					hands: { fetching: number; kicking: number; busy: boolean };
					intent: object | null;
				};
				for (let t = 0; t < 30; t++) {
					sim.step([NEUTRAL, ai.think(self, them, sim.props ?? undefined)]);
					const goes = mind.hands.fetching >= 0 || mind.hands.kicking >= 0;
					if (goes) n++;
					if (goes || mind.intent || mind.hands.busy) break;
				}
			}
			return n;
		};
		const soon = FETCH_FIRST.ticks + 1;
		const near = await wanted(1.4, soon);
		const far = await wanted(6.5, soon);
		const due = await wanted(6.5, FETCH.due.by * 60);
		expect(near).toBeGreaterThan(30);
		expect(near).toBeGreaterThan(far * 1.4);
		expect(due).toBeGreaterThan(far * 1.2);
	});

	it("brings a car down on someone standing there, but throws it at someone on their way in", async () => {
		/** So many of these with a car in its hands: what it did with it, against someone this far off doing this. */
		const does = async (from: number, them: (gap: number) => InputFrame) => {
			const did = { swing: 0, throw: 0 };
			for (let seed = 1; seed <= 24; seed++) {
				const sim = await facing(seed, from, [behind("car", from)]);
				const [target, self] = sim.fighters;
				const ai = new FighterAI(seed, "normal", sim);
				// (Put into its hands by the button; from then on it's the AI's.)
				let had = false;
				for (let t = 0; t < 260; t++) {
					const gap = Math.hypot(self.pos.x - target.pos.x, self.pos.z - target.pos.z);
					had ||= self.action.kind === "carry";
					const mine = had
						? ai.think(self, target, sim.props ?? undefined)
						: makeInput(0, 0, t === 0 ? Button.Grab : 0);
					sim.step([them(gap), mine]);
					const events = sim.drainEvents();
					const swung = of(events, "swing").some((e) => e.who === 1);
					const threw = of(events, "propThrow").some((e) => e.who === 1);
					if (swung) did.swing++;
					else if (threw) did.throw++;
					if (swung || threw) break;
				}
			}
			return did;
		};
		const standing = await does(7, () => NEUTRAL);
		expect(standing.swing).toBeGreaterThan(6);
		expect(standing.throw).toBeGreaterThan(4);
		const coming = await does(12, (gap) => makeInput(0, gap > 1.6 ? 1 : 0, 0));
		expect(coming.throw).toBeGreaterThan(standing.throw);
		expect(coming.swing).toBeLessThan(standing.swing / 2);
	});

	it("kicks something light at them that lies their way", async () => {
		let kicked = 0;
		let hit = 0;
		for (let seed = 1; seed <= 30; seed++) {
			const sim = await facing(seed, 7, [{ kind: "crate", at: { x: 0.2, z: 5.6 }, yaw: 0 }]);
			const [them, self] = sim.fighters;
			const ai = warmedUp(seed, sim);
			const events: SimEvent[] = [];
			for (let t = 0; t < 200; t++) {
				sim.step([NEUTRAL, ai.think(self, them, sim.props ?? undefined)]);
				events.push(...sim.drainEvents());
			}
			if (of(events, "propThrow").some((e) => e.kicked && e.who === 1)) kicked++;
			if (of(events, "hit").some((e) => e.move === "thrownProp" && e.victim === 0)) hit++;
		}
		expect(kicked).toBeGreaterThan(4);
		expect(hit).toBeGreaterThan(kicked / 2);
	});

	it("goes in after what it threw, if that has hit them", async () => {
		let followed = 0;
		let landed = 0;
		for (let seed = 1; seed <= 24; seed++) {
			const sim = await facing(seed, 8, [behind("crate", 8)]);
			const [them, self] = sim.fighters;
			const ai = new FighterAI(seed, "normal", sim);
			let had = false;
			let hit = -1;
			for (let t = 0; t < 300 && (hit < 0 || t < hit + 60); t++) {
				had ||= self.action.kind === "carry";
				const mine = had ? ai.think(self, them, sim.props ?? undefined) : makeInput(0, 0, t === 0 ? Button.Grab : 0);
				sim.step([NEUTRAL, mine]);
				for (const e of of(sim.drainEvents(), "hit")) {
					if (e.move === "thrownProp" && hit < 0) hit = t;
					else if (hit >= 0 && e.victim === 0 && e.combo === 2) followed++;
				}
			}
			if (hit >= 0) landed++;
		}
		expect(landed).toBeGreaterThan(12);
		expect(followed).toBeGreaterThan(landed / 3);
	});

	it("sees a swing coming, and does something about it: the better it plays, the oftener", async () => {
		// (Enough of them to tell: on easy a bench gets it a little over half the time, on hard a third.)
		const SWUNG = 100;
		const caught = async (level: Difficulty, kind: PropKind) => {
			let hits = 0;
			for (let seed = 1; seed <= SWUNG; seed++) {
				const sim = await facing(
					seed,
					4.5,
					[{ kind, at: { x: 0, z: -(0.9 + PROP_SPECS[kind].half.z) }, yaw: 0 }],
					true,
				);
				const [them, self] = sim.fighters;
				// (Only its answers: it's standing there, and starts nothing of its own.)
				const style = { clap: 0, stomp: 0, tear: 0, pounce: 0 };
				const ai = new FighterAI(seed, { ...AI_LEVELS[level], aggression: 0, style }, sim);
				let swung = -1;
				for (let t = 0; t < 200 && (swung < 0 || t < swung + 45); t++) {
					const carrying = them.action.kind === "carry";
					const p1 =
						t === 0 ? makeInput(0, 0, Button.Grab) : carrying && t > 40 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
					sim.step([p1, swung < 0 ? NEUTRAL : ai.think(self, them, sim.props ?? undefined)]);
					if (swung < 0) ai.think(self, them, sim.props ?? undefined);
					const events = sim.drainEvents();
					if (of(events, "swing").length > 0) swung = t;
					if (of(events, "hit").some((e) => e.move === "swing" && e.victim === 1)) hits++;
				}
				expect(swung, `${kind} swung`).toBeGreaterThan(0);
			}
			return hits;
		};
		for (const kind of ["car", "bench"] as const) {
			const easy = await caught("easy", kind);
			const hard = await caught("hard", kind);
			expect(hard, kind).toBeLessThan(easy);
			expect(hard, kind).toBeLessThan(0.5 * SWUNG);
		}
	});
});
