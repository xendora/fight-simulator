import * as THREE from "three/webgpu";
import type { PutBack } from "../anim/kept";
import { Paving, type StoneKind } from "../anim/paving";
import { type Change, DAMAGE_GRID, PavingDamage, STAGE } from "../anim/pavingDamage";
import { LAIN, Stains } from "../anim/stains";
import type { Terrain } from "../anim/terrain";
import { type CityDef, footprints } from "../content/city";
import { STAINS } from "../content/stains";
import type { Props } from "../sim/props";
import { craterTexture } from "./effects";
import { groundTexture } from "./ground";
import { GroundTiles } from "./groundTiles";
import { InPicture } from "./inPicture";
import { KerbView } from "./kerbView";
import { look } from "./look";
import { PavingPieces } from "./pavingPieces";
import { plainMaterial, plainSheet } from "./plain";
import { crackMaterial, groundCracks, streetMaterial } from "./street";
import { puddleAt, streetColours } from "./streetPaint";
import { damageTexture } from "./tileDamage";
import { changed } from "./uploads";

/** Cracked patches laid over craters at once (the oldest is taken up for the next; the hole itself stays). */
const MAX_CRACKS = 56;
/** Rings and spokes of a cracked patch's mesh (it follows the ground's shape). */
const RINGS = 6;
const SPOKES = 18;
/** How finely the ground's colours are kept for asking what colour a spot is (cells across the block). */
const SAMPLES = 192;
/** What broken ground looks like against the paving round it (the paving's colour is multiplied by this). */
const DIRT = new THREE.Color(0x5a4c40);
/** How dark a blast's soot leaves the ground where the street's shader doesn't draw it (a share of its colour). */
const SOOTY = 0.12;
/** The comic look's roads are darker than this (linear), and what's paved paler: what lies on them shows by it. */
const DARK = 0.2;
/** What dust makes of its ground where it lies thickest there: so many times its red, green and blue. */
const DUSTED = { road: [5, 4.6, 4], pale: [1.24, 1.18, 1.08] } as const;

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
 * else. Broken ground is darkened to bare earth, and each crater gets a
 * patch of cracks that follows its shape. (What is thrown out of it is
 * debris: see `GameView.eject`.) All of it is built once and reused: nothing
 * is made when a crater is.
 *
 * Where nothing has happened to it, it's drawn in far fewer triangles than
 * it has points for (`tiles`: see groundTiles.ts). All that's asked is
 * whether each point of the mesh is as it was laid (`asLaid`), so whatever
 * changes one, by `reshape` or by what lies on it, is seen from then on. And
 * only what can be in the `picture` is drawn at all.
 *
 * The city's paved street in the gritty look breaks stone by stone instead
 * (`paving`: see src/anim/pavingDamage.ts): the street's shader cracks, tips
 * and breaks out each stone from the sheet it keeps, the slabs heaved up out
 * of their beds are real pieces (`pieces`), and there's no patch of cracks
 * over a crater, nor bare earth but where the stones are gone.
 *
 * The roads lie a kerb lower than the pavements and the plaza, and the kerb
 * stones between them are drawn as what they are (`kerbs`).
 */
