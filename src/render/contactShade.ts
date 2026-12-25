import {
	cross,
	dot,
	exp,
	float,
	floor,
	max,
	min,
	mix,
	perspectiveDepthToViewZ,
	screenCoordinate,
	select,
	smoothstep,
	texture,
	uniform,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { HalfPass } from "./halfPass";

/**
 * Contact shading: things darken where they meet something else. The sky's light comes from all round, so there's less
 * of it in a corner, under a car, between somebody's feet and the ground; with none of that, everything in the shade
 * looked laid on top of everything else. It's worked out from the picture's own depth: from each point, along lines
 * across the picture, how far up what's near it stands in the way of the light.
 */
export const CONTACT = {
	/** What's within this far of a point shades it (metres)... */
	reach: 0.9,
	/** ...but no more than this much of the picture's height is looked across, right up against the camera. */
	most: 0.2,
	/** How many lines each pixel looks along (the ones beside it look along others), and at how many places each way. */
	lines: 2,
	places: 4,
	/** This much of a rise is let go (0..1): a flat floor, as coarse as the depth is far off, isn't to shade itself. */
	slack: 0.035,
	/** And with so few places looked at, it comes out this much short of all its light even so: that's made up. */
	short: 0.03,
	/** Further off than this it fades, and past that there's none (metres): it's finer than a pixel there, and lost in the haze. */
	fades: [28, 70],
	/** How strongly it's laid on: over 1, corners are darker than they'd be. */
	power: 1.25,
	/** Light straight from the sun isn't the sky's: as bright as this (linear), it's held back, by up to so much. */
	bright: [0.35, 1.1],
	held: 0.7,
	/** The two of them have this much of it on themselves: they're to stand out. */
	them: 0.55,
	/**
	 * None of it's laid on what's in front of a place (smoke, dust, water in the air), or the windows of a wall would show
	 * dark through the thickest smoke. How much stands there is in the picture's alpha, over 1 (see `OVER_FIGHTERS`): so
	 * fast it goes with that, up to this much of it (a fighter's own alpha is far over that, at their very edge too).
	 */
	hidden: 1.3,
	upTo: 15,
} as const;

type Num = THREE.Node<"float">;
type Two = THREE.Node<"vec2">;
type Three = THREE.Node<"vec3">;

/** How much of a place is seen past what's see-through in front of it, by the picture's alpha there (0..1). */
export function seenPast(alpha: Num): Num {
	return select(alpha.lessThan(CONTACT.upTo), exp(alpha.sub(1).max(0).mul(-CONTACT.hidden)), 1) as Num;
}

/** Sixteen different numbers from 0 up to 1, a pixel each, over and over: evened out, exactly, over any four by four of them. */
function sixteen(): THREE.DataTexture {
	const order = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
	const data = new Uint8Array(16 * 4);
	for (const [i, k] of order.entries()) data.set([k * 16 + 8, ((k * 5 + 3) % 16) * 16 + 8, 0, 255], i * 4);
	const t = new THREE.DataTexture(data, 4, 4, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.needsUpdate = true;
	return t;
}

/** Those numbers at the pixel being drawn: two of them, not in step with each other. */
export function scattered(): Two {
	return texture(noise(), screenCoordinate.xy.div(4)).xy as unknown as Two;
}
let numbers: THREE.DataTexture | null = null;
function noise(): THREE.DataTexture {
	numbers ??= sixteen();
	return numbers;
}

/** The camera, as what works from the picture's depth needs it (uniforms that follow it by themselves). */
export class Eye {
	readonly near;
	readonly far;
	readonly projection;
	private readonly view;
	private readonly stands;
	constructor(camera: THREE.PerspectiveCamera) {
		this.near = uniform(camera.near);
		this.far = uniform(camera.far);
		this.projection = uniform(camera.projectionMatrix);
		this.view = uniform(camera.matrixWorldInverse);
		this.stands = uniform(camera.matrixWorld);
	}

	/** How far in front of the camera something is, by its depth in the picture (metres). */
	away(depth: Num): Num {
		return perspectiveDepthToViewZ(depth, this.near, this.far).negate() as Num;
	}

	/** How wide and how tall the picture is, a metre in front of the camera: half of each. */
	get spread(): Two {
		const p = this.projection as unknown as { element(i: number): { x: Num; y: Num } };
		return vec2(float(1).div(p.element(0).x), float(1).div(p.element(1).y));
	}

	/** Where something is as the camera sees it, by its place in the picture and how far in front it is. */
	point(at: Two, away: Num): Three {
		return vec3(at.x.mul(2).sub(1), float(1).sub(at.y.mul(2)), -1)
			.mul(vec3(this.spread, 1))
			.mul(away);
	}

	/** And the other way: the place in the picture of something the camera sees there. */
	place(p: Three): Two {
		const on = p.xy.div(p.z.negate()).div(this.spread);
		return vec2(on.x.mul(0.5).add(0.5), float(0.5).sub(on.y.mul(0.5)));
	}

	/** Which way is up, as the camera sees it. */
	get up(): Three {
		return this.turned(vec3(0, 1, 0));
	}

	/** A way in the world as the camera sees it, and the other way round. */
	turned(way: Three): Three {
		return this.view.mul(vec4(way, 0)).xyz as Three;
	}
	turnedBack(way: Three): Three {
		return this.stands.mul(vec4(way, 0)).xyz as Three;
	}

	/** Where something the camera sees is in the world. */
	world(p: Three): Three {
		return this.stands.mul(vec4(p, 1)).xyz as Three;
	}
}

/** Contact shading over the picture `depth` is the depth of. What it keeps: how much light is left (0..1), and how far off that is. */
export function contactShade(depth: THREE.TextureNode, eye: Eye): HalfPass {
	const [from, to] = CONTACT.fades;
	const pass: HalfPass = new HalfPass("contact shading", depth, THREE.RGFormat, [
		() => light(),
		(before) => evened(before as THREE.TextureNode),
	]);
	/** The middle of the picture's own pixel that a place in it is in. */
	const pixel = (at: Two): Two => floor(at.mul(pass.full)).add(0.5).div(pass.full) as Two;
	const seen = (at: Two): Three => eye.point(at, eye.away(depth.sample(at).r as Num));

	const light = (): THREE.Node<"vec4"> => {
		const px = vec2(1).div(pass.full);
		// (The middle of a half-size pixel is where four of the picture's own meet: the first of them, always.)
		const at = pixel(uv().sub(px.mul(0.5))).toVar();
		const p = seen(at).toVar();
		const away = p.z.negate().toVar();
		// Which way the surface there faces: by its neighbours, the nearer to it of each two (the other may be on something else).
		const left = seen(at.sub(vec2(px.x, 0)));
		const right = seen(at.add(vec2(px.x, 0)));
		const over = seen(at.sub(vec2(0, px.y)));
		const under = seen(at.add(vec2(0, px.y)));
		const nearer = (a: Three, b: Three): Three => {
			const [u, v] = [a.toVar(), b.toVar()];
			return u.z.abs().lessThan(v.z.abs()).select(u, v) as Three;
		};
		const n = cross(nearer(p.sub(left), right.sub(p)), nearer(over.sub(p), p.sub(under)))
			.normalize()
			.toVar();
		const v = p.normalize().negate().toVar();
		// How far across the picture it looks: `reach` metres there.
		const across = eye.spread.reciprocal().mul(0.5).toVar();
		const reach = min(float(CONTACT.reach), away.mul(CONTACT.most).div(across.y)).toVar();
		const step = across.mul(vec2(1, -1)).mul(reach).div(away).toVar();
		const s = scattered().toVar();
		let sum: Num = float(0);
		for (let i = 0; i < CONTACT.lines; i++) {
			const turn = s.x.add(i).mul(Math.PI / CONTACT.lines);
			const way = vec2(turn.cos(), turn.sin()).toVar();
			// The slice of space along that line: which way is across it, and how the surface leans in it.
			const d = vec3(way, 0);
			const side = cross(d, v).normalize().toVar();
			const along = cross(v, side).toVar();
			const flat = n.sub(side.mul(dot(n, side))).toVar();
			const much = flat.length().max(1e-4).toVar();
			const sin = dot(flat, along).div(much).clamp(-1, 1).toVar();
			const cos = dot(flat, v).div(much).clamp(-1, 1).toVar();
			const lean = sin.asin().toVar();
			const highest = [sin.negate().toVar(), sin.toVar()] as const;
			const lowest = [sin.negate(), sin] as const;
			for (const k of [0, 1] as const) {
				const go = way
					.mul(step)
					.mul(k === 0 ? 1 : -1)
					.toVar();
				// (Always a pixel out at the least: any nearer, it'd be looking at itself.)
				const least = go.normalize().mul(px).mul(1.5);
				for (let j = 0; j < CONTACT.places; j++) {
					const t = s.y.add(j).div(CONTACT.places);
					const there = pixel(at.add(go.mul(t.mul(t))).add(least));
					const q = seen(there).sub(p).toVar();
					const far = q.length().max(1e-4).toVar();
					const up = dot(q, v).div(far).sub(CONTACT.slack);
					// (The further off, the less it's in the way: at `reach`, not at all.)
					const falls = float(1).sub(far.div(reach).pow(2)).clamp();
					highest[k].assign(max(highest[k], mix(lowest[k], up, falls)));
				}
			}
			const h1 = highest[0].clamp(-1, 1).acos();
			const h0 = highest[1].clamp(-1, 1).acos().negate();
			const arc = (h: Num): Num => h.mul(2).sub(lean).cos().negate().add(cos).add(h.mul(2).mul(sin)).mul(0.25) as Num;
			sum = sum.add(much.mul(arc(h1).add(arc(h0)))) as Num;
		}
		const open = sum
			.div(CONTACT.lines)
			.mul(1 + CONTACT.short)
			.clamp();
		return vec4(mix(open, 1, smoothstep(from, to, away)), away, 0, 1);
	};

	/** Evened out over the four by four pixels whose lines are all different, but never from one thing onto another. */
	const evened = (before: THREE.TextureNode): THREE.Node<"vec4"> => {
		const texel = vec2(1).div(pass.size);
		const here = before.sample(uv()).toVar();
		let sum: Num = float(0);
		let weight: Num = float(1e-4);
		for (let i = -2; i < 2; i++) {
			for (let j = -2; j < 2; j++) {
				const o = before.sample(uv().add(texel.mul(vec2(i, j)))).xy.toVar();
				const w = alike(o.y as Num, here.y as Num);
				sum = sum.add(o.x.mul(w)) as Num;
				weight = weight.add(w) as Num;
			}
		}
		return vec4(sum.add(here.x.mul(1e-4)).div(weight), here.y, 0, 1);
	};
	return pass;
}

/** How far two places are on the same thing, by how far off each is: 1, the same; 0, one's behind the other. */
export function alike(a: Num, b: Num): Num {
	return exp(a.sub(b).abs().div(b.mul(0.02).add(0.05)).negate()) as Num;
}

/** The light left at a place in the picture `away` metres off: from the four half-size pixels round it that are on the same thing. */
export function lightLeft(shade: HalfPass, at: Two, away: Num): Num {
	// (What each of them has is from a little up and to the left of its middle: three-quarters of its size, by the pixel
	// it looks at and what it's evened out with.)
	const p = at.mul(shade.size).add(0.25).toVar();
	const base = floor(p).toVar();
	const f = p.sub(base).toVar();
	let sum: Num = float(1e-4);
	let weight: Num = float(1e-4);
	for (const [i, j] of [
		[0, 0],
		[1, 0],
		[0, 1],
		[1, 1],
	] as const) {
		const o = shade.picture.sample(base.add(vec2(i + 0.5, j + 0.5)).div(shade.size)).toVar();
		const near = (i ? f.x : float(1).sub(f.x)).mul(j ? f.y : float(1).sub(f.y));
		const w = near.add(0.02).mul(alike(o.y as Num, away));
		sum = sum.add(o.x.mul(w)) as Num;
		weight = weight.add(w) as Num;
	}
	return sum.div(weight) as Num;
}
