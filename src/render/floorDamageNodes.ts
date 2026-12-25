import {
	abs,
	clamp,
	cos,
	dot,
	Fn,
	float,
	floor,
	fract,
	If,
	ivec2,
	max,
	min,
	mix,
	sin,
	smoothstep,
	step,
	textureLoad,
	uint,
	vec2,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { FLOOR_LAYOUT, FLOOR_SALT, USE_INDEX } from "../anim/floorDamage";
import { CRACK_LINES, DAMAGE_GRID } from "../anim/pavingDamage";
import type { BuildingUse, CityDef } from "../content/city";
import { FLOORS, floorTone } from "./buildingColours";
import { look, muted } from "./look";
import { CEILINGS, ROOM_LIGHT, roomLit, roomOf } from "./roomLight";
import { stoneHashNode } from "./street";
import { type DamageNodes, damageTexture, type StoneNodes } from "./tileDamage";

/**
 * The floors indoors, as they're laid and as they break (see
 * src/anim/floorDamage.ts), for the shaders that draw them: the street's (the
 * ground storey's floor is part of the street's ground) and the buildings'
 * walls' (a floor slab's top). Nothing here makes a shader program of its
 * own: these are parts of those two, and what differs from one building to
 * the next is in uniforms or read from textures made once.
 *
 * - `floorLaid` is a floor with nothing happened to it, boards, tiles or
 *   carpet, the same on every storey.
 * - `floorCellNodes` works out which cell of its floor (a board, a tile, a
 *   carpet tile, a bay of a bare slab) a point indoors is on, and `onFloor`
 *   hands that to the street's one `stoneDamage` in place of a paving stone,
 *   so the ground storey's floor breaks by the same sums at no extra cost.
 *   `floorDrawn` draws what it's told, the way each kind of floor breaks.
 * - `upperFloorMarks` reads a floor slab's marks from the same sheet (packed
 *   so the street never sees them: see `upperBytes`) and draws them on the
 *   slab's top, only on the storey they were made on.
 */

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;

/** What's under each kind of floor, where it's broken out: a tile's screed and adhesive, a board's joists and the dark between them, carpet's screed and underlay, a slab's hardcore. */
const UNDER = {
	screed: 0x8b877f,
	adhesive: 0x9d9686,
	void: 0x2a231d,
	joist: 0x5d4632,
	underlay: 0x7d7752,
	hardcore: 0x857e72,
	/** A board's split: raw pale wood at its edges. Carpet torn: pale backing threads. */
	wood: 0xc9a77a,
	fibre: 0xb8b2a2,
} as const;

/** A colour of a room, in the look in use (as `indoor` in facade.ts). */
function room(hex: number): THREE.Color {
	const pbr = look().shading === "pbr";
	return pbr ? new THREE.Color(muted(hex, 1.2)).multiplyScalar(0.82) : new THREE.Color(hex);
}

/**
 * `boardShift` in src/anim/floorDamage.ts (`steady` in ground.ts), bit for
 * bit: how far along a column of boards is moved (0..1), for its column.
 */
export function boardShiftNode(column: F): F {
	const n = column.mul(17).add(5);
	// (A whole number that may be below nought, as 32 bits: lifted to above it, then back down, wrapping.)
	const u = uint(n.add(4096)).sub(uint(4096));
	let h = u.mul(uint(374761393));
	h = h.bitXor(h.shiftRight(uint(13))).mul(uint(1274126177));
	h = h.bitXor(h.shiftRight(uint(16)));
	return float(h).div(4294967295);
}

const uses: readonly BuildingUse[] = ["home", "office", "shop", "store"];

/** The weight of each use (one of them 1) by its number. */
function useWeights(use: F): [F, F, F, F] {
	return uses.map((u) => float(1).sub(step(0.5, abs(use.sub(USE_INDEX[u]))))) as [F, F, F, F];
}

const byUse = (w: readonly F[], v: (u: BuildingUse) => number): F =>
	w.reduce<F>((sum, k, i) => sum.add(k.mul(v(uses[i] as BuildingUse))), float(0));
const colourByUse = (w: readonly F[], v: (u: BuildingUse) => number): V3 =>
	w.reduce<V3>(
		(sum, k, i) => sum.add(k.mul(vec3(...new THREE.Color(v(uses[i] as BuildingUse)).toArray()))),
		vec3(0, 0, 0),
	);

/** How rough a floor is, whole. */
export const FLOOR_ROUGH = 0.62;

/**
 * A floor as it's laid (see `FLOORS`): each cell of it (`tile`: which one; `within`: where in it, 0..1 each way;
 * `cell`: how big one is, metres) a shade between its two colours, or one and then the other where it's `chequered`,
 * with a dark line round it, `seam` of its width to each side. The line's as sharp as the pixels allow (`pw`: how much
 * floor one covers, metres), and fainter where it's finer than one.
 */
export function floorLaid(o: { tile: V2; within: V2; cell: V2; a: V3; b: V3; chequered: F; seam: F; pw: F }): V3 {
	const { tile, within, cell, pw } = o;
	const roll = fract(sin(tile.x.mul(12.9898).add(tile.y.mul(78.233))).mul(43758.5453));
	const shade = mix(roll, fract(tile.x.add(tile.y).mul(0.5)).mul(2), o.chequered);
	const edge = min(
		min(within.x, float(1).sub(within.x)).mul(cell.x),
		min(within.y, float(1).sub(within.y)).mul(cell.y),
	);
	const wide = o.seam.mul(cell.x);
	const line = float(1)
		.sub(smoothstep(wide.sub(pw.mul(0.5)), wide.add(pw.mul(0.5)), edge))
		.mul(wide.mul(2).div(pw).min(1));
	return mix(o.a, o.b, shade).mul(line.mul(-0.38).add(1));
}

const sheets = new WeakMap<CityDef, THREE.DataTexture>();
/** Blocks of the use texture across the block. */
const USE_BLOCKS = 128;

/**
 * Which kind of building's floor each spot indoors is (its use's number + 1,
 * 0 out of doors), and which building's, in blocks of half a metre: made once
 * for a city. Buildings stand well apart, so a block never has two.
 */
export function floorUseTexture(city: CityDef): THREE.DataTexture {
	let tex = sheets.get(city);
	if (tex) return tex;
	const n = USE_BLOCKS;
	const block = (2 * city.halfSize) / n;
	const out = new Uint8Array(n * n * 4);
	for (const [b, s] of city.structures.entries()) {
		const space = s.inside?.space;
		if (!space || s.open) continue;
		const i0 = Math.max(0, Math.floor((space.min.x + city.halfSize) / block) - 1);
		const i1 = Math.min(n - 1, Math.floor((space.max.x + city.halfSize) / block) + 1);
		const j0 = Math.max(0, Math.floor((space.min.z + city.halfSize) / block) - 1);
		const j1 = Math.min(n - 1, Math.floor((space.max.z + city.halfSize) / block) + 1);
		for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) out.set([USE_INDEX[s.use] + 1, b], (j * n + i) * 4);
	}
	tex = new THREE.DataTexture(out, n, n, THREE.RGBAFormat);
	tex.magFilter = THREE.NearestFilter;
	tex.minFilter = THREE.NearestFilter;
	tex.generateMipmaps = false;
	tex.colorSpace = THREE.NoColorSpace;
	tex.needsUpdate = true;
	sheets.set(city, tex);
	return tex;
}

