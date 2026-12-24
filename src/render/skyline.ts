import {
	abs,
	attribute,
	color,
	float,
	floor,
	fract,
	fwidth,
	max,
	mix,
	normalGeometry,
	positionGeometry,
	smoothstep,
	step,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { CityDef } from "../content/city";
import { OUTSKIRTS, outskirtsBlocks, type Plot } from "./beyond";
import { look } from "./look";
import { hashNode } from "./street";
import { WEATHER } from "./weather";

/**
 * The city beyond the walls: towers, office slabs and brick blocks standing
 * in the blocks of the streets out there (`OUTSKIRTS`), fading into the haze.
 *
 * Every building is a few boxes (a podium, a shaft, a tier or two stepped
 * back, the plant on its roof, a lift's overrun, water tanks, a mast with a
 * warning light), all of them one mesh, made once. What they're clad in is
 * worked out in the shader from where a point is on its face (`SKY_FACES`):
 * a glass curtain wall with its mullions and spandrels, precast concrete or
 * brick with punched windows, their frames, sills and lintels, blinds drawn
 * in some, rooms lit in others (more at night: `WEATHER.lamps`), the parapet
 * and its coping, the grime under each sill. So it's one shader program and
 * one draw, and a change of light only changes uniforms.
 */

/** What a face is clad in (the `facade` attribute's x). */
const CLAD = { glass: 0, precast: 1, brick: 2, plant: 3, tank: 4, beacon: 5, plain: 6 } as const;
type Clad = (typeof CLAD)[keyof typeof CLAD];

/** How the faces are drawn: window cells (metres across, a storey up) and the ground storey. */
export const SKY_FACES = {
	cell: { glass: [1.5, 3.7], precast: [1.8, 3.4], brick: [1.6, 3.1] },
	/** The ground storey's height (shops and lobbies). */
	ground: 4.6,
	/** The share of rooms lit by day, and at night. */
	lit: { day: 0.05, night: 0.4 },
	/** How bright a lit room is, by day and at night. */
	glow: { day: 0.35, night: 1.5 },
	/** A warning light on a mast, by day and at night. */
	beacon: { day: 0.5, night: 7 },
	/** Rooms lit warm (homes) or cool (offices). */
	warm: 0xffc68a,
	cool: 0xd9e6ff,
	/** Blinds and curtains, and the room behind glass with nothing lit. */
	blind: 0xb4ac9c,
	room: 0x101318,
	/** The roofs: bitumen and gravel. */
	roof: 0x45433f,
} as const;

/** Colours for each kind of cladding (sRGB), one picked a building. */
const PALETTE = {
	glass: [0x1f2c36, 0x23302d, 0x2d2a25, 0x2a3844, 0x1c2328],
	precast: [0x8e8b84, 0x9c958a, 0x7e8082, 0xa59c8d, 0x73716c, 0x8a8478],
	brick: [0x7a4535, 0x8a5a44, 0x6b3b2e, 0x9c7254, 0x5e4036, 0x83503c],
	plant: [0x6a6d70, 0x86878a, 0x5c5f62],
	tank: [0x5b4a3a, 0x4d4034],
	plain: [0x7d7b76, 0x908d86],
};

/** A seeded number in 0..1 (the skyline has its own: the same city every time). */
function dice(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
}

/** The mesh's arrays, as they're built. */
class Shapes {
	readonly position: number[] = [];
	readonly normal: number[] = [];
	readonly uv: number[] = [];
	readonly facade: number[] = [];
	readonly color: number[] = [];
	readonly index: number[] = [];
	private readonly c = new THREE.Color();
	/** What's being built now: its cladding, its own number, its colour (linear), and the top of the box. */
	clad: Clad = CLAD.plain;
	seed = 0;
	hex = 0x808080;
	top = 0;

	private vertex(x: number, y: number, z: number, n: readonly number[], u: number, v: number, cells: number): void {
		this.position.push(x, y, z);
		this.normal.push(n[0] as number, n[1] as number, n[2] as number);
		this.uv.push(u, v);
		this.facade.push(this.clad, this.seed, cells, this.top);
		this.c.setHex(this.hex);
		this.color.push(this.c.r, this.c.g, this.c.b);
	}

	/**
	 * A face: from (x, z) along (tx, tz) for `w`, from `y0` up to `y1`, facing out (`t` × up). Its window grid is
	 * worked out here, whole cells across it with what's over left at the corners: `u` is along it from the first
	 * cell, and the `facade` attribute's z the number of cells. (Worked out in the shader from the face's width,
	 * a width that was a whole number of cells came out one cell more or less pixel by pixel.)
	 */
	private side(x: number, z: number, tx: number, tz: number, w: number, y0: number, y1: number): void {
		const k = this.position.length / 3;
		const n = [tz, 0, -tx];
		const C = SKY_FACES.cell;
		const grid = this.clad === CLAD.glass ? C.glass : this.clad === CLAD.precast ? C.precast : C.brick;
		const pier = this.clad === CLAD.precast ? 0.7 : this.clad === CLAD.brick ? 0.8 : 0;
		const cells = Math.max(1, Math.floor((w - 2 * pier) / grid[0] + 1e-3));
		const off = (w - cells * grid[0]) / 2;
		this.vertex(x, y0, z, n, -off, y0, cells);
		this.vertex(x + tx * w, y0, z + tz * w, n, w - off, y0, cells);
		this.vertex(x + tx * w, y1, z + tz * w, n, w - off, y1, cells);
		this.vertex(x, y1, z, n, -off, y1, cells);
		this.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
	}

	/** A box standing on `y0` (no bottom: it's never seen). */
	box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
		this.top = y1;
		const w = x1 - x0;
		const d = z1 - z0;
		this.side(x0, z1, 1, 0, w, y0, y1);
		this.side(x1, z0, -1, 0, w, y0, y1);
		this.side(x1, z1, 0, -1, d, y0, y1);
		this.side(x0, z0, 0, 1, d, y0, y1);
		const k = this.position.length / 3;
		const up = [0, 1, 0];
		this.vertex(x0, y1, z0, up, x0, z0, w);
		this.vertex(x0, y1, z1, up, x0, z1, w);
		this.vertex(x1, y1, z1, up, x1, z1, w);
		this.vertex(x1, y1, z0, up, x1, z0, w);
		this.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
	}

	/** A round tank (`sides` staves) on short legs, with a pointed lid. */
	tank(x: number, y0: number, z: number, r: number, h: number, sides = 8): void {
		this.top = y0 + h;
		const around = 2 * Math.PI * r;
		const k = this.position.length / 3;
		for (let s = 0; s <= sides; s++) {
			const a = (s / sides) * Math.PI * 2;
			const [cx, cz] = [Math.cos(a), Math.sin(a)];
			const n = [cx, 0, cz];
			const u = (s / sides) * around;
			this.vertex(x + cx * r, y0, z + cz * r, n, u, y0, around);
			this.vertex(x + cx * r, y0 + h, z + cz * r, n, u, y0 + h, around);
		}
		for (let s = 0; s < sides; s++) {
			const a = k + s * 2;
			this.index.push(a, a + 1, a + 3, a, a + 3, a + 2);
		}
		// The lid: a shallow cone.
		const tip = this.position.length / 3;
		const lid = h * 0.22;
		this.vertex(x, y0 + h + lid, z, [0, 1, 0], x, z, around);
		const rim = this.position.length / 3;
		for (let s = 0; s <= sides; s++) {
			const a = (s / sides) * Math.PI * 2;
			const n = new THREE.Vector3(Math.cos(a) * lid, r, Math.sin(a) * lid).normalize();
			this.vertex(x + Math.cos(a) * r, y0 + h, z + Math.sin(a) * r, [n.x, n.y, n.z], x, z, around);
		}
		for (let s = 0; s < sides; s++) this.index.push(tip, rim + s + 1, rim + s);
	}

	geometry(): THREE.BufferGeometry {
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
		g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
		g.setAttribute("facade", new THREE.Float32BufferAttribute(this.facade, 4));
		g.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
		g.setIndex(this.index);
		g.computeBoundingSphere();
		return g;
	}
}

