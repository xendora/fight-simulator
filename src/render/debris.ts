import * as THREE from "three/webgpu";
import { look, muted } from "./look";

/** Bits of debris about at once: the oldest are taken up for the next. */
const MAX_BITS = 900;
const GRAVITY = 22;
/** A bit going slower than this when it meets the ground stays where it is (m/s). */
const REST = 1.1;

interface Bit {
	x: number;
	y: number;
	z: number;
	vx: number;
	vy: number;
	vz: number;
	/** Its tumble: an axis and a speed (rad/s), and how far round it is. */
	ax: number;
	ay: number;
	az: number;
	spin: number;
	turn: number;
	size: number;
	/** How long and how flat it is next to its size: a splinter, a slab, a lump. */
	long: number;
	flat: number;
	moving: boolean;
}

/** A knocked-about lump: a small block with its corners pushed in unevenly. */
function lump(): THREE.BufferGeometry {
	const box = new THREE.BoxGeometry(1, 1, 1);
	const pos = box.getAttribute("position") as THREE.BufferAttribute;
	// (Each corner is on three faces: every copy of it moves the same way.)
	const pull = [0.72, 1, 0.8, 0.62, 0.9, 0.68, 1, 0.76];
	for (let i = 0; i < pos.count; i++) {
		const x = pos.getX(i);
		const y = pos.getY(i);
		const z = pos.getZ(i);
		const k = pull[(x > 0 ? 1 : 0) + (y > 0 ? 2 : 0) + (z > 0 ? 4 : 0)] as number;
		pos.setXYZ(i, x * k, y * (1.5 - k * 0.6), z * k);
	}
	const shape = box.toNonIndexed();
	shape.computeVertexNormals();
	box.dispose();
	return shape;
}

/**
 * What flies off things when they break: chips of masonry out of a wall,
 * splinters off a crate, shards off a car. Each bit is thrown, falls,
 * bounces and comes to rest on the ground, where it stays for the fight.
 * Purely for show: the bits touch nothing but the ground.
 *
 * One instanced mesh, built once; a new burst only moves bits that already
 * exist, so nothing is made when something breaks.
 */
export class Debris {
	readonly mesh: THREE.InstancedMesh;
	private readonly bits: Bit[] = [];
	private next = 0;
	/** How many are still in the air. */
	private moving = 0;
	private readonly m = new THREE.Matrix4();
	private readonly p = new THREE.Vector3();
	private readonly q = new THREE.Quaternion();
	private readonly s = new THREE.Vector3();
	private readonly axis = new THREE.Vector3();
	private readonly tint = new THREE.Color();
	private readonly base = new THREE.Color();

	constructor() {
		this.mesh = new THREE.InstancedMesh(
			lump(),
			new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, flatShading: true }),
			MAX_BITS,
		);
		this.m.makeScale(0, 0, 0);
		const white = new THREE.Color(1, 1, 1);
		for (let i = 0; i < MAX_BITS; i++) {
			this.mesh.setMatrixAt(i, this.m);
			this.mesh.setColorAt(i, white);
		}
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
	 */
	burst(
		at: Readonly<{ x: number; y: number; z: number }>,
		dir: Readonly<{ x: number; y: number; z: number }>,
		count: number,
		speed: number,
		size: number,
		color: THREE.Color,
		shape = 0,
	): void {
		// (Colours come as the comic look has them: in the gritty one, worn down to its muted palette.)
		const pbr = look().shading === "pbr";
		const base = pbr ? this.base.setHex(muted(color.getHex(), 0.8)) : color;
		for (let n = 0; n < count; n++) {
			// Mostly the way it was knocked, spread into a wide cone; always a little up.
			const a = Math.random() * Math.PI * 2;
			const out = 0.35 + Math.random() * 0.75;
			const v = speed * (0.35 + Math.random() * 0.85);
			const bit: Bit = {
				x: at.x + (Math.random() - 0.5) * 0.8,
				y: Math.max(0.05, at.y + (Math.random() - 0.5) * 0.8),
				z: at.z + (Math.random() - 0.5) * 0.8,
				vx: (dir.x + Math.cos(a) * out) * v,
				vy: (dir.y + 0.25 + Math.random() * 0.7) * v,
				vz: (dir.z + Math.sin(a) * out) * v,
				ax: Math.random() - 0.5,
				ay: Math.random() - 0.5,
				az: Math.random() - 0.5,
				spin: 4 + Math.random() * 14,
				turn: Math.random() * 6.3,
				size: size * (0.45 + Math.random() * 1.1),
				long: shape === 1 ? 2.2 + Math.random() * 2.5 : 0.8 + Math.random() * 0.9,
				flat: shape === 1 ? 0.25 + Math.random() * 0.3 : 0.5 + Math.random() * 0.6,
				moving: true,
			};
			let i = this.bits.length;
			if (i < MAX_BITS) this.bits.push(bit);
			else {
				i = this.next;
				this.next = (this.next + 1) % MAX_BITS;
				if (this.bits[i]?.moving) this.moving--;
				this.bits[i] = bit;
			}
			this.moving++;
			// Each a little lighter or darker than the rest.
			this.mesh.setColorAt(
				i,
				this.tint.copy(base).multiplyScalar(pbr ? 0.6 + Math.random() * 0.55 : 0.75 + Math.random() * 0.4),
			);
		}
		this.mesh.count = Math.max(1, this.bits.length);
		if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
	}

	/**
	 * @param dt game seconds (none while paused)
	 * @param ground how high the ground is at a point (craters and all)
	 */
	update(dt: number, ground?: (x: number, z: number) => number): void {
		if (this.moving === 0 || dt <= 0) return;
		for (const [i, b] of this.bits.entries()) {
			if (!b.moving) continue;
			b.vy -= GRAVITY * dt;
			b.x += b.vx * dt;
			b.y += b.vy * dt;
			b.z += b.vz * dt;
			b.turn += b.spin * dt;
			const floor = (ground ? ground(b.x, b.z) : 0) + b.size * b.flat * 0.5;
			if (b.y <= floor) {
				b.y = floor;
				if (-b.vy < REST * 2.5 && Math.hypot(b.vx, b.vz) < REST) {
					b.moving = false;
					this.moving--;
				} else {
					// A bounce: most of the speed goes, and the tumble slows.
					b.vy = -b.vy * 0.32;
					b.vx *= 0.55;
					b.vz *= 0.55;
					b.spin *= 0.6;
				}
			}
			this.m.compose(
				this.p.set(b.x, b.y, b.z),
				this.q.setFromAxisAngle(this.axis.set(b.ax, b.ay, b.az).normalize(), b.turn),
				this.s.set(b.size * b.long, b.size * b.flat, b.size),
			);
			this.mesh.setMatrixAt(i, this.m);
		}
		this.mesh.instanceMatrix.needsUpdate = true;
	}
}
