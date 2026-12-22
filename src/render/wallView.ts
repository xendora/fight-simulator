import * as THREE from "three/webgpu";
import { type RebarPatch, rebarRuns, type Scar, WALL_DENTS, type WallDents, type WallFace } from "../anim/wallDents";
import type { Debris, Throw } from "./debris";
import { craterTexture } from "./effects";
import { look } from "./look";
import { crackMaterial } from "./street";
import { rebarMaterial, wallMaterial } from "./wallMaterial";
import { wallCracks } from "./wallPaint";

/** Cracked patches laid over dents at once (the oldest is taken up for the next; the dent itself stays). */
const MAX_CRACKS = 28;
/** Rings and spokes of a cracked patch's mesh (it follows the wall's shape, steps and all). */
const RINGS = 10;
const SPOKES = 28;
/** How far a cracked patch reaches past its dent's radius (the hollow is a little inside the radius, the cracks run on out). */
const CRACK_REACH = 1.45;
/** How far behind its true face the wall's block is drawn, so a dent has somewhere to go (metres). */
export const WALL_RECESS = 0.5;
/**
 * A face is drawn in strips this many grid squares wide, each flat (two triangles) until something
 * dents it and from then on the whole grid: the walls are 240 m of them, and most of it is never hit.
 */
const STRIP = 24;
const CONCRETE = new THREE.Color(0xb8b4ab);
/** The bars bared in a dent: sides round each tube, and the most rings drawn (each a point along a bar). */
const SIDES = 8;
const MOST_RINGS = 8000;
/** Rust on a bar, its darker and its brighter (each point is between), annealed tie wire, and the concrete stuck to a bar. */
const RUST = new THREE.Color(0x744024);
const RUST_DARK = new THREE.Color(0x4f2c18);
const RUST_BRIGHT = new THREE.Color(0x985428);
const WIRE = new THREE.Color(0x35302b);
const PASTE = new THREE.Color(0x7d7870);
/** What broken concrete looks like against the wall round it, in the comic look (its colour is multiplied by this). */
const BROKEN = new THREE.Color(0x6a6560);

interface Sheet {
	face: WallFace;
	position: THREE.BufferAttribute;
	normal: THREE.BufferAttribute;
	color: THREE.BufferAttribute;
	index: THREE.BufferAttribute;
	geometry: THREE.BufferGeometry;
	/** Which strips are drawn as the whole grid. */
	fine: boolean[];
}

/** A stretch of bared reinforcement, and on which face. */
interface Patch extends RebarPatch {
	face: number;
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
 * hollow, broken out in layers, lit and shadowed, with a patch of cracks
 * spreading from it. All of it is built once and reused: nothing is made
 * when a wall is hit.
 *
 * In the gritty look the wall's material reads what's happened to each
 * point from its vertex colour (`wallMaterial`): red is 1 − how blackened,
 * green 1 − how deep (of `WALL_DENTS.maxDepth`), blue 1 − how dusty and
 * alpha how much of the sky it sees (`WallFace.occlusion`), so white is
 * untouched (as the cap and the blocks behind always are). In the comic look
 * the colour simply darkens it.
 *
 * Where a dent has gone back past the reinforcement, the bars are real
 * (`rebarRuns`): round tubes in one mesh, its room made at the start and
 * rewritten when a dent bares more, lying in the hollow at their depth in
 * the wall, so the concrete still round them hides what's in it.
 */
export class WallView {
	readonly group = new THREE.Group();
	private readonly sheets: Sheet[] = [];
	private readonly cracks: Crack[] = [];
	private readonly lit: boolean;
	/**
	 * What the faces have bared of their reinforcement, a patch to each stretch broken back that far, newest
	 * last (a stretch is worked out again only when a dent changes it).
	 */
	private readonly patches: Patch[] = [];
	private readonly bars: Bars;
	private nextCrack = 0;
	private seen = -1;
	private made = 0;
	private fight = 0;

