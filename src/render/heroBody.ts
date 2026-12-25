import * as THREE from "three/webgpu";
import { type Bind, BONES, BodyBones, SPARE_BONES } from "../anim/bones";
import type { CapePlace } from "../anim/cape";
import type { Clearance } from "../anim/clearance";
import { Gives } from "../anim/gives";
import { add, dot, type Frame, mul, type P, sub } from "../anim/points";
import type { Joints } from "../anim/skeleton";
import { deeper, type Mark } from "../anim/wounds";
import type { Emblem, HeroLook } from "../content/fighters";
import { type Gear, gearPainting } from "../content/gear";
import { paintBody, paintGear } from "../paint/body/make";
import { type BodySkin, type Hung, less, type Stuff, shares, together, unpacked } from "../paint/body/pack";
import { painted } from "../paint/easel";
import { blend, cutOf, drawnOn, layer, plainSpec, type SuitSpec, shade, type Worn } from "./heroSuit";
import { muted } from "./look";
import { BODY_LINE, inflated } from "./outline";
import { onlyShadow, UNSEEN } from "./shadows";
import { changed } from "./uploads";

/**
 * A hero's body in the gritty look: one skin over the joints the game's skeleton solves, sculpted and dressed in code (see
 * src/paint/body, which the painters do ahead). It's one mesh, drawn once for each stuff it's made of; its bones are worked
 * out from the joints (`BodyBones`), and nothing of it is a part by itself that could come away from the next.
 */

