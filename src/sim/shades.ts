import { CROWD } from "../content/crowd";
import { BOLTS, BRUTE, SHADE, type ShadeKind, SLINGER } from "../content/shades";
import * as maths from "../maths";
import type { Person, Threat } from "./crowd";
import type { Rng } from "./rng";
import type { Vec3 } from "./vec";

/** Shades called up by the fight itself, and what their blows do (see `Rules.shades`). Times in ticks. */
export interface ShadeRule {
	/** Whose they are: they go for the other one. */
	caller: 0 | 1;
	/** So many to a call, so many of those brutes and slingers (left out: none); the first call, and a call every so often after it, while fewer than half of that are up. */
	count: number;
	brutes?: number;
	slingers?: number;
	first: number;
	every: number;
	/** A blow of one: its damage (units of X), and how long it holds them up (not out of a strike of their own). */
	blow: number;
	stun: number;
}

/** What a shade is, and what it's about. Times in seconds. */
export interface Haunt {
	kind: ShadeKind;
	/** How long the blow it's throwing takes in all, warning and all (`Person.swing` is what's left of it). */
	wound: number;
	/** How long ago whatever it's about to do could first be seen. */
	since: number;
	/** Its head going down before a charge, or a ball of fire being worked up: how long till it goes (0: it isn't). */
	gather: number;
	/** Charging: how far it has still to go (metres; 0: it isn't), and whether it has got to them yet. */
	charge: number;
	spent: boolean;
	/** How long before it starts on anything again; and how long it's left on its heels. */
	rest: number;
	reel: number;
	/** Blows it has left in it. */
	tough: number;
}

/**
 * What a shade did: rose out of the dust; swung (a claw's blow, which lands a moment on); put its head down or began to
 * work up its fire (`gather`); charged; threw; was put back on its heels; was struck down; went back to dust.
 */
export type ShadeDeed = "rise" | "swing" | "gather" | "charge" | "throw" | "reel" | "hit" | "gone";

export interface ShadeNews {
	k: number;
	how: ShadeDeed;
	/** A blow on its way (`swing`, `gather`): how long till it gets there. */
	lands: number;
}

/** A claw's or a brute's blow getting to whoever it's after (whether it hurts is the fight's to say: see `Rules.shades`). */
export interface ShadeBlow {
	k: number;
	kind: ShadeKind;
	foe: 0 | 1;
	x: number;
	z: number;
	/** The way a charge is going (nothing, for a claw's: it's from wherever the shade is). */
	dirX: number;
	dirZ: number;
}

/**
 * One of their blows on its way to somebody: from where, whose it is (their place in the crowd), what kind of shade's,
 * how long till it gets there, and how long it has been to be seen (seconds).
 */
export interface Warned {
	k: number;
	x: number;
	z: number;
	kind: ShadeKind;
	lands: number;
	seen: number;
}

/** A slinger's fire, in the air. */
export interface Bolt extends Vec3 {
	vx: number;
	vy: number;
	vz: number;
	/** Whose place in the crowd it was thrown from, and which fighter it's for. */
	from: number;
	foe: 0 | 1;
	/** How long before it goes out. */
	left: number;
	/** Sent back by whoever it was for: it's the shades it's a danger to now. */
	back: boolean;
	/** It has gone over the head of whoever it was for. */
	over: boolean;
}

/** How far it is from a point (chest high) that way to the first solid thing, up to `max`. */
export type Along = (from: Readonly<Vec3>, dirX: number, dirZ: number, max: number) => number;
const CLEAR: Along = (_from, _x, _z, max) => max;

/** A shade that has just been called up. */
export const risen = (kind: ShadeKind): Haunt => ({
	kind,
	wound: SHADE.swing,
	since: 0,
	gather: 0,
	charge: 0,
	spent: false,
	rest: 0,
	reel: 0,
	tough: kind === "brute" ? BRUTE.tough : 1,
});

/** How much of a claw's swing is still to go as its blow comes home. */
const HOME = SHADE.swing * (1 - SHADE.land);

/** A blow of a shade's is on its way: a claw up, a head down, a ball of fire growing, or a charge. */
export function threatens(p: Readonly<Person>): boolean {
	const h = p.haunt;
	return p.mood === "rush" && h !== null && (p.swing > HOME || h.gather > 0 || h.charge > 0);
}

