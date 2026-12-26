import {
	exp,
	float,
	floor,
	Loop,
	lightShadowMatrix,
	pow,
	texture,
	texture3D,
	uniform,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { alike, type Eye, scattered, seenPast } from "./contactShade";
import { HalfPass } from "./halfPass";
import type { Light } from "./look";
import { HEAD, LAMP, LAMPS_AT, WEATHER } from "./weather";

/**
 * Light in the haze. The scene's own fog (`fogNode`) is one flat colour, the same in the sun and out of it. This is what
 * it leaves out: the sun caught in the air wherever it gets to, and not where a building stands in its way, so that it
 * comes down between them in shafts; the lit air round a street lamp; and the haze lying unevenly, in banks that drift
 * down the street. It's worked out along the line from the camera to each point of the picture, by the picture's depth
 * and the sun's own shadows.
 */
export const HAZE = {
	/** How much of what's behind it a metre of haze hides, at street level; by this far up there's a third of that (metres). */
	thick: 0.0045,
	high: 9,
	/** And of what it hides, so much shows the haze's own colour instead: all of it, and the shade went grey. */
	pale: 0.4,
	/** How uneven it is: 0, the same everywhere; 1, none of it at all between the banks. */
	uneven: 0.85,
	/** The banks come round again after so many metres, and go this way by themselves (m/s). */
	round: 36,
	wind: [0.55, 0.05, 0.3],
	/** Looked at out to this far (metres), at so many places along the way. */
	reach: 48,
	places: 14,
	/** How much of the sun it catches: looking away from it, and that much more looking into it, by a power of how nearly. */
	sun: 0.045,
	into: 0.26,
	narrow: 4,
	/** Past where the sun's shadows are drawn there's no telling: there's this much of it. */
	unknown: 0.6,
	/** How bright the air round a lamp is, how near the lamp it's no brighter, and how far round it there's any (metres). */
	lamp: 0.045,
	near: 0.35,
	halo: 6,
} as const;

type Num = THREE.Node<"float">;
type Two = THREE.Node<"vec2">;
type Three = THREE.Node<"vec3">;

/** How many places there are each way in the banks' pattern, and how many lumps across it, big and small. */
const SIDE = 32;
const LUMPS = [4, 8] as const;

/** How thick the haze is from place to place (0 to 255), in a block that goes on without a seam whichever way it's repeated. */
export function banks(side = SIDE): Uint8Array<ArrayBuffer> {
	// (Its own seeded numbers: the same banks every time, and nothing taken from the fight's.)
	let s = 20261225;
	const next = () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 4294967296;
	};
	const sum = new Float32Array(side ** 3);
	for (const [k, lumps] of LUMPS.entries()) {
		const at = Float32Array.from({ length: lumps ** 3 }, next);
		const lump = (x: number, y: number, z: number) =>
			at[(x % lumps) + lumps * ((y % lumps) + lumps * (z % lumps))] as number;
		const ways = Array.from({ length: side }, (_, i) => {
			const p = (i / side) * lumps;
			const f = p - Math.floor(p);
			return { i: Math.floor(p), f: f * f * (3 - 2 * f) };
		});
		const mix = (a: number, b: number, t: number) => a + (b - a) * t;
		let n = 0;
		for (const z of ways)
			for (const y of ways)
				for (const x of ways) {
					const row = (j: number, l: number) => mix(lump(x.i, j, l), lump(x.i + 1, j, l), x.f);
					const flat = (l: number) => mix(row(y.i, l), row(y.i + 1, l), y.f);
					sum[n] = (sum[n] as number) + mix(flat(z.i), flat(z.i + 1), z.f) / 2 ** k;
					n++;
				}
	}
	// (Stretched to the whole of what a byte holds: added up, lumps come out much alike.)
	let [low, high] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
	for (const v of sum) {
		low = Math.min(low, v);
		high = Math.max(high, v);
	}
	return Uint8Array.from(sum, (v) => Math.round(((v - low) / (high - low)) * 255));
}

