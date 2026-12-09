import * as THREE from "three/webgpu";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import type { Vec3 } from "../sim/vec";
import { DamageNumbers } from "./damageNumbers";

interface Burst {
	root: THREE.Group;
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
function craterTexture(): THREE.CanvasTexture {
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
} satisfies Record<string, BurstStyle>;

const PUNCHES = ["POW!", "WHAM!", "BAM!", "THWACK!"];
const KICKS = ["KRAK!", "WHAK!", "KA-THUD!", "BOOT!"];

/** Comic-style impact bursts and camera shake, driven by simulation events. */
export class Effects {
	readonly group = new THREE.Group();
	private bursts: Burst[] = [];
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
				case "propHit": {
					const kind = sim.props?.kind(e.prop);
					// Sparks off a car or lamp post; dust and splinters off concrete and wood.
					const style = kind === "car" || kind === "lamp" ? STYLES.hit : STYLES.dust;
					this.spawn(e.point, style, 0.5 + e.strength * (e.broke ? 1.6 : 0.9));
					if (kind === "car" && e.strength >= 0.6)
						this.say(e.point, e.broke ? ["KRUNCH!"] : ["CLANG!", "KLONK!"], "#3f6fb5", e.strength);
					else if (e.broke && kind === "crate") this.say(e.point, ["CRACK!", "SPLINTER!"], "#8a5a2b", 0.7);
					this.kick(0.04 + 0.12 * e.strength + (e.broke ? 0.1 : 0));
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
		const root = new THREE.Group();
		root.position.set(at.x, at.y, at.z);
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
		const face = new THREE.Group();
		root.add(face);
		if (style.rays > 0) {
			const core = new THREE.Mesh(this.coreGeo, mat(style.core));
			core.scale.setScalar(0.5);
			face.add(core);
		}
		const rayMat = mat(style.color);
		for (let i = 0; i < style.rays; i++) {
			const ray = new THREE.Mesh(this.rayGeo, rayMat);
			const angle = (i / style.rays) * Math.PI * 2 + Math.random() * 0.4;
			const len = 0.6 + Math.random() * 0.6;
			ray.scale.set(1, len, 1);
			ray.position.set(Math.cos(angle) * (0.35 + len / 2), Math.sin(angle) * (0.35 + len / 2), 0);
			ray.rotation.z = angle - Math.PI / 2;
			face.add(ray);
		}
		if (style.ring) {
			const ring = new THREE.Mesh(this.ringGeo, mat(style.color));
			face.add(ring);
		}
		root.renderOrder = 20;
		root.traverse((o) => {
			o.renderOrder = 20;
		});
		this.group.add(root);
		this.bursts.push({ root, age: 0, life: style.life, size: style.size * scale, materials });
	}

	/** A ring racing out across the ground to the shockwave's reach. */
	private wave(at: Vec3, radius: number, life: number): void {
		const material = new THREE.MeshBasicMaterial({
			color: 0xf1e6d2,
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
		});
		const mesh = new THREE.Mesh(this.waveGeo, material);
		mesh.position.set(at.x, at.y + 0.04, at.z);
		mesh.renderOrder = 5;
		this.group.add(mesh);
		this.marks.push({ mesh, material, age: 0, life, radius, kind: "wave" });
	}

	/** A cracked crater that stays a while, then fades. */
	private craterAt(at: Vec3, size: number): void {
		this.crater ??= craterTexture();
		const material = new THREE.MeshBasicMaterial({
			map: this.crater,
			transparent: true,
			depthWrite: false,
			polygonOffset: true,
			polygonOffsetFactor: -2,
		});
		const mesh = new THREE.Mesh(this.craterGeo, material);
		mesh.position.set(at.x, at.y + 0.012, at.z);
		mesh.rotation.y = Math.random() * Math.PI * 2;
		mesh.scale.setScalar(size);
		mesh.renderOrder = 1;
		this.group.add(mesh);
		this.marks.push({ mesh, material, age: 0, life: 9, radius: size, kind: "crater" });
		const craters = this.marks.filter((m) => m.kind === "crater");
		if (craters.length > MAX_CRATERS) {
			const oldest = craters[0] as GroundMark;
			oldest.age = Math.max(oldest.age, oldest.life - 0.5);
		}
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
		for (const m of this.marks.filter((m) => m.age >= m.life)) {
			this.group.remove(m.mesh);
			m.material.dispose();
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
		const done = this.bursts.filter((b) => b.age >= b.life);
		for (const b of done) {
			this.group.remove(b.root);
			for (const m of b.materials) m.dispose();
		}
		this.bursts = this.bursts.filter((b) => b.age < b.life);

		if (this.shake > 0.001 && dt > 0) {
			const s = this.shake;
			camera.position.x += (Math.random() - 0.5) * s;
			camera.position.y += (Math.random() - 0.5) * s;
			camera.position.z += (Math.random() - 0.5) * s * 0.5;
			this.shake *= Math.exp(-14 * dt);
		}
	}

	/** One burst of every style, so their shaders get compiled before the fight. */
	warmUp(at: Vec3): void {
		for (const style of Object.values(STYLES)) this.spawn(at, style, 1);
		this.wave(at, 1, 0.1);
		this.craterAt(at, 0.01);
	}

	clear(): void {
		for (const b of this.bursts) this.group.remove(b.root);
		this.bursts = [];
		for (const m of this.marks) {
			this.group.remove(m.mesh);
			m.material.dispose();
		}
		this.marks = [];
		this.numbers.clear();
		this.shake = 0;
	}
}