/** A point of a floor indoors, as the cell it's on. */
export interface FloorCellNodes {
	/** Which use's floor (its number). */
	use: F;
	weights: [F, F, F, F];
	/** Which building's (its number). */
	building: F;
	/** Which of the floor's cells: how many along, each way. */
	tile: V2;
	centre: V2;
	half: V2;
	uv: V2;
	id: F;
	/** How far from the cell's nearest edge (metres). */
	edge: F;
}

/** The cell `floorCellOf` (src/anim/floorDamage.ts) finds, for a floor whose layout is given by its use's weights. */
function cellOf(P: V2, use: F, w: [F, F, F, F]): Omit<FloorCellNodes, "use" | "weights" | "building"> {
	const cw = byUse(w, (u) => FLOOR_LAYOUT[u].cell[0]);
	const cd = byUse(w, (u) => FLOOR_LAYOUT[u].cell[1]);
	const staggered = byUse(w, (u) => (FLOOR_LAYOUT[u].stagger ? 1 : 0));
	const fa = P.x.div(cw);
	const i = floor(fa);
	const shift = boardShiftNode(i).mul(staggered);
	const fb = P.y.div(cd).add(shift);
	const j = floor(fb);
	const uv = vec2(fa.sub(i), fb.sub(j));
	const half = vec2(cw, cd).mul(0.5);
	const edge = min(min(uv.x, float(1).sub(uv.x)).mul(cw), min(uv.y, float(1).sub(uv.y)).mul(cd));
	return {
		tile: vec2(i, j),
		centre: vec2(i.add(0.5).mul(cw), j.add(0.5).sub(shift).mul(cd)),
		half,
		uv,
		id: stoneHashNode(i, j, use.add(FLOOR_SALT)),
		edge,
	};
}

