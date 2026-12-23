import { normalView } from "three/tsl";
import * as THREE from "three/webgpu";
import { BLOW_LIGHT } from "../content/heat";
import { AROUND } from "./weather";

/**
 * How bright a blow's light is, moment to moment: a flare as one lands,
 * dying down, and kept glowing while more follow. A plain state machine on
 * real seconds, so that it can be held to what it must never do: flare up
 * again sooner than `BLOW_LIGHT.rest`.
 */
export class Flare {
	/** 0 (dark) to 1. */
	level = 0;
	/** How many times it has flared up this fight (for tests). */
	count = 0;
	private glow = 0;
	private keep = 0;
	private rest = 0;
	/** It has flared up this very frame. */
	private fresh = false;

	/** A blow, this strong (0..1). True if it flares up (otherwise it only keeps the ground lit). */
	strike(strength: number): boolean {
		const s = Math.min(1, Math.max(0, strength));
		if (s <= 0) return false;
		this.keep = BLOW_LIGHT.keeps;
		this.glow = Math.max(this.glow, s * BLOW_LIGHT.embers);
		if (this.rest > 0 || s <= this.level) return false;
		this.level = s;
		this.rest = BLOW_LIGHT.rest;
		this.fresh = true;
		this.count++;
		return true;
	}

	/** May something else brighten the picture now? Not till this has rested; but with it, for the same blow, it's one flash. */
	get free(): boolean {
		return this.rest <= 0 || this.fresh;
	}

	/** Something else has brightened it (the lens's jolt: see shake.ts): this waits as if it had flared itself. */
	flashed(): void {
		this.rest = Math.max(this.rest, BLOW_LIGHT.rest);
	}

	/** The picture's turned to its negative for a blow (see impact.ts): that's a flash too. */
	darkened(): void {
		this.rest = Math.max(this.rest, BLOW_LIGHT.afterDark);
	}

	update(dt: number): void {
		this.fresh = false;
		this.rest = Math.max(0, this.rest - dt);
		this.keep = Math.max(0, this.keep - dt);
		const k = Math.exp(-BLOW_LIGHT.fade * dt);
		// (The glow it dies down to goes out too, once the blows stop.)
		if (this.keep <= 0) this.glow *= k;
		const floor = Math.min(this.level, this.glow);
		this.level = floor + (this.level - floor) * k;
		if (this.level < 1e-3) this.level = 0;
	}

	reset(): void {
		this.level = 0;
		this.count = 0;
		this.glow = 0;
		this.keep = 0;
		this.rest = 0;
		this.fresh = false;
	}
}

/**
 * A light with no shine to it: it brightens what it falls on, but never
 * shows as a lamp would in wet ground, glass or paint (a point light there
 * is a white dot in every puddle).
 */
class SoftLight extends THREE.PointLight {}

/** How it falls on a material: what reaches it, evenly scattered, and wrapped a little round from the side it's on. */
class SoftLightNode extends THREE.AnalyticLightNode<SoftLight> {
	static get type(): string {
		return "SoftLightNode";
	}

	override setup(builder: THREE.NodeBuilder): undefined {
		const toLight = this.getLightVector(builder) as THREE.Node<"vec3">;
		const far = toLight.length();
		const facing = normalView
			.dot(toLight.div(far.max(0.05)))
			.mul(0.75)
			.add(0.25)
			.clamp();
		const window = far.div(BLOW_LIGHT.reach).pow(4).oneMinus().clamp();
		const falls = far.max(0.4).pow(BLOW_LIGHT.decay).reciprocal().mul(window.mul(window));
		const { colorNode } = this as unknown as { colorNode: THREE.Node<"vec3"> };
		const { irradiance } = builder.context as { irradiance: THREE.Node<"vec3"> & { addAssign(n: THREE.Node): void } };
		irradiance.addAssign(colorNode.mul(falls).mul(facing));
		return undefined;
	}
}
SoftLight.registerNode(SoftLightNode);

/**
 * The light blows throw on the ground and on the two of them, late in a
 * fight. One light, there from the start and dark until it's wanted: a light
 * added (or hidden) mid-fight would have every material's shader built again.
 */
export class BlowLight {
	readonly light = new SoftLight(0xffffff, 0, BLOW_LIGHT.reach, BLOW_LIGHT.decay);
	readonly flare = new Flare();
	private readonly to = new THREE.Color();
	private readonly lit = new THREE.Color();

	constructor() {
		this.light.name = "blow light";
	}

	/**
	 * A blow landed over (x, z), the ground there at `ground`, thrown by someone of this colour, seen by the
	 * camera at `eye`. True if it flares up.
	 */
	strike(x: number, ground: number, z: number, eye: Readonly<THREE.Vector3>, color: number, strength: number): boolean {
		// (A colour of its own, but with the white heat of it in the middle.)
		this.to.setHex(color).lerp(WHITE, 0.25);
		const flared = this.flare.strike(strength);
		if (flared) this.light.color.copy(this.to);
		else this.light.color.lerp(this.to, 0.5);
		const far = Math.hypot(eye.x - x, eye.z - z) || 1;
		const out = BLOW_LIGHT.out / far;
		this.light.position.set(x + (eye.x - x) * out, ground + BLOW_LIGHT.high, z + (eye.z - z) * out);
		return flared;
	}

	update(realDt: number): void {
		this.flare.update(realDt);
		this.light.intensity = BLOW_LIGHT.bright * this.flare.level;
	}

	/** What it lays on the air at a point, added to `out` (as `SoftLightNode` has it: for dust, see `StreetLamps.near`). */
	near(x: number, y: number, z: number, out: THREE.Color): void {
		const { position: p, color, intensity } = this.light;
		if (intensity <= 0) return;
		const far = Math.hypot(p.x - x, p.y - y, p.z - z);
		const window = Math.max(0, 1 - (far / BLOW_LIGHT.reach) ** 4);
		// (No nearer than a pace: dust about the light itself isn't to be a lamp in the middle of the fight.)
		const falls = (intensity * window * window * AROUND) / (Math.PI * Math.max(far, 1) ** BLOW_LIGHT.decay);
		if (falls > 0) out.add(this.lit.copy(color).multiplyScalar(falls));
	}

	reset(): void {
		this.flare.reset();
		this.light.intensity = 0;
	}
}

const WHITE = new THREE.Color(0xffffff);
