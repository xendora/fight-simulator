import * as THREE from "three/webgpu";
import { PROP_SPECS, type PropKind } from "../content/props";
import type { Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";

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
	/** Car only: the panels that dent, their resting shapes, and the paint. */
	dentable: THREE.Mesh[];
	paint?: THREE.MeshStandardMaterial;
	cabin?: THREE.Mesh;
	wrecked: boolean;
}

/**
 * Street props, built from simple shapes and following the simulation.
 * Cars dent where they're hit and blacken when wrecked; smashed barriers
 * and crates disappear (with a burst from the effects).
 */
export class PropView {
	readonly group = new THREE.Group();
	private readonly meshes: PropMesh[] = [];
	private readonly p = new THREE.Vector3();
	private readonly q = new THREE.Quaternion();
	private readonly qb = new THREE.Quaternion();
	private readonly local = new THREE.Vector3();

	constructor(private readonly props: Props) {
		this.group.name = "props";
		const crate = new THREE.MeshStandardMaterial({ map: crateTexture(), roughness: 0.85 });
		const concrete = new THREE.MeshStandardMaterial({ color: 0xb9b5ac, roughness: 0.95 });
		const metal = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.5, metalness: 0.6 });
		const glass = new THREE.MeshStandardMaterial({ color: 0x24303c, roughness: 0.15, metalness: 0.3 });
		const tyre = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.9 });
		const light = new THREE.MeshStandardMaterial({ color: 0xfff4c2, emissive: 0xffe9a0, emissiveIntensity: 1.2 });
		for (let i = 0; i < props.count; i++) {
			const def = props.def(i);
			const spec = PROP_SPECS[def.kind];
			const root = new THREE.Group();
			const mesh: PropMesh = { kind: def.kind, root, dentable: [], wrecked: false };
			const h = spec.half;
			const add = (m: THREE.Mesh) => {
				m.castShadow = true;
				m.receiveShadow = true;
				root.add(m);
				return m;
			};
			if (def.kind === "car") {
				const paint = new THREE.MeshStandardMaterial({ color: def.color ?? 0x999999, roughness: 0.35, metalness: 0.4 });
				mesh.paint = paint;
				// Body and cabin finely divided so they can dent.
				const body = add(new THREE.Mesh(new THREE.BoxGeometry(h.x * 2, h.y * 1.05, h.z * 2, 8, 4, 16), paint));
				body.position.y = -h.y * 0.25;
				const cabin = add(new THREE.Mesh(new THREE.BoxGeometry(h.x * 1.78, h.y * 0.8, h.z * 1.05, 8, 4, 10), glass));
				cabin.position.set(0, h.y * 0.62, -h.z * 0.08);
				const roof = add(new THREE.Mesh(new THREE.BoxGeometry(h.x * 1.8, 0.06, h.z * 1.0, 8, 1, 10), paint));
				roof.position.set(0, h.y * 1.02, -h.z * 0.08);
				mesh.dentable.push(body, cabin, roof);
				mesh.cabin = cabin;
				for (const [sx, sz] of [
					[1, 1],
					[-1, 1],
					[1, -1],
					[-1, -1],
				] as const) {
					const wheel = add(new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 14), tyre));
					wheel.rotation.z = Math.PI / 2;
					wheel.position.set(sx * (h.x - 0.08), -h.y + 0.36, sz * h.z * 0.62);
				}
				for (const sx of [1, -1]) {
					const lamp = add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.05), light));
					lamp.position.set(sx * h.x * 0.6, -h.y * 0.05, h.z + 0.01);
				}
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

	/** Follow the simulation (between its last two ticks). */
	update(alpha: number): void {
		const s = this.props;
		for (const [i, m] of this.meshes.entries()) {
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
			if (m.kind === "car" && s.broken(i) && !m.wrecked) this.wreck(m);
		}
	}

	/**
	 * Dent a car's panels round where it was hit: vertices near the point
	 * are pushed in toward the middle, more the harder the hit.
	 */
	dent(i: number, at: Vec3, strength: number): void {
		const m = this.meshes[i];
		if (m?.kind !== "car") return;
		m.root.updateMatrixWorld(true);
		for (const panel of m.dentable) {
			this.local.set(at.x, at.y, at.z);
			panel.worldToLocal(this.local);
			const pos = panel.geometry.getAttribute("position") as THREE.BufferAttribute;
			const reach = 0.7;
			const depth = 0.08 + 0.18 * strength;
			for (let v = 0; v < pos.count; v++) {
				this.p.fromBufferAttribute(pos, v);
				const d = this.p.distanceTo(this.local);
				if (d > reach) continue;
				const k = (1 - d / reach) ** 2 * depth;
				// In toward the panel's middle line.
				const len = Math.hypot(this.p.x, this.p.z) || 1;
				pos.setXYZ(v, this.p.x - (this.p.x / len) * k, this.p.y - k * 0.4, this.p.z - (this.p.z / len) * k);
			}
			pos.needsUpdate = true;
			panel.geometry.computeVertexNormals();
		}
	}

	/** A wrecked car: scorched paint and a crushed cabin. */
	private wreck(m: PropMesh): void {
		m.wrecked = true;
		m.paint?.color.multiplyScalar(0.35);
		if (m.cabin) {
			m.cabin.scale.y = 0.55;
			m.cabin.position.y -= 0.12;
		}
	}
}
