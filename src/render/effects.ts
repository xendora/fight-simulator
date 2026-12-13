import * as THREE from "three/webgpu";
import { PROP_SPECS } from "../content/props";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import type { Vec3 } from "../sim/vec";
import { DamageNumbers } from "./damageNumbers";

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
	// A fireball, and the smoke it leaves.
	fire: { color: 0xff7a1a, core: 0xfff2b0, size: 2.2, rays: 16, life: 0.5, ring: true },
	smoke: { color: 0x2f2b28, core: 0x4a4540, size: 1.6, rays: 9, life: 1.1 },
} satisfies Record<string, BurstStyle>;

const PUNCHES = ["POW!", "WHAM!", "BAM!", "THWACK!"];
const KICKS = ["KRAK!", "WHAK!", "KA-THUD!", "BOOT!"];

/** Comic-style impact bursts and camera shake, driven by simulation events. */
export class Effects {
	readonly group = new THREE.Group();
	private bursts: Burst[] = [];
	/**
	 * Bursts and ground marks that have finished, kept to be shown again:
	 * making a new one costs a stall mid-fight, reusing one costs nothing.
	 */
	private readonly spareBursts = new Map<BurstStyle, Burst[]>();
	private readonly spareMarks: Record<GroundMark["kind"], GroundMark[]> = { wave: [], crater: [] };
	private shake = 0;
	private readonly rayGeo = new THREE.PlaneGeometry(0.06, 1);
	private readonly coreGeo = new THREE.CircleGeometry(0.5, 20);
	private readonly ringGeo = new THREE.RingGeometry(0.42, 0.5, 32);
	private marks: GroundMark[] = [];
	private readonly waveGeo = new THREE.RingGeometry(0.82, 1, 64).rotateX(-Math.PI / 2);
	private readonly craterGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
	private crater: THREE.CanvasTexture | null = null;
	private readonly numbers = new DamageNumbers();
	private wordWait = 0;
	/** The ground is dug into real craters (the city's), so no flat crater marks are laid on it. */
	realCraters = false;
	/** Called for the biggest moments, with where and how big (the impact-frame overlay listens). */
	onImpact: ((at: Vec3, strength: number) => void) | null = null;

	constructor() {
		this.group.name = "effects";
		this.group.add(this.numbers.group);
	}

