import {
	abs,
	float,
	instancedDynamicBufferAttribute,
	mix,
	smoothstep,
	step,
	texture,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { Levels } from "../anim/kerbs";
import { BLAST_LOOK } from "../content/blast";
import type { Made } from "../content/city";
import { DAMAGE } from "../content/damage";
import { CLOUDS, type Cloud, type CloudKind, DUST } from "../content/dust";
import { KICKING_PARTS, MOVES, type MoveId } from "../content/moves";
import { PROP_SPECS } from "../content/props";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import type { Vec3 } from "../sim/vec";
import { DamageNumbers, type ScreenBox } from "./damageNumbers";
import { dustMaterial, leftBefore, SMOKES } from "./dust";
import { markSize } from "./fightCamera";
import { noiseTexture } from "./fireView";
import { OVER_FIGHTERS } from "./heroRig";
import { heft, showWeight } from "./impact";
import { look } from "./look";
import { RAIN } from "./rain";
import { feltFrom, Shake } from "./shake";
import { type Alight, WEATHER } from "./weather";

interface Burst {
	root: THREE.Group;
	style: BurstStyle;
	rays: THREE.Mesh[];
	age: number;
	life: number;
	size: number;
	materials: THREE.MeshBasicMaterial[];
}

/** Something flat on the ground: a stomp's shockwave or the crater it leaves. */
interface GroundMark {
	mesh: THREE.Mesh;
	material: THREE.MeshBasicMaterial;
	age: number;
	life: number;
	/** Shockwave: grows out to this radius. Crater: fixed size, fades at the end. */
	radius: number;
	kind: "wave" | "crater";
}

/** Craters kept at once; the oldest goes first. */
const MAX_CRATERS = 6;

/** A cracked, scorched patch, drawn once on a canvas. */
export function craterTexture(): THREE.CanvasTexture {
	const size = 256;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const c = size / 2;
	const shade = g.createRadialGradient(c, c, 0, c, c, c);
	shade.addColorStop(0, "rgba(20,18,16,0.85)");
	shade.addColorStop(0.35, "rgba(40,36,32,0.6)");
	shade.addColorStop(0.7, "rgba(60,54,48,0.25)");
	shade.addColorStop(1, "rgba(60,54,48,0)");
	g.fillStyle = shade;
	g.fillRect(0, 0, size, size);
	// Cracks running out from the middle, each forking once.
	g.strokeStyle = "rgba(10,9,8,0.9)";
	g.lineCap = "round";
	let seed = 7;
	const rand = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	for (let i = 0; i < 11; i++) {
		let a = (i / 11) * Math.PI * 2 + rand() * 0.4;
		let x = c + Math.cos(a) * 14;
		let y = c + Math.sin(a) * 14;
		g.lineWidth = 3.5;
		g.beginPath();
		g.moveTo(x, y);
		const steps = 5 + Math.floor(rand() * 4);
		for (let k = 0; k < steps; k++) {
			a += (rand() - 0.5) * 0.7;
			const len = 10 + rand() * 12;
			x += Math.cos(a) * len;
			y += Math.sin(a) * len;
			g.lineTo(x, y);
			if (k === 2) {
				g.stroke();
				g.lineWidth = 1.5;
				g.beginPath();
				g.moveTo(x, y);
				const b = a + (rand() > 0.5 ? 0.8 : -0.8);
				g.lineTo(x + Math.cos(b) * 26, y + Math.sin(b) * 26);
				g.stroke();
				g.lineWidth = 2.5;
				g.beginPath();
				g.moveTo(x, y);
			}
		}
		g.stroke();
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

interface BurstStyle {
	color: number;
	core: number;
	size: number;
	rays: number;
	life: number;
	ring?: boolean;
}

const STYLES = {
	hit: { color: 0xffd34d, core: 0xffffff, size: 0.55, rays: 8, life: 0.2 },
	counter: { color: 0xff6a2b, core: 0xffffff, size: 0.75, rays: 10, life: 0.26 },
	block: { color: 0x7fb6ff, core: 0xdcecff, size: 0.4, rays: 6, life: 0.16 },
	parry: { color: 0x4ff3ff, core: 0xffffff, size: 1.0, rays: 12, life: 0.32, ring: true },
	ko: { color: 0xff3b2b, core: 0xffffff, size: 1.4, rays: 14, life: 0.45, ring: true },
	dust: { color: 0xb7aa98, core: 0xd8cfc2, size: 0.9, rays: 0, life: 0.35, ring: true },
	// Live cable: all points, and gone.
	zap: { color: 0xfff04d, core: 0xffffff, size: 0.9, rays: 9, life: 0.24 },
	// A fireball, and the smoke it leaves.
	fire: { color: 0xff7a1a, core: 0xfff2b0, size: 2.2, rays: 16, life: 0.5, ring: true },
	smoke: { color: 0x2f2b28, core: 0x4a4540, size: 1.6, rays: 9, life: 1.1 },
} satisfies Record<string, BurstStyle>;

// ---------------------------------------------------------------------------
// The gritty look's impacts: sparks, flashes, fire and embers (one additive
// instanced mesh) and dust and smoke (one soft, blended one). Two meshes and
// two shader programs for all of it, built once; a new burst only takes up
// motes that already exist.

/** Glowing motes (sparks, flashes, flames, embers) and soft ones (dust, smoke) about at once: the oldest give way. */
const MAX_GLOWS = 512;
const MAX_PUFFS = 320;

/** One spark, flash, flame, ember or puff. */
interface Mote {
	x: number;
	y: number;
	z: number;
	vx: number;
	vy: number;
	vz: number;
	age: number;
	life: number;
	/** Size across at birth and at the end, m (a spark's is its width). */
	from: number;
	to: number;
	/** Colour (linear; over 1 to catch the bloom) and opacity at full. */
	r: number;
	g: number;
	b: number;
	a: number;
	/** Fall, m/s² (negative rises), and drag, 1/s. */
	fall: number;
	drag: number;
	/** A puff's turn, and how fast it turns. */
	rot: number;
	spin: number;
	/** Seconds of travel a spark is stretched over (0: a round sprite). */
	streak: number;
	/** Fades like dust (a quick swell, a long thinning) rather than burning out. */
	soft: boolean;
	/** How fast a soft one thins (higher: sooner). */
	thin: number;
	/** Drawn this far toward the camera (m), so a flash at a blow isn't buried in the body it hit. */
	near: number;
	/** Skips off the ground (sparks, embers) rather than resting on it. */
	bounce: boolean;
	/** Drawn as a ragged flame rather than a round glow (glowing motes only). */
	flame: boolean;
	/** Part of a fireball (see `fireball`): it boils and cools as it goes, from white-hot to soot. Its colour isn't its own. */
	ball: boolean;
	/** The lowest it goes: the ground, or the floor it rose from. */
	floor: number;
	/** Of dust: how high the ground is under it, how much of the sun gets to it (now, and where it's got to), and how far off it is. */
	low: number;
	sun: number;
	sunny: number;
	far: number;
	/** Part of the cloud off a building (see `CLOUDS`). */
	cloud: boolean;
	/** A fire's smoke (see `dustMaterial`): `r` is how pale it is, `g` which of all the ways it can billow is its own. */
	smoke: boolean;
}

function blank(): Mote {
	return {
		x: 0,
		y: 0,
		z: 0,
		vx: 0,
		vy: 0,
		vz: 0,
		age: 0,
		life: 1,
		from: 1,
		to: 1,
		r: 1,
		g: 1,
		b: 1,
		a: 1,
		fall: 0,
		drag: 0,
		rot: 0,
		spin: 0,
		streak: 0,
		soft: false,
		thin: 1.6,
		near: 0,
		bounce: false,
		flame: false,
		ball: false,
		floor: 0,
		low: 0,
		sun: 1,
		sunny: 1,
		far: 0,
		cloud: false,
		smoke: false,
	};
}

const BLANK: Readonly<Mote> = blank();

/** Powdered concrete, off a wall that's hit. */
const WALL_DUST = 0xa39c90;

/** The camera rolling with a heavy blow: from how strong a blow (0..1), how far at most (radians), how fast it swings back (rad/s) and settles (1/s). */
export const ROLL = { from: 0.6, most: 0.045, swing: 11, settle: 5.5 };
/** The smoke of a fire: near black. */
const SMOKE = 0x3a3531;
/** Water in the air, white with it, and steam. */
const WATER = 0xc4ccd2;
const UP_A_LITTLE: Vec3 = { x: 0, y: 0.5, z: 0 };

/** What dust is lit by besides the sky and the sun, and whether the sun gets to it. */
export interface Lighting {
	/** What's near a point (a lamp, a fire, a blow's flare), as a white thing there would give it back: added to `out`. */
	near(x: number, y: number, z: number, out: THREE.Color): void;
	/** How much of the sun gets there (0: it's in the shade of a building). */
	sunned(x: number, y: number, z: number): number;
}

/** Part of what has broken, for the dust it raises: where it is, the middle of its building, and what it's made of. */
export interface Dusty {
	x: number;
	y: number;
	z: number;
	homeX: number;
	homeZ: number;
	made: Made;
}

let glowTex: THREE.CanvasTexture | null = null;
let puffTex: THREE.CanvasTexture | null = null;

/** A soft round glow, brightest in the middle (in red: data, not colour). Drawn once and shared. */
export function glowTexture(): THREE.CanvasTexture {
	if (glowTex) return glowTex;
	const size = 64;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	g.fillStyle = "#000";
	g.fillRect(0, 0, size, size);
	const c = size / 2;
	const shade = g.createRadialGradient(c, c, 0, c, c, c);
	shade.addColorStop(0, "#fff");
	shade.addColorStop(0.12, "#e8e8e8");
	shade.addColorStop(0.35, "#5a5a5a");
	shade.addColorStop(0.65, "#141414");
	shade.addColorStop(1, "#000");
	g.fillStyle = shade;
	g.fillRect(0, 0, size, size);
	glowTex = new THREE.CanvasTexture(canvas);
	return glowTex;
}

/**
 * A puff of dust or smoke: a clump of soft lobes, lighter on top where the
 * sky falls on it (rgb is that shading, alpha the cloud). Drawn once, seeded.
 */
export function puffTexture(): THREE.CanvasTexture {
	if (puffTex) return puffTex;
	const size = 128;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	let seed = 41;
	const rand = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	const c = size / 2;
	const lobe = (x: number, y: number, r: number, a: number) => {
		const s = g.createRadialGradient(x, y, 0, x, y, r);
		s.addColorStop(0, `rgba(255,255,255,${a})`);
		s.addColorStop(0.55, `rgba(255,255,255,${a * 0.55})`);
		s.addColorStop(1, "rgba(255,255,255,0)");
		g.fillStyle = s;
		g.fillRect(0, 0, size, size);
	};
	lobe(c, c, c * 0.9, 0.4);
	for (let i = 0; i < 26; i++) {
		const a = rand() * Math.PI * 2;
		const d = Math.sqrt(rand()) * c * 0.5;
		lobe(c + Math.cos(a) * d, c + Math.sin(a) * d, c * (0.14 + rand() * 0.3), 0.18 + rand() * 0.25);
	}
	// Wisps torn out of it, so no two puffs in a cloud read as the same ball.
	g.globalCompositeOperation = "destination-out";
	for (let i = 0; i < 14; i++) {
		const a = rand() * Math.PI * 2;
		const d = c * (0.35 + rand() * 0.4);
		const x = c + Math.cos(a) * d;
		const y = c + Math.sin(a) * d;
		const r = c * (0.08 + rand() * 0.16);
		const s = g.createRadialGradient(x, y, 0, x, y, r);
		s.addColorStop(0, "rgba(0,0,0,0.55)");
		s.addColorStop(1, "rgba(0,0,0,0)");
		g.fillStyle = s;
		g.fillRect(0, 0, size, size);
	}
	// Light from above: the underside darker, the cloud's alpha kept.
	g.globalCompositeOperation = "source-atop";
	const sky = g.createLinearGradient(0, 0, 0, size);
	sky.addColorStop(0.15, "rgb(255,255,255)");
	sky.addColorStop(0.6, "rgb(205,205,205)");
	sky.addColorStop(1, "rgb(140,140,140)");
	g.fillStyle = sky;
	g.fillRect(0, 0, size, size);
	puffTex = new THREE.CanvasTexture(canvas);
	return puffTex;
}

/** Four numbers an instance, written anew every frame. */
class PerMote {
	readonly array: Float32Array;
	readonly node: THREE.Node<"vec4">;
	private readonly attribute: THREE.InstancedBufferAttribute;

	constructor(max: number) {
		this.array = new Float32Array(max * 4);
		this.attribute = new THREE.InstancedBufferAttribute(this.array, 4);
		this.attribute.setUsage(THREE.DynamicDrawUsage);
		// (Typed loosely by three: it is a vec4 per instance.)
		this.node = instancedDynamicBufferAttribute(this.attribute, "vec4") as unknown as THREE.Node<"vec4">;
	}

	/** The first `n` are to be sent. */
	send(n: number): void {
		this.attribute.clearUpdateRanges();
		this.attribute.addUpdateRange(0, n * 4);
		this.attribute.needsUpdate = true;
	}
}

/** Fainter than this, a puff isn't worth drawing. */
const UNSEEN = 0.004;
/** What part of a fireball has added to how thick it's written, for the shader to know it by. */
const BALL = 4;

/**
 * A ball of burning fuel on a card, `hot` (1, just gone up, to 0, burnt out), boiling in a way of its own (`seed`):
 * ragged, white-hot at its heart, orange about that, and black soot where it has cooled, more and more of it. Its
 * light, and how much of what's behind it that hides (w).
 */
function fireball(hot: THREE.Node<"float">, seed: THREE.Node<"float">, thick: THREE.Node<"float">): THREE.Node<"vec4"> {
	const noise = noiseTexture();
	const out = uv().sub(0.5).length().mul(2);
	// (The noise runs through it as it goes, the finer of it faster.)
	const broad = texture(
		noise,
		uv()
			.mul(0.5)
			.add(vec2(seed, seed.mul(3.7).add(hot.mul(0.3)))),
	).r;
	const fine = texture(
		noise,
		uv()
			.mul(1.1)
			.add(vec2(seed.mul(5.3).add(hot.mul(0.15)), hot.mul(0.55))),
	).g;
	const rough = broad.mul(0.6).add(fine.mul(0.4)).sub(0.5);
	const body = out.oneMinus().mul(1.5).add(rough.mul(3.2)).add(0.12);
	const much = smoothstep(0, 0.4, body).mul(smoothstep(1, 0.82, out));
	const heat = body.mul(0.75).add(hot.mul(1.5)).sub(1.05);
	const { soot, red, orange, white } = BLAST_LOOK.fire.colours;
	const ember = mix(vec3(...soot), vec3(...red), smoothstep(-0.25, 0.15, heat));
	const flame = mix(ember, vec3(...orange), smoothstep(0.1, 0.5, heat));
	const lit = mix(flame, vec3(...white), smoothstep(0.55, 1.25, heat));
	// (Neither of the two is lost in it, any more than in dust.)
	const { to, from, out: clear } = BLAST_LOOK.fire.clear;
	return vec4(
		lit,
		much
			.mul(thick)
			.mul(BLAST_LOOK.fire.covers)
			.mul(leftBefore(float(to), float(from), float(clear))),
	);
}
const further = (a: Mote, b: Mote) => b.far - a.far;
const lamplight = new THREE.Color();

/**
 * A pool of motes drawn as one instanced quad each: camera-facing, or
 * stretched along its flight. Colour and opacity are per instance (`tint`),
 * written each frame with the matrices; the live motes are packed into the
 * first instances, so the count drawn is the count alive. Dust (not `glow`)
 * is lit (see `dust.ts`): with each puff go where it is and what falls on it.
 */
class Motes {
	readonly mesh: THREE.InstancedMesh;
	private readonly free: Mote[] = [];
	private live: Mote[] = [];
	private readonly tint: PerMote;
	/** Of dust: its middle, and the ground's height there; and the light from what's near, and the share of the sun it gets. */
	private readonly lit: { spot: PerMote; near: PerMote } | null;
	/** Whose turn it is to have its place in the sun looked up again. */
	private turn = 0;

	constructor(max: number, glow: boolean) {
		const geo = new THREE.PlaneGeometry(1, 1);
		this.tint = new PerMote(max);
		this.lit = glow ? null : { spot: new PerMote(max), near: new PerMote(max) };
		const tint = this.tint.node;
		let material: THREE.MeshBasicNodeMaterial;
		if (this.lit) material = dustMaterial(tint, this.lit.spot.node, this.lit.near.node, puffTexture());
		else {
			material = new THREE.MeshBasicNodeMaterial({
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				...OVER_FIGHTERS,
				// (Its light is added to what's there, whatever it hides of it.)
				blendSrc: THREE.OneFactor,
				// (Light added in the haze would light the haze: sparks keep their own colour.)
				fog: false,
			});
			// A round glow, or (opacity written negative) a ragged lick of flame: the puff's cloud, lit by its shading. Only
			// light, both of them; but part of a fireball (written lower yet, by `BALL`) hides what's behind it, too.
			const puff = texture(puffTexture());
			const flame = step(tint.w, 0);
			const ball = step(tint.w, -BALL / 2);
			const much = abs(tint.w).mul(mix(texture(glowTexture()).r, puff.a.mul(puff.r), flame));
			const fire = fireball(tint.x, tint.y, abs(tint.w).sub(BALL));
			material.colorNode = mix(tint.xyz.mul(much), fire.xyz.mul(fire.w), ball);
			material.opacityNode = fire.w.mul(ball);
		}
		this.mesh = new THREE.InstancedMesh(geo, material, max);
		this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = glow ? 7 : 6;
		this.mesh.name = glow ? "sparks" : "dust";
		// (Each one's colour and how thick it is, and what lights it: for tests.)
		this.mesh.userData = { tint: this.tint.array, near: this.lit?.near.array };
		for (let i = 0; i < max; i++) {
			this.free.push(blank());
		}
		this.pack(0);
	}

	/** A mote to set going (the one nearest its end, if all are). */
	take(): Mote {
		let m = this.free.pop();
		if (m) this.live.push(m);
		else {
			m = this.live[0] as Mote;
			for (const o of this.live) if (o.age * m.life > m.age * o.life) m = o;
		}
		Object.assign(m, BLANK);
		return m;
	}

	/** How many of them are part of a building's cloud, and how many are a fire's smoke. */
	get clouds(): number {
		let n = 0;
		for (const m of this.live) if (m.cloud && !m.smoke) n++;
		return n;
	}
	get smokes(): number {
		let n = 0;
		for (const m of this.live) if (m.smoke) n++;
		return n;
	}

	/** Look up one cloud's puff's place in the sun again (they roll out of the shade, and into it). */
	resun(sunned: Lighting["sunned"]): void {
		for (let k = 0; k < this.live.length; k++) {
			this.turn = (this.turn + 1) % this.live.length;
			const m = this.live[this.turn] as Mote;
			if (!m.cloud) continue;
			m.sunny = sunned(m.x, m.y, m.z);
			return;
		}
	}

	/** Gone, all of them. */
	clear(): void {
		for (const m of this.live) this.free.push(m);
		this.live.length = 0;
		this.pack(0);
	}

	/**
	 * Move every mote on and write where it's drawn.
	 * @param e the camera's world matrix (its right, up and position)
	 * @param light what's near each puff of dust, to light it
	 * @param levels how low the roads are: a mote over one is drawn as much lower as anybody there is
	 */
	update(dt: number, e: ArrayLike<number>, light: Lighting | null = null, levels: Levels | null = null): void {
		const rx = e[0] as number;
		const ry = e[1] as number;
		const rz = e[2] as number;
		const ux = e[4] as number;
		const uy = e[5] as number;
		const uz = e[6] as number;
		const cx = e[12] as number;
		const cy = e[13] as number;
		const cz = e[14] as number;
		const mat = this.mesh.instanceMatrix.array as Float32Array;
		const tint = this.tint.array;
		const lit = this.lit;
		let alive = 0;
		for (const m of this.live) {
			m.age += dt;
			if (m.age >= m.life) {
				this.free.push(m);
				continue;
			}
			if (dt > 0) {
				const keep = Math.exp(-m.drag * dt);
				m.vx *= keep;
				m.vy = m.vy * keep - m.fall * dt;
				m.vz *= keep;
				m.x += m.vx * dt;
				m.y += m.vy * dt;
				m.z += m.vz * dt;
				m.rot += m.spin * dt;
				if (m.y < m.floor) {
					m.y = m.floor;
					if (m.bounce && m.vy < 0) {
						m.vy *= -0.3;
						m.vx *= 0.6;
						m.vz *= 0.6;
					} else m.vy = Math.max(0, m.vy);
				}
				m.sun += (m.sunny - m.sun) * Math.min(1, 3 * dt);
			}
			m.far = Math.hypot(cx - m.x, cy - m.y, cz - m.z);
			this.live[alive++] = m;
		}
		this.live.length = alive;
		// (Dust is laid over what's behind it: the furthest first.)
		if (lit) this.live.sort(further);
		let n = 0;
		for (const m of this.live) {
			const t = m.age / m.life;
			let fade = m.soft ? Math.min(1, t / 0.1) * (1 - t) ** m.thin : (1 - t) * (1 - t);
			const size = m.from + (m.to - m.from) * (1 - (1 - t) * (1 - t));
			if (lit) {
				// (Right up against the camera, a puff would be all there is to see.)
				const [a, b] = DUST.soft.camera;
				fade *= Math.min(1, Math.max(0, (m.far / size - a) / (b - a)));
				if (m.a * fade < UNSEEN) continue;
			}
			// Toward the camera.
			let kx = cx - m.x;
			let ky = cy - m.y;
			let kz = cz - m.z;
			const kl = Math.hypot(kx, ky, kz) || 1;
			kx /= kl;
			ky /= kl;
			kz /= kl;
			const down = levels?.glide(m.x, m.z) ?? 0;
			let px = m.x + kx * m.near;
			let py = m.y + ky * m.near + down;
			let pz = m.z + kz * m.near;
			let ax: number;
			let ay: number;
			let az: number;
			let bx: number;
			let by: number;
			let bz: number;
			const speed = Math.hypot(m.vx, m.vy, m.vz);
			const o = n * 16;
			if (m.streak > 0 && speed > 0.5) {
				// A streak along its flight, its head where it is: across it, the side facing the camera.
				const len = Math.max(size * 2, speed * m.streak);
				const dx = m.vx / speed;
				const dy = m.vy / speed;
				const dz = m.vz / speed;
				let sx = dy * kz - dz * ky;
				let sy = dz * kx - dx * kz;
				let sz = dx * ky - dy * kx;
				const sl = Math.hypot(sx, sy, sz);
				if (sl < 0.05) {
					sx = rx;
					sy = ry;
					sz = rz;
				} else {
					sx /= sl;
					sy /= sl;
					sz /= sl;
				}
				ax = sx * size;
				ay = sy * size;
				az = sz * size;
				bx = dx * len;
				by = dy * len;
				bz = dz * len;
				px -= bx * 0.5;
				py -= by * 0.5;
				pz -= bz * 0.5;
			} else {
				const cs = Math.cos(m.rot) * size;
				const sn = Math.sin(m.rot) * size;
				ax = rx * cs + ux * sn;
				ay = ry * cs + uy * sn;
				az = rz * cs + uz * sn;
				bx = ux * cs - rx * sn;
				by = uy * cs - ry * sn;
				bz = uz * cs - rz * sn;
			}
			mat[o] = ax;
			mat[o + 1] = ay;
			mat[o + 2] = az;
			mat[o + 3] = 0;
			mat[o + 4] = bx;
			mat[o + 5] = by;
			mat[o + 6] = bz;
			mat[o + 7] = 0;
			mat[o + 8] = kx;
			mat[o + 9] = ky;
			mat[o + 10] = kz;
			mat[o + 11] = 0;
			mat[o + 12] = px;
			mat[o + 13] = py;
			mat[o + 14] = pz;
			mat[o + 15] = 1;
			const c = n * 4;
			tint[c] = m.r;
			tint[c + 1] = m.g;
			tint[c + 2] = m.b;
			tint[c + 3] = m.flame || m.cloud ? -m.a * fade : m.a * fade;
			if (m.ball) {
				// (How hot it still is, and which of all the ways it can boil: its own. And less of one right up against
				// the camera, as with dust: it would be all there is to see.)
				const [a, b] = DUST.soft.camera;
				const clear = Math.min(1, Math.max(0, (m.far / size - a) / (b - a)));
				tint[c] = 1 - t;
				tint[c + 1] = m.g;
				tint[c + 3] = -m.a * clear * Math.min(1, t / 0.06, (1 - t) / 0.35) - BALL;
			} else if (m.smoke) {
				tint[c + 2] = t;
				tint[c + 3] = -m.a * fade - SMOKES;
			}
			if (lit) {
				lamplight.setRGB(0, 0, 0);
				light?.near(px, py, pz, lamplight);
				lit.spot.array[c] = px;
				lit.spot.array[c + 1] = py;
				lit.spot.array[c + 2] = pz;
				lit.spot.array[c + 3] = m.low + down;
				lit.near.array[c] = lamplight.r;
				lit.near.array[c + 1] = lamplight.g;
				lit.near.array[c + 2] = lamplight.b;
				lit.near.array[c + 3] = m.sun;
			}
			n++;
		}
		this.pack(n);
	}

	/** Draw the first `n` (one of no size when there are none, so its shader stays ready). */
	private pack(n: number): void {
		if (n === 0) {
			(this.mesh.instanceMatrix.array as Float32Array).fill(0, 0, 16);
			this.tint.array.fill(0, 0, 4);
		}
		this.mesh.count = Math.max(1, n);
		this.mesh.instanceMatrix.clearUpdateRanges();
		this.mesh.instanceMatrix.addUpdateRange(0, Math.max(1, n) * 16);
		this.mesh.instanceMatrix.needsUpdate = true;
		this.tint.send(Math.max(1, n));
		this.lit?.spot.send(Math.max(1, n));
		this.lit?.near.send(Math.max(1, n));
	}
}

const tone = new THREE.Color();
const stone = new THREE.Color();
const powder = new THREE.Color(DUST.street.powder);
const plaster = new THREE.Color(DUST.of.plaster);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const within = ([a, b]: readonly [number, number]) => rnd(a, b);
/** A puff more than this far over the ground isn't on it: it has no edge there to soften. */
const ON_GROUND = 1.2;
/** Anything higher than this over the street is on a floor upstairs. */
const UPSTAIRS = 2.6;
/** The most times a frame it's looked up whether the sun gets to where dust starts. */
const SUN_ASKS = 8;

/** The gritty look's impacts, by what happened. */
class Grit {
	readonly glows = new Motes(MAX_GLOWS, true);
	readonly puffs = new Motes(MAX_PUFFS, false);
	/** What colour the ground is at a spot, and how far it's been dug or thrown up (null: there's nothing to ask). */
	ground: ((x: number, z: number, out: THREE.Color) => THREE.Color) | null = null;
	height: ((x: number, z: number) => number) | null = null;
	/** How low the roads are. (Everything here is where the simulation has it, on its one flat floor.) */
	levels: Levels | null = null;
	/** What lights the dust besides the sky (null: nothing does, and the sun's on all of it). */
	light: Lighting | null = null;
	/** How much of a building's clouds this graphics setting has. */
	share = 1;
	/** The last spot it was asked whether the sun gets to, and how many times it has been this frame. */
	private readonly asked = { x: 0, y: 0, z: 0, sun: 1, times: 0 };

	update(dt: number, camera: THREE.Camera): void {
		camera.updateMatrixWorld();
		const e = camera.matrixWorld.elements;
		this.glows.update(dt, e, null, this.levels);
		const { light, levels } = this;
		this.asked.times = 0;
		if (dt > 0) this.smoulderOn(dt);
		if (dt > 0 && light) this.puffs.resun((x, y, z) => light.sunned(x, y, z));
		this.puffs.update(dt, e, light, levels);
	}

	/**
	 * How much of the sun gets to a spot. (A burst asks once: its puffs all start within a step of each other. And only
	 * so many times a frame: it's looked up block by block. A big cloud's puffs are each asked for again as they go.)
	 */
	private sunAt(at: Readonly<Vec3>): number {
		const a = this.asked;
		const near = Math.abs(a.x - at.x) + Math.abs(a.y - at.y) + Math.abs(a.z - at.z) < 1.2;
		if (a.times > 0 && (near || a.times >= SUN_ASKS)) return a.sun;
		a.times++;
		a.x = at.x;
		a.y = at.y;
		a.z = at.z;
		a.sun = this.light?.sunned(at.x, at.y, at.z) ?? 1;
		return a.sun;
	}

	/**
	 * The colour of dust off the ground at a spot: the stone's that's there, with a pale powder in it, and darker wet.
	 * `raised`: blown up by someone's speed or power.
	 */
	street(at: Readonly<Vec3>, raised = false): THREE.Color {
		const { street } = DUST;
		if (this.ground) this.ground(at.x, at.z, stone).lerp(powder, street.share);
		else stone.copy(powder);
		return stone.multiplyScalar(raised ? street.raised : 1 - street.wet * WEATHER.wet.value);
	}

	clear(): void {
		this.glows.clear();
		this.puffs.clear();
		for (const p of this.plumes) p.left = 0;
		this.due = 0;
		this.wisps = 0;
	}

	/** A mote of a colour (sRGB hex, or as it is) at a brightness, at a point. */
	private mote(
		pool: Motes,
		at: Vec3,
		color: number | Readonly<THREE.Color>,
		power: number,
		alpha: number,
		life: number,
	): Mote {
		const m = pool.take();
		if (typeof color === "number") tone.setHex(color);
		else tone.copy(color);
		m.r = tone.r * power;
		m.g = tone.g * power;
		m.b = tone.b * power;
		m.a = alpha;
		m.x = at.x;
		m.y = at.y;
		m.z = at.z;
		m.life = life;
		m.floor = Math.min(at.y, 0.02);
		if (pool === this.puffs) {
			const low = this.height?.(at.x, at.z) ?? 0;
			m.low = at.y - low < ON_GROUND ? low : at.y - 99;
			m.sun = m.sunny = this.sunAt(at);
		}
		return m;
	}

	/** Sets a mote going: every way at once, leaning toward `dir` by `lean`. */
	private fling(m: Mote, speed: number, dir: Vec3 | null, lean: number, upward = 0): void {
		const u = Math.random() * 2 - 1;
		const a = Math.random() * Math.PI * 2;
		const s = Math.sqrt(1 - u * u);
		let x = s * Math.cos(a);
		let y = u + upward;
		let z = s * Math.sin(a);
		if (dir) {
			x += dir.x * lean;
			y += dir.y * lean;
			z += dir.z * lean;
		}
		const l = Math.hypot(x, y, z) || 1;
		m.vx = (x / l) * speed;
		m.vy = (y / l) * speed;
		m.vz = (z / l) * speed;
	}

	/** A brief white-hot flash at a point. */
	flash(at: Vec3, size: number, hex: number, power: number, life: number): void {
		const m = this.mote(this.glows, at, hex, power, 1, life);
		m.from = size * 0.6;
		m.to = size;
		m.near = 0.35;
		m.rot = Math.random() * 6.3;
	}

	/**
	 * Sparks or grit flying off a blow: thin, fast, short-lived streaks,
	 * glancing back off what was hit and out to the sides (`dir` is the way
	 * the blow went), from all over the spot it landed, or (`clear`) from so
	 * far out from it, so that the spot itself can be seen. `back`: how much
	 * more of them go back the way it came than any other way.
	 */
	sparks(
		at: Vec3,
		count: number,
		speed: number,
		hex: number,
		power: number,
		dir: Vec3 | null,
		{ life = 0.18, clear = 0, back = 0.45 } = {},
	): void {
		for (let i = 0; i < count; i++) {
			const m = this.mote(this.glows, at, hex, power * rnd(0.55, 1.15), 1, life * rnd(0.55, 1.3));
			this.fling(m, speed * rnd(0.35, 1.1), dir, -back, 0.3);
			const out = clear / (Math.hypot(m.vx, m.vy, m.vz) || 1);
			m.x += rnd(-0.07, 0.07) + m.vx * out;
			m.y += rnd(-0.07, 0.07) + m.vy * out;
			m.z += rnd(-0.07, 0.07) + m.vz * out;
			m.from = m.to = rnd(0.01, 0.02);
			m.streak = rnd(0.015, 0.03);
			m.fall = 16;
			m.drag = 3.5;
			m.near = 0.15;
			m.bounce = true;
		}
	}

	/** Dust thrown up: soft clouds that swell, drift and thin out. */
	dust(
		at: Vec3,
		count: number,
		size: number,
		speed: number,
		color: number | Readonly<THREE.Color>,
		alpha: number,
		life: number,
		dir: Vec3 | null = null,
	): void {
		for (let i = 0; i < count; i++) {
			const shade = rnd(0.85, 1.12);
			const m = this.mote(this.puffs, at, color, shade, alpha * rnd(0.7, 1), life * rnd(0.7, 1.25));
			this.fling(m, speed * rnd(0.3, 1), dir, 0.7, 0.5);
			m.x += m.vx * 0.04;
			m.y += m.vy * 0.04;
			m.z += m.vz * 0.04;
			m.from = size * rnd(0.3, 0.5);
			m.to = size * rnd(1, 1.5);
			m.drag = 2.6;
			m.fall = -0.25;
			m.soft = true;
			m.rot = rnd(-3, 3);
			m.spin = rnd(-0.4, 0.4);
			m.floor = Math.min(at.y, 0) + m.from * 0.35;
		}
	}

	/**
	 * The cloud a building raises as part of it lands, comes away or is knocked out (`bits`: where each piece of that
	 * is): puffs from all along it, rolling off away from the building, in the colour of what broke.
	 */
	cloud(kind: CloudKind, bits: readonly Dusty[]): void {
		const c: Cloud = CLOUDS[kind];
		if (bits.length < c.from) return;
		const want = Math.min(c.count[1], Math.max(c.count[0], c.each * bits.length)) * this.share;
		// (There's only so much of it at once: the more there is, the less anything adds.)
		const n = Math.round(want * Math.max(0, 1 - this.puffs.clouds / (DUST.most * c.room * this.share)));
		const at = { x: 0, y: 0, z: 0 };
		for (let i = 0; i < n; i++) {
			const bit = bits[Math.min(bits.length - 1, Math.floor(((i + Math.random()) / n) * bits.length))] as Dusty;
			at.x = bit.x + rnd(-0.5, 0.5);
			at.z = bit.z + rnd(-0.5, 0.5);
			const street = this.height?.(at.x, at.z) ?? 0;
			const low = bit.y - street > UPSTAIRS ? bit.y - 0.5 : street;
			at.y = c.low === null ? bit.y + rnd(-0.4, 0.4) : low + Math.min(Math.max(0.2, bit.y - low), rnd(0.2, c.low));
			stone.setHex(DUST.of[bit.made]).lerp(plaster, within(DUST.plaster));
			const m = this.mote(this.puffs, at, stone, rnd(0.88, 1.1), within(c.thick), within(c.life));
			if (c.low !== null) m.low = low;
			// Away from the building, more or less.
			const way = Math.atan2(bit.z - bit.homeZ, bit.x - bit.homeX) + rnd(-0.8, 0.8);
			const out = within(c.out);
			m.vx = Math.cos(way) * out + rnd(-c.any, c.any);
			m.vz = Math.sin(way) * out + rnd(-c.any, c.any);
			m.vy = within(c.up);
			m.from = within(c.size);
			m.to = within(c.grown);
			m.drag = c.drag;
			m.fall = c.sinks;
			m.thin = 1.1;
			m.soft = true;
			m.rot = rnd(-3, 3);
			m.spin = rnd(-0.16, 0.16);
			m.floor = low + m.from * 0.35;
			m.cloud = true;
		}
	}

	/**
	 * A blow landing: a glint, a spray of sparks and grit, and a little dust. Hotter for a counter. However heavy it
	 * is, none of it covers what landed, which is the thing to see: the glint is smaller than a fist and no brighter
	 * for it (slow motion can hold it there for a third of a second), and the sparks start out clear of the spot.
	 */
	hit(at: Vec3, scale: number, dir: Vec3 | null, counter: boolean): void {
		const heat = counter ? 1.3 : 1;
		this.flash(at, Math.min(0.1, 0.2 * scale), counter ? 0xffc89a : 0xfff0d8, 1.1 * heat, 0.04);
		const clear = 0.12 + 0.1 * Math.min(1.5, scale);
		const colour = counter ? 0xffa45c : 0xffd7a0;
		this.sparks(at, Math.round((4 + 4 * scale) * heat), 5 + 4 * scale, colour, 2.4 * heat, dir, { life: 0.16, clear });
		this.dust(at, Math.round(1 + 2 * scale), 0.6 * scale, 1.4, powder, 0.45, 0.55);
	}

	/** A blow on a guard: duller, cooler sparks, and a dim flash. */
	block(at: Vec3, scale: number, dir: Vec3 | null): void {
		this.flash(at, 0.4 * scale, 0xcfd8e0, 1.1, 0.06);
		this.sparks(at, Math.round(3 + 4 * scale), 3 + 4 * scale, 0xb9c2c8, 1.3, dir, { life: 0.14 });
	}

	/**
	 * A parry: a hard white glint (a small one: there's a face behind it), and white-hot sparks struck off it, back at
	 * whoever swung (`dir` is the way the blow was going).
	 */
	parry(at: Vec3, scale: number, dir: Vec3 | null): void {
		this.flash(at, 0.1 + 0.06 * scale, 0xffffff, 6, 0.07);
		this.sparks(at, Math.round(8 + 14 * scale), 7 + 7 * scale, 0xfff3e2, 4.5, dir, {
			life: 0.16,
			clear: 0.14,
			back: 1,
		});
	}

	/** A knockout: a heavy burst of dust from the ground up, and the blow's own sparks. */
	ko(at: Vec3, ground: number): void {
		this.hit(at, 1.4, null, true);
		const low = { x: at.x, y: ground + 0.3, z: at.z };
		this.dust(low, 14, 2.2, 4.5, this.street(low), 0.6, 1.6, UP_A_LITTLE);
		this.ring(low, 3.2, 1.2);
	}

	/** Dust kicked up from under a body sliding along the ground (going `fx`, `fz` at `speed`), left hanging low. */
	scuff(at: Vec3, fx: number, fz: number, speed: number): void {
		const n = speed > 6 ? 3 : 2;
		const color = this.street(at);
		for (let i = 0; i < n; i++) {
			const p = { x: at.x + rnd(-0.25, 0.25), y: at.y + 0.08, z: at.z + rnd(-0.25, 0.25) };
			const m = this.mote(this.puffs, p, color, rnd(0.85, 1.12), rnd(0.28, 0.42), rnd(1.4, 2.4));
			// Carried on a little the way the body went, spreading out to the sides and rising only a little.
			const side = rnd(-1, 1) * 0.6;
			const v = speed * rnd(0.12, 0.3);
			m.vx = fx * v - fz * side;
			m.vz = fz * v + fx * side;
			m.vy = rnd(0.15, 0.55);
			m.from = rnd(0.25, 0.4);
			m.to = rnd(0.9, 1.5);
			m.drag = 2.2;
			m.fall = -0.08;
			m.soft = true;
			m.rot = rnd(-0.5, 0.5);
			m.spin = rnd(-0.3, 0.3);
			m.floor = at.y + m.from * 0.3;
		}
	}

	/** Pushing off hard (into a dash, going `fx`, `fz`): dust blown back low from under the feet. */
	pushOff(at: Vec3, fx: number, fz: number): void {
		const color = this.street(at, true);
		for (let i = 0; i < 11; i++) {
			const side = rnd(-1, 1);
			const p = { x: at.x - fx * 0.3 - fz * side * 0.2, y: at.y + 0.1, z: at.z - fz * 0.3 + fx * side * 0.2 };
			const m = this.mote(this.puffs, p, color, rnd(0.85, 1.1), rnd(0.22, 0.45), rnd(0.6, 1.2));
			const v = rnd(1.5, 8);
			m.vx = -fx * v - fz * side * 1.8;
			m.vz = -fz * v + fx * side * 1.8;
			m.vy = rnd(0.3, 1.4);
			m.from = rnd(0.25, 0.4);
			m.to = rnd(0.9, 1.5);
			m.drag = 3.4;
			m.fall = -0.1;
			m.soft = true;
			m.rot = rnd(-0.5, 0.5);
			m.spin = rnd(-0.5, 0.5);
			m.floor = at.y + m.from * 0.3;
		}
	}

	/**
	 * Someone tearing past at `speed`: pale streaks of air left behind them,
	 * at any height up to their own, and a puff of dust drawn up off the
	 * ground after them.
	 */
	rush(at: Vec3, fx: number, fz: number, speed: number, tall: number): void {
		const color = this.street(at, true);
		for (let i = 0; i < 2; i++) {
			const side = rnd(-0.36, 0.36);
			const p = { x: at.x - fx * 0.2 - fz * side, y: at.y + rnd(0.15, 0.75) * tall, z: at.z - fz * 0.2 + fx * side };
			const m = this.mote(this.glows, p, 0xd6dde2, 1, rnd(0.35, 0.65), rnd(0.14, 0.24));
			m.vx = fx * speed * 0.2;
			m.vz = fz * speed * 0.2;
			m.from = m.to = rnd(0.01, 0.02);
			m.streak = rnd(0.14, 0.3);
			m.drag = 2;
		}
		for (let i = 0; i < 3; i++) {
			const p = { x: at.x + rnd(-0.3, 0.3), y: at.y + 0.1, z: at.z + rnd(-0.3, 0.3) };
			const m = this.mote(this.puffs, p, color, rnd(0.85, 1.1), rnd(0.16, 0.36), rnd(0.5, 1.2));
			const side = rnd(-1, 1) * 1.4;
			const v = speed * rnd(0.08, 0.22);
			m.vx = fx * v - fz * side;
			m.vz = fz * v + fx * side;
			m.vy = rnd(0.3, 1.1);
			m.from = rnd(0.3, 0.45);
			m.to = rnd(0.9, 1.4);
			m.drag = 2.6;
			m.fall = -0.1;
			m.soft = true;
			m.rot = rnd(-0.5, 0.5);
			m.spin = rnd(-0.4, 0.4);
			m.floor = at.y + m.from * 0.3;
		}
	}

	/**
	 * Dust driven out from under a blow, low along the ground on every side,
	 * by `power` (0..1): a skirt of it round their feet, never high enough to
	 * hide what's going on above it.
	 */
	skirt(at: Vec3, power: number): void {
		const color = this.street(at, true);
		const n = Math.round(8 + 10 * power);
		const turn = Math.random() * 6.3;
		for (let i = 0; i < n; i++) {
			const a = turn + (i / n) * Math.PI * 2 + rnd(-0.2, 0.2);
			const r = rnd(0.2, 0.45);
			const p = { x: at.x + Math.cos(a) * r, y: at.y + 0.08, z: at.z + Math.sin(a) * r };
			const m = this.mote(
				this.puffs,
				p,
				color,
				rnd(0.85, 1.1),
				rnd(0.3, 0.5) + 0.15 * power,
				rnd(0.45, 0.8) + 0.35 * power,
			);
			const v = (2.4 + 5 * power) * rnd(0.7, 1.15);
			m.vx = Math.cos(a) * v;
			m.vz = Math.sin(a) * v;
			m.vy = rnd(0.15, 0.6);
			m.from = rnd(0.18, 0.28) + 0.1 * power;
			m.to = rnd(0.5, 0.75) + 0.55 * power;
			m.drag = 3.6;
			m.fall = 0.3;
			m.soft = true;
			m.rot = rnd(-0.5, 0.5);
			m.spin = rnd(-0.5, 0.5);
			m.floor = at.y + m.from * 0.3;
		}
	}

	/** The light of a blow caught in the air over the ground: a wide faint glow, gone in a moment. */
	haze(at: Vec3, color: Readonly<THREE.Color>, power: number): void {
		const m = this.mote(this.glows, { x: at.x, y: at.y + 0.35, z: at.z }, 0xffffff, 1, 0.16 + 0.22 * power, 0.32);
		m.r = color.r;
		m.g = color.g;
		m.b = color.b;
		m.from = 1.4 + 0.8 * power;
		m.to = 2.2 + 1.4 * power;
		m.rot = Math.random() * 6.3;
	}

	/** Water knocked out of a jet by somebody going up it: fine spray, out from them all round and up with them. */
	spray(at: Vec3): void {
		for (let i = 0; i < 12; i++) {
			const a = (i / 12) * Math.PI * 2 + rnd(-0.2, 0.2);
			const p = { x: at.x + Math.cos(a) * 0.25, y: at.y + rnd(0.2, 1.2), z: at.z + Math.sin(a) * 0.25 };
			const m = this.mote(this.puffs, p, WATER, rnd(0.9, 1.08), rnd(0.28, 0.42), rnd(0.35, 0.6));
			const v = rnd(1.4, 3.2);
			m.vx = Math.cos(a) * v;
			m.vz = Math.sin(a) * v;
			m.vy = rnd(1.5, 5);
			m.from = 0.25;
			m.to = rnd(0.6, 1);
			m.drag = 2.4;
			m.fall = 5;
			m.soft = true;
			m.rot = rnd(0, 6.3);
			m.floor = 0.1;
		}
	}

	/** Water on a fire: steam, up off all of it at once, and thinning away. */
	steam(at: Vec3, size: number): void {
		const n = Math.round(12 * size);
		for (let i = 0; i < n; i++) {
			const p = { x: at.x + rnd(-1, 1) * size, y: at.y + rnd(0.1, 0.5), z: at.z + rnd(-1, 1) * size };
			const m = this.mote(this.puffs, p, WATER, rnd(0.92, 1.06), rnd(0.35, 0.55), rnd(1.1, 2.1));
			m.vx = RAIN.wind[0] * 0.4 + rnd(-0.4, 0.4);
			m.vz = RAIN.wind[1] * 0.4 + rnd(-0.4, 0.4);
			m.vy = rnd(1.6, 3.2);
			m.from = 0.5 * size;
			m.to = rnd(1.4, 2.4) * size;
			m.drag = 0.9;
			m.soft = true;
			m.rot = rnd(0, 6.3);
			m.spin = rnd(-0.4, 0.4);
		}
	}

	/** A ring of dust racing out low along the ground to `radius`. */
	ring(at: Vec3, radius: number, life: number): void {
		const n = Math.min(26, Math.round(10 + radius * 2.5));
		const color = this.street(at);
		const drag = 3;
		for (let i = 0; i < n; i++) {
			const a = (i / n) * Math.PI * 2 + rnd(-0.15, 0.15);
			const r = radius * 0.12;
			const p = { x: at.x + Math.cos(a) * r, y: at.y + 0.15, z: at.z + Math.sin(a) * r };
			const m = this.mote(this.puffs, p, color, rnd(0.85, 1.1), rnd(0.4, 0.6), (0.7 + life * 1.5) * rnd(0.8, 1.2));
			const v = radius * drag * 0.9 * rnd(0.85, 1.1);
			m.vx = Math.cos(a) * v;
			m.vz = Math.sin(a) * v;
			m.vy = rnd(0.2, 0.8);
			m.from = 0.3 + radius * 0.04;
			m.to = 0.8 + radius * 0.14;
			m.drag = drag;
			m.fall = 0.6;
			m.soft = true;
			m.rot = rnd(-0.5, 0.5);
			m.spin = rnd(-0.5, 0.5);
			m.floor = at.y + m.from * 0.3;
		}
	}

	/** A fireball: a white-hot core into the bloom, flames rolling up, and embers. */
	fire(at: Vec3, scale: number): void {
		for (let i = 0; i < 7; i++) {
			// Two round and brief, the flash of it; the rest ragged and rolling up, the burning.
			const round = i < 2;
			const m = this.mote(
				this.glows,
				at,
				0xffc078,
				round ? rnd(5, 7) : rnd(2.5, 4),
				1,
				round ? rnd(0.12, 0.2) : rnd(0.3, 0.55),
			);
			this.fling(m, rnd(0.5, 2.5) * scale, null, 0, 0.6);
			m.from = 0.6 * scale;
			m.to = round ? 1.7 * scale : rnd(2.2, 3) * scale;
			m.drag = 3;
			m.fall = round ? 0 : -2.5;
			m.near = 0.5;
			m.rot = Math.random() * 6.3;
			m.spin = rnd(-0.8, 0.8);
			m.flame = !round;
		}
		for (let i = 0; i < 14; i++) {
			const m = this.mote(this.glows, at, i % 2 ? 0xff6a22 : 0xff9238, rnd(2, 3.5), 1, rnd(0.45, 0.95));
			this.fling(m, rnd(1.5, 4) * scale, null, 0, 0.8);
			m.from = 0.5 * scale;
			m.to = rnd(1.3, 2) * scale;
			m.drag = 2.2;
			m.fall = -3;
			m.rot = Math.random() * 6.3;
			m.spin = rnd(-1, 1);
			m.flame = true;
		}
		for (let i = 0; i < Math.round(18 + 14 * scale); i++) {
			const m = this.mote(this.glows, at, 0xff8a3a, rnd(3, 6), 1, rnd(0.8, 1.8));
			this.fling(m, rnd(4, 13) * Math.sqrt(scale), null, 0, 0.7);
			m.from = m.to = rnd(0.02, 0.035);
			m.streak = 0.025;
			m.fall = 5;
			m.drag = 1.3;
			m.bounce = true;
		}
	}

	/** Owed to each of the two's auras: motes not yet given off (they come so many a second, whatever the frames). */
	private readonly owed = [0, 0];

	/**
	 * A fire of light round somebody (feet at `at`, so tall): licks of it rising off them, behind them as they're seen,
	 * so that it never covers what they do, and left behind as they move.
	 */
	aura(who: 0 | 1, at: Vec3, tall: number, hex: number, level: number, dt: number): void {
		const owed = (this.owed[who] as number) + AURA.rate * level * dt;
		const n = Math.min(14, Math.floor(owed));
		this.owed[who] = owed - n;
		for (let i = 0; i < n; i++) {
			const a = Math.random() * Math.PI * 2;
			const r = rnd(0.05, 0.3);
			const up = Math.random() ** 1.3 * 0.85;
			const p = { x: at.x + Math.cos(a) * r, y: at.y + 0.08 + up * tall, z: at.z + Math.sin(a) * r };
			const m = this.mote(this.glows, p, hex, rnd(0.9, 1.8), rnd(0.4, 0.75) * (0.5 + 0.5 * level), rnd(0.22, 0.42));
			// (Drawn out along the way it rises: a lick of flame, not a ball of it, and leaning in over them as it goes.)
			m.vx = -Math.cos(a) * 0.35;
			m.vz = -Math.sin(a) * 0.35;
			m.vy = rnd(2.2, 4.2);
			m.from = rnd(0.13, 0.22);
			m.to = rnd(0.03, 0.07);
			m.streak = rnd(0.14, 0.24);
			m.fall = -3;
			m.drag = 0.6;
			m.near = -0.45;
		}
	}

	/** Steel on steel: a hard white glint and long sparks, well clear of the two blades. */
	steel(at: Vec3, strength: number): void {
		this.flash(at, 0.22, 0xffffff, 5, 0.05);
		this.sparks(at, Math.round(16 + 16 * strength), 9 + 6 * strength, 0xfff1d8, 4.5, null, { life: 0.26, clear: 0.2 });
	}

	/**
	 * A length of live arc from one place to another: a thin bright line that jumps about on its way, and is gone (it's
	 * another one that comes next). `wild`: how far off the straight it strays, as a share of how long it is.
	 */
	private arc(from: Readonly<Vec3>, to: Readonly<Vec3>, power: number, life: number, wild = 0.16): void {
		const far = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
		const n = Math.max(2, Math.min(12, Math.round(far / ARC.step)));
		let { x, y, z } = from;
		for (let i = 1; i <= n; i++) {
			const t = i / n;
			// (Most of it in the middle: it's tied down at both ends.)
			const off = i === n ? 0 : far * wild * (1 - Math.abs(2 * t - 1) * 0.6);
			const tx = from.x + (to.x - from.x) * t + rnd(-off, off);
			const ty = Math.max(0.02, from.y + (to.y - from.y) * t + rnd(-off, off) * 0.6);
			const tz = from.z + (to.z - from.z) * t + rnd(-off, off);
			const l = Math.hypot(tx - x, ty - y, tz - z) || 1;
			const m = this.mote(this.glows, { x: tx, y: ty, z: tz }, ARC.color, power * rnd(0.7, 1.2), 1, life);
			// (A streak lies along the way it's going, as long as that is fast: so it hardly goes, and is drawn out long.)
			m.vx = ((tx - x) / l) * ARC.creeps;
			m.vy = ((ty - y) / l) * ARC.creeps;
			m.vz = ((tz - z) / l) * ARC.creeps;
			m.streak = (l * 1.35) / ARC.creeps;
			m.from = ARC.wide * rnd(0.8, 1.3);
			m.to = ARC.wide * 0.5;
			m.floor = -1;
			x = tx;
			y = ty;
			z = tz;
		}
	}

	/** A box of live cable broken open, spitting: a short arc in the mouth of it, and sparks falling out. `soon`: how near it is to going off (0..1). */
	spits(at: Readonly<Vec3>, yaw: number, soon: number, dt: number): void {
		if (Math.random() > dt * (14 + 26 * soon)) return;
		const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)];
		const across = () => {
			const side = rnd(-0.32, 0.32);
			return { x: at.x + fx * 0.2 + fz * side, y: at.y + rnd(-0.35, 0.4), z: at.z + fz * 0.2 - fx * side };
		};
		const from = across();
		this.arc(from, across(), 3 + 2 * soon, rnd(0.04, 0.09), 0.3);
		this.sparks(
			from,
			2 + Math.round(3 * soon),
			2.6 + 2 * soon,
			ARC.color,
			3,
			{ x: -fx, y: 0, z: -fz },
			{ life: 0.4, back: 0.9 },
		);
	}

	/** It goes off: arcs out over the ground to as far as it reaches, all round, and sparks thrown up out of it. */
	shock(at: Readonly<Vec3>, radius: number): void {
		const from = { x: at.x, y: Math.max(0.25, at.y), z: at.z };
		const turn = Math.random() * Math.PI * 2;
		for (let i = 0; i < ARC.rays; i++) {
			const a = turn + ((i + rnd(-0.3, 0.3)) / ARC.rays) * Math.PI * 2;
			const r = radius * rnd(0.75, 1.05);
			const to = { x: at.x + Math.cos(a) * r, y: 0.05, z: at.z + Math.sin(a) * r };
			this.arc(from, to, rnd(3.5, 6), rnd(0.09, 0.2));
			// (And where it gets to, it forks along the stone.)
			const b = a + rnd(-0.9, 0.9);
			this.arc(to, { x: to.x + Math.cos(b) * 0.5, y: 0.04, z: to.z + Math.sin(b) * 0.5 }, 3, rnd(0.06, 0.14), 0.3);
		}
		this.sparks(from, 34, 7, ARC.color, 4, null, { life: 0.55 });
		this.flash(from, 0.5, ARC.color, 3, 0.09);
	}

	/** It's going through somebody: a crawl of light over them, close in. (`at`: their feet, so tall.) */
	jolts(at: Readonly<Vec3>, tall: number, dt: number): void {
		if (Math.random() > dt * ARC.crawls) return;
		const on = () => {
			const a = Math.random() * Math.PI * 2;
			return { x: at.x + Math.cos(a) * 0.26, y: at.y + rnd(0.1, 0.92) * tall, z: at.z + Math.sin(a) * 0.26 };
		};
		const from = on();
		const to = on();
		// (No longer than a forearm: never across all of them.)
		const far = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
		const k = Math.min(1, 0.36 / far);
		this.arc(
			from,
			{ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, z: from.z + (to.z - from.z) * k },
			2.6,
			rnd(0.04, 0.08),
			0.25,
		);
	}

	/** Metal dragged over stone at (vx, vz): sparks out from under it, low, and left behind it. */
	drags(at: Readonly<Vec3>, vx: number, vz: number, dt: number): void {
		const speed = Math.hypot(vx, vz);
		const n = Math.floor(dt * DRAG_SPARKS * Math.min(1, speed / 14) + Math.random());
		for (let i = 0; i < n; i++) {
			const m = this.mote(this.glows, at, 0xffb45c, rnd(2.2, 4.4), 1, rnd(0.18, 0.5));
			const go = rnd(0.25, 0.75);
			m.vx = vx * go + rnd(-1, 1) * 1.4;
			m.vz = vz * go + rnd(-1, 1) * 1.4;
			m.vy = rnd(0.4, 2.6);
			m.y = Math.max(0.03, at.y);
			m.from = m.to = rnd(0.01, 0.018);
			m.streak = rnd(0.02, 0.035);
			m.fall = 9;
			m.drag = 1.6;
			m.bounce = true;
		}
	}

	/** A shade rising out of the dust, or going back to it. */
	shade(at: Vec3, rising: boolean): void {
		const p = { x: at.x, y: at.y + (rising ? 0.5 : 0.2), z: at.z };
		this.dust(
			p,
			rising ? 2 : 5,
			rising ? 0.9 : 1.1,
			rising ? 0.8 : 1.3,
			rising ? this.street(p) : 0xd8d0cc,
			rising ? 0.4 : 0.6,
			0.8,
		);
	}

	private readonly plumes: Plume[] = Array.from({ length: PLUMES }, () => ({
		x: 0,
		y: 0,
		z: 0,
		size: 1,
		left: 0,
		owed: 0,
	}));

	/**
	 * Something blowing up (see BLAST_LOOK), hurting as far out as `radius`: flames thrown out of it and flames rolling up,
	 * cooling as they go, embers, and smoke, some of it at once and then a column that goes on standing there. `flash`:
	 * it's white-hot for a moment (not so soon after another flash).
	 */
	blast(at: Vec3, radius: number, flash: boolean): void {
		const k = radius / BLAST_LOOK.radius;
		const { burst, roll, embers } = BLAST_LOOK.fire;
		for (let i = 0; flash && i < 2; i++) {
			const m = this.mote(this.glows, at, 0xffc890, rnd(5, 7), 1, rnd(0.12, 0.2));
			m.from = 1.1 * k;
			m.to = 3.2 * k;
			m.near = 0.5;
			m.rot = Math.random() * 6.3;
		}
		const flame = (life: readonly [number, number], size: readonly [number, number]) => {
			const m = this.mote(this.glows, at, 0xffffff, 1, 1, within(life) * Math.sqrt(k));
			m.g = Math.random();
			m.from = size[0] * k * rnd(0.8, 1.2);
			m.to = size[1] * k * rnd(0.8, 1.2);
			m.rot = Math.random() * 6.3;
			m.spin = rnd(-1, 1);
			m.ball = true;
			return m;
		};
		for (let i = 0; i < burst.count; i++) {
			const m = flame(burst.life, burst.size);
			this.fling(m, within(burst.speed) * k, null, 0, 0.5);
			m.drag = burst.drag;
			m.fall = -1.5;
		}
		for (let i = 0; i < roll.count; i++) {
			const m = flame(roll.life, roll.size);
			this.fling(m, rnd(0.6, 2) * k, null, 0);
			m.vy = within(roll.up) * k;
			m.drag = roll.drag;
			m.fall = -0.8;
			m.y += rnd(-0.3, 0.6) * k;
		}
		for (let i = 0; i < Math.round(embers.count * k); i++) {
			const m = this.mote(this.glows, at, 0xff8a3a, rnd(3, 6), 1, rnd(0.9, 2.1));
			this.fling(m, within(embers.speed) * Math.sqrt(k), null, 0, 0.7);
			m.from = m.to = rnd(0.02, 0.04);
			m.streak = 0.03;
			m.fall = 6;
			m.drag = 1.1;
			m.bounce = true;
		}
		const { first, column } = BLAST_LOOK.smoke;
		for (let i = 0; i < Math.max(4, Math.round(first.count * k * this.share)); i++) {
			const m = this.smoulder(at, first, k);
			this.fling(m, within(first.speed) * k, null, 0, 0.9);
			m.drag = 1;
		}
		let p = this.plumes[0] as Plume;
		for (const o of this.plumes) if (o.left < p.left) p = o;
		p.x = at.x;
		p.y = Math.max(0.2, at.y - 0.3);
		p.z = at.z;
		p.size = k;
		p.left = column.lasts;
		// (The first of it once the fireball has begun to clear.)
		p.owed = -0.3 * column.rate;
	}

	/** A puff of a fire's smoke: near black, thick, and slow to go. */
	private smoulder(
		at: Vec3,
		how: Readonly<Record<"size" | "life" | "thick", readonly [number, number]>>,
		size: number,
	): Mote {
		const m = this.mote(this.puffs, at, 0xffffff, 1, within(how.thick), within(how.life));
		m.r = within(BLAST_LOOK.smoke.billows.pale);
		m.g = Math.random();
		m.from = how.size[0] * size * rnd(0.8, 1.2);
		m.to = how.size[1] * size * rnd(0.8, 1.2);
		m.fall = -0.35;
		m.soft = true;
		m.thin = 0.9;
		m.floor = at.y - 0.3;
		// (So big and so near the fight, neither of the two is to be lost in it: as with a building's dust.)
		m.cloud = m.smoke = true;
		return m;
	}

	/** There's only so much smoke at once: this much (0 to 1) of what would be given off is, for what's there already. */
	private get room(): number {
		return Math.max(0, 1 - this.puffs.smokes / (BLAST_LOOK.smoke.most * this.share)) * this.share;
	}

	/** Puffs not yet given off by all that's burning, and by the cars that are done for. */
	private due = 0;
	private wisps = 0;

	/** What's burning smokes (`alight`: where it is and how strongly; what's underground, the fuel, is the blast's own column). */
	burning(alight: readonly Readonly<Alight>[], dt: number): void {
		const { wreck, leans } = BLAST_LOOK.smoke;
		let all = 0;
		for (const f of alight) if (f.key >= 0) all += f.level;
		if (all <= 0) return;
		this.due += wreck.rate * Math.min(all, wreck.most) * this.room * dt;
		for (; this.due >= 1; this.due--) {
			let which = Math.random() * all;
			const from = alight.find((f) => {
				if (f.key < 0) return false;
				which -= f.level;
				return which <= 0;
			});
			if (!from) continue;
			const at = { x: from.at.x + rnd(-0.7, 0.7), y: from.at.y + 0.5, z: from.at.z + rnd(-0.7, 0.7) };
			const m = this.smoulder(at, wreck, 1);
			m.vx = RAIN.wind[0] * leans + rnd(-0.2, 0.2);
			m.vz = RAIN.wind[1] * leans + rnd(-0.2, 0.2);
			m.vy = within(wreck.up);
			m.drag = 0.3;
			m.fall = -0.1;
		}
	}

	/** A wisp off a car that's battered or burnt out. (They're asked for by the dozen: it's one in so many.) */
	wisp(from: Readonly<Vec3>, flame: boolean): void {
		// (The flames are `FireView`'s.)
		if (flame) return;
		const { wisp, leans } = BLAST_LOOK.smoke;
		this.wisps += wisp.share * this.room;
		if (this.wisps < 1) return;
		this.wisps--;
		const m = this.smoulder(from, wisp, 1);
		m.vx = RAIN.wind[0] * leans * 0.7;
		m.vz = RAIN.wind[1] * leans * 0.7;
		m.vy = within(wisp.up);
		m.drag = 0.4;
		m.fall = -0.1;
	}

	/** The columns of smoke still going up. */
	private smoulderOn(dt: number): void {
		const { column, leans } = BLAST_LOOK.smoke;
		const { room } = this;
		for (const p of this.plumes) {
			if (p.left <= 0) continue;
			p.left -= dt;
			p.owed += column.rate * room * dt;
			for (; p.owed >= 1; p.owed--) {
				const at = { x: p.x + rnd(-0.4, 0.4) * p.size, y: p.y, z: p.z + rnd(-0.4, 0.4) * p.size };
				const m = this.smoulder(at, column, p.size);
				// (Less of it as the fuel burns away.)
				m.a *= Math.min(1, 0.35 + p.left / column.lasts);
				m.vx = RAIN.wind[0] * leans + rnd(-0.25, 0.25);
				m.vz = RAIN.wind[1] * leans + rnd(-0.25, 0.25);
				m.vy = within(column.up) * Math.sqrt(p.size);
				m.drag = 0.28;
				m.fall = -0.1;
			}
		}
	}

	/** Smoke: dark, heavy and slow, rolling up and spreading. */
	smoke(at: Vec3, scale: number, count = 14): void {
		for (let i = 0; i < count; i++) {
			const m = this.mote(this.puffs, at, SMOKE, rnd(0.75, 1.2), rnd(0.85, 1), rnd(3.5, 5.5) * Math.sqrt(scale));
			m.thin = 0.9;
			this.fling(m, rnd(0.6, 2) * scale, null, 0, 0.9);
			m.from = rnd(0.6, 1) * scale;
			m.to = rnd(2.6, 3.6) * scale;
			m.drag = 1;
			m.fall = -0.4;
			m.soft = true;
			m.rot = rnd(-0.5, 0.5);
			m.spin = rnd(-0.3, 0.3);
			m.floor = at.y;
		}
	}
}

/** Smoke still coming off where something blew up (see BLAST_LOOK): how much of it, how long for yet, and puffs not yet given off. */
interface Plume {
	x: number;
	y: number;
	z: number;
	size: number;
	left: number;
	owed: number;
}
/** So many of those at once: past that, the one with the least to come gives way. */
const PLUMES = 6;

/**
 * Live cable (see SHOCK): the colour of an arc; how long each length of one is and how wide (metres); how fast one
 * creeps along itself (m/s: hardly); how many go out over the ground as a box goes off; and how many a second crawl over
 * whoever it's going through.
 */
const ARC = { color: 0x9cc8ff, step: 0.16, wide: 0.017, creeps: 0.6, rays: 9, crawls: 26 } as const;
/**
 * What a car's weight does to the picture (see PLOUGH): the shake as one comes down, from this hard to as hard as they come (`lands`), and as it
 * goes into something or somebody (`rams`), on top of what anything does; and how much further its dust is blown (metres).
 */
const WEIGHT = { from: 0.42, most: 0.75, lands: 0.3, rams: 0.26, dust: 1.6 } as const;
/** Sparks a second off metal dragging over stone flat out. */
const DRAG_SPARKS = 90;

/** An aura gives off this many licks of light a second, at its strongest. */
const AURA = { rate: 210 } as const;

const PUNCHES = ["POW!", "WHAM!", "BAM!", "THWACK!"];
const KICKS = ["KRAK!", "WHAK!", "KA-THUD!", "BOOT!"];
const HEADBUTTS = ["KONK!", "KRAK!", "THUNK!"];
const DRIVES = ["WHUMP!", "KA-THUD!", "SLAM!"];
const SQUEEZES = ["CRUNCH!", "KRRRK!", "CREAK!"];
const CLASHES = ["CLASH!", "KRANG!", "KRAK!"];

/**
 * Impacts and camera shake, driven by simulation events: comic star bursts,
 * or in the gritty look sparks, flashes, dust, fire and smoke.
 */
export class Effects {
	readonly group = new THREE.Group();
	/** How hot the fight is (0..1, see HEAT): sparks fly further off a blow, and it shakes the picture a little more. */
	heat = 0;
	/**
	 * What colour the ground is at a spot, and how far it's been dug or thrown up: dust off it takes after it (null: there's
	 * nothing to ask). And how low the roads are (null: they aren't): all that's told of here is where it would be if they
	 * weren't, and drawn as much lower over one as anybody is.
	 */
	set ground(at: ((x: number, z: number, out: THREE.Color) => THREE.Color) | null) {
		if (this.grit) this.grit.ground = at;
	}
	set height(at: ((x: number, z: number) => number) | null) {
		if (this.grit) this.grit.height = at;
	}
	set levels(l: Levels | null) {
		this.roads = l;
		if (this.grit) this.grit.levels = l;
	}
	private roads: Levels | null = null;
	/** What dust is lit by besides the sky (see `dust.ts`). */
	set light(l: Lighting | null) {
		if (this.grit) this.grit.light = l;
	}
	/** How much of the clouds off buildings is drawn: less on a lower graphics setting. */
	set share(s: number) {
		if (this.grit) this.grit.share = s;
	}
	/** The gritty look's sparks and dust (null in the comic look, which has its star bursts). */
	private readonly grit = look().overlays.bursts === "sparks" ? new Grit() : null;
	/** The way a blow went (attacker to victim), for the spray off it. */
	private readonly blow = { x: 0, y: 0, z: 0 };
	private bursts: Burst[] = [];
	/**
	 * Bursts and ground marks that have finished, kept to be shown again:
	 * making a new one costs a stall mid-fight, reusing one costs nothing.
	 */
	private readonly spareBursts = new Map<BurstStyle, Burst[]>();
	private readonly spareMarks: Record<GroundMark["kind"], GroundMark[]> = { wave: [], crater: [] };
	/** The camera shaken by it all (see shake.ts). */
	readonly shake = new Shake();
	private still = false;
	/** Where the camera was last drawn from: something going off far away shakes it less. */
	private readonly eye = new THREE.Vector3();
	/**
	 * The camera rolling with a heavy blow, as a hand-held one would: how far (radians, signed, at its
	 * strongest) and how long ago it started (seconds). It swings back and settles (`update`).
	 */
	private roll = 0;
	/** How many slides have kicked up dust (the comic look puffs every other time). */
	private scuffs = 0;
	private rolled = 0;
	private readonly rayGeo = new THREE.PlaneGeometry(0.06, 1);
	private readonly coreGeo = new THREE.CircleGeometry(0.5, 20);
	private readonly ringGeo = new THREE.RingGeometry(0.42, 0.5, 32);
	private marks: GroundMark[] = [];
	private readonly waveGeo = new THREE.RingGeometry(0.82, 1, 64).rotateX(-Math.PI / 2);
	private readonly craterGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
	private crater: THREE.CanvasTexture | null = null;
	private readonly numbers = new DamageNumbers();
	/** Damage numbers over the blows (not in a movie: they're the HUD's kind of thing). */
	showNumbers = true;
	private wordWait = 0;
	/** The ground is dug into real craters (the city's), so no flat crater marks are laid on it. */
	realCraters = false;
	/** Called for the biggest moments, with where and how big (the impact-frame overlay listens). */
	onImpact: ((at: Vec3, strength: number) => void) | null = null;

	constructor() {
		this.group.name = "effects";
		this.group.add(this.numbers.group);
		if (this.grit) this.group.add(this.grit.puffs.mesh, this.grit.glows.mesh);
	}

	/** A fire of light round one of the two (see `Grit.aura`; the comic look has none). */
	aura(who: 0 | 1, at: Vec3, tall: number, hex: number, level: number, dt: number): void {
		if (level > 0 && dt > 0) this.grit?.aura(who, at, tall, hex, level, dt);
	}

	/** Blade met blade. */
	steel(at: Vec3, strength: number): void {
		if (this.grit) this.grit.steel(at, strength);
		else this.spawn(at, STYLES.parry, 0.8 + 0.4 * strength);
	}

	/** The way from one fighter to the other, flat (null if they're on top of each other). */
	private way(sim: Sim, from: 0 | 1, to: 0 | 1): Vec3 | null {
		const a = sim.fighters[from].pos;
		const b = sim.fighters[to].pos;
		const x = b.x - a.x;
		const z = b.z - a.z;
		const l = Math.hypot(x, z);
		if (l < 0.01) return null;
		this.blow.x = x / l;
		this.blow.z = z / l;
		return this.blow;
	}

	/** How many damage numbers are up (for tests). */
	get numbersUp(): number {
		return this.numbers.count;
	}

	/** What's written over the picture that no damage number may be drawn behind. */
	set written(boxes: readonly Readonly<ScreenBox>[]) {
		this.numbers.written = boxes;
	}

	/** A blow to be seen (see impact.ts): no numbers over it (`clear`), and the picture not shaken (`still`). */
	clearView(clear: boolean, still: boolean): void {
		this.numbers.group.visible = !clear;
		this.still = still;
	}

	handle(events: readonly SimEvent[], sim: Sim): void {
		// (No numbers on a knockout's blow, nor after it: it's the body going down that's the thing to see.)
		const down = sim.fighters.some((f) => f.koed);
		for (const e of events) {
			switch (e.type) {
				case "shade":
					// (What it's about to do, it shows itself: see `ShadeView`.)
					if (e.how === "hit" || e.how === "reel")
						this.spawn({ x: e.point.x, y: e.point.y + 1.1, z: e.point.z }, STYLES.hit, e.kind === "brute" ? 1 : 0.7);
					else if (e.how === "out") this.spawn(e.point, STYLES.hit, 0.45);
					else if (e.how !== "rise" && e.how !== "gone") break;
					else if (this.grit) this.grit.shade(e.point, e.how === "rise");
					else this.spawn({ x: e.point.x, y: e.point.y + 0.5, z: e.point.z }, STYLES.dust, 0.7);
					break;
				case "hit": {
					if (e.damage > 0 && look().overlays.numbers !== "off" && this.showNumbers && !down)
						this.numbers.hit(
							e.damage,
							e.point,
							e.counter ? "counter" : (e.force ?? 1) < DAMAGE.stale.shown ? "stale" : "hit",
							e.strength,
							(MOVES[e.move as MoveId]?.hits ?? 1) > 1 ? `${e.attacker} ${e.move}` : undefined,
						);
					const weight = showWeight(e.move, e.strength);
					if (weight >= 0.7 && e.move !== "wallSlam") {
						const kick = e.move in MOVES && KICKING_PARTS.has(MOVES[e.move as MoveId].part);
						const words =
							e.move === "headbutt"
								? HEADBUTTS
								: e.move === "drive"
									? DRIVES
									: e.move === "vice"
										? SQUEEZES
										: kick || e.move === "farewell"
											? KICKS
											: PUNCHES;
						this.say(e.point, sim.fighters[e.victim].koed ? ["KA-POW!", "KRAKOOM!"] : words, "#e8312b", weight);
						this.impact(e.point, weight);
					}
					if (weight >= ROLL.from) this.tilt(weight, e.attacker === 0 ? 1 : -1);
					if (sim.fighters[e.victim].koed) break;
					// (A spark for an ordinary blow, so it doesn't hide what landed; a burst for a heavy one, and only
					// those shake the picture.)
					this.spawn(
						e.point,
						e.counter ? STYLES.counter : STYLES.hit,
						(0.2 + 1.3 * e.strength ** 1.4) * (1 + 0.5 * this.heat),
						this.way(sim, e.attacker, e.victim),
					);
					this.kick((0.03 + 0.5 * heft(weight)) * (1 + 0.3 * this.heat) + (e.counter ? 0.05 : 0) + 0.03 * this.heat);
					// A heavy blow shakes the dust off them, and the air it pushes raises a ring of it round their feet.
					if (this.grit && weight >= 0.7) {
						const v = sim.fighters[e.victim];
						const dir = this.way(sim, e.attacker, e.victim);
						this.grit.dust(e.point, Math.round(2 + 4 * weight), 0.45, 3 + 3 * weight, powder, 0.32, 0.5, dir);
						// (Only with their feet on the ground, or only just off it: a blow in the air raises nothing.)
						if (v.grounded || v.airTicks < 4) this.grit.ring(v.pos, 1 + 1.6 * weight, 0.35 + 0.4 * weight);
					}
					if (e.move === "plummet") {
						// Driven down out of the air into the ground: as a slam, and heavier.
						const v = sim.fighters[e.victim];
						this.spawn({ x: v.pos.x, y: v.pos.y + 0.2, z: v.pos.z }, STYLES.dust, 1.4 + e.strength);
						this.grit?.ring(v.pos, 1.6 + 2 * e.strength, 0.6 + 0.6 * e.strength);
						this.craterAt(v.pos, 0.8 + 0.6 * e.strength);
						this.kick(0.25);
					}
					break;
				}
				case "block":
					if (e.shield) {
						// On iron: sparks off the face of it, clear of what landed.
						const way = this.way(sim, e.attacker, e.victim);
						const s = e.strength;
						if (this.grit) {
							this.grit.flash(e.point, 0.1, 0xffffff, 3, 0.05);
							this.grit.sparks(e.point, Math.round(4 + 12 * s), 5 + 5 * s, 0xffe6c0, 3.4, way, {
								life: 0.2,
								clear: 0.13,
								back: 0.7,
							});
						} else this.spawn(e.point, STYLES.block, 0.8 + s * 0.5, way);
						if (e.strength >= 0.6) this.say(e.point, ["KLANG!", "DONNG!", "BONK!"], "#6b7280", e.strength);
					} else this.spawn(e.point, STYLES.block, 0.8 + e.strength * 0.5, this.way(sim, e.attacker, e.victim));
					this.kick(0.04 + e.strength * 0.06);
					break;
				case "crackle":
					if (!this.grit) this.spawn(e.point, STYLES.zap, 0.4);
					this.say({ x: e.point.x, y: e.point.y + 0.9, z: e.point.z }, ["BZZT!", "KZZT!"], "#e0c100", 0.6);
					break;
				case "shock": {
					const at = { x: e.point.x, y: e.point.y + 0.2, z: e.point.z };
					if (this.grit) this.grit.shock(at, e.radius);
					else {
						this.spawn(at, STYLES.zap, 1.8);
						this.wave({ x: e.point.x, y: 0, z: e.point.z }, e.radius, 0.22);
					}
					this.wordWait = 0;
					this.say({ x: at.x, y: at.y + 1, z: at.z }, ["ZZZAP!", "BZZZRT!", "KRZZAK!"], "#e0c100", 1);
					this.kick(0.2, e.point);
					break;
				}
				case "parry":
					// (By how heavy a blow it turned: a jab's is a glint in the exchange, a full swing's rings.)
					this.spawn(e.point, STYLES.parry, 0.35 + 0.65 * e.strength, this.way(sim, e.attacker, e.victim));
					this.kick(0.03 + 0.17 * heft(e.strength));
					if (e.strength >= ROLL.from) this.tilt(0.6, e.attacker === 0 ? -1 : 1);
					break;
				case "catch":
					// Two hands on it: what a guard gives off, no more (what they've got is the thing to see).
					this.spawn(e.point, STYLES.block, 0.7 + e.strength * 0.5);
					this.kick(0.06 + e.strength * 0.08);
					break;
				case "clash":
					// Strike on strike: sparks thrown back at both of them, and off two heavy ones a ring of dust round
					// their feet. (A parry's flash as well, but only in the comic look: in the other, what met is the
					// thing to see.)
					if (!this.grit) this.spawn(e.point, STYLES.parry, 0.4 + 0.4 * e.strength);
					this.spawn(e.point, STYLES.hit, 0.25 + 0.8 * e.strength, this.way(sim, 0, 1));
					this.spawn(e.point, STYLES.hit, 0.25 + 0.8 * e.strength, this.way(sim, 1, 0));
					this.kick(0.04 + 0.45 * heft(e.strength));
					if (e.strength >= 0.7) {
						this.say(e.point, CLASHES, "#ffb02e", e.strength);
						this.impact(e.point, e.strength);
					}
					if (this.grit && e.strength >= 0.7) {
						const [a, b] = sim.fighters;
						const under = { x: (a.pos.x + b.pos.x) / 2, y: a.pos.y, z: (a.pos.z + b.pos.z) / 2 };
						this.grit.ring(under, 1.2 + 1.6 * e.strength, 0.4 + 0.4 * e.strength);
					}
					break;
				case "dash":
					// Off at them: dust blown back from where the foot pushed off.
					if (this.grit) this.grit.pushOff(e.point, e.dirX, e.dirZ);
					else this.spawn({ x: e.point.x, y: e.point.y + 0.12, z: e.point.z }, STYLES.dust, 0.9);
					break;
				case "recover":
					// Rolling up off the ground: the dust of it. (In the air there's none.)
					if (e.how === "roll") {
						this.spawn({ x: e.point.x, y: e.point.y + 0.15, z: e.point.z }, STYLES.dust, 0.8);
						this.grit?.ring(e.point, 1.1, 0.4);
					}
					break;
				case "grabbed":
					this.spawn(e.point, STYLES.block, 0.7);
					this.kick(0.05);
					break;
				case "grabBreak":
					this.spawn(e.point, STYLES.parry, 0.8);
					this.kick(0.1);
					break;
				case "burst": {
					// Breaking out of being hit: the dust driven out from under them, all round. (Nothing where the two of
					// them are: it's them flying apart that's the thing to see. Off the ground there's none.)
					const at = { x: e.point.x, y: sim.fighters[e.who].pos.y, z: e.point.z };
					if (!e.air) {
						this.spawn({ x: at.x, y: at.y + 0.15, z: at.z }, STYLES.dust, 1.3);
						this.grit?.ring(at, 2.4, 0.9);
					}
					this.say({ x: at.x, y: e.point.y + 1, z: at.z }, ["ENOUGH!", "RAAAH!", "GET OFF!"], "#f2b632", 0.9);
					this.kick(0.28);
					break;
				}
				case "ko": {
					this.numbers.clearNumbers();
					const v = sim.fighters[e.victim];
					this.spawn({ x: v.pos.x, y: v.pos.y + 1.2, z: v.pos.z }, STYLES.ko, 1.2);
					this.kick(0.55);
					break;
				}
				case "smash":
					// Breaking through: a burst of dust and chips, and a jolt. (A good part of a wall going raises more: `raise`.)
					this.spawn(e.point, STYLES.dust, 1.2 + 1.6 * e.strength + Math.min(1, e.chunks / 10), null, DUST.of[e.made]);
					if (e.chunks > 0) {
						this.spawn(e.point, STYLES.hit, 0.6 + e.strength);
						this.say(e.point, ["CRASH!", "KRASH!", "SMASH!"], "#8a5a2b", 0.9);
						this.impact(e.point, 0.9);
					}
					this.kick(0.12 + 0.3 * e.strength + Math.min(0.2, e.chunks * 0.02), e.point);
					break;
				case "collapse":
					// Part of a building coming down: dust as it goes, and a cloud and a jolt where it lands. (In the gritty
					// look it's raised from all along what came down: see `raise`.)
					if (!e.landed) {
						if (!this.grit) this.spawn(e.point, STYLES.dust, 0.7 + Math.min(1, e.chunks / 12));
						this.kick(0.04, e.point);
					} else if (e.strength > 0.05) {
						if (!this.grit) this.spawn(e.point, STYLES.dust, 1 + 2 * e.strength);
						if (e.strength >= 0.45) this.say(e.point, ["KRUMBLE!", "CRASH!", "WHUMP!"], "#8a5a2b", 0.9);
						this.kick(0.08 + 0.35 * e.strength, e.point);
					}
					break;
				case "propHit": {
					const kind = sim.props?.kind(e.prop);
					// Sparks off a car or lamp post; dust and splinters off concrete and wood.
					const what = kind ? PROP_SPECS[kind].material : "concrete";
					const style = what === "metal" ? STYLES.hit : STYLES.dust;
					this.spawn(e.point, style, 0.5 + e.strength * (e.broke ? 1.6 : 0.9), null, DUST.of[what]);
					if ((kind === "car" || kind === "van") && e.strength >= 0.6)
						this.say(e.point, e.broke ? ["KRUNCH!"] : ["CLANG!", "KLONK!"], "#3f6fb5", e.strength);
					else if (e.broke && what === "wood") this.say(e.point, ["CRACK!", "SPLINTER!"], "#8a5a2b", 0.7);
					else if (e.broke && kind === "hydrant") this.say(e.point, ["SPLOOSH!", "FWOOSH!"], "#3f8fd0", 0.8);
					else if (e.broke && what === "metal" && kind !== "barrel")
						this.say(e.point, ["CLANG!", "KRANG!"], "#6b7280", 0.6);
					this.kick(0.04 + 0.12 * e.strength + (e.broke ? 0.1 : 0) + (e.ram ? WEIGHT.rams * e.strength : 0), e.point);
					// (The dust shaken off the street round it: low, and nowhere near what it hit.)
					if (e.ram && this.grit && e.point.y < 2.5) {
						const y = sim.fighters.reduce((least, f) => Math.min(least, f.pos.y), e.point.y);
						this.grit.ring({ x: e.point.x, y: Math.max(0, y) + 0.1, z: e.point.z }, 2.6, 0.7);
					}
					break;
				}
				case "ignite": {
					const p = sim.props?.position(e.prop);
					if (!p) break;
					const at = { x: p.x, y: p.y + 0.5, z: p.z };
					if (this.grit) {
						// Catching: a flare, and smoke beginning to pour off it.
						this.grit.fire(at, 0.3);
						this.grit.smoke(at, 0.45, 5);
					} else this.spawn(at, STYLES.counter, 1.1);
					break;
				}
				case "jet":
					this.grit?.spray(e.point);
					this.say(e.point, ["SPLASH!", "WHOOSH!"], "#3f8fd0", 0.6);
					break;
				case "doused": {
					const at = { x: e.point.x, y: e.point.y + 0.2, z: e.point.z };
					this.grit?.steam(at, e.prop < 0 ? 0.7 : 1);
					this.say(at, ["FSSSH!", "PSSSH!"], "#7fa9bd", 0.6);
					break;
				}
				case "explosion": {
					const size = e.radius / BLAST_LOOK.radius;
					const up = { x: e.point.x, y: e.point.y + 0.6, z: e.point.z };
					// (In the gritty look its fire and smoke are `blast`'s.)
					if (!this.grit) {
						this.spawn(up, STYLES.fire, 1.1 * size);
						this.spawn({ x: up.x, y: up.y + 0.9, z: up.z }, STYLES.smoke, 1.2 * size);
					}
					this.spawn(up, STYLES.dust, 2.6 * size);
					this.wave({ x: e.point.x, y: 0, z: e.point.z }, e.radius, 0.35);
					this.craterAt({ x: e.point.x, y: 0, z: e.point.z }, 2.2 * size);
					this.wordWait = 0;
					this.say({ x: up.x, y: up.y + 0.4, z: up.z }, ["KABOOM!", "KA-BLAM!", "BOOM!"], "#ff7a1a", 1);
					this.impact(up, 1);
					this.kick(0.7, e.point);
					break;
				}
				case "land":
					this.spawn({ x: e.point.x, y: e.point.y + 0.12, z: e.point.z }, STYLES.dust, 0.6 + 0.8 * e.strength);
					// (A hard one blows dust out low along the ground, all round.)
					if (this.grit && e.strength >= 0.3) this.grit.ring(e.point, 0.6 + 1.6 * e.strength, 0.3 + 0.5 * e.strength);
					this.kick(0.03 + 0.15 * e.strength);
					break;
				case "fittingLand":
				case "propLand": {
					// (A car: all of its weight, coming down.)
					const heavy =
						e.type === "propLand"
							? Math.min(1, Math.max(0, e.strength - WEIGHT.from) / (WEIGHT.most - WEIGHT.from))
							: 0;
					this.spawn({ x: e.point.x, y: e.point.y + 0.12, z: e.point.z }, STYLES.dust, 0.5 + 1.2 * e.strength);
					if (e.type === "fittingLand" && e.strength >= 0.2)
						this.say(e.point, e.made === "tin" ? ["CLANG!", "CLATTER!"] : ["CRASH!", "WHUMP!"], "#6b7280", 0.6);
					// (Something big blows it out along the ground all round.)
					if (this.grit && e.strength >= 0.3)
						this.grit.ring(e.point, 0.8 + 2 * e.strength + WEIGHT.dust * heavy, 0.3 + 0.5 * e.strength);
					this.kick(0.02 + 0.22 * e.strength + WEIGHT.lands * heavy, e.point);
					break;
				}
				case "slam":
					this.spawn({ x: e.point.x, y: e.point.y + 0.2, z: e.point.z }, STYLES.dust, 0.9 + e.strength);
					this.grit?.ring(e.point, 1.2 + 1.8 * e.strength, 0.5 + 0.6 * e.strength);
					this.craterAt(e.point, 0.6 + 0.5 * e.strength);
					this.kick(0.12 + 0.2 * e.strength);
					break;
				case "comboEnd":
					if (e.bonus > 0 && look().overlays.numbers !== "off" && this.showNumbers && !down) {
						const v = sim.fighters[e.victim];
						this.numbers.show(`+${e.bonus}`, { x: v.pos.x, y: v.pos.y + 1.7, z: v.pos.z }, "bonus", 1);
					}
					break;
				case "guardBreak":
					this.impact(e.point, 0.8);
					this.spawn(e.point, STYLES.counter, 1.4);
					this.spawn(e.point, STYLES.block, 1.6);
					this.kick(0.3);
					break;
				case "stompImpact": {
					const p = e.power;
					this.spawn({ x: e.point.x, y: e.point.y + 0.25, z: e.point.z }, STYLES.dust, 1 + 1.4 * p);
					this.wave(e.point, e.radius, 0.3 + 0.2 * p);
					this.wave(e.point, e.radius * 0.6, 0.22 + 0.15 * p);
					this.craterAt(e.point, 0.9 + 1.6 * p);
					this.kick(0.15 + 0.45 * p);
					if (p >= 0.5) {
						this.say({ x: e.point.x, y: e.point.y + 0.6, z: e.point.z }, ["THOOM!", "BOOM!"], "#d9822b", p);
						this.impact(e.point, p);
					}
					break;
				}
				case "knockdown": {
					const f = sim.fighters[e.who];
					this.spawn({ x: f.pos.x, y: f.pos.y + 0.15, z: f.pos.z }, STYLES.dust, 1);
					this.grit?.ring(f.pos, 1.3, 0.55);
					this.kick(0.12);
					break;
				}
				case "wallCrack": {
					// Into a wall that holds: dust and chips off it, out the way it faces, and a jolt.
					const out = { x: e.point.x + e.normal.x * 0.3, y: e.point.y, z: e.point.z + e.normal.z * 0.3 };
					if (this.grit) {
						// The face spalls: powdered concrete puffs out of the hollow and fans away along the wall either
						// side (not out over whoever hit it), and a fall of it drifts down to the foot of the wall.
						const s = e.strength;
						const at = { x: e.point.x + e.normal.x * 0.12, y: e.point.y, z: e.point.z + e.normal.z * 0.12 };
						const side = { x: -e.normal.z, y: -0.15, z: e.normal.x };
						const other = { x: e.normal.z, y: -0.15, z: -e.normal.x };
						const n = Math.round(2 + 4 * s);
						this.grit.dust(at, n, 0.35 + 0.45 * s, 1 + 1.8 * s, WALL_DUST, 0.42, 1.2 + 0.6 * s, side);
						this.grit.dust(at, n, 0.35 + 0.45 * s, 1 + 1.8 * s, WALL_DUST, 0.42, 1.2 + 0.6 * s, other);
						this.grit.dust(at, Math.round(1 + 3 * s), 0.3 + 0.3 * s, 0.6 + 1.2 * s, WALL_DUST, 0.35, 1, e.normal);
						const foot = { x: e.point.x + e.normal.x * 0.35, y: 0.2, z: e.point.z + e.normal.z * 0.35 };
						if (e.point.y > 0.6) this.grit.dust(foot, n, 0.45 + 0.4 * s, 0.4 + 0.8 * s, WALL_DUST, 0.32, 1.6, side);
					} else this.spawn(out, STYLES.dust, 1 + 1.8 * e.strength);
					if (e.strength >= 0.6) {
						// (A body into concrete throws no sparks: only the comic look's burst.)
						if (!this.grit) this.spawn(out, STYLES.hit, 0.6 + e.strength);
						this.say(out, ["KRAK!", "WHAM!", "THOOM!"], "#6b7280", e.strength);
						this.impact(out, e.strength);
					}
					this.kick(0.1 + 0.4 * e.strength);
					break;
				}
				case "springboard":
					// Hopping off the one just hit: a puff where the feet pushed off.
					this.spawn(e.point, STYLES.dust, 0.5);
					break;
				case "armour":
					// Through it: the grit it knocked off him, and no more (the blow itself is the thing to see).
					this.grit?.dust(e.point, 4, 0.26, 1.8, WALL_DUST, 0.4, 0.45, this.way(sim, e.attacker, e.who));
					this.say(e.point, ["TUNK!", "DOOF!"], "#8b929c", 0.4);
					break;
				case "superHurl":
					this.say(e.point, ["FWOOOSH!", "HEAVE!"], "#f2b632", 1);
					this.kick(0.25);
					break;
				case "tear":
					this.say(
						{ x: e.point.x, y: e.point.y + 1.4, z: e.point.z },
						["RRRIP!", "SHRAAK!", "ZWOOSH!"],
						"#4ff3ff",
						0.8,
					);
					this.kick(0.2);
					break;
				case "clap": {
					// The hands meeting: a crack of light between them, dust off the ground ahead (from off it, that's where it
					// comes down: `clapLands`), and a jolt.
					const p = e.power;
					this.spawn(e.point, STYLES.block, 1 + 0.9 * p);
					if (e.down === undefined)
						this.spawn(
							{ x: e.point.x + e.dirX * 1.2, y: Math.max(0.15, e.point.y - 1.1), z: e.point.z + e.dirZ * 1.2 },
							STYLES.dust,
							1.2 + 1.6 * p,
						);
					this.kick(0.18 + 0.4 * p);
					this.say(
						{ x: e.point.x, y: e.point.y + 0.7, z: e.point.z },
						["KRAKOOM!", "THOOOM!", "BWAMM!"],
						"#dff6ff",
						0.6 + 0.4 * p,
					);
					if (p >= 0.6) this.impact(e.point, p);
					break;
				}
				case "clapLands": {
					// One from the air come down on the street: the dust of it out all round, low, and a hole.
					const s = e.strength;
					this.spawn({ x: e.point.x, y: e.point.y + 0.2, z: e.point.z }, STYLES.dust, 0.8 + 1.2 * s);
					this.wave(e.point, 1.3 + 1.6 * s, 0.26 + 0.14 * s);
					this.craterAt(e.point, 0.7 + 1.1 * s);
					this.kick(0.08 + 0.3 * s, e.point);
					break;
				}
				case "fault": {
					// His fists going in: the dust of it out all round, low, and a jolt.
					const p = e.power;
					this.spawn({ x: e.point.x, y: e.point.y + 0.2, z: e.point.z }, STYLES.dust, 0.9 + 0.9 * p);
					this.wave(e.point, 1.2 + 1.4 * p, 0.24 + 0.16 * p);
					this.craterAt(e.point, 0.8 + 0.8 * p);
					this.kick(0.16 + 0.34 * p, e.point);
					this.say(
						{ x: e.point.x, y: e.point.y + 0.9, z: e.point.z },
						["KRUMP!", "THOOOM!", "KRAKK!"],
						"#d9822b",
						0.45 + 0.4 * p,
					);
					if (p >= 0.6) this.impact(e.point, p);
					break;
				}
				case "faultRun": {
					// The street breaking open along it: dust driven up out of the crack and off to both sides, low, a step
					// at a time (so it's the ground that's seen to go, not a cloud), and more of it where it ends.
					const s = e.strength;
					const at = { x: e.point.x, y: e.point.y + 0.12, z: e.point.z };
					if (this.grit) {
						const side = { x: e.dirZ, y: 0.55, z: -e.dirX };
						const other = { x: -e.dirZ, y: 0.55, z: e.dirX };
						const n = Math.round(1 + 2 * s);
						const stone = this.grit.street(at);
						this.grit.dust(at, n, 0.4 + 0.35 * s, 1.6 + 1.6 * s, stone, 0.4, 0.8 + 0.4 * s, side);
						this.grit.dust(at, n, 0.4 + 0.35 * s, 1.6 + 1.6 * s, stone, 0.4, 0.8 + 0.4 * s, other);
						if (e.last) this.grit.dust(at, 5, 0.6 + 0.4 * s, 2.2, stone, 0.42, 1.1);
					}
					// (A ring at every step is a row of hoops: in the comic look it's the cracks that run, and a puff at the end.)
					else if (e.last) this.spawn(at, STYLES.dust, 0.9 + 0.6 * s);
					this.craterAt(e.point, 0.5 + 0.5 * s);
					this.kick(0.05 + 0.13 * s, e.point);
					break;
				}
				case "lash":
					// (The scarf's the thing to see, and all there is to it.)
					this.say(
						{ x: e.point.x, y: e.point.y + 0.8, z: e.point.z },
						["FWIPP!", "SHWIP!", "WHIPP!"],
						"#e9dfc6",
						0.45 + 0.3 * e.power,
					);
					break;
				case "lashEnd":
					// Against something hard: what was lying on it, knocked off. (On somebody, nothing's drawn over it.)
					if (e.how === "solid") this.spawn(e.point, STYLES.dust, 0.5);
					break;
				case "lashHauled": {
					// In front of her, and dug in: the dust off their heels.
					const v = sim.fighters[e.victim];
					if (!v.grounded) break;
					const at = { x: v.pos.x, y: v.pos.y + 0.12, z: v.pos.z };
					if (this.grit) this.grit.dust(at, 4, 0.4, 1.8, this.grit.street(at), 0.36, 0.8);
					else this.spawn(at, STYLES.dust, 0.7);
					break;
				}
				case "propSliced":
					this.say({ x: e.point.x, y: e.point.y + 1, z: e.point.z }, ["SLICE!", "SHINNG!"], "#e8e2d0", 1);
					this.kick(0.35);
					break;
			}
		}
	}

	/** A comic word out of a big moment (not too many at once: they'd bury the fight). */
	private say(at: Vec3, words: readonly string[], fill: string, weight: number): void {
		if (this.wordWait > 0 || !look().overlays.words) return;
		this.wordWait = 0.32;
		this.numbers.word(words[Math.floor(Math.random() * words.length)] as string, at, fill, weight);
	}

	/** An impact frame: speed lines bursting from the blow (drawn over the game by whoever listens). */
	private impact(at: Vec3, strength: number): void {
		if (look().overlays.impactFrame) this.onImpact?.(at, strength);
	}

	/** Shake the camera (0.7: as hard as anything does), the less the further off it was, if it was somewhere (`at`). */
	private kick(amount: number, at?: Vec3): void {
		const felt = at ? feltFrom(this.eye.distanceTo(at)) : 1;
		this.shake.hit((amount / 0.7) * felt);
	}

	/** Roll the camera with a heavy blow (strength 0..1), one way or the other. A bigger one takes over. */
	private tilt(strength: number, way: number): void {
		const amount = ROLL.most * Math.min(1, (strength - ROLL.from * 0.5) / (1 - ROLL.from * 0.5)) * way;
		const now = this.roll * Math.exp(-ROLL.settle * this.rolled);
		if (Math.abs(amount) < Math.abs(now)) return;
		this.roll = amount;
		this.rolled = 0;
	}

	/**
	 * What has landed, come away or been knocked out of a building since the last frame (see `CityView.broken`): the
	 * cloud that raises. (The comic look has its bursts for it.)
	 */
	raise(kind: CloudKind, bits: readonly Dusty[]): void {
		this.grit?.cloud(kind, bits);
	}

	/** `color`: of its dust, where that isn't the ground's. */
	private spawn(at: Vec3, style: BurstStyle, scale: number, dir: Vec3 | null = null, color?: number): void {
		if (this.grit) {
			this.gritty(this.grit, at, style, scale, dir, color);
			return;
		}
		const b = this.spareBursts.get(style)?.pop() ?? this.buildBurst(style);
		b.root.position.set(at.x, at.y + (this.roads?.glide(at.x, at.z) ?? 0), at.z);
		// A fresh scatter of rays each time.
		for (const [i, ray] of b.rays.entries()) {
			const angle = (i / b.rays.length) * Math.PI * 2 + Math.random() * 0.4;
			const len = 0.6 + Math.random() * 0.6;
			ray.scale.set(1, len, 1);
			ray.position.set(Math.cos(angle) * (0.35 + len / 2), Math.sin(angle) * (0.35 + len / 2), 0);
			ray.rotation.z = angle - Math.PI / 2;
		}
		for (const m of b.materials) m.opacity = 1;
		b.age = 0;
		b.life = style.life;
		b.size = style.size * scale;
		b.root.scale.setScalar(b.size * 0.55);
		b.root.visible = true;
		this.bursts.push(b);
	}

	/** What a burst is in the gritty look: sparks, flashes, dust, fire or smoke. */
	private gritty(grit: Grit, at: Vec3, style: BurstStyle, scale: number, dir: Vec3 | null, color?: number): void {
		switch (style) {
			case STYLES.hit:
				grit.hit(at, scale, dir, false);
				break;
			case STYLES.counter:
				grit.hit(at, scale, dir, true);
				break;
			case STYLES.block:
				grit.block(at, scale, dir);
				break;
			case STYLES.parry:
				grit.parry(at, scale, dir);
				break;
			case STYLES.ko:
				grit.ko(at, at.y - 1.2);
				break;
			case STYLES.dust:
				grit.dust(
					at,
					Math.min(16, Math.round(3 + 3 * scale)),
					0.5 + 0.55 * scale,
					1.2 + 1.4 * scale,
					color ?? grit.street(at),
					0.5,
					0.9 + 0.35 * scale,
				);
				break;
			case STYLES.fire:
				grit.fire(at, scale);
				break;
			// (`shock`'s, in this look.)
			case STYLES.zap:
				break;
			case STYLES.smoke:
				grit.smoke(at, scale);
				break;
		}
	}

	private buildBurst(style: BurstStyle): Burst {
		const root = new THREE.Group();
		const materials: THREE.MeshBasicMaterial[] = [];
		const mat = (color: number) => {
			const m = new THREE.MeshBasicMaterial({
				color,
				transparent: true,
				depthWrite: false,
				depthTest: false,
				side: THREE.DoubleSide,
			});
			materials.push(m);
			return m;
		};
		if (style.rays > 0) {
			const core = new THREE.Mesh(this.coreGeo, mat(style.core));
			core.scale.setScalar(0.5);
			root.add(core);
		}
		const rays: THREE.Mesh[] = [];
		const rayMat = mat(style.color);
		for (let i = 0; i < style.rays; i++) {
			const ray = new THREE.Mesh(this.rayGeo, rayMat);
			rays.push(ray);
			root.add(ray);
		}
		if (style.ring) root.add(new THREE.Mesh(this.ringGeo, mat(style.color)));
		root.traverse((o) => {
			o.renderOrder = 20;
		});
		this.group.add(root);
		return { root, style, rays, age: 0, life: style.life, size: style.size, materials };
	}

	private retire(b: Burst): void {
		b.root.visible = false;
		const spare = this.spareBursts.get(b.style);
		if (spare) spare.push(b);
		else this.spareBursts.set(b.style, [b]);
	}

	/**
	 * The ground under a blow, late in a fight: dust driven out from round
	 * their feet, by `power` (0..1; see HEAT). The light the blow throws is
	 * this bright (0..1), in this colour (and falls on the dust as on anything
	 * else); `flared`: it has just flared up, and lights the air over the
	 * ground too.
	 */
	stir(at: Vec3, power: number, light: number, color: Readonly<THREE.Color> | null, flared: boolean): void {
		if (power <= 0) return;
		if (this.grit) {
			this.grit.skirt(at, Math.min(1, power));
			if (color && flared) this.grit.haze(at, color, light);
		} else this.spawn({ x: at.x, y: at.y + 0.12, z: at.z }, STYLES.dust, 0.3 + 0.8 * power);
	}

	/** Something blowing up, hurting as far out as `radius` (see `Grit.blast`; the comic look's is a burst: see `handle`). */
	blast(at: Vec3, radius: number, flash: boolean): void {
		this.grit?.blast({ x: at.x, y: at.y + 0.3, z: at.z }, radius, flash);
	}

	/** What's burning goes on smoking (in the gritty look). */
	burning(alight: readonly Readonly<Alight>[], dt: number): void {
		this.grit?.burning(alight, dt);
	}

	/** A box of live cable broken open at `at` (its middle), its doors the way `yaw` goes: so near to going off (0..1). */
	spits(at: Readonly<Vec3>, yaw: number, soon: number, dt: number): void {
		if (this.grit) this.grit.spits(at, yaw, soon, dt);
		else if (Math.random() < dt * (3 + 5 * soon))
			this.spawn(
				{ x: at.x + Math.sin(yaw) * 0.25, y: at.y + rnd(-0.2, 0.4), z: at.z + Math.cos(yaw) * 0.25 },
				STYLES.zap,
				0.3,
			);
	}

	/** Whoever that's gone through, for as long as it has them (feet at `at`, so tall). */
	jolts(at: Readonly<Vec3>, tall: number, dt: number): void {
		if (this.grit) this.grit.jolts(at, tall, dt);
		else if (Math.random() < dt * 8)
			this.spawn(
				{ x: at.x + rnd(-0.3, 0.3), y: at.y + rnd(0.2, 0.9) * tall, z: at.z + rnd(-0.3, 0.3) },
				STYLES.zap,
				0.28,
			);
	}

	/** Metal dragging over the street, there and at that speed. */
	drags(at: Readonly<Vec3>, vx: number, vz: number, dt: number): void {
		if (this.grit) this.grit.drags(at, vx, vz, dt);
		else if (Math.random() < dt * 10) this.spawn({ x: at.x, y: at.y + 0.06, z: at.z }, STYLES.hit, 0.22);
	}

	/** Who draws the smoke of cars that are done for: this, in the gritty look (null: nobody but them). */
	get wisps(): ((from: Readonly<Vec3>, flame: boolean) => void) | null {
		const { grit } = this;
		return grit ? (from, flame) => grit.wisp(from, flame) : null;
	}

	/** Someone dashing past (feet at `at`, going (vx, vz), so tall): what they leave in the air and stir up off the ground. */
	rush(at: Vec3, vx: number, vz: number, tall: number): void {
		const speed = Math.hypot(vx, vz);
		if (speed < 0.5) return;
		if (this.grit) {
			this.grit.rush(at, vx / speed, vz / speed, speed, tall);
			return;
		}
		this.scuffs++;
		if (this.scuffs % 3 === 0) this.spawn({ x: at.x, y: at.y + 0.1, z: at.z }, STYLES.dust, 0.4);
	}

	/**
	 * A body sliding over the ground at `at`, going (vx, vz): dust kicked up
	 * from under it, left hanging low behind it and drifting on a little the
	 * way it went. (In the comic look, a small puff every other time.)
	 */
	scuff(at: Vec3, vx: number, vz: number): void {
		const speed = Math.hypot(vx, vz);
		if (speed < 0.5) return;
		if (this.grit) {
			this.grit.scuff(at, vx / speed, vz / speed, speed);
			return;
		}
		this.scuffs++;
		if (this.scuffs % 2 === 0) this.spawn({ x: at.x, y: at.y + 0.1, z: at.z }, STYLES.dust, 0.45);
	}

	/** A ring racing out across the ground to the shockwave's reach. */
	private wave(at: Vec3, radius: number, life: number): void {
		if (this.grit) {
			// (In the gritty look, a low ring of dust.)
			this.grit.ring(at, radius, life);
			return;
		}
		const m = this.spareMarks.wave.pop() ?? this.buildMark("wave");
		m.mesh.position.set(at.x, at.y + 0.04, at.z);
		m.mesh.scale.set(radius * 0.15, 1, radius * 0.15);
		m.material.opacity = 0.85;
		m.mesh.visible = true;
		m.age = 0;
		m.life = life;
		m.radius = radius;
		this.marks.push(m);
	}

	/** A cracked crater that stays a while, then fades. */
	private craterAt(at: Vec3, size: number): void {
		// (Where the ground itself breaks, the crater is real: nothing to paint over it.)
		if (this.realCraters) return;
		const m = this.spareMarks.crater.pop() ?? this.buildMark("crater");
		m.mesh.position.set(at.x, at.y + 0.012, at.z);
		m.mesh.rotation.y = Math.random() * Math.PI * 2;
		m.mesh.scale.setScalar(size);
		m.material.opacity = 1;
		m.mesh.visible = true;
		m.age = 0;
		m.life = 9;
		m.radius = size;
		this.marks.push(m);
		const craters = this.marks.filter((k) => k.kind === "crater");
		if (craters.length > MAX_CRATERS) {
			const oldest = craters[0] as GroundMark;
			oldest.age = Math.max(oldest.age, oldest.life - 0.5);
		}
	}

	private buildMark(kind: GroundMark["kind"]): GroundMark {
		let material: THREE.MeshBasicMaterial;
		if (kind === "wave") {
			material = new THREE.MeshBasicMaterial({
				color: 0xf1e6d2,
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
			});
		} else {
			this.crater ??= craterTexture();
			material = new THREE.MeshBasicMaterial({
				map: this.crater,
				transparent: true,
				depthWrite: false,
				polygonOffset: true,
				polygonOffsetFactor: -2,
			});
		}
		const mesh = new THREE.Mesh(kind === "wave" ? this.waveGeo : this.craterGeo, material);
		mesh.renderOrder = kind === "wave" ? 5 : 1;
		this.group.add(mesh);
		return { mesh, material, age: 0, life: 1, radius: 1, kind };
	}

	private updateMarks(dt: number): void {
		for (const m of this.marks) {
			m.age += dt;
			const t = Math.min(1, m.age / m.life);
			if (m.kind === "wave") {
				const r = m.radius * (0.15 + 0.85 * (1 - (1 - t) ** 3));
				m.mesh.scale.set(r, 1, r);
				m.material.opacity = 0.85 * (1 - t);
			} else {
				// Full strength until the last two seconds.
				m.material.opacity = Math.min(1, (m.life - m.age) / 2);
			}
		}
		for (const m of this.marks) {
			if (m.age < m.life) continue;
			m.mesh.visible = false;
			this.spareMarks[m.kind].push(m);
		}
		this.marks = this.marks.filter((m) => m.age < m.life);
	}

	/**
	 * Animate bursts toward the camera and shake it. Call after the camera has been placed. (`dt`: the game's
	 * seconds. `realDt`: the player's, which is what the shake goes by.)
	 */
	update(dt: number, realDt: number, camera: THREE.PerspectiveCamera): void {
		this.wordWait -= dt;
		this.updateMarks(dt);
		this.numbers.update(dt, camera);
		this.grit?.update(dt, camera);
		for (const b of this.bursts) {
			b.age += dt;
			const t = Math.min(1, b.age / b.life);
			const grow = b.size * (0.55 + 0.9 * (1 - (1 - t) * (1 - t)));
			b.root.scale.setScalar(grow * markSize(camera.position, b.root.position));
			b.root.quaternion.copy(camera.quaternion);
			for (const m of b.materials) m.opacity = 1 - t * t;
		}
		for (const b of this.bursts) if (b.age >= b.life) this.retire(b);
		this.bursts = this.bursts.filter((b) => b.age < b.life);

		// The roll: over to one side, a little back past level, and settled, in a fraction of a second.
		if (this.roll !== 0) {
			this.rolled += realDt;
			const left = Math.exp(-ROLL.settle * this.rolled);
			if (left < 0.01) this.roll = 0;
			else camera.rotateZ(this.shake.amount * this.roll * left * Math.cos(ROLL.swing * this.rolled));
		}
		// (Only which way it looks is shaken, never where it is: that could put it in a wall.)
		this.eye.copy(camera.position);
		this.shake.update(realDt, this.still);
		if (this.shake.pitch !== 0) camera.rotateX(this.shake.pitch);
		if (this.shake.yaw !== 0) camera.rotateY(this.shake.yaw);
	}

	/**
	 * Build a few of everything ahead of the fight (and get their shaders
	 * compiled), so nothing has to be made in the middle of it.
	 */
	warmUp(at: Vec3): void {
		for (const style of Object.values(STYLES)) for (let i = 0; i < 3; i++) this.spawn(at, style, 1);
		for (let i = 0; i < 2; i++) this.wave(at, 1, 0.1);
		// (The gritty look's motes are two meshes, always drawn: spawning one of each shows them.)
		for (let i = 0; i < 3; i++) this.craterAt(at, 0.01);
		this.numbers.warmUp(at);
	}

	clear(): void {
		for (const b of this.bursts) this.retire(b);
		this.bursts = [];
		for (const m of this.marks) {
			m.mesh.visible = false;
			this.spareMarks[m.kind].push(m);
		}
		this.marks = [];
		this.numbers.clear();
		this.grit?.clear();
		this.shake.reset();
		this.roll = 0;
	}
}
