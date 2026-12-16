import * as THREE from "three/webgpu";
import type { Debris, Throw } from "./debris";
import { look, muted } from "./look";

/**
 * What broken ground throws out, as data (metres, m/s). Real ground that
 * takes a body doesn't throw a few blocks: it throws a lot of grit and
 * crushed stone, fewer bigger stones, a piece or two of the paving or tarmac
 * itself (flat, the thickness of the surface) and, from a deep hole, clods of
 * the earth under it. The fine stuff goes furthest and fastest; the slabs are
 * only levered up and tipped over by the rim. All of it leaves outward from
 * the hole and is carried on the way the body was going.
 */
export const EJECTA = {
	/** Grit: how many for an impact of power 0 and 1, how big across, how fast, and how much of the body's own speed it's carried on with. */
	grit: { count: [6, 54], size: [0.012, 0.032], speed: [1.5, 7.5], carry: 0.45 },
	/** Stones and lumps of crushed surface. */
	stones: { count: [2, 16], size: [0.035, 0.08], speed: [1, 4.5], carry: 0.3 },
	/** Pieces of the surface itself (only out of a big enough hole): how thick next to how wide. */
	slabs: { from: 0.4, count: [1, 5], size: [0.12, 0.3], thick: [0.2, 0.32], speed: [0.6, 2.4], carry: 0.12 },
	/** Clods of the earth under the surface (only out of a deep enough hole, metres). */
	clods: { deeper: 0.11, count: [2, 10], size: [0.03, 0.08], speed: [0.8, 3.2], carry: 0.2 },
	/** How steeply it all leaves the hole (radians from the ground). */
	angle: [0.5, 1.15],
	/** Crushed stone is paler than the surface it came out of, earth darker. */
	crushed: 0x6f6a62,
	earth: 0x3b332a,
	/**
	 * A body sliding across the ground: a spray of grit off the front of it
	 * (forward and out to the sides) every so far, at so many a time, at
	 * about this share of the body's speed.
	 */
	slide: { every: 0.12, count: [2, 5], size: [0.01, 0.035], share: [0.45, 0.95], side: 2.2, up: [0.4, 1.8] },
	/** Stones lying about jump when a blow shakes the ground, late in a fight (see HEAT): how many, how big, how fast they go up and out. */
	hop: { count: [3, 14], size: [0.02, 0.07], up: [1.2, 4.2], out: 0.9 },
} as const;

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const range = (r: readonly [number, number], k: number) => r[0] + (r[1] - r[0]) * k;

/** Throws what broken ground throws (into `debris`), coloured by the ground it came out of. */
export class Ejecta {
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
	private readonly surface = new THREE.Color();
	/** A piece of the surface broken off: its colour, but grimy and in its own shade (it was the top of the ground). */
	private readonly slab = new THREE.Color();
	private readonly crushed = new THREE.Color();
	private readonly earth = new THREE.Color();

	constructor(
		private readonly debris: Debris,
		/** What colour the ground is at a spot (null: a plain grey street). */
		private readonly colorAt: ((x: number, z: number, out: THREE.Color) => THREE.Color) | null,
		/** How high the ground is at a spot. */
		private readonly heightAt: (x: number, z: number) => number,
	) {}

	/** The ground's colours about a spot: its surface, crushed, and the earth under it. */
	private tones(x: number, z: number): void {
		if (this.colorAt) this.colorAt(x, z, this.surface);
		else this.surface.setHex(muted(0x8a8580));
		const pbr = look().shading === "pbr";
		this.crushed.setHex(pbr ? muted(EJECTA.crushed, 0.8) : EJECTA.crushed).lerp(this.surface, 0.5);
		this.earth.setHex(pbr ? muted(EJECTA.earth, 0.8) : EJECTA.earth);
		this.slab.copy(this.surface).lerp(this.earth, 0.18).multiplyScalar(0.82);
	}

	/**
	 * The ground has broken under an impact: a hole `radius` across and
	 * `depth` deep at (x, z), by something going (vx, vz) along the ground,
	 * as hard as `power` (0 to 1).
	 */
	crater(x: number, z: number, radius: number, depth: number, vx: number, vz: number, power: number): void {
		const p = Math.max(0, Math.min(1, power));
		this.tones(x, z);
		const E = EJECTA;
		this.kind(x, z, radius, vx, vz, p, E.grit, 0.8, 1.4, 0.5, 0.9, this.crushed, 0.4);
		this.kind(x, z, radius, vx, vz, p, E.stones, 0.75, 1.5, 0.55, 1, this.crushed, 0.6);
		if (p >= E.slabs.from && radius >= 0.6) {
			const k = (p - E.slabs.from) / (1 - E.slabs.from);
			this.kind(x, z, radius, vx, vz, k, E.slabs, 0.65, 1.4, E.slabs.thick[0], E.slabs.thick[1], this.slab, 1, true);
		}
		if (depth >= E.clods.deeper) this.kind(x, z, radius * 0.6, vx, vz, p, E.clods, 0.7, 1.3, 0.6, 1, this.earth, 1);
	}

