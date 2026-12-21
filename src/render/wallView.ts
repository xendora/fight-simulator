import * as THREE from "three/webgpu";
import type { Scar, WallDents, WallFace } from "../anim/wallDents";
import { craterTexture } from "./effects";
import { look } from "./look";
import { crackMaterial } from "./street";
import { wallMaterial } from "./wallMaterial";

/** Cracked patches laid over dents at once (the oldest is taken up for the next; the dent itself stays). */
const MAX_CRACKS = 28;
/** Rings and spokes of a cracked patch's mesh (it follows the wall's shape). */
const RINGS = 5;
const SPOKES = 16;
/** How far behind its true face the wall's block is drawn, so a dent has somewhere to go (metres). */
export const WALL_RECESS = 0.5;
const CONCRETE = new THREE.Color(0xb8b4ab);
/** What broken concrete looks like against the wall round it (the wall's colour is multiplied by this). */
const BROKEN = new THREE.Color(0x6a6560);

interface Sheet {
	face: WallFace;
	position: THREE.BufferAttribute;
	normal: THREE.BufferAttribute;
	color: THREE.BufferAttribute;
}

interface Crack {
	mesh: THREE.Mesh;
	position: THREE.BufferAttribute;
	/** (Lit only.) */
	normal: THREE.BufferAttribute | null;
	scar: Scar | null;
	turn: number;
}

/**
 * The inner faces of the boundary walls, drawn: each a fine mesh that takes
 * its wall's dents, so where a body was flung into it there is a real
 * hollow, lit and shadowed, darkened to broken concrete, with a patch of
 * cracks spreading from it. All of it is built once and reused: nothing is
 * made when a wall is hit.
 */
export class WallView {
	readonly group = new THREE.Group();
	private readonly sheets: Sheet[] = [];
	private readonly cracks: Crack[] = [];
	private nextCrack = 0;
	private seen = -1;
	private made = 0;