/** What each stuff is made of, for one hero: their own colours, and how their suit is cut. (All but the eyes' lenses.) */
export function stuffsOf(hero: HeroLook): Record<Exclude<Stuff, "lens">, { spec: SuitSpec } & Worn> {
	const g = hero.gritty;
	const tone = g ?? hero;
	// (Colours authored for the comic look are muted for this one; the gritty look's own are used as they are.)
	const own = (c: number, mute = 1) => (g !== undefined ? c : muted(c, mute));
	const cut = cutOf(hero);
	const pattern = drawnOn(hero, "body");
	const metalness = cut.metal;
	const primary = own(tone.primary);
	const second = own(tone.secondary);
	const trim = own(tone.accent, 0.6);
	const flesh = own(tone.skin, 0.25);
	const thread = cut.topstitch ? blend(trim, primary, 0.25) : blend(primary, 0xd8d4c8, 0.22);
	const sewn = { color: thread, strength: cut.topstitch ? 0.9 : 0.6 };
	const leatherLayer = layer("leather", 4, [0.36, 0.6], 0.12, 0.13, 0.12);
	const iron = hero.gear?.plates ?? hero.suit?.iron;
	const scarf = own((g ? g.cape?.color : hero.cape?.color) ?? tone.secondary, 1.1);
	const lined = own((g ? g.cape?.lining : hero.cape?.lining) ?? tone.secondary, 1.1);
	const cloth = { ...cut.cape, tile: cut.cape.tile * 2 };
	return {
		// The suit: its cloth, and panels down the sides.
		body: {
			under: flesh,
			spec: {
				...plainSpec(primary, cut.cloth),
				metalness,
				pattern,
				sheen: cut.sheen,
				panel: { width: cut.panel, color: blend(second, primary, 0.18), layer: cut.panelLayer },
				pipe: { width: cut.pipe, color: trim },
				stitch: sewn,
				worn: { roughness: 0.95, metalness: 0, amount: 1 },
				rips: 1,
				sweat: 1,
			},
		},
		trunks: {
			under: shade(primary, 0.5),
			spec: {
				...plainSpec(second, cut.cloth),
				metalness,
				pattern,
				sheen: cut.sheen,
				stitch: sewn,
				worn: { roughness: 0.95, metalness: 0, amount: 1 },
				dirt: 1.1,
				rips: 0.8,
				sweat: 0.6,
			},
		},
		// Gauntlets, boots and belts: leather, with rubber grips.
		leather: {
			under: shade(second, 0.35),
			spec: {
				...plainSpec(second, leatherLayer),
				metalness: 0.02,
				pattern,
				sheen: 0.06,
				alt: {
					on: true,
					color: shade(blend(second, 0x141414, 0.6), 0.9),
					layer: layer("grip", 9, [0.75, 0.95], 0.7, 0.12, 0.45),
					metalness: 0,
					raised: 0.0012,
				},
				stitch: { color: blend(second, 0xbdb6a6, 0.3), strength: 0.7 },
				worn: { roughness: 0.25, metalness: 0.02, amount: 1 },
				dirt: 1.15,
				rips: 0.3,
			},
		},
		cowl: {
			under: flesh,
			spec: {
				...plainSpec(second, layer("leather", 6, [0.34, 0.58], 0.1, 0.12, 0.12)),
				metalness: 0.02,
				sheen: 0.06,
				stitch: { color: blend(second, 0xbdb6a6, 0.25), strength: 0.6 },
				worn: { roughness: 0.25, metalness: 0.02, amount: 1 },
				dirt: 1.1,
			},
		},
		// (What's in a hood's shade: hardly any light round its edges.)
		veil: {
			under: null,
			spec: {
				...plainSpec(blend(second, primary, 0.25), layer("leather", 7, [0.4, 0.62], 0.1, 0.12, 0.12)),
				metalness: 0.02,
				rim: 0.12,
				worn: { roughness: 0.25, metalness: 0.02, amount: 0.5 },
				dirt: 0.8,
			},
		},
		// A hard shell, painted, worn through to the metal along its edges.
		iron: {
			under: null,
			spec: {
				...plainSpec(
					iron?.color ?? blend(second, 0x3c4046, 0.35),
					layer("paint", 5.5, [...(iron?.rough ?? ([0.3, 0.52] as const))], 0.25, 0.14, 0.18),
				),
				metalness: iron?.metal ?? 0.55,
				sheen: 0.05,
				worn: { roughness: 0.3, metalness: 0.8, amount: 1 },
				dirt: 0.9,
			},
		},
		// Belt, buckle, badge and trims: a dull metal in the accent, scratched bright.
		accent: {
			under: null,
			spec: {
				...plainSpec(trim, layer("paint", 4, [0.28, 0.5], 0.4, 0.2, 0.3)),
				metalness: 0.55,
				worn: { roughness: 0.22, metalness: 0.95, amount: 0.8 },
				dirt: 0.8,
			},
		},
		skin: {
			under: null,
			scuffed: blend(flesh, 0x5c1f2a, 0.7),
			spec: {
				...plainSpec(flesh, layer("rubber", 9, [0.45, 0.62], 0.25, 0.12, 0.1)),
				metalness: 0,
				dirt: 0.7,
				sweat: 1,
			},
		},
		sole: {
			under: null,
			spec: { ...plainSpec(0x1c1c1b, layer("rubber", 6, [0.7, 0.95], 0.6, 0.2, 0.4)), rim: 0, dirt: 1.2 },
		},
		// The cape's own cloth: a yoke over the shoulders, a hood.
		cloak: {
			under: shade(scarf, 0.4),
			spec: {
				...plainSpec(scarf, cloth),
				sheen: 0.2,
				alt: { on: true, color: shade(scarf, 0.82), layer: cloth, metalness: 0, raised: 0.0015 },
				stitch: { color: shade(scarf, 0.7), strength: 0.7 },
				worn: { roughness: 0.95, metalness: 0, amount: 0.6 },
				rips: 0.6,
			},
		},
		// And what that's lined with, where it's turned out (a collar's inside).
		lining: {
			under: shade(lined, 0.4),
			spec: {
				...plainSpec(lined, cloth),
				sheen: 0.2,
				alt: { on: true, color: shade(lined, 0.82), layer: cloth, metalness: 0, raised: 0.0015 },
				worn: { roughness: 0.95, metalness: 0, amount: 0.6 },
			},
		},
	};
}

