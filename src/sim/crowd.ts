import {
	type Act,
	CAUSES,
	type Cause,
	CROWD,
	FEAR,
	FRIGHT,
	GATHERED,
	HARM,
	harmOf,
	type Job,
	MEDIC,
	OFFICER,
	PLACES,
	PRESS,
	type Reaction,
} from "../content/crowd";
import { BRUTE } from "../content/shades";
import * as maths from "../maths";
import { Rng } from "./rng";
import { type Along, type Haunt, hand, risen, Shades } from "./shades";
import type { Vec3 } from "./vec";
import { type Front, inFront } from "./wave";

type V = Vec3;

/**
 * The people in the street. A round has its crowd from the start: a good
 * many are there already, watching, most of them where the camera looks (see
 * GATHERED). The rest walk about their business until they notice; then most
 * of them stop to watch, each from the distance they're comfortable with, so
 * a loose ring of onlookers stands round the fighters and moves with them.
 * Some have picked a side, and hold a banner up for their fighter; some keep
 * well away; some have somewhere to be.
 * Anyone runs if the fight comes right at them, and is knocked flying by a
 * blast or a body going past at speed (then picks themselves up and runs).
 * What else frightens them each of them answers in its own way (`why`, and
 * what they do about it, `act`: see FRIGHT): they crouch from a blast, duck
 * from masonry, cover their ears, back away from a fire. Somebody killed
 * hushes everyone near for a while, and later one or two go to them.
 * A fighter can pick one up and throw them (see Props: while carried or in
 * the air they're a prop like any other, and come back here when they
 * land).
 *
 * The fight hurts whoever it hits: anyone caught by a blast or a stomp, by
 * a strike, by a body or a thing going past fast, by a super hurl's flight,
 * or thrown, is flung off their feet, and the rest run from the sight. What
 * becomes of them goes by how hard it was (see HARM). The hardest blows
 * kill: they lie where they land for the rest of the fight (mood `dead`).
 * The rest only hurt: after a few seconds they get up, slowly, and limp off
 * out of it (mood `hobble`), and that's the last the fight sees of them,
 * unless it catches them again, which kills them. Someone bumped by a
 * fighter at no more than a run, or picked up and set down again, just gets
 * up and goes.
 *
 * A few more watch from windows, leaning out over the sill. If the wall
 * they're leaning out of is smashed, they fall with it into the street,
 * and only from low down does anyone live through that.
 *
 * Once the city has answered (`Answered`), a few of them are there for their
 * work (`job`), and one may be there hurt, with a medic seeing to them. That
 * only gives some of those who are there already something to do: they're in
 * the same danger as the rest, and with nobody at work it's the same crowd it
 * always was.
 *
 * Part of the simulation, so it replays: they have their own seeded
 * generator, and never touch the fight's. (What becomes of the hurt has one
 * to itself, so nobody else goes another way for it.)
 */

export type Mood =
	| "walk"
	| "watch"
	| "flee"
	| "fly"
	| "down"
	/** Hurt, and up again: getting to their feet, and then limping away from the fight for good. */
	| "hobble"
	/** Frightened, and doing something about it other than running (`why`, `act`: see FRIGHT). */
	| "fright"
	/** Going over to somebody who's been killed, and down on a knee by them. */
	| "mourn"
	| "held"
	| "peep"
	| "dead"
	/** In a car of theirs (see `Getaway`), which has the say of where they are. */
	| "drive"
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
	/** Seconds left in this mood (fleeing, frightened, on a knee, or lying where they fell). */
	left: number;
	/** What has frightened them, for as long as they're doing something about it, and what they're doing: see FRIGHT. */
	why: Cause | null;
	act: Act | null;
	/** Whether they were near it, how far through what they do about it they've got, and where it was. */
	near: boolean;
	step: number;
	fromX: number;
	fromZ: number;
	/** Seconds until the sight of a body will shock them again. */
	shock: number;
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
	/** Watching: which way their place is from the middle of the fight (radians), and seconds until they look for a better. */
	way: number;
	looks: number;
	/** Seconds until they take notice of a fight that's in sight. */
	notice: number;
	/** Seconds they'll watch before they've seen enough and move on for a while. */
	patience: number;
	/** What they're there for, if it's their work: they stay at it. */
	job: Job | null;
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
	/**
	 * Hurt: they'll get up and limp off, but hit again, it kills them. Whose doing that was (null: nobody's), and the
	 * seconds left of the moment it happened in (see HARM.moment).
	 */
	hurt: boolean;
	hurtBy: 0 | 1 | null;
	sore: number;
	/** Hurt past getting up: when they land, they stay down. And whose doing that was (null: nobody's). */
	doomed: boolean;
	doomedBy: 0 | 1 | null;
	/** Saved from one of the fighters by the other, already (see `saved` in rules/carrying.ts). */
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

/** A building's footprint on the ground: centre and half-size; and how high its roof is, for a fight that's up on it. */
export interface Footprint {
	x: number;
	z: number;
	hx: number;
	hz: number;
	top?: number;
}

/** Who's there for their work as a round starts, once the city has answered (see ANSWER). */
export interface Answered {
	/** A camera and a microphone (see PRESS). */
	press?: boolean;
	/** The police: each with a post of their own to keep to (see OFFICER), and how far from there it is to anything they've brought. */
	police?: { posts: readonly Readonly<{ x: number; z: number }>[]; off(x: number, z: number): number };
	/** Somebody hurt, and a medic (see MEDIC): is there somewhere there to sit somebody down, and can that be seen from there? */
	medics?: { room(x: number, z: number): boolean; seen(at: Readonly<V>, from: Readonly<V>): boolean };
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

/** A car on its way through the street: the middle of its front, the way it's going (a unit vector), and half its width. */
export interface Coming {
	x: number;
	z: number;
	dirX: number;
	dirZ: number;
	half: number;
}

/** Moves a sphere's centre out of anything solid (cars, crates and the rest): returns whether it moved, and by how much. */
export type KeepOut = (p: V, radius: number, out: V, toward?: Readonly<V>) => boolean;

/** Nothing can be done to them: down for good, in the air, in someone's hands, at a window, or not there. */
function beyondHarm(p: Readonly<Person>): boolean {
	const m = p.mood;
	if (p.haunt && p.left < 0) return true;
	return m === "dead" || m === "fly" || m === "held" || m === "peep" || m === "away" || m === "drive";
}

/** Nothing the matter. */
const CALM = { left: 0, why: null, act: null, near: false, step: 0, fromX: 0, fromZ: 0, shock: 0 };

/** Adds the way from something to somebody (if it's within so far of them), the more of it the nearer it is. */
function awayFrom(p: Readonly<Person>, x: number, z: number, within: number, out: V): void {
	const dx = p.x - x;
	const dz = p.z - z;
	const d = maths.hypot(dx, dz);
	if (d > within || d < 1e-3) return;
	out.x += dx / (d * d);
	out.z += dz / (d * d);
}

/** Whichever of these is nearest to somebody, on about their level, if any's within so far of them. */
function nearestTo(p: Readonly<Person>, list: readonly Readonly<V>[], within: number): Readonly<V> | null {
	let best: Readonly<V> | null = null;
	let least = within;
	for (const o of list) {
		const d = maths.hypot(o.x - p.x, o.z - p.z);
		if (d >= least || Math.abs(o.y - p.y) > 3) continue;
		least = d;
		best = o;
	}
	return best;
}

/** From one way round to another, the short way (radians). */
const angleTo = (to: number, from: number): number => maths.atan2(maths.sin(to - from), maths.cos(to - from));

/** Is a point in a building, or this near to it? */
const within = (b: Readonly<Footprint>, x: number, z: number, margin: number): boolean =>
	Math.abs(x - b.x) < b.hx + margin && Math.abs(z - b.z) < b.hz + margin;
/** A fight no lower than this under the top of a building it's over is up on its roof, and not in it (m). */
const ON_ROOF = 0.5;

/** The middle of the two of them, as low as the lower. */
const middleOf = (
	a: Readonly<{ x: number; y?: number; z: number }>,
	b: Readonly<{ x: number; y?: number; z: number }>,
): V => ({ x: (a.x + b.x) / 2, y: Math.min(a.y ?? 0, b.y ?? 0), z: (a.z + b.z) / 2 });

/** They've somewhere they keep to, and go back to (see OFFICER, MEDIC). */
const keepsTo = (job: Job | null): boolean => job === "police" || job === "medic";

/** On their own feet, with nothing much the matter; and on their own feet at all. */
const calm = (m: Mood): boolean => m === "walk" || m === "watch" || m === "mourn";
export const onFoot = (m: Mood): boolean => calm(m) || m === "fright" || m === "flee" || m === "hobble";

export class Crowd {
	readonly people: Person[] = [];
	private readonly rng: Rng;
	/** For what becomes of the hurt. */
	private readonly after: Rng;
	private readonly p: V = { x: 0, y: 0, z: 0 };
	private readonly push: V = { x: 0, y: 0, z: 0 };
	private readonly open: V = { x: 0, y: 0, z: 0 };

