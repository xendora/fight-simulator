import * as THREE from "three/webgpu";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import type { Vec3 } from "../sim/vec";

interface Burst {
	root: THREE.Group;
	age: number;
	life: number;
	size: number;
	materials: THREE.MeshBasicMaterial[];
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

/** Comic-style impact bursts and camera shake, driven by simulation events. */
export class Effects {
	readonly group = new THREE.Group();
	private bursts: Burst[] = [];
	private shake = 0;
	private readonly rayGeo = new THREE.PlaneGeometry(0.06, 1);
	private readonly coreGeo = new THREE.CircleGeometry(0.5, 20);
	private readonly ringGeo = new THREE.RingGeometry(0.42, 0.5, 32);

	constructor() {
		this.group.name = "effects";
	}

	handle(events: readonly SimEvent[], sim: Sim): void {
		for (const e of events) {
			switch (e.type) {
				case "hit":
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
				case "knockdown": {
					const f = sim.fighters[e.who];
					this.spawn({ x: f.pos.x, y: f.pos.y + 0.15, z: f.pos.z }, STYLES.dust, 1);
					this.kick(0.12);
					break;
				}
			}
		}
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

	/** Animate bursts toward the camera and shake it. Call after the camera has been placed. */
	update(dt: number, camera: THREE.PerspectiveCamera): void {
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
	}

	clear(): void {
		for (const b of this.bursts) this.group.remove(b.root);
		this.bursts = [];
		this.shake = 0;
	}
}
