import {
	attribute,
	cameraPosition,
	dot,
	Fn,
	float,
	floor,
	fract,
	If,
	Loop,
	mix,
	smoothstep,
	step,
	uniform,
	varying,
	vec2,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { KERB } from "../anim/kerbs";
import { OVER_FIGHTERS } from "./heroRig";
import { lightOnWater, RAIN_CLOCK } from "./rain";
import { onRoad } from "./roads";
import { CEILINGS, MOST_BUILDINGS } from "./roomLight";
import { WEATHER } from "./weather";
import { STAND } from "./wetMirror";

/** Rain landing on the street: distances in metres, times in seconds (of the rain's own clock). */
export const SPLASH = {
	/** So many at once, in a square of the street this far across, round where the camera is looking. */
	count: 2600,
	across: 22,
	/** Each comes round this often, somewhere else each time, and is there for this much of it. */
	every: 0.62,
	lasts: 0.42,
	/** The picture of one: how wide and how tall, for the smallest of them, and how much more for the biggest. */
	size: [0.12, 0.13],
	more: 0.9,
	/** Drops thrown up out of it. */
	drops: 4,
	/** How bright its water is, beside the rain it was (by day, and with the lamps lit), and how much of what's behind it that covers. */
	bright: [0.8, 2.3],
	opacity: 0.7,
	/** None in the camera's face, and none so far off that it's less than a pixel. */
	near: [1.2, 2.2],
	far: [12, 17],
} as const;

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;

/**
 * Splashes: a crown of water and three drops thrown up out of it, wherever a drop of rain comes down on the street
 * round the fight. All of them are one mesh, made at the start and moved in its shader by the rain's clock; there are
 * none under a roof, nor in the light of any day but a wet one.
 */
export class Splashes {
	readonly mesh: THREE.Mesh;
	/** The middle of the square they fall in: where the camera is looking, on the ground. */
	private readonly round = uniform(new THREE.Vector2());
	private readonly level = uniform(0);

	constructor(count: number = SPLASH.count) {
		const corners = [
			[-1, 0],
			[1, 0],
			[1, 1],
			[-1, 1],
		] as const;
		const seed = new Float32Array(count * 4 * 4);
		const corner = new Float32Array(count * 4 * 2);
		const index = new Uint32Array(count * 6);
		// (Its own seeded numbers, as the rain has: nothing taken from the fight's.)
		let s = 7654321;
		const next = () => {
			s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
			return s / 4294967296;
		};
		for (let i = 0; i < count; i++) {
			const own = [next(), next(), next(), next()];
			for (let k = 0; k < 4; k++) {
				seed.set(own, (i * 4 + k) * 4);
				corner.set(corners[k] as readonly [number, number], (i * 4 + k) * 2);
			}
			index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 4 * 3), 3));
		geometry.setAttribute("seed", new THREE.BufferAttribute(seed, 4));
		geometry.setAttribute("corner", new THREE.BufferAttribute(corner, 2));
		geometry.setIndex(new THREE.BufferAttribute(index, 1));

		const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, ...OVER_FIGHTERS });
		const r = attribute<"vec4">("seed", "vec4");
		const k = attribute<"vec2">("corner", "vec2");
		const beat = RAIN_CLOCK.div(SPLASH.every).add(r.z);
		// How far through it is (0..1, and then it isn't there), and which time round.
		const through = fract(beat).div(SPLASH.lasts);
		const turn = floor(beat).mul(0.618).add(r.w.mul(3.7));
		// Somewhere in the square: wrapped round it, so the square goes with the camera and what's landing doesn't.
		const place = vec2(fract(r.x.add(fract(turn.mul(5.13)))), fract(r.y.add(fract(turn.mul(9.71)))))
			.mul(SPLASH.across)
			.sub(this.round)
			.mod(SPLASH.across)
			.sub(SPLASH.across / 2)
			.add(this.round);
		const at = varying(vec3(place.x, onRoad(place).mul(-KERB.down), place.y));
		const off = cameraPosition.sub(at);
		const away = off.length();
		const there = this.level
			.mul(outOfDoors(place))
			.mul(step(through, 1))
			.mul(smoothstep(SPLASH.near[0], SPLASH.near[1], away))
			.mul(float(1).sub(smoothstep(SPLASH.far[0], SPLASH.far[1], away)));
		const big = r.w.mul(r.w).mul(SPLASH.more).add(1);
		// (Standing up, turned about to face the camera: at no size at all when there's nothing of it.)
		const flat = vec2(off.x, off.z).normalize();
		const size = vec2(...SPLASH.size)
			.mul(big)
			.mul(step(0.01, there));
		material.positionNode = at
			.add(vec3(flat.y, 0, flat.x.negate()).mul(k.x.mul(size.x)))
			.add(vec3(0, k.y.mul(size.y).add(0.004), 0));
		material.colorNode = varying(
			lightOnWater(at).mul(mix(float(SPLASH.bright[0]), float(SPLASH.bright[1]), WEATHER.lamps)),
		);
		material.opacityNode = splash(varying(k), varying(through), varying(turn), varying(size.x.mul(2).div(away)))
			.mul(varying(there))
			.mul(SPLASH.opacity);
		this.mesh = new THREE.Mesh(geometry, material);
		this.mesh.name = "splashes";
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 7;
		this.mesh.visible = false;
	}

	/** How hard it's raining (0: it isn't). */
	set(level: number): void {
		this.level.value = level;
		this.mesh.visible = level > 0;
	}

	/** Only this share of them (a lower graphics setting). */
	setShare(share: number): void {
		const count = (this.mesh.geometry.index?.count ?? 0) / 6;
		this.mesh.geometry.setDrawRange(0, Math.round(count * Math.min(1, Math.max(0.05, share))) * 6);
	}

	/** Round where the camera's looking: a little way in front of it, on the ground. */
	update(eye: THREE.Vector3, looking: THREE.Vector3): void {
		const across = Math.hypot(looking.x, looking.z) || 1;
		const ahead = SPLASH.across * 0.36;
		this.round.value.set(eye.x + (looking.x / across) * ahead, eye.z + (looking.z / across) * ahead);
	}

	/** Seen once by the warm-up, whatever the weather. */
	warm(on: boolean): void {
		this.mesh.visible = on || (this.level.value as number) > 0;
	}
}