/** The cell of the ground storey's floor a point is on (meaningless out of doors). */
export function floorCellNodes(city: CityDef, P: V2): FloorCellNodes {
	const half = city.halfSize;
	const block = (2 * half) / USE_BLOCKS;
	const at = clamp(floor(P.add(half).div(block)), 0, USE_BLOCKS - 1);
	const told = textureLoad(floorUseTexture(city), ivec2(at)).mul(255).round();
	const use = told.x.sub(1).max(0);
	const weights = useWeights(use);
	return { use, weights, building: told.y, ...cellOf(P, use, weights) };
}

/**
 * The ground storey's floor as it's laid: what the ones over it are, in their
 * colours (`floorLaid`), under what's been trodden on it, which is all the
 * street's sheet has of it (`painted`: that floor's middling tone, `floorTone`,
 * and its scuffs).
 */
export function groundFloor(cell: FloorCellNodes, painted: V3, pw: F): V3 {
	const w = cell.weights;
	return floorLaid({
		tile: cell.tile,
		within: cell.uv,
		cell: cell.half.mul(2),
		a: colourByUse(w, (u) => FLOORS[u].a),
		b: colourByUse(w, (u) => FLOORS[u].b),
		chequered: byUse(w, (u) => (FLOORS[u].chequer ? 1 : 0)),
		seam: byUse(w, (u) => FLOORS[u].seam),
		pw,
	}).mul(painted.div(colourByUse(w, floorTone).max(0.001)).min(1.1));
}

/**
 * What a ground storey's rooms light of their floor (its `colour`, at `P`), for as long as there's a ceiling over it.
 * Worked out only indoors (`none` 1: in a branch), as the most of the ground isn't.
 */
export function groundFloorLight(cell: FloorCellNodes, colour: V3, P: V2, none: F): V3 {
	const lit = Fn(() => {
		const out = vec3(0, 0, 0).toVar();
		const [at, building] = [vec3(P.x, 0, P.y).toVar(), cell.building.toVar()];
		If(none.greaterThan(0.5), () => {
			const light = roomLit(at, vec3(0, 1, 0), float(0), roomOf(building), float(ROOM_LIGHT.floor));
			out.assign(light.mul(CEILINGS.element(building.add(0.5).toInt())));
		});
		return out;
	})();
	return colour.mul(lit);
}

/** A paving stone, or indoors (`none` 1) the floor's cell instead: what the street's `stoneDamage` is asked about. */
export function onFloor(stone: StoneNodes, cell: FloorCellNodes, none: F): StoneNodes {
	return {
		// (Indoors, any kind but a sett: it breaks as a slab does.)
		kind: mix(stone.kind, float(4), none),
		centre: mix(stone.centre, cell.centre, none),
		half: mix(stone.half, cell.half, none),
		uv: mix(stone.uv, cell.uv, none),
		id: mix(stone.id, cell.id, none),
		edge: mix(stone.edge, cell.edge, none),
		at: stone.at,
	};
}

