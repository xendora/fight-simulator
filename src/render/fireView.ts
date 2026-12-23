import {
	attribute,
	color,
	float,
	mix,
	positionGeometry,
	smoothstep,
	step,
	texture,
	uniform,
	uv,
	varying,
	vec2,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { Terrain } from "../anim/terrain";
import { FIRE, PROP_SPECS } from "../content/props";
import type { Fires } from "../sim/fires";
import type { Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";
import { OVER_FIGHTERS } from "./heroRig";
import { look } from "./look";
import type { Alight } from "./weather";

/** What a fire is drawn as (metres, seconds): tongues of flame, each a card turned to the camera, and sparks off them. */
export const FIRE_LOOK = {
	/** Tongues to each kind of fire: fuel on the ground, a wreck, something about to blow up, and somebody being burnt. */
	tongues: { fuel: 8, wreck: 9, fuse: 6, burnt: 4 },
	/** Sparks to each, going up so far as they last. */
	sparks: 5,
	rise: 2.6,
	lives: 1.1,
	/** So many things about to blow up are seen alight at once, on top of all that's burning. */
	fuses: 4,
	/** It takes hold this fast, and dies down over the last of it. */
	takes: 0.3,
	dies: { fuel: 1, wreck: 3 },
	/** Somebody burnt has flames about their legs for this long after. */
	clings: 0.45,
	/** Nearer the camera than this a flame isn't drawn, coming in by twice it (metres). */
	near: 1.3,
	/** How much its light on what's near wavers: a little, and slowly (it must never strobe). */
	wavers: 0.08,
} as const;

/** All that can be drawn at once. */
const FIRES = FIRE.most + FIRE_LOOK.fuses;
const CARDS = FIRES * (Math.max(...Object.values(FIRE_LOOK.tongues)) + FIRE_LOOK.sparks) + 2 * FIRE_LOOK.tongues.burnt;

/** A steady pseudo-random number in 0..1. */
function steady(n: number): number {
	const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
	return s - Math.floor(s);
}

let smoky: THREE.DataTexture | null = null;

/** Smoke-like noise that repeats every way: broad in red, finer in green. Made once, and shared. */
export function noiseTexture(): THREE.DataTexture {
	if (smoky) return smoky;
	const n = 64;
	const grid = (cells: number, seed: number) => {
		const at = (x: number, y: number) => steady(((y + cells) % cells) * cells + ((x + cells) % cells) + seed * 1000);
		return (u: number, v: number) => {
			const x = u * cells;
			const y = v * cells;
			const i = Math.floor(x);
			const j = Math.floor(y);
			const s = (t: number) => t * t * (3 - 2 * t);
			const fx = s(x - i);
			const fy = s(y - j);
			const a = at(i, j) + (at(i + 1, j) - at(i, j)) * fx;
			const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
			return a + (b - a) * fy;
		};
	};
	const broad = [grid(4, 1), grid(8, 2), grid(16, 3)] as const;
	const fine = [grid(8, 4), grid(16, 5), grid(32, 6)] as const;
	const data = new Uint8Array(n * n * 4);
	const sum = (g: typeof broad, u: number, v: number) => g[0](u, v) * 0.55 + g[1](u, v) * 0.3 + g[2](u, v) * 0.15;
	for (let y = 0; y < n; y++)
		for (let x = 0; x < n; x++) {
			const o = (y * n + x) * 4;
			data[o] = Math.round(255 * sum(broad, x / n, y / n));
			data[o + 1] = Math.round(255 * sum(fine, x / n, y / n));
			data[o + 3] = 255;
		}
	const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.needsUpdate = true;
	smoky = t;
	return t;
}

/**
 * Everything burning in the street: the fuel a blast leaves, wrecks, what's
 * about to blow up, and the legs of whoever's standing in it. All of it is
 * one mesh of cards, made before the first fight, in one material: each card
 * is a tongue of flame licking up out of noise that runs up it, or a spark.
 * Where they are is worked out each frame from what the simulation says is
 * burning. (Its light on the street and the fighters is lent by the street
 * lamps' two: see `StreetLamps`.) Nothing in it flashes: the flames move, but
 * there's as much of them from one moment to the next.
 */
export class FireView {
	readonly mesh: THREE.InstancedMesh;
	/** Where it's burning now, and how strongly (0..1), the strongest first: for the light it throws, and for hearing it. */
	readonly alight: Alight[] = [];
	private readonly clock = uniform(0);
	/** Each card: where it stands and its seed; the way across it and how strong it is; the way up it, and whether it's a spark. */
	private readonly at: THREE.InstancedBufferAttribute;
	private readonly across: THREE.InstancedBufferAttribute;
	private readonly up: THREE.InstancedBufferAttribute;
	private n = 0;
	private warming = false;
	/** How long ago each fighter was last burnt (seconds). */
	private readonly singed = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
	private readonly toCamera = new THREE.Vector3();
	private readonly right = new THREE.Vector3();
	private readonly p = new THREE.Vector3();
	private readonly q = new THREE.Quaternion();
	private readonly spots: Alight[] = Array.from({ length: FIRES }, () => ({
		at: new THREE.Vector3(),
		key: 0,
		level: 0,
		wavers: 1,
	}));

	constructor() {
		const geometry = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
		const four = () => {
			const a = new THREE.InstancedBufferAttribute(new Float32Array(CARDS * 4), 4);
			a.setUsage(THREE.DynamicDrawUsage);
			return a;
		};
		this.at = four();
		this.across = four();
		this.up = four();
		geometry.setAttribute("cardAt", this.at);
		geometry.setAttribute("cardAcross", this.across);
		geometry.setAttribute("cardUp", this.up);

		const at = attribute<"vec4">("cardAt", "vec4");
		const across = attribute<"vec4">("cardAcross", "vec4");
		const up = attribute<"vec4">("cardUp", "vec4");
		const material = new THREE.MeshBasicNodeMaterial({
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			...OVER_FIGHTERS,
			// (Its light is added, and it hides some of what's behind it: by day, a flame only added is hardly there.)
			blendSrc: THREE.OneFactor,
		});
		material.fog = false;
		material.positionNode = at.xyz.add(across.xyz.mul(positionGeometry.x)).add(up.xyz.mul(positionGeometry.y));
		const seed = varying(at.w);
		const level = varying(across.w);
		const spark = varying(up.w);
		const noise = noiseTexture();
		const t = this.clock;
		const v = uv().y;
		// The noise runs up the card, the finer of it faster; the tongue is bent about by the broad of it, the higher the more.
		const broad = texture(noise, vec2(uv().x.mul(0.42).add(seed), v.mul(0.5).sub(t.mul(0.55)).add(seed.mul(3.7)))).r;
		const bent = uv()
			.x.sub(0.5)
			.mul(2)
			.add(broad.sub(0.5).mul(v.mul(1.5).add(0.15)));
		const fine = texture(noise, vec2(bent.mul(0.35).add(seed.mul(1.9)), v.mul(0.8).sub(t.mul(0.95)))).g;
		// Round at the foot, fullest a little way up, drawn in to a tip, and eaten into by the noise, the higher the more.
		// (Never as wide as the card, bent about as it is, nor down to the bottom of it: its edges would show.)
		const wide = v.mul(3.6).min(1).sqrt().mul(0.7).add(0.3).mul(float(1).sub(v).max(0).pow(0.62)).mul(0.62);
		const inside = float(1).sub(bent.abs().div(wide.max(0.02)));
		const tongue = inside
			.mul(0.9)
			.add(broad.add(fine).sub(1).mul(v.mul(1.7).add(0.45)))
			.add(level.mul(0.75).sub(0.62))
			.sub(v.mul(0.35))
			.sub(
				float(1)
					.sub(v.mul(8).add(broad.sub(0.5).mul(1.6)))
					.clamp()
					.mul(0.8),
			)
			.sub(smoothstep(0.78, 1, uv().x.sub(0.5).abs().mul(2)).mul(2));
		const dot = float(1).sub(uv().sub(0.5).length().mul(2));
		const heat = mix(tongue, dot.mul(1.4), spark).toVar();
		const gritty = look().shading === "pbr";
		if (gritty) {
			const much = smoothstep(0, 0.4, heat).mul(level.min(1).sqrt());
			// Deep red at its edges, orange, and pale at the heart of it: bright enough there for the bloom, and no
			// brighter for being several deep (it hides most of what's behind it, another flame too).
			const glow = mix(vec3(0.5, 0.045, 0.008), vec3(1.35, 0.33, 0.04), smoothstep(0.02, 0.45, heat));
			const lit = mix(glow, vec3(2.3, 1.12, 0.3), smoothstep(0.42, 1.05, heat));
			material.colorNode = lit.mul(much).mul(mix(float(0.8), float(1.6), spark));
			material.opacityNode = much.mul(0.72);
		} else {
			// Flat, in two colours with a hard edge.
			const much = step(0.12, heat);
			const ink = mix(color(0xff6a1a), color(0xffd23f), step(0.5, heat));
			material.colorNode = ink.mul(much);
			material.opacityNode = much;
		}
		this.mesh = new THREE.InstancedMesh(geometry, material, CARDS);
		for (let i = 0; i < CARDS; i++) this.mesh.setMatrixAt(i, new THREE.Matrix4());
		this.mesh.name = "fire";
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 6;
		this.mesh.visible = false;
	}

	/** Somebody was burnt (see the `burn` event). */
	burnt(who: 0 | 1): void {
		this.singed[who] = 0;
	}

	/**
	 * Where everything burning is now (`alpha` between the simulation's last two ticks), its flames turned to the camera.
	 * `feet` are where the two fighters are drawn.
	 */
	update(
		fires: Readonly<Fires>,
		props: Readonly<Props> | null,
		alpha: number,
		dt: number,
		camera: THREE.Camera,
		feet: readonly Readonly<Vec3>[],
		terrain: Terrain | null,
	): void {
		this.clock.value += dt;
		if (this.clock.value > 600) this.clock.value -= 600;
		this.n = 0;
		this.alight.length = 0;
		const T = FIRE_LOOK.tongues;
		for (const f of fires.list) {
			const age = (f.age + alpha) / 60;
			const left = (f.lasts - f.age - alpha) / 60;
			const fuel = f.prop < 0;
			const dies = fuel ? FIRE_LOOK.dies.fuel : FIRE_LOOK.dies.wreck;
			const level = Math.min(1, age / FIRE_LOOK.takes) * Math.min(1, Math.max(0, left) / dies);
			// (A fire's own number, for its shapes: what it burns on, and where it began.)
			const own = fuel ? steady(f.at.x * 3.1 + f.at.z * 7.7) * 50 : f.prop + 60;
			if (fuel) {
				const y = terrain?.heightAt(f.at.x, f.at.z) ?? 0;
				for (let k = 0; k < T.fuel; k++) {
					// One in the middle, the tallest, and the rest about it, the outer ones out first.
					const r = k === 0 ? 0 : FIRE.fuel.radius * (0.35 + 0.45 * steady(own + k));
					const a = (k / (T.fuel - 1)) * Math.PI * 2 + own;
					const x = f.at.x + Math.cos(a) * r;
					const z = f.at.z + Math.sin(a) * r;
					const tall = k === 0 ? 0.95 : 0.45 + 0.35 * steady(own + 10 + k);
					const here = Math.min(1, level * (1.5 - 0.7 * (r / FIRE.fuel.radius)));
					this.tongue(x, (terrain?.heightAt(x, z) ?? 0) - 0.06, z, camera, 1.1 * tall + 0.4, tall, own + k * 1.7, here);
				}
				this.sparks(f.at.x, y + 0.3, f.at.z, FIRE.fuel.radius * 0.6, camera, own, level, age);
				this.spot(f.at.x, y, f.at.z, level, -1 - own);
			} else if (props?.present(f.prop)) {
				this.on(props, f.prop, alpha, camera, own, level, age, T.wreck, 1);
			}
		}
		let fuses = 0;
		for (let i = 0; props && i < props.count && fuses < FIRE_LOOK.fuses; i++) {
			if (!props.burning(i) || !props.present(i)) continue;
			fuses++;
			this.on(props, i, alpha, camera, i + 90, 0.55 + 0.45 * props.burnt(i), 1, T.fuse, 0.8);
		}
		for (const who of [0, 1] as const) {
			this.singed[who] = (this.singed[who] as number) + dt;
			const level = 1 - (this.singed[who] as number) / FIRE_LOOK.clings;
			const at = feet[who];
			if (level <= 0 || !at) continue;
			for (let k = 0; k < T.burnt; k++) {
				const a = (k / T.burnt) * Math.PI * 2 + 0.6;
				const tall = 0.45 + 0.25 * steady(k + 5 * who);
				this.tongue(at.x + Math.cos(a) * 0.2, at.y, at.z + Math.sin(a) * 0.2, camera, 0.55, tall, 7 * who + k, level);
			}
		}
		this.alight.sort((a, b) => b.level - a.level);
		this.show();
	}

	/** Flames out of a prop, wherever and however it lies: from inside it, so they come out of its windows and over its top. */
	private on(
		props: Readonly<Props>,
		i: number,
		alpha: number,
		camera: THREE.Camera,
		own: number,
		level: number,
		age: number,
		tongues: number,
		size: number,
	): void {
		const o = i * 7;
		const was = props.before;
		const now = props.now;
		const lerp = (k: number) => (was[o + k] as number) + ((now[o + k] as number) - (was[o + k] as number)) * alpha;
		const { half } = PROP_SPECS[props.kind(i)];
		this.q.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
		const small = Math.min(1, half.z / 1.2);
		for (let k = 0; k < tongues; k++) {
			const r = (n: number) => steady(own * 3 + k * 11 + n) - 0.5;
			// (Spread along it, front to back, so it burns from end to end.)
			const along = tongues > 1 ? (k / (tongues - 1)) * 1.5 - 0.75 : 0;
			this.p
				.set(r(1) * half.x * 1.1, half.y * (0.15 + 0.5 * (r(2) + 0.5)), half.z * (along + 0.2 * r(3)))
				.applyQuaternion(this.q);
			const tall = size * (0.55 + 0.45 * small) * (0.95 + 0.75 * (r(4) + 0.5));
			this.tongue(
				lerp(0) + this.p.x,
				lerp(1) + this.p.y - 0.15,
				lerp(2) + this.p.z,
				camera,
				tall * 1.08,
				tall,
				own + k * 1.3,
				Math.min(1, level * (0.85 + 0.4 * (r(5) + 0.5))),
			);
		}
		this.sparks(lerp(0), lerp(1) + half.y * 0.6, lerp(2), half.x * 0.8, camera, own, level, age);
		this.spot(lerp(0), lerp(1), lerp(2), level, i);
	}

	/** Sparks going up off it, each by its own clock. */
	private sparks(
		x: number,
		y: number,
		z: number,
		spread: number,
		camera: THREE.Camera,
		own: number,
		level: number,
		age: number,
	): void {
		for (let k = 0; k < FIRE_LOOK.sparks; k++) {
			const turn = this.clock.value / FIRE_LOOK.lives + steady(own + k * 5.3);
			const t = turn - Math.floor(turn);
			const n = Math.floor(turn) * 7 + k + own;
			if (age < t * FIRE_LOOK.lives) continue;
			const a = steady(n) * Math.PI * 2;
			const r = spread * steady(n + 1) + 0.35 * t;
			const px = x + Math.cos(a) * r + 0.12 * Math.sin(this.clock.value * 5 + n);
			const pz = z + Math.sin(a) * r;
			const size = 0.045 * (1 - t * 0.6);
			this.card(
				px,
				y + t * FIRE_LOOK.rise * (0.6 + 0.6 * steady(n + 2)),
				pz,
				camera,
				size,
				size,
				n,
				level * (1 - t * t),
				1,
			);
		}
	}

	private tongue(
		x: number,
		y: number,
		z: number,
		camera: THREE.Camera,
		wide: number,
		tall: number,
		seed: number,
		level: number,
	): void {
		if (level <= 0.01) return;
		// (As it dies it sinks.)
		this.card(x, y, z, camera, wide, tall * (0.35 + 0.65 * level), seed * 0.37, level, 0);
	}

	/** One card, upright and turned to the camera. */
	private card(
		x: number,
		y: number,
		z: number,
		camera: THREE.Camera,
		wide: number,
		tall: number,
		seed: number,
		level: number,
		spark: number,
	): void {
		if (this.n >= CARDS) return;
		const c = camera.position;
		this.toCamera.set(c.x - x, 0, c.z - z);
		// (Never drawn right across the picture: hard up against the camera, it goes.)
		const near = Math.hypot(this.toCamera.x, c.y - y, this.toCamera.z);
		const seen = level * Math.min(1, Math.max(0, (near - FIRE_LOOK.near) / FIRE_LOOK.near));
		if (seen <= 0.01) return;
		if (this.toCamera.lengthSq() < 1e-6) this.toCamera.set(0, 0, 1);
		this.toCamera.normalize();
		this.right.set(this.toCamera.z, 0, -this.toCamera.x);
		const o = this.n * 4;
		(this.at.array as Float32Array).set([x, y, z, seed % 17], o);
		(this.across.array as Float32Array).set([this.right.x * wide, 0, this.right.z * wide, seen], o);
		(this.up.array as Float32Array).set([0, tall, 0, spark], o);
		this.n++;
	}

	private spot(x: number, y: number, z: number, level: number, key: number): void {
		const s = this.spots[this.alight.length];
		if (!s) return;
		s.at.set(x, y, z);
		s.key = key;
		s.level = level;
		const t = this.clock.value;
		s.wavers = 1 + FIRE_LOOK.wavers * 0.5 * (Math.sin(t * 7.3 + key) + Math.sin(t * 11.9 + 2 * key));
		this.alight.push(s);
	}

	private show(): void {
		if (this.warming && this.n === 0) {
			// (One of next to no size, out of sight under the street.)
			(this.at.array as Float32Array).set([0, -5, 0, 0], 0);
			(this.across.array as Float32Array).set([0.01, 0, 0, 1], 0);
			(this.up.array as Float32Array).set([0, 0.01, 0, 0], 0);
			this.n = 1;
		}
		this.mesh.count = this.n;
		this.mesh.visible = this.n > 0;
		if (this.n === 0) return;
		for (const a of [this.at, this.across, this.up]) {
			a.clearUpdateRanges();
			a.addUpdateRange(0, this.n * 4);
			a.needsUpdate = true;
		}
	}

	/** Drawn once by the warm-up, whatever's burning, so its shader is built before any fight. */
	showExtras(on: boolean): void {
		this.warming = on;
		this.n = on ? this.n : 0;
		this.show();
	}

	/** Nothing burning (a new fight). */
	reset(): void {
		this.n = 0;
		this.alight.length = 0;
		this.singed.fill(Number.POSITIVE_INFINITY);
		this.show();
	}
}