	/**
	 * One kind of piece: `n` of them (by power), each leaving from somewhere
	 * in the hole, outward from its middle and up, sized and coloured as said
	 * (`mix` of the way from crushed stone to the ground's own colour).
	 */
	private kind(
		x: number,
		z: number,
		radius: number,
		vx: number,
		vz: number,
		power: number,
		spec: {
			count: readonly [number, number];
			size: readonly [number, number];
			speed: readonly [number, number];
			carry: number;
		},
		long0: number,
		long1: number,
		flat0: number,
		flat1: number,
		color: THREE.Color,
		mix: number,
		rim = false,
	): void {
		const t = this.t;
		// (More out of a bigger hole: the counts are for one about a metre and a half across.)
		const n = Math.round(range(spec.count, power) * Math.max(0.6, Math.min(2.5, radius / 0.75)));
		const pbr = look().shading === "pbr";
		for (let i = 0; i < n; i++) {
			const a = Math.random() * Math.PI * 2;
			// (Slabs come off the rim, levered up; the rest from all over the hole.)
			const r = radius * (rim ? rnd(0.7, 1) : Math.sqrt(Math.random()) * 0.8);
			t.x = x + Math.cos(a) * r;
			t.z = z + Math.sin(a) * r;
			t.size = rnd(spec.size[0], spec.size[1]) * (rim ? 1 : 0.8 + 0.4 * power);
			t.long = rnd(long0, long1);
			t.flat = rnd(flat0, flat1);
			t.y = this.heightAt(t.x, t.z) + t.size * 0.5;
			// Out from the middle of the hole and up: the fine stuff faster (each one its own), carried on with the body.
			const tilt = rnd(EJECTA.angle[0], EJECTA.angle[1]);
			const v = range(spec.speed, power) * rnd(0.45, 1.15);
			t.vx = Math.cos(a) * Math.cos(tilt) * v + vx * spec.carry * rnd(0.6, 1.2);
			t.vz = Math.sin(a) * Math.cos(tilt) * v + vz * spec.carry * rnd(0.6, 1.2);
			t.vy = Math.sin(tilt) * v * (rim ? 0.8 : 1);
			t.spin = rim ? rnd(4, 9) : rnd(3, 18);
			t.color.copy(this.crushed).lerp(color, mix);
			t.color.multiplyScalar(pbr ? rnd(0.72, 1.18) : rnd(0.85, 1.12));
			this.debris.fling(t);
		}
	}

	/** The ground shaken by a blow over it: stones and grit jump, all round (x, z) out to `radius`, by `power` (0 to 1). */
	hop(x: number, z: number, radius: number, power: number): void {
		const H = EJECTA.hop;
		const p = Math.max(0, Math.min(1, power));
		this.tones(x, z);
		const t = this.t;
		const pbr = look().shading === "pbr";
		const n = Math.round(range(H.count, p));
		for (let i = 0; i < n; i++) {
			const a = Math.random() * Math.PI * 2;
			// (Harder the nearer they are to it.)
			const far = Math.sqrt(Math.random());
			const r = radius * (0.2 + 0.8 * far);
			t.x = x + Math.cos(a) * r;
			t.z = z + Math.sin(a) * r;
			t.size = range(H.size, Math.random() ** 2) * (0.7 + 0.3 * p);
			t.long = rnd(0.75, 1.5);
			t.flat = rnd(0.5, 0.95);
			t.y = this.heightAt(t.x, t.z) + t.size * 0.5;
			t.vy = range(H.up, p) * rnd(0.5, 1) * (1.1 - 0.5 * far);
			t.vx = Math.cos(a) * H.out * rnd(0.2, 1);
			t.vz = Math.sin(a) * H.out * rnd(0.2, 1);
			t.spin = rnd(4, 18);
			t.color
				.copy(this.crushed)
				.lerp(this.surface, 0.5)
				.multiplyScalar(pbr ? rnd(0.75, 1.15) : rnd(0.85, 1.1));
			this.debris.fling(t);
		}
	}

	/**
	 * A body sliding across the ground at (x, z), going (vx, vz): grit
	 * sprayed off the front of it, forward and out to the sides, low.
	 */
	slide(x: number, z: number, vx: number, vz: number): void {
		const S = EJECTA.slide;
		const speed = Math.hypot(vx, vz);
		if (speed < 0.5) return;
		const fx = vx / speed;
		const fz = vz / speed;
		this.tones(x, z);
		const t = this.t;
		const pbr = look().shading === "pbr";
		const n = Math.round(rnd(S.count[0], S.count[1] + 0.99) - 0.49);
		for (let i = 0; i < n; i++) {
			// From under the leading edge of the body, a little to one side or the other.
			const across = rnd(-0.3, 0.3);
			t.x = x + fx * 0.3 - fz * across;
			t.z = z + fz * 0.3 + fx * across;
			t.size = rnd(S.size[0], S.size[1]);
			t.long = rnd(0.8, 1.4);
			t.flat = rnd(0.5, 0.9);
			t.y = this.heightAt(t.x, t.z) + t.size;
			const ahead = speed * rnd(S.share[0], S.share[1]);
			// (Out to the side it's on, the way a bow wave goes.)
			const side = Math.sign(across || 1) * rnd(0.3, 1) * S.side;
			t.vx = fx * ahead - fz * side;
			t.vz = fz * ahead + fx * side;
			t.vy = rnd(S.up[0], S.up[1]);
			t.spin = rnd(6, 20);
			t.color
				.copy(this.crushed)
				.lerp(this.surface, 0.45)
				.multiplyScalar(pbr ? rnd(0.75, 1.15) : rnd(0.85, 1.1));
			this.debris.fling(t);
		}
	}
}
