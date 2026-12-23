import {
	abs,
	clamp,
	cos,
	dot,
	float,
	floor,
	fract,
	fwidth,
	ivec2,
	max,
	min,
	mix,
	sin,
	smoothstep,
	step,
	textureLoad,
	vec2,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { CRACK_LINES, DAMAGE_GRID } from "../anim/pavingDamage";

/**
 * What has happened to each stone of the street, for the ground's shader
 * (`streetMaterial` in street.ts): the contract between how the paving is
 * drawn and how it breaks.
 *
 * The street's shader works out, for each point of the ground, which stone
 * it is on (`StoneNodes`, the same sums as `stoneOf` in src/anim/paving.ts)
 * and asks `stoneDamage` what has happened to that stone and to this point
 * of it. It then draws what it's told: cracks, the bedding where the stone
 * has gone, the stone (or the piece of it this point is on) leaning, a
 * shade over it, and wider joints round it.
 *
 * What has happened to each stone is kept by `PavingDamage`
 * (src/anim/pavingDamage.ts) in one sheet over the block, a texel every
 * tenth of a metre, each stone's state written into every texel that is it:
 * R how cracked, G its stage, B the way to the hole that broke it, A how far
 * into its stage. Here it's read at the stone's middle, and the rest is
 * worked out from the stone's own number and where on it the point is: up to
 * three jagged cracks across it (stopping at its edges, as they're worked out
 * stone by stone), and once it's shattered, the pieces between them, each
 * leaning its own way, some broken out. And at a point just past a stone's edge
 * (`PAST`), it says what has become of the stone beside it (`stageAt`): where
 * that has gone, the street breaks the edge (`bite`).
 */

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;

/** A point of the ground, as the stone it's on. */
export interface StoneNodes {
	/** 0 sett, 1 flag, 2 plaza slab, 3 kerb stone, 4 none (indoors). */
	kind: F;
	/** The stone's middle, in the world (x, z). */
	centre: V2;
	/** Half the stone's size each way (metres, x and z). */
	half: V2;
	/** Where the point is on the stone, 0..1 each way (x, z). */
	uv: V2;
	/** The stone's own steady number (0..1). */
	id: F;
	/** How far the point is from the stone's nearest edge (metres). */
	edge: F;
	/** The point in the world (x, z). */
	at: V2;
}

/** What has happened to a stone, at a point of it. */
export interface DamageNodes {
	/** How much of a crack is at this point: 0 none, 1 right in one, open and dark. */
	crack: F;
	/** And of its chipped edges, either side of it, where fresh stone shows pale. */
	lip: F;
	/** 0: the stone is here; 1: it's gone from here (broken out, or lifted off), and the sand and earth it was laid on show. */
	gone: F;
	/** Which way the surface here leans (world x and z, added to the normal before it's normalised): a stone tipped, or the piece of it this point is on. */
	tilt: V2;
	/** A multiplier on the stone's colour (1 as it was): darker on a side that's sunk, dirtier where broken. */
	shade: F;
	/** How much wider its joints have opened (metres, added to the joint's half-width). */
	gap: F;
	/** The cracks it has (`crack`, `lip`) whether or not it's still here: for the slab itself, lifted out of its bed. */
	cracks: { open: F; lip: F };
	/** Where a piece of it is broken out: how near the sides of the rest of it are, 1 right under one, 0 clear of them. */
	walled: F;
}

/** How far from the sides of a broken-out piece's bed they keep the light off it (metres). */
const SIDES = 0.06;

/**
 * How far past a stone's edge the sheet is read for what's beside it (metres):
 * a texel belongs to whichever stone its middle is on, so half a texel, and a
 * hair, for its middle to be past the edge too.
 */
export const PAST = DAMAGE_GRID.texel / 2 + 0.005;

/** How deep the bites are out of a stone's edge where the one beside it has gone (metres). */
export const BITE = { least: 0.01, most: 0.04 } as const;

let sheet: THREE.DataTexture | null = null;

/**
 * The sheet of what has happened to each stone: made once (every stone in
 * its place), written in place as stones break (`PavingDamage` writes its
 * bytes; `TerrainView` sends them on), never made again.
 */
export function damageTexture(): THREE.DataTexture {
	if (sheet) return sheet;
	const n = DAMAGE_GRID.size;
	const t = new THREE.DataTexture(new Uint8Array(n * n * 4), n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
	t.magFilter = THREE.NearestFilter;
	t.minFilter = THREE.NearestFilter;
	t.generateMipmaps = false;
	t.flipY = false;
	t.colorSpace = THREE.NoColorSpace;
	t.needsUpdate = true;
	sheet = t;
	return t;
}

/** A steady number in 0..1 for `n`: `hash` in src/anim/paving.ts. */
function hashed(n: F): F {
	let p = fract(n.mul(0.1031));
	p = p.mul(p.add(33.33));
	p = p.mul(p.add(p));
	return fract(p);
}

/** What has become of the stone at a point of the ground (its `STAGE`), as the sheet has it. */
export function stageAt(at: V2): F {
	const G = DAMAGE_GRID;
	const cell = clamp(floor(at.add(G.half).div(G.texel)), 0, G.size - 1);
	return textureLoad(damageTexture(), ivec2(cell)).y.mul(4);
}

/**
 * How far in from a stone's edge its face has broken away (metres, `BITE`), `s`
 * metres along that edge: scoops of every length knocked out of it one against
 * the next, as stone chips, no two edges alike (`id`: the edge's own number).
 */
export function bite(s: F, id: F): F {
	const from = id.mul(37.7);
	const uneven = s.add(sin(s.mul(5.3).add(from.mul(3.1))).mul(0.06));
	const long = abs(sin(uneven.mul(9.1).add(from)));
	const short = abs(sin(uneven.mul(27.7).add(from.mul(1.7))));
	const small = abs(sin(uneven.mul(83).add(from.mul(2.3))));
	return long
		.mul(0.5)
		.add(short.mul(0.34))
		.add(small.mul(0.16))
		.mul(BITE.most - BITE.least)
		.add(BITE.least);
}

/** What has happened to the stone `s` at this point. */
export function stoneDamage(s: StoneNodes): DamageNodes {
	const G = DAMAGE_GRID;
	// Where the point is on the stone (metres from its middle), and so the stone's middle. (For a kerb stone the
	// street passes its middle along the band but the point's own place across it.)
	const local = s.uv.sub(0.5).mul(s.half).mul(2);
	const middle = s.at.sub(local);
	const cell = clamp(floor(middle.add(G.half).div(G.texel)), 0, G.size - 1);
	const d = textureLoad(damageTexture(), ivec2(cell));
	const cracked = d.x;
	const stage = d.y.mul(4);
	const angle = d.z.mul((255 / 256) * Math.PI * 2);
	const amount = d.w;
	const id = s.id;
	const sett = float(1).sub(step(0.5, s.kind));
	const kerb = step(2.5, s.kind).mul(step(s.kind, 3.5));
	const rocked = step(0.5, stage).sub(step(1.5, stage));
	const shattered = step(1.5, stage).sub(step(2.5, stage));
	// Lifted out of its bed (a real piece lies over it: see pavingPieces.ts), or broken out.
	const removed = step(2.5, stage);
	const toward = vec2(cos(angle), sin(angle));
	const size = max(s.half.x, s.half.y);
	const fw = fwidth(s.at);
	const pixel = max(fw.x, fw.y).max(0.0001);

	// The cracks: up to three lines across it, each jagged a little. (A kerb stone is long and thin: its go across it.)
	const over = step(s.half.y, s.half.x).mul(Math.PI / 2);
	let crack: F = float(0);
	let lip: F = float(0);
	let region: F = float(0);
	let nearest: F = float(1);
	for (let k = 0; k < 3; k++) {
		const salt = CRACK_LINES.salt[k] as readonly number[];
		const r0 = fract(id.mul(salt[0] as number));
		const r1 = fract(id.mul(salt[1] as number));
		const r2 = fract(id.mul(salt[2] as number));
		const own = r0.sub(0.5).mul(2 * CRACK_LINES.wander);
		const a = mix(angle.add(CRACK_LINES.turn[k] as number), over, kerb).add(own);
		const across = vec2(sin(a).negate(), cos(a));
		const along = vec2(cos(a), sin(a));
		const rel = local.sub(
			vec2(r1.sub(0.5), r2.sub(0.5))
				.mul(s.half)
				.mul(2 * CRACK_LINES.off),
		);
		const side = dot(rel, across);
		const t = dot(rel, along);
		const jag = sin(t.mul(43).add(r0.mul(40)))
			.mul(0.0035)
			.add(sin(t.mul(117).add(r1.mul(40))).mul(0.0016));
		const on = step(k / 3 + 0.01, cracked);
		// Wider the more it has taken (a shattered stone's pieces stand apart).
		const open = clamp(cracked.sub(k / 3).mul(3), 0, 1);
		const w = float(0.0012)
			.add(open.mul(0.0028))
			.add(rocked.mul(0.001))
			.add(shattered.mul(amount.mul(0.006).add(0.003)));
		const off = abs(side.add(jag));
		// (Finer than a pixel, it's fainter: its share of one.)
		const line = float(1)
			.sub(smoothstep(w, w.add(pixel), off))
			.mul(clamp(w.mul(2.4).div(pixel), 0, 1))
			.mul(on);
		// Either side of it, a lip a few millimetres wide where the face has chipped away and fresh stone shows.
		const lipWidth = w.mul(1.5).add(0.003);
		const beside = float(1)
			.sub(smoothstep(w, w.add(lipWidth).add(pixel), off))
			.mul(clamp(lipWidth.div(pixel), 0, 1))
			.mul(on);
		crack = max(crack, line);
		lip = max(lip, beside);
		nearest = min(nearest, mix(float(1), off, on));
		region = region.add(
			step(0, side)
				.mul(on)
				.mul(2 ** k),
		);
	}

	// Shattered: each piece leans its own way (most toward the hole) and is a shade of its own; some are broken out
	// (none of a sett: a sett shattered is a sett sunk).
	const own = hashed(region.mul(0.37).add(id.mul(41.3)));
	const share = clamp(amount.mul(0.7).sub(0.1), 0, 0.55);
	const pieceOut = step(own, share).mul(shattered).mul(float(1).sub(sett));
	const wobble = vec2(fract(own.mul(13.7)).sub(0.5), fract(own.mul(29.3)).sub(0.5)).mul(1.2);
	const pieceTilt = toward.mul(0.5).add(wobble).mul(amount.mul(0.2).add(0.1));
	// Rocked: tipped toward the hole, the side toward it sunk (setts more: they're small and loose).
	const rockTilt = toward.mul(amount.mul(0.18).add(0.06)).mul(sett.mul(0.4).add(1));
	const tilt = rockTilt.mul(rocked).add(pieceTilt.mul(shattered));

	// A corner chipped off a slab cracked more than halfway.
	const cx = step(0.5, fract(id.mul(7.7)))
		.mul(2)
		.sub(1);
	const cz = step(0.5, fract(id.mul(3.3)))
		.mul(2)
		.sub(1);
	const corner = abs(local.x.sub(cx.mul(s.half.x))).add(abs(local.y.sub(cz.mul(s.half.y))));
	const chipped = clamp(cracked.sub(0.5).mul(2), 0, 1);
	const chip = step(corner, chipped.mul(0.05).add(0.02)).mul(step(0.5, cracked)).mul(float(1).sub(sett));

	const gone = max(max(removed, pieceOut), chip);
	const sunk = clamp(dot(local, toward).div(size), -1, 1);
	const shade = mix(
		mix(float(1).sub(cracked.mul(0.05)), float(0.97).sub(sunk.mul(amount).mul(0.2)), rocked),
		float(0.74)
			.add(fract(own.mul(7.1)).mul(0.18))
			.sub(amount.mul(0.08)),
		shattered,
	);
	const gap = rocked
		.mul(amount.mul(0.005).add(0.0015))
		.mul(sett.add(1))
		.add(shattered.mul(amount.mul(0.004).add(0.005)));
	lip = lip.mul(float(1).sub(crack));
	return {
		crack: crack.mul(float(1).sub(gone)),
		lip: lip.mul(float(1).sub(gone)),
		gone,
		tilt: tilt.mul(float(1).sub(gone)),
		shade: min(shade, float(1.05)),
		gap,
		cracks: { open: crack, lip },
		walled: float(1)
			.sub(smoothstep(0, SIDES, nearest))
			.mul(pieceOut)
			.mul(float(1).sub(removed)),
	};
}
