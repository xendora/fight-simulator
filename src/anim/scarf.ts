import { bodyScale } from "../content/fighters";
import type { Gear } from "../content/gear";
import { LASH } from "../content/power";
import type { FighterState } from "../sim/fighter";
import { type Cape, type CapeInputs, type CapePlace, capeInputs, type KeepOut, newCapeInputs } from "./cape";
import type { CapeSheet } from "./capeSheet";
import type { Clearance } from "./clearance";
import type { Flesh } from "./flesh";
import type { V } from "./ik";
import type { Joints } from "./skeleton";

/**
 * A scarf lashed out (see LASH): what there is of it past her hand. Her own
 * cape is the rest of it: its hem is in her fist meanwhile (`Cape.held`), and
 * this goes on from there. Purely visual and headless (no drawing here): the
 * line it runs along is worked out afresh each frame from what the
 * simulation has it doing. Whirled beside her while it's gathered, longer
 * the longer; out along the line it's thrown on, in ripples that run down it
 * and are gone as it's pulled straight; round the middle of whoever it finds,
 * and taut from there to her; and slack on its way back. A ribbon laid along
 * that, turning over as it goes and curled across, so that there's something
 * of it to be seen from anywhere. Every point of it is kept out of the two of
 * them, and out of the ground and anything solid, as a cape's are.
 */

/** Points along it, from her hand out, and across it; and how many of those along are for the end of it (whatever that's round). */
export const SCARF_ROWS = 44;
export const SCARF_COLS = 5;
const END = 20;
const BODY = SCARF_ROWS - 1 - END;
/**
 * How it lies (metres, an ordinary body): bunched in her hand, as wide as this within so far of it, and this wide at the
 * end; how far its edges curl up out of flat (a share of its width); how far off things it's kept, and how far off
 * whoever it's near, or round (less: it's cloth on cloth).
 */
const LIES = { hand: 0.05, wide: 0.2, over: 0.4, end: 0.12, curl: 0.24, skin: 0.012, on: 0.008 } as const;
/** It's turned right over once in this far along it (metres), and rolls over as it goes, this fast (radians a second). */
const TURNS = { every: 2.6, rolls: 5 } as const;
/**
 * Whirled beside her while it's gathered: how long it is, to begin with and with all there is behind it (metres, an
 * ordinary body), out of her hand within so many seconds; how fast it goes round (radians a second); how far its end
 * trails behind the rest (radians); and how far out to the side of her it stands (for each metre of it).
 */
const WHIRL = { long: [0.55, 1.05], grows: 0.12, fast: [11, 24], trails: 1.7, aside: 0.42 } as const;
/**
 * Its ripples: how high they stand (metres) on the way out, taut, and on the way back; how long each is (metres) and how
 * fast they run down it (radians a second); how it hangs on the way back (metres, at the middle of it); and how quickly
 * all of that changes (1/s).
 */
const RIPPLES = {
	out: 0.2,
	taut: 0.012,
	twang: 0.09,
	back: 0.17,
	long: 1.5,
	runs: 24,
	sag: 0.34,
	eases: 16,
} as const;
/**
 * Round somebody: how many times, wound on in so long and off again in so long (seconds), how far off them (metres), how
 * far up them each turn starts from the last, how much of it is left over past that, and how soon all of it has gone
 * past them (seconds).
 */
const WOUND = { times: 1.3, on: 0.1, off: 0.07, off_them: 0.03, up: 0.085, over: 0.3, past: 0.05 } as const;
/** The middle of somebody, as it goes round them: half its width, and its depth (metres, an ordinary body, by their build). And their trunk, at the shoulders and at the hips. */
const MIDDLE = { wide: 0.18, deep: 0.13 } as const;
const TRUNK = { wide: [0.2, 0.17], deep: [0.13, 0.125], seat: 0.1 } as const;
/** Nothing of anybody is further from the middle of them than this (metres, an ordinary body). */
const REACH = 1.25;
/** Within this far of her hand (metres along it), it's near enough to be in her; and her own hand, which it comes out of. */
const NEAR_HER = 1.4;
const RIGHT_FIST = 5;
/** From one of these to the next, what's drawn is somewhere between the two for so long (seconds). */
const EASES = { out: 0.035, back: 0.1, away: 0.05 } as const;
/** Once it's over, what's still out is in again within so long, and hangs from her shoulders again as long after (seconds); torn out of her hand, it flies up this far first (metres). */
const AWAY = { in: 0.22, taken: 0.09, hangs: 0.16, up: 0.7 } as const;

