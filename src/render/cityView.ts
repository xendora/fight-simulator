import * as THREE from "three/webgpu";
import type { Terrain } from "../anim/terrain";
import type { WallDents } from "../anim/wallDents";
import type { CityDef, StructureDef } from "../content/city";
import { type Destruction, GONE, INTACT } from "../sim/destruction";
import type { Vec3 } from "../sim/vec";
import { TerrainView } from "./terrainView";
import { WALL_RECESS, WallView } from "./wallView";

/** Wall colours for each building palette. */
const PALETTES: Record<StructureDef["palette"], { wall: number; trim: number; roof: number }> = {
	brick: { wall: 0x9c4a36, trim: 0xd9cbb3, roof: 0x4a4a4e },
	concrete: { wall: 0x9ea2a6, trim: 0x7d8186, roof: 0x55595e },
	stucco: { wall: 0xe0c9a0, trim: 0xf3ead6, roof: 0x6b5a4c },
	glass: { wall: 0x7f97a8, trim: 0xc9d3da, roof: 0x4c5660 },
};

/** Shading of each chunk kind against its palette. */
const RAND_SHADE = [0.94, 1, 1.05, 0.97, 1.02];

/** A canvas texture drawn once by `paint`. */
function canvasTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	paint(canvas.getContext("2d") as CanvasRenderingContext2D);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}

/** A window: frame, two panes and a sill, on a wall-coloured border (tinted per building). */
function windowTexture(): THREE.CanvasTexture {
	return canvasTexture(128, 128, (g) => {
		g.fillStyle = "#ffffff";
		g.fillRect(0, 0, 128, 128);
		g.fillStyle = "#2a3a4c";
		g.fillRect(18, 16, 92, 92);
		const glass = g.createLinearGradient(18, 16, 110, 108);
		glass.addColorStop(0, "#9fc3e0");
		glass.addColorStop(0.5, "#5d84a8");
		glass.addColorStop(1, "#3a5878");
		g.fillStyle = glass;
		g.fillRect(24, 22, 38, 80);
		g.fillRect(66, 22, 38, 80);
		g.fillStyle = "rgba(255,255,255,0.35)";
		g.fillRect(28, 26, 8, 40);
		g.fillRect(70, 26, 8, 40);
		g.fillStyle = "#cfc8bd";
		g.fillRect(12, 106, 104, 8);
	});
}

/** Streets, pavements and a paved plaza, 60 m square. */
function groundTexture(city: CityDef): THREE.CanvasTexture {
	const size = 2048;
	const half = city.halfSize;
	const px = (m: number) => ((m + half) / (2 * half)) * size;
	return canvasTexture(size, size, (g) => {
		// Asphalt with a little grain.
		g.fillStyle = "#3d3f43";
		g.fillRect(0, 0, size, size);
		let seed = 3;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		for (let i = 0; i < 9000; i++) {
			g.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.06)";
			g.fillRect(rand() * size, rand() * size, 3, 3);
		}
		// Pavements round each building.
		g.fillStyle = "#8d8a84";
		for (const s of city.structures) {
			const pad = 2.5;
			g.fillRect(
				px(s.center.x - s.size.x / 2 - pad),
				px(s.center.z - s.size.z / 2 - pad),
				((s.size.x + 2 * pad) / (2 * half)) * size,
				((s.size.z + 2 * pad) / (2 * half)) * size,
			);
		}
		// Paved plaza in the middle.
		const p0 = px(-11);
		const p1 = px(11);
		g.fillStyle = "#a59d8f";
		g.fillRect(p0, p0, p1 - p0, p1 - p0);
		g.strokeStyle = "rgba(60,55,50,0.35)";
		g.lineWidth = 2;
		for (let m = -11; m <= 11; m += 1.5) {
			g.beginPath();
			g.moveTo(px(m), p0);
			g.lineTo(px(m), p1);
			g.moveTo(p0, px(m));
			g.lineTo(p1, px(m));
			g.stroke();
		}
		// Lane markings along the streets that cross the block.
		g.strokeStyle = "#e8d56a";
		g.lineWidth = 6;
		g.setLineDash([40, 30]);
		for (const m of [-12.5, 12.5]) {
			g.beginPath();
			g.moveTo(px(m), 0);
			g.lineTo(px(m), size);
			g.moveTo(0, px(m));
			g.lineTo(size, px(m));
			g.stroke();
		}
		g.setLineDash([]);
	});
}

