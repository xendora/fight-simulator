import type { Answer } from "../answer";
import { SIRENS, type Step } from "../content/answer";
import type { Around } from "./around";
import type { Locate } from "./synth";

/** One siren as it goes by: where it is (m, from the middle of the block), and how it's heard from there. */
export interface Passing {
	x: number;
	z: number;
	/** How loud, against as loud as one gets, and how much of it's dulled by the way there is to it (0..1 each). */
	level: number;
	dull: number;
	/** How fast it goes round: a little up as it comes nearer, and down as it goes; and right down as it's cut off. */
	turns: number;
	/** It's coming to the fight itself. */
	comes: boolean;
}

/** The speed of sound (m/s). */
const SOUND = 343;
/** How low it runs down to as it's cut off, against how it goes. */
const RUN_DOWN = 0.5;

/** A number (0..1) for one thing about one trip: always the same one. */
function pick(...by: number[]): number {
	let h = 0x9e3779b9;
	for (const n of by) {
		h = Math.imul(h ^ n, 0x85ebca6b);
		h ^= h >>> 13;
	}
	h = Math.imul(h, 0xc2b2ae35);
	return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

/**
 * Where a siren is (`which` of SIRENS.each) so long after the first was heard, or null with none of that sort about:
 * going by on one of the roads beyond the walls, or, once the police are there (`step`), coming to a corner of the block,
 * and cut off. It goes by the round's seed and the time, and nothing else.
 */
export function sirenAt(which: number, seconds: number, step: Step, seed: number): Passing | null {
	const how = SIRENS.each[which];
	if (!how || seconds < how.first) return null;
	const trip = Math.floor((seconds - how.first) / how.every);
	const t = seconds - how.first - trip * how.every;
	if (t >= how.long) return null;
	const by = (what: number) => pick(seed, which, trip, what);
	const here = step >= 2;
	// (The first there is, with the police there already, is the last of theirs.)
	const comes = here && ((which === 0 && trip === 0) || by(0) < SIRENS.comes);
	const { speed, runsDown, fades } = SIRENS;
	const stops = how.long - runsDown;
	const way = by(1) < 0.5 ? -1 : 1;
	const side = by(2) < 0.5 ? -1 : 1;
	const roads = here ? SIRENS.roads.near : SIRENS.roads.far;
	const out = comes ? SIRENS.corner : (roads[by(3) < 0.5 ? 0 : 1] as number);
	// How far along that road it is from the middle of it: on to the corner, and there it stays; or right by.
	const left = Math.max(0, stops - t);
	const along = comes ? way * (SIRENS.corner + speed * left) : way * speed * (how.long / 2 - t);
	const going = comes && left === 0 ? 0 : speed;
	const dist = Math.hypot(along, out);
	const nearer = (going * way * along) / dist;
	const goes = comes ? 1 - Math.max(0, t - stops) / runsDown : Math.min(1, (how.long - t) / fades);
	const [near, far] = SIRENS.dulls;
	const [x, z] = by(4) < 0.5 ? [along, side * out] : [side * out, along];
	return {
		x,
		z,
		level: Math.min(1, t / fades) * goes * Math.min(1, (SIRENS.loudest / dist) ** SIRENS.falls),
		dull: Math.min(1, Math.max(0, (dist - near) / (far - near))),
		turns: comes ? RUN_DOWN + (SOUND / (SOUND - nearer) - RUN_DOWN) * goes : SOUND / (SOUND - nearer),
		comes,
	};
}

/** Each of the sirens there are now, as it's heard (`under`: how much of a roof there is over whoever's listening). */
export function sirens(answer: Readonly<Answer>, locate: Locate, under: number, now: Around): void {
	for (const [which, { loop }] of SIRENS.each.entries()) {
		const it = now[loop];
		const s = answer.sirens === null ? null : sirenAt(which, answer.sirens, answer.step, answer.seed);
		it.level = s?.level ?? 0;
		if (!s) continue;
		it.dull = Math.max(s.dull, under);
		it.turns = s.turns;
		it.pan = locate({ x: s.x, y: 2, z: s.z }, true).pan;
	}
}

/**
 * A siren written out, once round: `pitch` is how high it is (Hz) and `much` how much of it there is, each by how far
 * round it's got (0..1); `parts`, how much there is of each of its overtones. So many whole turns of it, so there's no
 * seam; and with it the city's echo of it, off one street after another, which takes the edge off all of it.
 */
function sung(
	ctx: BaseAudioContext,
	seconds: number,
	parts: readonly number[],
	pitch: (t: number) => number,
	much: (t: number) => number = () => 1,
): AudioBuffer {
	const rate = ctx.sampleRate;
	const n = Math.floor(rate * seconds);
	const buffer = ctx.createBuffer(1, n, rate);
	const data = buffer.getChannelData(0);
	let turns = 0;
	for (let i = 0; i < n; i++) turns += pitch(i / n) / rate;
	const whole = Math.max(1, Math.round(turns)) / turns;
	const dry = new Float32Array(n);
	let at = 0;
	for (let i = 0; i < n; i++) {
		let sum = 0;
		for (const [k, part] of parts.entries()) sum += part * Math.sin(2 * Math.PI * (k + 1) * at);
		dry[i] = sum * much(i / n);
		at += (whole * pitch(i / n)) / rate;
	}
	const echoes = ECHOES.map(([after, share]) => [Math.round(after * rate) % n, share] as const);
	for (let i = 0; i < n; i++) {
		let sum = 0;
		for (const [after, share] of echoes) sum += share * (dry[(i - after + n) % n] as number);
		data[i] = sum;
	}
	return buffer;
}

/** How long after it each echo of it comes (s), and how much of it there is. */
const ECHOES = [
	[0, 0.6],
	[0.083, 0.42],
	[0.197, 0.33],
	[0.341, 0.22],
	[0.523, 0.14],
] as const;

/** Up and down again, smoothly: 0 to 1 by `top` of the way round, and back to 0. */
const upAndDown = (t: number, top: number) =>
	0.5 - 0.5 * Math.cos(Math.PI * (t < top ? t / top : 1 + (t - top) / (1 - top)));

/** The three of them, once round each. */
export const SUNG: Readonly<Record<(typeof SIRENS.each)[number]["loop"], (ctx: BaseAudioContext) => AudioBuffer>> = {
	// A patrol car's: up in under two seconds, and slower down.
	wail: (ctx) => sung(ctx, 4.7, [1, 0.32, 0.16, 0.07], (t) => 560 * (1040 / 560) ** upAndDown(t, 0.4)),
	// An ambulance's: a high note and a low one, turn about, one run into the next.
	hilo: (ctx) =>
		sung(ctx, 1.3, [1, 0.2, 0.22, 0.06], (t) => {
			const high = Math.min(1, Math.max(0, 0.5 + 9 * Math.sin(2 * Math.PI * t)));
			return 435 + (580 - 435) * high;
		}),
	// A fire engine's: wound up, held there, and let run down, with less of it the lower it is.
	growl: (ctx) => {
		const high = (t: number) => (t < 0.34 ? 1 - (1 - t / 0.34) ** 2.4 : t < 0.46 ? 1 : ((1 - t) / 0.54) ** 1.6);
		return sung(
			ctx,
			9.4,
			[1, 0.55, 0.3, 0.2, 0.1],
			(t) => 235 + (610 - 235) * high(t),
			(t) => 0.25 + 0.75 * high(t),
		);
	},
};