type Phase = "none" | "whirl" | "out" | "round" | "back" | "away";

/** Whoever it has round the middle, as they're drawn: their body as a cape would lie on it, how big they are and how broad. */
export interface Caught {
	on: Readonly<CapeInputs>;
	scale: number;
	bulk: number;
}

const v = (): V => ({ x: 0, y: 0, z: 0 });
const smooth = (t: number) => {
	const c = Math.max(0, Math.min(1, t));
	return c * c * (3 - 2 * c);
};
const unit = (p: V): V => {
	const l = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z) || 1;
	p.x /= l;
	p.y /= l;
	p.z /= l;
	return p;
};
const cross = (a: Readonly<V>, b: Readonly<V>, out: V): V => {
	const x = a.y * b.z - a.z * b.y;
	const y = a.z * b.x - a.x * b.z;
	out.z = a.x * b.y - a.y * b.x;
	out.x = x;
	out.y = y;
	return out;
};

/** Somebody's body, as a scarf goes round it: from their joints, and where they're drawn. */
export function newCaught(flesh?: Flesh, clears?: Gear["stands"]): Caught {
	return { on: newCapeInputs(flesh, clears), scale: 1, bulk: 1 };
}
export function caughtIn(j: Readonly<Joints>, at: Readonly<CapePlace>, bulk: number, out: Caught): Caught {
	capeInputs(j, at, bulk, out.on);
	out.scale = at.scale;
	out.bulk = bulk;
	return out;
}

const TO = v();
const ACROSS = v();
/**
 * A point out of somebody's body, whichever way is shortest: their trunk (an oval tube, bent at the belly), their arms
 * and legs, and their head, neck, shoulders and hands (`but` one of those).
 */
function offThem(p: V, { on, scale, bulk }: Readonly<Caught>, but = -1): void {
	const { belly } = on;
	if ((p.x - belly.x) ** 2 + (p.y - belly.y) ** 2 + (p.z - belly.z) ** 2 > (REACH * scale) ** 2) return;
	for (let part = 0; part < 2; part++) {
		const a = part ? on.belly : null;
		const ax = a ? a.x : (on.left.x + on.right.x) / 2;
		const ay = a ? a.y : (on.left.y + on.right.y) / 2;
		const az = a ? a.z : (on.left.z + on.right.z) / 2;
		const b = part ? on.hips : on.belly;
		TO.x = b.x - ax;
		TO.y = b.y - ay;
		TO.z = b.z - az;
		const long = Math.sqrt(TO.x * TO.x + TO.y * TO.y + TO.z * TO.z) || 1;
		unit(TO);
		const along = (p.x - ax) * TO.x + (p.y - ay) * TO.y + (p.z - az) * TO.z;
		if (along < 0 || along > long + part * TRUNK.seat * scale) continue;
		const back = part ? on.low : on.back;
		unit(cross(TO, back, ACROSS));
		const dx = p.x - ax - TO.x * along;
		const dy = p.y - ay - TO.y * along;
		const dz = p.z - az - TO.z * along;
		const u = Math.min(1, (part + along / long) / 2);
		const wide = (TRUNK.wide[0] + (TRUNK.wide[1] - TRUNK.wide[0]) * u) * bulk * scale + LIES.on;
		const deep = (TRUNK.deep[0] + (TRUNK.deep[1] - TRUNK.deep[0]) * u) * bulk * scale + LIES.on;
		const side = dx * ACROSS.x + dy * ACROSS.y + dz * ACROSS.z;
		const off = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - side * side));
		const how = Math.sqrt((side / wide) ** 2 + (off / deep) ** 2);
		if (how >= 1 || how < 1e-3) continue;
		p.x += dx * (1 / how - 1);
		p.y += dy * (1 / how - 1);
		p.z += dz * (1 / how - 1);
	}
	for (let n = 0; n < on.rods.length; n++) {
		const { a, b, r, to } = on.rods[n] as CapeInputs["rods"][number];
		const lx = b.x - a.x;
		const ly = b.y - a.y;
		const lz = b.z - a.z;
		const k = ((p.x - a.x) * lx + (p.y - a.y) * ly + (p.z - a.z) * lz) / (lx * lx + ly * ly + lz * lz || 1);
		const along = Math.max(0, Math.min(1, k));
		outOfBall(p, a.x + lx * along, a.y + ly * along, a.z + lz * along, r + (to - r) * along + LIES.on);
	}
	for (let n = 0; n < on.balls.length; n++) {
		const { x, y, z, r } = on.balls[n] as CapeInputs["balls"][number];
		if (n !== but) outOfBall(p, x, y, z, r + LIES.on);
	}
}
function outOfBall(p: V, x: number, y: number, z: number, r: number): void {
	const d2 = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2;
	if (d2 >= r * r || d2 < 1e-9) return;
	const k = r / Math.sqrt(d2) - 1;
	p.x += (p.x - x) * k;
	p.y += (p.y - y) * k;
	p.z += (p.z - z) * k;
}

