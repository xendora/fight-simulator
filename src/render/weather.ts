import { float, normalView, positionWorld, renderGroup, smoothstep, uniform, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";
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
	/** How bright the windows beyond the walls are, lit, as a share of their own. */
	farWindows: uniform(1),
	/** How much more of the light the road's setts give back than they're painted. */
	setts: uniform(0),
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
	/** How bright a lamp's own glass is, lit (into the bloom). By day it's glass. */
	glass: 6,
	/**
	 * The two lamps nearest the fight light whoever and whatever is near them too: this bright, out to this far,
	 * and none from a lamp further than `heard` from the middle of the fight (so one can take another's place
	 * unseen).
	 */
	bright: 9,
	reach: 10,
	heard: 13,
	/** Nearer than this to it (metres), it's no brighter. */
	near: 0.8,
};

/** Where one of the street's lights comes from, and how near it goes on getting brighter (see `LAMP.near`). */
export class LampHead {
	readonly at = new THREE.Vector3();
	near = LAMP.near;

	put({ x, y, z }: Vec3, near: number = LAMP.near): void {
		this.at.set(x, y, z);
		this.near = near;
	}
}

/**
 * Where each street lamp's head is, and whether it's lit (the y of each: 1 standing, 0 snapped or gone). The
 * street's material reads them; `GameView` sets them from the props each frame.
 */
export const LAMPS_AT = Array.from({ length: LAMP.most }, () => uniform(new THREE.Vector3(0, 0, -1e4)));

let glass: THREE.MeshStandardMaterial | null = null;

/** What's lit of a lamp: the bowl of a street lamp, a panel in a canopy. All of them are the one material. */
export function lampGlass(): THREE.MeshStandardMaterial {
	glass ??= new THREE.MeshStandardMaterial({ color: 0xfff4c2, emissive: 0xffe9a0, emissiveIntensity: 0 });
	return glass;
}

/** How high a street lamp's head is over the street (metres): the light pooled under it comes from there. */
export const HEAD = 5;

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
class LampLight extends THREE.PointLight {
	/** How near it goes on getting brighter (metres). */
	near = LAMP.near;
}

class LampLightNode extends THREE.AnalyticLightNode<LampLight> {
	static get type(): string {
		return "LampLightNode";
	}

	private readonly near = uniform(LAMP.near).setGroup(renderGroup);

	override update(frame: THREE.NodeFrame): undefined {
		super.update(frame);
		this.near.value = this.light?.near ?? LAMP.near;
		return undefined;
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
		const falls = far.max(this.near).pow(2).reciprocal().mul(window.mul(window));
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
	/** Where the lamps' heads are (written by `PropView.lampsAt`, and `CityView.lampsAt` for a canopy's). */
	readonly heads = Array.from({ length: LAMP.most }, () => new LampHead());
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
		for (const { position: p, color: c, intensity, near } of this.lights) {
			if (intensity <= 0) continue;
			const far = Math.hypot(p.x - x, p.y - y, p.z - z);
			const window = Math.max(0, 1 - (far / LAMP.reach) ** 4);
			const falls = (intensity * window * window * AROUND) / (Math.PI * Math.max(far, near) ** 2);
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
			const { at } = this.heads[k] as LampHead;
			const d = Math.hypot(at.x - x, at.z - z);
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
				light.near = LAMP.near;
				continue;
			}
			const k = near[i] as number;
			light.color.setHex(LAMP.color);
			light.intensity = k < 0 ? 0 : LAMP.bright * this.level * heard(far[i] as number) * own.up;
			if (k < 0) continue;
			const head = this.heads[k] as LampHead;
			light.position.copy(head.at);
			light.near = head.near;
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

/**
 * The street's signals (traffic lights): what they show now, red, amber and green (0 or 1 of each). There's one on each
 * corner of the plaza, and those on corners across from each other show the same: these are the two corners where x and z
 * have the same sign, and the other two.
 */
export const SIGNALS = { same: uniform(new THREE.Vector3(1, 0, 0)), other: uniform(new THREE.Vector3(1, 0, 0)) };

/**
 * Their round, in seconds: green till, amber till, then red till a second before the end of it, when it's red and amber
 * together. The other two are half of it behind; so for half a second it's red on all four, as each way makes way for the
 * other.
 */
export const SIGNAL_ROUND = { green: 10, amber: 12.5, ready: 27, all: 28 } as const;

/** What a signal shows, so many seconds into the fight (`other`: one of the other two). */
export function signalAt(seconds: number, other: boolean, out: { x: number; y: number; z: number }): void {
	const { green, amber, ready, all } = SIGNAL_ROUND;
	const t = (seconds + (other ? all / 2 : 0)) % all;
	out.x = t >= amber ? 1 : 0;
	out.y = (t >= green && t < amber) || t >= ready ? 1 : 0;
	out.z = t < green ? 1 : 0;
}

/** The signals as they are so many seconds into the fight. */
export function runSignals(seconds: number): void {
	signalAt(seconds, false, SIGNALS.same.value);
	signalAt(seconds, true, SIGNALS.other.value);
}

/** Everything about a light that isn't the sky, the fog and the lights themselves: the lamps, the wet, the rain. */
export function weatherOf(l: Light): { lamps: number; wet: number; rain: number } {
	return { lamps: l.lamps ?? 0, wet: l.wet ?? 0, rain: l.rain ?? 0 };
}
