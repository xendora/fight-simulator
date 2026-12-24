import * as THREE from "three/webgpu";
import { fractured } from "./fracture";
import { look, muted } from "./look";
import { Dress, rubbleMaterial, type Stuff } from "./rubble";

/** Bits of debris about at once: the oldest are taken up for the next. (A wall coming down leaves a good many: see `CityView.onDust`.) */
const MAX_BITS = 2400;
const GRAVITY = 22;
/** How much of its fall a bit keeps when it hits the ground (it comes back up at this share), and below what it just stops bouncing (m/s). */
const BOUNCE = 0.28;
const DEAD = 0.9;
/** How hard the ground drags a bit sliding over it (as a share of gravity), and how much of its speed a bounce takes along the ground. */
const FRICTION = 0.75;
const SCUFF = 0.72;
/** The ground higher by so much where it's sliding to (m), and by so much for each metre there: a step, and it's up against it. */
const STEP = { from: 0.05, steep: 1.5 };
/** How quickly the air stops a sheet of paper (1/s). */
const AIR = 1.4;
/** Slower than this along the ground (m/s), a bit tips over onto its broadest face and lies there; it takes about this long (s). */
const SETTLE = 0.5;
const TIP = 0.16;

/** What a bit is: a knocked-about lump, a splinter or shard (long and thin), grit, or a flat piece of slab or paving. */
export type BitShape = "lump" | "splinter" | "grit" | "slab";

/** One bit to throw: where from, how fast which way, how big, its colour, and its shape. */
export interface Throw {
	x: number;
	y: number;
	z: number;
	vx: number;
	vy: number;
	vz: number;
	/** Across (metres); and how long and how thick it is next to that. */
	size: number;
	long: number;
	flat: number;
	/** How fast it tumbles (rad/s). */
	spin: number;
	/** The fastest it falls (m/s), if the air holds it up: a sheet of paper comes down slowly, and not far off. */
	float?: number;
	color: THREE.Color;
	/** What it is (see `rubble.ts`): broken concrete if it doesn't say. */
	stuff?: Stuff;
}

interface Bit {
	x: number;
	y: number;
	z: number;
	vx: number;
	vy: number;
	vz: number;
	/** Which way it's turned, and how fast it's tumbling about which axis (rad/s, world). */
	q: THREE.Quaternion;
	wx: number;
	wy: number;
	wz: number;
	/** The fastest it falls (see `Throw.float`). */
	float: number;
	/** Its half sizes along its own axes. */
	hx: number;
	hy: number;
	hz: number;
	/** In the air, sliding, tipping over onto its broadest face (seconds into it), or lying still. */
	moving: boolean;
	tipping: number;
	/** The way it lies once it's down (its broadest face on the ground). */
	rest: THREE.Quaternion | null;
}

const UP = new THREE.Vector3(0, 1, 0);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * What flies off things when they break: chips of masonry out of a wall,
 * splinters off a crate, shards off a car, grit, stones and pieces of paving
 * out of broken ground. Each bit is thrown, tumbles, falls, bounces, slides
 * to a stop along the ground and tips over onto its broadest face, where it
 * lies for the fight (and goes down with the ground if a crater is dug under
 * it). Purely for show: the bits touch nothing but the ground.
 *
 * One instanced mesh, built once; a new burst only moves bits that already
 * exist, so nothing is made when something breaks.
 */
export class Debris {
	readonly mesh: THREE.InstancedMesh;
	private readonly bits: Bit[] = [];
	private next = 0;
	/** How many are still in the air or settling. */
	private moving = 0;
	/** The ground as it was when the bits lying on it were last set down on it. */
	private groundSeen = -1;
	private readonly m = new THREE.Matrix4();
	private readonly p = new THREE.Vector3();
	private readonly s = new THREE.Vector3();
	private readonly axis = new THREE.Vector3();
	private readonly turn = new THREE.Quaternion();
	private readonly tint = new THREE.Color();
	private readonly base = new THREE.Color();
	/** What each bit is made of, how big it is, and its colour (see `rubble.ts`). */
	private readonly dress: Dress;

