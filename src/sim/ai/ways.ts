import type { StructureDef } from "../../content/city";
import { alongFlight, type Flight, runOf, upWay } from "../../content/stairs";
import * as maths from "../../maths";
import { type Destruction, INTACT } from "../destruction";
import type { Vec3 } from "../vec";

/**
 * The way through a building on foot: in at its door, or wherever there's a hole in its walls, from room to room by the
 * doorways, and up and down its stairs; and where those have gone, down through a hole in the floor, or up through one with
 * a jump. It goes by what's standing at the time, as anybody can see it is, and by nothing else: cars, furniture and
 * whoever's about are for whoever's walking to get round.
 *
 * Each building is laid out in squares, a storey at a time, with a little of the street round it. How far each square is
 * from where they want to be is worked out once, and again when that's another square, or something has broken.
 */
export const WAYS = {
	/**
	 * How big a square is, how near anything solid the middle of a body can be and still walk by it, and how near it can be
	 * at all: so that a wall's never thinner than a square (metres).
	 */
	cell: 0.4,
	clear: 0.44,
	touch: 0.12,
	/** How much of the street round a building goes with it. */
	round: 2.4,
	/**
	 * A doorway is hardly wider than a body, so it's gone through down the middle of it: from so far in front of the wall
	 * to so far behind; and somebody no further off that line than this is on it.
	 */
	door: 0.85,
	line: 0.16,
	/**
	 * A hole's to be gone through with so much room all round the middle of a body (metres): the widest of them, and a
	 * little. It's gone through where there's most, out of so many places so far apart by the middle of a square.
	 */
	hole: 0.5,
	about: [0, 0.1, -0.1, 0.2, -0.2],
	/** What going up through a hole with a jump is worth in walking, and going down through one (metres). */
	jump: 7,
	drop: 1.5,
	/** How many squares of the way it looks along for the furthest it can go straight to. */
	ahead: 30,
	/** Somebody's up on the next storey, or the roof, from so far under it (metres). */
	up: 0.5,
	/**
	 * How far ahead on a flight of stairs they're going; and they're on one from so far up it, no further than this over or
	 * under where its slope is there, nor than this past the side of it (metres).
	 */
	stride: 1.2,
	on: 0.1,
	off: 0.5,
	side: 0.25,
	/** They step off to the side of it from so far under the head of it; and from so far along it, off the foot (metres). */
	top: 0.25,
	foot: 0.25,
} as const;

/** The next stretch of a way: where to (as high as it is there), and how it's done. */
export interface Leg {
	x: number;
	y: number;
	z: number;
	by: "foot" | "stairs" | "drop" | "jump";
	/** How much further it is altogether, in metres of walking or as good as. */
	left: number;
	/** Where a jump up through a hole is to be made from: right under the middle of it. */
	from?: Readonly<{ x: number; z: number }>;
}

/** Where somebody is: in which building (none: the street), on which storey of it, or up on its roof. */
export interface Place {
	structure: number;
	storey: number;
	roof: boolean;
}

/** What a square of a storey is: in a wall; too near one to walk by; floor; or nothing underfoot. */
const [WALL, NEAR, FLOOR, AIR] = [0, 1, 2, 3];
const NEVER = 0x7fffffff;

interface Spot {
	x: number;
	z: number;
}

/** Something a body can't go through, on one of the storeys: seen from above. */
interface Solid {
	storey: number;
	center: Spot;
	half: Spot;
}

/** A way from one square to another that isn't just the next: where it's gone into, and where it comes out. */
interface Link {
	from: number;
	to: number;
	cost: number;
	by: Leg["by"];
	a: Spot;
	b: Spot;
	flight?: Flight;
}

/** A building as it stood when it was last looked at. */
interface Plan {
	structure: number;
	x0: number;
	z0: number;
	nx: number;
	nz: number;
	floors: readonly number[];
	at: Uint8Array;
	/** The links that end at a square, and those that set out from it. */
	into: Map<number, Link[]>;
	outOf: Map<number, Link[]>;
	/** The squares at the foot and by the head of each flight that can be gone up. */
	ends: Map<Flight, { foot: number; head: number }>;
	version: number;
	/** How far each square is from the goal last asked for (in tenths of a square), and which that was. */
	far: Int32Array;
	goal: string;
}