/** Can whoever it's after see it: before them as they stand, and not behind them as the camera has it? */
function inSight(p: Readonly<Person>, foe: Readonly<Threat>): boolean {
	const dx = p.x - foe.x;
	const dz = p.z - foe.z;
	const d = maths.hypot(dx, dz) || 1;
	const { facing, ahead } = foe;
	if (facing && dx * facing.x + dz * facing.z <= SHADE.front * d) return false;
	return !ahead || dx * ahead.x + dz * ahead.z > 0;
}

/**
 * A fighter's shades: some of the crowd (`Person.haunt`), called up to
 * fight for one of the two (`summon`) and let go at the other (`charge`).
 * They're no more than something to fight through: any blow, blast or body
 * that would kill a person puts one down, and it turns back to dust. (A
 * brute takes two, unless it's a heavy one.) What their blows do when they
 * get there is the fight's to say.
 */
export class Shades {
	/** Their fire that's in the air. */
	readonly bolts: Bolt[] = [];
	/** Their blows land, so they've to be fair: warned of, and no more than so many at once (see `SHADE.warn`). */
	fair = false;
	private readonly news: ShadeNews[] = [];
	private readonly blows: ShadeBlow[] = [];
	private readonly broken: Bolt[] = [];
	private along: Along = CLEAR;

	/** @param down puts one down for good, sent off at that speed, by whoever's doing */
	constructor(
		private readonly people: readonly Person[],
		private readonly rng: Rng,
		private readonly down: (p: Person, vx: number, vy: number, vz: number, by: 0 | 1 | null) => void,
	) {}

	/**
	 * Call up the next `n`: in ranks behind someone at `from` who faces (dirX, dirZ), one after another, to go for
	 * fighter `foe` once they're let go (`charge`). So many of them, at the back, brutes; and before those, slingers.
	 */
	summon(
		n: number,
		from: Readonly<{ x: number; z: number }>,
		dirX: number,
		dirZ: number,
		foe: 0 | 1,
		brutes = 0,
		slingers = 0,
	): void {
		const l = maths.hypot(dirX, dirZ) || 1;
		const fx = dirX / l;
		const fz = dirZ / l;
		let placed = 0;
		for (const p of this.people) {
			if (placed >= n) break;
			if (!p.haunt || p.mood !== "away") continue;
			const row = Math.floor(placed / SHADE.abreast);
			const across = (placed % SHADE.abreast) - (SHADE.abreast - 1) / 2 + (row % 2) * 0.5;
			const back = SHADE.behind + row * SHADE.apart + this.rng.range(-0.2, 0.2);
			const aside = across * SHADE.apart + this.rng.range(-0.2, 0.2);
			p.x = from.x - fx * back - fz * aside;
			p.z = from.z - fz * back + fx * aside;
			p.y = 0;
			p.vx = 0;
			p.vy = 0;
			p.vz = 0;
			p.tumble = 0;
			p.heading = maths.atan2(fx, fz);
			p.shade = foe;
			p.doomed = false;
			p.doomedBy = null;
			p.swing = 0;
			p.mood = "rank";
			// (Not all at once: a wave of them, front to back. Below nothing, it's not out of the ground yet.)
			p.left = -((placed + 1) / SHADE.rise);
			p.sidestep = this.rng.range(0, 0.4);
			p.patience = this.rng.range(SHADE.run[0], SHADE.run[1]);
			p.goalX = -fx;
			p.goalZ = -fz;
			p.ring = this.rng.range(-SHADE.lane, SHADE.lane);
			const kind = placed >= n - brutes ? "brute" : placed >= n - brutes - slingers ? "slinger" : "claw";
			if (kind === "brute") p.scale = this.rng.range(BRUTE.scale[0], BRUTE.scale[1]);
			else if (p.haunt.kind === "brute") p.scale = 1.04;
			p.haunt = risen(kind);
			placed++;
		}
	}

	/** Those in the ranks run. */
	charge(): void {
		for (const p of this.people) if (p.mood === "rank") p.mood = "rush";
	}

	/** How many are on their feet, or about to be (after fighter `foe`, or of a kind, if it's said which). */
	up(foe?: 0 | 1, kind?: ShadeKind): number {
		let n = 0;
		for (const p of this.people) {
			if (!p.haunt || (p.mood !== "rank" && p.mood !== "rush")) continue;
			if ((foe === undefined || p.shade === foe) && (kind === undefined || p.haunt.kind === kind)) n++;
		}
		return n;
	}

