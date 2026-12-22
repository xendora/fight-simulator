import { describe, expect, it } from "vitest";
import { spar } from "../spar/sparring";
import { BLOW_LIGHT } from "../src/content/heat";
import { Flare } from "../src/render/blowLight";
import { feltFrom, JOLT, Jolt, joltOf, SHAKE, Shake } from "../src/render/shake";
import type { SimEvent } from "../src/sim/events";

/** What a blow does to the camera: shaken like one held in the hands, its lens jolted only by the biggest moments. */

const FRAME = 1 / 60;
const at = { x: 0, y: 1, z: 0 };
const hit = (strength: number, more: Partial<Extract<SimEvent, { type: "hit" }>> = {}): SimEvent => ({
	type: "hit",
	tick: 1,
	attacker: 0,
	victim: 1,
	move: "hook",
	damage: 100,
	counter: false,
	launch: false,
	combo: 1,
	comboDamage: 100,
	point: at,
	strength,
	...more,
});

describe("the camera's shake", () => {
	/** How far it's swung each frame after a hit this hard, up and to the side (degrees). */
	const swings = (strength: number, seconds = 1, amount = 1, dt = FRAME) => {
		const shake = new Shake();
		shake.amount = amount;
		shake.hit(strength);
		return Array.from({ length: Math.round(seconds / dt) }, () => {
			shake.update(dt, false);
			return { up: (shake.pitch * 180) / Math.PI, side: (shake.yaw * 180) / Math.PI };
		});
	};

	it("swings back and forth, never far, and has settled in half a second", () => {
		const hard = swings(1);
		const most = Math.max(...hard.map((s) => Math.hypot(s.up, s.side)));
		expect(most).toBeGreaterThan(0.6);
		expect(most).toBeLessThanOrEqual(1.6);
		expect(Math.max(...hard.map((s) => Math.abs(s.up)))).toBeLessThanOrEqual((SHAKE.most * 180) / Math.PI);
		for (const s of hard.slice(30)) expect(Math.hypot(s.up, s.side)).toBeLessThan(0.05);
		// A swing, not a jitter: it goes over and back some 12 to 18 times a second, no more.
		const turns = hard.slice(0, 30).filter((s, i) => i > 0 && s.up * (hard[i - 1]?.up ?? 0) < 0).length;
		expect(turns / 0.5).toBeGreaterThan(18);
		expect(turns / 0.5).toBeLessThan(36);
		// (The same every time: a film of it, or a clip, is the fight as it was seen.)
		expect(swings(1)).toEqual(hard);
	});

	it("is as hard as the blow, and as the player wants it: none at all, turned right down", () => {
		const most = (strength: number, amount = 1) => Math.max(...swings(strength, 1, amount).map((s) => Math.abs(s.up)));
		expect(most(0.3)).toBeCloseTo(most(1) * 0.3, 1);
		expect(most(1, 0.5)).toBeCloseTo(most(1) * 0.5, 5);
		expect(most(1, 0)).toBe(0);
	});

	it("waits while the picture's held for a blow to be seen, and then goes", () => {
		const shake = new Shake();
		shake.hit(1);
		for (let i = 0; i < 6; i++) {
			shake.update(FRAME, true);
			expect([shake.pitch, shake.yaw]).toEqual([0, 0]);
		}
		shake.update(FRAME, false);
		expect(Math.abs(shake.pitch)).toBeGreaterThan(0.005);
	});

	it("a harder one takes over from what's left of the last; a weaker one is lost in it", () => {
		const shake = new Shake();
		shake.hit(1);
		shake.hit(0.1);
		shake.update(FRAME, false);
		const first = Math.abs(shake.pitch);
		expect(first).toBeGreaterThan(0.01);
		for (let i = 0; i < 20; i++) shake.update(FRAME, false);
		expect(Math.abs(shake.pitch)).toBeLessThan(first * 0.2);
	});

	it("is felt less from further off, and not at all from the far side of the block", () => {
		expect(feltFrom(6)).toBe(1);
		expect(feltFrom(25)).toBeLessThan(0.7);
		expect(feltFrom(60)).toBe(0);
	});
});

