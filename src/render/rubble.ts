import {
	attribute,
	diffuseColor,
	Fn,
	float,
	If,
	int,
	mix,
	normalGeometry,
	normalView,
	normalWorldGeometry,
	positionGeometry,
	positionView,
	positionWorld,
	step,
	texture,
	uniformArray,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { painted } from "../paint/easel";
import { CELL, COLS, paintRubble, ROWS } from "../paint/rubble";
import { look } from "./look";
import { textureOf } from "./pictures";
import { furnitureLit, MOST_BUILDINGS } from "./roomLight";
import { changed } from "./uploads";

/**
 * What broken things are made of, as they're drawn: rubble, loose bricks,
 * the chips and grit that fly off, and furniture. Every one of them is drawn
 * in one material (one shader program), and each piece says what it is by an
 * instance attribute (`stuff`: which kind, and how big the piece is, so its
 * grain is the right size on it and goes with it as it tumbles). So a brick
 * building sheds brick with mortar on it, a concrete one grey concrete with
 * its stones showing, render comes off in flakes over the block behind it,
 * a glass front comes down as panes and shards that catch the light, a floor
 * as screed with its boards or tiles on top, and furniture is wood, cloth and
 * steel.
 *
 * The grains are an atlas of tiles (`CELLS`), baked once from the same
 * surfaces as everything else (`bakeSurface`), with what each needs laid
 * over them: courses of mortar, stones in the concrete, render flaked off.
 * The detail map's fourth channel is a second colour's share (mortar, the
 * stones, the block under render, grout), so a piece is two colours: its own
 * (the instance colour) and that.
 */
export type Stuff =
	| "concrete"
	| "brick"
	| "clay"
	| "render"
	| "glass"
	| "metal"
	| "paint"
	| "wood"
	| "cloth"
	| "tiles"
	| "screed";

interface StuffDef {
	/** Which tile of the atlas, and how many metres it covers. */
	cell: number;
	tile: number;
	relief: number;
	/** The roughness at the map's smoothest and roughest, how metallic, how far the colour varies, how dark its pits are. */
	rough: [number, number];
	metal: number;
	variation: number;
	cavity: number;
	/** Its second colour (where the map has it): mortar, stones, the block under render, grout; and how much of it shows. */
	coat: number;
	share: number;
}

/**
 * Every kind, in the order the shader numbers them. (Roughness of glass is
 * low enough to glint in the sun and the sky; it's the only thing among the
 * rubble that does.)
 */
export const STUFFS: Readonly<Record<Stuff, StuffDef>> = {
	concrete: {
		cell: 0,
		tile: 0.55,
		relief: 1.4,
		rough: [0.7, 0.98],
		metal: 0,
		variation: 0.45,
		cavity: 0.55,
		coat: 0xaba69b,
		share: 0.4,
	},
	brick: {
		cell: 1,
		tile: 0.45,
		relief: 1.3,
		rough: [0.74, 0.98],
		metal: 0,
		variation: 0.4,
		cavity: 0.5,
		coat: 0x9a958b,
		share: 0.9,
	},
	clay: {
		cell: 7,
		tile: 0.3,
		relief: 1.2,
		rough: [0.72, 0.97],
		metal: 0,
		variation: 0.4,
		cavity: 0.45,
		coat: 0x9a958b,
		share: 0.85,
	},
	render: {
		cell: 2,
		tile: 0.7,
		relief: 1.1,
		rough: [0.75, 0.98],
		metal: 0,
		variation: 0.3,
		cavity: 0.45,
		coat: 0x6f6d68,
		share: 1,
	},
	glass: {
		cell: 5,
		tile: 0.4,
		relief: 0.12,
		rough: [0.03, 0.14],
		metal: 0.55,
		variation: 0.08,
		cavity: 0.15,
		coat: 0,
		share: 0,
	},
	metal: {
		cell: 5,
		tile: 0.3,
		relief: 0.5,
		rough: [0.28, 0.6],
		metal: 0.85,
		variation: 0.25,
		cavity: 0.4,
		coat: 0,
		share: 0,
	},
	paint: {
		cell: 5,
		tile: 0.4,
		relief: 0.4,
		rough: [0.3, 0.55],
		metal: 0.05,
		variation: 0.2,
		cavity: 0.3,
		coat: 0,
		share: 0,
	},
	wood: {
		cell: 3,
		tile: 0.6,
		relief: 1,
		rough: [0.58, 0.9],
		metal: 0,
		variation: 0.5,
		cavity: 0.45,
		coat: 0,
		share: 0,
	},
	cloth: {
		cell: 4,
		tile: 0.14,
		relief: 0.8,
		rough: [0.85, 1],
		metal: 0,
		variation: 0.3,
		cavity: 0.3,
		coat: 0,
		share: 0,
	},
	tiles: {
		cell: 6,
		tile: 0.9,
		relief: 0.9,
		rough: [0.2, 0.55],
		metal: 0,
		variation: 0.15,
		cavity: 0.4,
		coat: 0x8d8981,
		share: 0.9,
	},
	screed: {
		cell: 0,
		tile: 0.9,
		relief: 0.8,
		rough: [0.66, 0.95],
		metal: 0,
		variation: 0.3,
		cavity: 0.4,
		coat: 0x96928a,
		share: 0.3,
	},
};

const KINDS = Object.keys(STUFFS) as Stuff[];

/** A kind's number, as the shader has it. */
export function stuffIndex(stuff: Stuff): number {
	return KINDS.indexOf(stuff);
}

/**
 * Which building a piece of furniture is out of goes in with its kind, as a fraction less than a half: the building's
 * number (and one) in so many. None: no room's light is ever on it.
 */
export const ROOM_STEPS = 2 * (MOST_BUILDINGS + 1);

interface Atlas {
	normal: THREE.Texture;
	detail: THREE.Texture;
}

let atlas: Atlas | null = null;

/** The atlas, made the first time it's asked for (before any fight) and kept. */
function rubbleAtlas(): Atlas {
	if (atlas) return atlas;
	const [normal, detail] = painted("rubble", paintRubble).map((p) => textureOf(p, { anisotropy: 4 }));
	atlas = { normal, detail } as Atlas;
	return atlas;
}

/** Each kind's numbers for the shader, three rows of four each (see `rubbleMaterial`). */
function stuffRows(): THREE.Vector4[] {
	const rows: THREE.Vector4[] = [];
	const c = new THREE.Color();
	for (const kind of KINDS) {
		const s = STUFFS[kind];
		c.setHex(s.coat);
		rows.push(
			new THREE.Vector4(s.cell, s.share, s.tile, s.relief),
			new THREE.Vector4(s.rough[0], s.rough[1], s.metal, s.variation),
			new THREE.Vector4(c.r, c.g, c.b, s.cavity),
		);
	}
	return rows;
}

type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;

/**
 * A normal bent by `bent` (in the tile's frame) where the tile is laid by
 * `coord`, its frame from how `coord` and the point run across the screen
 * (as `surfaces.ts` does for things drawn many to a mesh).
 */
function acrossScreen(coord: V2, bent: V3): V3 {
	const n = normalView;
	const q0 = positionView.dFdx();
	const q1 = positionView.dFdy();
	const st0 = coord.dFdx();
	const st1 = coord.dFdy();
	const q1perp = q1.cross(n);
	const q0perp = n.cross(q0);
	const t = q1perp.mul(st0.x).add(q0perp.mul(st1.x));
	const b = q1perp.mul(st0.y).add(q0perp.mul(st1.y));
	const det = t.dot(t).max(b.dot(b));
	const scale = det.equal(0).select(float(0), det.inverseSqrt());
	return t
		.mul(scale.mul(bent.x))
		.add(b.mul(scale.mul(bent.y)))
		.add(n.mul(bent.z))
		.normalize();
}

/**
 * A standard material whose colour is laid on as the diffuse colour is
 * worked out, not as its `colorNode`: a shadow is drawn with whatever a
 * material's `colorNode` is (for its alpha), so with one the rubble's shadow
 * would be a shader program of its own. Without, it is the one every plain
 * instanced mesh's shadow is.
 */
class Tinted extends THREE.MeshStandardNodeMaterial {
	tint: THREE.Node<"vec3"> | null = null;

	override setupDiffuseColor(builder: THREE.NodeBuilder): void {
		super.setupDiffuseColor(builder);
		if (this.tint) diffuseColor.assign(vec4(diffuseColor.rgb.mul(this.tint), diffuseColor.a));
	}
}

/**
 * What rubble, loose bricks, debris and furniture are drawn in. Every mesh
 * drawn in it is dressed (`Dress`), which says what each instance is.
 * In the comic look, flat-shaded plain colour, as ever.
 */
export function rubbleMaterial(): THREE.Material {
	if (look().shading !== "pbr")
		return new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, flatShading: true });
	const { normal, detail } = rubbleAtlas();
	const m = new Tinted({ roughness: 0.95, metalness: 0, flatShading: true });
	m.name = "rubble";
	const rows = uniformArray<"vec4">(stuffRows(), "vec4");
	const stuff = attribute("stuff", "vec4");
	const k = int(stuff.x.add(0.5)).mul(3);
	const a = rows.element(k);
	const b = rows.element(k.add(1));
	const c = rows.element(k.add(2));
	// Laid on the piece as made (so it goes with it as it tumbles), at its size: by the face's main axis.
	const p = positionGeometry.mul(stuff.yzw);
	const nAbs = normalGeometry.abs();
	const sign = (v: THREE.Node<"float">) => step(0, v).mul(2).sub(1);
	const onX = step(nAbs.y, nAbs.x).mul(step(nAbs.z, nAbs.x));
	const onY = float(1).sub(onX).mul(step(nAbs.x, nAbs.y)).mul(step(nAbs.z, nAbs.y));
	const onZ = float(1).sub(onX).sub(onY);
	const u = onX
		.mul(sign(normalGeometry.x).negate().mul(p.z))
		.add(onY.mul(p.x))
		.add(onZ.mul(sign(normalGeometry.z).mul(p.x)));
	const v = onX
		.mul(p.y)
		.add(onY.mul(sign(normalGeometry.y).negate().mul(p.z)))
		.add(onZ.mul(p.y));
	// (Offset by the piece, so no two show the same patch of the tile.)
	const coord = vec2(u, v).div(a.z).add(stuff.yz.mul(7.31));
	// Its own tile of the atlas, sampled with the gradients of the unbroken coordinate (no seam where it wraps).
	const across = vec2(1 / COLS, 1 / ROWS);
	const at = coord
		.fract()
		.mul(1 - 1 / CELL)
		.add(0.5 / CELL)
		.add(vec2(a.x.mod(COLS), a.x.div(COLS).floor()))
		.mul(across);
	const dx = coord.dFdx().mul(across);
	const dy = coord.dFdy().mul(across);
	const tn = texture(normal, at).grad(dx, dy).xyz.mul(2).sub(1);
	const d = texture(detail, at).grad(dx, dy);
	const shade = float(1)
		.add(d.z.sub(0.5).mul(b.w).mul(2))
		.mul(mix(float(1).sub(c.w), float(1), d.x));
	// Two colours: the piece's own and the second (mortar, stones, block, grout), where the map has it.
	m.tint = mix(attribute("tint", "vec3"), c.xyz, d.w.mul(a.y)).mul(shade);
	m.roughnessNode = mix(b.x, b.y, d.y);
	m.metalnessNode = b.z;
	m.normalNode = acrossScreen(coord, vec3(tn.xy.mul(a.w), tn.z));
	// Furniture is lit by the room it's in (see `roomLight.ts`), and nothing else is: rubble in the street never glows.
	const room = stuff.x.sub(stuff.x.add(0.5).floor()).mul(ROOM_STEPS);
	const lit = Fn(() => {
		const out = vec3(0, 0, 0).toVar();
		const [there, looks, number] = [positionWorld.toVar(), normalWorldGeometry.toVar(), room.toVar()];
		If(number.greaterThan(0.5), () => {
			out.assign(furnitureLit(there, looks, number.sub(1)));
		});
		return out;
	})();
	m.emissiveNode = m.tint.mul(lit);
	return m;
}