	/** The nearest one running at fighter `foe` within `range` of a point. */
	nearest(foe: 0 | 1, at: Readonly<Vec3>, range: number): Readonly<Person> | null {
		let best: Person | null = null;
		let nearest = range;
		for (const p of this.people) {
			if (p.mood !== "rush" || p.shade !== foe) continue;
			const d = maths.hypot(p.x - at.x, p.z - at.z);
			if (d < nearest) {
				nearest = d;
				best = p;
			}
		}
		return best;
	}

	/** Which of their blows gets to fighter `foe`, stood there, soonest (none: nothing's on its way within `soon` seconds). */
	coming(foe: 0 | 1, at: Readonly<Vec3>, soon: number): Warned | null {
		const best: Warned = { k: -1, x: 0, z: 0, kind: "claw", lands: Number.POSITIVE_INFINITY, seen: 0 };
		const say = (k: number, x: number, z: number, kind: ShadeKind, lands: number, seen: number) => {
			if (lands < best.lands) Object.assign(best, { k, x, z, kind, lands, seen });
		};
		for (const [k, p] of this.people.entries()) {
			const h = p.haunt;
			if (!h || p.mood !== "rush" || p.shade !== foe) continue;
			const d = maths.hypot(p.x - at.x, p.z - at.z);
			if (p.swing > HOME && d <= SHADE.reach + 0.6) say(k, p.x, p.z, "claw", p.swing - HOME, h.since);
			if (h.kind !== "brute" || (h.spent && h.charge > 0)) continue;
			if (h.charge > 0) {
				// (Once it's past, it's past.)
				const on = ((at.x - p.x) * p.goalX + (at.z - p.z) * p.goalZ) / (d || 1);
				if (on > 0.3) say(k, p.x, p.z, "brute", Math.max(0, d - BRUTE.reach) / BRUTE.run, h.since);
			} else if (h.gather > 0) say(k, p.x, p.z, "brute", h.gather + d / BRUTE.run, h.since);
		}
		for (const b of this.bolts) {
			if (b.back || b.foe !== foe) continue;
			const d = maths.hypot(b.x - at.x, b.z - at.z);
			if ((at.x - b.x) * b.vx + (at.z - b.z) * b.vz > 0)
				say(b.from, b.x, b.z, "slinger", d / SLINGER.speed, SLINGER.gather + SLINGER.lasts - b.left);
		}
		return best.lands <= soon ? best : null;
	}

	/** Their blows that have got there since this was last asked, into `out`. */
	takeBlows(out: ShadeBlow[]): ShadeBlow[] {
		return hand(this.blows, out);
	}

	/** What has become of them since this was last asked, into `out`. */
	takeNews(out: ShadeNews[]): ShadeNews[] {
		return hand(this.news, out);
	}

	/** Where any of their fire has gone out against something since this was last asked, into `out`. */
	takeBroken(out: Bolt[]): Bolt[] {
		return hand(this.broken, out);
	}

	/** One's been thrown off its feet. */
	struck(p: Person): void {
		this.tell(p, "hit");
		if (p.haunt) {
			p.haunt.gather = 0;
			p.haunt.charge = 0;
		}
	}

	/**
	 * A blow landing on one that can bear it: a brute's first (and nothing more, for a moment after), unless it's a
	 * `hard` one. It's put back on its heels, whatever it was about, the way the blow went. True if it bore it.
	 */
	bears(p: Person, dirX: number, dirZ: number, hard: boolean): boolean {
		const h = p.haunt;
		if (h?.kind !== "brute" || hard) return false;
		if (h.reel > BRUTE.reel - BRUTE.spared) return true;
		h.tough--;
		if (h.tough <= 0) return false;
		h.gather = 0;
		h.charge = 0;
		h.reel = BRUTE.reel;
		p.vx = dirX * 2.6;
		p.vz = dirZ * 2.6;
		this.tell(p, "reel");
		return true;
	}

