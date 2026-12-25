import { GETAWAY } from "../content/getaway";
import { PROP_SPECS } from "../content/props";
import type { Sim } from "../sim/sim";
import type { Vec3 } from "../sim/vec";
import { SUNG } from "./sirens";
import type { Locate } from "./synth";

/**
 * What goes on all the time round a fight: the city's far-off traffic, the murmur of whoever's watching, rain, a wreck
 * on fire, a broken main, a cape in the wind of someone going flat out, metal dragging over the street, live cable in a
 * box that's been broken open, a car's engine, the city's sirens (see sirens.ts), and a helicopter's rotor. Each is a loop
 * made once, with the audio context, that runs from then on and is silent till there's something to hear: only how loud it
 * is, and where (and how fast an engine or a siren turns), ever changes (`Loops.set`).
 */
export type LoopName =
	| "city"
	| "murmur"
	| "rain"
	| "fire"
	| "water"
	| "cape"
	| "drag"
	| "live"
	| "engine"
	| "wail"
	| "hilo"
	| "growl"
	| "rotor";

/**
 * One of them as it's heard now: how loud (against its own loudest), how far to one side, and how much of it is
 * dulled, as by a roof. `turns`: how fast it goes round, against how it was made (left out: as it was).
 */
export interface Running {
	level: number;
	pan: number;
	dull: number;
	turns?: number;
}

export type Around = Record<LoopName, Running>;

/**
 * The air round whoever's listening, as the picture has it (0..1 each): rain falling, the street wet, a roof overhead;
 * and where a helicopter is, if there's one.
 */
export interface Air {
	rain: number;
	wet: number;
	under: number;
	rotor?: Readonly<Vec3> | null;
}

export const DRY: Readonly<Air> = { rain: 0, wet: 0, under: 0 };

/**
 * How loud each is at its loudest, in the clear and dulled (what's left of it then is low, so there's more of it); and
 * how long it takes to get to where it's told (s). Measured, after the limiter: rain at -35 LUFS, -40 under a roof,
 * where next to nothing of it is left over 3 kHz; a car on fire near by -36 as it catches and -24 as it goes up; a main
 * near by -33; a cape in a sprint -38; a motorbike on its side at full speed -30; a box of live cable -36 as it's broken
 * open and -28 as it goes off; a car's engine -31 idling and -24 flat out; a siren -37 to -38 at a corner of the block,
 * and -44 to -50 going by beyond it; a helicopter -36 right over the fight, -38 from under a roof, and -56 as it's first
 * heard, a long way off. (A jab landing is -19.)
 */
export const AROUND: Readonly<Record<LoopName, { clear: number; dulled: number; ease: number }>> = {
	city: { clear: 0.05, dulled: 0.025, ease: 0.3 },
	murmur: { clear: 0.07, dulled: 0.06, ease: 0.6 },
	rain: { clear: 0.068, dulled: 0.27, ease: 0.15 },
	fire: { clear: 0.2, dulled: 0.2, ease: 0.04 },
	water: { clear: 0.095, dulled: 0.13, ease: 0.12 },
	cape: { clear: 0.2, dulled: 0.2, ease: 0.07 },
	drag: { clear: 0.12, dulled: 0.14, ease: 0.025 },
	live: { clear: 0.2, dulled: 0.2, ease: 0.015 },
	engine: { clear: 0.016, dulled: 0.014, ease: 0.07 },
	wail: { clear: 0.021, dulled: 0.02, ease: 0.12 },
	hilo: { clear: 0.021, dulled: 0.0145, ease: 0.12 },
	growl: { clear: 0.022, dulled: 0.019, ease: 0.12 },
	rotor: { clear: 0.068, dulled: 0.062, ease: 0.15 },
};

/** A wreck's fire as it catches, against how it is as it blows up: it's the warning there is of that. */
const CAUGHT = 0.25;
/** And what goes on burning after (see `Fires`), against the same: the wreck, and fuel on the ground; up in so many ticks, and down over its last. */
const BURNS = { wreck: 0.4, fuel: 0.3, takes: 20, dies: 90 };
/** Metal on stone: how fast it's going when it's at its loudest (m/s). */
const FULL_DRAG = 14;
/** A box of live cable as it's broken open, against how it is as it goes off: a warning too. */
const OPENED = 0.35;
/**
 * A car's engine: how loud it is idling, against flat out; and how fast it turns, against that, for how fast the car's
 * going: up through one gear to where it changes (m/s), and on from lower down in the next.
 */
