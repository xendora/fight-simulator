import * as THREE from "three/webgpu";
import { gaitOf, Holds, holdOf, kneelOn, newHold, tipOf } from "../anim/crowdActs";
import { BannerHeights } from "../anim/crowdBanners";
import { CrowdFeet, type Going, HIPS, newStance, SOLE } from "../anim/crowdFeet";
import { bothHands, films, gazeOf, lidsOf, mouthOf, NECK } from "../anim/crowdHeads";
import { FIGURE, type KeepOut, LimpBodies, POINT } from "../anim/limp";
import type { Terrain } from "../anim/terrain";
import { CROWD, HARM } from "../content/crowd";
import { slogansFor } from "../content/slogans";
import type { Crowd, Person } from "../sim/crowd";
import {
	BODY,
	flat,
	forearm,
	HAIRS,
	type Hair,
	hair,
	hand,
	head,
	LONG,
	type Long,
	PHONE,
	phone,
	SKIRT,
	shin,
	shoe,
	skirt,
	thigh,
	torso,
	upperArm,
	WEARS,
	type Wear,
} from "./crowdBodies";
import { addFabricAttributes, fabricMaterial, type Look, setFabric, setFace } from "./crowdMaterial";
import {
	alike,
	type Outfit,
	outfit,
	painted,
	phoneLook,
	type TeamColours,
	type TeamDress,
	toldApart,
} from "./crowdWardrobe";
import { type OpenWindow, PIECES, windowPieces } from "./crowdWindows";
import { bodyMaterial } from "./heroRig";
import { look, luminance, muted } from "./look";
import { ShadeView, shadePose } from "./shadeView";
import { plainShadow } from "./shadows";
import { applySurface } from "./surfaces";

/**
 * Everyone is drawn (they're part of the fight: any of them can be picked up): the street's people, those at
 * windows, and any shades (a survival wave's, with the street's people about).
 */
const MAX_CROWD = CROWD.count + CROWD.peepers + 16;
/** Banners held up at once (there are rarely more people with one than this). */
const MAX_BANNERS = 30;
/**
 * A banner's cloth, metres; the size of one slogan on the sheet they're all painted on, pixels; and how light a
 * cloth is (`luminance`) that has dark words on it.
 */
const BANNER = {
	width: 1.5,
	height: 0.75,
	cellW: 512,
	cellH: 256,
	columns: 4,
	sheetW: 2048,
	sheetH: 2560,
	/** Its letters: as tall as two lines of them can be, a line every so many of that, clear of the edge; squeezed no narrower than this. */
	letters: 118,
	line: 0.86,
	margin: 28,
	narrow: 0.62,
	pale: 0.3,
};

const SHIRTS = [0xd9534f, 0x3f7fbf, 0xe0a030, 0x4f9d69, 0x8e6bbf, 0xe8e4da, 0x2f3640, 0xd27d9b, 0x3aa6a0, 0xb5651d];
const TROUSERS = [0x2c3e50, 0x3b3b45, 0x5d4a3a, 0x1f2a44, 0x6b7280, 0x40513b];
const SKINS = [0xf1c9a5, 0xd9a07a, 0xb97a56, 0x8d5a3b, 0x6b4226];
const HAIR_COLOURS = [0x2a1c14, 0x14100c, 0x3a2a1c, 0x8a5a2b, 0xb08a4a, 0x6b6560, 0x1c1a1a];
/** What people wear, by how often: most a shirt or a jacket, some a coat, a dress or a hoodie. */
const WEAR_ODDS: readonly Wear[] = ["shirt", "shirt", "jacket", "jacket", "coat", "dress", "hoodie", "shirt", "jacket"];
/** And on their heads: hair, mostly; a cap or a beanie on some; nothing on a few. */
const HAIR_ODDS: readonly (Hair | null)[] = ["short", "short", "long", "short", "cap", "long", "beanie", null, "short"];
const SHOES = [0x1c1a18, 0x3a2a1c, 0x2a2c2e, 0xd8d4c8, 0x4a2a20];
/** A banner's paint in the gritty look: the cloth's colours muted, the lettering off-white. */
const GRITTY_BANNER = { mute: 0.9, light: "#cdc6b2", dark: "#18191b" };

/** What somebody is wearing this fight, picked by `look`, and their place in the meshes for it (-1: nothing on their head). */
interface Dressed {
	look: number;
	wear: Wear;
	torso: number;
	hair: Hair | null;
	hairAt: number;
	build: Build;
}
/** What somebody would wear, picked by `look`: in what they're made of (the gritty look), and their top as it's told from other people's. */
interface Worn {
	look: number;
	wear: Wear;
	hair: Hair | null;
	outfit: Outfit | null;
	top: Pick<Look, "fabric" | "pattern" | "color">;
}
const NO_TOP: Worn["top"] = { fabric: "cloth", pattern: 0, color: new THREE.Color(0) };
/** With somebody dressed the same already, they dress again: so many times at most, by a look so much further on. */
const AGAIN = { times: 60, by: 101 } as const;

/** The colour of somebody's shirt in the comic look: their side's, more often than not. */
const shirtOf = (look: number, side: Side | undefined): number =>
	side && look % 3 !== 0 ? muted(side.primary, 1.2) : (SHIRTS[look % SHIRTS.length] as number);

/** What's kept of each person's arms from frame to frame (see `swing`), and the share of the way they go in a second. */
const ARMS = ["torso", "armL", "armR", "out", "elbowL", "elbowR", "crossL", "crossR"] as const;
const ARMS_EASE = 17;

/** Where every joint of somebody is (in the world), and which way their body faces. */
interface Joints {
	pelvis: THREE.Vector3;
	neck: THREE.Vector3;
	head: THREE.Vector3;
	/** Left (+x of the body), up its spine, and forward. */
	side: THREE.Vector3;
	spine: THREE.Vector3;
	forward: THREE.Vector3;
	/** The way their head's turned. */
	facing: THREE.Quaternion;
	/** Left then right. */
	shoulder: [THREE.Vector3, THREE.Vector3];
	elbow: [THREE.Vector3, THREE.Vector3];
	wrist: [THREE.Vector3, THREE.Vector3];
	hip: [THREE.Vector3, THREE.Vector3];
	knee: [THREE.Vector3, THREE.Vector3];
	ankle: [THREE.Vector3, THREE.Vector3];
	/** The way each foot points, and up from its sole. */
	toe: [THREE.Vector3, THREE.Vector3];
	sole: [THREE.Vector3, THREE.Vector3];
}

const NOBODY: NonNullable<CrowdFrame["fight"]> = [];
const v3 = () => new THREE.Vector3();
const newJoints = (): Joints => ({
	pelvis: v3(),
	neck: v3(),
	head: v3(),
	side: v3(),
	spine: v3(),
	forward: v3(),
	facing: new THREE.Quaternion(),
	shoulder: [v3(), v3()],
	elbow: [v3(), v3()],
	wrist: [v3(), v3()],
	hip: [v3(), v3()],
	knee: [v3(), v3()],
	ankle: [v3(), v3()],
	toe: [v3(), v3()],
	sole: [v3(), v3()],
});

/** A hero, as far as a banner is concerned: their name and colours. */
export interface Side extends TeamColours {
	name: string;
}

interface Banner {
	cloth: THREE.Mesh;
	uv: THREE.BufferAttribute;
	/** Whose it is (their place in the crowd), or -1 when it's spare. */
	owner: number;
	/** In their hands this frame, and how far up they've got it (0 to 1). */
	held: boolean;
	rise: number;
	/** How big whoever has it is. */
	scale: number;
	/** Where it is (world): its origin half way between its owner's fists, its cloth over that. And where those are, left and right. */
	readonly frame: THREE.Matrix4;
	readonly fists: readonly [THREE.Vector3, THREE.Vector3];
}

/** A hand put to something (a pole, a phone, a sill): how much of the way it's there, where its wrist goes and the way its elbow does (in the whole body's frame), and which way its palm faces (see `Hold`). */
interface Grip {
	there: number;
	x: number;
	y: number;
	z: number;
	ex: number;
	ey: number;
	ez: number;
	palm: number;
}
const newGrip = (): Grip => ({ there: 0, x: 0, y: 0, z: 0, ex: 0, ey: -1, ez: 0, palm: 0 });

/** A part of somebody as it's drawn: its shape, which of the instances of that it is, and where it is (for tests). */
interface Drawn {
	part: string;
	shape: THREE.BufferGeometry;
	place: number;
	at: THREE.Matrix4;
}

/** A window somebody's leaning out of, as it's drawn: open, and whether its sash is there. */
interface Opened extends OpenWindow {
	at: number;
	open: boolean;
	sash: boolean;
}

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

/** Getting up hurt: the share of it that's getting from where they lie onto one knee (then they stand up from it). */
const KNEEL = 0.45;

/**
 * How a banner's held (for the standard figure, metres): where the two fists are, down and up (over the street, and in
 * front of them) and how far apart (each side); and how far under them its poles go. Its cloth hangs this far up, whoever
 * has it, just over their heads (and higher over a neighbour's: see `BannerHeights`).
 */
const HELD = {
	low: { y: 1.02, z: 0.27 },
	high: { y: 1.68, z: 0.15 },
	apart: 0.44,
	under: 0.16,
	cloth: 1.92,
} as const;
/**
 * Where the camera's going to be as a round starts, while it's still elsewhere: this far back from whoever it follows and to
 * the side of them, and this high (where the chase camera comes to rest at every place a round starts); or side-on, this far
 * off from the middle of the two of them.
 */
const CAMERA = { back: 5, side: 2.7, up: 4, off: 10 } as const;
/**
 * A banner comes down with the camera this near to it (metres), and goes up again once that's so far off, at this rate
 * (1/s): one right in front of it was all there was to see. And whoever it's all but inside isn't drawn at all: `body`.
 */
const BY_CAMERA = { down: 4, up: 5, rate: 6, body: 1.1 } as const;
/** The poles' tops: this far in from the cloth's corners. The cloth hangs this far in front of the fists, and of them. */
const TIED = { in: 0.02, before: 0.06, behind: 0.02 } as const;
/** A closed hand: shorter than an open one, and thicker. */
const FIST = { long: 0.62, thick: 2 } as const;
/** From the wrist to the middle of what's in the hand. */
const PALM = 0.05;

/** Filming: how far in front of the eyes the phone is, and how far under them. */
const FILMING = { away: 0.36, under: 0.045 } as const;

/**
 * Leaning out of a window, on arms folded on its sill (metres from the middle of that, for the standard figure). The hips
 * are this far under it and behind the wall's face, further back while they're inside, and the chest over that far: so they
 * come out through the wall at the sill, and nothing of them does under it. Cheering, they straighten up and come out a
 * little. How far round from the way out of it their body turns, and how far back their legs go; and where each wrist
 * is (left, right), and the way the elbows go.
 */
const SILL = {
	under: 0.03,
	behind: 0.18,
	inside: 0.18,
	lean: 0.85,
	up: { lean: 0.35, out: 0.05 },
	turned: 0.3,
	legs: -0.5,
	wrists: [
		{ x: 0.03, y: 0.05, z: 0.15 },
		{ x: -0.05, y: 0.045, z: 0.095 },
	],
	elbow: { x: 1, y: -0.2, z: 0 },
} as const;

