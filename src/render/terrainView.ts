import * as THREE from "three/webgpu";
import type { Terrain } from "../anim/terrain";
import type { CityDef } from "../content/city";
import { craterTexture } from "./effects";
import { groundTexture } from "./ground";
import { look } from "./look";
import { crackMaterial, rubbleMaterial, streetMaterial } from "./street";

/** Cracked patches laid over craters at once (the oldest is taken up for the next; the hole itself stays). */
const MAX_CRACKS = 56;
/** Rings and spokes of a cracked patch's mesh (it follows the ground's shape). */
const RINGS = 6;
const SPOKES = 18;
/** Chunks of broken paving lying about craters at once. */
const MAX_RUBBLE = 520;
/** What broken ground looks like against the paving round it (the paving's colour is multiplied by this). */
const DIRT = new THREE.Color(0x5a4c40);

interface Crack {
	mesh: THREE.Mesh;
	position: THREE.BufferAttribute;
	/** (Lit only.) */
	normal: THREE.BufferAttribute | null;
	x: number;
	z: number;
	size: number;
	turn: number;
	used: boolean;
}

/**
 * The ground, drawn: a fine mesh that takes the terrain's heights, so a
 * crater is a real hollow with a lip, lit and shadowed like everything
 * else. Broken ground is darkened to bare earth, each crater gets a patch
 * of cracks that follows its shape, and chunks of paving lie round its rim.
 * All of it is built once and reused: nothing is made when a crater is.
 */
export class TerrainView {
	readonly group = new THREE.Group();
	private readonly ground: THREE.Mesh;
	private readonly position: THREE.BufferAttribute;
	private readonly normal: THREE.BufferAttribute;
	private readonly color: THREE.BufferAttribute;
	private readonly cracks: Crack[] = [];
	/** Lit (the gritty look): the cracked patches have normals, set from the ground's slope. */
	private readonly lit = look().shading === "pbr";
	private nextCrack = 0;
	private readonly rubble: THREE.InstancedMesh;
	/** Each chunk of rubble: where it lies and how big it is (its height is the ground's). */
	private readonly rocks: { x: number; z: number; size: number; q: THREE.Quaternion }[] = [];
	private nextRock = 0;
	private seen = -1;
	private cratersSeen = 0;
	private readonly m = new THREE.Matrix4();
	private readonly v = new THREE.Vector3();
	private readonly s = new THREE.Vector3();
	private readonly e = new THREE.Euler();