	constructor(private readonly walls: WallDents) {
		this.group.name = "walls";
		const lit = look().shading === "pbr";
		this.lit = lit;
		this.bars = new Bars(lit);
		this.group.add(this.bars.mesh);
		const mat = lit
			? wallMaterial()
			: new THREE.MeshStandardMaterial({ color: CONCRETE, roughness: 0.9, vertexColors: true });
		for (const face of walls.faces) {
			const row = face.nu + 1;
			const count = row * (face.nv + 1);
			const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
			const normal = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
			// (Lit: alpha is how much of the sky it sees.)
			const channels = lit ? 4 : 3;
			const color = new THREE.BufferAttribute(new Float32Array(count * channels).fill(1), channels);
			for (let j = 0; j <= face.nv; j++) {
				for (let i = 0; i <= face.nu; i++) {
					const k = j * row + i;
					const u = -face.length / 2 + (i / face.nu) * face.length;
					position.setXYZ(k, face.x + face.tx * u, face.base + (j / face.nv) * face.height, face.z + face.tz * u);
					normal.setXYZ(k, face.nx, 0, face.nz);
				}
			}
			// Room for every strip drawn whole (it's only ever written, never made again).
			const strips = Math.ceil(face.nu / STRIP);
			const most = face.nu * face.nv * 6;
			const index = new THREE.BufferAttribute(count > 65535 ? new Uint32Array(most) : new Uint16Array(most), 1);
			for (const a of [position, normal, color, index]) a.setUsage(THREE.DynamicDrawUsage);
			const geo = new THREE.BufferGeometry();
			geo.setAttribute("position", position);
			geo.setAttribute("normal", normal);
			geo.setAttribute("color", color);
			geo.setIndex(index);
			const mesh = new THREE.Mesh(geo, mat);
			mesh.receiveShadow = true;
			mesh.frustumCulled = false;
			this.group.add(mesh);
			const sheet: Sheet = {
				face,
				position,
				normal,
				color,
				index,
				geometry: geo,
				fine: new Array<boolean>(strips).fill(false),
			};
			this.sheets.push(sheet);
			this.stitch(sheet);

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
			capGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(4 * channels).fill(1), channels));
			capGeo.setIndex([0, 1, 2, 1, 3, 2]);
			const cap = new THREE.Mesh(capGeo, mat);
			cap.receiveShadow = true;
			this.group.add(cap);
		}

