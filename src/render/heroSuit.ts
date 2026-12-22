import {
	attribute,
	float,
	materialEmissive,
	mix,
	normalViewGeometry,
	positionView,
	positionViewDirection,
	smoothstep,
	texture,
	uniform,
	uv,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { Emblem } from "../content/fighters";
import { bakeGrime, GRIME_TILE, intoOpening } from "./heroShapes";
import { look } from "./look";
import { type SurfaceKind, surface } from "./surfaces";

/**
 * What a hero's suit is made of, in the gritty look: not one cloth all over
 * but a suit as it's made, in panels. A woven or technical fabric, ribbed
 * stretch panels down the sides, moulded armour where it fits the hero,
 * rubberised grips on the palms and boots, seams with stitching along every
 * panel's edge, piping, wear where a suit rubs (knees, elbows, knuckles,
 * shoulders, toes), and what the fight leaves on it (dust, scuffs, sweat,
 * blood, and rips), growing with a uniform.
 *
 * Where the panels and the wear are is painted onto each part's points as
 * it's made (`paintSuit`: an attribute, `suit`), as distances in metres, so
 * a seam lands exactly between two points; what each hero's suit does with
 * them is all uniforms (`SuitSpec`). So every part of every hero, in every
 * colour, is drawn by one shader program (one more for a cape's lining,
 * which faces the other way). Nothing about a shape changes: only how it's
 * coloured, how rough it is, and its relief.
 */

/** The attribute every part drawn in a suit material carries. */
export const SUIT_ATTRIBUTE = "suit";
/** "Nowhere near": a distance no seam is at. */
const FAR = 1;
/** Added to a part's `w` where its plates are in rows (every `w` is otherwise from −FAR to well under it). */
const SEGMENTED = 2 * FAR;

/**
 * Where a part's panels and wear are (each point: x the distance round it
 * to the nearest side line, y the distance round it to its front line, z how
 * much it's rubbed (0..1), w how far inside its second panel (an armour
 * plate, a grip, a hem: less than 0 is outside it), plus `SEGMENTED` where
 * that panel is made in rows (the plates over the stomach and thighs)).
 */
export type SuitPart =
	| "chest"
	| "abs"
	| "hips"
	| "belt"
	| "neck"
	| "head"
	| "hood"
	| "shoulder"
	| "shoulderPad"
	| "upperArm"
	| "forearm"
	| "elbowPad"
	| "fist"
	| "thigh"
	| "shin"
	| "kneePad"
	| "foot";

const smooth = (a: number, b: number, v: number) => {
	const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

/** The angle between two angles (radians, 0..π). */
const apart = (a: number, b: number) => {
	const d = Math.abs(a - b) % (Math.PI * 2);
	return d > Math.PI ? Math.PI * 2 - d : d;
};

/**
 * Paint where a part's panels and wear are onto its points (see `SuitPart`).
 * `side` is which side of the body a limb is on (+1 left, −1 right), `b` the
 * build. The shapes are as `heroShapes.ts` makes them: a torso part's front
 * is +z; a limb's x is the body's, its y along it, so its front is −z.
 */
export function paintSuit(geo: THREE.BufferGeometry, part: SuitPart, b: number, side = 1): THREE.BufferGeometry {
	const pos = geo.getAttribute("position") as THREE.BufferAttribute;
	const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
	const uvs = geo.getAttribute("uv") as THREE.BufferAttribute | undefined;
	const out = new Float32Array(pos.count * 4);
	const torso = part === "chest" || part === "abs" || part === "hips" || part === "neck" || part === "belt";
	const frontAngle = torso || part === "foot" ? Math.PI / 2 : -Math.PI / 2;
	const outerAngle = side > 0 ? 0 : Math.PI;
	// (A ball's texture coordinates run 0..1: in metres, as every other part's are.)
	if (part === "shoulder" && uvs) {
		const r = 0.066 * b;
		for (let i = 0; i < uvs.count; i++) uvs.setXY(i, uvs.getX(i) * Math.PI * 2 * r, uvs.getY(i) * Math.PI * r);
	}
	for (let i = 0; i < pos.count; i++) {
		const x = pos.getX(i);
		const y = pos.getY(i);
		const z = pos.getZ(i);
		const r = Math.hypot(x, z);
		const theta = Math.atan2(z, x);
		const sideDist = r * Math.min(Math.abs(theta), Math.PI - Math.abs(theta));
		const frontDist = r * apart(theta, frontAngle);
		const outerDist = r * apart(theta, outerAngle);
		let s = sideDist;
		let f = frontDist;
		let wear = 0;
		let w = -FAR;
		switch (part) {
			case "chest":
				// The breastplate: over the pectorals, either side of the breastbone.
				w = Math.min(0.15 * b - frontDist, y + 0.06, 0.15 - y);
				wear = 0.15 * smooth(0.1, 0.17, y);
				break;
			case "abs":
				w = Math.min(0.1 * b - frontDist, y + 0.085, 0.09 - y) + SEGMENTED;
				break;
			case "hips":
				// The seat and the inside of the hips rub.
				wear = 0.5 * smooth(0, -0.08, z) * smooth(0.02, -0.06, y);
				break;
			case "belt":
				wear = 0.45;
				s = FAR;
				f = FAR;
				break;
			case "neck":
				s = FAR;
				break;
			case "head":
			case "hood": {
				// A seam over the top from the brow to the nape; a hood's opening hemmed.
				s = Math.abs(x) + 0.004;
				f = FAR;
				if (part === "hood" && uvs) {
					const phi = (1 - uvs.getY(i) / 0.36) * Math.PI;
					const t = (uvs.getX(i) / 0.72) * Math.PI * 2;
					const into = intoOpening(Math.sin(phi) * Math.cos(t), Math.cos(phi), Math.sin(phi) * Math.sin(t));
					w = 0.016 - Math.abs((into * Math.PI) / 180) * 0.12;
				}
				wear = 0.15 * smooth(0.06, 0.12, y);
				break;
			}
			case "shoulder":
				s = FAR;
				wear = 0.3 * smooth(0.02, 0.06, y);
				break;
			case "shoulderPad":
			case "elbowPad":
			case "kneePad": {
				// Rubbed most at the point of the pad.
				const dir =
					part === "shoulderPad"
						? new THREE.Vector3(side * 0.55, 0.85, 0).normalize()
						: new THREE.Vector3(0, 0, part === "elbowPad" ? 1 : -1);
				const facing = nor.getX(i) * dir.x + nor.getY(i) * dir.y + nor.getZ(i) * dir.z;
				wear = smooth(0.55, 0.95, facing);
				s = FAR;
				f = FAR;
				break;
			}
			case "upperArm":
				// A plate over the outside of the arm, under the shoulder.
				w = Math.min(0.045 * b - outerDist, y + 0.1, 0.04 - y);
				break;
			case "forearm":
				// The gauntlet: a guard down the outside of it, and the point of the elbow rubbed.
				w = Math.min(0.03 * b - outerDist, y + 0.03, 0.12 - y);
				wear = 0.6 * smooth(-0.07, -0.12, y) * smooth(0, 0.03, z);
				s = FAR;
				break;
			case "fist":
				// A grip on the palm and the curled fingers; the knuckles scuffed.
				w = z - 0.008 * b;
				wear = smooth(0.012, 0.04, y) * (0.45 + 0.55 * smooth(0.005, -0.02, z));
				s = FAR;
				f = FAR;
				break;
			case "thigh":
				w = Math.min(0.05 * b - frontDist, y + 0.11, 0.1 - y) + SEGMENTED;
				wear = 0.35 * smooth(0.08, 0.18, y) * smooth(0, -0.03, z);
				break;
			case "shin": {
				// The knee (its top, in front) rubbed through; no plate on a boot.
				wear = smooth(-0.1, -0.18, y) * smooth(0, -0.04, z) + 0.25 * smooth(0.1, 0.2, y) * smooth(0, -0.03, z);
				break;
			}
			case "foot":
				// A rubber toe cap, heel and rand; the toe scuffed.
				w = Math.max(z - 0.1, -0.035 - z, -0.052 - y);
				wear = smooth(0.1, 0.15, z) + 0.6 * smooth(-0.03, -0.055, z);
				s = FAR;
				f = FAR;
				break;
		}
		out[i * 4] = s;
		out[i * 4 + 1] = f;
		out[i * 4 + 2] = Math.min(1, wear);
		out[i * 4 + 3] = w;
	}
	geo.setAttribute(SUIT_ATTRIBUTE, new THREE.Float32BufferAttribute(out, 4));
	return geo;
}

/**
 * The same for a cape (or scarf): its texture coordinates are metres across
 * and up from the hem. A hem round its free edges (sides and bottom), worn
 * along the bottom.
 */
export function paintCape(geo: THREE.BufferGeometry, width: number): THREE.BufferGeometry {
	const uvs = geo.getAttribute("uv") as THREE.BufferAttribute;
	const out = new Float32Array(uvs.count * 4);
	for (let i = 0; i < uvs.count; i++) {
		const u = uvs.getX(i);
		const v = uvs.getY(i);
		out[i * 4] = Math.min(u, width - u, v);
		out[i * 4 + 1] = FAR;
		out[i * 4 + 2] = 0.6 * smooth(0.12, 0, v);
		out[i * 4 + 3] = -FAR;
	}
	geo.setAttribute(SUIT_ATTRIBUTE, new THREE.Float32BufferAttribute(out, 4));
	return geo;
}

/** One cloth (or leather, or plate) of a suit: what it is, its scale and how it takes the light. */
export interface SuitLayer {
	kind: SurfaceKind;
	/** Tiles per metre. */
	tile: number;
	roughness: [number, number];
	/** How strong its relief is (1: as baked). */
	relief: number;
	/** How far its colour varies over the tile, and how dark its pits and cracks are. */
	variation: number;
	cavity: number;
}

/** A suit material: a base, a panel down the sides, a second panel (`alt`), and how they're joined and worn. */
export interface SuitSpec {
	color: number;
	base: SuitLayer;
	metalness: number;
	/** Light round the edge (0: none). */
	rim: number;
	/** How much the fabric brightens where it turns away (a cloth's sheen). */
	sheen: number;
	/** Side panels: their half-width (metres, 0 for none), colour and cloth. */
	panel: { width: number; color: number; layer: SuitLayer };
	/** Piping along the side panels' seams: its width (metres, 0 for none) and colour. */
	pipe: { width: number; color: number };
	/** The second panel (where a part has one): plates, grips, a hem. */
	alt: {
		on: boolean;
		color: number;
		layer: SuitLayer;
		metalness: number;
		/** How high it stands off the suit (metres: its bevel shows it). */
		raised: number;
		/** Plates in rows this far apart (metres, 0: one piece), and a gap down the middle (metres, 0: none). */
		rows: number;
		gap: number;
	};
	/** The thread the seams are sewn with, and how much it shows (0: not sewn). */
	stitch: { color: number; strength: number };
	/** Where it's rubbed: how rough and how metallic it gets there (bare metal under paint, polished leather). */
	worn: { roughness: number; metalness: number; amount: number };
	/** What the fight leaves on it: how much it shows dirt, and whether it rips (fabric) or sweats through. */
	dirt: number;
	rips: number;
	sweat: number;
}

let grimeMap: THREE.DataTexture | null = null;

/** The grime tile (baked once, the first time a suit asks for it). */
export function grimeTexture(): THREE.DataTexture {
	if (grimeMap) return grimeMap;
	const t = new THREE.DataTexture(bakeGrime(), GRIME_TILE, GRIME_TILE, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.colorSpace = THREE.NoColorSpace;
	t.needsUpdate = true;
	grimeMap = t;
	return t;
}

/** Metres one grime tile covers. */
export const GRIME_SPAN = 0.55;

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;

const packed = new Map<SurfaceKind, THREE.DataTexture>();

/**
 * A kind of surface's maps packed into one (for a suit, which lays three of
 * them on every point): R and G its relief's slope, B its roughness, A its
 * shade (colour variation, darker in its pits). One sample a layer, not two.
 */
function suitTexture(kind: SurfaceKind): THREE.DataTexture {
	const made = packed.get(kind);
	if (made) return made;
	const s = surface(kind);
	const normal = s.normal.image.data as Uint8Array;
	const detail = s.detail.image.data as Uint8Array;
	const size = s.normal.image.width;
	const out = new Uint8Array(size * size * 4);
	for (let i = 0; i < size * size; i++) {
		const cavity = (detail[i * 4] as number) / 255;
		const variation = (detail[i * 4 + 2] as number) / 255;
		const tone = variation - 0.5 - 0.6 * (1 - cavity);
		out[i * 4] = normal[i * 4] as number;
		out[i * 4 + 1] = normal[i * 4 + 1] as number;
		out[i * 4 + 2] = detail[i * 4 + 1] as number;
		out[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, 0.5 + 0.5 * tone)) * 255);
	}
	const t = new THREE.DataTexture(out, size, size, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = 4;
	t.colorSpace = THREE.NoColorSpace;
	t.needsUpdate = true;
	packed.set(kind, t);
	return t;
}

/** A layer's samples: its relief (tangent space), colour multiplier and roughness. */
function sampled(l: SuitLayer) {
	const t = texture(suitTexture(l.kind), uv().mul(uniform(l.tile)));
	const slope = t.xy.mul(2).sub(1);
	const shade = float(1).add(t.w.sub(0.5).mul(uniform(l.variation + l.cavity * 0.5).mul(2)));
	return {
		normal: vec3(slope.mul(uniform(l.relief)), slope.dot(slope).oneMinus().max(0.01).sqrt()) as V3,
		shade: shade as F,
		roughness: mix(uniform(l.roughness[0]), uniform(l.roughness[1]), t.z) as F,
	};
}

/** A line `half` wide either side of where `dist` is 0, as much of a pixel as it covers (so it never shimmers). */
function line(dist: F, half: F, px: F): F {
	const cover = float(1).sub(smoothstep(half.sub(px.mul(0.5)), half.add(px.mul(0.5)), dist));
	return cover.mul(half.mul(2).div(px).min(1));
}

/** The colour of a hex number, as a uniform. */
const rgb = (hex: number) => uniform(new THREE.Color(hex));

/**
 * The suit's material (gritty look). `wear` is how far on the fight is
 * (a uniform, 0..1), `rim` the light round a body's edge (one node, shared).
 * Every suit material is built the same way, whatever it's made of and
 * whatever the hero: what differs is in uniforms, so they're one program.
 */
export function suitMaterial(
	spec: SuitSpec,
	wear: THREE.Node<"float">,
	rim: V3,
	side: THREE.Side = THREE.FrontSide,
): THREE.MeshStandardNodeMaterial {
	const m = new THREE.MeshStandardNodeMaterial({ color: spec.color, side });
	const field = attribute(SUIT_ATTRIBUTE, "vec4");
	const coord = uv();
	// (Metres across a pixel, about: every line is drawn no thinner, and fades as it gets thinner than that.)
	const px = coord.fwidth().length().mul(0.75).max(0.0002) as F;

	const base = sampled(spec.base);
	const panelLayer = sampled(spec.panel.layer);
	const altLayer = sampled(spec.alt.layer);

	// The side panels: a band either side of each side line, its edges the seams.
	const panelWidth = uniform(spec.panel.width);
	const hasPanel = panelWidth.greaterThan(0.0005).select(float(1), float(0));
	const toPanelSeam = field.x.sub(panelWidth).abs() as F;
	const inPanel = float(1)
		.sub(smoothstep(panelWidth.sub(px.mul(0.5)), panelWidth.add(px.mul(0.5)), field.x))
		.mul(hasPanel);

	// The second panel: plates (in rows, a gap down the middle), a grip, a hem.
	const altOn = uniform(spec.alt.on ? 1 : 0);
	const rows = uniform(spec.alt.rows);
	const gap = uniform(spec.alt.gap);
	const segmented = field.w.greaterThan(FAR * 1.5);
	const plate = segmented.select(field.w.sub(SEGMENTED), field.w);
	const rowDist = rows
		.greaterThan(0.001)
		.and(segmented)
		.select(coord.y.div(rows.max(0.001)).fract().sub(0.5).abs().mul(rows).sub(0.0025), float(FAR));
	const midDist = gap.greaterThan(0.0005).select(field.y.sub(gap), float(FAR));
	const inside = plate.min(rowDist).min(midDist) as F;
	const inAlt = smoothstep(px.mul(-0.5), px.mul(0.5), inside).mul(altOn) as F;
	const toAltSeam = inside.abs() as F;

	// Colour, roughness and relief, panel over base, the second panel over both.
	const baseColor = rgb(spec.color).mul(base.shade);
	const panelColor = rgb(spec.panel.color).mul(panelLayer.shade);
	const altColor = rgb(spec.alt.color).mul(altLayer.shade);
	let col: V3 = mix(mix(baseColor, panelColor, inPanel), altColor, inAlt);
	let rough: F = mix(mix(base.roughness, panelLayer.roughness, inPanel), altLayer.roughness, inAlt);
	let metal: F = mix(uniform(spec.metalness), uniform(spec.alt.metalness), inAlt);
	const tangent = mix(mix(base.normal, panelLayer.normal, inPanel), altLayer.normal, inAlt).normalize();

	// Piping along the panel seams; a groove at every seam; stitching either side of it.
	const pipeHalf = uniform(spec.pipe.width / 2);
	const pipe = line(toPanelSeam, pipeHalf, px)
		.mul(hasPanel)
		.mul(pipeHalf.greaterThan(0.0002).select(float(1), float(0)));
	col = mix(col, rgb(spec.pipe.color).mul(base.shade.mul(0.5).add(0.5)), pipe);
	const grooveHalf = float(0.0009);
	const groove = line(toPanelSeam, grooveHalf, px)
		.mul(hasPanel)
		.max(line(toAltSeam, grooveHalf, px).mul(altOn));
	col = col.mul(float(1).sub(groove.mul(0.55)));
	const dash = coord.x.add(coord.y).mul(210).fract().sub(0.5).abs().lessThan(0.3).select(float(1), float(0));
	const threadHalf = float(0.00055);
	const sewn = line(toPanelSeam.sub(0.0035).abs(), threadHalf, px)
		.mul(hasPanel)
		.max(line(toAltSeam.sub(0.003).abs(), threadHalf, px).mul(altOn))
		.mul(dash)
		.mul(uniform(spec.stitch.strength));
	col = mix(col, rgb(spec.stitch.color), sewn);
	rough = mix(rough, float(0.8), sewn);

	// Raised (a plate's bevel, a piping's cord) and sunk (the grooves): as relief, worked out on the screen.
	const fade = float(0.004).div(px).min(1);
	const raised = uniform(spec.alt.raised);
	const height = smoothstep(0, 0.004, inside)
		.mul(raised)
		.mul(altOn)
		.add(pipe.mul(0.0008))
		.sub(groove.mul(0.0007))
		.mul(fade) as F;

	// Rubbed: paler, and rougher or shinier as the stuff is (a plate's paint goes to bare metal). More as the fight goes.
	const dirt = texture(grimeTexture(), coord.div(GRIME_SPAN));
	const rubbed = field.z
		.mul(uniform(spec.worn.amount))
		.mul(wear.mul(0.6).add(0.4))
		.mul(smoothstep(0.25, 0.75, dirt.x.mul(0.5).add(dirt.y.mul(0.9)).add(field.z.mul(0.3)))) as F;
	const lum = col.dot(vec3(0.3, 0.55, 0.15));
	col = mix(col, mix(col, vec3(lum).mul(1.5).add(0.06), 0.65), rubbed.mul(0.9));
	rough = mix(rough, uniform(spec.worn.roughness), rubbed);
	metal = mix(metal, uniform(spec.worn.metalness), rubbed);

	// Ripped, late in a fight: the fabric torn through to the dark layer under it, in the rubbed places first.
	const ripsAt = float(1.02).sub(wear.mul(uniform(spec.rips)).mul(field.z.mul(0.22).add(0.06)));
	const rip = smoothstep(ripsAt, ripsAt.add(0.012), dirt.y).mul(smoothstep(0.5, 0.62, dirt.x)) as F;
	col = mix(col, col.mul(0.12).add(0.006), rip.mul(0.9));
	rough = mix(rough, float(0.95), rip);

	// Sweat soaking through: darker and with a sheen.
	const wetAt = float(1).sub(wear.mul(uniform(spec.sweat)).mul(0.55));
	const wet = smoothstep(wetAt, wetAt.add(0.12), dirt.w) as F;
	col = col.mul(float(1).sub(wet.mul(0.22)));
	rough = mix(rough, rough.mul(0.55), wet);

	// Dust, scuffs and blood over all of it. (Even at its worst, dust takes less than half the suit: the hero's colours
	// still show.)
	const much = wear.mul(uniform(spec.dirt));
	const dust = smoothstep(float(1).sub(much.mul(0.42)), float(1.2).sub(much.mul(0.42)), dirt.x);
	const scuff = dirt.y.mul(smoothstep(0.15, 0.7, much));
	const blood = smoothstep(float(1).sub(much.mul(0.6)), float(1.08).sub(much.mul(0.6)), dirt.z);
	col = mix(col, rgb(0x4a443a), dust.mul(0.45)).mul(scuff.mul(0.3).add(1));
	col = mix(col, rgb(look().blood.stain), blood.mul(0.85));
	rough = mix(mix(rough, float(0.96), dust.mul(0.7)), float(0.42), blood);

	// A cloth's sheen: brighter where it turns away from the eye.
	const facing = normalViewGeometry.dot(positionViewDirection).abs();
	col = col.mul(float(1).sub(facing).pow(3).mul(uniform(spec.sheen)).add(1));

	m.colorNode = vec4(col, 1);
	m.roughnessNode = rough;
	m.metalnessNode = metal;
	m.normalNode = bumped(new THREE.NormalMapNode(tangent.mul(0.5).add(0.5)), height);
	m.emissiveNode = materialEmissive.add(rim.mul(uniform(spec.rim)));
	return m;
}

/**
 * A normal pushed about by a height (metres) worked out per pixel: the
 * slope across the screen against how the surface runs across it
 * (Mikkelsen's surface gradient), so it needs no frame of its own.
 */
function bumped(normal: V3, height: F): V3 {
	const dx = positionView.dFdx();
	const dy = positionView.dFdy();
	const r1 = dy.cross(normal);
	const r2 = normal.cross(dx);
	const det = dx.dot(r1);
	const grad = det.sign().mul(r1.mul(height.dFdx()).add(r2.mul(height.dFdy())));
	return det.abs().mul(normal).sub(grad).normalize();
}

/** How a hero's suit is cut: which panels, plates and cloths (by the body it's on, so a suit or a named opponent keeps it). */
export interface SuitCut {
	/** The suit's cloth. */
	cloth: SuitLayer;
	sheen: number;
	/** Side panels' half-width (metres) and their cloth; piping's width (metres). */
	panel: number;
	panelLayer: SuitLayer;
	pipe: number;
	/** Armour plates on the chest, stomach, thighs and arms (moulded, in rows). */
	plates: boolean;
	/** Pads: smooth plate or moulded scales. */
	pad: SurfaceKind;
	/** Seams sewn in the trim's colour, or the suit's own a shade lighter. */
	topstitch: boolean;
	/** The cape's cloth. */
	cape: SuitLayer;
}

export const layer = (
	kind: SurfaceKind,
	tile: number,
	roughness: [number, number],
	relief: number,
	variation = 0.25,
	cavity = 0.3,
): SuitLayer => ({ kind, tile, roughness, relief, variation, cavity });

/** Each body's cut (keyed by its emblem, which goes with the body). */
export const SUIT_CUTS: Record<Emblem, SuitCut> = {
	// Kestrel: a speed suit in a technical ripstop, ribbed panels down the sides piped in brass, topstitched.
	chevron: {
		cloth: layer("weave", 6, [0.45, 0.8], 0.55, 0.2, 0.3),
		sheen: 0.18,
		panel: 0.034,
		panelLayer: layer("rib", 3, [0.55, 0.85], 0.65, 0.2, 0.35),
		pipe: 0.004,
		plates: false,
		pad: "plate",
		topstitch: true,
		cape: layer("weave", 3, [0.6, 0.9], 0.7, 0.3, 0.35),
	},
	// Basalt: armoured, a heavy ballistic weave under moulded plates in rows, narrow ribbed sides.
	diamond: {
		cloth: layer("weave", 4, [0.55, 0.88], 0.75, 0.25, 0.4),
		sheen: 0.12,
		panel: 0.018,
		panelLayer: layer("rib", 2.5, [0.6, 0.9], 0.8, 0.2, 0.4),
		pipe: 0,
		plates: true,
		pad: "scale",
		topstitch: false,
		cape: layer("cloth", 2.6, [0.7, 0.95], 0.6, 0.35, 0.4),
	},
	// Vesper: a matte stealth twill with a velvet sheen, narrow side panels piped in her accent.
	star: {
		cloth: layer("cloth", 6, [0.55, 0.85], 0.4, 0.2, 0.3),
		sheen: 0.12,
		panel: 0.012,
		panelLayer: layer("weave", 6, [0.5, 0.8], 0.7, 0.15, 0.3),
		pipe: 0.0025,
		plates: false,
		pad: "plate",
		topstitch: false,
		cape: layer("cloth", 4.5, [0.72, 0.96], 0.5, 0.3, 0.35),
	},
};

/** A colour scaled (and kept a colour). */
export function shade(hex: number, k: number): number {
	return new THREE.Color(hex).multiplyScalar(k).getHex();
}

/** A colour part way to another. */
export function blend(a: number, b: number, t: number): number {
	return new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
}

/** A spec with nothing but its base: no panels, no second panel, no seams. */
export function plainSpec(color: number, base: SuitLayer, more: Partial<SuitSpec> = {}): SuitSpec {
	return {
		color,
		base,
		metalness: 0.03,
		rim: 1,
		sheen: 0,
		panel: { width: 0, color, layer: base },
		pipe: { width: 0, color },
		alt: { on: false, color, layer: base, metalness: 0, raised: 0, rows: 0, gap: 0 },
		stitch: { color, strength: 0 },
		worn: { roughness: 0.9, metalness: 0, amount: 0 },
		dirt: 1,
		rips: 0,
		sweat: 0,
		...more,
	};
}
