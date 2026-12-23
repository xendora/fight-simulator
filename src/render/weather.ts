import {
	attribute,
	cameraPosition,
	color,
	cross,
	float,
	normalize,
	normalView,
	positionWorld,
	smoothstep,
	uniform,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { OVER_FIGHTERS } from "./heroRig";
import type { Light } from "./look";

/**
 * What a place's light does beyond its sky and sun: the street lamps and the windows lit, the street wet, rain
 * falling. Each is a uniform shared by every material that shows it, so another light builds nothing (see
 * `GameView.setLight`).
 */
export const WEATHER = {
	/** Street lamps and windows lit: 0 as by day (a few left on), 1 all of them, as at night. */
	lamps: uniform(0),
	/** The street wet: 0 dry but for its puddles, 1 soaked, and standing water wherever it lies low. */
	wet: uniform(0),
};

/** A street lamp's light on the ground under it. */
export const LAMP = {
	/** The lamps whose light pools on the street (the city has seven). */
	most: 8,
	/** How far out the pool of light reaches (metres), and how bright it is at its middle, lit. */
	pool: 7.5,
	strength: 1.6,
	/** Sodium-warm. */
	color: 0xffb46a,
	/** A lamp's head, lit, is this many times as bright as by day (into the bloom). */
	head: 5,
	/**
	 * The two lamps nearest the fight light whoever and whatever is near them too: this bright, out to this far,
	 * and none from a lamp further than `heard` from the middle of the fight (so one can take another's place
	 * unseen).
	 */
	bright: 9,
	reach: 10,
	heard: 13,
};

/**
 * Where each street lamp's head is, and whether it's lit (the y of each: 1 standing, 0 snapped or gone). The
 * street's material reads them; `GameView` sets them from the props each frame.
 */
export const LAMPS_AT = Array.from({ length: LAMP.most }, () => uniform(new THREE.Vector3(0, 0, -1e4)));

/** How high a street lamp's head is over the street (metres): the light pooled under it comes from there. */
const HEAD = 5;

/**
 * The light pooled on the ground under the street lamps, at the point being drawn: how much (0..1 and over, by the
 * lamps), and which way it comes from (a world direction, each lamp's by its share), so a stone's shape can catch
 * it: a sett's dome lit on the lamp's side and shaded on the other, a glint on its top, a tipped stone's sides.
 */
export function lampLight(): { pool: THREE.Node<"float">; from: THREE.Node<"vec3"> } {
	let pool: THREE.Node<"float"> = float(0);
	let from: THREE.Node<"vec3"> = vec3(0, 0.001, 0);
	for (const at of LAMPS_AT) {
		const across = at.xz.sub(positionWorld.xz);
		const d = across.length();
		const near = float(1).sub(smoothstep(0, LAMP.pool, d));
		const share = near.mul(near).mul(at.y);
		pool = pool.add(share);
		// (Each lamp's way by its share, near enough: over the distance and the height together, not the true
		// distance, which would be a square root a lamp. The sum is made a direction at the end.)
		from = from.add(vec3(across.x, float(HEAD).sub(positionWorld.y), across.y).mul(share.div(d.add(HEAD))));
	}
	return { pool: pool.mul(WEATHER.lamps), from: from.normalize() };
}

/** The light pooled on the ground under the street lamps, at the point being drawn (0..1 and over, by the lamps). */
export function lampPools(): THREE.Node<"float"> {
	return lampLight().pool;
}

/**
 * A street lamp's light, as it falls on what's near: scattered, with no shine (like a blow's: a point light is a
 * white dot in every puddle).
 */
class LampLight extends THREE.PointLight {}

class LampLightNode extends THREE.AnalyticLightNode<LampLight> {
	static get type(): string {
		return "LampLightNode";
	}

	override setup(builder: THREE.NodeBuilder): undefined {
		const toLight = this.getLightVector(builder) as THREE.Node<"vec3">;
		const far = toLight.length();
		const facing = normalView
			.dot(toLight.div(far.max(0.05)))
			.mul(0.8)
			.add(0.2)
			.clamp();
		const window = far.div(LAMP.reach).pow(4).oneMinus().clamp();
		const falls = far.max(0.8).pow(2).reciprocal().mul(window.mul(window));
		const { colorNode } = this as unknown as { colorNode: THREE.Node<"vec3"> };
		const { irradiance } = builder.context as { irradiance: THREE.Node<"vec3"> & { addAssign(n: THREE.Node): void } };
		irradiance.addAssign(colorNode.mul(falls).mul(facing));
		return undefined;
	}
}
LampLight.registerNode(LampLightNode);

/**
 * The light the street lamps nearest the fight throw on it: two lights, in the scene from the start and dark until
 * it's night (one added mid-fight would have every material's shader built again), each moved to a lamp near the
 * fight every frame.
 */
export class StreetLamps {
	readonly lights = [new LampLight(LAMP.color, 0), new LampLight(LAMP.color, 0)];
	/** What each light is on now: a lamp (null), or a fire by its key; and how far it has come up there (0..1). */
	private readonly on: { fire: number | null; up: number }[] = [
		{ fire: null, up: 1 },
		{ fire: null, up: 1 },
	];
	/** Where the lamps' heads are (written by `PropView.lampsAt`). */
	readonly heads = Array.from({ length: LAMP.most }, () => new THREE.Vector3());
	private level = 0;

	constructor() {
		for (const l of this.lights) l.name = "street lamp";
	}

	/** How lit the lamps are (0: by day, 1: at night). */
	set(level: number): void {
		this.level = level;
	}

	/**
	 * What the lamps (and a fire one of these is lent to) lay on the air at a point, as a white thing would give it
	 * back, added to `out`: for dust, which three.js doesn't light (see `dust.ts`). The same sums as `lampLight` and
	 * `LampLightNode`, with the light taken as coming from all about.
	 */
	near(x: number, y: number, z: number, out: THREE.Color): void {
		if (this.level > 0) {
			let pool = 0;
			for (const { value: at } of LAMPS_AT) {
				const d = Math.min(1, Math.hypot(at.x - x, at.z - z) / LAMP.pool);
				const near = 1 - d * d * (3 - 2 * d);
				pool += near * near * at.y;
			}
			const s = pool * this.level * LAMP.strength;
			if (s > 0) out.add(lampColor.setHex(LAMP.color).multiplyScalar(s));
		}
		for (const { position: p, color: c, intensity } of this.lights) {
			if (intensity <= 0) continue;
			const far = Math.hypot(p.x - x, p.y - y, p.z - z);
			const window = Math.max(0, 1 - (far / LAMP.reach) ** 4);
			const falls = (intensity * window * window * AROUND) / (Math.PI * Math.max(far, 0.8) ** 2);
			if (falls > 0) out.add(lampColor.copy(c).multiplyScalar(falls));
		}
	}

	/**
	 * The `lit` heads in `heads`, and the middle of the fight: the two nearest light it. One of the lights is lent to a
	 * fire near enough (by day both are, as no lamp wants them): it goes down on the one and comes up on the other.
	 */
	update(lit: number, x: number, z: number, fires: readonly Readonly<Alight>[] = [], dt = 0): void {
		const near = [-1, -1];
		const far = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
		for (let k = 0; k < lit; k++) {
			const h = this.heads[k] as THREE.Vector3;
			const d = Math.hypot(h.x - x, h.z - z);
			if (d < (far[0] as number)) {
				near[1] = near[0] as number;
				far[1] = far[0] as number;
				near[0] = k;
				far[0] = d;
			} else if (d < (far[1] as number)) {
				near[1] = k;
				far[1] = d;
			}
		}
		const heard = (d: number) => 1 - Math.min(1, Math.max(0, (d - LAMP.heard * 0.6) / (LAMP.heard * 0.4)));
		const away = (f: Readonly<Alight>) => Math.hypot(f.at.x - x, f.at.z - z);
		const worth = (f: Readonly<Alight>) => (f.level * heard(away(f))) / (1 + away(f) / 4);
		const best = [...fires].sort((a, b) => worth(b) - worth(a)).filter((f) => worth(f) > 0);
		for (const [i, light] of this.lights.entries()) {
			const own = this.on[i] as (typeof this.on)[number];
			// (Never the one the other light is on.)
			const other = this.on[1 - i]?.fire;
			const want = i === 1 || this.level <= 0 ? (best.find((f) => f.key !== other) ?? null) : null;
			const now = own.fire === null ? null : (best.find((f) => f.key === own.fire) ?? null);
			// (The one it's on, till another is worth a good deal more: two as good as each other don't take turns with
			// it. What has gone out has nothing left to fade.)
			const stays = now ? !want || worth(now) * LEFT > worth(want) : own.fire === want;
			if (!stays) own.up = own.fire === null || now ? Math.max(0, own.up - dt / LENT) : 0;
			if (!stays && own.up <= 0) own.fire = want?.key ?? null;
			else if (stays) own.up = Math.min(1, own.up + dt / LENT);
			const fire = own.fire === null ? null : (best.find((f) => f.key === own.fire) ?? null);
			if (fire) {
				light.color.setHex(FIRELIGHT.color);
				light.intensity = FIRELIGHT.bright * fire.level * heard(away(fire)) * own.up * fire.wavers;
				light.position.set(fire.at.x, fire.at.y + FIRELIGHT.up, fire.at.z);
				continue;
			}
			const k = near[i] as number;
			light.color.setHex(LAMP.color);
			light.intensity = k < 0 ? 0 : LAMP.bright * this.level * heard(far[i] as number) * own.up;
			if (k >= 0) light.position.copy(this.heads[k] as THREE.Vector3);
		}
	}
}

/** How much of what reaches a puff of dust from a light near it, it shows: it's lit on one side, and seen from any. */
export const AROUND = 0.6;
const lampColor = new THREE.Color();

/** Something burning, for the light it throws: where, which (the same from frame to frame), how strongly, and its wavering (about 1). */
export interface Alight {
	at: THREE.Vector3;
	key: number;
	level: number;
	wavers: number;
}

/** A fire's light: from this far over it, this bright. */
const FIRELIGHT = { color: 0xff8a3c, bright: 8, up: 1.1 };
/** How long a light takes to go down on a lamp, and to come up on a fire (seconds); and it leaves a fire only for one this many times as good. */
const LENT = 0.25;
const LEFT = 1.5;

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
	color: 0xc4cfd8,
	/** How much of what's behind it a streak covers, at its strongest. */
	opacity: 0.2,
	/** None nearer the camera than this, fading in to twice it (close to, a drop is a stick across the picture). */
	near: 2.5,
};

