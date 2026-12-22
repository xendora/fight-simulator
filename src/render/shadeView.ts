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
import type { Crowd, Person } from "../sim/crowd";
import { SHADE } from "../sim/crowd";
import { BODY } from "./crowdBodies";
import { loft, type Ring } from "./heroShapes";
import { look } from "./look";

/**
 * How shades look (see `SHADE` in the simulation): not people but smoke in a body's shape, near black, lit from
 * inside in the colour of whoever called them (their glow, its hue kept and made bright), with eyes of it. Their
 * edges are eaten away and stir, their legs go to smoke at the ground, and wisps of them (flakes of ash, burning at the
 * edges) trail off as they run and go up as they burn.
 * They rise out of the ground (the body shown from the feet up, its front burning) and, put down, burn away from
 * the edges into smoke. Times in seconds, sizes in metres.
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
export function shadePose(p: Readonly<Person>, t: number, w: ShadeSwing): { lean: number; roll: number; bob: number } {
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
	if (p.swing > 0) {
		// A blow: the claw drawn back high, then raked down and round.
		const u = 1 - p.swing / SHADE.swing;
		const out = u < 0.45 ? 2.4 + 0.4 * (u / 0.45) : 2.8 - 2.6 * Math.min(1, (u - 0.45) / 0.2);
		if (p.look % 2) {
			w.armR = out;
			w.elbowR = 0.5;
		} else {
			w.armL = out;
			w.elbowL = 0.5;
		}
		w.out = 0.22;
	}
	return {
		lean: running ? 0.5 : 0.08,
		roll: running ? 0 : Math.sin(t * 1.3) * 0.05,
		bob: running ? Math.abs(Math.cos(p.stride)) * 0.08 : Math.sin(t * 2.2) * 0.015,
	};
}

/** The parts a shade is made of, each one instanced mesh for all of them (limbs two to a shade). */
type Part = "torso" | "head" | "upper" | "fore" | "hand" | "thigh" | "shin";
const PARTS: readonly Part[] = ["torso", "head", "upper", "fore", "hand", "thigh", "shin"];
const PAIRED: ReadonlySet<Part> = new Set(["upper", "fore", "hand", "thigh", "shin"]);

/** The points wisps come off, kept for each shade as last drawn: head, neck, hands, pelvis, knees, ankles. */
const POINTS = 9;

/**
 * Shades, drawn: their own instanced meshes (one a part for all of them), in one material of their own, and a
 * pool of wisps in it too (one more instanced mesh). `CrowdView` works out their joints as for anyone and hands
 * them over (`draw`); the crowd's own parts of a shade are left at no size. Everything is made at the start;
 * nothing is while a fight is on.
 */
export class ShadeView {
	readonly group = new THREE.Group();
	private readonly parts = new Map<Part, THREE.InstancedMesh>();
	private readonly wisps: THREE.InstancedMesh;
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

	constructor(max: number) {
		this.group.name = "shades";
		this.slotOf = new Int32Array(max).fill(-1);
		this.who = new Int32Array(max).fill(-1);
		this.shown = new Float32Array(max);
		this.dying = new Float32Array(max);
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
		this.owed.fill(0);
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
		this.basis(j.side, j.spine, j.forward, j.pelvis, s, j.neck.distanceTo(j.pelvis) / (FIGURE.spine * s));
		part("torso").setMatrixAt(slot, this.m);
		this.basis(j.side, j.spine, j.forward, j.neck, s, 1);
		part("head").setMatrixAt(slot, this.m);
		for (const k of [0, 1] as const) {
			const at = slot * 2 + k;
			this.limb(part("upper"), at, j.shoulder[k], j.elbow[k], j.side, s, BODY.upperArm);
			this.limb(part("fore"), at, j.elbow[k], j.wrist[k], j.side, s, BODY.forearm);
			this.limb(part("hand"), at, j.wrist[k], this.c.copy(j.wrist[k]).sub(j.elbow[k]).add(j.wrist[k]), j.side, s, 0);
			this.limb(part("thigh"), at, j.hip[k], j.knee[k], j.side, s, BODY.thigh);
			this.limb(part("shin"), at, j.knee[k], j.ankle[k], j.side, s, BODY.shin);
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
		for (let slot = 0; slot < this.slots; slot++) {
			const p = crowd.people[this.who[slot] as number];
			if (p) this.follow(slot, p, dt, terrain);
		}
		this.drift(dt);
		for (const [mesh, { a, b }] of this.data) {
			mesh.instanceMatrix.needsUpdate = true;
			a.needsUpdate = true;
			b.needsUpdate = true;
		}
	}

	/** One shade, a frame on. */
	private follow(slot: number, p: Readonly<Person>, dt: number, terrain: Terrain | null): void {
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
			return;
		}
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
		const footFade = limp ? 0 : 1;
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

	/** `this.m`: these axes (scaled by `s`, the second by `stretch` too), at `at`. */
	private basis(
		x: THREE.Vector3,
		y: THREE.Vector3,
		z: THREE.Vector3,
		at: THREE.Vector3,
		s: number,
		stretch: number,
	): void {
		this.m.makeBasis(x, y, z);
		this.m.scale(this.s.set(s, s * stretch, s));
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
		this.basis(this.x, up, this.z, from, s, stretch);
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
 * The one material every shade and wisp is drawn in. What each instance is at is in two numbers a piece (`shadeA`:
 * how far burnt away, how far risen, its seed, the ground it stands on; `shadeB`: where it stands, and whether its
 * legs go to smoke at the ground), and each point of a shape says whether it glows (`lit`: the eyes). Edges, the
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
	const toGround = smoothstep(0.34, 0.02, rel.y).mul(B.w);
	const eaten = max(
		dissolve.mul(1.15).sub(0.04),
		max(max(pow(edge, 4).mul(0.7), pow(edge, 1.4).mul(wisp)), toGround.mul(0.95)).mul(float(1).sub(lit)),
	);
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
	// Veins of the glow through it, moving.
	const vein = smoothstep(0.05, 0.0, abs(mx_noise_float(rel.mul(5.5).add(flow.mul(1.6))))).mul(body);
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
					.mul(1.6)
					.add(vein.mul(facing).mul(0.45))
					.add(burning.mul(body.mul(2.2).add(wisp.mul(0.7)))),
			)
			.add(eye.mul(lit).mul(4.5));
	} else {
		// Ink, a band of the glow inside the outline, an inked line round that.
		const ink = vec3(0.035, 0.032, 0.05);
		const band = step(0.64, edge)
			.mul(float(1).sub(step(0.9, edge)))
			.mul(body);
		let colour = mix(ink, glow.mul(0.85), band);
		colour = mix(colour, glow.mul(0.6), vein.mul(float(1).sub(band)));
		colour = mix(colour, glow.mul(1.3), burning);
		material.colorNode = mix(colour, eye.mul(1.2), lit);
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

/** A wisp: a rough ball (drawn out along the way it's going, and eaten away by the material). */
function wispShape(): THREE.BufferGeometry {
	const g = new THREE.SphereGeometry(1, 6, 5);
	g.deleteAttribute("uv");
	return joined([[g, 0]]);
}