export class Scarf {
	readonly rows = SCARF_ROWS;
	readonly cols = SCARF_COLS;
	/** Its points, row by row from her hand out, and which way it faces at each: x, y, z each (world). */
	readonly points = new Float32Array(SCARF_ROWS * SCARF_COLS * 3);
	readonly normals = new Float32Array(SCARF_ROWS * SCARF_COLS * 3);
	private phase: Phase = "none";
	/** How long it has been at that, and out of her hand at all (seconds). */
	private since = 0;
	private clock = 0;
	/** How much of her cape's hem is in her hand (0 to 1). */
	private taken = 0;
	private torn = false;
	private whirled = 0;
	private long = 0;
	/** How high its ripples stand just now, and how far it hangs. */
	private ripple = 0;
	private sag = 0;
	/** How far round them it is (radians), and whether it has been round anybody this time. */
	private wound = 0;
	/** The middle of it, from where it comes out of her hand: as it is, and as it was when it last went over to doing something else. */
	private readonly line = new Float32Array(SCARF_ROWS * 3);
	private readonly was = new Float32Array(SCARF_ROWS * 3);
	/** Which way it lies across, at each. */
	private readonly lies = new Float32Array(SCARF_ROWS * 3);
	private readonly at = v();
	private readonly tip = v();
	private readonly along = v();
	private readonly side = v();
	private readonly up = v();
	private readonly face = v();
	private readonly p = v();
	private readonly push = v();
	private readonly mid = v();

	/** Is there any of it to be seen? */
	get out(): boolean {
		return this.phase !== "none";
	}

	/** Put away, whatever it was doing. */
	reset(): void {
		this.phase = "none";
		this.taken = 0;
		this.long = 0;
		this.wound = 0;
	}

	/** Her cape's hem into her hand, or out of it: before the cape itself is moved on (`fist`: where that hand is, world). */
	takeHold(dt: number, f: Readonly<FighterState>, fist: Readonly<V>, cape: Cape): void {
		const a = f.action;
		this.torn = a.kind === "deflected" && (this.torn || this.phase === "out");
		const holds = a.kind === "lash" || (this.phase !== "none" && this.long > 0.25 && !this.torn && !f.koed);
		const over = holds ? AWAY.taken : this.torn ? 0.02 : AWAY.hangs;
		this.taken = Math.max(0, Math.min(1, this.taken + ((holds ? 1 : -1) * dt) / over));
		const { held } = cape;
		held.x = fist.x;
		held.y = fist.y;
		held.z = fist.z;
		held.much = smooth(this.taken);
	}

	private turnTo(phase: Phase): void {
		if (phase === this.phase) return;
		this.was.set(this.line);
		this.phase = phase;
		this.since = 0;
	}

