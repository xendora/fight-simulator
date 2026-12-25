import { materialColor, materialEmissive, output, uniform, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import type { CapePlace } from "../anim/cape";
import type { Clearance } from "../anim/clearance";
import type { Expression } from "../anim/face";
import { FIST } from "../anim/hands";
import type { V } from "../anim/ik";
import type { Limb } from "../anim/moveAnims";
import type { Pose } from "../anim/pose";
import { BODY, type Joints, newJoints, type Q, solveSkeleton } from "../anim/skeleton";
import { markOf } from "../anim/wounds";
import type { Emblem, HeroLook } from "../content/fighters";
import type { Stuff } from "../paint/body/pack";
import type { SurfaceKind } from "../paint/surfaces";
import { FIGHTER, fighterLight } from "./fighterLight";
import { flatSuit, laidOn, toonRamp } from "./flatSuit";
import { bodyOf, HeroBody, type Spot, stuffsOf, wornOf } from "./heroBody";
import { HeroFace } from "./heroFace";
import { chestDrum, headShell } from "./heroShapes";
import { shade, suitMaterial, type Wearer, wearer } from "./heroSuit";
import { look, muted } from "./look";
import { BODY_LINE, INK, inked, outline } from "./outline";
import { plainShadow } from "./shadows";
import { surfaceNodes } from "./surfaces";

/** A material for a body (a hero's, a cape, the crowd's): toon-shaded or physically based, as the look has it. */
export type BodyMaterial = THREE.MeshToonMaterial | THREE.MeshToonNodeMaterial | THREE.MeshStandardNodeMaterial;

/** How a surface is laid on a body (gritty look): by the mesh's texture coordinates, which are in metres on a hero. */
export interface BodySurface {
	kind: SurfaceKind;
	/** Tiles per unit of texture coordinate (on a hero, per metre). */
	tile: number;
	roughness: [number, number];
	relief?: number;
	variation?: number;
	cavity?: number;
}

export interface BodyOptions {
	side?: THREE.Side;
	roughness?: number;
	metalness?: number;
	/** How much more (or less) than the look's own to mute the colour (gritty). */
	mute?: number;
	/** The colour is already the gritty look's own: use it as it is. */
	authored?: boolean;
	/** In the fighters' own light, too (gritty: see `fighterLight`). */
	rim?: boolean;
	surface?: BodySurface;
}

/**
 * A body's material in a colour authored for the comic look. In the gritty
 * look the colour is muted by `mute` times the look's own (less for
 * something that must stay distinct, more for something that should recede)
 * unless it is `authored` for it, and a surface (cloth, leather, plate) can
 * be laid on it. (A hero's suit is `suitMaterial`'s.)
 */
export function bodyMaterial(color: number, options: BodyOptions = {}): BodyMaterial {
	const side = options.side ?? THREE.FrontSide;
	if (look().shading === "toon") {
		return new THREE.MeshToonMaterial({ color, gradientMap: toonRamp(), side });
	}
	const m = new THREE.MeshStandardNodeMaterial({
		color: options.authored ? color : muted(color, options.mute ?? 1),
		roughness: options.roughness ?? 0.62,
		metalness: options.metalness ?? 0.05,
		side,
	});
	const lay = options.surface;
	if (lay) {
		const s = surfaceNodes(lay.kind, {
			mapping: "uv",
			tile: lay.tile,
			roughness: lay.roughness,
			relief: lay.relief,
			variation: lay.variation,
			cavity: lay.cavity,
		});
		m.colorNode = vec4(materialColor.rgb.mul(s.color), 1);
		m.roughnessNode = s.roughness;
		m.normalNode = s.normal;
	}
	if (options.rim && look().rim.strength > 0) {
		m.emissiveNode = materialEmissive.add(fighterLight(materialColor.rgb));
	}
	return m;
}

/** What's only theirs (blood in the air, a movie's blades) writes this much of it: one of them, but with no outline round it. */
const THEIRS = 0.85;

/**
 * Marks a material as a fighter's (gritty look), for the grade to tell the two of them from the street: in its alpha, so
 * it's never seen. `side` is whose it is (`HeroRig.side`); without it, it's only something of theirs.
 */
export function asFighter<M extends THREE.Material>(m: M, side?: THREE.Node<"float">): M {
	if (m instanceof THREE.MeshStandardNodeMaterial) m.outputNode = vec4(output.rgb, side ?? FIGHTER * THEIRS);
	return m;
}

/**
 * For anything see-through that can come between them and the camera (dust, smoke): it's laid over them as it
 * ordinarily would be, but leaves their alpha as good as it is: they're still there behind it. (How much of the place
 * it covers is added to it, 1 at the most, against their hundred. So over 1, which is what everything else has, it's how
 * much stands in front: no dark of a corner is laid on that, see `CONTACT`. And under 1 it's a wet street, which gives
 * back so much the less through smoke: see `MIRROR`.)
 */
export const OVER_FIGHTERS = {
	blending: THREE.CustomBlending,
	blendSrc: THREE.SrcAlphaFactor,
	blendDst: THREE.OneMinusSrcAlphaFactor,
	blendSrcAlpha: THREE.OneFactor,
	blendDstAlpha: THREE.OneFactor,
} as const;

/**
 * And for what's only light (the glow on a fist, a clap's wave): it's added to whatever's behind it and covers none of
 * it, so it leaves its alpha alone. (Added as three.js would, its whole card counted as something in front, and in a
 * puddle there was a dark square round every glowing fist, with nothing given back in it.)
 */
export const ONLY_LIGHT = {
	blending: THREE.CustomBlending,
	blendSrc: THREE.SrcAlphaFactor,
	blendDst: THREE.OneFactor,
	blendSrcAlpha: THREE.ZeroFactor,
	blendDstAlpha: THREE.OneFactor,
} as const;

/** The emblem's outline, as a canvas path on a square of `size` (drawn at 128). */
function emblemPath(g: CanvasRenderingContext2D, shape: Emblem, size = 128): void {
	const k = size / 128;
	const pts =
		shape === "chevron"
			? [
					[14, 30],
					[64, 66],
					[114, 30],
					[114, 64],
					[64, 104],
					[14, 64],
				]
			: shape === "star"
				? // The evening star: four points, the upright two the longer.
					[
						[64, 6],
						[76, 52],
						[112, 64],
						[76, 76],
						[64, 122],
						[52, 76],
						[16, 64],
						[52, 52],
					]
				: [
						[64, 10],
						[112, 64],
						[64, 118],
						[16, 64],
					];
	g.beginPath();
	for (const [i, [x, y]] of pts.entries()) {
		if (i === 0) g.moveTo((x as number) * k, (y as number) * k);
		else g.lineTo((x as number) * k, (y as number) * k);
	}
	g.closePath();
}

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** The chest emblem, drawn with canvas paths. */
function emblemTexture(shape: Emblem, color: number, edge: number): THREE.CanvasTexture {
	const size = 128;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	emblemPath(g, shape);
	g.fillStyle = hex(color);
	g.fill();
	g.lineWidth = 8;
	g.strokeStyle = hex(edge);
	g.stroke();
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

const OUT = new THREE.Vector3(0, 0, 1);

/** A wound spreads no wider than this (metres from its middle). */
const WOUND_MOST = 0.1;
/** Wounds a body can show at once (after that, the ones it has get bigger). */
const MAX_WOUNDS = 16;
/** How high a pelvis is, stood straight (metres). */
const PELVIS = 0.95;
/** The parts of a body with a shadow on Low: enough to make a whole one (see src/render/shadows.ts). */
const SHADOWED = /^(chest|abs|pelvis|head|upperArm|forearm|thigh|shin|foot)/;
/**
 * Where a wound can sit: the body part, how far its surface is from its
 * middle (sideways and front to back, as shares of the build's bulk where
 * the part widens with it), and how far up or down it a wound can be.
 */
const WOUND_PARTS: Record<string, { rx: number; rz: number; span: number; bulk: boolean }> = {
	head: { rx: BODY.headRadius, rz: BODY.headRadius, span: 0.07, bulk: false },
	chest: { rx: 0.18, rz: 0.125, span: 0.13, bulk: true },
	abs: { rx: 0.15, rz: 0.105, span: 0.07, bulk: true },
	upperArmL: { rx: 0.058, rz: 0.058, span: 0.09, bulk: true },
	upperArmR: { rx: 0.058, rz: 0.058, span: 0.09, bulk: true },
	thighL: { rx: 0.08, rz: 0.08, span: 0.13, bulk: true },
	thighR: { rx: 0.08, rz: 0.08, span: 0.13, bulk: true },
	shinL: { rx: 0.065, rz: 0.065, span: 0.11, bulk: true },
	shinR: { rx: 0.065, rz: 0.065, span: 0.11, bulk: true },
};
/** The materials a body is made of. */
interface Suit {
	primary: BodyMaterial;
	secondary: BodyMaterial;
	accent: BodyMaterial;
	skin: BodyMaterial;
}

/**
 * A hero's body. Each frame, apply() places the parts from a pose: torso by
 * angles, arms and legs by two-bone IK. In the comic look the parts are
 * simple shapes (an "action figure"); in the gritty look they are shaped
 * (`heroShapes.ts`) and made of cloth, leather and plate, wearing the
 * fight's grime.
 */
export class HeroRig {
	readonly root = new THREE.Group();
	readonly materials: BodyMaterial[] = [];
	private readonly parts: Record<string, THREE.Object3D> = {};
	/** The body itself, in the gritty look: the parts are only where its joints are. */
	private readonly body: HeroBody | null = null;
	/** What a named opponent wears over it, in the comic one. (In the gritty it's part of the body. Nobody else has any: see `wornOf`.) */
	private worn: HeroBody | null = null;

	/** Where the head is drawn, in the world (a movie's close-up looks it in the eye). */
	headAt(out: THREE.Vector3): THREE.Vector3 {
		const head = this.parts.head;
		return head ? head.getWorldPosition(out) : out;
	}

	/** The way the face looks, in the world. */
	gazeAt(out: THREE.Vector3): THREE.Vector3 {
		const head = this.parts.head;
		return out.set(0, 0, 1).applyQuaternion(head ? head.getWorldQuaternion(this.qWorld) : this.qWorld.identity());
	}

	/**
	 * Where something held in the right hand is held (world), and the way it
	 * points: along the forearm, leaning off it by `lean` (radians), up and
	 * ahead of them and a little out to the side: so with the arm up it stands
	 * out in front, not back through the head, and with the arm out it's raised.
	 */
	hold(at: THREE.Vector3, dir: THREE.Vector3, lean: number): void {
		const fist = this.part("fistR");
		fist.getWorldPosition(at);
		dir.set(0, 1, 0).applyQuaternion(fist.getWorldQuaternion(this.qWorld)).normalize();
		const off = this.chestForward(this.v).multiplyScalar(0.8);
		const out = this.w.set(-0.45, 0, 0).applyQuaternion(this.part("chest").getWorldQuaternion(this.qWorld));
		off.add(out).setY(off.y + 0.75);
		off.addScaledVector(dir, -off.dot(dir));
		if (off.lengthSq() < 1e-6) return;
		dir.multiplyScalar(Math.cos(lean)).addScaledVector(off.normalize(), Math.sin(lean)).normalize();
	}

	/** What moves in their face (gritty look): lids over the lenses, which a movie can light from behind, and the mouth. */
	private features: HeroFace | null = null;
	private expression: Readonly<Expression> | null = null;

	/** Light in the eyes: how bright (0: none), and of what colour. (Only uniforms change.) */
	light(level: number, hex: number): void {
		this.features?.shine(level, hex);
	}

	/** Look like this, from when they're next put where their joints are. */
	face(e: Readonly<Expression>): void {
		this.expression = e;
	}

	/**
	 * A line round them in a colour of their side's (`OUTLINES`; null for none): the grade's, told which of the two they
	 * are, or the ink of a look that has any, black otherwise; `inked`: whether the graphics setting draws that. (Only
	 * uniforms and what's shown.)
	 */
	lineIn(index: number, colour: number | null, inked: boolean): void {
		// (With no line round them the two are told alike, as they always were: where one's over the other their edges
		// are smoothed together, and halfway from one to the other's opposite is neither.)
		this.who.y = index === 1 && colour !== null ? -FIGHTER : FIGHTER;
		this.ink.color.setHex(colour ?? INK.color.getHex());
		this.ink.visible = inked || colour !== null;
		if (this.worn) this.worn.mesh.visible = this.worn.dressed;
	}

	/** The ink, whether or not it's to be seen now: for warming up (`lineIn` has the say of it again from the next frame). */
	showInk(): void {
		this.ink.visible = true;
		if (this.worn) this.worn.mesh.visible = true;
	}

	private readonly wounds: THREE.Mesh[] = [];
	private woundsShown = 0;
	private readonly bulk: number;
	/**
	 * What all they've got on is told of them (gritty look): how worn it is, with dust, scuffs and blood (0 to 1); and which
	 * of the two they are, as the grade's told it (see `FIGHTER`), as the same body can be either.
	 */
	readonly who: Wearer = wearer();
	/** The second of those, for whatever of them isn't in a suit's material (see `asFighter`). */
	readonly side = uniform(this.who).y as THREE.Node<"float">;
	/** The ink round them, in a look that draws it: their own, as it can be put in their side's colour (`lineIn`). */
	private readonly ink = INK.clone();

	// Scratch objects so apply() allocates nothing.
	private readonly qLimb = new THREE.Quaternion();
	private readonly qPelvis = new THREE.Quaternion();
	private readonly qSpine = new THREE.Quaternion();
	private readonly qChest = new THREE.Quaternion();
	private readonly qHead = new THREE.Quaternion();
	private readonly qWorld = new THREE.Quaternion();
	private readonly joints: Joints = newJoints();
	/** The way each palm faces, as far as it's turned to something. */
	private readonly palms = { L: new THREE.Vector3(), R: new THREE.Vector3() };
	/** Where the elbows and knees were last placed (they have no part of their own: the arm and leg bend there). */
	private readonly bends: Record<"elbowL" | "elbowR" | "kneeL" | "kneeR", THREE.Vector3> = {
		elbowL: new THREE.Vector3(),
		elbowR: new THREE.Vector3(),
		kneeL: new THREE.Vector3(),
		kneeR: new THREE.Vector3(),
	};
	private readonly v = new THREE.Vector3();
	private readonly w = new THREE.Vector3();

	constructor(hero: HeroLook) {
		this.bulk = hero.bulk;
		this.root.name = "hero";
		if (look().shading === "pbr") {
			this.body = this.shaped(hero);
			return;
		}
		// (The comic look's hands are mitts: always fists.)
		this.joints.opens = [false, false];
		this.simple(hero);

		// Wounds: made now and kept out of sight, so showing one costs nothing.
		const blood = new THREE.MeshBasicMaterial({ color: 0x7c0d11 });
		const blot = new THREE.SphereGeometry(1, 8, 6);
		for (let i = 0; i < MAX_WOUNDS; i++) {
			const wound = new THREE.Mesh(blot, blood);
			wound.name = "wound";
			wound.visible = false;
			this.root.add(wound);
			this.wounds.push(wound);
		}
	}

	private mat(color: number, options?: BodyOptions): BodyMaterial {
		const m = asFighter(bodyMaterial(color, options), this.side);
		this.materials.push(m);
		return m;
	}

	/** The comic look's body: simple shapes, toon-shaded and inked, with what's drawn on their suit laid on them. */
	private simple(hero: HeroLook): void {
		const mat = (color: number) => this.mat(color);
		const drawn = hero.suit ? { pattern: hero.suit.pattern, inks: hero.suit.inks.comic.body } : null;
		const suit = (color: number) => {
			const m = flatSuit({ color, drawn });
			this.materials.push(m);
			return m;
		};
		const { primary, secondary, accent, skin }: Suit = {
			primary: suit(hero.primary),
			secondary: suit(hero.secondary),
			accent: mat(hero.accent),
			skin: mat(hero.skin),
		};
		const b = hero.bulk;

		const capsule = (radius: number, length: number) => new THREE.CapsuleGeometry(radius, length, 4, 12);
		const sphere = (radius: number) => new THREE.SphereGeometry(radius, 16, 12);

		// Torso: tapered and flattened front to back. (How high off the ground the middle of each of its shapes is, stood straight.)
		const trunk = (name: string, geo: THREE.BufferGeometry, high: number, m: THREE.Material) =>
			this.add(
				name,
				laidOn(geo, "trunk", (x, y, z) => [Math.atan2(x, z), high + y]),
				m,
			);
		trunk("chest", chestDrum(b), PELVIS + BODY.chest + 0.04, primary);
		const absGeo = new THREE.CylinderGeometry(0.15 * b, 0.15 * b, 0.2, 14);
		absGeo.scale(1, 1, 0.7);
		trunk("abs", absGeo, PELVIS + 0.12, primary);
		const pelvisGeo = new THREE.SphereGeometry(0.17 * b, 16, 10);
		pelvisGeo.scale(1, 0.62, 0.72);
		trunk("pelvis", pelvisGeo, PELVIS, secondary);
		const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * b, 0.16 * b, 0.05, 16), accent);
		belt.scale.z = 0.72;
		belt.position.y = 0.06;
		this.parts.pelvis?.add(belt);
		outline(belt, BODY_LINE, this.ink);

		const emblem = new THREE.Mesh(
			new THREE.PlaneGeometry(0.16 * b, 0.16 * b),
			new THREE.MeshBasicMaterial({ map: emblemTexture(hero.emblem, hero.accent, hero.secondary), transparent: true }),
		);
		emblem.position.set(0, 0.04, 0.2 * b * 0.68 * 0.93 + 0.004);
		this.parts.chest?.add(emblem);

		// What a named opponent wears, each stuff of it in the colour the look has for that. (In plain colours, not a suit's
		// material: nothing's ever drawn on it, and there's no shader made ready for one that bends as this does.)
		const made = wornOf(hero.gear);
		const cloth = hero.cape?.color ?? hero.secondary;
		const plates = hero.gear?.plates?.color ?? hero.secondary;
		const colours: Partial<Record<Stuff, number>> = {
			body: hero.primary,
			accent: hero.accent,
			skin: hero.skin,
			cloak: cloth,
			lining: hero.cape?.lining,
			iron: plates,
		};
		const stuffs = made.skin.runs.map(({ stuff }) => [stuff, mat(colours[stuff] ?? hero.secondary)] as const);
		this.worn = new HeroBody(made, b, Object.fromEntries(stuffs), inked() ? this.ink : null);
		this.root.add(this.worn.mesh);

		this.add("neck", capsule(0.05 * b, 0.08), skin);
		const kind = hero.gear?.head ?? (hero.hood ? "hood" : "cowl");
		// (Nothing's drawn on their head, nor on their shoes.)
		const dark = mat(hero.secondary);
		const r = BODY.headRadius * (hero.gear?.snug ?? 1);
		// (In a hood, the face is in its shadow.)
		this.add("head", sphere(r), kind === "cowl" ? skin : dark);
		const over = (geo: THREE.BufferGeometry, m: THREE.Material, line = 0) => {
			const mesh = new THREE.Mesh(geo, m);
			this.parts.head?.add(mesh);
			if (line > 0) outline(mesh, line, this.ink);
		};
		// A cowl over all of the head but the jaw, with eye slits; or a hood over all of it but the face, in the scarf's cloth.
		if (kind === "cowl") over(headShell(r * 1.04, false), dark, 0.006);
		else if (kind === "hood") over(headShell(r * 1.04, true), mat(cloth), 0.006);
		else if (kind === "mask") {
			// All of it, with a stripe through the eyes.
			over(new THREE.SphereGeometry(r * 1.04, 24, 18), dark, 0.006);
			over(new THREE.CylinderGeometry(r * 1.06, r * 1.06, 0.034, 20, 1, true, -1, 2).translate(0, 0.015, 0), accent);
		} else {
			// Square and flat-topped, with a cross on the front of it.
			over(new THREE.BoxGeometry(r * 2.1, r * 2.35, r * 2.15).translate(0, r * 0.05, 0), mat(plates), 0.008);
			over(new THREE.BoxGeometry(r * 2.14, 0.04, r * 2.19).translate(0, 0.015, 0), accent);
			over(new THREE.BoxGeometry(0.036, r * 2.37, 0.02).translate(0, r * 0.05, r * 1.075), accent);
		}
		const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		const front = kind === "helm" ? 1.09 : kind === "mask" ? 1.02 : 0.98;
		for (const side of [-1, 1]) {
			const eye = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.018, 0.02), eyeMat);
			eye.position.set(side * 0.042, 0.015, r * front);
			eye.rotation.z = side * -0.25;
			this.parts.head?.add(eye);
		}

		for (const s of ["L", "R"]) {
			// Down each limb, from the shoulder or the hip to the middle of each of its shapes. (A limb's own y goes down it, and
			// its front is away from its z; x is to their left, which is the outside of the left one.)
			const out = s === "L" ? 1 : -1;
			const limb = (name: string, part: "arm" | "leg", geo: THREE.BufferGeometry, down: number, m: THREE.Material) =>
				this.add(
					name + s,
					laidOn(geo, part, (x, y, z) => [Math.atan2(x * out, -z), down + y]),
					m,
				);
			const { upperArm, forearm, thigh, shin } = BODY;
			this.add(
				`shoulder${s}`,
				laidOn(sphere(0.075 * b), "arm", (x, y, z) => [Math.atan2(x * out, z), -y]),
				primary,
			);
			limb("upperArm", "arm", capsule(0.058 * b, upperArm - 0.08), upperArm / 2, primary);
			limb("forearm", "arm", capsule(0.052 * b, forearm - 0.12), upperArm + (forearm - 0.05) / 2, secondary);
			limb("fist", "arm", sphere(0.062 * b), upperArm + forearm, secondary);
			limb("thigh", "leg", capsule(0.08 * b, thigh - 0.1), thigh / 2, primary);
			limb("shin", "leg", capsule(0.065 * b, shin - 0.1), thigh + shin / 2, secondary);
			const footGeo = new THREE.BoxGeometry(0.1 * b, 0.07, 0.22);
			footGeo.translate(0, -0.045, 0.05);
			this.add(`foot${s}`, footGeo, dark);
		}
	}

	/**
	 * The gritty look's body: one skin over all of the joints (see `HeroBody`), in a suit of woven cloth, leather gauntlets
	 * and boots, a cowl or a hood, and the fight's grime on all of it. Whatever's asked about a part of it is answered by
	 * something with no shape, at the joint.
	 */
	private shaped(hero: HeroLook): HeroBody {
		const whole = bodyOf(hero.emblem, hero.gear);
		const { runs } = whole.skin;
		const made = stuffsOf(hero);
		// (Their lids are of whatever it is they've got round their eyes.)
		const mask = (["iron", "veil", "cowl"] as const).find((s) => runs.some((r) => r.stuff === s)) ?? "cowl";
		this.features = new HeroFace(shade(made[mask].spec.color, 0.5), shade(made.skin.spec.color, 0.3));
		const stuffs: Partial<Record<Stuff, THREE.Material>> = { lens: asFighter(this.features.material, this.side) };
		for (const { stuff } of runs) {
			if (stuff === "lens") continue;
			const { spec, ...worn } = made[stuff];
			const m = suitMaterial({ spec, who: this.who, body: worn });
			m.name = stuff;
			this.materials.push(m);
			stuffs[stuff] = m;
		}
		const body = new HeroBody(whole, hero.bulk, stuffs);
		this.root.add(body.mesh);
		if (body.shadow) this.root.add(body.shadow);
		for (const name of ["pelvis", "abs", "chest", "neck", "head"]) this.at(name);
		for (const s of ["L", "R"])
			for (const name of ["shoulder", "upperArm", "forearm", "fist", "thigh", "shin", "foot"]) this.at(name + s);
		return body;
	}

	/** Somewhere on the body with nothing drawn there: a part of it, for whoever asks where that is. */
	private at(name: string): void {
		const o = new THREE.Object3D();
		o.name = name;
		this.parts[name] = o;
		this.root.add(o);
	}

	/** Wear on the suit (gritty look): 0 new, 1 as filthy and bloodied as it gets. Only a uniform changes. */
	set grime(amount: number) {
		this.who.x = Math.max(0, Math.min(1, amount));
	}

	get grime(): number {
		return this.who.x;
	}

	/** How many wounds are showing. */
	get woundCount(): number {
		return this.woundsShown;
	}

	/**
	 * Show an injury where a blow landed: a patch of blood on the part of the
	 * body at that height, on the side the blow came from, bigger for a harder
	 * one. Once the body has all the wounds it can show, the old ones spread.
	 * @param height how high up the body the blow landed (metres above the feet, standard size)
	 * @param fromX,fromZ the way to whoever struck, in the body's own frame (x left, z forward)
	 * @param damage health points lost
	 * @param weight how heavy it was (0 to 1: `showWeight`)
	 */
	wound(
		height: number,
		fromX: number,
		fromZ: number,
		damage: number,
		weight: number,
		random: () => number = Math.random,
	): void {
		const side = fromX >= 0 ? "L" : "R";
		const name =
			height > 1.45
				? "head"
				: height > 1.12
					? random() < 0.25
						? `upperArm${side}`
						: "chest"
					: height > 0.9
						? "abs"
						: height > 0.48
							? `thigh${side}`
							: `shin${side}`;
		if (this.body) {
			const angle = Math.atan2(fromX, fromZ) + (random() - 0.5) * 1.2;
			const spot = name.replace(/[LR]$/, "").replace("upperArm", "arm") as Spot;
			this.body.mark(spot, side === "L", random(), Math.sin(angle), Math.cos(angle), markOf(weight, random));
			this.woundsShown++;
			return;
		}
		const size = 0.022 + Math.min(0.07, damage / 2200);
		if (this.woundsShown >= MAX_WOUNDS) {
			const old = this.wounds[Math.floor(random() * MAX_WOUNDS)] as THREE.Mesh;
			// (Not for ever: a long fight would have them all over the face.)
			if (Math.max(old.scale.x, old.scale.y) < WOUND_MOST) old.scale.multiplyScalar(1.12);
			return;
		}
		const spot = WOUND_PARTS[name] as (typeof WOUND_PARTS)[string];
		const mesh = this.wounds[this.woundsShown++] as THREE.Mesh;
		const wide = spot.bulk ? this.bulk : 1;
		// On the part's surface, toward whoever struck (give or take), somewhere along its length.
		const angle = Math.atan2(fromX, fromZ) + (random() - 0.5) * 1.2;
		const nx = Math.sin(angle);
		const nz = Math.cos(angle);
		mesh.position.set(nx * spot.rx * wide, (random() - 0.5) * 2 * spot.span, nz * spot.rz * wide);
		// Flat against the body: thin along the way it faces out.
		mesh.quaternion.setFromUnitVectors(OUT, this.v.set(nx, 0, nz));
		mesh.scale.set(size * (0.8 + random() * 0.6), size * (0.8 + random() * 0.6), size * 0.3);
		this.part(name).add(mesh);
		mesh.visible = true;
	}

	/** Whole again (a new fight). */
	clearWounds(): void {
		for (const w of this.wounds) {
			w.visible = false;
			this.root.add(w);
		}
		this.body?.heal();
		this.woundsShown = 0;
	}

	private add(name: string, geo: THREE.BufferGeometry, m: THREE.Material | THREE.Material[]): THREE.Mesh {
		const mesh = new THREE.Mesh(geo, m);
		mesh.castShadow = true;
		if (SHADOWED.test(name)) plainShadow(mesh);
		mesh.name = name;
		this.parts[name] = mesh;
		this.root.add(mesh);
		// Inked round the edges, comic-book style.
		outline(mesh, BODY_LINE, this.ink);
		return mesh;
	}

	private part(name: string): THREE.Object3D {
		return this.parts[name] as THREE.Object3D;
	}

	/**
	 * Where a body part is, in the rig's own space (as apply() last placed it):
	 * anything that can strike (see `Limb`: a fist, foot, elbow, knee, the head
	 * or a shoulder), or the chest.
	 */
	localPosition(name: Limb | "chest", out: THREE.Vector3): THREE.Vector3 {
		if (name === "elbowL" || name === "elbowR" || name === "kneeL" || name === "kneeR")
			return out.copy(this.bends[name]);
		return out.copy(this.part(name).position);
	}

	/** Where a body part is in the world (call after apply() and a matrix update). */
	worldPosition(name: Limb | "chest", out: THREE.Vector3): THREE.Vector3 {
		if (name === "elbowL" || name === "elbowR" || name === "kneeL" || name === "kneeR") {
			// (Every part is a child of the root, so the root carries a bend into the world.)
			return this.root.localToWorld(out.copy(this.bends[name]));
		}
		return this.part(name).getWorldPosition(out);
	}

	/**
	 * The middle of what's in a hand, in the world: so far in front of the palm (metres, a body of ordinary size) of one
	 * that's turned to it, and in the middle of any other.
	 */
	inHand(side: "L" | "R", before: number, out: THREE.Vector3): THREE.Vector3 {
		out.copy(this.part(`fist${side}`).position).addScaledVector(this.palms[side], FIST * this.bulk + before);
		return this.root.localToWorld(out);
	}

	/** The way the chest faces, in the world. */
	chestForward(out: THREE.Vector3): THREE.Vector3 {
		return out.set(0, 0, 1).applyQuaternion(this.part("chest").getWorldQuaternion(this.qWorld));
	}

	/** Pose the rig. (Joints come from the shared skeleton, so they match what clearance checks.) */
	apply(p: Readonly<Pose>): void {
		this.applyJoints(solveSkeleton(p, this.bulk, this.joints));
	}

	/** What they wear out of whatever's in its way, with the rig drawn at `at`: once its joints are where they'll be drawn. */
	keepOut(at: Readonly<CapePlace>, clearance: Clearance): void {
		(this.body ?? this.worn)?.keepOut(at, clearance);
	}

	/** Place every part from already-solved joints. */
	applyJoints(j: Readonly<Joints>): void {
		if (this.body) {
			const { bones } = this.body;
			const e = this.expression;
			if (e) bones.face(e.jaw, e.teeth);
			this.body.pose(j);
			if (e) this.features?.wear(e, bones.apart);
		}
		if (this.worn?.dressed) this.worn.pose(j);
		const q = (r: Readonly<Q>, out: THREE.Quaternion) => out.set(r[0], r[1], r[2], r[3]);
		const qPelvis = q(j.qPelvis, this.qPelvis);
		const qSpine = q(j.qSpine, this.qSpine);
		const qChest = q(j.qChest, this.qChest);
		const qHead = q(j.qHead, this.qHead);
		const at = (p: V) => this.v.set(p.x, p.y, p.z);
		this.set("pelvis", at(j.pelvis), qPelvis);
		this.set("abs", at(j.abs), qSpine);
		this.set(
			"chest",
			this.v
				.set(0, 0.04, 0)
				.applyQuaternion(qChest)
				.add(this.w.set(j.chest.x, j.chest.y, j.chest.z)),
			qChest,
		);
		this.set("neck", at(j.neck), qChest);
		this.set("head", at(j.head), qHead);
		for (const s of ["L", "R"] as const) {
			const shoulder = s === "L" ? j.shoulderL : j.shoulderR;
			const elbow = s === "L" ? j.elbowL : j.elbowR;
			const fist = s === "L" ? j.fistL : j.fistR;
			this.set(`shoulder${s}`, at(shoulder), qChest);
			this.bone(`upperArm${s}`, shoulder, elbow, s === "L" ? j.qArmL : j.qArmR);
			this.bone(`forearm${s}`, elbow, fist, s === "L" ? j.qForeL : j.qForeR, 0.05);
			// (The glove's knuckles lead, along the forearm.)
			this.set(`fist${s}`, at(fist), q(s === "L" ? j.qFistL : j.qFistR, this.qLimb));
			const { palm, sure } = j.hands[s === "L" ? 0 : 1];
			this.palms[s].set(palm.x, palm.y, palm.z).multiplyScalar(sure);
			const hip = s === "L" ? j.hipL : j.hipR;
			const knee = s === "L" ? j.kneeL : j.kneeR;
			const ankle = s === "L" ? j.ankleL : j.ankleR;
			this.bends[`elbow${s}`].set(elbow.x, elbow.y, elbow.z);
			this.bends[`knee${s}`].set(knee.x, knee.y, knee.z);
			this.bone(`thigh${s}`, hip, knee, s === "L" ? j.qThighL : j.qThighR);
			this.bone(`shin${s}`, knee, ankle, s === "L" ? j.qShinL : j.qShinR);
			this.set(`foot${s}`, at(ankle), q(s === "L" ? j.qFootL : j.qFootR, this.qLimb));
		}
	}

	private set(name: string, pos: THREE.Vector3, q: THREE.Quaternion): void {
		const m = this.part(name);
		m.position.copy(pos);
		m.quaternion.copy(q);
	}

	/** Stretch a limb part between two joints, trimmed at the far end by `trim`, turned as the skeleton has it (see limbs.ts). */
	private bone(name: string, a: V, b: V, turn: Readonly<Q>, trim = 0): void {
		const m = this.part(name);
		const x = b.x - a.x;
		const y = b.y - a.y;
		const z = b.z - a.z;
		const len = Math.hypot(x, y, z);
		const k = len > 0 ? (Math.max(0, len - trim) * 0.5) / len : 0;
		m.position.set(a.x + x * k, a.y + y * k, a.z + z * k);
		m.quaternion.set(turn[0], turn[1], turn[2], turn[3]);
	}

	/** Flash the whole body (hits) or tint it (parries); 0 turns it off. */
	flash(amount: number, color = 0xffffff): void {
		for (const m of this.materials) {
			m.emissive.setHex(color);
			m.emissiveIntensity = amount;
		}
	}
}
