import {
	dot,
	float,
	materialColor,
	materialEmissive,
	normalViewGeometry,
	normalWorldGeometry,
	output,
	positionViewDirection,
	uniform,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { V } from "../anim/ik";
import type { Limb } from "../anim/moveAnims";
import type { Pose } from "../anim/pose";
import { BODY, type Joints, newJoints, type Q, solveSkeleton } from "../anim/skeleton";
import type { Emblem, HeroLook } from "../content/fighters";
import { normalsFromHeight, type SurfaceKind } from "../paint/surfaces";
import {
	beltShape,
	bootShape,
	chestDrum,
	chestShape,
	emblemPatch,
	forearmShape,
	gloveShape,
	headShape,
	headShell,
	hipsShape,
	jointPad,
	neckShape,
	shinShape,
	shoulderPad,
	shoulderShape,
	thighShape,
	upperArmShape,
	waistShape,
} from "./heroShapes";
import {
	blend,
	layer,
	paintSuit,
	plainSpec,
	SUIT_CUTS,
	type SuitPart,
	type SuitSpec,
	shade,
	suitMaterial,
} from "./heroSuit";
import { look, muted } from "./look";
import { BODY_LINE, INK, outline } from "./outline";
import { plainShadow } from "./shadows";
import { surfaceNodes } from "./surfaces";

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
	// (By the surface as it's shaped, not as its relief bends it: by that, every thread of a weave caught it.)
	const edge = float(1).sub(dot(normalViewGeometry, positionViewDirection).abs()).pow(3);
	const up = normalWorldGeometry.y.mul(0.4).add(0.6).max(0);
	return uniform(new THREE.Color(rim.color)).mul(edge.mul(up).mul(rimLevel));
}

/** The light round a body's edge (gritty look): one node, shared by every body. */
export function bodyRim(): THREE.Node<"vec3"> {
	rimNode ??= rimLight();
	return rimNode;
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
		m.colorNode = vec4(materialColor.rgb.mul(s.color), 1);
		m.roughnessNode = s.roughness;
		m.normalNode = s.normal;
	}
	if (options.rim && look().rim.strength > 0) {
		rimNode ??= rimLight();
		m.emissiveNode = materialEmissive.add(rimNode);
	}
	return m;
}

/**
 * What a fighter's materials write as their alpha, which an opaque one has no use for: more than sparks over each other
 * add up to. It's the first of the two's as it is, and the second's below nought, for the grade to know them apart.
 */
export const FIGHTER = 100;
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

/** A canvas of `size`, drawn on. */
function sheet(size: number, draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	draw(canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D);
	return canvas;
}

/** The size of the emblem's sheets (gritty look). */
const BADGE = 256;

/**
 * The emblem in the gritty look: a badge with an edge. A field of enamel in
 * the trim's colour, a rim of bare metal round it standing proud (its relief
 * from a height drawn with the outline, blurred into a bevel), and the face
 * of it rubbed and scratched.
 */
