import * as THREE from "three/webgpu";
import { type FloorChange, FloorDamage, type FloorKind, type Sheet } from "../anim/floorDamage";
import { STAGE } from "../anim/pavingDamage";
import type { Terrain } from "../anim/terrain";
import type { CityDef } from "../content/city";
import { PLUMMET } from "../content/grabs";
import { HEAT } from "../content/heat";
import { heatOver } from "../heat";
import { type Destruction, INTACT } from "../sim/destruction";
import type { SimEvent } from "../sim/events";
import { forwardOf } from "../sim/fighter";
import type { Sim } from "../sim/sim";
import type { Debris, Throw } from "./debris";
import { showWeight } from "./effects";
import { FLOORS } from "./facade";
import { FLOOR_STRIKE_DIG, floorStrike, plummetHardness } from "./gameView";
import { NOT_BLOWS } from "./impact";

/**
 * What the fight does to the floors indoors (see src/anim/floorDamage.ts),
 * for the view: a hit on the ground storey's floor (handed on from
 * `GameView.breakGround`, which still digs the ground under it, shallowly:
 * `indoorGround`), the same impacts on a floor slab upstairs (`upstairs`,
 * as `GameView.dig` and `stir` find them in the street), a body sliding
 * along one, and what each throws: grit, and a piece of every tile, board,
 * carpet tile or slab it breaks out. It tells the debris where the floors
 * upstairs are (`under`), so what's thrown up there lands on them, and takes
 * a slab's marks away when the slab breaks loose.
 */

/** What's thrown off a floor that breaks: grit (how many at power 0 and 1, how big), and pieces of what broke out. */
const THROWN = {
	grit: { count: [3, 22], size: [0.01, 0.028], speed: [1, 4.5] },
	pieces: { most: 16, speed: [0.6, 2.4], up: [1.4, 3.6] },
} as const;

/** Under each kind of floor (for the grit off it): screed, or the hardcore under a slab. */
const UNDER: Record<FloorKind, number> = { tiles: 0x8b877f, boards: 0x6b5440, carpet: 0x8b877f, slab: 0x6a665f };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const range = (r: readonly [number, number], k: number) => r[0] + (r[1] - r[0]) * k;

export class FloorImpacts {
	/** The floors of the city in view (null: no city, or not one whose street breaks stone by stone). */
	damage: FloorDamage | null = null;
	/** Counts changes to where the floors upstairs are (a slab broken out), for the debris lying on them. */
	version = 0;
	private city: CityDef | null = null;
	private sheet: Sheet | null = null;
	private destruction: Destruction | null = null;
	private terrain: Terrain | null = null;
	/** Each building's floor slabs, by storey: each panel's chunk and the rectangle it covers. */
	private panels: { chunk: number; x0: number; x1: number; z0: number; z1: number }[][][] = [];
	private seen = -1;
	/** Where each fighter last scraped a floor upstairs while sliding along it (null: not sliding). */
	private readonly scraped: ({ x: number; z: number } | null)[] = [null, null];
	private readonly t: Throw = {
		x: 0,
		y: 0,
		z: 0,
		vx: 0,
		vy: 0,
		vz: 0,
		size: 0,
		long: 1,
		flat: 1,
		spin: 0,
		color: new THREE.Color(),
	};
	private readonly under = new THREE.Color();

	constructor(private readonly debris: Debris) {}

	/** A new fight (in `city`, its street's damage sheet, its buildings, its ground): every floor whole again. */
	bind(city: CityDef | null, sheet: Sheet | null, destruction: Destruction | null, terrain: Terrain | null): void {
		this.terrain = terrain;
		this.scraped.fill(null);
		if (!city || !sheet || !destruction || city.open) {
			this.damage = null;
			this.city = null;
			return;
		}
		if (city !== this.city || sheet !== this.sheet || destruction !== this.destruction || !this.damage) {
			this.city = city;
			this.sheet = sheet;
			this.destruction = destruction;
			this.panels = panelsOf(city);
			this.damage = new FloorDamage(city.structures, sheet, (b, k, x, z) => this.standing(b, k, x, z));
		}
		this.damage.reset();
		this.seen = destruction.version;
		this.version++;
	}