/** What a floor looks like broken: its colour, roughness and occlusion, and which way its surface leans. */
export interface FloorLook {
	colour: V3;
	rough: F;
	ao: F;
	tilt: V2;
}

/**
 * A floor's own colour (`base`) with what has happened to its cell drawn
 * on it, the way each kind breaks: a tile cracks dark with chipped pale
 * edges and its screed shows where it's out, combed with adhesive; a board
 * splits along its grain and the dark between the joists shows; carpet
 * tears (its backing frays pale, the screed under it shows through) and is
 * scuffed darker, hardly tipping; a bare slab cracks and its hardcore shows.
 */
function drawn(
	w: readonly F[],
	base: V3,
	d: Pick<DamageNodes, "crack" | "lip" | "gone" | "shade" | "gap" | "tilt">,
	edge: F,
	pw: F,
	at: V2,
	grain: F,
): FloorLook {
	const [boards, carpet, tiles, slab] = w as [F, F, F, F];
	const c = (hex: number) => vec3(...(room(hex).toArray() as [number, number, number]));
	// What's under it.
	const ridges = smoothstep(
		0.3,
		0.9,
		sin(at.x.mul(0.8).add(at.y.mul(0.6)).mul(160))
			.mul(0.5)
			.add(0.5),
	);
	const screed = c(UNDER.screed).mul(grain.mul(0.25).add(0.85));
	const tileBed = mix(screed, c(UNDER.adhesive), ridges.mul(0.45));
	const joists = step(0.78, fract(at.y.div(0.4)));
	const boardBed = mix(c(UNDER.void), c(UNDER.joist), joists.mul(0.8));
	const underlay = mix(screed, c(UNDER.underlay), smoothstep(0.58, 0.68, grain));
	const hardcore = c(UNDER.hardcore).mul(grain.mul(0.5).add(0.7));
	const under = tileBed.mul(tiles).add(boardBed.mul(boards)).add(underlay.mul(carpet)).add(hardcore.mul(slab));
	// A crack: its edges chipped (raw wood, frayed backing), and open in the middle (dark; through carpet, the screed).
	const crackFar = float(1)
		.sub(smoothstep(0.02, 0.07, pw))
		.mul(0.6)
		.add(0.4);
	// (Carpet only tears once it's been rucked up: before that it's scuffed.)
	const torn = float(1)
		.sub(carpet)
		.add(carpet.mul(step(0.0002, d.gap)).mul(0.6));
	const open = d.crack.mul(crackFar).mul(torn);
	const chipped = d.lip.mul(crackFar).mul(torn);
	// (Carpet's backing frays a little paler than its pile; split wood is raw and pale.)
	const fray = mix(base, c(UNDER.fibre), 0.35);
	const edgeColour = mix(base.mul(1.3).min(1), mix(c(UNDER.wood), fray, carpet), boards.add(carpet));
	let colour: V3 = mix(base, edgeColour, chipped.mul(float(0.38).sub(carpet.mul(0.2))));
	const opened = mix(colour.mul(0.18), under, carpet);
	colour = mix(colour, opened, open);
	// Gone: what's under it, darker toward its edges where the cells round it shade it.
	const bedEdge = smoothstep(0, 0.04, edge).mul(0.22).add(0.78);
	colour = mix(colour, under.mul(bedEdge), d.gone);
	// Its shade (a tipped tile's sunk side darker; carpet scuffed: darker and greyer).
	const grey = dot(colour, vec3(0.3, 0.55, 0.15));
	const scuffed = mix(colour, vec3(grey, grey, grey), carpet.mul(float(1).sub(d.shade)).mul(2).min(0.5));
	colour = scuffed.mul(mix(d.shade, d.shade.mul(0.5).add(0.5), slab));
	// Its joints opened round it.
	const jw = d.gap;
	const joint = float(1)
		.sub(smoothstep(jw, jw.add(pw), edge))
		.mul(step(0.0002, jw))
		.mul(float(1).sub(carpet));
	colour = mix(colour, base.mul(0.25), joint.mul(float(1).sub(d.gone)));
	const rough = mix(float(FLOOR_ROUGH), float(0.95), max(max(open, chipped), d.gone));
	const ao = mix(float(1), bedEdge, d.gone).mul(float(1).sub(open.mul(0.4)));
	const lean = boards.mul(1.3).add(tiles).add(carpet.mul(0.12)).add(slab.mul(0.5));
	return { colour, rough, ao, tilt: d.tilt.mul(lean) };
}

