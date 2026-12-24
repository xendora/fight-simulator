import * as THREE from "three/webgpu";
import { fractured } from "./fracture";
import type { InPicture } from "./inPicture";
import { look, muted } from "./look";
import { Dress, rubbleMaterial, type Stuff } from "./rubble";
import { changed } from "./uploads";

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
	/** Tipping over onto its broadest face: seconds into it (less than 0: it isn't yet). */
	tipping: number;
	/** The way it lies once it's down (its broadest face on the ground). */
	rest: THREE.Quaternion | null;
	/** How it looks. */
	color: THREE.Color;
	stuff: Stuff;
}

/** Which places of the mesh something has changed in since that was last sent: from the first of them to past the last. */
interface Span {
	from: number;
	to: number;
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
 * exist, so nothing is made when something breaks. Its instances are those
 * of them that can be seen just now, or their shadows (`look`): in a street
 * that has had a good deal knocked down that's not half of what lies there.
 */
export class Debris {
	readonly mesh: THREE.InstancedMesh;
	private readonly bits: Bit[] = [];
	private next = 0;
	/** How many are still in the air or settling. */
	private moving = 0;
	/** Which of them are: in the air, sliding, or tipping over (1), and not lying still (0). */
	private readonly stirring = new Uint8Array(MAX_BITS);
	/** The ground as it was when the bits lying on it were last set down on it. */
	private groundSeen = -1;
	private readonly m = new THREE.Matrix4();
	private readonly p = new THREE.Vector3();
	private readonly s = new THREE.Vector3();
	private readonly axis = new THREE.Vector3();
	private readonly turn = new THREE.Quaternion();
	private readonly tint = new THREE.Color();
	private readonly base = new THREE.Color();
	/** What each instance is made of, how big it is, and its colour (see `rubble.ts`). */
	private readonly dress: Dress;
	/** Where each bit is, and the furthest any of it is from there: what's asked of all of them, every frame (`look`). */
	private readonly spots = new Float32Array(MAX_BITS * 4);
	/** Which of the mesh's instances each bit is (-1: none), and which bit each of those is. */
	private readonly places = new Int16Array(MAX_BITS).fill(-1);
	private readonly drawn: number[] = [];
	/** The instances that are somewhere else than they were, and those that are another bit. */
	private readonly moved: Span = { from: MAX_BITS, to: 0 };
	private readonly dressed: Span = { from: MAX_BITS, to: 0 };

	constructor() {
		// (Each bit drawn as what it is (`rubble.ts`: the material rubble and furniture are drawn in, so its shader
		// program), its colour its own: an instance's colour tints it.)
		// (A chip of broken stone, sharp-edged: each scaled and turned its own way, no two bits look alike.)
		this.mesh = new THREE.InstancedMesh(fractured(11, 4), rubbleMaterial(), MAX_BITS);
		this.dress = new Dress(this.mesh, true);
		this.send();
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
		this.places.fill(-1);
		this.drawn.length = 0;
		this.next = 0;
		this.moving = 0;
		this.send();
	}

	/** Have one drawn (of no size) with none lying about, so its shader is ready before anything breaks: see `GameView.warmUp`. */
	showExtras(on: boolean): void {
		if (this.drawn.length > 0) return;
		this.mesh.setMatrixAt(0, this.m.makeScale(0, 0, 0));
		widen(this.moved, 0);
		this.send();
		this.mesh.count = on ? 1 : 0;
		this.mesh.visible = on;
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
			tipping: -1,
			rest: null,
			color: t.color.clone(),
			stuff: t.stuff ?? "concrete",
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
			if (this.stirring[i] === 1) this.moving--;
			this.hide(i);
			this.bits[i] = bit;
		}
		this.stirring[i] = 1;
		this.moving++;
		this.spots[i * 4 + 3] = Math.hypot(bit.hx, bit.hy, bit.hz);
		this.show(i);
		this.send();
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
		// (It's past all of them, every frame, and hardly any are moving: so it's a list of which are that's read.)
		for (let i = 0; i < this.bits.length; i++) {
			const moves = this.stirring[i] === 1;
			if (moves ? dt <= 0 : !regrade) continue;
			const b = this.bits[i] as Bit;
			if (moves) this.move(i, b, dt, ground);
			// The ground under it has moved (a crater dug, a furrow ploughed): it goes with it.
			else if (ground) b.y = ground(b.x, b.z, b.y) + this.reach(b);
			this.draw(i, b);
		}
		this.send();
	}

