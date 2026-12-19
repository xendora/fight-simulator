import {
	color,
	dot,
	float,
	materialColor,
	materialEmissive,
	mix,
	normalView,
	normalWorld,
	output,
	positionViewDirection,
	smoothstep,
	texture,
	uniform,
	uv,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { V } from "../anim/ik";
import type { Limb } from "../anim/moveAnims";
import type { Pose } from "../anim/pose";
import { BODY, type Joints, newJoints, type Q, solveSkeleton } from "../anim/skeleton";
import type { Emblem, HeroLook } from "../content/fighters";
import {
	bakeGrime,
	beltShape,
	bootShape,
	chestShape,
	emblemPatch,
	forearmShape,
	GRIME_TILE,
	gloveShape,
	headShape,
	hipsShape,
	hoodOpening,
	jointPad,
	neckShape,
	shinShape,
	shoulderPad,
	shoulderShape,
	thighShape,
	upperArmShape,
	waistShape,
} from "./heroShapes";
import { look, muted } from "./look";
import { outline } from "./outline";
import { type SurfaceKind, surfaceNodes } from "./surfaces";

/** Three-step toon shading ramp, generated rather than loaded. */
export function toonRamp(): THREE.DataTexture {
	const data = new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]);
	const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
	tex.minFilter = THREE.NearestFilter;
	tex.magFilter = THREE.NearestFilter;
	tex.generateMipmaps = false;
	tex.needsUpdate = true;
	return tex;
}

let ramp: THREE.DataTexture | null = null;

/** A material for a body (a hero's, a cape, the crowd's): toon-shaded or physically based, as the look has it. */
export type BodyMaterial = THREE.MeshToonMaterial | THREE.MeshStandardNodeMaterial;

let rimNode: ReturnType<typeof rimLight> | null = null;

/**
 * Light round a body's edge (gritty look): strongest where the surface
 * turns away from the camera and faces up, so a hero stands out from a dark
 * street. A term added to whatever the material glows with (a hit's flash
 * still works through its emissive colour). One node, shared.
 */
function rimLight() {
	const rim = look().rim;
	const edge = float(1).sub(dot(normalView, positionViewDirection).abs()).pow(3);
	const up = normalWorld.y.mul(0.4).add(0.6).max(0);
	return uniform(new THREE.Color(rim.color)).mul(edge.mul(up).mul(rimLevel));
}

/** How strong that light is (a uniform: a place's own light can have less of it). */
const rimLevel = uniform(0);

/** Set how strong the light round a body's edge is (the look's own: `Look.rim`). */
export function setRim(strength: number): void {
	rimLevel.value = strength;
}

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

/** What a fight leaves on a body: how far on it is (a uniform, 0..1), and how much this part shows it. */
export interface BodyGrime {
	amount: THREE.Node<"float">;
	dirt: number;
}

export interface BodyOptions {
	side?: THREE.Side;
	roughness?: number;
	metalness?: number;
	/** How much more (or less) than the look's own to mute the colour (gritty). */
	mute?: number;
	/** The colour is already the gritty look's own: use it as it is. */
	authored?: boolean;
	/** Light round the edge (gritty). */
	rim?: boolean;
	surface?: BodySurface;
	grime?: BodyGrime;
}

let grimeMap: THREE.DataTexture | null = null;