const REVS = { idle: 0.55, change: 4, first: [1, 2.2], next: [1.45, 2.1] } as const;
/** How fast the engine of a car going at so many metres a second turns, against idling. */
export function revs(speed: number): number {
	const { change, first, next } = REVS;
	const [[from, to], t] = speed < change ? [first, speed / change] : [next, Math.min(1, speed / change - 1)];
	return from + (to - from) * t;
}

export const silence = (): Around => {
	const none = () => ({ level: 0, pan: 0, dull: 0 });
	return {
		city: none(),
		murmur: none(),
		rain: none(),
		fire: none(),
		water: none(),
		cape: none(),
		drag: none(),
		live: none(),
		engine: none(),
		wail: none(),
		hilo: none(),
		growl: none(),
		rotor: none(),
	};
};

/**
 * Through a wall, or this far down (Hz: `Voice.cut`), there's only the dulled of it to hear; up at the other, none of
 * that.
 */
const DULL = { from: 8000, all: 750 };

/**
 * What's burning, spraying, dragging over the street and spitting sparks, each from the nearest of them: a wreck louder
 * and louder through its fuse, till it goes up, and then what that leaves burning, steadily; the main under a hydrant
 * for as long as it sprays, which is till the fight ends; anything of metal by how fast it's sliding; a box of live
 * cable louder and louder till it goes off; and the car somebody's driving off in. Where they are is asked at a glance,
 * every frame; the walls in the way of one, only as it starts and when there's a `look` due.
 */
export function wreckage(sim: Sim, locate: Locate, now: Around, look = true): void {
	const was = OF_THINGS.map((what) => now[what].level);
	const from: Record<OfThings, Readonly<Vec3> | null> = {
		fire: null,
		water: null,
		drag: null,
		live: null,
		engine: null,
	};
	for (const what of OF_THINGS) now[what].level = 0;
	const props = sim.props;
	if (!props) return;
	const nearest = (what: OfThings, p: Readonly<Vec3>, much: number) => {
		const v = locate(p, true);
		// (Squared: one across the street is there, and no more than that.)
		const level = much * v.level * v.level;
		if (level <= now[what].level) return;
		now[what].level = level;
		now[what].pan = v.pan;
		from[what] = p;
	};
	for (let i = 0; i < props.count; i++) {
		if (props.burning(i)) nearest("fire", props.position(i), CAUGHT + (1 - CAUGHT) * props.burnt(i) ** 1.5);
		else if (props.kind(i) === "hydrant" && !props.present(i)) {
			const { x, z } = props.def(i).at;
			nearest("water", { x, y: 1, z }, 1);
		} else {
			const fuse = props.crackling(i);
			const { shocks } = PROP_SPECS[props.kind(i)];
			if (fuse >= 0 && shocks) nearest("live", props.position(i), OPENED + (1 - OPENED) * (1 - fuse / shocks.fuse));
			const drags = props.dragging(i);
			if (drags > 0) nearest("drag", props.position(i), Math.min(1, drags / FULL_DRAG));
		}
	}
	const car = sim.getaway;
	// (Till it pulls away, what's heard is it being started.)
	if (car?.phase === "going") {
		nearest("engine", props.position(car.car), Math.min(1, REVS.idle + (1 - REVS.idle) * (car.speed / GETAWAY.speed)));
		now.engine.turns = revs(car.speed);
	}
	for (const f of sim.fires.list) {
		const much = Math.min(1, f.age / BURNS.takes) * Math.min(1, (f.lasts - f.age) / BURNS.dies);
		nearest("fire", f.at, much * (f.prop < 0 ? BURNS.fuel : BURNS.wreck));
	}
	for (const [k, what] of OF_THINGS.entries()) {
		const p = from[what];
		if (!p || !(look || was[k] === 0)) continue;
		const cut = locate(p).cut ?? DULL.from;
		now[what].dull = Math.max(0, Math.min(1, Math.log(DULL.from / cut) / Math.log(DULL.from / DULL.all)));
	}
}