describe("the lens's jolt", () => {
	it("is for the biggest moments: not an ordinary blow, a parry, a wall breaking or masonry coming down", () => {
		const small: SimEvent[] = [
			hit(0.2),
			hit(0.7),
			hit(0.95, { move: "debris" }),
			{ type: "parry", tick: 1, attacker: 1, victim: 0, move: "hook", point: at, strength: 1, reeling: false },
			{ type: "smash", tick: 1, point: at, chunks: 12, made: "brick", glass: true, strength: 1, by: 0, through: null },
			{ type: "collapse", tick: 1, point: at, chunks: 30, landed: true, strength: 1 },
			{ type: "stompImpact", tick: 1, who: 0, point: at, power: 0.2, radius: 2 },
			{ type: "clap", tick: 1, who: 0, point: at, dirX: 1, dirZ: 0, power: 0.2, reach: 3, half: 0.6 },
		] as SimEvent[];
		for (const e of small) expect(joltOf(e), e.type).toBeNull();
		const big: SimEvent[] = [
			hit(0.9),
			hit(0.72, { ender: true, combo: 4 }),
			{ type: "clash", tick: 1, moves: ["hook", "hook"], point: at, strength: 0.95 },
			{ type: "stompImpact", tick: 1, who: 0, point: at, power: 0.9, radius: 4 },
			{ type: "explosion", tick: 1, prop: 0, point: at, radius: 5, power: 1, by: null },
		];
		for (const e of big) expect(joltOf(e)?.strength ?? 0, e.type).toBeGreaterThan(0.3);
		// A counter's is harder.
		expect(joltOf(hit(1, { counter: true }))?.strength ?? 0).toBeGreaterThan(joltOf(hit(1))?.strength ?? 1);
	});

	it("is less from further off, none from far away or out of the picture, and gone in a moment", () => {
		const struck = (far: number, seen = true) => {
			const jolt = new Jolt();
			return jolt.strike(1, far, seen, true) ? jolt.fringe : 0;
		};
		expect(struck(5)).toBe(1);
		expect(struck(16)).toBeGreaterThan(0.3);
		expect(struck(16)).toBeLessThan(0.7);
		expect(struck(30)).toBe(0);
		expect(struck(5, false)).toBe(0);
		const jolt = new Jolt();
		jolt.strike(1, 5, true, true);
		for (let t = 0; t < 0.3; t += FRAME) jolt.update(FRAME);
		expect(jolt.fringe).toBeLessThan(0.05);
		expect(jolt.lift).toBeLessThan(0.05);
	});

	it("never comes twice in half a second, nor at all with the flashes off", () => {
		const jolt = new Jolt();
		const off = new Jolt();
		off.flashes = false;
		const came: number[] = [];
		for (let f = 0; f < 600; f++) {
			if (jolt.strike(0.9, 6, true, true)) came.push(f);
			off.strike(0.9, 6, true, true);
			jolt.update(FRAME);
			off.update(FRAME);
		}
		expect(came.length).toBeGreaterThan(15);
		for (const [i, f] of came.entries())
			if (i > 0) expect((f - (came[i - 1] as number)) * FRAME).toBeGreaterThanOrEqual(JOLT.rest - 1e-6);
		expect([off.count, off.fringe, off.lift]).toEqual([0, 0, 0]);
	});

	it("brightens the picture only in turn with the light a blow throws: one flash between them every half second", () => {
		// Blows as fast as they like, each big enough for both: count every time the picture brightens.
		const flare = new Flare();
		const jolt = new Jolt();
		const flashes: number[] = [];
		for (let f = 0; f < 900; f++) {
			let flashed = false;
			// (Each on a beat of its own, so they drift past one another.)
			if (f % 7 === 0 && flare.strike(1)) flashed = true;
			if (f % 19 === 0 && jolt.strike(0.9, 6, true, flare.free) && jolt.lift > 0) {
				flare.flashed();
				flashed = true;
			}
			if (flashed) flashes.push(f);
			flare.update(FRAME);
			jolt.update(FRAME);
		}
		expect(flashes.length).toBeGreaterThan(20);
		for (const [i, f] of flashes.entries())
			if (i > 0)
				expect((f - (flashes[i - 1] as number)) * FRAME).toBeGreaterThanOrEqual(
					Math.min(JOLT.rest, BLOW_LIGHT.rest) - 1e-6,
				);
		// The colours still part for a blow the light has just had its turn at.
		const late = new Jolt();
		expect(late.strike(0.9, 6, true, false)).toBe(true);
		expect(late.fringe).toBeGreaterThan(0.5);
		expect(late.lift).toBe(0);
	});

	it("comes a few times a minute in a fight, not every second", async () => {
		const counts = await Promise.all(
			[1, 2, 3, 4].map(async (seed) => {
				const jolt = new Jolt();
				let ticks = 0;
				await spar({
					seed,
					place: "city",
					maxTicks: 60 * 30,
					watch: (_, events) => {
						ticks++;
						for (const e of events) {
							const big = joltOf(e);
							// (As if every one were near, and in the picture.)
							if (big) jolt.strike(big.strength, 6, true, true);
						}
						jolt.update(FRAME);
					},
				});
				return { jolts: jolt.count, minutes: ticks / 3600 };
			}),
		);
		const minutes = counts.reduce((sum, c) => sum + c.minutes, 0);
		const jolts = counts.reduce((sum, c) => sum + c.jolts, 0);
		expect(jolts).toBeGreaterThan(2);
		expect(jolts / minutes).toBeLessThan(22);
	});
});