export class TerrainView {
	readonly group = new THREE.Group();
	private readonly ground: THREE.Mesh;
	private readonly position: THREE.BufferAttribute;
	private readonly normal: THREE.BufferAttribute;
	private readonly color: THREE.BufferAttribute;
	/** Which triangles it's drawn in, and the buffer they're in. */
	private readonly tiles: GroundTiles;
	private readonly index: THREE.BufferAttribute;
	private readonly cracks: Crack[] = [];
	/** Lit (the gritty look): the cracked patches have normals, set from the ground's slope. */
	private readonly lit = look().shading === "pbr";
	private nextCrack = 0;
	private seen = -1;
	private cratersSeen = 0;
	/** The street's colours, a little coarser (sRGB bytes, rows from −z), for asking what a spot is. */
	private readonly colours: Uint8ClampedArray;
	private readonly half: number;
	private readonly shade = new THREE.Color();
	/** What each stone of the street has been through (the city's paved street, in the gritty look; otherwise null). */
	readonly paving: PavingDamage | null = null;
	/** Which of the covers in the road are in their places, and which have been pulled or blown out (see `PavingDamage.cover`). */
	covers(props: Props): void {
		if (!this.paving) return;
		for (let i = 0; i < props.count; i++) {
			if (props.kind(i) !== "cover") continue;
			const { x, z } = props.def(i).at;
			this.paving.cover(x, z, props.isSet(i));
		}
	}
	/** The paving lying out of its bed. */
	private readonly pieces: PavingPieces | null = null;
	/** The kerb stones (null where the ground was laid all on one level). */
	private readonly kerbs: KerbView | null = null;
	private sheetSeen = -1;
	/** What lies on the ground (null out on the plain), as the mesh carries it: see src/anim/stains.ts. */
	readonly stains: Stains | null = null;
	private readonly lain: THREE.BufferAttribute | null = null;

	/** @param picture what can be in the picture it's drawn for, as it is when the ground's updated */
	constructor(
		private readonly terrain: Terrain,
		private readonly city: CityDef,
		private readonly picture: InPicture = new InPicture(),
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
		if (!city.open) {
			this.stains = new Stains(terrain);
			this.lain = new THREE.BufferAttribute(this.stains.bytes, 4, true);
			if (this.lit) geo.setAttribute("stains", this.lain);
		}
		// (In the gritty look the street's material reads the vertex colours itself, for how broken the ground is.)
		const sheet = city.open ? plainSheet(city) : this.lit ? streetColours(city) : groundTexture(city);
		const material = city.open
			? plainMaterial(sheet, DIRT)
			: this.lit
				? streetMaterial(city, DIRT)
				: new THREE.MeshStandardMaterial({ map: sheet, roughness: 0.95, vertexColors: true });
		// (What's painted covers the whole block, or out on the plain, the ground that can be dug.)
		this.half = city.open ? terrain.half : city.halfSize;
		this.colours = sampled(sheet.image as CanvasImageSource);
		// (The plane comes with room for every one of its squares.)
		this.index = geo.getIndex() as THREE.BufferAttribute;
		this.tiles = new GroundTiles(terrain.n, terrain.levels?.base ?? null, (k) => this.asLaid(k), terrain.cell);
		this.ground = new THREE.Mesh(geo, material);
		this.ground.position.y = 0.002;
		this.ground.receiveShadow = true;
		this.ground.frustumCulled = false;
		this.group.add(this.ground);
		if (this.lit && !city.open) {
			const data = (damageTexture().image as { data: Uint8Array }).data;
			this.paving = new PavingDamage(new Paving(city), terrain, data, footprints(city.structures));
			this.pieces = new PavingPieces(this.paving, terrain, city);
			this.group.add(this.pieces.group);
		}
		const { levels } = terrain;
		if (levels) {
			const laid = this.paving?.paving ?? new Paving(city);
			this.kerbs = new KerbView(terrain, levels, laid, material, this.lit, this.lit);
			this.kerbs.group.position.y = this.ground.position.y;
			this.group.add(this.kerbs.group);
		}
		// (Laid as low as it is before anything has happened to it.)
		this.reshape([0, terrain.n, 0, terrain.n]);

		// Cracked patches: flat discs whose points are set down onto the ground wherever they're laid. (They have both their
		// sides, though each is drawn twice for it: where one goes over the rim of its hole, a hair of its back shows along
		// the top of that, and it's a dark edge to it.)
		const crackMat = this.lit
			? crackMaterial(groundCracks())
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
			g.setAttribute("position", position);
			let normal: THREE.BufferAttribute | null = null;
			if (this.lit) {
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
			this.cracks.push({ mesh, position, normal, x: 0, z: 0, size: 1, turn: 0, used: false });
		}
		this.pick();
	}