/** Those of them that come from things in the street. */
export const OF_THINGS = ["fire", "water", "drag", "live", "engine"] as const;
type OfThings = (typeof OF_THINGS)[number];

/**
 * How fast a cape has to go before it's heard (m/s: a run's just under it), and how fast it's at its loudest (a
 * sprint).
 */
const CAPE = { from: 7.5, all: 14 };

/** The cape heard most, of the two of them: running flat out, dashing, gliding, falling, or knocked flying in it. */
export function capes(sim: Sim, locate: Locate, now: Around): void {
	now.cape.level = 0;
	for (const { def, pos, vel } of sim.fighters) {
		const cape = def.look.cape;
		const fast = (Math.hypot(vel.x, vel.y, vel.z) - CAPE.from) / (CAPE.all - CAPE.from);
		if (!cape || fast <= 0) continue;
		const v = locate({ x: pos.x, y: pos.y + 1, z: pos.z }, true);
		// (There's more of Kestrel's than of anyone's: a scarf hardly fills.)
		const level = Math.min(1, fast) * Math.min(1, Math.sqrt((cape.length * cape.flare) / 1.7)) * v.level;
		if (level <= now.cape.level) continue;
		now.cape.level = level;
		now.cape.pan = v.pan;
	}
}

/**
 * A helicopter's rotor: as loud as it gets up to so far from the fight (m), and so much quieter the further off it is past
 * that; and dulled by the way there is to it, from here off to there, where there's only the beat of it. (By where the two
 * of them are, not the camera: it doesn't come and go as that swings round.)
 */
const ROTOR = { near: 36, falls: 1.15, dulls: [50, 220] } as const;

/** The rotor of the helicopter at `at` (null: there's none); `under`: how much of a roof there is over whoever's listening. */
export function overhead(at: Air["rotor"], sim: Sim, locate: Locate, under: number, now: Around): void {
	const { rotor } = now;
	rotor.level = 0;
	if (!at) return;
	const [p, q] = [sim.fighters[0].pos, sim.fighters[1].pos];
	const dist = Math.hypot(at.x - (p.x + q.x) / 2, at.y - (p.y + q.y) / 2, at.z - (p.z + q.z) / 2);
	const [near, far] = ROTOR.dulls;
	rotor.level = Math.min(1, (ROTOR.near / Math.max(1, dist)) ** ROTOR.falls);
	rotor.dull = Math.max(under, Math.min(1, Math.max(0, (dist - near) / (far - near))));
	rotor.pan = locate(at, true).pan;
}

/** The loops themselves, on any audio context. */
export class Loops {
	private readonly running: Record<LoopName, (now: Running, at: number) => void>;

	constructor(ctx: BaseAudioContext, out: AudioNode) {
		const run = (buffer: AudioBuffer) => {
			const src = ctx.createBufferSource();
			src.buffer = buffer;
			src.loop = true;
			src.start();
			return src;
		};
		const from = (...buffers: AudioBuffer[]) => {
			const all = ctx.createGain();
			for (const buffer of buffers) run(buffer).connect(all);
			return all;
		};
		const put = (name: LoopName, source: AudioNode, turns?: AudioParam) => level(ctx, source, out, AROUND[name], turns);
		const far = ctx.createBiquadFilter();
		far.type = "lowpass";
		far.frequency.value = 500;
		from(loop(ctx, 4, 1, rumble)).connect(far);
		const motor = run(loop(ctx, (4 * 16) / FIRES, 1, idling));
		const siren = (name: keyof typeof SUNG) => {
			const src = run(SUNG[name](ctx));
			return put(name, src, src.playbackRate);
		};
		this.running = {
			city: put("city", far),
			murmur: put("murmur", murmur(ctx, from(loop(ctx, 3, 1, () => noise)))),
			// (Two loops that never line up, so it never comes round again.)
			rain: put("rain", from(loop(ctx, 3.1, 2, falling), scattered(ctx, 4.7, 2, 75, drop))),
			fire: put("fire", from(loop(ctx, 2.3, 1, roar), scattered(ctx, 3.7, 1, 24, crackle))),
			water: put("water", from(loop(ctx, 2.9, 1, jet), scattered(ctx, 4.1, 1, 60, splash))),
			cape: put("cape", from(loop(ctx, 2.7, 1, flap))),
			drag: put("drag", from(loop(ctx, 2.1, 1, rasp))),
			live: put("live", from(loop(ctx, 1.9, 1, buzz), scattered(ctx, 2.6, 1, 30, crackle))),
			// (As long as so many turns of it, so its end meets its start in step.)
			engine: put("engine", motor, motor.playbackRate),
			wail: siren("wail"),
			hilo: siren("hilo"),
			growl: siren("growl"),
			// (So many turns of its blades, likewise.)
			rotor: put("rotor", from(loop(ctx, 48 / BLADES, 1, chop))),
		};
	}

