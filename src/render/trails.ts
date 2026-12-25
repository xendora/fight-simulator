import { attribute, float, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";
import { type Limb, strikingLimb } from "../anim/moveAnims";
import { MOVES } from "../content/moves";
import type { FighterState } from "../sim/fighter";
import { type HeroRig, OVER_FIGHTERS } from "./heroRig";
import { look } from "./look";

/**
 * The smear a fist or foot leaves in the air when it's thrown hard: what a
 * camera's shutter makes of something that fast. A faint ribbon behind
 * whichever hand or foot is moving fastest, while a strike is on and only
 * once it's really moving, thinning and fading out behind it in a tenth of
 * a second. A strike made with an elbow, a knee, the head or a shoulder
 * leaves it behind that instead (`strikingLimb`). Only to look at.
 *
 * Each fighter has one ribbon, built at the start and reused for every
 * strike (its points are rewritten in place), so nothing is made mid-fight.
 */
export const TRAIL = {
	/** How fast (m/s) a hand or foot must be going to leave a trail. */
	minSpeed: 7,
	/** And by how fast it's at its strongest. */
	fullSpeed: 14,
	/** How long a point of it lasts (seconds of game time: longer in slow motion, as it should be). */
	life: 0.11,
	/** How wide it is where it leaves the hand or foot (metres), and how strong at most. */
	width: 0.22,
	opacity: 0.38,
	/** Points kept along it. */
	points: 14,
	/** The hotter the fight (see HEAT), the wider, stronger and longer it is: so many times as much, at the hottest. */
	hot: { width: 1.5, opacity: 1.9, life: 1.5 },
};

/** The hands and feet: of these, a punch or kick trails the fastest. */
const ENDS: readonly Limb[] = ["fistL", "fistR", "footL", "footR"];
/** Everything that can strike, each followed every frame so its speed is known when a strike is made with it. */
const LIMBS: readonly Limb[] = [...ENDS, "elbowL", "elbowR", "kneeL", "kneeR", "head", "shoulderL", "shoulderR"];

interface Point {
	x: number;
	y: number;
	z: number;
	age: number;
	/** How strong it was when laid (0..1, by speed). */
	strength: number;
}

class Trail {
	readonly mesh: THREE.Mesh;
	private readonly positions: Float32Array;
	private readonly fades: Float32Array;
	private readonly geometry: THREE.BufferGeometry;
	/** Newest first. */
	private readonly points: Point[] = [];
	/** Where each hand and foot was last frame (to tell how fast each is going). */
	private readonly was = new Map<Limb, THREE.Vector3>();
	private known = false;
	/** The one it's following this strike. */
	private limb: Limb | null = null;
	/** How hot the fight is (see HEAT). */
	heat = 0;
	private readonly at = new THREE.Vector3();
	private readonly side = new THREE.Vector3();
	private readonly along = new THREE.Vector3();
	private readonly toEye = new THREE.Vector3();

	constructor(material: THREE.Material) {
		const n = TRAIL.points;
		this.positions = new Float32Array(n * 2 * 3);
		this.fades = new Float32Array(n * 2);
		const geo = new THREE.BufferGeometry();
		geo.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
		geo.setAttribute("fade", new THREE.BufferAttribute(this.fades, 1).setUsage(THREE.DynamicDrawUsage));
		// (Which edge of the ribbon each point is on: it's soft at both, strongest along the middle.)
		const edges = new Float32Array(n * 2);
		for (let i = 0; i < n; i++) edges.set([-1, 1], i * 2);
		geo.setAttribute("edge", new THREE.BufferAttribute(edges, 1));
		const index: number[] = [];
		for (let i = 0; i < n - 1; i++) {
			const a = i * 2;
			index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
		}
		geo.setIndex(index);
		geo.setDrawRange(0, 0);
		this.geometry = geo;
		for (const l of LIMBS) this.was.set(l, new THREE.Vector3());
		this.mesh = new THREE.Mesh(geo, material);
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 5;
		this.mesh.name = "trail";
	}

	update(dt: number, rig: HeroRig, state: Readonly<FighterState>, camera: THREE.Camera): void {
		for (const p of this.points) p.age += dt;
		while (this.points.length > 0 && (this.points[this.points.length - 1] as Point).age > this.life) this.points.pop();
		// The fastest hand or foot, while a strike is on; or, a strike made with anything else, that.
		const a = state.action;
		const striking = a.kind === "attack" && !state.koed;
		const move = striking ? a.move : null;
		const part = move ? MOVES[move].part : "fist";
		const only = move && part !== "fist" && part !== "foot" ? strikingLimb(move) : null;
		let best: Limb | null = null;
		let bestSpeed = 0;
		for (const l of LIMBS) {
			const was = this.was.get(l) as THREE.Vector3;
			rig.worldPosition(l, this.at);
			const speed = this.known ? this.at.distanceTo(was) / dt : 0;
			was.copy(this.at);
			const candidate = only === null ? ENDS.includes(l) : l === only;
			if (striking && candidate && speed > bestSpeed) {
				bestSpeed = speed;
				best = l;
			}
		}
		this.known = true;
		// It follows whichever is fastest; when another takes over (a kick after a punch), the ribbon starts afresh from it.
		// (Slowing at the end of a swing, it lets what's there fade.)
		if (!striking) this.limb = null;
		else if (best !== null && bestSpeed >= TRAIL.minSpeed) {
			if (this.limb !== null && best !== this.limb) this.points.length = 0;
			this.limb = best;
			const p = this.was.get(best) as THREE.Vector3;
			const strength = Math.min(1, (bestSpeed - TRAIL.minSpeed) / (TRAIL.fullSpeed - TRAIL.minSpeed));
			this.points.unshift({ x: p.x, y: p.y, z: p.z, age: 0, strength });
			if (this.points.length > TRAIL.points) this.points.pop();
		}
		this.draw(camera);
	}

	/** How long a point of it lasts, as hot as the fight is. */
	private get life(): number {
		return TRAIL.life * (1 + (TRAIL.hot.life - 1) * this.heat);
	}

	/** Lay the ribbon along the points: across the way it goes and the way to the eye, thinning and fading as it ages. */
	private draw(camera: THREE.Camera): void {
		const pts = this.points;
		if (pts.length < 2) {
			this.geometry.setDrawRange(0, 0);
			return;
		}
		const life = this.life;
		const width = TRAIL.width * (1 + (TRAIL.hot.width - 1) * this.heat);
		const opacity = TRAIL.opacity * (1 + (TRAIL.hot.opacity - 1) * this.heat);
		for (let i = 0; i < pts.length; i++) {
			const p = pts[i] as Point;
			const q = pts[Math.min(pts.length - 1, i + 1)] as Point;
			const o = pts[Math.max(0, i - 1)] as Point;
			this.along.set(q.x - o.x, q.y - o.y, q.z - o.z);
			this.toEye.set(camera.position.x - p.x, camera.position.y - p.y, camera.position.z - p.z);
			this.side.crossVectors(this.along, this.toEye);
			if (this.side.lengthSq() < 1e-10) this.side.set(0, 1, 0);
			const left = 1 - p.age / life;
			this.side.normalize().multiplyScalar(width * 0.5 * left);
			const k = i * 6;
			this.positions[k] = p.x + this.side.x;
			this.positions[k + 1] = p.y + this.side.y;
			this.positions[k + 2] = p.z + this.side.z;
			this.positions[k + 3] = p.x - this.side.x;
			this.positions[k + 4] = p.y - this.side.y;
			this.positions[k + 5] = p.z - this.side.z;
			// (Faded right at the hand, so the ribbon starts out of the fist, not on top of it.)
			const lead = i === 0 ? 0.3 : 1;
			const fade = opacity * p.strength * left * left * lead;
			this.fades[i * 2] = fade;
			this.fades[i * 2 + 1] = fade;
		}
		(this.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
		(this.geometry.getAttribute("fade") as THREE.BufferAttribute).needsUpdate = true;
		this.geometry.setDrawRange(0, (pts.length - 1) * 6);
	}

	/** A ribbon on show (the warm-up, so its shader is built before the fight). */
	showAt(at: THREE.Vector3): void {
		const n = TRAIL.points;
		for (let i = 0; i < n; i++) {
			this.positions.set([at.x + i * 0.01, at.y, at.z, at.x + i * 0.01, at.y + 0.01, at.z], i * 6);
			this.fades[i * 2] = 0;
			this.fades[i * 2 + 1] = 0;
		}
		(this.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
		(this.geometry.getAttribute("fade") as THREE.BufferAttribute).needsUpdate = true;
		this.geometry.setDrawRange(0, (n - 1) * 6);
	}

	clear(): void {
		this.points.length = 0;
		this.known = false;
		this.limb = null;
		this.geometry.setDrawRange(0, 0);
	}
}

/** Both fighters' trails, in one material. */
export class Trails {
	readonly group = new THREE.Group();
	private readonly trails: Trail[];

	constructor(count: number) {
		this.group.name = "trails";
		const material = new THREE.MeshBasicNodeMaterial({
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			...OVER_FIGHTERS,
			fog: true,
		});
		// A pale smear of air: a little warm in the gritty look's sun, white in the comic one.
		const tone = look().shading === "pbr" ? new THREE.Color(0xf2e6d6) : new THREE.Color(0xffffff);
		material.colorNode = vec3(tone.r, tone.g, tone.b);
		const edge = attribute("edge", "float");
		material.opacityNode = attribute("fade", "float").mul(float(1).sub(edge.mul(edge)));
		this.trails = Array.from({ length: count }, () => new Trail(material));
		for (const t of this.trails) this.group.add(t.mesh);
	}

	/** Follow each fighter's hands and feet, and whatever else strikes (game seconds: nothing moves while paused), in a fight this hot. */
	update(
		dt: number,
		rigs: readonly HeroRig[],
		states: readonly Readonly<FighterState>[],
		camera: THREE.Camera,
		heat = 0,
	): void {
		if (dt <= 0) return;
		for (const [i, t] of this.trails.entries()) {
			t.heat = heat;
			const rig = rigs[i];
			const state = states[i];
			if (rig && state) t.update(dt, rig, state, camera);
		}
	}

	/** Show them all for the warm-up (or stop). */
	showExtras(on: boolean, at: THREE.Vector3 = new THREE.Vector3()): void {
		for (const t of this.trails) {
			if (on) t.showAt(at);
			else t.clear();
		}
	}

	/** A new fight: nothing trailing. */
	clear(): void {
		for (const t of this.trails) t.clear();
	}
}
