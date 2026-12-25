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
	normalGeometry,
	normalWorld,
	positionGeometry,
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
import { KERB } from "../anim/kerbs";
import { PAVING, Paving, SALT } from "../anim/paving";
import type { CityDef } from "../content/city";
import { DUST } from "../content/dust";
import { RELAID } from "../content/streetMarks";
import { floorCellNodes, floorDrawn, groundFloor, groundFloorLight, onFloor } from "./floorDamageNodes";
import { insetNodes } from "./streetInsets";
import {
	INLAY_COLOURS,
	layTexture,
	MARKED_TONE,
	ODD_SETTS,
	PAVING_COLOURS,
	STONE_HUE,
	STONE_TONE,
	streetColours,
	streetMask,
	streetRows,
	WARM_SETTS,
} from "./streetPaint";
import { surface, surfaceNodes } from "./surfaces";
import { bite, PAST, stageAt, stoneDamage } from "./tileDamage";
import { beaconWash, LAMP, lampLight, searchWash, WEATHER } from "./weather";
import { asStreet, MIRROR } from "./wetMirror";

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
 * (`stoneDamage`), its edges broken where the stone beside it has gone. Some
 * of the setts are a marking's, of a paler stone, and here and there a cover
 * or a grate is let in (src/content/streetMarks.ts).
 * Tiling surfaces laid in world space give each kind its grain and gloss, so
 * it is sharp close up; further off, what's finer than a pixel fades to its
 * average, so nothing shimmers. Where the mask says it's wet, water lies in
 * the joints and puddles lie flat, dark and glossy. Broken ground (a crater)
 * is bare earth and broken stone. Slabs out of their beds are drawn by the
 * same sums (`pavingMaterial`).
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
 * At night (`WEATHER.lamps` well up): how much more of what light there is the setts (a marking's among them) and
 * broken earth give back (the city's own light, its windows and signs and the glow over it, that the sky's light
 * leaves out), so the road reads as a road and a hole in it as a hole, not both as one void; how much the street lamps'
 * light glints off the stones' tops, dry and wet; and how much wet or polished stone mirrors the city's glow
 * (`CITY_GLOW`). Measured on the chase camera's picture, the road went from 9 to 17 of 255 by night (the flags beside
 * it 54) and from 5 to 13 in the rain, with the night's share of near-black hardly moved.
 */
const NIGHT = { setts: 1.35, marked: 1, earth: 0.7, glint: 0.9, wetGlint: 1.6, sheen: 0.6 };
/**
 * The city's light low in the sky at night (its lit windows and signs, the glow over it), as wet or polished stone
 * mirrors it: the sky's own picture of it (the environment) is only the sky, near black.
 */
const CITY_GLOW = new THREE.Color(0x7a6e62);
/** How much sooner water stands in the joints (and cracks) than on the stones, as a share of the mask's wetness. */
const WATER = { joints: 0.09 };
/** The soot of a blast on the ground: its colour, and how much of the stone under it the thickest hides. */
const SOOT = { color: new THREE.Color(0x15130f), most: 0.9 };
/**
 * Round a hole. The edge of a stone left standing is broken where its neighbour has gone (`bite`: all of it where that's
 * out of its bed, a share where it's only in pieces): the outermost of that is gone altogether (`lost`, a share of it),
 * the rest a rough face leaning into the hole (`lean`). A corner with nothing on either side of it is knocked off, so far
 * across (metres). And the sides of a hole keep the light off its bed for so far (metres), leaving it this dark there.
 */
const BROKEN = { shattered: 0.45, lost: 0.32, lean: 0.95, corner: [0.05, 0.13] } as const;
/** A slab out of its bed is only chipped here and there round its edges: a bite, less this (metres). */
const HERE_AND_THERE = 0.021;
const HOLE = { reach: { sett: 0.1, flag: 0.12, plaza: 0.17, kerb: 0.14, cover: 0.05 }, dark: 0.3 } as const;
/**
 * What the fight leaves lying on the stones (see src/anim/stains.ts): the dust of what's come down, as pale as this
 * share of itself in the air (it lies thin) and hiding so much of them at its thickest; and oil.
 */
const DUSTY = { pale: 0.62, most: 0.86 };
const OIL = { color: new THREE.Color(0x0c0b0a), rough: 0.16, most: 0.94 };
/** How much of a kerb stone's colour the road's dirt has at the foot of its face. */
const KERB_GRIME = 0.45;
/**
 * Under a cover: the mouth of the shaft, this wide a rim of its mortar round it (metres). Under a round one (`lid`: how
 * far out it went, and its iron frame's edge, as shares of the whole), the frame's still there, and across the shaft is
 * the grid they put under them, for whoever puts a foot in it: bars so far apart and so wide.
 */
const SHAFT = {
	color: new THREE.Color(0x100f0d),
	rim: 0.035,
	lid: [0.885, 0.965],
	frame: new THREE.Color(0x4a443d),
	grid: { every: 0.105, wide: 0.011, color: new THREE.Color(0x3b2f25) },
} as const;
/**
 * What's seen of a shaft with its cover off, `uv` of the way across the cover's place and `half` its size each way: the
 * dark, and under a round one (`round`) its iron frame and the grid (`pw`: how much ground a pixel covers).
 */
function shaftUnder(uv: V2, half: V2, round: F, pw: F): V3 {
	const { lid, grid } = SHAFT;
	const from = uv.sub(0.5).mul(2);
	const out = from.length();
	const soft = pw.div(half.x);
	const spot = from.mul(half);
	const bar = (along: F): F => {
		const off = along.div(grid.every).fract().sub(0.5).abs().mul(grid.every);
		return float(1).sub(smoothstep(float(grid.wide).sub(pw.mul(0.5)), float(grid.wide).add(pw.mul(0.5)), off));
	};
	// (From further off than its bars can be told apart, their average.)
	const bars = mix(
		max(bar(spot.x), bar(spot.y)),
		float((4 * grid.wide) / grid.every),
		smoothstep(0.2, 0.7, pw.div(grid.every)),
	);
	const inside = mix(color(SHAFT.color), color(grid.color), bars.mul(round));
	const past = (edge: number) => smoothstep(float(edge).sub(soft), float(edge).add(soft), out).mul(round);
	return mix(mix(inside, color(SHAFT.frame), past(lid[0])), color(GRIT), past(lid[1]));
}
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
	cover: F;
	none: F;
}
const per = (
	k: Kinds,
	v: { sett: number; flag: number; plaza: number; kerb: number; cover: number; none?: number },
): F =>
	k.sett
		.mul(v.sett)
		.add(k.flag.mul(v.flag))
		.add(k.plaza.mul(v.plaza))
		.add(k.kerb.mul(v.kerb))
		.add(k.cover.mul(v.cover))
		.add(k.none.mul(v.none ?? v.flag));