	handle(events: readonly SimEvent[], sim: Sim): void {
		for (const e of events) {
			switch (e.type) {
				case "hit":
					if (e.damage > 0) this.numbers.show(String(e.damage), e.point, e.counter ? "counter" : "hit", e.strength);
					if (e.strength >= 0.7 && e.move !== "wallSlam") {
						const kick = /kick|sweep|tail/i.test(e.move);
						this.say(
							e.point,
							sim.fighters[e.victim].koed ? ["KA-POW!", "KRAKOOM!"] : kick ? KICKS : PUNCHES,
							"#e8312b",
							e.strength,
						);
						this.impact(e.point, e.strength);
					}
					if (sim.fighters[e.victim].koed) break;
					this.spawn(e.point, e.counter ? STYLES.counter : STYLES.hit, 0.7 + e.strength * 0.8);
					this.kick(0.08 + e.strength * 0.22 + (e.counter ? 0.1 : 0));
					break;
				case "block":
					this.spawn(e.point, STYLES.block, 0.8 + e.strength * 0.5);
					this.kick(0.04 + e.strength * 0.06);
					break;
				case "parry":
					this.spawn(e.point, STYLES.parry, 1);
					this.kick(0.18);
					break;
				case "grabbed":
					this.spawn(e.point, STYLES.block, 0.7);
					this.kick(0.05);
					break;
				case "grabBreak":
					this.spawn(e.point, STYLES.parry, 0.8);
					this.kick(0.1);
					break;
				case "ko": {
					const v = sim.fighters[e.victim];
					this.spawn({ x: v.pos.x, y: v.pos.y + 1.2, z: v.pos.z }, STYLES.ko, 1.2);
					this.kick(0.55);
					break;
				}
				case "smash":
					// Breaking through: a burst of dust and chips, and a jolt.
					this.spawn(e.point, STYLES.dust, 1.2 + 1.6 * e.strength + Math.min(1, e.chunks / 10));
					if (e.chunks > 0) {
						this.spawn(e.point, STYLES.hit, 0.6 + e.strength);
						this.say(e.point, ["CRASH!", "KRASH!", "SMASH!"], "#8a5a2b", 0.9);
						this.impact(e.point, 0.9);
					}
					this.kick(0.12 + 0.3 * e.strength + Math.min(0.2, e.chunks * 0.02));
					break;
				case "collapse":
					// Part of a building coming down: dust as it goes, and a cloud and a jolt where it lands.
					if (!e.landed) {
						this.spawn(e.point, STYLES.dust, 0.7 + Math.min(1, e.chunks / 12));
						this.kick(0.04);
					} else if (e.strength > 0.05) {
						this.spawn(e.point, STYLES.dust, 1 + 2 * e.strength);
						if (e.strength >= 0.45) this.say(e.point, ["KRUMBLE!", "CRASH!", "WHUMP!"], "#8a5a2b", 0.9);
						this.kick(0.08 + 0.35 * e.strength);
					}
					break;
				case "propHit": {
					const kind = sim.props?.kind(e.prop);
					// Sparks off a car or lamp post; dust and splinters off concrete and wood.
					const what = kind ? PROP_SPECS[kind].material : "concrete";
					const style = what === "metal" ? STYLES.hit : STYLES.dust;
					this.spawn(e.point, style, 0.5 + e.strength * (e.broke ? 1.6 : 0.9));
					if ((kind === "car" || kind === "van") && e.strength >= 0.6)
						this.say(e.point, e.broke ? ["KRUNCH!"] : ["CLANG!", "KLONK!"], "#3f6fb5", e.strength);
					else if (e.broke && what === "wood") this.say(e.point, ["CRACK!", "SPLINTER!"], "#8a5a2b", 0.7);
					else if (e.broke && kind === "hydrant") this.say(e.point, ["SPLOOSH!", "FWOOSH!"], "#3f8fd0", 0.8);
					else if (e.broke && what === "metal" && kind !== "barrel")
						this.say(e.point, ["CLANG!", "KRANG!"], "#6b7280", 0.6);
					this.kick(0.04 + 0.12 * e.strength + (e.broke ? 0.1 : 0));
					break;
				}
				case "ignite": {
					const p = sim.props?.position(e.prop);
					if (p) this.spawn({ x: p.x, y: p.y + 0.5, z: p.z }, STYLES.counter, 1.1);
					break;
				}
				case "explosion": {
					const size = e.radius / 5.5;
					const up = { x: e.point.x, y: e.point.y + 0.6, z: e.point.z };
					this.spawn(up, STYLES.fire, 1.1 * size);
					this.spawn({ x: up.x, y: up.y + 0.9, z: up.z }, STYLES.smoke, 1.2 * size);
					this.spawn(up, STYLES.dust, 2.6 * size);
					this.wave({ x: e.point.x, y: 0, z: e.point.z }, e.radius, 0.35);
					this.craterAt({ x: e.point.x, y: 0, z: e.point.z }, 2.2 * size);
					this.wordWait = 0;
					this.say({ x: up.x, y: up.y + 0.4, z: up.z }, ["KABOOM!", "KA-BLAM!", "BOOM!"], "#ff7a1a", 1);
					this.impact(up, 1);
					this.kick(0.7);
					break;
				}
				case "land":
					this.spawn({ x: e.point.x, y: e.point.y + 0.12, z: e.point.z }, STYLES.dust, 0.6 + 0.8 * e.strength);
					this.kick(0.03 + 0.15 * e.strength);
					break;
				case "slam":
					this.spawn({ x: e.point.x, y: e.point.y + 0.2, z: e.point.z }, STYLES.dust, 0.9 + e.strength);
					this.craterAt(e.point, 0.6 + 0.5 * e.strength);
					this.kick(0.12 + 0.2 * e.strength);
					break;
				case "comboEnd":
					if (e.bonus > 0) {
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
					this.kick(0.12);
					break;
				}
				case "wallCrack": {
					// Into a wall that holds: dust and chips off it, out the way it faces, and a jolt.
					const out = { x: e.point.x + e.normal.x * 0.3, y: e.point.y, z: e.point.z + e.normal.z * 0.3 };
					this.spawn(out, STYLES.dust, 1 + 1.8 * e.strength);
					if (e.strength >= 0.6) {
						this.spawn(out, STYLES.hit, 0.6 + e.strength);
						this.say(out, ["KRAK!", "WHAM!", "THOOM!"], "#6b7280", e.strength);
						this.impact(out, e.strength);
					}
					this.kick(0.1 + 0.4 * e.strength);
					break;
				}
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
				case "propSliced":
					this.say({ x: e.point.x, y: e.point.y + 1, z: e.point.z }, ["SLICE!", "SHINNG!"], "#e8e2d0", 1);
					this.kick(0.35);
					break;
			}
		}
	}

