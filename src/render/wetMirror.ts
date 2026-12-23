import {
	Break,
	cross,
	dot,
	float,
	floor,
	fract,
	If,
	Loop,
	max,
	min,
	mix,
	output,
	reflect,
	select,
	smoothstep,
	step,
	uniformArray,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { CityDef } from "../content/city";
import { alike, type Eye, scattered } from "./contactShade";
import { HalfPass } from "./halfPass";
import { rainRings } from "./rain";
import { CEILINGS, DAY, MOST_BUILDINGS } from "./roomLight";
import { WEATHER } from "./weather";
import { ACROSS, frontOf, rowAcross } from "./windowRooms";

/**
 * What a wet street gives back. The street's shader says how wet each point of it is, in its alpha (`asStreet`), and
 * from there a line goes up off the water through the picture's own depth till it meets something: a lamp, a lit
 * window, a car's tail lights, the two of them. What isn't in the picture (the storeys over the top of it, what's
 * behind the camera) is made up, from where the block's buildings stand and the row beyond its walls. Over all of that
 * there's the sky, which the street gives back by itself.
 */
export const MIRROR = {
	/**
	 * The street's alpha with water standing on it. Dry, it has 1, as everything else has that isn't a fighter's (see
	 * `FIGHTER`). Smoke or rain in front of it adds as much as it covers (see `OVER_FIGHTERS`), so there's that much less to
	 * give back; and over 1, it's how much stands in front of whatever's there (see `CONTACT`).
	 */
	alpha: 0,
	/** Nothing further over the ground than this is street, whatever its alpha (the edge of something that stands on it). */
	low: 0.5,
	/** How wet stone counts with no water standing on it, soaked. */
	stone: 0.5,
	/** How far along the line the first place looked at is (metres), how much further each next is, and how many there are... */
	first: 0.12,
	grows: 1.26,
	steps: 26,
	/** ...and how many times it halves the last step, to close in on what it met. */
	halves: 4,
	/** How thick what's in the picture is taken to be, by how far along the line it is (metres, and a share of that). */
	thick: [0.25, 0.35],
	/** Stone spreads what it gives back, up and down far more than to the sides (how far off flat it is, at the roughest). */
	smear: 0.2,
	spread: 0.035,
	/** At what it met, so many places over one another: the lines beside each other land that far apart on stone. */
	taps: 4,
	/** What it gives back looked at from above, and how much more than still water would (it's to be seen). */
	least: 0.04,
	much: 2.4,
	/** And on stone it's all drawn out over this much more of the picture, up and down (of its height), by so many places. */
	drawn: 0.028,
	over: 9,
	/** The brightest thing in it: any brighter, and one pixel of a lamp is a spark. */
	bright: 5,
	/** The row beyond the walls: how far out its front is (metres past them), and how much taller than it's drawn in a window. */
	beyond: 14,
	taller: 2,
} as const;

type Num = THREE.Node<"float">;
type Two = THREE.Node<"vec2">;
type Three = THREE.Node<"vec3">;
type Four = THREE.Node<"vec4">;

/** Marks a material as the street's: how wet it is at each point (0..1; 1: water stands there), where the grade can find it. */
export function asStreet<M extends THREE.MeshStandardNodeMaterial>(m: M, wet: Num): M {
	m.outputNode = vec4(output.rgb, mix(1, MIRROR.alpha, wet));
	return m;
}

/** How wet the street is, by its alpha; and whether it's any of it at all (nothing dry is, nor either fighter). */
const wetBy = (alpha: Num) => float(1).sub(alpha).clamp() as Num;
const isWet = (alpha: Num) => alpha.lessThan(0.99).and(alpha.greaterThan(MIRROR.alpha - 0.1));

/** Where the block's buildings stand: the middle of each and half its size (x, z), and how tall it is (0: there's none). */
export const STAND = uniformArray<"vec4">(
	Array.from({ length: MOST_BUILDINGS }, () => new THREE.Vector4(0, 0, -1, -1)),
	"vec4",
);
export const TALL = uniformArray<"float">(new Array(MOST_BUILDINGS + 1).fill(0), "float");

/** A city's buildings, for the wet street to give back where they aren't in the picture. (Those open to the street are posts and a roof.) */
export function layMirror(city: CityDef): void {
	const [stand, tall] = [STAND.array as THREE.Vector4[], TALL.array as number[]];
	for (let b = 0; b < MOST_BUILDINGS; b++) {
		const s = city.structures[b];
		if (s) (stand[b] as THREE.Vector4).set(s.center.x, s.center.z, s.size.x / 2, s.size.z / 2);
		tall[b] = s && !s.open ? s.height : 0;
	}
	// (The last: how far out the row beyond is.)
	tall[MOST_BUILDINGS] = city.halfSize + MIRROR.beyond;
}

/**
 * What stands along a line from a place in the street, by where the block's buildings are and the row beyond: what
 * light comes of it, and whether there's anything there but the sky (0 or 1). `apart`: how far apart the lines beside
 * it go (radians): where that's more than a window, it's how light they are on the whole.
 */
function standing(from: Three, way: Three, apart: Num): Four {
	const [w, d] = [from.toVar(), way.toVar()];
	const over = vec2(1).div(
		vec2(d.x.abs().max(1e-4).mul(step(0, d.x).mul(2).sub(1)), d.z.abs().max(1e-4).mul(step(0, d.z).mul(2).sub(1))),
	);
	const best = float(1e4).toVar();
	const sideways = float(0).toVar();
	const roll = float(0).toVar();
	Loop(MOST_BUILDINGS, ({ i }: { i: THREE.Node<"int"> }) => {
		const box = STAND.element(i) as unknown as Four;
		// (What's left of one that has come down: see `CEILINGS`.)
		const tall = (TALL.element(i) as unknown as Num).mul(step(0.5, CEILINGS.element(i) as unknown as Num));
		const one = box.xy.sub(box.zw).sub(w.xz).mul(over).toVar();
		const two = box.xy.add(box.zw).sub(w.xz).mul(over).toVar();
		const [first, last] = [min(one, two).toVar(), max(one, two)];
		const [enters, leaves] = [max(first.x, first.y).toVar(), min(last.x, last.y)];
		const there = enters.greaterThan(0).and(enters.lessThan(leaves)).and(enters.lessThan(best));
		If(there.and(w.y.add(d.y.mul(enters)).lessThan(tall)), () => {
			best.assign(enters);
			sideways.assign(step(first.y, first.x));
			roll.assign(fract(box.x.mul(0.37).add(box.y.mul(0.73))));
		});
	});
	const out = vec4(0).toVar();
	const light = (bright: Num, lit: Num): Three => {
		const lamps = mix(vec3(0.8, 0.9, 1), vec3(1, 0.72, 0.4), step(0, lit))
			.mul(lit.abs())
			.mul(ACROSS.glow);
		return DAY.low.rgb.mul(bright).add(lamps.mul(WEATHER.lamps)) as Three;
	};
	If(best.lessThan(1e3), () => {
		const hit = w.add(d.mul(best)).toVar();
		const front = frontOf(mix(hit.x, hit.z, sideways) as Num, hit.y as Num, roll, smoothstep(0.02, 0.09, apart));
		out.assign(vec4(light(front.bright, front.lit), 1));
	}).Else(() => {
		const edge = TALL.element(MOST_BUILDINGS) as unknown as Num;
		const to = edge.mul(step(0, d.xz).mul(2).sub(1)).sub(w.xz).mul(over).toVar();
		const t = min(to.x, to.y).toVar();
		const hit = w.add(d.mul(t)).toVar();
		const row = rowAcross(
			vec3(hit.x, hit.y.div(MIRROR.taller), hit.z),
			step(to.x, to.y),
			smoothstep(0.01, 0.04, apart),
		);
		out.assign(vec4(light(row.bright, row.lit), 1).mul(row.there));
	});
	return out;
}

/**
 * The picture as a wet street gives it back, where the street is (see `MIRROR`): its light and how much of it there is
 * that isn't the sky, and less than nothing where there's no street.
 */
export function wetMirror(colour: THREE.TextureNode, shade: HalfPass, eye: Eye): HalfPass {
	return new HalfPass("wet street", [colour, shade.picture], THREE.RGBAFormat, [
		() => small(),
		(before) => looked(before as THREE.TextureNode),
		(before) => evened(before as THREE.TextureNode),
		(before) => drawnOut(before as THREE.TextureNode),
	]);

	/** The picture at half its size, and how wet the street is in it (-1: that's no street). */
	function small(): Four {
		const c = colour.sample(uv()).toVar();
		return vec4(c.rgb.min(MIRROR.bright), select(isWet(c.a as Num), wetBy(c.a as Num), -1));
	}

	function looked(before: THREE.TextureNode): Four {
		const at = uv();
		const here = before.sample(at).toVar();
		const far = (p: Two): Num => shade.picture.sample(p).y as Num;
		const p = eye.point(at, far(at)).toVar();
		const from = eye.world(p).toVar();
		const low = from.y.lessThan(MIRROR.low);
		const out = vec4(0, 0, 0, select(low, step(0, here.a).sub(1), -1)).toVar();
		If(here.a.greaterThan(0.02).and(low), () => {
			const v = p.normalize().toVar();
			const up = eye.up.toVar();
			const ahead = v
				.sub(up.mul(dot(v, up)))
				.normalize()
				.toVar();
			const side = cross(ahead, up);
			const rough = float(1).sub(here.a).toVar();
			const apart = rough.mul((2 * MIRROR.smear) / 16).toVar();
			// (Each pixel's line starts and goes a little off the next one's, on stone. Off standing water they all go alike:
			// it's not evened out after, and would be a chequerboard.)
			const s = scattered()
				.sub(0.5)
				.mul(smoothstep(0, 0.2, rough))
				.toVar();
			const ripple = rainRings(from.xz)
				.mul(smoothstep(0.6, 1, here.a))
				.mul(0.06);
			const n = up
				.add(ahead.mul(s.y.mul(rough).mul(MIRROR.smear)))
				.add(side.mul(s.x.mul(rough).mul(MIRROR.spread)))
				.add(eye.turned(vec3(ripple.x, 0, ripple.y)))
				.normalize();
			const back = reflect(v, n).toVar();
			// (Never down into the ground, however rough.)
			const way = back
				.add(up.mul(float(0.02).sub(dot(back, up)).max(0)))
				.normalize()
				.toVar();

			const t = float(MIRROR.first).mul(s.x.mul(0.3).add(1)).toVar();
			const last = float(0).toVar();
			const met = float(0).toVar();
			const spot = vec2(0).toVar();
			/** How far behind what's in the picture there the line is, that far along it (below 0: in front of it, still). */
			const behind = (along: Num, there: Two): Num => {
				const q = p.add(way.mul(along)).toVar();
				there.assign(eye.place(q));
				return q.z.negate().sub(far(there)) as Num;
			};
			Loop(MIRROR.steps, () => {
				const there = vec2(0).toVar();
				const past = behind(t, there).toVar();
				const outside = there.x
					.lessThan(0)
					.or(there.x.greaterThan(1))
					.or(there.y.lessThan(0))
					.or(there.y.greaterThan(1));
				If(outside.or(p.z.add(way.z.mul(t)).greaterThan(-0.12)), () => {
					Break();
				});
				If(past.greaterThan(0.02).and(past.lessThan(t.mul(MIRROR.thick[1]).add(MIRROR.thick[0]))), () => {
					met.assign(1);
					spot.assign(there);
					Break();
				});
				last.assign(t);
				t.mulAssign(MIRROR.grows);
			});
			If(met.greaterThan(0), () => {
				const [near, over] = [last.toVar(), t.toVar()];
				Loop(MIRROR.halves, () => {
					const mid = near.add(over).mul(0.5).toVar();
					const there = vec2(0).toVar();
					If(behind(mid, there).greaterThan(0.02), () => {
						over.assign(mid);
						spot.assign(there);
					}).Else(() => {
						near.assign(mid);
					});
				});
				// (Toward the edges of the picture it gives way to what's made up: something goes out of it bit by bit.)
				const inside = smoothstep(0, 0.07, spot.x)
					.mul(smoothstep(0, 0.07, spot.x.oneMinus()))
					.mul(smoothstep(0, 0.09, spot.y));
				met.assign(inside);
			});
			const made = vec4(0).toVar();
			If(met.lessThan(0.99), () => {
				made.assign(standing(from, eye.turnedBack(way), apart));
			});
			// (How far that is over the picture, by how far along the line it is and how far off from the eye.)
			const tall = apart.mul(t).div(far(spot).max(0.5)).div(eye.spread.y).mul(0.5).min(0.05).toVar();
			const seen = vec3(0).toVar();
			for (let i = 0; i < MIRROR.taps; i++) {
				const up = tall.mul((i + 0.5) / MIRROR.taps - 0.5);
				seen.addAssign(before.sample(spot.add(vec2(0, up))).rgb.div(MIRROR.taps));
			}
			out.assign(mix(made, vec4(seen, 1), met));
		});
		return out;
	}

	/** How rough the street is there, by how wet: 0 where water stands. */
	function roughness(): Num {
		return float(1).sub(wetBy(colour.sample(uv()).a as Num)) as Num;
	}

	/**
	 * Evened out over the four by four pixels whose lines all go different ways, from the street alone. (Off standing
	 * water they all go the one way, and it's as sharp as it is.)
	 */
	function evened(before: THREE.TextureNode): Four {
		const texel = vec2(1).div(mirrorSize());
		const here = before.sample(uv()).toVar();
		const off = shade.picture.sample(uv()).y.toVar();
		const sum = vec4(0).toVar();
		const weight = float(1e-4).toVar();
		If(here.a.greaterThanEqual(0), () => {
			for (let i = -2; i < 2; i++) {
				for (let j = -2; j < 2; j++) {
					const there = uv().add(texel.mul(vec2(i, j)));
					const o = before.sample(there).toVar();
					const w = step(0, o.a)
						.mul(alike(shade.picture.sample(there).y as Num, off as Num))
						.toVar();
					sum.addAssign(o.mul(w));
					weight.addAssign(w);
				}
			}
		});
		return mix(vec4(0, 0, 0, -1), mix(here, sum.div(weight), smoothstep(0, 0.2, roughness())), step(0, here.a));
	}

	/** And on stone, up and down as well: a lamp far off is a streak in it, where it was a ladder of dots. (In a puddle, not.) */
	function drawnOut(before: THREE.TextureNode): Four {
		const here = before.sample(uv()).toVar();
		const out = here.toVar();
		const rough = roughness().toVar();
		If(here.a.greaterThanEqual(0).and(rough.greaterThan(0.05)), () => {
			const sum = vec4(0).toVar();
			const weight = float(1e-4).toVar();
			for (let i = 0; i < MIRROR.over; i++) {
				const off = ((i + 0.5) / MIRROR.over) * 2 - 1;
				const o = before.sample(uv().add(vec2(0, rough.mul(off * MIRROR.drawn)))).toVar();
				const w = step(0, o.a).mul(1 - 0.6 * Math.abs(off));
				sum.addAssign(o.mul(w));
				weight.addAssign(w);
			}
			out.assign(sum.div(weight));
		});
		return out;
	}

	function mirrorSize(): Two {
		return shade.size as unknown as Two;
	}
}

/**
 * What the street gives back at a place in the picture: that light, and how much of its own it takes the place of. By
 * how wet it is there (its alpha), and how much at a glance it's looked at.
 */
export function givenBack(mirror: HalfPass, alpha: Num, at: Two, p: Three, eye: Eye): Four {
	const out = vec4(0).toVar();
	If(isWet(alpha), () => {
		const wet = wetBy(alpha).toVar();
		// From the four half-size pixels round it that are of the street.
		const q = at.mul(mirror.size).sub(0.5).toVar();
		const base = floor(q).toVar();
		const f = q.sub(base).toVar();
		const sum = vec4(0).toVar();
		const weight = float(1e-4).toVar();
		for (const [i, j] of [
			[0, 0],
			[1, 0],
			[0, 1],
			[1, 1],
		] as const) {
			const o = mirror.picture.sample(base.add(vec2(i + 0.5, j + 0.5)).div(mirror.size)).toVar();
			const near = (i ? f.x : float(1).sub(f.x)).mul(j ? f.y : float(1).sub(f.y));
			const w = near.add(0.01).mul(step(0, o.a)).toVar();
			sum.addAssign(o.mul(w));
			weight.addAssign(w);
		}
		const glance = float(1).sub(dot(p.normalize(), eye.up).negate().clamp());
		const gives = glance
			.pow(5)
			.mul(1 - MIRROR.least)
			.add(MIRROR.least)
			.mul(MIRROR.much)
			.mul(min(1, wet.mul(1.5)));
		out.assign(sum.div(weight).mul(gives.min(1)));
	});
	return out;
}