/** How much each kind's grain varies its colour, and how dark its pits are. */
const GRAIN = {
	varies: { sett: 0.6, flag: 0.16, plaza: 0.22, kerb: 0.5, cover: 0.35, none: 0.06 },
	pits: { sett: 0.45, flag: 0.4, plaza: 0.35, kerb: 0.4, cover: 0.3, none: 0.1 },
	/** How deep it is, lit. */
	relief: { sett: 1, flag: 0.45, plaza: 0.3, kerb: 0.7, cover: 0.3, none: 0.2 },
	/** How rough each is, from its smoothest to its roughest. */
	rough: [
		{ sett: 0.64, flag: 0.74, plaza: 0.62, kerb: 0.58, cover: 0.42, none: 0.55 },
		{ sett: 0.9, flag: 0.96, plaza: 0.9, kerb: 0.88, cover: 0.72, none: 0.6 },
	],
} as const;

/** Where on the painted sheets a point of the ground is. (Their rows run from −z to +z, flipped: v is 1 at −z.) */
const sheetAt = (P: V2, half: number): V2 =>
	vec2(
		P.x.add(half).div(2 * half),
		float(half)
			.sub(P.y)
			.div(2 * half),
	);

/** A stone's own part of its grain's tile: moved by its number. */
const grainOf = (id: F): V2 => vec2(id.mul(17.31), id.mul(7.37).fract().mul(11.13));

/** What a stone's grain does to its colour (`detail`: its surface's detail map). */
const grained = (k: Kinds, detail: THREE.Node<"vec4">): F =>
	float(1)
		.add(detail.z.sub(0.5).mul(per(k, GRAIN.varies)).mul(2))
		.mul(mix(float(1).sub(per(k, GRAIN.pits)), float(1), detail.x));

/**
 * The plaza's stone was laid down in beds: faint bands across each slab, each its own way, and thin dark seams (what's
 * added to its colour, as a share; `wander`: what the bands wander by, `pw` how much ground a pixel covers).
 */
function bedded(P: V2, id: F, wander: F, pw: F): F {
	const across = P.dot(vec2(id.mul(6.283).cos(), id.mul(6.283).sin()))
		.mul(9)
		.add(wander.mul(4));
	const seams = smoothstep(0.96, 1, across.mul(4.3).sin()).mul(float(1).sub(smoothstep(0.01, 0.03, pw)));
	return across.sin().mul(0.07).sub(seams.mul(0.16));
}

/** A fresh break in stone whose weathered face is `paint`: paler, and coarse with its grain (`grain`: 0..1). */
const freshly = (paint: V3, tone: F, grain: F): V3 =>
	max(paint.mul(1.28), color(CHIP).mul(tone)).min(0.9).mul(grain.mul(0.75).add(0.6));

/**
 * The light that paving gives back by night, on top of what the sun, the sky and the lamps' own two lights give it.
 *
 * Lit, a street lamp's light lies in a pool on the ground under it (`pool`: how much of it gets here, none in through
 * the walls), coming from the lamp: each sett's dome lit on the lamp's side and shaded on the other, a stone tipped by
 * a blow lit or shaded by which way it leans, and a glint off the stones' tops (sharp and bright on wet stone, a lamp's
 * long reflection in a puddle). As bright as before on flat ground: the shape only moves it about. (Less on a `broken`
 * edge, pale and leaning: square on to the lamp, one was a bright line drawn round a hole.)
 *
 * The police's lamps lay their own on it, plainly, as they turn (`beaconWash`), and their helicopter's searchlight the
 * same way (`searchWash`).
 *
 * And wet or polished stone mirrors the city's glow, low over the roofs, where it faces into it: the far road and each
 * wet sett's rim toward the camera catch it (`mirrors`: how much of it), a dry one hardly at all.
 */
function byNight(o: { colour: V3; normal: V3; rough: F; ao: F; damp: F; pool: F; broken: F; mirrors: F }): V3 {
	const { normal, rough, ao } = o;
	const lamp = lampLight();
	const L = lamp.from;
	const toLamp = dot(normal, L)
		.max(0)
		.div(L.y.max(0.25))
		.min(1.8)
		.mul(float(1).sub(o.broken.mul(0.5)));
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
		.mul(mix(float(NIGHT.glint), float(NIGHT.wetGlint), o.damp));
	const mirrored = reflect(view.negate(), normal);
	const low = float(1).sub(smoothstep(0.04, 0.5, mirrored.y));
	const grazing = float(1).sub(dot(normal, view).max(0)).pow(5).mul(0.96).add(0.04);
	const glossy = float(1).sub(smoothstep(0.2, 0.7, rough));
	const night = smoothstep(0.4, 1, WEATHER.lamps);
	const sheen = low.mul(grazing).mul(glossy).mul(ao).mul(o.mirrors).mul(night).mul(NIGHT.sheen);
	return o.colour
		.mul(toLamp)
		.add(glint)
		.mul(color(LAMP.color))
		.mul(lamp.pool.mul(o.pool).mul(LAMP.strength))
		.add(
			o.colour
				.mul(ao)
				.mul(o.pool)
				.mul(beaconWash().add(searchWash((to) => dot(normal, to).max(0)))),
		)
		.add(color(CITY_GLOW).mul(sheen));
}

/** How much of the city's glow each kind mirrors: most on the setts' domes; the flat slabs' would be one bright sheet. */
const MIRRORS = { sett: 1, flag: 0.45, plaza: 0.45, kerb: 0.7, cover: 0.6, none: 0 } as const;