	constructor() {
		// (Each bit drawn as what it is (`rubble.ts`: the material rubble and furniture are drawn in, so its shader
		// program), its colour its own: an instance's colour tints it.)
		// (A chip of broken stone, sharp-edged: each scaled and turned its own way, no two bits look alike.)
		this.mesh = new THREE.InstancedMesh(fractured(11, 4), rubbleMaterial(), MAX_BITS);
		this.dress = new Dress(this.mesh);
		this.m.makeScale(0, 0, 0);
		for (let i = 0; i < MAX_BITS; i++) this.mesh.setMatrixAt(i, this.m);
		// (Always at least one drawn, of no size, so its shader is ready before anything breaks.)
		this.mesh.count = 1;
		this.mesh.castShadow = true;
		this.mesh.receiveShadow = true;
		this.mesh.frustumCulled = false;
		this.mesh.name = "debris";
	}

	/** How many bits there are (in the air or lying about). */
	get count(): number {
		return this.bits.length;
	}

	/** How many are in the air or still settling. */
	get inFlight(): number {
		return this.moving;
	}

	/** Sweep it all up (a new fight). */
	reset(): void {
		this.bits.length = 0;
		this.next = 0;
		this.moving = 0;
		this.m.makeScale(0, 0, 0);
		this.mesh.setMatrixAt(0, this.m);
		this.mesh.count = 1;
		this.mesh.instanceMatrix.needsUpdate = true;
	}

	/**
	 * Throw `count` bits from about a point.
	 * @param dir the way most of them go (a unit vector, or zero for every way at once)
	 * @param speed how fast, m/s (each a bit different)
	 * @param size how big across, metres (each a bit different)
	 * @param shape 0 for lumps, 1 for splinters and shards: long and thin
	 * @param stuff what they are (see `rubble.ts`): glass comes as thin shards, wood as splinters, cloth as scraps
	 */
	burst(
		at: Readonly<{ x: number; y: number; z: number }>,
		dir: Readonly<{ x: number; y: number; z: number }>,
		count: number,
		speed: number,
		size: number,
		color: THREE.Color,
		shape = 0,
		stuff: Stuff = "concrete",
	): void {
		// (Colours come as the comic look has them: in the gritty one, worn down to its muted palette.)
		const pbr = look().shading === "pbr";
		const base = pbr ? this.base.setHex(muted(color.getHex(), 0.8)) : this.base.copy(color);
		const t: Throw = {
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
			color: this.tint,
			stuff,
		};
		// (Glass breaks into thin shards, wood splinters, cloth tears into scraps; the rest are lumps, or as asked.)
		const shard = stuff === "glass";
		const scrap = stuff === "cloth";
		const long = shape === 1 || stuff === "wood";
		for (let n = 0; n < count; n++) {
			// Mostly the way it was knocked, spread into a wide cone; always a little up.
			const a = Math.random() * Math.PI * 2;
			const out = 0.35 + Math.random() * 0.75;
			const v = speed * (0.35 + Math.random() * 0.85);
			t.x = at.x + (Math.random() - 0.5) * 0.8;
			t.y = Math.max(0.05, at.y + (Math.random() - 0.5) * 0.8);
			t.z = at.z + (Math.random() - 0.5) * 0.8;
			t.vx = (dir.x + Math.cos(a) * out) * v;
			t.vy = (dir.y + 0.25 + Math.random() * 0.7) * v;
			t.vz = (dir.z + Math.sin(a) * out) * v;
			t.size = size * (0.45 + Math.random() * 1.1);
			t.long = long ? 2.2 + Math.random() * 2.5 : shard ? 1 + Math.random() * 1.4 : 0.8 + Math.random() * 0.9;
			t.flat = shard
				? 0.05 + Math.random() * 0.06
				: scrap
					? 0.08 + Math.random() * 0.08
					: long
						? 0.25 + Math.random() * 0.3
						: 0.5 + Math.random() * 0.6;
			t.spin = 4 + Math.random() * 14;
			// Each a little lighter or darker than the rest.
			t.color = this.tint.copy(base).multiplyScalar(pbr ? 0.6 + Math.random() * 0.55 : 0.75 + Math.random() * 0.4);
			this.fling(t);
		}
	}