	/** Each to where it is now, from `at` (context time) on. */
	set(now: Around, at: number): void {
		for (const name in this.running) this.running[name as LoopName](now[name as LoopName], at);
	}
}

/** A loop's own way out: in the clear, and dulled, and which side it's on. Nothing's told to change but what has. */
function level(
	ctx: BaseAudioContext,
	source: AudioNode,
	out: AudioNode,
	how: (typeof AROUND)[LoopName],
	turning?: AudioParam,
) {
	const clear = ctx.createGain();
	clear.gain.value = 0;
	const dulled = ctx.createGain();
	dulled.gain.value = 0;
	const low = ctx.createBiquadFilter();
	low.type = "lowpass";
	low.frequency.value = 700;
	const side = ctx.createStereoPanner();
	source.connect(clear).connect(side);
	source.connect(low).connect(dulled).connect(side);
	side.connect(out);
	const was = [0, 0, 0];
	let turned = 1;
	return (now: Running, at: number) => {
		const turns = now.turns ?? 1;
		if (turning && now.level > 0 && Math.abs(turns - turned) > 0.004) {
			turned = turns;
			turning.setTargetAtTime(turns, at, how.ease);
		}
		const to = [now.level * (1 - now.dull) * how.clear, now.level * now.dull * how.dulled, now.pan];
		for (const [i, param] of [clear.gain, dulled.gain, side.pan].entries()) {
			const v = to[i] as number;
			// (A thing that's stopped stays where it was, rather than dying away across the street.)
			if (Math.abs(v - (was[i] as number)) < 0.0005 || (i === 2 && now.level === 0)) continue;
			was[i] = v;
			param.setTargetAtTime(i === 2 ? Math.max(-1, Math.min(1, v)) : v, at, how.ease);
		}
	};
}

const noise = () => Math.random() * 2 - 1;

/** What writes a sound out, a sample at a time, at this rate (samples a second). */
type Written = (rate: number) => () => number;
/** A little one, over and done in so many samples. */
type Little = (rate: number) => { next: () => number; samples: number };

/** The share of the way to a new value a filter of one pole goes in a sample, for a corner at so many Hz. */
const pole = (hz: number, rate: number) => 1 - Math.exp((-2 * Math.PI * hz) / rate);

/** A loop, written out once for each ear, with what comes after its end run into its start: there's no seam to hear. */
function loop(ctx: BaseAudioContext, seconds: number, ears: number, how: Written): AudioBuffer {
	const n = Math.floor(ctx.sampleRate * seconds);
	const seam = Math.floor(ctx.sampleRate * 0.15);
	const buffer = ctx.createBuffer(ears, n, ctx.sampleRate);
	for (let ear = 0; ear < ears; ear++) {
		const data = buffer.getChannelData(ear);
		const next = how(ctx.sampleRate);
		for (let i = 0; i < n; i++) data[i] = next();
		for (let i = 0; i < seam; i++)
			data[i] = (data[i] as number) * Math.sqrt(i / seam) + next() * Math.sqrt(1 - i / seam);
	}
	return buffer;
}

/**
 * A loop of so many little sounds a second, each its own, wherever they fall (one begun at the end goes on at the
 * start).
 */
