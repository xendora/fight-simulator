import {
	attribute,
	cameraViewMatrix,
	clamp,
	color,
	float,
	floor,
	fract,
	fwidth,
	max,
	mix,
	normalView,
	normalWorld,
	positionView,
	positionWorld,
	sin,
	smoothstep,
	step,
	texture,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { REBAR, WALL_DENTS } from "../anim/wallDents";
import { FRACTURE_SLOPE } from "../paint/concrete";
import { surfaceNodes } from "./surfaces";
import { MARKS, wallDetail, wallFracture, wallMarks } from "./wallPaint";
import { beaconWash, searchWash, WEATHER } from "./weather";

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;

/**
 * How the boundary walls are built (metres): cast in place in bays between
 * recessed control joints, against plywood sheets held by ties, poured in
 * two lifts, and capped with precast coping.
 */
export const WALL_BUILD = {
	/** Half the width of the block: the walls' inner faces are this far from its middle. */
	half: 30,
	/** Between control joints. */
	bay: 6,
	/** A control joint's groove, either side of its line, and its chamfered edge beyond that. */
	groove: 0.008,
	chamfer: 0.014,
	/** The plywood sheets the wall was cast against. */
	sheet: 1.2,
	/** Formwork ties: their holes' spacing, the first row's height, how many rows, and a hole's radius. */
	tie: 0.6,
	tieFrom: 0.3,
	tieRows: 5,
	tieHole: 0.013,
	/** Where the first pour stopped and the second began. */
	lift: 1.2,
	/** The coping: from this high on the face to the top, in lengths this long. */
	coping: 2.84,
	copingJoint: 1,
	/** Of the walls' bays, this share has something on it (a tag, posters...). */
	marked: 0.55,
} as const;

/** Weathered cast concrete, warm grey. */
const CONCRETE = 0xb6ac9b;
/** Precast coping: paler, smoother. */
const COPING = 0xc4beb2;
/** Freshly broken concrete: cement paste a little paler and cooler than the weathered face, and the stones in it. */
const PASTE = 0xa39e95;
const STONE_GREY = 0x918e88;
const STONE_BROWN = 0x95846f;
/** Rusted steel. */
const RUST = 0x6b3a1c;
const RUST_STAIN = 0x8a5a33;
/** Damp at the foot, the salt it leaves, and algae in the wettest of it. */
const ALGAE = 0x4c5232;
const SALT = 0xe6e2d8;
/** Dust of broken concrete lying on the face round a dent; soot from a blast. */
const DUST = 0xd2cbbf;
const SOOT = 0x1c1915;

let wall: THREE.MeshStandardNodeMaterial | null = null;

/** A steady pseudo-random number in 0..1 for a number. */
const hash = (x: F): F => fract(sin(x.mul(12.9898).add(4.1414)).mul(43758.5453));

/** 1 within `half` of a line `d` away, antialiased over `px` (a pixel's width there), and fainter as it gets thinner than a pixel. */
const line = (d: F, half: number, px: F): F =>
	float(1)
		.sub(smoothstep(px.negate().add(half), px.add(half), d))
		.mul(clamp(px.reciprocal().mul(half * 2), 0, 1));

/**
 * The boundary walls (their faces, which dent, the cap on top and the
 * blocks behind): one material for all of them, so one program.
 *
 * Cast-in-place concrete, as such walls are: bays between recessed control
 * joints, each a shade of its own; the faint seams of the plywood it was
 * cast against and a grid of tie holes (plugged, open, or rusting and
 * streaked); a lift line where one pour met the next; precast coping on
 * top with its drip shadow under it; dark damp at the foot with a tide line
 * of salt and a little algae; rain streaks run down from the top. Here and
 * there, what people leave on a wall (`wallMarks`), faded into it. All of
 * it laid out by where each point is in the world, so it runs on across
 * faces, cap and blocks.
 *
 * Its meshes must have vertex colours with alpha (RGBA), which it reads
 * itself (they're not a tint): red 1 − how blackened, green 1 − how deep
 * it's dented (of `WALL_DENTS.maxDepth`), blue 1 − how dusty, alpha how much
 * of the sky it sees (`WallView`); white is untouched. Where it's dented it's
 * broken concrete: paler, coarse, broken in chips (`wallFracture`), the
 * stones of its aggregate showing the deeper it goes, the bed of each bar of
 * the reinforcement bared past its cover (the bars themselves are
 * `rebarMaterial`'s), dust lying round the hollow; and down in it, the sky's
 * light shaded by how little of the sky it sees, so a hollow reads by its
 * depth in the shade and at night as well as in the sun.
 *
 * Texture reads: the concrete's normal and detail maps (2), the walls' own
 * detail map three ways (streaks, blotches, aggregate), the fracture map and
 * the marks sheet: seven in all.
 */
export function wallMaterial(): THREE.MeshStandardNodeMaterial {
	if (wall) return wall;
	const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 });
	m.name = "boundary wall";
	const B = WALL_BUILD;
	const c = surfaceNodes("concrete", {
		mapping: "world",
		tile: 2.2,
		roughness: [0.7, 0.95],
		variation: 0.3,
		// (Smooth-cast: from the chase camera's height a stronger relief reads as rough render, and its air holes,
		// lit from the sky, as a scatter of white specks: they're kept dark and shallow.)
		cavity: 0.45,
		relief: 0.1,
	});
	const detailMap = wallDetail();
	const p = positionWorld;
	const n = normalWorld;
	const v = p.y;
	// Which way the wall runs, and along it to the right as seen from inside the block (so marks read the right way).
	const onX = step(p.z.abs(), p.x.abs());
	const sx = step(0, p.x).mul(2).sub(1);
	const sz = step(0, p.z).mul(2).sub(1);
	const flip = mix(sz.negate(), sx, onX);
	const a = mix(p.x, p.z, onX).mul(flip);
	const ab = a.add(B.half);
	/** Into the wall from its inner face (the cap and the tops of the blocks). */
	const across = max(p.x.abs(), p.z.abs()).sub(B.half);
	/** Unit vectors, in the world: along the wall (rightward), and away from the arena (into the wall). */
	const along3 = vec3(float(1).sub(onX).mul(flip), 0, onX.mul(flip));
	const back3 = vec3(onX.mul(sx), 0, float(1).sub(onX).mul(sz));
	const top = smoothstep(0.6, 0.9, n.y);
	const face = float(1).sub(top);
	const pa = fwidth(a).max(0.0001);
	const pv = fwidth(v).max(0.0001);
	// (Its own wall, bay and sheet each get a number.)
	const wallId = onX.mul(2).add(step(0, mix(p.z, p.x, onX)));
	const bay = floor(ab.div(B.bay));
	const bayId = bay.add(wallId.mul(17));
	const bayTone = hash(bayId);
	const sheetId = floor(ab.div(B.sheet))
		.add(floor(v.div(B.sheet)).mul(53))
		.add(wallId.mul(211));

	// Three reads of the walls' own detail: stretched down the wall (streaks), broad (blotches), and fine (aggregate).
	const runs = texture(detailMap, vec2(a.mul(0.85), v.mul(0.035)));
	const blot = texture(detailMap, vec2(a, mix(v, across, top)).div(5.5));
	const agg = texture(detailMap, vec2(a, mix(v, across, top)).div(0.4));

	// Relief worked out here, as slopes of a height (outward) along the wall and up it.
	let slopeA: F = float(0);
	let slopeV: F = float(0);

	// ---- The cast face ----
	// Each bay a shade of its own (warmer or cooler too), each sheet a little; the release agent's blotches.
	const warm = bayTone.sub(0.5).mul(0.06);
	let col: V3 = vec3(warm.add(1), 1, float(1).sub(warm))
		.mul(color(CONCRETE))
		.mul(bayTone.sub(0.5).mul(0.14).add(1))
		.mul(hash(sheetId).sub(0.5).mul(0.06).add(1))
		.mul(blot.x.sub(0.5).mul(0.16).add(1))
		.mul(c.color);

	// Control joints: a sealed groove with chamfered edges, every bay.
	const jo = fract(ab.div(B.bay).add(0.5)).sub(0.5).mul(B.bay);
	const dj = jo.abs();
	const groove = line(dj, B.groove, pa);
	const bevel = smoothstep(pa.mul(-0.5).add(B.groove), pa.mul(0.5).add(B.groove), dj).mul(
		float(1).sub(smoothstep(pa.mul(-0.5).add(B.groove + B.chamfer), pa.mul(0.5).add(B.groove + B.chamfer), dj)),
	);
	const sharp = clamp(pa.reciprocal().mul(0.02), 0, 1);
	slopeA = slopeA.add(step(0, jo).mul(2).sub(1).mul(bevel).mul(sharp).mul(0.9));
	col = col.mul(float(1).sub(groove.mul(0.6)));

	// The plywood's seams: hairlines of grout that leaked between the sheets.
	const seamA = fract(ab.div(B.sheet).add(0.5)).sub(0.5).mul(B.sheet).abs();
	const seamV = fract(v.div(B.sheet).add(0.5)).sub(0.5).mul(B.sheet).abs();
	const seam = max(line(seamA, 0.0018, pa), line(seamV, 0.0018, pv));
	col = col.mul(float(1).sub(seam.mul(0.22)));

	// The lift line: where the second pour sat on the first, a wavering line of grout bleed, the lower lift darker.
	const lift = v.sub(B.lift).sub(blot.y.sub(0.5).mul(0.05));
	col = col.mul(mix(float(1), float(0.95), step(lift, 0)));
	col = col.mul(float(1).sub(line(lift.abs(), 0.006, pv).mul(runs.y.mul(0.5).add(0.25))));

	// Tie holes: a cone each; plugged with mortar, left open, or rusting with a streak down from it.
	const ta = fract(ab.div(B.tie)).sub(0.5).mul(B.tie);
	const row = floor(v.sub(B.tieFrom).div(B.tie).add(0.5));
	const tv = v.sub(B.tieFrom).sub(row.mul(B.tie));
	const hasRow = step(-0.5, row).mul(step(row, B.tieRows - 0.5));
	const holeId = floor(ab.div(B.tie)).add(row.mul(101)).add(wallId.mul(307));
	const kind = hash(holeId);
	const plugged = step(kind, 0.42);
	const rusty = step(0.74, kind);
	const hd = vec2(ta, tv).length();
	const R = B.tieHole;
	const near = clamp(pa.reciprocal().mul(0.012), 0, 1);
	const hole = float(1)
		.sub(smoothstep(pa.negate().add(R), pa.add(R), hd))
		.mul(hasRow);
	const plug = float(1)
		.sub(smoothstep(pa.negate().add(R * 1.3), pa.add(R * 1.3), hd))
		.mul(hasRow)
		.mul(plugged);
	const ring = line(hd.sub(R * 1.3).abs(), 0.0015, pa)
		.mul(hasRow)
		.mul(plugged);
	const cone = hole.mul(float(1).sub(plugged)).mul(near).mul(0.9).div(hd.max(0.002));
	slopeA = slopeA.add(ta.mul(cone));
	slopeV = slopeV.add(tv.mul(cone));
	const holeShade = mix(color(0x2a2724), color(0x3b2216), rusty);
	col = mix(col, holeShade, hole.mul(float(1).sub(plugged)).mul(clamp(pa.reciprocal().mul(0.03), 0, 1)));
	col = col.mul(float(1).sub(plug.mul(0.1))).mul(float(1).sub(ring.mul(0.25)));
	const rustRing = line(hd.sub(R * 1.4).abs(), R * 0.5, pa)
		.mul(hasRow)
		.mul(rusty);
	col = mix(col, color(RUST_STAIN), rustRing.mul(0.6));
	// What runs down from the hole above: rust from a rusting tie, a damp grey streak from an open one.
	const rowUp = floor(v.sub(B.tieFrom).div(B.tie)).add(1);
	const fall = B.tieFrom + 0.0001;
	const down = rowUp.mul(B.tie).add(fall).sub(v);
	const upId = floor(ab.div(B.tie)).add(rowUp.mul(101)).add(wallId.mul(307));
	const upKind = hash(upId);
	const runLength = hash(upId.add(0.37)).mul(0.45).add(0.12);
	const width = down.div(runLength).mul(0.016).add(0.006);
	const streak = float(1)
		.sub(smoothstep(width.mul(0.4), width, ta.abs().add(runs.y.sub(0.5).mul(0.012))))
		.mul(float(1).sub(smoothstep(runLength.mul(0.3), runLength, down)))
		.mul(step(rowUp, B.tieRows - 0.5))
		.mul(step(0.42, upKind))
		.mul(face);
	const rustRun = streak.mul(step(0.74, upKind));
	col = mix(col, color(RUST_STAIN), rustRun.mul(0.5));
	col = col.mul(float(1).sub(streak.mul(float(1).sub(step(0.74, upKind))).mul(0.18)));

	// Rain streaks from the top, more in some bays than others, and white lime run out of the lift line.
	const fromTop = smoothstep(0.3, B.coping, v);
	const rain = smoothstep(0.5, 0.8, runs.x).mul(fromTop.mul(0.6).add(0.4)).mul(bayTone.mul(0.9).add(0.4));
	col = col.mul(float(1).sub(rain.mul(0.3)));
	const lime = smoothstep(0.66, 0.86, runs.y)
		.mul(float(1).sub(smoothstep(0, 0.55, lift.negate())))
		.mul(step(lift, 0.01));
	col = mix(col, color(SALT), lime.mul(0.4));

	// Damp at the foot, up to a tide line that wanders, a line of salt along it, algae low down in the wettest.
	const tide = blot.x.mul(0.22).add(blot.y.mul(0.1)).add(0.22).add(WEATHER.wet.mul(0.25));
	const damp = float(1)
		.sub(smoothstep(tide.sub(0.16), tide.add(0.02), v))
		.mul(face);
	const salt = smoothstep(tide.sub(0.005), tide.add(0.015), v)
		.mul(float(1).sub(smoothstep(tide.add(0.015), tide.add(0.07), v)))
		.mul(smoothstep(0.55, 0.85, blot.y))
		.mul(runs.y.mul(0.8).add(0.2))
		.mul(face);
	const algae = float(1)
		.sub(smoothstep(0.04, blot.y.mul(0.16).add(0.12), v))
		.mul(smoothstep(0.45, 0.75, blot.y))
		.add(groove.mul(float(1).sub(smoothstep(0.1, 0.7, v))))
		.min(1)
		.mul(face);
	col = col.mul(mix(float(1), float(0.64), damp));
	col = mix(col, color(SALT), salt.mul(0.18));
	col = mix(col, color(ALGAE).mul(col.dot(vec3(0.33, 0.33, 0.33)).mul(1.6)), algae.mul(0.55));

	// ---- The coping on top ----
	const coping = smoothstep(pv.negate().add(B.coping), pv.add(B.coping), v).max(top);
	const cj = fract(ab.div(B.copingJoint).add(0.5)).sub(0.5).mul(B.copingJoint).abs();
	const copingCol = color(COPING)
		.mul(c.color)
		.mul(
			hash(floor(ab.div(B.copingJoint)).add(wallId.mul(71)))
				.sub(0.5)
				.mul(0.08)
				.add(1),
		)
		.mul(float(1).sub(line(cj, 0.004, pa).mul(0.55)))
		// (Lichen and grime on its top.)
		.mul(mix(float(1), float(0.55), smoothstep(0.62, 0.7, agg.z.mul(blot.y)).mul(top)))
		.mul(mix(float(1), float(0.82), smoothstep(0.4, 0.8, blot.x).mul(top)));
	col = mix(col, copingCol, coping);
	// Its lower edge chamfered back and its top edge rounded; under it, the shadow of its drip.
	const lip = smoothstep(B.coping, B.coping + 0.016, v).mul(
		float(1).sub(smoothstep(B.coping + 0.016, B.coping + 0.02, v)),
	);
	const arris = smoothstep(2.985, 2.995, v).mul(face);
	slopeV = slopeV.add(lip.mul(0.8).mul(face)).sub(arris.mul(0.9));
	const gap = smoothstep(B.coping - 0.03, B.coping - 0.012, v)
		.mul(float(1).sub(coping))
		.mul(face);
	col = col.mul(float(1).sub(gap.mul(0.55)));
	col = col.mul(float(1).sub(smoothstep(2.45, B.coping, v).mul(float(1).sub(coping)).mul(0.14).mul(face)));
	const edge = float(1)
		.sub(smoothstep(0.004, 0.016, across))
		.mul(top);

	// ---- What's been left on it ----
	const marked = step(1 - B.marked, hash(bayId.mul(1.7).add(3.1)))
		.mul(face)
		.mul(float(1).sub(coping));
	const cell = floor(hash(bayId.mul(3.3).add(1.3)).mul(MARKS.cols * MARKS.rows));
	const mc = cell.sub(floor(cell.div(MARKS.cols)).mul(MARKS.cols));
	const mr = floor(cell.div(MARKS.cols));
	const size = hash(bayId.mul(5.1)).mul(0.7).add(1.1);
	const a0 = bay
		.mul(B.bay)
		.add(0.45)
		.add(
			float(B.bay - 0.9)
				.sub(size)
				.mul(hash(bayId.mul(7.7))),
		);
	const v0 = float(0.25).add(
		float(2.6 - 0.25)
			.sub(size)
			.mul(hash(bayId.mul(9.3))),
	);
	const lu = ab.sub(a0).div(size);
	const lv = v.sub(v0).div(size);
	const inMark = step(0, lu).mul(step(lu, 1)).mul(step(0, lv)).mul(step(lv, 1)).mul(marked);
	const paint = texture(
		wallMarks(),
		vec2(
			mc.add(clamp(lu, 0.002, 0.998)),
			float(MARKS.rows - 1)
				.sub(mr)
				.add(clamp(lv, 0.002, 0.998)),
		).div(vec2(MARKS.cols, MARKS.rows)),
	);
	// Faded with age, worn off the high points of the concrete, washed off low down.
	const wear = hash(bayId.mul(11.1))
		.mul(0.4)
		.add(0.42)
		.mul(mix(float(0.6), float(1), c.detail.x))
		.mul(blot.y.mul(0.35).add(0.75).min(1))
		.mul(float(1).sub(damp.mul(0.35)))
		.mul(inMark);

	// ---- Where it's been hit: broken concrete ----
	const vc = attribute<"vec4">("color", "vec4");
	const soot = float(1).sub(vc.x);
	const depth = float(1).sub(vc.y).mul(WALL_DENTS.maxDepth);
	const dust = float(1).sub(vc.z);
	/** How much of the sky it sees: 1 on the face, less down in a hollow and least under its upper lip (`WallFace.shade`). */
	const sky = vc.w;
	// The relief of the break itself: chips, each flat at its own slant, and smaller ones off them (`wallFracture`).
	const fr = texture(wallFracture(), vec2(a, mix(v, across, top)).div(0.3));
	// Sharp-edged, broken or not, nothing feathered between; where the break starts wanders with the chips at its
	// edge, so the rim is chipped, not drawn along the grid's triangles.
	const broken = smoothstep(0.003, 0.007, depth.mul(fr.z.mul(0.5).add(0.75)));
	// Mostly cement paste with sand in it, a little paler and cooler than the weathered face; here and there a stone
	// of the aggregate broken through or bared (of the stones in the map, a share that grows a little with depth).
	const sand = agg.w;
	const inStone = step(0.42, agg.z);
	const bared = inStone.mul(step(agg.w, smoothstep(0.02, 0.25, depth).mul(0.14).add(0.26)));
	const grain = fract(agg.w.mul(13.7));
	const stoneCol = mix(color(STONE_GREY), color(STONE_BROWN), step(0.62, fract(agg.w.mul(7.1)))).mul(
		grain.mul(0.3).add(0.85),
	);
	let fresh: V3 = mix(color(PASTE).mul(sand.mul(0.12).add(0.94)), stoneCol, bared);
	// Each big chip a shade of its own, and the crevices between them dark.
	fresh = fresh.mul(fr.w.sub(0.5).mul(0.05).add(1));
	fresh = fresh.mul(
		float(1).sub(
			float(1)
				.sub(smoothstep(0, 0.5, fr.z))
				.mul(0.1),
		),
	);
	// The reinforcement itself is real (`WallView`'s bars, where `rebarRuns` has them); here, the bed each bar lay
	// in, where the paste has broken back to it, a channel in shadow behind the bar, and rust bled out round it.
	// Where each bar is, as `rowAt`, `rowDepthAt`, `colAt` and `colDepthAt` have it, the same sums.
	const rowK = clamp(floor(v.sub(REBAR.rowFrom).div(REBAR.rowStep).add(0.5)), 0, REBAR.rows - 1);
	const rowV = rowK
		.mul(REBAR.rowStep)
		.add(REBAR.rowFrom)
		.add(sin(rowK.mul(2.41).add(wallId.mul(1.7))).mul(0.012))
		.add(sin(ab.mul(1.1).add(rowK.mul(0.7))).mul(0.006))
		.add(sin(ab.mul(4.3).add(rowK)).mul(0.002));
	const rowZ = sin(rowK.mul(1.93).add(wallId.mul(0.9)))
		.mul(0.006)
		.add(sin(ab.mul(0.9).add(rowK)).mul(0.002))
		.add(REBAR.rowDepth);
	const colM = max(floor(ab.sub(REBAR.colFrom).div(REBAR.colStep).add(0.5)), 0);
	const colA = colM
		.mul(REBAR.colStep)
		.add(REBAR.colFrom)
		.add(sin(colM.mul(1.37).add(wallId.mul(2.3))).mul(0.015))
		.add(sin(v.mul(1.6).add(colM.mul(0.9))).mul(0.006))
		.add(sin(v.mul(5.1).add(colM)).mul(0.002));
	const colZ = sin(colM.mul(2.9).add(wallId.mul(1.1)))
		.mul(0.004)
		.add(sin(v.mul(1.3).add(colM)).mul(0.002))
		.add(REBAR.colDepth);
	const hb = v.sub(rowV);
	const vb = ab.sub(colA);
	const hReach = smoothstep(rowZ.sub(REBAR.rowRadius * 2.5), rowZ.sub(REBAR.rowRadius * 0.5), depth);
	const vReach = smoothstep(colZ.sub(REBAR.colRadius * 2.5), colZ.sub(REBAR.colRadius * 0.5), depth).mul(
		step(v, REBAR.top),
	);
	const hBed = float(1)
		.sub(smoothstep(REBAR.rowRadius * 0.7, REBAR.rowRadius * 2.4, hb.abs()))
		.mul(hReach)
		.mul(clamp(pv.reciprocal().mul(REBAR.rowRadius), 0, 1));
	const vBed = float(1)
		.sub(smoothstep(REBAR.colRadius * 0.7, REBAR.colRadius * 2.4, vb.abs()))
		.mul(vReach)
		.mul(clamp(pa.reciprocal().mul(REBAR.colRadius), 0, 1));
	const bed = max(hBed, vBed).mul(face).mul(broken);
	// (Its sides slope down into it.)
	slopeV = slopeV.add(step(0, hb).mul(2).sub(1).mul(hBed).mul(face).mul(broken).mul(0.8));
	slopeA = slopeA.add(step(0, vb).mul(2).sub(1).mul(vBed).mul(face).mul(broken).mul(0.8));
	const stain = max(
		float(1)
			.sub(smoothstep(REBAR.rowRadius, REBAR.rowRadius * 7, hb.abs()))
			.mul(smoothstep(rowZ.sub(0.07), rowZ.sub(REBAR.rowRadius), depth)),
		float(1)
			.sub(smoothstep(REBAR.colRadius, REBAR.colRadius * 7, vb.abs()))
			.mul(smoothstep(colZ.sub(0.07), colZ.sub(REBAR.colRadius), depth))
			.mul(step(v, REBAR.top)),
	).mul(runs.x.mul(0.6).add(0.6));
	fresh = mix(fresh, color(RUST_STAIN), stain.mul(0.35).min(0.45));
	fresh = mix(fresh, color(RUST).mul(0.55), bed.mul(0.75));
	// Deeper in, damper and darker than the dry face.
	fresh = fresh.mul(float(1).sub(smoothstep(0.04, 0.38, depth).mul(0.2)));

	// ---- All of it together ----
	// The marks are paint (premultiplied): over the face, not into the broken concrete.
	const painted = wear.mul(float(1).sub(broken));
	col = col.mul(float(1).sub(paint.w.mul(painted))).add(paint.xyz.mul(painted));
	col = mix(col, fresh, broken);
	col = mix(col, color(DUST).mul(blot.y.mul(0.15).add(0.9)), dust.mul(float(1).sub(broken)).mul(0.08));
	col = mix(col, color(SOOT), soot.mul(0.85));
	// Down in a hollow less of the sky reaches it: the sky's light (and the city's round it) is shaded by how much
	// it sees (`aoNode`), and so, by less, is all of it, so the hollow reads by night under the lamps too, and
	// in the sun under its lip.
	col = col.mul(sky.mul(0.4).add(0.6));
	// Rain: darker and glossier, the streaks darker still.
	const wet = WEATHER.wet;
	col = col.mul(mix(float(1), mix(float(0.7), float(0.55), rain), wet));

	let rough: F = mix(c.roughness, float(0.62), coping.mul(0.6));
	rough = mix(rough, float(0.55), damp.mul(0.5));
	rough = mix(rough, float(0.72), paint.w.mul(painted));
	rough = mix(rough, float(0.96), broken);
	rough = mix(rough, rough.mul(mix(float(0.55), float(0.35), rain)), wet);

	// The fracture's chips, over broken concrete (laid as slopes of the face: a hollow's planes lean only a little).
	const chip = broken.mul(face).mul(0.3 * 2 * FRACTURE_SLOPE);
	slopeA = slopeA.add(fr.x.sub(0.5).mul(chip));
	slopeV = slopeV.add(fr.y.sub(0.5).mul(chip));
	// The normal: the concrete's own relief over the face as dented, then the slopes worked out above, and in
	// broken concrete the stones' bumps (by how the aggregate's height changes from pixel to pixel).
	const slopeFace = along3
		.mul(slopeA)
		.add(vec3(0, 1, 0).mul(slopeV))
		.mul(face)
		.add(back3.mul(edge.mul(0.9)));
	const tilt = cameraViewMatrix.mul(vec4(slopeFace.negate(), 0)).xyz;
	// In broken concrete the planes it broke along are lit by the mesh's own normals, smooth across each (they're
	// flat to begin with) and turning sharply only where one plane steps down to the next: the grid's triangles
	// never show. The chips and the grain do the small scale.
	const surfaceNormal = mix(c.normal, normalView, broken.mul(0.85)).normalize();
	const bentView = surfaceNormal.add(tilt).normalize();
	// (And the stones a touch proud of the paste, bared ones more, by how their height changes from pixel to pixel.)
	const bump = agg.z.mul(bared.mul(0.5).add(0.5)).mul(broken).mul(0.0014);
	const dpx = positionView.dFdx();
	const dpy = positionView.dFdy();
	const r1 = dpy.cross(bentView);
	const r2 = bentView.cross(dpx);
	const det = dpx.dot(r1);
	const grad = det.sign().mul(r1.mul(bump.dFdx()).add(r2.mul(bump.dFdy())));
	const bumped = det.abs().mul(bentView).sub(grad).normalize();

	m.colorNode = vec4(col, 1);
	m.roughnessNode = rough;
	m.aoNode = sky;
	m.normalNode = mix(bentView, bumped, broken.mul(step(0.000001, det.abs())));
	const faces = (to: THREE.Node<"vec3">) => normalWorld.dot(to).max(0) as THREE.Node<"float">;
	m.emissiveNode = col.mul(sky).mul(beaconWash(faces).add(searchWash(faces)));
	wall = m;
	return m;
}