/**
 * Rain: streaks falling through a box that goes everywhere with the camera, moved in the shader by a clock of
 * its own (the game's, so it slows with slow motion and stops when the fight is paused). Built once, shown only
 * when it rains; see-through as dust is, so it leaves the fighters as they are to the grade.
 */
export class Rain {
	readonly mesh: THREE.Mesh;
	private readonly clock = uniform(0);
	private readonly level = uniform(0);
	/** How lit it is by what's about (at night, far less: it shows white only where a lamp is). */
	private readonly lit = uniform(1);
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
		const fallen = fall.mul(this.clock.mul(r.x.mul(0.3).add(0.85)));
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
		material.colorNode = color(RAIN.color).mul(this.lit);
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

	/** How hard it's raining (0: it isn't), and how lit it is by the light it's in (0..1). */
	set(level: number, lit = 1): void {
		this.level.value = level;
		this.lit.value = lit;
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
		this.clock.value += dt;
		// (Kept small, so the numbers in the shader stay exact.)
		if (this.clock.value > 600) this.clock.value -= 600;
		this.under.value = under;
	}

	/** Seen once by the warm-up, whatever the weather, so its shader is built before any fight. */
	warm(on: boolean): void {
		this.mesh.visible = on || (this.level.value as number) > 0;
	}
}

/** Everything about a light that isn't the sky, the fog and the lights themselves: the lamps, the wet, the rain. */
export function weatherOf(l: Light): { lamps: number; wet: number; rain: number } {
	return { lamps: l.lamps ?? 0, wet: l.wet ?? 0, rain: l.rain ?? 0 };
}
