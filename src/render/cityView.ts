import * as THREE from "three/webgpu";
import type { Terrain } from "../anim/terrain";
import type { WallDents } from "../anim/wallDents";
import { type CityDef, SMASH, type StructureDef } from "../content/city";
import { type Destruction, GONE, INTACT } from "../sim/destruction";
import type { Vec3 } from "../sim/vec";
import { canvasTexture, facade, PALETTES } from "./facade";
import { TerrainView } from "./terrainView";
import { WALL_RECESS, WallView } from "./wallView";

/** Roof and trim chunks are told apart a little, like slabs. (Walls aren't: their look runs across the chunks.) */
const RAND_SHADE = [0.96, 1, 1.03, 0.98, 1.01];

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

/** A chunk that breaks loose is drawn in this many pieces, which come apart as it tumbles. */
const FRAGMENTS = 3;
/** How many shapes of broken piece there are (each piece of a chunk is a different one, and keeps it). */
const SHAPES = 5;
/** How far the pieces of a chunk have drifted apart once they've settled, as a share of how far each is from its middle. */
const DRIFT = 0.4;
/** Chunks with their middles this close to one that broke away are left cracked and blackened (metres). */
const SCAR_REACH = 1.5;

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

/**
 * Where along a line (from a point, by a step: 0 at the point, 1 at the end
 * of the step) it enters a box, or 1 if it doesn't before the end. Starting
 * inside the box counts as entering at 0 only if `inside` says so.
 */
