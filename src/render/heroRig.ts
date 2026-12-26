import { output, uniform, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import type { CapePlace } from "../anim/cape";
import type { Clearance } from "../anim/clearance";
import type { Expression } from "../anim/face";
import { FIST } from "../anim/hands";
import type { V } from "../anim/ik";
import type { Limb } from "../anim/moveAnims";
import type { Pose } from "../anim/pose";
import { type Joints, newJoints, type Q, solveSkeleton } from "../anim/skeleton";
import { markOf } from "../anim/wounds";
import type { HeroLook } from "../content/fighters";
import type { Stuff } from "../paint/body/pack";
import { FIGHTER } from "./fighterLight";
import { bodyOf, HeroBody, type Spot, stuffsOf } from "./heroBody";
import { HeroFace } from "./heroFace";
import { shade, suitMaterial, type Wearer, wearer } from "./heroSuit";

/** What's only theirs (blood in the air, a movie's blades) writes this much of it: one of them, but with no outline round it. */
const THEIRS = 0.85;

/**
 * Marks a material as a fighter's, for the grade to tell the two of them from the street: in its alpha, so
 * it's never seen. `side` is whose it is (`HeroRig.side`); without it, it's only something of theirs.
 */
export function asFighter<M extends THREE.Material>(m: M, side?: THREE.Node<"float">): M {
	if (m instanceof THREE.MeshStandardNodeMaterial) m.outputNode = vec4(output.rgb, side ?? FIGHTER * THEIRS);
	return m;
}

/**
 * For anything see-through that can come between them and the camera (dust, smoke): it's laid over them as it
 * ordinarily would be, but leaves their alpha as good as it is: they're still there behind it. (How much of the place
 * it covers is added to it, 1 at the most, against their hundred. So over 1, which is what everything else has, it's how
 * much stands in front: no dark of a corner is laid on that, see `CONTACT`. And under 1 it's a wet street, which gives
 * back so much the less through smoke: see `MIRROR`.)
 */
export const OVER_FIGHTERS = {
	blending: THREE.CustomBlending,
	blendSrc: THREE.SrcAlphaFactor,
	blendDst: THREE.OneMinusSrcAlphaFactor,
	blendSrcAlpha: THREE.OneFactor,
	blendDstAlpha: THREE.OneFactor,
} as const;

/**
 * And for what's only light (the glow on a fist, a clap's wave): it's added to whatever's behind it and covers none of
 * it, so it leaves its alpha alone. (Added as three.js would, its whole card counted as something in front, and in a
 * puddle there was a dark square round every glowing fist, with nothing given back in it.)
 */
export const ONLY_LIGHT = {
	blending: THREE.CustomBlending,
	blendSrc: THREE.SrcAlphaFactor,
	blendDst: THREE.OneFactor,
	blendSrcAlpha: THREE.ZeroFactor,
	blendDstAlpha: THREE.OneFactor,
} as const;

/**
 * A hero's body. Each frame, apply() places the parts from a pose: torso by
 * angles, arms and legs by two-bone IK. It's one shaped skin over all of
 * them (`HeroBody`), made of cloth, leather and plate, wearing the
 * fight's grime.
 */
export class HeroRig {
	readonly root = new THREE.Group();
	readonly materials: THREE.MeshStandardNodeMaterial[] = [];
	private readonly parts: Record<string, THREE.Object3D> = {};
	/** The body itself: the parts are only where its joints are. */
	private readonly body: HeroBody;

	/** Where the head is drawn, in the world (a movie's close-up looks it in the eye). */
	headAt(out: THREE.Vector3): THREE.Vector3 {
		const head = this.parts.head;
		return head ? head.getWorldPosition(out) : out;
	}

	/** The way the face looks, in the world. */
	gazeAt(out: THREE.Vector3): THREE.Vector3 {
		const head = this.parts.head;
		return out.set(0, 0, 1).applyQuaternion(head ? head.getWorldQuaternion(this.qWorld) : this.qWorld.identity());
	}

	/**
	 * Where something held in the right hand is held (world), and the way it
	 * points: along the forearm, leaning off it by `lean` (radians), up and
	 * ahead of them and a little out to the side: so with the arm up it stands
	 * out in front, not back through the head, and with the arm out it's raised.
	 */
	hold(at: THREE.Vector3, dir: THREE.Vector3, lean: number): void {
		const fist = this.part("fistR");
		fist.getWorldPosition(at);
		dir.set(0, 1, 0).applyQuaternion(fist.getWorldQuaternion(this.qWorld)).normalize();
		const off = this.chestForward(this.v).multiplyScalar(0.8);
		const out = this.w.set(-0.45, 0, 0).applyQuaternion(this.part("chest").getWorldQuaternion(this.qWorld));
		off.add(out).setY(off.y + 0.75);
		off.addScaledVector(dir, -off.dot(dir));
		if (off.lengthSq() < 1e-6) return;
		dir.multiplyScalar(Math.cos(lean)).addScaledVector(off.normalize(), Math.sin(lean)).normalize();
	}

	/** What moves in their face: lids over the lenses, which a movie can light from behind, and the mouth. */
	private features: HeroFace | null = null;
	private expression: Readonly<Expression> | null = null;

	/** Light in the eyes: how bright (0: none), and of what colour. (Only uniforms change.) */
	light(level: number, hex: number): void {
		this.features?.shine(level, hex);
	}

	/** Look like this, from when they're next put where their joints are. */
	face(e: Readonly<Expression>): void {
		this.expression = e;
	}

	/**
	 * Tell the grade which of the two they are, which has it draw a line round them in their side's colour if there's one
	 * to be (`lined`; see `OUTLINES`). (Only a uniform changes.)
	 */
	lineIn(index: number, lined: boolean): void {
		// (With no line round them the two are told alike, as they always were: where one's over the other their edges
		// are smoothed together, and halfway from one to the other's opposite is neither.)
		this.who.y = index === 1 && lined ? -FIGHTER : FIGHTER;
	}

	private woundsShown = 0;
	private readonly bulk: number;
	/**
	 * What all they've got on is told of them: how worn it is, with dust, scuffs and blood (0 to 1); and which
	 * of the two they are, as the grade's told it (see `FIGHTER`), as the same body can be either.
	 */
	readonly who: Wearer = wearer();
	/** The second of those, for whatever of them isn't in a suit's material (see `asFighter`). */
	readonly side = uniform(this.who).y as THREE.Node<"float">;

	// Scratch objects so apply() allocates nothing.
	private readonly qLimb = new THREE.Quaternion();
	private readonly qPelvis = new THREE.Quaternion();
	private readonly qSpine = new THREE.Quaternion();
	private readonly qChest = new THREE.Quaternion();
	private readonly qHead = new THREE.Quaternion();
	private readonly qWorld = new THREE.Quaternion();
	private readonly joints: Joints = newJoints();
	/** The way each palm faces, as far as it's turned to something. */
	private readonly palms = { L: new THREE.Vector3(), R: new THREE.Vector3() };
	/** Where the elbows and knees were last placed (they have no part of their own: the arm and leg bend there). */
	private readonly bends: Record<"elbowL" | "elbowR" | "kneeL" | "kneeR", THREE.Vector3> = {
		elbowL: new THREE.Vector3(),
		elbowR: new THREE.Vector3(),
		kneeL: new THREE.Vector3(),
		kneeR: new THREE.Vector3(),
	};
	private readonly v = new THREE.Vector3();
	private readonly w = new THREE.Vector3();

	constructor(hero: HeroLook) {
		this.bulk = hero.bulk;
		this.root.name = "hero";
		this.body = this.shaped(hero);
	}

	/**
	 * Their body: one skin over all of the joints (see `HeroBody`), in a suit of woven cloth, leather gauntlets
	 * and boots, a cowl or a hood, and the fight's grime on all of it. Whatever's asked about a part of it is answered by
	 * something with no shape, at the joint.
	 */
	private shaped(hero: HeroLook): HeroBody {
		const whole = bodyOf(hero.emblem, hero.gear);
		const { runs } = whole.skin;
		const made = stuffsOf(hero);
		// (Their lids are of whatever it is they've got round their eyes.)
		const mask = (["iron", "veil", "cowl"] as const).find((s) => runs.some((r) => r.stuff === s)) ?? "cowl";
		this.features = new HeroFace(shade(made[mask].spec.color, 0.5), shade(made.skin.spec.color, 0.3));
		const stuffs: Partial<Record<Stuff, THREE.Material>> = { lens: asFighter(this.features.material, this.side) };
		for (const { stuff } of runs) {
			if (stuff === "lens") continue;
			const { spec, ...worn } = made[stuff];
			const m = suitMaterial({ spec, who: this.who, body: worn });
			m.name = stuff;
			this.materials.push(m);
			stuffs[stuff] = m;
		}
		const body = new HeroBody(whole, hero.bulk, stuffs);
		this.root.add(body.mesh);
		if (body.shadow) this.root.add(body.shadow);
		for (const name of ["pelvis", "abs", "chest", "neck", "head"]) this.at(name);
		for (const s of ["L", "R"])
			for (const name of ["shoulder", "upperArm", "forearm", "fist", "thigh", "shin", "foot"]) this.at(name + s);
		return body;
	}

	/** Somewhere on the body with nothing drawn there: a part of it, for whoever asks where that is. */
	private at(name: string): void {
		const o = new THREE.Object3D();
		o.name = name;
		this.parts[name] = o;
		this.root.add(o);
	}

	/** Wear on the suit: 0 new, 1 as filthy and bloodied as it gets. Only a uniform changes. */
	set grime(amount: number) {
		this.who.x = Math.max(0, Math.min(1, amount));
	}

	get grime(): number {
		return this.who.x;
	}

	/** How many wounds are showing. */
	get woundCount(): number {
		return this.woundsShown;
	}

	/**
	 * Show an injury where a blow landed: a patch of blood on the part of the
	 * body at that height, on the side the blow came from, bigger for a harder
	 * one.
	 * @param height how high up the body the blow landed (metres above the feet, standard size)
	 * @param fromX,fromZ the way to whoever struck, in the body's own frame (x left, z forward)
	 * @param weight how heavy it was (0 to 1: `showWeight`)
	 */
	wound(height: number, fromX: number, fromZ: number, weight: number, random: () => number = Math.random): void {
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
		const angle = Math.atan2(fromX, fromZ) + (random() - 0.5) * 1.2;
		const spot = name.replace(/[LR]$/, "").replace("upperArm", "arm") as Spot;
		this.body.mark(spot, side === "L", random(), Math.sin(angle), Math.cos(angle), markOf(weight, random));
		this.woundsShown++;
	}

	/** Whole again (a new fight). */
	clearWounds(): void {
		this.body.heal();
		this.woundsShown = 0;
	}

	private part(name: string): THREE.Object3D {
		return this.parts[name] as THREE.Object3D;
	}

	/**
	 * Where a body part is, in the rig's own space (as apply() last placed it):
	 * anything that can strike (see `Limb`: a fist, foot, elbow, knee, the head
	 * or a shoulder), or the chest.
	 */
	localPosition(name: Limb | "chest", out: THREE.Vector3): THREE.Vector3 {
		if (name === "elbowL" || name === "elbowR" || name === "kneeL" || name === "kneeR")
			return out.copy(this.bends[name]);
		return out.copy(this.part(name).position);
	}

	/** Where a body part is in the world (call after apply() and a matrix update). */
	worldPosition(name: Limb | "chest", out: THREE.Vector3): THREE.Vector3 {
		if (name === "elbowL" || name === "elbowR" || name === "kneeL" || name === "kneeR") {
			// (Every part is a child of the root, so the root carries a bend into the world.)
			return this.root.localToWorld(out.copy(this.bends[name]));
		}
		return this.part(name).getWorldPosition(out);
	}

	/**
	 * The middle of what's in a hand, in the world: so far in front of the palm (metres, a body of ordinary size) of one
	 * that's turned to it, and in the middle of any other.
	 */
	inHand(side: "L" | "R", before: number, out: THREE.Vector3): THREE.Vector3 {
		out.copy(this.part(`fist${side}`).position).addScaledVector(this.palms[side], FIST * this.bulk + before);
		return this.root.localToWorld(out);
	}

	/** The way the chest faces, in the world. */
	chestForward(out: THREE.Vector3): THREE.Vector3 {
		return out.set(0, 0, 1).applyQuaternion(this.part("chest").getWorldQuaternion(this.qWorld));
	}

	/** Pose the rig. (Joints come from the shared skeleton, so they match what clearance checks.) */
	apply(p: Readonly<Pose>): void {
		this.applyJoints(solveSkeleton(p, this.bulk, this.joints));
	}

	/** What they wear out of whatever's in its way, with the rig drawn at `at`: once its joints are where they'll be drawn. */
	keepOut(at: Readonly<CapePlace>, clearance: Clearance): void {
		this.body.keepOut(at, clearance);
	}

	/** Place every part from already-solved joints. */
	applyJoints(j: Readonly<Joints>): void {
		const { bones } = this.body;
		const e = this.expression;
		if (e) bones.face(e.jaw, e.teeth);
		this.body.pose(j);
		if (e) this.features?.wear(e, bones.apart);
		const q = (r: Readonly<Q>, out: THREE.Quaternion) => out.set(r[0], r[1], r[2], r[3]);
		const qPelvis = q(j.qPelvis, this.qPelvis);
		const qSpine = q(j.qSpine, this.qSpine);
		const qChest = q(j.qChest, this.qChest);
		const qHead = q(j.qHead, this.qHead);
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
			this.bone(`upperArm${s}`, shoulder, elbow, s === "L" ? j.qArmL : j.qArmR);
			this.bone(`forearm${s}`, elbow, fist, s === "L" ? j.qForeL : j.qForeR, 0.05);
			// (The glove's knuckles lead, along the forearm.)
			this.set(`fist${s}`, at(fist), q(s === "L" ? j.qFistL : j.qFistR, this.qLimb));
			const { palm, sure } = j.hands[s === "L" ? 0 : 1];
			this.palms[s].set(palm.x, palm.y, palm.z).multiplyScalar(sure);
			const hip = s === "L" ? j.hipL : j.hipR;
			const knee = s === "L" ? j.kneeL : j.kneeR;
			const ankle = s === "L" ? j.ankleL : j.ankleR;
			this.bends[`elbow${s}`].set(elbow.x, elbow.y, elbow.z);
			this.bends[`knee${s}`].set(knee.x, knee.y, knee.z);
			this.bone(`thigh${s}`, hip, knee, s === "L" ? j.qThighL : j.qThighR);
			this.bone(`shin${s}`, knee, ankle, s === "L" ? j.qShinL : j.qShinR);
			this.set(`foot${s}`, at(ankle), q(s === "L" ? j.qFootL : j.qFootR, this.qLimb));
		}
	}

	private set(name: string, pos: THREE.Vector3, q: THREE.Quaternion): void {
		const m = this.part(name);
		m.position.copy(pos);
		m.quaternion.copy(q);
	}

	/** Stretch a limb part between two joints, trimmed at the far end by `trim`, turned as the skeleton has it (see limbs.ts). */
	private bone(name: string, a: V, b: V, turn: Readonly<Q>, trim = 0): void {
		const m = this.part(name);
		const x = b.x - a.x;
		const y = b.y - a.y;
		const z = b.z - a.z;
		const len = Math.hypot(x, y, z);
		const k = len > 0 ? (Math.max(0, len - trim) * 0.5) / len : 0;
		m.position.set(a.x + x * k, a.y + y * k, a.z + z * k);
		m.quaternion.set(turn[0], turn[1], turn[2], turn[3]);
	}

	/** Flash the whole body (hits) or tint it (parries); 0 turns it off. */
	flash(amount: number, color = 0xffffff): void {
		for (const m of this.materials) {
			m.emissive.setHex(color);
			m.emissiveIntensity = amount;
		}
	}
}
