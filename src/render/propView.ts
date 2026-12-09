import * as THREE from "three/webgpu";
import { PROP_SPECS, type PropKind } from "../content/props";
import type { Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";
import { CarModel } from "./carModel";
import { outline } from "./outline";

/** Planks for crates, drawn once. */
function crateTexture(): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = 128;
	canvas.height = 128;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	g.fillStyle = "#b5874f";
	g.fillRect(0, 0, 128, 128);
	g.strokeStyle = "#7a5530";
	g.lineWidth = 3;
	for (let y = 0; y <= 128; y += 32) {
		g.beginPath();
		g.moveTo(0, y);
		g.lineTo(128, y);
		g.stroke();
	}
	g.lineWidth = 10;
	g.strokeRect(5, 5, 118, 118);
	g.beginPath();
	g.moveTo(10, 10);
	g.lineTo(118, 118);
	g.stroke();
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

interface PropMesh {
	kind: PropKind;
	root: THREE.Group;
	/** Cars only: the model that shows the damage. */
	car?: CarModel;
	maxHealth: number;
}

/**
 * Street props, built from simple shapes and following the simulation.
 * Cars show their damage (see `CarModel`); smashed barriers and crates
 * disappear (with a burst from the effects).
 */
export class PropView {
	readonly group = new THREE.Group();
	private readonly meshes: PropMesh[] = [];
	private readonly q = new THREE.Quaternion();
	private readonly qb = new THREE.Quaternion();

	constructor(private readonly props: Props) {
		this.group.name = "props";
		const crate = new THREE.MeshStandardMaterial({ map: crateTexture(), roughness: 0.85 });
		const concrete = new THREE.MeshStandardMaterial({ color: 0xb9b5ac, roughness: 0.95 });
		const metal = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.5, metalness: 0.6 });
		const tyre = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.9 });
		const light = new THREE.MeshStandardMaterial({ color: 0xfff4c2, emissive: 0xffe9a0, emissiveIntensity: 1.2 });
		for (let i = 0; i < props.count; i++) {
			const def = props.def(i);
			const spec = PROP_SPECS[def.kind];
			let root = new THREE.Group();
			const mesh: PropMesh = { kind: def.kind, root, maxHealth: spec.health };
			const h = spec.half;
			const add = (m: THREE.Mesh) => {
				m.castShadow = true;
				m.receiveShadow = true;
				root.add(m);
				outline(m, 0.02);
				return m;
			};
			if (def.kind === "car") {
				const car = new CarModel(def.color ?? 0x999999, h, tyre);
				car.attachLoose(this.group);
				mesh.car = car;
				root = car.root;
				mesh.root = root;
			} else if (def.kind === "lamp") {
				const pole = add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, h.y * 2, 10), metal));
				pole.position.y = 0;
				const arm = add(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.9), metal));
				arm.position.set(0, h.y - 0.1, 0.42);
				const head = add(new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.4), light));
				head.position.set(0, h.y - 0.18, 0.82);
			} else if (def.kind === "barrier") {
				// The sloped profile of a concrete road barrier.
				const shape = new THREE.Shape();
				shape.moveTo(-h.z, -h.y);
				shape.lineTo(h.z, -h.y);
				shape.lineTo(h.z * 0.55, -h.y * 0.45);
				shape.lineTo(h.z * 0.32, h.y);
				shape.lineTo(-h.z * 0.32, h.y);
				shape.lineTo(-h.z * 0.55, -h.y * 0.45);
				shape.closePath();
				const geo = new THREE.ExtrudeGeometry(shape, { depth: h.x * 2, bevelEnabled: false });
				geo.translate(0, 0, -h.x);
				geo.rotateY(Math.PI / 2);
				add(new THREE.Mesh(geo, concrete));
			} else {
				add(new THREE.Mesh(new THREE.BoxGeometry(h.x * 2, h.y * 2, h.z * 2), crate));
			}
			this.group.add(root);
			this.meshes.push(mesh);
		}
	}

	/** Follow the simulation (between its last two ticks), and show each car's damage. */
	update(alpha: number, dt = 0): void {
		const s = this.props;
		for (const [i, m] of this.meshes.entries()) {
			m.car?.update(dt);
			m.root.visible = s.present(i);
			if (!m.root.visible) continue;
			const o = i * 7;
			const was = s.before;
			const now = s.now;
			const lerp = (k: number) => (was[o + k] as number) + ((now[o + k] as number) - (was[o + k] as number)) * alpha;
			m.root.position.set(lerp(0), lerp(1), lerp(2));
			this.q.set(was[o + 3] as number, was[o + 4] as number, was[o + 5] as number, was[o + 6] as number);
			this.qb.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
			m.root.quaternion.copy(this.q.slerp(this.qb, alpha));
			m.car?.setDamage(s.broken(i) ? 1 : 1 - s.health(i) / m.maxHealth);
		}
	}

	/** A hit on a car: a dent where it landed. */
	dent(i: number, at: Vec3, strength: number): void {
		this.meshes[i]?.car?.dent(at, strength);
	}

	/** How damaged a car looks, 0 to 1 (for tests and the dev tools). */
	damageOf(i: number): number {
		return this.meshes[i]?.car?.damage ?? 0;
	}
}
