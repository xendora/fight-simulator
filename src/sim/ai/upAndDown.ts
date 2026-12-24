import type { StructureDef } from "../../content/city";
import * as maths from "../../maths";
import type { Destruction } from "../destruction";
import { type FighterState, fullJumpTicks } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Rng } from "../rng";
import type { Vec3 } from "../vec";
import { type Leg, type Place, Ways } from "./ways";

/**
 * Getting at somebody who's on another level: upstairs, up on a roof, or down in the street from one. By the stairs, or
 * the quick way, up the outside of a building and in through its wall at them, or out through it; and off a roof, down on
 * top of them.
 */
export const LEVELS = {
	/** They're on another level from so much further up or down than it is (metres). */
	gap: 2.2,
	/** ...and nearer than this, on some stairs or by them, they're near enough to be fought. */
	near: 1.6,
	/** How often it asks the way again, for where they've got to since (ticks). */
	asks: 12,
	/**
	 * They've gone up on a roof: it gives them so long to come down again (ticks), well out from the wall where it can see
	 * them (metres), going round sideways at a stroll (a share of the stick), before it goes up after them; at more of a
	 * walk, if there's no wall to go up from there.
	 */
	waits: [40, 100],
	out: 4.5,
	strolls: 0.4,
	walks: 0.9,
	/** ...by the nearest of that building's walls, if there's a clear way to the foot of one no further off than this. */
	climbs: 14,
	/**
	 * With a wall between and a storey or more: how often it goes through that at them, and not round by the stairs, by how
	 * keen it is (`least` + `keen` × its aggression); from no further inside it than so far, nor with further than so far to
	 * go for it (metres).
	 */
	through: { least: 0.25, keen: 0.6, deep: 5.5, far: 16 },
	/**
	 * A wall's gone up from so far out from the foot of it, so far from its corners, and from the middle of a door; and
	 * straight across from it if there's wall there all the way up, or else so far along from that (metres).
	 */
	foot: { off: 0.75, corner: 0.9, door: 1.7, along: [0, 1.6, -1.6, 3.2, -3.2] },
	/**
	 * Off a roof: a stomp from right by them (or through it, right over them); a leap, with a blow at the end of it, or as
	 * often a stomp (`stomps`), from further across; and from further yet a glide and a swoop, up to so far. It's at the
	 * edge of it from so near that (metres).
	 */
	over: 0.8,
	leaps: [2.2, 6.5],
	stomps: 0.45,
	swoops: 13,
	edge: 0.9,
	/**
	 * Up on one without them (gone up of its own accord, or they've been knocked off it), it's straight down on them; or so
	 * often, it stands there to be come after, for so long if they don't (ticks), that far in from the edge (metres). Seen
	 * to be on their way up (so far off the ground), they're waited for.
	 */
	calls: 0.5,
	stays: [150, 240],
	back: 2.2,
	coming: 1,
	/** Something's in its way when it's got no further for so long (ticks): a hop over it, and then through it. */
	held: { hop: 14, through: 60 },
	/**
	 * A jump up through a hole that has come to nothing so often, there's somebody in the way of it, or something: it keeps
	 * out from under there for so long (ticks).
	 */
	bumps: { most: 2, out: 90 },
	/** Whatever it's about, it has given it up after so long (ticks). */
	most: 420,
} as const;

/** What it does next about it: a tick's buttons, or something to come down on them with. */
export type NextLevel = InputFrame | "stomp" | "leap" | "swoop";

export interface LevelsAsked {
	self: Readonly<FighterState>;
	/** Where they were when they were last seen, whether they were on something there, and whether they had been put down. */
	seen: { readonly pos: Readonly<Vec3>; readonly grounded: boolean };
	down: boolean;
	tick: number;
	/** Can it tear through something now? And how keen it is (0 to 1). */
	tears: boolean;
	keen: number;
}