	/**
	 * Laid for this frame, once her body (`her`) and her cape's sheet (`hem`) are as they'll be drawn, and so is whoever
	 * it may be round. `alpha`: how far between the last two ticks.
	 */
	update(
		dt: number,
		alpha: number,
		f: Readonly<FighterState>,
		hem: Readonly<CapeSheet>,
		her: Readonly<Caught>,
		caught: Readonly<Caught> | null,
		clearance: Clearance | null,
	): void {
		const a = f.action;
		const scale = bodyScale(f.def);
		const { lash } = a;
		this.since += dt;
		this.clock += dt;
		if (a.kind === "lash" && !f.koed) {
			if (!lash) {
				if (this.phase !== "whirl") {
					this.long = 0;
					this.whirled = Math.PI * 0.9;
				}
				this.turnTo("whirl");
			} else this.turnTo(lash.has ? "round" : lash.turned ? "back" : "out");
		} else if (this.phase !== "none") this.turnTo("away");
		if (this.phase === "none") return;
		// Where it comes out of her hand: the end of her cape, wherever that is.
		const { at, line, was } = this;
		const last = (hem.rows - 1) * hem.cols;
		const middle = (last + (hem.cols - 1) / 2) * 3;
		at.x = hem.points[middle] as number;
		at.y = hem.points[middle + 1] as number;
		at.z = hem.points[middle + 2] as number;

		const eased = (to: number, rate: number) => (from: number) => to + (from - to) * Math.exp(-rate * dt);
		switch (this.phase) {
			case "whirl":
				this.whirl(dt, f, a.power ?? Math.min(1, (a.charge ?? 0) / LASH.max), scale);
				break;
			case "away": {
				// Drawn in to her hand (or, torn out of it, flung up as it comes).
				const left = 1 - Math.min(1, this.since / AWAY.in);
				this.long *= left;
				const up = this.torn ? AWAY.up * scale * Math.sin(Math.PI * Math.min(1, 1.3 - left)) : 0;
				for (let i = 0; i < SCARF_ROWS; i++) {
					const u = i / (SCARF_ROWS - 1);
					line[i * 3] = (was[i * 3] as number) * left;
					line[i * 3 + 1] = (was[i * 3 + 1] as number) * left + up * u * u * left;
					line[i * 3 + 2] = (was[i * 3 + 2] as number) * left;
				}
				if (left <= 0) {
					this.phase = "none";
					return;
				}
				break;
			}
			default: {
				if (!lash) break;
				const far = lash.was + (lash.at - lash.was) * alpha;
				const round = this.phase === "round" && caught;
				const back = this.phase === "back";
				this.ripple = eased(
					round ? RIPPLES.taut : back ? RIPPLES.back : RIPPLES.out * (1 - 0.9 * (far / lash.reach) ** 2),
					RIPPLES.eases,
				)(this.phase === "round" && this.since === 0 ? RIPPLES.twang : this.ripple);
				this.sag = eased(back ? RIPPLES.sag : 0, RIPPLES.eases * 0.6)(this.sag);
				const turns = 2 * Math.PI * WOUND.times;
				this.wound = Math.max(0, Math.min(turns, this.wound + (turns * dt) / (round ? WOUND.on : -WOUND.off)));
				this.tip.x = lash.x + lash.dirX * far;
				this.tip.y = lash.y + lash.dirY * far;
				this.tip.z = lash.z + lash.dirZ * far;
				this.lay(scale, caught && (round || (back && this.wound > 0.3)) ? caught : null);
			}
		}
		// (From one thing to the next.)
		const over = this.phase === "out" ? EASES.out : this.phase === "back" ? EASES.back : EASES.away;
		if (this.phase !== "whirl" && this.phase !== "round" && this.since < over) {
			const k = smooth(this.since / over);
			for (let i = 0; i < line.length; i++)
				line[i] = (was[i] as number) + ((line[i] as number) - (was[i] as number)) * k;
		}
		const onThem = caught !== null && (this.phase === "round" || (this.phase === "back" && this.wound > 0.3));
		this.across(onThem);
		this.ribbon(hem, last, scale, onThem);
		this.keepOff(her, caught);
		if (clearance) this.keepOut(clearance);
		this.facing();
	}