/**
 * How somebody sits at the wheel of a car: no bigger than there's room for, leant back, their legs out in front of them;
 * each hand so far to its side of the middle of the wheel, and this side of it.
 */
const DRIVING = { size: 0.95, lean: -0.3, legs: 1.6, knees: 0.75, apart: 0.15, off: 0.05 };

/** How far a skirt's hem goes from square to it, to hang level (radians). */
const HEM = 0.6;

/** How broad and deep people are, and how thick their arms and legs, against the shapes as made: which goes by who they are. */
interface Build {
	wide: number;
	deep: number;
	limb: number;
}
const BUILDS: readonly Build[] = [
	{ wide: 1, deep: 1, limb: 1 },
	{ wide: 0.92, deep: 0.9, limb: 0.9 },
	{ wide: 1.08, deep: 1.2, limb: 1.1 },
	{ wide: 1.02, deep: 1, limb: 1.02 },
	{ wide: 0.94, deep: 0.95, limb: 0.93 },
];
const buildOf = (look: number): Build => BUILDS[Math.floor(look / 5) % BUILDS.length] as Build;

/** Is the camera all but inside somebody who's on their feet? */
const insideOf = (p: Readonly<Person>, eye: Readonly<{ x: number; y: number; z: number }>): boolean =>
	Math.hypot(p.x - eye.x, p.z - eye.z) < BY_CAMERA.body && eye.y < p.y + 2.1 * p.scale;

/** What the crowd's drawing needs from the rest of the frame. */
export interface CrowdFrame {
	/** Where the two fighters are, about chest high: what everybody's looking at. */
	fight?: readonly Readonly<{ x: number; y: number; z: number }>[];
	/**
	 * Where the camera is, once it's where it stays in a fight, and which of the two it's behind there (or that it's side-on,
	 * with the first of them on the left): the banners are held clear of each other from there.
	 */
	eye?: Readonly<{ x: number; y: number; z: number }> | null;
	behind?: 0 | 1 | "side";
	/**
	 * Where a film's camera is, and whether it has only just cut to there. Nobody shuffles about for it, as it's somewhere
	 * else in a moment; but whatever's right in front of it isn't in that shot at all.
	 */
	lens?: Readonly<{ x: number; y: number; z: number }> | null;
	cut?: boolean;
	/** Is this piece of a building still in its place, any window in it unbroken? */
	stands?: (chunk: number) => boolean;
	/** Where the fist is that has someone by the neck (their place in the crowd), if a fighter has them. */
	grip?: (k: number) => Readonly<{ x: number; y: number; z: number }> | null;
	/** Keeps limp bodies out of walls, cars and the rest. */
	keepOut?: KeepOut;
	/** Where whoever's in a car of theirs is. */
	wheel?: AtTheWheel | null;
}

/** At the wheel of a car: where that's drawn, and in it where their hips go, and the middle of the steering wheel. */
export interface AtTheWheel {
	car: Readonly<THREE.Matrix4>;
	seat: Readonly<{ x: number; y: number; z: number }>;
	wheel: Readonly<{ x: number; y: number; z: number }>;
}

/**
 * The crowd, drawn: people with joints (shoulders, elbows, knees), hands,
 * shoes, a head with a face, hair, and clothes of their own (a shirt, a
 * jacket, a coat, a dress, a hoodie: see `crowdBodies`). Each part is one
 * instanced mesh for the whole crowd (each kind of clothes and hair one for
 * those wearing it), so they cost a few draw calls however many there are. They stride as they walk, stand and
 * crane to watch a fight, cheer, hold banners up for their fighter, lean
 * out of windows, and run, each in one of a few ways. What they do about
 * whatever has frightened them is laid over all that (`holdOf` in
 * `src/anim/crowdActs.ts`).
 *
 * Knocked off their feet, thrown, held up by the neck or lying dead, they
 * go limp (`LimpBodies`): the simulation says where the body is, and their
 * head, arms and legs trail and flop from it, and lie however they land.
 * Someone who gets up eases from where they lay back into their stride;
 * hurt, they get up slowly, off one knee, and limp away bent over a hand
 * to where it hurts.
 *
 * Every slogan is painted once, on one sheet; a banner is a cloth showing
 * its owner's part of it, held clear of the ones round it (see
 * `BannerHeights`). Nothing is made while a fight is on.
 */
export class CrowdView {
	readonly group = new THREE.Group();
	private crowd: Crowd | null = null;
	private readonly torsos = new Map<Wear, THREE.InstancedMesh>();
	/** What hangs from the waist of a dress or a coat (its place in its mesh is its torso's). */
	private readonly skirts = new Map<Long, THREE.InstancedMesh>();
	private readonly heads: THREE.InstancedMesh;
	private readonly hairs = new Map<Hair, THREE.InstancedMesh>();
	/** Arms and legs, two to a person (left at 2i, right at 2i + 1). */
	private readonly uppers: THREE.InstancedMesh;
	private readonly fores: THREE.InstancedMesh;
	private readonly hands: THREE.InstancedMesh;
	private readonly thighs: THREE.InstancedMesh;
	private readonly shins: THREE.InstancedMesh;
	private readonly shoes: THREE.InstancedMesh;
	/** A phone for each person (at no size, but for whoever's filming), and every piece of the open windows. */
	private readonly phones: THREE.InstancedMesh;
	private readonly panes: THREE.InstancedMesh;
	private readonly opened: Opened[] = [];
	/** What each person is wearing this fight. */
	private readonly dressed: Dressed[] = [];
	/** Where someone's joints are, just worked out. */
	private readonly at = newJoints();
	private readonly banners: Banner[] = [];
	/** Which banner is whose, by their place in the crowd (-1: they've none). */
	private readonly bannerOf = new Int16Array(MAX_CROWD).fill(-1);
	private readonly heights = new BannerHeights(MAX_BANNERS);
	private readonly poles: THREE.InstancedMesh;
	private readonly sheet: THREE.CanvasTexture;
	/** The colour of any shades (see `Crowd.summon`). */
	shadeOf = 0x2a0a0c;
	/** Shades are drawn by a view of their own (`ShadeView`); the crowd's own parts of them are at no size. */
	private readonly shades = new ShadeView(MAX_CROWD);
	/** The heroes the sheet is painted for (it's painted again only when they change). */
	private painted = "";
	/** Whether they're drawn in what they're made of (the gritty look), or in flat colours. */
	private readonly gritty: boolean;
	private time = 0;
	/** Where whoever was just posed is, and the way their whole body's turned. */
	private readonly root = new THREE.Matrix4();
	private readonly way = new THREE.Quaternion();
	private readonly local = new THREE.Matrix4();
	private readonly m = new THREE.Matrix4();
	private readonly q = new THREE.Quaternion();
	private readonly e = new THREE.Euler();
	private readonly v = new THREE.Vector3();
	private readonly s = new THREE.Vector3();
	private readonly color = new THREE.Color();
	/** Everybody's limp body (in use only while they're off their feet). */
	private readonly limp = new LimpBodies(MAX_CROWD);
	/**
	 * The pose just worked out for somebody: how far each part swings, their arms spread, elbows and knees bent, and how
	 * far each forearm is folded in across the body.
	 */
	private readonly swing = {
		torso: 0,
		legL: 0,
		legR: 0,
		armL: 0,
		armR: 0,
		out: 0,
		elbowL: 0.2,
		elbowR: 0.2,
		kneeL: 0.05,
		kneeR: 0.05,
		crossL: 0,
		crossR: 0,
	};
	/** How each person's arms were last frame (every number of `swing` but the legs'), so none of them jumps from one thing to the next. */
	private readonly arms = new Float32Array(MAX_CROWD * ARMS.length);
	/** How far into a cheer each of them is, into filming it, and into putting a hand to their face: 0 to 1. Whether they've been posed at all, yet. */
	private readonly cheers = new Float32Array(MAX_CROWD);
	/** Whose banner the camera's right by (1), and how much of it is down for that. */
	private readonly close = new Uint8Array(MAX_CROWD);
	private readonly stowed = new Float32Array(MAX_CROWD);
	private readonly films = new Float32Array(MAX_CROWD);
	private readonly covers = new Float32Array(MAX_CROWD);
	private readonly posed = new Uint8Array(MAX_CROWD);
	/** Which way each head goes: turned, and bowed. And whoever was just posed's, with their build. */
	private readonly turns = new Float32Array(MAX_CROWD);
	private readonly nods = new Float32Array(MAX_CROWD);
	private readonly gaze = { turn: 0, nod: 0 };
	private readonly eyes = { x: 0, y: 0, z: 0 };
	private build: Build = BUILDS[0] as Build;
	/** What whoever was just posed has their hands to, and how closed those are. */
	private readonly grips: readonly [Grip, Grip] = [newGrip(), newGrip()];
	private readonly palms: [number, number] = [0, 0];
	private fist = 0;
	/** How far into a cheer they are. */
	private cheering = 0;
	/** How far up their phone is, whether it's in both hands, or in which (0 the left); and where it is, in the body's own frame. */
	private filming = 0;
	private filmedBy: 0 | 1 | 2 = 0;
	private readonly phoneAt = new THREE.Matrix4();
	private covering = 0;
	/** How open each mouth is, and that and the lids as each face was last sent. */
	private readonly mouths = new Float32Array(MAX_CROWD);
	private readonly faces = new Float32Array(MAX_CROWD * 2);
	/** Everybody's feet; where they have whoever was just posed (if they're on them), and what they stand on, how high. */
	private readonly feet = new CrowdFeet(MAX_CROWD);
	private readonly stance = newStance();
	private onFeet = false;
	/** Whether whoever's being drawn is up, or near it (not lying about, limp). */
	private level = false;
	private floor = 0;
	private readonly going: Going = { x: 0, z: 0, heading: 0, vx: 0, vz: 0, scale: 1, bad: -1, look: 0 };
	/** What everybody's doing about whatever has frightened them; how much of it whoever was just posed is at, and what. */
	private readonly holds = new Holds(MAX_CROWD);
	private held = 0;
	private readonly hold = newHold();
	/** That pose as the seven points of a limp body, and their left. */
	private readonly joints = new Float32Array(21);
	private readonly left = new THREE.Vector3();
	private readonly c = new THREE.Vector3();
	private readonly x = new THREE.Vector3();
	private readonly y = new THREE.Vector3();
	private readonly z = new THREE.Vector3();
	private readonly way2 = new THREE.Quaternion();
	private readonly pin = { x: 0, y: 0, z: 0 };
	private readonly holder = { x: 0, z: 0 };