/** A skin as it's drawn: its shapes are shared by everybody who has that body (and wears that over it). */
interface Made {
	skin: BodySkin;
	geometry: THREE.BufferGeometry;
	shadow: THREE.BufferGeometry;
}
const bodies = new Map<string, Made>();
const skins = new Map<string, BodySkin>();

/** A body's own skin, and what's worn over one (once each: painted ahead, or else here and now). */
function skinOf(name: string, paint: () => ReturnType<typeof paintBody>): BodySkin {
	const skin = skins.get(name) ?? unpacked(painted(name, paint));
	skins.set(name, skin);
	return skin;
}
/** What an opponent wears over the body they have, by itself. */
export const gearOf = ({ name }: Readonly<Gear>): BodySkin => skinOf(gearPainting(name), () => paintGear(name));

function hung(h: Hung): THREE.BufferGeometry {
	const geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.BufferAttribute(h.position, 3));
	geo.setAttribute("skinIndex", new THREE.BufferAttribute(h.bone, 4));
	geo.setAttribute("skinWeight", new THREE.BufferAttribute(h.weight, 4, true));
	geo.setIndex(new THREE.BufferAttribute(h.index, 1));
	return geo;
}

/** A body's skin, with what's worn over it if there's anything, made ready to draw. */
export function bodyOf(which: Emblem, gear?: Readonly<Gear>): Made {
	const name = gear?.name ?? which;
	const there = bodies.get(name);
	if (there) return there;
	const own = skinOf(`body ${which}`, () => paintBody(which));
	const made = ready(gear ? together(own, gearOf(gear), gear.without) : own);
	bodies.set(name, made);
	return made;
}

/** One triangle of no size, on the bones everybody has. */
const NOTHING: BodySkin = {
	position: new Float32Array(9),
	normal: new Float32Array(9),
	uv: new Float32Array(6),
	worn: new Int16Array(24),
	bone: new Uint16Array(12),
	weight: shares([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
	index: Uint16Array.of(0, 1, 2),
	runs: [{ stuff: "accent", start: 0, count: 3 }],
	parts: [],
	soft: [],
	shadow: {
		position: new Float32Array(9),
		bone: new Uint16Array(12),
		weight: new Uint16Array(12),
		index: new Uint16Array(3),
	},
	whole: true,
};

/**
 * What an opponent wears, by itself: the comic look has it over its simple shapes. (Not a head of its own: that's a simple
 * shape there, too.) Nobody else wears any, but theirs is a mesh like it with nothing to be seen in it (`NOTHING`): so its
 * shaders are there from the first fight.
 */
export function wornOf(gear?: Readonly<Gear>): Made {
	const name = `worn ${gear?.name ?? "nothing"}`;
	const there = bodies.get(name);
	if (there) return there;
	const made = ready(gear ? less(gearOf(gear), ["head"]) : NOTHING);
	bodies.set(name, made);
	return made;
}

/** A skin's numbers as something to draw. */
export function ready(skin: BodySkin): Made {
	const geometry = hung(skin);
	geometry.setAttribute("normal", new THREE.BufferAttribute(skin.normal, 3));
	geometry.setAttribute("uv", new THREE.BufferAttribute(skin.uv, 2));
	const worn = new THREE.InterleavedBuffer(skin.worn, 8);
	geometry.setAttribute("suit", new THREE.InterleavedBufferAttribute(worn, 4, 0, true));
	geometry.setAttribute("tint", new THREE.InterleavedBufferAttribute(worn, 4, 4, true));
	for (const [i, run] of skin.runs.entries()) geometry.addGroup(run.start, run.count, i);
	const shadow = hung(skin.shadow);
	// (Every material wants to know which way a point faces, if only to say it doesn't matter.)
	shadow.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(skin.shadow.position.length), 3));
	return { skin, geometry, shadow };
}