	/** Whirled round beside her, up from behind and over forward, its end trailing the rest of it. */
	private whirl(dt: number, f: Readonly<FighterState>, level: number, scale: number): void {
		const { line } = this;
		const [short, whole] = WHIRL.long;
		const [slow, fast] = WHIRL.fast;
		const long = (short + (whole - short) * level) * scale * Math.min(1, this.since / WHIRL.grows);
		this.long = long;
		this.whirled -= (slow + (fast - slow) * level) * dt;
		const fx = Math.sin(f.facing);
		const fz = Math.cos(f.facing);
		let [x, y, z] = [0, 0, 0];
		const step = long / (SCARF_ROWS - 1);
		for (let i = 0; i < SCARF_ROWS; i++) {
			line[i * 3] = x;
			line[i * 3 + 1] = y;
			line[i * 3 + 2] = z;
			const turn = this.whirled + WHIRL.trails * (i / (SCARF_ROWS - 1)) ** 1.3;
			const flat = Math.cos(turn) * step;
			const aside = WHIRL.aside * step;
			x += fx * flat - fz * aside;
			y += Math.sin(turn) * step;
			z += fz * flat + fx * aside;
		}
	}

	/** Along the line it's on, to its end; or to whoever it's round, and round them. */
	private lay(scale: number, caught: Readonly<Caught> | null): void {
		const { at, tip, along, side, up, line } = this;
		const round = caught ? this.aroundThem(caught) : null;
		const to = round ? round.meets : tip;
		along.x = to.x - at.x;
		along.y = to.y - at.y;
		along.z = to.z - at.z;
		const long = Math.sqrt(along.x ** 2 + along.y ** 2 + along.z ** 2);
		this.long = long;
		unit(along);
		up.x = 0;
		up.y = 1;
		up.z = 0;
		unit(cross(along, up, side));
		cross(side, along, up);
		const end = round ? 0 : Math.min(1.2 * scale, 0.45 * long);
		const k = (2 * Math.PI) / (RIPPLES.long * scale);
		const t = this.clock * RIPPLES.runs;
		for (let i = 0; i < SCARF_ROWS; i++) {
			if (round && i > BODY) {
				this.windOn(round, ((i - BODY) / END) * round.long, i);
				continue;
			}
			const s = i <= BODY ? ((long - end) * i) / BODY : long - end + (end * (i - BODY)) / END;
			const left = long - s;
			const much =
				this.ripple *
				scale *
				Math.min(1, s / (0.7 * scale)) *
				(round ? Math.min(1, left / 0.5) : 1 - 0.6 * smooth(1 - left / 0.8));
			const high = much * Math.sin(k * s - t) - this.sag * scale * 4 * (s / (long || 1)) * (left / (long || 1));
			const wide = 0.55 * much * Math.cos(0.73 * k * s - 0.77 * t + 1);
			line[i * 3] = along.x * s + up.x * high + side.x * wide;
			line[i * 3 + 1] = along.y * s + up.y * high + side.y * wide;
			line[i * 3 + 2] = along.z * s + up.z * high + side.z * wide;
		}
	}

	/** What it's wound round: the middle of them, which way is up it and across it, and where it first comes to them. */
	private readonly round = {
		mid: v(),
		up: v(),
		left: v(),
		fwd: v(),
		wide: 0,
		deep: 0,
		/** The angle it meets them at, how far each radian takes it, and how long all of it past there is (metres). */
		from: 0,
		each: 0,
		long: 0,
		meets: v(),
	};