/** The eight squares round one, and how far each is. */
const ROUND = [
	[1, 0, 10],
	[-1, 0, 10],
	[0, 1, 10],
	[0, -1, 10],
	[1, 1, 14],
	[1, -1, 14],
	[-1, 1, 14],
	[-1, -1, 14],
] as const;

export class Ways {
	private readonly plans = new Map<number, Plan>();

	constructor(
		private readonly world:
			| { readonly destruction?: Destruction | null; readonly arena?: { readonly halfSize: number } }
			| undefined,
	) {}

	private get structures(): readonly StructureDef[] {
		return this.world?.destruction?.structures ?? [];
	}

	/** Where somebody with their feet there is. (On a flight of stairs, they're on the storey it goes up from.) */
	where(p: Readonly<Vec3>): Place {
		for (const [structure, s] of this.structures.entries()) {
			if (Math.abs(p.x - s.center.x) > s.size.x / 2 || Math.abs(p.z - s.center.z) > s.size.z / 2) continue;
			if (p.y > s.grid.wallTop - WAYS.up) return { structure, storey: s.inside?.floors.length ?? 1, roof: true };
			if (s.inside) return { structure, storey: storeyOf(s.inside.floors, p.y), roof: false };
			break;
		}
		return { structure: -1, storey: 0, roof: false };
	}

	/**
	 * The next stretch of the way from one place to another, one of them in a building at least: null if there's no way, or
	 * none is needed. (`to` null: out into the street, wherever that's nearest.)
	 */
	leg(from: Readonly<Vec3>, to: Readonly<Vec3> | null): Leg | null {
		const d = this.world?.destruction;
		if (!d) return null;
		const mine = this.where(from);
		const theirs = to ? this.where(to) : null;
		if (mine.roof || theirs?.roof) return null;
		// Out of the one it's in first, and then into the one they're in.
		const structure = mine.structure >= 0 ? mine.structure : (theirs?.structure ?? -1);
		const plan = this.planOf(structure, d);
		if (!plan) return null;
		// (Whoever's on a flight of stairs is going to one end of it or the other.)
		const on = this.flightOf(plan, from);
		const theirsOn = to ? this.flightOf(plan, to) : null;
		if (on && on === theirsOn) return null;
		if (!this.aim(plan, to, theirs, theirsOn)) return null;
		if (on) return this.offStairs(plan, on, from);
		const at = this.nearest(plan, from, mine.structure === structure ? mine.storey : 0);
		return at < 0 || plan.far[at] === NEVER ? null : this.onward(plan, from, at);
	}

	/** The flight of stairs somebody with their feet there is on, of those that can be gone up and down. */
	private flightOf(plan: Plan, p: Readonly<Vec3>): Flight | null {
		for (const f of plan.ends.keys()) {
			const { along, out } = alongFlight(f, p.x, p.z);
			if (Math.abs(out) > f.wide / 2 + WAYS.side || along < -f.tread || along > runOf(f)) continue;
			const up = p.y - f.foot.y;
			if (up > WAYS.on && Math.abs(up - (along / f.tread + 1) * f.rise) < WAYS.off) return f;
		}
		return null;
	}

	/** Work out how far everywhere is from where they want to be. */
	private aim(plan: Plan, to: Readonly<Vec3> | null, theirs: Place | null, stairs: Flight | null): boolean {
		const goals: [square: number, far: number][] = [];
		if (!to) {
			for (let c = 0; c < plan.nx * plan.nz; c++) if (plan.at[c] === FLOOR && this.outside(plan, c)) goals.push([c, 0]);
			this.spread(plan, goals, "out");
			return goals.length > 0;
		}
		const ends = stairs && plan.ends.get(stairs);
		if (stairs && ends) {
			const { along } = alongFlight(stairs, to.x, to.z);
			goals.push([ends.foot, tenths(along)], [ends.head, tenths(runOf(stairs) - along)]);
		} else {
			const c = this.nearest(plan, to, theirs?.structure === plan.structure ? theirs.storey : 0);
			if (c >= 0) goals.push([c, 0]);
		}
		this.spread(plan, goals, goals.join());
		return goals.length > 0;
	}