	/** Throw one bit, just as it's described. (Its colour is taken as it is: no muting.) */
	fling(t: Readonly<Throw>): void {
		const bit: Bit = {
			x: t.x,
			y: t.y,
			z: t.z,
			vx: t.vx,
			vy: t.vy,
			vz: t.vz,
			q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(0, 6.3), rnd(0, 6.3), rnd(0, 6.3))),
			wx: 0,
			wy: 0,
			wz: 0,
			float: t.float ?? Number.POSITIVE_INFINITY,
			hx: (t.size * t.long) / 2,
			hy: (t.size * t.flat) / 2,
			hz: t.size / 2,
			moving: true,
			tipping: -1,
			rest: null,
		};
		this.axis.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(t.spin);
		bit.wx = this.axis.x;
		bit.wy = this.axis.y;
		bit.wz = this.axis.z;
		let i = this.bits.length;
		if (i < MAX_BITS) this.bits.push(bit);
		else {
			i = this.next;
			this.next = (this.next + 1) % MAX_BITS;
			const old = this.bits[i] as Bit;
			// (Reuse the old one's quaternions rather than leave them to be collected.)
			bit.q = old.q.copy(bit.q);
			if (old.moving) this.moving--;
			this.bits[i] = bit;
		}
		this.moving++;
		this.dress.paint(i, t.color);
		this.dress.set(i, t.stuff ?? "concrete", bit.hx * 2, bit.hy * 2, bit.hz * 2);
		this.mesh.count = Math.max(1, this.bits.length);
	}

	/**
	 * @param dt game seconds (none while paused)
	 * @param ground how high the ground is at a point (craters and all), under something at height `y` (a floor
	 * upstairs, if it's over one)
	 * @param groundVersion changes whenever the ground does: bits lying on it are set down on it again
	 */
	update(dt: number, ground?: (x: number, z: number, y: number) => number, groundVersion = 0): void {
		const regrade = ground !== undefined && groundVersion !== this.groundSeen;
		this.groundSeen = groundVersion;
		if ((this.moving === 0 && !regrade) || (dt <= 0 && !regrade)) return;
		for (const [i, b] of this.bits.entries()) {
			if (!b.moving) {
				if (!regrade || !ground) continue;
				// The ground under it has moved (a crater dug, a furrow ploughed): it goes with it.
				b.y = ground(b.x, b.z, b.y) + this.reach(b);
				this.draw(i, b);
				continue;
			}
			if (dt <= 0) continue;
			this.move(b, dt, ground);
			this.draw(i, b);
		}
		this.mesh.instanceMatrix.needsUpdate = true;
	}

	/** How far its lowest point is below its middle, as it's turned now. */
	private reach(b: Bit): number {
		const e = this.m.makeRotationFromQuaternion(b.q).elements;
		// (The world-up part of each of its axes, times how far it reaches along it.)
		return Math.abs(e[1] as number) * b.hx + Math.abs(e[5] as number) * b.hy + Math.abs(e[9] as number) * b.hz;
	}

	private move(b: Bit, dt: number, ground?: (x: number, z: number, y: number) => number): void {
		if (b.tipping >= 0) {
			// Tipping over onto its broadest face, where it lies.
			b.tipping += dt;
			b.q.slerp(b.rest as THREE.Quaternion, 1 - Math.exp(-dt / (TIP * 0.3)));
			b.y = (ground ? ground(b.x, b.z, b.y) : 0) + this.reach(b);
			if (b.tipping >= TIP) {
				b.q.copy(b.rest as THREE.Quaternion);
				b.y = (ground ? ground(b.x, b.z, b.y) : 0) + this.reach(b);
				b.moving = false;
				this.moving--;
			}
			return;
		}
		b.vy = Math.max(b.vy - GRAVITY * dt, -b.float);
		if (b.float < Number.POSITIVE_INFINITY) {
			// (What the air holds up it stops as well.)
			const drag = Math.exp(-AIR * dt);
			b.vx *= drag;
			b.vz *= drag;
		}
		b.x += b.vx * dt;
		b.y += b.vy * dt;
		b.z += b.vz * dt;
		// Tumbling: turned by its spin.
		const w = Math.hypot(b.wx, b.wy, b.wz);
		if (w > 1e-4) {
			this.turn.setFromAxisAngle(this.axis.set(b.wx / w, b.wy / w, b.wz / w), w * dt);
			b.q.premultiply(this.turn).normalize();
		}
		const there = ground ? ground(b.x, b.z, b.y) : 0;
		const floor = there + this.reach(b);
		if (b.y > floor) return;
		if (ground && b.y < there) {
			// Up against a kerb it comes back off it. (That's a step up in no distance, where the side of a hole is a slope.)
			const [x, z] = [b.x - b.vx * dt, b.z - b.vz * dt];
			const up = there - ground(x, z, b.y);
			if (up > STEP.from && up > STEP.steep * Math.hypot(b.vx, b.vz) * dt) {
				b.x = x;
				b.z = z;
				b.vx *= -BOUNCE;
				b.vz *= -BOUNCE;
				return;
			}
		}
		b.y = floor;
		const along = Math.hypot(b.vx, b.vz);
		if (b.vy < -DEAD) {
			// A bounce: most of its fall goes, some of its speed along the ground, and its tumble is jarred.
			b.vy = -b.vy * BOUNCE;
			b.vx *= SCUFF;
			b.vz *= SCUFF;
			b.wx = b.wx * 0.55 + rnd(-3, 3) * Math.min(1, along);
			b.wy *= 0.55;
			b.wz = b.wz * 0.55 + rnd(-3, 3) * Math.min(1, along);
			return;
		}
		// On the ground: it slides, dragged to a stop, and its tumble dies.
		b.vy = 0;
		const slow = Math.max(0, along - FRICTION * GRAVITY * dt);
		if (along > 1e-4) {
			b.vx *= slow / along;
			b.vz *= slow / along;
		}
		const damp = Math.exp(-8 * dt);
		b.wx *= damp;
		b.wy *= damp;
		b.wz *= damp;
		if (slow > SETTLE) return;
		b.vx = 0;
		b.vz = 0;
		b.rest = this.lying(b);
		b.tipping = 0;
	}

	/** Which way it lies once it's down: its broadest face on the ground, turned about up as it happens to be. */
	private lying(b: Bit): THREE.Quaternion {
		// Which of its own axes is the thinnest: that one points up.
		const thin = b.hx <= b.hy && b.hx <= b.hz ? 0 : b.hy <= b.hz ? 1 : 2;
		const local = new THREE.Vector3(thin === 0 ? 1 : 0, thin === 1 ? 1 : 0, thin === 2 ? 1 : 0).applyQuaternion(b.q);
		// (Whichever way up it ends up the nearer, so it doesn't flip right over.)
		if (local.y < 0) local.negate();
		const level = new THREE.Quaternion().setFromUnitVectors(local, UP);
		return level.multiply(b.q).normalize();
	}

	private draw(i: number, b: Bit): void {
		this.m.compose(this.p.set(b.x, b.y, b.z), b.q, this.s.set(b.hx * 2, b.hy * 2, b.hz * 2));
		this.mesh.setMatrixAt(i, this.m);
	}
}