	private aroundThem(caught: Readonly<Caught>): Readonly<Scarf["round"]> {
		const { round: r, at } = this;
		const { on, scale, bulk } = caught;
		Object.assign(r.mid, on.belly);
		r.up.x = (on.left.x + on.right.x) / 2 - on.hips.x;
		r.up.y = (on.left.y + on.right.y) / 2 - on.hips.y;
		r.up.z = (on.left.z + on.right.z) / 2 - on.hips.z;
		unit(r.up);
		r.fwd.x = -on.waist.x;
		r.fwd.y = -on.waist.y;
		r.fwd.z = -on.waist.z;
		unit(cross(r.up, r.fwd, r.left));
		unit(cross(r.left, r.up, r.fwd));
		r.wide = MIDDLE.wide * bulk * scale + WOUND.off_them;
		r.deep = MIDDLE.deep * bulk * scale + WOUND.off_them;
		// From her hand, the line that just touches them on their left as she sees it (as if they were round: near enough).
		const x = at.x - r.mid.x;
		const y = at.y - r.mid.y;
		const z = at.z - r.mid.z;
		const l = (x * r.left.x + y * r.left.y + z * r.left.z) / r.wide;
		const d = (x * r.fwd.x + y * r.fwd.y + z * r.fwd.z) / r.deep;
		r.from = Math.atan2(d, l) + Math.acos(Math.min(1, 1 / Math.max(1, Math.hypot(l, d))));
		r.each = (r.wide + r.deep) / 2;
		r.long = 2 * Math.PI * WOUND.times * r.each + WOUND.over * scale;
		if (this.phase === "round") r.long *= Math.min(1, (this.since + 0.01) / WOUND.past);
		this.onThem(r, 0, r.meets);
		return r;
	}

	/** On them, this far round from where it first comes to them (radians). */
	private onThem(r: Readonly<Scarf["round"]>, turned: number, out: V): V {
		const angle = r.from + turned;
		const off = 1 + 0.05 * (turned / (2 * Math.PI));
		const l = Math.cos(angle) * r.wide * off;
		const d = Math.sin(angle) * r.deep * off;
		const high = (turned / (2 * Math.PI)) * WOUND.up - 0.03;
		out.x = r.mid.x + r.left.x * l + r.fwd.x * d + r.up.x * high;
		out.y = r.mid.y + r.left.y * l + r.fwd.y * d + r.up.y * high;
		out.z = r.mid.z + r.left.z * l + r.fwd.z * d + r.up.z * high;
		return out;
	}

	/** A point this far along it from where it comes to them: on them, as far as it has been wound; past that, still flying round. */
	private windOn(r: Readonly<Scarf["round"]>, s: number, i: number): void {
		const { line, at, p, push } = this;
		const turned = s / r.each;
		this.onThem(r, Math.min(turned, this.wound), p);
		if (turned > this.wound) {
			const over = (turned - this.wound) * r.each;
			this.onThem(r, this.wound + 0.05, push);
			push.x -= p.x;
			push.y -= p.y;
			push.z -= p.z;
			unit(push);
			p.x += push.x * over;
			p.y += push.y * over - 0.35 * over * over;
			p.z += push.z * over;
		}
		line[i * 3] = p.x - at.x;
		line[i * 3 + 1] = p.y - at.y;
		line[i * 3 + 2] = p.z - at.z;
	}

	/** Which way it lies across, all along it: turning over as it goes; round somebody, flat on them. */
	private across(onThem: boolean): void {
		const { line, lies, along, side, up, face, round } = this;
		let roll = this.clock * TURNS.rolls;
		const each = (2 * Math.PI) / TURNS.every;
		// (From its end back to her hand: what it does there is what the rest of it has to come round to.)
		for (let i = SCARF_ROWS - 1; i >= 0; i--) {
			const a = Math.max(0, i - 1) * 3;
			const b = Math.min(SCARF_ROWS - 1, i + 1) * 3;
			along.x = (line[b] as number) - (line[a] as number);
			along.y = (line[b + 1] as number) - (line[a + 1] as number);
			along.z = (line[b + 2] as number) - (line[a + 2] as number);
			const step = Math.sqrt(along.x ** 2 + along.y ** 2 + along.z ** 2) / (b - a > 3 ? 2 : 1);
			unit(along);
			// Two ways across it, level and up, and somewhere between them.
			up.x = 0;
			up.y = 1;
			up.z = 0;
			cross(along, up, side);
			if (side.x ** 2 + side.y ** 2 + side.z ** 2 < 1e-4) side.x = 1;
			unit(side);
			cross(side, along, up);
			if (onThem && i > BODY) {
				// Flat on them, its outside out.
				face.x = -round.up.x;
				face.y = -round.up.y;
				face.z = -round.up.z;
				const flat = face.x * along.x + face.y * along.y + face.z * along.z;
				face.x -= along.x * flat;
				face.y -= along.y * flat;
				face.z -= along.z * flat;
				unit(face);
				roll = Math.atan2(face.x * up.x + face.y * up.y + face.z * up.z, face.x * side.x + face.z * side.z);
			} else {
				face.x = side.x * Math.cos(roll) + up.x * Math.sin(roll);
				face.y = side.y * Math.cos(roll) + up.y * Math.sin(roll);
				face.z = side.z * Math.cos(roll) + up.z * Math.sin(roll);
				roll += step * each;
			}
			lies[i * 3] = face.x;
			lies[i * 3 + 1] = face.y;
			lies[i * 3 + 2] = face.z;
		}
	}

