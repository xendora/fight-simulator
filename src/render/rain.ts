import {
	attribute,
	cameraPosition,
	color,
	cross,
	dot,
	float,
	floor,
	fract,
	normalize,
	sin,
	smoothstep,
	uniform,
	varying,
	vec2,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { SEARCH } from "../content/helicopter";
import { OVER_FIGHTERS } from "./heroRig";
import { DAY } from "./roomLight";
import { HEAD, LAMP, LAMPS_AT, searchAt, WEATHER } from "./weather";

/**
 * The rain: what falls, lit by the sky and by the street lamps near it, and what it does where it lands: splashes on
 * the stone (splashes.ts), and rings in the puddles.
 */

/** The rain's own clock (seconds of the game's: it slows with slow motion, and stops with the fight): what falls, and what it does where it lands. */
export const RAIN_CLOCK = uniform(0);

type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;

/** The rings drops make in standing water: which way it leans at a place (x, z). By the rain's clock, and none but in the rain. */
export function rainRings(at: V2): V2 {
	let lean: V2 = vec2(0);
	for (const [k, cell] of [0.43, 0.29].entries()) {
		const p = at
			.div(cell)
			.add(k * 17.31)
			.toVar();
		const id = floor(p);
		const roll = fract(sin(dot(id, vec2(127.1, 311.7)).add(k)).mul(43758.5453)).toVar();
		const beat = RAIN_CLOCK.mul(1.4).add(roll.mul(7)).toVar();
		const t = fract(beat).toVar();
		// (Each time somewhere else in its own square of the street, and never out of it.)
		const again = floor(beat).mul(0.618).add(roll).toVar();
		const d = fract(p)
			.sub(
				vec2(fract(again.mul(5.13)), fract(again.mul(9.71)))
					.mul(0.4)
					.add(0.3),
			)
			.toVar();
		const far = d.length().max(1e-3).toVar();
		const off = far.sub(t.mul(0.3)).div(0.045).toVar();
		const wave = off.mul(off.mul(off).negate().exp()).mul(float(1).sub(t).pow(2));
		lean = lean.add(d.div(far).mul(wave)) as V2;
	}
	return lean.mul(WEATHER.wet) as V2;
}

/** Falling rain. Distances in metres, speeds in m/s. */
export const RAIN = {
	/** Streaks drawn, in a box this big round the camera (each falls through it and comes round again at the top). */
	count: 14000,
	box: [36, 18, 36] as const,
	/** How fast it comes down, and which way the wind takes it. */
	speed: 11,
	wind: [1.4, 0.6] as const,
	/** A streak (the way a drop is smeared by a film's shutter): so long, and so wide for each metre off (a pixel or so). */
	length: 0.6,
	width: 0.0012,
	/** A drop bends the sky low down into the eye: that light, this much of it; and a street lamp's, near one; and a searchlight's, in it. */
	sky: 1.15,
	lamp: { bright: 2.6, near: 1.7, reach: 9 },
	search: 0.55,
	/** How much of what's behind it a streak covers, at its strongest. */
	opacity: 0.2,
	/** None nearer the camera than this, fading in to twice it (close to, a drop is a stick across the picture). */
	near: 2.5,
};

/**
 * The light a drop of water in the air (or thrown up off the ground) has in it, at a place in the world: the sky's, the
 * lamps', and a searchlight's.
 */
export function lightOnWater(at: V3): V3 {
	let near: THREE.Node<"float"> = float(0);
	for (const lamp of LAMPS_AT) {
		const off = at
			.sub(vec3(lamp.x, HEAD, lamp.z))
			.length()
			.toVar();
		const falls = off.div(RAIN.lamp.near).pow(2).add(1).reciprocal();
		near = near.add(falls.mul(float(1).sub(smoothstep(RAIN.lamp.reach * 0.5, RAIN.lamp.reach, off))).mul(lamp.y));
	}
	const lamps = color(LAMP.color).rgb.mul(near).mul(WEATHER.lamps).mul(RAIN.lamp.bright);
	return DAY.low.rgb
		.mul(RAIN.sky)
		.add(lamps)
		.add(color(SEARCH.color).rgb.mul(searchAt(at)).mul(RAIN.search)) as V3;
}

/**
 * Rain: streaks falling through a box that goes everywhere with the camera, moved in the shader by a clock of
 * its own (the game's, so it slows with slow motion and stops when the fight is paused). Built once, shown only
 * when it rains; see-through as dust is, so it leaves the fighters as they are to the grade.
 */
export class Rain {
	readonly mesh: THREE.Mesh;
	private readonly level = uniform(0);
	/** How much stronger each streak is drawn, with fewer of them (see `setShare`). */
	private readonly boost = uniform(1);
	/** Under a roof: none falls where the camera is (it still does outside, beyond the walls). */
	private readonly under = uniform(0);

	constructor(count = RAIN.count) {
		const corners = [
			[-1, 0],
			[1, 0],
			[1, 1],
			[-1, 1],
		] as const;
		const seed = new Float32Array(count * 4 * 3);
		const corner = new Float32Array(count * 4 * 2);
		const index = new Uint32Array(count * 6);
		// (Its own seeded numbers: the same rain every time, and nothing taken from the fight's.)
		let s = 1234567;
		const next = () => {
			s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
			return s / 4294967296;
		};
		for (let i = 0; i < count; i++) {
			const a = next();
			const b = next();
			const c = next();
			for (let k = 0; k < 4; k++) {
				const v = i * 4 + k;
				seed.set([a, b, c], v * 3);
				corner.set(corners[k] as readonly [number, number], v * 2);
			}
			index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 4 * 3), 3));
		geometry.setAttribute("seed", new THREE.BufferAttribute(seed, 3));
		geometry.setAttribute("corner", new THREE.BufferAttribute(corner, 2));
		geometry.setIndex(new THREE.BufferAttribute(index, 1));

		const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, ...OVER_FIGHTERS });
		const r = attribute<"vec3">("seed", "vec3");
		const k = attribute<"vec2">("corner", "vec2");
		const box = vec3(...RAIN.box);
		const fall = vec3(RAIN.wind[0], -RAIN.speed, RAIN.wind[1]);
		// (Each drop a little faster or slower than the next.)
		const fallen = fall.mul(RAIN_CLOCK.mul(r.x.mul(0.3).add(0.85)));
		// Where it is in the box round the camera: wrapped, so it comes round at the top as it goes out at the bottom.
		const inBox = r.mul(box).add(fallen).sub(cameraPosition).mod(box).sub(box.mul(0.5));
		const middle = cameraPosition.add(inBox);
		const along = normalize(fall);
		const toCamera = normalize(cameraPosition.sub(middle));
		const across = normalize(cross(along, toCamera));
		const long = r.z.mul(0.6).add(0.7).mul(RAIN.length);
		const away = inBox.length();
		const wide = away.mul(RAIN.width).max(0.003);
		material.positionNode = middle.add(along.mul(k.y.sub(0.5).mul(long))).add(across.mul(k.x.mul(wide)));
		const fade = smoothstep(RAIN.near, RAIN.near * 2, away).mul(
			float(1).sub(smoothstep(RAIN.box[0] * 0.32, RAIN.box[0] * 0.5, away)),
		);
		// (Brightest at its leading end, the lower, fading up its tail.)
		const ends = k.y.mul(0.7).add(0.3);
		material.colorNode = varying(lightOnWater(middle));
		material.opacityNode = fade
			.mul(ends)
			.mul(this.level)
			.mul(float(1).sub(this.under))
			.mul(this.boost)
			.mul(RAIN.opacity)
			.min(1);
		this.mesh = new THREE.Mesh(geometry, material);
		this.mesh.name = "rain";
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 8;
		this.mesh.visible = false;
	}

	/** How hard it's raining (0: it isn't). */
	set(level: number): void {
		this.level.value = level;
		this.mesh.visible = level > 0;
	}

	/**
	 * Draw only this share of the streaks (a lower graphics setting): the first so many, which are spread through
	 * the box like the rest, each a little stronger, so it rains as hard to look at for less drawing.
	 */
	setShare(share: number): void {
		const s = Math.min(1, Math.max(0.05, share));
		const count = (this.mesh.geometry.index?.count ?? 0) / 6;
		this.mesh.geometry.setDrawRange(0, Math.round(count * s) * 6);
		this.boost.value = Math.min(2, 1 / Math.sqrt(s));
	}

	/** On by the game's clock; and how far the camera is under a roof (0..1). */
	update(dt: number, under: number): void {
		RAIN_CLOCK.value += dt;
		// (Kept small, so the numbers in the shader stay exact.)
		if (RAIN_CLOCK.value > 600) RAIN_CLOCK.value -= 600;
		this.under.value = under;
	}

	/** Seen once by the warm-up, whatever the weather, so its shader is built before any fight. */
	warm(on: boolean): void {
		this.mesh.visible = on || (this.level.value as number) > 0;
	}
}