function enters(
	from: Readonly<Vec3>,
	dx: number,
	dy: number,
	dz: number,
	cx: number,
	cy: number,
	cz: number,
	hx: number,
	hy: number,
	hz: number,
	inside: boolean,
): number {
	let t0 = Number.NEGATIVE_INFINITY;
	let t1 = Number.POSITIVE_INFINITY;
	const axes = [
		[from.x - cx, dx, hx],
		[from.y - cy, dy, hy],
		[from.z - cz, dz, hz],
	] as const;
	for (const [p, d, h] of axes) {
		if (Math.abs(d) < 1e-9) {
			if (Math.abs(p) > h) return 1;
			continue;
		}
		const u = (-h - p) / d;
		const v = (h - p) / d;
		t0 = Math.max(t0, Math.min(u, v));
		t1 = Math.min(t1, Math.max(u, v));
	}
	if (t1 < t0 || t1 <= 0 || t0 >= 1) return 1;
	return t0 <= 0 ? (inside ? 0 : 1) : t0;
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
	private readonly o = new THREE.Vector3();
	private readonly pf = new THREE.Vector3();
	private readonly qf = new THREE.Quaternion();
	/** Chunks that have broken loose are drawn as rubble: one mesh for each shape of broken piece. */
	private readonly rubble: THREE.InstancedMesh[] = [];
	/** Each chunk: still part of its building when last looked at (1), or not (0). */
	private whole = new Uint8Array(0);
	/** Seconds this view has been drawn for, and when each chunk broke loose by that clock. */
	private clock = 0;
	private brokeAt = new Float32Array(0);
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
		let first = 0;
		for (const structure of city.structures) {
			const colors = PALETTES[structure.palette];
			const look = facade(structure);
			const kinds = structure.chunks.map((c) => c.kind);
			const nWindows = kinds.filter((k) => k === "window").length;
			const solid = new THREE.InstancedMesh(unit, look.solid, kinds.length - nWindows);
			const windows = new THREE.InstancedMesh(unit, look.windows, Math.max(1, nWindows));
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
				// (A wall's or a window's look comes from its material, and its instance colour only ever darkens
				// it; the roof and its trim are plain, in a colour of their own.)
				const plain = def.kind === "roof" || def.kind === "trim";
				const color = plain ? new THREE.Color(base).multiplyScalar(shade) : new THREE.Color(1, 1, 1);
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
		this.brokeAt = new Float32Array(first);
		// Rubble: the pieces of every loose chunk, whichever building it fell from, in a few shapes.
		// (No two pieces of a chunk are the same shape, so no shape is ever needed more often than there are loose chunks.)
		const rubbleMat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, flatShading: true });
		const white = new THREE.Color(1, 1, 1);
		for (let shape = 0; shape < SHAPES; shape++) {
			const mesh = new THREE.InstancedMesh(brokenShape(shape + 1), rubbleMat, Math.min(first, SMASH.maxLoose) + 1);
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

	/**
	 * How much of the straight line from one point to another is clear of
	 * standing walls: 1 for all of it, less for the share of the way to the
	 * first chunk still in its building, or to the wall round the block.
	 * (Holes are holes: what's broken away is no longer in the way.) The
	 * camera keeps to the near side of walls by this.
	 */
	clearTo(from: Readonly<Vec3>, to: Readonly<Vec3>): number {
		const d = this.destruction;
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		const dz = to.z - from.z;
		let clear = 1;
		// The walls round the block are in the way too, and to any height: the camera stays inside them
		// (from outside, looking over the top, a wall hides whoever is stood against it).
		for (const w of this.city.blocks) {
			if (w.kind !== "wall") continue;
			const c = w.center;
			clear = Math.min(clear, enters(from, dx, dy, dz, c.x, c.y, c.z, w.half.x, 1000, w.half.z, false));
		}
		for (const b of this.buildings) {
			const lo = b.box.min;
			const hi = b.box.max;
			const cx = (lo.x + hi.x) / 2;
			const cy = (lo.y + hi.y) / 2;
			const cz = (lo.z + hi.z) / 2;
			if (
				enters(from, dx, dy, dz, cx, cy, cz, (hi.x - lo.x) / 2, (hi.y - lo.y) / 2, (hi.z - lo.z) / 2, true) >= clear
			) {
				continue;
			}
			for (const slot of b.slots) {
				if (d.state(slot.chunk) !== INTACT) continue;
				const def = d.def(slot.chunk);
				const c = def.center;
				const h = def.half;
				clear = Math.min(clear, enters(from, dx, dy, dz, c.x, c.y, c.z, h.x, h.y, h.z, false));
			}
		}
		return clear;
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
		this.brokeAt.fill(0);
	}

	/**
	 * Follow the simulation: loose chunks move (between the last two ticks),
	 * cleared ones vanish. A building between the camera and any of
	 * `fighters` is cut open so they stay in view. (Only the side-on view
	 * asks for that, of the fight on the title screen: the view from behind
	 * the player passes none, keeps out of buildings itself, and leaves them
	 * whole.)
	 */
	update(alpha: number, camera: THREE.Camera, fighters: readonly Vec3[], dt: number): void {
		this.ground?.update();
		this.wallView?.update();
		this.clock += dt;
		const d = this.destruction;
		const loose = this.loose.fill(0);
		for (const b of this.buildings) {
			let touched = false;
			for (const slot of b.slots) {
				const state = d.state(slot.chunk);
				if (state === INTACT) continue;
				if (this.whole[slot.chunk]) {
					this.whole[slot.chunk] = 0;
					this.brokeAt[slot.chunk] = this.clock;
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
				this.shatter(slot, def.half, 1 - Math.exp(-4 * (this.clock - (this.brokeAt[slot.chunk] as number))));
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
	 * Draw a loose chunk (at `p`, turned by `q`) as the pieces it broke into:
	 * split once across each of its two longer sides, at places of its own.
	 * The pieces tumble together, as the one body they are in the simulation,
	 * and work `apart` (0 to 1) from each other as they go, so what lands is a
	 * few lumps of rubble lying askew and not a block.
	 */
	private shatter(slot: Slot, half: Readonly<Vec3>, apart: number): void {
		const size = [half.x * 2, half.y * 2, half.z * 2] as const;
		const thin = size[0] <= size[1] && size[0] <= size[2] ? 0 : size[1] <= size[2] ? 1 : 2;
		const a = (thin + 1) % 3;
		const b = (thin + 2) % 3;
		const r = (n: number) => steady(slot.chunk * 7 + n);
		const cutA = 0.32 + 0.36 * r(1);
		const cutB = 0.32 + 0.36 * r(2);
		for (let j = 0; j < FRAGMENTS; j++) {
			// One piece is everything to one side of the first break; the other two share the rest.
			const a0 = j === 0 ? 0 : cutA;
			const a1 = j === 0 ? cutA : 1;
			const b0 = j === 2 ? cutB : 0;
			const b1 = j === 0 ? 1 : j === 1 ? cutB : 1;
			const at = [0, 0, 0];
			at[a] = ((a0 + a1) / 2 - 0.5) * (size[a] as number) * (1 + DRIFT * apart);
			at[b] = ((b0 + b1) / 2 - 0.5) * (size[b] as number) * (1 + DRIFT * apart);
			at[thin] = (r(10 + j) - 0.5) * 0.24 * apart;
			this.pf.copy(this.p).add(this.o.set(at[0] as number, at[1] as number, at[2] as number).applyQuaternion(this.q));
			const turn = 0.6 * apart;
			this.qf
				.setFromEuler(this.e.set((r(20 + j) - 0.5) * turn, (r(30 + j) - 0.5) * turn, (r(40 + j) - 0.5) * turn))
				.premultiply(this.q);
			const scale = [0, 0, 0];
			scale[a] = (a1 - a0) * (size[a] as number);
			scale[b] = (b1 - b0) * (size[b] as number);
			scale[thin] = size[thin] as number;
			this.m.compose(this.pf, this.qf, this.s.set(scale[0] as number, scale[1] as number, scale[2] as number));
			const shape = (slot.chunk + j) % SHAPES;
			const mesh = this.rubble[shape] as THREE.InstancedMesh;
			const n = this.loose[shape] as number;
			this.loose[shape] = n + 1;
			mesh.setMatrixAt(n, this.m);
			mesh.setColorAt(n, slot.broken);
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