	/**
	 * What the ground at a spot is, as a colour: asphalt, paving or a
	 * pavement, darker toward bare earth where it's been broken, and black
	 * where something has blown up.
	 */
	colorAt(x: number, z: number, out: THREE.Color): THREE.Color {
		const at = (v: number) =>
			Math.max(0, Math.min(SAMPLES - 1, Math.floor(((v + this.half) / (2 * this.half)) * SAMPLES)));
		const k = (at(z) * SAMPLES + at(x)) * 4;
		out.setRGB(
			(this.colours[k] as number) / 255,
			(this.colours[k + 1] as number) / 255,
			(this.colours[k + 2] as number) / 255,
			THREE.SRGBColorSpace,
		);
		const t = this.terrain;
		const n = t.n;
		const i = Math.max(0, Math.min(n, Math.round(((x + t.half) / (2 * t.half)) * n)));
		const j = Math.max(0, Math.min(n, Math.round(((z + t.half) / (2 * t.half)) * n)));
		const dark = t.scorch[j * (n + 1) + i] as number;
		return out.lerp(DIRT, dark * 0.6).multiplyScalar(1 - (1 - SOOTY) * t.sootAt(x, z));
	}

	/** Show the cracked patches (or put them away): for warming up. */
	showExtras(on: boolean): void {
		for (const c of this.cracks) c.mesh.visible = on || c.used;
		this.pieces?.showExtras(on);
	}

	/** Whether the ground at a point is as dark as the roads' setts are (and not paler stone), for what shows on it. */
	darkAt(x: number, z: number): boolean {
		if (this.paving) {
			const { kind, inlay } = this.paving.paving.stoneAt(x, z);
			return kind === "sett" && !inlay;
		}
		const { r, g, b } = this.colorAt(x, z, this.shade);
		return (r + g + b) / 3 < DARK;
	}

	/** How far into one of the street's own puddles a point is: over a half, it's in it. (The comic look has none.) */
	puddleAt(x: number, z: number): number {
		return this.paving ? puddleAt(this.city, x, z) : 0;
	}

	/** What the street is made of at a point (null: it isn't laid stone by stone). */
	kindAt(x: number, z: number): StoneKind | null {
		return this.paving ? this.paving.paving.kindAt(x, z) : null;
	}

	/**
	 * An impact on the street (see `PavingDamage.hit`): the stones it reaches
	 * broken, cracked, heaved or knocked out. Says which changed.
	 */
	hit(x: number, z: number, radius: number, power: number, vx = 0, vz = 0, under?: number): Change[] {
		if (!this.paving) return [];
		const changes = this.paving.hit(x, z, radius, power, vx, vz, under);
		// (Bare earth shows where stones are gone: the ground's colours there are looked at again.)
		if (changes.length > 0) this.terrain.touch(x, z, radius * 1.8);
		return changes;
	}

	/**
	 * A small impact on the street (see `PavingDamage.mark`), `size` 0..1:
	 * the stone it lands on cracked or knocked loose, and no hole dug. Says
	 * which stones changed stage.
	 */
	mark(x: number, z: number, size: number, vx = 0, vz = 0): Change[] {
		if (!this.paving) return [];
		const changes = this.paving.mark(x, z, size, vx, vz);
		if (changes.length > 0) this.terrain.touch(x, z, 1);
		return changes;
	}

	/** A new fight: the stones back in their places, and nothing lying on them. */
	reset(): void {
		this.paving?.reset();
		this.stains?.reset();
		this.sheetSeen = -1;
	}

	/** As it is now, to be put back so (the ground's own shape is `Terrain.asItIs`'s). */
	asItIs(): PutBack {
		const all = [this.paving?.asItIs(), this.stains?.asItIs()];
		return () => {
			for (const back of all) back?.();
			this.sheetSeen = -1;
		};
	}

	/** Catch up with the terrain, and with what lies on it. */
	update(): void {
		const paving = this.paving;
		if (paving && paving.version !== this.sheetSeen) {
			// (The sheet is written in place; it's sent to the graphics card again, never made again.)
			this.sheetSeen = paving.version;
			damageTexture().needsUpdate = true;
		}
		this.pieces?.update(this.stains);
		this.settle();
		this.follow();
		this.pick();
	}

