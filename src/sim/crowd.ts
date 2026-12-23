import { Rng } from "./rng";
import type { Vec3 } from "./vec";
import { type Front, inFront } from "./wave";

type V = Vec3;

/**
 * The people in the street. They walk about their business until a fight
 * breaks out; then most of them stop to watch it, each from the distance
 * they're comfortable with, so a loose ring of onlookers forms round the
 * fighters and moves with them. Some have picked a side, and hold a banner
 * up for their fighter; some keep well away; some have somewhere to be.
 * Anyone runs if the fight comes right at them, and is knocked flying by a
 * blast or a body going past at speed (then picks themselves up and runs).
 * A fighter can pick one up and throw them (see Props: while carried or in
 * the air they're a prop like any other, and come back here when they
 * land).
 *
 * The fight kills whoever it hits. Anyone caught by a blast or a stomp, by
 * a strike, by a body or a thing going past fast, by a super hurl's flight,
 * or thrown, is flung off their feet and doesn't get up: they lie where
 * they land for the rest of the fight (mood `dead`), and the rest run from
 * the sight. Only someone bumped by a fighter at no more than a run, or
 * picked up and set down again, gets up and goes.
 *
 * A few more watch from windows, leaning out over the sill. If the wall
 * they're leaning out of is smashed, they fall with it into the street,
 * and that kills them too.
 *
 * Part of the simulation, so it replays: they have their own seeded
 * generator, and never touch the fight's.
 */

export type Mood =
	| "walk"
	| "watch"
	| "flee"
	| "fly"
	| "down"
	| "held"
	| "peep"
	| "dead"
	/** A shade's (see `Crowd.summon`): not there (yet, or any more), stood in the ranks, and running at whoever it's after. */
	| "away"
	| "rank"
	| "rush";

/** What someone makes of a fight: stops to watch it, keeps well away from it, or has somewhere to be. */
export type Nature = "curious" | "nervous" | "busy";

export interface Person {
	x: number;
	y: number;
	z: number;
	vx: number;
	vy: number;
	vz: number;
	/** The way they face (radians about up; 0 faces +z). */
	heading: number;
	mood: Mood;
	/** Seconds left in this mood (fleeing, or lying where they fell). */
	left: number;
	/** Where in their stride they are (radians). */
	stride: number;
	/** How far over they've tumbled (radians: 0 upright, a quarter turn flat on the ground). */
	tumble: number;
	/** Where they're walking to. */
	goalX: number;
	goalZ: number;
	/** Seconds they've been heading for it (they give up and pick another). */
	goalAge: number;
	/** Which way they go round things in their way (+1 or −1), and how long they keep doing it. */
	side: number;
	sidestep: number;
	/** How tall they are against the standard, and which clothes they wear (for drawing). */
	scale: number;
	look: number;
	nature: Nature;
	/** How far from a fight they like to stand to watch it (metres). */
	ring: number;
	/** Seconds until they take notice of a fight that's in sight. */
	notice: number;
	/** Seconds they'll watch before they've seen enough and move on for a while. */
	patience: number;
	/** Watching, and stood where they mean to stand (not on the move). */
	settled: boolean;
	/** Whose side they're on: fighter 0 or 1, or -1 for nobody's. */
	fan: number;
	/** Which of their fighter's slogans is on their banner. */
	slogan: number;
	/** How far up their banner is: 0 (down) to 1 (overhead). */
	banner: number;
	/** Seconds of cheering left (arms up, bouncing on their toes). */
	cheer: number;
	/** At a window: the building chunk they lean out over (-1: they're in the street). */
	perch: number;
	/** At a window: how far out they're leaning, 0 (inside, out of sight) to 1; and seconds left ducked back inside. */
	lean: number;
	duck: number;
	/** Hurt past getting up: when they land, they stay down. And whose doing that was (null: nobody's). */
	doomed: boolean;
	doomedBy: 0 | 1 | null;
	/** While `held`: in a fighter's hand, by the neck (false once they've been thrown, and are in the air). */
	gripped: boolean;
	/** Not a person but a fighter's shade, called up to fight for them: who it's after (-1: a person). */
	shade: number;
	/** A shade: seconds of the blow it's throwing left. */
	swing: number;
}

/** What became of a shade: it rose out of the dust, swung (the blow lands a moment on), was struck down, or went back to it. */
export interface ShadeNews {
	k: number;
	how: "rise" | "swing" | "hit" | "gone";
}

/** A shade's blow coming home, on whoever it's after (whether it hurts is the fight's to say: see `Rules.shades`). */
export interface ShadeBlow {
	k: number;
	foe: 0 | 1;
	x: number;
	z: number;
}

/**
 * Shades (see `Crowd.summon`). Distances in metres, speeds in m/s, times in
 * seconds.
 */
export const SHADE = {
	/** They rise in ranks behind whoever called them, so far back to begin with, so far apart, so many abreast. */
	behind: 1.6,
	apart: 1.15,
	abreast: 7,
	/** And so many a second. */
	rise: 22,
	/** Running at them (each a little faster or slower). */
	run: [6.2, 8] as const,
	/** This many of them close in at once; the rest wait, this far off, ready to take a turn. */
	most: 4,
	wait: 2.9,
	/**
	 * They keep to the line they were sent along, to either side of whoever it is: no further off it than this,
	 * but for getting round to the far side, which takes them this wide.
	 */
	lane: 0.75,
	round: 1.7,
	/** Near enough to throw a blow, how long that takes, and how long before the next. Nobody's any nearer than `least`. */
	reach: 1.25,
	least: 0.85,
	swing: 0.42,
	rest: 0.5,
	/** How far through its swing the blow comes home (a share of it: as `CrowdView` draws the arm coming round). */
	land: 0.65,
	/** Put down, it lies this long and then it's dust. */
	lies: 0.55,
	/** A fighter turns to one this near that's coming at them. */
	minds: 4.5,
} as const;