const PLAIN = new THREE.MeshBasicMaterial();

/** Where on a body a blow can leave a mark: which line down it is meant, from how far down it to how far (metres), and how far out the skin is. */
const SPOTS = {
	head: { from: 0.03, to: -0.075, out: 0.085 },
	chest: { from: 1.42, to: 1.18, out: 0.15 },
	abs: { from: 1.16, to: 1.02, out: 0.12 },
	arm: { from: 0.06, to: 0.22, out: 0.06 },
	thigh: { from: 0.1, to: 0.36, out: 0.09 },
	shin: { from: 0.07, to: 0.3, out: 0.06 },
} as const;
export type Spot = keyof typeof SPOTS;

export class HeroBody {
	readonly mesh: THREE.SkinnedMesh;
	/** What throws its shadow, on every setting: the sun sees that, and the picture doesn't. (With ink round it, it's `mesh` that does.) */
	readonly shadow: THREE.SkinnedMesh | null;
	readonly bones: BodyBones;
	private readonly skin: BodySkin;
	/** What's worn over it gives way to things. */
	private readonly gives: Gives | null;
	/** What the fight has left on each point of it: this body's own, where the rest of its skin is shared. */
	private readonly hurt: THREE.BufferAttribute;

	constructor(
		{ skin, geometry, shadow }: Readonly<Made>,
		bulk: number,
		materials: Readonly<Partial<Record<Stuff, THREE.Material>>>,
		ink: THREE.Material | null = null,
	) {
		this.skin = skin;
		this.bones = new BodyBones(bulk);
		this.gives = skin.soft.length > 0 ? new Gives(skin, skin.soft) : null;
		const own = new THREE.BufferGeometry();
		for (const [name, a] of Object.entries(geometry.attributes)) own.setAttribute(name, a);
		own.setIndex(geometry.index);
		for (const g of geometry.groups) own.addGroup(g.start, g.count, g.materialIndex);
		this.hurt = new THREE.BufferAttribute(new Uint8Array((skin.position.length / 3) * 4), 4, true);
		own.setAttribute("hurt", this.hurt);
		const bones = Array.from({ length: BONES.length + SPARE_BONES }, (_, i) => {
			const b = new THREE.Bone();
			b.name = BONES[i] ?? "worn";
			return b;
		});
		const skeleton = new THREE.Skeleton(
			bones,
			bones.map(() => new THREE.Matrix4()),
		);
		// (The bones are worked out here, not from a tree of objects: three.js is only handed the matrices.)
		skeleton.update = () => {};
		(skeleton as unknown as { boneMatrices: Float32Array }).boneMatrices = this.bones.matrices;
		const hang = (geo: THREE.BufferGeometry, m: THREE.Material | THREE.Material[]) => {
			const mesh = new THREE.SkinnedMesh(geo, m);
			mesh.bindMode = THREE.DetachedBindMode;
			mesh.bind(skeleton, new THREE.Matrix4());
			mesh.frustumCulled = false;
			return mesh;
		};
		this.mesh = hang(
			own,
			skin.runs.map((r) => materials[r.stuff] as THREE.Material),
		);
		this.mesh.name = "body";
		if (ink) {
			const line = hang(inflated(own, BODY_LINE), ink);
			line.name = "outline";
			this.mesh.add(line);
			this.mesh.castShadow = true;
			this.shadow = null;
			return;
		}
		this.shadow = onlyShadow(hang(shadow, PLAIN));
		this.shadow.layers.enable(UNSEEN);
	}

	/** Is there anything to be seen of it? */
	get dressed(): boolean {
		return this.skin !== NOTHING;
	}

	/** Go where these joints are. */
	pose(j: Readonly<Joints>): void {
		this.bones.pose(j);
		this.gives?.hang(this.bones);
	}

