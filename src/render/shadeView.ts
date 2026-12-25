import {
	abs,
	attribute,
	clamp,
	dot,
	float,
	max,
	mix,
	mx_fractal_noise_float,
	mx_noise_float,
	normalLocal,
	normalView,
	positionLocal,
	positionViewDirection,
	positionWorld,
	pow,
	smoothstep,
	step,
	uniform,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { FIGURE } from "../anim/limp";
import type { Terrain } from "../anim/terrain";
import { BOLTS, BRUTE, SHADE, SLINGER } from "../content/shades";
import type { Crowd, Person } from "../sim/crowd";
import type { Bolt, Haunt } from "../sim/shades";
import { BODY } from "./crowdBodies";
import { loft, type Ring } from "./heroShapes";
import { look } from "./look";

/**
 * How shades look (see `SHADE` in the simulation): not people but smoke in a body's shape, near black, lit from
 * inside in the colour of whoever called them (their glow, its hue kept and made bright), with eyes of it. Their
 * edges are eaten away and stir, their legs go to smoke at the ground, and wisps of them (flakes of ash, burning at the
 * edges) trail off as they run and go up as they burn.
 * They rise out of the ground (the body shown from the feet up, its front burning) and, put down, burn away from
 * the edges into smoke. In survival, where their blows land, whatever glows in one swells as a blow of its comes
 * (`flare`), the big ones are broad as well as tall, and a slinger has its fire in its hand. Times in seconds, sizes
 * in metres.
 */
export const SHADE_LOOK = {
	/** Shown from the feet up over this long, as they rise. */
	rise: 0.5,
	/**
	 * Struck off their feet, they're this far burnt away at once, and fray so much more a second, to at most
	 * `frayed`; lying, the rest of them burns away by the time they're dust (`SHADE.lies`).
	 */
	struck: 0.12,
	fraying: 0.5,
	frayed: 0.42,
	/** The glow: its lightness and least saturation (HSL), whatever the colour it's from. */
	glow: { light: 0.55, saturation: 0.7 },
	/** Wisps given off a second: stood in the ranks, running, and burning away. */
	wisps: { ranks: 6, run: 24, burning: 36 },
	/** And all at once, rising, struck down, and gone. */
	bursts: { rise: 10, struck: 10, gone: 18 },
	/** Wisps there can be at once (the oldest goes for the next). */
	pool: 288,
	/** How fast their substance stirs (noise scrolled upward, a second). */
	stir: 1.2,
	/**
	 * With a blow on its way, all that glows in one swells till it gets there: a steady swell and never a flicker, no
	 * faster than so much a second up and down again. For a blow from in front of them, there and gone, only so far.
	 */
	flare: { up: 4, down: 2.6, quick: 0.5 },
	/** A warned-of blow's claw takes this long to get up there, where it's held. */
	raise: 0.18,
	/** The big ones are this much broader than their height alone would make them. */
	bulk: 1.45,
	/**
	 * A slinger's fire: a torn ball of its smoke burning at every edge round a bright heart, its size (m, across the
	 * middle, thrown), the ember of it that's always in its hand (a share of that), how far the smoke round it is burnt
	 * through (small, and whole), and the wisps it sheds a second as it flies.
	 */
	fire: { r: 0.2, ember: 0.4, torn: [1, 0.55] as const, trail: 42 },
} as const;

/** Where every joint of somebody is, and their body's axes (as `CrowdView` works them out). */
export interface ShadeJoints {
	pelvis: THREE.Vector3;
	neck: THREE.Vector3;
	head: THREE.Vector3;
	side: THREE.Vector3;
	spine: THREE.Vector3;
	forward: THREE.Vector3;
	shoulder: [THREE.Vector3, THREE.Vector3];
	elbow: [THREE.Vector3, THREE.Vector3];
	wrist: [THREE.Vector3, THREE.Vector3];
	hip: [THREE.Vector3, THREE.Vector3];
	knee: [THREE.Vector3, THREE.Vector3];
	ankle: [THREE.Vector3, THREE.Vector3];
}

/** How a shade stands (as `CrowdView.swing` has it): each part's swing, the arms' spread, elbows' and knees' bends. */
export interface ShadeSwing {
	torso: number;
	legL: number;
	legR: number;
	armL: number;
	armR: number;
	out: number;
	elbowL: number;
	elbowR: number;
	kneeL: number;
	kneeR: number;
}

/**
 * A shade's stance (into `w`), and how its whole body is set (returned): leant forward, rolled, lifted. Hunched,
 * claws low and ready, swaying, in the ranks; running, low and leant in, arms swept back; a blow, a claw raked
 * round (coming home `SHADE.land` of the way through, as the simulation has it).
 */
export function shadePose(p: Readonly<Person>, t: number, w: ShadeSwing): ShadeSet {
	const h = p.haunt;
	if (h && h.kind !== "claw" && p.mood === "rush")
		return h.kind === "brute" ? brutePose(p, h, t, w) : slingerPose(p, h, t, w);
	const speed = Math.hypot(p.vx, p.vz);
	const running = p.mood === "rush" && speed > 3;
	const stride = running ? Math.sin(p.stride) * 1.0 : 0.25;
	w.torso = running ? 0.12 : 0.22;
	w.legL = stride;
	w.legR = -stride;
	if (running) {
		// Arms swept back and out, trailing.
		const sway = Math.sin(p.stride) * 0.25;
		w.armL = -0.85 + sway;
		w.armR = -0.85 - sway;
		w.out = 0.38;
		w.elbowL = w.elbowR = 0.35;
	} else {
		// Claws low and forward, ready, the hands not quite still.
		w.armL = 0.55 + Math.sin(t * 1.9) * 0.08;
		w.armR = 0.45 - Math.sin(t * 1.7 + 1) * 0.08;
		w.out = 0.3;
		w.elbowL = w.elbowR = 0.95;
	}
	w.kneeL = 0.12 + Math.max(0, -stride) * 1.3;
	w.kneeR = 0.12 + Math.max(0, stride) * 1.3;
	let back = 0;
	if (p.swing > 0) {
		// A blow: the claw drawn back high, then raked down and round.
		const u = 1 - Math.min(1, p.swing / SHADE.swing);
		const out = u < 0.45 ? 2.4 + 0.4 * (u / 0.45) : 2.8 - 2.6 * Math.min(1, (u - 0.45) / 0.2);
		// (One it warns of: up there first, and held, the whole of it drawn up and back.)
		const warned = h !== null && h.wound > SHADE.swing;
		const up = warned ? smooth((h.wound - p.swing) / SHADE_LOOK.raise) : 1;
		if (warned) back = up * (1 - smooth((u - 0.45) / 0.2));
		if (p.look % 2) {
			w.armR += (out - w.armR) * up;
			w.elbowR += (0.5 - w.elbowR) * up;
		} else {
			w.armL += (out - w.armL) * up;
			w.elbowL += (0.5 - w.elbowL) * up;
		}
		w.out += (0.22 - w.out) * up;
	}
	return {
		lean: running ? 0.5 : 0.08 - 0.2 * back,
		roll: running ? 0 : Math.sin(t * 1.3) * 0.05,
		bob: running ? Math.abs(Math.cos(p.stride)) * 0.08 : Math.sin(t * 2.2) * 0.015,
	};
}

/** How a shade's whole body is set: leant forward, rolled, lifted. */
interface ShadeSet {
	lean: number;
	roll: number;
	bob: number;
}

/** 0 to 1 and no further, easing in and out. */
const smooth = (u: number) => {
	const c = Math.max(0, Math.min(1, u));
	return c * c * (3 - 2 * c);
};

/** Its legs in a walk (by its stride), the knee of the one coming through bent. */
function walks(w: ShadeSwing, stride: number, wide: number, bend: number): void {
	const s = Math.sin(stride) * wide;
	w.legL = s;
	w.legR = -s;
	w.kneeL = 0.16 + Math.max(0, -s) * bend;
	w.kneeR = 0.16 + Math.max(0, s) * bend;
}

/**
 * The big one: a slow, rolling walk with its arms hanging; its head down, a foot scraping at the ground; coming, bent
 * double behind a shoulder; and put back on its heels, flung open.
 */
function brutePose(p: Readonly<Person>, h: Readonly<Haunt>, t: number, w: ShadeSwing): ShadeSet {
	const walking = Math.hypot(p.vx, p.vz) > 0.5;
	walks(w, p.stride, walking ? 0.62 : 0.2, 1);
	const sway = walking ? Math.sin(p.stride) * 0.3 : Math.sin(t * 1.6) * 0.06;
	w.torso = 0.34;
	w.armL = 0.42 - sway;
	w.armR = 0.42 + sway;
	w.out = 0.42;
	w.elbowL = w.elbowR = 0.6;
	const set = { lean: 0.1, roll: walking ? Math.sin(p.stride) * 0.06 : 0, bob: -0.03 };
	if (h.reel > 0) {
		// (All at once, and back up out of it by the end.)
		const open = smooth(h.reel / 0.55);
		w.torso += (-0.3 - w.torso) * open;
		w.armL += (0.9 - w.armL) * open;
		w.armR += (1.1 - w.armR) * open;
		w.out += (1 - w.out) * open;
		w.legL += (0.5 - w.legL) * open;
		w.legR += (-0.3 - w.legR) * open;
		w.kneeL += (0.5 - w.kneeL) * open;
		w.kneeR += (0.35 - w.kneeR) * open;
		return { lean: 0.1 - 0.26 * open, roll: Math.sin(t * 2.6) * 0.07 * open, bob: -0.06 };
	}
	if (h.charge > 0) {
		walks(w, p.stride, 1.1, 1.4);
		const swing = Math.sin(p.stride) * 0.2;
		// (One shoulder first: that arm across it, the other swept back.)
		w.torso = 0.35;
		w.armL = 1.15;
		w.elbowL = 1.9;
		w.armR = -0.8 + swing;
		w.elbowR = 0.7;
		w.out = 0.3;
		return { lean: 0.62, roll: 0.1, bob: Math.abs(Math.cos(p.stride)) * 0.1 - 0.05 };
	}
	if (h.gather > 0) {
		const down = smooth((BRUTE.gather - h.gather) / 0.35);
		const scrape = Math.max(0, Math.sin(h.gather * 9)) * down;
		w.torso += (0.72 - w.torso) * down;
		w.legL += (0.62 - w.legL) * down;
		w.legR += (-0.5 - 0.22 * scrape - w.legR) * down;
		w.kneeL += (0.85 - w.kneeL) * down;
		w.kneeR += (0.5 + 0.5 * scrape - w.kneeR) * down;
		w.armL += (-0.75 - w.armL) * down;
		w.armR += (-0.75 - w.armR) * down;
		w.out += (0.62 - w.out) * down;
		set.lean += 0.22 * down;
		set.bob -= 0.1 * down;
	}
	return set;
}

/**
 * The one that throws: it goes about with a hand held out before it, its ember in it; both hands round the fire as it
 * works it up; then back over its shoulder and thrown, its arm coming on down after it.
 */
function slingerPose(p: Readonly<Person>, h: Readonly<Haunt>, t: number, w: ShadeSwing): ShadeSet {
	const walking = Math.hypot(p.vx, p.vz) > 0.5;
	walks(w, p.stride, walking ? 0.5 : 0.22, 0.95);
	w.torso = 0.16;
	w.armL = 0.3 + Math.sin(t * 1.7) * 0.06;
	w.armR = 0.75 + Math.sin(t * 1.9) * 0.05;
	w.out = 0.26;
	w.elbowL = 0.8;
	w.elbowR = 1.1;
	const set = { lean: 0.05, roll: Math.sin(t * 1.3) * 0.04, bob: Math.sin(t * 2.2) * 0.015 };
	if (h.gather > 0) {
		const u = 1 - h.gather / SLINGER.gather;
		const both = smooth(u / 0.25);
		const { back, over } = drawn(h);
		w.armL += (1.05 - w.armL) * both;
		w.armR += (1.05 - w.armR) * both;
		w.out += (0.02 - w.out) * both;
		w.elbowL += (1.15 - w.elbowL) * both;
		w.elbowR += (1.15 - w.elbowR) * both;
		w.armR += (3 - w.armR) * back;
		w.elbowR += (1.1 - w.elbowR) * back;
		w.armR += (1.5 - w.armR) * over;
		w.elbowR += (0.15 - w.elbowR) * over;
		w.armL += (0.9 - w.armL) * back;
		set.lean += -0.16 * back + 0.34 * over;
		return set;
	}
	// (Thrown a moment ago.)
	const since = SLINGER.rest - h.rest;
	if (since < 0.5) {
		const on = 1 - smooth(since / 0.5);
		w.armR += (1.5 - 1.3 * smooth(since / 0.14) - w.armR) * on;
		w.elbowR += (0.2 - w.elbowR) * on;
		set.lean += 0.24 * on;
	}
	return set;
}

/** How far back over its shoulder a slinger has its fire (0 to 1), and how far over again as it throws. */
function drawn(h: Readonly<Haunt>): { back: number; over: number } {
	const u = 1 - h.gather / SLINGER.gather;
	return { back: smooth((u - 0.62) / 0.2), over: smooth((u - 0.86) / 0.14) };
}

/** The parts a shade is made of, each one instanced mesh for all of them (limbs two to a shade). */
type Part = "torso" | "head" | "upper" | "fore" | "hand" | "thigh" | "shin";
const PARTS: readonly Part[] = ["torso", "head", "upper", "fore", "hand", "thigh", "shin"];
const PAIRED: ReadonlySet<Part> = new Set(["upper", "fore", "hand", "thigh", "shin"]);

/** The points wisps come off, kept for each shade as last drawn: head, neck, hands, pelvis, knees, ankles. */
const POINTS = 9;

/** Balls of a slinger's fire there's room for: all there can be in the air, and one in each slinger's hand. */
const FIRES = BOLTS + 6;

/**
 * Shades, drawn: their own instanced meshes (one a part for all of them), in one material of their own, and a
 * pool of wisps in it too, and the slingers' fire (one more instanced mesh each). `CrowdView` works out their joints as for anyone and hands
 * them over (`draw`); the crowd's own parts of a shade are left at no size. Everything is made at the start;
 * nothing is while a fight is on.
 */
export class ShadeView {
	readonly group = new THREE.Group();
	private readonly parts = new Map<Part, THREE.InstancedMesh>();
	private readonly wisps: THREE.InstancedMesh;
	private readonly fires: THREE.InstancedMesh;
	/** Every instanced mesh, and the per-instance numbers its material reads (see `shadeMaterial`). */
	private readonly data = new Map<
		THREE.InstancedMesh,
		{ a: THREE.InstancedBufferAttribute; b: THREE.InstancedBufferAttribute }
	>();
	/** The colour they glow (whoever called them up), and the clock their substance stirs by. */
	private readonly glow = glowUniform();
	private readonly clock = clockUniform();
	/** The one material they're all drawn in. */
	private readonly material = shadeMaterial(this.glow, this.clock);
	/** Each in the crowd: their place among the shades (-1: a person); and each shade's place in the crowd. */
	private readonly slotOf: Int32Array;
	private readonly who: Int32Array;
	private slots = 0;
	/** Each shade: how long it's been up, how long since it was struck down, and whether it was drawn this frame. */
	private readonly shown: Float32Array;
	private readonly dying: Float32Array;
	/** How far what glows in each has swelled (see `SHADE_LOOK.flare`), and how much broader than its height it is. */
	private readonly flare: Float32Array;
	private readonly bulk: Float32Array;
	/** Wisps owed to the fire in the air (see `owed`), and how many balls of it are drawn this frame. */
	private trail = 0;
	private burning = 0;
	/** Where its points were last drawn (see `POINTS`), and where it stood, and how big it was. */
	private readonly points: Float32Array;
	private readonly size: Float32Array;
	/** The wisps: where, which way, how fast it grows and rises, how old, how long it lasts, its size and seed. */
	private readonly wisp = {
		x: new Float32Array(SHADE_LOOK.pool),
		y: new Float32Array(SHADE_LOOK.pool),
		z: new Float32Array(SHADE_LOOK.pool),
		vx: new Float32Array(SHADE_LOOK.pool),
		vy: new Float32Array(SHADE_LOOK.pool),
		vz: new Float32Array(SHADE_LOOK.pool),
		/** Drawn out along this (a unit vector times how far). */
		sx: new Float32Array(SHADE_LOOK.pool),
		sy: new Float32Array(SHADE_LOOK.pool),
		sz: new Float32Array(SHADE_LOOK.pool),
		age: new Float32Array(SHADE_LOOK.pool),
		life: new Float32Array(SHADE_LOOK.pool),
		r: new Float32Array(SHADE_LOOK.pool),
		seed: new Float32Array(SHADE_LOOK.pool),
	};
	private next = 0;
	/** Wisps owed to each shade (a share of one carries over to the next frame). */
	private readonly owed: Float32Array;
	/** Its own generator: only to look at, never the fight's. */
	private rngState = 0x9e3779b9;
	private readonly m = new THREE.Matrix4();
	private readonly s = new THREE.Vector3();
	private readonly x = new THREE.Vector3();
	private readonly y = new THREE.Vector3();
	private readonly z = new THREE.Vector3();
	private readonly c = new THREE.Vector3();
	private readonly at = new THREE.Vector3();

	constructor(max: number) {
		this.group.name = "shades";
		this.slotOf = new Int32Array(max).fill(-1);
		this.who = new Int32Array(max).fill(-1);
		this.shown = new Float32Array(max);
		this.dying = new Float32Array(max);
		this.flare = new Float32Array(max);
		this.bulk = new Float32Array(max).fill(1);
		this.owed = new Float32Array(max);
		this.points = new Float32Array(max * POINTS * 3);
		this.size = new Float32Array(max).fill(1);
		const material = this.material;
		const shapes: Record<Part, THREE.BufferGeometry> = {
			torso: shadeTorso(),
			head: shadeHead(),
			upper: thinLimb(BODY.upperArm, 0.046, 0.036),
			fore: thinLimb(BODY.forearm, 0.038, 0.026),
			hand: claw(),
			thigh: thinLimb(BODY.thigh, 0.07, 0.048),
			// (Down to a point: below the knee they're going to smoke.)
			shin: thinLimb(BODY.shin, 0.05, 0.016),
		};
		// (Every mesh as many instances as the most any needs: three.js writes that number into the shader when it
		// keeps them in a uniform buffer, so meshes of different sizes would each want a program of their own.)
		const room = Math.max(max * 2, SHADE_LOOK.pool);
		for (const part of PARTS) {
			const mesh = this.instanced(shapes[part], material, room);
			mesh.castShadow = true;
			this.parts.set(part, mesh);
		}
		this.wisps = this.instanced(wispShape(), material, room);
		this.wisps.castShadow = false;
		this.fires = this.instanced(fireShape(), material, room);
		this.fires.castShadow = false;
	}

	/** An instanced mesh of a shape, with the numbers its material reads for each. */
	private instanced(geo: THREE.BufferGeometry, material: THREE.Material, count: number): THREE.InstancedMesh {
		const a = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
		const b = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
		a.setUsage(THREE.DynamicDrawUsage);
		b.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute("shadeA", a);
		geo.setAttribute("shadeB", b);
		const mesh = new THREE.InstancedMesh(geo, material, count);
		mesh.frustumCulled = false;
		mesh.count = 0;
		this.m.makeScale(0, 0, 0);
		for (let i = 0; i < count; i++) mesh.setMatrixAt(i, this.m);
		mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		this.group.add(mesh);
		this.data.set(mesh, { a, b });
		return mesh;
	}

	/** A number from 0 to 1. */
	private rnd(): number {
		this.rngState = (this.rngState + 0x6d2b79f5) | 0;
		let t = this.rngState;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	}

	/**
	 * Draw this crowd's shades from now on (a new fight's), glowing in `colour` (whoever calls them up: sRGB hex).
	 */
	bind(crowd: Crowd | null, colour: number): void {
		this.slotOf.fill(-1);
		this.who.fill(-1);
		this.slots = 0;
		this.shown.fill(0);
		this.dying.fill(0);
		this.flare.fill(0);
		this.bulk.fill(1);
		this.owed.fill(0);
		this.trail = 0;
		this.wisp.age.fill(0);
		this.wisp.life.fill(0);
		this.next = 0;
		this.clock.value = 0;
		for (const [i, p] of (crowd?.people ?? []).entries()) {
			if (i >= this.slotOf.length) break;
			if (p.shade < 0) continue;
			this.slotOf[i] = this.slots;
			this.who[this.slots] = i;
			this.slots++;
		}
		// The glow: the colour's own hue, bright and coloured whatever it was (a dark suit's colour too).
		const hsl = { h: 0, s: 0, l: 0 };
		new THREE.Color(colour).getHSL(hsl);
		this.glow.value.setHSL(hsl.h, Math.max(hsl.s, SHADE_LOOK.glow.saturation), SHADE_LOOK.glow.light);
		this.m.makeScale(0, 0, 0);
		for (const [mesh, { a, b }] of this.data) {
			for (let k = 0; k < mesh.instanceMatrix.count; k++) mesh.setMatrixAt(k, this.m);
			a.array.fill(0);
			b.array.fill(0);
			a.needsUpdate = true;
			b.needsUpdate = true;
			mesh.instanceMatrix.needsUpdate = true;
		}
		this.counts();
	}

	/** Draw as many as there are shades (none, outside survival and the scenes with them). */
	private counts(): void {
		for (const [part, mesh] of this.parts) mesh.count = PAIRED.has(part) ? this.slots * 2 : this.slots;
		this.wisps.count = this.slots > 0 ? SHADE_LOOK.pool : 0;
		this.fires.count = this.slots > 0 ? FIRES : 0;
	}

	/** Is somebody in the crowd a shade (drawn here, not by the crowd)? */
	has(i: number): boolean {
		return i < this.slotOf.length && (this.slotOf[i] as number) >= 0;
	}

	/** Lay a shade's every part where its joints say (`s`: its size). */
	draw(i: number, j: Readonly<ShadeJoints>, s: number): void {
		const slot = this.slotOf[i] as number;
		if (slot < 0) return;
		const part = (p: Part) => this.parts.get(p) as THREE.InstancedMesh;
		const wide = this.bulk[slot] as number;
		this.basis(j.side, j.spine, j.forward, j.pelvis, s, j.neck.distanceTo(j.pelvis) / (FIGURE.spine * s), wide);
		part("torso").setMatrixAt(slot, this.m);
		this.basis(j.side, j.spine, j.forward, j.neck, s, 1);
		part("head").setMatrixAt(slot, this.m);
		for (const k of [0, 1] as const) {
			const at = slot * 2 + k;
			this.limb(part("upper"), at, j.shoulder[k], j.elbow[k], j.side, s, BODY.upperArm, wide);
			this.limb(part("fore"), at, j.elbow[k], j.wrist[k], j.side, s, BODY.forearm, wide);
			const hand = this.c.copy(j.wrist[k]).sub(j.elbow[k]).add(j.wrist[k]);
			this.limb(part("hand"), at, j.wrist[k], hand, j.side, s, 0, wide);
			this.limb(part("thigh"), at, j.hip[k], j.knee[k], j.side, s, BODY.thigh, wide);
			this.limb(part("shin"), at, j.knee[k], j.ankle[k], j.side, s, BODY.shin, wide);
		}
		const pts = [j.head, j.neck, j.wrist[0], j.wrist[1], j.pelvis, j.knee[0], j.knee[1], j.ankle[0], j.ankle[1]];
		for (const [n, v] of pts.entries()) v.toArray(this.points, (slot * POINTS + n) * 3);
		this.size[slot] = s;
	}

	/** Nothing of a shade to be seen. */
	hide(i: number): void {
		const slot = this.slotOf[i] as number;
		if (slot < 0) return;
		this.m.makeScale(0, 0, 0);
		for (const [part, mesh] of this.parts) {
			if (PAIRED.has(part)) {
				mesh.setMatrixAt(slot * 2, this.m);
				mesh.setMatrixAt(slot * 2 + 1, this.m);
			} else mesh.setMatrixAt(slot, this.m);
		}
	}

	/**
	 * A frame on, once they've all been drawn: how far each has risen or burnt away, the wisps they give off, and
	 * those already off them drifting, rising and thinning out.
	 */
	update(crowd: Crowd | null, dt: number, terrain: Terrain | null): void {
		if (!crowd || this.slots === 0) return;
		this.clock.value += dt * SHADE_LOOK.stir;
		this.burning = 0;
		for (let slot = 0; slot < this.slots; slot++) {
			const p = crowd.people[this.who[slot] as number];
			if (p) this.follow(slot, p, dt, terrain, crowd.shades.fair);
		}
		this.fly(crowd.shades.bolts, dt);
		this.drift(dt);
		for (const [mesh, { a, b }] of this.data) {
			mesh.instanceMatrix.needsUpdate = true;
			a.needsUpdate = true;
			b.needsUpdate = true;
		}
	}

	/** A ball of fire at a point, this big across (a share of one thrown), stretched so far along the way it's going. */
	private fire(at: THREE.Vector3, size: number, seed: number, vx = 0, vy = 0, vz = 0): void {
		if (this.burning >= FIRES) return;
		const k = this.burning++;
		const r = SHADE_LOOK.fire.r * size;
		const speed = Math.hypot(vx, vy, vz);
		this.y.set(vx, vy, vz);
		if (speed < 1e-3) this.y.set(0, 1, 0);
		else this.y.multiplyScalar(1 / speed);
		this.x.set(this.y.z, 0, -this.y.x);
		if (this.x.lengthSq() < 1e-6) this.x.set(1, 0, 0);
		this.x.normalize();
		this.z.crossVectors(this.x, this.y);
		this.m.makeBasis(this.x, this.y, this.z);
		this.m.scale(this.s.set(r, r * (1 + 0.035 * speed), r));
		this.m.setPosition(at);
		this.fires.setMatrixAt(k, this.m);
		const { a, b } = this.data.get(this.fires) as {
			a: THREE.InstancedBufferAttribute;
			b: THREE.InstancedBufferAttribute;
		};
		const [small, whole] = SHADE_LOOK.fire.torn;
		a.setXYZW(k, small + (whole - small) * Math.min(1, size), 1, seed, at.y - 0.5);
		b.setXYZW(k, at.x, at.z, 0, 0);
	}

	/** What's in the air, a frame on: where the simulation has it, wisps coming off behind it. */
	private fly(bolts: readonly Bolt[], dt: number): void {
		const { trail, r } = SHADE_LOOK.fire;
		this.trail += trail * bolts.length * dt;
		for (const [n, bolt] of bolts.entries()) {
			this.fire(this.c.set(bolt.x, bolt.y, bolt.z), 1, bolt.from * 1.7, bolt.vx, bolt.vy, bolt.vz);
			for (let owed = Math.floor((this.trail + n) / bolts.length); owed > 0; owed--)
				this.emit(
					bolt.x + (this.rnd() - 0.5) * r,
					bolt.y + (this.rnd() - 0.5) * r,
					bolt.z + (this.rnd() - 0.5) * r,
					bolt.vx * 0.1,
					bolt.vy * 0.1,
					bolt.vz * 0.1,
					{ spread: 0.5, up: 0.5, r: 0.032, life: 0.4, drawn: 0.16, dx: bolt.vx, dz: bolt.vz },
				);
		}
		this.trail %= 1;
		// (And none where there's none.)
		this.m.makeScale(0, 0, 0);
		for (let k = this.burning; k < FIRES; k++) this.fires.setMatrixAt(k, this.m);
	}

	/** How far what glows in one should have swelled by now: with what's on its way of its, till it gets there. */
	private swells(p: Readonly<Person>): number {
		const h = p.haunt;
		if (!h || p.mood !== "rush") return 0;
		if (h.kind === "brute") return h.charge > 0 ? 1 : h.gather > 0 ? 1 - h.gather / BRUTE.gather : 0;
		if (h.kind === "slinger") return h.gather > 0 ? 0.8 * (1 - h.gather / SLINGER.gather) : 0;
		const home = SHADE.swing * (1 - SHADE.land);
		if (p.swing <= home) return 0;
		return h.wound > SHADE.swing ? (h.wound - p.swing) / (h.wound - home) : SHADE_LOOK.flare.quick;
	}

	/** One shade, a frame on. (`fair`: its blows land, and so it warns of them.) */
	private follow(slot: number, p: Readonly<Person>, dt: number, terrain: Terrain | null, fair: boolean): void {
		const there = !(p.mood === "away" || p.left < 0);
		const pts = this.points;
		const base = slot * POINTS * 3;
		const shown = this.shown[slot] as number;
		const dying = this.dying[slot] as number;
		if (!there) {
			// Gone back to the dust: what was left of it goes up in a last puff of smoke.
			if (dying > 0 && shown > 0) {
				for (let n = 0; n < SHADE_LOOK.bursts.gone; n++) {
					const at = base + (n % POINTS) * 3;
					this.emit(pts[at] as number, pts[at + 1] as number, pts[at + 2] as number, 0, 0, 0, {
						spread: 1.2,
						up: 2.2,
						r: 0.05,
						life: 1,
					});
				}
			}
			this.shown[slot] = 0;
			this.dying[slot] = 0;
			this.flare[slot] = 0;
			return;
		}
		const { up, down } = SHADE_LOOK.flare;
		const lit = this.flare[slot] as number;
		const flare = lit + Math.max(-down * dt, Math.min(up * dt, (fair ? this.swells(p) : 0) - lit));
		this.flare[slot] = flare;
		this.bulk[slot] = p.haunt?.kind === "brute" ? SHADE_LOOK.bulk : 1;
		const ground = p.y + (terrain ? terrain.settle(p.x, p.z, p.y) : 0);
		if (shown === 0) {
			// Rising out of the ground: smoke off it as it comes.
			for (let n = 0; n < SHADE_LOOK.bursts.rise; n++) {
				const a = this.rnd() * Math.PI * 2;
				const r = 0.15 + this.rnd() * 0.3;
				this.emit(p.x + Math.cos(a) * r, ground + 0.05, p.z + Math.sin(a) * r, 0, 0, 0, {
					spread: 0.5,
					up: 1.8 + this.rnd() * 1.2,
					r: 0.045,
					life: 0.7,
				});
			}
		}
		this.shown[slot] = shown + dt;
		const limp = p.mood === "fly" || p.mood === "dead" || p.mood === "held" || p.mood === "down";
		let dissolve = 0;
		if (limp) {
			if (dying === 0) {
				// Struck down: torn smoke off it, the way it's sent.
				for (let n = 0; n < SHADE_LOOK.bursts.struck; n++) {
					const at = base + (n % POINTS) * 3;
					this.emit(pts[at] as number, pts[at + 1] as number, pts[at + 2] as number, p.vx * 0.35, 0.5, p.vz * 0.35, {
						spread: 1.2,
						up: 0.6,
						r: 0.045,
						life: 0.6,
					});
				}
			}
			this.dying[slot] = dying + dt;
			const struck = Math.min(SHADE_LOOK.struck + SHADE_LOOK.fraying * dying, SHADE_LOOK.frayed);
			// Lying: burnt away as it waits to be dust.
			dissolve =
				p.mood === "dead" ? struck + (1 - struck) * (1 - Math.max(0, Math.min(1, p.left / SHADE.lies))) : struck;
		}
		const rise = Math.min(1, (shown + dt) / SHADE_LOOK.rise);
		// Wisps off it, by what it's doing.
		const running = p.mood === "rush" && Math.hypot(p.vx, p.vz) > 3;
		const rate = limp ? SHADE_LOOK.wisps.burning : running ? SHADE_LOOK.wisps.run : SHADE_LOOK.wisps.ranks;
		this.owed[slot] = (this.owed[slot] as number) + rate * dt * rise;
		while ((this.owed[slot] as number) >= 1) {
			this.owed[slot] = (this.owed[slot] as number) - 1;
			// (From anywhere on it: its head and shoulders most, its hands, its legs going to smoke.)
			const n = Math.floor(this.rnd() * POINTS);
			const at = base + n * 3;
			const s = this.size[slot] as number;
			this.emit(
				(pts[at] as number) + (this.rnd() - 0.5) * 0.12 * s,
				(pts[at + 1] as number) + (this.rnd() - 0.5) * 0.12 * s,
				(pts[at + 2] as number) + (this.rnd() - 0.5) * 0.12 * s,
				// (Left behind where it runs: drawn out along the way it went.)
				running ? p.vx * 0.12 : 0,
				0,
				running ? p.vz * 0.12 : 0,
				{
					spread: 0.35,
					up: limp ? 1.1 : 0.55,
					r: (running ? 0.04 : 0.035) * s,
					life: running ? 0.55 : 0.8,
					drawn: running ? Math.hypot(p.vx, p.vz) * 0.05 : 0,
					dx: p.vx,
					dz: p.vz,
				},
			);
		}
		if (p.haunt?.kind === "slinger" && p.mood === "rush") this.inHand(slot, p, p.haunt);
		// (Whether its legs go to smoke, and on top of that how far what glows in it has swelled.)
		const footFade = limp ? 0 : 1 + flare;
		const anchorX = p.x;
		const anchorZ = p.z;
		const seed = ((p.look % 97) / 97) * 10;
		for (const [part, mesh] of this.parts) {
			const { a, b } = this.data.get(mesh) as { a: THREE.InstancedBufferAttribute; b: THREE.InstancedBufferAttribute };
			const first = PAIRED.has(part) ? slot * 2 : slot;
			const last = PAIRED.has(part) ? first + 1 : first;
			for (let k = first; k <= last; k++) {
				a.setXYZW(k, dissolve, rise, seed, ground);
				b.setXYZW(k, anchorX, anchorZ, 0, footFade);
			}
		}
	}

	/** The fire a slinger has: an ember in its right hand, or between both and growing, and then in that hand to throw. */
	private inHand(slot: number, p: Readonly<Person>, h: Readonly<Haunt>): void {
		const { ember } = SHADE_LOOK.fire;
		const working = h.gather > 0;
		const u = working ? 1 - h.gather / SLINGER.gather : 0;
		// (Just thrown, there's nothing there till it has some more.)
		const since = SLINGER.rest - h.rest;
		const size = working ? ember + (1 - ember) * smooth(u / 0.7) : ember * smooth((since - 0.5) / 0.8);
		if (size < 0.02) return;
		const wrist = (n: number, out: THREE.Vector3) => out.fromArray(this.points, (slot * POINTS + n) * 3);
		const both = smooth(u / 0.25) * (1 - (working ? drawn(h).back : 0));
		const at = wrist(3, this.c).lerp(wrist(2, this.at), both * 0.5);
		// (Held out past the fingers.)
		const s = this.size[slot] as number;
		at.x += Math.sin(p.heading) * 0.13 * s;
		at.y += (0.04 + 0.05 * both) * s;
		at.z += Math.cos(p.heading) * 0.13 * s;
		this.fire(at, size, slot * 1.7);
	}

	/** A wisp set going (the oldest given up for it, if they're all in use). */
	private emit(
		x: number,
		y: number,
		z: number,
		vx: number,
		vy: number,
		vz: number,
		o: { spread: number; up: number; r: number; life: number; drawn?: number; dx?: number; dz?: number },
	): void {
		const w = this.wisp;
		const k = this.next;
		this.next = (this.next + 1) % SHADE_LOOK.pool;
		w.x[k] = x;
		w.y[k] = y;
		w.z[k] = z;
		w.vx[k] = vx + (this.rnd() - 0.5) * o.spread;
		w.vy[k] = vy + o.up * (0.6 + 0.4 * this.rnd());
		w.vz[k] = vz + (this.rnd() - 0.5) * o.spread;
		const dl = Math.hypot(o.dx ?? 0, o.dz ?? 0);
		const drawn = o.drawn ?? 0;
		if (dl > 1e-3 && drawn > 0) {
			w.sx[k] = ((o.dx as number) / dl) * drawn;
			w.sy[k] = 0;
			w.sz[k] = ((o.dz as number) / dl) * drawn;
		} else {
			w.sx[k] = 0;
			w.sy[k] = 0;
			w.sz[k] = 0;
		}
		w.age[k] = 0;
		w.life[k] = o.life * (0.75 + 0.5 * this.rnd());
		w.r[k] = o.r * (0.7 + 0.6 * this.rnd());
		w.seed[k] = this.rnd() * 10;
	}

	/** The wisps a frame on: slowed, rising, drawn out upward and thinning to nothing. */
	private drift(dt: number): void {
		const w = this.wisp;
		const { a, b } = this.data.get(this.wisps) as {
			a: THREE.InstancedBufferAttribute;
			b: THREE.InstancedBufferAttribute;
		};
		const drag = Math.exp(-2.6 * dt);
		const lift = Math.exp(-0.8 * dt);
		for (let k = 0; k < SHADE_LOOK.pool; k++) {
			const life = w.life[k] as number;
			if (life <= 0) continue;
			const age = (w.age[k] as number) + dt;
			w.age[k] = age;
			if (age >= life) {
				w.life[k] = 0;
				this.m.makeScale(0, 0, 0);
				this.wisps.setMatrixAt(k, this.m);
				continue;
			}
			w.vx[k] = (w.vx[k] as number) * drag;
			w.vz[k] = (w.vz[k] as number) * drag;
			// (Smoke: it rises, and keeps rising.)
			w.vy[k] = (w.vy[k] as number) * lift + 2.2 * dt;
			w.x[k] = (w.x[k] as number) + (w.vx[k] as number) * dt;
			w.y[k] = (w.y[k] as number) + (w.vy[k] as number) * dt;
			w.z[k] = (w.z[k] as number) + (w.vz[k] as number) * dt;
			const u = age / life;
			// A lick of smoke: thinning as it goes, drawn out along the way it's going (or the way it was left).
			const r = (w.r[k] as number) * (1 - 0.55 * u);
			const lx = w.sx[k] as number;
			const ly = w.sy[k] as number;
			const lz = w.sz[k] as number;
			const left = Math.hypot(lx, ly, lz) * (1 - u);
			const speed = Math.hypot(w.vx[k] as number, w.vy[k] as number, w.vz[k] as number);
			const stretch = r * (0.8 + 0.35 * speed) + left;
			if (left > 1e-3) this.y.set(lx, ly, lz).normalize();
			else this.y.set(w.vx[k] as number, (w.vy[k] as number) + 0.01, w.vz[k] as number).normalize();
			this.x.set(this.y.z, 0, -this.y.x);
			if (this.x.lengthSq() < 1e-6) this.x.set(1, 0, 0);
			this.x.normalize();
			this.z.crossVectors(this.x, this.y);
			this.m.makeBasis(this.x, this.y, this.z);
			this.m.scale(this.s.set(r, r + stretch, r));
			this.m.setPosition(w.x[k] as number, w.y[k] as number, w.z[k] as number);
			this.wisps.setMatrixAt(k, this.m);
			// (Ragged from the first, eaten away to nothing by the end.)
			a.setXYZW(k, 0.18 + 0.82 * u ** 1.4, 1, w.seed[k] as number, (w.y[k] as number) - 0.5);
			b.setXYZW(k, w.x[k] as number, w.z[k] as number, 1, 0);
		}
	}

	/** Show one of each (at no size) so the material is made ready before a fight, or put them back. */
	showExtras(on: boolean): void {
		if (on) for (const mesh of this.data.keys()) mesh.count = Math.max(mesh.count, 1);
		else this.counts();
	}

	/** `this.m`: these axes (scaled by `s`, the second by `stretch` too and the others by `wide`), at `at`. */
	private basis(
		x: THREE.Vector3,
		y: THREE.Vector3,
		z: THREE.Vector3,
		at: THREE.Vector3,
		s: number,
		stretch: number,
		wide = 1,
	): void {
		this.m.makeBasis(x, y, z);
		this.m.scale(this.s.set(s * wide, s * stretch, s * wide));
		this.m.setPosition(at);
	}

	/** A limb hung from its joint `from`, its length toward `to` (as `CrowdView` lays the crowd's). */
	private limb(
		mesh: THREE.InstancedMesh,
		at: number,
		from: THREE.Vector3,
		to: THREE.Vector3,
		side: THREE.Vector3,
		s: number,
		length: number,
		wide = 1,
	): void {
		const up = this.y.subVectors(from, to);
		const far = up.length();
		if (far < 1e-6) up.set(0, 1, 0);
		else up.multiplyScalar(1 / far);
		this.x.copy(side).addScaledVector(up, -side.dot(up));
		if (this.x.lengthSq() < 1e-6) this.x.set(up.z, 0, -up.x);
		if (this.x.lengthSq() < 1e-6) this.x.set(1, 0, 0);
		this.x.normalize();
		this.z.crossVectors(this.x, up);
		const stretch = length > 0 ? Math.min(1.3, Math.max(0.8, far / (length * s))) : 1;
		this.basis(this.x, up, this.z, from, s, stretch, wide);
		mesh.setMatrixAt(at, this.m);
	}

	/** Triangles a shade is drawn with, and a wisp (for the budget). */
	get triangles(): { shade: number; wisp: number } {
		let shade = 0;
		for (const [part, mesh] of this.parts) shade += (tris(mesh.geometry) * (PAIRED.has(part) ? 2 : 1)) as number;
		return { shade, wisp: tris(this.wisps.geometry) };
	}
}

type Glow = ReturnType<typeof glowUniform>;
type Clock = ReturnType<typeof clockUniform>;
const glowUniform = () => uniform(new THREE.Color());
const clockUniform = () => uniform(0);

const tris = (g: THREE.BufferGeometry) => (g.index ? g.index.count : (g.getAttribute("position")?.count ?? 0)) / 3;

/**
 * The one material every shade and wisp is drawn in, and their fire. What each instance is at is in two numbers a
 * piece (`shadeA`: how far burnt away, how far risen, its seed, the ground it stands on; `shadeB`: where it stands,
 * whether it's a wisp, and whether its legs go to smoke at the ground, 1, with how far its glow has swelled on top of
 * that), and each point of a shape says whether it glows (`lit`: the eyes; twice that, and it never burns through: the
 * heart of a ball of fire). Edges, the
 * front as it rises and what's burning away are cut out (`maskNode`, shadows too) along stirring noise; its outline
 * ripples. Gritty: lit smoke, near black, the glow round its edges, in veins and in what's burning. Comic: flat ink,
 * a band of the glow inside the outline, the same veins and eyes.
 */
function shadeMaterial(glow: Glow, clock: Clock): THREE.Material {
	const A = attribute("shadeA", "vec4");
	const B = attribute("shadeB", "vec4");
	const lit = attribute("lit", "float");
	const dissolve = A.x;
	const rise = A.y;
	const seed = A.z;
	const anchor = vec3(B.x, A.w, B.y);
	const flow = vec3(seed.mul(1.7), clock.negate(), seed.mul(0.9));
	// The outline ripples (the point pushed out or in along its normal; instanced, so this is in the world).
	const ripple = mx_noise_float(positionLocal.sub(anchor).mul(4.5).add(flow.mul(1.3)));
	const position = positionLocal.add(normalLocal.mul(ripple.mul(0.016).add(dissolve.mul(0.025))));
	// Where in its smoke a point is, carried with it as it runs.
	const rel = positionWorld.sub(anchor);
	// (A wisp, `shadeB.z`: finer grained, and eaten away soft at its edges.)
	const wisp = B.z;
	const body = float(1).sub(wisp);
	const n = clamp(
		mx_fractal_noise_float(rel.mul(wisp.mul(7).add(3.2)).add(flow), 2)
			.mul(0.55)
			.add(0.5),
		0,
		1,
	);
	const facing = abs(dot(normalView, positionViewDirection));
	const edge = float(1).sub(facing);
	// Cut away: by how far it's burnt, at its outline, and toward the ground (its legs going to smoke).
	const flare = clamp(B.w.sub(1), 0, 1);
	const toGround = smoothstep(0.34, 0.02, rel.y).mul(clamp(B.w, 0, 1));
	const eaten = max(
		dissolve.mul(1.15).sub(0.04),
		max(max(pow(edge, 4).mul(0.7), pow(edge, 1.4).mul(wisp)), toGround.mul(0.95)).mul(float(1).sub(lit)),
	).mul(float(1).sub(step(1.5, lit)));
	// Rising: shown from the feet up, its front ragged.
	const front = rise.mul(2.7).sub(0.35).add(n.sub(0.5).mul(0.5)).sub(rel.y);
	const kept = n.sub(eaten);
	const material = look().shading === "pbr" ? new THREE.MeshStandardNodeMaterial() : new THREE.MeshBasicNodeMaterial();
	material.maskNode = kept.greaterThan(0).and(front.greaterThan(0).or(rise.greaterThanEqual(1)));
	material.positionNode = position;
	// Burning: what's just inside a cut-away edge (but the outline's own) or the rising front.
	const burning = max(
		float(1)
			.sub(smoothstep(0, 0.09, kept))
			.mul(step(0.05, max(dissolve, toGround))),
		float(1)
			.sub(smoothstep(0, 0.14, front))
			.mul(step(rise, 0.999)),
	);
	// Veins of the glow through it, moving; broader as it swells.
	const vein = smoothstep(flare.mul(0.09).add(0.05), 0.0, abs(mx_noise_float(rel.mul(5.5).add(flow.mul(1.6))))).mul(
		body,
	);
	// (A thin line of it round the outline: a band as wide as the fresnel's would fill a thin limb with it.)
	const rim = smoothstep(0.72, 0.97, edge).mul(body);
	const eye = mix(glow, vec3(1, 1, 1), 0.3);
	if (material instanceof THREE.MeshStandardNodeMaterial) {
		// Smoke, near black, a little lighter where it's thin; the glow only at its edges, in its veins and eyes, and
		// where it's burning (a wisp's less: flakes of ash, their edges still alight).
		material.colorNode = mix(vec3(0.005, 0.005, 0.007), vec3(0.03, 0.029, 0.033), n);
		material.roughnessNode = float(0.9);
		material.metalnessNode = float(0);
		material.emissiveNode = glow
			.mul(
				rim
					.mul(flare.mul(1.4).add(1.6))
					.add(vein.mul(facing).mul(flare.mul(3.4).add(0.45)))
					.add(burning.mul(body.mul(2.2).add(wisp.mul(0.7)))),
			)
			.add(eye.mul(lit).mul(flare.mul(5).add(4.5)));
	} else {
		// Ink, a band of the glow inside the outline, an inked line round that.
		const ink = vec3(0.035, 0.032, 0.05);
		const band = step(float(0.64).sub(flare.mul(0.12)), edge)
			.mul(float(1).sub(step(0.9, edge)))
			.mul(body);
		let colour = mix(ink, glow.mul(0.85), band);
		colour = mix(colour, glow.mul(flare.mul(0.7).add(0.6)), vein.mul(float(1).sub(band)));
		colour = mix(colour, glow.mul(1.3), burning);
		material.colorNode = mix(colour, eye.mul(1.2), clamp(lit, 0, 1));
	}
	return material;
}

/** Shapes as one geometry, indexed: positions, normals, and whether each point glows (`lit`). */
function joined(parts: readonly [THREE.BufferGeometry, number][]): THREE.BufferGeometry {
	const pos: number[] = [];
	const nor: number[] = [];
	const glow: number[] = [];
	const index: number[] = [];
	for (const [p, l] of parts) {
		if (!p.getAttribute("normal")) p.computeVertexNormals();
		const P = p.getAttribute("position") as THREE.BufferAttribute;
		const N = p.getAttribute("normal") as THREE.BufferAttribute;
		const start = pos.length / 3;
		for (let i = 0; i < P.count; i++) {
			pos.push(P.getX(i), P.getY(i), P.getZ(i));
			nor.push(N.getX(i), N.getY(i), N.getZ(i));
			glow.push(l);
		}
		if (p.index) for (let i = 0; i < p.index.count; i++) index.push(start + p.index.getX(i));
		else for (let i = 0; i < P.count; i++) index.push(start + i);
	}
	const out = new THREE.BufferGeometry();
	out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
	out.setAttribute("lit", new THREE.Float32BufferAttribute(glow, 1));
	out.setIndex(index);
	return out;
}

/** A limb as `crowdBodies` has them, thinner (its joint at the origin, hanging down -y). */
function thinLimb(length: number, r0: number, r1: number): THREE.BufferGeometry {
	const rings: Ring[] = [];
	const cap = 2;
	for (let i = 0; i <= cap; i++) {
		const a = Math.PI - (i / cap) * (Math.PI / 2);
		const r = r1 * Math.sin(a);
		rings.push({ y: -length + r1 * 0.7 * Math.cos(a), w: r, f: r, k: r });
	}
	for (let i = 1; i < 3; i++) {
		const t = 1 - i / 3;
		const r = r0 + (r1 - r0) * t;
		rings.push({ y: -length * t, w: r, f: r, k: r });
	}
	for (let i = 0; i <= cap; i++) {
		const a = Math.PI / 2 - (i / cap) * (Math.PI / 2);
		const r = r0 * Math.sin(a);
		rings.push({ y: r0 * 0.7 * Math.cos(a), w: r, f: r, k: r });
	}
	return joined([[loft(rings, 5), 0]]);
}

/**
 * A gaunt body, from the pelvis (its origin) up to the neck: broad, sharp shoulders, a chest caved in, a waist
 * pinched, and below the hips a ragged trail of smoke (cut away by the material at the ground and its edges).
 */
function shadeTorso(): THREE.BufferGeometry {
	const y = BODY.shoulderY;
	const top = FIGURE.spine;
	const rings: Ring[] = [
		{ y: -0.4, w: 0, f: 0, k: 0 },
		{ y: -0.36, w: 0.07, f: 0.05, k: 0.07, cz: -0.03 },
		{ y: -0.16, w: 0.15, f: 0.09, k: 0.12, cz: -0.02, n: 2.2 },
		{ y: 0.04, w: 0.135, f: 0.085, k: 0.1, n: 2.2 },
		{ y: 0.18, w: 0.11, f: 0.075, k: 0.085, n: 2.1 },
		{ y: 0.36, w: 0.165, f: 0.09, k: 0.105, cz: -0.01, n: 2.4 },
		{ y: y - 0.02, w: 0.235, f: 0.08, k: 0.11, cz: -0.02, n: 3 },
		{ y: y + 0.05, w: 0.15, f: 0.06, k: 0.09, cz: -0.02, n: 2.4 },
		{ y: top - 0.01, w: 0.055, f: 0.045, k: 0.05 },
		{ y: top, w: 0, f: 0, k: 0 },
	];
	return joined([[loft(rings, 8), 0]]);
}

/** A long, narrow skull on its neck (the neck's foot at the origin), a heavy brow, and two slits of eyes that glow. */
function shadeHead(): THREE.BufferGeometry {
	const neck = new THREE.CylinderGeometry(0.036, 0.044, 0.13, 6, 1, true);
	neck.deleteAttribute("uv");
	neck.translate(0, 0.03, 0);
	const skull: Ring[] = [
		{ y: -0.14, w: 0, f: 0, k: 0 },
		{ y: -0.135, w: 0.022, f: 0.05, k: 0.01, cz: 0.025 },
		{ y: -0.09, w: 0.055, f: 0.08, k: 0.05, cz: 0.012 },
		{ y: -0.03, w: 0.074, f: 0.094, k: 0.088 },
		// (The brow, jutting over the eyes.)
		{ y: 0.03, w: 0.082, f: 0.112, k: 0.1 },
		{ y: 0.09, w: 0.074, f: 0.09, k: 0.11 },
		{ y: 0.14, w: 0.045, f: 0.045, k: 0.07, cz: -0.015 },
		{ y: 0.158, w: 0, f: 0, k: 0, cz: -0.02 },
	];
	const face = loft(skull, 8);
	face.deleteAttribute("uv");
	face.translate(0, FIGURE.neck, 0);
	const eye = (side: number) => {
		const g = new THREE.SphereGeometry(1, 6, 4);
		g.deleteAttribute("uv");
		g.scale(0.024, 0.009, 0.012);
		// (Slanted down toward the nose.)
		g.rotateZ(side * 0.32);
		g.translate(side * 0.034, FIGURE.neck + 0.012, 0.096);
		return g;
	};
	return joined([
		[neck, 0],
		[face, 0],
		[eye(1), 1],
		[eye(-1), 1],
	]);
}

/** A hand hanging from the wrist, long, its fingers to points. */
function claw(): THREE.BufferGeometry {
	const palm = new THREE.SphereGeometry(1, 6, 4);
	palm.deleteAttribute("uv");
	palm.scale(0.03, 0.05, 0.018);
	palm.translate(0, -0.045, 0);
	const parts: [THREE.BufferGeometry, number][] = [[palm, 0]];
	for (const x of [-0.018, 0, 0.018]) {
		const finger = new THREE.ConeGeometry(0.009, 0.1, 4, 1);
		finger.deleteAttribute("uv");
		// (Point down, hooked a little forward.)
		finger.rotateX(Math.PI - 0.25);
		finger.translate(x, -0.12, 0.012);
		parts.push([finger, 0]);
	}
	return joined(parts);
}

/** A ball of a slinger's fire, one across: a shell for the material to tear holes in, and a bright heart inside it. */
function fireShape(): THREE.BufferGeometry {
	const ball = (r: number, u: number, v: number) => {
		const g = new THREE.SphereGeometry(r, u, v);
		g.deleteAttribute("uv");
		return g;
	};
	return joined([
		[ball(1, 9, 7), 0],
		[ball(0.52, 7, 5), 2],
	]);
}

/** A wisp: a rough ball (drawn out along the way it's going, and eaten away by the material). */
function wispShape(): THREE.BufferGeometry {
	const g = new THREE.SphereGeometry(1, 6, 5);
	g.deleteAttribute("uv");
	return joined([[g, 0]]);
}