/**
 * The ground storey's floor as drawn by the street's shader: `laid` (see
 * `groundFloor`) with what has happened to the cell (`damage`, from the
 * street's own `stoneDamage` asked about the cell: see `onFloor`).
 */
export function floorDrawn(cell: FloorCellNodes, damage: DamageNodes, laid: V3, grain: F, at: V2, pw: F): FloorLook {
	return drawn(cell.weights, laid, damage, cell.edge, pw, at, grain);
}

/** A steady number in 0..1 for `n` (`hash` in src/anim/paving.ts). */
function hashed(n: F): F {
	let p = fract(n.mul(0.1031));
	p = p.mul(p.add(33.33));
	p = p.mul(p.add(p));
	return fract(p);
}

/**
 * The marks a fight has left on a floor slab's top, upstairs, drawn over its
 * floor (`base`). `on` (0 or 1): this point is the top of a slab, indoors;
 * `level` the storey; `here` the point (x, z); the floor's cells as the walls'
 * shader lays them (`tile`, `within`, `cell`, `shift`); `use` the building's
 * use's number (a uniform). Read from the street's damage sheet, where
 * `FloorDamage` writes them (`upperBytes`), and drawn only on the storey they
 * were made on. Worked out only on a slab's top (in a branch): the rest of a
 * building's walls pay for no more than the test.
 */
