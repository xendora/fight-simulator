import * as THREE from "three/webgpu";
import { solveTwoBone, type V } from "../anim/ik";
import type { P3, Pose } from "../anim/pose";
import type { Emblem, HeroLook } from "../content/fighters";

/** Body measurements for the standard 1.8 m figure (the rig is scaled for each hero). */
const BODY = {
	chest: 0.28,
	shoulderUp: 0.14,
	shoulderOut: 0.19,
	neck: 0.2,
	head: 0.36,
	headRadius: 0.12,
	hipOut: 0.1,
	hipDown: 0.06,
	upperArm: 0.29,
	forearm: 0.29,
	thigh: 0.42,
	shin: 0.41,
};

/** Three-step toon shading ramp, generated rather than loaded. */
function toonRamp(): THREE.DataTexture {
	const data = new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]);
	const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
	tex.minFilter = THREE.NearestFilter;
	tex.magFilter = THREE.NearestFilter;
	tex.generateMipmaps = false;
	tex.needsUpdate = true;
	return tex;
}

/** The chest emblem, drawn with canvas paths. */
function emblemTexture(shape: Emblem, color: number, edge: number): THREE.CanvasTexture {
	const size = 128;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
	g.beginPath();
	if (shape === "chevron") {
		g.moveTo(14, 30);
		g.lineTo(64, 66);
		g.lineTo(114, 30);
		g.lineTo(114, 64);
		g.lineTo(64, 104);
		g.lineTo(14, 64);
	} else {
		g.moveTo(64, 10);
		g.lineTo(112, 64);
		g.lineTo(64, 118);
		g.lineTo(16, 64);
	}
	g.closePath();
	g.fillStyle = hex(color);
	g.fill();
	g.lineWidth = 8;
	g.strokeStyle = hex(edge);
	g.stroke();
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * An "action figure" body made of simple shapes. Each frame, apply() places
 * the parts from a pose: torso by angles, arms and legs by two-bone IK.
 */
export class HeroRig {
	readonly root = new THREE.Group();
	readonly materials: THREE.MeshToonMaterial[] = [];
	private readonly parts: Record<string, THREE.Mesh> = {};
	private readonly bulk: number;

	// Scratch objects so apply() allocates nothing.
	private readonly qBody = new THREE.Quaternion();
	private readonly qPelvis = new THREE.Quaternion();
	private readonly qSpine = new THREE.Quaternion();
	private readonly qChest = new THREE.Quaternion();
	private readonly qHead = new THREE.Quaternion();
	private readonly qWorld = new THREE.Quaternion();
	private readonly q = new THREE.Quaternion();
	private readonly e = new THREE.Euler();
	private readonly pivot = new THREE.Vector3();
	private readonly pelvis = new THREE.Vector3();
	private readonly chest = new THREE.Vector3();
	private readonly v = new THREE.Vector3();
	private readonly w = new THREE.Vector3();
	private readonly mid: V = { x: 0, y: 0, z: 0 };
	private readonly end: V = { x: 0, y: 0, z: 0 };

	constructor(look: HeroLook) {
		this.bulk = look.bulk;
		const ramp = toonRamp();
		const mat = (color: number) => {
			const m = new THREE.MeshToonMaterial({ color, gradientMap: ramp });
			this.materials.push(m);
			return m;
		};
		const primary = mat(look.primary);
		const secondary = mat(look.secondary);
		const accent = mat(look.accent);
		const skin = mat(look.skin);
		const b = look.bulk;

		const capsule = (name: string, radius: number, length: number, m: THREE.Material) =>
			this.add(name, new THREE.CapsuleGeometry(radius, length, 4, 12), m);
		const sphere = (name: string, radius: number, m: THREE.Material) =>
			this.add(name, new THREE.SphereGeometry(radius, 16, 12), m);

		// Torso: tapered and flattened front to back.
		const chestGeo = new THREE.CylinderGeometry(0.2 * b, 0.15 * b, 0.36, 16);
		chestGeo.scale(1, 1, 0.68);
		this.add("chest", chestGeo, primary);
		const absGeo = new THREE.CylinderGeometry(0.15 * b, 0.15 * b, 0.2, 14);
		absGeo.scale(1, 1, 0.7);
		this.add("abs", absGeo, primary);
		const pelvisGeo = new THREE.SphereGeometry(0.17 * b, 16, 10);
		pelvisGeo.scale(1, 0.62, 0.72);
		this.add("pelvis", pelvisGeo, secondary);
		const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * b, 0.16 * b, 0.05, 16), accent);
		belt.scale.z = 0.72;
		belt.position.y = 0.06;
		this.parts.pelvis?.add(belt);

		const emblem = new THREE.Mesh(
			new THREE.PlaneGeometry(0.16 * b, 0.16 * b),
			new THREE.MeshBasicMaterial({
				map: emblemTexture(look.emblem, look.accent, look.secondary),
				transparent: true,
			}),
		);
		emblem.position.set(0, 0.04, 0.2 * b * 0.68 * 0.93 + 0.004);
		this.parts.chest?.add(emblem);

		capsule("neck", 0.05 * b, 0.08, skin);
		sphere("head", BODY.headRadius, skin);
		// Mask over the top of the head, with eye slits.
		const mask = new THREE.Mesh(
			new THREE.SphereGeometry(BODY.headRadius * 1.04, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
			secondary,
		);
		this.parts.head?.add(mask);
		const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
		for (const side of [-1, 1]) {
			const eye = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.018, 0.02), eyeMat);
			eye.position.set(side * 0.042, 0.015, BODY.headRadius * 0.98);
			eye.rotation.z = side * -0.25;
			this.parts.head?.add(eye);
		}

		for (const s of ["L", "R"]) {
			sphere(`shoulder${s}`, 0.075 * b, primary);
			capsule(`upperArm${s}`, 0.058 * b, BODY.upperArm - 0.08, primary);
			capsule(`forearm${s}`, 0.052 * b, BODY.forearm - 0.12, secondary);
			sphere(`fist${s}`, 0.062 * b, secondary);
			capsule(`thigh${s}`, 0.08 * b, BODY.thigh - 0.1, primary);
			capsule(`shin${s}`, 0.065 * b, BODY.shin - 0.1, secondary);
			const footGeo = new THREE.BoxGeometry(0.1 * b, 0.07, 0.22);
			footGeo.translate(0, -0.045, 0.05);
			this.add(`foot${s}`, footGeo, secondary);
		}
		this.root.name = "hero";
	}

	private add(name: string, geo: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh {
		const mesh = new THREE.Mesh(geo, m);
		mesh.castShadow = true;
		mesh.name = name;
		this.parts[name] = mesh;
		this.root.add(mesh);
		return mesh;
	}

	private part(name: string): THREE.Mesh {
		return this.parts[name] as THREE.Mesh;
	}

	/** Where a body part is in the world (call after apply() and a matrix update). */
	worldPosition(name: "fistL" | "fistR" | "shoulderL" | "shoulderR" | "chest", out: THREE.Vector3): THREE.Vector3 {
		return this.part(name).getWorldPosition(out);
	}

	/** The way the chest faces, in the world. */
	chestForward(out: THREE.Vector3): THREE.Vector3 {
		return out.set(0, 0, 1).applyQuaternion(this.part("chest").getWorldQuaternion(this.qWorld));
	}

	/** Body-frame point from the pose → rig space (after whole-body pitch, spin and lift). */
	private place(p: Readonly<P3>, lift: number, out: THREE.Vector3): THREE.Vector3 {
		out.set(p[0], p[1], p[2]).sub(this.pivot).applyQuaternion(this.qBody).add(this.pivot);
		out.y += lift;
		return out;
	}

	apply(p: Readonly<Pose>): void {
		const d = Math.PI / 180;
		this.pivot.set(0, p.hip[1], p.hip[2]);
		this.qBody.setFromEuler(this.e.set(p.bodyPitch * d, p.spin * d, 0, "YXZ"));
		this.qPelvis.copy(this.qBody).multiply(this.q.setFromAxisAngle(UP, p.pelvisYaw * d));
		this.qSpine.copy(this.qPelvis).multiply(this.q.setFromEuler(this.e.set(p.lean * d, 0, -p.side * d, "XYZ")));
		this.qChest.copy(this.qSpine).multiply(this.q.setFromAxisAngle(UP, p.twist * d));
		this.qHead.copy(this.qChest).multiply(this.q.setFromEuler(this.e.set(p.headPitch * d, p.headYaw * d, 0, "YXZ")));

		const pelvis = this.place(p.hip, p.lift, this.pelvis);
		this.set("pelvis", pelvis, this.qPelvis);
		this.set("abs", this.v.set(0, 0.12, 0).applyQuaternion(this.qSpine).add(pelvis), this.qSpine);
		const chest = this.chest.set(0, BODY.chest, 0).applyQuaternion(this.qSpine).add(pelvis);
		this.set("chest", this.v.set(0, 0.04, 0).applyQuaternion(this.qChest).add(chest), this.qChest);
		this.set(
			"neck",
			this.v
				.set(0, BODY.neck + 0.03, 0)
				.applyQuaternion(this.qChest)
				.add(chest),
			this.qChest,
		);
		this.set("head", this.v.set(0, BODY.head, 0).applyQuaternion(this.qChest).add(chest), this.qHead);

		const b = this.bulk;
		for (const [s, side] of [
			["L", 1],
			["R", -1],
		] as const) {
			// Arm.
			const shoulder = this.v
				.set(side * BODY.shoulderOut * b, BODY.shoulderUp, 0)
				.applyQuaternion(this.qChest)
				.add(chest);
			this.set(`shoulder${s}`, shoulder, this.qChest);
			const hand = this.place(s === "L" ? p.handL : p.handR, p.lift, this.w);
			const elbowPole = s === "L" ? p.elbowL : p.elbowR;
			const pole = this.dir(elbowPole);
			solveTwoBone(shoulder, hand, BODY.upperArm, BODY.forearm, pole, this.mid, this.end);
			this.bone(`upperArm${s}`, shoulder, this.mid);
			this.bone(`forearm${s}`, this.mid, this.end, 0.05);
			this.part(`fist${s}`).position.set(this.end.x, this.end.y, this.end.z);

			// Leg.
			const hipJoint = this.v
				.set(side * BODY.hipOut * b, -BODY.hipDown, 0)
				.applyQuaternion(this.qPelvis)
				.add(pelvis);
			const ankle = this.place(s === "L" ? p.footL : p.footR, p.lift, this.w);
			const knee = this.dir(s === "L" ? p.kneeL : p.kneeR);
			solveTwoBone(hipJoint, ankle, BODY.thigh, BODY.shin, knee, this.mid, this.end);
			this.bone(`thigh${s}`, hipJoint, this.mid);
			this.bone(`shin${s}`, this.mid, this.end);
			const foot = this.part(`foot${s}`);
			foot.position.set(this.end.x, this.end.y, this.end.z);
			foot.quaternion.copy(this.qBody);
		}
	}

	/** A pose direction turned with the whole body. */
	private dir(v: Readonly<P3>): V {
		const t = new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(this.qBody);
		return { x: t.x, y: t.y, z: t.z };
	}

	private set(name: string, pos: THREE.Vector3, q: THREE.Quaternion): void {
		const m = this.part(name);
		m.position.copy(pos);
		m.quaternion.copy(q);
	}

	/** Stretch a limb part between two joints, trimmed at the far end by `trim`. */
	private bone(name: string, a: V, b: V, trim = 0): void {
		const m = this.part(name);
		const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
		const len = dir.length();
		dir.divideScalar(len || 1);
		const reach = Math.max(0, len - trim);
		m.position.set(a.x + dir.x * reach * 0.5, a.y + dir.y * reach * 0.5, a.z + dir.z * reach * 0.5);
		m.quaternion.setFromUnitVectors(UP, dir);
	}

	/** Flash the whole body (hits) or tint it (parries); 0 turns it off. */
	flash(amount: number, color = 0xffffff): void {
		for (const m of this.materials) {
			m.emissive.setHex(color);
			m.emissiveIntensity = amount;
		}
	}
}