/** Pick one of a list. */
const pick = <T>(rand: () => number, list: readonly T[]): T =>
	list[Math.floor(rand() * list.length) % list.length] as T;

/**
 * One building on a plot (`x0..x1`, `z0..z1`): what it's like goes by how far
 * out it is (`ring`: the furthest are plain blocks), and its own dice.
 */
function building(s: Shapes, rand: () => number, x0: number, x1: number, z0: number, z1: number, ring: number): void {
	const w = x1 - x0;
	const d = z1 - z0;
	const cx = (x0 + x1) / 2;
	const cz = (z0 + z1) / 2;
	s.seed = rand();
	const roll = rand();
	// (Further out, more of them tall: so they show over the rest. The ring just over the road is lower.)
	const tallness = ring === 1 ? 0.55 : ring === 2 ? 1 : 0.8;
	const far = ring >= 3;
	/** Something on the roof at `top`, inside `m` of its edge. */
	const roof = (top: number, bx0: number, bx1: number, bz0: number, bz1: number, tanks: boolean) => {
		if (far) return;
		const rw = bx1 - bx0;
		const rd = bz1 - bz0;
		// Plant (louvred boxes), set back from the edge.
		s.clad = CLAD.plant;
		s.hex = pick(rand, PALETTE.plant);
		const pw = rw * (0.25 + rand() * 0.3);
		const pd = rd * (0.25 + rand() * 0.3);
		const px = bx0 + rw * (0.2 + rand() * 0.6) - pw / 2;
		const pz = bz0 + rd * (0.2 + rand() * 0.6) - pd / 2;
		const px0 = Math.max(bx0 + 1.5, Math.min(bx1 - 1.5 - pw, px));
		const pz0 = Math.max(bz0 + 1.5, Math.min(bz1 - 1.5 - pd, pz));
		s.box(px0, top, pz0, px0 + pw, top + 2 + rand() * 2.2, pz0 + pd);
		// The lift's overrun: a concrete box, taller.
		s.clad = CLAD.plain;
		s.hex = pick(rand, PALETTE.plain);
		const lx = bx0 + 1.5 + rand() * Math.max(0, rw - 6);
		const lz = bz0 + 1.5 + rand() * Math.max(0, rd - 6);
		s.box(lx, top, lz, lx + 3, top + 3.5 + rand() * 1.5, lz + 3);
		if (tanks) {
			s.clad = CLAD.tank;
			s.hex = pick(rand, PALETTE.tank);
			const n = rand() > 0.5 ? 2 : 1;
			for (let t = 0; t < n; t++) {
				const r = 1.4 + rand() * 0.6;
				const tx = Math.max(bx0 + r + 0.6, Math.min(bx1 - r - 0.6, bx0 + rw * (0.25 + 0.5 * rand())));
				const tz = Math.max(bz0 + r + 0.6, Math.min(bz1 - r - 0.6, bz0 + rd * (0.25 + 0.5 * rand())));
				// (On its legs: a short frame under it.)
				s.clad = CLAD.plain;
				s.hex = 0x3a3836;
				s.box(tx - r * 0.8, top, tz - r * 0.8, tx + r * 0.8, top + 1.6, tz + r * 0.8);
				s.clad = CLAD.tank;
				s.hex = pick(rand, PALETTE.tank);
				s.tank(tx, top + 1.6, tz, r, 3 + rand() * 1.2);
			}
		}
	};
	/** A mast on the roof, with a warning light at its tip (and one at each corner, on the tallest). */
	const mast = (top: number, bx0: number, bx1: number, bz0: number, bz1: number) => {
		if (far) return;
		const h = 8 + rand() * 14;
		const mx = (bx0 + bx1) / 2 + (rand() - 0.5) * (bx1 - bx0) * 0.3;
		const mz = (bz0 + bz1) / 2 + (rand() - 0.5) * (bz1 - bz0) * 0.3;
		s.clad = CLAD.plain;
		s.hex = 0x55575a;
		s.box(mx - 0.22, top, mz - 0.22, mx + 0.22, top + h, mz + 0.22);
		s.box(mx - 0.08, top + h, mz - 0.08, mx + 0.08, top + h + 3, mz + 0.08);
		s.clad = CLAD.beacon;
		s.hex = 0xff2a1a;
		s.box(mx - 0.3, top + h + 3, mz - 0.3, mx + 0.3, top + h + 3.6, mz + 0.3);
		for (const [x, z] of [
			[bx0 + 0.3, bz0 + 0.3],
			[bx1 - 0.9, bz1 - 0.9],
		] as const) {
			s.box(x, top, z, x + 0.6, top + 0.6, z + 0.6);
		}
	};

	if (far) {
		// Out in the haze: plain blocks of any cladding, a few stepped.
		s.clad = rand() < 0.4 ? CLAD.glass : rand() < 0.6 ? CLAD.precast : CLAD.brick;
		s.hex = pick(
			rand,
			s.clad === CLAD.glass ? PALETTE.glass : s.clad === CLAD.precast ? PALETTE.precast : PALETTE.brick,
		);
		const h = 22 + rand() * rand() * 80;
		s.box(x0, 0, z0, x1, h, z1);
		if (h > 50 && rand() > 0.4) s.box(cx - w * 0.3, h, cz - d * 0.3, cx + w * 0.3, h + 8 + rand() * 20, cz + d * 0.3);
		return;
	}

	if (roll < 0.3 || Math.min(w, d) < 9) {
		// A brick block of flats or offices, six to twelve storeys, water tanks on its roof.
		s.clad = CLAD.brick;
		s.hex = pick(rand, PALETTE.brick);
		const h = SKY_FACES.ground + SKY_FACES.cell.brick[1] * Math.round(5 + rand() * 7 * tallness) + 1.4;
		s.box(x0, 0, z0, x1, h, z1);
		roof(h, x0, x1, z0, z1, true);
		return;
	}
	if (roll < 0.55) {
		// A precast concrete slab, its plant on the roof, now and then a mast.
		s.clad = CLAD.precast;
		s.hex = pick(rand, PALETTE.precast);
		const floors = Math.round(7 + rand() * 14 * tallness);
		const h = SKY_FACES.ground + SKY_FACES.cell.precast[1] * floors + 1;
		// (Its long side to the street, set back a little from the building line.)
		const sx = w > d ? 0.5 : 0.5 + rand() * 2;
		const sz = w > d ? 0.5 + rand() * 2 : 0.5;
		s.box(x0 + sx, 0, z0 + sz, x1 - sx, h, z1 - sz);
		roof(h, x0 + sx, x1 - sx, z0 + sz, z1 - sz, false);
		if (h > 60 && rand() > 0.5) mast(h, x0 + sx, x1 - sx, z0 + sz, z1 - sz);
		return;
	}
	if (roll < 0.8) {
		// A glass tower on a podium, stepped back once or twice toward the top.
		s.clad = rand() > 0.5 ? CLAD.precast : CLAD.glass;
		s.hex = pick(rand, s.clad === CLAD.glass ? PALETTE.glass : PALETTE.precast);
		const podium = SKY_FACES.ground + SKY_FACES.cell.glass[1] * Math.round(1 + rand() * 2) + 0.6;
		s.box(x0, 0, z0, x1, podium, z1);
		s.clad = CLAD.glass;
		s.hex = pick(rand, PALETTE.glass);
		let tw = w * (0.6 + rand() * 0.25);
		let td = d * (0.6 + rand() * 0.25);
		let base = podium;
		let top = podium;
		const tiers = rand() > 0.45 ? 2 : 1;
		const tall = 40 + rand() * 70 * tallness;
		for (let t = 0; t < tiers; t++) {
			const share = tiers === 1 ? 1 : t === 0 ? 0.7 + rand() * 0.15 : 1;
			top = Math.round((podium + (tall - podium) * share - SKY_FACES.ground) / SKY_FACES.cell.glass[1]);
			top = SKY_FACES.ground + top * SKY_FACES.cell.glass[1] + 0.6;
			s.box(cx - tw / 2, base, cz - td / 2, cx + tw / 2, top, cz + td / 2);
			base = top;
			if (t + 1 < tiers) {
				// (Each step back is its own roof, with its plant.)
				roof(top, cx - tw / 2, cx + tw / 2, cz - td / 2, cz + td / 2, false);
				tw *= 0.7 + rand() * 0.15;
				td *= 0.7 + rand() * 0.15;
			}
		}
		roof(top, cx - tw / 2, cx + tw / 2, cz - td / 2, cz + td / 2, false);
		if (top > 70) mast(top, cx - tw / 2, cx + tw / 2, cz - td / 2, cz + td / 2);
		return;
	}
	// A slim tower (or a stepped one in stone), tall, with a crown and a mast.
	const stone = rand() > 0.55;
	s.clad = stone ? CLAD.precast : CLAD.glass;
	s.hex = pick(rand, stone ? PALETTE.precast : PALETTE.glass);
	let tw = Math.min(w, 12 + rand() * 6);
	let td = Math.min(d, 12 + rand() * 6);
	let base = 0;
	const cell = stone ? SKY_FACES.cell.precast[1] : SKY_FACES.cell.glass[1];
	const steps = stone ? 3 : 1;
	const tall = 60 + rand() * 60 * tallness;
	let top = 0;
	for (let t = 0; t < steps; t++) {
		const share = (t + 1) / steps;
		top = SKY_FACES.ground + Math.round((tall * (stone ? share ** 0.7 : 1) - SKY_FACES.ground) / cell) * cell + 0.8;
		s.box(cx - tw / 2, base, cz - td / 2, cx + tw / 2, top, cz + td / 2);
		base = top;
		tw *= 0.78;
		td *= 0.78;
	}
	if (!stone) {
		// A crown: the last few metres of plain fins round a plant floor.
		s.clad = CLAD.plant;
		s.hex = pick(rand, PALETTE.plant);
		s.box(cx - tw * 0.55, top, cz - td * 0.55, cx + tw * 0.55, top + 4, cz + td * 0.55);
		top += 4;
	}
	mast(top, cx - tw / 2, cx + tw / 2, cz - td / 2, cz + td / 2);
}

