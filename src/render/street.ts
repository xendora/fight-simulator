import {
	attribute,
	cameraPosition,
	cameraViewMatrix,
	clamp,
	color,
	dot,
	float,
	fwidth,
	int,
	ivec2,
	materialColor,
	max,
	min,
	mix,
	normalWorld,
	positionWorld,
	reflect,
	smoothstep,
	step,
	texture,
	textureLoad,
	uint,
	uniformArray,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { PAVING, Paving, SALT } from "../anim/paving";
import type { CityDef } from "../content/city";
import { floorCellNodes, floorDrawn, onFloor } from "./floorDamageNodes";
import { muted } from "./look";
import { layTexture, ODD_SETTS, pavementRows, STONE_TONE, streetColours, streetMask } from "./streetPaint";
import { surface, surfaceNodes } from "./surfaces";
import { stoneDamage } from "./tileDamage";
import { LAMP, lampLight, WEATHER } from "./weather";

/**
 * The materials of the street in the gritty look (physically based): the
 * ground, and the wet asphalt beyond the block.
 *
 * The ground is one material, one shader program, for the whole block. The
 * painted layout (`streetPaint.ts`) says what colour each place is, what it
 * is made of and how wet and worn; the shader works out which stone each
 * point is on by the sums of `src/anim/paving.ts` (`stoneOf`): granite setts
 * on the roads, concrete flags on the pavements, the plaza's big slabs and
 * the long kerb stones, each stone its own tone, lean and grain, with its
 * joints, its rounded or chamfered edges, and whatever has happened to it
 * (`stoneDamage`). Tiling surfaces laid in world space give each kind its
 * grain and gloss, so it is sharp close up; further off, what's finer than a
 * pixel fades to its average, so nothing shimmers. Where the mask says it's
 * wet, water lies in the joints and puddles lie flat, dark and glossy. Broken
 * ground (a crater) is bare earth and broken stone.
 */

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;

/** Bare earth and broken concrete, where the ground has been broken. */
const EARTH = new THREE.Color(0x433a2f);
const CRUSHED = new THREE.Color(0x6e6a62);
/** The sand and grit setts are jointed with, and the sand everything is bedded on. */
const GRIT = new THREE.Color(0x3d3a35);
const BED = new THREE.Color(0x6b6252);
/** The sharp sand setts are bedded on: paler than the granite, so a sett gone shows (and does at night). */
const SAND = new THREE.Color(0x857a66);
/** A fresh break in stone: paler than its weathered face (granite's crystals, concrete's aggregate). */
const CHIP = new THREE.Color(0x9a958c);
/**
 * At night (`WEATHER.lamps` well up): how much more of what light there is the setts and broken earth give back
 * (the city's own light, its windows and signs and the glow over it, that the sky's light leaves out), so the
 * road reads as a road and a hole in it as a hole, not both as one void; how much the street lamps' light glints
 * off the stones' tops, dry and wet; and how much wet or polished stone mirrors the city's glow (`CITY_GLOW`).
 * Measured on the chase camera's picture, the road went from 9 to 17 of 255 by night (the flags beside it 54) and
 * from 5 to 13 in the rain, with the night's share of near-black hardly moved.
 */
const NIGHT = { setts: 1.35, earth: 0.7, glint: 0.9, wetGlint: 1.6, sheen: 0.6 };
/**
 * The city's light low in the sky at night (its lit windows and signs, the glow over it), as wet or polished stone
 * mirrors it: the sky's own picture of it (the environment) is only the sky, near black.
 */
const CITY_GLOW = new THREE.Color(0x7a6e62);
/** How much sooner water stands in the joints (and cracks) than on the stones, as a share of the mask's wetness. */
const WATER = { joints: 0.09 };
/** The soot of a blast on the ground: its colour, and how much of the stone under it the thickest hides. */
const SOOT = { color: new THREE.Color(0x15130f), most: 0.9 };
/** Granite's grain: metres a tile covers. Concrete's for the flags, and for the plaza's stone. */
const GRANITE_TILE = 0.5;
const FLAG_TILE = 1.2;
const PLAZA_TILE = 1.6;

/**
 * A steady number in 0..1 for `n`: `hash` in src/anim/paving.ts, step for step, so a stone here is the
 * stone there (for the same 32-bit input).
 */
export function hashNode(n: F): F {
	let p = n.mul(0.1031).fract();
	p = p.mul(p.add(33.33));
	p = p.mul(p.add(p));
	return p.fract();
}

/**
 * `stoneHash` in src/anim/paving.ts, bit for bit: two whole numbers (as floats, within ±4000) and a salt,
 * through integer arithmetic only.
 */
export function stoneHashNode(a: F, b: F, salt: F | number): F {
	const u = (v: number) => uint(v);
	const s = typeof salt === "number" ? u(salt * 67108864) : uint(salt).mul(u(67108864));
	const n = uint(a.add(4096))
		.add(uint(b.add(4096)).mul(u(8192)))
		.add(s);
	const state = n.mul(u(747796405)).add(u(2891336453));
	const word = state
		.shiftRight(state.shiftRight(u(28)).add(u(4)))
		.bitXor(state)
		.mul(u(277803737));
	return float(word.shiftRight(u(22)).bitXor(word).shiftRight(u(8))).div(16777216);
}

/** The kinds' own numbers, as one sum over which kind a point is (each of `k` 0 or 1, one of them 1). */
interface Kinds {
	sett: F;
	flag: F;
	plaza: F;
	kerb: F;
	none: F;
}
const per = (k: Kinds, v: { sett: number; flag: number; plaza: number; kerb: number; none?: number }): F =>
	k.sett
		.mul(v.sett)
		.add(k.flag.mul(v.flag))
		.add(k.plaza.mul(v.plaza))
		.add(k.kerb.mul(v.kerb))
		.add(k.none.mul(v.none ?? v.flag));

/**
 * The street's material. With `dirt` (the colour a terrain's vertex colours
 * are pulled toward where it's broken), it reads how broken the ground is
 * from them; without, it's a flat street that never breaks.
 */
export function streetMaterial(city: CityDef, dirt: THREE.Color | null): THREE.MeshStandardNodeMaterial {
	const colours = streetColours(city);
	const mask = streetMask(city);
	const half = city.halfSize;
	const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
	m.name = "street";
	const p = positionWorld;
	const P = vec2(p.x, p.z);
	// (The sheets' rows run from −z to +z, and are flipped: v is 1 at −z.)
	const at = vec2(
		p.x.add(half).div(2 * half),
		float(half)
			.sub(p.z)
			.div(2 * half),
	);
	const paint = texture(colours, at).rgb;
	const zone = texture(mask, at);
	const wetness = zone.y;
	const polish = zone.w;

	// The block of the layout this is in: which way its setts are laid, and the pavements there (`layTexture`).
	const paving = new Paving(city);
	const blocks = PAVING.blocks;
	const blockSize = (2 * half) / blocks;
	const blockAt = P.add(half).div(blockSize);
	const cell = blockAt.floor().clamp(0, blocks - 1);
	const lay = textureLoad(layTexture(city, paving), ivec2(cell));
	const settZ = float(1).sub(lay.x.round());
	// Of each pavement (`Paving.kindAt`, `kerbAt`): whether the point is on it, how far in from its nearer edge each
	// way (x, z), where that edge is, and which way from it the road lies. (Worked out, not painted: a sheet's
	// texels, blended where two kerbs met, stood for other kerbs, and drew teeth across every corner.)
	const K = PAVING.kerb.width;
	const rows = uniformArray<"vec4">(pavementRows(paving), "vec4");
	const pavement = (number: F) => {
		const row = int(number.mul(255).add(0.5)).mul(2);
		const edges = rows.element(row);
		const low = P.sub(edges.xy);
		const high = edges.zw.sub(P);
		const inTo = min(low, high);
		const nearLow = step(low, high);
		const on = step(0, min(inTo.x, inTo.y));
		return {
			corner: edges.xy,
			flags: rows.element(row.add(1)),
			on,
			within: step(K, min(inTo.x, inTo.y)),
			inTo: mix(vec2(9, 9), inTo, on),
			edge: mix(edges.zw, edges.xy, nearLow),
			toward: nearLow.mul(-2).add(1),
		};
	};
	const last = pavement(lay.z);
	const other = pavement(lay.w);

	// What the ground is here: indoors by the mask, the plaza and the pavements by their own sums.
	const none = step(2.5, zone.x.mul(3));
	const ph = PAVING.plazaHalf;
	const plaza = step(P.x.abs(), ph).mul(step(P.y.abs(), ph)).mul(float(1).sub(none));
	const open = float(1).sub(none).sub(plaza);
	const flagged = max(last.within, other.within);
	const flag = flagged.mul(open);
	const kerb = max(last.on, other.on).sub(flagged).mul(open);
	const sett = float(1).sub(max(last.on, other.on)).mul(open);
	const k: Kinds = { sett, flag, plaza, kerb, none };
	const outdoor = float(1).sub(none);

	// A kerb: the nearer pavement's each way; it runs along x where it's within a kerb's width of an edge that does.
	const byOther = step(other.inTo, last.inTo);
	const kerbZ = step(K, min(last.inTo.y, other.inTo.y));
	const alongKerb = (v: V2) => mix(v.y, v.x, kerbZ);
	const roadEdge = alongKerb(mix(last.edge, other.edge, byOther));
	const toward = alongKerb(mix(last.toward, other.toward, byOther));
	const kerbMid = roadEdge.sub(toward.mul(K / 2));
	// The flags: the last pavement laid's that has the point within its kerbs, from its first corner (`flagLay`).
	const flagLay = mix(other.flags, last.flags, last.within);
	const flagFrom = mix(other.corner, last.corner, last.within).add(K);
	// One axis or the other: a sett laid along z, or a kerb running along z, has its sums along z.
	const swap = kerb.mul(kerbZ).add(sett.mul(settZ));

	// Which stone (`stoneOf`): courses across `b`, each stone `len` along `a` and moved along by `shift`.
	const a = mix(P.x, P.y, swap);
	const b = mix(P.y, P.x, swap);
	const S = PAVING.sett;
	const FLAG = PAVING.flag;
	const depth = per(k, { sett: S.course, flag: 0, plaza: PAVING.plaza.size, kerb: 1000, none: 1 }).add(
		flag.mul(flagLay.y),
	);
	const origin = plaza.mul(PAVING.origin);
	const originA = origin.add(flag.mul(flagFrom.x));
	const originB = origin.add(flag.mul(flagFrom.y));
	const fb = b.sub(originB).div(depth);
	const j = fb.floor();
	const courseSalt = settZ.mul(SALT.courseTurned - SALT.course).add(SALT.course);
	const course = (n: number) => stoneHashNode(j.mul(sett), float(n), courseSalt);
	const pick = course(0)
		.mul(S.lengths.length)
		.floor()
		.min(S.lengths.length - 1);
	const settLen = pick.mul(S.lengths[1] - S.lengths[0]).add(S.lengths[0]);
	const len = per(k, { sett: 0, flag: 0, plaza: PAVING.plaza.size, kerb: PAVING.kerb.length, none: 1 })
		.add(sett.mul(settLen))
		.add(flag.mul(flagLay.x));
	const oddRow = j.sub(j.div(2).floor().mul(2));
	const shift = sett.mul(settLen.mul(course(1).mul(0.5).add(0.25))).add(flag.mul(oddRow).mul(flagLay.x).mul(0.5));
	const fa = a.sub(originA).add(shift).div(len);
	const i = fa.floor();
	const u = fa.sub(i);
	// (A kerb across its band.)
	const v = mix(fb.sub(j), b.sub(kerbMid).div(K).add(0.5), kerb);
	const ca = i.add(0.5).mul(len).add(originA).sub(shift);
	const cb = mix(j.add(0.5).mul(depth).add(originB), kerbMid, kerb);
	const ha = len.mul(0.5);
	const hb = mix(depth.mul(0.5), float(K / 2), kerb);
	const idSalt = per(k, { sett: SALT.sett, flag: SALT.flag, plaza: SALT.plaza, kerb: SALT.kerb })
		.add(sett.mul(settZ).mul(SALT.settTurned - SALT.sett))
		.add(kerb.mul(kerbZ).mul(SALT.kerbAlongZ - SALT.kerb));
	const id = stoneHashNode(i.add(flag.mul(flagLay.z)), mix(j, kerbMid.mul(40).round(), kerb), idSalt);
	// How far from the stone's edge (metres).
	const eA = min(u, float(1).sub(u)).mul(len);
	const eB = min(v, float(1).sub(v)).mul(hb.mul(2));
	// (Corners rounded: setts' a good deal, as they're hewn, the rest a little.)
	const corner = per(k, { sett: 0.032, flag: 0.004, plaza: 0.006, kerb: 0.003 });
	const nearer = vec2(corner.sub(eA), corner.sub(eB));
	const edge = max(nearer.x, nearer.y)
		.greaterThan(0)
		.select(corner.sub(max(nearer, vec2(0, 0)).length()), min(eA, eB));

	const paved = {
		kind: per(k, { sett: 0, flag: 1, plaza: 2, kerb: 3, none: 4 }),
		centre: vec2(mix(ca, cb, swap), mix(cb, ca, swap)),
		half: vec2(mix(ha, hb, swap), mix(hb, ha, swap)),
		uv: vec2(mix(u, mix(v, float(0.5), kerb), swap), mix(mix(v, float(0.5), kerb), u, swap)),
		id,
		edge,
		at: P,
	};
	// (Indoors, the cell of the floor instead: see floorDamageNodes.ts.)
	const floorCell = floorCellNodes(city, P);
	const damage = stoneDamage(onFloor(paved, floorCell, none));
	const gone = damage.gone.mul(outdoor);
	const kept = float(1).sub(gone);

	// How much ground a pixel covers (metres): what's finer than that fades to its average. Each way on its
	// own (along the courses and across them), as at a glancing look one goes long before the other.
	const fw = fwidth(P);
	const pw = max(fw.x, fw.y).max(0.0001);
	// (From the ground's own slopes, not `a` and `b`'s, which jump where the stones turn: it dotted the kerbs' lines.)
	const pwA = mix(fw.x, fw.y, swap).max(0.0001);
	const pwB = mix(fw.y, fw.x, swap).max(0.0001);
	const footprint = pwA.mul(pwB).div(ha.mul(hb).mul(4));

	// The grain of each kind, each stone its own part of the tile (moved by its number). (Sampled plainly: where
	// the move jumps, at a stone's edge, a coarser map is picked for a pixel, but that's in its joint. Given the
	// unmoved coordinate's slope instead, the software renderer the browser tests use took 1.6 times as long.)
	const moved = vec2(id.mul(17.31), id.mul(7.37).fract().mul(11.13));
	const granite = surface("granite");
	const concrete = surface("concrete");
	const gCoord = P.div(GRANITE_TILE);
	const cTile = per(k, { sett: FLAG_TILE, flag: FLAG_TILE, plaza: PLAZA_TILE, kerb: FLAG_TILE });
	const cCoord = P.div(cTile);
	const gMoved = gCoord.add(moved.mul(kept));
	const cMoved = cCoord.add(moved.mul(outdoor));
	const gNormal = texture(granite.normal, gMoved).xyz.mul(2).sub(1);
	const gDetail = texture(granite.detail, gMoved);
	const cNormal = texture(concrete.normal, cMoved).xyz.mul(2).sub(1);
	const cDetail = texture(concrete.detail, cMoved);
	const stony = sett.add(kerb);
	const detail = mix(cDetail, gDetail, stony);
	const relief = per(k, { sett: 1, flag: 0.45, plaza: 0.3, kerb: 0.7, none: 0.2 });
	const grain = mix(cNormal.xy, gNormal.xy, stony).mul(relief);

	// The joints round each stone: sharp near, their average coverage far.
	const jw = per(k, { sett: S.joint, flag: FLAG.joint, plaza: PAVING.plaza.joint, kerb: PAVING.kerb.joint }).add(
		damage.gap,
	);
	// (A sett's outline is as rough as it was split: the joint wanders with the stone's grain.)
	const rag = gDetail.w.sub(0.5).mul(sett).mul(0.02);
	// Setts' joints fade early, as a few pixels a sett (a waffle of dark lines read as a grid from a few metres
	// off, where real setts read as a mottle). Slabs' joints are far apart, so they're kept, drawn at least half
	// a pixel wide (fainter the more that widens them), until a slab is only a few pixels.
	const crispOf = (w: F, h: F) =>
		mix(float(1).sub(smoothstep(h.mul(0.16), h.mul(0.5), w)), float(1).sub(smoothstep(0.007, 0.024, w)), sett);
	const crispA = crispOf(pwA, ha);
	const crispB = crispOf(pwB, hb);
	const inJoint = (e: F, w: F) => {
		const width = mix(max(jw, w.mul(0.5)), jw, sett);
		const strength = mix(jw.mul(2.5).div(width).min(1), float(1), sett);
		return float(1)
			.sub(smoothstep(width.sub(w.mul(0.75)), width.add(w.mul(0.75)), e.add(rag)))
			.mul(strength);
	};
	const jA = mix(jw.div(ha), inJoint(eA, pwA), crispA);
	const jB = mix(jw.div(hb), inJoint(eB, pwB), crispB);
	const rounded = inJoint(edge, pw).mul(crispA).mul(crispB);
	const sharpJoint = max(float(1).sub(float(1).sub(jA).mul(float(1).sub(jB))), rounded);
	// Where one kind meets another: the gutter between setts and kerb, the kerb and the flags, the plaza's edge.
	const plazaEdge = max(P.x.abs(), P.y.abs()).sub(ph).abs();
	// (And where setts laid one way meet setts laid the other: the seam is on a block's side, `layTexture`.)
	const bits = lay.y.mul(255).round();
	const bit = (k: number) => bits.div(k).floor().mod(2);
	const inBlock = blockAt.fract().mul(blockSize);
	const far = float(9);
	const turn = min(
		min(mix(far, inBlock.x, bit(1)), mix(far, float(blockSize).sub(inBlock.x), bit(2))),
		min(mix(far, inBlock.y, bit(4)), mix(far, float(blockSize).sub(inBlock.y), bit(8))),
	).add(float(1).sub(sett).mul(9));
	const meeting = min(plazaEdge, turn);
	const seam = float(1)
		.sub(smoothstep(float(0.006).sub(pw.mul(0.75)), pw.mul(0.75).add(0.006), meeting))
		.mul(float(1).sub(smoothstep(0.02, 0.05, pw)));
	const joint = max(sharpJoint, seam).mul(outdoor).mul(kept);

	// Each stone's shape: setts domed, the rest flat with a small chamfer, each leaning its own way a little.
	const radius = per(k, { sett: 0.03, flag: 0.006, plaza: 0.008, kerb: 0.008 });
	const relA = a.sub(ca);
	const relB = b.sub(cb);
	const dA = relA.abs().sub(ha.sub(radius)).div(radius).clamp(0, 1);
	const dB = relB.abs().sub(hb.sub(radius)).div(radius).clamp(0, 1).mul(float(1).sub(kerb));
	const steep = per(k, { sett: 0.65, flag: 1, plaza: 1, kerb: 1 });
	const crown = sett.mul(hashNode(id.add(0.53)).mul(0.2).add(0.14));
	// (Domes go by the pixel's size both ways together: one way alone, the stones' shading ran on in stripes.)
	const pwMean = pwA.mul(pwB).sqrt();
	const shaped = float(1).sub(smoothstep(radius.mul(0.3), radius.mul(0.9), pwMean));
	const lean = per(k, { sett: 0.1, flag: 0.03, plaza: 0.035, kerb: 0.02 }).mul(
		float(1).sub(smoothstep(0.15, 0.6, footprint)),
	);
	const tiltA = relA
		.sign()
		.mul(dA.mul(dA).mul(steep))
		.add(relA.div(ha).mul(crown))
		.mul(shaped)
		.add(hashNode(id.mul(91.7)).sub(0.5).mul(lean));
	const tiltB = relB
		.sign()
		.mul(dB.mul(dB).mul(steep))
		.add(relB.div(hb).mul(crown).mul(float(1).sub(kerb)))
		.mul(shaped)
		.add(hashNode(id.mul(53.3).add(0.1)).sub(0.5).mul(lean));
	// A kerb's edge on the road side is bevelled: the first few centimetres lean down to the gutter.
	const bevel = float(1)
		.sub(smoothstep(0.004, 0.035, b.sub(roadEdge).abs()))
		.mul(kerb)
		.mul(float(1).sub(smoothstep(0.03, 0.08, pw)))
		.mul(0.8);
	const shapeWorld: V2 = vec2(mix(tiltA, tiltB, swap), mix(tiltB, tiltA, swap))
		.mul(float(1).sub(joint))
		.mul(kept)
		.add(vec2(kerbZ.mul(toward), float(1).sub(kerbZ).mul(toward)).mul(bevel))
		.add(damage.tilt);

	// How much it's night (the lamps lit; by evening hardly at all, by day not).
	const night = smoothstep(0.4, 1, WEATHER.lamps);
	// Colour: each stone its own tone and a little its own hue, its grain, darker in pits; worn setts darker.
	const tones = float(1).sub(smoothstep(0.15, 0.6, footprint));
	const tone = hashNode(id.add(0.31)).sub(0.5).mul(per(k, STONE_TONE)).mul(tones).add(1);
	// (A few setts are another granite: warmer, pinker; a few darker.)
	// (Setts aren't all of one quarry: here and there a paler one, a warmer one, a darker one.)
	const quarry = hashNode(id.add(0.13));
	const pale = sett.mul(step(ODD_SETTS.pale, quarry));
	const odd = sett.mul(step(0.74, quarry)).mul(float(1).sub(pale));
	const dark = sett.mul(float(1).sub(step(ODD_SETTS.dark, quarry)));
	const hue = hashNode(id.add(0.77))
		.sub(0.5)
		.mul(per(k, { sett: 0.16, flag: 0.03, plaza: 0.14, kerb: 0.06 }))
		.add(odd.mul(0.16))
		.add(pale.mul(0.05))
		.mul(tones);
	const tint = vec3(hue.add(1), hue.mul(0.25).add(1), float(1).sub(hue));
	const varies = per(k, { sett: 0.6, flag: 0.16, plaza: 0.22, kerb: 0.5, none: 0.06 });
	const pits = per(k, { sett: 0.45, flag: 0.4, plaza: 0.35, kerb: 0.4, none: 0.1 });
	const grainColour = float(1)
		.add(detail.z.sub(0.5).mul(varies).mul(2))
		.mul(mix(float(1).sub(pits), float(1), detail.x));
	const worn = sett.mul(polish);
	// The plaza's stone was laid down in beds: faint bands across each slab, each its own way, and thin dark seams.
	const bedding = vec2(id.mul(6.283).cos(), id.mul(6.283).sin());
	const across = P.dot(bedding).mul(9).add(cDetail.w.mul(4));
	const seams = smoothstep(0.96, 1, across.mul(4.3).sin()).mul(float(1).sub(smoothstep(0.01, 0.03, pw)));
	const bands = across.sin().mul(0.07).sub(seams.mul(0.16)).mul(plaza).add(1);
	const stone = paint
		.mul(tint)
		.mul(tone.mul(grainColour).mul(bands))
		.mul(
			float(1).sub(worn.mul(0.1)).sub(dark.mul(tones).mul(ODD_SETTS.darker)).add(pale.mul(tones).mul(ODD_SETTS.paler)),
		)
		// (At night the setts give back more of what light there is: see `NIGHT`. Not their joints.)
		.mul(sett.mul(night).mul(NIGHT.setts).add(1));
	// The joints: setts' with sand and grit, dark and coarse; the others' a thin dark line.
	const grit = mix(color(GRIT), paint.mul(0.5), 0.5).mul(gDetail.z.mul(0.6).add(0.7));
	const jointColour = mix(paint.mul(0.42), grit, sett);
	let colour = mix(stone, jointColour, joint);
	let rough = mix(
		per(k, { sett: 0.64, flag: 0.74, plaza: 0.62, kerb: 0.58, none: 0.55 }),
		per(k, { sett: 0.9, flag: 0.96, plaza: 0.9, kerb: 0.88, none: 0.6 }),
		detail.y,
	).mul(float(1).sub(worn.mul(0.15)));
	rough = mix(rough, float(0.97), joint);
	let ao: F = mix(float(1), per(k, { sett: 0.5, flag: 0.7, plaza: 0.72, kerb: 0.7 }), joint);

	// What's happened to it: a crack (dark, its edges chipped pale), the stone gone (its bed showing), a shade.
	const crackFar = float(1)
		.sub(smoothstep(0.02, 0.07, pw))
		.mul(0.6)
		.add(0.4);
	const crack = damage.crack.mul(crackFar).mul(outdoor);
	const open_ = smoothstep(0.5, 0.92, crack);
	const chipped = smoothstep(0.12, 0.5, crack)
		.mul(float(1).sub(open_))
		.mul(float(1).sub(sett.mul(0.35)));
	// (A sett's crack is a fine one: a sett splits, it doesn't open; what shows of it is its knocked-loose joints.)
	// Its lips are fresh stone, paler than the weathered face, so a crack reads by its edges as well as its dark.
	const lip = max(paint.mul(1.5), color(CHIP).mul(tone)).min(1);
	colour = mix(colour, lip, chipped.mul(0.6)).mul(float(1).sub(open_.mul(mix(float(0.85), float(0.45), sett))));
	rough = mix(rough, float(0.95), max(open_, chipped));
	ao = ao.mul(float(1).sub(open_.mul(0.5)));
	// (Setts go out in patches, so where one's gone its neighbours mostly are too: no shade at each one's edge.)
	const bedEdge = max(smoothstep(0, 0.045, edge), sett.mul(0.7));
	// The bed it was laid on: sharp sand and grit, darker toward the edges where the stones round it shade it.
	const bed = mix(color(BED), mix(color(SAND), color(GRIT), 0.2), sett)
		.mul(gDetail.z.mul(0.8).add(0.6))
		.mul(mix(float(0.75), float(1.15), cDetail.w))
		.mul(bedEdge.mul(0.45).add(0.55));
	colour = mix(colour, bed, gone).mul(damage.shade);
	rough = mix(rough, float(0.98), gone);
	ao = mix(ao, bedEdge.mul(0.5).add(0.45), gone);

	// (Indoors: the floor as painted, with only a little of the concrete's unevenness, and broken as its cell is.)
	const floor = floorDrawn(floorCell, damage, paint.mul(cDetail.z.sub(0.5).mul(0.12).add(1)), cDetail.w, P);
	colour = mix(colour, floor.colour, none);
	rough = mix(rough, floor.rough, none);
	ao = mix(ao, floor.ao, none);
	const N = normalWorld;
	const surfaceTilt = grain.mul(outdoor).mul(float(1).sub(joint.mul(sett).mul(0.4)));
	const bent = vec3(
		N.x.add(surfaceTilt.x).add(shapeWorld.x.mul(outdoor)).add(floor.tilt.x.mul(none)),
		N.y,
		N.z.add(surfaceTilt.y).add(shapeWorld.y.mul(outdoor)).add(floor.tilt.y.mul(none)),
	).normalize();
	// (Worked out in the world, and turned to the view once at the end: the lamps' light needs it in the world.)
	let normal: V3 = bent;

	// Water stands in the low places: the mask's wet patches and gutters, in the joints and cracks a little before
	// it's over the stones, round the setts' domes before over them, its edge following the grain.
	// (Only a little before: with a long head start, joints ran black round dry setts for a metre about each puddle,
	// and it read as torn-up road, not water. Nor joint by joint where they're only sharp one way, at a glancing
	// look, which made stripes of it; and far off, where the domes fade, by their average.)
	const dome = mix(float(0.4), max(dA, dB), shaped).mul(sett);
	const coverage = float(1).sub(
		float(1)
			.sub(jw.div(ha))
			.mul(float(1).sub(jw.div(hb))),
	);
	const lowJoint = mix(joint, mix(coverage, joint, min(crispA, crispB)), sett);
	const level = wetness
		.add(detail.w.sub(0.5).mul(per(k, { sett: 0.05, flag: 0.3, plaza: 0.3, kerb: 0.2 })))
		.add(lowJoint.mul(WATER.joints))
		.add(open_.mul(WATER.joints))
		.add(dome.mul(0.1))
		.sub(sett.mul(0.03));
	// (Rained on, the water stands in far more of the low places, and the rest of it is dark with the wet.)
	const sink = WEATHER.wet.mul(0.16);
	const lo = float(0.5).sub(sink);
	// The surface goes flat before it goes glossy, so a puddle's edge never catches the sky as a bright rim.
	let still = smoothstep(lo.sub(0.06), lo.add(0.01), level).mul(outdoor);
	let puddle = smoothstep(lo, lo.add(0.07), level).mul(outdoor);
	let damp = max(smoothstep(0.12, 0.5, level), WEATHER.wet.mul(0.9)).mul(outdoor);

	if (dirt) {
		// Broken ground: bare earth with lumps of broken stone through it, dry and rough.
		const pulled = float(1).sub(attribute<"vec3">("color", "vec3").x);
		const broken = clamp(pulled.div(1 - dirt.r), 0, 1);
		const lumps = smoothstep(0.52, 0.6, cDetail.w.add(gDetail.z.sub(0.5).mul(0.6)));
		// (At night it gives back more of what light there is, as the setts do: a hole isn't a void.)
		const earth = mix(color(EARTH), color(CRUSHED).mul(cDetail.z.mul(0.5).add(0.75)), lumps).mul(
			night.mul(NIGHT.earth).add(1),
		);
		colour = mix(colour, earth, broken);
		rough = mix(rough, float(0.97), broken);
		normal = mix(normal, vec3(N.x.add(cNormal.x), N.y, N.z.add(cNormal.y)), broken).normalize();
		ao = mix(ao, float(1), broken);
		still = still.mul(float(1).sub(broken));
		puddle = puddle.mul(float(1).sub(broken));
		damp = damp.mul(float(1).sub(broken));

		// Soot, where something blew up (see `Terrain.burn`): black and matt, ragged where it thins, more of it in
		// the grain and the joints than on top of the stones, so the paving still shows through it.
		const burnt = float(1).sub(attribute<"vec3">("color", "vec3").y);
		const caught = cDetail.w.sub(0.5).mul(0.5).add(gDetail.z.sub(0.5).mul(0.35)).add(joint.mul(0.12));
		const soot = smoothstep(0.1, 0.72, burnt.add(caught))
			.mul(smoothstep(0.01, 0.12, burnt))
			.mul(SOOT.most);
		colour = mix(colour, color(SOOT.color).mul(night.mul(NIGHT.earth).add(1)), soot);
		rough = mix(rough, float(0.96), soot);
		puddle = puddle.mul(float(1).sub(soot));
	}

	// Wet: darker, and glossy with the water on it. A puddle: darker still, a darker band of wet at its edge, and
	// its sky only what the water's angle gives it (held down, so in shade it doesn't read as a pale patch).
	// (The setts' joints are dark as it is: no darker under it, so they don't show through as a grid.)
	const rim = still.mul(float(1).sub(puddle));
	const under = joint.mul(sett).mul(0.4).add(0.45);
	colour = colour
		.mul(mix(float(1), mix(float(0.8), float(0.62), WEATHER.wet), damp))
		.mul(float(1).sub(rim.mul(0.3)))
		.mul(mix(float(1), under, puddle));
	rough = mix(rough, rough.mul(mix(float(0.75), float(0.28), WEATHER.wet)), damp);
	rough = mix(rough, float(0.05), puddle);
	normal = mix(normal, N, still).normalize();
	ao = ao.mul(mix(float(1), float(0.5), puddle));
	m.colorNode = vec4(colour, 1);
	m.roughnessNode = rough;
	m.normalNode = cameraViewMatrix.mul(vec4(normal, 0)).xyz.normalize();
	m.aoNode = ao;

	// Lit, a street lamp's light lies in a pool on the ground under it (out of doors: none in through the walls),
	// coming from the lamp: each sett's dome lit on the lamp's side and shaded on the other, a stone tipped by a
	// blow lit or shaded by which way it leans, and a glint off the stones' tops (sharp and bright on wet stone, a
	// lamp's long reflection in a puddle). As bright as before on flat ground: the shape only moves it about.
	const lamp = lampLight();
	const L = lamp.from;
	const facing = dot(normal, L).max(0);
	const toLamp = facing.div(L.y.max(0.25)).min(1.8);
	const view = cameraPosition.sub(positionWorld).normalize();
	const halfway = L.add(view).normalize();
	const r2 = rough.mul(rough);
	const sharpness = float(2).div(r2.mul(r2).max(0.004)).sub(2).clamp(2, 320);
	const fresnel = float(1).sub(dot(view, halfway).max(0)).pow(5).mul(0.96).add(0.04);
	const glint = dot(normal, halfway)
		.max(0)
		.pow(sharpness)
		.mul(sharpness.add(2).div(8))
		.mul(fresnel)
		.mul(toLamp)
		.mul(ao)
		.mul(mix(float(NIGHT.glint), float(NIGHT.wetGlint), damp));
	// At night wet or polished stone mirrors the city's glow, low over the roofs, where it faces into it: the far
	// road and each wet sett's rim toward the camera catch it, a dry one hardly at all.
	const mirrored = reflect(view.negate(), normal);
	const low = float(1).sub(smoothstep(0.04, 0.5, mirrored.y));
	const grazing = float(1).sub(dot(normal, view).max(0)).pow(5).mul(0.96).add(0.04);
	const glossy = float(1).sub(smoothstep(0.2, 0.7, rough));
	// (Most on the setts' domes; the flat slabs' and a puddle's would be one bright sheet.)
	const mirrors = per(k, { sett: 1, flag: 0.45, plaza: 0.45, kerb: 0.7, none: 0 }).mul(float(1).sub(puddle.mul(0.6)));
	const sheen = color(CITY_GLOW).mul(low.mul(grazing).mul(glossy).mul(ao).mul(mirrors).mul(night).mul(NIGHT.sheen));
	m.emissiveNode = colour
		.mul(toLamp)
		.add(glint)
		.mul(color(LAMP.color))
		.mul(lamp.pool.mul(outdoor).mul(LAMP.strength))
		.add(sheen);
	return m;
}

/** Dark wet asphalt, for the streets beyond the block. */
export function beyondMaterial(): THREE.MeshStandardNodeMaterial {
	const m = new THREE.MeshStandardNodeMaterial({ color: 0x24231f, roughness: 0.4, metalness: 0 });
	m.name = "beyond";
	const a = surfaceNodes("asphalt", {
		mapping: "world",
		tile: 2,
		macro: true,
		roughness: [0.14, 0.55],
		variation: 0.35,
		cavity: 0.5,
	});
	m.colorNode = vec4(materialColor.rgb.mul(a.color), 1);
	m.roughnessNode = a.roughness;
	m.normalNode = a.normal;
	return m;
}

/** Broken paving lying round a crater: lumps of concrete, lit. */
export function rubbleMaterial(tint: number = muted(0x75716b)): THREE.MeshStandardNodeMaterial {
	const m = new THREE.MeshStandardNodeMaterial({ color: tint, roughness: 0.9, metalness: 0 });
	m.name = "crater rubble";
	const c = surfaceNodes("concrete", {
		mapping: "world",
		tile: 0.6,
		roughness: [0.75, 0.98],
		variation: 0.45,
		cavity: 0.7,
	});
	m.colorNode = vec4(materialColor.rgb.mul(c.color), 1);
	m.roughnessNode = c.roughness;
	m.normalNode = c.normal;
	return m;
}

/**
 * The cracks in broken ground (the gritty look): what concrete and tarmac do
 * under a blow. Fine, jagged cracks running out from the hole, each thinner
 * and fainter as it goes and some forking, broken rings of cracks round it
 * where the surface has split into pieces, the edges of the cracks chipped
 * pale, and the middle crushed dark. Painted once (512 px across a patch).
 */
export function groundCracks(): THREE.CanvasTexture {
	const size = 512;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const c = size / 2;
	let seed = 19;
	const rand = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	// Crushed and dirty in the middle, fading out well inside the patch.
	const shade = g.createRadialGradient(c, c, 0, c, c, c * 0.8);
	shade.addColorStop(0, "rgba(22,20,17,0.7)");
	shade.addColorStop(0.45, "rgba(38,34,30,0.38)");
	shade.addColorStop(0.75, "rgba(55,50,44,0.12)");
	shade.addColorStop(1, "rgba(55,50,44,0)");
	g.fillStyle = shade;
	g.fillRect(0, 0, size, size);
	g.lineCap = "round";
	g.lineJoin = "round";
	/** A crack from (x, y) going `a`, for `steps` jagged steps of about `len`, thinning from `w`; it may fork. */
	const crack = (
		x: number,
		y: number,
		a: number,
		steps: number,
		len: number,
		w: number,
		alpha: number,
		forks: number,
	) => {
		for (let k = 0; k < steps; k++) {
			a += (rand() - 0.5) * 0.9;
			const step = len * (0.6 + rand() * 0.8);
			const nx = x + Math.cos(a) * step;
			const ny = y + Math.sin(a) * step;
			const fade = 1 - k / steps;
			// The chipped edge, pale, beside the crack; then the crack, dark.
			g.strokeStyle = `rgba(205,196,182,${0.16 * fade})`;
			g.lineWidth = w * fade + 1.6;
			g.beginPath();
			g.moveTo(x + 1, y + 1);
			g.lineTo(nx + 1, ny + 1);
			g.stroke();
			g.strokeStyle = `rgba(12,11,9,${alpha * (0.35 + 0.65 * fade)})`;
			g.lineWidth = Math.max(0.6, w * fade);
			g.beginPath();
			g.moveTo(x, y);
			g.lineTo(nx, ny);
			g.stroke();
			if (forks > 0 && k > 0 && rand() < 0.3) {
				crack(
					nx,
					ny,
					a + (rand() > 0.5 ? 1 : -1) * (0.5 + rand() * 0.6),
					steps - k - 1,
					len * 0.8,
					w * fade * 0.6,
					alpha * 0.8,
					forks - 1,
				);
			}
			x = nx;
			y = ny;
		}
	};
	// Running out from the hole: a few long ones, more short ones.
	const n = 13;
	for (let i = 0; i < n; i++) {
		const a = (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.5;
		const r = c * (0.12 + rand() * 0.1);
		const long = rand() < 0.45;
		crack(c + Math.cos(a) * r, c + Math.sin(a) * r, a, long ? 9 : 4 + Math.floor(rand() * 3), c * 0.085, 2.6, 0.85, 2);
	}
	// Broken rings round the hole: arcs of crack, here and there, where the surface split into pieces.
	for (const [ring, pieces] of [
		[0.3, 5],
		[0.48, 4],
	] as const) {
		for (let k = 0; k < pieces; k++) {
			const from = rand() * Math.PI * 2;
			const span = 0.4 + rand() * 0.7;
			const r0 = c * ring * (0.9 + rand() * 0.2);
			g.strokeStyle = `rgba(14,12,10,${0.55 + rand() * 0.25})`;
			g.lineWidth = 1.2 + rand() * 0.9;
			g.beginPath();
			for (let t = 0; t <= 8; t++) {
				const a = from + (span * t) / 8;
				const r = r0 * (1 + (rand() - 0.5) * 0.08);
				const x = c + Math.cos(a) * r;
				const y = c + Math.sin(a) * r;
				if (t === 0) g.moveTo(x, y);
				else g.lineTo(x, y);
			}
			g.stroke();
		}
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}

/** The cracked patch laid over a crater or a dent, lit (its meshes need normals). */
export function crackMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
	return new THREE.MeshStandardMaterial({
		map,
		color: 0xd8d2c8,
		roughness: 0.95,
		metalness: 0,
		transparent: true,
		depthWrite: false,
		side: THREE.DoubleSide,
		polygonOffset: true,
		polygonOffsetFactor: -2,
	});
}
