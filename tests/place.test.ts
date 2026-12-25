import { afterAll, describe, expect, it } from "vitest";
import { silence, wreckage } from "../src/audio/around";
import { echoOf, PLACES, Place, type PlaceName } from "../src/audio/place";
import { Sfx } from "../src/audio/sfx";
import { CENTRE, Synth } from "../src/audio/synth";
import { cityArena } from "../src/content/city";
import { defaultPair } from "../src/content/fighters";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { fakeAudio, type Made } from "./support/audio";

/** The place a fight rings in: a street, or a room (`Place`), and who's asked for walls between, and when. */

const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

const RATE = 8000;
const written = (place: PlaceName) => {
	const out = new Float32Array(Math.floor(RATE * PLACES[place].seconds));
	echoOf(place, RATE, out);
	return out;
};

/** How long till what's left of an echo is this much of all of it (s). */
function rings(echo: Float32Array, left: number): number {
	const all = echo.reduce((sum, v) => sum + v * v, 0);
	let rest = all;
	for (const [i, v] of echo.entries()) {
		rest -= v * v;
		if (rest < all * left) return i / RATE;
	}
	return echo.length / RATE;
}

describe("a place's echo", () => {
	it("rings on in the street long after it has stopped in a room, and comes back later", () => {
		for (let k = 0; k < 5; k++) {
			const street = written("street");
			const room = written("room");
			// (All but a thousandth of it gone.)
			expect(rings(street, 1e-3)).toBeGreaterThan(2.2 * rings(room, 1e-3));
			// The street's fronts are ten metres off and more; a room's walls are two or three.
			expect(street.findIndex((v) => v !== 0) / RATE).toBeGreaterThan(0.05);
			expect(room.findIndex((v) => v !== 0) / RATE).toBeLessThan(0.015);
			for (const e of [street, room]) expect(e.every(Number.isFinite)).toBe(true);
		}
	});

	it("is faded from one to the other going in under a roof, with nothing made for it", () => {
		const { ctx, made } = fakeAudio(RATE);
		const place = new Place(ctx, ctx.destination);
		const echoes = made.filter((n) => n.kind === "Convolver");
		expect(echoes.length).toBe(2);
		const sends = echoes.map((e) => made.find((n) => n.to.includes(e)) as Made);
		// (The longer echo is the street's.)
		const length = (e: Made) => (e.buffer as AudioBuffer).length;
		const [street, room] = length(echoes[0] as Made) > length(echoes[1] as Made) ? sends : [sends[1], sends[0]];
		const told = (send: Made | undefined) => send?.params.gain?.moves ?? [];
		const count = made.length;
		place.set(1, 0, 1);
		expect(told(street)).toEqual([{ to: PLACES.street.send, at: 1 }]);
		expect(told(room)).toEqual([]);
		place.set(1, 0, 2);
		expect(told(street).length, "nothing has changed").toBe(1);
		place.set(0.5, 0.5, 3);
		place.set(0, 1, 4);
		expect(told(street).at(-1)).toEqual({ to: 0, at: 4 });
		expect(told(room).at(-1)).toEqual({ to: PLACES.room.send, at: 4 });
		expect(made.length).toBe(count);
	});

	it("is for what happens in it, not for what's in the player's own ear", () => {
		const { ctx, made } = fakeAudio(RATE);
		const place = ctx.createGain();
		const ear = ctx.createGain();
		const synth = new Synth(ctx, place, ear);
		const into = (out: AudioNode, sound: () => void) => {
			const from = made.length;
			sound();
			return made.slice(from).filter((n) => n.to.includes(out as unknown as Made)).length;
		};
		for (const [name, sound] of Object.entries({
			call: () => synth.sting("round"),
			menu: () => synth.ui("pick"),
			cue: () => synth.cue("heart"),
			anything: () => synth.pulse(CENTRE, 1),
		})) {
			expect(into(place, sound), name).toBe(0);
			expect(into(ear, sound), name).toBeGreaterThan(0);
		}
		for (const [name, sound] of Object.entries({
			hit: () => synth.hit({ pan: 0, level: 1 }, 0.5),
			step: () => synth.step({ pan: 0.4, level: 1 }, 0),
		})) {
			expect(into(ear, sound), name).toBe(0);
			expect(into(place, sound), name).toBeGreaterThan(0);
		}
	});
});