function emblemMaterial(shape: Emblem, color: number, edge: number): THREE.MeshStandardNodeMaterial {
	const n = BADGE;
	const rim = 16;
	// The height: the rim highest, the field a step below it, both bevelled.
	const height = sheet(n, (g) => {
		g.fillStyle = "#000";
		g.fillRect(0, 0, n, n);
		g.filter = "blur(3px)";
		emblemPath(g, shape, n);
		g.lineJoin = "round";
		g.lineWidth = rim;
		g.strokeStyle = "#fff";
		g.stroke();
		g.fillStyle = "#9a9a9a";
		g.fill();
		g.filter = "none";
	});
	const h = (height.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, n, n).data;
	// (Turned over: the picture's first row is its top, the relief's is its foot.)
	const field = new Float32Array(n * n);
	for (let y = 0; y < n; y++)
		for (let x = 0; x < n; x++) field[(n - 1 - y) * n + x] = (h[(y * n + x) * 4] as number) / 255;
	const normal = new THREE.DataTexture(normalsFromHeight(field, n, 2.2), n, n, THREE.RGBAFormat);
	normal.colorSpace = THREE.NoColorSpace;
	normal.generateMipmaps = true;
	normal.minFilter = THREE.LinearMipmapLinearFilter;
	normal.magFilter = THREE.LinearFilter;
	normal.needsUpdate = true;
	// The colour: the enamel, its rim metal (the trim's colour, paler), a few scratches through to it.
	const metal = blend(edge, 0xb8b2a4, 0.55);
	const paint = sheet(n, (g) => {
		emblemPath(g, shape, n);
		g.fillStyle = hex(color);
		g.fill();
		g.lineJoin = "round";
		g.lineWidth = rim;
		g.strokeStyle = hex(metal);
		g.stroke();
		g.save();
		g.clip();
		let seed = 7;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		g.strokeStyle = hex(blend(color, metal, 0.6));
		g.lineWidth = 1;
		for (let i = 0; i < 22; i++) {
			const x = rand() * n;
			const y = rand() * n;
			const a = rand() * Math.PI;
			const l = 6 + rand() * 30;
			g.globalAlpha = 0.35 + rand() * 0.5;
			g.beginPath();
			g.moveTo(x, y);
			g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
			g.stroke();
		}
		g.restore();
	});
	const map = new THREE.CanvasTexture(paint);
	map.colorSpace = THREE.SRGBColorSpace;
	// Roughness (green) and metalness (blue): the rim bare metal, the enamel satin.
	const finish = sheet(n, (g) => {
		g.fillStyle = "rgb(0, 150, 20)";
		g.fillRect(0, 0, n, n);
		emblemPath(g, shape, n);
		g.lineJoin = "round";
		g.lineWidth = rim;
		g.strokeStyle = "rgb(0, 80, 235)";
		g.stroke();
	});
	const orm = new THREE.CanvasTexture(finish);
	orm.colorSpace = THREE.NoColorSpace;
	return new THREE.MeshStandardNodeMaterial({
		map,
		normalMap: normal,
		roughnessMap: orm,
		metalnessMap: orm,
		roughness: 1,
		metalness: 1,
		alphaTest: 0.5,
		polygonOffset: true,
		polygonOffsetFactor: -2,
		polygonOffsetUnits: -2,
	});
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
		const out = this.w.set(-0.45, 0, 0).applyQuaternion(this.part("chest").getWorldQuaternion(this.qWorld));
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

	/**
	 * A line round them in a colour of their side's (`OUTLINES`; null for none): the grade's, told which of the two they
	 * are, or the ink of a look that has any, black otherwise; `inked`: whether the graphics setting draws that. (Only
	 * uniforms and what's shown.)
	 */
	lineIn(index: number, colour: number | null, inked: boolean): void {
		// (With no line round them the two are told alike, as they always were: where one's over the other their edges
		// are smoothed together, and halfway from one to the other's opposite is neither.)
		this.side.value = index === 1 && colour !== null ? -FIGHTER : FIGHTER;
		this.ink.color.setHex(colour ?? INK.color.getHex());
		this.ink.visible = inked || colour !== null;
	}

	/** The ink, whether or not it's to be seen now: for warming up (`lineIn` has the say of it again from the next frame). */
	showInk(): void {
		this.ink.visible = true;
	}

	private readonly wounds: THREE.Mesh[] = [];
	private woundsShown = 0;
	private readonly bulk: number;
	private readonly woundParts: typeof WOUND_PARTS;
	/** How worn the suit is (gritty look): dust, scuffs and blood, 0..1. */
	private readonly wear = uniform(0);
	/** Which of the two they are, as the grade is told it (see `FIGHTER`): a uniform, as the same body can be either. */
	readonly side = uniform(FIGHTER);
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
		const pbr = look().shading === "pbr";
		this.woundParts = pbr ? SHAPED_WOUND_PARTS : WOUND_PARTS;
		if (pbr) this.shaped(hero);
		else this.simple(hero);
		this.root.name = "hero";

		// Wounds: made now and kept out of sight, so showing one costs nothing.
		const gore = look().blood;
		const blood = gore.lit
			? asFighter(new THREE.MeshStandardNodeMaterial({ color: gore.stain, roughness: gore.roughness }), this.side)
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
		const m = asFighter(bodyMaterial(color, options), this.side);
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
		this.add("chest", chestDrum(b), primary);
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
		outline(belt, BODY_LINE, this.ink);

		const emblem = new THREE.Mesh(
			new THREE.PlaneGeometry(0.16 * b, 0.16 * b),
			new THREE.MeshBasicMaterial({ map: emblemTexture(hero.emblem, hero.accent, hero.secondary), transparent: true }),
		);
		emblem.position.set(0, 0.04, 0.2 * b * 0.68 * 0.93 + 0.004);
		this.parts.chest?.add(emblem);

		capsule("neck", 0.05 * b, 0.08, skin);
		// (In a hood, the face is in its shadow.)
		sphere("head", BODY.headRadius, hero.hood ? secondary : skin);
		// A cowl over all of the head but the jaw, with eye slits; or a hood over all of it but the face, in the scarf's cloth.
		const mask = new THREE.Mesh(
			headShell(BODY.headRadius * 1.04, hero.hood === true),
			hero.hood ? mat(hero.cape?.color ?? hero.secondary) : secondary,
		);
		this.parts.head?.add(mask);
		outline(mask, 0.006, this.ink);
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
		// (Colours authored for the comic look are muted for this one; the gritty look's own are used as they are.)
		const own = (c: number, mute = 1) => (g !== undefined ? c : muted(c, mute));
		const b = hero.bulk;
		const cut = SUIT_CUTS[hero.emblem];
		const rim = bodyRim();
		const primary = own(tone.primary);
		const second = own(tone.secondary);
		const trim = own(tone.accent, 0.6);
		const skinTone = own(tone.skin, 0.25);
		const suit = (spec: SuitSpec) => {
			const m = asFighter(suitMaterial(spec, this.wear, rim), this.side);
			this.materials.push(m);
			return m;
		};
		const thread = cut.topstitch ? blend(trim, primary, 0.25) : blend(primary, 0xd8d4c8, 0.22);
		const sewn = { color: thread, strength: cut.topstitch ? 0.9 : 0.6 };
		const leatherLayer = layer("leather", 2.5, [0.36, 0.62], 0.14, 0.14, 0.12);
		const gripLayer = layer("grip", 9, [0.75, 0.95], 0.7, 0.12, 0.45);
		const plateLayer = layer(cut.pad, cut.pad === "scale" ? 14 : 3, [0.28, 0.6], 0.6, 0.3, 0.45);
		// The suit: its cloth, panels down the sides, and plates where the hero has them.
		const body = suit({
			...plainSpec(primary, cut.cloth),
			sheen: cut.sheen,
			panel: { width: cut.panel, color: blend(second, primary, 0.18), layer: cut.panelLayer },
			pipe: { width: cut.pipe, color: trim },
			alt: {
				on: cut.plates,
				color: blend(shade(primary, 0.7), second, 0.25),
				layer: layer("scale", 16, [0.3, 0.55], 0.75, 0.3, 0.45),
				metalness: 0.12,
				raised: 0.0022,
				// (In rows to go with the stomach's blocks: see `absCarve`.)
				rows: 0.062,
				gap: 0.007,
			},
			stitch: sewn,
			worn: { roughness: 0.95, metalness: 0, amount: 1 },
			rips: 1,
			sweat: 1,
		});
		// Trunks and the neck: the trim's colour, in the suit's cloth.
		const trunks = suit({
			...plainSpec(second, cut.cloth),
			sheen: cut.sheen,
			stitch: sewn,
			worn: { roughness: 0.95, metalness: 0, amount: 1 },
			dirt: 1.1,
			rips: 0.8,
			sweat: 0.6,
		});
		// Gloves, gauntlets and boots: leather, with rubber grips (palms, a guard down the forearm, toe cap, heel).
		const leather = suit({
			...plainSpec(second, leatherLayer),
			metalness: 0.02,
			sheen: 0.06,
			alt: {
				on: true,
				color: shade(blend(second, 0x141414, 0.6), 0.9),
				layer: gripLayer,
				metalness: 0,
				raised: 0.0012,
				rows: 0,
				gap: 0,
			},
			stitch: { color: blend(second, 0xbdb6a6, 0.3), strength: 0.7 },
			worn: { roughness: 0.25, metalness: 0.02, amount: 1 },
			dirt: 1.15,
			rips: 0.3,
		});
		// The cowl: the same leather, a seam over the top.
		const cowl = suit({
			...plainSpec(second, leatherLayer),
			metalness: 0.02,
			sheen: 0.06,
			panel: { width: 0.004, color: second, layer: leatherLayer },
			stitch: { color: blend(second, 0xbdb6a6, 0.25), strength: 0.6 },
			worn: { roughness: 0.25, metalness: 0.02, amount: 1 },
			dirt: 1.1,
		});
		// Pads: plate (smooth or moulded) in the trim's colour, the paint rubbed through to metal.
		const armour = suit({
			...plainSpec(second, plateLayer),
			metalness: 0.25,
			worn: { roughness: 0.3, metalness: 0.85, amount: 1 },
			dirt: 0.9,
		});
		// Fittings (belt, buckle): a dull metal in the accent, scratched bright.
		const accent = suit({
			...plainSpec(trim, layer("plate", 4.8, [0.3, 0.6], 0.6, 0.3, 0.45)),
			metalness: 0.55,
			worn: { roughness: 0.22, metalness: 0.95, amount: 0.8 },
			dirt: 0.8,
		});
		const skin = suit({
			...plainSpec(skinTone, layer("rubber", 9, [0.45, 0.62], 0.25, 0.12, 0.1)),
			metalness: 0,
			dirt: 0.7,
			sweat: 1,
		});
		const sole = suit({
			...plainSpec(0x1c1c1b, layer("rubber", 6, [0.7, 0.95], 0.6, 0.2, 0.4)),
			rim: 0,
			dirt: 1.2,
		});

		const add = (
			name: string,
			geo: THREE.BufferGeometry,
			part: SuitPart,
			m: THREE.Material | THREE.Material[],
			side = 1,
		) => this.add(name, paintSuit(geo, part, b, side), m);
		const fitted = (geo: THREE.BufferGeometry, part: SuitPart, m: THREE.Material, side = 1) => {
			const mesh = new THREE.Mesh(paintSuit(geo, part, b, side), m);
			mesh.castShadow = true;
			return mesh;
		};

		add("chest", chestShape(b), "chest", body);
		add("abs", waistShape(b), "abs", body);
		add("pelvis", hipsShape(b), "hips", trunks);
		const belt = fitted(beltShape(b), "belt", accent);
		belt.position.y = 0.06;
		this.parts.pelvis?.add(belt);

		// The emblem: a badge on the chest, following its curve, its edge raised.
		const size = 0.15 * b;
		const emblem = new THREE.Mesh(
			emblemPatch(b, size, 0.05),
			asFighter(emblemMaterial(hero.emblem, trim, second), this.side),
		);
		emblem.name = "emblem";
		this.parts.chest?.add(emblem);

		add("neck", neckShape(b), "neck", trunks);
		// The head: a cowl over the skull, brow and eyes, the eyes lit white; the jaw bare.
		this.lens = asFighter(
			new THREE.MeshStandardNodeMaterial({
				color: EYE_WHITE,
				emissive: EYE_WHITE,
				emissiveIntensity: EYES_LIT,
				roughness: 0.2,
			}),
			this.side,
		);
		// (A hood is the scarf's cloth, hemmed round the face: see `HeroLook.hood`.)
		const scarf = own((g ? g.cape?.color : hero.cape?.color) ?? tone.secondary, 1.1);
		const hood = hero.hood
			? suit({
					...plainSpec(scarf, cut.cape),
					sheen: 0.2,
					panel: { width: 0.004, color: scarf, layer: cut.cape },
					alt: {
						on: true,
						color: shade(scarf, 0.82),
						layer: cut.cape,
						metalness: 0,
						raised: 0.0015,
						rows: 0,
						gap: 0,
					},
					stitch: { color: shade(scarf, 0.7), strength: 0.7 },
					worn: { roughness: 0.95, metalness: 0, amount: 0.6 },
					rips: 0.6,
				})
			: null;
		add(
			"head",
			headShape(hero.hood),
			hero.hood ? "hood" : "head",
			hood ? [cowl, skin, this.lens, hood] : [cowl, skin, this.lens],
		);

		for (const [s, side] of [
			["L", 1],
			["R", -1],
		] as const) {
			const shoulder = add(`shoulder${s}`, shoulderShape(b), "shoulder", body, side);
			shoulder.add(fitted(shoulderPad(b, side), "shoulderPad", armour, side));
			add(`upperArm${s}`, upperArmShape(b), "upperArm", body, side);
			const forearm = add(`forearm${s}`, forearmShape(b), "forearm", leather, side);
			// (The elbow is (forearm − 0.05) / 2 behind the forearm's middle; its point faces +z.)
			forearm.add(fitted(jointPad(0.054 * b, -(BODY.forearm - 0.05) / 2, 1), "elbowPad", armour, side));
			// (The thumb on the inside: +x is the body's left, so the right hand's is at +x.)
			add(`fist${s}`, gloveShape(b, -side), "fist", leather, side);
			add(`thigh${s}`, thighShape(b), "thigh", body, side);
			const shin = add(`shin${s}`, shinShape(b), "shin", [body, leather], side);
			// (The knee is half the shin above its middle; its front faces −z.)
			shin.add(fitted(jointPad(0.069 * b, -BODY.shin / 2, -1), "kneePad", armour, side));
			add(`foot${s}`, bootShape(b), "foot", [leather, sole], side);
		}
	}

	/** How worn the suit is, as a node (for what else they wear: the cape). */
	get wearNode(): THREE.Node<"float"> {
		return this.wear;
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
		if (SHADOWED.test(name)) plainShadow(mesh);
		mesh.name = name;
		this.parts[name] = mesh;
		this.root.add(mesh);
		// Inked round the edges, comic-book style.
		outline(mesh, BODY_LINE, this.ink);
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
