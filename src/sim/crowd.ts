import { CROWD } from "../content/crowd";
import { BRUTE } from "../content/shades";
import { Rng } from "./rng";
import { type Along, type Haunt, risen, Shades } from "./shades";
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
	/** A shade's (see `Shades`): not there (yet, or any more), stood in the ranks, and running at whoever it's after. */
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
	/** Saved from one of the fighters by the other, already (see `Sim.saved`). */
	saved: boolean;
	/** While `held`: in a fighter's hand, by the neck (false once they've been thrown, and are in the air). */
	gripped: boolean;
	/** Not a person but a fighter's shade, called up to fight for them: who it's after (-1: a person). */
	shade: number;
	/** A shade: seconds of the blow it's throwing left; and what kind it is, and what it's about (null: a person). */
	swing: number;
	haunt: Haunt | null;
}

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
	/** For the shades after them: how big they are (metres), and the ways they face and to their opponent (unit vectors). */
	radius?: number;
	tall?: number;
	facing?: Readonly<{ x: number; z: number }>;
	ahead?: Readonly<{ x: number; z: number }>;
}

/** Moves a sphere's centre out of anything solid (cars, crates and the rest): returns whether it moved, and by how much. */
export type KeepOut = (p: V, radius: number, out: V, toward?: Readonly<V>) => boolean;

/** Nothing can be done to them: down for good, in the air, in someone's hands, at a window, or not there. */
function beyondHarm(p: Readonly<Person>): boolean {
	const m = p.mood;
	if (p.haunt && p.left < 0) return true;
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
	/** Those of them who aren't people (see `Shades`). */
	readonly shades: Shades;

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
		this.shades = new Shades(this.people, this.rng, (p, vx, vy, vz, by) => this.throwOff(p, vx, vy, vz, true, by));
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
				haunt: risen("claw"),
			});
		}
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
		| "saved"
		| "gripped"
		| "shade"
		| "swing"
		| "haunt"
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
			saved: false,
			gripped: false,
			shade: -1,
			swing: 0,
			haunt: null,
		};
	}

	/** How many have been killed. */
	get dead(): number {
		let n = 0;
		for (const p of this.people) if (p.mood === "dead") n++;
		return n;
	}

	/** How many are done for by this one's doing (null: nobody's), and haven't come down yet. */
	falling(by: 0 | 1 | null): number {
		let n = 0;
		for (const p of this.people) if (p.mood === "fly" && p.doomed && p.doomedBy === by && !p.haunt) n++;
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
	 * `hard`: nothing stands up to it (see `Shades.bears`).
	 */
	strike(
		point: Readonly<V>,
		radius: number,
		dirX: number,
		dirZ: number,
		speed: number,
		by?: 0 | 1,
		whose: 0 | 1 | null = by ?? null,
		hard = by === undefined || speed >= BRUTE.felled,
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
			if (this.shades.bears(p, dirX, dirZ, hard)) continue;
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
		if (p.haunt) this.shades.struck(p);
	}

	/**
	 * Move everyone on by `dt` seconds.
	 * @param threats the fighters: people run from them, and are bowled over by one going past fast
	 * @param keepOut keeps them out of walls, cars and the rest (nobody is ever inside anything)
	 * @param active how many of them there are just now (the first so many; fewer on a slow machine)
	 * @param along how far it is from a point, that way, to anything solid (for the shades)
	 */
	step(dt: number, threats: readonly Threat[], keepOut?: KeepOut, active = this.people.length, along?: Along): void {
		if (dt <= 0) return;
		const reach = this.halfSize - 0.6;
		// What there is to watch: the two of them as one fight when they're together, each alone when they're apart.
		this.sights.length = 0;
		const [a, b] = threats;
		if (a && b && Math.hypot(a.x - b.x, a.z - b.z) <= CROWD.together) {
			this.sights.push({ x: (a.x + b.x) / 2, y: Math.min(a.y, b.y), z: (a.z + b.z) / 2, speed: 0 });
		} else for (const t of threats) this.sights.push(t);
		for (let k = 0; k < Math.min(active, this.people.length); k++) {
			const p = this.people[k] as Person;
			if (p.haunt) continue;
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
		this.shades.step(dt, threats, active, along);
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