	/** And then, with the body drawn at `at`, what it wears out of whatever's in its way. */
	keepOut(at: Readonly<CapePlace>, clearance: Clearance): void {
		this.gives?.keepOut(this.bones, at, clearance);
	}

	/**
	 * A blow has landed: it leaves its mark on this part of them (`left`: of their left side), `down` that far down it (0 to
	 * 1), on the side facing `x`, `z` (as they stand: x to their left, z ahead).
	 */
	mark(spot: Spot, left: boolean, down: number, x: number, z: number, m: Readonly<Mark>): void {
		const s = SPOTS[spot];
		const { bind } = this.bones;
		const along = s.from + (s.to - s.from) * down;
		const side = left ? 1 : -1;
		let at: P;
		let way: P;
		if (spot === "head" || spot === "chest" || spot === "abs") {
			way = [x, 0, z];
			at = [x * s.out, spot === "head" ? HEAD_AT(bind) + along : along, z * s.out];
		} else {
			// (Down a limb, in the frame of its own: made on the left, and the right is its mirror.)
			const [f, o]: [Frame, P] =
				spot === "arm" ? [bind.arm, bind.shoulder] : spot === "thigh" ? [bind.thigh, bind.hip] : [bind.shin, bind.knee];
			way = add(mul(f.x, x * side), mul(f.z, z));
			at = add(add(o, mul(f.y, along)), mul(way, s.out));
			if (!left) {
				at = [-at[0], at[1], at[2]];
				way = [-way[0], way[1], way[2]];
			}
		}
		this.stain(this.nearest(at, way), m);
	}

	/** The point of the skin nearest to a place, of those that face about that way. */
	private nearest(at: P, way: P): number {
		const { position: p, normal: n } = this.skin;
		let best = Number.POSITIVE_INFINITY;
		let which = 0;
		for (let i = 0; i < p.length; i += 3) {
			const d =
				((p[i] as number) - at[0]) ** 2 + ((p[i + 1] as number) - at[1]) ** 2 + ((p[i + 2] as number) - at[2]) ** 2;
			if (d >= best) continue;
			if ((n[i] as number) * way[0] + (n[i + 1] as number) * way[1] + (n[i + 2] as number) * way[2] < 0.4) continue;
			best = d;
			which = i / 3;
		}
		return which;
	}

	/** The skin round one of its points marked, less the further from it, on top of whatever's there. */
	private stain(from: number, m: Readonly<Mark>): void {
		const { position: p, normal: n } = this.skin;
		const at = (a: Float32Array, i: number): P => [a[i * 3] as number, a[i * 3 + 1] as number, a[i * 3 + 2] as number];
		const o = at(p, from);
		const up = at(n, from);
		const blots = [m.blood, m.torn, m.scuffed];
		const reach = 2 * Math.max(...blots.map((b) => b?.r ?? 0));
		const all = this.hurt.array as Uint8Array;
		let first = -1;
		let last = -1;
		for (let i = 0; i < p.length / 3; i++) {
			const d = sub(at(p, i), o);
			const far = Math.sqrt(dot(d, d));
			// (Not through to the other side of an arm.)
			if (far >= reach || dot(at(n, i), up) < -0.2) continue;
			for (const [k, b] of blots.entries()) {
				if (!b || far >= 2 * b.r) continue;
				const was = (all[i * 4 + k] as number) / 255;
				all[i * 4 + k] = Math.round(deeper(was, b.much * (1 - far / (2 * b.r))) * 255);
			}
			if (first < 0) first = i;
			last = i;
		}
		if (first >= 0) changed(this.hurt, first, last - first + 1);
	}

	/** Whole again. */
	heal(): void {
		(this.hurt.array as Uint8Array).fill(0);
		this.hurt.needsUpdate = true;
	}
}

const HEAD_AT = (b: Bind) => b.head[1];