	/** On a flight: up or down it, whichever is the shorter way from there. */
	private offStairs(plan: Plan, f: Flight, from: Readonly<Vec3>): Leg | null {
		const ends = plan.ends.get(f);
		if (!ends) return null;
		const { along, out } = alongFlight(f, from.x, from.z);
		const run = runOf(f);
		const [up, down] = [plan.far[ends.head] as number, plan.far[ends.foot] as number];
		if (up === NEVER && down === NEVER) return null;
		const [toHead, toFoot] = [up + tenths(run - along), down + tenths(along)];
		if (toHead < toFoot) {
			const left = metres(toHead);
			// (All but up, it's straight off to the side: they can't get any further, with the wall there.)
			if (from.y > f.head.y - WAYS.top) return { ...besideFlight(f, along + 0.1), y: f.head.y, by: "foot", left };
			return { ...onFlight(f, Math.min(run, along + WAYS.stride)), y: f.head.y, by: "stairs", left };
		}
		const left = metres(toFoot);
		if (along < WAYS.foot) return { ...this.middle(plan, ends.foot), by: "foot", left };
		// (Onto it altogether before they turn down it: the steps of the next one up are at their head there.)
		const on = from.y < f.head.y - WAYS.top || out < WAYS.line ? along - WAYS.stride : run;
		return { ...onFlight(f, on), y: f.foot.y, by: "stairs", left };
	}

	/** From a square: along the way, straight to as far on as there's nothing between. */
	private onward(plan: Plan, from: Readonly<Vec3>, start: number): Leg | null {
		const left = metres(plan.far[start] as number);
		const y = this.middle(plan, start).y;
		let at = start;
		let best = -1;
		for (let n = 0; n < WAYS.ahead; n++) {
			const link = this.linkFrom(plan, at);
			if (link) {
				if (n > 0 && !this.straight(plan, from, link.a, at)) break;
				// Into it; and once they're in line with it, on through it.
				const { a, b, by, flight } = link;
				const long = maths.hypot(b.x - a.x, b.z - a.z);
				const [ux, uz] = [(b.x - a.x) / long, (b.z - a.z) / long];
				const [dx, dz] = [from.x - a.x, from.z - a.z];
				const out = Math.abs(dx * uz - dz * ux);
				const past = dx * ux + dz * uz;
				const near = by === "foot" ? WAYS.line : by === "stairs" ? 2 * WAYS.line : WAYS.cell;
				const off = by === "jump" ? Math.abs(past) > near : by !== "foot" && past < -2 * WAYS.cell;
				if (out > near || off) return { ...a, y, by: "foot", left };
				if (flight && by === "stairs") return { ...onFlight(flight, past + WAYS.stride), y: flight.head.y, by, left };
				return { ...b, y: this.middle(plan, link.to).y, by, left, from: a };
			}
			const next = this.step(plan, at);
			if (next < 0) break;
			at = next;
			if (this.straight(plan, from, this.middle(plan, at), at)) best = at;
		}
		if (best < 0) best = at === start ? start : this.step(plan, start);
		return best < 0 ? null : { ...this.middle(plan, best), by: "foot", left };
	}

	/** The link that's the shortest way on from a square, if one is. */
	private linkFrom(plan: Plan, at: number): Link | null {
		const far = plan.far[at] as number;
		for (const link of plan.outOf.get(at) ?? []) {
			const rest = plan.far[link.to] as number;
			if (rest !== NEVER && rest + link.cost === far) return link;
		}
		return null;
	}

	/** The square next to one that's nearer to where it's going (-1: none is). */
	private step(plan: Plan, at: number): number {
		const far = plan.far[at] as number;
		for (const [n, cost] of this.round(plan, at)) if ((plan.far[n] as number) === far - cost) return n;
		return -1;
	}