	/**
	 * Turned aside by a guard timed right, on its way in: a claw's shade is put down; a brute goes on past them, that way,
	 * and is a good while getting its wind back.
	 */
	turned(k: number, dirX: number, dirZ: number, by: 0 | 1): void {
		const p = this.people[k];
		const h = p?.haunt;
		if (!p || !h) return;
		if (h.kind !== "brute") {
			this.down(p, -dirX * 5, 3.5, -dirZ * 5, by);
			return;
		}
		h.spent = true;
		h.charge = 0;
		h.reel = BRUTE.dazed;
		// (Off to whichever side of them it's more to.)
		const side = p.goalX * dirZ - p.goalZ * dirX >= 0 ? 1 : -1;
		p.vx = (p.goalX + p.goalZ * side) * 4;
		p.vz = (p.goalZ - p.goalX * side) * 4;
		this.tell(p, "reel");
	}

	/** Its charge has got to them (`stops`: and that's as far as it goes: they stopped it). */
	arrived(k: number, stops: boolean): void {
		const h = this.people[k]?.haunt;
		if (!h) return;
		h.spent = true;
		if (!stops) return;
		h.charge = 0;
		h.rest = BRUTE.rest;
	}

	/** A bolt sent back, by whoever it was for, at whoever threw it (if they're still there; or back the way it came). */
	returned(b: Bolt): void {
		const from = this.people[b.from];
		let x = -b.vx;
		let y = -b.vy;
		let z = -b.vz;
		const speed = SLINGER.speed * SLINGER.back;
		if (from?.haunt && from.mood === "rush") {
			// (Where it'll have got to by then.)
			const soon = maths.hypot(from.x - b.x, from.z - b.z) / speed;
			x = from.x + from.vx * soon - b.x;
			y = from.y + 1.1 * from.scale - b.y;
			z = from.z + from.vz * soon - b.z;
		}
		const l = maths.hypot(x, y, z) || 1;
		b.vx = (x / l) * speed;
		b.vy = (y / l) * speed;
		b.vz = (z / l) * speed;
		b.back = true;
		b.left = SLINGER.lasts;
	}

	/** A bolt's done; and goes out where it is, if it's to be seen to (it got to somebody, or something). */
	spend(b: Bolt, seen: boolean): void {
		const i = this.bolts.indexOf(b);
		if (i < 0) return;
		this.bolts.splice(i, 1);
		if (seen) this.broken.push(b);
	}

	/** Everyone a tick on (the first `active` of the crowd). `along`: how far it is to anything solid. */
	step(dt: number, threats: readonly Threat[], active: number, along: Along = CLEAR): void {
		this.along = along;
		let crowding = 0;
		for (const p of this.people) {
			const foe = p.mood === "rush" && p.haunt?.kind === "claw" ? threats[p.shade] : undefined;
			if (foe && maths.hypot(foe.x - p.x, foe.z - p.z) < SHADE.reach + 0.35) crowding++;
		}
		for (let k = 0; k < Math.min(active, this.people.length); k++) {
			const p = this.people[k] as Person;
			const h = p.haunt;
			if (!h) continue;
			const coming = p.mood === "rush" && p.sidestep <= 0 && h.kind === "claw";
			this.haunt(p, h, k, threats[p.shade], crowding, dt);
			// (One more on its way in: the next waits its turn.)
			if (coming && crowding < SHADE.most) {
				const foe = threats[p.shade];
				if (foe && maths.hypot(foe.x - p.x, foe.z - p.z) < SHADE.wait + 0.5) crowding++;
			}
		}
		for (let i = this.bolts.length - 1; i >= 0; i--) this.fly(this.bolts[i] as Bolt, dt);
	}

	private tell(p: Person, how: ShadeDeed, lands = 0): void {
		this.news.push({ k: this.people.indexOf(p), how, lands });
	}

