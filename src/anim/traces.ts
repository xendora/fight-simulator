import type { Made } from "../content/city";
import { PROP_SPECS } from "../content/props";
import { STAINS, type ToneName } from "../content/stains";
import type { SimEvent } from "../sim/events";
import type { Cut, Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";
import { stoneHash } from "./paving";
import type { Lying, Pool, Stains } from "./stains";

/**
 * What the fight leaves about the street: the dust of what comes down; the oil from under a wreck and the water from a
 * broken main, spreading; the scores and the rubber something heavy leaves as it slides; and the prints of whoever has
 * been in any of it. What settles or spreads goes into the `Stains`; the rest are marks of their own (`Mark`), drawn by
 * whoever is given them (src/render/groundMarks.ts). It goes by the fight's events and by where things are, nothing
 * else, and nothing in the simulation knows of it. Only to look at, and headless.
 */

/** A mark on the ground: a sole's print, or a length of what something sliding has left. */
export interface Mark {
	of: ToneName;
	shape: "left" | "right" | "scores" | "rubber";
	/** Its middle, which way it goes (about the vertical: 0 is along z), and half its length and width (metres). */
	x: number;
	z: number;
	yaw: number;
	long: number;
	wide: number;
	/** How much of it there is (0..1), and how long till it's gone (seconds). */
	much: number;
	lasts: number;
	/** Of a slide: a number (0..1) its scores go by, and how far along it this length's middle is (metres), so they run on. */
	seed: number;
	run: number;
}

/** The ground it's all on. */
export interface TraceGround {
	/** How high it is at a point, with what lies on it. */
	heightAt(x: number, z: number): number;
	/** How far into one of the street's own puddles a point is (0..1: over a half, it's standing in it). */
	puddleAt(x: number, z: number): number;
}

/** Whoever draws the marks: another of them laid, and what's laid already covered by so much dust. */
export interface Marked {
	lay(mark: Mark): void;
	cover(x: number, z: number, reach: number, much: number): void;
}

/** Someone's foot: whether it has been lifted, what it was last in, and how many more prints of that it leaves. */
interface Sole {
	lifted: boolean;
	of: Pool | "dust";
	left: number;
}

/** Something spreading: what, out of which prop, from where, how far it'll get, and how far it has. */
interface Spill {
	of: Pool;
	prop: number;
	x: number;
	z: number;
	radius: number;
	age: number;
	drawn: number;
}

/** What one point of something heavy is doing: touching the ground and sliding since (x, z), and where it was last. */
interface Rub {
	on: boolean;
	seed: number;
	/** How far it has slid without a break. */
	run: number;
	fromX: number;
	fromZ: number;
	x: number;
	z: number;
}

/** It has moved this far on in one frame, and there's no saying which way it went (metres). */
const LEAPT = 3;
/** A pool's drawn again each time it has got this much further (metres). */
const CREEPS = 0.012;
/** Where a car's engine is in its box (shares of its half length and width), and its wheels. */
const ENGINE = { along: 0.78, across: 0.45 };
const WHEELS = { along: 0.63, across: 0.84 };

const lying: Lying = { dust: 0, oil: 0, water: 0 };
const spot: Vec3 = { x: 0, y: 0, z: 0 };

export class Traces {
	private readonly soles = new Map<string, Sole>();
	private readonly spills: Spill[] = [];
	/** The wrecks with oil left in them: how many more pools of it, and where the last one was. */
	private readonly leaking = new Map<number, { pools: number; x: number; z: number }>();
	private readonly rubs = new Map<number, Rub[]>();
	/** The cars whose wheels are slipping though they roll the way it's going: how many of the four, and for how far yet. */
	private readonly skids = new Map<number, { wheels: number; left: number }>();

	constructor(
		private readonly stains: Stains,
		private readonly ground: TraceGround,
		private readonly marks: Marked,
	) {}

	/** A new fight. */
	reset(): void {
		this.soles.clear();
		this.spills.length = 0;
		this.leaking.clear();
		this.rubs.clear();
		this.skids.clear();
	}

	/**
	 * Another round in the same street: what was spreading goes on, and whoever's there has clean soles. Or in a street
	 * that's seen for the first time as a round left it (`already`): what has run out has run out.
	 */
	goOn(already: Props | null = null): void {
		this.soles.clear();
		this.rubs.clear();
		this.skids.clear();
		if (!already) return;
		for (let i = 0; i < already.count; i++) {
			const { kind, at } = already.def(i);
			if (kind === "hydrant" && !already.present(i)) this.spill("water", i, at.x, at.z);
			else if (wheeled(already, i) && already.present(i) && already.broken(i) && holdsEngine(already, i))
				this.leak(i, already);
		}
		for (const s of this.spills) s.age = STAINS.pools[s.of].takes;
	}

	/** Pieces of a building have come down, or been knocked to bits, here: their dust settles. */
	fallen(how: "landed" | "broke", bits: readonly Readonly<{ x: number; y: number; z: number; made: Made }>[]): void {
		const { reach, much, up } = STAINS.dust[how];
		for (const { x, y, z, made } of bits)
			if (y < up) this.settle(x, z, reach, much * STAINS.dust.of[made], made === "brick" ? STAINS.dust.brick : 0);
	}

	private settle(x: number, z: number, [least, most]: readonly [number, number], much: number, brick: number): void {
		const reach = least + (most - least) * stoneHash(Math.round(x * 50), Math.round(z * 50), 9);
		this.stains.settle(x, z, reach, much, brick);
		this.marks.cover(x, z, reach, much);
	}

	/**
	 * A car wrecked or cut in two springs a leak; a hydrant knocked off leaves the main under it open; a wall cracked by a
	 * body sheds its dust at its foot; and a car that's driven off, or stopped short, leaves some of its tyres there.
	 */
	handle(events: readonly SimEvent[], props: Props | null): void {
		for (const e of events) {
			if (e.type === "wallCrack") {
				const { reach, much, out } = STAINS.dust.wall;
				this.settle(e.point.x + e.normal.x * out, e.point.z + e.normal.z * out, reach, much * e.strength, 0);
			} else if (!props) continue;
			else if (e.type === "propHit" && e.broke) {
				const { kind, at } = props.def(e.prop);
				if (kind === "hydrant") this.spill("water", e.prop, at.x, at.z);
				// (One that's been cut in two is told of as that, too.)
				else if (wheeled(props, e.prop) && !props.sliced(e.prop)) this.leak(e.prop, props);
			} else if (e.type === "explosion") {
				// (It may only have caught fire from another.)
				if (wheeled(props, e.prop)) this.leak(e.prop, props);
			} else if (e.type === "propSliced") {
				// (What's left in it goes with the engine.)
				const from = holdsEngine(props, e.prop) ? e.prop : otherHalf(props, e.prop);
				if (from !== e.prop) this.leaking.delete(e.prop);
				this.leak(from, props);
			} else if (e.type === "getaway" && (e.how === "goes" || e.how === "stops")) {
				this.skids.set(e.prop, { wheels: e.how === "goes" ? 2 : 4, left: STAINS.slides.skids[e.how] });
			}
		}
	}

	private leak(prop: number, props: Props): void {
		if (this.leaking.has(prop)) return;
		this.leaking.set(prop, { pools: STAINS.pools.oil.most, x: Number.POSITIVE_INFINITY, z: 0 });
		this.drip(prop, props);
	}

	/** A pool of oil starts under the engine of a wreck, if there's any left in it. */
	private drip(prop: number, props: Props): void {
		const leak = this.leaking.get(prop);
		if (!leak || leak.pools === 0) return;
		engineOf(props, prop, spot);
		if (spot.y - this.ground.heightAt(spot.x, spot.z) > 1.6) return;
		leak.pools--;
		const now = props.position(prop);
		leak.x = now.x;
		leak.z = now.z;
		this.spill("oil", prop, spot.x, spot.z);
	}

	private spill(of: Pool, prop: number, x: number, z: number): void {
		const [least, most] = STAINS.pools[of].radius;
		const radius = least + (most - least) * stoneHash(Math.round(x * 50), Math.round(z * 50), 7);
		this.spills.push({ of, prop, x, z, radius, age: 0, drawn: 0 });
	}

	/** Everything goes on `dt` seconds. */
	update(dt: number, props: Props | null): void {
		if (dt <= 0) return;
		if (props) {
			for (const [prop, leak] of this.leaking) {
				if (!props.present(prop) || props.heldBy(prop) >= 0) continue;
				const { x, z } = props.position(prop);
				const v = props.velocity(prop);
				if (Math.hypot(x - leak.x, z - leak.z) > STAINS.pools.oil.moved && Math.hypot(v.x, v.y, v.z) < 0.4)
					this.drip(prop, props);
			}
			this.slides(dt, props);
		}
		for (let k = this.spills.length - 1; k >= 0; k--) {
			const s = this.spills[k] as Spill;
			s.age += dt;
			// (Fast at first, and slower and slower.)
			const t = Math.min(1, s.age / STAINS.pools[s.of].takes);
			const r = s.radius * Math.sqrt(t * (2 - t));
			if (r - s.drawn > CREEPS || t >= 1) {
				this.stains.spread(s.of, s.x, s.z, r);
				s.drawn = r;
			}
			// (A wreck knocked on, or in someone's hands, goes on leaking somewhere else.)
			const leak = s.of === "oil" ? this.leaking.get(s.prop) : undefined;
			const gone = leak && props ? wentFrom(props, s.prop, leak.x, leak.z) > STAINS.pools.oil.moved : false;
			if (t >= 1 || gone) this.spills.splice(k, 1);
		}
	}

	/**
	 * Someone's foot this frame: whose and which, where its ankle is, which way they face, whether they're on their feet
	 * (not lying, thrown or in the air), and whether it's raining.
	 */
	step(who: number, left: boolean, ankle: Readonly<Vec3>, yaw: number, standing: boolean, raining: boolean): void {
		const P = STAINS.prints;
		const key = `${who}${left ? "l" : "r"}`;
		let sole = this.soles.get(key);
		if (!sole) {
			sole = { lifted: false, of: "dust", left: 0 };
			this.soles.set(key, sole);
		}
		const up = ankle.y - this.ground.heightAt(ankle.x, ankle.z);
		if (up > P.up || !standing) sole.lifted = true;
		if (!standing || !sole.lifted || up > P.down) return;
		sole.lifted = false;
		const x = ankle.x + Math.sin(yaw) * P.size.ahead;
		const z = ankle.z + Math.cos(yaw) * P.size.ahead;
		const { size } = P;
		const { dust, oil, water } = this.stains.at(x, z, lying);
		const into = oil > 0.5 ? "oil" : water > 0.5 || this.ground.puddleAt(x, z) > 0.5 ? "water" : null;
		if (into) {
			sole.of = into;
			sole.left = P.steps[into];
			return;
		}
		const print = (of: ToneName, much: number, lasts: number) =>
			this.marks.lay({
				of,
				shape: left ? "left" : "right",
				x,
				z,
				yaw,
				long: size.long,
				wide: size.wide,
				much,
				lasts,
				seed: 0,
				run: 0,
			});
		if (dust > P.inDust) {
			print("inDust", Math.min(1, dust * 1.2), Number.POSITIVE_INFINITY);
			// (Oil's still on it, under the dust.)
			if (sole.of !== "oil" || sole.left === 0) {
				sole.of = "dust";
				sole.left = P.steps.dust;
			}
			return;
		}
		if (sole.left === 0) return;
		// (Nothing's wetter than the rain.)
		if (sole.of !== "water" || !raining) print(sole.of, sole.left / P.steps[sole.of], P.lasts[sole.of]);
		sole.left--;
	}

	/** Whatever's heavy and sliding, at every point of it that touches the ground. */
	private slides(dt: number, props: Props): void {
		const S = STAINS.slides;
		for (let i = 0; i < props.count; i++) {
			const spec = PROP_SPECS[props.kind(i)];
			if (spec.mass < S.mass) continue;
			const o = i * 7;
			const { now, before } = props;
			const still = now[o] === before[o] && now[o + 1] === before[o + 1] && now[o + 2] === before[o + 2];
			if ((still && !this.rubs.has(i)) || !props.present(i) || props.heldBy(i) >= 0) {
				this.rubs.delete(i);
				continue;
			}
			// On its wheels it touches at them, and leaves nothing rolling; any other way up, at its corners.
			const onWheels = wheeled(props, i) && upness(now, o) > 0.9;
			const points = onWheels ? 4 : 8;
			let rubs = this.rubs.get(i);
			if (!rubs || rubs.length !== points) {
				rubs = Array.from({ length: points }, (_, k) => ({
					on: false,
					seed: stoneHash(i, k, 5),
					run: 0,
					fromX: 0,
					fromZ: 0,
					x: Number.NaN,
					z: 0,
				}));
				this.rubs.set(i, rubs);
			}
			const cut = props.cutOf(i);
			const h = spec.half;
			const skid = onWheels ? this.skids.get(i) : undefined;
			for (const [k, rub] of rubs.entries()) {
				const sx = k & 1 ? 1 : -1;
				const sz = k & 2 ? 1 : -1;
				const local = onWheels
					? { x: sx * h.x * WHEELS.across, y: -h.y, z: sz * h.z * WHEELS.along }
					: { x: sx * h.x, y: k & 4 ? h.y : -h.y, z: sz * h.z };
				if (!remains(cut, local)) continue;
				place(now, o, local, spot);
				const { x, z } = spot;
				const went = Math.hypot(x - rub.x, z - rub.z);
				const touching = Math.abs(spot.y) < S.near;
				// (The first two of the four are the back ones.)
				const slips = skid !== undefined && k < skid.wheels;
				const rolls = onWheels && !slips && Math.abs(along(now, o, x - rub.x, z - rub.z)) > 0.88 * went;
				const rubbing = touching && !rolls && went > S.from * dt && went < LEAPT;
				if (rubbing && !rub.on) {
					rub.on = true;
					rub.run = 0;
					rub.fromX = rub.x;
					rub.fromZ = rub.z;
				}
				const far = rub.on ? Math.hypot(x - rub.fromX, z - rub.fromZ) : 0;
				if (rub.on && (far > S.every || (!rubbing && far > 0.12))) {
					const shape = onWheels ? "rubber" : "scores";
					this.marks.lay({
						of: shape,
						shape,
						x: (x + rub.fromX) / 2,
						z: (z + rub.fromZ) / 2,
						yaw: Math.atan2(x - rub.fromX, z - rub.fromZ),
						long: far / 2,
						wide: S.wide[shape],
						much: 1,
						lasts: Number.POSITIVE_INFINITY,
						seed: rub.seed,
						run: rub.run + far / 2,
					});
					rub.run += far;
					rub.fromX = x;
					rub.fromZ = z;
				}
				if (!rubbing) rub.on = false;
				rub.x = x;
				rub.z = z;
			}
			if (skid) {
				const v = props.velocity(i);
				skid.left -= Math.hypot(v.x, v.z) * dt;
				if (skid.left <= 0) this.skids.delete(i);
			}
			if (still) this.rubs.delete(i);
		}
	}
}

/** Where a point of a prop is in the world (`o`: where its seven numbers start). */
function place(at: Float32Array, o: number, p: Readonly<Vec3>, out: Vec3): Vec3 {
	const [x, y, z, w] = [at[o + 3], at[o + 4], at[o + 5], at[o + 6]] as [number, number, number, number];
	const tx = 2 * (y * p.z - z * p.y);
	const ty = 2 * (z * p.x - x * p.z);
	const tz = 2 * (x * p.y - y * p.x);
	out.x = (at[o] as number) + p.x + w * tx + y * tz - z * ty;
	out.y = (at[o + 1] as number) + p.y + w * ty + z * tx - x * tz;
	out.z = (at[o + 2] as number) + p.z + w * tz + x * ty - y * tx;
	return out;
}

/** How upright a prop is: 1 on its feet, -1 upside down. */
function upness(at: Float32Array, o: number): number {
	const [x, z] = [at[o + 3] as number, at[o + 5] as number];
	return 1 - 2 * (x * x + z * z);
}

/** How much of a way over the ground is along a prop's own length (metres). */
function along(at: Float32Array, o: number, dx: number, dz: number): number {
	const [x, y, z, w] = [at[o + 3], at[o + 4], at[o + 5], at[o + 6]] as [number, number, number, number];
	const [fx, fz] = [2 * (x * z + w * y), 1 - 2 * (x * x + y * y)];
	return (dx * fx + dz * fz) / (Math.hypot(fx, fz) || 1);
}

/** Whether a point of a prop is in what's left of it. */
const remains = (cut: Cut | null, p: Readonly<Vec3>): boolean =>
	!cut || p.x * cut.x + p.y * cut.y + p.z * cut.z + cut.d >= 0;

/** A car or a van. */
const wheeled = (props: Props, i: number): boolean => props.kind(i) === "car" || props.kind(i) === "van";

/** Where a car's engine is, in the world. */
function engineOf(props: Props, i: number, out: Vec3): Vec3 {
	const h = props.half(i);
	const side = stoneHash(i, 0, 3) < 0.5 ? -1 : 1;
	return place(props.now, i * 7, { x: side * h.x * ENGINE.across, y: 0, z: h.z * ENGINE.along }, out);
}

const holdsEngine = (props: Props, i: number): boolean =>
	remains(props.cutOf(i), { x: 0, y: 0, z: props.half(i).z * ENGINE.along });

/** The half cut off a car (the car itself, if nothing has been). */
function otherHalf(props: Props, i: number): number {
	for (let j = props.count - 1; j >= 0; j--) if (props.cutFrom(j) === i && props.present(j)) return j;
	return i;
}

const wentFrom = (props: Props, i: number, x: number, z: number): number => {
	const now = props.position(i);
	return Math.hypot(now.x - x, now.z - z);
};