/** Where a building's gone up from: the foot of a wall of it, and the way into that. */
export interface Foot {
	structure: number;
	at: { x: number; z: number };
	x: number;
	z: number;
}

/** What it's in the middle of. */
type Plan =
	/** Up on a roof (since `up`), for so long; and down on them from there. */
	| { kind: "roof"; since: number; foot: Foot; hop: number; up: number; stays: number }
	/** Up the outside of a building, and in at them through its wall. */
	| { kind: "in"; since: number; foot: Foot; hop: number; floor: number }
	/** Up through a hole in the floor over it, to stand there; or down through one in the floor it's on. */
	| { kind: "jump"; since: number; crouch: number; from: { readonly x: number; readonly z: number }; to: Vec3 }
	| { kind: "drop"; since: number; x: number; z: number; from: number };

export class UpAndDown {
	/** What it's doing, for whoever's watching it think. */
	note = "";
	private readonly ways: Ways;
	private plan: Plan | null = null;
	/** Where they were when it last asked the way, and when that was. */
	private goal: Vec3 | null = null;
	private askedAt = 0;
	/** Since when they've been on another level than it (-1: they aren't), and what it has made up its mind to do about that. */
	private since = -1;
	private waits = 0;
	private round = 1;
	private through = false;
	/** ...with no other way to them there. */
	private only = false;
	/** How many jumps up through a hole have come to nothing, one after another; and since when it's keeping out for that. */
	private bumps = 0;
	private out = Number.NEGATIVE_INFINITY;
	/** Where it has got to and since when, going somewhere; and when it last looked. */
	private readonly at = { x: 0, z: 0, since: 0, asked: 0 };

	constructor(
		private readonly world:
			| {
					readonly destruction?: Destruction | null;
					readonly arena?: { readonly halfSize: number };
					solidAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number;
			  }
			| undefined,
		private readonly rng: Rng,
	) {
		this.ways = new Ways(world);
	}

	/** Is it in the middle of something that nothing else ought to be started in? */
	get busy(): boolean {
		return this.plan !== null;
	}

	/** Knocked out of whatever it was about. */
	stop(): void {
		this.plan = null;
	}

	/** Where somebody is (see `Ways.where`). */
	where(p: Readonly<Vec3>): Place {
		return this.ways.where(p);
	}

	/** Is somebody on a flight of stairs there? */
	onStairs(p: Readonly<Vec3>): boolean {
		const d = this.world?.destruction;
		const flight = d?.flightAt(p.x, p.y, p.z);
		return !!d && !!flight && d.canClimb(flight) && p.y > flight.foot.y + 0.2;
	}

	/**
	 * The nearest wall there is to go up for the roof of it, no further off than so far nor higher than so much, with a clear
	 * way to it, both of them out in the street, and them not to be there first (`hurry`: so much nearer to it than they
	 * are). Null: there's none.
	 */
	wallBy(from: Readonly<Vec3>, them: Readonly<Vec3>, within: number, high: number, hurry: number): Foot | null {
		if (this.ways.where(from).structure >= 0 || this.ways.where(them).structure >= 0) return null;
		let best: Foot | null = null;
		let least = within;
		for (const [i, s] of (this.world?.destruction?.structures ?? []).entries()) {
			if (s.open || s.grid.wallTop > high) continue;
			const foot = this.wallOf(i, from, least);
			if (!foot) continue;
			const far = maths.hypot(foot.at.x - from.x, foot.at.z - from.z);
			if (maths.hypot(foot.at.x - them.x, foot.at.z - them.z) < far + hurry) continue;
			least = far;
			best = foot;
		}
		return best;
	}

