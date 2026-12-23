import {
	cameraViewMatrix,
	float,
	materialColor,
	mix,
	normalGeometry,
	normalLocal,
	normalView,
	normalWorld,
	positionGeometry,
	positionLocal,
	positionView,
	positionWorld,
	step,
	texture,
	transformNormalToView,
	uniform,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { painted } from "../paint/easel";
import { paintSurface, type SurfaceKind } from "../paint/surfaces";
import { textureOf } from "./pictures";

export type { SurfaceKind };

/**
 * What things are made of, for physically based materials: tiling maps of
 * relief and wear for each kind of surface, made in code (seeded noise and
 * patterns, never a picture), and the shader nodes that lay them onto a
 * material. (What paints them is src/paint/surfaces.ts.)
 *
 * A surface is two maps, each a tile that repeats without a seam:
 * - a normal map (the relief, from a height field), and
 * - a detail map: R cavity (1 open, 0 in a crack or pit), G roughness
 *   (0..1 within the material's own range), B colour variation (0.5 is
 *   the material's colour), A height.
 *
 * Each is painted before the city's built (see src/paint/easel.ts), or else
 * the first time it's asked for, and kept, so nothing is made mid-fight.
 */

export interface Surface {
	normal: THREE.DataTexture;
	detail: THREE.DataTexture;
}

const baked = new Map<SurfaceKind, Surface>();

/** A kind of surface's maps, made the first time they're asked for. */
export function surface(kind: SurfaceKind): Surface {
	const made = baked.get(kind);
	if (made) return made;
	const [normal, detail] = painted(`surface ${kind}`, () => paintSurface(kind)).map((p) =>
		textureOf(p, { repeats: true, anisotropy: 8 }),
	);
	const s = { normal, detail } as Surface;
	baked.set(kind, s);
	return s;
}

/** How a surface's maps are laid onto a material. */
export interface SurfaceOptions {
	/**
	 * How the tile is laid: `world` by where each point is in the world (so
	 * it runs on unbroken across neighbouring objects: walls, the ground),
	 * `local` by where it is on the object (so it moves and turns with it:
	 * cars), `object` the same for things drawn many to a mesh (street props:
	 * by where the point is on the shape as made, which three.js has already
	 * moved to each one's place by the time the material sees `local`), or
	 * `uv` by the mesh's own texture coordinates (rounded bodies: heroes,
	 * capes).
	 */
	mapping: "world" | "local" | "object" | "uv";
	/** Metres a tile covers (for `uv`: tiles across the mesh's 0..1). */
	tile: number;
	/** How strong the relief is (1: as baked). A number, or a node where it changes as the fight goes. */
	relief?: number | THREE.Node<"float">;
	/** The material's roughness at the map's smoothest and roughest. */
	roughness: [number, number];
	/** How far the colour varies over the tile (0: not at all), and how dark cracks and pits are (0: not at all). */
	variation?: number;
	cavity?: number;
	/** Break up the tiling with a second, much larger sample of the colour variation (worth it on big flat things). */
	macro?: boolean;
}

/** The nodes that lay a surface onto a material: a colour multiplier, a roughness and a (view-space) normal. */
type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;
type V4 = THREE.Node<"vec4">;

export interface SurfaceNodes {
	color: F;
	roughness: F;
	normal: V3;
	/** The detail map's sample (cavity, roughness, variation, height), for anything else to use. */
	detail: V4;
}

/**
 * Where a point is on its tile, by the face's main axis (world or object
 * space), with the tangent frame that goes with it: right-handed, so the
 * relief is lit from the side the light is on.
 */
function projected(space: "world" | "local" | "object", tile: THREE.Node<"float">) {
	const p = space === "world" ? positionWorld : space === "object" ? positionGeometry : positionLocal;
	const n = space === "world" ? normalWorld : space === "object" ? normalGeometry : normalLocal;
	const a = n.abs();
	const sign = (v: typeof a.x) => step(0, v).mul(2).sub(1);
	const onX = step(a.y, a.x).mul(step(a.z, a.x));
	const onY = float(1).sub(onX).mul(step(a.x, a.y)).mul(step(a.z, a.y));
	const onZ = float(1).sub(onX).sub(onY);
	const sx = sign(n.x);
	const sy = sign(n.y);
	const sz = sign(n.z);
	const u = onX
		.mul(sx.negate().mul(p.z))
		.add(onY.mul(p.x))
		.add(onZ.mul(sz.mul(p.x)));
	const v = onX
		.mul(p.y)
		.add(onY.mul(sy.negate().mul(p.z)))
		.add(onZ.mul(p.y));
	const t = vec3(onY.add(onZ.mul(sz)), float(0), onX.mul(sx.negate()));
	const b = vec3(float(0), onX.add(onZ), onY.mul(sy.negate()));
	return { uv: vec2(u, v).div(tile), t, b, n };
}

/** The nodes for laying `kind` onto a material (see `applySurface`). */
export function surfaceNodes(kind: SurfaceKind, o: SurfaceOptions): SurfaceNodes {
	const s = surface(kind);
	const relief = typeof o.relief === "object" ? o.relief : uniform(o.relief ?? 1);
	const varies = uniform(o.variation ?? 0.35);
	const cavities = uniform(o.cavity ?? 0.5);
	// (Sizes and ranges are uniforms, not numbers in the code: materials that differ only in them, or only in
	// which kind of surface, are then one shader program, which matters for how long the game takes to start.)
	const tile = uniform(o.tile);
	const rough0 = uniform(o.roughness[0]);
	const rough1 = uniform(o.roughness[1]);
	let coord: V2;
	let tangentNormal: V3;
	let viewNormal: V3;
	const sampled = (c: V2): V3 => texture(s.normal, c).xyz.mul(2).sub(1);
	if (o.mapping === "uv") {
		coord = uv().mul(tile);
		tangentNormal = sampled(coord);
		// (The mesh's own frame, from its texture coordinates: three.js's normal map node does that.)
		viewNormal = vec3(normalMapFromUV(s.normal, coord, relief));
	} else if (o.mapping === "object") {
		const pr = projected("object", tile);
		coord = pr.uv;
		tangentNormal = sampled(coord);
		viewNormal = acrossScreen(coord, vec3(tangentNormal.xy.mul(relief), tangentNormal.z));
	} else {
		const pr = projected(o.mapping, tile);
		coord = pr.uv;
		tangentNormal = sampled(coord);
		const tn = vec3(tangentNormal.xy.mul(relief), tangentNormal.z);
		const bent = pr.t.mul(tn.x).add(pr.b.mul(tn.y)).add(pr.n.mul(tn.z)).normalize();
		viewNormal =
			o.mapping === "world"
				? cameraViewMatrix.mul(vec4(bent, 0)).xyz.normalize()
				: transformNormalToView(bent).normalize();
	}
	const detail: V4 = texture(s.detail, coord);
	let shade: F = detail.z.sub(0.5);
	if (o.macro) shade = shade.mul(0.6).add(texture(s.detail, coord.mul(0.137)).z.sub(0.5).mul(0.9));
	const color = float(1)
		.add(shade.mul(varies).mul(2))
		.mul(mix(float(1).sub(cavities), float(1), detail.x));
	const roughness = mix(rough0, rough1, detail.y);
	return { color, roughness, normal: viewNormal, detail };
}

/**
 * A normal bent by `bent` (in the tile's own frame) where the tile is laid by
 * `coord`, its frame worked out from how `coord` and the point run across the
 * screen (Schüler's "normal mapping without precomputed tangents", as three.js
 * does for a mesh's UVs). So it's right wherever the thing has been moved to,
 * which is why `object` mapping needs it: the shape's own frame isn't in reach
 * of the material once it's one of many in a mesh.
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

/** Three.js's own tangent-space normal mapping (frame from the mesh's UVs), for `uv` mapping. */
function normalMapFromUV(map: THREE.Texture, coord: V2, relief: THREE.Node<"float">) {
	return new THREE.NormalMapNode(texture(map, coord), vec2(relief, relief));
}

/**
 * Lay a surface onto a physically based node material: its colour (the
 * material's own colour or map, times the surface's variation), its
 * roughness and its relief. Anything the material already does with its
 * colour can be passed as `base` (a colour node) to be kept.
 */
export function applySurface(
	material: THREE.MeshStandardNodeMaterial,
	kind: SurfaceKind,
	o: SurfaceOptions,
	base?: V3,
): SurfaceNodes {
	const nodes = surfaceNodes(kind, o);
	material.colorNode = vec4((base ?? materialColor.rgb).mul(nodes.color), 1);
	material.roughnessNode = nodes.roughness;
	material.normalNode = nodes.normal;
	return nodes;
}
