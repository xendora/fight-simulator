import {
	abs,
	atan,
	attribute,
	cos,
	dFdx,
	dFdy,
	float,
	floor,
	fract,
	fwidth,
	hash,
	length,
	log2,
	max,
	mix,
	normalGeometry,
	normalView,
	positionGeometry,
	positionView,
	sin,
	smoothstep,
	step,
	texture,
	uniformArray,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { FIGURE } from "../anim/limp";
import { bakeSurface, detailBytes, normalsFromHeight, type SurfaceKind } from "./surfaces";

/**
 * What the crowd is made of, in the gritty look: cloth (cotton, denim, knit, wool, leather), skin and hair,
 * with a pattern on some of it (stripes, pinstripes, a check, a tartan, a print), a face on a head, soles and laces on
 * shoes, seams, a placket, a zip or a pocket on what's worn, and denim faded where it wears.
 *
 * One material for every part of everyone (it's still one shader program): what each part of each person is made
 * of is in four attributes of its instance (`setFabric`), and all seven fabrics' maps are on one sheet (`fabricAtlas`,
 * each a seamless surface from `surfaces.ts` with a border of itself round it, so it tiles in its cell).
 */

/** The fabrics, in their places on the sheet. */
export const FABRICS = [
	"cloth",
	"denim",
	"knit",
	"wool",
	"leather",
	"skin",
	"hair",
] as const satisfies readonly SurfaceKind[];
export type Fabric = (typeof FABRICS)[number];

/** Patterns on cloth (`Look.pattern`). */
export const PATTERN = {
	none: 0,
	/** Bands round (a Breton top). */
	stripes: 1,
	/** Fine lines up and down (a suit, a shirt). */
	pinstripe: 2,
	gingham: 3,
	tartan: 4,
	dots: 5,
	/** Scattered flowers. */
	print: 6,
	herringbone: 7,
} as const;

/** What's on a part besides its cloth and pattern, by where it is on the part (`Look.cut`). */
export const CUT = {
	none: 0,
	/** A shirt's buttoned front. */
	placket: 1,
	/** A zip down the front, and a pocket each side. */
	zip: 2,
	/** A hoodie's pocket, ribbed hem and drawstrings. */
	hoodie: 3,
	/** Eyes, brows, lips (and some a beard) on a head. */
	face: 4,
	/** A sole and laces on a shoe. */
	shoe: 5,
	/** Trousers' seams (and denim faded down the front). */
	legs: 6,
	/** A ribbed cuff at the wrist. */
	cuff: 7,
	/** A phone: its screen lit, on the side toward whoever's holding it. */
	phone: 8,
} as const;

/** How one part of one person looks. */
export interface Look {
	fabric: Fabric;
	/** The colour (linear), and the pattern's (or the brows', the sole's, the drawstrings'). */
	color: THREE.Color;
	trim: THREE.Color;
	pattern: number;
	/** Metres a repeat of the pattern takes. */
	scale: number;
	cut: number;
	/** 0..1, theirs: where the print falls, how faded the denim is. */
	seed: number;
}

/** Each fabric's weave or grain: metres a tile, roughness at its smoothest and roughest, sheen, and folds. */
const FEEL: Record<Fabric, { tile: number; rough: [number, number]; sheen: number; fold: number }> = {
	cloth: { tile: 0.06, rough: [0.72, 0.92], sheen: 0.28, fold: 1 },
	denim: { tile: 0.05, rough: [0.7, 0.9], sheen: 0.18, fold: 1.1 },
	knit: { tile: 0.08, rough: [0.82, 0.98], sheen: 0.35, fold: 0.8 },
	wool: { tile: 0.12, rough: [0.85, 1], sheen: 0.45, fold: 1.3 },
	leather: { tile: 0.09, rough: [0.28, 0.55], sheen: 0.1, fold: 0.9 },
	skin: { tile: 0.07, rough: [0.42, 0.62], sheen: 0.22, fold: 0 },
	hair: { tile: 0.1, rough: [0.32, 0.6], sheen: 0.15, fold: 0 },
};
/** How bright a phone's screen is. */
const SCREEN = 0.9;
/** Per fabric (in `FABRICS` order): how far its map's colour varies, how dark its pits are, and how deep its relief. */
const VARIES = [0.35, 0.55, 0.35, 0.4, 0.3, 0.3, 0.7];
const CAVITY = [0.3, 0.35, 0.45, 0.3, 0.35, 0.15, 0.4];
const RELIEF = [0.8, 1, 1.1, 0.7, 0.9, 0.45, 0.9];

/** The sheet: cells `CELL` texels square, each with a border `PAD` wide of itself round it; four across, two down. */
const CELL = 224;
const PAD = 16;
const PITCH = CELL + 2 * PAD;
const ACROSS = 4;
const SHEET_W = PITCH * ACROSS;
const SHEET_H = PITCH * Math.ceil(FABRICS.length / ACROSS);

/** The sheet's bytes: each fabric's normal map and detail map in its cell (pure, for tests). */
export function atlasBytes(
	cell = CELL,
	pad = PAD,
): { normal: Uint8Array; detail: Uint8Array; width: number; height: number } {
	const pitch = cell + 2 * pad;
	const width = pitch * ACROSS;
	const height = pitch * Math.ceil(FABRICS.length / ACROSS);
	const normal = new Uint8Array(width * height * 4);
	const detail = new Uint8Array(width * height * 4);
	for (const [k, kind] of FABRICS.entries()) {
		const f = bakeSurface(kind, cell);
		const n = normalsFromHeight(f.height, cell, f.relief);
		const d = detailBytes(f);
		const ox = (k % ACROSS) * pitch;
		const oy = Math.floor(k / ACROSS) * pitch;
		for (let y = 0; y < pitch; y++) {
			const sy = (((y - pad) % cell) + cell) % cell;
			for (let x = 0; x < pitch; x++) {
				const sx = (((x - pad) % cell) + cell) % cell;
				const from = (sy * cell + sx) * 4;
				const to = ((oy + y) * width + ox + x) * 4;
				for (let c = 0; c < 4; c++) {
					normal[to + c] = n[from + c] as number;
					detail[to + c] = d[from + c] as number;
				}
			}
		}
	}
	return { normal, detail, width, height };
}

let sheet: { normal: THREE.DataTexture; detail: THREE.DataTexture } | null = null;

/** The sheet of every fabric's maps (made the first time it's asked for, before any fight). */
function fabricAtlas(): { normal: THREE.DataTexture; detail: THREE.DataTexture } {
	if (sheet) return sheet;
	const bytes = atlasBytes();
	const made = (data: Uint8Array) => {
		const t = new THREE.DataTexture(data, bytes.width, bytes.height, THREE.RGBAFormat);
		t.wrapS = THREE.ClampToEdgeWrapping;
		t.wrapT = THREE.ClampToEdgeWrapping;
		t.magFilter = THREE.LinearFilter;
		t.minFilter = THREE.LinearMipmapLinearFilter;
		t.generateMipmaps = true;
		t.colorSpace = THREE.NoColorSpace;
		t.needsUpdate = true;
		return t;
	};
	sheet = { normal: made(bytes.normal), detail: made(bytes.detail) };
	return sheet;
}

/** The instance attributes a crowd mesh needs for this material, `count` instances' worth. */
export function addFabricAttributes(geo: THREE.BufferGeometry, count: number): void {
	for (const name of ["tint", "trim", "fabric", "feel"]) {
		geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
	}
}

/** Say how instance `k` of a crowd mesh looks (its attributes are sent on with the next frame). */
export function setFabric(mesh: THREE.InstancedMesh, k: number, look: Readonly<Look>): void {
	const g = mesh.geometry;
	const feel = FEEL[look.fabric];
	const put = (name: string, a: number, b: number, c: number, d: number) => {
		const attr = g.getAttribute(name) as THREE.InstancedBufferAttribute;
		attr.setXYZW(k, a, b, c, d);
		attr.needsUpdate = true;
	};
	put("tint", look.color.r, look.color.g, look.color.b, look.cut);
	put("trim", look.trim.r, look.trim.g, look.trim.b, look.pattern);
	// (The weave a little bigger or smaller on some.)
	put("fabric", FABRICS.indexOf(look.fabric), feel.tile * (0.85 + 0.3 * look.seed), look.scale, look.seed);
	put("feel", feel.rough[0], feel.rough[1], feel.sheen, feel.fold);
}

/** How somebody's face is (instance `k` of the heads): how open their mouth is and how far shut their eyes, each 0 to 1. */
export function setFace(heads: THREE.InstancedMesh, k: number, mouth: number, lids: number): void {
	// (A head has no pattern to need a scale, and no folds.)
	const fabric = heads.geometry.getAttribute("fabric") as THREE.InstancedBufferAttribute;
	const feel = heads.geometry.getAttribute("feel") as THREE.InstancedBufferAttribute;
	fabric.setZ(k, mouth);
	feel.setW(k, lids);
	fabric.needsUpdate = true;
	feel.needsUpdate = true;
}

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;

/** 1 inside a band of `duty` of each repeat of `t` (centred on its middle), soft by `w` (repeats a pixel), and its share of the repeat once the bands are finer than a pixel. */
function bands(t: F, duty: F | number, w: F): F {
	const d = abs(fract(t).sub(0.5));
	const share: F = typeof duty === "number" ? float(duty) : duty;
	const half = share.mul(0.5);
	const sharp = float(1).sub(smoothstep(half.sub(w), half.add(w), d));
	return mix(sharp, share, smoothstep(0.25, 0.6, w));
}

/** 1 within `r` of the origin, soft by a pixel. */
function disc(d: F, r: F | number): F {
	const w = fwidth(d).max(1e-5);
	const reach: F = typeof r === "number" ? float(r) : r;
	return float(1).sub(smoothstep(reach.sub(w), reach.add(w), d));
}

/** 1 where a thin line `w` wide lies along `d` = 0, soft by a pixel, and no more than its share once it's thinner. */
function line(d: F, w: number): F {
	const px = fwidth(d).max(1e-5);
	return float(1)
		.sub(smoothstep(float(w * 0.5), px.add(w * 0.5), abs(d)))
		.mul(px.reciprocal().mul(w).min(1));
}

/**
 * The crowd's material (gritty look): base colour, pattern, cut and fabric from each instance's attributes
 * (`setFabric`), so every part of everyone is drawn by the one program.
 */
export function fabricMaterial(): THREE.MeshStandardNodeMaterial {
	const atlas = fabricAtlas();
	const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
	const tint = attribute("tint", "vec4");
	const trim = attribute("trim", "vec4");
	const fab = attribute("fabric", "vec4");
	const feel = attribute("feel", "vec4");
	const base: V3 = tint.xyz;
	const cut: F = tint.w;
	const second: V3 = trim.xyz;
	const pattern: F = trim.w;
	const slot: F = fab.x;
	const seed: F = fab.w;
	const at = (n: F, k: number) => float(1).sub(step(0.5, abs(n.sub(k))));
	const slotIndex = slot.add(0.5).toInt();
	const varies = uniformArray(VARIES, "float").element(slotIndex) as unknown as F;
	const cavities = uniformArray(CAVITY, "float").element(slotIndex) as unknown as F;
	const relief = uniformArray(RELIEF, "float").element(slotIndex) as unknown as F;

	// The weave: where this point is on its fabric's tile, and how far the tile's texels are spread over a pixel.
	const metric: V2 = uv();
	const c = metric.div(fab.y.max(0.005));
	const spread = max(length(dFdx(c)), length(dFdy(c))).mul(CELL);
	const lod = log2(spread.max(1));
	// (Past what the cell's border covers, the weave is only its average.)
	const weave = float(1).sub(smoothstep(3.5, 4.6, lod));
	const cellX = slot.sub(floor(slot.div(ACROSS)).mul(ACROSS));
	const cellY = floor(slot.div(ACROSS));
	const onSheet = vec2(cellX.mul(PITCH).add(PAD), cellY.mul(PITCH).add(PAD))
		.add(fract(c).mul(CELL))
		.div(vec2(SHEET_W, SHEET_H));
	const level = lod.min(4);
	const detail = texture(atlas.detail, onSheet).level(level);
	const tangent: V3 = texture(atlas.normal, onSheet).level(level).xyz.mul(2).sub(1);

	// The pattern, in repeats.
	const q = metric.div(fab.z.max(0.005));
	const wq = fwidth(q);
	const w = max(wq.x, wq.y).max(1e-4);
	// Stripes one way or the other, or herringbone (bands slanting one way in a column, the other in the next).
	const column = floor(q.x.mul(2));
	const slant = fract(column.mul(0.5)).mul(4).sub(1);
	const stripeT: F = at(pattern, PATTERN.stripes)
		.mul(q.y)
		.add(at(pattern, PATTERN.pinstripe).mul(q.x))
		.add(at(pattern, PATTERN.herringbone).mul(q.y.mul(3).add(q.x.mul(slant).mul(3))));
	const duty = at(pattern, PATTERN.stripes)
		.mul(0.42)
		.add(at(pattern, PATTERN.pinstripe).mul(0.1))
		.add(at(pattern, PATTERN.herringbone).mul(0.5));
	const stripe = bands(stripeT, duty, w.mul(3));
	// Checks: gingham, its two ways' bands crossing; a tartan, broad and narrow bands of it, with fine dark lines.
	const across = bands(q.x, 0.5, w);
	const up = bands(q.y, 0.5, w);
	const narrowX = bands(q.x.mul(3).add(0.5), 0.2, w.mul(3));
	const narrowY = bands(q.y.mul(3).add(0.5), 0.2, w.mul(3));
	const gingham = across.add(up).mul(0.5);
	const tartan = across
		.mul(0.6)
		.add(narrowX.mul(0.4))
		.add(up.mul(0.6).add(narrowY.mul(0.4)))
		.mul(0.5);
	const fine = max(bands(q.x.mul(4).add(0.25), 0.08, w.mul(4)), bands(q.y.mul(4).add(0.25), 0.08, w.mul(4)));
	// Dots in rows (every other row half a repeat along), or a print: a flower here and there, of five petals.
	const row = floor(q.y);
	const shifted = vec2(q.x.add(fract(row.mul(0.5))), q.y);
	const cellOf = floor(shifted);
	const cellId = cellOf.x.add(512).mul(1031).add(cellOf.y.add(512));
	const rnd = fract(hash(cellId).add(seed.mul(7.13)));
	const rnd2 = fract(hash(cellId.add(77777)).add(seed.mul(3.71)));
	const isPrint = at(pattern, PATTERN.print);
	const offset = vec2(rnd.sub(0.5), rnd2.sub(0.5)).mul(isPrint.mul(0.45));
	const local = fract(shifted).sub(0.5).sub(offset);
	const petals = cos(atan(local.y, local.x).mul(5).add(rnd.mul(6.28)))
		.mul(0.3)
		.add(0.85);
	const radius = mix(float(0.2), rnd2.mul(0.12).add(0.14).mul(petals), isPrint);
	const dot = mix(disc(length(local), radius), float(0.14), smoothstep(0.15, 0.4, w));
	const patterned: F = stripe
		.mul(at(pattern, PATTERN.stripes).add(at(pattern, PATTERN.pinstripe)).add(at(pattern, PATTERN.herringbone)))
		.add(gingham.mul(at(pattern, PATTERN.gingham)))
		.add(tartan.mul(at(pattern, PATTERN.tartan)))
		.add(dot.mul(at(pattern, PATTERN.dots).add(isPrint)));
	let color: V3 = mix(base, second, patterned.clamp(0, 1));
	color = color.mul(float(1).sub(fine.mul(at(pattern, PATTERN.tartan)).mul(0.4)));

	// Where the point is on the part as made: a torso from the pelvis up, a head from the neck, a limb down from its
	// joint, a shoe from the ankle (each facing +z).
	const p: V3 = positionGeometry;
	const front = smoothstep(0.02, 0.06, p.z);
	let ink: F = float(0);
	let lighten: F = float(0);
	let toward: V3 = color;
	let toShade: F = float(0);

	// A shirt: two seams down the front, buttons between them.
	const placket = at(cut, CUT.placket).mul(front);
	const seams = line(abs(p.x).sub(0.014), 0.0025);
	const buttonY = fract(p.y.sub(0.04).div(0.075)).sub(0.5).mul(0.075);
	const button = disc(length(vec2(p.x, buttonY)), 0.0065)
		.mul(step(0.0, p.y))
		.mul(step(p.y, 0.47));
	ink = ink.add(placket.mul(seams.mul(0.35).add(button.mul(0.55))));
	// A zip: a dark gap down the front with the teeth in it, and a pocket's welt each side.
	const zip = at(cut, CUT.zip).mul(front);
	const gap = line(p.x, 0.007);
	const teeth = line(p.x, 0.003).mul(bands(p.y.div(0.006), 0.5, fwidth(p.y.div(0.006))));
	const welt = line(p.y.sub(0.1), 0.004)
		.mul(step(0.05, abs(p.x)))
		.mul(step(abs(p.x), 0.12));
	ink = ink.add(zip.mul(gap.mul(0.7).add(welt.mul(0.5))));
	lighten = lighten.add(zip.mul(teeth).mul(0.9));
	// A hoodie: the pocket's edge, a ribbed hem, and its drawstrings in their own colour.
	const hoodie = at(cut, CUT.hoodie);
	const pocketBox = max(abs(p.x).sub(0.11), abs(p.y.sub(0.09)).sub(0.075));
	const pocket = line(pocketBox, 0.004).mul(front);
	const hem = float(1).sub(smoothstep(-0.08, -0.07, p.y));
	const rib = bands(metric.x.div(0.008), 0.5, fwidth(metric.x.div(0.008))).mul(hem);
	const strings = line(abs(p.x).sub(0.03), 0.006).mul(step(0.42, p.y)).mul(step(p.y, 0.53)).mul(front);
	ink = ink.add(hoodie.mul(pocket.mul(0.4).add(hem.mul(0.12)).add(rib.mul(0.15))));
	toward = mix(toward, second, hoodie.mul(strings));
	toShade = toShade.add(hoodie.mul(strings));
	// A cuff: the last few centimetres of a sleeve ribbed.
	const cuff = at(cut, CUT.cuff).mul(float(1).sub(smoothstep(-0.2, -0.19, p.y)));
	ink = ink.add(
		cuff.mul(
			bands(metric.x.div(0.008), 0.5, fwidth(metric.x.div(0.008)))
				.mul(0.18)
				.add(0.08),
		),
	);

	// A face (the head's skull is round `FIGURE.neck` up, the face toward +z): the eyes in their sockets, the
	// brows (their hair's colour), the lips, a little colour in the cheeks, and on some a beard's shadow. A mouth
	// opens (`open`: its lips round the dark, a row of teeth at the top of it, the brows up and the eyes wide), and lids
	// come down over the eyes (`lids`).
	const isHead = at(cut, CUT.face);
	const face = isHead.mul(smoothstep(0.05, 0.075, p.z));
	const open = fab.z.clamp(0, 1).mul(isHead);
	const lids = feel.w.clamp(0, 1).mul(isHead);
	const eye = vec2(abs(p.x).sub(0.033), p.y.sub(FIGURE.neck + 0.018));
	const socket = float(1).sub(smoothstep(0.4, 1.1, length(eye.div(vec2(0.026, 0.017)))));
	const lid = smoothstep(-0.0012, 0.0012, eye.y.sub(mix(float(0.0095), float(-0.0065), lids)));
	const seen = float(1).sub(lid);
	const white = disc(length(eye.div(vec2(float(0.0135), open.mul(0.002).add(0.006)))), 1).mul(seen);
	const iris = disc(length(eye.div(vec2(0.0065, 0.0062))), 1).mul(seen);
	const shut = line(eye.y.add(0.0045).add(eye.x.mul(eye.x).mul(-14)), 0.0022)
		.mul(step(abs(eye.x), 0.013))
		.mul(smoothstep(0.8, 1, lids));
	const brow = disc(
		length(
			vec2(
				abs(p.x).sub(0.034),
				p.y
					.sub(FIGURE.neck + 0.042)
					.sub(open.mul(0.006))
					.sub(abs(p.x).sub(0.034).mul(-0.25)),
			).div(vec2(0.021, 0.0045)),
		),
		1,
	);
	// (The jaw goes down: the lower lip further than the upper one goes up.)
	const drop = p.y.sub(FIGURE.neck - 0.058).add(open.mul(0.007));
	const gape = vec2(open.mul(0.004).add(0.012), open.mul(0.0165).max(0.0004));
	const lips = disc(length(vec2(p.x, drop).div(gape.add(vec2(0.0075, 0.0065)))), 1);
	const inside = disc(length(vec2(p.x, drop).div(gape)), 1).mul(smoothstep(0.04, 0.16, open));
	const bite = inside.mul(smoothstep(-0.001, 0.001, drop.sub(gape.y.sub(0.0085)))).mul(smoothstep(0.35, 0.6, open));
	const cheek = float(1).sub(
		smoothstep(0.0, 1.0, length(vec2(abs(p.x).sub(0.05), p.y.sub(FIGURE.neck - 0.02)).div(0.03))),
	);
	const beard = smoothstep(0.82, 0.86, seed)
		.mul(float(1).sub(smoothstep(FIGURE.neck - 0.045, FIGURE.neck - 0.03, p.y)))
		.mul(float(1).sub(lips));
	const skinTone = base;
	let faceColor: V3 = skinTone.mul(float(1).sub(socket.mul(0.28)));
	faceColor = mix(faceColor, skinTone.mul(vec3(1.08, 0.88, 0.86)), cheek.mul(0.35));
	faceColor = mix(faceColor, skinTone.mul(vec3(0.82, 0.55, 0.55)), lips.mul(0.8));
	faceColor = mix(faceColor, mix(skinTone, second, 0.75), beard.mul(0.55));
	faceColor = mix(faceColor, vec3(0.022, 0.008, 0.007), inside);
	faceColor = mix(faceColor, vec3(0.5, 0.47, 0.42), bite.mul(0.9));
	faceColor = mix(faceColor, second, brow.mul(0.9));
	faceColor = mix(faceColor, vec3(0.62, 0.6, 0.56), white.mul(0.85));
	faceColor = mix(faceColor, vec3(0.03, 0.025, 0.02), max(iris, shut));
	// (In the shadow of the jaw and under the nose, and down the neck under the chin.)
	const under = float(1)
		.sub(smoothstep(-0.75, -0.2, normalGeometry.y))
		.mul(0.3);
	const throat = float(1)
		.sub(smoothstep(0.05, 0.09, p.y))
		.mul(0.22);
	const headShade = float(1).sub(at(cut, CUT.face).mul(under.add(throat)));
	toward = mix(toward, faceColor, face);
	toShade = toShade.add(face);

	// A shoe: its sole (and laces) in their own colour.
	const shoe = at(cut, CUT.shoe);
	const sole = float(1).sub(smoothstep(-0.06, -0.056, p.y));
	const laceZone = step(-0.014, p.y)
		.mul(step(abs(p.x), 0.02))
		.mul(step(0.0, p.z))
		.mul(step(p.z, 0.1));
	const laces = laceZone.mul(bands(p.z.div(0.016), 0.4, fwidth(p.z.div(0.016))));
	toward = mix(toward, second, shoe.mul(max(sole, laces)));
	toShade = toShade.add(shoe.mul(max(sole, laces)));
	ink = ink.add(shoe.mul(line(p.y.add(0.058), 0.003)).mul(0.5));

	// Trousers: the seams down each side, picked out; denim faded down the front of the thigh and at the knee.
	const legs = at(cut, CUT.legs);
	const sideSeam = line(p.z, 0.004);
	ink = ink.add(legs.mul(sideSeam).mul(0.4));
	const denim = at(slot, FABRICS.indexOf("denim"));
	const fadeFront = smoothstep(0.0, 0.07, p.z).mul(seed.mul(0.6).add(0.4));
	const whisker = bands(p.x.mul(0.6).add(p.y).div(0.025), 0.3, w.mul(0.5)).mul(smoothstep(-0.16, -0.06, p.y));
	lighten = lighten.add(legs.mul(denim).mul(fadeFront.mul(0.3).add(whisker.mul(fadeFront).mul(0.15))));

	// Folds: soft ridges down the cloth, crossed near the joints, each person's their own.
	const fold = feel.w.mul(float(1).sub(isHead));
	const fu = metric.x.div(0.085).add(sin(metric.y.div(0.31).add(seed.mul(20))).mul(1.6));
	const fv = metric.y.div(0.05).add(sin(metric.x.div(0.07)).mul(0.8));
	const slopeU = cos(fu.mul(6.283)).mul(0.22);
	const slopeV = cos(fv.mul(6.283))
		.mul(0.12)
		.mul(smoothstep(0.75, 0.95, sin(fv.mul(1.3).add(seed.mul(9)))));
	const foldSlope = vec2(slopeU, slopeV).mul(fold);
	// (Folds shade the hollows a little, too.)
	const hollow = sin(fu.mul(6.283)).mul(-0.04).mul(fold);

	// The fabric's own colour, roughness and relief.
	const shade: F = detail.z.sub(0.5).mul(varies).mul(2).mul(weave);
	const pits: F = mix(float(1).sub(cavities), float(1), detail.x);
	// (The pits stay as dark however far off: the map's coarsest level is their average.)
	const grain = float(1).add(shade).mul(pits).add(hollow);
	let albedo: V3 = mix(color, toward, toShade.clamp(0, 1)).mul(grain);
	albedo = albedo.mul(float(1).sub(ink.clamp(0, 0.9))).mul(headShade);
	albedo = mix(albedo, albedo.mul(vec3(1.45, 1.55, 1.7)).add(vec3(0.03, 0.035, 0.045)), lighten.clamp(0, 1));
	// Cloth's fuzz catches the light along its edges.
	const view = positionView.normalize().negate();
	const edge = float(1).sub(abs(normalView.dot(view)).clamp(0, 1));
	albedo = albedo.mul(float(1).add(edge.mul(edge).mul(edge).mul(feel.z).mul(1.6)));
	m.colorNode = vec4(albedo, 1);
	// A phone's screen: a steady glow, toward whoever's holding it.
	const glass = max(abs(p.x).sub(0.034), abs(p.y).sub(0.07));
	const lit = at(cut, CUT.phone)
		.mul(step(0.5, normalGeometry.z.negate()))
		.mul(float(1).sub(smoothstep(-0.001, 0.001, glass)));
	m.emissiveNode = vec3(0.62, 0.74, 0.92).mul(lit).mul(SCREEN);
	// (Sole, laces, a beard and the like keep the fabric's roughness; lips and eyes a little glossier.)
	const rough: F = mix(feel.x, feel.y, mix(float(0.5), detail.y, weave));
	m.roughnessNode = rough.sub(face.mul(lips.add(iris).mul(0.25))).clamp(0.05, 1);

	// The relief: the map's, and the folds', in the frame the texture coordinates run in across the screen.
	const bent = vec3(tangent.xy.mul(relief).mul(weave).add(foldSlope), tangent.z);
	m.normalNode = acrossScreen(metric, bent);
	return m;
}

/**
 * A normal bent by `bent` (in the frame of `coord`), the frame worked out from how `coord` and the point run across
 * the screen (as `surfaces.ts` does for `object` mapping): a crowd mesh's points have been moved to each person's
 * place before the material sees them.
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