/** Every building beyond the walls, plot by plot. */
function buildings(city: CityDef): Shapes {
	const s = new Shapes();
	const rand = dice(23);
	const blocks: Plot[] = outskirtsBlocks(city.halfSize);
	for (const b of blocks) {
		const w = b.x1 - b.x0;
		const d = b.z1 - b.z0;
		// A plot is the block, its halves or its quarters, with a gap between them (a yard, an alley).
		const splitX = w > 20 && rand() > 0.5;
		const splitZ = d > 20 && rand() > (splitX ? 0.75 : 0.5);
		const gap = 2 + rand() * 3;
		const xs = splitX ? [b.x0, b.x0 + w * (0.4 + rand() * 0.2)] : [b.x0];
		const zs = splitZ ? [b.z0, b.z0 + d * (0.4 + rand() * 0.2)] : [b.z0];
		const xe = splitX ? [(xs[1] as number) - gap / 2, b.x1] : [b.x1];
		const ze = splitZ ? [(zs[1] as number) - gap / 2, b.z1] : [b.z1];
		if (splitX) xs[1] = (xs[1] as number) + gap / 2;
		if (splitZ) zs[1] = (zs[1] as number) + gap / 2;
		for (let i = 0; i < xs.length; i++) {
			for (let k = 0; k < zs.length; k++) {
				// (Now and then a plot left open: a car park, a square, so the city isn't a wall of towers.)
				if (b.ring <= 2 && rand() < 0.08) continue;
				building(s, rand, xs[i] as number, xe[i] as number, zs[k] as number, ze[k] as number, b.ring);
			}
		}
	}
	return s;
}