	constructor() {
		this.group.name = "crowd";
		// One material for every part. In the comic look, white: each person's colours are instance colours. In the
		// gritty look, what each part of each person is made of (cloth, leather, skin, hair...) and its colours are
		// attributes of its instance (`crowdMaterial`).
		const gritty = look().shading === "pbr";
		this.gritty = gritty;
		const material = gritty ? fabricMaterial() : bodyMaterial(0xffffff, { roughness: 0.8, mute: 0 });
		const part = (geo: THREE.BufferGeometry, count: number): THREE.InstancedMesh => {
			if (gritty) addFabricAttributes(geo, count);
			const mesh = new THREE.InstancedMesh(geo, material, count);
			mesh.castShadow = true;
			mesh.frustumCulled = false;
			mesh.count = 0;
			this.group.add(mesh);
			return mesh;
		};
		for (const w of WEARS) this.torsos.set(w, part(torso(w), MAX_CROWD));
		for (const w of LONG) this.skirts.set(w, part(skirt(w), MAX_CROWD));
		this.heads = part(head(), MAX_CROWD);
		for (const h of HAIRS) this.hairs.set(h, part(hair(h), MAX_CROWD));
		this.uppers = part(upperArm(), MAX_CROWD * 2);
		this.fores = part(forearm(), MAX_CROWD * 2);
		this.hands = part(hand(), MAX_CROWD * 2);
		this.thighs = part(thigh(), MAX_CROWD * 2);
		this.shins = part(shin(), MAX_CROWD * 2);
		this.shoes = part(shoe(), MAX_CROWD * 2);
		for (const mesh of [...this.torsos.values(), ...this.skirts.values(), this.thighs, this.shins]) plainShadow(mesh);
		// (Neither of these is big enough to be missed from anyone's shadow.)
		this.phones = part(phone(), MAX_CROWD);
		this.panes = part(flat(), MAX_CROWD * 2);
		this.phones.castShadow = this.panes.castShadow = false;
		for (let i = 0; i < MAX_CROWD; i++) {
			if (gritty) setFabric(this.phones, i, phoneLook());
			else this.phones.setColorAt(i, this.color.setHex(0x14171b));
		}

		// Banners: every slogan on one sheet, and a cloth for each banner that shows its part of it.
		const canvas = document.createElement("canvas");
		canvas.width = BANNER.sheetW;
		canvas.height = BANNER.sheetH;
		this.sheet = new THREE.CanvasTexture(canvas);
		this.sheet.colorSpace = THREE.SRGBColorSpace;
		this.sheet.anisotropy = 4;
		// (Comic: flat, as painted. Gritty: lit cloth, one material for every banner.)
		let cloth: THREE.Material;
		if (gritty) {
			const lit = new THREE.MeshStandardNodeMaterial({ map: this.sheet, roughness: 0.85, metalness: 0 });
			// (A banner's texture coordinates are the sheet's: about 6.7 m of cloth to one across it.)
			applySurface(lit, "cloth", {
				mapping: "uv",
				tile: 6.7 * 4,
				roughness: [0.72, 0.95],
				relief: 0.4,
				variation: 0.3,
			});
			cloth = lit;
		} else {
			cloth = new THREE.MeshBasicMaterial({ map: this.sheet });
		}
		const w = BANNER.width / 2;
		const h = BANNER.height;
		for (let i = 0; i < MAX_BANNERS; i++) {
			const geo = new THREE.BufferGeometry();
			// Two faces, back to back, so it reads the right way round from either side.
			geo.setAttribute(
				"position",
				new THREE.BufferAttribute(
					new Float32Array([-w, 0, 0, w, 0, 0, w, h, 0, -w, h, 0, w, 0, 0, -w, 0, 0, -w, h, 0, w, h, 0]),
					3,
				),
			);
			// (Facing out of each side, for the light.)
			geo.setAttribute(
				"normal",
				new THREE.BufferAttribute(
					new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]),
					3,
				),
			);
			const uv = new THREE.BufferAttribute(new Float32Array(16), 2);
			uv.setUsage(THREE.DynamicDrawUsage);
			geo.setAttribute("uv", uv);
			geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
			const mesh = new THREE.Mesh(geo, cloth);
			mesh.frustumCulled = false;
			mesh.visible = false;
			mesh.matrixAutoUpdate = false;
			this.group.add(mesh);
			this.banners.push({
				cloth: mesh,
				uv,
				owner: -1,
				held: false,
				rise: 0,
				scale: 1,
				frame: new THREE.Matrix4(),
				fists: [v3(), v3()],
			});
		}
		// Their poles: two a banner, all one mesh.
		this.poles = new THREE.InstancedMesh(
			new THREE.CylinderGeometry(0.016, 0.016, 1, 6),
			new THREE.MeshStandardMaterial({ color: 0x6b5236, roughness: 0.8 }),
			MAX_BANNERS * 2,
		);
		this.m.makeScale(0, 0, 0);
		for (let i = 0; i < MAX_BANNERS * 2; i++) this.poles.setMatrixAt(i, this.m);
		this.poles.frustumCulled = false;
		this.poles.castShadow = true;
		this.group.add(this.poles);
		this.group.add(this.shades.group);
	}

	/** Paint every slogan of both heroes onto the sheet: each on cloth of its side's colours. */
	private paint(sides: readonly TeamDress<Side>[]): void {
		const key = sides.map((s) => `${s.name}:${s.primary}:${s.accent}:${s.turned}`).join("|");
		if (key === this.painted) return;
		this.painted = key;
		const g = (this.sheet.image as HTMLCanvasElement).getContext("2d") as CanvasRenderingContext2D;
		g.clearRect(0, 0, BANNER.sheetW, BANNER.sheetH);
		g.textAlign = "center";
		g.textBaseline = "middle";
		const gritty = look().shading === "pbr";
		const tint = (c: number) => (gritty ? muted(c, GRITTY_BANNER.mute) : c);
		const light = gritty ? GRITTY_BANNER.light : "#fff8e7";
		const dark = gritty ? GRITTY_BANNER.dark : "#14161b";
		g.lineJoin = "round";
		for (const [side, hero] of sides.entries()) {
			const slogans = slogansFor(hero.name, sides[1 - side]?.name);
			for (let n = 0; n < CROWD.slogans; n++) {
				const cell = side * CROWD.slogans + n;
				const x = (cell % BANNER.columns) * BANNER.cellW;
				const y = Math.floor(cell / BANNER.columns) * BANNER.cellH;
				// The cloth: the side's colour (every third the other way about, if that's still plainly theirs), a stitched edge.
				const flip = hero.turned && n % 3 === 1;
				const cloth = tint(flip ? hero.accent : hero.primary);
				g.fillStyle = hex(cloth);
				g.fillRect(x, y, BANNER.cellW, BANNER.cellH);
				g.strokeStyle = hex(tint(flip ? hero.primary : hero.accent));
				g.lineWidth = 10;
				g.strokeRect(x + 9, y + 9, BANNER.cellW - 18, BANNER.cellH - 18);
				// The words: two lines, as big as fit, hand-painted and not quite straight; dark on a pale cloth, pale on a dark one.
				// (Too wide, they're squeezed first, and only then smaller: tall narrow letters are read from further off.)
				const pale = luminance(cloth) > BANNER.pale;
				const lines = (slogans[n % slogans.length] as string).split("\n");
				const font = (size: number) => `900 ${size}px Impact, "Arial Black", sans-serif`;
				let size = BANNER.letters;
				g.font = font(size);
				const fit = (BANNER.cellW - BANNER.margin * 2) / Math.max(...lines.map((line) => g.measureText(line).width));
				const squeeze = Math.max(BANNER.narrow, Math.min(1, fit));
				if (fit < squeeze) size = Math.floor((size * fit) / squeeze);
				g.font = font(size);
				g.save();
				g.translate(x + BANNER.cellW / 2, y + BANNER.cellH / 2 + 4);
				g.rotate(((n % 5) - 2) * 0.012);
				g.scale(squeeze, 1);
				g.lineWidth = Math.max(5, size * 0.12);
				g.strokeStyle = pale ? light : dark;
				g.fillStyle = pale ? dark : light;
				for (const [at, line] of lines.entries()) {
					const down = (at - (lines.length - 1) / 2) * size * BANNER.line;
					g.strokeText(line, 0, down);
					g.fillText(line, 0, down);
				}
				g.restore();
			}
		}
		this.sheet.needsUpdate = true;
	}

	/**
	 * Draw this crowd from now on (a new fight's). Their clothes are theirs
	 * for the fight, and so are their banners: `heroes` are the two they
	 * might be for, in whichever of their colours tell the two sides apart.
	 * `windowAt`: the window over a piece of a building, open (see
	 * `openWindow`), for those who watch from one.
	 */
	bind(
		crowd: Crowd | null,
		heroes: readonly Side[] = [],
		windowAt: (chunk: number) => OpenWindow | null = () => null,
	): void {
		this.crowd = crowd;
		this.group.visible = crowd !== null;
		this.limp.reset();
		this.holds.reset();
		this.feet.reset();
		for (const b of this.banners) {
			b.owner = -1;
			b.held = false;
			b.cloth.visible = false;
		}
		this.bannerOf.fill(-1);
		this.heights.reset();
		const { cheers, films, covers, posed, turns, nods, mouths, faces, close, stowed } = this;
		for (const each of [cheers, films, covers, posed, turns, nods, mouths, faces, close, stowed]) each.fill(0);
		this.opened.length = 0;
		this.panes.count = 0;
		this.shades.bind(crowd, this.shadeOf);
		if (!crowd) return;
		const sides = toldApart(heroes);
		this.paint(sides);
		// What everybody's wearing (by their look: the same each time they're seen), and their places for it.
		const wearing = new Map<Wear, number>(WEARS.map((w) => [w, 0]));
		const onHeads = new Map<Hair, number>(HAIRS.map((h) => [h, 0]));
		this.dressed.length = 0;
		const worn: Worn[] = [];
		const outfits: (Outfit | null)[] = [];
		for (const [i, p] of crowd.people.entries()) {
			if (i >= MAX_CROWD) break;
			const shade = p.shade >= 0;
			let own: Worn = { look: p.look, wear: "shirt", hair: null, outfit: null, top: NO_TOP };
			// (Nobody's anybody's double: they'd dress again.)
			for (let n = 0; !shade && n < AGAIN.times; n++) {
				own = this.wornBy(p.look + n * AGAIN.by, sides[p.fan]);
				if (!worn.some((o) => o.wear === own.wear && o.hair === own.hair && alike(o.top, own.top))) break;
			}
			if (!shade) worn.push(own);
			outfits.push(own.outfit);
			const { look: by, wear, hair: top } = own;
			const slot = wearing.get(wear) as number;
			wearing.set(wear, slot + 1);
			const hairAt = top ? (onHeads.get(top) as number) : -1;
			if (top) onHeads.set(top, hairAt + 1);
			this.dressed.push({
				look: by,
				wear,
				torso: slot,
				hair: top,
				hairAt,
				build: shade ? (BUILDS[0] as Build) : buildOf(p.look),
			});
		}
		for (const [w, n] of wearing) {
			(this.torsos.get(w) as THREE.InstancedMesh).count = n;
			const below = this.skirts.get(w as Long);
			if (below) below.count = n;
		}
		for (const [h, n] of onHeads) (this.hairs.get(h) as THREE.InstancedMesh).count = n;
		let next = 0;
		for (const [i, p] of crowd.people.entries()) {
			if (i >= MAX_CROWD) break;
			const d = this.dressed[i] as Dressed;
			if (p.shade >= 0) {
				// A shade: drawn by `ShadeView`, and nothing of it by the crowd's own parts.
				this.vanish(i);
				continue;
			}
			// (Those on a side wear its colour, more often than not.)
			const side = sides[p.fan];
			const o = outfits[i];
			if (o) this.dress(i, d, o);
			else this.colour(i, d, side);
			const over = p.perch >= 0 ? windowAt(p.perch) : null;
			if (over && (this.opened.length + 1) * PIECES <= MAX_CROWD * 2) this.openUp(i, over);
			// Whoever's on a side has a banner (as far as the banners go round).
			const banner = side ? this.banners[next] : undefined;
			if (banner && p.perch < 0) {
				next++;
				banner.owner = i;
				this.bannerOf[i] = this.banners.indexOf(banner);
				const cell = p.fan * CROWD.slogans + (p.slogan % CROWD.slogans);
				const u0 = ((cell % BANNER.columns) * BANNER.cellW) / BANNER.sheetW;
				const u1 = u0 + BANNER.cellW / BANNER.sheetW;
				const v1 = 1 - (Math.floor(cell / BANNER.columns) * BANNER.cellH) / BANNER.sheetH;
				const v0 = v1 - BANNER.cellH / BANNER.sheetH;
				// (The second face is the first seen from behind: its left is the other's right.)
				banner.uv.array.set([u0, v0, u1, v0, u1, v1, u0, v1, u0, v0, u1, v0, u1, v1, u0, v1]);
				banner.uv.needsUpdate = true;
			}
		}
		for (const mesh of [...this.meshes(), this.panes]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
	}

	/** What somebody who dresses by `look` wears. */
	private wornBy(look: number, side: Side | undefined): Worn {
		const wear = WEAR_ODDS[look % WEAR_ODDS.length] as Wear;
		const top = HAIR_ODDS[Math.floor(look / 7) % HAIR_ODDS.length] ?? null;
		const o = this.gritty ? outfit(look, wear, top, side) : null;
		const plain = { ...NO_TOP, color: new THREE.Color(shirtOf(look, side)) };
		return { look, wear, hair: top, outfit: o, top: o ? o.top : plain };
	}

	/** Somebody's window, open: every piece of it in its place on the wall. */
	private openUp(at: number, over: OpenWindow): void {
		const first = this.opened.length * PIECES;
		this.opened.push({ ...over, at, open: true, sash: true });
		this.panes.count = first + PIECES;
		this.placeWindow(this.opened.length - 1);
		for (const [n, piece] of windowPieces(over).entries()) {
			if (this.gritty) setFabric(this.panes, first + n, painted(piece.color));
			else this.panes.setColorAt(first + n, this.color.setHex(piece.color));
		}
	}

	/** An open window's pieces on its wall, as much of it as is still there. */
	private placeWindow(n: number): void {
		const w = this.opened[n] as Opened;
		const [sin, cos] = [Math.sin(w.facing), Math.cos(w.facing)];
		this.q.setFromAxisAngle(this.y.set(0, 1, 0), w.facing);
		for (const [k, piece] of windowPieces(w).entries()) {
			const there = k === 0 ? w.open : w.open && w.sash;
			this.v.set(w.x + cos * piece.x + sin * piece.off, w.y + piece.y, w.z - sin * piece.x + cos * piece.off);
			this.m.compose(this.v, this.q, there ? this.s.set(piece.w, piece.h, 1) : this.s.set(0, 0, 0));
			this.panes.setMatrixAt(n * PIECES + k, this.m);
		}
		this.panes.instanceMatrix.needsUpdate = true;
	}

	/** Somebody's colours, in the comic look: flat. */
	private colour(i: number, d: Dressed, side: Side | undefined): void {
		const pick = (from: number[], salt: number) => from[(d.look + salt * 7) % from.length] as number;
		const shirt = shirtOf(d.look, side);
		const trousers = pick(TROUSERS, 2);
		const skin = muted(pick(SKINS, 1), 0.25);
		const hairColour = muted(pick(HAIR_COLOURS, 3), 0.2);
		const shoeColour = muted(pick(SHOES, 4), 0.3);
		(this.torsos.get(d.wear) as THREE.InstancedMesh).setColorAt(d.torso, this.color.setHex(shirt));
		this.skirts.get(d.wear as Long)?.setColorAt(d.torso, this.color);
		this.heads.setColorAt(i, this.color.setHex(skin));
		// (A cap or a beanie is cloth: their shirt's colour, darker, or the trousers'.)
		const onHead = d.hair === "cap" || d.hair === "beanie" ? (d.look % 2 ? trousers : shirt) : hairColour;
		if (d.hair) (this.hairs.get(d.hair) as THREE.InstancedMesh).setColorAt(d.hairAt, this.color.setHex(onHead));
		// (Sleeves: half of those in a shirt wear short ones. Under a dress, bare legs.)
		const long = d.wear !== "shirt" || d.look % 2 === 1;
		const legs = d.wear === "dress" ? skin : trousers;
		for (const k of [i * 2, i * 2 + 1]) {
			this.uppers.setColorAt(k, this.color.setHex(shirt));
			this.fores.setColorAt(k, this.color.setHex(long ? shirt : skin));
			this.hands.setColorAt(k, this.color.setHex(skin));
			this.thighs.setColorAt(k, this.color.setHex(legs));
			this.shins.setColorAt(k, this.color.setHex(legs));
			this.shoes.setColorAt(k, this.color.setHex(shoeColour));
		}
	}

	/** Somebody's every part made of what they're wearing (the gritty look). */
	private dress(i: number, d: Dressed, o: Outfit): void {
		setFabric(this.torsos.get(d.wear) as THREE.InstancedMesh, d.torso, o.top);
		const below = this.skirts.get(d.wear as Long);
		if (below) setFabric(below, d.torso, o.top);
		setFabric(this.heads, i, o.face);
		if (d.hair && o.hair) setFabric(this.hairs.get(d.hair) as THREE.InstancedMesh, d.hairAt, o.hair);
		const both = (mesh: THREE.InstancedMesh, l: Look) => {
			setFabric(mesh, i * 2, l);
			setFabric(mesh, i * 2 + 1, l);
		};
		both(this.uppers, o.sleeve);
		both(this.fores, o.fore);
		both(this.hands, o.hand);
		both(this.thighs, o.legs);
		both(this.shins, o.legs);
		both(this.shoes, o.shoe);
	}

	/** Every mesh a person is drawn with. */
	private meshes(): THREE.InstancedMesh[] {
		return [
			...this.torsos.values(),
			...this.skirts.values(),
			this.heads,
			...this.hairs.values(),
			this.uppers,
			this.fores,
			this.hands,
			this.thighs,
			this.shins,
			this.shoes,
		];
	}

	/** Show every banner (or put away the ones not held up): for warming up. */
	showExtras(on: boolean): void {
		for (const b of this.banners) if (on) b.cloth.visible = true;
		if (!on) this.placeBanners();
		this.shades.showExtras(on);
	}

	/** Everything somebody's drawn as just now, and what they're holding (for tests). */
	drawn(i: number): Drawn[] {
		const out: Drawn[] = [];
		const add = (part: string, mesh: THREE.InstancedMesh | undefined, k: number) => {
			if (!mesh) return;
			const at = new THREE.Matrix4();
			mesh.getMatrixAt(k, at);
			out.push({ part, shape: mesh.geometry, place: k, at });
		};
		const d = this.dressed[i] as Dressed;
		add("torso", this.torsos.get(d.wear), d.torso);
		add("skirt", this.skirts.get(d.wear as Long), d.torso);
		add("head", this.heads, i);
		if (d.hair) add("hair", this.hairs.get(d.hair), d.hairAt);
		for (const k of [i * 2, i * 2 + 1]) {
			add("upper arm", this.uppers, k);
			add("forearm", this.fores, k);
			add("hand", this.hands, k);
			add("thigh", this.thighs, k);
			add("shin", this.shins, k);
			add("shoe", this.shoes, k);
		}
		add("phone", this.phones, i);
		const which = this.bannerOf[i] as number;
		const banner = this.banners[which];
		if (banner?.cloth.visible) {
			out.push({ part: "cloth", shape: banner.cloth.geometry, place: 0, at: banner.cloth.matrix.clone() });
			for (const k of [0, 1]) add("pole", this.poles, which * 2 + k);
		}
		return out;
	}

	/** How many banners are up (for tests). */
	get bannersUp(): number {
		return this.banners.filter((b) => b.cloth.visible).length;
	}

	/**
	 * Pose everybody as they are now.
	 * @param dt seconds since the last frame (for what sways and waves by itself, and for limp bodies)
	 */
	update(terrain: Terrain | null = null, dt = 1 / 60, frame: Readonly<CrowdFrame> = {}): void {
		const crowd = this.crowd;
		if (!crowd) return;
		this.time += dt;
		const n = Math.min(crowd.people.length, MAX_CROWD);
		const ground = terrain ? (x: number, z: number, r: number) => terrain.underBall(x, z, r) : undefined;
		const levels = terrain?.levels ?? null;
		for (let i = 0; i < n; i++) {
			const p = crowd.people[i] as Person;
			if (p.mood === "away" || (p.shade >= 0 && p.left < 0)) {
				// (A shade that isn't there.)
				if (this.limp.active(i)) this.limp.end(i);
				this.vanish(i);
				continue;
			}
			if (p.mood === "drive") {
				if (frame.wheel) this.drives(i, p, frame.wheel, dt, frame);
				else this.vanish(i);
				continue;
			}
			const onStreet = p.mood !== "held" && p.mood !== "peep";
			const camera = frame.lens ?? frame.eye;
			if (camera && onStreet && !this.limp.active(i) && p.y < 0.1 && insideOf(p, camera)) {
				this.vanish(i);
				continue;
			}
			this.build = (this.dressed[i] as Dressed).build;
			this.going.levels = levels;
			this.going.level = levels?.glide(p.x, p.z) ?? 0;
			this.pose(i, p, terrain && onStreet ? terrain.settle(p.x, p.z, p.y) : 0, dt, frame);
			if (this.gritty && p.shade < 0) this.face(i, p, dt);
			const limp = p.mood === "fly" || p.mood === "down" || p.mood === "dead" || p.mood === "held";
			if (!limp && !this.limp.active(i)) {
				this.stand(i);
				continue;
			}
			this.filming = 0;
			this.jointsOf();
			if (!limp) {
				// Getting up: from where they lay into their stride (hurt, onto a knee first).
				if (this.limp.rise(i, this.joints, this.left, dt, p.hurt ? HARM.rise * KNEEL : undefined)) {
					this.stand(i);
					continue;
				}
			} else {
				if (!this.limp.active(i)) this.limp.begin(i, this.joints, this.left, { x: p.vx, y: p.vy, z: p.vz }, p.scale);
				this.flop(i, p, dt, frame, ground, terrain?.settleHard(p.x, p.z, p.y) ?? 0);
			}
			this.sprawl(i, p.scale);
		}
		this.heads.count = this.phones.count = n;
		for (const limb of [this.uppers, this.fores, this.hands, this.thighs, this.shins, this.shoes]) limb.count = n * 2;
		for (const mesh of this.meshes()) mesh.instanceMatrix.needsUpdate = true;
		this.phones.instanceMatrix.needsUpdate = true;
		this.raiseBanners(frame, dt);
		this.placeBanners();
		for (const [k, w] of this.opened.entries()) {
			// (Broken, there's no window; and nobody goes on standing at it: see `Crowd.fall`.)
			const open = frame.stands?.(w.chunk) ?? true;
			const sash = frame.stands?.(w.above) ?? true;
			if (open === w.open && sash === w.sash) continue;
			w.open = open;
			w.sash = sash;
			this.placeWindow(k);
		}
		this.shades.update(crowd, dt, terrain);
	}

	/** Somebody at the wheel of their car. */
	private drives(i: number, p: Person, at: Readonly<AtTheWheel>, dt: number, frame: Readonly<CrowdFrame>): void {
		const { size, lean, legs, knees, apart, off } = DRIVING;
		this.build = (this.dressed[i] as Dressed).build;
		this.held = this.fist = this.filming = this.covering = this.cheering = 0;
		this.onFeet = false;
		const s = Math.min(p.scale, size);
		const { seat, wheel } = at;
		this.local.makeScale(s, s, s).setPosition(seat.x, seat.y - FIGURE.hip * s, seat.z);
		this.root.multiplyMatrices(at.car as THREE.Matrix4, this.local);
		this.way.setFromRotationMatrix(at.car as THREE.Matrix4);
		const w = this.swing;
		Object.assign(w, { torso: lean, legL: legs, legR: legs, kneeL: knees, kneeR: knees });
		Object.assign(w, { armL: 0.8, armR: 0.8, out: 0.1, elbowL: 0.6, elbowR: 0.6, crossL: 0, crossR: 0 });
		for (const k of [0, 1] as const) {
			const sign = k === 0 ? 1 : -1;
			this.z.set(
				(wheel.x - seat.x) / s + sign * apart,
				FIGURE.hip + (wheel.y - seat.y) / s,
				(wheel.z - seat.z) / s - off,
			);
			grasp(this.grips[k], this.z, sign * 0.8, -1, -0.2, 0);
			this.grips[k].there = 1;
		}
		this.fist = 1;
		// (Parked, they've their eyes on the fight; under way, on the road.)
		this.lookOut(i, p, p.heading, dt, frame, this.posed[i] === 0);
		if (this.gritty) this.face(i, p, dt);
		this.stand(i);
		// (Out of it, they start afresh.)
		this.posed[i] = 0;
	}

	/** Their face, as they are: how open their mouth is, and their lids (sent only when they've changed). */
	private face(i: number, p: Person, dt: number): void {
		const was = this.mouths[i] as number;
		const mouth = was + (mouthOf(p, this.time + i * 1.7) - was) * (1 - Math.exp(-16 * dt));
		this.mouths[i] = mouth;
		const lids = lidsOf(p, this.time);
		if (Math.abs(mouth - (this.faces[i * 2] as number)) < 0.02 && lids === this.faces[i * 2 + 1]) return;
		this.faces[i * 2] = mouth;
		this.faces[i * 2 + 1] = lids;
		setFace(this.heads, i, mouth, lids);
	}

	/** Nothing of them to be seen. */
	private vanish(i: number): void {
		this.m.makeScale(0, 0, 0);
		const d = this.dressed[i];
		if (d) {
			this.torsos.get(d.wear)?.setMatrixAt(d.torso, this.m);
			this.skirts.get(d.wear as Long)?.setMatrixAt(d.torso, this.m);
			if (d.hair) this.hairs.get(d.hair)?.setMatrixAt(d.hairAt, this.m);
		}
		this.posed[i] = 0;
		this.phones.setMatrixAt(i, this.m);
		this.heads.setMatrixAt(i, this.m);
		for (const limb of [this.uppers, this.fores, this.hands, this.thighs, this.shins, this.shoes]) {
			limb.setMatrixAt(i * 2, this.m);
			limb.setMatrixAt(i * 2 + 1, this.m);
		}
		this.shades.hide(i);
	}

	/** Is somebody limp just now (for tests)? */
	isLimp(i: number): boolean {
		return this.limp.active(i);
	}

	/** A limp body, a frame on: held where the simulation has it (`low`: and the ground there), the rest of it following. */
	private flop(
		i: number,
		p: Person,
		dt: number,
		frame: Readonly<CrowdFrame>,
		ground: ((x: number, z: number, radius: number) => number) | undefined,
		low: number,
	): void {
		const s = p.scale;
		const pin = this.pin;
		pin.x = p.x;
		pin.z = p.z;
		if (p.mood === "held" && p.gripped) {
			// In a fist, by the neck: they hang from it, clutch at the arm and kick.
			const fist = frame.grip?.(i);
			pin.y = p.y + (FIGURE.hip + FIGURE.spine) * s;
			if (fist) {
				pin.x = fist.x;
				pin.y = fist.y;
				pin.z = fist.z;
			}
			this.holder.x = Math.sin(p.heading);
			this.holder.z = Math.cos(p.heading);
			this.limp.step(i, dt, { pin: "neck", at: pin, ground, keepOut: frame.keepOut, holder: this.holder });
			return;
		}
		// Dead, and come to rest: there they lie.
		if (p.mood === "dead" && this.limp.atRest(i)) return;
		if (p.mood === "held") {
			// Thrown: the simulation has their middle.
			pin.y = p.y + 0.85;
		} else {
			// In the air or on the ground: their hips come down from standing height as they go over.
			const over = Math.min(1, p.tumble / (Math.PI / 2));
			const lift = FIGURE.hip + ((FIGURE.radius[POINT.pelvis] as number) - FIGURE.hip) * over;
			pin.y = p.y + lift * s + low;
		}
		this.limp.step(i, dt, { pin: "pelvis", at: pin, ground, keepOut: frame.keepOut });
	}

	/** The pose just worked out (see `pose`), as the seven points of a limp body. */
	private jointsOf(): void {
		const j = this.standing(this.at);
		const put = (k: number, v: THREE.Vector3) => {
			this.joints[k * 3] = v.x;
			this.joints[k * 3 + 1] = v.y;
			this.joints[k * 3 + 2] = v.z;
		};
		put(POINT.pelvis, j.pelvis);
		put(POINT.neck, j.neck);
		put(POINT.head, j.head);
		put(POINT.handL, j.wrist[0]);
		put(POINT.handR, j.wrist[1]);
		put(POINT.footL, j.ankle[0]);
		put(POINT.footR, j.ankle[1]);
		this.left.copy(j.side);
	}

	/**
	 * Draw somebody from their limp body: its seven points, the shoulders and hips from where the body lies, and
	 * each elbow and knee where the arm or leg, its two parts their own lengths, bends to reach its end (an elbow
	 * back, a knee forward).
	 */
	private sprawl(i: number, s: number): void {
		const limp = this.limp;
		const j = this.at;
		const point = (k: number, out: THREE.Vector3) => out.fromArray(limp.points, (i * 7 + k) * 3);
		point(POINT.pelvis, j.pelvis);
		point(POINT.neck, j.neck);
		point(POINT.head, j.head);
		j.spine.subVectors(j.neck, j.pelvis);
		if (j.spine.lengthSq() < 1e-8) j.spine.set(0, 1, 0);
		j.spine.normalize();
		j.side.fromArray(limp.side, i * 3);
		j.side.addScaledVector(j.spine, -j.side.dot(j.spine));
		if (j.side.lengthSq() < 1e-6) j.side.set(j.spine.z, 0, -j.spine.x);
		if (j.side.lengthSq() < 1e-6) j.side.set(1, 0, 0);
		j.side.normalize();
		j.forward.crossVectors(j.side, j.spine);
		j.facing.setFromRotationMatrix(this.m.makeBasis(j.side, j.spine, j.forward));
		for (const k of [0, 1] as const) {
			const sign = k === 0 ? 1 : -1;
			j.shoulder[k]
				.copy(j.neck)
				.addScaledVector(j.spine, -FIGURE.shoulderDrop * s)
				.addScaledVector(j.side, sign * BODY.shoulderX * this.build.wide * s);
			j.hip[k].copy(j.pelvis).addScaledVector(j.side, sign * FIGURE.hipHalf * s);
			point(k === 0 ? POINT.handL : POINT.handR, j.wrist[k]);
			point(k === 0 ? POINT.footL : POINT.footR, j.ankle[k]);
			bend(j.shoulder[k], j.wrist[k], BODY.upperArm * s, BODY.forearm * s, this.y.copy(j.forward).negate(), j.elbow[k]);
			bend(j.hip[k], j.ankle[k], BODY.thigh * s, BODY.shin * s, j.forward, j.knee[k]);
			footOf(j, k);
		}
		this.fist = this.palms[0] = this.palms[1] = 0;
		this.level = false;
		this.draw(i, j, s);
	}

	/**
	 * Somebody's joints as they stand (see `pose`): the body where `root` has it (its upper half leant by the
	 * torso's swing), each arm and leg swung and its elbow or knee bent as `swing` says; and as much of what they're
	 * doing about a fright (`hold`) laid over that as they're at it (`held`). On their feet, those are where `stance` has
	 * them, and each knee bends to reach.
	 */
	private standing(j: Joints): Joints {
		const w = this.swing;
		const { hold, held } = this;
		const lean = w.torso + (hold.lean - w.torso) * held;
		const r = this.root;
		// (In the body's own frame first: x its left, y up, z forward.)
		const up = this.y.set(0, Math.cos(lean), Math.sin(lean));
		j.pelvis.set(0, (this.onFeet ? this.stance.hips : FIGURE.hip) - hold.down * held, -hold.back * held);
		j.neck.copy(j.pelvis).addScaledVector(up, FIGURE.spine);
		j.head.copy(j.neck).addScaledVector(up, FIGURE.neck);
		if (this.covering > 0) this.cover(j);
		if (this.filming > 0) this.film(j);
		const leant = this.q.setFromAxisAngle(this.x.set(1, 0, 0), lean);
		const arms = [
			[w.armL, w.out, w.elbowL, w.crossL],
			[w.armR, -w.out, w.elbowR, w.crossR],
		] as const;
		const legs = [
			[w.legL, w.kneeL],
			[w.legR, w.kneeR],
		] as const;
		for (const k of [0, 1] as const) {
			const sign = k === 0 ? 1 : -1;
			const [swing, out, elbow, cross] = arms[k];
			j.shoulder[k]
				.copy(j.neck)
				.addScaledVector(up, -FIGURE.shoulderDrop)
				.add(this.z.set(sign * BODY.shoulderX * this.build.wide, 0, 0).applyQuaternion(leant));
			const upper = this.z
				.set(0, -1, 0)
				.applyEuler(this.e.set(-swing, 0, out, "XYZ"))
				.applyQuaternion(leant);
			j.elbow[k].copy(j.shoulder[k]).addScaledVector(upper, BODY.upperArm);
			const fore = this.z.set(0, -1, 0).applyEuler(this.e.set(-(swing + elbow), 0, out * 0.6, "XYZ"));
			if (cross > 0) fore.setX(fore.x - sign * cross).normalize();
			fore.applyQuaternion(leant);
			j.wrist[k].copy(j.elbow[k]).addScaledVector(fore, BODY.forearm);
			// (Thrown up in a cheer, a hand's palm out.)
			this.palms[k] = -this.cheering;
			const grip = this.grips[k];
			if (grip.there > 0) {
				this.x.set(grip.ex, grip.ey, grip.ez);
				this.reach(j, k, this.z.set(grip.x, grip.y, grip.z), this.x, grip.there, grip.palm);
			}
			const hand = hold.hands[k];
			const there = hand.there * held;
			if (there > 0) {
				this.x.set(hand.ex, hand.ey, hand.ez).applyQuaternion(leant);
				const at = this.z.set(hand.x, hand.y, hand.z).applyQuaternion(leant).add(j.neck);
				this.reach(j, k, at, this.x, there, hand.palm);
			}
			j.hip[k].set(sign * FIGURE.hipHalf, 0, 0).add(j.pelvis);
			if (this.onFeet) continue;
			const [stride, knee] = legs[k];
			const thigh = this.z.set(0, -1, 0).applyEuler(this.e.set(-stride, 0, 0, "XYZ"));
			j.knee[k].copy(j.hip[k]).addScaledVector(thigh, BODY.thigh);
			const shin = this.z.set(0, -1, 0).applyEuler(this.e.set(-(stride - knee), 0, 0, "XYZ"));
			j.ankle[k].copy(j.knee[k]).addScaledVector(shin, BODY.shin);
		}
		// The head: up and turned to what they're looking at, however the chest is; or bowed on from it, in a hold.
		const own = 1 - held;
		const { turn, nod } = this.gaze;
		j.facing
			.setFromEuler(this.e.set(nod * own + hold.nod * held, turn * own + hold.turn * held, 0, "YXZ"))
			.premultiply(this.way2.setFromAxisAngle(this.x.set(1, 0, 0), lean * held))
			.premultiply(this.way);
		// Into the world.
		for (const v of [j.pelvis, j.neck, j.head, ...j.shoulder, ...j.elbow, ...j.wrist, ...j.hip, ...j.knee, ...j.ankle])
			v.applyMatrix4(r);
		j.side.set(1, 0, 0).transformDirection(r);
		j.spine.copy(up).transformDirection(r);
		j.forward.crossVectors(j.side, j.spine);
		if (this.onFeet) this.legs(j);
		else for (const k of [0, 1] as const) footOf(j, k);
		return j;
	}

	/** An arm put to something: its wrist `there` of the way to `to`, its elbow as much the way of `out` (in the body's own frame). */
	private reach(j: Joints, k: 0 | 1, to: THREE.Vector3, out: THREE.Vector3, there: number, palm: number): void {
		this.palms[k] += (palm - this.palms[k]) * there;
		// (Its elbow from the way it goes by itself to the way it's to go.)
		this.c.addVectors(j.shoulder[k], j.wrist[k]).multiplyScalar(-0.5).add(j.elbow[k]).normalize();
		this.c.lerp(out.normalize(), there);
		j.wrist[k].lerp(to, there);
		within(j.shoulder[k], j.wrist[k], BODY.upperArm + BODY.forearm);
		bend(j.shoulder[k], j.wrist[k], BODY.upperArm, BODY.forearm, this.c, j.elbow[k]);
	}

	/** A hand over their mouth, whichever way their head's turned (in the body's own frame). */
	private cover(j: Joints): void {
		const looking = this.way2.setFromEuler(this.e.set(this.gaze.nod, this.gaze.turn, 0, "YXZ"));
		grasp(this.grips[1], this.z.set(-0.05, 0.045, 0.155).applyQuaternion(looking).add(j.neck), -0.6, -1, 0.2, 1);
		this.grips[1].there = smooth(this.covering);
	}

	/** Their phone, between their eyes and what they're looking at, and their hands to it (all in the body's own frame). */
	private film(j: Joints): void {
		const both = this.filmedBy === 2;
		const looking = this.way2.setFromEuler(this.e.set(this.gaze.nod, this.gaze.turn, 0, "YXZ"));
		const at = this.v.set(0, -FILMING.under, FILMING.away).applyQuaternion(looking).add(j.head);
		for (const k of [0, 1] as const) {
			if (!both && this.filmedBy !== k) continue;
			const sign = k === 0 ? 1 : -1;
			const g = this.grips[k];
			// (Under it; or on its side, at each end.)
			if (both) this.z.set(sign * (PHONE.h / 2 + 0.015), -0.07, 0.01);
			else this.z.set(sign * 0.012, -PHONE.h / 2 - 0.035, 0.012);
			this.z.applyQuaternion(looking).add(at);
			grasp(g, this.z, sign * 0.55, -1, -0.1, both ? 0 : 1);
			g.there = smooth(this.filming);
		}
		if (both) looking.multiply(this.q.setFromAxisAngle(this.x.set(0, 0, 1), Math.PI / 2));
		this.phoneAt.compose(at, looking, this.s.set(1, 1, 1));
	}

	/** The legs of somebody on their feet, in the world: from their hips to where those are, or as far as a hold has them. */
	private legs(j: Joints): void {
		const { stance, hold } = this;
		const s = this.s.setFromMatrixScale(this.root).x;
		const placed = hold.legs * this.held;
		const forward = this.x.set(Math.sin(stance.legs), 0, Math.cos(stance.legs));
		for (const k of [0, 1] as const) {
			const sign = k === 0 ? 1 : -1;
			j.hip[k].copy(j.pelvis).add(this.z.set(forward.z, 0, -forward.x).multiplyScalar(sign * FIGURE.hipHalf * s));
			j.ankle[k].set(stance.x[k], this.floor + stance.y[k], stance.z[k]);
			let tip = stance.tip[k];
			if (placed > 0) {
				const foot = hold.feet[k];
				const step = stance.step[k];
				j.ankle[k].lerp(this.z.set(foot.x, foot.y + step / s, foot.z).applyMatrix4(this.root), placed);
				j.ankle[k].y = Math.max(j.ankle[k].y, this.floor + step + SOLE * s);
				tip += (tipOf(foot.y) - tip) * placed;
			}
			within(j.hip[k], j.ankle[k], FIGURE.leg * s);
			bend(j.hip[k], j.ankle[k], BODY.thigh * s, BODY.shin * s, forward, j.knee[k]);
			const [sin, cos] = [Math.sin(stance.yaw[k]), Math.cos(stance.yaw[k])];
			j.toe[k].set(sin * Math.cos(tip), -Math.sin(tip), cos * Math.cos(tip));
			j.sole[k].set(sin * Math.sin(tip), Math.cos(tip), cos * Math.sin(tip));
		}
	}

	/** Lay somebody's every part where their joints say (`s`: their size). */
	private draw(i: number, j: Joints, s: number): void {
		if (this.shades.has(i)) {
			this.shades.draw(i, j, s);
			return;
		}
		// (A phone's out of its pocket by the time it's a little way up.)
		if (this.filming > 0.25) this.m.multiplyMatrices(this.root, this.phoneAt);
		else this.m.makeScale(0, 0, 0);
		this.phones.setMatrixAt(i, this.m);
		const d = this.dressed[i] as Dressed;
		const { wide, deep, limb } = d.build;
		// The torso from the pelvis up the spine (as long as the spine is just now), the head on the neck.
		this.basis(j.side, j.spine, j.forward, j.pelvis, s, j.neck.distanceTo(j.pelvis) / (FIGURE.spine * s), wide, deep);
		this.torsos.get(d.wear)?.setMatrixAt(d.torso, this.m);
		const below = this.skirts.get(d.wear as Long);
		if (below) {
			// (At a window it's behind the wall, all of it, and would only come through.)
			if (this.crowd?.people[i]?.mood === "peep") this.m.makeScale(0, 0, 0);
			else this.hang(j, d.wear as Long, s, d.build, this.level);
			below.setMatrixAt(d.torso, this.m);
		}
		this.m.compose(j.neck, j.facing, this.s.set(s, s, s));
		this.heads.setMatrixAt(i, this.m);
		if (d.hair) this.hairs.get(d.hair)?.setMatrixAt(d.hairAt, this.m);
		for (const k of [0, 1] as const) {
			const at = i * 2 + k;
			this.limb(this.uppers, at, j.shoulder[k], j.elbow[k], j.side, s, BODY.upperArm, limb);
			this.limb(this.fores, at, j.elbow[k], j.wrist[k], j.side, s, BODY.forearm, limb);
			// The hand, on from the forearm: open, or closed on what's in it.
			const palm = this.palms[k];
			this.v
				.copy(j.side)
				.multiplyScalar(1 - Math.abs(palm))
				.addScaledVector(j.forward, k === 0 ? palm : -palm);
			this.along(this.c.subVectors(j.elbow[k], j.wrist[k]), this.v);
			const thick = 1 + (FIST.thick - 1) * this.fist;
			this.basis(this.x, this.y, this.z, j.wrist[k], s, 1 + (FIST.long - 1) * this.fist, thick);
			this.hands.setMatrixAt(at, this.m);
			this.limb(this.thighs, at, j.hip[k], j.knee[k], j.side, s, BODY.thigh, limb);
			this.limb(this.shins, at, j.knee[k], j.ankle[k], j.side, s, BODY.shin, limb);
			this.x.crossVectors(j.sole[k], j.toe[k]);
			this.basis(this.x, j.sole[k], j.toe[k], j.ankle[k], s, 1);
			this.shoes.setMatrixAt(at, this.m);
		}
	}

	/** `this.m`: these axes (scaled by `s`, and each by its own too), at `at`. */
	private basis(
		x: THREE.Vector3,
		y: THREE.Vector3,
		z: THREE.Vector3,
		at: THREE.Vector3,
		s: number,
		stretch: number,
		wide = 1,
		deep = 1,
	): void {
		this.m.makeBasis(x, y, z);
		this.m.scale(this.s.set(s * wide, s * stretch, s * deep));
		this.m.setPosition(at);
	}

	/** `this.x`, `this.y` and `this.z`: the axes of something that hangs down from `up`, its left as near `side` as that lets it be. Returns how long `up` was. */
	private along(up: THREE.Vector3, side: THREE.Vector3): number {
		const far = up.length();
		if (far < 1e-6) this.y.set(0, 1, 0);
		else this.y.copy(up).multiplyScalar(1 / far);
		this.x.copy(side).addScaledVector(this.y, -side.dot(this.y));
		if (this.x.lengthSq() < 1e-6) this.x.set(this.y.z, 0, -this.y.x);
		if (this.x.lengthSq() < 1e-6) this.x.set(1, 0, 0);
		this.x.normalize();
		this.z.crossVectors(this.x, this.y);
		return far;
	}

	/**
	 * A limb hung from its joint `from`, its length toward `to` (stretched to reach it, a little either way, as it
	 * was made `length` long), and `thick` times as thick as it was made.
	 */
	private limb(
		mesh: THREE.InstancedMesh,
		at: number,
		from: THREE.Vector3,
		to: THREE.Vector3,
		side: THREE.Vector3,
		s: number,
		length: number,
		thick: number,
	): void {
		const far = this.along(this.c.subVectors(from, to), side);
		const stretch = Math.min(1.3, Math.max(0.8, far / (length * s)));
		this.basis(this.x, this.y, this.z, from, s, stretch, thick, thick);
		mesh.setMatrixAt(at, this.m);
	}

	/**
	 * `this.m`: a skirt, hung from the waist down between the thighs, and pushed out by the knees as far as it goes.
	 * `level`: whether they're upright, or near it: its hem goes along the ground then, as far as that lets it be a skirt.
	 */
	private hang(j: Joints, wear: Long, s: number, b: Build, level: boolean): void {
		this.v.subVectors(j.hip[0], j.hip[1]).normalize();
		this.along(this.c.addVectors(j.knee[0], j.knee[1]).multiplyScalar(-0.5).add(j.pelvis), this.v);
		let skew = 0;
		if (level) {
			skew = Math.max(-HEM, Math.min(HEM, Math.atan2(-this.z.y, this.y.y)));
			this.z.multiplyScalar(Math.cos(skew)).addScaledVector(this.y, Math.sin(skew));
		}
		let [front, back, out] = [0, 0, 0];
		for (const knee of j.knee) {
			this.c.subVectors(knee, j.pelvis).multiplyScalar(1 / s);
			const [up, fore] = [this.c.dot(this.y), this.c.dot(this.z)];
			const ahead = (fore - up * Math.sin(skew)) / Math.cos(skew) ** 2;
			front = Math.max(front, ahead);
			back = Math.max(back, -ahead);
			out = Math.max(out, Math.abs(this.c.dot(this.x)));
		}
		const thick = SKIRT.knee * b.limb;
		const deep = Math.max(b.deep, (front + thick) / SKIRT.front[wear], (back + thick) / SKIRT.back[wear]);
		const wide = Math.max(b.wide, (out + thick) / SKIRT.side[wear]);
		const most = SKIRT.gives;
		this.basis(this.x, this.y, this.z, j.pelvis, s, 1, Math.min(wide, most), Math.min(deep, most));
	}

	/** How high each banner that's up is held: clear of the others, from where the camera is (or else will be). */
	private raiseBanners(frame: Readonly<CrowdFrame>, dt: number): void {
		const { behind = 0, eye } = frame;
		const first = behind === 1 ? 1 : 0;
		const me = frame.fight?.[first] ?? this.pin;
		const them = frame.fight?.[1 - first] ?? me;
		const apart = Math.hypot(me.x - them.x, me.z - them.z) || 1;
		const [x, z] = [(me.x - them.x) / apart, (me.z - them.z) / apart];
		const { back, side, up, off } = CAMERA;
		if (eye) this.heights.from(eye.x, eye.y, eye.z);
		else if (behind === "side") this.heights.from((me.x + them.x) / 2 + z * off, up, (me.z + them.z) / 2 - x * off);
		else this.heights.from(me.x + x * back + z * side, up, me.z + z * back - x * side);
		for (const [k, banner] of this.banners.entries()) {
			if (!banner.held) continue;
			const at = this.v.setFromMatrixPosition(banner.frame);
			const s = banner.scale;
			this.heights.add(k, at.x, HELD.cloth, at.z, (BANNER.width / 2) * s, BANNER.height * s);
		}
		this.heights.settle(dt);
	}

	/** Each banner on its poles, and those in its owner's fists (see `holdUp`); put away when it's down. */
	private placeBanners(): void {
		for (const [k, b] of this.banners.entries()) {
			b.cloth.visible = b.held;
			if (!b.held) {
				this.m.makeScale(0, 0, 0);
				this.poles.setMatrixAt(k * 2, this.m);
				this.poles.setMatrixAt(k * 2 + 1, this.m);
				continue;
			}
			b.held = false;
			const over = (HELD.cloth + (this.heights.over[k] as number)) / b.scale - HELD.high.y;
			const foot = over * (0.25 + 0.75 * b.rise);
			const high = BANNER.height * Math.max(0.05, b.rise);
			this.local.makeScale(1, Math.max(0.05, b.rise), 1).setPosition(0, foot, TIED.before);
			b.cloth.matrix.multiplyMatrices(b.frame, this.local);
			b.cloth.matrixWorldNeedsUpdate = true;
			// The poles: each through its fist to the top corner of the cloth.
			const s = this.s.setFromMatrixScale(b.frame).x;
			for (const side of [0, 1] as const) {
				const sign = side === 0 ? 1 : -1;
				const top = this.v
					.set(sign * (BANNER.width / 2 - TIED.in), foot + high, TIED.before - TIED.behind)
					.applyMatrix4(b.frame);
				const far = this.along(this.c.subVectors(top, b.fists[side]), this.left.set(1, 0, 0)) + HELD.under * s;
				top.addScaledVector(this.y, -far / 2);
				this.basis(this.x, this.y, this.z, top, s, far / s);
				this.poles.setMatrixAt(k * 2 + side, this.m);
			}
		}
		this.poles.instanceMatrix.needsUpdate = true;
	}

	/**
	 * Work out how somebody stands: where their whole body is (`root`) and
	 * how each part swings (`swing`). Drawn by `stand`; a limp body starts
	 * from it, and someone getting up eases back into it.
	 * @param ground how far the ground under them is from flat (they stand on it)
	 */
	private pose(i: number, p: Person, ground: number, dt: number, frame: Readonly<CrowdFrame>): void {
		this.held = this.fist = this.filming = this.covering = this.cheering = 0;
		this.onFeet = false;
		for (const g of this.grips) g.there = 0;
		if (p.shade >= 0) {
			this.poseShade(i, p, ground);
			return;
		}
		const fresh = this.posed[i] === 0;
		this.posed[i] = 1;
		this.swing.crossL = this.swing.crossR = 0;
		if (p.mood === "hobble") {
			this.poseHurt(i, p, ground, dt);
			this.easeArms(i, dt, fresh);
			this.lookOut(i, p, p.heading, dt, frame, fresh);
			return;
		}
		const running = p.mood === "flee";
		const peeping = p.mood === "peep";
		const off = p.mood === "fly" || p.mood === "down" || p.mood === "dead" || p.mood === "held";
		this.walk(i, p, -1, peeping || (off && this.limp.active(i)), dt);
		const stood = !this.onFeet || !this.stance.going;
		const cheering = p.cheer > 0 && !running;
		const cheer = this.ease(this.cheers, i, cheering ? 1 : 0, 10, dt, fresh);
		this.cheering = cheer;
		const t = this.time + i * 1.7;
		// What they're doing about it, if anything's frightened them. (Off their feet, they've done with it.)
		if (off) this.holds.drop(i);
		else {
			const doing = holdOf(p, t, this.hold);
			// (Flinching, they keep hold of a banner.)
			if (doing && p.act === "flinch" && p.banner > 0.03) for (const h of this.hold.hands) h.there = 0;
			this.held = this.holds.ease(i, doing ? this.hold : null, dt, this.hold);
		}
		const swing = this.stance.swing * (running ? 0.95 : 0.5);
		// The whole body: where they stand, the way they face, tipped over if they're getting up from the
		// ground (lifted a little as they go over, so they lie on it and not in it); at a window, on its sill, and
		// turned from the way out of it no further than shoulders go.
		const out = smooth(p.lean);
		const way = peeping ? Math.atan2(p.goalX - p.x, p.goalZ - p.z) : 0;
		const round = Math.atan2(Math.sin(p.heading - way), Math.cos(p.heading - way));
		const facing = peeping ? way + Math.max(-SILL.turned, Math.min(SILL.turned, round)) : p.heading;
		this.e.set(peeping ? 0 : p.tumble, facing, stood ? Math.sin(t * 0.9) * 0.025 : 0, "YXZ");
		this.way.setFromEuler(this.e);
		const hop = peeping ? 0 : cheer * Math.abs(Math.sin(t * 9)) * 0.1;
		this.floor = p.y + ground + hop;
		this.v.set(p.x, this.floor + Math.sin(p.tumble) * 0.2, p.z);
		const sill = peeping ? this.opened.find((o) => o.at === i) : undefined;
		if (sill) {
			const back = (SILL.behind + SILL.inside * (1 - out) - SILL.up.out * cheer) * p.scale;
			this.v.set(sill.x - Math.sin(way) * back, sill.y, sill.z - Math.cos(way) * back);
			this.v.y -= (SILL.under + FIGURE.hip) * p.scale;
		}
		// (Ducked back inside, there's nothing of them to see.)
		const size = peeping && p.lean < 0.02 ? 0 : p.scale;
		this.root.compose(this.v, this.way, this.s.set(size, size, size));
		// Arms: swinging against the legs; thrown up and waving, for some, when they're running for it, and going like a
		// runner's for the rest. Elbows a little bent, as anyone's are; more with the arm forward in a stride; a run's, well
		// bent.
		const w = this.swing;
		if (running && gaitOf(p) === "waving") {
			const wave = Math.sin(p.stride * 1.7) * 0.35;
			w.armL = Math.PI - 0.5 + wave;
			w.armR = Math.PI - 0.5 - wave;
			w.out = 0.25;
			w.elbowL = w.elbowR = 1.25;
		} else if (running) {
			w.armL = 0.15 - swing * 0.95;
			w.armR = 0.15 + swing * 0.95;
			w.out = 0.12;
			w.elbowL = w.elbowR = 1.55;
		} else if (cheering) {
			// A cheer: both arms up, pumping.
			const wave = Math.sin(t * 11) * 0.35;
			w.armL = Math.PI - 0.45 + wave;
			w.armR = Math.PI - 0.45 - wave;
			w.out = 0.3;
			w.elbowL = w.elbowR = 0.55;
		} else {
			w.armL = -swing * 0.8;
			w.armR = swing * 0.8;
			w.out = 0.06;
			w.elbowL = 0.22 + 0.35 * Math.max(0, w.armL);
			w.elbowR = 0.22 + 0.35 * Math.max(0, w.armR);
		}
		// (Leant forward into a run, or over a sill.)
		w.torso = peeping ? (SILL.lean - SILL.up.lean * cheer) * out : running ? 0.25 : 0;
		w.legL = peeping ? SILL.legs : swing;
		w.legR = peeping ? SILL.legs : -swing;
		// Knees: the one behind bent in a stride, more in a run, both a little as they stand.
		const knee = running ? 1.5 : 0.85;
		w.kneeL = 0.06 + (peeping ? 0 : Math.max(0, -swing) * knee) + (running ? 0.2 : 0);
		w.kneeR = 0.06 + (peeping ? 0 : Math.max(0, swing) * knee) + (running ? 0.2 : 0);
		this.easeArms(i, dt, fresh);
		this.lookOut(i, p, facing, dt, frame, fresh);
		if (off) return;
		// What's in their hands: their banner, a phone; or the sill they're leaning on.
		const banner = this.banners[this.bannerOf[i] as number];
		const raised = banner ? p.banner * (1 - this.stow(i, p, frame, dt, fresh)) : 0;
		if (banner && raised > 0.03) this.holdUp(p, banner, raised, t, cheer);
		// (A hand to the face, for some: can't look, can't not.)
		const aghast = stood && !cheering && p.mood === "watch" && !p.act && p.banner <= 0.03 && p.look % 3 === 1;
		this.covering = this.ease(this.covers, i, aghast ? 1 : 0, 6, dt, fresh);
		this.filming = this.ease(this.films, i, films(p) ? 1 : 0, 7, dt, fresh);
		this.filmedBy = bothHands(p) ? 2 : p.look % 4 === 1 ? 0 : 1;
		if (sill) this.leanOn(sill, way, p.scale, out * (1 - cheer));
	}

	/** How much of their banner is down again, for the camera's sake (0 to 1: see `BY_CAMERA`). */
	private stow(i: number, p: Person, frame: Readonly<CrowdFrame>, dt: number, fresh: boolean): number {
		const camera = frame.lens ?? frame.eye;
		const up = p.y + (HELD.cloth + BANNER.height / 2) * p.scale;
		const off = camera ? Math.hypot(p.x - camera.x, up - camera.y, p.z - camera.z) : Number.POSITIVE_INFINITY;
		this.close[i] = off < (this.close[i] && !frame.cut ? BY_CAMERA.up : BY_CAMERA.down) ? 1 : 0;
		return this.ease(this.stowed, i, this.close[i] as number, BY_CAMERA.rate, dt, fresh || frame.cut === true);
	}

	/** A number of theirs toward `to`, `rate` of what's left of the way a second (the first time they're drawn, there). */
	private ease(of: Float32Array, i: number, to: number, rate: number, dt: number, fresh: boolean): number {
		const was = of[i] as number;
		const now = fresh ? to : was + (to - was) * (1 - Math.exp(-rate * dt));
		of[i] = Math.abs(now - to) < 1e-3 ? to : now;
		return of[i] as number;
	}

	/** Their arms on from where they were last frame toward where they'd be (`swing`). */
	private easeArms(i: number, dt: number, fresh: boolean): void {
		const u = fresh ? 1 : 1 - Math.exp(-ARMS_EASE * dt);
		for (const [n, key] of ARMS.entries()) {
			const at = i * ARMS.length + n;
			const was = this.arms[at] as number;
			this.arms[at] = was + (this.swing[key] - was) * u;
			this.swing[key] = this.arms[at] as number;
		}
	}

	/** Which way their head goes, a frame on: to the fight, or up from the way they're bent to see where they're going. */
	private lookOut(i: number, p: Person, facing: number, dt: number, frame: Readonly<CrowdFrame>, fresh: boolean): void {
		const lean = this.swing.torso;
		const up = (HIPS + (FIGURE.spine + FIGURE.neck) * Math.cos(lean)) * p.scale;
		const on = (FIGURE.spine + FIGURE.neck) * Math.sin(lean) * p.scale;
		this.eyes.x = p.x + Math.sin(facing) * on;
		this.eyes.y = p.y + up;
		this.eyes.z = p.z + Math.cos(facing) * on;
		gazeOf(p, facing, this.eyes, frame.fight ?? NOBODY, this.gaze);
		if (p.mood !== "watch" && p.mood !== "peep" && this.gaze.turn === 0) this.gaze.nod += lean * 0.35;
		this.gaze.turn = this.ease(this.turns, i, this.gaze.turn, NECK.eases, dt, fresh);
		this.gaze.nod = this.ease(this.nods, i, this.gaze.nod, NECK.eases, dt, fresh);
	}

	/**
	 * Their banner up as far as this (0 to 1), waved a little all the time and shaken as they cheer (`cheer`: 0 to 1): where
	 * it is, and their two fists on its poles. It goes with their body, whatever that does, and they with it.
	 */
	private holdUp(p: Person, b: Banner, up: number, t: number, cheer: number): void {
		const rise = smooth(up);
		const sway = Math.sin(t * 2.1) * 0.06 + cheer * Math.sin(t * 13) * 0.1;
		const { low, high, apart } = HELD;
		const y = low.y + (high.y - low.y) * rise;
		const z = low.z + (high.z - low.z) * rise;
		const [sin, cos] = [Math.sin(sway), Math.cos(sway)];
		this.local.makeRotationZ(sway).setPosition(0, y, z);
		b.frame.multiplyMatrices(this.root, this.local);
		b.rise = rise;
		b.scale = p.scale;
		const there = Math.min(1, up / 0.15);
		for (const k of [0, 1] as const) {
			const x = k === 0 ? apart : -apart;
			// (The wrist a little under what the fist's round.)
			this.z.set(x * cos + PALM * sin, y + x * sin - PALM * cos, z - 0.01);
			grasp(this.grips[k], this.z, k === 0 ? 1 : -1, -0.9, 0.1, 0);
			this.grips[k].there = there;
		}
		this.fist = there;
		b.held = true;
	}

	/** Leaning out of a window: their arms folded on its sill (`there`: how much of the way), but for one that's filming. */
	private leanOn(sill: Readonly<OpenWindow>, way: number, s: number, there: number): void {
		if (there <= 0) return;
		const { wrists, elbow } = SILL;
		const [sin, cos] = [Math.sin(way), Math.cos(way)];
		const inside = this.local.copy(this.root).invert();
		for (const k of [0, 1] as const) {
			if (this.filming > 0 && (this.filmedBy === 2 || this.filmedBy === k)) continue;
			const { x, y, z } = wrists[k];
			this.z.set(sill.x + (sin * z + cos * x) * s, sill.y + y * s, sill.z + (cos * z - sin * x) * s);
			grasp(this.grips[k], this.z.applyMatrix4(inside), k === 0 ? elbow.x : -elbow.x, elbow.y, elbow.z, 0);
			this.grips[k].there = there;
		}
	}

	/**
	 * Their feet, a frame on: into `stance`. `bad`: the leg they're sparing (-1 neither). `off`: not on them (at a window,
	 * or limp), so the next time they are they're put under them.
	 */
	private walk(i: number, p: Person, bad: number, off: boolean, dt: number): void {
		this.onFeet = !off;
		this.stance.going = false;
		this.stance.swing = 0;
		if (off) {
			this.feet.drop(i);
			return;
		}
		const g = this.going;
		g.x = p.x;
		g.z = p.z;
		g.heading = p.heading;
		g.vx = p.vx;
		g.vz = p.vz;
		g.scale = p.scale;
		g.look = p.look;
		g.bad = bad;
		this.feet.step(i, g, dt, this.stance);
	}

	/**
	 * Hurt: onto one knee, then to their feet, and off, bent over a hand to where it hurts (their ribs, or the other
	 * arm), hardly putting any weight on one leg: a short time on it and a lurch over it, dragged through after, and longer
	 * on the good one.
	 */
	private poseHurt(i: number, p: Person, ground: number, dt: number): void {
		const w = this.swing;
		const t = this.time + i * 1.7;
		// (The bad side: 1 their left, -1 their right.)
		const bad = p.side > 0 ? 1 : -1;
		this.walk(i, p, bad > 0 ? 0 : 1, false, dt);
		this.floor = p.y + ground;
		// How far they are from on their feet: on a knee, for the first of it (the bad leg's).
		const low = smooth(p.tumble / (Math.PI / 2) / (1 - KNEEL));
		this.held = low;
		kneelOn(bad > 0 ? 0 : 1, this.hold);
		const { going, swing } = this.stance;
		const onIt = going ? this.stance.onBad : 0.35;
		const breath = Math.sin(t * 3.1) * 0.03;
		w.torso = 0.36 + 0.16 * onIt + breath;
		this.hold.lean = w.torso + 0.3;
		this.hold.back = this.hold.turn = this.hold.nod = 0;
		for (const h of this.hold.hands) h.there = 0;
		w.out = 0.1;
		// One arm across them, to their ribs on the bad side or holding the other arm; and that one hangs.
		const high = p.look % 2 === 0 ? 0 : 0.35;
		const over = { arm: 0.35 + high, elbow: 1.35, cross: 1.5 };
		const hung = { arm: 0.12 + 0.3 * bad * swing, elbow: 0.3 + high, cross: 0 };
		const [l, r] = bad > 0 ? [hung, over] : [over, hung];
		w.armL = l.arm;
		w.armR = r.arm;
		w.elbowL = l.elbow;
		w.elbowR = r.elbow;
		w.crossL = l.cross;
		w.crossR = r.cross;
		this.e.set(0, p.heading, -bad * (0.04 + 0.12 * onIt), "YXZ");
		this.way.setFromEuler(this.e);
		this.root.compose(this.v.set(p.x, this.floor, p.z), this.way, this.s.set(p.scale, p.scale, p.scale));
	}

	/** A shade: hunched in the ranks, running low, or raking with a claw (see `shadePose`). */
	private poseShade(i: number, p: Person, ground: number): void {
		this.swing.crossL = this.swing.crossR = 0;
		const how = shadePose(p, this.time + i * 1.7, this.swing);
		this.e.set(how.lean + p.tumble, p.heading, how.roll, "YXZ");
		this.way.setFromEuler(this.e);
		this.root.compose(
			this.v.set(p.x, p.y + ground + Math.sin(p.tumble) * 0.2 + how.bob, p.z),
			this.way,
			this.s.set(p.scale, p.scale, p.scale),
		);
	}

	/** Draw somebody as they were just posed, and what they're holding. */
	private stand(i: number): void {
		const size = this.s.setFromMatrixScale(this.root).x;
		if (size === 0) {
			this.vanish(i);
			return;
		}
		const j = this.standing(this.at);
		this.level = true;
		this.draw(i, j, size);
		const banner = this.banners[this.bannerOf[i] as number];
		if (banner?.held)
			for (const k of [0, 1] as const) {
				this.c.subVectors(j.wrist[k], j.elbow[k]).normalize();
				banner.fists[k].copy(j.wrist[k]).addScaledVector(this.c, PALM * size);
			}
	}
}