	/** Have drawn only what can be in the picture. */
	private pick(): void {
		const { picture, index } = this;
		const count = this.tiles.draw(index.array as Uint16Array | Uint32Array, picture);
		if (count >= 0) this.ground.geometry.setDrawRange(0, count);
		if (count > 0) changed(index, 0, count);
		// (A patch goes down into its hole and up over the lip of it: no more than a metre, from its middle.)
		for (const { mesh, used, x, z, size } of this.cracks)
			mesh.visible = used && picture.sees(x, this.terrain.heightAt(x, z), z, size + 1);
	}

	/** Reshape what has changed of the ground, and dress any new craters. */
	private follow(): void {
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
		}
		const dirty = t.dirty;
		if (dirty) {
			this.reshape(dirty);
			t.clean();
		}
		for (; this.cratersSeen < t.craters.length; this.cratersSeen++) {
			const c = t.craters[this.cratersSeen] as (typeof t.craters)[number];
			// (The little scrapes of a body sliding get no patch of their own: there'd be dozens. Nor does paving that
			// breaks stone by stone.)
			if (c.radius >= 0.7 && !this.paving) this.crack(c.x, c.z, c.radius * 1.25);
		}
		// Whatever lies on ground that has just moved goes with it.
		for (const c of this.cracks) if (c.used) this.lay(c);
	}

	/** Whatever has settled or spread on the ground since: only the rows it's in are sent to the graphics card. */
	private settle(): void {
		const { stains, lain } = this;
		if (!stains?.dirty || !lain) return;
		const [, , from, to] = stains.dirty;
		const row = this.terrain.n + 1;
		if (this.lit) {
			changed(lain, from * row, (to - from + 1) * row);
			this.tiles.lookOver(stains.dirty);
			this.kerbs?.take(stains.dirty, null, stains.bytes);
		} else this.reshape(stains.dirty);
		stains.clean();
	}

	/** What lies at a point of the grid, in the comic look: what it makes of the ground's colour. */
	private stained(k: number, x: number, z: number): THREE.Color {
		const b = (this.stains as Stains).bytes;
		const { oil, water } = STAINS.tones;
		const has = (of: number) => (b[k * 4 + of] as number) / 255;
		const clean = has(LAIN.dust) + has(LAIN.oil) + has(LAIN.water) === 0;
		const on = !clean && this.darkAt(x, z) ? "road" : "pale";
		const s = this.shade.setRGB(1, 1, 1);
		if (clean) return s;
		const lay = (tone: readonly number[], much: number) => {
			s.r *= 1 + ((tone[0] as number) - 1) * much;
			s.g *= 1 + ((tone[1] as number) - 1) * much;
			s.b *= 1 + ((tone[2] as number) - 1) * much;
		};
		const pool = (v: number) => Math.min(1, Math.max(0, (v - 0.4) / 0.25));
		lay(DUSTED[on], has(LAIN.dust));
		lay(water[on], pool(has(LAIN.water)));
		lay(oil[on], pool(has(LAIN.oil)));
		return s;
	}

	/**
	 * Take the terrain's heights (and how scorched it is) for a patch of the mesh, and relight it: by how it's been dug,
	 * not by how it was laid, as what slopes down to a road is under the kerb stones.
	 */
	private reshape([i0, i1, j0, j1]: [number, number, number, number]): void {
		const t = this.terrain;
		const row = t.n + 1;
		const pos = this.position.array as Float32Array;
		const nor = this.normal.array as Float32Array;
		const col = this.color.array as Float32Array;
		const h = t.heights;
		const laid = t.levels?.base;
		const at = (i: number, j: number) =>
			h[Math.max(0, Math.min(t.n, j)) * row + Math.max(0, Math.min(t.n, i))] as number;
		const from = Math.max(0, j0 - 1);
		const to = Math.min(t.n, j1 + 1);
		for (let j = from; j <= to; j++) {
			for (let i = Math.max(0, i0 - 1); i <= Math.min(t.n, i1 + 1); i++) {
				const k = j * row + i;
				pos[k * 3 + 1] = (h[k] as number) + (laid ? (laid[k] as number) : 0);
				// The slope, from the neighbours either side.
				const sx = (at(i + 1, j) - at(i - 1, j)) / (2 * t.cell);
				const sz = (at(i, j + 1) - at(i, j - 1)) / (2 * t.cell);
				const l = Math.hypot(sx, 1, sz);
				nor[k * 3] = -sx / l;
				nor[k * 3 + 1] = 1 / l;
				nor[k * 3 + 2] = -sz / l;
				// (Where the street breaks stone by stone, bare earth only shows where they're gone.)
				let dark = t.scorch[k] as number;
				if (dark > 0 && this.paving) dark *= this.bare(-t.half + i * t.cell, -t.half + j * t.cell);
				const soot = t.soot[k] as number;
				// (The paved street's shader reads how bare the ground is from the red, and how burnt from the green;
				// anywhere else these are simply its colour.)
				const left = this.paving ? 1 : 1 - (1 - SOOTY) * soot;
				col[k * 3] = (1 + (DIRT.r - 1) * dark) * left;
				col[k * 3 + 1] = this.paving ? 1 - soot : (1 + (DIRT.g - 1) * dark) * left;
				col[k * 3 + 2] = (1 + (DIRT.b - 1) * dark) * left;
				if (this.paving || !this.stains) continue;
				const on = this.stained(k, -t.half + i * t.cell, -t.half + j * t.cell);
				col[k * 3] = (col[k * 3] as number) * on.r;
				col[k * 3 + 1] = (col[k * 3 + 1] as number) * on.g;
				col[k * 3 + 2] = (col[k * 3 + 2] as number) * on.b;
			}
		}
		// (Only the rows that changed are sent to the graphics card: whole, it's 2 MB.)
		for (const a of [this.position, this.normal, this.color]) changed(a, from * row, (to - from + 1) * row);
		this.tiles.lookOver([i0 - 1, i1 + 1, from, to]);
		this.kerbs?.take([i0 - 1, i1 + 1, from, to], col, null);
	}

	/** Whether a point of the mesh, with all it carries, is as it was laid: as low as that, flat, whole and clean. */
	private asLaid(k: number): boolean {
		const low = this.terrain.levels ? (this.terrain.levels.base[k] as number) : 0;
		const [x, y, z] = [k * 3, k * 3 + 1, k * 3 + 2];
		const nor = this.normal.array;
		const col = this.color.array;
		if (this.position.array[y] !== low || nor[x] !== 0 || nor[z] !== 0) return false;
		if (col[x] !== 1 || col[y] !== 1 || col[z] !== 1) return false;
		// (The comic look has what lies on it in those colours.)
		const b = this.lit && this.stains?.bytes;
		return !b || (b[k * 4] === 0 && b[k * 4 + 1] === 0 && b[k * 4 + 2] === 0 && b[k * 4 + 3] === 0);
	}

	/**
	 * How bare the ground is round a point: 1 where every stone about it is
	 * gone (or lifted off), a share where it's shattered, none where a stone
	 * is in its place.
	 */
	private bare(x: number, z: number): number {
		const paving = this.paving as PavingDamage;
		const G = DAMAGE_GRID;
		const ti = Math.round((x + G.half) / G.texel);
		const tj = Math.round((z + G.half) / G.texel);
		let least = 1;
		for (let b = -2; b < 2; b++) {
			for (let a = -2; a < 2; a++) {
				const stage = paving.stageAtTexel(ti + a, tj + b);
				const v = stage >= STAGE.lifted ? 1 : stage === STAGE.shattered ? 0.45 : 0;
				if (v < least) least = v;
				if (least === 0) return 0;
			}
		}
		return least;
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
}

/** A painted sheet, made coarser and read back once (sRGB bytes). */
function sampled(image: CanvasImageSource): Uint8ClampedArray {
	const canvas = document.createElement("canvas");
	canvas.width = SAMPLES;
	canvas.height = SAMPLES;
	const g = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
	g.drawImage(image, 0, 0, SAMPLES, SAMPLES);
	return g.getImageData(0, 0, SAMPLES, SAMPLES).data;
}