function scattered(ctx: BaseAudioContext, seconds: number, ears: number, each: number, how: Little): AudioBuffer {
	const n = Math.floor(ctx.sampleRate * seconds);
	const buffer = ctx.createBuffer(ears, n, ctx.sampleRate);
	const data = Array.from({ length: ears }, (_, ear) => buffer.getChannelData(ear));
	for (let k = 0; k < seconds * each; k++) {
		const from = Math.floor(Math.random() * n);
		// (As far to one side as it falls.)
		const side = Math.random();
		const { next, samples } = how(ctx.sampleRate);
		for (let i = 0; i < samples; i++) {
			const v = next();
			const at = (from + i) % n;
			for (let ear = 0; ear < ears; ear++) {
				const d = data[ear] as Float32Array;
				d[at] = (d[at] as number) + v * (ears === 1 ? 1 : ear === 0 ? 1 - side : side);
			}
		}
	}
	return buffer;
}

/** Brown noise (each sample a small step from the last): a rumble rather than a hiss. */
const rumble: Written = () => {
	let last = 0;
	return () => {
		last = (last + noise() * 0.02) / 1.02;
		return last * 3.5;
	};
};

/**
 * Rain coming down all over: a hiss, with neither the lowest nor the very highest of it. (As even as can be: a swell
 * in it would come round every few seconds, and be heard to.)
 */
const falling: Written = (rate) => {
	const top = pole(7500, rate);
	const foot = pole(1300, rate);
	let high = 0;
	let soft = 0;
	let low = 0;
	return () => {
		high += (noise() - high) * top;
		soft += (high - soft) * top;
		low += (soft - low) * foot;
		return (soft - low) * 0.5;
	};
};

/** One drop near by: a tick on stone, or the blip of one into standing water, its pitch rising as the bubble shuts. */
const drop: Little = (rate) => {
	const wet = Math.random() < 0.4;
	const turn = (2 * Math.PI * (wet ? 1300 + 2900 * Math.random() ** 2 : 2200 + 3800 * Math.random())) / rate;
	const loud = 0.05 + 0.3 * Math.random() ** 4;
	const last = (wet ? 0.004 + 0.007 * Math.random() : 0.0008 + 0.0014 * Math.random()) * rate;
	const fade = Math.exp(-1 / last);
	let level = loud;
	let turned = 0;
	let i = 0;
	const next = () => {
		turned += turn * (1 + (wet ? (0.12 * i++) / last : 0));
		level *= fade;
		return level * (wet ? Math.sin(turned) : 0.6 * Math.sin(turned) + 0.6 * noise());
	};
	return { next, samples: Math.ceil(last * 5) };
};

/** Fire: a low roar that flutters as the flames do. */
const roar: Written = (rate) => {
	const deep = pole(260, rate);
	const mid = pole(1400, rate);
	const flicker = pole(9, rate);
	let low = 0;
	let body = 0;
	let flame = 0;
	return () => {
		const w = noise();
		low += (w - low) * deep;
		body += (w - body) * mid;
		flame += (noise() - flame) * flicker;
		return (low * 2.2 + body * 0.35) * Math.max(0.15, 1 + 16 * flame);
	};
};

/** One crack of it: a snap, now and then a loud one. */
const crackle: Little = (rate) => {
	const turn = (2 * Math.PI * (900 + 3800 * Math.random())) / rate;
	const last = (0.0007 + 0.003 * Math.random()) * rate;
	const fade = Math.exp(-1 / last);
	let level = 0.08 + 0.75 * Math.random() ** 3;
	let turned = 0;
	const next = () => {
		turned += turn;
		level *= fade;
		return level * (0.5 * noise() + 0.6 * Math.sin(turned));
	};
	return { next, samples: Math.ceil(last * 5) };
};

/** A main spraying: the rush of it, shaking as the column does. */
const jet: Written = (rate) => {
	const top = pole(3600, rate);
	const foot = pole(520, rate);
	const shake = pole(6, rate);
	let high = 0;
	let soft = 0;
	let low = 0;
	let throb = 0;
	return () => {
		high += (noise() - high) * top;
		soft += (high - soft) * top;
		low += (soft - low) * foot;
		throb += (noise() - throb) * shake;
		return (soft - low) * 0.9 * Math.max(0.3, 1 + 9 * throb);
	};
};