/** One chunk of a building, as drawn. */
interface Slot {
	/** Which mesh draws it whole, and which instance in it. */
	mesh: THREE.InstancedMesh;
	index: number;
	chunk: number;
	/** Its colour whole (an instance colour: windows are white, tinted by their material), and as a broken piece. */
	color: THREE.Color;
	broken: THREE.Color;
	/** 0 while untouched; once something next to it has broken away, a number its cracks are drawn from. */
	scar: number;
}

interface BuildingMeshes {
	structure: StructureDef;
	solid: THREE.InstancedMesh;
	windows: THREE.InstancedMesh;
	/** For each chunk of the building: which mesh, and which instance in it. */
	slots: Slot[];
	box: THREE.Box3;
	/** How far each chunk is cut away so a fighter behind it can be seen: 0 (whole) to 1 (gone). */
	cut: Float32Array;
	/** Some chunk is cut away (so there's easing back to do). */
	cutting: boolean;
}

/** How many shapes of broken piece there are (a chunk keeps the one it's given). */
const SHAPES = 3;
/** Chunks with their middles this close to one that broke away are left cracked and blackened (metres). */
const SCAR_REACH = 1.9;

/** A steady pseudo-random number in 0..1. */
function steady(n: number): number {
	let h = Math.imul(n | 0, 374761393);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967295;
}

/**
 * A broken piece of wall: a unit block with its corners knocked off, its
 * edges chipped and its faces uneven, so that what falls out of a building
 * is rubble and not a neat box. (Never bigger than the block it came from.)
 */
function brokenShape(seed: number): THREE.BufferGeometry {
	const box = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
	const pos = box.getAttribute("position") as THREE.BufferAttribute;
	for (let i = 0; i < pos.count; i++) {
		const at = [pos.getX(i), pos.getY(i), pos.getZ(i)] as [number, number, number];
		// The same point is on up to three faces: every copy of it must move the same way.
		const key = Math.round(at[0] * 2) * 9 + Math.round(at[1] * 2) * 3 + Math.round(at[2] * 2) + seed * 131;
		// How many of its coordinates are on the outside of the block: 3 at a corner, 2 on an edge, 1 in a face.
		const outer = at.filter((v) => Math.abs(v) > 0.49).length;
		const bite =
			outer === 3 ? 0.1 + 0.26 * steady(key) : outer === 2 ? 0.02 + 0.14 * steady(key + 1) : 0.07 * steady(key + 2);
		for (let k = 0; k < 3; k++) {
			const v = at[k] as number;
			// Outside coordinates are pulled in; the others slide about a little.
			at[k] =
				Math.abs(v) > 0.49
					? v * (1 - bite * (0.6 + 0.8 * steady(key + 7 + k)))
					: v + (steady(key + 11 + k) - 0.5) * 0.16;
		}
		pos.setXYZ(i, at[0], at[1], at[2]);
	}
	const shape = box.toNonIndexed();
	shape.computeVertexNormals();
	box.dispose();
	return shape;
}

/** Chunks this close to the line from the camera to a fighter are cut away (metres). */
const CUT_RADIUS = 2.3;
/** How fast a chunk shrinks away or comes back (1/s). */
const CUT_RATE = 12;

/**
 * The city's look: ground, barriers, a skyline beyond, and buildings drawn
 * as instanced chunks that follow the simulation as they break loose.
 */
export class CityView {
	readonly group = new THREE.Group();
	private readonly buildings: BuildingMeshes[] = [];
	private readonly m = new THREE.Matrix4();
	private readonly p = new THREE.Vector3();
	private readonly q = new THREE.Quaternion();
	private readonly qb = new THREE.Quaternion();
	private readonly s = new THREE.Vector3();
	private readonly ray = new THREE.Ray();
	private readonly hidden = new THREE.Matrix4().makeScale(0, 0, 0);
	private readonly e = new THREE.Euler();
	private readonly tint = new THREE.Color();
	/** Chunks that have broken loose are drawn as rubble: one mesh for each shape of broken piece. */
	private readonly rubble: THREE.InstancedMesh[] = [];
	/** Each chunk: still part of its building when last looked at (1), or not (0). */
	private whole = new Uint8Array(0);
	/** How many loose chunks of each shape there are this frame, and were drawn last frame. */
	private readonly loose = new Array<number>(SHAPES).fill(0);
	private readonly looseDrawn = new Array<number>(SHAPES).fill(0);