	/** How many of them are in the street (the rest, after them, start at windows). */
	readonly street: number;
	/** A car that's on its way through the street, if there is one (see `Getaway`). */
	coming: Coming | null = null;
	/** What there is to watch this tick: the fight, or each fighter on their own. */
	private readonly sights: Threat[] = [];
	/** The way back from the fight past whichever of the two the camera's behind, as it goes round after them (radians). */
	private back: number;
	/** How far off they can stand with a clear view of the fight, each way round it (see PLACES), and seconds until that's worked out again. */
	private readonly views: number[] = [];
	/** And how near they can be to one up on a roof, each way round it: clear of the foot of its wall. */
	private readonly foots: number[] = [];
	private viewsIn = 0;
	/** Those who have just died (their places in `people`), until whoever reports it takes them (see `takeFallen`). */
	private readonly fallen: number[] = [];
	/** Those hurt who haven't come down yet; and those who just have, until they're taken (see `takeHurt`). */
	private readonly hurting = new Set<Person>();
	private readonly wounded: number[] = [];
	/**
	 * Whoever has been killed, and whoever's lying there hurt: where, how long ago, the seconds left of nobody near them
	 * cheering, and how many are still to go to them, the next of them how soon (see FEAR).
	 */
	private readonly bodies: { x: number; z: number; age: number; hush: number; mourners: number; next: number }[] = [];
	/** The shades that are up (while there's anyone in the street for them to frighten). */
	private readonly ghosts: Person[] = [];
	/** Those of them who aren't people (see `Shades`). */
	readonly shades: Shades;