/** The colour of the boundary walls' broken concrete, for what's knocked off them. */
export const WALL_FRESH = PASTE;

let rebar: THREE.MeshStandardNodeMaterial | null = null;

/**
 * The bared reinforcement (`WallView`'s bars): rusted steel, its rust
 * flaking and pitted along it, the ribs of a deformed bar round it, paste
 * still grey on it where it came out of the concrete. Its meshes carry, in
 * their vertex colour, the colour of each point (rust, wire or concrete) and,
 * as alpha, how much of the sky it sees there; in their UVs, how far along
 * the bar it is and round it.
 */
export function rebarMaterial(): THREE.MeshStandardNodeMaterial {
	if (rebar) return rebar;
	const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0.1 });
	m.name = "rebar";
	const vc = attribute<"vec4">("color", "vec4");
	const t = uv();
	const rust = texture(wallDetail(), vec2(t.x.mul(1.7), t.y.mul(0.11)));
	// (Rust is red; the concrete still stuck to it grey, and none of this is on that.)
	const steel = clamp(vc.x.sub(vc.z).mul(6), 0, 1);
	// Ribs round the bar every centimetre, fading out before they'd shimmer.
	const along = t.x.div(0.011);
	const rib = smoothstep(0.32, 0.5, fract(along).sub(0.5).abs())
		.mul(clamp(fwidth(along).reciprocal().mul(0.35).sub(0.2), 0, 1))
		.mul(steel);
	// Flaking: darker scale, and brighter orange where it's flaked off fresh.
	const scale = smoothstep(0.55, 0.75, rust.x).mul(steel);
	const flake = smoothstep(0.62, 0.8, rust.y).mul(steel);
	const tone = vc.xyz
		.mul(rust.y.mul(0.35).add(0.8))
		.mul(mix(float(1), float(0.62), scale))
		.mul(float(1).sub(rib.mul(0.22)));
	const col = mix(tone, tone.mul(vec3(1.35, 1.05, 0.8)), flake.mul(float(1).sub(scale)).mul(0.6));
	m.colorNode = vec4(col, 1);
	m.roughnessNode = mix(float(0.7), float(0.95), scale).sub(rib.mul(0.05));
	m.aoNode = vc.w;
	rebar = m;
	return m;
}