	/** A comic word out of a big moment (not too many at once: they'd bury the fight). */
	private say(at: Vec3, words: readonly string[], fill: string, weight: number): void {
		if (this.wordWait > 0) return;
		this.wordWait = 0.32;
		this.numbers.word(words[Math.floor(Math.random() * words.length)] as string, at, fill, weight);
	}

	/** An impact frame: speed lines bursting from the blow (drawn over the game by whoever listens). */
	private impact(at: Vec3, strength: number): void {
		this.onImpact?.(at, strength);
	}

	private kick(amount: number): void {
		this.shake = Math.min(0.7, Math.max(this.shake, amount));
	}

	private spawn(at: Vec3, style: BurstStyle, scale: number): void {
		const b = this.spareBursts.get(style)?.pop() ?? this.buildBurst(style);
		b.root.position.set(at.x, at.y, at.z);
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

	/** A ring racing out across the ground to the shockwave's reach. */
	private wave(at: Vec3, radius: number, life: number): void {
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

	/** Animate bursts toward the camera and shake it. Call after the camera has been placed. */
	update(dt: number, camera: THREE.PerspectiveCamera): void {
		this.wordWait -= dt;
		this.updateMarks(dt);
		this.numbers.update(dt);
		for (const b of this.bursts) {
			b.age += dt;
			const t = Math.min(1, b.age / b.life);
			const grow = b.size * (0.55 + 0.9 * (1 - (1 - t) * (1 - t)));
			b.root.scale.setScalar(grow);
			b.root.quaternion.copy(camera.quaternion);
			for (const m of b.materials) m.opacity = 1 - t * t;
		}
		for (const b of this.bursts) if (b.age >= b.life) this.retire(b);
		this.bursts = this.bursts.filter((b) => b.age < b.life);

		if (this.shake > 0.001 && dt > 0) {
			const s = this.shake;
			camera.position.x += (Math.random() - 0.5) * s;
			camera.position.y += (Math.random() - 0.5) * s;
			camera.position.z += (Math.random() - 0.5) * s * 0.5;
			this.shake *= Math.exp(-14 * dt);
		}
	}

	/**
	 * Build a few of everything ahead of the fight (and get their shaders
	 * compiled), so nothing has to be made in the middle of it.
	 */
	warmUp(at: Vec3): void {
		for (const style of Object.values(STYLES)) for (let i = 0; i < 3; i++) this.spawn(at, style, 1);
		for (let i = 0; i < 2; i++) this.wave(at, 1, 0.1);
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
		this.shake = 0;
	}
}