	/** The nearest of a building's walls there is to go up, with a clear way to the foot of it, no further off than so far. */
	private wallOf(structure: number, from: Readonly<Vec3>, within: number): Foot | null {
		const s = this.world?.destruction?.structures[structure];
		if (!s) return null;
		let best: Foot | null = null;
		let least = within;
		for (const [x, z] of WAYS_IN) {
			// (Only the sides of it that they're out in front of.)
			if ((from.x - s.center.x) * x + (from.z - s.center.z) * z > -(x === 0 ? s.size.z : s.size.x) / 2) continue;
			for (const by of LEVELS.foot.along) {
				const foot = footOf(s, structure, x, z, { x: from.x + z * by, z: from.z + x * by });
				const far = maths.hypot(foot.at.x - from.x, foot.at.z - from.z);
				if (far >= least || !this.free(foot.at, structure) || !this.goesUp(s, foot)) continue;
				const way = towards(from, foot.at);
				if (far > 0.5 && (this.world?.solidAlong(from, way.moveX, way.moveZ, far) ?? far) < far - 0.1) continue;
				least = far;
				best = foot;
				break;
			}
		}
		return best;
	}

	/** Is there wall there all the way up, or has it been broken open? */
	private goesUp(s: Readonly<StructureDef>, foot: Foot): boolean {
		for (let y = s.grid.wallTop - 1.6; y > -0.5; y -= 1.4)
			if ((this.world?.solidAlong({ ...foot.at, y }, foot.x, foot.z, 2) ?? 0) > 1.6) return false;
		return true;
	}

	/** Up that wall, and down on them from the roof over it. */
	toRoof(tick: number, foot: Foot): void {
		this.plan = { kind: "roof", since: tick, foot, hop: -100, up: -1, stays: this.howLong() };
	}

	/** How long it stands on a roof to be come after (0: it's straight down on them). */
	private howLong(): number {
		return this.rng.chance(LEVELS.calls) ? this.rng.int(...LEVELS.stays) : 0;
	}

	/** What to do this tick about where they are; null if that's nothing out of the ordinary. */
	next(o: LevelsAsked): NextLevel | null {
		const { self, seen, tick } = o;
		if (this.plan) {
			const on = tick - this.plan.since > LEVELS.most ? null : this.goOn(this.plan, o);
			if (on) return on;
			this.plan = null;
		}
		const up = seen.pos.y - self.pos.y;
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		const their = makeInput(dx / d, dz / d, 0);
		if (!self.grounded) {
			// On a wall, or in the air below them: keep pushing their way.
			if (self.wallRun || up > LEVELS.gap) {
				this.note = "climb";
				return their;
			}
			// Falling, with them well below and some way off: glide.
			if (self.vel.y < -1 && up < -LEVELS.gap && d > 4) {
				this.note = "glide";
				return makeInput(their.moveX, their.moveZ, Button.Jump);
			}
			return null;
		}
		const mine = this.ways.where(self.pos);
		const theirs = this.ways.where(seen.pos);
		const apart = Math.abs(up) > LEVELS.gap;
		// (The same building, and another storey of it; or a way up the stairs between. Hard by each other there, it's a fight.)
		const stairs =
			mine.structure >= 0 &&
			mine.structure === theirs.structure &&
			!mine.roof &&
			!theirs.roof &&
			(mine.storey !== theirs.storey || Math.abs(up) > 0.6) &&
			maths.hypot(d, up) > LEVELS.near;
		// (Someone in the air is on their way to somewhere: it waits to see where.)
		if ((!apart && !stairs) || (!seen.grounded && !apart)) {
			this.since = -1;
			return null;
		}
		if (this.since < 0) {
			this.since = tick;
			this.waits = this.rng.int(...LEVELS.waits);
			this.round = this.rng.chance(0.5) ? 1 : -1;
			this.through = this.rng.chance(LEVELS.through.least + LEVELS.through.keen * o.keen);
			this.only = false;
		}
		if (mine.roof) {
			if (this.since === tick) {
				// (They're off it, and it isn't: down after them, or it waits for them there.)
				this.plan = {
					kind: "roof",
					since: tick,
					foot: nowhere(mine.structure),
					hop: -100,
					up: tick,
					stays: this.howLong(),
				};
				return this.goOn(this.plan, o);
			}
			return this.offRoof(o, mine, theirs, d, their);
		}
		if (this.through && apart) {
			const quick = this.throughFloor(o, mine, theirs, d, their) ?? (o.tears ? this.quickWay(o, mine, theirs) : null);
			if (quick) return quick;
		}
		// (Or they're in the air over the street, coming down from one: it keeps out from under them.)
		const over = up > LEVELS.gap && !seen.grounded && theirs.structure < 0;
		if (theirs.roof || over) return this.toThemUp(o, mine, theirs, d, their);
		if (up > 0 && tick - this.out < LEVELS.bumps.out) return this.lookUp(o, d, their, LEVELS.strolls);
		const way = this.byTheWay(o, their);
		if (way || !apart) return way;
		// (There's no way there on foot: from in there, with the stairs gone, it's out by the door and up the outside; or down
		// through the floor.)
		if (theirs.structure >= 0) {
			this.through = true;
			this.only = true;
			if (up < 0) return this.throughFloor(o, mine, theirs, d, their) ?? this.straightAt(o, up, d, their);
			const out = mine.structure >= 0 ? this.walk(o, this.ways.leg(self.pos, null), their) : null;
			if (out) return out;
			if (mine.structure < 0 && !o.tears) return this.lookUp(o, d, their, LEVELS.strolls);
		}
		return this.straightAt(o, up, d, their);
	}