export function upperFloorMarks(o: {
	here: V2;
	level: F;
	tile: V2;
	within: V2;
	cell: V2;
	shift: F;
	use: F;
	base: V3;
	on: F;
	/** How much floor a pixel covers (metres). */
	pw: F;
}): V3 {
	const G = DAMAGE_GRID;
	const { pw } = o;
	return Fn(() => {
		const out = vec3(o.base).toVar();
		If(o.on.greaterThan(0.5), () => {
			const half = o.cell.mul(0.5);
			const centre = vec2(o.tile.x.add(0.5).mul(o.cell.x), o.tile.y.add(0.5).sub(o.shift).mul(o.cell.y));
			const texel = clamp(floor(centre.add(G.half).div(G.texel)), 0, G.size - 1);
			const d = textureLoad(damageTexture(), ivec2(texel)).mul(255).round();
			// Only a slab's marks (see `upperBytes`), and only this storey's.
			const b = d.z;
			const storey = b.sub(floor(b.div(8)).mul(8));
			const mine = float(1)
				.sub(step(0.5, d.x))
				.mul(float(1).sub(step(31.5, d.y)))
				.mul(step(127.5, d.w))
				.mul(float(1).sub(step(0.5, abs(storey.sub(o.level)))));
			If(mine.greaterThan(0.5), () => {
				const cracked = d.y.div(31);
				const packed = d.w.sub(128);
				const stage = floor(packed.div(16));
				const amount = packed.sub(stage.mul(16)).div(15);
				const angle = floor(b.div(8)).mul(Math.PI / 16);
				const local = o.within.sub(0.5).mul(o.cell);
				const id = stoneHashNode(o.tile.x, o.tile.y, o.use.add(FLOOR_SALT));
				const rocked = step(0.5, stage).sub(step(1.5, stage));
				const shattered = step(1.5, stage).sub(step(2.5, stage));
				const removed = step(2.5, stage);
				let crack: F = float(0);
				let lip: F = float(0);
				let region: F = float(0);
				for (let k = 0; k < 3; k++) {
					const salt = CRACK_LINES.salt[k] as readonly number[];
					const r0 = fract(id.mul(salt[0] as number));
					const r1 = fract(id.mul(salt[1] as number));
					const r2 = fract(id.mul(salt[2] as number));
					const a = angle.add(CRACK_LINES.turn[k] as number).add(r0.sub(0.5).mul(2 * CRACK_LINES.wander));
					const rel = local.sub(
						vec2(r1.sub(0.5), r2.sub(0.5))
							.mul(half)
							.mul(2 * CRACK_LINES.off),
					);
					const side = dot(rel, vec2(sin(a).negate(), cos(a)));
					const t = dot(rel, vec2(cos(a), sin(a)));
					const jag = sin(t.mul(43).add(r0.mul(40))).mul(0.0035);
					const on = step(k / 3 + 0.01, cracked);
					const width = float(0.0015)
						.add(clamp(cracked.sub(k / 3).mul(3), 0, 1).mul(0.003))
						.add(shattered.mul(amount.mul(0.006).add(0.003)));
					const off = abs(side.add(jag));
					const line = float(1)
						.sub(smoothstep(width, width.add(pw), off))
						.mul(clamp(width.mul(2.4).div(pw), 0, 1))
						.mul(on);
					crack = max(crack, line);
					const lipWidth = width.mul(1.5).add(0.003);
					const beside = float(1)
						.sub(smoothstep(width, width.add(lipWidth).add(pw), off))
						.mul(clamp(lipWidth.div(pw), 0, 1))
						.mul(on);
					lip = max(lip, beside);
					region = region.add(
						step(0, side)
							.mul(on)
							.mul(2 ** k),
					);
				}
				const own = hashed(region.mul(0.37).add(id.mul(41.3)));
				const pieceOut = step(own, clamp(amount.mul(0.7).sub(0.1), 0, 0.55)).mul(shattered);
				const gone = max(removed, pieceOut);
				const toward = vec2(cos(angle), sin(angle));
				const sunk = clamp(dot(local, toward).div(max(half.x, half.y)), -1, 1);
				const shade = mix(
					mix(float(1).sub(cracked.mul(0.05)), float(0.97).sub(sunk.mul(amount).mul(0.2)), rocked),
					float(0.74)
						.add(fract(own.mul(7.1)).mul(0.18))
						.sub(amount.mul(0.08)),
					shattered,
				);
				const gap = rocked.mul(amount.mul(0.005).add(0.0015)).add(shattered.mul(amount.mul(0.004).add(0.005)));
				const edge = min(
					min(o.within.x, float(1).sub(o.within.x)).mul(o.cell.x),
					min(o.within.y, float(1).sub(o.within.y)).mul(o.cell.y),
				);
				// (A smooth mottle, from waves: no texture can be sampled in here, where the slope of a coordinate isn't known.)
				const x = o.here.x;
				const z = o.here.y;
				// (Three sets of waves at angles and sizes that don't line up, so no pattern shows.)
				const grain = sin(
					x
						.mul(13.1)
						.add(z.mul(5.3))
						.add(sin(z.mul(7.7)).mul(1.9)),
				)
					.mul(
						sin(
							z
								.mul(11.7)
								.sub(x.mul(4.1))
								.add(sin(x.mul(9.3)).mul(1.7)),
						),
					)
					.mul(0.3)
					.add(sin(x.mul(37.3).add(z.mul(29.9))).mul(0.1))
					.add(0.5);
				const look = drawn(
					useWeights(o.use),
					o.base,
					{
						crack: crack.mul(float(1).sub(gone)),
						lip: lip.mul(float(1).sub(crack)).mul(float(1).sub(gone)),
						gone,
						shade: min(shade, float(1.05)),
						gap,
						tilt: vec2(0, 0),
					},
					edge,
					pw,
					o.here,
					grain,
				);
				out.assign(look.colour);
			});
		});
		return out;
	})();
}