/** One of the drops falling back round it. */
const splash: Little = (rate) => {
	const turn = (2 * Math.PI * (420 + 1500 * Math.random() ** 1.6)) / rate;
	const last = (0.004 + 0.008 * Math.random()) * rate;
	const fade = Math.exp(-1 / last);
	let level = 0.06 + 0.22 * Math.random() ** 3;
	let turned = 0;
	let i = 0;
	const next = () => {
		turned += turn * (1 + (0.1 * i++) / last);
		level *= fade;
		return level * Math.sin(turned);
	};
	return { next, samples: Math.ceil(last * 5) };
};

/**
 * Cloth in a wind of its own speed: a dozen flaps a second, each as hard as it comes, with a snap at the start of it.
 */
const flap: Written = (rate) => {
	const top = pole(1500, rate);
	const foot = pole(260, rate);
	const rise = pole(130, rate);
	let left = 0;
	let level = 0;
	let fade = 1;
	let held = 0;
	let high = 0;
	let soft = 0;
	let low = 0;
	return () => {
		if (--left <= 0) {
			left = Math.ceil((0.055 + 0.06 * Math.random()) * rate);
			level = 0.35 + 0.65 * Math.random();
			fade = Math.exp(-1 / ((0.016 + 0.018 * Math.random()) * rate));
		}
		level *= fade;
		held += (level - held) * rise;
		const w = noise();
		high += (w - high) * top;
		soft += (high - soft) * top;
		low += (soft - low) * foot;
		return ((soft - low) * 1.6 + (w - high) * 0.12 * level) * (0.12 + held);
	};
};

/** Metal dragged over stone: a harsh rasp that catches and lets go, and two notes of the metal's own groaning in it. */
const rasp: Written = (rate) => {
	const top = pole(3300, rate);
	const foot = pole(800, rate);
	const jolt = pole(38, rate);
	const drift = pole(5, rate);
	const turns = [2 * Math.PI * (430 / rate), 2 * Math.PI * (1170 / rate)] as const;
	let high = 0;
	let soft = 0;
	let low = 0;
	let catches = 0;
	let wander = 0;
	let a = 0;
	let b = 0;
	return () => {
		high += (noise() - high) * top;
		soft += (high - soft) * top;
		low += (soft - low) * foot;
		catches += (noise() - catches) * jolt;
		wander += (noise() - wander) * drift;
		const much = Math.max(0.12, 0.75 + 7 * catches);
		a += turns[0] * (1 + 1.6 * wander);
		b += turns[1] * (1 + 2.4 * wander);
		return ((soft - low) * 1.5 + 0.12 * Math.sin(a) + 0.09 * Math.sin(b)) * much;
	};
};

/** Live cable arcing: the mains' own buzz, a hundred pulses a second, cutting in and out as the arc does. */
const buzz: Written = (rate) => {
	const top = pole(3800, rate);
	const snap = pole(260, rate);
	let turned = 0;
	let left = 0;
	let on = 0;
	let held = 0;
	let soft = 0;
	return () => {
		if (--left <= 0) {
			left = Math.ceil((0.012 + 0.07 * Math.random() ** 2) * rate);
			on = Math.random() < 0.72 ? 0.45 + 0.55 * Math.random() : 0.04;
		}
		held += (on - held) * snap;
		turned = (turned + 100 / rate) % 1;
		const pulse = turned < 0.16 ? 1 - turned / 0.16 : 0;
		soft += (held * (pulse - 0.08) * (0.75 + 0.75 * noise()) - soft) * top;
		return soft * 1.7;
	};
};

/** How often a car's engine fires as it idles (times a second). */
const FIRES = 32;

/**
 * A car's engine, idling: each of its four cylinders firing in turn, none as hard as the next, into a pipe that rings
 * with it; and over that the clatter of its valves. (Going, it's the same turned over faster: see `revs`.)
 */
