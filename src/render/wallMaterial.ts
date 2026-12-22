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
	normalFlat,
	normalView,
	normalWorld,
	positionView,
	positionWorld,
	sin,
	smoothstep,
	step,
	texture,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { WALL_DENTS } from "../anim/wallDents";
import { surfaceNodes } from "./surfaces";
import { MARKS, wallDetail, wallMarks } from "./wallPaint";
import { WEATHER } from "./weather";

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
	/** The reinforcement: bars this far apart each way, this thick, and their cover (horizontal bars outermost). */
	rebar: 0.25,
	bar: 0.008,
	cover: 0.24,
	coverUpright: 0.27,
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
 * Its meshes must have vertex colours, which it reads itself (they're not
 * a tint): red 1 − how blackened, green 1 − how deep it's dented (of
 * `WALL_DENTS.maxDepth`), blue 1 − how dusty (`WallView`); white is
 * untouched. Where it's dented it's broken concrete: paler, coarse, the
 * stones of its aggregate showing the deeper it goes, the reinforcement
 * bared and rusty past its cover, dust lying round the hollow.
 *
 * Texture reads: the concrete's normal and detail maps (2), the walls' own
 * detail map three ways (streaks, blotches, aggregate), and the marks sheet:
 * six in all.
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
	const vc = attribute<"vec3">("color", "vec3");
	const soot = float(1).sub(vc.x);
	const depth = float(1).sub(vc.y).mul(WALL_DENTS.maxDepth);
	const dust = float(1).sub(vc.z);
	// Sharp-edged: broken or not, nothing feathered between.
	const broken = smoothstep(0.002, 0.006, depth);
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
	// The reinforcement, bared past its cover: horizontal bars in front, upright ones behind.
	// (Never quite straight, nor quite where they were drawn on the plans.)
	const hb = fract(
		v
			.add(sin(ab.mul(1.1).add(floor(v.div(B.rebar)))).mul(0.012))
			.add(sin(ab.mul(4.3)).mul(0.003))
			.div(B.rebar),
	)
		.sub(0.5)
		.mul(B.rebar);
	const vb = fract(
		ab
			.add(sin(v.mul(1.6).add(floor(ab.div(B.rebar)))).mul(0.012))
			.add(sin(v.mul(5.1)).mul(0.003))
			.div(B.rebar),
	)
		.sub(0.5)
		.mul(B.rebar);
	// (Not all of a bar comes out at once: how much more breaking it takes to bare it wanders along it, so each
	// comes out of the concrete and goes back into it in its own places, half buried on the way.)
	const wander = (x: F, k: number): F =>
		sin(x.mul(7.3).add(k))
			.mul(0.5)
			.add(sin(x.mul(17.9).add(k * 2.1)).mul(0.3))
			.add(0.8)
			.mul(0.07);
	const hOut = smoothstep(
		wander(ab.add(floor(v.div(B.rebar)).mul(3.7)), 1.3).add(B.cover),
		wander(ab.add(floor(v.div(B.rebar)).mul(3.7)), 1.3).add(B.cover + 0.05),
		depth,
	);
	const vOut = smoothstep(
		wander(v.add(floor(ab.div(B.rebar)).mul(2.9)), 4.1).add(B.coverUpright),
		wander(v.add(floor(ab.div(B.rebar)).mul(2.9)), 4.1).add(B.coverUpright + 0.05),
		depth,
	);
	// As much of each bar shows as is bared: narrow where it's still half in the concrete.
	const hHalf = hOut.mul(B.bar);
	const vHalf = vOut.mul(B.bar);
	const hBar = float(1)
		.sub(smoothstep(hHalf.sub(pv), hHalf.add(pv), hb.abs()))
		.mul(step(0.08, hOut));
	const vBar = float(1)
		.sub(smoothstep(vHalf.sub(pa), vHalf.add(pa), vb.abs()))
		.mul(step(0.08, vOut))
		.mul(float(1).sub(hBar));
	const bar = max(hBar, vBar).mul(face).mul(broken);
	// The groove each lies in, broken out round it and in shadow.
	const hGroove = float(1)
		.sub(smoothstep(B.bar, B.bar * 3.4, hb.abs()))
		.mul(hOut)
		.mul(float(1).sub(hBar));
	const vGroove = float(1)
		.sub(smoothstep(B.bar, B.bar * 3.4, vb.abs()))
		.mul(vOut)
		.mul(float(1).sub(vBar));
	const barGroove = max(hGroove, vGroove).mul(face).mul(broken);
	// (Each round, lit across it as a cylinder; the groove's sides slope down to it.)
	slopeV = slopeV.sub(hb.div(B.bar).mul(hBar).mul(1.3)).add(step(0, hb).mul(2).sub(1).mul(hGroove).mul(0.7));
	slopeA = slopeA.sub(vb.div(B.bar).mul(vBar).mul(1.3)).add(step(0, vb).mul(2).sub(1).mul(vGroove).mul(0.7));
	const stain = max(
		float(1)
			.sub(smoothstep(B.bar, B.bar * 6, hb.abs()))
			.mul(hOut),
		float(1)
			.sub(smoothstep(B.bar, B.bar * 6, vb.abs()))
			.mul(vOut),
	);
	fresh = mix(fresh, color(RUST_STAIN), stain.mul(0.3));
	fresh = fresh.mul(float(1).sub(barGroove.mul(0.6)));
	fresh = mix(fresh, color(RUST).mul(grain.mul(0.5).add(0.75)), bar);
	// Deeper in, a little less of the sky reaches it (the planes' own slants, lit, do the rest).
	fresh = fresh.mul(float(1).sub(smoothstep(0.05, 0.4, depth).mul(0.12)));

	// ---- All of it together ----
	// The marks are paint (premultiplied): over the face, not into the broken concrete.
	const painted = wear.mul(float(1).sub(broken));
	col = col.mul(float(1).sub(paint.w.mul(painted))).add(paint.xyz.mul(painted));
	col = mix(col, fresh, broken);
	col = mix(col, color(DUST).mul(blot.y.mul(0.15).add(0.9)), dust.mul(float(1).sub(broken)).mul(0.08));
	col = mix(col, color(SOOT), soot.mul(0.85));
	// Rain: darker and glossier, the streaks darker still.
	const wet = WEATHER.wet;
	col = col.mul(mix(float(1), mix(float(0.7), float(0.55), rain), wet));

	let rough: F = mix(c.roughness, float(0.62), coping.mul(0.6));
	rough = mix(rough, float(0.55), damp.mul(0.5));
	rough = mix(rough, float(0.72), paint.w.mul(painted));
	rough = mix(rough, float(0.96), broken);
	rough = mix(rough, float(0.55), bar);
	rough = mix(rough, rough.mul(mix(float(0.55), float(0.35), rain)), wet);

	// The normal: the concrete's own relief over the face as dented, then the slopes worked out above, and in
	// broken concrete the stones' bumps (by how the aggregate's height changes from pixel to pixel).
	const slopeFace = along3
		.mul(slopeA)
		.add(vec3(0, 1, 0).mul(slopeV))
		.mul(face)
		.add(back3.mul(edge.mul(0.9)));
	const tilt = cameraViewMatrix.mul(vec4(slopeFace.negate(), 0)).xyz;
	// In broken concrete the faces are the flat planes it broke along: lit mostly by the mesh's own faces (whose
	// triangles are laid along the breaks), sharp at each edge between them, a little of its smoothed normal taking
	// the edge off any zigzag, and a little of the concrete's grain. (The flat normal is turned to face the same
	// way as the smooth one, whichever way the screen runs.)
	const flat = normalFlat.mul(step(0, normalFlat.dot(normalView)).mul(2).sub(1));
	const surfaceNormal = mix(c.normal, mix(normalView, flat, 0.65), broken.mul(0.85)).normalize();
	const bentView = surfaceNormal.add(tilt).normalize();
	// (And the bared stones a touch proud of the paste, by how their height changes from pixel to pixel.)
	const bump = agg.z.mul(bared).mul(broken).mul(float(1).sub(bar)).mul(0.0008);
	const dpx = positionView.dFdx();
	const dpy = positionView.dFdy();
	const r1 = dpy.cross(bentView);
	const r2 = bentView.cross(dpx);
	const det = dpx.dot(r1);
	const grad = det.sign().mul(r1.mul(bump.dFdx()).add(r2.mul(bump.dFdy())));
	const bumped = det.abs().mul(bentView).sub(grad).normalize();

	m.colorNode = vec4(col, 1);
	m.roughnessNode = rough;
	m.metalnessNode = bar.mul(0.25);
	m.normalNode = mix(bentView, bumped, broken.mul(step(0.000001, det.abs())));
	wall = m;
	return m;
}

/** The colour of the boundary walls' broken concrete, for what's knocked off them. */
export const WALL_FRESH = PASTE;