	/** The squares there's floor to walk on to from one, and how far each is. */
	private round(plan: Plan, at: number): (readonly [square: number, cost: number])[] {
		const { nx, nz } = plan;
		const c = at % (nx * nz);
		const layer = at - c;
		const [i, j] = [c % nx, Math.floor(c / nx)];
		const out: [number, number][] = [];
		for (const [di, dj, cost] of ROUND) {
			const [x, z] = [i + di, j + dj];
			if (x < 0 || z < 0 || x >= nx || z >= nz) continue;
			const n = layer + z * nx + x;
			if (plan.at[n] !== FLOOR) continue;
			// (Not cutting a corner.)
			const cuts = di !== 0 && dj !== 0;
			if (cuts && (plan.at[layer + j * nx + x] !== FLOOR || plan.at[layer + z * nx + i] !== FLOOR)) continue;
			out.push([n, cost]);
		}
		return out;
	}

	/** Can somebody go straight from there to a place in a square: is it floor all the way? (Out past the plan, it's street.) */
	private straight(plan: Plan, from: Readonly<Vec3>, to: Spot, square: number): boolean {
		const { nx, nz } = plan;
		const layer = square - (square % (nx * nz));
		const [dx, dz] = [to.x - from.x, to.z - from.z];
		const steps = Math.ceil(maths.hypot(dx, dz) / (WAYS.cell / 2));
		// (By a wall they may be a hair too near it to begin with; and where it's going to is floor as it is.)
		for (let k = 3; k < steps; k++) {
			const c = this.square(plan, from.x + (dx * k) / steps, from.z + (dz * k) / steps);
			if (c >= 0 && plan.at[layer + c] !== FLOOR) return false;
		}
		return true;
	}

	/** Which square of a storey a place is in (-1: none of them). */
	private square(plan: Plan, x: number, z: number): number {
		const i = Math.floor((x - plan.x0) / WAYS.cell);
		const j = Math.floor((z - plan.z0) / WAYS.cell);
		return i < 0 || j < 0 || i >= plan.nx || j >= plan.nz ? -1 : j * plan.nx + i;
	}

	/** The middle of a square, and how high its storey is. */
	private middle(plan: Plan, at: number): { x: number; y: number; z: number } {
		const { nx, nz } = plan;
		const c = at % (nx * nz);
		return {
			x: plan.x0 + ((c % nx) + 0.5) * WAYS.cell,
			y: plan.floors[(at - c) / (nx * nz)] as number,
			z: plan.z0 + (Math.floor(c / nx) + 0.5) * WAYS.cell,
		};
	}

	/** The square with floor to it nearest to a place, on a storey, on this side of any wall (-1: none within reach of it). */
	private nearest(plan: Plan, p: Spot, storey: number): number {
		const { nx, nz } = plan;
		const layer = Math.min(storey, plan.floors.length - 1) * nx * nz;
		let i = Math.max(0, Math.min(nx - 1, Math.floor((p.x - plan.x0) / WAYS.cell)));
		let j = Math.max(0, Math.min(nz - 1, Math.floor((p.z - plan.z0) / WAYS.cell)));
		const offOf = (x: number, z: number) =>
			maths.hypot(plan.x0 + (x + 0.5) * WAYS.cell - p.x, plan.z0 + (z + 0.5) * WAYS.cell - p.z);
		let best = -1;
		let least = Number.POSITIVE_INFINITY;
		// (Hard up against a wall, they're in the square next to its own.)
		if (plan.at[layer + j * nx + i] === WALL) {
			const [i0, j0] = [i, j];
			for (const [di, dj] of ROUND) {
				const [x, z] = [i0 + di, j0 + dj];
				if (x < 0 || z < 0 || x >= nx || z >= nz || plan.at[layer + z * nx + x] === WALL) continue;
				const off = offOf(x, z);
				if (off < least) [i, j, least] = [x, z, off];
			}
			least = Number.POSITIVE_INFINITY;
		}
		const seen = new Set([j * nx + i]);
		const due: [number, number][] = [[i, j]];
		for (const [x, z] of due) {
			const c = layer + z * nx + x;
			if (plan.at[c] === WALL) continue;
			const off = offOf(x, z);
			if (plan.at[c] === FLOOR) {
				if (off < least) [best, least] = [c, off];
				continue;
			}
			for (const [di, dj] of ROUND.slice(0, 4)) {
				const [u, w] = [x + di, z + dj];
				if (u < 0 || w < 0 || u >= nx || w >= nz || Math.max(Math.abs(u - i), Math.abs(w - j)) > 4) continue;
				if (seen.has(w * nx + u)) continue;
				seen.add(w * nx + u);
				due.push([u, w]);
			}
		}
		return best;
	}

