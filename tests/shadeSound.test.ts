import { afterAll, describe, expect, it, vi } from "vitest";
import { resultCall, Sfx } from "../src/audio/sfx";
import { cityArena } from "../src/content/city";
import { defaultPair } from "../src/content/fighters";
import type { SimEvent } from "../src/sim/events";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

type ShadeEvent = Extract<SimEvent, { type: "shade" }>;

/** Which sound each thing a shade does makes. */
const HEARD: Record<ShadeEvent["how"], string> = { rise: "breath", swing: "hiss", hit: "hit", gone: "puff" };

/** Somewhere of its own for every point, so it can be told which one a sound was put at. */
const locate = (p: { x: number; z: number }) => ({ pan: Math.tanh(p.x / 40), level: 1 / (1 + Math.abs(p.z)) });

describe("shades, heard", () => {
	it("rising, swinging, struck down and going to dust, each from where it stands", async () => {
		const arena = cityArena({ start: 1 });
		arena.crowd = 0;
		arena.shades = 8;
		const sim = await Sim.create({
			seed: 3,
			fighters: defaultPair(),
			arena,
			rules: { shades: { caller: 1, count: 6, first: 30, every: 480, blow: 0.4, stun: 10 } },
		});
		sims.push(sim);
		const sfx = new Sfx(new EventTarget() as unknown as Window);
		sfx.record(() => sim.tick / 60);
		const events: ShadeEvent[] = [];
		for (let t = 0; t < 900 && sim.winner === null; t++) {
			// (Player 1 stands there and keeps punching, so that some of them get in and some are put down.)
			sim.step([t % 24 < 2 ? makeInput(0, 0, Button.Punch) : NEUTRAL, NEUTRAL]);
			const shades = sim.drainEvents().filter((e) => e.type === "shade");
			events.push(...shades);
			sfx.handle(shades, sim, locate);
			sfx.update(sim, 1 / 60, locate);
		}
		const calls = sfx.stopRecording(sim.tick / 60)?.calls ?? [];
		for (const how of ["rise", "hit", "gone"] as const) {
			const happened = events.filter((e) => e.how === how);
			const played = calls.filter((c) => c.name === HEARD[how]);
			expect(happened.length, how).toBeGreaterThan(2);
			expect(played.length, how).toBe(happened.length);
			for (const [i, e] of happened.entries()) expect(played[i]?.args[0], how).toEqual(locate(e.point));
		}
		// A blow of theirs is heard before it lands; several at once are one hiss, not a wall of it.
		const swings = events.filter((e) => e.how === "swing");
		const hisses = calls.filter((c) => c.name === HEARD.swing);
		expect(swings.length).toBeGreaterThan(4);
		expect(hisses.length).toBeGreaterThan(2);
		for (const e of swings)
			expect(
				hisses.some((c) => Math.abs(c.t - e.tick / 60) < 0.14),
				`the blow started at tick ${e.tick}`,
			).toBe(true);
		for (const [i, c] of hisses.entries()) if (i > 0) expect(c.t - (hisses[i - 1]?.t ?? 0)).toBeGreaterThan(0.1);
	});
});

describe("the call at the end of a match", () => {
	it("is the winner's, the loser's, or, with nobody the winner, neither's", () => {
		expect(resultCall(0, false)).toBe("win");
		expect(resultCall(1, false)).toBe("lose");
		expect(resultCall(null, false)).toBe("draw");
		// (With nobody playing, nobody has lost.)
		expect([resultCall(0, true), resultCall(1, true), resultCall(null, true)]).toEqual(["win", "win", "draw"]);
	});
});

describe("starting the sound", () => {
	/** An audio context as a browser gives one: it won't run till it's let, and says so. */
	function browser(lets: () => boolean) {
		const node = (): unknown =>
			new Proxy(() => {}, {
				get: (_, name) =>
					name === Symbol.toPrimitive ? () => 0 : name === "getChannelData" ? () => new Float32Array(8) : node(),
				set: () => true,
				apply: () => node(),
			});
		return class {
			state = "suspended";
			currentTime = 0;
			sampleRate = 8;
			constructor() {
				// biome-ignore lint/correctness/noConstructorReturn: a stand-in, whose every other part is a stand-in too.
				return new Proxy(this, {
					get: (me, name) => (name in me ? Reflect.get(me, name) : node()),
				});
			}
			resume() {
				if (lets()) this.state = "running";
				return Promise.resolve();
			}
		};
	}

	it("a gamepad's first press is enough, where the browser takes it for one; where it doesn't, that's known", () => {
		vi.useFakeTimers({ toFake: ["performance"] });
		try {
			let allowed = true;
			vi.stubGlobal(
				"AudioContext",
				browser(() => allowed),
			);
			const heard = new Sfx(new EventTarget() as unknown as Window);
			expect(heard.refused).toBe(false);
			heard.wake();
			vi.advanceTimersByTime(2000);
			expect(heard.refused).toBe(false);
			allowed = false;
			const target = new EventTarget();
			const silent = new Sfx(target as unknown as Window);
			silent.wake();
			// (It may only be slow to start: a moment before it's called refused.)
			expect(silent.refused).toBe(false);
			vi.advanceTimersByTime(2000);
			silent.wake();
			expect(silent.refused).toBe(true);
			// Quiet because nobody's looking isn't refused.
			silent.hush(true);
			expect(silent.refused).toBe(false);
			silent.hush(false);
			vi.advanceTimersByTime(2000);
			expect(silent.refused).toBe(true);
			// Any key will do.
			allowed = true;
			target.dispatchEvent(new Event("keydown"));
			expect(silent.refused).toBe(false);
		} finally {
			vi.useRealTimers();
			vi.unstubAllGlobals();
		}
	});
});