	/** The ribbon itself, laid along its middle: bunched where it comes out of her hand, curled across everywhere else. */
	private ribbon(hem: Readonly<CapeSheet>, last: number, scale: number, onThem: boolean): void {
		const { line, lies, points: to, at, along, face, side } = this;
		let far = 0;
		const whole = Math.max(0.2, this.long);
		for (let i = 0; i < SCARF_ROWS; i++) {
			const o = i * 3;
			const a = Math.max(0, i - 1) * 3;
			const b = Math.min(SCARF_ROWS - 1, i + 1) * 3;
			along.x = (line[b] as number) - (line[a] as number);
			along.y = (line[b + 1] as number) - (line[a + 1] as number);
			along.z = (line[b + 2] as number) - (line[a + 2] as number);
			unit(along);
			if (i > 0)
				far += Math.hypot(
					(line[o] as number) - (line[a] as number),
					(line[o + 1] as number) - (line[a + 1] as number),
					(line[o + 2] as number) - (line[a + 2] as number),
				);
			side.x = lies[o] as number;
			side.y = lies[o + 1] as number;
			side.z = lies[o + 2] as number;
			cross(along, side, face);
			const open = smooth(far / (LIES.over * scale));
			const narrow = smooth((i / (SCARF_ROWS - 1) - 0.8) / 0.2) * Math.min(1, whole);
			const wide = (LIES.hand + (LIES.wide - LIES.hand) * open - (LIES.wide - LIES.end) * narrow * open) * scale;
			for (let c = 0; c < SCARF_COLS; c++) {
				const n = (i * SCARF_COLS + c) * 3;
				const u = (2 * c) / (SCARF_COLS - 1) - 1;
				const out = u * wide * 0.5;
				const curl = (0.4 - u * u) * wide * (onThem && i > BODY ? 0.3 * LIES.curl : LIES.curl);
				let x = at.x + (line[o] as number) + side.x * out + face.x * curl;
				let y = at.y + (line[o + 1] as number) + side.y * out + face.y * curl;
				let z = at.z + (line[o + 2] as number) + side.z * out + face.z * curl;
				if (i < 3) {
					// (It's her cape's own hem, where it comes out of it.)
					const h = (last + Math.round((c * (hem.cols - 1)) / (SCARF_COLS - 1))) * 3;
					const hx = (hem.points[h] as number) + (line[o] as number);
					const hy = (hem.points[h + 1] as number) + (line[o + 1] as number);
					const hz = (hem.points[h + 2] as number) + (line[o + 2] as number);
					x = hx + ((x - hx) * i) / 3;
					y = hy + ((y - hy) * i) / 3;
					z = hz + ((z - hz) * i) / 3;
				}
				to[n] = x;
				to[n + 1] = y;
				to[n + 2] = z;
			}
		}
	}