	/** On with what it's in the middle of; null once that's over, or come to nothing. */
	private goOn(plan: Plan, o: LevelsAsked): NextLevel | null {
		const { self, seen, tick } = o;
		switch (plan.kind) {
			case "drop": {
				// (Down the middle of the hole, not into the side of it. With something stuck in it: through that as well.)
				this.note = "down through the floor";
				if (self.grounded && self.pos.y < plan.from - 1) return null;
				if (self.grounded && this.held(self, tick) > LEVELS.held.hop) return "stomp";
				return maths.hypot(plan.x - self.pos.x, plan.z - self.pos.z) > 0.15 ? towards(self.pos, plan) : NEUTRAL;
			}
			case "jump": {
				const t = tick - plan.since;
				this.note = "up through the floor";
				if (t < plan.crouch) {
					// (Right under the middle of it by the time it's off: there's hardly a hand's breadth to spare in one.)
					const way = towards(self.pos, plan.from);
					const off = Math.min(1, 4 * maths.hypot(plan.from.x - self.pos.x, plan.from.z - self.pos.z));
					return makeInput(way.moveX * off, way.moveZ * off, Button.Jump);
				}
				if (self.grounded && t > plan.crouch + 3) {
					this.bumps = self.pos.y < plan.to.y - 1 ? this.bumps + 1 : 0;
					if (this.bumps >= LEVELS.bumps.most) {
						this.bumps = 0;
						this.out = tick;
					}
					return null;
				}
				const over = self.pos.y > plan.to.y + 0.1;
				return over ? towards(self.pos, plan.to) : NEUTRAL;
			}
			case "in": {
				this.note = "in at them";
				if (self.grounded) return this.ontoWall(plan, self, tick);
				// As high as their floor: through it.
				if (self.pos.y < plan.floor + 0.15) return makeInput(plan.foot.x, plan.foot.z, 0);
				this.plan = null;
				const way = towards(self.pos, seen.pos);
				return o.tears && self.pos.y < plan.floor + 1.6 ? makeInput(way.moveX, way.moveZ, Button.Tear) : way;
			}
			case "roof": {
				this.note = "roof";
				const at = this.ways.where(self.pos);
				if (!self.grounded || !at.roof) {
					// At the wall, up it and over the top; and once it's over it, down onto the middle of it.
					if (self.grounded) return plan.up >= 0 ? null : this.ontoWall(plan, self, tick);
					const s = this.world?.destruction?.structures[plan.foot.structure];
					if (!s || self.pos.y < s.grid.wallTop) return makeInput(plan.foot.x, plan.foot.z, 0);
					const [dx, dz] = [self.pos.x - s.center.x, self.pos.z - s.center.z];
					const in2 = Math.min(s.size.x / 2 - Math.abs(dx), s.size.z / 2 - Math.abs(dz));
					return in2 > LEVELS.back / 2 ? NEUTRAL : towards(self.pos, s.center);
				}
				if (plan.up < 0) plan.up = tick;
				const theirs = this.ways.where(seen.pos);
				if (theirs.roof) return null;
				// (Up there to be come after: it stands back from the edge to give them the room.)
				const s = this.world?.destruction?.structures[at.structure];
				const way = towards(self.pos, seen.pos);
				const coming = plan.stays > 0 && !o.down && !seen.grounded && seen.pos.y > LEVELS.coming;
				if (s && (tick - plan.up < plan.stays || coming)) {
					this.note = "up here";
					const by = toEdge(s, self.pos, way.moveX, way.moveZ);
					return by < LEVELS.back - 0.4 ? makeInput(-way.moveX, -way.moveZ, 0) : by > LEVELS.back + 1 ? way : NEUTRAL;
				}
				const d = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) || 1;
				return this.offRoof(o, at, theirs, d, way);
			}
		}
	}

	/** To the foot of a wall and up it: a hop as it's reached (two ticks of Jump, and let go), and pushing on into it. */
	private ontoWall(plan: { foot: Foot; hop: number }, self: Readonly<FighterState>, tick: number): InputFrame {
		const { at, x, z } = plan.foot;
		const [dx, dz] = [at.x - self.pos.x, at.z - self.pos.z];
		// (Across from it, and near enough: how far it still is along the wall, and out from it.)
		const along = Math.abs(dx * z - dz * x);
		const out = dx * x + dz * z;
		if (along > 0.5 || out > 0.6) return towards(self.pos, at);
		if (tick - plan.hop > 30) plan.hop = tick;
		return makeInput(x, z, tick - plan.hop < 2 ? Button.Jump : 0);
	}

	/** Up on a roof and they're not: to the edge of it their way, and down on them. */
	private offRoof(o: LevelsAsked, mine: Place, theirs: Place, d: number, their: InputFrame): NextLevel {
		const { self, seen } = o;
		this.note = "descend";
		const s = this.world?.destruction?.structures[mine.structure];
		if (!s) return their;
		if (theirs.structure === mine.structure && !theirs.roof) {
			// Right under it, indoors: over them, and down on them through it.
			this.note = "through the roof";
			return d < LEVELS.over ? "stomp" : their;
		}
		// (They're indoors: off it by that building's door, and in after them.)
		const door = theirs.structure >= 0 && !theirs.roof ? this.world?.destruction?.structures[theirs.structure] : null;
		const in2 = door?.inside?.door;
		const to = in2 ? { x: in2.x + in2.nx * 2, z: in2.z + in2.nz * 2 } : seen.pos;
		const way = towards(self.pos, to);
		if (toEdge(s, self.pos, way.moveX, way.moveZ) > LEVELS.edge || in2) return way;
		const [near, far] = LEVELS.leaps;
		if (d < near || (d < far && this.rng.chance(LEVELS.stomps))) return "stomp";
		return d < far ? "leap" : d < LEVELS.swoops ? "swoop" : way;
	}

	/** They're up on a roof. A moment for them to come down again, out where it can see them; and then up after them. */
	private toThemUp(o: LevelsAsked, mine: Place, theirs: Place, d: number, their: InputFrame): InputFrame {
		const { self, seen, tick } = o;
		if (mine.structure >= 0) {
			const out = this.follow(o, this.ways.leg(self.pos, null));
			if (out) return out;
		}
		const waited = tick - this.since;
		if (theirs.roof && (waited >= this.waits || o.down)) {
			// (With no wall left to go up, it waits a while more; and then it's by whatever way there is.)
			const look = waited % LEVELS.asks === 0 || o.down;
			const foot = look && mine.structure < 0 ? this.wallOf(theirs.structure, self.pos, LEVELS.climbs) : null;
			if (foot) {
				this.plan = { kind: "roof", since: tick, foot, hop: -100, up: -1, stays: 0 };
				return this.goOn(this.plan, o) as InputFrame;
			}
			if (waited > LEVELS.most) return this.straightAt(o, seen.pos.y - self.pos.y, d, their);
		}
		return this.lookUp(o, d, their, theirs.roof && waited >= this.waits ? LEVELS.walks : LEVELS.strolls);
	}

	/** Out from under them, where it can see them, going round sideways at that pace. */
	private lookUp({ self }: LevelsAsked, d: number, their: InputFrame, pace: number): InputFrame {
		this.note = "look up";
		const [x, z] = [their.moveX, their.moveZ];
		const room = this.world?.solidAlong(self.pos, -x, -z, 2) ?? 2;
		if (d < LEVELS.out && room > 1.2) return makeInput(-x, -z, 0);
		return makeInput(-z * pace * this.round, x * pace * this.round, 0);
	}

	/** Upstairs from them, in the same building: over them, and down on them through the floor. Null if there's no call for that. */
	private throughFloor(o: LevelsAsked, mine: Place, theirs: Place, d: number, their: InputFrame): NextLevel | null {
		if (mine.structure < 0 || mine.structure !== theirs.structure || mine.storey <= theirs.storey) return null;
		if (!o.seen.grounded) return null;
		this.note = "through the floor";
		if (d < LEVELS.over) return "stomp";
		if (this.held(o.self, o.tick) < LEVELS.held.hop) return their;
		// (There's a wall between up here: by the stairs, then, if there are any.)
		this.through = false;
		return null;
	}

	/** Through the wall between: out of it at them, or up the outside of it and in. Null if there's no call for that. */
	private quickWay(o: LevelsAsked, mine: Place, theirs: Place): InputFrame | null {
		const { self, seen, tick } = o;
		const structures = this.world?.destruction?.structures;
		if (!structures) return null;
		if (mine.storey > 0 && mine.structure >= 0 && (theirs.structure !== mine.structure || theirs.roof)) {
			// Upstairs, and they're out in the street: out at them. (Or up on the roof over it: out, and up the outside.)
			const s = structures[mine.structure] as StructureDef;
			const way = theirs.roof ? nearestSide(s, self.pos) : towards(self.pos, seen.pos);
			if (toEdge(s, self.pos, way.moveX, way.moveZ) > LEVELS.through.deep) return null;
			this.note = "out at them";
			this.through = false;
			return makeInput(way.moveX, way.moveZ, Button.Tear);
		}
		if (mine.structure >= 0 || theirs.structure < 0 || theirs.storey === 0 || theirs.roof) return null;
		// In the street, and they're upstairs: the wall they're nearest to of those that are nearest to it.
		const s = structures[theirs.structure] as StructureDef;
		const { center: c, size, inside } = s;
		let best: Foot | null = null;
		let least = Number.POSITIVE_INFINITY;
		for (const [x, z] of WAYS_IN) {
			const half = x === 0 ? size.z / 2 : size.x / 2;
			const across = (seen.pos.x - c.x) * x + (seen.pos.z - c.z) * z;
			const deep = across + half;
			if (deep > LEVELS.through.deep && !this.only) continue;
			const foot = footOf(s, theirs.structure, x, z, seen.pos);
			if (!this.free(foot.at, theirs.structure)) continue;
			const far = maths.hypot(foot.at.x - self.pos.x, foot.at.z - self.pos.z);
			// (Round a corner of it it's further than it looks.)
			const behind = (self.pos.x - c.x) * x + (self.pos.z - c.z) * z > -half;
			const cost = far + deep + (behind ? 6 : 0);
			if (cost >= least) continue;
			least = cost;
			best = foot;
		}
		this.through = false;
		if (!best || (least > LEVELS.through.far && !this.only)) return null;
		this.plan = { kind: "in", since: tick, foot: best, hop: -100, floor: inside?.floors[theirs.storey] ?? 0 };
		return this.goOn(this.plan, o) as InputFrame;
	}

	/** Is it street there, with no other building on it and the block's walls not too near? */
	private free(p: { x: number; z: number }, but: number): boolean {
		const edge = (this.world?.arena?.halfSize ?? 30) - 0.6;
		if (Math.max(Math.abs(p.x), Math.abs(p.z)) > edge) return false;
		return !(this.world?.destruction?.structures ?? []).some(
			(s, i) =>
				i !== but && Math.abs(p.x - s.center.x) < s.size.x / 2 + 0.6 && Math.abs(p.z - s.center.z) < s.size.z / 2 + 0.6,
		);
	}

	/** By the doors and the stairs. */
	private byTheWay(o: LevelsAsked, their: InputFrame): InputFrame | null {
		const { self, seen, tick } = o;
		// (It goes on to where they were when it last asked, for a moment: it's a good deal to work out.)
		if (!this.goal || tick - this.askedAt >= LEVELS.asks || tick < this.askedAt) {
			this.goal = { ...seen.pos };
			this.askedAt = tick;
		}
		return this.walk(o, this.ways.leg(self.pos, this.goal), their);
	}

	/** Along the next stretch of the way, and over whatever's in the way of it that isn't part of the building, or through it. */
	private walk(o: LevelsAsked, leg: Leg | null, their: InputFrame): InputFrame | null {
		const { self, tick } = o;
		const way = this.follow(o, leg);
		if (!way || this.plan) return way;
		const held = this.held(self, tick);
		if (held < LEVELS.held.hop) return way;
		if (held < LEVELS.held.through) return hop(way, tick);
		this.note = "unstick";
		return makeInput(their.moveX, their.moveZ, o.tears ? Button.Tear : Button.Jump);
	}

	/** Along the next stretch of the way. */
	private follow(o: LevelsAsked, leg: Leg | null): InputFrame | null {
		if (!leg) return null;
		const { self, tick } = o;
		this.note = `by ${leg.by}`;
		if (leg.by === "jump") {
			const high = Math.min(self.def.jumpHeight, leg.y - self.pos.y + 0.6);
			const crouch = Math.ceil((high / self.def.jumpHeight) * fullJumpTicks(self.def));
			const { x, y, z, from = self.pos } = leg;
			this.plan = { kind: "jump", since: tick, crouch, from: { x: from.x, z: from.z }, to: { x, y, z } };
			return makeInput(0, 0, Button.Jump);
		}
		if (leg.by === "drop") this.plan = { kind: "drop", since: tick, x: leg.x, z: leg.z, from: self.pos.y };
		return towards(self.pos, leg);
	}

	/** With no other way of getting there: straight at them, up whatever wall that comes to, or off the edge; and through, if it's stuck. */
	private straightAt(o: LevelsAsked, up: number, d: number, their: InputFrame): InputFrame {
		const { self, seen, tick } = o;
		const { moveX: x, moveZ: z } = their;
		const held = up > 0 || d > 1 ? this.held(self, tick) : 0;
		if (held >= LEVELS.held.through) {
			this.note = "unstick";
			return makeInput(x, z, o.tears ? Button.Tear : Button.Jump);
		}
		if (up > 0) {
			this.note = "climb";
			// At the wall (or under them, or with something low in the way): a hop, and keep pushing.
			const atWall = this.world ? this.world.solidAlong(self.pos, x, z, 2) < 1.1 : d < 2;
			return atWall || d < 1.5 || held >= LEVELS.held.hop ? hop(their, tick) : makeInput(x, z, 0);
		}
		this.note = "descend";
		// (Right over them, with a floor between, there's no way down to them from here: out through the wall.)
		if (d > 1 || !seen.grounded) return their;
		return makeInput(maths.sin(self.facing), maths.cos(self.facing), o.tears ? Button.Tear : 0);
	}

	/** How long it has got no further, asked every tick that it's going somewhere (ticks). */
	private held(self: Readonly<FighterState>, tick: number): number {
		const at = this.at;
		const { x, z } = self.pos;
		if (tick - at.asked > 3 || maths.hypot(x - at.x, z - at.z) > 0.3) Object.assign(at, { x, z, since: tick });
		at.asked = tick;
		return tick - at.since;
	}
}