	/** Is the floor slab of a building's storey still there at a point? */
	private standing(building: number, storey: number, x: number, z: number): boolean {
		const d = this.destruction;
		if (!d) return false;
		for (const p of this.panels[building]?.[storey] ?? []) {
			if (x < p.x0 || x > p.x1 || z < p.z0 || z > p.z1) continue;
			if (d.state(p.chunk) === INTACT) return true;
		}
		return false;
	}

	/**
	 * An impact on a floor indoors at (x, y, z) (see `FloorDamage.hit`), and
	 * what it throws (none if `quiet`). False if it wasn't on a floor.
	 */
	hit(x: number, y: number, z: number, radius: number, power: number, vx = 0, vz = 0, quiet = false): boolean {
		const changes = this.damage?.hit(x, y, z, radius, power, vx, vz);
		if (!changes) return false;
		const first = changes[0];
		// (Where a cell of the ground storey's floor is gone, the ground under it is looked at again: see TerrainView.bare.)
		if (first && first.state.storey === 0) this.terrain?.touch(x, z, radius * 1.8);
		if (!quiet) this.throwOut(changes, x, y, z, radius, power, vx, vz);
		return true;
	}

	/**
	 * The fight's impacts on the floor slabs upstairs: each as `GameView.dig`
	 * digs the street for it (a stomp, a slam, a hard landing, a throw, a
	 * plummet, a knockdown, a blast, a section of the building coming down on
	 * it), and as `GameView.stir` cracks the street under a heavy blow or a
	 * dash's push-off late in a fight (`heat`).
	 */
	upstairs(events: readonly SimEvent[], sim: Sim, heat: number): void {
		if (!this.damage) return;
		const high = (p: Readonly<{ y: number }>) => p.y >= 0.6;
		const pressed = events.some((e) => e.type === "hit" && floorStrike(e.move));
		for (const e of events) {
			if (e.type === "stompImpact" && high(e.point)) {
				const p = e.point;
				this.hit(p.x, p.y, p.z, e.radius * 0.5, 0.5 + 0.5 * e.power);
			} else if (e.type === "slam" && high(e.point)) {
				const less = pressed ? FLOOR_STRIKE_DIG : 1;
				this.hit(e.point.x, e.point.y, e.point.z, 0.85 + 0.6 * e.strength, (0.35 + 0.65 * e.strength) * less);
			} else if (e.type === "land" && e.strength >= 0.25 && high(e.point)) {
				const v = sim.fighters[e.who].vel;
				this.hit(e.point.x, e.point.y, e.point.z, 0.45 + 0.55 * e.strength, e.strength * 0.8, v.x, v.z);
			} else if (e.type === "hit" && (e.move === "throw" || e.move === "takedown")) {
				const f = sim.fighters[e.victim];
				if (high(f.pos))
					this.hit(
						f.pos.x,
						f.pos.y,
						f.pos.z,
						e.move === "takedown" ? 1.2 : 1,
						0.4 + 0.6 * e.strength,
						f.vel.x,
						f.vel.z,
					);
			} else if (e.type === "hit" && e.move === "plummet") {
				const f = sim.fighters[e.victim];
				if (high(f.pos)) {
					const hard = plummetHardness(e.strength);
					const fwd = forwardOf(sim.fighters[e.attacker]);
					const v = PLUMMET.along + 2 * hard;
					this.hit(f.pos.x, f.pos.y, f.pos.z, 1.2 + 0.4 * hard, 0.7 + 0.3 * hard, fwd.x * v, fwd.z * v);
				}
			} else if (e.type === "knockdown") {
				const f = sim.fighters[e.who];
				const speed = Math.hypot(f.vel.x, f.vel.z);
				if (high(f.pos)) this.hit(f.pos.x, f.pos.y, f.pos.z, 0.75, Math.min(0.7, 0.25 + speed / 25), f.vel.x, f.vel.z);
			} else if (e.type === "explosion" && high(e.point)) {
				this.hit(e.point.x, e.point.y, e.point.z, e.radius * 0.42, 1);
			} else if (e.type === "collapse" && e.landed && e.strength >= 0.25 && high(e.point)) {
				this.hit(e.point.x, e.point.y, e.point.z, 0.7 + 0.9 * e.strength, 0.3 * e.strength);
			}
			// Late in a fight (see HEAT), as in the street: the floor gives under a dash's push-off and a heavy blow.
			const give = heatOver(heat, HEAT.from.cracks);
			if (give <= 0) continue;
			if (e.type === "dash" && high(e.point)) {
				const p = e.point;
				this.hit(p.x, p.y, p.z, 0.4 + 0.2 * give, 0.25 * give, -5 * e.dirX, -5 * e.dirZ);
			} else if (e.type === "hit" && !NOT_BLOWS.has(e.move) && e.damage > 0) {
				const f = sim.fighters[e.victim];
				const weight = showWeight(e.move, e.strength);
				if (!f.grounded || !high(f.pos) || weight < HEAT.heavy) continue;
				const cracks = give * (HEAT.least + (1 - HEAT.least) * weight);
				this.hit(f.pos.x, f.pos.y, f.pos.z, 0.5 + 0.6 * cracks, 0.3 * cracks);
			}
		}
	}