/** What the wet multiplies a surface's colour and roughness by: how dark and how glossy it is (`damp`: how wet, 0..1). */
const wetted = (damp: F) => ({
	dark: mix(float(1), mix(float(0.8), float(0.62), WEATHER.wet), damp),
	gloss: mix(float(1), mix(float(0.75), float(0.28), WEATHER.wet), damp),
});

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
	const at = sheetAt(P, half);
	const painted = texture(colours, at).rgb;
	const zone = texture(mask, at);
	// What lies on it (`LAIN`): how thick the dust, how much of that is of brick, and how far into a pool of oil, and of
	// water, it is (a half is its edge). Water a fight has let out stands as the street's own does.
	const lain = dirt ? attribute<"vec4">("stains", "vec4") : vec4(0);
	const wetness = max(zone.y, lain.w);
	const polish = zone.w;

	// The block of the layout this is in: which way its setts are laid, and the pavements there, the marking and what's
	// let in (`layTexture`), each a row of `streetRows`.
	const paving = new Paving(city);
	const blocks = PAVING.blocks;
	const blockSize = (2 * half) / blocks;
	const blockAt = P.add(half).div(blockSize);
	const cell = blockAt.floor().clamp(0, blocks - 1);
	const lay = textureLoad(layTexture(city, paving), ivec2(cell)).mul(255).round();
	const letIn = lay.x.div(2).floor();
	const settZ = float(1).sub(lay.x.sub(letIn.mul(2)));
	// Of each pavement (`Paving.kindAt`, `kerbAt`): whether the point is on it, how far in from its nearer edge each
	// way (x, z), where that edge is, and which way from it the road lies. (Worked out, not painted: a sheet's
	// texels, blended where two kerbs met, stood for other kerbs, and drew teeth across every corner.)
	const K = PAVING.kerb.width;
	const told = streetRows(paving);
	const rows = uniformArray<"vec4">(told.rows, "vec4");
	const rowOf = (number: F, first = 0) => int(number.add(0.5)).mul(2).add(first);
	const pavement = (number: F) => {
		const row = rowOf(number);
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
	/** How far a spot is inside a rectangle (x0, z0, x1, z1), to its nearest edge: below nought, it's outside. */
	const insideBy = (r: THREE.Node<"vec4">, spot: V2): F => {
		const to = min(spot.sub(r.xy), r.zw.sub(spot));
		return min(to.x, to.y);
	};

	// What the ground is here: indoors by the mask, what's let in, the plaza and the pavements by their own sums.
	const none = step(2.5, zone.x.mul(3));
	const outdoor = float(1).sub(none);
	const insetAt = rows.element(rowOf(letIn, told.insets));
	const insetIs = rows.element(rowOf(letIn, told.insets).add(1));
	const inset = step(0, insideBy(insetAt, P)).mul(outdoor);
	const cover = inset.mul(step(0.5, insetIs.x));
	const blistered = inset.sub(cover);
	const ph = PAVING.plazaHalf;
	const laid = outdoor.sub(inset);
	const slabs = ph - K;
	const plaza = step(P.x.abs(), slabs).mul(step(P.y.abs(), slabs)).mul(laid);
	const open = laid.sub(plaza);
	// (Round its slabs the plaza has a kerb of its own, but where a pavement's flags go over it.)
	const ring = step(P.x.abs(), ph).mul(step(P.y.abs(), ph));
	const raised = max(max(last.on, other.on), ring);
	const flagged = max(last.within, other.within);
	const flag = flagged.mul(open).add(blistered);
	const kerb = raised.sub(flagged).mul(open);
	const sett = float(1).sub(raised).mul(open);
	const k: Kinds = { sett, flag, plaza, kerb, cover, none };

	// A kerb: the nearer pavement's each way, or the plaza's; it runs along x where it's within a kerb's width of an
	// edge that does.
	const byOther = step(other.inTo, last.inTo);
	const kerbZ = step(K, mix(min(last.inTo.y, other.inTo.y), float(ph).sub(P.y.abs()), ring));
	const alongKerb = (v: V2) => mix(v.y, v.x, kerbZ);
	const roadEdge = alongKerb(mix(mix(last.edge, other.edge, byOther), P.sign().mul(ph), ring));
	const toward = alongKerb(mix(mix(last.toward, other.toward, byOther), P.sign(), ring));
	const kerbMid = roadEdge.sub(toward.mul(K / 2));
	// (Its stones are really there: `KerbView`. How far down the face of one this is, how upright it is there, and the
	// way out from it, to the road.)
	const down = kerb.mul(p.y.negate().max(0));
	const upright = kerb.mul(float(1).sub(smoothstep(0.35, 0.9, normalWorld.y)));
	const outOver = vec2(kerbZ, float(1).sub(kerbZ)).mul(toward);
	// The flags: the last pavement laid's that has the point within its kerbs, from its first corner (`flagLay`); or
	// the stones of what's let in, from its own.
	const flagLay = mix(mix(other.flags, last.flags, last.within), vec4(insetIs.yzw, 0), inset);
	const flagFrom = mix(mix(other.corner, last.corner, last.within).add(K), insetAt.xy, inset);
	const flags = flag.add(cover);
	const cast = flag.mul(flagLay.w);
	// One axis or the other: a sett laid along z, or a kerb running along z, has its sums along z.
	const swap = kerb.mul(kerbZ).add(sett.mul(settZ));

	// Which stone (`stoneOf`): courses across `b`, each stone `len` along `a` and moved along by `shift`.
	const a = mix(P.x, P.y, swap);
	const b = mix(P.y, P.x, swap);
	const S = PAVING.sett;
	const FLAG = PAVING.flag;
	const depth = per(k, { sett: S.course, flag: 0, plaza: PAVING.plaza.size, kerb: 1000, cover: 0, none: 1 }).add(
		flags.mul(flagLay.y),
	);
	const origin = plaza.mul(PAVING.origin);
	const originA = origin.add(flags.mul(flagFrom.x));
	const originB = origin.add(flags.mul(flagFrom.y));
	const fb = b.sub(originB).div(depth);
	const j = fb.floor();
	const courseSalt = settZ.mul(SALT.courseTurned - SALT.course).add(SALT.course);
	const course = (n: number) => stoneHashNode(j.mul(sett), float(n), courseSalt);
	const pick = course(0)
		.mul(S.lengths.length)
		.floor()
		.min(S.lengths.length - 1);
	const settLen = pick.mul(S.lengths[1] - S.lengths[0]).add(S.lengths[0]);
	const len = per(k, { sett: 0, flag: 0, plaza: PAVING.plaza.size, kerb: PAVING.kerb.length, cover: 0, none: 1 })
		.add(sett.mul(settLen))
		.add(flags.mul(flagLay.x));
	const oddRow = j.sub(j.div(2).floor().mul(2));
	// (Every other row of flags is moved along by half of one: not those cast in a slab, nor what's let in.)
	const bonded = flag.sub(cast).sub(blistered);
	const shift = sett.mul(settLen.mul(course(1).mul(0.5).add(0.25))).add(bonded.mul(oddRow).mul(flagLay.x).mul(0.5));
	const fa = a.sub(originA).add(shift).div(len);
	const i = fa.floor();
	const u = fa.sub(i);
	// (A kerb across its band.)
	const v = mix(fb.sub(j), b.sub(kerbMid).div(K).add(0.5), kerb);
	const ca = i.add(0.5).mul(len).add(originA).sub(shift);
	const cb = mix(j.add(0.5).mul(depth).add(originB), kerbMid, kerb);
	const ha = len.mul(0.5);
	const hb = mix(depth.mul(0.5), float(K / 2), kerb);
	const idSalt = per(k, { sett: SALT.sett, flag: SALT.flag, plaza: SALT.plaza, kerb: SALT.kerb, cover: SALT.flag })
		.add(sett.mul(settZ).mul(SALT.settTurned - SALT.sett))
		.add(kerb.mul(kerbZ).mul(SALT.kerbAlongZ - SALT.kerb));
	const id = stoneHashNode(i.add(flags.mul(flagLay.z)), mix(j, kerbMid.mul(40).round(), kerb), idSalt);
	// The number its tone and its grain go by: its own, but for a stone of a slab cast in one, which has the slab's.
	const by = PAVING.cast.stones;
	const slabId = stoneHashNode(i.div(by).floor().add(flagLay.z).mul(cast), j.div(by).floor().mul(cast), SALT.cast);
	const own = mix(id, slabId, cast);
	// How far from the stone's edge (metres).
	const eA = min(u, float(1).sub(u)).mul(len);
	const eB = min(v, float(1).sub(v)).mul(hb.mul(2));
	// (Corners rounded: setts' a good deal, as they're hewn, the rest a little.)
	const corner = per(k, { sett: 0.032, flag: 0.004, plaza: 0.006, kerb: 0.003, cover: 0.006 });
	const nearer = vec2(corner.sub(eA), corner.sub(eB));
	const edge = max(nearer.x, nearer.y)
		.greaterThan(0)
		.select(corner.sub(max(nearer, vec2(0, 0)).length()), min(eA, eB));

	const centre = vec2(mix(ca, cb, swap), mix(cb, ca, swap));
	const paved = {
		kind: per(k, { sett: 0, flag: 1, plaza: 2, kerb: 3, cover: 5, none: 4 }),
		centre,
		half: vec2(mix(ha, hb, swap), mix(hb, ha, swap)),
		uv: vec2(mix(u, v, swap), mix(v, u, swap)),
		id,
		edge,
		at: P,
	};
	// (Indoors, the cell of the floor instead: see floorDamageNodes.ts.)
	const floorCell = floorCellNodes(city, P);
	const damage = stoneDamage(onFloor(paved, floorCell, none));

	// A marking's setts: every one whose middle is in its rectangle, near enough the edge where it's an outline, and in
	// one of its stripes; but for one in so many, relaid since (`Paving.markingOf`).
	const markNumber = lay.y.div(16).floor();
	const markAt = rows.element(rowOf(markNumber, told.markings));
	const markIs = rows.element(rowOf(markNumber, told.markings).add(1));
	const toEdge = insideBy(markAt, centre);
	const marked = sett
		.mul(step(0, toEdge))
		.mul(step(toEdge, markIs.y))
		.mul(step(centre.sub(markAt.xy).dot(markIs.zw).fract(), markIs.x.fract()))
		.mul(step(RELAID, hashNode(id.add(0.57))));
	const markColour = mix(color(INLAY_COLOURS.white), color(INLAY_COLOURS.ochre), step(1, markIs.x));
	// What it's of: its kind's stone as painted, or a marking's, under whatever has been spilt or trodden on it; or
	// what's let in there, with its picture.
	const plainSett = new THREE.Color(PAVING_COLOURS.sett);
	const spilt = painted.div(vec3(plainSett.r, plainSett.g, plainSett.b)).min(vec3(1.25));
	const letInColour = mix(color(INLAY_COLOURS.blisters), color(PAVING_COLOURS.cover), cover);
	const paint = mix(mix(painted, markColour.mul(spilt), marked), letInColour, inset);
	const picture = insetNodes(P, paved.uv, paved.half, insetIs.x, inset);

	// How much ground a pixel covers (metres): what's finer than that fades to its average. Each way on its
	// own (along the courses and across them), as at a glancing look one goes long before the other.
	const fw = fwidth(P);
	const pw = max(fw.x, fw.y).max(0.0001);
	// (From the ground's own slopes, not `a` and `b`'s, which jump where the stones turn: it dotted the kerbs' lines.)
	const pwA = mix(fw.x, fw.y, swap).max(0.0001);
	const pwB = mix(fw.y, fw.x, swap).max(0.0001);
	const footprint = pwA.mul(pwB).div(ha.mul(hb).mul(4));

	// The stones beside it, over its nearer edge each way: out of their beds, or only in pieces (`stageAt`).
	const sideA = step(0.5, u).mul(2).sub(1);
	const sideB = step(0.5, v).mul(2).sub(1);
	const outward = (alongA: F, alongB: F): V2 => vec2(mix(alongA, alongB, swap), mix(alongB, alongA, swap));
	const besideA = stageAt(P.add(outward(sideA.mul(eA.add(PAST)), float(0))));
	const besideB = stageAt(P.add(outward(float(0), sideB.mul(eB.add(PAST)))));
	const outA = step(2.5, besideA);
	const outB = step(2.5, besideB);
	// A slab's edge there is broken (a sett's isn't: a small hard block, it comes out whole or stays; nor is a cover's).
	// (Each edge has its own number, by the stone it's of and which side of it that is.)
	const slab = outdoor.sub(sett).sub(cover);
	// (A kerb stone's edge to the road is a real one, with nothing beside it but air.)
	const free = kerb.mul(step(0, sideB.mul(toward)));
	const brokenBy = (out: F, stage: F) => mix(step(1.5, stage).mul(BROKEN.shattered), float(1), out);
	const deepA = bite(b, id.add(sideA.mul(0.31))).mul(brokenBy(outA, besideA));
	const deepB = bite(a, id.add(sideB.mul(0.17)).add(0.5))
		.mul(brokenBy(outB, besideB))
		.mul(float(1).sub(free));
	const cornerOff = id
		.mul(53.7)
		.add(sideA.mul(0.21))
		.add(sideB.mul(0.37))
		.fract()
		.mul(BROKEN.corner[1] - BROKEN.corner[0])
		.add(BROKEN.corner[0])
		.mul(outA.mul(outB))
		.mul(float(1).sub(free));
	const acrossCorner = eA.add(eB).add(eA.sub(eB).mul(70).add(id.mul(31)).sin().mul(0.012));
	// (As sharp as the pixels allow, and fainter where it's finer than one.)
	const inside = (e: F, deep: F, w: F) =>
		float(1)
			.sub(smoothstep(deep.sub(w.mul(0.5)), deep.add(w.mul(0.5)), e))
			.mul(deep.div(w).min(1));
	const breakA = inside(eA, deepA, pwA).mul(slab);
	const breakB = inside(eB, deepB, pwB).mul(slab);
	const breakCorner = inside(acrossCorner, cornerOff, pw).mul(slab);
	const broken = max(max(breakA, breakB), breakCorner);
	const lost = max(
		max(inside(eA, deepA.mul(BROKEN.lost), pwA), inside(eB, deepB.mul(BROKEN.lost), pwB)),
		inside(acrossCorner, cornerOff.mul(0.55), pw),
	).mul(slab);
	const leaning = outward(
		sideA.mul(max(breakA, breakCorner.mul(0.7))),
		sideB.mul(max(breakB, breakCorner.mul(0.7))),
	).mul(BROKEN.lean);
	const gone = max(damage.gone.mul(outdoor), lost);
	const kept = float(1).sub(gone);

	// The grain of each kind, each stone its own part of the tile (moved by its number). (Sampled plainly: where
	// the move jumps, at a stone's edge, a coarser map is picked for a pixel, but that's in its joint. Given the
	// unmoved coordinate's slope instead, the software renderer the browser tests use took 1.6 times as long.)
	const moved = grainOf(own);
	const granite = surface("granite");
	const concrete = surface("concrete");
	// (Down a kerb stone's face it goes on as it was over the top of it.)
	const gCoord = P.add(outOver.mul(down)).div(GRANITE_TILE);
	const cTile = plaza.mul(PLAZA_TILE - FLAG_TILE).add(FLAG_TILE);
	const cCoord = P.div(cTile);
	const gMoved = gCoord.add(moved.mul(kept));
	const cMoved = cCoord.add(moved.mul(outdoor));
	const gNormal = texture(granite.normal, gMoved).xyz.mul(2).sub(1);
	const gDetail = texture(granite.detail, gMoved);
	const cNormal = texture(concrete.normal, cMoved).xyz.mul(2).sub(1);
	const cDetail = texture(concrete.detail, cMoved);
	const stony = sett.add(kerb);
	const detail = mix(cDetail, gDetail, stony);
	const relief = per(k, GRAIN.relief);
	const grain = mix(cNormal.xy, gNormal.xy, stony).mul(relief);

	// The joints round each stone: sharp near, their average coverage far. (A cover's are its frame's: in its picture.
	// Cast in a slab, there are none between its stones till they've come apart, and wide ones, run with tar, round
	// it: the nearer edge each way is the slab's if the count of stones up to there is a whole number of slabs.)
	const jointed = per(k, {
		sett: S.joint,
		flag: FLAG.joint,
		plaza: PAVING.plaza.joint,
		kerb: PAVING.kerb.joint,
		cover: 0,
	});
	const within = (n: F, at: F) => step(0.5, n.add(step(0.5, at)).mod(by)).mul(cast);
	const [withinA, withinB] = [within(i, u), within(j, v)];
	const widthOf = (hidden: F) => mix(jointed, float(PAVING.cast.joint), cast).mul(float(1).sub(hidden)).add(damage.gap);
	const [jwA, jwB] = [widthOf(withinA), widthOf(withinB).mul(float(1).sub(free))];
	// (A sett's outline is as rough as it was split: the joint wanders with the stone's grain.)
	const rag = gDetail.w.sub(0.5).mul(sett).mul(0.02);
	// Setts' joints fade early, as a few pixels a sett (a waffle of dark lines read as a grid from a few metres
	// off, where real setts read as a mottle). Slabs' joints are far apart, so they're kept, drawn at least half
	// a pixel wide (fainter the more that widens them), until a slab is only a few pixels.
	const crispOf = (w: F, h: F) =>
		mix(float(1).sub(smoothstep(h.mul(0.16), h.mul(0.5), w)), float(1).sub(smoothstep(0.007, 0.024, w)), sett);
	const crispA = crispOf(pwA, ha);
	const crispB = crispOf(pwB, hb);
	const inJoint = (e: F, w: F, jw: F) => {
		const width = mix(max(jw, w.mul(0.5)), jw, sett);
		const strength = mix(jw.mul(2.5).div(width).min(1), float(1), sett);
		return float(1)
			.sub(smoothstep(width.sub(w.mul(0.75)), width.add(w.mul(0.75)), e.add(rag)))
			.mul(strength);
	};
	const jA = mix(jwA.div(ha), inJoint(eA, pwA, jwA), crispA);
	const jB = mix(jwB.div(hb), inJoint(eB, pwB, jwB), crispB);
	const rounded = inJoint(edge, pw, min(jwA, jwB)).mul(crispA).mul(crispB);
	const sharpJoint = max(float(1).sub(float(1).sub(jA).mul(float(1).sub(jB))), rounded);
	// Where one kind meets another: the gutter between setts and kerb, the kerb and the flags, the plaza's edge.
	const plazaEdge = max(P.x.abs(), P.y.abs()).sub(slabs).abs();
	// (And where setts laid one way meet setts laid the other: the seam is on a block's side, `layTexture`.)
	const bit = (k: number) => lay.y.div(k).floor().mod(2);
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
	const radius = per(k, { sett: 0.03, flag: 0.006, plaza: 0.008, kerb: 0.008, cover: 0.006 });
	const relA = a.sub(ca);
	const relB = b.sub(cb);
	const dA = relA.abs().sub(ha.sub(radius)).div(radius).clamp(0, 1).mul(float(1).sub(withinA));
	const dB = relB.abs().sub(hb.sub(radius)).div(radius).clamp(0, 1).mul(float(1).sub(kerb).sub(withinB));
	const steep = per(k, { sett: 0.65, flag: 1, plaza: 1, kerb: 1, cover: 0 });
	const crown = sett.mul(hashNode(id.add(0.53)).mul(0.2).add(0.14));
	// (Domes go by the pixel's size both ways together: one way alone, the stones' shading ran on in stripes.)
	const pwMean = pwA.mul(pwB).sqrt();
	const shaped = float(1).sub(smoothstep(radius.mul(0.3), radius.mul(0.9), pwMean));
	const lean = per(k, { sett: 0.1, flag: 0.03, plaza: 0.035, kerb: 0.02, cover: 0.03 }).mul(
		float(1).sub(smoothstep(0.15, 0.6, footprint)),
	);
	const tiltA = relA
		.sign()
		.mul(dA.mul(dA).mul(steep))
		.add(relA.div(ha).mul(crown))
		.mul(shaped)
		.add(hashNode(own.mul(91.7)).sub(0.5).mul(lean));
	const tiltB = relB
		.sign()
		.mul(dB.mul(dB).mul(steep))
		.add(relB.div(hb).mul(crown).mul(float(1).sub(kerb)))
		.mul(shaped)
		.add(hashNode(own.mul(53.3).add(0.1)).sub(0.5).mul(lean));
	const shapeWorld: V2 = vec2(mix(tiltA, tiltB, swap), mix(tiltB, tiltA, swap))
		.mul(float(1).sub(joint))
		.mul(kept)
		.add(picture.tilt.mul(kept))
		.add(damage.tilt)
		.add(leaning.mul(kept));

	// How much it's night (the lamps lit; by evening hardly at all, by day not).
	const night = smoothstep(0.4, 1, WEATHER.lamps);
	// Colour: each stone its own tone and a little its own hue, its grain, darker in pits; worn setts darker.
	const tones = float(1).sub(smoothstep(0.15, 0.6, footprint));
	const tone = hashNode(own.add(0.31))
		.sub(0.5)
		.mul(per(k, STONE_TONE))
		.mul(mix(float(1), float(MARKED_TONE), marked))
		.mul(tones)
		.add(1);
	// (Setts aren't all of one quarry: here and there a paler one, a warmer one, a darker one. A marking's are.)
	const quarry = hashNode(id.add(0.13));
	const plain = sett.sub(marked);
	const pale = plain.mul(step(ODD_SETTS.pale, quarry));
	const odd = plain.mul(step(WARM_SETTS.from, quarry)).mul(float(1).sub(pale));
	const dark = plain.mul(float(1).sub(step(ODD_SETTS.dark, quarry)));
	const hue = hashNode(own.add(0.77))
		.sub(0.5)
		.mul(per(k, STONE_HUE))
		.add(odd.mul(WARM_SETTS.warmer))
		.add(pale.mul(WARM_SETTS.pale))
		.mul(tones);
	const tint = vec3(hue.add(1), hue.mul(0.25).add(1), float(1).sub(hue));
	const grainColour = grained(k, detail);
	const worn = sett.mul(polish);
	const bands = bedded(P, id, cDetail.w, pw).mul(plaza).add(1);
	const stone = paint
		.mul(tint)
		.mul(tone.mul(grainColour).mul(bands).mul(picture.tone))
		.mul(
			float(1).sub(worn.mul(0.1)).sub(dark.mul(tones).mul(ODD_SETTS.darker)).add(pale.mul(tones).mul(ODD_SETTS.paler)),
		)
		// (At night the setts give back more of what light there is: see `NIGHT`; and so they may in any light, `Light.setts`.
		// Not their joints, nor by day a marking's, which are pale as it is.)
		.mul(plain.mul(NIGHT.setts).add(marked.mul(NIGHT.marked)).mul(night).add(plain.mul(WEATHER.setts)).add(1));
	// The joints: setts' with sand and grit, dark and coarse; the others' a thin dark line.
	const grit = mix(color(GRIT), painted.mul(0.5), 0.5).mul(gDetail.z.mul(0.6).add(0.7));
	const jointColour = mix(paint.mul(mix(float(0.42), float(0.2), cast)), grit, sett);
	let colour = mix(stone, jointColour, joint);
	let rough = mix(per(k, GRAIN.rough[0]), per(k, GRAIN.rough[1]), detail.y).mul(float(1).sub(worn.mul(0.15)));
	rough = mix(rough, float(0.97), max(joint, picture.hole));
	let ao: F = mix(float(1), per(k, { sett: 0.5, flag: 0.7, plaza: 0.72, kerb: 0.7, cover: 1 }), joint);
	ao = ao.mul(float(1).sub(picture.hole.mul(0.8)));

	// What's happened to it: a crack (dark, its edges chipped pale), the stone gone (its bed showing), a shade.
	const crackFar = float(1)
		.sub(smoothstep(0.02, 0.07, pw))
		.mul(0.6)
		.add(0.4);
	const open_ = damage.crack.mul(crackFar).mul(outdoor);
	const chipped = damage.lip.mul(crackFar).mul(outdoor).mul(float(1).sub(sett));
	// (A sett's crack is a fine one: a sett splits, it doesn't open or chip; what shows of it is its loosened joints.
	// With pale lips, one to a sett, they were black and white ticks all over the road.)
	// Its lips are fresh stone, paler than the weathered face, so a crack reads by its edges as well as its dark.
	const fresh = freshly(paint, tone, gDetail.z);
	colour = mix(colour, fresh, chipped.mul(0.5)).mul(float(1).sub(open_.mul(mix(float(0.85), float(0.45), sett))));
	// (And so is an edge broken off into a hole beside it.)
	colour = mix(colour, fresh, broken.mul(0.9));
	rough = mix(rough, float(0.95), max(max(open_, chipped), broken));
	ao = ao.mul(float(1).sub(open_.mul(0.5)));
	// The bed it was laid on: sharp sand and grit, darker toward the sides of the hole, wherever a stone still stands
	// beside it (or the rest of this one does), and right under a broken edge.
	// (Under a cover, the dark of the shaft, a rim of mortar round it.)
	const reach = per(k, HOLE.reach);
	const wall = (e: F, out: F) =>
		float(1)
			.sub(smoothstep(0, reach, e))
			.mul(float(1).sub(out));
	const walled = max(max(wall(eA, outA), wall(eB, outB)), max(damage.walled, lost.mul(0.8)));
	const sand = mix(color(BED), mix(color(SAND), color(GRIT), 0.2), sett)
		.mul(gDetail.z.mul(0.8).add(0.6))
		.mul(mix(float(0.75), float(1.15), cDetail.w))
		.mul(mix(float(1), float(HOLE.dark), walled));
	const bed = mix(
		sand,
		shaftUnder(paved.uv, paved.half, step(insetIs.x, 1.5), pw),
		cover.mul(max(smoothstep(SHAFT.rim, SHAFT.rim + 0.012, min(eA, eB)), step(insetIs.x, 1.5))),
	);
	colour = mix(colour, bed, gone).mul(damage.shade);
	rough = mix(rough, float(0.98), gone);
	ao = mix(ao, float(0.95).sub(walled.mul(0.5)), gone);

	// (Down a kerb's face: what the road throws up on it, thicker toward its foot.)
	const splashed = smoothstep(0.01, KERB.down, down).mul(upright).mul(KERB_GRIME);
	colour = mix(colour, color(GRIT).mul(0.6), splashed);
	ao = ao.mul(float(1).sub(splashed.mul(0.5)));

	// (Indoors: the floor as it's laid upstairs, with only a little of the concrete's unevenness, and broken as its
	// cell is.)
	const laidOn = groundFloor(floorCell, painted, pw).mul(cDetail.z.sub(0.5).mul(0.12).add(1));
	const floor = floorDrawn(floorCell, damage, laidOn, cDetail.w, P, pw);
	colour = mix(colour, floor.colour, none);
	rough = mix(rough, floor.rough, none);
	ao = mix(ao, floor.ao, none);
	const N = normalWorld;
	const surfaceTilt = grain.mul(outdoor).mul(float(1).sub(joint.mul(sett).mul(0.4)));
	const bent = vec3(
		N.x.add(surfaceTilt.x).add(shapeWorld.x.mul(outdoor)).add(floor.tilt.x.mul(none)),
		// (Down a face, what leaned out over the road leans to the ground.)
		N.y.sub(surfaceTilt.dot(outOver).mul(upright)),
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
			.sub(jwA.div(ha))
			.mul(float(1).sub(jwB.div(hb))),
	);
	const lowJoint = mix(joint, mix(coverage, joint, min(crispA, crispB)), sett);
	const level = wetness
		.add(detail.w.sub(0.5).mul(per(k, { sett: 0.05, flag: 0.3, plaza: 0.3, kerb: 0.2, cover: 0.1 })))
		.add(lowJoint.mul(WATER.joints))
		.add(open_.mul(WATER.joints))
		.add(dome.mul(0.1))
		.sub(sett.mul(0.03));
	// (Rained on, the water stands in far more of the low places, and the rest of it is dark with the wet.)
	const sink = WEATHER.wet.mul(0.16);
	const lo = float(0.5).sub(sink);
	// The surface goes flat before it goes glossy, so a puddle's edge never catches the sky as a bright rim.
	// (None stands on a cover or a grate: it's where it goes.)
	const holds = outdoor.sub(cover).mul(float(1).sub(upright));
	let still = smoothstep(lo.sub(0.06), lo.add(0.01), level).mul(holds);
	let puddle = smoothstep(lo, lo.add(0.07), level).mul(holds);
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

		// Dust, where something has come down: pale and matt, deepest in the joints, the tops of the stones showing
		// through where it's thin.
		const settled = lain.x.add(
			caught
				.add(joint.mul(0.2))
				.mul(smoothstep(0, 0.2, lain.x))
				.mul(0.7),
		);
		const dust = smoothstep(0.04, 0.75, settled).mul(DUSTY.most).mul(float(1).sub(puddle));
		const powder = mix(color(DUST.of.plaster), color(DUST.of.brick), lain.y)
			.mul(gDetail.z.mul(0.3).add(DUSTY.pale - 0.15))
			.mul(night.mul(NIGHT.earth).add(1));
		colour = mix(colour, powder, dust);
		rough = mix(rough, float(0.98), dust);
		normal = mix(normal, N, dust.mul(0.55)).normalize();
		ao = mix(ao, float(1), dust.mul(0.6));

		// Oil: black, and glossy as it lies flat over the stones, running a little further along the joints between them.
		const run = lain.z.add(caught.mul(0.2)).add(joint.mul(0.1));
		const oil = smoothstep(0.5, float(0.52).add(pw.mul(1.5)), run)
			.mul(step(0.02, lain.z))
			.mul(OIL.most);
		colour = mix(colour, color(OIL.color), oil);
		rough = mix(rough, float(OIL.rough), oil);
		normal = mix(normal, N, oil.mul(0.8)).normalize();
		puddle = puddle.mul(float(1).sub(oil));
		still = still.mul(float(1).sub(oil));
	}

	// Wet: darker, and glossy with the water on it. A puddle: darker still, a darker band of wet at its edge, and
	// its sky only what the water's angle gives it (held down, so in shade it doesn't read as a pale patch).
	// (The setts' joints are dark as it is: no darker under it, so they don't show through as a grid. And in the rain
	// what's round it is as wet, and what it gives back is seen in it: it's hardly to be darker than that.)
	const rim = still.mul(float(1).sub(puddle));
	const under = mix(joint.mul(sett).mul(0.4).add(0.45), float(0.85), WEATHER.wet);
	const wet = wetted(damp);
	colour = colour
		.mul(wet.dark)
		.mul(float(1).sub(rim.mul(0.3)))
		.mul(mix(float(1), under, puddle));
	rough = rough.mul(wet.gloss);
	rough = mix(rough, float(0.05), puddle);
	normal = mix(normal, N, still).normalize();
	ao = ao.mul(mix(float(1), mix(float(0.5), float(1), WEATHER.wet), puddle));
	m.colorNode = vec4(colour, 1);
	m.roughnessNode = rough;
	asStreet(m, max(damp.mul(MIRROR.stone).mul(float(1).sub(upright)), puddle));
	m.normalNode = cameraViewMatrix.mul(vec4(normal, 0)).xyz.normalize();
	m.aoNode = ao;

	// (A puddle mirrors less of the city's glow: it would be one bright sheet, as flat slabs would.)
	const mirrors = per(k, MIRRORS).mul(float(1).sub(puddle.mul(mix(float(0.6), float(0.15), WEATHER.wet))));
	m.emissiveNode = byNight({ colour, normal, rough, ao, damp, pool: outdoor, broken, mirrors }).add(
		groundFloorLight(floorCell, colour, P, none),
	);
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