/**
 * What each instance of a mesh drawn in the rubble's material is made of,
 * how big it is, and its colour. (In the gritty look the colour is an
 * attribute of the material's own, not three.js's instance colour: a mesh
 * with instance colours casts its shadow with a shader program of its own.)
 */
export class Dress {
	private readonly stuff: THREE.InstancedBufferAttribute;
	private readonly tint: THREE.InstancedBufferAttribute | null = null;

	/** @param sparing nothing of it goes to the graphics card but what `send` says has changed (otherwise all of it, always) */
	constructor(
		private readonly mesh: THREE.InstancedMesh,
		private readonly sparing = false,
	) {
		const n = mesh.instanceMatrix.count;
		this.stuff = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
		if (!sparing) this.stuff.setUsage(THREE.DynamicDrawUsage);
		mesh.geometry.setAttribute("stuff", this.stuff);
		if (look().shading === "pbr") {
			this.tint = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
			if (!sparing) this.tint.setUsage(THREE.DynamicDrawUsage);
			mesh.geometry.setAttribute("tint", this.tint);
		} else {
			for (let i = 0; i < n; i++) mesh.setColorAt(i, WHITE);
		}
	}

	/**
	 * Say what instance `i` is made of, and how big it is (metres, along its own axes); and if it's part of a building's
	 * furniture, which building's.
	 */
	set(i: number, stuff: Stuff, sx: number, sy: number, sz: number, building: number | null = null): void {
		const a = this.stuff.array as Float32Array;
		const o = i * 4;
		a[o] = stuffIndex(stuff) + (building === null ? 0 : (building + 1) / ROOM_STEPS);
		a[o + 1] = sx;
		a[o + 2] = sy;
		a[o + 3] = sz;
		if (!this.sparing) this.stuff.needsUpdate = true;
	}

	/** Instance `i`'s colour. */
	paint(i: number, color: THREE.Color): void {
		if (!this.tint) {
			this.mesh.setColorAt(i, color);
			if (this.mesh.instanceColor && !this.sparing) this.mesh.instanceColor.needsUpdate = true;
			return;
		}
		const a = this.tint.array as Float32Array;
		a[i * 3] = color.r;
		a[i * 3 + 1] = color.g;
		a[i * 3 + 2] = color.b;
		if (!this.sparing) this.tint.needsUpdate = true;
	}

	/** So many instances, from this one on, have been painted or set since it was last drawn. */
	send(from: number, count: number): void {
		for (const a of [this.stuff, this.tint ?? this.mesh.instanceColor]) if (a) changed(a, from, count);
	}
}

const WHITE = new THREE.Color(1, 1, 1);
