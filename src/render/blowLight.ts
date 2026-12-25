import { normalView, renderGroup, uniform } from "three/tsl";
import * as THREE from "three/webgpu";
import { BLAST_LOOK } from "../content/blast";
import { BLOW_LIGHT } from "../content/heat";
import type { Vec3 } from "../sim/vec";
import { AROUND } from "./weather";

/** How what flares up dies down: how fast (1/s), to what share of itself, and for how long it's kept at that. */
type Flaring = Readonly<{ fade: number; embers: number; keeps: number }>;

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
	private how: Flaring = BLOW_LIGHT;
	/** Coming up slowly to this (see `swell`), so fast. */
	private to = 0;
	private by = 0;

	/** A blow, this strong (0..1), or something else that flares up as `how`. True if it does (otherwise it only keeps the ground lit). */
	strike(strength: number, how: Flaring = BLOW_LIGHT): boolean {
		const s = Math.min(1, Math.max(0, strength));
		if (s <= 0) return false;
		this.how = how;
		this.keep = how.keeps;
		this.glow = Math.max(this.glow, s * how.embers);
		if (this.rest > 0 || s <= this.level) return false;
		this.level = s;
		this.to = 0;
		this.rest = BLOW_LIGHT.rest;
		this.fresh = true;
		this.count++;
		return true;
	}

	/**
	 * Something else to be lit, too soon after a flare for one of its own: it comes up from dark to `to`, no faster than
	 * `by` (1/s), which is no flash. And the next flare waits till it has, and rested.
	 */
	swell(to: number, by: number, how: Flaring): void {
		this.how = how;
		this.keep = how.keeps;
		this.level = 0;
		this.glow = to * how.embers;
		this.to = to;
		this.by = by;
		this.rest = Math.max(this.rest, to / by + BLOW_LIGHT.rest);
	}

	/** On its way up, slowly (see `swell`). */
	get coming(): boolean {
		return this.to > 0;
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
		if (this.to > 0) {
			this.level = Math.min(this.to, this.level + this.by * dt);
			if (this.level >= this.to) this.to = 0;
			return;
		}
		this.keep = Math.max(0, this.keep - dt);
		const k = Math.exp(-this.how.fade * dt);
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
		this.to = 0;
	}
}

/** How far it reaches, and how near it's at its brightest (metres): a blow's, or a blast's. */
const REACH = uniform(BLOW_LIGHT.reach as number).setGroup(renderGroup);
const CORE = uniform(BLOW_LIGHT.core as number).setGroup(renderGroup);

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
		const window = far.div(REACH).pow(4).oneMinus().clamp();
		const falls = far.max(CORE).pow(BLOW_LIGHT.decay).reciprocal().mul(window.mul(window));
		const { colorNode } = this as unknown as { colorNode: THREE.Node<"vec3"> };
		const { irradiance } = builder.context as { irradiance: THREE.Node<"vec3"> & { addAssign(n: THREE.Node): void } };
		irradiance.addAssign(colorNode.mul(falls).mul(facing));
		return undefined;
	}
}
SoftLight.registerNode(SoftLightNode);

/**
 * The light blows throw on the ground and on the two of them, late in a
 * fight, and the one something blowing up throws on the street (see BLAST_LOOK).
 * One light, there from the start and dark until it's wanted: a light added
 * (or hidden) mid-fight would have every material's shader built again, and
 * two would be able to flicker by turns.
 */
export class BlowLight {
	readonly light = new SoftLight(0xffffff, 0, BLOW_LIGHT.reach, BLOW_LIGHT.decay);
	readonly flare = new Flare();
	private readonly to = new THREE.Color();
	private readonly lit = new THREE.Color();
	/** It's on something that has blown up, not on a blow; and how bright it is at its height. */
	private blasting = false;
	private bright: number = BLOW_LIGHT.bright;

	constructor() {
		this.light.name = "blow light";
	}

	/**
	 * A blow landed over (x, z), the ground there at `ground`, thrown by someone of this colour, seen by the
	 * camera at `eye`. True if it flares up.
	 */
	strike(x: number, ground: number, z: number, eye: Readonly<THREE.Vector3>, color: number, strength: number): boolean {
		if (strength <= 0) return false;
		if (this.blasting) {
			// (The bigger thing has it, till it's all but out.)
			if (this.flare.coming || this.flare.level > BLAST_LOOK.light.held) return false;
			this.blasting = false;
			this.reaches(BLOW_LIGHT.bright, BLOW_LIGHT.reach, BLOW_LIGHT.core);
			this.light.color.setHex(color);
		}
		// (A colour of its own, but with the white heat of it in the middle.)
		this.to.setHex(color).lerp(WHITE, 0.25);
		const flared = this.flare.strike(strength);
		if (flared) this.light.color.copy(this.to);
		else this.light.color.lerp(this.to, 0.5);
		this.stand(x, ground + BLOW_LIGHT.high, z, eye, BLOW_LIGHT.out);
		return flared;
	}

	/**
	 * Something has blown up at `at`, hurting as far out as `radius`: it lights all there is about it, `much` (0..1) of
	 * how brightly it can. True if it flares up. Too soon after another flare it comes up more slowly instead (it must
	 * never strobe), and one going up beside another that's still alight only keeps it so.
	 */
	blast(at: Readonly<Vec3>, radius: number, eye: Readonly<THREE.Vector3>, much: number): boolean {
		const l = BLAST_LOOK.light;
		const alight = this.blasting && (this.flare.coming || this.flare.level > l.held);
		const flared = this.flare.strike(1, l);
		if (!flared && alight) return false;
		this.blasting = true;
		this.light.color.setHex(l.color);
		this.reaches(l.bright * much, l.reach * radius, l.core * radius);
		this.stand(at.x, at.y + l.up, at.z, eye, l.out);
		if (!flared) this.flare.swell(l.swells.to, l.swells.by, l);
		return flared;
	}

	private reaches(bright: number, reach: number, core: number): void {
		this.bright = bright;
		REACH.value = reach;
		CORE.value = core;
	}

	/** Here, but so far out toward the camera: on the side of things that's seen. */
	private stand(x: number, y: number, z: number, eye: Readonly<THREE.Vector3>, out: number): void {
		const far = Math.hypot(eye.x - x, eye.z - z) || 1;
		const share = Math.min(out / far, 0.5);
		this.light.position.set(x + (eye.x - x) * share, y, z + (eye.z - z) * share);
	}

	update(realDt: number): void {
		this.flare.update(realDt);
		this.light.intensity = this.bright * this.flare.level;
	}

	/** What it lays on the air at a point, added to `out` (as `SoftLightNode` has it: for dust, see `StreetLamps.near`). */
	near(x: number, y: number, z: number, out: THREE.Color): void {
		const { position: p, color, intensity } = this.light;
		if (intensity <= 0) return;
		const far = Math.hypot(p.x - x, p.y - y, p.z - z);
		const window = Math.max(0, 1 - (far / REACH.value) ** 4);
		// (No nearer than a pace: dust about the light itself isn't to be a lamp in the middle of the fight.)
		const falls = (intensity * window * window * AROUND) / (Math.PI * Math.max(far, 1, CORE.value) ** BLOW_LIGHT.decay);
		if (falls > 0) out.add(this.lit.copy(color).multiplyScalar(falls));
	}

	reset(): void {
		this.flare.reset();
		this.light.intensity = 0;
		this.blasting = false;
		this.reaches(BLOW_LIGHT.bright, BLOW_LIGHT.reach, BLOW_LIGHT.core);
	}
}

const WHITE = new THREE.Color(0xffffff);