/** A window someone can watch from: its chunk, the middle of its outer face, and the way that face looks. */
export interface WindowSpot {
	chunk: number;
	x: number;
	y: number;
	z: number;
	nx: number;
	nz: number;
}

/** A building's footprint on the ground: centre and half-size. */
export interface Footprint {
	x: number;
	z: number;
	hx: number;
	hz: number;
}

/** Something to keep clear of: where it is, and how fast it's moving (m/s). */
export interface Threat {
	x: number;
	y: number;
	z: number;
	speed: number;
	/** Whose doing it is if this one runs somebody down: their own, or whoever sent them flying (left out: nobody's). */
	by?: 0 | 1 | null;
}

/** Moves a sphere's centre out of anything solid (cars, crates and the rest): returns whether it moved, and by how much. */
export type KeepOut = (p: V, radius: number, out: V, toward?: Readonly<V>) => boolean;

export const CROWD = {
	/** How many people are in the street. */
	count: 44,
	walkSpeed: 1.3,
	runSpeed: 4.6,
	/** A fighter this close sets the nervous running (metres), and for how long (seconds). */
	scareRange: 8,
	fleeFor: 3.5,
	/** Shares of the street: who stops to watch, and who has somewhere to be (the rest are nervous). */
	curious: 0.64,
	busy: 0.12,
	/** Of those who watch, the share who've picked a side and brought a banner. */
	fans: 0.72,
	/** How many slogans each fighter has to choose from (see content/slogans.ts). */
	slogans: 20,
	/** They notice a fight within this far (metres), a moment after it comes in sight (seconds: each their own). */
	noticeRange: 30,
	noticeAfter: [0.4, 7] as const,
	/** The fighters count as one fight to watch when they're within this far of each other; apart, people watch the nearer. */
	together: 13,
	/** They watch from this far off (metres: each their own), and never mind being this much out either way. */
	ring: [6.2, 11.5] as const,
	ringSlack: 1.6,
	/** A fighter this close sends even the curious (and the busy) running. */
	tooClose: 3.3,
	/** How long they watch before moving on (seconds), and how long before they drift back. Those with a banner stay. */
	patience: [25, 75] as const,
	away: [8, 22] as const,
	/** Watchers keep this far from each other (metres). */
	elbowRoom: 0.95,
	/** How many watch from windows. */
	peepers: 12,
	/** A body going faster than this (m/s) within this distance bowls them over. */
	bowlSpeed: 6,
	bowlRange: 1.1,
	/** Bowled over by a body going at least this fast (m/s: a sprint, a body flung or thrown), they don't get up. */
	killSpeed: 10,
	/** Those who see someone killed within this far (metres) run. */
	horror: 7,
	/** A piece of a building kills whoever it lands on while it's moving at least this fast (m/s), for this many ticks after it broke loose. */
	debrisSpeed: 3,
	debrisFor: 150,
	/** How long they lie where they fell (seconds). */
	downFor: 2.4,
	/** Their size for keeping them out of things (metres). */
	radius: 0.3,
	/** They start at least this far from where the fight does (metres). */
	clearOfFight: 7,
	gravity: 20,
} as const;

/** Nothing can be done to them: down for good, in the air, in someone's hands, at a window, or not there. */
function beyondHarm(p: Readonly<Person>): boolean {
	const m = p.mood;
	if (p.shade >= 0 && p.left < 0) return true;
	return m === "dead" || m === "fly" || m === "held" || m === "peep" || m === "away";
}

export class Crowd {
	readonly people: Person[] = [];
	private readonly rng: Rng;
	private readonly p: V = { x: 0, y: 0, z: 0 };
	private readonly push: V = { x: 0, y: 0, z: 0 };
	private readonly open: V = { x: 0, y: 0, z: 0 };

	/** How many of them are in the street (the rest, after them, start at windows). */
	readonly street: number;
	/** What there is to watch this tick: the fight, or each fighter on their own. */
	private readonly sights: Threat[] = [];
	/** Those who have just died (their places in `people`), until whoever reports it takes them (see `takeFallen`). */
	private readonly fallen: number[] = [];
	private readonly news: ShadeNews[] = [];
	private readonly blows: ShadeBlow[] = [];

