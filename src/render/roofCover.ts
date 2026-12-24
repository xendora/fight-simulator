import {
	abs,
	clamp,
	float,
	floor,
	fract,
	max,
	min,
	mix,
	sin,
	smoothstep,
	step,
	texture,
	uniform,
	vec2,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { WEATHER } from "./weather";

/**
 * The top of a flat roof, in the gritty look: worked out in the buildings' own shader (see `facade`), by
 * where a point is, so every roof is still the same program and what differs is in uniforms.
 */

/** A roof (the gritty look): what's on it and how big (metres). */
export const ROOF = {
	/** The coping stones along its edge: how wide, how long each, and how deep its face is down the parapet. */
	coping: 0.3,
	copingLength: 0.6,
	copingDrop: 0.09,
	/** The felt or gravel turned up against the parapet inside its coping. */
	upstand: 0.09,
	/** Felt comes in rolls this wide; paving slabs on a roof terrace are this big. */
	roll: 1,
	paver: 0.6,
	/** Its covering: felt (dark, with mineral grit), gravel, and paving slabs. */
	felt: 0x37322f,
	gravel: 0x5c5852,
	pavers: 0x928d84,
	/** A skylight: how wide its frame is, how far apart its bars, and how far round it the roof's dirty. */
	light: { frame: 0.06, bars: 0.62, bar: 0.035, round: 0.22 },
	/** Wet: how much darker, and how much smoother. */
	wetDark: 0.32,
	wetGloss: 0.6,
} as const;

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;

/** A steady number in 0..1 for a number (and another, from the same one, for each `salt`). */
const hashOf = (n: F, salt = 0): F => fract(sin(n.mul(12.9898).add(salt * 7.123 + 4.1414)).mul(43758.5453));
const hash2 = (v: V2, salt = 0): F =>
	fract(
		sin(
			v.x
				.mul(12.9898)
				.add(v.y.mul(78.233))
				.add(salt * 3.17),
		).mul(43758.5453),
	);
/** How far outside a box (its middle at 0, half this size) a point is: negative inside. */
const boxDistance = (q: V2, half: V2): F => max(abs(q).sub(half).x, abs(q).sub(half).y);

/**
 * A building's roof, as `roofNodes` needs it: its footprint (middle, half size: that of what stands on it, for a point
 * on top of that), its covering (felt, gravel, pavers), its coping's colour, its seed, which way its felt is laid, and
 * its skylights (middle, half size: one with none is out of sight).
 */
export interface RoofUniforms {
	foot: THREE.Node<"vec4">;
	cover: THREE.UniformNode<"vec3", THREE.Vector3>;
	coping: THREE.UniformNode<"color", THREE.Color>;
	seed: THREE.UniformNode<"vec2", THREE.Vector2>;
	across: THREE.UniformNode<"float", number>;
	skylights: readonly THREE.UniformNode<"vec4", THREE.Vector4>[];
}

/**
 * The top of a roof, at a point `p` (x, z) whose screen slopes are `gx`, `gy`: its colour, roughness and
 * the slope of its normal (along x, along z). Coping stones along its edge, the covering turned up against
 * them, then felt in lapped rolls, gravel, or paving slabs each a little out of level. What lies flat is painted
 * on it: its skylights, with the dirt round them, and a drain in one corner with the wet that gathers round it.
 * (What stands up from it is really there: see content/outside.ts.) Grit, dirt and puddles by where it is; darker
 * and glossier in the rain. Textures are read with their slopes given, since this is worked out only where there's
 * roof.
 */
export function roofNodes(
	p: V2,
	gx: V2,
	gy: V2,
	R: RoofUniforms,
	detailMap: THREE.Texture,
): { colour: V3; rough: F; slope: V2 } {
	const read = (k: number, offset: V2 | null = null) =>
		texture(detailMap, offset ? p.mul(k).add(offset) : p.mul(k)).grad(gx.mul(k), gy.mul(k));
	const rel = p.sub(R.foot.xy);
	const inX = R.foot.z.sub(abs(rel.x));
	const inZ = R.foot.w.sub(abs(rel.y));
	// Nearest an end (x), the edge runs along z.
	const nearEnd = step(inX, inZ);
	const fromEdge = min(inX, inZ);
	const outward = mix(vec2(0, rel.y.sign()), vec2(rel.x.sign(), 0), nearEnd);
	const alongEdge = mix(p.x, p.y, nearEnd);
	const px = max(gx.length(), gy.length());

	// The covering: felt in rolls (lapped, each a shade of its own, flecked with grit), gravel, or paving.
	const grit = read(3.1);
	const lumps = read(0.9);
	const broad = read(1 / 5.5, R.seed);
	const across = mix(p.y, p.x, R.across);
	const rollAt = across.div(ROOF.roll);
	const rollId = floor(rollAt);
	const lap = float(1).sub(smoothstep(0.02, 0.05, fract(rollAt)));
	const felt = uniform(new THREE.Color(ROOF.felt))
		.mul(hashOf(rollId.add(R.seed.x)).mul(0.16).add(0.92))
		.mul(grit.z.mul(0.3).add(0.85))
		.mul(lap.mul(0.25).add(1));
	// (Each stone of the gravel a speck of its own, fading into an even grey where they're smaller than a pixel.)
	const stone = floor(p.mul(55));
	const speck = hash2(stone)
		.sub(0.5)
		.mul(float(1).sub(smoothstep(0.006, 0.02, px)));
	const gravel = uniform(new THREE.Color(ROOF.gravel))
		.mul(grit.z.mul(0.5).add(0.72))
		.mul(lumps.z.mul(0.5).add(0.75))
		.mul(grit.x.mul(0.45).add(0.55))
		.mul(speck.mul(0.8).add(1));
	const slabAt = p.div(ROOF.paver);
	const slabId = floor(slabAt);
	const inSlab = fract(slabAt);
	const slabJoint = float(1).sub(
		smoothstep(0.012, 0.03, min(min(inSlab.x, float(1).sub(inSlab.x)), min(inSlab.y, float(1).sub(inSlab.y)))),
	);
	const pavers = uniform(new THREE.Color(ROOF.pavers))
		.mul(hash2(slabId, 1).mul(0.16).add(0.9))
		.mul(grit.z.mul(0.2).add(0.9))
		.mul(float(1).sub(slabJoint.mul(0.7)));
	const covering = felt.mul(R.cover.x).add(gravel.mul(R.cover.y)).add(pavers.mul(R.cover.z));
	const coverRough = mix(float(0.9), float(0.6), lap).mul(R.cover.x).add(R.cover.y.mul(0.95)).add(R.cover.z.mul(0.82));
	const coverSlope = vec2(0, 0)
		.add(
			// (A lap stands a little proud, its edge toward the next roll.)
			mix(vec2(0, lap.mul(-0.5)), vec2(lap.mul(-0.5), 0), R.across).mul(R.cover.x),
		)
		.add(vec2(hash2(slabId, 2), hash2(slabId, 3)).sub(0.5).mul(0.06).mul(R.cover.z))
		.add(grit.xy.sub(0.5).mul(0.5).mul(R.cover.y));

	// Dirt where water stands and dries: broad patches by where they are, and along the foot of the parapet.
	const drift = broad.z
		.sub(0.45)
		.clamp(0, 0.5)
		.mul(0.6)
		.add(
			float(1)
				.sub(smoothstep(0, 0.6, fromEdge.sub(ROOF.coping)))
				.mul(0.18),
		);

	// Its skylights: panes in a frame, with bars across them, and dirt gathered round the kerb each is on.
	const S = ROOF.light;
	let away: F = float(1e3);
	let bars: F = float(1);
	let into: V2 = vec2(0, 0);
	for (const light of R.skylights) {
		const q = p.sub(light.xy);
		const d = boxDistance(q, light.zw);
		const nearer = step(d, away);
		// (The bars go across the long way of it.)
		const long = mix(q.x, q.y, step(light.z, light.w));
		const between = abs(fract(long.div(S.bars)).sub(0.5)).mul(S.bars);
		bars = mix(bars, step(S.bar / 2, between), nearer);
		into = mix(
			into,
			mix(vec2(0, q.y.sign()), vec2(q.x.sign(), 0), step(abs(q.y).sub(light.w), abs(q.x).sub(light.z))),
			nearer,
		);
		away = min(away, d);
	}
	const sky = step(away, 0);
	const skyGlass = step(away, -S.frame).mul(bars);
	const boxHalo = float(1)
		.sub(smoothstep(0, S.round, away))
		.mul(float(1).sub(sky));
	// A drain in one corner, the wet round it.
	const drainAt = p.sub(R.foot.xy.sub(R.foot.zw).add(0.75)).length();
	const drain = float(1).sub(smoothstep(0.08, 0.09, drainAt));
	const drainWet = float(1).sub(smoothstep(0.1, 0.8, drainAt));

	const halo = clamp(boxHalo.mul(0.5).add(drainWet.mul(0.35)), 0, 0.7);
	let colour: V3 = covering.mul(float(1).sub(drift)).mul(float(1).sub(halo));
	colour = mix(colour, vec3(0.24, 0.245, 0.24), sky.sub(skyGlass));
	colour = mix(colour, vec3(0.025, 0.03, 0.035), skyGlass);
	colour = mix(colour, vec3(0.03, 0.03, 0.03), drain);
	let rough: F = coverRough.add(drift.mul(0.1)).sub(drainWet.mul(0.3));
	rough = mix(rough, float(0.08), skyGlass);
	let slope: V2 = coverSlope;
	slope = mix(slope, into.mul(step(-S.frame, away)).mul(0.6), sky.sub(skyGlass));
	slope = mix(slope, vec2(0, 0), skyGlass);

	// The coping: stones along the edge, each a shade of its own, rounded off at the outside, dripping inside.
	const copingId = floor(alongEdge.div(ROOF.copingLength)).add(nearEnd.mul(31));
	const inStone = fract(alongEdge.div(ROOF.copingLength));
	const copingJoint = float(1).sub(smoothstep(0.008, 0.02, min(inStone, float(1).sub(inStone))));
	const onCoping = step(fromEdge, ROOF.coping);
	const onUpstand = step(ROOF.coping, fromEdge).mul(step(fromEdge, ROOF.coping + ROOF.upstand));
	const copingColour = R.coping
		.mul(hashOf(copingId, 1).mul(0.12).add(0.92))
		.mul(grit.z.mul(0.24).add(0.88))
		.mul(float(1).sub(copingJoint.mul(0.5)))
		.mul(float(1).sub(broad.z.sub(0.5).clamp(0, 0.5).mul(0.5)));
	const rim = float(1).sub(smoothstep(0.01, 0.04, fromEdge));
	const lip = smoothstep(ROOF.coping - 0.03, ROOF.coping, fromEdge);
	colour = mix(colour, copingColour, onCoping);
	colour = mix(colour, mix(felt, gravel, R.cover.y).mul(0.55), onUpstand);
	rough = mix(rough, float(0.8), onCoping);
	slope = mix(slope, outward.mul(rim.mul(0.8).sub(lip.mul(0.6))), onCoping);
	slope = mix(slope, outward.mul(-0.9), onUpstand);

	// Rain: darker, and glossy.
	colour = colour.mul(float(1).sub(WEATHER.wet.mul(ROOF.wetDark)));
	rough = rough.mul(float(1).sub(WEATHER.wet.mul(ROOF.wetGloss))).clamp(0.05, 1);
	return { colour, rough, slope };
}