type Fl = THREE.Node<"float">;

/** `x` inside `lo..hi`, its edges softened by a pixel (`w`). */
const within = (x: Fl, lo: Fl | number, hi: Fl | number, w: Fl): Fl => {
	const a = typeof lo === "number" ? float(lo) : lo;
	const b = typeof hi === "number" ? float(hi) : hi;
	return smoothstep(a.sub(w), a.add(w), x).mul(float(1).sub(smoothstep(b.sub(w), b.add(w), x)));
};

/** The gritty look's material for the buildings: their cladding and windows worked out where each point is. */
function skylineMaterial(): THREE.MeshStandardNodeMaterial {
	const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 });
	m.name = "skyline";
	const f = attribute<"vec4">("facade", "vec4");
	const at = attribute<"vec2">("uv", "vec2");
	const tint = attribute<"vec3">("color", "vec3");
	const clad = f.x;
	// (Each building's own number as a whole number: interpolated, it's off in its last place from pixel to pixel,
	// and hashed, that came out as speckles.)
	const seed = floor(f.y.mul(4096).add(0.5)).div(4096);
	const top = f.w;
	const is = (k: number) => float(1).sub(step(0.5, abs(clad.sub(k))));
	const glass = is(CLAD.glass);
	const precast = is(CLAD.precast);
	const brick = is(CLAD.brick);
	const plant = is(CLAD.plant);
	const tank = is(CLAD.tank);
	const beacon = is(CLAD.beacon);
	const n = normalGeometry;
	const roofTop = step(0.5, n.y);
	const upright = float(1).sub(roofTop);
	const walls = glass.add(precast).add(brick).mul(upright);
	const y = positionGeometry.y;
	const u = at.x;

	// The window grid: cells across the face (centred, a pier left at each corner but on glass), a storey up.
	const C = SKY_FACES.cell;
	const cellW = glass.mul(C.glass[0]).add(precast.mul(C.precast[0])).add(brick.mul(C.brick[0])).max(1);
	const cellH = glass.mul(C.glass[1]).add(precast.mul(C.precast[1])).add(brick.mul(C.brick[1])).max(1);
	const cells = f.z;
	const ax = u.div(cellW);
	const G = SKY_FACES.ground;
	const parapet = brick.mul(1.4).add(precast.mul(1)).add(glass.mul(0.6));
	const ay = y.sub(G).div(cellH);
	const ix = floor(ax);
	const iy = floor(ay);
	const fx = fract(ax);
	const fy = fract(ay);
	const wx = fwidth(ax).max(0.0005);
	const wy = fwidth(ay).max(0.0005);
	// (Only whole storeys under the parapet, and only across the cells.)
	const storeys = within(ax, 0, cells, wx).mul(within(y, G, top.sub(parapet), fwidth(y).max(0.001)));
	// The opening in each cell: a curtain wall's glass above its spandrel; a punched window in concrete or brick.
	const openX0 = glass.mul(0.025).add(precast.mul(0.17)).add(brick.mul(0.24));
	const openX1 = float(1).sub(openX0);
	const openY0 = glass.mul(0.27).add(precast.mul(0.27)).add(brick.mul(0.24));
	const openY1 = glass.mul(0.995).add(precast.mul(0.83)).add(brick.mul(0.84));
	const opening = within(fx, openX0, openX1, wx)
		.mul(within(fy, openY0, openY1, wy))
		.mul(storeys)
		.mul(walls);
	// The shops and lobbies of the ground storey: tall glass between piers.
	const gx = u.div(4.2);
	const gfx = fract(gx);
	const gwx = fwidth(gx).max(0.0005);
	const shop = within(gfx, 0.08, 0.92, gwx)
		.mul(within(y, 0.5, G - 0.9, fwidth(y).max(0.001)))
		.mul(walls);
	const pane = max(opening, shop);
	// A frame round each opening, and a mullion and transom in the wider windows.
	const inX = fx.sub(openX0).div(openX1.sub(openX0));
	const inY = fy.sub(openY0).div(openY1.sub(openY0));
	const frameW = float(0.05);
	const frame = float(1)
		.sub(within(inX, frameW, float(1).sub(frameW), wx.mul(2)).mul(within(inY, frameW, float(1).sub(frameW), wy.mul(2))))
		.add(within(inX, 0.48, 0.52, wx.mul(2)).mul(float(1).sub(brick)))
		.add(within(inY, 0.68, 0.72, wy.mul(2)).mul(precast))
		.min(1)
		.mul(float(1).sub(smoothstep(0.08, 0.2, wx)));
	// Each window its own: lit or not (floor by floor, some floors busier), its blind.
	const face = n.x.round().mul(3).add(n.z.round().mul(7));
	const wid = hashNode(ix.mul(12.9898).add(iy.mul(78.233)).add(seed.mul(531.7)).add(face));
	const busy = hashNode(iy.mul(17.13).add(seed.mul(97.3)).add(face.mul(0.3)));
	const share = mix(float(SKY_FACES.lit.day), float(SKY_FACES.lit.night), WEATHER.lamps);
	const lit = step(float(1).sub(share.mul(busy.mul(1.4).add(0.3))), wid).mul(opening);
	const shopLit = step(0.45, hashNode(floor(gx).add(seed.mul(71.3)).add(face)))
		.mul(shop)
		.mul(WEATHER.lamps);
	const blindRoll = hashNode(wid.mul(91.3).add(0.17));
	const blindDown = step(0.55, blindRoll).mul(fract(blindRoll.mul(13.7)).mul(0.85).add(0.15));
	const blind = step(float(1).sub(blindDown), inY).mul(opening);
	const warm = step(0.4, hashNode(wid.add(0.71)));

	// The walls: each building's own colour; precast in panels each a shade its own, brick a little mottled;
	// grime run down from each sill, darker toward the foot, the coping pale at the top.
	const panel = hashNode(ix.mul(3.7).add(iy.mul(11.1)).add(seed.mul(13.3)))
		.sub(0.5)
		.mul(precast.mul(0.1).add(brick.mul(0.08)));
	const streak = within(fx, openX0.add(0.04), openX1.sub(0.04), wx)
		.mul(smoothstep(openY0, openY0.sub(0.25), fy))
		.mul(storeys)
		.mul(precast.add(brick))
		.mul(0.18);
	const foot = smoothstep(14, 0, y).mul(0.12);
	const coping = step(top.sub(0.3), y).mul(walls);
	const cornice = within(y, top.sub(parapet), top.sub(parapet).add(0.35), fwidth(y).max(0.001))
		.mul(brick.add(precast))
		.mul(upright);
	// Brick's lintels and sills, in stone.
	const dressing = max(within(fy, openY1, openY1.add(0.07), wy), within(fy, openY0.sub(0.05), openY0, wy))
		.mul(within(fx, openX0.sub(0.02), openX1.add(0.02), wx))
		.mul(storeys)
		.mul(brick);
	// A curtain wall's spandrel panels: the glass's own colour, lighter and duller, with a seam at each floor.
	const spandrel = glass.mul(upright).mul(float(1).sub(pane));
	let wall = tint
		.mul(float(1).add(panel).sub(streak).sub(foot))
		.mul(mix(float(1), float(1.35), max(coping, cornice)))
		.mul(mix(float(1), float(1.45), spandrel));
	wall = mix(wall, color(0x9d978c), dressing);
	// Louvres on the plant, staves and hoops on a tank.
	const louvre = fract(y.div(0.18)).mul(plant).mul(upright);
	const staves = fract(u.div(0.16));
	const hoops = within(fract(y.sub(top).div(0.9)), 0.0, 0.12, fwidth(y).max(0.001));
	wall = wall
		.mul(float(1).sub(louvre.mul(0.25)))
		.mul(
			float(1).sub(
				tank.mul(upright).mul(within(staves, 0, 0.1, fwidth(staves).max(0.001)).mul(0.25).add(hoops.mul(0.35))),
			),
		);
	// Roofs: bitumen and gravel, mottled.
	const gravel = hashNode(
		floor(at.x.mul(0.7))
			.mul(7.1)
			.add(floor(at.y.mul(0.7)).mul(13.7))
			.add(seed),
	);
	const roofColour = color(SKY_FACES.roof).mul(gravel.mul(0.25).add(0.85));
	wall = mix(wall, mix(roofColour, tint.mul(0.8), tank), roofTop);

	// The glass: the room behind it dark (its blind pale), or lit; the glass itself shows the sky as glass does.
	const roomCol = mix(color(SKY_FACES.room), color(SKY_FACES.blind).mul(0.38), blind);
	const glassTint = mix(roomCol, tint.mul(0.8), glass.mul(0.55));
	const inPane = pane.mul(float(1).sub(frame));
	let colour = mix(wall, glassTint, inPane);
	colour = mix(colour, tint.mul(0.45).add(0.03), frame.mul(pane));
	colour = mix(colour, color(0xff3020), beacon);
	const glassRough = hashNode(wid.add(0.33))
		.mul(mix(float(0.35), float(0.12), glass))
		.add(0.04);
	const rough = mix(
		mix(float(0.9), float(0.55), plant.add(spandrel.mul(0.6))),
		mix(glassRough, float(0.6), blind),
		inPane,
	);
	const metal = inPane.mul(mix(float(0.04), float(0.4), glass)).add(plant.mul(0.3));
	// Lit rooms, through their blinds dimmer and warmer; the shops at night; a warning light, red.
	const light = mix(color(SKY_FACES.cool), color(SKY_FACES.warm), max(warm, blind));
	const glow = mix(float(SKY_FACES.glow.day), WEATHER.farWindows.mul(SKY_FACES.glow.night), WEATHER.lamps)
		.mul(float(1).sub(blind.mul(0.45)))
		.mul(hashNode(wid.add(0.52)).mul(0.6).add(0.7));
	const beam = mix(float(SKY_FACES.beacon.day), float(SKY_FACES.beacon.night), WEATHER.lamps);
	const emissive = light
		.mul(lit.mul(glow).add(shopLit.mul(0.55)))
		.mul(inPane.max(shop.mul(0.8)))
		.add(color(0xff2a1a).mul(beacon).mul(beam));
	m.colorNode = vec4(colour, 1);
	m.roughnessNode = rough;
	m.metalnessNode = metal;
	m.emissiveNode = emissive;
	return m;
}