	/** Is a square out past the building's walls? */
	private outside(plan: Plan, at: number): boolean {
		const s = this.structures[plan.structure] as StructureDef;
		const p = this.middle(plan, at);
		return Math.abs(p.x - s.center.x) > s.size.x / 2 || Math.abs(p.z - s.center.z) > s.size.z / 2;
	}

	/** How far every square is from the nearest of these (each so far already). */
	private spread(plan: Plan, goals: readonly (readonly [square: number, far: number])[], goal: string): void {
		if (plan.goal === goal) return;
		plan.goal = goal;
		const { far } = plan;
		far.fill(NEVER);
		// (Every way on is a whole number of tenths, so what's to be gone on from is kept by how far it is.)
		const due: number[][] = [];
		const reach = (c: number, d: number) => {
			if ((far[c] as number) <= d) return;
			far[c] = d;
			const there = due[d];
			if (there) there.push(c);
			else due[d] = [c];
		};
		for (const [c, d] of goals) reach(c, d);
		for (let d = 0; d < due.length; d++) {
			for (const c of due[d] ?? []) {
				if (far[c] !== d) continue;
				// (Back from the goal: whoever's next to it can walk there, and whoever's where a link sets out from can come by
				// that.)
				for (const [n, cost] of this.round(plan, c)) reach(n, d + cost);
				for (const link of plan.into.get(c) ?? []) reach(link.from, d + link.cost);
			}
		}
	}

	/** A building as it stands now (null: it's none with an inside). */
	private planOf(structure: number, d: Destruction): Plan | null {
		const kept = this.plans.get(structure);
		if (kept?.version === d.version) return kept;
		const s = this.structures[structure];
		if (!s?.inside) return null;
		const { cell, clear, touch, round } = WAYS;
		const { floors } = s.inside;
		const x0 = s.center.x - s.size.x / 2 - round;
		const z0 = s.center.z - s.size.z / 2 - round;
		const nx = Math.ceil((s.size.x + 2 * round) / cell);
		const nz = Math.ceil((s.size.z + 2 * round) / cell);
		const layer = nx * nz;
		const plan: Plan = {
			structure,
			x0,
			z0,
			nx,
			nz,
			floors,
			at: kept?.at ?? new Uint8Array(layer * floors.length),
			into: new Map(),
			outOf: new Map(),
			ends: new Map(),
			version: d.version,
			far: kept?.far ?? new Int32Array(layer * floors.length),
			goal: "",
		};
		this.plans.set(structure, plan);
		const { at } = plan;
		at.fill(AIR);
		at.fill(FLOOR, 0, layer);
		const solid: Solid[] = [];
		const panels: Solid[] = [];
		const [first, count] = d.chunksOf(structure);
		for (let i = first; i < first + count; i++) {
			if (d.state(i) !== INTACT) continue;
			const { kind, center, half, pane } = d.def(i);
			const top = center.y + half.y;
			if (kind === "floor") {
				const storey = floors.findIndex((y) => Math.abs(y - top) < 0.05);
				if (storey <= 0) continue;
				fill(plan, at, storey, center, half, 0.01, FLOOR);
				panels.push({ storey, center, half });
			} else if (kind !== "roof" && !pane) {
				for (const [storey, floor] of floors.entries()) {
					if (top > floor + 0.4 && center.y - half.y < floor + 1.9) solid.push({ storey, center, half });
				}
			}
		}
		// The other buildings round it, and the walls round the block.
		for (const [n, o] of this.structures.entries()) {
			if (n !== structure && !o.open)
				solid.push({ storey: 0, center: o.center, half: { x: o.size.x / 2, z: o.size.z / 2 } });
		}
		for (const o of solid) fill(plan, at, o.storey, o.center, o.half, clear, NEAR);
		for (const o of solid) fill(plan, at, o.storey, o.center, o.half, touch, WALL);
		const edge = this.world?.arena?.halfSize ?? Number.POSITIVE_INFINITY;
		for (let c = 0; c < layer; c++) {
			const p = this.middle(plan, c);
			const by = edge - Math.max(Math.abs(p.x), Math.abs(p.z));
			if (by < clear) at[c] = by < touch ? WALL : NEAR;
		}
		this.join(plan, s, d, panels, solid);
		return plan;
	}