	constructor(
		private readonly terrain: Terrain,
		city: CityDef,
	) {
		this.group.name = "ground";
		const size = terrain.half * 2;
		const geo = new THREE.PlaneGeometry(size, size, terrain.n, terrain.n);
		// Laid flat: rows run from −z to +z, columns from −x to +x, as the terrain's grid does.
		geo.rotateX(-Math.PI / 2);
		this.position = geo.getAttribute("position") as THREE.BufferAttribute;
		this.normal = geo.getAttribute("normal") as THREE.BufferAttribute;
		this.color = new THREE.BufferAttribute(new Float32Array(this.position.count * 3).fill(1), 3);
		geo.setAttribute("color", this.color);
		for (const a of [this.position, this.normal, this.color]) a.setUsage(THREE.DynamicDrawUsage);
		// (In the gritty look the street's material reads the vertex colours itself, for how broken the ground is.)
		const material = this.lit
			? streetMaterial(city, DIRT)
			: new THREE.MeshStandardMaterial({ map: groundTexture(city), roughness: 0.95, vertexColors: true });
		this.ground = new THREE.Mesh(geo, material);
		this.ground.position.y = 0.002;
		this.ground.receiveShadow = true;
		this.ground.frustumCulled = false;
		this.group.add(this.ground);

		// Cracked patches: flat discs whose points are set down onto the ground wherever they're laid.
		const crackMat = this.lit
			? crackMaterial(craterTexture())
			: new THREE.MeshBasicMaterial({
					map: craterTexture(),
					transparent: true,
					depthWrite: false,
					side: THREE.DoubleSide,
					polygonOffset: true,
					polygonOffsetFactor: -2,
				});
		const index: number[] = [];
		const uv: number[] = [0.5, 0.5];
		for (let r = 1; r <= RINGS; r++) {
			for (let k = 0; k < SPOKES; k++) {
				const a = (k / SPOKES) * Math.PI * 2;
				const t = r / RINGS;
				uv.push(0.5 + 0.5 * t * Math.cos(a), 0.5 + 0.5 * t * Math.sin(a));
				const here = 1 + (r - 1) * SPOKES + k;
				const next = 1 + (r - 1) * SPOKES + ((k + 1) % SPOKES);
				if (r === 1) index.push(0, next, here);
				else index.push(here - SPOKES, next, here, here - SPOKES, next - SPOKES, next);
			}
		}
		for (let i = 0; i < MAX_CRACKS; i++) {
			const g = new THREE.BufferGeometry();
			const position = new THREE.BufferAttribute(new Float32Array((1 + RINGS * SPOKES) * 3), 3);
			position.setUsage(THREE.DynamicDrawUsage);
			g.setAttribute("position", position);
			let normal: THREE.BufferAttribute | null = null;
			if (this.lit) {
				normal = new THREE.BufferAttribute(new Float32Array((1 + RINGS * SPOKES) * 3), 3);
				normal.setUsage(THREE.DynamicDrawUsage);
				g.setAttribute("normal", normal);
			}
			g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uv), 2));
			g.setIndex(index);
			const mesh = new THREE.Mesh(g, crackMat);
			mesh.renderOrder = 1;
			mesh.frustumCulled = false;
			mesh.visible = false;
			this.group.add(mesh);
			this.cracks.push({ mesh, position, normal, x: 0, z: 0, size: 1, turn: 0, used: false });
		}

		// Rubble: one instanced mesh of little blocks.
		this.rubble = new THREE.InstancedMesh(
			new THREE.BoxGeometry(1, 0.6, 0.8),
			this.lit ? rubbleMaterial() : new THREE.MeshStandardMaterial({ color: 0x8a8580, roughness: 0.95 }),
			MAX_RUBBLE,
		);
		this.rubble.castShadow = true;
		this.rubble.receiveShadow = true;
		this.rubble.frustumCulled = false;
		// (Always at least one drawn, tucked out of sight, so its shader is ready before the first crater.)
		this.m.makeScale(0, 0, 0);
		for (let i = 0; i < MAX_RUBBLE; i++) this.rubble.setMatrixAt(i, this.m);
		this.rubble.count = 1;
		this.group.add(this.rubble);
	}

	/** Show the cracked patches (or put them away): for warming up. */
	showExtras(on: boolean): void {
		for (const c of this.cracks) c.mesh.visible = on || c.used;
	}

	/** Catch up with the terrain: reshape what changed, and dress any new craters. */
	update(): void {
		const t = this.terrain;
		if (t.version === this.seen) return;
		this.seen = t.version;
		if (t.craters.length < this.cratersSeen) {
			// A new fight: everything laid on the old ground is taken up.
			this.cratersSeen = 0;
			for (const c of this.cracks) {
				c.used = false;
				c.mesh.visible = false;
			}
			this.rocks.length = 0;
			this.nextRock = 0;
			this.rubble.count = 1;
		}
		const dirty = t.dirty;
		if (dirty) {
			this.reshape(dirty);
			t.clean();
		}
		for (; this.cratersSeen < t.craters.length; this.cratersSeen++) {
			const c = t.craters[this.cratersSeen] as (typeof t.craters)[number];
			// (The little scrapes of a body sliding get no patch of their own: there'd be dozens.)
			if (c.radius >= 0.7) this.crack(c.x, c.z, c.radius * 1.25);
			this.scatter(c.x, c.z, c.radius, c.depth);
		}
		// Whatever lies on ground that has just moved goes with it.
		for (const c of this.cracks) if (c.used) this.lay(c);
		for (let i = 0; i < this.rocks.length; i++) this.placeRock(i);
		this.rubble.instanceMatrix.needsUpdate = true;
	}

	/** Take the terrain's heights (and how scorched it is) for a patch of the mesh, and relight it. */
	private reshape([i0, i1, j0, j1]: [number, number, number, number]): void {
		const t = this.terrain;
		const row = t.n + 1;
		const pos = this.position.array as Float32Array;
		const nor = this.normal.array as Float32Array;
		const col = this.color.array as Float32Array;
		const h = t.heights;
		const at = (i: number, j: number) =>
			h[Math.max(0, Math.min(t.n, j)) * row + Math.max(0, Math.min(t.n, i))] as number;
		for (let j = Math.max(0, j0 - 1); j <= Math.min(t.n, j1 + 1); j++) {
			for (let i = Math.max(0, i0 - 1); i <= Math.min(t.n, i1 + 1); i++) {
				const k = j * row + i;
				pos[k * 3 + 1] = h[k] as number;
				// The slope, from the neighbours either side.
				const sx = (at(i + 1, j) - at(i - 1, j)) / (2 * t.cell);
				const sz = (at(i, j + 1) - at(i, j - 1)) / (2 * t.cell);
				const l = Math.hypot(sx, 1, sz);
				nor[k * 3] = -sx / l;
				nor[k * 3 + 1] = 1 / l;
				nor[k * 3 + 2] = -sz / l;
				const dark = t.scorch[k] as number;
				col[k * 3] = 1 + (DIRT.r - 1) * dark;
				col[k * 3 + 1] = 1 + (DIRT.g - 1) * dark;
				col[k * 3 + 2] = 1 + (DIRT.b - 1) * dark;
			}
		}
		this.position.needsUpdate = true;
		this.normal.needsUpdate = true;
		this.color.needsUpdate = true;
	}

	/** Lay a cracked patch over a crater. */
	private crack(x: number, z: number, size: number): void {
		const c = this.cracks[this.nextCrack] as Crack;
		this.nextCrack = (this.nextCrack + 1) % this.cracks.length;
		c.x = x;
		c.z = z;
		c.size = size;
		c.turn = Math.random() * Math.PI * 2;
		c.used = true;
		c.mesh.visible = true;
	}

	/** Set a cracked patch's points down onto the ground as it is now. */
	private lay(c: Crack): void {
		const p = c.position.array as Float32Array;
		const n = c.normal ? (c.normal.array as Float32Array) : null;
		const t = this.terrain;
		const put = (k: number, x: number, z: number) => {
			p[k * 3] = x;
			p[k * 3 + 1] = t.heightAt(x, z) + 0.02;
			p[k * 3 + 2] = z;
			if (n) {
				// The ground's slope here, a cell either way.
				const sx = (t.heightAt(x + t.cell, z) - t.heightAt(x - t.cell, z)) / (2 * t.cell);
				const sz = (t.heightAt(x, z + t.cell) - t.heightAt(x, z - t.cell)) / (2 * t.cell);
				const l = Math.hypot(sx, 1, sz);
				n[k * 3] = -sx / l;
				n[k * 3 + 1] = 1 / l;
				n[k * 3 + 2] = -sz / l;
			}
		};
		put(0, c.x, c.z);
		for (let r = 1; r <= RINGS; r++) {
			for (let k = 0; k < SPOKES; k++) {
				const a = (k / SPOKES) * Math.PI * 2 + c.turn;
				const d = (r / RINGS) * c.size;
				put(1 + (r - 1) * SPOKES + k, c.x + Math.cos(a) * d, c.z + Math.sin(a) * d);
			}
		}
		c.position.needsUpdate = true;
		if (c.normal) c.normal.needsUpdate = true;
	}

	/** Throw chunks of paving out round a new crater: more, and bigger, for a bigger one. */
	private scatter(x: number, z: number, radius: number, depth: number): void {
		const count = Math.min(14, Math.round(2 + radius * 3 + depth * 10));
		for (let n = 0; n < count; n++) {
			const a = Math.random() * Math.PI * 2;
			const d = radius * (0.75 + Math.random() * 0.8);
			const rock = {
				x: x + Math.cos(a) * d,
				z: z + Math.sin(a) * d,
				size: (0.07 + Math.random() * 0.16) * Math.min(1.6, 0.7 + radius * 0.4),
				q: new THREE.Quaternion().setFromEuler(
					this.e.set(Math.random() * 0.6 - 0.3, Math.random() * 6.3, Math.random() * 0.6 - 0.3),
				),
			};
			if (this.rocks.length < MAX_RUBBLE) this.rocks.push(rock);
			else {
				this.rocks[this.nextRock] = rock;
				this.nextRock = (this.nextRock + 1) % MAX_RUBBLE;
			}
		}
		this.rubble.count = Math.max(1, this.rocks.length);
	}

	private placeRock(i: number): void {
		const r = this.rocks[i] as (typeof this.rocks)[number];
		this.m.compose(
			this.v.set(r.x, this.terrain.heightAt(r.x, r.z) + r.size * 0.25, r.z),
			r.q,
			this.s.set(r.size, r.size, r.size),
		);
		this.rubble.setMatrixAt(i, this.m);
	}
}