function pattern(): THREE.Data3DTexture {
	const t = new THREE.Data3DTexture(banks(), SIDE, SIDE, SIDE);
	t.format = THREE.RedFormat;
	t.type = THREE.UnsignedByteType;
	t.minFilter = THREE.LinearFilter;
	t.magFilter = THREE.LinearFilter;
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.wrapR = THREE.RepeatWrapping;
	t.unpackAlignment = 1;
	t.needsUpdate = true;
	return t;
}

/** The haze over a picture, and the light in it. */
export class Haze {
	/** What each half-size pixel has: the sun caught on the way there, how much the banks hide, the lamps' light, and how far it is. */
	private readonly pass: HalfPass;
	private readonly lumps = pattern();
	private readonly thick = uniform(1);
	private readonly drift = uniform(new THREE.Vector3());
	/** The way to the sun, its light, and the colour the banks are. */
	private readonly toSun = uniform(new THREE.Vector3(0, 1, 0));
	private readonly sunlight = uniform(new THREE.Color());
	private readonly colour = uniform(new THREE.Color());
	private readonly lamplight = uniform(new THREE.Color(LAMP.color));

	/** @param depth the picture's, which has the sun's shadows drawn before it's there to be read */
	constructor(
		private readonly depth: THREE.TextureNode,
		private readonly eye: Eye,
		sun: THREE.DirectionalLight,
		light: Light,
	) {
		this.relight(light);
		this.pass = new HalfPass("haze", depth, THREE.RGBAFormat, [
			() => this.along(sun),
			(before) => this.evened(before as THREE.TextureNode),
		]);
	}

	/** Another light (only uniforms change). */
	relight(l: Light): void {
		this.thick.value = l.haze ?? 1;
		this.toSun.value.set(...l.sun.from).normalize();
		this.sunlight.value.setHex(l.sun.color).multiplyScalar(l.sun.intensity);
		this.colour.value.setHex(l.sky.horizon);
	}

	/** The banks go on down the street, by the game's clock. */
	step(dt: number): void {
		const at = this.drift.value;
		const [x, y, z] = HAZE.wind;
		// (Kept small, so the numbers in the shader stay exact: it's the same again every `round` metres.)
		at.set((at.x + x * dt) % HAZE.round, (at.y + y * dt) % HAZE.round, (at.z + z * dt) % HAZE.round);
	}

	/** How much of each there is in front of a place in the picture (see `pass`), by the picture's alpha there. */
	before(alpha: Num): Three {
		const { pass, eye, depth } = this;
		const away = eye.away(depth.sample(uv()).r as Num).toVar();
		// (From the four half-size pixels round it that are on the same thing: see `lightLeft`.)
		const p = uv().mul(pass.size).add(0.25).toVar();
		const base = floor(p).toVar();
		const f = p.sub(base).toVar();
		let sum: Three = vec3(0);
		let weight: Num = float(1e-4);
		for (const [i, j] of [
			[0, 0],
			[1, 0],
			[0, 1],
			[1, 1],
		] as const) {
			const o = pass.picture.sample(base.add(vec2(i + 0.5, j + 0.5)).div(pass.size)).toVar();
			const near = (i ? f.x : float(1).sub(f.x)).mul(j ? f.y : float(1).sub(f.y));
			// (With none of them on it, as on a post thinner than they are, what's round it will do: with none at all, a post
			// far off was a row of dark dashes.)
			const w = near.add(0.02).mul(alike(o.w as Num, away).add(1e-3));
			sum = sum.add(o.xyz.mul(w)) as Three;
			weight = weight.add(w) as Num;
		}
		// (It's as far as what's behind any smoke that it's worked out, and the smoke is nearer.)
		return sum.div(weight).mul(seenPast(alpha)) as Three;
	}

	/** What's seen of a place through so much of it, `own` being what's there. */
	through(own: Three, h: Three): Three {
		return own
			.mul(h.y.oneMinus())
			.add(this.colour.mul(h.y).mul(HAZE.pale))
			.add(this.sunlight.mul(h.x))
			.add(this.lamplight.mul(h.z)) as Three;
	}