	constructor(private readonly walls: WallDents) {
		this.group.name = "walls";
		const lit = look().shading === "pbr";
		const mat = lit
			? wallMaterial()
			: new THREE.MeshStandardMaterial({ color: CONCRETE, roughness: 0.9, vertexColors: true });
		for (const face of walls.faces) {
			const row = face.nu + 1;
			const count = row * (face.nv + 1);
			const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
			const normal = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
			const color = new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3);
			const index: number[] = [];
			for (let j = 0; j <= face.nv; j++) {
				for (let i = 0; i <= face.nu; i++) {
					const k = j * row + i;
					const u = -face.length / 2 + (i / face.nu) * face.length;
					position.setXYZ(k, face.x + face.tx * u, face.base + (j / face.nv) * face.height, face.z + face.tz * u);
					normal.setXYZ(k, face.nx, 0, face.nz);
					if (i < face.nu && j < face.nv) {
						// (Wound so the front is the side the face looks from: t × up = its normal.)
						index.push(k, k + 1, k + row, k + 1, k + row + 1, k + row);
					}
				}
			}
			for (const a of [position, normal, color]) a.setUsage(THREE.DynamicDrawUsage);
			const geo = new THREE.BufferGeometry();
			geo.setAttribute("position", position);
			geo.setAttribute("normal", normal);
			geo.setAttribute("color", color);
			geo.setIndex(index);
			const mesh = new THREE.Mesh(geo, mat);
			mesh.receiveShadow = true;
			mesh.frustumCulled = false;
			this.group.add(mesh);
			this.sheets.push({ face, position, normal, color });

			// The top of the wall, from the face back to where the block behind it is drawn
			// (and a little past each end, to meet the next wall's).
			const top = face.base + face.height - 0.001;
			const end = face.length / 2 + WALL_RECESS;
			const corners: number[] = [];
			for (const back of [0, WALL_RECESS + 0.02]) {
				for (const u of [-end, end]) {
					corners.push(face.x + face.tx * u - face.nx * back, top, face.z + face.tz * u - face.nz * back);
				}
			}
			const capGeo = new THREE.BufferGeometry();
			capGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(corners), 3));
			capGeo.setAttribute(
				"normal",
				new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3),
			);
			capGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(12).fill(1), 3));
			capGeo.setIndex([0, 1, 2, 1, 3, 2]);
			const cap = new THREE.Mesh(capGeo, mat);
			cap.receiveShadow = true;
			this.group.add(cap);
		}

		// Cracked patches: discs whose points are set onto the wall wherever they're laid.
		const crackMat = lit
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
			if (lit) {
				// (Lit: facing out of whichever wall it's laid on, set when it is.)
				normal = new THREE.BufferAttribute(new Float32Array((1 + RINGS * SPOKES) * 3), 3);
				g.setAttribute("normal", normal);
			}
			g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uv), 2));
			g.setIndex(index);
			const mesh = new THREE.Mesh(g, crackMat);
			mesh.renderOrder = 1;
			mesh.frustumCulled = false;
			mesh.visible = false;
			this.group.add(mesh);
			this.cracks.push({ mesh, position, normal, scar: null, turn: 0 });
		}
	}

	/** Show the cracked patches (or put them away): for warming up. */
	showExtras(on: boolean): void {
		for (const c of this.cracks) c.mesh.visible = on || c.scar !== null;
	}

	/** Catch up with the walls: reshape what changed, and crack any new dents. */
	update(): void {
		const w = this.walls;
		if (w.version === this.seen) return;
		this.seen = w.version;
		if (w.made < this.made) {
			// A new fight: the cracks come off.
			this.made = 0;
			for (const c of this.cracks) {
				c.scar = null;
				c.mesh.visible = false;
			}
		}
		for (const sheet of this.sheets) {
			const dirty = sheet.face.dirty;
			if (!dirty) continue;
			this.reshape(sheet, dirty);
			sheet.face.clean();
		}
		// The newest dents each get a patch of cracks (as many as were made since last time, and are still remembered).
		const fresh = Math.min(w.made - this.made, w.scars.length);
		this.made = w.made;
		for (let n = w.scars.length - fresh; n < w.scars.length; n++) {
			const scar = w.scars[n] as Scar;
			const c = this.cracks[this.nextCrack] as Crack;
			this.nextCrack = (this.nextCrack + 1) % this.cracks.length;
			c.scar = scar;
			c.turn = Math.random() * Math.PI * 2;
			c.mesh.visible = true;
			const face = w.faces[scar.face];
			if (c.normal && face) {
				for (let k = 0; k < c.normal.count; k++) c.normal.setXYZ(k, face.nx, 0, face.nz);
				c.normal.needsUpdate = true;
			}
		}
		// Whatever lies on a wall that has just moved goes with it.
		for (const c of this.cracks) if (c.scar) this.lay(c, c.scar);
	}

	/** Take a wall's depths (and how broken it is) for a patch of its mesh, and relight it. */
	private reshape({ face, position, normal, color }: Sheet, [i0, i1, j0, j1]: [number, number, number, number]): void {
		const row = face.nu + 1;
		const pos = position.array as Float32Array;
		const nor = normal.array as Float32Array;
		const col = color.array as Float32Array;
		const d = face.depths;
		const du = face.length / face.nu;
		const dv = face.height / face.nv;
		const at = (i: number, j: number) =>
			d[Math.max(0, Math.min(face.nv, j)) * row + Math.max(0, Math.min(face.nu, i))] as number;
		for (let j = Math.max(0, j0 - 1); j <= Math.min(face.nv, j1 + 1); j++) {
			for (let i = Math.max(0, i0 - 1); i <= Math.min(face.nu, i1 + 1); i++) {
				const k = j * row + i;
				const u = -face.length / 2 + i * du;
				const depth = d[k] as number;
				pos[k * 3] = face.x + face.tx * u - face.nx * depth;
				pos[k * 3 + 2] = face.z + face.tz * u - face.nz * depth;
				// The slope, from the neighbours either side: the face leans toward where it's deeper.
				const su = (at(i + 1, j) - at(i - 1, j)) / (2 * du);
				const sv = (at(i, j + 1) - at(i, j - 1)) / (2 * dv);
				const l = Math.hypot(1, su, sv);
				nor[k * 3] = (face.nx + face.tx * su) / l;
				nor[k * 3 + 1] = sv / l;
				nor[k * 3 + 2] = (face.nz + face.tz * su) / l;
				const dark = Math.min(1, (face.scorch[k] as number) * (0.55 + depth * 1.4));
				col[k * 3] = 1 + (BROKEN.r / CONCRETE.r - 1) * dark;
				col[k * 3 + 1] = 1 + (BROKEN.g / CONCRETE.g - 1) * dark;
				col[k * 3 + 2] = 1 + (BROKEN.b / CONCRETE.b - 1) * dark;
			}
		}
		position.needsUpdate = true;
		normal.needsUpdate = true;
		color.needsUpdate = true;
	}

	/** Set a cracked patch's points onto its wall as it is now. */
	private lay(c: Crack, scar: Scar): void {
		const face = this.walls.faces[scar.face];
		if (!face) return;
		const p = c.position.array as Float32Array;
		const size = scar.radius * 1.5;
		const put = (k: number, u: number, v: number) => {
			// (Kept on the wall: a patch at its foot or its top is cut short there.)
			const cu = Math.max(-face.length / 2, Math.min(face.length / 2, u));
			const cv = Math.max(0, Math.min(face.height, v));
			const out = 0.015 - face.depthAt(cu, cv);
			p[k * 3] = face.x + face.tx * cu + face.nx * out;
			p[k * 3 + 1] = face.base + cv;
			p[k * 3 + 2] = face.z + face.tz * cu + face.nz * out;
		};
		put(0, scar.u, scar.v);
		for (let r = 1; r <= RINGS; r++) {
			for (let k = 0; k < SPOKES; k++) {
				const a = (k / SPOKES) * Math.PI * 2 + c.turn;
				const d = (r / RINGS) * size;
				put(1 + (r - 1) * SPOKES + k, scar.u + Math.cos(a) * d, scar.v + Math.sin(a) * d);
			}
		}
		c.position.needsUpdate = true;
	}
}