/** The grime tile (baked once, the first time a body asks for it). */
function grimeTexture(): THREE.DataTexture {
	if (grimeMap) return grimeMap;
	const t = new THREE.DataTexture(bakeGrime(), GRIME_TILE, GRIME_TILE, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.colorSpace = THREE.NoColorSpace;
	t.needsUpdate = true;
	grimeMap = t;
	return t;
}

/** Metres one grime tile covers. */
const GRIME_SPAN = 0.55;

/**
 * Dust, scuffs and spatter over a body's colour and roughness, as far as
 * the fight has gone (`amount`, a uniform: nothing in the graph changes as
 * it rises). Dust gathers in blotches and dulls the surface; scuffs show
 * paler; dried blood darkens and, where thick, still shines a little.
 */
function grimed(col: THREE.Node<"vec3">, rough: THREE.Node<"float">, g: BodyGrime) {
	const t = texture(grimeTexture(), uv().div(GRIME_SPAN));
	const amt = g.amount.mul(g.dirt);
	// (Even at its worst, dust takes less than half the suit: the hero's colours still show.)
	const dust = smoothstep(float(1).sub(amt.mul(0.42)), float(1.2).sub(amt.mul(0.42)), t.x);
	const scuff = t.y.mul(smoothstep(0.15, 0.7, amt));
	const blood = smoothstep(float(1).sub(amt.mul(0.6)), float(1.08).sub(amt.mul(0.6)), t.z);
	const dusty = mix(col, color(0x4a443a), dust.mul(0.45)).mul(scuff.mul(0.3).add(1));
	const bloody = mix(dusty, color(look().blood.stain), blood.mul(0.85));
	const roughness = mix(mix(rough, float(0.96), dust.mul(0.7)), float(0.42), blood);
	return { color: bloody, roughness };
}

/**
 * A body's material in a colour authored for the comic look. In the gritty
 * look the colour is muted by `mute` times the look's own (less for
 * something that must stay distinct, more for something that should recede)
 * unless it is `authored` for it, and a surface (cloth, leather, plate) and
 * the fight's grime can be laid on it.
 */
export function bodyMaterial(color: number, options: BodyOptions = {}): BodyMaterial {
	const side = options.side ?? THREE.FrontSide;
	if (look().shading === "toon") {
		ramp ??= toonRamp();
		return new THREE.MeshToonMaterial({ color, gradientMap: ramp, side });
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
		let col: THREE.Node<"vec3"> = materialColor.rgb.mul(s.color);
		let rough: THREE.Node<"float"> = s.roughness;
		if (options.grime) ({ color: col, roughness: rough } = grimed(col, rough, options.grime));
		m.colorNode = vec4(col, 1);
		m.roughnessNode = rough;
		m.normalNode = s.normal;
	}
	if (options.rim && look().rim.strength > 0) {
		rimNode ??= rimLight();
		m.emissiveNode = materialEmissive.add(rimNode);
	}
	return m;
}

/** What a fighter's materials write as their alpha, which an opaque one has no use for. (More than sparks over each other add up to.) */
export const FIGHTER = 100;

/** Marks a material as a fighter's (gritty look), for the grade to tell the two of them from the street: in its alpha, so it's never seen. */
export function asFighter<M extends THREE.Material>(m: M): M {
	if (m instanceof THREE.MeshStandardNodeMaterial) m.outputNode = vec4(output.rgb, FIGHTER);
	return m;
}

/**
 * For anything see-through that can come between them and the camera (dust, smoke): it's laid over them as it
 * ordinarily would be, but leaves their alpha as it is. They're still there behind it.
 */
export const OVER_FIGHTERS = {
	blending: THREE.CustomBlending,
	blendSrc: THREE.SrcAlphaFactor,
	blendDst: THREE.OneMinusSrcAlphaFactor,
	blendSrcAlpha: THREE.ZeroFactor,
	blendDstAlpha: THREE.OneFactor,
} as const;

/** The comic look's hood: a ball round the head with the face's opening left out of it (see `hoodOpening`). */
function hoodShell(radius: number): THREE.BufferGeometry {
	const ball = new THREE.SphereGeometry(radius, 24, 18);
	const pos = ball.getAttribute("position") as THREE.BufferAttribute;
	const index = ball.getIndex() as THREE.BufferAttribute;
	const kept: number[] = [];
	for (let i = 0; i < index.count; i += 3) {
		const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
		const x = pos.getX(a) + pos.getX(b) + pos.getX(c);
		const y = pos.getY(a) + pos.getY(b) + pos.getY(c);
		const z = pos.getZ(a) + pos.getZ(b) + pos.getZ(c);
		if (hoodOpening(x, y, z) < 0.5) kept.push(a, b, c);
	}
	ball.setIndex(kept);
	return ball;
}

/** The chest emblem, drawn with canvas paths. */
function emblemTexture(shape: Emblem, color: number, edge: number): THREE.CanvasTexture {
	const size = 128;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
	g.beginPath();
	if (shape === "chevron") {
		g.moveTo(14, 30);
		g.lineTo(64, 66);
		g.lineTo(114, 30);
		g.lineTo(114, 64);
		g.lineTo(64, 104);
		g.lineTo(14, 64);
	} else if (shape === "star") {
		// The evening star: four points, the upright two the longer.
		g.moveTo(64, 6);
		g.lineTo(76, 52);
		g.lineTo(112, 64);
		g.lineTo(76, 76);
		g.lineTo(64, 122);
		g.lineTo(52, 76);
		g.lineTo(16, 64);
		g.lineTo(52, 52);
	} else {
		g.moveTo(64, 10);
		g.lineTo(112, 64);
		g.lineTo(64, 118);
		g.lineTo(16, 64);
	}
	g.closePath();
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

/** How bright lit eyes are, at the most (well into the bloom). */
const EYES = 7;
/** The eyes as they always are, lit white through the cowl (a little into the bloom). */
const EYE_WHITE = 0xeef3ff;
const EYES_LIT = 1.2;

/** A wound spreads no wider than this (metres from its middle). */
const WOUND_MOST = 0.1;
/** Wounds a body can show at once (after that, the ones it has get bigger). */
const MAX_WOUNDS = 16;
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
/** The same for the shaped body (gritty look): its surfaces, from `heroShapes.ts`. */
const SHAPED_WOUND_PARTS: typeof WOUND_PARTS = {
	head: { rx: 0.11, rz: 0.118, span: 0.06, bulk: false },
	chest: { rx: 0.175, rz: 0.118, span: 0.12, bulk: true },
	abs: { rx: 0.124, rz: 0.095, span: 0.07, bulk: true },
	upperArmL: { rx: 0.054, rz: 0.054, span: 0.08, bulk: true },
	upperArmR: { rx: 0.054, rz: 0.054, span: 0.08, bulk: true },
	thighL: { rx: 0.074, rz: 0.074, span: 0.12, bulk: true },
	thighR: { rx: 0.074, rz: 0.074, span: 0.12, bulk: true },
	shinL: { rx: 0.06, rz: 0.06, span: 0.1, bulk: true },
	shinR: { rx: 0.06, rz: 0.06, span: 0.1, bulk: true },
};

/** Texture tiles per metre on a hero (their texture coordinates are in metres). */
const TILES = { cloth: 5, leather: 3, plate: 3, rubber: 6 };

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
	private readonly parts: Record<string, THREE.Mesh> = {};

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
		const out = this.w.set(-0.45, 0, 0).applyQuaternion(this.qWorld);
		off.add(out).setY(off.y + 0.75);
		off.addScaledVector(dir, -off.dot(dir));
		if (off.lengthSq() < 1e-6) return;
		dir.multiplyScalar(Math.cos(lean)).addScaledVector(off.normalize(), Math.sin(lean)).normalize();
	}

	/** The lenses over the eyes (gritty look), which a movie can light from behind. */
	private lens: THREE.MeshStandardNodeMaterial | null = null;

	/** Light in the eyes: how bright (0: none), and of what colour. (Only uniforms change.) */
	light(level: number, hex: number): void {
		if (!this.lens) return;
		// (Lit white as ever; a movie lights them in a colour of its own, brighter.)
		this.lens.emissive.setHex(level > 0 ? hex : EYE_WHITE);
		this.lens.emissiveIntensity = EYES_LIT + level * EYES;
	}

	private readonly wounds: THREE.Mesh[] = [];
	private woundsShown = 0;
	private readonly bulk: number;
	private readonly woundParts: typeof WOUND_PARTS;
	/** How worn the suit is (gritty look): dust, scuffs and blood, 0..1. */
	private readonly wear = uniform(0);

	// Scratch objects so apply() allocates nothing.
	private readonly qBody = new THREE.Quaternion();
	private readonly qPelvis = new THREE.Quaternion();
	private readonly qSpine = new THREE.Quaternion();
	private readonly qChest = new THREE.Quaternion();
	private readonly qHead = new THREE.Quaternion();
	private readonly qWorld = new THREE.Quaternion();
	private readonly joints: Joints = newJoints();
	/** Where the elbows and knees were last placed (they have no part of their own: the arm and leg bend there). */
	private readonly bends: Record<"elbowL" | "elbowR" | "kneeL" | "kneeR", THREE.Vector3> = {
		elbowL: new THREE.Vector3(),
		elbowR: new THREE.Vector3(),
		kneeL: new THREE.Vector3(),
		kneeR: new THREE.Vector3(),
	};
	private readonly v = new THREE.Vector3();
	private readonly w = new THREE.Vector3();
	private readonly ax = new THREE.Vector3();
	private readonly ay = new THREE.Vector3();
	private readonly az = new THREE.Vector3();
	private readonly basis = new THREE.Matrix4();

	constructor(hero: HeroLook) {
		this.bulk = hero.bulk;
		const pbr = look().shading === "pbr";
		this.woundParts = pbr ? SHAPED_WOUND_PARTS : WOUND_PARTS;
		if (pbr) this.shaped(hero);
		else this.simple(hero);
		this.root.name = "hero";

		// Wounds: made now and kept out of sight, so showing one costs nothing.
		const gore = look().blood;
		const blood = gore.lit
			? asFighter(new THREE.MeshStandardNodeMaterial({ color: gore.stain, roughness: gore.roughness }))
			: new THREE.MeshBasicMaterial({ color: 0x7c0d11 });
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
		const m = asFighter(bodyMaterial(color, options));
		this.materials.push(m);
		return m;
	}

	/** The comic look's body: simple shapes, toon-shaded and inked. */
	private simple(hero: HeroLook): void {
		const mat = (color: number) => this.mat(color);
		const { primary, secondary, accent, skin }: Suit = {
			primary: mat(hero.primary),
			secondary: mat(hero.secondary),
			accent: mat(hero.accent),
			skin: mat(hero.skin),
		};
		const b = hero.bulk;

		const capsule = (name: string, radius: number, length: number, m: THREE.Material) =>
			this.add(name, new THREE.CapsuleGeometry(radius, length, 4, 12), m);
		const sphere = (name: string, radius: number, m: THREE.Material) =>
			this.add(name, new THREE.SphereGeometry(radius, 16, 12), m);

		// Torso: tapered and flattened front to back.
		const chestGeo = new THREE.CylinderGeometry(0.2 * b, 0.15 * b, 0.36, 16);
		chestGeo.scale(1, 1, 0.68);
		this.add("chest", chestGeo, primary);
		const absGeo = new THREE.CylinderGeometry(0.15 * b, 0.15 * b, 0.2, 14);
		absGeo.scale(1, 1, 0.7);
		this.add("abs", absGeo, primary);
		const pelvisGeo = new THREE.SphereGeometry(0.17 * b, 16, 10);
		pelvisGeo.scale(1, 0.62, 0.72);
		this.add("pelvis", pelvisGeo, secondary);
		const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * b, 0.16 * b, 0.05, 16), accent);
		belt.scale.z = 0.72;
		belt.position.y = 0.06;
		this.parts.pelvis?.add(belt);
		outline(belt);

		const emblem = new THREE.Mesh(
			new THREE.PlaneGeometry(0.16 * b, 0.16 * b),
			new THREE.MeshBasicMaterial({ map: emblemTexture(hero.emblem, hero.accent, hero.secondary), transparent: true }),
		);
		emblem.position.set(0, 0.04, 0.2 * b * 0.68 * 0.93 + 0.004);
		this.parts.chest?.add(emblem);

		capsule("neck", 0.05 * b, 0.08, skin);
		// (In a hood, the face is in its shadow.)
		sphere("head", BODY.headRadius, hero.hood ? secondary : skin);
		// Mask over the top of the head, with eye slits; or a hood over all of it but the face, in the scarf's cloth.
		const mask = new THREE.Mesh(
			hero.hood
				? hoodShell(BODY.headRadius * 1.04)
				: new THREE.SphereGeometry(BODY.headRadius * 1.04, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
			hero.hood ? mat(hero.cape?.color ?? hero.secondary) : secondary,
		);
		this.parts.head?.add(mask);
		outline(mask, 0.006);
		const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		for (const side of [-1, 1]) {
			const eye = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.018, 0.02), eyeMat);
			eye.position.set(side * 0.042, 0.015, BODY.headRadius * 0.98);
			eye.rotation.z = side * -0.25;
			this.parts.head?.add(eye);
		}

		for (const s of ["L", "R"]) {
			sphere(`shoulder${s}`, 0.075 * b, primary);
			capsule(`upperArm${s}`, 0.058 * b, BODY.upperArm - 0.08, primary);
			capsule(`forearm${s}`, 0.052 * b, BODY.forearm - 0.12, secondary);
			sphere(`fist${s}`, 0.062 * b, secondary);
			capsule(`thigh${s}`, 0.08 * b, BODY.thigh - 0.1, primary);
			capsule(`shin${s}`, 0.065 * b, BODY.shin - 0.1, secondary);
			const footGeo = new THREE.BoxGeometry(0.1 * b, 0.07, 0.22);
			footGeo.translate(0, -0.045, 0.05);
			this.add(`foot${s}`, footGeo, secondary);
		}
	}

	/**
	 * The gritty look's body: shaped parts (each inside the simple shape it
	 * stands for, so inside what clearance checks), a suit of woven cloth,
	 * leather gloves, boots and cowl, plate pads and fittings, and the
	 * fight's grime on all of it.
	 */
	private shaped(hero: HeroLook): void {
		const g = hero.gritty;
		const tone = g ?? hero;
		const authored = g !== undefined;
		const b = hero.bulk;
		const grime = (dirt: number): BodyGrime => ({ amount: this.wear, dirt });
		// The suit: heavy woven cloth.
		const primary = this.mat(tone.primary, {
			authored,
			rim: true,
			surface: {
				kind: "cloth",
				tile: TILES.cloth,
				roughness: [0.62, 0.92],
				relief: 0.35,
				variation: 0.3,
				cavity: 0.35,
			},
			grime: grime(1),
		});
		// Gloves, boots and cowl: leather. Trunks and the neck: the same colour, woven.
		const secondary = this.mat(tone.secondary, {
			authored,
			rim: true,
			metalness: 0.02,
			surface: {
				kind: "leather",
				tile: TILES.leather,
				roughness: [0.45, 0.75],
				relief: 0.08,
				variation: 0.22,
				cavity: 0.15,
			},
			grime: grime(1.15),
		});
		const trunks = this.mat(tone.secondary, {
			authored,
			rim: true,
			surface: { kind: "cloth", tile: TILES.cloth, roughness: [0.6, 0.9], relief: 0.35, variation: 0.3, cavity: 0.35 },
			grime: grime(1.1),
		});
		// Pads: plate in the trim's colour. Fittings (belt, buckle): a dull metal in the accent.
		const armour = this.mat(tone.secondary, {
			authored,
			rim: true,
			metalness: 0.25,
			surface: { kind: "plate", tile: TILES.plate, roughness: [0.3, 0.62], relief: 0.3, variation: 0.4, cavity: 0.5 },
			grime: grime(0.9),
		});
		const accent = this.mat(tone.accent, {
			authored,
			mute: 0.6,
			rim: true,
			metalness: 0.55,
			surface: {
				kind: "plate",
				tile: TILES.plate * 1.6,
				roughness: [0.3, 0.6],
				relief: 0.25,
				variation: 0.35,
				cavity: 0.5,
			},
			grime: grime(0.8),
		});
		const skin = this.mat(tone.skin, { authored, roughness: 0.55, mute: 0.25, rim: true });
		const sole = this.mat(0x1c1c1b, {
			authored: true,
			surface: { kind: "rubber", tile: TILES.rubber, roughness: [0.7, 0.95], relief: 0.4, variation: 0.2, cavity: 0.4 },
		});

		this.add("chest", chestShape(b), primary);
		this.add("abs", waistShape(b), primary);
		this.add("pelvis", hipsShape(b), trunks);
		const belt = new THREE.Mesh(beltShape(b), accent);
		belt.castShadow = true;
		belt.position.y = 0.06;
		this.parts.pelvis?.add(belt);

		// The emblem: printed on the chest, following its curve.
		const size = 0.15 * b;
		const emblem = new THREE.Mesh(
			emblemPatch(b, size, 0.05),
			asFighter(
				new THREE.MeshStandardNodeMaterial({
					map: emblemTexture(hero.emblem, tone.accent, tone.secondary),
					alphaTest: 0.5,
					roughness: 0.55,
					metalness: 0.2,
					polygonOffset: true,
					polygonOffsetFactor: -2,
					polygonOffsetUnits: -2,
				}),
			),
		);
		emblem.name = "emblem";
		this.parts.chest?.add(emblem);

		this.add("neck", neckShape(b), trunks);
		// The head: a cowl over the skull, brow and eyes, the eyes lit white; the jaw bare.
		this.lens = asFighter(
			new THREE.MeshStandardNodeMaterial({
				color: EYE_WHITE,
				emissive: EYE_WHITE,
				emissiveIntensity: EYES_LIT,
				roughness: 0.2,
			}),
		);
		// (A hood is the scarf's cloth: see `HeroLook.hood`.)
		const hood = hero.hood
			? this.mat((g ? g.cape?.color : hero.cape?.color) ?? tone.secondary, {
					authored,
					rim: true,
					surface: {
						kind: "cloth",
						tile: TILES.cloth,
						roughness: [0.7, 0.95],
						relief: 0.35,
						variation: 0.35,
						cavity: 0.4,
					},
					grime: grime(1),
				})
			: null;
		this.add("head", headShape(hero.hood), hood ? [secondary, skin, this.lens, hood] : [secondary, skin, this.lens]);

		for (const [s, side] of [
			["L", 1],
			["R", -1],
		] as const) {
			const shoulder = this.add(`shoulder${s}`, shoulderShape(b), primary);
			const pad = new THREE.Mesh(shoulderPad(b, side), armour);
			pad.castShadow = true;
			shoulder.add(pad);
			this.add(`upperArm${s}`, upperArmShape(b), primary);
			const forearm = this.add(`forearm${s}`, forearmShape(b), secondary);
			// (The elbow is (forearm − 0.05) / 2 behind the forearm's middle; its point faces +z.)
			const elbowPad = new THREE.Mesh(jointPad(0.054 * b, -(BODY.forearm - 0.05) / 2, 1), armour);
			elbowPad.castShadow = true;
			forearm.add(elbowPad);
			// (The thumb on the inside: +x is the body's left, so the right hand's is at +x.)
			this.add(`fist${s}`, gloveShape(b, -side), secondary);
			this.add(`thigh${s}`, thighShape(b), primary);
			const shin = this.add(`shin${s}`, shinShape(b), [primary, secondary]);
			// (The knee is half the shin above its middle; its front faces −z.)
			const kneePad = new THREE.Mesh(jointPad(0.069 * b, -BODY.shin / 2, -1), armour);
			kneePad.castShadow = true;
			shin.add(kneePad);
			this.add(`foot${s}`, bootShape(b), [secondary, sole]);
		}
	}

	/** Wear on the suit (gritty look): 0 new, 1 as filthy and bloodied as it gets. Only a uniform changes. */
	set grime(amount: number) {
		this.wear.value = Math.max(0, Math.min(1, amount));
	}

	get grime(): number {
		return this.wear.value;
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
	 */
	wound(height: number, fromX: number, fromZ: number, damage: number, random: () => number = Math.random): void {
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
		const size = 0.022 + Math.min(0.07, damage / 2200);
		if (this.woundsShown >= MAX_WOUNDS) {
			const old = this.wounds[Math.floor(random() * MAX_WOUNDS)] as THREE.Mesh;
			// (Not for ever: a long fight would have them all over the face.)
			if (Math.max(old.scale.x, old.scale.y) < WOUND_MOST) old.scale.multiplyScalar(1.12);
			return;
		}
		const spot = this.woundParts[name] as (typeof WOUND_PARTS)[string];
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
		this.woundsShown = 0;
	}

	private add(name: string, geo: THREE.BufferGeometry, m: THREE.Material | THREE.Material[]): THREE.Mesh {
		const mesh = new THREE.Mesh(geo, m);
		mesh.castShadow = true;
		mesh.name = name;
		this.parts[name] = mesh;
		this.root.add(mesh);
		// Inked round the edges, comic-book style.
		outline(mesh);
		return mesh;
	}

	private part(name: string): THREE.Mesh {
		return this.parts[name] as THREE.Mesh;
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

	/** The way the chest faces, in the world. */
	chestForward(out: THREE.Vector3): THREE.Vector3 {
		return out.set(0, 0, 1).applyQuaternion(this.part("chest").getWorldQuaternion(this.qWorld));
	}

	/** Pose the rig. (Joints come from the shared skeleton, so they match what clearance checks.) */
	apply(p: Readonly<Pose>): void {
		this.applyJoints(solveSkeleton(p, this.bulk, this.joints));
	}

	/** Place every part from already-solved joints. */
	applyJoints(j: Readonly<Joints>): void {
		const q = (r: Readonly<Q>, out: THREE.Quaternion) => out.set(r[0], r[1], r[2], r[3]);
		const qPelvis = q(j.qPelvis, this.qPelvis);
		const qSpine = q(j.qSpine, this.qSpine);
		const qChest = q(j.qChest, this.qChest);
		const qHead = q(j.qHead, this.qHead);
		const qBody = q(j.qBody, this.qBody);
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
			this.bone(`upperArm${s}`, shoulder, elbow, qChest);
			this.bone(`forearm${s}`, elbow, fist, qChest, 0.05);
			// The fist turned with the forearm (the glove's knuckles lead, its thumb on the inside).
			const hand = this.part(`fist${s}`);
			hand.position.set(fist.x, fist.y, fist.z);
			this.frame(hand.quaternion, this.ay.set(fist.x - elbow.x, fist.y - elbow.y, fist.z - elbow.z), qChest);
			const hip = s === "L" ? j.hipL : j.hipR;
			const knee = s === "L" ? j.kneeL : j.kneeR;
			const ankle = s === "L" ? j.ankleL : j.ankleR;
			this.bends[`elbow${s}`].set(elbow.x, elbow.y, elbow.z);
			this.bends[`knee${s}`].set(knee.x, knee.y, knee.z);
			this.bone(`thigh${s}`, hip, knee, qBody);
			this.bone(`shin${s}`, knee, ankle, qBody);
			const foot = this.part(`foot${s}`);
			foot.position.set(ankle.x, ankle.y, ankle.z);
			foot.quaternion.copy(qBody);
		}
	}

	private set(name: string, pos: THREE.Vector3, q: THREE.Quaternion): void {
		const m = this.part(name);
		m.position.copy(pos);
		m.quaternion.copy(q);
	}

	/**
	 * Stretch a limb part between two joints, trimmed at the far end by
	 * `trim`: its y along the limb, its x as near the body's own x (`ref`)
	 * as that allows, so it doesn't spin about itself as the limb swings.
	 */
	private bone(name: string, a: V, b: V, ref: THREE.Quaternion, trim = 0): void {
		const m = this.part(name);
		const dir = this.ay.set(b.x - a.x, b.y - a.y, b.z - a.z);
		const len = dir.length();
		const reach = Math.max(0, len - trim) * 0.5;
		const k = len > 0 ? reach / len : 0;
		m.position.set(a.x + dir.x * k, a.y + dir.y * k, a.z + dir.z * k);
		this.frame(m.quaternion, dir, ref);
	}

	/** A turn whose y is along `along` (any length) and whose x is the nearest to `ref`'s x square to it. */
	private frame(out: THREE.Quaternion, along: THREE.Vector3, ref: THREE.Quaternion): void {
		const y = along.lengthSq() > 1e-12 ? along.normalize() : along.set(0, 1, 0);
		const x = this.ax.set(1, 0, 0).applyQuaternion(ref);
		x.addScaledVector(y, -x.dot(y));
		if (x.lengthSq() < 1e-6) {
			// (Along the body's own x: use its forward instead.)
			x.set(0, 0, 1)
				.applyQuaternion(ref)
				.addScaledVector(y, -this.az.set(0, 0, 1).applyQuaternion(ref).dot(y));
		}
		x.normalize();
		const z = this.az.crossVectors(x, y);
		this.basis.makeBasis(x, y, z);
		out.setFromRotationMatrix(this.basis);
	}

	/** Flash the whole body (hits) or tint it (parries); 0 turns it off. */
	flash(amount: number, color = 0xffffff): void {
		for (const m of this.materials) {
			m.emissive.setHex(color);
			m.emissiveIntensity = amount;
		}
	}
}
