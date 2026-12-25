import {
	cameraViewMatrix,
	color,
	Fn,
	float,
	fwidth,
	If,
	max,
	min,
	mix,
	normalWorld,
	positionWorld,
	smoothstep,
	step,
	texture,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { PAVING } from "../anim/paving";
import { hashNode } from "./street";
import { PAVING_COLOURS } from "./streetPaint";
import { surface } from "./surfaces";
import { LAMP, WEATHER } from "./weather";

/**
 * The streets beyond the walls (the gritty look): the city going on past the
 * block, its roads cobbled as the block's are, with kerbs and pavements of
 * flags, and the towers of the skyline (`skyline.ts`) standing in its blocks.
 * Mostly seen from high up and at a glancing angle, so it's worked out in the
 * shader from where a point is, with nothing painted: what's finer than a
 * pixel fades to its average.
 */

type F = THREE.Node<"float">;

/** How the streets beyond the walls are laid out (metres from the middle of the block, the same either way). */
export const OUTSKIRTS = {
	/**
	 * The middle of the roads, each way: one down the middle, then one every `pitch` from `first` (the first
	 * runs round the walls). Mirrored: so a road at x = ±38, ±78, ..., and at x = 0.
	 */
	first: 38,
	pitch: 40,
	/** Half a road, kerb to kerb (setts), and its kerb stones. */
	road: 4,
	kerb: PAVING.kerb.width,
	/** From a road's middle to where the buildings stand (the rest is pavement). */
	line: 7,
	/** Street lamps along every road, at both kerbs, every so far (only their light on the street is drawn). */
	lamps: 24,
	/** How far out it all goes (the ground beyond stops there). */
	far: 200,
} as const;

/** How far `v` (along x or z) is from the middle of the nearest road across that way. */
export function toRoad(v: number): number {
	const a = Math.abs(v);
	const P = OUTSKIRTS.pitch;
	const f = (a - OUTSKIRTS.first) / P + 0.5;
	return Math.min(a, Math.abs(f - Math.floor(f) - 0.5) * P);
}

/** The same, in the shader. */
function toRoadNode(v: F): F {
	const a = v.abs();
	return min(a, a.sub(OUTSKIRTS.first).div(OUTSKIRTS.pitch).add(0.5).fract().sub(0.5).abs().mul(OUTSKIRTS.pitch));
}

/** A block of the city beyond the walls, from building line to building line. */
export interface Plot {
	x0: number;
	x1: number;
	z0: number;
	z1: number;
	/** Which ring of blocks out from the walls it's in (1: just over the road round them). */
	ring: number;
}

/** Every block beyond the walls (none inside them: `inner` is the walls' half size). */
export function outskirtsBlocks(inner: number): Plot[] {
	const { first, pitch, line, far } = OUTSKIRTS;
	const lines: number[] = [0];
	for (let v = first; v <= far; v += pitch) lines.push(v, -v);
	lines.sort((a, b) => a - b);
	const spans: [number, number][] = [];
	for (let k = 0; k + 1 < lines.length; k++) {
		const a = (lines[k] as number) + line;
		const b = (lines[k + 1] as number) - line;
		if (b - a > 6) spans.push([a, b]);
	}
	const out: Plot[] = [];
	for (const [x0, x1] of spans) {
		for (const [z0, z1] of spans) {
			const reach = Math.max(Math.abs(x0), Math.abs(x1), Math.abs(z0), Math.abs(z1));
			if (reach <= inner + 1) continue;
			// (Counted in roads crossed from the one round the walls.)
			const near = Math.max(Math.min(Math.abs(x0), Math.abs(x1)), Math.min(Math.abs(z0), Math.abs(z1)));
			out.push({ x0, x1, z0, z1, ring: 1 + Math.max(0, Math.floor((near - first) / pitch)) });
		}
	}
	return out;
}

/** The granite of the setts and kerbs, and the concrete of the flags: metres a tile covers. */
/** Stone by stone only where a pixel covers less ground than this (metres): about where a stone's own tone has
 * faded out (`tones`); further off, each place's average. */
const DETAIL = 0.1;
const GRANITE_TILE = 0.5;
const FLAG_TILE = 1.2;
/** The forecourts under and round the towers: big concrete slabs, a little warmer than the flags. */
const FORECOURT = 0x6f6c66;
/** The sand and grit in the setts' joints. */
const GRIT = 0x3d3a35;

/** The ground beyond the walls: cobbled roads, kerbs, pavements of flags, and the forecourts of the towers. */
export function beyondMaterial(): THREE.MeshStandardNodeMaterial {
	const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
	m.name = "beyond";
	const P = vec2(positionWorld.x, positionWorld.z);
	const dX = toRoadNode(P.x);
	const dZ = toRoadNode(P.y);
	// The nearest road, and which way it runs: near a road down z (`dX` small), the traffic goes along z.
	const alongZ = step(dX, dZ);
	const e = min(dX, dZ);
	const R = OUTSKIRTS.road;
	const K = OUTSKIRTS.kerb;
	const sett = float(1).sub(step(R, e));
	const kerb = step(R, e).mul(float(1).sub(step(R + K, e)));
	const flag = step(R + K, e).mul(float(1).sub(step(OUTSKIRTS.line, e)));
	const court = step(OUTSKIRTS.line, e);
	// Along the way the road runs (`a`), and across it (`b`); the same for the pavement beside it.
	const a = mix(P.x, P.y, alongZ);
	const b = mix(P.y, P.x, alongZ);
	const pw = max(fwidth(P.x), fwidth(P.y)).max(0.0001);
	const pwA = fwidth(a).max(0.0001);
	const pwB = fwidth(b).max(0.0001);

	// (Read outside the branch below: the slopes the textures in it are read with, the whole sheet's grain of
	// stains and puddles, each place's own paint, and the ground's own normal.)
	const dPx = P.dFdx();
	const dPy = P.dFdy();
	const macro = texture(surface("concrete").detail, P.mul(0.031)).z;
	const paint = color(PAVING_COLOURS.sett)
		.mul(sett)
		.add(color(PAVING_COLOURS.kerb).mul(kerb))
		.add(color(PAVING_COLOURS.flag).mul(flag))
		.add(color(FORECOURT).mul(court));
	const stain = macro.sub(0.5).mul(0.35).add(1);
	const N0 = normalWorld;
	const flat = cameraViewMatrix.mul(vec4(N0, 0)).xyz.normalize();

	// Stone by stone only where a pixel is a few centimetres of ground or less (`DETAIL`): further off (most of
	// what's out here, seen from inside the walls), each stone has faded to its average anyway, so the average is
	// all that's worked out. A branch on how big a pixel is, so whole stretches of it skip it together. (Each
	// value is a branch of its own, `pick`: close to, the stones are worked out for each, but there are few of them.)
	const detailed = () => {
		// Setts: courses across the traffic (a course every `course` along the road), each sett its own length and
		// moved along its course. Flags: a stretcher bond along the pavement. Kerbs: a metre each. Forecourts: slabs.
		const S = PAVING.sett;
		const FL = PAVING.flag;
		const course = sett.mul(S.course).add(flag.mul(FL.d)).add(kerb.mul(1000)).add(court.mul(1.5));
		// (Setts' courses run across the road: their rows are along `a`; the rest have rows across it, along `b`.)
		const rowAt = mix(b, a, sett);
		const alongAt = mix(a, b, sett);
		const j = rowAt.div(course).floor();
		const rowSeed = hashNode(j.mul(1.618).add(alongZ.mul(0.37)).add(0.11));
		const settLen = rowSeed
			.mul(S.lengths.length)
			.floor()
			.mul(0.02)
			.add(S.lengths[0] as number);
		const len = sett.mul(settLen).add(flag.mul(FL.w)).add(kerb.mul(PAVING.kerb.length)).add(court.mul(1.5));
		const odd = j.sub(j.div(2).floor().mul(2));
		const shift = sett.mul(settLen.mul(hashNode(j.add(0.5)).mul(0.5).add(0.25))).add(flag.mul(odd).mul(FL.w * 0.5));
		const fa = alongAt.add(shift).div(len);
		const i = fa.floor();
		const u = fa.fract();
		const v = rowAt.div(course).fract();
		const id = hashNode(i.mul(12.9898).add(j.mul(78.233)).add(sett.mul(0.31)).add(kerb.mul(0.57)).add(court.mul(0.73)));
		// How far from a stone's edge (metres), each way.
		const eU = min(u, float(1).sub(u)).mul(len);
		const eV = min(v, float(1).sub(v)).mul(course);
		const pwU = mix(pwA, pwB, sett);
		const pwV = mix(pwB, pwA, sett);
		const joint0 = sett.mul(S.joint).add(flag.mul(FL.joint)).add(kerb.mul(PAVING.kerb.joint)).add(court.mul(0.006));
		// (Joints sharp near, their average far: a sett's fade early, as a waffle of lines reads as a grid.)
		const line = (edge: F, w: F, size: F) => {
			const width = max(joint0, w.mul(0.5));
			const sharp = float(1)
				.sub(smoothstep(width.sub(w.mul(0.75)), width.add(w.mul(0.75)), edge))
				.mul(joint0.mul(2.5).div(width).min(1));
			const crisp = float(1).sub(smoothstep(size.mul(0.12), size.mul(0.45), w));
			return mix(joint0.div(size), sharp, crisp);
		};
		const jU = line(eU, pwU, len);
		const jV = line(eV, pwV, course);
		// Where the kerb meets the road, and the pavement its forecourt: a seam.
		const seam = float(1)
			.sub(smoothstep(0.008, pw.mul(0.75).add(0.012), min(e.sub(R).abs(), e.sub(OUTSKIRTS.line).abs())))
			.mul(float(1).sub(smoothstep(0.03, 0.08, pw)));
		const joint = max(max(jU, jV), seam);

		// Grain: granite for setts and kerbs, concrete for the rest, each stone its own part of the tile.
		const moved = vec2(id.mul(17.31), id.mul(7.37).fract().mul(11.13));
		const granite = surface("granite");
		const concrete = surface("concrete");
		const gC = P.div(GRANITE_TILE).add(moved);
		const cC = P.div(FLAG_TILE).add(moved);
		const gx = dPx.div(GRANITE_TILE);
		const gy = dPy.div(GRANITE_TILE);
		const cx = dPx.div(FLAG_TILE);
		const cy = dPy.div(FLAG_TILE);
		const gN = texture(granite.normal, gC).grad(gx, gy).xyz.mul(2).sub(1);
		const gD = texture(granite.detail, gC).grad(gx, gy);
		const cN = texture(concrete.normal, cC).grad(cx, cy).xyz.mul(2).sub(1);
		const cD = texture(concrete.detail, cC).grad(cx, cy);
		// (And a far larger sample, for the wear and the water: stains, and the low places puddles lie in.)
		const stony = sett.add(kerb);
		const detail = mix(cD, gD, stony);
		const grain = mix(cN.xy, gN.xy, stony).mul(sett.mul(1).add(kerb.mul(0.7)).add(flag.mul(0.45)).add(court.mul(0.35)));

		// Each stone's tone (fading with the stone's size on screen), its grain and pits.
		const footprint = pwA.mul(pwB).div(len.mul(course));
		const tones = float(1).sub(smoothstep(0.15, 0.6, footprint));
		const spread = sett.mul(0.6).add(kerb.mul(0.16)).add(flag.mul(0.16)).add(court.mul(0.22));
		const tone = hashNode(id.add(0.31)).sub(0.5).mul(spread).mul(tones).add(1);
		const other = hashNode(id.add(0.13));
		const pale = sett.mul(step(0.88, other)).mul(0.3);
		const darker = sett.mul(float(1).sub(step(0.11, other))).mul(0.32);
		const varies = sett.mul(0.6).add(kerb.mul(0.5)).add(flag.mul(0.16)).add(court.mul(0.2));
		const grainColour = float(1)
			.add(detail.z.sub(0.5).mul(varies).mul(2))
			.mul(mix(float(0.6), float(1), detail.x));
		// Wear: the wheels' tracks down a road polished darker; stains here and there on all of it.
		const tracks = smoothstep(0.5, 1.1, e)
			.mul(float(1).sub(smoothstep(2.2, 3.0, e)))
			.mul(sett);
		const stone = paint
			.mul(tone.mul(grainColour))
			.mul(float(1).add(pale.mul(tones)).sub(darker.mul(tones)))
			.mul(float(1).sub(tracks.mul(0.12)))
			.mul(stain)
			.mul(sett.mul(WEATHER.setts).add(1));
		const gritColour = color(GRIT).mul(gD.z.mul(0.6).add(0.7));
		const colour = mix(stone, mix(paint.mul(0.42), gritColour, sett), joint);
		let rough: F = mix(float(0.62), float(0.94), detail.y)
			.mul(float(1).sub(tracks.mul(0.18)))
			.mul(float(1).sub(court.mul(0.05)));
		rough = mix(rough, float(0.97), joint);
		const ao = mix(float(1), mix(float(0.7), float(0.5), sett), joint);

		// Each stone's shape: a sett domed, the rest flat with a little chamfer, leaning its own way.
		const shaped = float(1).sub(smoothstep(0.01, 0.03, pw));
		const lean = sett
			.mul(0.1)
			.add(float(1).sub(sett).mul(0.03))
			.mul(float(1).sub(smoothstep(0.15, 0.6, footprint)));
		const dome = sett.mul(0.5);
		const tU = u
			.sub(0.5)
			.mul(dome)
			.add(hashNode(id.mul(91.7)).sub(0.5).mul(lean));
		const tV = v
			.sub(0.5)
			.mul(dome)
			.add(hashNode(id.mul(53.3).add(0.1)).sub(0.5).mul(lean));
		// (In the road's frame: along `a` and across it, with the setts' rows along `a`.)
		const tA = mix(tU, tV, sett).mul(shaped);
		const tB = mix(tV, tU, sett).mul(shaped);
		const shapeWorld = vec2(mix(tA, tB, alongZ), mix(tB, tA, alongZ)).mul(float(1).sub(joint));
		const tilt = grain.mul(float(1).sub(joint.mul(0.4)));
		const N = normalWorld;
		// (The grain's tile runs its u along x and its v along z, as the street's does.)
		const bent = vec3(N.x.add(tilt.x).add(shapeWorld.x), N.y, N.z.add(tilt.y).add(shapeWorld.y));
		const normal = cameraViewMatrix.mul(vec4(bent, 0)).xyz.normalize();
		return { colour, rough, normal, ao, wet: detail.w.sub(0.5).mul(0.08).add(joint.mul(0.12)) };
	};
	// The average of a stretch of stones and their joints: a little darker than a stone, rougher, flat.
	const inReach = pw.lessThan(DETAIL);
	const fade = smoothstep(DETAIL * 0.45, DETAIL, pw);
	const pick = <N extends THREE.Node<"float"> | THREE.Node<"vec3">>(
		far: N,
		close: (d: ReturnType<typeof detailed>) => N,
	): N =>
		Fn(() => {
			const out = (far as THREE.Node<"vec3">).toVar();
			If(inReach, () => {
				// (Easing into the average toward the far edge, so there's no line where the stones stop.)
				out.assign(mix(close(detailed()) as THREE.Node<"vec3">, far as THREE.Node<"vec3">, fade));
			});
			return out;
		})() as unknown as N;
	const ao = pick(mix(float(0.95), float(0.85), sett), (d) => d.ao);
	const far = paint
		.mul(stain)
		.mul(mix(float(0.86), float(0.6), sett))
		.mul(sett.mul(WEATHER.setts).mul(0.8).add(1));
	let colour = pick(far, (d) => d.colour);
	let rough = pick(mix(float(0.86), float(0.9), sett), (d) => d.rough);
	let normal = pick(flat, (d) => d.normal);
	const wetV = pick(float(0), (d) => d.wet);

	// Water: in the gutters by the kerbs first, then the low places and the joints; rained on, far more of it, and
	// everything dark and glossy with the wet.
	const gutter = float(1)
		.sub(smoothstep(0.15, 0.9, float(R).sub(e)))
		.mul(sett);
	const level = macro.add(wetV).add(gutter.mul(0.22)).sub(court.mul(0.05));
	const lo = float(0.68).sub(WEATHER.wet.mul(0.2));
	const still = smoothstep(lo.sub(0.05), lo.add(0.01), level);
	const puddle = smoothstep(lo, lo.add(0.06), level);
	const damp = max(smoothstep(0.45, 0.7, level), WEATHER.wet.mul(0.9));
	colour = colour
		.mul(mix(float(1), mix(float(0.8), float(0.62), WEATHER.wet), damp))
		.mul(mix(float(1), float(0.45), puddle));
	rough = mix(rough, rough.mul(mix(float(0.75), float(0.28), WEATHER.wet)), damp);
	rough = mix(rough, float(0.05), puddle);
	normal = mix(normal, flat, still).normalize();
	m.colorNode = vec4(colour, 1);
	m.roughnessNode = rough;
	m.normalNode = normal;
	m.aoNode = ao.mul(mix(float(1), float(0.6), puddle));
	// Lit (by night), a pool of light on the street under each lamp, as inside the walls (`lampLight`), worked
	// out from where the nearest one stands: a step in from the kerb, every `OUTSKIRTS.lamps` along the road.
	const spacing = OUTSKIRTS.lamps;
	const along = a.div(spacing).add(0.5).fract().sub(0.5).mul(spacing);
	const across = e.sub(R + 0.6);
	const near = float(1).sub(smoothstep(0, LAMP.pool, vec2(along, across).length()));
	m.emissiveNode = colour.mul(color(LAMP.color)).mul(near.mul(near).mul(WEATHER.lamps).mul(LAMP.strength));
	return m;
}