	/** One shade, a tick on. `crowding`: how many are up against whoever it's after already. */
	private haunt(p: Person, h: Haunt, k: number, foe: Readonly<Threat> | undefined, crowding: number, dt: number): void {
		if (p.mood === "away") return;
		if (p.mood === "dead") {
			p.left -= dt;
			if (p.left > 0) return;
			p.mood = "away";
			this.tell(p, "gone");
			return;
		}
		if (p.mood === "fly") {
			p.vy -= CROWD.gravity * dt;
			p.x += p.vx * dt;
			p.y += p.vy * dt;
			p.z += p.vz * dt;
			p.tumble = Math.min(Math.PI / 2, p.tumble + 7 * dt);
			if (p.y > 0 || p.vy >= 0) return;
			p.y = 0;
			p.vx = 0;
			p.vy = 0;
			p.vz = 0;
			p.tumble = Math.PI / 2;
			p.mood = "dead";
			p.left = SHADE.lies;
			return;
		}
		if (p.left < 0) {
			p.left += dt;
			if (p.left < 0) return;
			p.left = 0;
			this.tell(p, "rise");
		}
		if (p.mood !== "rush" || !foe) return;
		h.since += dt;
		if (p.sidestep > 0 && h.reel <= 0) {
			// (They don't all set off on the same foot.)
			p.sidestep -= dt;
			return;
		}
		const dx = foe.x - p.x;
		const dz = foe.z - p.z;
		const d = maths.hypot(dx, dz) || 1;
		if (d < CROWD.bowlRange && foe.speed > CROWD.killSpeed) {
			this.down(p, (-dx / d) * 6, 4.5, (-dz / d) * 6, foe.by ?? null);
			return;
		}
		if (h.kind === "brute") this.lumber(p, h, k, foe, dx / d, dz / d, d, dt);
		else if (h.kind === "slinger") this.sling(p, h, k, foe, dx / d, dz / d, d, dt);
		else this.claw(p, h, k, foe, dx / d, dz / d, d, crowding, dt);
	}

	/** May another blow be started at whoever this one's after (see `SHADE.swings`)? */
	private turn(p: Readonly<Person>, unseen: boolean): boolean {
		if (!this.fair) return true;
		let swings = 0;
		let hidden = 0;
		for (const o of this.people) {
			if (o === p || o.shade !== p.shade || !threatens(o)) continue;
			swings++;
			if (o.haunt && o.haunt.wound > SHADE.swing && o.swing > 0) hidden++;
		}
		return swings < SHADE.swings && (!unseen || hidden < SHADE.unseen);
	}

	/** Runs at them, takes its turn, and rakes. */
	private claw(
		p: Person,
		h: Haunt,
		k: number,
		foe: Readonly<Threat>,
		nx: number,
		nz: number,
		d: number,
		crowding: number,
		dt: number,
	): void {
		const was = p.swing;
		p.swing = Math.max(-SHADE.rest, p.swing - dt);
		// (The arm coming round: the blow is home.)
		if (was > HOME && p.swing <= HOME)
			this.blows.push({ k, kind: "claw", foe: p.shade as 0 | 1, x: p.x, z: p.z, dirX: 0, dirZ: 0 });
		let vx = 0;
		let vz = 0;
		// Up against them already, or one of the few whose turn it is: in, and a blow. The rest wait, going round.
		const near = d < SHADE.reach + 0.35;
		// Where that is: along the line they came by, on the near side or the far, and how far off that line it is.
		const ux = p.goalX;
		const uz = p.goalZ;
		const along = (p.x - foe.x) * ux + (p.z - foe.z) * uz;
		const aside = (p.x - foe.x) * -uz + (p.z - foe.z) * ux;
		const across = along * p.side < 0.4;
		const off = near || crowding < SHADE.most ? SHADE.reach - 0.1 : SHADE.wait + Math.abs(p.ring) * 1.6;
		if (near && d <= SHADE.reach + 0.1) {
			const unseen = this.fair && !inSight(p, foe);
			if (p.swing <= -SHADE.rest && this.turn(p, unseen)) {
				h.wound = SHADE.swing + (unseen ? SHADE.warn : 0);
				h.since = 0;
				p.swing = h.wound;
				this.tell(p, "swing", p.swing - HOME);
			}
		} else {
			const wide = across && Math.abs(along) < SHADE.round ? SHADE.round * (aside < 0 ? -1 : 1) : p.ring;
			const ga =
				(across && Math.abs(aside) < SHADE.round * 0.7 && Math.abs(along) < SHADE.round ? along : off * p.side) - along;
			const gb = wide - aside;
			const gl = maths.hypot(ga, gb);
			const speed = Math.min(p.patience, gl * 6);
			if (gl > 0.05) {
				vx = ((ga * ux - gb * uz) / gl) * speed;
				vz = ((ga * uz + gb * ux) / gl) * speed;
			}
		}
		this.go(p, foe, vx, vz, dt);
		turnTo(p, nx, nz, 12, dt);
	}