	/** Have only those drawn that can be in this picture, or whose shadow can. */
	look(picture: InPicture): void {
		const { spots, places } = this;
		// (Plain sums, with nothing made on the way: it's all of them, every frame.)
		for (let i = 0; i < this.bits.length; i++) {
			const k = i * 4;
			const y = spots[k + 1] as number;
			const seen = picture.sees(spots[k] as number, y, spots[k + 2] as number, spots[k + 3] as number, true);
			if (seen === (places[i] as number) >= 0) continue;
			if (seen) this.show(i);
			else this.hide(i);
		}
		this.send();
	}

	/** How far its lowest point is below its middle, as it's turned now. */
	private reach(b: Bit): number {
		const e = this.m.makeRotationFromQuaternion(b.q).elements;
		// (The world-up part of each of its axes, times how far it reaches along it.)
		return Math.abs(e[1] as number) * b.hx + Math.abs(e[5] as number) * b.hy + Math.abs(e[9] as number) * b.hz;
	}

	private move(i: number, b: Bit, dt: number, ground?: (x: number, z: number, y: number) => number): void {
		if (b.tipping >= 0) {
			// Tipping over onto its broadest face, where it lies.
			b.tipping += dt;
			b.q.slerp(b.rest as THREE.Quaternion, 1 - Math.exp(-dt / (TIP * 0.3)));
			b.y = (ground ? ground(b.x, b.z, b.y) : 0) + this.reach(b);
			if (b.tipping >= TIP) {
				b.q.copy(b.rest as THREE.Quaternion);
				b.y = (ground ? ground(b.x, b.z, b.y) : 0) + this.reach(b);
				this.stirring[i] = 0;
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

	/** Have a bit drawn, from now on, as the next instance there is. */
	private show(i: number): void {
		this.wear(this.drawn.push(i) - 1, i);
	}

	/** And no more: whichever is the last instance is that one from now on. */
	private hide(i: number): void {
		const place = this.places[i] as number;
		if (place < 0) return;
		const last = this.drawn.pop() as number;
		if (last !== i) this.wear(place, last);
		this.places[i] = -1;
	}

	/** This instance is this bit: it looks like it, and is where it is. */
	private wear(place: number, i: number): void {
		const b = this.bits[i] as Bit;
		this.places[i] = place;
		this.drawn[place] = i;
		this.dress.paint(place, b.color);
		this.dress.set(place, b.stuff, b.hx * 2, b.hy * 2, b.hz * 2);
		widen(this.dressed, place);
		this.draw(i, b);
	}

	private draw(i: number, b: Bit): void {
		this.spots[i * 4] = b.x;
		this.spots[i * 4 + 1] = b.y;
		this.spots[i * 4 + 2] = b.z;
		const place = this.places[i] as number;
		if (place < 0) return;
		this.m.compose(this.p.set(b.x, b.y, b.z), b.q, this.s.set(b.hx * 2, b.hy * 2, b.hz * 2));
		this.mesh.setMatrixAt(place, this.m);
		widen(this.moved, place);
	}

	/** Say how many are to be drawn, and what of them has changed. */
	private send(): void {
		const { moved, dressed } = this;
		this.mesh.count = this.drawn.length;
		this.mesh.visible = this.drawn.length > 0;
		if (moved.to > moved.from) changed(this.mesh.instanceMatrix, moved.from, moved.to - moved.from);
		if (dressed.to > dressed.from) this.dress.send(dressed.from, dressed.to - dressed.from);
		for (const s of [moved, dressed]) {
			s.from = MAX_BITS;
			s.to = 0;
		}
	}
}

function widen(s: Span, place: number): void {
	s.from = Math.min(s.from, place);
	s.to = Math.max(s.to, place + 1);
}