/** A hand to be put to `at`, its elbow the way of the rest (it's `there` only once that's said). */
function grasp(g: Grip, at: Readonly<THREE.Vector3>, ex: number, ey: number, ez: number, palm: number): void {
	g.palm = palm;
	g.x = at.x;
	g.y = at.y;
	g.z = at.z;
	g.ex = ex;
	g.ey = ey;
	g.ez = ez;
}

/** 0 to 1 and no further, easing in and out. */
const smooth = (u: number): number => {
	const c = Math.max(0, Math.min(1, u));
	return c * c * (3 - 2 * c);
};

/** A foot nothing's under: square to its shin, its toe the way they face. */
function footOf(j: Joints, k: 0 | 1): void {
	const up = j.sole[k].subVectors(j.knee[k], j.ankle[k]);
	if (up.lengthSq() < 1e-8) up.copy(j.spine);
	up.normalize();
	const toe = j.toe[k].copy(j.forward).addScaledVector(up, -j.forward.dot(up));
	if (toe.lengthSq() < 1e-6) toe.copy(j.spine);
	toe.normalize();
}

/** Brings the end of a limb (`to`) in along it to where a limb as long as that reaches. */
function within(from: THREE.Vector3, to: THREE.Vector3, length: number): void {
	const far = to.distanceTo(from);
	if (far > length)
		to.sub(from)
			.multiplyScalar(length / far)
			.add(from);
}

/**
 * Where the middle joint of a limb goes (into `out`): its two parts `a` and `b` long, from `from` to `to`, bent the
 * way `toward` says (as far as it's across the limb). Out of reach, it's on the line between them.
 */
function bend(
	from: THREE.Vector3,
	to: THREE.Vector3,
	a: number,
	b: number,
	toward: THREE.Vector3,
	out: THREE.Vector3,
): THREE.Vector3 {
	out.subVectors(to, from);
	const d = out.length();
	if (d < 1e-6) return out.copy(from).addScaledVector(toward, a);
	out.multiplyScalar(1 / d);
	const reach = Math.min(d, a + b - 1e-4);
	// (How far along the line the joint is, and how far off it.)
	const along = (reach * reach + a * a - b * b) / (2 * reach);
	const off = Math.sqrt(Math.max(0, a * a - along * along));
	const bx = toward.x - out.x * toward.dot(out);
	const by = toward.y - out.y * toward.dot(out);
	const bz = toward.z - out.z * toward.dot(out);
	const bl = Math.hypot(bx, by, bz);
	const k = bl > 1e-6 ? off / bl : 0;
	return out.set(from.x + out.x * along + bx * k, from.y + out.y * along + by * k, from.z + out.z * along + bz * k);
}