	/** Off that way, kept apart from the others and from whoever it's after. */
	private go(p: Person, foe: Readonly<Threat>, ax: number, az: number, dt: number): void {
		let vx = ax;
		let vz = az;
		for (const o of this.people) {
			if (o === p || o.mood !== "rush") continue;
			const ox = p.x - o.x;
			const oz = p.z - o.z;
			const od = maths.hypot(ox, oz);
			if (od >= 0.75 || od < 1e-4) continue;
			vx += (ox / od) * (0.75 - od) * 8;
			vz += (oz / od) * (0.75 - od) * 8;
		}
		p.vx = vx;
		p.vz = vz;
		p.x += vx * dt;
		p.z += vz * dt;
		const after = maths.hypot(foe.x - p.x, foe.z - p.z) || 1;
		if (after < SHADE.least && Math.abs(foe.y - p.y) < 1.6) {
			p.x = foe.x + ((p.x - foe.x) / after) * SHADE.least;
			p.z = foe.z + ((p.z - foe.z) / after) * SHADE.least;
		}
		p.stride += maths.hypot(vx, vz) * dt * 2.4;
	}

	/** Stands off, puts its head down, and charges. */
	private lumber(
		p: Person,
		h: Haunt,
		k: number,
		foe: Readonly<Threat>,
		nx: number,
		nz: number,
		d: number,
		dt: number,
	): void {
		if (h.reel > 0) {
			// On its heels: sliding to a stop, and nothing more.
			h.reel -= dt;
			const slow = maths.exp(-5 * dt);
			p.vx *= slow;
			p.vz *= slow;
			p.x += p.vx * dt;
			p.z += p.vz * dt;
			return;
		}
		if (h.charge > 0) {
			const on = Math.min(h.charge, BRUTE.run * dt);
			if (this.clear(p, p.goalX, p.goalZ, on + 0.5) < on + 0.5) {
				// Into a wall, or a car: that's knocked the wind out of it.
				h.charge = 0;
				h.reel = BRUTE.dazed;
				p.vx = -p.goalX * 2;
				p.vz = -p.goalZ * 2;
				this.tell(p, "reel");
				return;
			}
			h.charge -= on;
			p.vx = p.goalX * BRUTE.run;
			p.vz = p.goalZ * BRUTE.run;
			p.x += p.vx * dt;
			p.z += p.vz * dt;
			p.stride += BRUTE.run * dt * 1.7;
			if (!h.spent && maths.hypot(foe.x - p.x, foe.z - p.z) < BRUTE.reach + (foe.radius ?? 0.4))
				this.blows.push({
					k,
					kind: "brute",
					foe: p.shade as 0 | 1,
					x: p.x,
					z: p.z,
					dirX: p.goalX,
					dirZ: p.goalZ,
				});
			if (h.charge <= 0) h.rest = BRUTE.rest;
			return;
		}
		if (h.gather > 0) {
			h.gather -= dt;
			p.vx = 0;
			p.vz = 0;
			if (h.gather > BRUTE.gather * (1 - BRUTE.aims)) turnTo(p, nx, nz, 5, dt);
			if (h.gather > 0) return;
			p.goalX = maths.sin(p.heading);
			p.goalZ = maths.cos(p.heading);
			h.gather = 0;
			h.charge = d + BRUTE.past;
			h.spent = false;
			this.tell(p, "charge");
			return;
		}
		h.rest -= dt;
		const [least, most] = BRUTE.from;
		const near = d < least;
		if (h.rest <= 0 && !near && d <= most && this.turn(p, false) && this.clear(p, nx, nz, d) >= d) {
			h.gather = BRUTE.gather;
			h.since = 0;
			this.tell(p, "gather", BRUTE.gather + d / BRUTE.run);
			return;
		}
		// To where it can charge from: off a little, or closer in, and going round while it can't see them.
		const to = near ? -1 : d > most - 1 ? 1 : 0;
		const round = to === 0 && h.rest <= 0 ? p.side : 0;
		const speed = h.rest > 0 && to === 0 ? 0 : BRUTE.walk;
		this.go(p, foe, (nx * to - nz * round) * speed, (nz * to + nx * round) * speed, dt);
		turnTo(p, nx, nz, 5, dt);
	}

