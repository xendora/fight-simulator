import * as THREE from "three/webgpu";
import type { CityDef, StructureDef } from "../content/city";
import { type Destruction, GONE, INTACT } from "../sim/destruction";
import type { Vec3 } from "../sim/vec";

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

interface BuildingMeshes {
	structure: StructureDef;
	solid: THREE.InstancedMesh;
	windows: THREE.InstancedMesh;
	/** For each chunk of the building: which mesh, and which instance in it. */
	slots: { mesh: THREE.InstancedMesh; index: number; chunk: number }[];
	box: THREE.Box3;
	/** How far each chunk is cut away so a fighter behind it can be seen: 0 (whole) to 1 (gone). */
	cut: Float32Array;
	/** Some chunk is cut away (so there's easing back to do). */
	cutting: boolean;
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

	constructor(
		city: CityDef,
		private readonly destruction: Destruction,
	) {
		this.group.name = "city";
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
			const color = new THREE.Color();
			for (const [k, def] of structure.chunks.entries()) {
				const isWindow = def.kind === "window";
				const mesh = isWindow ? windows : solid;
				const index = isWindow ? wi++ : si++;
				slots.push({ mesh, index, chunk: first + k });
				this.m.compose(
					this.p.set(def.center.x, def.center.y, def.center.z),
					this.q.identity(),
					this.s.set(def.half.x * 2, def.half.y * 2, def.half.z * 2),
				);
				mesh.setMatrixAt(index, this.m);
				if (!isWindow) {
					const base = def.kind === "roof" ? colors.roof : def.kind === "trim" ? colors.trim : colors.wall;
					color.setHex(base).multiplyScalar(RAND_SHADE[k % RAND_SHADE.length] as number);
					mesh.setColorAt(index, color);
				}
			}
			solid.instanceMatrix.needsUpdate = true;
			windows.instanceMatrix.needsUpdate = true;
			if (solid.instanceColor) solid.instanceColor.needsUpdate = true;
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
	}

	/**
	 * Follow the simulation: loose chunks move (between the last two ticks),
	 * cleared ones vanish. A building between the camera and either fighter
	 * fades out so they stay in view (even inside it).
	 */
	update(alpha: number, camera: THREE.Camera, fighters: readonly Vec3[], dt: number): void {
		const d = this.destruction;
		for (const b of this.buildings) {
			let touched = false;
			for (const slot of b.slots) {
				const state = d.state(slot.chunk);
				if (state === INTACT) continue;
				touched = true;
				if (state === GONE) {
					slot.mesh.setMatrixAt(slot.index, this.hidden);
					continue;
				}
				const o = slot.chunk * 7;
				const now = d.now;
				const was = d.before;
				const def = d.def(slot.chunk);
				const lerp = (k: number) => (was[o + k] as number) + ((now[o + k] as number) - (was[o + k] as number)) * alpha;
				this.p.set(lerp(0), lerp(1), lerp(2));
				this.q.set(was[o + 3] as number, was[o + 4] as number, was[o + 5] as number, was[o + 6] as number);
				this.qb.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
				this.q.slerp(this.qb, alpha);
				this.m.compose(this.p, this.q, this.s.set(def.half.x * 2, def.half.y * 2, def.half.z * 2));
				slot.mesh.setMatrixAt(slot.index, this.m);
			}
			if (touched) {
				b.solid.instanceMatrix.needsUpdate = true;
				b.windows.instanceMatrix.needsUpdate = true;
			}
			this.cutAway(b, camera, fighters, dt);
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
			const scale = 1 - now;
			this.m.compose(
				this.p.set(def.center.x, def.center.y, def.center.z),
				this.q.identity(),
				this.s.set(def.half.x * 2 * scale, def.half.y * 2 * scale, def.half.z * 2 * scale),
			);
			slot.mesh.setMatrixAt(slot.index, this.m);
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
		const ground = new THREE.Mesh(
			new THREE.PlaneGeometry(size, size),
			new THREE.MeshStandardMaterial({ map: groundTexture(city), roughness: 0.95 }),
		);
		ground.rotation.x = -Math.PI / 2;
		ground.position.y = 0.002;
		ground.receiveShadow = true;
		this.group.add(ground);
		// The world beyond the block, under the skyline.
		const beyond = new THREE.Mesh(
			new THREE.PlaneGeometry(400, 400),
			new THREE.MeshStandardMaterial({ color: 0x45474b, roughness: 1 }),
		);
		beyond.rotation.x = -Math.PI / 2;
		beyond.position.y = -0.01;
		this.group.add(beyond);
		const barrier = new THREE.MeshStandardMaterial({ color: 0xb8b4ab, roughness: 0.9 });
		for (const block of city.blocks) {
			if (block.kind !== "wall") continue;
			const mesh = new THREE.Mesh(new THREE.BoxGeometry(block.half.x * 2, block.half.y * 2, block.half.z * 2), barrier);
			mesh.position.set(block.center.x, block.center.y, block.center.z);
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