/** Going that way, off the ground: two ticks of Jump, and let go. */
const hop = (way: InputFrame, tick: number): InputFrame =>
	makeInput(way.moveX, way.moveZ, tick % 30 < 2 ? Button.Jump : 0);

/** The ways into a building, square to its walls. */
const WAYS_IN = [
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1],
] as const;

/** Up on a building's roof already, there's no wall of it to go up. */
const nowhere = (structure: number): Foot => ({ structure, at: { x: 0, z: 0 }, x: 0, z: 0 });

/** The stick all the way over to somewhere. */
function towards(from: Readonly<Vec3>, to: { readonly x: number; readonly z: number }): InputFrame {
	const x = to.x - from.x;
	const z = to.z - from.z;
	const d = maths.hypot(x, z) || 1;
	return makeInput(x / d, z / d, 0);
}

/** The way to the side of a building that's nearest from somewhere in it. */
function nearestSide(s: Readonly<StructureDef>, from: Readonly<Vec3>): InputFrame {
	const [x, z] = [from.x - s.center.x, from.z - s.center.z];
	const alongX = s.size.x / 2 - Math.abs(x) < s.size.z / 2 - Math.abs(z);
	return alongX ? makeInput(x < 0 ? -1 : 1, 0, 0) : makeInput(0, z < 0 ? -1 : 1, 0);
}