	/** Keeps its distance, works up a ball of its own fire, and throws it at their head. */
	private sling(
		p: Person,
		h: Haunt,
		k: number,
		foe: Readonly<Threat>,
		nx: number,
		nz: number,
		d: number,
		dt: number,
	): void {
		turnTo(p, nx, nz, 7, dt);
		if (h.gather > 0) {
			h.gather -= dt;
			p.vx = 0;
			p.vz = 0;
			if (h.gather > 0) return;
			h.gather = 0;
			h.rest = SLINGER.rest;
			const from = { x: p.x + nx * 0.45, y: p.y + 1.32 * p.scale, z: p.z + nz * 0.45 };
			const to = { x: foe.x, y: foe.y + (foe.tall ?? 1.8) * SLINGER.at, z: foe.z };
			const l = maths.hypot(to.x - from.x, to.y - from.y, to.z - from.z) || 1;
			this.bolts.push({
				...from,
				vx: ((to.x - from.x) / l) * SLINGER.speed,
				vy: ((to.y - from.y) / l) * SLINGER.speed,
				vz: ((to.z - from.z) / l) * SLINGER.speed,
				from: k,
				foe: p.shade as 0 | 1,
				left: SLINGER.lasts,
				back: false,
				over: false,
			});
			this.tell(p, "throw");
			return;
		}
		h.rest -= dt;
		if (h.rest > SLINGER.rest - SLINGER.stands) {
			p.vx = 0;
			p.vz = 0;
			return;
		}
		const [least, most] = SLINGER.from;
		if (h.rest <= 0 && d >= least - 1 && d <= most + 0.5 && this.bolts.length < BOLTS && this.turn(p, false)) {
			if (this.clear(p, nx, nz, d) >= d) {
				h.gather = SLINGER.gather;
				h.since = 0;
				this.tell(p, "gather", SLINGER.gather + d / SLINGER.speed);
				return;
			}
		}
		// Off a little, or closer in; otherwise drifting round them.
		const to = d < least ? -1 : d > most ? 1 : 0;
		const round = to === 0 ? 0.35 * p.side : 0.3 * p.side;
		const vx = (nx * to - nz * round) * SLINGER.walk;
		const vz = (nz * to + nx * round) * SLINGER.walk;
		this.go(p, foe, vx, vz, dt);
	}

	/** How far it is from one of them, that way, to anything solid. */
	private clear(p: Readonly<Person>, dirX: number, dirZ: number, max: number): number {
		return this.along({ x: p.x, y: p.y, z: p.z }, dirX, dirZ, max);
	}

	/** Its fire a tick on: till it goes out, against something solid or (sent back) against one of them. */
	private fly(b: Bolt, dt: number): void {
		b.left -= dt;
		const speed = maths.hypot(b.vx, b.vz) || 1;
		const on = speed * dt;
		const low = { x: b.x, y: b.y - 1, z: b.z };
		const met = this.along(low, b.vx / speed, b.vz / speed, on + SLINGER.radius) < on + SLINGER.radius;
		b.x += b.vx * dt;
		b.y += b.vy * dt;
		b.z += b.vz * dt;
		if (met || b.left <= 0 || b.y < 0.05) {
			b.y = Math.max(0.05, b.y);
			this.spend(b, true);
			return;
		}
		if (!b.back) return;
		for (const p of this.people) {
			if (!p.haunt || (p.mood !== "rush" && p.mood !== "rank") || p.left < 0 || p.shade !== b.foe) continue;
			if (maths.hypot(p.x - b.x, p.z - b.z) > SLINGER.radius + CROWD.radius * p.scale) continue;
			if (b.y < p.y || b.y > p.y + 1.9 * p.scale) continue;
			this.down(p, (b.vx / speed) * 6, 4, (b.vz / speed) * 6, b.foe);
			this.spend(b, true);
			return;
		}
	}
}

/** Turned toward that way, no faster than `rate` (radians a second). */
function turnTo(p: Person, nx: number, nz: number, rate: number, dt: number): void {
	const turn = maths.atan2(nx, nz) - p.heading;
	p.heading += Math.max(-rate * dt, Math.min(rate * dt, maths.atan2(maths.sin(turn), maths.cos(turn))));
}

/** Everything in one list, handed over into another. */
export function hand<T>(from: T[], out: T[]): T[] {
	out.length = 0;
	out.push(...from);
	from.length = 0;
	return out;
}