	/** How thick it is at a place in the world. */
	private thickAt(p: Three): Num {
		const lumps = texture3D(this.lumps, p.sub(this.drift).div(HAZE.round), 0).r;
		const low = exp(p.y.max(0).div(-HAZE.high));
		return lumps
			.mul(2 * HAZE.uneven)
			.add(1 - HAZE.uneven)
			.mul(low)
			.mul(this.thick)
			.mul(HAZE.thick) as Num;
	}

	private along(sun: THREE.DirectionalLight): THREE.Node<"vec4"> {
		const { eye, depth, pass } = this;
		const px = vec2(1).div(pass.full);
		const at = floor(uv().sub(px.mul(0.5)).mul(pass.full))
			.add(0.5)
			.div(pass.full) as Two;
		const away = eye.away(depth.sample(at).r as Num).toVar();
		const from = eye.world(vec3(0)).toVar();
		const line = eye.world(eye.point(at, away)).sub(from).toVar();
		const whole = line.length().max(0.01).toVar();
		const way = line.div(whole).toVar();
		const far = whole.min(HAZE.reach).toVar();
		const step = far.div(HAZE.places).toVar();
		const shadows = (sun.shadow.map as THREE.RenderTarget).depthTexture as THREE.DepthTexture;
		const caught = float(0).toVar();
		const hidden = float(0).toVar();
		const start = scattered().x.toVar();
		Loop(HAZE.places, ({ i }) => {
			const p = from.add(way.mul(float(i).add(start).mul(step))).toVar();
			const much = this.thickAt(p).mul(step).toVar();
			// (Whether the sun gets there: asked of its shadows at every place, on them or not, as a shadow has to be.)
			const on = lightShadowMatrix(sun).mul(vec4(p, 1)).xyz.toVar();
			const q = vec3(on.x, on.y.oneMinus(), on.z).toVar();
			const lit = texture(shadows, q.xy).compare(q.z.add(sun.shadow.bias)).r;
			const off = q.sub(0.5).abs();
			const known = off.x.max(off.y).max(off.z).lessThan(0.5);
			hidden.addAssign(much);
			caught.addAssign(known.select(lit, HAZE.unknown).mul(much).mul(exp(hidden.negate())));
		});
		const into = pow(way.dot(this.toSun).max(0), HAZE.narrow).mul(HAZE.into).add(HAZE.sun);
		return vec4(caught.mul(into), exp(hidden.negate()).oneMinus(), this.lamps(from, way, whole), away);
	}

	/**
	 * The lamps' light in the air along a line: the whole of it added up in one sum, as it falls off by the square of how
	 * far the lamp is, so there's no grain in the brightest of it.
	 */
	private lamps(from: Three, way: Three, whole: Num): Num {
		let sum: Num = float(0);
		for (const lamp of LAMPS_AT) {
			const to = vec3(lamp.x, HEAD, lamp.z).sub(from).toVar();
			const past = to.dot(way).toVar();
			const apart = to.dot(to).sub(past.mul(past)).max(0).sqrt().toVar();
			const h = apart.max(HAZE.near).toVar();
			const much = whole.sub(past).div(h).atan().add(past.div(h).atan()).div(h);
			const round = apart.div(HAZE.halo).oneMinus().clamp();
			sum = sum.add(much.mul(round.mul(round)).mul(lamp.y)) as Num;
		}
		return sum.mul(WEATHER.lamps).mul(this.thick).mul(HAZE.lamp) as Num;
	}

	/** Evened out over the four by four pixels that each looked at other places, but never from one thing onto another. */
	private evened(before: THREE.TextureNode): THREE.Node<"vec4"> {
		const texel = vec2(1).div(this.pass.size);
		const here = before.sample(uv()).toVar();
		let sum: Three = here.xyz.mul(1e-4) as Three;
		let weight: Num = float(1e-4);
		for (let i = -2; i < 2; i++) {
			for (let j = -2; j < 2; j++) {
				const o = before.sample(uv().add(texel.mul(vec2(i, j)))).toVar();
				const w = alike(o.w as Num, here.w as Num);
				sum = sum.add(o.xyz.mul(w)) as Three;
				weight = weight.add(w) as Num;
			}
		}
		return vec4(sum.div(weight), here.w);
	}
}