const idling: Written = (rate) => {
	const hard = [1, 0.74, 0.92, 0.66];
	// Each of the pipe's own notes (Hz), how long it rings (s), and how much of it there is.
	const rings = [
		[88, 0.03, 0.5],
		[214, 0.016, 0.42],
		[520, 0.008, 0.34],
		[1250, 0.0035, 0.2],
	].map(([hz, last, much]) => {
		const w = (2 * Math.PI * (hz as number)) / rate;
		const r = Math.exp(-1 / ((last as number) * rate));
		return { a: 2 * r * Math.cos(w), b: r * r, in: (much as number) * Math.sin(w), y: 0, z: 0 };
	});
	const top = pole(3400, rate);
	const foot = pole(1500, rate);
	const each = rate / FIRES;
	let i = 0;
	let n = 0;
	let kick = 0;
	let high = 0;
	let low = 0;
	return () => {
		if (i-- <= 0) {
			i += each;
			kick = (hard[n++ % 4] as number) * (0.93 + 0.14 * Math.random());
		}
		// (It's let go in a couple of milliseconds, not all at once: that would only click.)
		const push = kick * (1 + 0.5 * noise());
		kick *= 1 - pole(170, rate);
		let sum = 0;
		for (const ring of rings) {
			const v = ring.a * ring.y - ring.b * ring.z + ring.in * push;
			ring.z = ring.y;
			ring.y = v;
			sum += v;
		}
		high += (noise() - high) * top;
		low += (high - low) * foot;
		return sum * 0.5 + (high - low) * (0.05 + 0.5 * kick);
	};
};

/** How often one of a helicopter's blades comes round (times a second). */
const BLADES = 13;

/**
 * A helicopter's rotor: the slap of each blade as it comes round, none quite as hard as the next, down where it's felt and
 * up where a small speaker plays it; the air it beats down, swelling and sinking with it; and the drone of the little one
 * on its tail.
 */
const chop: Written = (rate) => {
	const hard = [1, 0.8, 0.94, 0.74];
	const top = pole(1500, rate);
	const foot = pole(260, rate);
	const mid = pole(620, rate);
	const each = rate / BLADES;
	const [rise, fall] = [pole(90, rate), Math.exp(-1 / (0.021 * rate))];
	let i = 0;
	let n = 0;
	let kick = 0;
	let slap = 0;
	let turned = 0;
	let tail = 0;
	let high = 0;
	let soft = 0;
	let low = 0;
	let wash = 0;
	return () => {
		if (i-- <= 0) {
			i += each;
			kick = (hard[n++ % 4] as number) * (0.95 + 0.1 * Math.random());
			turned = 0;
		}
		kick *= fall;
		slap += (kick - slap) * rise;
		// (Its note drops as it goes by.)
		turned += (2 * Math.PI * (92 + 150 * kick)) / rate;
		tail = (tail + 118 / rate) % 1;
		const w = noise();
		high += (w - high) * top;
		soft += (high - soft) * top;
		low += (soft - low) * foot;
		wash += (w - wash) * mid;
		const buzz =
			0.6 * Math.sin(2 * Math.PI * tail) + 0.3 * Math.sin(4 * Math.PI * tail) + 0.2 * Math.sin(6 * Math.PI * tail);
		return slap * (0.75 * Math.sin(turned) + 2.4 * (soft - low)) + wash * (0.25 + 0.8 * slap) + buzz * 0.05;
	};
};

/** Voices all at once: noise through three resonances that wander, chattering at the pace of speech. */
function murmur(ctx: BaseAudioContext, source: AudioNode): AudioNode {
	const chatter = ctx.createGain();
	chatter.gain.value = 0.8;
	// (The chatter: the level shaken a little, at two paces that never line up.)
	const sway = (hz: number, by: number, what: AudioParam) => {
		const lfo = ctx.createOscillator();
		lfo.frequency.value = hz;
		const much = ctx.createGain();
		much.gain.value = by;
		lfo.connect(much).connect(what);
		lfo.start();
	};
	sway(3.1, 0.12, chatter.gain);
	sway(4.7, 0.09, chatter.gain);
	for (const [hz, q, share, drift] of [
		[520, 2.5, 1, 0.21],
		[1150, 3, 0.7, 0.33],
		[2450, 4, 0.35, 0.47],
	] as const) {
		const bp = ctx.createBiquadFilter();
		bp.type = "bandpass";
		bp.frequency.value = hz;
		bp.Q.value = q;
		sway(drift, hz * 0.08, bp.frequency);
		const much = ctx.createGain();
		much.gain.value = share;
		source.connect(bp).connect(much).connect(chatter);
	}
	return chatter;
}