/**
 * The skyline: the city's buildings beyond the walls. In the gritty look, clad
 * and windowed (`skylineMaterial`); in the comic look, the same shapes in flat
 * blue-greys, as its sky was.
 */
export function skyline(city: CityDef): THREE.Mesh {
	const shapes = buildings(city);
	let mat: THREE.Material;
	if (look().shading === "pbr") {
		mat = skylineMaterial();
	} else {
		// (Each building its own grey-blue, lighter the further out: the comic look's haze.)
		const c = new THREE.Color();
		const p = shapes.position;
		const facade = shapes.facade;
		for (let v = 0; v < p.length / 3; v++) {
			const far = Math.hypot(p[v * 3] as number, p[v * 3 + 2] as number);
			const own = facade[v * 4 + 1] as number;
			if (facade[v * 4] === CLAD.beacon) c.setHex(0xd83a2a);
			else c.setHSL(0.58, 0.08, Math.min(0.78, 0.5 + own * 0.14 + (far / OUTSKIRTS.far) * 0.2));
			shapes.color[v * 3] = c.r;
			shapes.color[v * 3 + 1] = c.g;
			shapes.color[v * 3 + 2] = c.b;
		}
		mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
	}
	const mesh = new THREE.Mesh(shapes.geometry(), mat);
	mesh.name = "skyline";
	return mesh;
}