	/**
	 * @param halfSize half the width of the block (it's square, walled in)
	 * @param buildings where the buildings stand (nobody is put, or sent, inside one)
	 * @param fight where the fight starts (they begin away from it)
	 * @param windows the windows people might watch from (some of them get somebody)
	 */
	constructor(
		private readonly halfSize: number,
		private readonly buildings: readonly Footprint[],
		count: number,
		seed: number,
		fight: readonly { x: number; z: number }[] = [],
		windows: readonly WindowSpot[] = [],
		shades = 0,
	) {
		this.rng = new Rng(seed);
		this.street = count;
		for (let i = 0; i < count; i++) {
			let at = this.somewhere();
			for (let tries = 0; tries < 20; tries++) {
				if (fight.every((f) => Math.hypot(f.x - at.x, f.z - at.z) >= CROWD.clearOfFight)) break;
				at = this.somewhere();
			}
			const goal = this.somewhere();
			this.people.push({
				x: at.x,
				y: 0,
				z: at.z,
				vx: 0,
				vy: 0,
				vz: 0,
				heading: this.rng.range(-Math.PI, Math.PI),
				mood: "walk",
				left: 0,
				stride: this.rng.range(0, 6),
				tumble: 0,
				goalX: goal.x,
				goalZ: goal.z,
				goalAge: 0,
				side: this.rng.chance(0.5) ? 1 : -1,
				sidestep: 0,
				scale: this.rng.range(0.88, 1.04),
				look: this.rng.int(0, 1000),
				...this.temper(),
			});
		}
		// At the windows: a different one each, as many as there are (up to the number wanted).
		const free = windows.slice();
		for (let n = 0; n < CROWD.peepers && free.length > 0; n++) {
			const w = free.splice(this.rng.int(0, free.length - 1), 1)[0] as WindowSpot;
			const scale = this.rng.range(0.88, 1.04);
			this.people.push({
				// Stood just inside the wall, hips below the sill: head, shoulders and elbows are all that show of them.
				x: w.x - w.nx * 0.36,
				y: w.y - 0.3 - 0.84 * scale,
				z: w.z - w.nz * 0.36,
				vx: 0,
				vy: 0,
				vz: 0,
				heading: Math.atan2(w.nx, w.nz),
				mood: "peep",
				left: 0,
				stride: this.rng.range(0, 6),
				tumble: 0,
				goalX: w.x + w.nx * 3,
				goalZ: w.z + w.nz * 3,
				goalAge: 0,
				side: this.rng.chance(0.5) ? 1 : -1,
				sidestep: 0,
				scale,
				look: this.rng.int(0, 1000),
				...this.temper(),
				perch: w.chunk,
				notice: this.rng.range(1, 12),
			});
		}
		// Shades: there, but not called up yet.
		for (let n = 0; n < shades; n++) {
			this.people.push({
				x: 0,
				y: 0,
				z: 0,
				vx: 0,
				vy: 0,
				vz: 0,
				heading: 0,
				mood: "away",
				left: 0,
				stride: this.rng.range(0, 6),
				tumble: 0,
				goalX: 0,
				goalZ: 0,
				goalAge: 0,
				side: this.rng.chance(0.5) ? 1 : -1,
				sidestep: 0,
				scale: this.rng.range(1, 1.08),
				look: this.rng.int(0, 1000),
				...this.temper(),
				fan: -1,
				shade: 0,
			});
		}
	}

	/**
	 * Call up the next `n` shades: in ranks behind someone at `from` who faces
	 * (dirX, dirZ), one after another, to run at fighter `foe` once they're let
	 * go (`charge`). They're no more than something to fight their way through:
	 * any blow, blast or body that would kill a person puts one down, and it
	 * turns back to dust.
	 */
	summon(n: number, from: Readonly<{ x: number; z: number }>, dirX: number, dirZ: number, foe: 0 | 1): void {
		const l = Math.hypot(dirX, dirZ) || 1;
		const fx = dirX / l;
		const fz = dirZ / l;
		let placed = 0;
		for (const p of this.people) {
			if (placed >= n) break;
			if (p.shade < 0 || p.mood !== "away") continue;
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
			p.heading = Math.atan2(fx, fz);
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
			placed++;
		}
	}

	/** Those in the ranks run. */
	charge(): void {
		for (const p of this.people) if (p.mood === "rank") p.mood = "rush";
	}

	/** How many shades are on their feet (or about to be). */
	get shadesUp(): number {
		let n = 0;
		for (const p of this.people) if (p.mood === "rank" || p.mood === "rush") n++;
		return n;
	}

	/** How many shades are up (or about to be) and after fighter `foe`. */
	shadesAfter(foe: 0 | 1): number {
		let n = 0;
		for (const p of this.people) if ((p.mood === "rank" || p.mood === "rush") && p.shade === foe) n++;
		return n;
	}

	/** The nearest shade running at fighter `foe` within `range` of a point. */
	nearestShade(foe: 0 | 1, at: Readonly<V>, range: number): Readonly<Person> | null {
		let best: Person | null = null;
		let nearest = range;
		for (const p of this.people) {
			if (p.mood !== "rush" || p.shade !== foe) continue;
			const d = Math.hypot(p.x - at.x, p.z - at.z);
			if (d < nearest) {
				nearest = d;
				best = p;
			}
		}
		return best;
	}

	/** The shades' blows that have come home since this was last asked, into `out`. */
	takeBlows(out: ShadeBlow[]): ShadeBlow[] {
		out.length = 0;
		out.push(...this.blows);
		this.blows.length = 0;
		return out;
	}

	/** What has become of the shades since this was last asked, into `out`. */
	takeNews(out: ShadeNews[]): ShadeNews[] {
		out.length = 0;
		out.push(...this.news);
		this.news.length = 0;
		return out;
	}