/** Is a place in the street (x, z) under the sky (1), or in or under something with a roof that still stands (0)? */
function outOfDoors(at: V2): F {
	return Fn(() => {
		const open = float(1).toVar();
		Loop(MOST_BUILDINGS, ({ i }: { i: THREE.Node<"int"> }) => {
			const box = STAND.element(i) as unknown as THREE.Node<"vec4">;
			const inside = step(at.sub(box.xy).abs(), box.zw);
			open.mulAssign(float(1).sub(inside.x.mul(inside.y).mul(step(0.5, CEILINGS.element(i) as unknown as F))));
		});
		return open;
	})() as F;
}

/**
 * What of its picture is water: the crown opening out flat on the ground, and drops going up out of it and over, each
 * drawn out along its way as it is while a film's shutter is open. `p`: where in the picture (-1..1 across, 0..1 up);
 * `t`: how far through it is; `wide`: how wide it's seen (radians), so what's finer than a pixel is fainter and no
 * finer.
 */
function splash(p: V2, t: F, turn: F, wide: F): F {
	return Fn(() => {
		// (Some 900 pixels to a radian; a drop no smaller than one of them.)
		const pixel = float(2).div(wide.mul(900).max(1)).toVar();
		const water = float(0).toVar();
		If(t.lessThan(1), () => {
			const tall = vec2(1, SPLASH.size[1] / SPLASH.size[0]);
			const round = vec2(p.x, p.y.sub(0.06).mul(4.6)).length();
			const ring = t.sqrt().mul(0.62).add(0.06);
			const thick = pixel.mul(1.2).max(0.08);
			water.assign(
				float(1)
					.sub(smoothstep(0, thick, round.sub(ring).abs()))
					.mul(float(1).sub(t).pow(2))
					.mul(0.45),
			);
			for (let i = 0; i < SPLASH.drops; i++) {
				const roll = fract(turn.mul(7.31 + i * 3.17).add(i * 0.37)).toVar();
				const way = roll.mul(0.5).add(((i + 0.5) / SPLASH.drops) * 1.7 - 1.1);
				const high = fract(roll.mul(9.7)).mul(0.65).add(0.28);
				const where = (at: F) => vec2(way.mul(at), at.mul(float(1).sub(at)).mul(4).mul(high).add(0.05)).mul(tall) as V2;
				const [head, tail] = [where(t).toVar(), where(t.sub(0.09).max(0) as F).toVar()];
				const along = head.sub(tail).toVar();
				const on = p.mul(tall).sub(tail).toVar();
				const share = dot(on, along).div(dot(along, along).max(1e-5)).clamp();
				const r = mix(0.055, 0.028, t).toVar();
				const edge = pixel.mul(0.8).max(r).toVar();
				const d = on.sub(along.mul(share)).length();
				water.addAssign(
					float(1)
						.sub(smoothstep(edge.mul(0.35), edge.mul(1.1), d))
						.mul(r.div(edge)),
				);
			}
		});
		return water.min(1);
	})() as F;
}