		// Cracked patches: discs whose points are set onto the wall wherever they're laid.
		const crackMat = lit
			? crackMaterial(wallCracks())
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
		this.bars.warm(on);
	}

	/** Catch up with the walls: reshape what changed, and crack any new dents. */
	update(): void {
		const w = this.walls;
		if (w.version === this.seen) return;
		this.seen = w.version;
		if (w.fights !== this.fight || w.made < this.made) {
			this.fight = w.fights;
			// A new fight: the cracks come off, and the faces are flat again.
			this.made = 0;
			this.flatten();
			this.patches.length = 0;
			for (const c of this.cracks) {
				c.scar = null;
				c.mesh.visible = false;
			}
		}
		let bared = false;
		for (const [n, sheet] of this.sheets.entries()) {
			const dirty = sheet.face.dirty;
			if (!dirty) continue;
			this.reshape(sheet, dirty);
			sheet.face.clean();
			// The stretches the dent reached are worked out again (with any they've grown into); the rest are kept.
			const face = sheet.face;
			const cell = face.length / face.nu;
			const reach: [number, number] = [dirty[0] * cell, dirty[1] * cell];
			const fresh = rebarRuns(face, reach);
			const over = (p: { from: number; to: number }, a: number, b: number) => p.to >= a && p.from <= b;
			for (let k = this.patches.length - 1; k >= 0; k--) {
				const old = this.patches[k] as Patch;
				if (old.face !== n) continue;
				if (over(old, reach[0], reach[1]) || fresh.some((p) => over(old, p.from, p.to))) this.patches.splice(k, 1);
			}
			for (const p of fresh) this.patches.push({ ...p, face: n });
			bared = true;
		}
		if (bared) this.bars.lay(this.walls.faces, this.patches);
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
	private reshape(sheet: Sheet, [i0, i1, j0, j1]: [number, number, number, number]): void {
		const { face, position, normal, color } = sheet;
		const row = face.nu + 1;
		const pos = position.array as Float32Array;
		const nor = normal.array as Float32Array;
		const col = color.array as Float32Array;
		const d = face.depths;
		const du = face.length / face.nu;
		const dv = face.height / face.nv;
		const at = (i: number, j: number) =>
			d[Math.max(0, Math.min(face.nv, j)) * row + Math.max(0, Math.min(face.nu, i))] as number;
		let restitch = false;
		for (let j = Math.max(0, j0 - 1); j <= Math.min(face.nv, j1 + 1); j++) {
			for (let i = Math.max(0, i0 - 1); i <= Math.min(face.nu, i1 + 1); i++) {
				const k = j * row + i;
				const u = -face.length / 2 + i * du;
				const depth = d[k] as number;
				pos[k * 3] = face.x + face.tx * u - face.nx * depth;
				pos[k * 3 + 2] = face.z + face.tz * u - face.nz * depth;
				// The slope, from the neighbours either side: the face leans toward where it's deeper. (Not where it's
				// whole: that's the face as it was, flat up to the very edge of a break, not leaning into the hole as
				// if the edge had been rounded off, which drew a dark smudge over a dent and a glow under it.)
				const whole = depth === 0;
				const su = whole ? 0 : (at(i + 1, j) - at(i - 1, j)) / (2 * du);
				const sv = whole ? 0 : (at(i, j + 1) - at(i, j - 1)) / (2 * dv);
				const l = Math.hypot(1, su, sv);
				nor[k * 3] = (face.nx + face.tx * su) / l;
				nor[k * 3 + 1] = sv / l;
				nor[k * 3 + 2] = (face.nz + face.tz * su) / l;
				const scorch = face.scorch[k] as number;
				const dust = face.dust[k] as number;
				if (this.lit) {
					col[k * 4] = 1 - scorch;
					col[k * 4 + 1] = 1 - Math.min(1, depth / WALL_DENTS.maxDepth);
					col[k * 4 + 2] = 1 - dust;
					col[k * 4 + 3] = face.occlusion[k] as number;
				} else {
					const dark = Math.min(1, Math.max(scorch, dust * 0.3) * (0.55 + depth * 1.4) + depth * 1.2);
					const sky = 0.45 + 0.55 * (face.occlusion[k] as number);
					col[k * 3] = (1 + (BROKEN.r / CONCRETE.r - 1) * dark) * sky;
					col[k * 3 + 1] = (1 + (BROKEN.g / CONCRETE.g - 1) * dark) * sky;
					col[k * 3 + 2] = (1 + (BROKEN.b / CONCRETE.b - 1) * dark) * sky;
				}
				// A strip with anything on it is drawn whole from now on (the edge between two belongs to both).
				if (depth > 0 || scorch > 0 || dust > 0) {
					for (const s of [Math.floor(i / STRIP), Math.ceil(i / STRIP) - 1]) {
						if (s >= 0 && s < sheet.fine.length && !sheet.fine[s]) {
							sheet.fine[s] = true;
							restitch = true;
						}
					}
				}
			}
		}
		// (Only the rows that changed go up to the graphics card: a face is some 47,000 points. The ranges pile up
		// until it's next drawn, which clears them.)
		const from = Math.max(0, j0 - 1) * row * 3;
		const rows = Math.min(face.nv, j1 + 1) - Math.max(0, j0 - 1) + 1;
		for (const a of [position, normal, color]) {
			a.addUpdateRange((from / 3) * a.itemSize, rows * row * a.itemSize);
			a.needsUpdate = true;
		}
		// (Its triangles are laid to follow the breaks, so they're laid again whenever any of it is broken.)
		if (restitch || sheet.fine.some((f) => f)) this.stitch(sheet);
	}

	/** Lay out a face's triangles: two to each strip, or the whole grid in a strip something has touched. */
	private stitch(sheet: Sheet): void {
		const { face, index } = sheet;
		const row = face.nu + 1;
		const ix = index.array as Uint16Array | Uint32Array;
		let n = 0;
		const depth = face.depths;
		const quad = (a: number, b: number, c: number, d: number) => {
			// (Wound so the front is the side the face looks from: t × up = its normal. Split along whichever diagonal
			// joins the more nearly equal depths, so the triangles run along the edges where broken concrete steps
			// down rather than across them, which would draw each edge as a zigzag.)
			if (
				Math.abs((depth[a] as number) - (depth[d] as number)) < Math.abs((depth[b] as number) - (depth[c] as number))
			) {
				ix[n++] = a;
				ix[n++] = b;
				ix[n++] = d;
				ix[n++] = a;
				ix[n++] = d;
				ix[n++] = c;
				return;
			}
			ix[n++] = a;
			ix[n++] = b;
			ix[n++] = c;
			ix[n++] = b;
			ix[n++] = d;
			ix[n++] = c;
		};
		for (const [s, fine] of sheet.fine.entries()) {
			const i0 = s * STRIP;
			const i1 = Math.min(face.nu, i0 + STRIP);
			if (!fine) {
				quad(i0, i1, face.nv * row + i0, face.nv * row + i1);
				continue;
			}
			for (let j = 0; j < face.nv; j++) {
				for (let i = i0; i < i1; i++) {
					const k = j * row + i;
					quad(k, k + 1, k + row, k + row + 1);
				}
			}
		}
		index.needsUpdate = true;
		sheet.geometry.setDrawRange(0, n);
	}

	/** Every strip flat (a new fight: the walls' own reset says what to reshape). */
	private flatten(): void {
		for (const sheet of this.sheets) {
			if (!sheet.fine.some((f) => f)) continue;
			sheet.fine.fill(false);
			this.stitch(sheet);
		}
	}

	/** Set a cracked patch's points onto its wall as it is now. */
	private lay(c: Crack, scar: Scar): void {
		const face = this.walls.faces[scar.face];
		if (!face) return;
		const p = c.position.array as Float32Array;
		const size = scar.radius * CRACK_REACH;
		const near = face.length / face.nu / 2;
		const put = (k: number, u: number, v: number) => {
			// (Kept on the wall: a patch at its foot or its top is cut short there.)
			const cu = Math.max(-face.length / 2, Math.min(face.length / 2, u));
			const cv = Math.max(0, Math.min(face.height, v));
			// (Riding on the nearest edge round it, so it's never behind the lip of a step down.)
			const lip = Math.min(
				face.depthAt(cu, cv),
				face.depthAt(cu - near, cv),
				face.depthAt(cu + near, cv),
				face.depthAt(cu, cv - near),
				face.depthAt(cu, cv + near),
			);
			const out = 0.012 - lip;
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

/**
 * The reinforcement a dent has bared, drawn: each length of bar (or wire, or
 * lump of concrete on a bar) a tube round its points, lit round. All in one
 * mesh whose room (`MOST_RINGS` points along tubes) is made at the start and
 * rewritten when the walls are dented, so nothing is made mid-fight.
 */
class Bars {
	readonly mesh: THREE.Mesh;
	private readonly geometry = new THREE.BufferGeometry();
	private readonly position: THREE.BufferAttribute;
	private readonly normal: THREE.BufferAttribute;
	private readonly color: THREE.BufferAttribute;
	private readonly uv: THREE.BufferAttribute;
	private readonly index: THREE.BufferAttribute;
	/** How many indices are drawn. */
	private drawn = 0;

	constructor(private readonly lit: boolean) {
		const n = MOST_RINGS * SIDES;
		this.position = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
		this.normal = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
		this.color = new THREE.BufferAttribute(new Float32Array(n * 4).fill(1), 4);
		this.uv = new THREE.BufferAttribute(new Float32Array(n * 2), 2);
		// (Fewer than 65,536 points: an index of 16 bits.)
		this.index = new THREE.BufferAttribute(new Uint16Array(MOST_RINGS * SIDES * 6), 1);
		for (const a of [this.position, this.normal, this.color, this.uv, this.index]) a.setUsage(THREE.DynamicDrawUsage);
		const g = this.geometry;
		g.setAttribute("position", this.position);
		g.setAttribute("normal", this.normal);
		g.setAttribute("color", this.color);
		g.setAttribute("uv", this.uv);
		g.setIndex(this.index);
		g.setDrawRange(0, 0);
		const mat = lit ? rebarMaterial() : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
		this.mesh = new THREE.Mesh(g, mat);
		this.mesh.name = "rebar";
		this.mesh.receiveShadow = true;
		// (Bars 16 to 20 mm across would only flicker in the sun's shadow map, whose texels are some 35 mm.)
		this.mesh.castShadow = false;
		this.mesh.frustumCulled = false;
	}

	/** Drawn whatever's bared (for warming up: a few triangles of nothing, so its program is built). */
	warm(on: boolean): void {
		this.geometry.setDrawRange(0, on ? Math.max(this.drawn, SIDES * 6) : this.drawn);
	}

	/** Lay the bars as they are now: the newest patches first, so if there's no room for them all it's the oldest that go. */
	lay(faces: readonly WallFace[], patches: readonly Patch[]): void {
		const pos = this.position.array as Float32Array;
		const nor = this.normal.array as Float32Array;
		const col = this.color.array as Float32Array;
		const tex = this.uv.array as Float32Array;
		const ix = this.index.array as Uint16Array;
		let ring = 0;
		let n = 0;
		const c = new THREE.Vector3();
		const t = new THREE.Vector3();
		const ref = new THREE.Vector3();
		const nn = new THREE.Vector3();
		const bb = new THREE.Vector3();
		const tint = new THREE.Color();
		const at: THREE.Vector3[] = [];
		const out = new THREE.Vector3();
		all: for (let k = patches.length - 1; k >= 0; k--) {
			const patch = patches[k] as Patch;
			const face = faces[patch.face];
			if (!face) continue;
			out.set(face.nx, 0, face.nz);
			for (const run of patch.runs) {
				const count = run.u.length;
				if (count < 2) continue;
				if (ring + count > MOST_RINGS) break all;
				while (at.length < count) at.push(new THREE.Vector3());
				for (let p = 0; p < count; p++) {
					const u = run.u[p] as number;
					const d = run.d[p] as number;
					(at[p] as THREE.Vector3).set(
						face.x + face.tx * u - face.nx * d,
						face.base + (run.v[p] as number),
						face.z + face.tz * u - face.nz * d,
					);
				}
				// (Its own pattern, by where it starts: the same however many more are bared elsewhere.)
				const own =
					Math.abs(Math.round((run.u[0] as number) * 53 + (run.v[0] as number) * 31 + (run.d[0] as number) * 97)) % 997;
				const shift = (own * 0.731) % 7;
				for (let p = 0; p < count; p++) {
					c.copy(at[p] as THREE.Vector3);
					t.subVectors(at[Math.min(count - 1, p + 1)] as THREE.Vector3, at[Math.max(0, p - 1)] as THREE.Vector3);
					if (t.lengthSq() < 1e-12) t.set(face.tx, 0, face.tz);
					t.normalize();
					// (Round it from out of the wall, or from up for anything running straight out.)
					ref.copy(Math.abs(t.dot(out)) < 0.9 ? out : THREE.Object3D.DEFAULT_UP);
					nn.copy(ref).addScaledVector(t, -ref.dot(t)).normalize();
					bb.crossVectors(t, nn);
					const u = run.u[p] as number;
					const v = run.v[p] as number;
					const d = run.d[p] as number;
					const s = run.s[p] as number;
					// How much of the sky it sees: the hollow's there, and more the further out in front of it it is.
					const sky = face.skyAt(u, v);
					const ahead = Math.max(0, face.depthAt(u, v) - d);
					const open = sky + (1 - sky) * Math.min(0.85, 0.4 + ahead * 4);
					if (run.kind === "lump") tint.copy(PASTE).multiplyScalar(0.86 + 0.14 * wave(own * 3.1));
					else if (run.kind === "wire") tint.copy(WIRE).lerp(RUST, 0.3 + 0.3 * wave(s * 40 + own));
					else {
						tint.copy(RUST_DARK).lerp(RUST_BRIGHT, wave(s * 9.1 + own) * wave(s * 3.7 + own * 2.3));
						tint.lerp(PASTE, run.paste[p] as number);
					}
					const shade = this.lit ? 1 : open * 1.2;
					const torn = run.torn[p] as boolean;
					const base = (ring + p) * SIDES;
					for (let k = 0; k < SIDES; k++) {
						const a = (k / SIDES) * Math.PI * 2;
						const ca = Math.cos(a);
						const sa = Math.sin(a);
						const rr = (run.r[p] as number) * (torn ? 0.55 + 0.9 * wave(k * 7.7 + p * 3.1 + own) : 1);
						const q = base + k;
						const nx = nn.x * ca + bb.x * sa;
						const ny = nn.y * ca + bb.y * sa;
						const nz = nn.z * ca + bb.z * sa;
						pos[q * 3] = c.x + nx * rr;
						pos[q * 3 + 1] = c.y + ny * rr;
						pos[q * 3 + 2] = c.z + nz * rr;
						nor[q * 3] = nx;
						nor[q * 3 + 1] = ny;
						nor[q * 3 + 2] = nz;
						col[q * 4] = tint.r * shade;
						col[q * 4 + 1] = tint.g * shade;
						col[q * 4 + 2] = tint.b * shade;
						col[q * 4 + 3] = this.lit ? open : 1;
						tex[q * 2] = s + shift;
						tex[q * 2 + 1] = k / SIDES;
					}
					if (p === count - 1) continue;
					for (let k = 0; k < SIDES; k++) {
						// (Wound so the outside is the front.)
						const a = base + k;
						const b = base + ((k + 1) % SIDES);
						ix[n++] = a;
						ix[n++] = b;
						ix[n++] = a + SIDES;
						ix[n++] = b;
						ix[n++] = b + SIDES;
						ix[n++] = a + SIDES;
					}
				}
				ring += count;
			}
		}
		for (const [a, size] of [
			[this.position, 3],
			[this.normal, 3],
			[this.color, 4],
			[this.uv, 2],
		] as const) {
			a.clearUpdateRanges();
			if (ring > 0) a.addUpdateRange(0, ring * SIDES * size);
			a.needsUpdate = true;
		}
		this.index.clearUpdateRanges();
		if (n > 0) this.index.addUpdateRange(0, n);
		this.index.needsUpdate = true;
		this.drawn = n;
		this.geometry.setDrawRange(0, n);
	}
}

/** A smooth number in 0..1 that wanders with `x`. */
function wave(x: number): number {
	return 0.5 + 0.25 * Math.sin(x) + 0.25 * Math.sin(x * 2.37 + 1.3);
}

const PALE = new THREE.Color();
const FACE = new THREE.Color();
/** Freshly broken concrete (paler than the weathered face), and the face's own weathered grey. */
const FRESH_HEX = 0xa49d91;
const FACE_HEX = 0x857f75;

/**
 * What comes off a boundary wall where it's hit: flakes of the face broken
 * off in layers (pale on the broken side), lumps, and grit, most of it
 * dropping down the wall to its foot, some knocked out. Thrown into the
 * pooled `Debris`, so nothing is made.
 */
export function spall(
	debris: Debris,
	at: Readonly<{ x: number; y: number; z: number }>,
	out: Readonly<{ x: number; z: number }>,
	strength: number,
): void {
	const s = Math.max(0, Math.min(1, strength));
	const pbr = look().shading === "pbr";
	PALE.setHex(FRESH_HEX);
	FACE.setHex(FACE_HEX);
	if (!pbr) {
		PALE.multiplyScalar(1.2);
		FACE.multiplyScalar(1.2);
	}
	const tint = new THREE.Color();
	const t: Throw = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, long: 1, flat: 1, spin: 0, color: tint };
	// Along the wall (either way) and out of it.
	const ax = -out.z;
	const az = out.x;
	const n = Math.round(8 + 26 * s);
	const reach = 0.25 + 0.55 * s;
	for (let i = 0; i < n; i++) {
		const kind = i % 4;
		const a = Math.random() * Math.PI * 2;
		const r = reach * Math.sqrt(Math.random());
		const along = Math.cos(a) * r;
		t.x = at.x + ax * along + out.x * 0.04;
		t.y = Math.max(0.05, at.y + Math.sin(a) * r);
		t.z = at.z + az * along + out.z * 0.04;
		// Most just drop away from the face; the odd one is knocked well out.
		const push = Math.random() < 0.25 ? 2 + 4 * s : 0.3 + 1.2 * Math.random();
		const side = (Math.random() - 0.5) * (1 + 2 * s);
		t.vx = out.x * push + ax * side;
		t.vy = (Math.random() - 0.2) * (1 + 2.5 * s);
		t.vz = out.z * push + az * side;
		if (kind === 0 || kind === 1) {
			// A flake of the face: flat, broken pale on the back.
			t.size = 0.035 + Math.random() * (0.04 + 0.06 * s);
			t.long = 0.8 + Math.random() * 0.8;
			t.flat = 0.18 + Math.random() * 0.15;
			tint.copy(Math.random() < 0.5 ? FACE : PALE);
		} else if (kind === 2) {
			// A lump from deeper in.
			t.size = 0.03 + Math.random() * (0.03 + 0.05 * s);
			t.long = 0.8 + Math.random() * 0.6;
			t.flat = 0.55 + Math.random() * 0.4;
			tint.copy(PALE);
		} else {
			// Grit.
			t.size = 0.012 + Math.random() * 0.025;
			t.long = 0.8 + Math.random() * 0.6;
			t.flat = 0.5 + Math.random() * 0.5;
			tint.copy(PALE).multiplyScalar(0.92);
		}
		tint.multiplyScalar(pbr ? 0.6 + Math.random() * 0.4 : 0.85 + Math.random() * 0.3);
		t.spin = 3 + Math.random() * 12;
		debris.fling(t);
	}
}