/** How far it is from somewhere on a building to the edge of it, that way (metres). */
function toEdge(s: Readonly<StructureDef>, from: Readonly<Vec3>, x: number, z: number): number {
	const along = (at: number, middle: number, half: number, by: number) =>
		Math.abs(by) < 1e-6 ? Number.POSITIVE_INFINITY : (half * Math.sign(by) - (at - middle)) / by;
	return Math.max(0, Math.min(along(from.x, s.center.x, s.size.x / 2, x), along(from.z, s.center.z, s.size.z / 2, z)));
}

/** The foot of a building's wall on one side of it (`x`, `z`: the way in), straight across from somewhere; not at a corner, nor its door. */
function footOf(
	s: Readonly<StructureDef>,
	structure: number,
	x: number,
	z: number,
	from: { readonly x: number; readonly z: number },
): Foot {
	const { center: c, size, inside } = s;
	const { corner, door, off } = LEVELS.foot;
	const [half, long] = x === 0 ? [size.z / 2, size.x / 2] : [size.x / 2, size.z / 2];
	let at = x === 0 ? from.x - c.x : from.z - c.z;
	const hole = inside?.door;
	if (hole && hole.nx === -x && hole.nz === -z) {
		const by = x === 0 ? hole.x - c.x : hole.z - c.z;
		if (Math.abs(at - by) < door) {
			const side = at < by ? -1 : 1;
			at = by + side * door;
			if (Math.abs(at) > long - corner) at = by - side * door;
		}
	}
	at = Math.max(corner - long, Math.min(long - corner, at));
	const out = half + off;
	return {
		structure,
		at: x === 0 ? { x: c.x + at, z: c.z - z * out } : { x: c.x - x * out, z: c.z + at },
		x,
		z,
	};
}