	/** The ways there are through its doorways, and from storey to storey: `panels` are its floors, and `solid` what stands on them. */
	private join(plan: Plan, s: StructureDef, d: Destruction, panels: readonly Solid[], solid: readonly Solid[]): void {
		const { nx, nz, at, floors } = plan;
		const layer = nx * nz;
		const add = (link: Link) => {
			for (const [map, c] of [
				[plan.into, link.to],
				[plan.outOf, link.from],
			] as const) {
				const there = map.get(c);
				if (there) there.push(link);
				else map.set(c, [link]);
			}
		};
		for (const { storey, x, z, alongX } of s.inside?.doorways ?? []) {
			const [ux, uz] = alongX ? [0, WAYS.door] : [WAYS.door, 0];
			const [a, b] = [
				{ x: x - ux, z: z - uz },
				{ x: x + ux, z: z + uz },
			];
			const [from, to] = [this.nearest(plan, a, storey), this.nearest(plan, b, storey)];
			if (from < 0 || to < 0 || from === to) continue;
			const cost = tenths(2 * WAYS.door);
			add({ from, to, cost, by: "foot", a, b });
			add({ from: to, to: from, cost, by: "foot", a: b, b: a });
		}
		for (const f of s.inside?.flights ?? []) {
			if (!d.canClimb(f)) continue;
			const run = runOf(f);
			// (On and off it at the side the room's on: there's hardly the floor for a body between the foot and the wall it
			// faces, nor any at all past the head.)
			const foot = this.nearest(plan, besideFlight(f, -0.1), f.storey);
			const head = this.nearest(plan, besideFlight(f, run - 0.2), f.storey + 1);
			if (foot < 0 || head < 0) continue;
			plan.ends.set(f, { foot, head });
			const cost = tenths(run + 1);
			add({ from: foot, to: head, cost, by: "stairs", a: onFlight(f, -0.25), b: onFlight(f, run), flight: f });
			add({ from: head, to: foot, cost, by: "foot", a: besideFlight(f, run - 0.2), b: onFlight(f, run - 0.2) });
		}
		// Holes: in a floor, and in a wall upstairs. There's room for a body to go through where no square next to it is
		// floor, nor anything else too near: a wall on either side of that floor, or what's left of a flight of stairs.
		const steps: Solid[] = [];
		const [first, count] = d.chunksOf(plan.structure);
		for (let i = first; i < first + count; i++) {
			const { stair, center, half } = d.def(i);
			const flight = stair && d.state(i) === INTACT && s.inside?.flights[stair.flight];
			if (flight) steps.push({ storey: flight.storey + 1, center, half });
		}
		for (let k = 1; k < floors.length; k++) {
			const on = (o: Solid) => o.storey === k;
			const round = [...panels.filter(on), ...steps.filter(on), ...solid.filter((o) => on(o) || o.storey === k - 1)];
			for (let c = 0; c < layer; c++) {
				if (at[k * layer + c] !== AIR) continue;
				const [i, j] = [c % nx, Math.floor(c / nx)];
				/** The squares so far off it that there's floor to. */
				const floorAt = (r: number): number[] => {
					const out: number[] = [];
					for (let z = Math.max(0, j - r); z <= Math.min(nz - 1, j + r); z++) {
						for (let x = Math.max(0, i - r); x <= Math.min(nx - 1, i + r); x++) {
							const n = k * layer + z * nx + x;
							if (Math.max(Math.abs(x - i), Math.abs(z - j)) === r && at[n] === FLOOR) out.push(n);
						}
					}
					return out;
				};
				if (floorAt(1).length > 0) continue;
				const sides = floorAt(2);
				if (sides.length === 0) continue;
				// What's under it: the first storey down with floor there, if there's nothing standing on that.
				let under = k - 1;
				while (under > 0 && at[under * layer + c] === AIR) under--;
				const to = under * layer + c;
				if (at[to] !== FLOOR) continue;
				const b = roomiest(this.middle(plan, k * layer + c), round);
				if (!b) continue;
				for (const side of sides) {
					const a = this.middle(plan, side);
					add({ from: side, to, cost: tenths(WAYS.drop), by: "drop", a, b });
					if (under === k - 1 && !this.outside(plan, c)) {
						add({ from: to, to: side, cost: tenths(WAYS.jump), by: "jump", a: b, b: a });
					}
				}
			}
		}
	}
}

