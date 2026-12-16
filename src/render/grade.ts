import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { vignette } from "three/addons/tsl/display/CRT.js";
import {
	cdl,
	float,
	fract,
	luminance,
	max,
	mix,
	pass,
	rand,
	renderOutput,
	smoothstep,
	time,
	uniform,
	uv,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { type Look, look } from "./look";

type GradeSettings = NonNullable<Look["grade"]>;

/** How bright a body is lit for an impact frame (linear): well past the brightest thing in a fight, sparks and fire too. */
export const LIT = 60;
/** And what's left of everything else (a tint, as it's seen on the screen). */
const EMBER = vec3(0.42, 0.15, 0.09);

/**
 * What happens to the picture after the scene is drawn, in a look that
 * grades it: the scene into a target of its own (anti-aliased as before),
 * bloom off what's brightest, then tone mapping, then the grade (lift,
 * gain and gamma, saturation, a tint in the shadows), a vignette and a
 * little film grain, to the screen.
 *
 * A heavy blow jolts the picture for a moment, as it would a camera held
 * close to it: the colours part at the edges of the frame (the lens), the
 * exposure kicks up, and the frame closes in (see `blowLanded`).
 *
 * Two pipelines are built, with bloom and without (for the lowest graphics
 * setting): switching between them builds nothing, as both are drawn in
 * the warm-up. Everything else that differs is a uniform.
 */
export class Grade {
	private readonly full: THREE.RenderPipeline;
	private readonly lean: THREE.RenderPipeline;
	/** Bloom on (the higher graphics settings) or off. */
	bloomOn = true;
	/** How strong the grain is (a uniform: the graphics setting can turn it down). */
	private readonly grain: { value: number };
	/** The edges' darkening after a heavy blow, 0..1: it dies away by itself (`step`). */
	private readonly blow: { value: number };
	/** The jolt of a heavy blow, 0..1: the colours parting and the exposure kick. Dies away quicker. */
	private readonly jolt: { value: number };
	/** An impact frame (see impact.ts), 0 or 1: the picture dark but for whoever is lit up (`LIT`). */
	private readonly eclipse: { value: number };

	constructor(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, g: GradeSettings) {
		const scenePass = pass(scene, camera);
		const color = scenePass.getTextureNode("output");
		const glow = bloom(color, g.bloom.strength, g.bloom.radius, g.bloom.threshold);
		const slope = uniform(new THREE.Vector3(...g.slope));
		const offset = uniform(new THREE.Vector3(...g.offset));
		const power = uniform(new THREE.Vector3(...g.power));
		const saturation = uniform(g.saturation);
		const tint = shadowTint(g.shadowTint);
		const tintAmount = uniform(g.shadowTintAmount);
		const edge = uniform(g.vignette);
		const blow = uniform(0);
		this.blow = blow;
		const jolt = uniform(0);
		this.jolt = jolt;
		const eclipse = uniform(0);
		this.eclipse = eclipse;
		const darken = uniform(look().overlays.hitDarken);
		const grain = uniform(g.grain);
		this.grain = grain;

		const finish = (linear: typeof color.rgb) => {
			// Tone mapped and into the screen's colour space first: the grade works on the picture as seen.
			const seen = renderOutput(vec4(linear, 1), renderer.toneMapping, THREE.SRGBColorSpace);
			// (A blow's jolt: a kick of exposure, gone in a moment.)
			const graded = cdl(seen, slope, offset, power, saturation).rgb.mul(jolt.mul(JOLT.exposure).add(1));
			// The shadows take on a little of the tint (the light parts keep their colour).
			const dark = float(1).sub(smoothstep(0.04, 0.42, luminance(graded)));
			const tinted = graded.mul(mix(vec3(1), tint, dark.mul(tintAmount)));
			// (A heavy blow closes the frame in for a moment.)
			const framed = vignette(tinted, edge.add(blow.mul(darken)).min(0.95), float(0.62));
			// Grain: even noise, a frame at a time, strongest in the mid-tones.
			const noise = rand(fract(uv().add(time.mul(0.731)))).sub(0.5);
			const mid = float(1).sub(luminance(framed).sub(0.5).abs().mul(1.6)).max(0.25);
			const shown = framed.add(noise.mul(grain).mul(mid));
			// An impact frame: what's lit past anything the scene has is white, and the rest sinks to a dull ember.
			// (From the scene as it was drawn, without the bloom: that would make one great white ball of them.)
			const lit = smoothstep(LIT * 0.3, LIT * 0.6, max(color.r, color.g, color.b));
			const bare = luminance(color.rgb);
			const ember = vec3(bare.div(bare.add(1))).mul(EMBER);
			return vec4(mix(shown, mix(ember, vec3(0.97, 0.94, 0.9), lit), eclipse), 1);
		};

		// The lens: red and blue drawn a little out of line with green, further out toward the edges of the
		// frame, by the jolt (none at rest: then all three come from the same place).
		const at = uv();
		const apart = at.sub(0.5).mul(jolt.mul(JOLT.fringe));
		const parted = vec3(color.sample(at.add(apart)).r, color.g, color.sample(at.sub(apart)).b);

		this.full = new THREE.RenderPipeline(renderer);
		this.full.outputColorTransform = false;
		this.full.outputNode = finish(parted.add(glow.rgb));
		this.lean = new THREE.RenderPipeline(renderer);
		this.lean.outputColorTransform = false;
		this.lean.outputNode = finish(parted);
	}

	/** Draw the frame. */
	render(): void {
		(this.bloomOn ? this.full : this.lean).render();
	}

	/** Draw a frame through both pipelines, so neither builds anything later (the warm-up). */
	warm(): void {
		this.full.render();
		this.lean.render();
	}

	/** A heavy blow landed (strength 0..1): the edges darken, and ease back over a fraction of a second. */
	blowLanded(strength: number): void {
		this.blow.value = Math.max(this.blow.value, Math.min(1, strength));
	}

	/** A blow jolts the picture (strength 0..1): the lens parts the colours and the exposure kicks, for a moment. */
	jolted(strength: number): void {
		this.jolt.value = Math.max(this.jolt.value, Math.min(1, strength));
	}

	/** An impact frame, or not (call each frame). */
	goDark(on: boolean): void {
		this.eclipse.value = on ? 1 : 0;
	}

	/** Ease the blow's darkening and jolt back (call each frame with the game's seconds). */
	step(dt: number): void {
		this.blow.value *= Math.exp(-6 * dt);
		this.jolt.value *= Math.exp(-JOLT.fade * dt);
	}

	/** Set from the graphics setting: bloom and full grain on the higher ones. */
	setQuality(high: boolean, grain: number): void {
		this.bloomOn = high;
		this.grain.value = high ? grain : grain * 0.5;
	}
}

/** How hard a blow jolts the picture, at its strongest. */
const JOLT = {
	/** How far the colours part at the very corners of the frame (a share of the picture's size from its middle). */
	fringe: 0.022,
	/** How much the exposure kicks up. */
	exposure: 0.16,
	/** How fast it dies away (1/s). */
	fade: 11,
};

/** The tint as a multiplier that keeps brightness: its brightest channel 1, the others below. */
function shadowTint(hex: number) {
	const c = new THREE.Vector3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
	const top = Math.max(c.x, c.y, c.z, 1e-3);
	return uniform(c.divideScalar(top));
}
