import * as THREE from "three/webgpu";
import type { V } from "../anim/ik";
import type { Pose } from "../anim/pose";
import { BODY, type Joints, newJoints, type Q, solveSkeleton } from "../anim/skeleton";
import type { Emblem, HeroLook } from "../content/fighters";
import { outline } from "./outline";

/** Three-step toon shading ramp, generated rather than loaded. */
export function toonRamp(): THREE.DataTexture {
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
const OUT = new THREE.Vector3(0, 0, 1);

/** Wounds a body can show at once (after that, the ones it has get bigger). */
const MAX_WOUNDS = 16;
/**
 * Where a wound can sit: the body part, how far its surface is from its
 * middle (sideways and front to back, as shares of the build's bulk where
 * the part widens with it), and how far up or down it a wound can be.
 */
const WOUND_PARTS: Record<string, { rx: number; rz: number; span: number; bulk: boolean }> = {
	head: { rx: BODY.headRadius, rz: BODY.headRadius, span: 0.07, bulk: false },
	chest: { rx: 0.18, rz: 0.125, span: 0.13, bulk: true },
	abs: { rx: 0.15, rz: 0.105, span: 0.07, bulk: true },
	upperArmL: { rx: 0.058, rz: 0.058, span: 0.09, bulk: true },
	upperArmR: { rx: 0.058, rz: 0.058, span: 0.09, bulk: true },
	thighL: { rx: 0.08, rz: 0.08, span: 0.13, bulk: true },
	thighR: { rx: 0.08, rz: 0.08, span: 0.13, bulk: true },
	shinL: { rx: 0.065, rz: 0.065, span: 0.11, bulk: true },
	shinR: { rx: 0.065, rz: 0.065, span: 0.11, bulk: true },
};

/**
 * An "action figure" body made of simple shapes. Each frame, apply() places
 * the parts from a pose: torso by angles, arms and legs by two-bone IK.
 */
export class HeroRig {
	readonly root = new THREE.Group();
	readonly materials: THREE.MeshToonMaterial[] = [];
	private readonly parts: Record<string, THREE.Mesh> = {};
	private readonly wounds: THREE.Mesh[] = [];
	private woundsShown = 0;
	private readonly bulk: number;

	// Scratch objects so apply() allocates nothing.
	private readonly qBody = new THREE.Quaternion();
	private readonly qPelvis = new THREE.Quaternion();
	private readonly qSpine = new THREE.Quaternion();
	private readonly qChest = new THREE.Quaternion();
	private readonly qHead = new THREE.Quaternion();
	private readonly qWorld = new THREE.Quaternion();
	private readonly joints: Joints = newJoints();
	private readonly v = new THREE.Vector3();
	private readonly w = new THREE.Vector3();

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
		outline(belt);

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
		outline(mask, 0.006);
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

		// Wounds: made now and kept out of sight, so showing one costs nothing.
		const blood = new THREE.MeshBasicMaterial({ color: 0x7c0d11 });
		const blot = new THREE.SphereGeometry(1, 8, 6);
		for (let i = 0; i < MAX_WOUNDS; i++) {
			const wound = new THREE.Mesh(blot, blood);
			wound.name = "wound";
			wound.visible = false;
			this.root.add(wound);
			this.wounds.push(wound);
		}
	}

	/** How many wounds are showing. */
	get woundCount(): number {
		return this.woundsShown;
	}

	/**
	 * Show an injury where a blow landed: a patch of blood on the part of the
	 * body at that height, on the side the blow came from, bigger for a harder
	 * one. Once the body has all the wounds it can show, the old ones spread.
	 * @param height how high up the body the blow landed (metres above the feet, standard size)
	 * @param fromX,fromZ the way to whoever struck, in the body's own frame (x left, z forward)
	 * @param damage health points lost
	 */
	wound(height: number, fromX: number, fromZ: number, damage: number, random: () => number = Math.random): void {
		const side = fromX >= 0 ? "L" : "R";
		const name =
			height > 1.45
				? "head"
				: height > 1.12
					? random() < 0.25
						? `upperArm${side}`
						: "chest"
					: height > 0.9
						? "abs"
						: height > 0.48
							? `thigh${side}`
							: `shin${side}`;
		const size = 0.022 + Math.min(0.07, damage / 2200);
		if (this.woundsShown >= MAX_WOUNDS) {
			const old = this.wounds[Math.floor(random() * MAX_WOUNDS)] as THREE.Mesh;
			old.scale.multiplyScalar(1.12);
			return;
		}
		const spot = WOUND_PARTS[name] as (typeof WOUND_PARTS)[string];
		const mesh = this.wounds[this.woundsShown++] as THREE.Mesh;
		const wide = spot.bulk ? this.bulk : 1;
		// On the part's surface, toward whoever struck (give or take), somewhere along its length.
		const angle = Math.atan2(fromX, fromZ) + (random() - 0.5) * 1.2;
		const nx = Math.sin(angle);
		const nz = Math.cos(angle);
		mesh.position.set(nx * spot.rx * wide, (random() - 0.5) * 2 * spot.span, nz * spot.rz * wide);
		// Flat against the body: thin along the way it faces out.
		mesh.quaternion.setFromUnitVectors(OUT, this.v.set(nx, 0, nz));
		mesh.scale.set(size * (0.8 + random() * 0.6), size * (0.8 + random() * 0.6), size * 0.3);
		this.part(name).add(mesh);
		mesh.visible = true;
	}

	/** Whole again (a new fight). */
	clearWounds(): void {
		for (const w of this.wounds) {
			w.visible = false;
			this.root.add(w);
		}
		this.woundsShown = 0;
	}

	private add(name: string, geo: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh {
		const mesh = new THREE.Mesh(geo, m);
		mesh.castShadow = true;
		mesh.name = name;
		this.parts[name] = mesh;
		this.root.add(mesh);
		// Inked round the edges, comic-book style.
		outline(mesh);
		return mesh;
	}

	private part(name: string): THREE.Mesh {
		return this.parts[name] as THREE.Mesh;
	}

	/** Where a body part is, in the rig's own space (as apply() last placed it). */
	localPosition(name: "fistL" | "fistR" | "footL" | "footR" | "chest", out: THREE.Vector3): THREE.Vector3 {
		return out.copy(this.part(name).position);
	}

	/** Where a body part is in the world (call after apply() and a matrix update). */
	worldPosition(
		name: "fistL" | "fistR" | "shoulderL" | "shoulderR" | "chest" | "footL" | "footR",
		out: THREE.Vector3,
	): THREE.Vector3 {
		return this.part(name).getWorldPosition(out);
	}

	/** The way the chest faces, in the world. */
	chestForward(out: THREE.Vector3): THREE.Vector3 {
		return out.set(0, 0, 1).applyQuaternion(this.part("chest").getWorldQuaternion(this.qWorld));
	}

	/** Pose the rig. (Joints come from the shared skeleton, so they match what clearance checks.) */
	apply(p: Readonly<Pose>): void {
		this.applyJoints(solveSkeleton(p, this.bulk, this.joints));
	}

	/** Place every part from already-solved joints. */
	applyJoints(j: Readonly<Joints>): void {
		const q = (r: Readonly<Q>, out: THREE.Quaternion) => out.set(r[0], r[1], r[2], r[3]);
		const qPelvis = q(j.qPelvis, this.qPelvis);
		const qSpine = q(j.qSpine, this.qSpine);
		const qChest = q(j.qChest, this.qChest);
		const qHead = q(j.qHead, this.qHead);
		const qBody = q(j.qBody, this.qBody);
		const at = (p: V) => this.v.set(p.x, p.y, p.z);
		this.set("pelvis", at(j.pelvis), qPelvis);
		this.set("abs", at(j.abs), qSpine);
		this.set(
			"chest",
			this.v
				.set(0, 0.04, 0)
				.applyQuaternion(qChest)
				.add(this.w.set(j.chest.x, j.chest.y, j.chest.z)),
			qChest,
		);
		this.set("neck", at(j.neck), qChest);
		this.set("head", at(j.head), qHead);
		for (const s of ["L", "R"] as const) {
			const shoulder = s === "L" ? j.shoulderL : j.shoulderR;
			const elbow = s === "L" ? j.elbowL : j.elbowR;
			const fist = s === "L" ? j.fistL : j.fistR;
			this.set(`shoulder${s}`, at(shoulder), qChest);
			this.bone(`upperArm${s}`, shoulder, elbow);
			this.bone(`forearm${s}`, elbow, fist, 0.05);
			this.part(`fist${s}`).position.set(fist.x, fist.y, fist.z);
			const hip = s === "L" ? j.hipL : j.hipR;
			const knee = s === "L" ? j.kneeL : j.kneeR;
			const ankle = s === "L" ? j.ankleL : j.ankleR;
			this.bone(`thigh${s}`, hip, knee);
			this.bone(`shin${s}`, knee, ankle);
			const foot = this.part(`foot${s}`);
			foot.position.set(ankle.x, ankle.y, ankle.z);
			foot.quaternion.copy(qBody);
		}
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