/** Every square of a storey with its middle on a box, or no further from it than so much. */
function fill(
	plan: Readonly<Plan>,
	at: Uint8Array,
	storey: number,
	center: Spot,
	half: Spot,
	by: number,
	what: number,
): void {
	const { x0, z0, nx, nz } = plan;
	const from = (c: number, h: number) => Math.max(0, Math.ceil((c - h - by) / WAYS.cell - 0.5));
	const to = (c: number, h: number, n: number) => Math.min(n - 1, Math.floor((c + h + by) / WAYS.cell - 0.5));
	const [i0, i1] = [from(center.x - x0, half.x), to(center.x - x0, half.x, nx)];
	const [j0, j1] = [from(center.z - z0, half.z), to(center.z - z0, half.z, nz)];
	if (i0 > i1) return;
	for (let j = j0; j <= j1; j++) at.fill(what, (storey * nz + j) * nx + i0, (storey * nz + j) * nx + i1 + 1);
}

/** The place with the most room all round it, of those about the middle of a square: null if there isn't enough for a body. */
function roomiest(p: Spot, round: readonly Solid[]): Spot | null {
	let best: Spot | null = null;
	let most: number = WAYS.hole;
	for (const dx of WAYS.about) {
		for (const dz of WAYS.about) {
			const [x, z] = [p.x + dx, p.z + dz];
			// (More than a good step off, it makes no difference how far.)
			let room = 1.5 * WAYS.hole;
			for (const { center, half } of round) {
				const [u, w] = [Math.abs(x - center.x) - half.x, Math.abs(z - center.z) - half.z];
				room = Math.min(room, maths.hypot(Math.max(0, u), Math.max(0, w)));
				if (room <= most) break;
			}
			if (room <= most) continue;
			most = room;
			best = { x, z };
		}
	}
	return best;
}

/** Beside a flight, on the side of it the room's on, so far along it from its foot. */
function besideFlight(f: Readonly<Flight>, along: number): Spot {
	const p = onFlight(f, along);
	const [ox, oz] = upWay(f.off);
	const by = f.wide / 2 + WAYS.clear + 0.1;
	return { x: p.x + ox * by, z: p.z + oz * by };
}

/** The middle of a flight, so far along it from its foot. */
function onFlight(f: Readonly<Flight>, along: number): Spot {
	const [ux, uz] = upWay(f.up);
	return { x: f.foot.x + ux * along, z: f.foot.z + uz * along };
}

/** Which storey somebody with their feet that high is on. */
function storeyOf(floors: readonly number[], y: number): number {
	let k = 0;
	while (k + 1 < floors.length && y > (floors[k + 1] as number) - WAYS.up) k++;
	return k;
}

/** A length, in tenths of a square; and back. */
const tenths = (m: number) => Math.max(0, Math.round((m * 10) / WAYS.cell));
const metres = (t: number) => (t * WAYS.cell) / 10;
