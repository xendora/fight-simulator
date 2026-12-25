import { attribute, float, fract, mix, smoothstep, uniform, uv, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import type { Expression } from "../anim/face";
import { IN_FACE } from "../paint/body/face";

/**
 * What moves in a hero's face (gritty look): the lids over the lenses of their mask, and what's seen between their lips.
 * It's all one material, on the parts of their body's skin that are made for it (see `src/paint/body/heads.ts`): where a
 * point is in an eye, or in the mouth, goes with it, and how far the lids are down is a uniform. So there's no more to a face
 * than there was to a pair of lit lenses: one draw, and nothing to be built.
 */

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;

/** Light in the eyes: white, and how bright; and how much brighter a movie can have them. */
const EYE_WHITE = 0xeef3ff;
const EYES_LIT = 1.2;
const EYES = 7;

/** What's in a mouth: its dark, the tongue at the bottom of that, the teeth, and the line between shut lips. */
const INSIDE = 0x140606;
const TONGUE = 0x5a2320;
const TEETH = 0xd9d0bd;
/** How much of the teeth shows under the upper lip and over the lower, with the lips off them and not; how wide one is; how far it is to the corner of the mouth (metres). */
const SHOWS = { upper: [0.0022, 0.0066], lower: [0, 0.0044] } as const;
const TOOTH = 0.0077;
const TO_CORNER = 0.0255;

/** How much brighter than its share of a pixel a thin line of light is (1: no more than that). */
const THIN = 0.65;

const rgb = (hex: number): V3 => vec3(uniform(new THREE.Color(hex)) as unknown as V3);

export class HeroFace {
	readonly material: THREE.MeshStandardNodeMaterial;
	/** Each eye's lids: how far open, how far their inner ends are down, and how much of its light there is. */
	private readonly lids = [uniform(new THREE.Vector3(1, 0, 1)), uniform(new THREE.Vector3(1, 0, 1))] as const;
	/** How far apart the middles of the lips are (metres). */
	private readonly apart = uniform(0);
	/** And how far off the teeth they are. */
	private readonly teeth = uniform(0);
	private readonly light = uniform(new THREE.Color(EYE_WHITE).multiplyScalar(EYES_LIT));

	/**
	 * @param lid the colour of what comes down over an eye: the mask's
	 * @param lips the colour of the line between lips that are shut
	 */
	constructor(lid: number, lips: number) {
		const own = attribute("suit", "vec4");
		const inMouth = own.w.greaterThan(0);

		// The eye. Its lids meet along a line from the one corner to the other, which sags as they shut; the upper one's edge
		// and the lower one's stand off that by as much as they're open.
		const right = uv().x.lessThan(0);
		const how = right.select(this.lids[1], this.lids[0]) as unknown as V3;
		const [open, frown] = [how.x, how.y];
		const s = own.x.div(IN_FACE).add(1).mul(0.5).clamp() as F;
		const up = own.y.div(IN_FACE) as F;
		const ends = s.mul(s.oneMinus()) as F;
		const meet = s
			.mul(1.25)
			.sub(0.35)
			.sub(ends.mul(1.3).mul(open.oneMinus().max(0))) as F;
		const upper = meet.add(
			ends
				.mul(s.mul(-0.55).add(1.2))
				.mul(own.z.mul(-1.43).add(1).mul(2.9))
				.mul(open.mul(float(1).sub(frown.mul(0.75).mul(s.oneMinus())))),
		) as F;
		const lower = meet.sub(
			ends
				.mul(s.mul(5.4).add(1))
				.mul(1.47)
				.mul(open.mul(open.mul(-0.3).add(1.3).max(0.6))),
		) as F;
		// (By how much of a pixel is between the two: from where a fight's seen an eye is hardly two of them high, and a narrowed
		// one less than one. That it's still a line of light, thin as it is, is what tells it from one that's shut.)
		const px = up.fwidth().max(0.02) as F;
		const lit = upper
			.min(up.add(px.mul(0.5)))
			.sub(lower.max(up.sub(px.mul(0.5))))
			.div(px)
			.clamp()
			.pow(THIN) as F;
		// (Darker where a lid's edge stands off the lens.)
		const lids = rgb(lid).mul(
			smoothstep(0, 0.5, up.sub(upper).max(lower.sub(up)))
				.mul(0.55)
				.add(0.45),
		);

		// The mouth: from one lip to the other, the upper teeth, the dark, the tongue, the lower teeth. (Where it's shut, the
		// line between the lips.)
		const high = this.apart.mul(own.y) as F;
		const down = own.x.mul(high) as F;
		const over = own.x.oneMinus().mul(high) as F;
		const x = uv().x.abs() as F;
		const mm = down.fwidth().max(0.0002) as F;
		// (Drawn back off them, the lips show nearly all of them, and hanging open only the ends of the upper ones.)
		const row = (from: F, [least, most]: readonly [number, number], share: number) => {
			const shows = high.mul(share).min(mix(float(least), float(most), this.teeth));
			return smoothstep(mm.mul(0.5), mm.mul(-0.5), from.sub(shows)) as F;
		};
		const teeth = row(down, SHOWS.upper, 0.6).max(row(over, SHOWS.lower, 0.36)) as F;
		const between = smoothstep(0.42, 0.5, fract(x.div(TOOTH)).sub(0.5).abs()).mul(0.35);
		const round = x.div(TO_CORNER).pow(2).mul(0.6).oneMinus() as F;
		const inside = mix(
			mix(rgb(TONGUE), rgb(INSIDE), smoothstep(0.004, 0.011, over)),
			rgb(TEETH).mul(between.oneMinus()).mul(round),
			teeth,
		);
		const parted = smoothstep(0.0016, 0.0042, high);
		const mouth = mix(rgb(lips), inside, parted) as V3;

		const m = new THREE.MeshStandardNodeMaterial();
		m.colorNode = vec4(inMouth.select(mouth, mix(lids, rgb(EYE_WHITE), lit)) as unknown as V3, 1);
		m.roughnessNode = inMouth.select(
			mix(float(0.7), float(0.3), teeth),
			mix(float(0.6), float(0.2), lit),
		) as unknown as F;
		m.emissiveNode = vec3(this.light as unknown as V3).mul(inMouth.select(float(0), lit.mul(how.z)) as unknown as F);
		m.name = "lens";
		this.material = m;
	}

	/** Light in the eyes: how bright (0: as ever), and of what colour. */
	shine(level: number, hex: number): void {
		// (Lit white as ever; a movie lights them in a colour of its own, brighter.)
		(this.light.value as THREE.Color).setHex(level > 0 ? hex : EYE_WHITE).multiplyScalar(EYES_LIT + level * EYES);
	}

	/** Look like this, with the lips so far apart (metres). (Only uniforms change.) */
	wear(e: Readonly<Expression>, apart: number): void {
		for (const [i, l] of this.lids.entries()) l.value.set(e.eyes[i] as number, e.frown, e.light[i] as number);
		this.apart.value = apart;
		this.teeth.value = e.teeth;
	}
}