describe("a dulled sound", () => {
	it("loses its edge on the way: the lowest of behind, far off and a wall", () => {
		const { ctx, made } = fakeAudio(RATE);
		const synth = new Synth(ctx, ctx.destination);
		const cuts = (v: Parameters<Synth["thud"]>[0]) => {
			const from = made.length;
			synth.thud(v, 0.5);
			// (Its own filters aside: the one right before the panner.)
			const side = made.slice(from).find((n) => n.kind === "StereoPanner") as Made;
			const last = made.slice(from).find((n) => n.to.includes(side)) as Made;
			return last.kind === "BiquadFilter" ? last.params.frequency?.value : null;
		};
		expect(cuts({ pan: 0, level: 1 })).toBe(null);
		expect(cuts({ pan: 0, level: 1, cut: 18000 })).toBe(null);
		expect(cuts({ pan: 0, level: 1, cut: 6000 })).toBe(6000);
		expect(cuts({ pan: 0, level: 1, behind: true, cut: 6000 })).toBeLessThan(6000);
		expect(cuts({ pan: 0, level: 1, behind: true, cut: 750 })).toBe(750);
		expect(cuts({ pan: 0, level: 1, cut: Number.NaN })).toBe(null);
	});
});

describe("the walls between", () => {
	it("are asked about once a sound, never every frame", async () => {
		const arena = cityArena({ start: 0 });
		const sim = await Sim.create({ seed: 2, fighters: defaultPair(), arena });
		sims.push(sim);
		const sfx = new Sfx(new EventTarget() as unknown as Window);
		let looks = 0;
		let glances = 0;
		const locate = (p: { x: number; z: number }, glance = false) => {
			if (glance) glances++;
			else looks++;
			return { pan: Math.tanh(p.x / 40), level: 0.8 };
		};
		// Everything it would have played is written down, a call each.
		sfx.record(() => sim.tick / 60);
		const props = sim.props;
		if (!props) throw new Error("no props");
		for (let i = 0; i < props.count; i++)
			if (props.kind(i) === "hydrant" || props.kind(i) === "car")
				props.hit(i, props.position(i), { x: 0, y: 0, z: 0 }, 1e6);
		const seconds = 4;
		for (let t = 0; t < seconds * 60; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			sfx.handle(sim.drainEvents(), sim, locate);
			sfx.update(sim, 1 / 60, locate);
		}
		const played = sfx.stopRecording(seconds)?.calls.length ?? 0;
		expect(sfx.around.water.level).toBeGreaterThan(0);
		// (Those watching, and what burns and sprays, are followed every frame: at a glance.)
		expect(glances).toBeGreaterThan(seconds * 60);
		// A look for each sound (a wreck going up makes several from one), and one or two now and then for what goes on.
		expect(looks).toBeLessThan(played + (seconds / 0.4 + 1) * 2 + 20);
	});

	it("aren't asked about for those who are only watching", () => {
		const [def] = defaultPair();
		const fighter = (index: number) => ({
			index,
			pos: { x: index * 2, y: 0, z: 0 },
			vel: { x: 0, y: 0, z: 0 },
			grounded: true,
			action: { kind: "free" },
			def,
		});
		const people = Array.from({ length: 20 }, (_, i) => ({
			x: 9 * Math.cos(i),
			y: 0,
			z: 9 * Math.sin(i),
			mood: "watch",
			cheer: 0,
			lean: 0,
		}));
		const sim = { crowd: { people }, fighters: [fighter(0), fighter(1)], props: null } as unknown as Sim;
		const sfx = new Sfx(new EventTarget() as unknown as Window);
		const asked = { glances: 0, looks: 0 };
		for (let t = 0; t < 120; t++)
			sfx.update(sim, 1 / 60, (_, glance) => {
				asked[glance ? "glances" : "looks"]++;
				return { pan: 0, level: 1 };
			});
		expect(sfx.around.murmur.level).toBeGreaterThan(0.9);
		expect(asked).toEqual({ glances: 120 * 20, looks: 0 });
	});

	it("dull a fire that's behind one, and it stays so till they're looked for again", async () => {
		const arena = cityArena({ start: 0 });
		const sim = await Sim.create({ seed: 2, fighters: defaultPair(), arena });
		sims.push(sim);
		const props = sim.props;
		if (!props) throw new Error("no props");
		const car = Array.from({ length: props.count }, (_, i) => i).find((i) => props.kind(i) === "car") as number;
		props.hit(car, props.position(car), { x: 0, y: 0, z: 0 }, 1e6);
		const now = silence();
		const seen = (cut?: number) => (_: unknown, glance?: boolean) => ({
			pan: 0,
			level: 1,
			...(cut && !glance ? { cut } : {}),
		});
		wreckage(sim, seen(750), now, false);
		expect(now.fire.dull, "as it starts").toBe(1);
		wreckage(sim, seen(), now, false);
		expect(now.fire.dull, "not looked for").toBe(1);
		wreckage(sim, seen(), now, true);
		expect(now.fire.dull).toBe(0);
		wreckage(sim, seen(3000), now, true);
		expect(now.fire.dull).toBeGreaterThan(0.2);
		expect(now.fire.dull).toBeLessThan(0.7);
	});
});