	/** Out of her, as far as it's near her, and out of the other one, whether it's round them or not. */
	private keepOff(her: Readonly<Caught>, them: Readonly<Caught> | null): void {
		const { points: to, p } = this;
		const near = Math.ceil(Math.min(1, NEAR_HER / (this.long || 1)) * (SCARF_ROWS - 1));
		for (let i = 3; i < SCARF_ROWS; i++) {
			for (let c = 0; c < SCARF_COLS; c++) {
				const n = (i * SCARF_COLS + c) * 3;
				p.x = to[n] as number;
				p.y = to[n + 1] as number;
				p.z = to[n + 2] as number;
				if (i <= near) offThem(p, her, RIGHT_FIST);
				if (them) offThem(p, them);
				to[n] = p.x;
				to[n + 1] = p.y;
				to[n + 2] = p.z;
			}
		}
	}

	/** Out of the ground, walls and everything else solid, a stretch of it at a time. */
	private keepOut(clearance: Clearance): void {
		const { points: to, line, at, p, push, mid } = this;
		const parts = Math.max(1, Math.min(6, Math.ceil(this.long / 1.6)));
		const each = Math.ceil(SCARF_ROWS / parts);
		for (let from = 0; from < SCARF_ROWS; from += each) {
			const past = Math.min(SCARF_ROWS, from + each);
			const a = from * 3;
			const b = (past - 1) * 3;
			mid.x = at.x + ((line[a] as number) + (line[b] as number)) / 2;
			mid.y = at.y + ((line[a + 1] as number) + (line[b + 1] as number)) / 2;
			mid.z = at.z + ((line[a + 2] as number) + (line[b + 2] as number)) / 2;
			let reach = 0;
			for (let i = from; i < past; i++)
				reach = Math.max(
					reach,
					Math.hypot(
						at.x + (line[i * 3] as number) - mid.x,
						at.y + (line[i * 3 + 1] as number) - mid.y,
						at.z + (line[i * 3 + 2] as number) - mid.z,
					),
				);
			const near: KeepOut = clearance.around(mid, reach + LIES.wide);
			for (let i = from; i < past; i++) {
				for (let c = 0; c < SCARF_COLS; c++) {
					const n = (i * SCARF_COLS + c) * 3;
					p.x = to[n] as number;
					p.y = to[n + 1] as number;
					p.z = to[n + 2] as number;
					let inside = near(p, LIES.skin, push, at);
					if (!inside) continue;
					for (let k = 1; inside && k < 4; k++) {
						p.x += push.x;
						p.y += push.y;
						p.z += push.z;
						inside = near(p, LIES.skin / (k + 1), push, at);
					}
					// (No room for it anywhere near: where the one before it is, which there is.)
					const before = n - SCARF_COLS * 3;
					to[n] = !inside || before < 0 ? p.x : (to[before] as number);
					to[n + 1] = !inside || before < 0 ? p.y : (to[before + 1] as number);
					to[n + 2] = !inside || before < 0 ? p.z : (to[before + 2] as number);
				}
			}
		}
	}

	/** Which way each point of it faces, from those either side of it, along it and across. */
	private facing(): void {
		const { points: at, normals: to, along, side, face } = this;
		for (let i = 0; i < SCARF_ROWS; i++) {
			const before = Math.max(0, i - 1) * SCARF_COLS;
			const after = Math.min(SCARF_ROWS - 1, i + 1) * SCARF_COLS;
			for (let c = 0; c < SCARF_COLS; c++) {
				const n = (i * SCARF_COLS + c) * 3;
				const a = (before + c) * 3;
				const b = (after + c) * 3;
				const d = (i * SCARF_COLS + Math.max(0, c - 1)) * 3;
				const e = (i * SCARF_COLS + Math.min(SCARF_COLS - 1, c + 1)) * 3;
				along.x = (at[b] as number) - (at[a] as number);
				along.y = (at[b + 1] as number) - (at[a + 1] as number);
				along.z = (at[b + 2] as number) - (at[a + 2] as number);
				side.x = (at[e] as number) - (at[d] as number);
				side.y = (at[e + 1] as number) - (at[d + 1] as number);
				side.z = (at[e + 2] as number) - (at[d + 2] as number);
				unit(cross(along, side, face));
				to[n] = face.x;
				to[n + 1] = face.y;
				to[n + 2] = face.z;
			}
		}
	}
}