	/**
	 * @param halfSize half the width of the block (it's square, walled in)
	 * @param buildings where the buildings stand (nobody is put, or sent, inside one)
	 * @param fight where the fight starts, up on a roof it may be (they begin away from it, and some of them round it: see
	 * GATHERED)
	 * @param windows the windows people might watch from (some of them get somebody)
	 * @param seenFrom which of the two the camera starts behind, or that it's side-on, with the first on the left
	 * @param awnings where there's an awning over the pavement (nobody holds a banner up through one)
	 */
	constructor(
		private readonly halfSize: number,
		private readonly buildings: readonly Footprint[],
		count: number,
		seed: number,
		fight: readonly { x: number; y?: number; z: number }[] = [],
		windows: readonly WindowSpot[] = [],
		shades = 0,
		private readonly seenFrom: 0 | 1 | "side" = 0,
		private readonly awnings: readonly Footprint[] = [],
	) {
		this.rng = new Rng(seed);
		this.after = new Rng(seed ^ 0x2545f491);
		this.shades = new Shades(this.people, this.rng, (p, vx, vy, vz, by) =>
			this.throwOff(p, vx, vy, vz, HARM.kills, by),
		);
		this.street = count;
		for (let i = 0; i < count; i++) {
			let at = this.somewhere();
			for (let tries = 0; tries < 20; tries++) {
				if (fight.every((f) => maths.hypot(f.x - at.x, f.z - at.z) >= CROWD.clearOfFight)) break;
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
				...CALM,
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
		const [a, b] = fight;
		this.back = a && b ? this.eyes(a, b) : 0;
		if (a && b) this.gather(a, b);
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
				heading: maths.atan2(w.nx, w.nz),
				mood: "peep",
				...CALM,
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
				...CALM,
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

	/**
	 * The city has answered, and some of those who are there already are there for their work (see ANSWER). It's asked as a
	 * round starts, once there's everything in the street that there's going to be.
	 *
	 * @param fight where the two of them start
	 * @param room is there nothing standing in the street within so far of there?
	 * @param sees can it be seen from there, for all that is?
	 */
	answer(
		{ press = false, police, medics }: Readonly<Answered>,
		fight: readonly Readonly<{ x: number; y?: number; z: number }>[],
		room: (x: number, z: number, r: number) => boolean,
		sees: (x: number, z: number) => boolean,
	): void {
		const [a, b] = fight;
		if (!a || !b) return;
		if (police) this.officers(police, middleOf(a, b), room);
		const nobody = (x: number, z: number) =>
			this.people.every((p) => p.job !== "police" || maths.hypot(p.x - x, p.z - z) > CROWD.elbowRoom);
		if (press) this.press(a, b, (x, z) => room(x, z, PRESS.clear + CROWD.radius) && nobody(x, z) && sees(x, z));
		if (medics) this.tend(a, b, medics);
	}

	/** Those who are about in the street with nothing to stop for and no work to do: whoever would soonest have stopped, last. */
	private passing(): Person[] {
		const free = this.people.filter((p, k) => k < this.street && p.mood === "walk" && !p.haunt && !p.job);
		return [...free.filter((p) => p.nature !== "curious"), ...free.filter((p) => p.nature === "curious")];
	}

	/**
	 * Some of those who are about in the street, with nothing to stop for, are the police: each at their post, watching.
	 * And whoever was where their cars and their barriers are now has made room for them.
	 */
	private officers(
		{ posts, off }: Readonly<NonNullable<Answered["police"]>>,
		mid: Readonly<{ x: number; z: number }>,
		room: (x: number, z: number, r: number) => boolean,
	): void {
		const them = this.passing();
		const thick = CROWD.radius + 0.05;
		for (const [n, post] of posts.entries()) {
			const p = them[n];
			if (!p) break;
			// (Or as near it as there's room, with something the fight left lying there.)
			const { x, z } = this.nearest(post, (x, z) => off(x, z) > thick && room(x, z, thick));
			Object.assign(p, { x, z, goalX: x, goalZ: z, settled: true, job: "police", nature: "busy", fan: -1, banner: 0 });
			p.heading = maths.atan2(mid.x - x, mid.z - z);
		}
		const police = this.people.filter((p) => p.job === "police");
		const clear = (x: number, z: number) =>
			off(x, z) > thick && police.every((o) => maths.hypot(o.x - x, o.z - z) > CROWD.elbowRoom);
		for (const p of this.people) {
			if (p.job || (p.mood !== "walk" && p.mood !== "watch") || clear(p.x, p.z)) continue;
			const { x, z } = this.nearest(p, (x, z) => clear(x, z) && room(x, z, thick));
			p.x = x;
			p.z = z;
		}
	}

	/** The nearest to there that somebody can stand, looking further and further round (or there, with nowhere). */
	private nearest(
		at: Readonly<{ x: number; z: number }>,
		clear: (x: number, z: number) => boolean,
	): { x: number; z: number } {
		if (clear(at.x, at.z)) return { x: at.x, z: at.z };
		for (let k = 1; k < 200; k++) {
			const [way, far] = [k * 2.4, 0.25 * Math.sqrt(k)];
			const [x, z] = [at.x + maths.sin(way) * far, at.z + maths.cos(way) * far];
			const inside = Math.max(Math.abs(x), Math.abs(z)) < this.halfSize - 0.8 && !this.indoors(x, z, 0.4);
			if (inside && clear(x, z)) return { x, z };
		}
		return { x: at.x, z: at.z };
	}

	/** Which way the camera is from the two of them (a turn): behind one of them, or square to them with the first on the left. */
	private eyes(a: Readonly<{ x: number; z: number }>, b: Readonly<{ x: number; z: number }>): number {
		if (this.seenFrom === "side") return maths.atan2(a.z - b.z, b.x - a.x);
		const s = this.seenFrom === 0 ? 1 : -1;
		return maths.atan2((a.x - b.x) * s, (a.z - b.z) * s);
	}

	/**
	 * Those who are there already, as a round starts: round the two of them and looking on, banners up, most of them where
	 * the camera looks (see GATHERED).
	 */
	private gather(
		me: Readonly<{ x: number; y?: number; z: number }>,
		them: Readonly<{ x: number; y?: number; z: number }>,
	): void {
		const G = GATHERED;
		const mid = middleOf(me, them);
		const under = this.roofOf(mid);
		const on = this.back + Math.PI;
		const want = Math.round((this.rng.int(G.many[0], G.many[1]) * this.street) / CROWD.count);
		const there: Person[] = [];
		for (const p of this.people) {
			if (there.length >= want) break;
			if (p.nature !== "curious") continue;
			const wide = Math.PI - G.behind;
			const most = there.length < want * G.share ? G.ahead : wide;
			for (let tries = 0; tries < 60; tries++) {
				// (Those that there's no room for ahead go to one side or the other; and then they squeeze in, wherever there's any.)
				const squeezed = tries >= 40;
				const way = on + this.rng.range(-1, 1) * (tries < 24 ? most : wide);
				const spot = this.spotAt(way, squeezed ? CROWD.clearOfFight : p.ring, me, them, under);
				if (!spot) continue;
				const apart = squeezed ? CROWD.elbowRoom : G.apart;
				if (there.some((o) => maths.hypot(o.x - spot.x, o.z - spot.z) < apart)) continue;
				this.stands(p, spot, way, mid);
				p.looks = this.rng.range(PLACES.again[0], PLACES.again[1]);
				p.banner = p.fan >= 0 && !this.roofed(p) ? 1 : 0;
				there.push(p);
				break;
			}
		}
	}

	/** The first spot there is this way round from two fighters who are about to start, from so far out: clear of both of them, with a clear view. */
	private spotAt(
		way: number,
		from: number,
		me: Readonly<{ x: number; y?: number; z: number }>,
		them: Readonly<{ x: number; y?: number; z: number }>,
		under: Footprint | null,
	): { x: number; z: number } | null {
		const mid = middleOf(me, them);
		const spot = { x: 0, z: 0 };
		let clear = false;
		for (let r = from; r < CROWD.ring[1] + 3 && !clear; r += 0.25) {
			spot.x = mid.x + maths.sin(way) * r;
			spot.z = mid.z + maths.cos(way) * r;
			clear =
				[me, them].every((f) => maths.hypot(f.x - spot.x, f.z - spot.z) > CROWD.clearOfFight + 0.1) &&
				!(under && within(under, spot.x, spot.z, PLACES.offWalls));
		}
		if (!clear || Math.max(Math.abs(spot.x), Math.abs(spot.z)) > this.halfSize - 1.2) return null;
		return this.screened(spot, mid, under) ? null : spot;
	}

	/** They're there already, watching, that way round from the middle of it. */
	private stands(
		p: Person,
		at: Readonly<{ x: number; z: number }>,
		way: number,
		mid: Readonly<{ x: number; z: number }>,
	): void {
		p.x = at.x;
		p.z = at.z;
		p.heading = maths.atan2(mid.x - p.x, mid.z - p.z);
		p.mood = "watch";
		p.settled = true;
		p.way = way;
		p.notice = 0;
	}

	/**
	 * Two of those who are there already are there for their work: side by side, where it's best seen from (see PRESS). With
	 * nowhere free ahead of the camera, whoever's where they'd like to be changes places with them.
	 */
	private press(
		me: Readonly<{ x: number; y?: number; z: number }>,
		them: Readonly<{ x: number; y?: number; z: number }>,
		clear: (x: number, z: number) => boolean,
	): void {
		const there = this.people.filter((p) => p.mood === "watch");
		// (Two with nothing to wave, if there are two: nobody's banner comes down for it.)
		const [camera, sound] = [...there.filter((p) => p.fan < 0), ...there.filter((p) => p.fan >= 0)];
		if (!camera || !sound) return;
		camera.job = "camera";
		sound.job = "sound";
		for (const p of [camera, sound]) Object.assign(p, { nature: "curious", fan: -1, banner: 0, ring: PRESS.ring });
		const mid = middleOf(me, them);
		const under = this.roofOf(mid);
		const room = CROWD.elbowRoom + 0.05;
		type Spot = Readonly<{ x: number; z: number }>;
		const by = (a: Spot, b: Spot) => maths.hypot(a.x - b.x, a.z - b.z) < room;
		const others = there.filter((p) => p !== camera && p !== sound);
		const were = [camera, sound].map(({ x, z, way }) => ({ x, z, way }));
		/** Both of them there, if there's room for them; or with as many of the others `swapped` for it. */
		const bothAt = (off: number, further: number, swapped: number): boolean => {
			const way = this.back + Math.PI + off;
			const at = this.spotAt(way, PRESS.ring + further, me, them, under);
			if (!at || !clear(at.x, at.z)) return false;
			// (The microphone on the outside of the two, or else on the inside.)
			const far = maths.hypot(at.x - mid.x, at.z - mid.z);
			for (const side of [Math.sign(off), -Math.sign(off)]) {
				const next = way + (side * PRESS.beside) / far;
				const beside = this.spotAt(next, far, me, them, under);
				if (!beside || !clear(beside.x, beside.z)) continue;
				if (maths.hypot(beside.x - at.x, beside.z - at.z) > PRESS.beside * 1.5) continue;
				const go = others.filter((o) => by(o, at) || by(o, beside));
				if (go.length > swapped || (go.length > 0 && were.some((w) => by(w, at) || by(w, beside)))) continue;
				this.stands(camera, at, way, mid);
				this.stands(sound, beside, next, mid);
				for (const [k, o] of go.entries()) {
					const to = were[k] as (typeof were)[number];
					this.stands(o, to, to.way, mid);
					o.banner = o.fan >= 0 && !this.roofed(o) ? 1 : 0;
				}
				return true;
			}
			return false;
		};
		const { best, step, least, seen } = PRESS.round;
		for (const { to, swapped } of [
			{ to: seen, swapped: 0 },
			{ to: seen, swapped: 2 },
			{ to: Math.PI, swapped: 2 },
		])
			for (let on = 0; best + on <= to; on += step)
				for (const off of on > 0 && best - on >= least ? [best + on, best - on] : [best + on])
					for (const further of PRESS.further)
						if (bothAt(off, further, swapped) || bothAt(-off, further, swapped)) return;
	}

	/**
	 * Somebody who was hurt before this round began is sat on the ground a little way back from it, with a medic on a knee by
	 * them, where they'll be seen as it's called (see MEDIC): whoever's watching from in front of there makes room. With
	 * nowhere to be seen, it's wherever there's room for them.
	 */
	private tend(
		me: Readonly<{ x: number; y?: number; z: number }>,
		them: Readonly<{ x: number; y?: number; z: number }>,
		{ room, seen }: Readonly<NonNullable<Answered["medics"]>>,
	): void {
		const M = MEDIC;
		type Spot = Readonly<{ x: number; z: number }>;
		const [medic, hurt] = this.passing();
		if (!medic || !hurt) return;
		const mid = middleOf(me, them);
		const under = this.roofOf(mid);
		const [sin, cos] = [maths.sin(this.back), maths.cos(this.back)];
		const from = (this.seenFrom === "side" ? M.eyes.side : M.eyes.behind).map(
			({ back, aside, up }): V => ({
				x: mid.x + sin * back + cos * aside,
				y: mid.y + up,
				z: mid.z + cos * back - sin * aside,
			}),
		);
		// (It's never taken from in a building.)
		const all = from.filter((e) => !this.indoors(e.x, e.z, 0.3, under));
		const eye = all[0] ?? (from[0] as V);
		const others = this.people.filter((p) => p !== medic && p !== hurt && p.perch < 0 && p.mood !== "away");
		const reach = this.halfSize - 1;
		const apart = (a: Spot, b: Spot) => maths.hypot(a.x - b.x, a.z - b.z);
		const free = (at: Spot) =>
			Math.max(Math.abs(at.x), Math.abs(at.z)) < reach &&
			!this.indoors(at.x, at.z, M.room / 2) &&
			Math.min(apart(me, at), apart(them, at)) > M.least &&
			room(at.x, at.z);
		/** Is somebody stood there between that and the camera (so far to either side of them, and so tall)? It looks down over whoever's well in front. */
		const before = (eye: V, at: Spot, p: Spot, wide: number, tall: number) => {
			const [dx, dz] = [eye.x - at.x, eye.z - at.z];
			const far = maths.hypot(dx, dz);
			const on = ((p.x - at.x) * dx + (p.z - at.z) * dz) / far;
			const off = Math.abs((p.x - at.x) * dz - (p.z - at.z) * dx) / far;
			return on > 0 && on < far && off < wide && M.low + ((eye.y - M.low) * on) / far < tall;
		};
		/**
		 * (Or in the place they're about to go to: they start a little back from it where one of the two's too near. And with
		 * a banner up, there's more of them.)
		 */
		const hides = (eyes: readonly V[], at: Spot, p: Readonly<Person>, from: Spot = p, way = p.way) => {
			const soon = { x: mid.x + maths.sin(way) * p.ring, z: mid.z + maths.cos(way) * p.ring };
			return eyes.some((e) =>
				[from, soon].some((s) => before(e, at, s, 0.45, 1.8 * p.scale) || (p.fan >= 0 && before(e, at, s, 0.8, 3))),
			);
		};
		const open = (eyes: readonly V[], at: Spot) =>
			eyes.every(
				(e) => !before(e, at, them, 0.45, 2) && !this.screened(at, e, under) && seen({ x: at.x, y: M.low, z: at.z }, e),
			);
		/** Out of their way, round the fight by as little as that takes; or there's nowhere to go. */
		const makeRoom = (eyes: readonly V[], p: Readonly<Person>, pair: readonly Spot[], gone: readonly Spot[]) => {
			for (let n = 1; n <= 24; n++)
				for (const side of [1, -1]) {
					const way = p.way + n * side * 0.12;
					const to = this.spotAt(way, p.ring, me, them, under);
					if (!to || pair.some((at) => apart(at, to) <= M.room || hides(eyes, at, p, to, way))) continue;
					const near = (o: Spot) => apart(o, to) < CROWD.elbowRoom;
					if (!others.some((o) => o !== p && near(o)) && !gone.some(near)) return { ...to, way };
				}
			return null;
		};
		const both = (eyes: readonly V[], at: Spot, round: number): boolean => {
			const by = { x: at.x + maths.sin(round) * M.beside, z: at.z + maths.cos(round) * M.beside };
			const pair = [at, by];
			if (!free(by) || !open(eyes, by)) return false;
			const go = others.filter((p) =>
				pair.some((s) => apart(p, s) <= M.room || ((p.job || p.mood === "watch") && hides(eyes, s, p))),
			);
			// (Those who are watching will move; nobody at work does, nor anybody who's on their way past.)
			if (go.length > M.moved || go.some((p) => p.job || p.mood !== "watch")) return false;
			const to: { x: number; z: number; way: number }[] = [];
			for (const p of go) {
				const spot = makeRoom(eyes, p, pair, to);
				if (!spot) return false;
				to.push(spot);
			}
			for (const [k, p] of go.entries()) {
				const spot = to[k] as (typeof to)[number];
				this.stands(p, spot, spot.way, mid);
				p.banner = p.fan >= 0 && !this.roofed(p) ? 1 : 0;
			}
			for (const p of [hurt, medic]) Object.assign(p, { fan: -1, banner: 0, settled: false, left: M.lasts });
			Object.assign(hurt, { ...at, goalX: at.x, goalZ: at.z, mood: "hobble", hurt: true, act: "sit" });
			hurt.heading = maths.atan2(mid.x - at.x, mid.z - at.z);
			Object.assign(medic, { ...by, job: "medic", nature: "busy" });
			this.kneelBy(medic, at, round, M.beside);
			Object.assign(medic, { act: "kneel", left: M.lasts });
			medic.heading = maths.atan2(at.x - by.x, at.z - by.z);
			return true;
		};
		// Everywhere there might be, the best of it first: past the fight, and in the picture.
		const ahead = maths.atan2(mid.x - eye.x, mid.z - eye.z);
		const spots: { at: Spot; off: number; ahead: boolean; worth: number }[] = [];
		for (let r: number = M.ring[0]; r <= M.ring[1]; r += 0.5)
			for (let n = 0; n < 72; n++) {
				const way = (n * Math.PI) / 36;
				const at = { x: mid.x + maths.sin(way) * r, z: mid.z + maths.cos(way) * r };
				if (!free(at)) continue;
				const off = angleTo(maths.atan2(at.x - eye.x, at.z - eye.z), ahead);
				const close = Math.min(apart(me, at), apart(them, at)) < M.clear ? M.close : 0;
				const past = Math.abs(off) < M.wide && apart(at, eye) > apart(mid, eye);
				spots.push({ at, off, ahead: past, worth: apart(at, eye) + Math.abs(off) * M.middle + close });
			}
		spots.sort((p, q) => Number(q.ahead) - Number(p.ahead) || p.worth - q.worth);
		for (const eyes of [all, all.slice(0, 1), []])
			for (const { at, off, ahead } of spots) {
				if (eyes.length > 0 && !(ahead && open(eyes, at))) continue;
				const toEye = maths.atan2(eye.x - at.x, eye.z - at.z);
				const side = off > 0 ? 1 : -1;
				if (M.off.some((o) => both(eyes, at, toEye + side * o) || both(eyes, at, toEye - side * o))) return;
			}
	}

	/** Is there an awning in the way of a banner over them? */
	private roofed(p: Readonly<{ x: number; z: number }>): boolean {
		const near = CROWD.cloth;
		return this.awnings.some((a) => Math.abs(p.x - a.x) < a.hx + near && Math.abs(p.z - a.z) < a.hz + near);
	}

	/** Is this spot in a building, or behind one from there? (`under`: but for that one, whose roof the fight's on.) */
	private screened(
		at: Readonly<{ x: number; z: number }>,
		from: Readonly<{ x: number; z: number }>,
		under: Footprint | null = null,
	): boolean {
		const steps = 16;
		for (let s = 0; s < steps; s++) {
			const k = s / steps;
			if (this.indoors(at.x + (from.x - at.x) * k, at.z + (from.z - at.z) * k, 0.6, under)) return true;
		}
		return false;
	}

	/** The building a fight's up on the roof of, if it is. */
	private roofOf(at: Readonly<{ x: number; y: number; z: number }>): Footprint | null {
		const on = (b: Footprint) => b.top !== undefined && at.y > b.top - ON_ROOF && within(b, at.x, at.z, 0);
		return this.buildings.find(on) ?? null;
	}

	/** What a newcomer makes of fights, and whose side they're on if anyone's. */
	private temper(): Pick<
		Person,
		| "nature"
		| "ring"
		| "way"
		| "looks"
		| "notice"
		| "patience"
		| "job"
		| "settled"
		| "fan"
		| "slogan"
		| "banner"
		| "cheer"
		| "perch"
		| "lean"
		| "duck"
		| "hurt"
		| "hurtBy"
		| "sore"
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
			way: Number.NaN,
			looks: 0,
			notice: this.rng.range(CROWD.noticeAfter[0], CROWD.noticeAfter[1]),
			patience: this.rng.range(CROWD.patience[0], CROWD.patience[1]),
			job: null,
			settled: false,
			fan,
			slogan: this.rng.int(0, CROWD.slogans - 1),
			banner: 0,
			cheer: 0,
			perch: -1,
			lean: 0,
			duck: 0,
			hurt: false,
			hurtBy: null,
			sore: 0,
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

	/** How many are done for, or hurt, by this one's doing (null: nobody's), and haven't come down yet. */
	falling(by: 0 | 1 | null): { lost: number; hurt: number } {
		let lost = 0;
		for (const p of this.people) if (p.mood === "fly" && p.doomed && p.doomedBy === by && !p.haunt) lost++;
		let hurt = 0;
		for (const p of this.hurting) if (p.hurtBy === by && !p.doomed) hurt++;
		return { lost, hurt };
	}

	/** Those killed since this was last asked (their places in `people`), into `out`. */
	takeFallen(out: number[]): number[] {
		return hand(this.fallen, out);
	}

	/** Those who've come down hurt since this was last asked, into `out`. */
	takeHurt(out: number[]): number[] {
		return hand(this.wounded, out);
	}

	/**
	 * The wall someone was leaning out of has gone: they go with it, out
	 * into the street (and from then on are one of the people in it). `by`:
	 * whose doing it was that the wall went.
	 */
	fall(k: number, by: 0 | 1 | null = null): void {
		const p = this.people[k];
		if (p?.mood !== "peep") return;
		const out = { x: maths.sin(p.heading), z: maths.cos(p.heading) };
		p.perch = -1;
		p.lean = 0;
		// (Whatever broke the wall is coming through it: clear of the wall, and down, as hard as it's high. From a floor
		// up nobody gets up from that.)
		p.x += out.x * 0.9;
		p.z += out.z * 0.9;
		const harm = Math.max(HARM.hurts, Math.sqrt(2 * CROWD.gravity * p.y));
		this.throwOff(p, out.x * this.rng.range(2, 4.5), this.rng.range(1, 3), out.z * this.rng.range(2, 4.5), harm, by);
	}

	/**
	 * Something hit whoever is within `radius` of a point (a strike, a thing
	 * thrown, a body flying past): they're knocked the way it was going
	 * (dirX, dirZ) at `speed`, and hurt, or killed, by how hard it was (`harm`:
	 * see HARM). Returns how many it hit. A fighter's own blow (`by`) passes
	 * their own shades by. `whose` doing it was, if it wasn't a blow of theirs:
	 * something they threw, or broke (null: nobody's). `hard`: no shade stands
	 * up to it (see `Shades.bears`). `core`: whoever is this near the line it's
	 * going along is in the way of all of it; the rest it only sweeps aside.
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
		harm = speed,
		core = Number.POSITIVE_INFINITY,
	): number {
		let hit = 0;
		for (const p of this.people) {
			if (beyondHarm(p)) continue;
			// (A fighter's own shades are never in the way of their blows.)
			if (by !== undefined && p.shade >= 0 && p.shade !== by) continue;
			// (Standing, they're 1.7 m of person; lying down, or sat there, they're on the ground.)
			const height = p.mood === "down" ? 0.4 : (p.act === "sit" ? 0.9 : 1.7) * p.scale;
			if (point.y < p.y - radius || point.y > p.y + height + radius) continue;
			const dx = p.x - point.x;
			const dz = p.z - point.z;
			const d = maths.hypot(dx, dz);
			if (d > radius + CROWD.radius * p.scale) continue;
			if (this.shades.bears(p, dirX, dirZ, hard)) continue;
			// Mostly the way it was going, and a little away from where it hit.
			const ax = (d > 1e-3 ? dx / d : 0) * 0.4;
			const az = (d > 1e-3 ? dz / d : 0) * 0.4;
			const aside = Math.abs(dx * dirZ - dz * dirX) - CROWD.radius * p.scale;
			const worst = aside < core ? Math.max(HARM.hurts, harm) : HARM.hurts;
			this.throwOff(p, (dirX + ax) * speed, 2.5 + speed * 0.35, (dirZ + az) * speed, worst, whose);
			hit++;
		}
		return hit;
	}

	/**
	 * A shockwave's front going by (see `Front`): whoever it crosses is thrown
	 * the way it's going at `speed`, which is how hard it is on them (`by`
	 * whoever's it is). Returns how many.
	 */
	blow(w: Readonly<Front>, speed: number, by: 0 | 1 | null = null): number {
		let hit = 0;
		for (const p of this.people) {
			if (beyondHarm(p)) continue;
			const mid = p.mood === "down" ? 0.2 : 0.85 * p.scale;
			if (inFront(w, p.x, p.y + mid, p.z, CROWD.radius * p.scale) < 0) continue;
			const dx = p.x - w.x;
			const dz = p.z - w.z;
			const d = maths.hypot(dx, dz) || 1;
			this.throwOff(p, (dx / d) * speed, 3 + speed * 0.3, (dz / d) * speed, speed, by);
			hit++;
		}
		return hit;
	}

	/**
	 * A blow landed for one of the fighters: those watching who are on that
	 * side cheer (and the odd one who's on nobody's). Not near somebody who's
	 * just been killed.
	 */
	cheerFor(side: number): void {
		for (const p of this.people) {
			if (p.mood !== "watch" && !(p.mood === "peep" && p.lean > 0.5)) continue;
			// (Nor whoever's at work.)
			if (p.job || this.hushed(p)) continue;
			if (p.fan === side || (p.fan < 0 && this.rng.chance(0.15))) p.cheer = Math.max(p.cheer, this.rng.range(0.7, 1.6));
		}
	}

	/** Can this one be picked up? (On their feet or lying down, in the street: not already in the air or in hand, nor hurt, nor dead.) */
	grabbable(k: number): boolean {
		const p = this.people[k];
		if (!p || p.hurt || p.y >= 0.5) return false;
		return onFoot(p.mood) || p.mood === "down";
	}

	/** Picked up: they're in a fighter's hands from now on (their place is set by `carried`). */
	take(k: number): void {
		const p = this.people[k];
		if (!p) return;
		p.mood = "held";
		p.why = p.act = null;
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
	 * get up and run. Thrown, by fighter `threw` (-1: set down), they're hurt at
	 * the least, and `met` is the hardest they came up against anything on the
	 * way (the speed it took off them at once).
	 */
	release(k: number, vel: Readonly<V>, threw = -1, met = 0): void {
		const p = this.people[k];
		if (p?.mood !== "held") return;
		const thrown = threw === 0 || threw === 1;
		this.throwOff(p, vel.x, vel.y, vel.z, thrown ? Math.max(HARM.hurts, met) : 0, thrown ? threw : null);
	}

	/** Is this spot inside a building (with a margin round it)? */
	private indoors(x: number, z: number, margin: number, but: Footprint | null = null): boolean {
		return this.buildings.some((b) => b !== but && within(b, x, z, margin));
	}

	/** A spot in the street: inside the block, outside every building. */
	private somewhere(rng = this.rng): { x: number; z: number } {
		const reach = this.halfSize - 1.2;
		for (let tries = 0; tries < 40; tries++) {
			const x = rng.range(-reach, reach);
			const z = rng.range(-reach, reach);
			if (!this.indoors(x, z, 0.9)) return { x, z };
		}
		return { x: 0, z: 0 };
	}

	/**
	 * Something happened at a point (`why`: a blast, a stomp, a wall coming
	 * down): anyone within `knock` metres is thrown off their feet by it, and
	 * anyone within `radius` frightened (what they do about it: see FRIGHT).
	 * `by`: whose doing it was (null: nobody's). `heart`: how hard it is on
	 * whoever is right there (see HARM: the further out, the less).
	 */
	scare(
		why: Cause,
		point: Readonly<{ x: number; y: number; z: number }>,
		radius: number,
		knock = 0,
		by: 0 | 1 | null = null,
		heart: number = HARM.blast,
	): void {
		for (const p of this.people) {
			const dx = p.x - point.x;
			const dz = p.z - point.z;
			const d = maths.hypot(dx, dz);
			if (p.mood === "dead" || p.mood === "away") continue;
			if (p.mood === "drive") {
				// In a car of theirs: that's enough for them (see `Getaway`).
				if (d <= radius) p.why = why;
				continue;
			}
			if (p.mood === "peep") {
				// At a window: back inside for a bit.
				if (d <= radius * 1.5) p.duck = Math.max(p.duck, this.rng.range(1.5, 4.5));
				continue;
			}
			if (d > radius || Math.abs(point.y - p.y) > 4) continue;
			const nx = d > 1e-3 ? dx / d : 1;
			const nz = d > 1e-3 ? dz / d : 0;
			if (knock > 0 && d <= knock && p.mood !== "fly" && p.mood !== "held") {
				// Inside the blast: thrown off their feet.
				const out = d / knock;
				const power = 1 - 0.5 * out;
				const harm = Math.max(HARM.hurts, heart + (HARM.hurts - heart) * out);
				this.throwOff(p, nx * 7 * power, 4 + 4 * power, nz * 7 * power, harm, by);
			} else {
				const near = d <= radius * FEAR.near;
				if (p.mood === "watch" && !near) {
					// Watching from a fair way off: that was a bit close. They give it more room.
					p.ring = Math.min(CROWD.ring[1] + 3, p.ring + 1.2);
					p.settled = false;
				}
				this.frighten(p, why, point.x, point.z, near);
			}
		}
	}

	/**
	 * Something has frightened somebody, there, and they do the first of what they do about it (see FRIGHT). Whatever
	 * they're at about something worse, they go on with; and about the same thing over again, for as long as it goes on.
	 */
	private frighten(p: Person, why: Cause, x: number, z: number, near: boolean): void {
		if (p.mood === "flee") {
			// Running already: whatever anyone runs from keeps them at it (nobody stops to duck).
			const run = near ? FRIGHT[why].near.find((r) => r.act === "run") : undefined;
			if (!run) return;
			p.left = Math.max(p.left, run.lasts[1]);
			p.fromX = x;
			p.fromZ = z;
			return;
		}
		if (p.mood !== "fright" && !calm(p.mood)) return;
		// (It's what they're there for: only what's right by them moves the police, or a medic.)
		if (keepsTo(p.job) && !near) return;
		if (p.why !== null) {
			const lesser = CAUSES.indexOf(why) - CAUSES.indexOf(p.why);
			if (lesser > 0) return;
			if (lesser === 0 && p.step === 0) {
				p.left = Math.max(p.left, (this.doing(p) as Reaction).lasts[0]);
				p.near ||= near;
				p.fromX = x;
				p.fromZ = z;
				return;
			}
		}
		p.why = why;
		p.near = near;
		p.fromX = x;
		p.fromZ = z;
		p.step = -1;
		if (why === "death") p.shock = FEAR.shock;
		this.next(p);
	}

	/** What they're doing about what's frightened them. */
	private doing(p: Readonly<Person>): Reaction | undefined {
		if (!p.why) return undefined;
		const { near, far = near } = FRIGHT[p.why];
		return (p.near ? near : far)[p.step];
	}

	/** On to the next thing they do about what's frightened them; and with that all done, back to what they were about. */
	private next(p: Person): void {
		for (p.step++; ; p.step++) {
			const does = this.doing(p);
			if (!does) break;
			if (does.odds !== undefined && !this.rng.chance(does.odds)) continue;
			p.act = does.act;
			p.mood = does.act === "run" ? "flee" : "fright";
			p.left = this.rng.range(does.lasts[0], does.lasts[1]);
			return;
		}
		if (p.nature === "nervous" && p.mood !== "flee") this.flee(p, p.fromX, p.fromZ);
		else this.overIt(p, p.mood === "flee");
	}

	/** Off, as fast as they can go, from there. */
	private flee(p: Person, x: number, z: number): void {
		p.mood = "flee";
		p.why = "fighter";
		p.act = "run";
		p.near = true;
		p.step = 0;
		p.left = CROWD.fleeFor;
		p.fromX = x;
		p.fromZ = z;
	}

	/** A car coming at them: off to the side of it they're nearer to, out of its way. */
	private standAside(p: Person, { x, z, dirX, dirZ, half }: Coming): void {
		const on = (p.x - x) * dirX + (p.z - z) * dirZ;
		const off = (p.x - x) * dirZ - (p.z - z) * dirX;
		if (on < -1 || on > CROWD.aside.ahead || Math.abs(off) > half + CROWD.aside.off) return;
		const side = Math.abs(off) > 0.05 ? Math.sign(off) : p.side;
		// (And on a little: right up against the front of it, they'd only rub along that. The same goes for the way they
		// take round anything else.)
		p.side = side;
		this.flee(p, p.x - dirZ * side - dirX * 0.3, p.z + dirX * side - dirZ * 0.3);
	}

	/**
	 * Somebody who's about in the street, with no mind to watch, has a car to sit in from now on (see `Getaway`): their
	 * place in the crowd (-1: there's nobody).
	 */
	sitIn(): number {
		for (let k = this.street - 1; k >= 0; k--) {
			const p = this.people[k] as Person;
			if (p.mood !== "walk" || p.haunt || p.job) continue;
			Object.assign(p, { mood: "drive", nature: "nervous", fan: -1, banner: 0, settled: false });
			return k;
		}
		return -1;
	}

	/** Out of their car, which is there, that way round and so wide (half of it): by the driver's door, and away from it. */
	getOut(k: number, car: Readonly<{ x: number; z: number }>, yaw: number, half: number): void {
		const p = this.people[k];
		if (p?.mood !== "drive") return;
		const out = half + CROWD.radius + 0.15;
		const door = (side: number) => ({ x: car.x + maths.cos(yaw) * out * side, z: car.z - maths.sin(yaw) * out * side });
		const room = ({ x, z }: { x: number; z: number }) =>
			Math.max(Math.abs(x), Math.abs(z)) < this.halfSize - 0.6 && !this.buildings.some((b) => within(b, x, z, 0.3));
		const [near, far] = [door(1), door(-1)];
		const at = room(near) || !room(far) ? near : far;
		Object.assign(p, { ...at, y: 0, vx: 0, vy: 0, vz: 0 });
		p.heading = maths.atan2(at.x - car.x, at.z - car.z);
		this.flee(p, car.x, car.z);
	}

	/** Over it: back to watching, if that's what they were at (or it was the fight they ran from); otherwise about their business. */
	private overIt(p: Person, ran: boolean): void {
		p.why = p.act = null;
		if (p.nature === "curious" && (ran || p.notice <= 0)) {
			// (Having run, they turn round and watch from where they've got to, if that's anywhere near where they'd stand.)
			this.watch(p);
			p.settled = ran;
			p.notice = 0;
			return;
		}
		p.mood = "walk";
		this.newGoal(p);
	}

	/**
	 * Somebody has come down hurt, or dead: nobody cheers near them for a while (`hush`, seconds), whoever sees it is
	 * shocked, and so many go to them later.
	 */
	private bodyAt(p: Readonly<Person>, hush: number, mourners: number): void {
		const next = this.after.range(FEAR.mourn.after[0], FEAR.mourn.after[1]);
		this.bodies.push({ x: p.x, z: p.z, age: 0, hush, mourners, next });
		// (Those at the windows go back in from the sight.)
		for (const o of this.people)
			if (o.mood === "peep" && maths.hypot(o.x - p.x, o.z - p.z) <= CROWD.horror * 1.5)
				o.duck = Math.max(o.duck, this.rng.range(1.5, 4.5));
	}

	/** Has somebody just been killed near here (or are they lying there hurt)? */
	private hushed(p: Readonly<{ x: number; z: number }>): boolean {
		for (const b of this.bodies) if (b.hush > 0 && maths.hypot(p.x - b.x, p.z - b.z) < FEAR.hush.within) return true;
		return false;
	}

	/**
	 * Someone breaking out of being hit (see BURST): anyone within `reach` metres is thrown off their feet, and gets up
	 * and runs. Nobody's hurt by it, but for the shades after whoever it is: they go to dust.
	 */
	throwBack(point: Readonly<{ x: number; y: number; z: number }>, reach: number, by: 0 | 1): void {
		for (const p of this.people) {
			if (p.mood === "dead" || p.mood === "away" || p.mood === "peep" || p.mood === "fly" || p.mood === "held")
				continue;
			// (Nor anybody in a car.)
			if (p.mood === "drive") continue;
			// (Their own shades stand by them.)
			if (p.shade >= 0 && p.shade !== by) continue;
			const dx = p.x - point.x;
			const dz = p.z - point.z;
			const d = maths.hypot(dx, dz);
			if (d > reach || Math.abs(point.y - p.y) > 3) continue;
			const nx = d > 1e-3 ? dx / d : 1;
			const nz = d > 1e-3 ? dz / d : 0;
			this.throwOff(p, nx * 5, 3, nz * 5, 0, by);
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
		const out = maths.atan2(p.goalX - p.x, p.goalZ - p.z);
		const sight = this.sightFor(p, 60);
		let want = out;
		if (sight) {
			const to = maths.atan2(sight.x - p.x, sight.z - p.z);
			const off = maths.atan2(maths.sin(to - out), maths.cos(to - out));
			want = out + Math.max(-0.9, Math.min(0.9, off));
		}
		const turn = maths.atan2(maths.sin(want - p.heading), maths.cos(want - p.heading));
		p.heading += Math.max(-2 * dt, Math.min(2 * dt, turn));
		p.stride += dt * 2;
	}

	/** The nearest thing worth watching from where someone is, within `range`. */
	private sightFor(p: Person, range: number): Threat | null {
		let best: Threat | null = null;
		let nearest = range;
		for (const s of this.sights) {
			const d = maths.hypot(s.x - p.x, s.z - p.z);
			if (d < nearest) {
				nearest = d;
				best = s;
			}
		}
		return best;
	}

	/** Off their feet and through the air, by whoever's doing. `harm`: how hard it was on them (see HARM; nothing: not at all). */
	private throwOff(p: Person, vx: number, vy: number, vz: number, harm: number, by: 0 | 1 | null = null): void {
		p.mood = "fly";
		p.vx = vx;
		p.vy = vy;
		p.vz = vz;
		p.y = Math.max(p.y, 0.05);
		p.settled = false;
		p.banner = 0;
		p.cheer = 0;
		p.why = p.act = null;
		// (Whoever did for them first: they're past being hurt by whatever hits them after that. A shade is always done for.)
		if (p.haunt || harm >= HARM.kills || (p.hurt && harm > 0 && p.sore <= 0)) {
			if (!p.doomed) p.doomedBy = by;
			p.doomed = true;
		} else if (harm >= HARM.hurts && !p.hurt) {
			p.hurt = true;
			p.hurtBy = by;
			p.sore = HARM.moment;
			this.hurting.add(p);
		}
		if (p.haunt) this.shades.struck(p);
	}

	/**
	 * Hurt, and off: picks somewhere to make for, well away from the fight and not on the other side of it, and no
	 * further to go than it need be.
	 */
	private limpOff(p: Person): void {
		let best = Number.NEGATIVE_INFINITY;
		for (let n = 0; n < HARM.places; n++) {
			const at = this.somewhere(this.after);
			const wayX = at.x - p.x;
			const wayZ = at.z - p.z;
			const way = maths.hypot(wayX, wayZ) || 1;
			let worth = -0.3 * way;
			for (const s of this.sights) {
				worth += Math.min(HARM.away, maths.hypot(at.x - s.x, at.z - s.z));
				// (Toward it, first: only if there's nowhere else.)
				const toward = (wayX * (s.x - p.x) + wayZ * (s.z - p.z)) / (way * (maths.hypot(s.x - p.x, s.z - p.z) || 1));
				if (toward > 0) worth -= HARM.away * toward;
			}
			if (worth <= best) continue;
			best = worth;
			p.goalX = at.x;
			p.goalZ = at.z;
		}
		p.goalAge = 0;
	}

	/**
	 * Move everyone on by `dt` seconds.
	 * @param threats the fighters: people run from them, and are bowled over by one going past fast
	 * @param keepOut keeps them out of walls, cars and the rest (nobody is ever inside anything)
	 * @param active how many of them there are just now (the first so many; fewer on a slow machine)
	 * @param along how far it is from a point, that way, to anything solid (for the shades)
	 * @param fires what's burning in the street
	 */
	step(
		dt: number,
		threats: readonly Threat[],
		keepOut?: KeepOut,
		active = this.people.length,
		along?: Along,
		fires: readonly Readonly<V>[] = [],
	): void {
		if (dt <= 0) return;
		const reach = this.halfSize - 0.6;
		// What there is to watch: the two of them as one fight when they're together, each alone when they're apart.
		this.sights.length = 0;
		const [a, b] = threats;
		const between = a && b ? maths.hypot(a.x - b.x, a.z - b.z) : 0;
		const together = between > 0 && between <= CROWD.together;
		if (a && b && together) {
			this.sights.push({ x: (a.x + b.x) / 2, y: Math.min(a.y, b.y), z: (a.z + b.z) / 2, speed: 0 });
			const turn = this.eyes(a, b) - this.back;
			const most = between > 0.5 ? PLACES.turns * dt : 0;
			let round = maths.atan2(maths.sin(turn), maths.cos(turn));
			// (Side-on, it stays on whichever side of them it's on.)
			if (this.seenFrom === "side" && Math.abs(round) > Math.PI / 2) round -= Math.sign(round) * Math.PI;
			this.back += Math.max(-most, Math.min(most, round));
			this.viewsIn -= dt;
			if (this.viewsIn <= 0) this.viewsOf(this.sights[0] as Threat);
		} else for (const t of threats) this.sights.push(t);
		this.ghosts.length = 0;
		for (const p of this.people) if (p.haunt && !beyondHarm(p)) this.ghosts.push(p);
		this.mourn(dt, threats);
		for (let k = 0; k < Math.min(active, this.people.length); k++) {
			const p = this.people[k] as Person;
			if (p.haunt || p.mood === "drive") continue;
			if (p.mood === "peep") {
				this.peep(p, dt);
				continue;
			}
			// Who's nearest, and are they close enough to matter?
			let near: Threat | null = null;
			let nearD = Number.POSITIVE_INFINITY;
			for (const t of threats) {
				const d = maths.hypot(t.x - p.x, t.z - p.z);
				if (d < nearD && Math.abs(t.y - p.y) < 3) {
					near = t;
					nearD = d;
				}
			}
			// (In someone's hands: they go where they're carried. Dead: they lie where they fell.)
			if (p.mood === "held" || p.mood === "dead") continue;
			if (p.sore > 0) p.sore -= dt;
			if (p.shock > 0) p.shock -= dt;
			if (near && p.mood !== "fly" && p.mood !== "down") {
				if (nearD < CROWD.bowlRange && near.speed > CROWD.bowlSpeed) {
					// Run into: knocked down. By anything faster than a run (a sprint, a body flung), hurt or killed.
					const nx = (p.x - near.x) / (nearD || 1);
					const nz = (p.z - near.z) / (nearD || 1);
					this.throwOff(p, nx * 5, 4.5, nz * 5, harmOf(near.speed, HARM.body), near.by);
				} else if (
					p.mood !== "hobble" &&
					(nearD < this.nerve(p) || (near.speed > CROWD.bowlSpeed && nearD < CROWD.tooClose + 1.5))
				)
					this.flee(p, near.x, near.z);
			}
			if (this.coming && onFoot(p.mood) && p.mood !== "hobble") this.standAside(p, this.coming);
			this.lookRound(p, fires);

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
						// That's the end of them: there they lie, and everyone who saw it is hushed.
						p.mood = "dead";
						this.fallen.push(k);
						this.bodyAt(p, FEAR.hush.lasts, this.after.int(1, FEAR.mourn.most));
					} else {
						p.mood = "down";
						p.left = p.hurt ? this.after.range(HARM.lies[0], HARM.lies[1]) : CROWD.downFor;
						if (this.hurting.delete(p)) {
							this.wounded.push(k);
							this.bodyAt(p, p.left, 0);
						}
					}
				}
			} else if (p.mood === "down") {
				p.left -= dt;
				p.tumble = Math.PI / 2;
				if (p.left <= 0 && p.hurt) {
					p.mood = "hobble";
					this.limpOff(p);
				} else if (p.left <= 0) this.flee(p, p.x, p.z);
			} else {
				// Getting back upright, if they've been down (and slowly, if they're hurt).
				p.tumble = Math.max(0, p.tumble - (p.hurt ? Math.PI / 2 / HARM.rise : 4) * dt);
				let wantX: number;
				let wantZ: number;
				let speed: number;
				// (Watching, they face the fight whichever way they're stepping; and so with whatever frightens them.)
				let face: number | null = null;
				const sight = this.sightFor(p, CROWD.noticeRange);
				if (p.mood === "walk" && p.nature === "curious" && sight) {
					// A fight in sight: after a moment they turn to watch it.
					p.notice -= dt;
					if (p.notice <= 0) this.watch(p);
				} else if (p.mood === "watch" && (!sight || (p.fan < 0 && !p.job && p.patience <= 0))) {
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
					const d = maths.hypot(dx, dz) || 1;
					const toward = maths.atan2(-dx, -dz);
					// How far it is to their place: round the fight to it, and out from the fight (or in).
					let round = 0;
					let out = p.ring - d;
					// (With a microphone, it's by the camera, on whichever side of it they are.)
					const camera = p.job === "sound" ? this.people.find((o) => o.job === "camera" && o.mood === "watch") : null;
					if (camera) {
						const cx = camera.x - sight.x;
						const cz = camera.z - sight.z;
						const off = maths.hypot(cx, cz) || 1;
						const from = angleTo(maths.atan2(dx, dz), maths.atan2(cx, cz));
						p.way = maths.atan2(cx, cz) + ((Math.sign(from) || 1) * PRESS.beside) / off;
						round = angleTo(p.way, maths.atan2(dx, dz)) * d;
						out = off - d;
					} else if (together) {
						p.looks -= dt;
						if (p.looks <= 0) this.findPlace(p, sight);
						const view = this.viewAt(p.way);
						if (view >= PLACES.least) {
							round = angleTo(p.way, maths.atan2(dx, dz)) * d;
							out = Math.min(Math.max(p.ring, this.foots[this.wayOf(p.way)] ?? 0), view) - d;
						}
					}
					if (nearD < CROWD.shy) out = Math.max(out, CROWD.shy - nearD);
					const far = maths.hypot(round, out);
					const slack = camera ? PRESS.slack : CROWD.ringSlack;
					if (p.settled ? far > slack || out > CROWD.stepBack : far < 0.4) p.settled = !p.settled;
					wantX = (out * dx + round * dz) / (d * (far || 1));
					wantZ = (out * dz - round * dx) / (d * (far || 1));
					speed = 0;
					face = toward;
					if (!p.settled) {
						// Off to it: a walk, or a jog from a long way off; and with the fight much too near, they turn and hurry.
						const hurry = out > CROWD.ringSlack + 1;
						speed = hurry ? 3.2 : far > 7 ? 2.7 : CROWD.walkSpeed * 1.5;
						// (Eyes on the fight, if they're only stepping aside or back from it.)
						if (hurry || out < -0.5 || Math.abs(round) > 3) face = null;
					}
					if (speed > 0 && this.tooHot(p, wantX, wantZ, fires)) {
						// (Something's burning in the way: this is as near as that'll let them.)
						speed = 0;
						face = toward;
						p.settled = true;
					}
					// Elbow room: nobody stands in anyone's pocket.
					let px = 0;
					let pz = 0;
					for (const o of this.people) {
						// (Nor on somebody who's sat on the ground, nor on a medic.)
						if (o === p || (o.mood !== "watch" && o.act !== "sit" && o.job !== "medic")) continue;
						const ox = p.x - o.x;
						const oz = p.z - o.z;
						const od = maths.hypot(ox, oz);
						if (od >= CROWD.elbowRoom || od < 1e-4) continue;
						px += (ox / od) * (CROWD.elbowRoom - od) * 2.2;
						pz += (oz / od) * (CROWD.elbowRoom - od) * 2.2;
					}
					if (px !== 0 || pz !== 0) {
						// A shuffle sideways, as well as wherever else they were going.
						wantX = wantX * speed + px;
						wantZ = wantZ * speed + pz;
						speed = Math.min(2, maths.hypot(wantX, wantZ));
						wantX /= speed || 1;
						wantZ /= speed || 1;
					}
				} else if (p.mood === "flee") {
					p.left -= dt;
					// Away from what they're running from, and from a fighter who's near: the nearer, the more. (Nothing near:
					// straight on.)
					const way = this.push;
					way.x = maths.sin(p.heading) * 1e-3;
					way.z = maths.cos(p.heading) * 1e-3;
					awayFrom(p, p.fromX, p.fromZ, FEAR.from, way);
					if (near) awayFrom(p, near.x, near.z, CROWD.scareRange * 1.6, way);
					const l = maths.hypot(way.x, way.z);
					wantX = way.x / l;
					wantZ = way.z / l;
					// (They turn, and then they're off.)
					speed = CROWD.runSpeed * Math.max(0, wantX * maths.sin(p.heading) + wantZ * maths.cos(p.heading));
					// (The curious no further than they need: they want to see.)
					const far = Math.min(nearD, maths.hypot(p.x - p.fromX, p.z - p.fromZ)) > p.ring + CROWD.enough;
					if (p.left <= 0 || (p.nature === "curious" && far)) this.next(p);
				} else if (p.mood === "fright") {
					p.left -= dt;
					const dx = p.x - p.fromX;
					const dz = p.z - p.fromZ;
					const d = maths.hypot(dx, dz) || 1;
					wantX = dx / d;
					wantZ = dz / d;
					speed = this.doing(p)?.backs ?? 0;
					// (Down with their arms over their heads, they don't look.)
					face = p.act === "duck" || p.act === "crouch" ? p.heading : maths.atan2(-dx, -dz);
					if (p.left <= 0) this.next(p);
				} else if (p.mood === "mourn") {
					wantX = p.goalX - p.x;
					wantZ = p.goalZ - p.z;
					const far = maths.hypot(wantX, wantZ);
					wantX /= far || 1;
					wantZ /= far || 1;
					speed = p.act === "kneel" ? 0 : Math.min(p.job ? MEDIC.speed : FEAR.mourn.speed, 0.4 + far * 1.5);
					// (With something in the way of the very spot, about as near them as that will do.)
					const beside = Math.abs(maths.hypot(p.fromX - p.x, p.fromZ - p.z) - FEAR.mourn.beside) < 0.35;
					// (A medic's done once whoever it was has gone.)
					if (p.job && !this.isDown(p.fromX, p.fromZ)) p.left = 0;
					else if (p.act === "kneel") p.left -= dt;
					else if (far < 0.15 || (p.sidestep > 0 && beside)) {
						p.act = "kneel";
						p.left = this.after.range(FEAR.mourn.lasts[0], FEAR.mourn.lasts[1]);
					} else p.goalAge += dt;
					if (p.act === "kneel" || far < 0.5) face = maths.atan2(p.fromX - p.x, p.fromZ - p.z);
					// (That's enough; or they can't get to them. They've no more heart for the fight for a while.)
					if (p.left <= 0 || p.goalAge > 12) {
						p.notice = this.after.range(CROWD.away[0], CROWD.away[1]);
						this.overIt(p, false);
					}
				} else if (p.act === "sit") {
					// Sat where they were put, being seen to: till the fight's coming near, or fire is, or that's enough of it.
					p.left -= dt;
					wantX = wantZ = speed = 0;
					face = p.heading;
					if (p.left <= 0 || nearD < MEDIC.near || nearestTo(p, fires, CROWD.heat)) {
						p.act = null;
						// (They're half way up already.)
						p.tumble = Math.PI / 4;
						this.limpOff(p);
					}
				} else if (p.mood === "hobble") {
					p.goalAge += dt;
					const close = near !== null && nearD < CROWD.scareRange;
					let far = maths.hypot(p.goalX - p.x, p.goalZ - p.z);
					// (The fight has come after them where they were stood, or it has taken them for ever: somewhere else.)
					if ((close && far < 0.8) || p.goalAge > 45) {
						this.limpOff(p);
						far = maths.hypot(p.goalX - p.x, p.goalZ - p.z);
					}
					wantX = (p.goalX - p.x) / (far || 1);
					wantZ = (p.goalZ - p.z) / (far || 1);
					if (near && close && wantX * (near.x - p.x) + wantZ * (near.z - p.z) > 0) {
						// (Never toward it: straight away from it first.)
						wantX = (p.x - near.x) / (nearD || 1);
						wantZ = (p.z - near.z) / (nearD || 1);
						far = nearD;
					}
					// On their feet first; and there, they stay, as they came, looking back at it.
					speed = p.tumble > 0 || far < 0.8 ? 0 : HARM.limp;
					if (speed === 0) face = p.tumble > 0 || !sight ? p.heading : maths.atan2(sight.x - p.x, sight.z - p.z);
				} else if (keepsTo(p.job)) {
					// (A medic's back down by whoever is still sat there.)
					const sat = p.job === "medic" && p.settled ? this.people.find((o) => o.act === "sit") : undefined;
					if (sat) this.kneelBy(p, sat, maths.atan2(p.x - sat.x, p.z - sat.z), MEDIC.beside);
					// At their post, eyes on the fight; or on their way back to it.
					const gx = p.goalX - p.x;
					const gz = p.goalZ - p.z;
					const gd = maths.hypot(gx, gz);
					if (p.settled ? gd > OFFICER.off : gd < OFFICER.near) {
						p.settled = !p.settled;
						p.goalAge = 0;
					}
					const waits = p.settled || threats.some((t) => maths.hypot(t.x - p.goalX, t.z - p.goalZ) < OFFICER.clear);
					p.goalAge = waits ? 0 : p.goalAge + dt;
					if (p.goalAge > OFFICER.tries || (!waits && this.tooHot(p, gx, gz, fires))) {
						p.goalX = p.x;
						p.goalZ = p.z;
					}
					wantX = gx / (gd || 1);
					wantZ = gz / (gd || 1);
					speed = waits ? 0 : Math.min(OFFICER.speed, 0.5 + gd * 1.5);
					if (waits) face = sight ? maths.atan2(sight.x - p.x, sight.z - p.z) : p.heading;
				} else {
					const gx = p.goalX - p.x;
					const gz = p.goalZ - p.z;
					const gd = maths.hypot(gx, gz);
					p.goalAge += dt;
					if (gd < 0.8 || p.goalAge > 14 || this.tooHot(p, gx, gz, fires)) this.newGoal(p);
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
					const l = maths.hypot(wantX, wantZ) || 1;
					wantX /= l;
					wantZ /= l;
				}
				// Turn toward where they're going (or what they're watching), and step.
				const want = face ?? maths.atan2(wantX, wantZ);
				let turn = want - p.heading;
				turn = maths.atan2(maths.sin(turn), maths.cos(turn));
				const most = (p.mood === "flee" ? 9 : p.mood === "hobble" ? 1.5 : 4) * dt;
				p.heading += Math.max(-most, Math.min(most, turn));
				// (Watching, they step the way they mean to go, facing the fight; otherwise the way they face.)
				p.vx = (face === null ? maths.sin(p.heading) : wantX) * speed;
				p.vz = (face === null ? maths.cos(p.heading) : wantZ) * speed;
				p.x += p.vx * dt;
				p.z += p.vz * dt;
				p.stride += speed * dt * 3.2;
			}
			// A banner goes up as its owner comes to watch, and stays up while they shuffle about or back away. It comes down
			// when they run, or want their hands (they hold on to it through a flinch), and in under an awning; and so it
			// does, and there's no cheering, near somebody who's just been killed.
			const quiet = (p.banner > 0 || p.cheer > 0 || p.mood === "watch") && this.hushed(p);
			const slow = maths.hypot(p.vx, p.vz) < CROWD.carries;
			const holds = p.mood === "watch" ? slow : p.act === "flinch" && p.banner > 0.5;
			const up = holds && p.fan >= 0 && !quiet && !this.roofed(p) ? 1 : 0;
			p.banner += Math.max(-2.5 * dt, Math.min(1.3 * dt, up - p.banner));
			if (p.cheer > 0) p.cheer = quiet ? 0 : p.cheer - dt;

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
					else if (p.sidestep <= 0 && maths.hypot(this.push.x, this.push.z) > 1e-4) p.sidestep = 0.9;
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
			if (p.mood !== "fly" && p.mood !== "down" && p.sidestep <= 0) p.sidestep = 0.9;
		}
	}

	/** Is there something burning that way that's too hot to go any nearer to? */
	private tooHot(p: Readonly<Person>, x: number, z: number, fires: readonly Readonly<V>[]): boolean {
		for (const f of fires) {
			const dx = f.x - p.x;
			const dz = f.z - p.z;
			if (Math.abs(f.y - p.y) < 3 && maths.hypot(dx, dz) < CROWD.heat + 0.7 && dx * x + dz * z > 0) return true;
		}
		return false;
	}

	/** What there is near them, for as long as it's there: a shade, a fire, somebody lying where they fell. */
	private lookRound(p: Person, fires: readonly Readonly<V>[]): void {
		if (p.mood !== "fright" && !calm(p.mood)) return;
		const shade = nearestTo(p, this.ghosts, CROWD.haunted);
		if (shade) this.frighten(p, "shade", shade.x, shade.z, true);
		const fire = nearestTo(p, fires, CROWD.heat);
		if (fire) this.frighten(p, "fire", fire.x, fire.z, true);
		if (p.shock > 0 || p.mood === "mourn" || p.job === "medic") return;
		for (const b of this.bodies) {
			const d = maths.hypot(b.x - p.x, b.z - p.z);
			if (b.hush > 0 && d < CROWD.horror) this.frighten(p, "death", b.x, b.z, d < CROWD.horror * FEAR.near);
		}
	}

	/**
	 * The dead, a tick on: somebody near, if there's anyone with nothing worse to think about, goes over to them once the
	 * fight has moved off, and then perhaps somebody else. (Not the hurt: they get up again by themselves.)
	 */
	private mourn(dt: number, threats: readonly Threat[]): void {
		const M = FEAR.mourn;
		for (let n = this.bodies.length - 1; n >= 0; n--) {
			const b = this.bodies[n] as (typeof this.bodies)[number];
			b.age += dt;
			b.hush -= dt;
			b.next -= dt;
			if (b.hush <= 0 && (b.mourners <= 0 || b.age > M.till)) this.bodies.splice(n, 1);
			if (b.mourners <= 0 || b.next > 0 || b.age > M.till) continue;
			if (threats.some((t) => maths.hypot(t.x - b.x, t.z - b.z) < M.clear)) continue;
			let who: Person | null = null;
			let nearest: number = M.from;
			for (const p of this.people) {
				const medic = p.job === "medic";
				if (p.haunt || (p.job && !medic) || p.nature === "nervous" || (p.mood !== "walk" && p.mood !== "watch"))
					continue;
				// (A medic before anybody who isn't a good deal nearer, and from further off.)
				const d = maths.hypot(p.x - b.x, p.z - b.z) / (medic ? MEDIC.reach : 1);
				if (d >= nearest) continue;
				nearest = d;
				who = p;
			}
			if (!who) continue;
			b.mourners--;
			b.next = this.after.range(M.next[0], M.next[1]);
			// To the side of them they come from (or round from it, if there's someone there).
			let way = maths.atan2(who.x - b.x, who.z - b.z);
			for (const o of this.people) {
				if (o.mood !== "mourn" || o.fromX !== b.x || o.fromZ !== b.z) continue;
				const there = way - maths.atan2(o.goalX - b.x, o.goalZ - b.z);
				const off = maths.atan2(maths.sin(there), maths.cos(there));
				if (Math.abs(off) < 1.2) way += Math.sign(off || 1) * 1.2 - off;
			}
			this.kneelBy(who, b, way, M.beside);
		}
	}

	/** Over to somebody who's down there, to that side of them and so far off, and onto a knee. */
	private kneelBy(who: Person, { x, z }: Readonly<{ x: number; z: number }>, way: number, beside: number): void {
		who.mood = "mourn";
		who.why = "death";
		who.act = null;
		who.near = true;
		who.step = 0;
		who.left = 1;
		who.settled = false;
		who.fromX = x;
		who.fromZ = z;
		who.goalX = x + maths.sin(way) * beside;
		who.goalZ = z + maths.cos(way) * beside;
		who.goalAge = 0;
	}

	/** Is there somebody lying there who won't get up, or sat there hurt? */
	private isDown(x: number, z: number): boolean {
		return this.people.some((o) => (o.mood === "dead" || o.act === "sit") && maths.hypot(o.x - x, o.z - z) < 0.6);
	}

	/**
	 * How far off there's a clear view of the fight, each way round it: as far as a building, or the block's wall. One
	 * that's up on a roof is seen from the street round it, no nearer than a few steps from the foot of its wall.
	 */
	private viewsOf(sight: Readonly<{ x: number; y: number; z: number }>): void {
		this.viewsIn = 0.4;
		const reach = this.halfSize - 0.8;
		const under = this.roofOf(sight);
		for (let n = 0; n < PLACES.ways; n++) {
			const way = (n / PLACES.ways) * 2 * Math.PI;
			let far = 0;
			let foot = 0;
			while (far < CROWD.ring[1] + 4) {
				const x = sight.x + maths.sin(way) * (far + 0.5);
				const z = sight.z + maths.cos(way) * (far + 0.5);
				if (Math.abs(x) > reach || Math.abs(z) > reach || this.indoors(x, z, 0.5, under)) break;
				far += 0.5;
				if (under && within(under, x, z, PLACES.offWalls)) foot = far;
			}
			const view = far - PLACES.offWalls;
			this.foots[n] = foot;
			this.views[n] = view > foot ? view : 0;
		}
	}

	private wayOf(way: number): number {
		const n = Math.round((way / (2 * Math.PI)) * PLACES.ways);
		return ((n % PLACES.ways) + PLACES.ways) % PLACES.ways;
	}

	private viewAt(way: number): number {
		return this.views[this.wayOf(way)] ?? 0;
	}

	/** They stop to watch, from wherever there's a place for them near where they are. */
	private watch(p: Person): void {
		p.mood = "watch";
		p.settled = false;
		p.way = Number.NaN;
		p.looks = 0;
	}

	/** Somewhere to watch from: where they are now, if there's nowhere a good deal better (see PLACES). */
	private findPlace(p: Person, sight: Readonly<{ x: number; z: number }>): void {
		p.looks = PLACES.again[0] + (PLACES.again[1] - PLACES.again[0]) * ((p.look % 100) / 100);
		const here = maths.atan2(p.x - sight.x, p.z - sight.z);
		const shut = p.job ? PRESS.behind : PLACES.behind;
		const worth = (way: number): number => {
			if (this.viewAt(way) < PLACES.least) return -9;
			let room: number = PLACES.room;
			for (const o of this.people)
				if (o !== p && !(p.job && o.job) && o.mood === "watch" && Number.isFinite(o.way))
					room = Math.min(room, Math.abs(angleTo(o.way, way)));
			const behind = 0.5 + 0.5 * maths.cos(angleTo(way, this.back));
			return room / PLACES.room - PLACES.far * Math.abs(angleTo(way, here)) - shut * behind;
		};
		// (Newly come, they've no place yet: from where they are.)
		if (!Number.isFinite(p.way)) p.way = here;
		let best = worth(p.way) + PLACES.better;
		for (let n = 0; n < PLACES.ways; n++) {
			const way = (n / PLACES.ways) * 2 * Math.PI;
			const w = worth(way);
			if (w <= best) continue;
			best = w;
			p.way = way;
		}
	}

	private newGoal(p: Person): void {
		// (The police have only the one: back to their post. And so does a medic: where they were last wanted.)
		p.goalAge = 0;
		if (keepsTo(p.job)) return;
		const goal = this.somewhere();
		p.goalX = goal.x;
		p.goalZ = goal.z;
	}
}
