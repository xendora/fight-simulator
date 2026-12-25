import {
	attribute,
	float,
	materialEmissive,
	mix,
	normalViewGeometry,
	output,
	positionGeometry,
	positionView,
	positionViewDirection,
	smoothstep,
	step,
	texture,
	uniform,
	uv,
	varying,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { Emblem, HeroLook } from "../content/fighters";
import type { Cloth, Pattern } from "../content/suits";
import { painted } from "../paint/easel";
import {
	FOOT,
	LAID,
	NOTHING_DRAWN,
	onSheetAt,
	PARTS,
	type PartName,
	paintPattern,
	patternPainting,
	RISES,
	TONES,
} from "../paint/patterns";
import type { Picture } from "../paint/picture";
import { paintGrime, paintSuitCloth, paintWounds, WOUNDS_SPAN } from "../paint/suits";
import type { SurfaceKind } from "../paint/surfaces";
import { Alike, type Ask } from "./alike";
import { FIGHTER, fighterLight } from "./fighterLight";
import { look } from "./look";
import { textureOf } from "./pictures";

/**
 * What a hero's suit is made of, in the gritty look: not one cloth all over
 * but a suit as it's made. A woven or technical fabric, ribbed stretch
 * panels down the sides, leather with rubber grips, seams with stitching
 * along every panel's edge, piping, wear where a suit rubs (knees, elbows,
 * knuckles, shoulders, toes), what the fight leaves on it (dust, scuffs,
 * sweat, blood, and rips), growing with a uniform, and the marks of the
 * blows themselves (`onBody`).
 *
 * Where the panels and the wear are goes with each point (an attribute,
 * `suit`: src/paint/body gives a body's its own, `paintCape` a cape's), as
 * distances in metres, so a seam lands exactly between two points; what each
 * hero's suit does with them is all uniforms (`SuitSpec`). So a body, in
 * every colour, is drawn by one shader program, and a cape by two more (its
 * lining faces the other way). Nothing about a shape changes: only how it's
 * coloured, how rough it is, and its relief.
 */

/**
 * The attribute everything drawn in a suit material carries. For each point: x the distance round it to the nearest side
 * line (metres), y which part of a pattern's sheet a body's is on (see `onSheet`), z how much it's rubbed (0..1), and w how
 * far inside the second panel (a grip, a hem: less than 0 is outside it).
 */
export const SUIT_ATTRIBUTE = "suit";
/** "Nowhere near": a distance no seam is at. */
const FAR = 1;

const smooth = (a: number, b: number, v: number) => {
	const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

/**
 * A cape's (or a scarf's) hem and wear, painted onto its points: its texture
 * coordinates are metres across and up from the hem (or, with a hem that
 * isn't level, that's `up`, point by point). A hem round its free edges (sides
 * and bottom), worn along the bottom.
 */
export function paintCape(geo: THREE.BufferGeometry, width: number, up?: ArrayLike<number>): THREE.BufferGeometry {
	const uvs = geo.getAttribute("uv") as THREE.BufferAttribute;
	const out = new Float32Array(uvs.count * 4);
	for (let i = 0; i < uvs.count; i++) {
		const u = uvs.getX(i);
		const v = up?.[i] ?? uvs.getY(i);
		out[i * 4] = Math.min(u, width - u, v);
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
	/** The second panel (where there is one): a grip, a hem. */
	alt: {
		on: boolean;
		color: number;
		layer: SuitLayer;
		metalness: number;
		/** How high it stands off the suit (metres: its bevel shows it). */
		raised: number;
	};
	/** The thread the seams are sewn with, and how much it shows (0: not sewn). */
	stitch: { color: number; strength: number };
	/** Where it's rubbed: how rough and how metallic it gets there (bare metal under paint, polished leather). */
	worn: { roughness: number; metalness: number; amount: number };
	/** What the fight leaves on it: how much it shows dirt, and whether it rips (fabric) or sweats through. */
	dirt: number;
	rips: number;
	sweat: number;
	/** What's drawn on it: in which two colours, and how much of a metal and how rough each of those is (null: nothing). */
	pattern: { name: Pattern; inks: Two; metal: Two; rough: Two } | null;
}
type Two = readonly [number, number];

let grimeMap: THREE.Texture | null = null;

/** The grime tile (made once, the first time a suit asks for it). */
export function grimeTexture(): THREE.Texture {
	grimeMap ??= textureOf(painted("suit grime", paintGrime)[0] as Picture, { repeats: true });
	return grimeMap;
}

let woundsMap: THREE.Texture | undefined;
/** What wounds look like: tears, grazes and blood (see `bakeWounds`). */
function woundsTexture(): THREE.Texture {
	woundsMap ??= textureOf(painted("suit wounds", paintWounds)[0] as Picture, { repeats: true, anisotropy: 4 });
	return woundsMap;
}

/** Metres one grime tile covers. */
export const GRIME_SPAN = 0.55;

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;

const packed = new Map<SurfaceKind, THREE.Texture>();

/** What a suit's layer is made of: a kind of surface's maps, packed into one (see `paintSuitCloth`). */
function suitTexture(kind: SurfaceKind): THREE.Texture {
	const made = packed.get(kind);
	if (made) return made;
	const t = textureOf(painted(`suit ${kind}`, () => paintSuitCloth(kind))[0] as Picture, {
		repeats: true,
		anisotropy: 4,
	});
	packed.set(kind, t);
	return t;
}

/** A layer's samples: its relief (tangent space), colour multiplier and roughness. */
function sampled(l: SuitLayer, { value, picture }: Ask) {
	const t = picture(suitTexture(l.kind)).sample(uv().mul(value(l.tile)));
	const slope = t.xy.mul(2).sub(1);
	const shade = float(1).add(t.w.sub(0.5).mul(value(l.variation + l.cavity * 0.5).mul(2)));
	return {
		normal: vec3(slope.mul(value(l.relief)), slope.dot(slope).oneMinus().max(0.01).sqrt()) as V3,
		shade: shade as F,
		roughness: mix(value(l.roughness[0]), value(l.roughness[1]), t.z) as F,
	};
}

/** A line `half` wide either side of where `dist` is 0, as much of a pixel as it covers (so it never shimmers). */
function line(dist: F, half: F, px: F): F {
	const cover = float(1).sub(smoothstep(half.sub(px.mul(0.5)), half.add(px.mul(0.5)), dist));
	return cover.mul(half.mul(2).div(px).min(1));
}

/** The colour of a hex number: `rgb` one that's the same for everybody, and `its` one that's the suit's own. */
const rgb = (hex: number) => uniform(new THREE.Color(hex));
const its = ({ value }: Ask, hex: number) => value(new THREE.Color(hex));

/** Nothing drawn: a sheet of one texel. */
let blank: THREE.Texture | null = null;
export function noPattern(): THREE.Texture {
	blank ??= textureOf({ width: 1, height: 1, texels: Uint8Array.of(...NOTHING_DRAWN) });
	return blank;
}

const sheets = new Map<Pattern, THREE.Texture>();
/** What a pattern looks like, laid out part by part (see src/paint/patterns.ts). */
export function patternSheet(pattern: Pattern): THREE.Texture {
	const made = sheets.get(pattern);
	if (made) return made;
	const t = textureOf(painted(patternPainting(pattern), () => paintPattern(pattern))[0] as Picture, { anisotropy: 4 });
	sheets.set(pattern, t);
	return t;
}

/**
 * Where on a pattern's sheet a point is, and whether it's anywhere on it (z: 1 or 0). A body's points say which part of it
 * they're on (`where`: see `PARTS`), and their texture coordinates how far round that and down it they are; for a limb of
 * the right side, the other way round. (All of it worked out point by point, so it's no more for a pixel to do.)
 */
function onSheet(where: F): V3 {
	const place = (part: PartName) => {
		const { scale, off } = onSheetAt(part);
		return [vec2(...scale), vec2(...off)] as const;
	};
	// (One or two points of a finger are further round than there's room for. They're at the edge.)
	const round = uv()
		.x.mul(positionGeometry.x.sign())
		.clamp(LAID.arm.u[0] + 0.004, LAID.arm.u[1] - 0.004);
	const limb = vec2(round, uv().y);
	// (A foot's are how far out it is from the ankle, at the end of the leg's.)
	const down = where
		.lessThan(PARTS.foot - 0.01)
		.select(limb.y, where.sub(PARTS.foot).mul(FOOT.by).add(FOOT.from).negate());
	const laid = (part: PartName, at: THREE.Node<"vec2">) => {
		const [scale, off] = place(part);
		return at.mul(scale).add(off);
	};
	const at = where
		.lessThan((PARTS.trunk + PARTS.arm) / 2)
		.select(
			laid("trunk", uv()),
			where.lessThan((PARTS.arm + PARTS.leg) / 2).select(laid("arm", limb), laid("leg", vec2(limb.x, down))),
		);
	return varying(vec3(at, step(PARTS.trunk / 2, where))) as unknown as V3;
}

/** What's at a point of a body once its suit's been worked out (see `suitMaterial`). */
interface Skin {
	color: V3;
	rough: F;
	metal: F;
	/** How far its surface stands off (metres), for its relief. */
	height: F;
}

/** For a body's own points. */
export interface Worn {
	/** What's under a stuff where it's torn (null: it doesn't tear, it's only stained and scuffed). */
	under: number | null;
	/** What it's the colour of where it's scuffed, if it isn't dust. */
	scuffed?: number;
}
const SCUFFED = 0x9b9588;

/** What a body's own points say of them besides (see `BodySkin`), and what the fight has done there (`HeroBody.mark`). */
function onBody(s: Skin, worn: Worn, ask: Ask): Skin & { sky: F } {
	const torn = ask.value(worn.under === null ? 0 : 1);
	const tint = attribute("tint", "vec4");
	const hurt = attribute("hurt", "vec4");
	// (What it looks like is on a sheet, much finer than the points are: they say only how bad it is there.)
	const open = texture(woundsTexture(), uv().div(WOUNDS_SPAN));
	const sky = tint.w as F;
	let { color, rough, metal, height } = s;
	color = color.mul(tint.xyz);
	// Scuffed: rubbed pale and dull, in scratches. (Bare skin bruises.)
	const scuff = smoothstep(0, 0.4, hurt.z.add(open.y).sub(1)) as F;
	color = mix(color, mix(color, its(ask, worn.scuffed ?? SCUFFED), 0.6), scuff.mul(0.75));
	rough = mix(rough, float(0.92), scuff.mul(0.8));
	// Torn: through to what's under it, its edge frayed and standing up a little, and cut itself down the middle.
	const tear = hurt.y.mul(torn).add(open.x).sub(1) as F;
	const hole = smoothstep(0.3, 0.34, tear) as F;
	const fray = smoothstep(0.2, 0.3, tear).sub(hole).mul(open.w.mul(0.8).add(0.4)) as F;
	color = mix(color, color.mul(1.6).add(0.035), fray);
	color = mix(color, its(ask, worn.under ?? 0).mul(smoothstep(0.3, 0.5, tear).mul(0.55).add(0.45)), hole);
	rough = mix(rough, float(0.62), hole);
	metal = mix(metal, float(0), hole);
	// (Down into it over a few millimetres: any steeper, its relief sparkles.)
	height = height.add(fray.mul(0.0004)).sub(smoothstep(0.18, 0.55, tear).mul(0.0013)) as F;
	// Blood: soaked in, wet in the middle, and down the middle of a deep tear.
	const gore = hurt.x
		.add(open.z)
		.sub(1)
		.max(smoothstep(0.55, 0.95, tear)) as F;
	const soaked = smoothstep(0.08, 0.24, gore) as F;
	const wet = smoothstep(0.35, 0.7, gore) as F;
	color = mix(color, rgb(look().blood.stain).mul(mix(float(1.7), float(0.9), wet)), soaked.mul(0.92));
	rough = mix(rough, mix(float(0.55), float(0.24), wet), soaked);
	metal = mix(metal, float(0), soaked);
	// (A crease holds the dark, and the dirt: a little of it in the colour itself, the rest only in what light it gets.)
	color = color.mul(mix(float(0.42), float(1), smoothstep(0.25, 0.95, sky)));
	return { color, rough, metal, height, sky };
}

/**
 * What all that somebody wears is told of them, as it goes along: how far on the fight is for it (0 to 1), and which of the
 * two of them they are (see `FIGHTER`). It's one vector for everything of theirs, which only has its numbers changed.
 */
export type Wearer = THREE.Vector2;
export const wearer = (): Wearer => new THREE.Vector2(0, FIGHTER);

/** One thing made of a suit's material (see `suitMaterial`): `cape`, how wide and long it is, if it's that. */
export interface Drawn {
	spec: SuitSpec;
	who: Wearer;
	body?: Worn;
	cape?: { width: number; length: number };
}

/**
 * A suit's material (gritty look): for a body's (`body`: see `HeroBody`, whose points say more than a cape's do), or for
 * one side of a cape (`cape`, and which way it faces).
 * All that there is in one of these is the same, whatever it's made of and whoever's: what differs is asked for, as theirs
 * (see `Alike`). So a body is one shader, written once, whichever suit's put on it, and a cape's two sides are two more.
 */
export function suitMaterial(drawn: Drawn, side: THREE.Side = THREE.FrontSide): THREE.MeshStandardNodeMaterial {
	const kind = `${look().name} ${drawn.body ? "body" : "cape"} ${side}`;
	const all = kinds.get(kind) ?? new Alike((d: Drawn, ask) => ({ suit: suitNodes(d, ask, side) }));
	kinds.set(kind, all);
	return all.of(drawn).suit;
}
const kinds = new Map<string, Alike<Drawn, { suit: THREE.MeshStandardNodeMaterial }>>();

/** What it's made of: whatever's one suit's and not another's asked for through `ask`. (For the tests to write out by itself.) */
export function suitNodes(
	{ spec, who, body, cape }: Drawn,
	ask: Ask,
	side: THREE.Side,
): THREE.MeshStandardNodeMaterial {
	const { value } = ask;
	const m = new THREE.MeshStandardNodeMaterial({ side });
	const told = value(who);
	const wear = told.x as F;
	const field = attribute(SUIT_ATTRIBUTE, "vec4");
	const coord = uv();
	// (Metres across a pixel, about: every line is drawn no thinner, and fades as it gets thinner than that.)
	const px = coord.fwidth().length().mul(0.75).max(0.0002) as F;

	const base = sampled(spec.base, ask);
	const panelLayer = sampled(spec.panel.layer, ask);
	const altLayer = sampled(spec.alt.layer, ask);

	// The side panels: a band either side of each side line, its edges the seams.
	const panelWidth = value(spec.panel.width);
	const hasPanel = panelWidth.greaterThan(0.0005).select(float(1), float(0));
	const toPanelSeam = field.x.sub(panelWidth).abs() as F;
	const inPanel = float(1)
		.sub(smoothstep(panelWidth.sub(px.mul(0.5)), panelWidth.add(px.mul(0.5)), field.x))
		.mul(hasPanel);

	// The second panel: a grip, a hem.
	const altOn = value(spec.alt.on ? 1 : 0);
	const inside = field.w as F;
	const inAlt = smoothstep(px.mul(-0.5), px.mul(0.5), inside).mul(altOn) as F;
	const toAltSeam = inside.abs() as F;

	// Colour, roughness and relief: panel over base, what's drawn on those, and the second panel over it all.
	const baseColor = its(ask, spec.color).mul(base.shade);
	const panelColor = its(ask, spec.panel.color).mul(panelLayer.shade);
	const altColor = its(ask, spec.alt.color).mul(altLayer.shade);
	let col: V3 = mix(baseColor, panelColor, inPanel);
	let rough: F = mix(base.roughness, panelLayer.roughness, inPanel);
	let metal: F = value(spec.metalness);
	const { pattern } = spec;
	const at = cape
		? (vec3(
				uv()
					.mul(capeOnSheet(cape, value))
					.add(vec2(...onSheetAt("cape").off)),
				1,
			) as unknown as V3)
		: onSheet(field.y as F);
	const drawn = picture4(ask.picture(pattern ? patternSheet(pattern.name) : noPattern()).sample(at.xy), at.z as F);
	const finish = value(
		new THREE.Vector4(...(pattern ? [...pattern.metal, ...pattern.rough] : ([0, 0, 0, 0] as const))),
	);
	col = col.mul(drawn.tone);
	for (const [k, much] of [drawn.one, drawn.two].entries()) {
		const cloth = base.shade.mul(0.6).add(0.4);
		col = mix(
			col,
			its(ask, pattern?.inks[k] ?? 0)
				.mul(cloth)
				.mul(drawn.tone),
			much,
		);
		metal = mix(metal, k === 0 ? finish.x : finish.y, much);
		rough = mix(rough, mix(rough, k === 0 ? finish.z : finish.w, 0.75), much);
	}
	col = mix(col, altColor, inAlt);
	rough = mix(rough, altLayer.roughness, inAlt);
	metal = mix(metal, value(spec.alt.metalness), inAlt);
	const tangent = mix(mix(base.normal, panelLayer.normal, inPanel), altLayer.normal, inAlt).normalize();

	// Piping along the panel seams; a groove at every seam; stitching either side of it.
	const pipeHalf = value(spec.pipe.width / 2);
	const pipe = line(toPanelSeam, pipeHalf, px)
		.mul(hasPanel)
		.mul(pipeHalf.greaterThan(0.0002).select(float(1), float(0)));
	col = mix(col, its(ask, spec.pipe.color).mul(base.shade.mul(0.5).add(0.5)), pipe);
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
		.mul(value(spec.stitch.strength));
	col = mix(col, its(ask, spec.stitch.color), sewn);
	rough = mix(rough, float(0.8), sewn);

	// Raised (a plate's bevel, a piping's cord) and sunk (the grooves): as relief, worked out on the screen.
	const fade = float(0.004).div(px).min(1);
	const raised = value(spec.alt.raised);
	let height = smoothstep(0, 0.004, inside)
		.mul(raised)
		.mul(altOn)
		.add(pipe.mul(0.0008))
		.sub(groove.mul(0.0007))
		.add(drawn.height.mul(inAlt.oneMinus()))
		.mul(fade) as F;

	// Rubbed: paler, and rougher or shinier as the stuff is (a plate's paint goes to bare metal). More as the fight goes.
	const dirt = texture(grimeTexture(), coord.div(GRIME_SPAN));
	const rubbed = field.z
		.mul(value(spec.worn.amount))
		.mul(wear.mul(0.6).add(0.4))
		.mul(smoothstep(0.25, 0.75, dirt.x.mul(0.5).add(dirt.y.mul(0.9)).add(field.z.mul(0.3)))) as F;
	const lum = col.dot(vec3(0.3, 0.55, 0.15));
	col = mix(col, mix(col, vec3(lum).mul(1.5).add(0.06), 0.65), rubbed.mul(0.9));
	rough = mix(rough, value(spec.worn.roughness), rubbed);
	metal = mix(metal, value(spec.worn.metalness), rubbed);

	// Ripped, late in a fight: the fabric torn through to the dark layer under it, in the rubbed places first.
	const ripsAt = float(1.02).sub(wear.mul(value(spec.rips)).mul(field.z.mul(0.22).add(0.06)));
	const rip = smoothstep(ripsAt, ripsAt.add(0.012), dirt.y).mul(smoothstep(0.5, 0.62, dirt.x)) as F;
	col = mix(col, col.mul(0.12).add(0.006), rip.mul(0.9));
	rough = mix(rough, float(0.95), rip);

	// Sweat soaking through: darker and with a sheen.
	const wetAt = float(1).sub(wear.mul(value(spec.sweat)).mul(0.55));
	const wet = smoothstep(wetAt, wetAt.add(0.12), dirt.w) as F;
	col = col.mul(float(1).sub(wet.mul(0.22)));
	rough = mix(rough, rough.mul(0.55), wet);

	// Dust, scuffs and blood over all of it. (Even at its worst, dust takes less than half the suit: the hero's colours
	// still show.)
	const much = wear.mul(value(spec.dirt));
	const dust = smoothstep(float(1).sub(much.mul(0.42)), float(1.2).sub(much.mul(0.42)), dirt.x);
	const scuff = dirt.y.mul(smoothstep(0.15, 0.7, much));
	const blood = smoothstep(float(1).sub(much.mul(0.6)), float(1.08).sub(much.mul(0.6)), dirt.z);
	col = mix(col, rgb(0x4a443a), dust.mul(0.45)).mul(scuff.mul(0.3).add(1));
	col = mix(col, rgb(look().blood.stain), blood.mul(0.85));
	rough = mix(mix(rough, float(0.96), dust.mul(0.7)), float(0.42), blood);

	// A cloth's sheen: brighter where it turns away from the eye.
	const facing = normalViewGeometry.dot(positionViewDirection).abs();
	col = col.mul(float(1).sub(facing).pow(3).mul(value(spec.sheen)).add(1));

	let rim: F = value(spec.rim);
	if (body) {
		const own = onBody({ color: col, rough, metal, height }, body, ask);
		({ color: col, rough, metal, height } = own);
		m.aoNode = own.sky;
		// (Nor does the light round their edge get down into a crease.)
		rim = rim.mul(smoothstep(0.5, 0.95, own.sky)) as F;
	}
	m.colorNode = vec4(col, 1);
	m.roughnessNode = rough;
	m.metalnessNode = metal;
	m.normalNode = bumped(new THREE.NormalMapNode(tangent.mul(0.5).add(0.5)), height);
	m.emissiveNode = materialEmissive.add(fighterLight(col, rim));
	// (Whose it is, for the grade: see `asFighter`.)
	m.outputNode = vec4(output.rgb, told.y);
	return m;
}

/** A cape's own texture coordinates are metres; on its sheet it's as wide and as long as there's room for. */
function capeOnSheet({ width, length }: { width: number; length: number }, value: Ask["value"]) {
	const [x, y] = onSheetAt("cape").scale;
	return value(new THREE.Vector2(x / width, y / length));
}

/** What a sheet has at a place, as far as that's anywhere on it: how much there is of its two inks, how light the cloth is there, and how far it stands out (metres). */
function picture4(texel: THREE.Node<"vec4">, on: F) {
	const [, , tone, level] = NOTHING_DRAWN;
	return {
		one: texel.x.mul(on) as F,
		two: texel.y.mul(on) as F,
		tone: texel.z
			.sub(tone / 255)
			.mul(on)
			.mul(TONES)
			.add(1) as F,
		height: texel.w
			.sub(level / 255)
			.mul(on)
			.mul(RISES) as F,
	};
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

/** How a hero's suit is cut: which panels and cloths (by the body it's on, so a named opponent keeps it; an earned suit has some of its own). */
export interface SuitCut {
	/** The suit's cloth. */
	cloth: SuitLayer;
	sheen: number;
	metal: number;
	/** Side panels' half-width (metres) and their cloth; piping's width (metres). */
	panel: number;
	panelLayer: SuitLayer;
	pipe: number;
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

/** What each cloth a suit can be made of is like: on the body, how it shines, how like a metal it is; and as a cape. */
const CLOTHS: Record<Cloth, { body: SuitLayer; sheen: number; metal: number; cape: SuitLayer }> = {
	twill: {
		body: layer("cloth", 6, [0.55, 0.85], 0.4, 0.2, 0.3),
		sheen: 0.14,
		metal: 0.03,
		cape: layer("cloth", 4.5, [0.72, 0.96], 0.5, 0.3, 0.35),
	},
	satin: {
		body: layer("weave", 11, [0.26, 0.46], 0.2, 0.1, 0.14),
		sheen: 0.35,
		metal: 0.06,
		cape: layer("weave", 8, [0.3, 0.52], 0.25, 0.14, 0.18),
	},
	felt: {
		body: layer("cloth", 3.2, [0.86, 1], 0.9, 0.42, 0.3),
		sheen: 0.3,
		metal: 0,
		cape: layer("cloth", 2.4, [0.88, 1], 0.85, 0.42, 0.35),
	},
	gauze: {
		body: layer("cloth", 9, [0.7, 0.95], 0.45, 0.3, 0.3),
		sheen: 0.4,
		metal: 0,
		cape: layer("cloth", 6, [0.75, 0.98], 0.5, 0.35, 0.35),
	},
	linen: {
		body: layer("weave", 3.4, [0.82, 1], 1, 0.4, 0.5),
		sheen: 0.08,
		metal: 0,
		cape: layer("weave", 2.6, [0.84, 1], 1, 0.4, 0.5),
	},
	hide: {
		body: layer("leather", 2.6, [0.5, 0.76], 0.5, 0.35, 0.4),
		sheen: 0.05,
		metal: 0.02,
		cape: layer("leather", 2.2, [0.55, 0.8], 0.4, 0.35, 0.4),
	},
	lacquer: {
		body: layer("paint", 4, [0.1, 0.24], 0.16, 0.08, 0.1),
		sheen: 0,
		metal: 0.3,
		cape: layer("paint", 3, [0.14, 0.3], 0.16, 0.08, 0.1),
	},
	bronze: {
		body: layer("paint", 5, [0.42, 0.72], 0.5, 0.35, 0.35),
		sheen: 0,
		metal: 0.42,
		cape: layer("paint", 3, [0.5, 0.75], 0.4, 0.3, 0.3),
	},
};

/** How somebody's suit is cut: as their body's is, but for what the one they've earned has of its own. */
export function cutOf({ emblem, suit }: Pick<HeroLook, "emblem" | "suit">): SuitCut {
	const own = SUIT_CUTS[emblem];
	if (!suit) return own;
	const cloth = suit.cloth && CLOTHS[suit.cloth];
	return {
		...own,
		...(cloth ? { cloth: cloth.body, sheen: cloth.sheen, metal: cloth.metal } : {}),
		panel: suit.panel?.half ?? own.panel,
		pipe: suit.panel ? (suit.panel.pipe ?? 0) : own.pipe,
		cape: suit.cape ? CLOTHS[suit.cape].cape : own.cape,
	};
}

/** What's drawn on what they've got on: on the body of it, or on the cape (null: nothing). */
export function drawnOn({ suit }: Pick<HeroLook, "suit">, on: "body" | "cape"): SuitSpec["pattern"] {
	if (!suit) return null;
	const cloth: Two = [0, 0.8];
	const [metal, rough] = on === "body" ? [suit.metal, suit.rough] : [undefined, undefined];
	return {
		name: suit.pattern,
		inks: suit.inks.gritty[on],
		metal: metal ?? [cloth[0], cloth[0]],
		rough: rough ?? [cloth[1], cloth[1]],
	};
}

/** Each body's cut (keyed by its emblem, which goes with the body). */
export const SUIT_CUTS: Record<Emblem, SuitCut> = {
	// Kestrel: a speed suit in a technical ripstop, ribbed panels down the sides piped in brass, topstitched.
	chevron: {
		cloth: layer("weave", 6, [0.45, 0.8], 0.55, 0.2, 0.3),
		sheen: 0.18,
		metal: 0.03,
		panel: 0.034,
		panelLayer: layer("rib", 3, [0.55, 0.85], 0.65, 0.2, 0.35),
		pipe: 0.004,
		topstitch: true,
		cape: layer("weave", 3, [0.6, 0.9], 0.7, 0.3, 0.35),
	},
	// Basalt: a heavy ballistic weave, narrow ribbed sides.
	diamond: {
		cloth: layer("weave", 4, [0.55, 0.88], 0.75, 0.25, 0.4),
		sheen: 0.12,
		metal: 0.03,
		panel: 0.018,
		panelLayer: layer("rib", 2.5, [0.6, 0.9], 0.8, 0.2, 0.4),
		pipe: 0,
		topstitch: false,
		cape: layer("cloth", 2.6, [0.7, 0.95], 0.6, 0.35, 0.4),
	},
	// Vesper: a matte stealth twill with a velvet sheen, narrow side panels piped in her accent.
	star: {
		cloth: layer("cloth", 6, [0.55, 0.85], 0.4, 0.2, 0.3),
		sheen: 0.12,
		metal: 0.03,
		panel: 0.012,
		panelLayer: layer("weave", 6, [0.5, 0.8], 0.7, 0.15, 0.3),
		pipe: 0.0025,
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
		alt: { on: false, color, layer: base, metalness: 0, raised: 0 },
		stitch: { color, strength: 0 },
		worn: { roughness: 0.9, metalness: 0, amount: 0 },
		dirt: 1,
		rips: 0,
		sweat: 0,
		pattern: null,
		...more,
	};
}
