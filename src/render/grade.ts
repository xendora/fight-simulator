import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { vignette } from "three/addons/tsl/display/CRT.js";
import {
	cdl,
	exp,
	Fn,
	float,
	fract,
	If,
	luminance,
	mix,
	pass,
	rand,
	renderOutput,
	screenSize,
	smoothstep,
	time,
	uniform,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { BULLET_TIME } from "../content/bulletTime";
import type { Smear } from "../content/fighters";
import { OUTLINES } from "../content/outlines";
import { CONTACT, contactShade, Eye, lightLeft, seenPast } from "./contactShade";
import { FIGHTER } from "./fighterLight";
import type { HalfPass } from "./halfPass";
import { Haze } from "./haze";
import { type Light, type Look, look } from "./look";
import { givenBack, wetMirror } from "./wetMirror";

type GradeSettings = NonNullable<Look["grade"]>;

/** What a heavy blow does to the picture, as it is this frame (see impact.ts). */
export interface Struck {
	/** Where on the picture it landed: 0..1 from the top left. */
	x: number;
	y: number;
	/** How big things are there: how much of the picture's height a metre takes up. */
	metre: number;
	/** The way it went, across the picture and down it (a unit long), and how far what smears off it reaches (1: as usual). */
	wayX: number;
	wayY: number;
	reach: number;
	/** What colours smear off the two of them. */
	colours: Smear;
	/** How far the colour has gone (0: it's all there, 1: black and white). */
	drained: number;
	/** Gone out of the whole picture, or only round the blow. */
	whole: boolean;
	/** White and black, the other way round, as a negative is. */
	negative: boolean;
}

/** How the picture looks with the colour gone. */
const STRUCK = {
	/**
	 * One colour smears off the two of them the way the blow went, and another the way it came from, fading out over so
	 * far (metres, but never more than so much of the picture's height). It's all behind them: they're as sharp as ever.
	 */
	smear: 0.39,
	most: 0.055,
	/** How strong it is round a heavy blow, and when it's the whole picture. */
	tint: [0.8, 1] as const,
	/** The first fades into the third between here and here (how much of the smear is left there): near them it's all the first. */
	into: [0.22, 0.78] as const,
	/**
	 * And it's as strong as ever till there's no more than this left, so that what it fades into is seen for the colour
	 * it is: thin over a dark street, gold is brown.
	 */
	holds: 0.62,
	/** How many places along a smear are looked at. */
	steps: 8,
	/** What's as dark as this is black, and as light as this is white (as seen on the screen): the street, and the two of them. */
	street: [0.05, 0.66] as const,
	them: [0.02, 0.46] as const,
	/** How much of its light the street keeps, when it's the whole picture, near the blow and far from it (metres). */
	near: 0.66,
	far: 0.4,
	out: 5,
	/** How far round the blow the colour goes, when it isn't (metres). */
	round: 1.9,
};

/**
 * What happens to the picture after the scene is drawn, in a look that
 * grades it: the scene into a target of its own (anti-aliased as before),
 * bloom off what's brightest, then tone mapping, then the grade (lift,
 * gain and gamma, saturation, a tint in the shadows), a vignette and a
 * little film grain, to the screen.
 *
 * A heavy blow jolts the picture for a moment, as it would a camera held
 * close to it: the colours part at the edges of the frame (the lens) and the
 * exposure kicks up (`jolted`: when and how hard is `Jolt`'s, in shake.ts),
 * and the frame closes in (see `blowLanded`). The heaviest knock the colour
 * out of it (`struck`).
 *
 * Two pipelines are built, with bloom and without (for the lowest graphics
 * setting): switching between them builds nothing, as both are drawn in
 * the warm-up. Everything else that differs is a uniform.
 */
export class Grade {
	private readonly full: THREE.RenderPipeline;
	private readonly lean: THREE.RenderPipeline;
	/** The scene, drawn into a picture of its own for the rest of this to work on. */
	private readonly scenePass: ReturnType<typeof pass>;
	/** Bloom on (the higher graphics settings) or off. */
	bloomOn = true;
	/** The dark in the corners and under things (see contactShade.ts), and how much of it there is (0..1: a uniform). */
	private readonly shade: HalfPass;
	readonly shaded: { value: number };
	/** What a wet street gives back (see wetMirror.ts), and how much of it there is (0..1: a uniform). */
	private readonly mirror: HalfPass;
	readonly mirrored: { value: number };
	/** The sun and the lamps in the haze (see haze.ts), and how much of it there is (0..1: a uniform). */
	private readonly haze: Haze;
	readonly hazed: { value: number };
	/** 0 while that isn't worked out at all (`mirrorRests`). */
	private readonly mirroring: { value: number };
	/** How strong the grain is (a uniform: the graphics setting can turn it down). */
	private readonly grain: { value: number };
	/** The edges' darkening after a heavy blow, 0..1: it dies away by itself (`step`). */
	private readonly blow: { value: number };
	/** How much colour there is, and how dark the edges are; and both as they usually are. */
	private readonly saturation: { value: number };
	private readonly edge: { value: number };
	private readonly usual: Readonly<{ saturation: number; vignette: number }>;
	/** The lens's jolt (see shake.ts), 0..1 each: the colours parting, and the exposure's kick. */
	private readonly fringe: { value: number };
	private readonly lift: { value: number };
	/** What a heavy blow is doing to the picture (see `Struck`), `whole` and `negative` each 0 or 1. */
	private readonly blown: {
		from: { value: THREE.Vector2 };
		metre: { value: number };
		way: { value: THREE.Vector2 };
		reach: { value: number };
		on: { value: THREE.Vector3 };
		back: { value: THREE.Vector3 };
		into: { value: THREE.Vector3 };
		drained: { value: number };
		whole: { value: number };
		negative: { value: number };
	};
	/** A line round each of the two of them in their side's colour, if it's been asked for (see `OUTLINES`): 0 or 1. */
	private readonly lined: { value: number };

	constructor(
		private readonly renderer: THREE.WebGPURenderer,
		scene: THREE.Scene,
		camera: THREE.PerspectiveCamera,
		sun: THREE.DirectionalLight,
		g: GradeSettings,
	) {
		const scenePass = pass(scene, camera, { samples: SMOOTHED });
		this.scenePass = scenePass;
		const color = scenePass.getTextureNode("output");
		const glow = bloom(vec4(color.rgb.min(GLARE), 1), g.bloom.strength, g.bloom.radius, g.bloom.threshold);
		const slope = uniform(new THREE.Vector3(...g.slope));
		const offset = uniform(new THREE.Vector3(...g.offset));
		const power = uniform(new THREE.Vector3(...g.power));
		const saturation = uniform(g.saturation);
		const tint = shadowTint(g.shadowTint);
		const tintAmount = uniform(g.shadowTintAmount);
		const edge = uniform(g.vignette);
		const blow = uniform(0);
		this.saturation = saturation;
		this.edge = edge;
		this.usual = g;
		this.blow = blow;
		const fringe = uniform(0);
		const lift = uniform(0);
		this.fringe = fringe;
		this.lift = lift;
		const blown = {
			from: uniform(new THREE.Vector2(0.5, 0.5)),
			metre: uniform(0.2),
			way: uniform(new THREE.Vector2(1, 0)),
			reach: uniform(1),
			on: uniform(new THREE.Vector3()),
			back: uniform(new THREE.Vector3()),
			into: uniform(new THREE.Vector3()),
			drained: uniform(0),
			whole: uniform(0),
			negative: uniform(0),
		};
		this.blown = blown;
		const lined = uniform(0);
		this.lined = lined;
		const darken = uniform(look().overlays.hitDarken);
		const grain = uniform(g.grain);
		this.grain = grain;

		// How much of its light each place in the picture is left with, by what stands close to it.
		const depth = scenePass.getTextureNode("depth");
		const eye = new Eye(camera);
		this.shade = contactShade(depth, eye);
		this.mirror = wetMirror(color, this.shade, eye);
		const shaded = uniform(1);
		this.shaded = shaded;
		const left = Fn(() => {
			const here = color.sample(uv());
			const dark = lightLeft(this.shade, uv(), eye.away(depth.sample(uv()).r)).pow(CONTACT.power);
			const sun = smoothstep(CONTACT.bright[0], CONTACT.bright[1], luminance(here.rgb)).mul(CONTACT.held);
			const much = shaded
				.mul(float(1).sub(sun))
				.mul(mix(1, CONTACT.them, who(here.a)))
				.mul(seenPast(here.a));
			return mix(1, dark, much);
		})().toVar();
		// And what a wet street gives back there, in the place of so much of its own.
		const mirrored = uniform(1);
		this.mirrored = mirrored;
		const mirroring = uniform(1);
		this.mirroring = mirroring;
		const back = Fn(() =>
			givenBack(this.mirror, color.sample(uv()).a, uv(), eye.point(uv(), eye.away(depth.sample(uv()).r)), eye),
		)()
			.mul(mirrored.mul(mirroring))
			.toVar();
		type Lit = (own: THREE.Node<"vec3">) => THREE.Node<"vec3">;
		// And in front of all that, the light in the haze.
		this.haze = new Haze(depth, eye, sun, look());
		const hazed = uniform(1);
		this.hazed = hazed;
		const air = Fn(() => this.haze.before(color.sample(uv()).a))()
			.mul(hazed)
			.toVar();
		const inPlace: Lit = (own) => this.haze.through(own.mul(left).mul(float(1).sub(back.a)).add(back.rgb), air);

		/** `lit`: the scene's own light there, with what's laid over it. */
		const finish = (linear: THREE.Node<"vec3">, lit: Lit) => {
			// Tone mapped and into the screen's colour space first: the grade works on the picture as seen.
			const seen = renderOutput(vec4(linear, 1), renderer.toneMapping, THREE.SRGBColorSpace);
			// (A blow's jolt: a kick of exposure, gone in a moment.)
			const graded = cdl(seen, slope, offset, power, saturation).rgb.mul(lift.mul(JOLTED.exposure).add(1));
			// The shadows take on a little of the tint (the light parts keep their colour).
			const dark = float(1).sub(smoothstep(0.04, 0.42, luminance(graded)));
			const tinted = graded.mul(mix(vec3(1), tint, dark.mul(tintAmount)));
			// (A heavy blow closes the frame in for a moment.)
			const framed = vignette(tinted, edge.add(blow.mul(darken)).min(0.95), float(0.62));
			// Grain: even noise, a frame at a time, strongest in the mid-tones.
			const noise = rand(fract(uv().add(time.mul(0.731)))).sub(0.5);
			const mid = float(1).sub(luminance(framed).sub(0.5).abs().mul(1.6)).max(0.25);
			const shown = framed.add(noise.mul(grain).mul(mid));

			// (Each skipped altogether but for when it's wanted: the moment a heavy blow has; and the lines round them, for
			// whoever has those, over everything else.)
			return Fn(() => {
				const out = vec3(shown).toVar();
				If(blown.drained.greaterThan(0), () => {
					out.assign(struck(shown, noise.mul(grain), lit));
				});
				If(lined.greaterThan(0), () => {
					out.assign(outlined(out));
				});
				return vec4(out, 1);
			})();
		};

		/**
		 * A line round each of them, in their side's colour, with a dark edge outside it: on the street behind them, never
		 * on themselves. Where the two of them are in front of one another it's the first one's, over the second.
		 */
		const outlined = (shown: THREE.Node<"vec3">) => {
			// (Their alpha at so many places round this one, and the most of either of them there: all of a pixel, or it
			// isn't there. The blood that's flown off them is less than that.)
			// (In a small picture, the line's two of its pixels at the least: any less, and it's a row of dashes.)
			const px = vec2(screenSize.y.div(screenSize.x), 1).mul(
				float(2 / OUTLINES.line)
					.div(screenSize.y)
					.max(1 / 720),
			);
			const all = (a: THREE.Node<"float">) => smoothstep(0.87 * FIGHTER, 0.99 * FIGHTER, a);
			const round = (r: number, places: number, seen: (a: THREE.Node<"float">) => void) => {
				for (let i = 0; i < places; i++) {
					const turn = ((i + 0.5) / places) * Math.PI * 2;
					seen(color.sample(uv().add(px.mul(vec2(Math.cos(turn) * r, Math.sin(turn) * r)))).a as THREE.Node<"float">);
				}
			};
			let one: THREE.Node<"float"> = float(0);
			let two: THREE.Node<"float"> = float(0);
			let dark: THREE.Node<"float"> = float(0);
			round(OUTLINES.line, 8, (a) => {
				one = one.max(all(a));
				two = two.max(all(a.negate()));
			});
			round(OUTLINES.edge, 12, (a) => {
				dark = dark.max(all(a.abs()));
			});
			const here = color.sample(uv()).a;
			const street = float(1).sub(who(here));
			const notOne = float(1).sub(smoothstep(0.2 * FIGHTER, 0.8 * FIGHTER, here));
			const edged = mix(shown, vec3(0), dark.mul(street).mul(OUTLINES.dark));
			const inColour = (hex: number): THREE.Node<"vec3"> => {
				const v = new THREE.Vector3();
				asSeen(hex, v);
				return vec3(v.x, v.y, v.z);
			};
			const [mine, theirs] = OUTLINES.colours;
			return mix(mix(edged, inColour(theirs), two.mul(street)), inColour(mine), one.mul(notOne));
		};

		/** The picture with the colour knocked out of it: from the scene without its bloom, so that it's crisp. */
		const struck = (shown: THREE.Node<"vec3">, speck: THREE.Node<"float">, lit: Lit) => {
			const scene = color.sample(uv());
			const them = who(scene.a);
			const l = luminance(renderOutput(vec4(lit(scene.rgb), 1), renderer.toneMapping, THREE.SRGBColorSpace).rgb);
			const black = mix(STRUCK.street[0], STRUCK.them[0], them);
			const tone = smoothstep(black, mix(STRUCK.street[1], STRUCK.them[1], them), l);
			// The two of them as light as they are; the street, where it's the whole picture, falling away into the dark.
			const tall = vec2(screenSize.y.div(screenSize.x), 1);
			const metres = uv().sub(blown.from).div(tall).length().div(blown.metre);
			const street = mix(1, mix(STRUCK.far, STRUCK.near, exp(metres.div(STRUCK.out).pow(2).negate())), blown.whole);
			const grey = tone.mul(mix(street, 1, them));
			const plain = vec3(mix(grey, float(1).sub(grey), blown.negative));
			// The smears: how much of the way along one is a fighter, so less the further off them. (Looked at a little
			// out of step from one pixel to the next: grain, not bands.)
			const along = blown.way.mul(blown.metre.mul(STRUCK.smear).min(STRUCK.most)).mul(blown.reach).mul(tall);
			const jitter = rand(uv().mul(1.7));
			const smear = (way: 1 | -1) => {
				let sum: THREE.Node<"float"> = float(0);
				for (let i = 0; i < STRUCK.steps; i++) {
					const at = uv().add(along.mul(jitter.add(i).mul(way / STRUCK.steps)));
					sum = sum.add(who(color.sample(at).a));
				}
				return sum.div(STRUCK.steps).mul(float(1).sub(them));
			};
			const strength = mix(STRUCK.tint[0], STRUCK.tint[1], blown.whole);
			const ahead = smear(-1);
			const front = mix(blown.into, blown.on, smoothstep(STRUCK.into[0], STRUCK.into[1], ahead));
			const tinted = mix(
				mix(plain, blown.back, smear(1).mul(strength)),
				front,
				smoothstep(0, STRUCK.holds, ahead).mul(strength),
			);
			const round = smoothstep(STRUCK.round, STRUCK.round * 0.5, metres);
			return mix(shown, tinted.add(speck), blown.drained.mul(mix(round, 1, blown.whole)));
		};

		// The lens: red and blue drawn a little out of line with green, further out toward the edges of the
		// frame, by the jolt (none at rest: then all three come from the same place).
		const at = uv();
		const apart = at.sub(0.5).mul(fringe.mul(JOLTED.fringe));
		const parted = vec3(color.sample(at.add(apart)).r, color.g, color.sample(at.sub(apart)).b);

		this.full = new THREE.RenderPipeline(renderer);
		this.full.outputColorTransform = false;
		this.full.outputNode = finish(inPlace(parted).add(glow.rgb), inPlace);
		this.lean = new THREE.RenderPipeline(renderer);
		this.lean.outputColorTransform = false;
		this.lean.outputNode = finish(parted, (own) => own);
	}

	/** Draw the frame. */
	render(): void {
		(this.bloomOn ? this.full : this.lean).render();
	}

	/** Have every shader the scene needs built for the picture it's drawn into (the warm-up). */
	async compile(): Promise<void> {
		await this.scenePass.compileAsync(this.renderer);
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

	/** How far the lens is jolted this frame, 0..1 each: the colours parted, and the exposure up (see `Jolt`). */
	jolted(fringe: number, lift: number): void {
		this.fringe.value = fringe;
		this.lift.value = lift;
	}

	/** What a heavy blow is doing to the picture, or nothing (call each frame, with where it is on the picture now). */
	struck(s: Readonly<Struck> | null): void {
		const blown = this.blown;
		blown.drained.value = s?.drained ?? 0;
		if (!s) return;
		blown.from.value.set(s.x, s.y);
		blown.metre.value = s.metre;
		blown.way.value.set(s.wayX, s.wayY);
		blown.reach.value = s.reach;
		asSeen(s.colours.on, blown.on.value);
		asSeen(s.colours.back, blown.back.value);
		asSeen(s.colours.into, blown.into.value);
		blown.whole.value = s.whole ? 1 : 0;
		blown.negative.value = s.negative ? 1 : 0;
	}

	/** Draw a line round each of them in their side's colour, or don't (only a uniform). */
	outlined(on: boolean): void {
		this.lined.value = on ? 1 : 0;
	}

	/** Bullet time, as much as there is of it (0..1: see BULLET_TIME): some of the colour goes, and the edges close in. */
	slowed(much: number): void {
		this.saturation.value = this.usual.saturation * (1 - (1 - BULLET_TIME.colour) * much);
		this.edge.value = this.usual.vignette * (1 + (BULLET_TIME.edges - 1) * much);
	}

	/** Leave out what a wet street gives back, and all the work of it (only a uniform, and a pass that isn't drawn). */
	mirrorRests(rests: boolean): void {
		this.mirror.resting = rests;
		this.mirroring.value = rests ? 0 : 1;
	}

	/** Ease the blow's darkening back, by real seconds (slow motion doesn't draw it out); and the haze drifts on, by the game's. */
	step(realDt: number, dt: number): void {
		this.blow.value *= Math.exp(-6 * realDt);
		this.haze.step(dt);
	}

	/** See it in another light (only uniforms change). */
	relight(l: Light): void {
		this.haze.relight(l);
	}

	/** Set from the graphics setting: bloom and full grain on the higher ones. */
	setQuality(high: boolean, grain: number): void {
		this.bloomOn = high;
		this.grain.value = high ? grain : grain * 0.5;
	}
}

/** A colour (sRGB hex) as the grade has it, which works on the picture as it's seen. */
function asSeen(hex: number, out: THREE.Vector3): void {
	out.set((hex >> 16) & 255, (hex >> 8) & 255, hex & 255).divideScalar(255);
}

/** Is this one of the fighters, by the alpha they're drawn with (0..1: see `FIGHTER`)? */
function who(alpha: THREE.Node<"float">): THREE.Node<"float"> {
	return smoothstep(
		0.2,
		0.8,
		alpha
			.abs()
			.sub(1)
			.div(FIGHTER - 1),
	);
}

/** How many times over each pixel at an edge is looked at, to smooth it (four is what every graphics card has). */
const SMOOTHED = 4;

/**
 * The most that anything glows for (a lit lamp is about 6). The low sun in a puddle is a thousand times that, and the
 * glow off it stood over whoever was fighting in front of it.
 */
const GLARE = 8;

/** How hard the lens is jolted, at its strongest. */
const JOLTED = {
	/** How far the colours part at the very corners of the frame (a share of the picture's size from its middle). */
	fringe: 0.012,
	/** How much the exposure kicks up. */
	exposure: 0.12,
};

/** The tint as a multiplier that keeps brightness: its brightest channel 1, the others below. */
function shadowTint(hex: number) {
	const c = new THREE.Vector3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
	const top = Math.max(c.x, c.y, c.z, 1e-3);
	return uniform(c.divideScalar(top));
}