/**
 * Paving out of its bed (see pavingPieces.ts): slabs and kerb stones heaved up
 * or gone down with the ground, and pieces of them. The top of one is drawn by
 * the sums the street draws that stone with where it lies: its painted colour,
 * its grain, the plaza's bands, its cracks, wet in the rain and lit by the
 * lamps, so it's the same stone in its bed and out of it. Its edges are
 * chipped, and its sides are the broken stone inside. Each instance says which
 * stone it is: `stone` its middle and half its size (x, z), `about` its number,
 * its kind (as `StoneNodes`), and how big the piece is (metres, its own x and
 * z), `tint` that stone's tone and hue (`stoneTint`) with any soot on it, and
 * which picture it is if it was let in (`INSET_PICTURES`, from 1; 0: it wasn't).
 */
export function pavingMaterial(city: CityDef): THREE.MeshStandardNodeMaterial {
	const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
	m.name = "paving pieces";
	const stone = attribute<"vec4">("stone", "vec4");
	const about = attribute<"vec4">("about", "vec4");
	const id = about.x;
	const is = (n: number) => step(n - 0.5, about.y).mul(step(about.y, n + 0.5));
	const cover = is(5);
	const k: Kinds = { sett: float(0), flag: is(1), plaza: is(2), kerb: is(3), cover, none: float(0) };
	const tint = attribute<"vec4">("tint", "vec4");
	const inset = step(0.5, tint.w);
	const P = vec2(positionWorld.x, positionWorld.z);
	const fw = fwidth(P);
	const pw = max(fw.x, fw.y).max(0.0001);
	const letIn = mix(color(INLAY_COLOURS.blisters), color(PAVING_COLOURS.cover), cover);
	const paint = mix(texture(streetColours(city), sheetAt(P, city.halfSize)).rgb, letIn, inset);
	const granite = surface("granite");
	const concrete = surface("concrete");
	const moved = grainOf(id);
	const gCoord = P.div(GRANITE_TILE).add(moved);
	const cCoord = P.div(k.plaza.mul(PLAZA_TILE - FLAG_TILE).add(FLAG_TILE)).add(moved);
	const cDetail = texture(concrete.detail, cCoord);
	const gDetail = texture(granite.detail, gCoord);
	const detail = mix(cDetail, gDetail, k.kerb);
	const grain = mix(texture(concrete.normal, cCoord).xy, texture(granite.normal, gCoord).xy, k.kerb)
		.mul(2)
		.sub(1)
		.mul(per(k, GRAIN.relief));
	const uv = P.sub(stone.xy).div(stone.zw.mul(2)).add(0.5);
	const picture = insetNodes(P, uv, stone.zw, tint.w.sub(1).max(0), inset);
	let face: V3 = paint.mul(
		grained(k, detail)
			.mul(bedded(P, id, cDetail.w, pw).mul(k.plaza).add(1))
			.mul(picture.tone),
	);
	let faceRough: F = mix(per(k, GRAIN.rough[0]), per(k, GRAIN.rough[1]), detail.y);

	// Its cracks, as they were.
	const kind = k.flag.add(k.plaza.mul(2)).add(k.kerb.mul(3));
	const { open, lip } = stoneDamage({ kind, centre: stone.xy, half: stone.zw, uv, id, edge: float(1), at: P }).cracks;
	const fresh = freshly(paint, float(1), gDetail.z);
	face = mix(face, fresh, lip.mul(0.5)).mul(float(1).sub(open.mul(0.85)));

	// Its edges, chipped here and there: the piece's own (metres in from each, and along it).
	const at = positionGeometry.xz.mul(about.zw);
	const side = step(0, at).mul(2).sub(1);
	const e = about.zw.mul(0.5).sub(at.abs());
	const chipped = (from: F, along: F, number: F) => {
		const deep = bite(along, number).sub(HERE_AND_THERE).max(0).mul(float(1).sub(cover));
		return float(1)
			.sub(smoothstep(deep.sub(pw.mul(0.5)), deep.add(pw.mul(0.5)), from))
			.mul(deep.div(pw).min(1));
	};
	const chipX = chipped(e.x, at.y, id.add(side.x.mul(0.31)));
	const chipZ = chipped(e.y, at.x, id.add(side.y.mul(0.17)).add(0.5));
	const chip = max(chipX, chipZ);
	face = mix(face, fresh, chip.mul(0.9));
	faceRough = mix(faceRough, float(0.95), max(open, chip));

	// Its sides: broken stone, coarse, paler than the face (a cover's are iron).
	const inner = surfaceNodes("concrete", {
		mapping: "world",
		tile: 0.6,
		roughness: [0.8, 0.98],
		variation: 0.5,
		cavity: 0.7,
	});
	const top = smoothstep(0.6, 0.9, normalGeometry.y);
	const broken = max(paint.mul(1.05), color(CHIP).mul(mix(float(0.8), float(0), cover)));
	const colour = mix(broken.mul(inner.color), face, top).mul(tint.xyz);
	const damp = WEATHER.wet.mul(0.9);
	const wet = wetted(damp);
	const N = normalWorld;
	const bent = vec3(
		N.x.add(grain.x).add(picture.tilt.x).add(side.x.mul(chipX).mul(0.6)),
		N.y,
		N.z.add(grain.y).add(picture.tilt.y).add(side.y.mul(chipZ).mul(0.6)),
	).normalize();
	const lit = colour.mul(wet.dark);
	const rough = mix(inner.roughness, faceRough, top).mul(wet.gloss);
	m.colorNode = vec4(lit, 1);
	m.roughnessNode = rough;
	asStreet(m, damp.mul(MIRROR.stone).mul(top));
	m.normalNode = mix(inner.normal, cameraViewMatrix.mul(vec4(bent, 0)).xyz, top).normalize();
	const [ao, pool] = [float(1), float(1)];
	const mirrors = per(k, MIRRORS).mul(top);
	m.emissiveNode = byNight({ colour: lit, normal: mix(N, bent, top), rough, ao, damp, pool, broken: chip, mirrors });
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