	/**
	 * Each frame: a body sliding along a floor upstairs scrapes it (every
	 * third of a metre, as `GameView.furrows` does the street), and a floor
	 * slab broken out or fallen takes its marks with it.
	 */
	update(sim: Sim): void {
		const damage = this.damage;
		if (!damage) return;
		const d = this.destruction;
		if (d && d.version !== this.seen) {
			this.seen = d.version;
			damage.prune();
			this.version++;
		}
		for (const f of sim.fighters) {
			const k = f.action.kind;
			const speed = Math.hypot(f.vel.x, f.vel.z);
			const along = k === "knockdown" || k === "ko" || k === "launched" || k === "roll";
			const last = this.scraped[f.index];
			if (!(f.grounded && f.pos.y >= 0.6 && along && speed > 2.5)) {
				this.scraped[f.index] = null;
				continue;
			}
			if (last && Math.hypot(f.pos.x - last.x, f.pos.z - last.z) <= 0.35) continue;
			this.hit(f.pos.x, f.pos.y, f.pos.z, 0.3, 0.22, f.vel.x, f.vel.z, true);
			this.scraped[f.index] = { x: f.pos.x, z: f.pos.z };
		}
	}

	/** The top of the floor slab under a point upstairs (null: none, or it's down on the ground storey). */
	floorUnder(x: number, y: number, z: number): number | null {
		const damage = this.damage;
		if (!damage || y < 1) return null;
		for (const [b, s] of damage.structures.entries()) {
			const inside = s.inside;
			if (!inside || s.open) continue;
			const sp = inside.space;
			if (x <= sp.min.x || x >= sp.max.x || z <= sp.min.z || z >= sp.max.z) continue;
			for (let k = inside.floors.length - 1; k >= 1; k--) {
				const top = inside.floors[k] as number;
				// (A bit falling fast may be a little way into the slab by the frame it's caught: it's still on it.)
				if (top <= y + 0.25 && damage.onSlab(b, k, x, z)) return top;
			}
			return null;
		}
		return null;
	}