	/** The ground, where it can be dug into craters. */
	readonly ground: TerrainView | null = null;
	readonly wallView: WallView | null = null;

	constructor(
		private readonly city: CityDef,
		private destruction: Destruction,
		private readonly terrain: Terrain | null = null,
		private readonly walls: WallDents | null = null,
	) {
		this.group.name = "city";
		if (walls) {
			this.wallView = new WallView(walls);
			this.group.add(this.wallView.group);
		}
		if (terrain) {
			this.ground = new TerrainView(terrain, groundTexture(city));
			this.group.add(this.ground.group);
		}
		this.buildGround(city);
		this.buildSkyline(city);
		const unit = new THREE.BoxGeometry(1, 1, 1);
		const windowTex = windowTexture();
		let first = 0;
		for (const structure of city.structures) {
			const colors = PALETTES[structure.palette];
			const solidMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.02 });
			const windowMat = new THREE.MeshStandardMaterial({
				map: windowTex,
				color: colors.wall,
				roughness: 0.4,
				metalness: 0.15,
			});
			const kinds = structure.chunks.map((c) => c.kind);
			const nWindows = kinds.filter((k) => k === "window").length;
			const solid = new THREE.InstancedMesh(unit, solidMat, kinds.length - nWindows);
			const windows = new THREE.InstancedMesh(unit, windowMat, Math.max(1, nWindows));
			windows.count = nWindows;
			for (const mesh of [solid, windows]) {
				mesh.castShadow = true;
				mesh.receiveShadow = true;
				mesh.frustumCulled = false;
				this.group.add(mesh);
			}
			const slots: BuildingMeshes["slots"] = [];
			let si = 0;
			let wi = 0;
			for (const [k, def] of structure.chunks.entries()) {
				const isWindow = def.kind === "window";
				const mesh = isWindow ? windows : solid;
				const index = isWindow ? wi++ : si++;
				const base = def.kind === "roof" ? colors.roof : def.kind === "trim" ? colors.trim : colors.wall;
				const shade = RAND_SHADE[k % RAND_SHADE.length] as number;
				// (A window's colour comes from its material; its instance colour only ever darkens it.)
				const color = isWindow ? new THREE.Color(1, 1, 1) : new THREE.Color(base).multiplyScalar(shade);
				// Broken open, a piece shows what it's made of: a little darker and duller than its face.
				const broken = new THREE.Color(isWindow ? colors.wall : base).multiplyScalar(0.78 * shade);
				const slot: Slot = { mesh, index, chunk: first + k, color, broken, scar: 0 };
				slots.push(slot);
				this.place(slot, def, 0);
				mesh.setColorAt(index, color);
			}
			solid.instanceMatrix.needsUpdate = true;
			windows.instanceMatrix.needsUpdate = true;
			for (const mesh of [solid, windows]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
			const box = new THREE.Box3(
				new THREE.Vector3(structure.center.x - structure.size.x / 2, 0, structure.center.z - structure.size.z / 2),
				new THREE.Vector3(
					structure.center.x + structure.size.x / 2,
					structure.height,
					structure.center.z + structure.size.z / 2,
				),
			);
			this.buildings.push({
				structure,
				solid,
				windows,
				slots,
				box,
				cut: new Float32Array(slots.length),
				cutting: false,
			});
			first += structure.chunks.length;
		}
		this.whole = new Uint8Array(first).fill(1);
		// Rubble: every loose chunk, whichever building it fell from, in one of a few shapes.
		const rubbleMat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, flatShading: true });
		const white = new THREE.Color(1, 1, 1);
		for (let shape = 0; shape < SHAPES; shape++) {
			const mesh = new THREE.InstancedMesh(brokenShape(shape + 1), rubbleMat, Math.ceil(first / SHAPES) + 1);
			for (let i = 0; i < mesh.count; i++) {
				mesh.setMatrixAt(i, this.hidden);
				mesh.setColorAt(i, white);
			}
			// (Always at least one drawn, of no size, so its shader is ready before anything breaks.)
			mesh.count = 1;
			mesh.castShadow = true;
			mesh.receiveShadow = true;
			mesh.frustumCulled = false;
			this.rubble.push(mesh);
			this.group.add(mesh);
		}
	}

	/**
	 * Put a chunk in its place in its building, cut away for the camera by
	 * `cut` (0: whole, 1: gone). One left cracked by a break beside it sits a
	 * little shrunk and askew, so the edge of a hole is ragged and split.
	 */
	private place(slot: Slot, def: { center: Vec3; half: Vec3 }, cut: number): void {
		let size = 1 - cut;
		this.q.identity();
		if (slot.scar > 0) {
			const r = (n: number) => steady(slot.scar * 13 + n) - 0.5;
			size *= 0.93 + 0.06 * r(0);
			this.q.setFromEuler(this.e.set(r(1) * 0.1, r(2) * 0.1, r(3) * 0.1));
		}
		this.m.compose(
			this.p.set(def.center.x, def.center.y, def.center.z),
			this.q,
			this.s.set(def.half.x * 2 * size, def.half.y * 2 * size, def.half.z * 2 * size),
		);
		slot.mesh.setMatrixAt(slot.index, this.m);
	}

	/** A chunk has just broken away: the ones still standing next to it are left cracked and blackened. */
	private scarRound(b: BuildingMeshes, gone: Slot): void {
		const d = this.destruction;
		const from = d.def(gone.chunk).center;
		for (const [k, slot] of b.slots.entries()) {
			if (slot.scar > 0 || d.state(slot.chunk) !== INTACT) continue;
			const def = d.def(slot.chunk);
			const c = def.center;
			if (Math.hypot(c.x - from.x, c.y - from.y, c.z - from.z) > SCAR_REACH) continue;
			slot.scar = slot.chunk + 1;
			this.place(slot, def, b.cut[k] as number);
			slot.mesh.setColorAt(slot.index, this.tint.copy(slot.color).multiplyScalar(0.55 + 0.25 * steady(slot.scar)));
			if (slot.mesh.instanceColor) slot.mesh.instanceColor.needsUpdate = true;
			slot.mesh.instanceMatrix.needsUpdate = true;
		}
	}

	/** What a building at (or by) a point is made of, as a colour: for the bits that fly off it. */
	colorAt(point: Readonly<Vec3>, out: THREE.Color): THREE.Color {
		for (const b of this.buildings) {
			if (b.box.distanceToPoint(this.p.set(point.x, Math.min(point.y, b.box.max.y), point.z)) < 2.5) {
				return out.setHex(PALETTES[b.structure.palette].wall).multiplyScalar(0.8);
			}
		}
		return out.setHex(0x9a968f);
	}

	/** Can this stand for that city? (The same buildings, chunk for chunk.) */
	fits(city: CityDef): boolean {
		const a = this.city.structures;
		const b = city.structures;
		return (
			city.halfSize === this.city.halfSize &&
			a.length === b.length &&
			a.every((s, i) => {
				const o = b[i] as StructureDef;
				return s.name === o.name && s.chunks.length === o.chunks.length && s.height === o.height;
			})
		);
	}

	/**
	 * How many chunks aren't drawn whole and in their place in the building
	 * (broken loose, cleared away, or cut away for the camera). For tests.
	 */
	displaced(): number {
		let n = 0;
		for (const b of this.buildings) {
			for (const slot of b.slots) {
				const def = this.destruction.def(slot.chunk);
				slot.mesh.getMatrixAt(slot.index, this.m);
				this.m.decompose(this.p, this.q, this.s);
				const moved = Math.hypot(this.p.x - def.center.x, this.p.y - def.center.y, this.p.z - def.center.z) > 0.01;
				if (moved || Math.abs(this.s.x - def.half.x * 2) > 0.01 || Math.abs(this.q.w) < 0.999) n++;
			}
		}
		return n;
	}

	/** A new fight in the same city: follow it, every building whole again. */
	rebind(destruction: Destruction): void {
		this.destruction = destruction;
		for (const b of this.buildings) {
			for (const slot of b.slots) {
				slot.scar = 0;
				this.place(slot, destruction.def(slot.chunk), 0);
				slot.mesh.setColorAt(slot.index, slot.color);
			}
			b.cut.fill(0);
			b.cutting = false;
			for (const mesh of [b.solid, b.windows]) {
				mesh.instanceMatrix.needsUpdate = true;
				if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
			}
		}
		this.whole.fill(1);
	}

	/**
	 * Follow the simulation: loose chunks move (between the last two ticks),
	 * cleared ones vanish. A building between the camera and either fighter
	 * fades out so they stay in view (even inside it).
	 */
	update(alpha: number, camera: THREE.Camera, fighters: readonly Vec3[], dt: number): void {
		this.ground?.update();
		this.wallView?.update();
		const d = this.destruction;
		const loose = this.loose.fill(0);
		for (const b of this.buildings) {
			let touched = false;
			for (const slot of b.slots) {
				const state = d.state(slot.chunk);
				if (state === INTACT) continue;
				if (this.whole[slot.chunk]) {
					this.whole[slot.chunk] = 0;
					this.scarRound(b, slot);
				}
				touched = true;
				// Out of the wall it isn't a neat block any more: it's drawn as rubble (below), or not at all.
				slot.mesh.setMatrixAt(slot.index, this.hidden);
				if (state === GONE) continue;
				const o = slot.chunk * 7;
				const now = d.now;
				const was = d.before;
				const def = d.def(slot.chunk);
				const lerp = (k: number) => (was[o + k] as number) + ((now[o + k] as number) - (was[o + k] as number)) * alpha;
				this.p.set(lerp(0), lerp(1), lerp(2));
				// (Rubble lies on the ground as it is: down in a crater, if that's where it fell.)
				if (this.terrain) this.p.y += this.terrain.settle(this.p.x, this.p.z, this.p.y - 0.45);
				this.q.set(was[o + 3] as number, was[o + 4] as number, was[o + 5] as number, was[o + 6] as number);
				this.qb.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
				this.q.slerp(this.qb, alpha);
				this.m.compose(this.p, this.q, this.s.set(def.half.x * 2, def.half.y * 2, def.half.z * 2));
				const shape = slot.chunk % SHAPES;
				const mesh = this.rubble[shape] as THREE.InstancedMesh;
				const n = loose[shape] as number;
				loose[shape] = n + 1;
				mesh.setMatrixAt(n, this.m);
				mesh.setColorAt(n, slot.broken);
			}
			if (touched) {
				b.solid.instanceMatrix.needsUpdate = true;
				b.windows.instanceMatrix.needsUpdate = true;
			}
			this.cutAway(b, camera, fighters, dt);
		}
		for (const [shape, mesh] of this.rubble.entries()) {
			const n = loose[shape] as number;
			if (n === 0 && this.looseDrawn[shape] === 0) continue;
			if (n === 0) mesh.setMatrixAt(0, this.hidden);
			this.looseDrawn[shape] = n;
			mesh.count = Math.max(1, n);
			mesh.instanceMatrix.needsUpdate = true;
			if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		}
	}

	/**
	 * A building between the camera and a fighter is cut away just where it
	 * hides them: the chunks along that line of sight shrink out of the way,
	 * and the rest of the building (and any hole smashed through it) stays.
	 */
	private cutAway(b: BuildingMeshes, camera: THREE.Camera, fighters: readonly Vec3[], dt: number): void {
		const d = this.destruction;
		const cam = camera.position;
		// The lines of sight this building is actually in the way of.
		const lines: { dx: number; dy: number; dz: number; len: number }[] = [];
		for (const f of fighters) {
			this.ray.origin.copy(cam);
			this.ray.direction.set(f.x, f.y, f.z).sub(cam);
			const len = this.ray.direction.length();
			this.ray.direction.normalize();
			const hit = this.ray.intersectBox(b.box, this.p);
			if (hit !== null && hit.distanceTo(cam) < len - 0.3) {
				lines.push({ dx: this.ray.direction.x, dy: this.ray.direction.y, dz: this.ray.direction.z, len });
			}
		}
		if (lines.length === 0 && !b.cutting) return;
		const ease = 1 - Math.exp(-CUT_RATE * dt);
		let any = false;
		let changed = false;
		for (const [k, slot] of b.slots.entries()) {
			if (d.state(slot.chunk) !== INTACT) continue;
			const def = d.def(slot.chunk);
			let want = 0;
			for (const l of lines) {
				const ox = def.center.x - cam.x;
				const oy = def.center.y - cam.y;
				const oz = def.center.z - cam.z;
				const t = ox * l.dx + oy * l.dy + oz * l.dz;
				// Only what's in front of the fighter, not behind them.
				if (t < 0 || t > l.len + 0.4) continue;
				const off = Math.hypot(ox - l.dx * t, oy - l.dy * t, oz - l.dz * t);
				const reach = CUT_RADIUS + Math.max(def.half.x, def.half.y, def.half.z) * 0.5;
				if (off < reach) want = 1;
			}
			const was = b.cut[k] as number;
			if (was === want) {
				if (want > 0) any = true;
				continue;
			}
			let now = was + (want - was) * ease;
			if (Math.abs(now - want) < 0.02) now = want;
			b.cut[k] = now;
			if (now > 0) any = true;
			this.place(slot, def, now);
			changed = true;
		}
		b.cutting = any;
		if (changed) {
			b.solid.instanceMatrix.needsUpdate = true;
			b.windows.instanceMatrix.needsUpdate = true;
		}
	}

	private buildGround(city: CityDef): void {
		const size = city.halfSize * 2;
		if (!this.ground) {
			const ground = new THREE.Mesh(
				new THREE.PlaneGeometry(size, size),
				new THREE.MeshStandardMaterial({ map: groundTexture(city), roughness: 0.95 }),
			);
			ground.rotation.x = -Math.PI / 2;
			ground.position.y = 0.002;
			ground.receiveShadow = true;
			this.group.add(ground);
		}
		// The world beyond the block, under the skyline: four strips round it (nothing under the block
		// itself, where a crater would otherwise show it through the hole).
		const beyond = new THREE.MeshStandardMaterial({ color: 0x45474b, roughness: 1 });
		const far = 200;
		const half = city.halfSize;
		for (const [x, z, w, d] of [
			[0, -(half + far) / 2, far * 2, far - half],
			[0, (half + far) / 2, far * 2, far - half],
			[-(half + far) / 2, 0, far - half, half * 2],
			[(half + far) / 2, 0, far - half, half * 2],
		] as const) {
			const strip = new THREE.Mesh(new THREE.PlaneGeometry(w, d), beyond);
			strip.rotation.x = -Math.PI / 2;
			strip.position.set(x, -0.01, z);
			this.group.add(strip);
		}
		const barrier = new THREE.MeshStandardMaterial({ color: 0xb8b4ab, roughness: 0.9 });
		for (const block of city.blocks) {
			if (block.kind !== "wall") continue;
			// With walls that dent, the block is drawn set back from its true face (which WallView
			// draws, dents and all): there has to be somewhere for a dent to go.
			const back = this.walls ? WALL_RECESS / 2 : 0;
			const alongX = block.half.x > block.half.z;
			const out = alongX ? Math.sign(block.center.z) : Math.sign(block.center.x);
			const mesh = new THREE.Mesh(
				new THREE.BoxGeometry(
					(block.half.x - (alongX ? 0 : back)) * 2,
					block.half.y * 2,
					(block.half.z - (alongX ? back : 0)) * 2,
				),
				barrier,
			);
			mesh.position.set(
				block.center.x + (alongX ? 0 : out * back),
				block.center.y,
				block.center.z + (alongX ? out * back : 0),
			);
			mesh.castShadow = true;
			mesh.receiveShadow = true;
			this.group.add(mesh);
		}
	}

	/** Tall blocks out past the barriers, fading into the haze. */
	private buildSkyline(city: CityDef): void {
		const geo = new THREE.BoxGeometry(1, 1, 1);
		const mat = new THREE.MeshStandardMaterial({ color: 0x8b98a8, roughness: 0.9 });
		const count = 64;
		const mesh = new THREE.InstancedMesh(geo, mat, count);
		let seed = 11;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		const color = new THREE.Color();
		for (let i = 0; i < count; i++) {
			const angle = (i / count) * Math.PI * 2 + rand() * 0.05;
			const r = city.halfSize + 14 + rand() * 40;
			const w = 6 + rand() * 10;
			const h = 14 + rand() * 50;
			this.m.compose(
				this.p.set(Math.cos(angle) * r, h / 2, Math.sin(angle) * r),
				this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -angle),
				this.s.set(w, h, 6 + rand() * 8),
			);
			mesh.setMatrixAt(i, this.m);
			mesh.setColorAt(i, color.setHSL(0.58, 0.08, 0.45 + rand() * 0.2));
		}
		this.group.add(mesh);
	}
}