	/** One shade, a tick on. `crowding`: how many are up against whoever it's after already. */
	private haunt(p: Person, k: number, foe: Readonly<Threat> | undefined, crowding: number, dt: number): void {
		if (p.mood === "away") return;
		if (p.mood === "dead") {
			p.left -= dt;
			if (p.left > 0) return;
			p.mood = "away";
			this.news.push({ k, how: "gone" });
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
			this.news.push({ k, how: "rise" });
		}
		if (p.mood !== "rush" || !foe) return;
		if (p.sidestep > 0) {
			// (They don't all set off on the same foot.)
			p.sidestep -= dt;
			return;
		}
		const dx = foe.x - p.x;
		const dz = foe.z - p.z;
		const d = Math.hypot(dx, dz) || 1;
		const nx = dx / d;
		const nz = dz / d;
		if (d < CROWD.bowlRange && foe.speed > CROWD.killSpeed) {
			this.throwOff(p, -nx * 6, 4.5, -nz * 6, true, foe.by);
			return;
		}
		const was = p.swing;
		p.swing = Math.max(-SHADE.rest, p.swing - dt);
		// (The arm coming round: the blow is home.)
		const home = SHADE.swing * (1 - SHADE.land);
		if (was > home && p.swing <= home) this.blows.push({ k, foe: p.shade as 0 | 1, x: p.x, z: p.z });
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
			if (p.swing <= -SHADE.rest) {
				p.swing = SHADE.swing;
				this.news.push({ k, how: "swing" });
			}
		} else {
			const wide = across && Math.abs(along) < SHADE.round ? SHADE.round * (aside < 0 ? -1 : 1) : p.ring;
			const ga =
				(across && Math.abs(aside) < SHADE.round * 0.7 && Math.abs(along) < SHADE.round ? along : off * p.side) - along;
			const gb = wide - aside;
			const gl = Math.hypot(ga, gb);
			const speed = Math.min(p.patience, gl * 6);
			if (gl > 0.05) {
				vx = ((ga * ux - gb * uz) / gl) * speed;
				vz = ((ga * uz + gb * ux) / gl) * speed;
			}
		}
		for (const o of this.people) {
			if (o === p || o.mood !== "rush") continue;
			const ox = p.x - o.x;
			const oz = p.z - o.z;
			const od = Math.hypot(ox, oz);
			if (od >= 0.75 || od < 1e-4) continue;
			vx += (ox / od) * (0.75 - od) * 8;
			vz += (oz / od) * (0.75 - od) * 8;
		}
		p.vx = vx;
		p.vz = vz;
		p.x += vx * dt;
		p.z += vz * dt;
		const after = Math.hypot(foe.x - p.x, foe.z - p.z) || 1;
		if (after < SHADE.least && Math.abs(foe.y - p.y) < 1.6) {
			p.x = foe.x + ((p.x - foe.x) / after) * SHADE.least;
			p.z = foe.z + ((p.z - foe.z) / after) * SHADE.least;
		}
		const turn = Math.atan2(nx, nz) - p.heading;
		p.heading += Math.max(-12 * dt, Math.min(12 * dt, Math.atan2(Math.sin(turn), Math.cos(turn))));
		p.stride += Math.hypot(vx, vz) * dt * 2.4;
	}

	/** What a newcomer makes of fights, and whose side they're on if anyone's. */
	private temper(): Pick<
		Person,
		| "nature"
		| "ring"
		| "notice"
		| "patience"
		| "settled"
		| "fan"
		| "slogan"
		| "banner"
		| "cheer"
		| "perch"
		| "lean"
		| "duck"
		| "doomed"
		| "doomedBy"
		| "gripped"
		| "shade"
		| "swing"
	> {
		const r = this.rng.next();
		const nature: Nature = r < CROWD.curious ? "curious" : r < CROWD.curious + CROWD.busy ? "busy" : "nervous";
		const fan = nature === "curious" && this.rng.chance(CROWD.fans) ? this.rng.int(0, 1) : -1;
		return {
			nature,
			ring: this.rng.range(CROWD.ring[0], CROWD.ring[1]),
			notice: this.rng.range(CROWD.noticeAfter[0], CROWD.noticeAfter[1]),
			patience: this.rng.range(CROWD.patience[0], CROWD.patience[1]),
			settled: false,
			fan,
			slogan: this.rng.int(0, CROWD.slogans - 1),
			banner: 0,
			cheer: 0,
			perch: -1,
			lean: 0,
			duck: 0,
			doomed: false,
			doomedBy: null,
			gripped: false,
			shade: -1,
			swing: 0,
		};
	}

	/** How many have been killed. */
	get dead(): number {
		let n = 0;
		for (const p of this.people) if (p.mood === "dead") n++;
		return n;
	}

	/** Those killed since this was last asked (their places in `people`), into `out`. */
	takeFallen(out: number[]): number[] {
		out.length = 0;
		for (const k of this.fallen) out.push(k);
		this.fallen.length = 0;
		return out;
	}

	/**
	 * The wall someone was leaning out of has gone: they go with it, out
	 * into the street (and from then on are one of the people in it). `by`:
	 * whose doing it was that the wall went.
	 */
	fall(k: number, by: 0 | 1 | null = null): void {
		const p = this.people[k];
		if (p?.mood !== "peep") return;
		const out = { x: Math.sin(p.heading), z: Math.cos(p.heading) };
		p.perch = -1;
		p.lean = 0;
		// (Whatever broke the wall is coming through it: clear of the wall, and down. Nobody walks away from that.)
		p.x += out.x * 0.9;
		p.z += out.z * 0.9;
		this.throwOff(p, out.x * this.rng.range(2, 4.5), this.rng.range(1, 3), out.z * this.rng.range(2, 4.5), true, by);
	}

	/**
	 * Something hit whoever is within `radius` of a point (a strike, a thing
	 * thrown, a body flying past): they're knocked the way it was going
	 * (dirX, dirZ) at `speed`, and killed. Returns how many it hit. A fighter's
	 * own blow (`by`) passes their own shades by. `whose` doing it was, if it
	 * wasn't a blow of theirs: something they threw, or broke (null: nobody's).
	 */
	strike(
		point: Readonly<V>,
		radius: number,
		dirX: number,
		dirZ: number,
		speed: number,
		by?: 0 | 1,
		whose: 0 | 1 | null = by ?? null,
	): number {
		let hit = 0;
		for (const p of this.people) {
			if (beyondHarm(p)) continue;
			// (A fighter's own shades are never in the way of their blows.)
			if (by !== undefined && p.shade >= 0 && p.shade !== by) continue;
			// (Standing, they're 1.7 m of person; lying down, they're on the ground.)
			const height = p.mood === "down" ? 0.4 : 1.7 * p.scale;
			if (point.y < p.y - radius || point.y > p.y + height + radius) continue;
			const dx = p.x - point.x;
			const dz = p.z - point.z;
			const d = Math.hypot(dx, dz);
			if (d > radius + CROWD.radius * p.scale) continue;
			// Mostly the way it was going, and a little away from where it hit.
			const ax = d > 1e-3 ? dx / d : 0;
			const az = d > 1e-3 ? dz / d : 0;
			this.throwOff(p, (dirX + ax * 0.4) * speed, 2.5 + speed * 0.35, (dirZ + az * 0.4) * speed, true, whose);
			hit++;
		}
		return hit;
	}

	/**
	 * A shockwave's front going by (see `Front`): whoever it crosses is thrown
	 * the way it's going at `speed`, and killed (`by` whoever's it is). Returns
	 * how many.
	 */
	blow(w: Readonly<Front>, speed: number, by: 0 | 1 | null = null): number {
		let hit = 0;
		for (const p of this.people) {
			if (beyondHarm(p)) continue;
			const mid = p.mood === "down" ? 0.2 : 0.85 * p.scale;
			if (inFront(w, p.x, p.y + mid, p.z, CROWD.radius * p.scale) < 0) continue;
			const dx = p.x - w.x;
			const dz = p.z - w.z;
			const d = Math.hypot(dx, dz) || 1;
			this.throwOff(p, (dx / d) * speed, 3 + speed * 0.3, (dz / d) * speed, true, by);
			hit++;
		}
		return hit;
	}

	/**
	 * A blow landed for one of the fighters: those watching who are on that
	 * side cheer (and the odd one who's on nobody's).
	 */
	cheerFor(side: number): void {
		for (const p of this.people) {
			if (p.mood !== "watch" && !(p.mood === "peep" && p.lean > 0.5)) continue;
			if (p.fan === side || (p.fan < 0 && this.rng.chance(0.15))) p.cheer = Math.max(p.cheer, this.rng.range(0.7, 1.6));
		}
	}

	/** Can this one be picked up? (On their feet or lying down, in the street: not already in the air or in hand, nor dead.) */
	grabbable(k: number): boolean {
		const p = this.people[k];
		if (!p || p.y >= 0.5) return false;
		return p.mood === "walk" || p.mood === "watch" || p.mood === "flee" || p.mood === "down";
	}

	/** Picked up: they're in a fighter's hands from now on (their place is set by `carried`). */
	take(k: number): void {
		const p = this.people[k];
		if (p) p.mood = "held";
	}

	/**
	 * Where they are while in someone's hand or thrown: `at` is their
	 * middle, `yaw` the way they face. `gripped`: still in the hand (held up
	 * by the neck, facing whoever has them); otherwise they're in the air.
	 */
	carried(k: number, at: Readonly<V>, yaw: number, gripped = true): void {
		const p = this.people[k];
		if (p?.mood !== "held") return;
		p.heading = yaw;
		p.x = at.x;
		// (Their feet: their middle is `PROP_SPECS.person.half.y` up from them.)
		p.y = Math.max(0, at.y - 0.85);
		p.z = at.z;
		p.tumble = 0;
		p.gripped = gripped;
		p.stride += 0.5;
	}

	/**
	 * Let go of: they fall from where they are at that speed. Set down, they
	 * get up and run; thrown, by fighter `threw` (-1: set down), they don't get up.
	 */
	release(k: number, vel: Readonly<V>, threw = -1): void {
		const p = this.people[k];
		if (p?.mood !== "held") return;
		this.throwOff(p, vel.x, vel.y, vel.z, threw >= 0, threw === 0 || threw === 1 ? threw : null);
	}

	/** Is this spot inside a building (with a margin round it)? */
	private indoors(x: number, z: number, margin: number): boolean {
		return this.buildings.some((b) => Math.abs(x - b.x) < b.hx + margin && Math.abs(z - b.z) < b.hz + margin);
	}

	/** A spot in the street: inside the block, outside every building. */
	private somewhere(): { x: number; z: number } {
		const reach = this.halfSize - 1.2;
		for (let tries = 0; tries < 40; tries++) {
			const x = this.rng.range(-reach, reach);
			const z = this.rng.range(-reach, reach);
			if (!this.indoors(x, z, 0.9)) return { x, z };
		}
		return { x: 0, z: 0 };
	}

	/**
	 * Something happened at a point (a blast, a stomp, a wall coming down):
	 * anyone within `knock` metres is thrown off their feet by it, anyone
	 * within `radius` runs from it. `by`: whose doing it was (null: nobody's).
	 */
	scare(
		point: Readonly<{ x: number; y: number; z: number }>,
		radius: number,
		knock = 0,
		by: 0 | 1 | null = null,
	): void {
		for (const p of this.people) {
			const dx = p.x - point.x;
			const dz = p.z - point.z;
			const d = Math.hypot(dx, dz);
			if (p.mood === "dead" || p.mood === "away") continue;
			if (p.mood === "peep") {
				// At a window: back inside for a bit.
				if (d <= radius * 1.5) p.duck = Math.max(p.duck, this.rng.range(1.5, 4.5));
				continue;
			}
			if (d > radius || Math.abs(point.y - p.y) > 4) continue;
			const nx = d > 1e-3 ? dx / d : 1;
			const nz = d > 1e-3 ? dz / d : 0;
			if (d <= knock && p.mood !== "fly" && p.mood !== "held") {
				// Inside the blast: thrown off their feet, and killed.
				const power = 1 - 0.5 * (d / Math.max(knock, 1e-3));
				this.throwOff(p, nx * 7 * power, 4 + 4 * power, nz * 7 * power, true, by);
			} else if (p.mood === "watch" && d > radius * 0.6) {
				// Watching from a fair way off: that was a bit close. They give it more room.
				p.ring = Math.min(CROWD.ring[1] + 3, p.ring + 1.2);
				p.settled = false;
			} else if (p.mood === "walk" || p.mood === "watch" || p.mood === "flee") {
				p.mood = "flee";
				p.left = CROWD.fleeFor;
				p.heading = Math.atan2(nx, nz);
			}
		}
	}

	/**
	 * Someone breaking out of being hit (see BURST): anyone within `reach` metres is thrown off their feet, and gets up
	 * and runs. Not killed by it, but for the shades after whoever it is: they go to dust.
	 */
	throwBack(point: Readonly<{ x: number; y: number; z: number }>, reach: number, by: 0 | 1): void {
		for (const p of this.people) {
			if (p.mood === "dead" || p.mood === "away" || p.mood === "peep" || p.mood === "fly" || p.mood === "held")
				continue;
			// (Their own shades stand by them.)
			if (p.shade >= 0 && p.shade !== by) continue;
			const dx = p.x - point.x;
			const dz = p.z - point.z;
			const d = Math.hypot(dx, dz);
			if (d > reach || Math.abs(point.y - p.y) > 3) continue;
			const nx = d > 1e-3 ? dx / d : 1;
			const nz = d > 1e-3 ? dz / d : 0;
			this.throwOff(p, nx * 5, 3, nz * 5, p.shade >= 0, by);
		}
	}

	/** How near a fighter has to come to set someone running. */
	private nerve(p: Person): number {
		return p.nature === "nervous" ? CROWD.scareRange : CROWD.tooClose;
	}

	/** At a window: lean out to watch once they've noticed, turn their head after the fight, duck back in when it's loud. */
	private peep(p: Person, dt: number): void {
		if (p.duck > 0) {
			p.duck -= dt;
			p.lean = Math.max(0, p.lean - 3 * dt);
		} else if (p.notice > 0) p.notice -= dt;
		else p.lean = Math.min(1, p.lean + 1.1 * dt);
		if (p.cheer > 0) p.cheer -= dt;
		// The way the window faces, turned toward the fight as far as a neck and shoulders go.
		const out = Math.atan2(p.goalX - p.x, p.goalZ - p.z);
		const sight = this.sightFor(p, 60);
		let want = out;
		if (sight) {
			const to = Math.atan2(sight.x - p.x, sight.z - p.z);
			const off = Math.atan2(Math.sin(to - out), Math.cos(to - out));
			want = out + Math.max(-0.9, Math.min(0.9, off));
		}
		const turn = Math.atan2(Math.sin(want - p.heading), Math.cos(want - p.heading));
		p.heading += Math.max(-2 * dt, Math.min(2 * dt, turn));
		p.stride += dt * 2;
	}

	/** The nearest thing worth watching from where someone is, within `range`. */
	private sightFor(p: Person, range: number): Threat | null {
		let best: Threat | null = null;
		let nearest = range;
		for (const s of this.sights) {
			const d = Math.hypot(s.x - p.x, s.z - p.z);
			if (d < nearest) {
				nearest = d;
				best = s;
			}
		}
		return best;
	}

	/** Off their feet and through the air. `fatal`: they won't be getting up from where they land, by whoever's doing. */
	private throwOff(p: Person, vx: number, vy: number, vz: number, fatal: boolean, by: 0 | 1 | null = null): void {
		p.mood = "fly";
		p.vx = vx;
		p.vy = vy;
		p.vz = vz;
		p.y = Math.max(p.y, 0.05);
		p.settled = false;
		p.banner = 0;
		p.cheer = 0;
		// (Whoever did for them first: they're past being hurt by whatever hits them after that.)
		if (fatal && !p.doomed) p.doomedBy = by;
		if (fatal) p.doomed = true;
		if (p.shade >= 0) this.news.push({ k: this.people.indexOf(p), how: "hit" });
	}

	/**
	 * Move everyone on by `dt` seconds.
	 * @param threats the fighters: people run from them, and are bowled over by one going past fast
	 * @param keepOut keeps them out of walls, cars and the rest (nobody is ever inside anything)
	 * @param active how many of them there are just now (the first so many; fewer on a slow machine)
	 */
	step(dt: number, threats: readonly Threat[], keepOut?: KeepOut, active = this.people.length): void {
		if (dt <= 0) return;
		const reach = this.halfSize - 0.6;
		// What there is to watch: the two of them as one fight when they're together, each alone when they're apart.
		this.sights.length = 0;
		const [a, b] = threats;
		if (a && b && Math.hypot(a.x - b.x, a.z - b.z) <= CROWD.together) {
			this.sights.push({ x: (a.x + b.x) / 2, y: Math.min(a.y, b.y), z: (a.z + b.z) / 2, speed: 0 });
		} else for (const t of threats) this.sights.push(t);
		let crowding = 0;
		for (const p of this.people) {
			const foe = p.mood === "rush" ? threats[p.shade] : undefined;
			if (foe && Math.hypot(foe.x - p.x, foe.z - p.z) < SHADE.reach + 0.35) crowding++;
		}
		for (let k = 0; k < Math.min(active, this.people.length); k++) {
			const p = this.people[k] as Person;
			if (p.shade >= 0) {
				const coming = p.mood === "rush" && p.sidestep <= 0;
				this.haunt(p, k, threats[p.shade], crowding, dt);
				// (One more on its way in: the next waits its turn.)
				if (coming && crowding < SHADE.most) {
					const foe = threats[p.shade];
					if (foe && Math.hypot(foe.x - p.x, foe.z - p.z) < SHADE.wait + 0.5) crowding++;
				}
				continue;
			}
			if (p.mood === "peep") {
				this.peep(p, dt);
				continue;
			}
			// Who's nearest, and are they close enough to matter?
			let near: Threat | null = null;
			let nearD = Number.POSITIVE_INFINITY;
			for (const t of threats) {
				const d = Math.hypot(t.x - p.x, t.z - p.z);
				if (d < nearD && Math.abs(t.y - p.y) < 3) {
					near = t;
					nearD = d;
				}
			}
			// (In someone's hands: they go where they're carried. Dead: they lie where they fell.)
			if (p.mood === "held" || p.mood === "dead") continue;
			if (near && p.mood !== "fly" && p.mood !== "down") {
				if (nearD < CROWD.bowlRange && near.speed > CROWD.bowlSpeed) {
					// Run into: knocked down. By anything faster than a run (a sprint, a body flung), killed.
					const nx = (p.x - near.x) / (nearD || 1);
					const nz = (p.z - near.z) / (nearD || 1);
					this.throwOff(p, nx * 5, 4.5, nz * 5, near.speed >= CROWD.killSpeed, near.by);
				} else if (nearD < this.nerve(p) || (near.speed > CROWD.bowlSpeed && nearD < CROWD.tooClose + 1.5)) {
					p.mood = "flee";
					p.left = CROWD.fleeFor;
				}
			}

			if (p.mood === "fly") {
				p.vy -= CROWD.gravity * dt;
				p.x += p.vx * dt;
				p.y += p.vy * dt;
				p.z += p.vz * dt;
				p.tumble = Math.min(Math.PI / 2, p.tumble + 7 * dt);
				if (p.y <= 0 && p.vy < 0) {
					p.y = 0;
					p.vx = 0;
					p.vy = 0;
					p.vz = 0;
					p.tumble = Math.PI / 2;
					if (p.doomed) {
						// That's the end of them: there they lie, and whoever saw it runs.
						p.mood = "dead";
						this.fallen.push(k);
						this.scare(p, CROWD.horror);
					} else {
						p.mood = "down";
						p.left = CROWD.downFor;
					}
				}
			} else if (p.mood === "down") {
				p.left -= dt;
				p.tumble = Math.PI / 2;
				if (p.left <= 0) {
					p.mood = "flee";
					p.left = CROWD.fleeFor;
				}
			} else {
				// Getting back upright, if they've been down.
				p.tumble = Math.max(0, p.tumble - 4 * dt);
				let wantX: number;
				let wantZ: number;
				let speed: number;
				// (Watching, they face the fight whichever way they're stepping.)
				let face: number | null = null;
				const sight = this.sightFor(p, CROWD.noticeRange);
				if (p.mood === "walk" && p.nature === "curious" && sight) {
					// A fight in sight: after a moment they turn to watch it.
					p.notice -= dt;
					if (p.notice <= 0) {
						p.mood = "watch";
						p.settled = false;
					}
				} else if (p.mood === "watch" && (!sight || (p.fan < 0 && p.patience <= 0))) {
					// It's moved off, or they've seen enough: back to their own business for a while.
					p.mood = "walk";
					p.settled = false;
					p.notice = this.rng.range(CROWD.away[0], CROWD.away[1]);
					p.patience = this.rng.range(CROWD.patience[0], CROWD.patience[1]);
					this.newGoal(p);
				}
				if (p.mood === "watch" && sight) {
					p.patience -= dt;
					const dx = p.x - sight.x;
					const dz = p.z - sight.z;
					const d = Math.hypot(dx, dz) || 1;
					const off = d - p.ring;
					const toward = Math.atan2(-dx, -dz);
					if (p.settled ? Math.abs(off) > CROWD.ringSlack : Math.abs(off) < 0.4) p.settled = !p.settled;
					wantX = -dx / d;
					wantZ = -dz / d;
					speed = 0;
					face = toward;
					if (!p.settled && off > 0) {
						// Coming over to see: a walk, or a jog from a long way off.
						speed = off > 7 ? 2.7 : CROWD.walkSpeed * 1.2;
						face = null;
					} else if (!p.settled) {
						// It's come their way: back off, eyes on it (or turn and hurry, if it's much too near).
						wantX = dx / d;
						wantZ = dz / d;
						speed = off < -2.6 ? 3.2 : 1.6;
						if (off < -2.6) face = null;
					}
					// Elbow room: nobody stands in anyone's pocket.
					let px = 0;
					let pz = 0;
					for (const o of this.people) {
						if (o === p || o.mood !== "watch") continue;
						const ox = p.x - o.x;
						const oz = p.z - o.z;
						const od = Math.hypot(ox, oz);
						if (od >= CROWD.elbowRoom || od < 1e-4) continue;
						px += (ox / od) * (CROWD.elbowRoom - od);
						pz += (oz / od) * (CROWD.elbowRoom - od);
					}
					if (px !== 0 || pz !== 0) {
						// A shuffle sideways, as well as wherever else they were going.
						wantX = wantX * speed + px * 2.2;
						wantZ = wantZ * speed + pz * 2.2;
						speed = Math.min(2, Math.hypot(wantX, wantZ));
						wantX /= speed || 1;
						wantZ /= speed || 1;
					}
				} else if (p.mood === "flee") {
					p.left -= dt;
					if (near && nearD < CROWD.scareRange * 1.6) {
						wantX = (p.x - near.x) / (nearD || 1);
						wantZ = (p.z - near.z) / (nearD || 1);
					} else {
						wantX = Math.sin(p.heading);
						wantZ = Math.cos(p.heading);
					}
					speed = CROWD.runSpeed;
					if (p.left <= 0) {
						p.mood = "walk";
						// (The curious are soon back for another look.)
						p.notice = Math.min(p.notice, this.rng.range(0.5, 2.5));
						this.newGoal(p);
					}
				} else {
					const gx = p.goalX - p.x;
					const gz = p.goalZ - p.z;
					const gd = Math.hypot(gx, gz);
					p.goalAge += dt;
					if (gd < 0.8 || p.goalAge > 14) this.newGoal(p);
					wantX = gx / (gd || 1);
					wantZ = gz / (gd || 1);
					speed = CROWD.walkSpeed;
				}
				// Something in the way: go round it for a moment (always the same way, so they don't dither).
				if (p.sidestep > 0 && speed > 0) {
					p.sidestep -= dt;
					const sx = -wantZ * p.side;
					const sz = wantX * p.side;
					wantX = wantX * 0.25 + sx;
					wantZ = wantZ * 0.25 + sz;
					const l = Math.hypot(wantX, wantZ) || 1;
					wantX /= l;
					wantZ /= l;
				}
				// Turn toward where they're going (or what they're watching), and step.
				const want = face ?? Math.atan2(wantX, wantZ);
				let turn = want - p.heading;
				turn = Math.atan2(Math.sin(turn), Math.cos(turn));
				const most = (p.mood === "flee" ? 9 : 4) * dt;
				p.heading += Math.max(-most, Math.min(most, turn));
				// (Watching, they step the way they mean to go, facing the fight; otherwise the way they face.)
				p.vx = (face === null ? Math.sin(p.heading) : wantX) * speed;
				p.vz = (face === null ? Math.cos(p.heading) : wantZ) * speed;
				p.x += p.vx * dt;
				p.z += p.vz * dt;
				p.stride += speed * dt * 3.2;
			}
			// A banner goes up once its owner is stood watching, and comes down when they move.
			const up = p.mood === "watch" && p.settled && p.fan >= 0 ? 1 : 0;
			p.banner += Math.max(-2.5 * dt, Math.min(1.3 * dt, up - p.banner));
			if (p.cheer > 0) p.cheer -= dt;

			// Inside the block's walls...
			if (Math.abs(p.x) > reach || Math.abs(p.z) > reach) {
				p.x = Math.max(-reach, Math.min(reach, p.x));
				p.z = Math.max(-reach, Math.min(reach, p.z));
				if (p.mood === "flee") p.heading += Math.PI * 0.6 * p.side;
				else if (p.mood === "walk") this.newGoal(p);
				// (The wall's as far back as there is: that'll have to do.)
				else if (p.mood === "watch") p.settled = true;
			}
			// ...out of the buildings...
			this.outOfBuildings(p);
			// ...and out of everything else solid.
			if (keepOut) {
				const r = CROWD.radius * p.scale;
				this.p.x = p.x;
				this.p.y = p.y + (p.mood === "fly" || p.mood === "down" ? r : 0.9 * p.scale);
				this.p.z = p.z;
				this.open.x = p.x;
				this.open.y = this.p.y + 0.6;
				this.open.z = p.z;
				if (keepOut(this.p, r, this.push, this.open)) {
					p.x += this.push.x;
					p.z += this.push.z;
					if (p.mood === "fly" || p.mood === "down") p.y = Math.max(0, p.y + this.push.y);
					else if (p.sidestep <= 0 && Math.hypot(this.push.x, this.push.z) > 1e-4) p.sidestep = 0.9;
				}
			}
		}
	}

	/** Nobody walks through a wall: out through the nearest side of any building they're in. */
	private outOfBuildings(p: Person): void {
		const r = CROWD.radius * p.scale;
		for (const b of this.buildings) {
			const dx = b.hx + r - Math.abs(p.x - b.x);
			const dz = b.hz + r - Math.abs(p.z - b.z);
			if (dx <= 0 || dz <= 0) continue;
			if (dx < dz) p.x += Math.sign(p.x - b.x || 1) * dx;
			else p.z += Math.sign(p.z - b.z || 1) * dz;
			if ((p.mood === "walk" || p.mood === "watch" || p.mood === "flee") && p.sidestep <= 0) p.sidestep = 0.9;
		}
	}

	private newGoal(p: Person): void {
		const goal = this.somewhere();
		p.goalX = goal.x;
		p.goalZ = goal.z;
		p.goalAge = 0;
	}
}