	/** Grit off a floor broken at (x, y, z), and a piece of each cell broken out, up and away from the hit. */
	private throwOut(
		changes: readonly FloorChange[],
		x: number,
		y: number,
		z: number,
		radius: number,
		power: number,
		vx: number,
		vz: number,
	): void {
		const on = this.damage?.where(x, y, z);
		const s = on ? this.city?.structures[on.building] : undefined;
		if (!on || !s) return;
		const F = FLOORS[s.use];
		const kind = changes[0]?.state.kind ?? kindOfUse(s.use);
		const t = this.t;
		const p = Math.max(0, Math.min(1, power));
		this.under.setHex(UNDER[kind]);
		// Grit: what the floor's made of, crushed (dust off carpet, little of it).
		const G = THROWN.grit;
		const n = Math.round(range(G.count, p) * Math.max(0.6, Math.min(2, radius / 0.75)) * (kind === "carpet" ? 0.3 : 1));
		for (let i = 0; i < n; i++) {
			const a = Math.random() * Math.PI * 2;
			const r = radius * Math.sqrt(Math.random()) * 0.7;
			t.x = x + Math.cos(a) * r;
			t.z = z + Math.sin(a) * r;
			t.size = rnd(G.size[0], G.size[1]);
			t.long = rnd(0.8, 1.5);
			t.flat = rnd(0.5, 0.9);
			t.y = on.top + t.size * 0.5 + (on.storey === 0 ? (this.terrain?.heightAt(t.x, t.z) ?? 0) : 0);
			const tilt = rnd(0.5, 1.15);
			const v = range(G.speed, p) * rnd(0.45, 1.1);
			t.vx = Math.cos(a) * Math.cos(tilt) * v + vx * 0.3;
			t.vz = Math.sin(a) * Math.cos(tilt) * v + vz * 0.3;
			t.vy = Math.sin(tilt) * v;
			t.spin = rnd(3, 16);
			t.color
				.setHex(Math.random() < 0.5 ? F.a : F.b)
				.lerp(this.under, 0.55)
				.multiplyScalar(rnd(0.75, 1.15));
			this.debris.fling(t);
		}
		// A piece of each cell broken out (or, of tiles and boards, shattered): a shard of tile, a splinter of board,
		// a scrap of carpet, a lump of slab.
		const P = THROWN.pieces;
		let thrown = 0;
		for (const c of changes) {
			if (thrown >= P.most) break;
			const out = c.to === STAGE.gone || (c.to === STAGE.shattered && (kind === "tiles" || kind === "boards"));
			if (!out || c.from >= c.to) continue;
			thrown++;
			const cell = c.state.cell;
			const short = 2 * Math.min(cell.hx, cell.hz);
			const long = 2 * Math.max(cell.hx, cell.hz);
			if (kind === "tiles") {
				t.size = short * rnd(0.35, 0.6);
				t.long = rnd(1, 1.5);
				t.flat = 0.012 / t.size;
			} else if (kind === "boards") {
				t.size = short * rnd(0.4, 0.8);
				t.long = Math.min(long * rnd(0.25, 0.5), 0.6) / t.size;
				t.flat = 0.022 / t.size;
			} else if (kind === "carpet") {
				t.size = short * rnd(0.25, 0.45);
				t.long = rnd(1, 1.8);
				t.flat = 0.008 / t.size;
			} else {
				t.size = rnd(0.06, 0.14);
				t.long = rnd(1, 1.6);
				t.flat = rnd(0.5, 0.8);
			}
			t.x = cell.cx + rnd(-0.3, 0.3) * cell.hx;
			t.z = cell.cz + rnd(-0.3, 0.3) * cell.hz;
			t.y = on.top + 0.03 + (on.storey === 0 ? (this.terrain?.heightAt(t.x, t.z) ?? 0) : 0);
			let ax = cell.cx - x;
			let az = cell.cz - z;
			const d = Math.hypot(ax, az);
			if (d < 0.05) {
				const a = Math.random() * Math.PI * 2;
				ax = Math.cos(a);
				az = Math.sin(a);
			} else {
				ax /= d;
				az /= d;
			}
			const sp = range(P.speed, p) * rnd(0.5, 1.1) * (kind === "carpet" ? 0.4 : 1);
			t.vx = ax * sp + vx * 0.15;
			t.vz = az * sp + vz * 0.15;
			t.vy = range(P.up, p) * rnd(0.6, 1.1) * (kind === "carpet" ? 0.4 : 1);
			t.spin = rnd(3, 10);
			t.color.setHex(kind === "slab" ? UNDER.slab : c.state.cell.id < 0.5 ? F.a : F.b).multiplyScalar(rnd(0.85, 1.05));
			this.debris.fling(t);
		}
	}
}

const kindOfUse = (use: keyof typeof FLOORS): FloorKind =>
	use === "home" ? "boards" : use === "office" ? "carpet" : use === "shop" ? "tiles" : "slab";

/** Each building's floor slabs, storey by storey: the chunks (numbered as `Destruction` numbers them) and what each covers. */
function panelsOf(city: CityDef): { chunk: number; x0: number; x1: number; z0: number; z1: number }[][][] {
	const out: { chunk: number; x0: number; x1: number; z0: number; z1: number }[][][] = [];
	let first = 0;
	for (const s of city.structures) {
		const floors = s.inside?.floors ?? [];
		const storeys = floors.map(() => [] as { chunk: number; x0: number; x1: number; z0: number; z1: number }[]);
		for (const [i, c] of s.chunks.entries()) {
			if (c.kind !== "floor") continue;
			const top = c.center.y + c.half.y;
			for (let k = 1; k < floors.length; k++) {
				if (Math.abs(top - (floors[k] as number)) > 0.1) continue;
				const e = 0.01;
				storeys[k]?.push({
					chunk: first + i,
					x0: c.center.x - c.half.x - e,
					x1: c.center.x + c.half.x + e,
					z0: c.center.z - c.half.z - e,
					z1: c.center.z + c.half.z + e,
				});
			}
		}
		out.push(storeys);
		first += s.chunks.length;
	}
	return out;
}
