import * as THREE from "three/webgpu";
import { Animator } from "../anim/animator";
import type { CapePlace } from "../anim/cape";
import { capeOf, type WornCape } from "../anim/capeSheet";
import type { Clearance } from "../anim/clearance";
import type { Drawn } from "../anim/contact";
import { Ease } from "../anim/ease";
import { Face } from "../anim/face";
import type { Flesh } from "../anim/flesh";
import type { Step } from "../anim/gait";
import { heldUp } from "../anim/grip";
import { strikingLimb } from "../anim/moveAnims";
import { SKIN } from "../anim/pair";
import type { Pose } from "../anim/pose";
import { limpFrame, Ragdoll } from "../anim/ragdoll";
import { type Caught, caughtIn, newCaught } from "../anim/scarf";
import { newJoints } from "../anim/skeleton";
import { newStand, type Terrain } from "../anim/terrain";
import { bodyScale, type HeroLook } from "../content/fighters";
import type { MoveId } from "../content/moves";
import { CHARGE, GATHER, isOwnPower, LASH, STOMP } from "../content/power";
import { type FighterState, fullJumpTicks } from "../sim/fighter";
import { angleDelta } from "../sim/vec";
import { CapeView } from "./capeView";
import { ChargeGlow } from "./chargeGlow";
import { hitFlash } from "./fighterLight";
import { HeroRig } from "./heroRig";
import { look } from "./look";
import { StunStars } from "./stunStars";

const NOT = { x: 0, y: 0, z: 0 } as const;
/** How far in front of the shoulders the chest surface is, standard body (a grip lands here). */
const CHEST_DEPTH = 0.12;
/** With a hand round it, how far in front of the palm the middle of a neck is, and how far under that its foot (metres). */
const NECK = { ahead: 0.046, foot: 0.035 } as const;
/** How much grime a suit gathers for each share of a fighter's health lost (gritty look: 1 is filthy). */
const GRIME_PER_HEALTH = 1.2;
/** How fast a held body snaps into the grabber's hands, and eases back to its real place after (1/s). */
const ATTACH_IN = 30;
const ATTACH_OUT = 10;

/** A generated hero, posed each frame from the fighter's simulation state. */
export class FighterView {
	readonly rig: HeroRig;
	/** Their colours. */
	readonly look: HeroLook;
	animator: Animator;
	/** Standing at ease, when a movie has them so. */
	readonly ease = new Ease();
	/** What their face does. */
	readonly face = new Face();
	private readonly stars = new StunStars();
	private readonly glow: ChargeGlow;
	private readonly glowAt = new THREE.Vector3();
	/** A second light, for the other hand of a thunderclap (which gathers in both). */
	private readonly glowL: ChargeGlow;
	private readonly glowLAt = new THREE.Vector3();
	private pose: Readonly<Pose> | null = null;
	private readonly bulk: number;
	private readonly joints = newJoints();
	private readonly shift = { x: 0, y: 0, z: 0 };
	private shakeFrame = 0;
	/** Their cape, if they wear one, and its drawing. */
	private readonly cape: WornCape | null = null;
	private readonly capeView: CapeView | null = null;
	/** The end of it, for whoever lashes it out (see LASH): made with the rest of them, and hidden till it's in their hand. */
	private readonly scarfView: CapeView | null = null;
	private frameDt = 0;
	/** Knocked out: the body gone limp (it takes over from the animation). */
	private ragdoll: Ragdoll | null = null;
	/** Where the simulation has the knocked-out body while it's still carrying it along (null once at rest). */
	private tow: { x: number; y: number; z: number } | null = null;
	private readonly limpAt = { x: 0, y: 0, z: 0, yaw: 0, scale: 1 };
	/** The body as it's drawn, for what the other one does to it (see Contact). */
	readonly drawn: Drawn;
	/** The ground they're drawn on, where it can be dug into craters. */
	terrain: Terrain | null = null;
	/** Things of this fighter's that are drawn in the world, not on the body (the cape). */
	readonly loose: THREE.Object3D[] = [];
	/** Drawing offset that puts a held body in the grabber's hands. */
	private readonly attach = new THREE.Vector3();
	/** Which body it is, for whatever goes by how thick they are. */
	private readonly flesh: Flesh = look().shading === "pbr" ? "skin" : "shapes";
	private readonly caught = newCaught(this.flesh);
	private readonly va = new THREE.Vector3();
	private readonly vb = new THREE.Vector3();
	private readonly vc = new THREE.Vector3();

	constructor(state: Readonly<FighterState>) {
		this.look = state.def.look;
		this.animator = new Animator(this.look, this.flesh);
		const pose = this.animator.out;
		this.drawn = { state, pose, x: 0, y: 0, z: 0, yaw: 0, scale: bodyScale(state.def), limp: null };
		this.rig = new HeroRig(state.def.look);
		this.armed = false;
		this.bulk = state.def.look.bulk;
		this.rig.root.name = state.def.name;
		this.rig.root.scale.setScalar(bodyScale(state.def));
		this.rig.root.add(this.stars.group);
		this.glow = new ChargeGlow(state.def.look.accent);
		this.glowL = new ChargeGlow(state.def.look.accent);
		this.rig.root.add(this.glow.group, this.glowL.group);
		const cape = state.def.look.cape;
		this.cape = capeOf(state.def, this.flesh);
		if (cape && this.cape) {
			// (The gritty look has its own colours for it.)
			const tone = look().shading === "pbr" ? (state.def.look.gritty?.cape ?? null) : null;
			const drawn = (sheet: ConstructorParameters<typeof CapeView>[0], width: number, length: number) => {
				const view = new CapeView(
					sheet,
					tone?.color ?? cape.color,
					tone?.lining ?? cape.lining,
					tone !== null,
					{ width, length },
					{ emblem: state.def.look.emblem, wear: this.rig.wearNode, side: this.rig.side },
				);
				this.loose.push(view.mesh);
				return view;
			};
			this.capeView = drawn(this.cape.sheet, this.cape.cloth.wideAt(0.5), cape.length);
			if (this.cape.scarf) {
				// (The weave on it is as it would be about halfway out.)
				this.scarfView = drawn(this.cape.scarf, this.cape.cloth.wideAt(1), LASH.reach[0]);
				this.scarfView.mesh.name = "scarf";
				this.scarfView.mesh.visible = false;
			}
		}
	}

	get root() {
		return this.rig.root;
	}

	/** Whether there's a blade in their right hand (a movie's), which stays closed on it then. */
	set armed(on: boolean) {
		// (The comic look's hands are mitts.)
		const opens = this.flesh === "skin";
		this.joints.opens = [opens, opens && !on];
	}

	/** The feet of theirs that came down as they were last drawn. */
	steps(state: Readonly<FighterState>, out: Step[]): void {
		if (!this.ragdoll) this.animator.gait.steps(state.index, state.pos.y, out);
	}

	/** Show (or put away) the parts only seen now and then, the stun stars, the charge glow, the ink: for warming up. */
	showExtras(on: boolean): void {
		if (on) this.rig.showInk();
		this.stars.group.visible = on;
		this.glow.group.visible = on;
		this.glowL.group.visible = on;
		if (this.scarfView) this.scarfView.mesh.visible = on;
	}

	/**
	 * A blow landed on them: it shows. The wound is where the blow hit (by
	 * its height) on the side it came from, worse for a heavier one (`weight`, 0 to 1).
	 */
	injure(state: Readonly<FighterState>, damage: number, weight: number, marked = true): void {
		const hit = state.lastHit;
		if (!hit || damage <= 0) return;
		// The way to whoever struck is back along the blow, turned into the body's own frame.
		const c = Math.cos(state.facing);
		const s = Math.sin(state.facing);
		const fromX = -hit.dirX * c + hit.dirZ * s;
		const fromZ = -hit.dirX * s - hit.dirZ * c;
		if (marked) this.rig.wound(hit.height / bodyScale(state.def), fromX, fromZ, damage, weight);
		// The suit wears it too: dust, scuffs and blood, more the more they've taken.
		this.rig.grime += (damage / state.def.maxHp) * GRIME_PER_HEALTH;
	}

	/**
	 * The same hero in a new fight: nothing carried over from the last one
	 * (not the pose, the limp body, the cape's swing, a grip or a glow).
	 */
	reset(state: Readonly<FighterState>): void {
		this.animator = new Animator(state.def.look, this.flesh);
		this.ease.set(0);
		this.face.reset();
		this.pose = null;
		this.ragdoll = null;
		this.tow = null;
		this.attach.set(0, 0, 0);
		this.shakeFrame = 0;
		this.frameDt = 0;
		this.rig.root.scale.setScalar(bodyScale(state.def));
		this.rig.flash(0);
		this.rig.clearWounds();
		this.rig.grime = 0;
		this.rig.light(0, 0);
		this.joints.settled = false;
		this.shift.x = 0;
		this.shift.y = 0;
		this.shift.z = 0;
		this.stars.reset();
		this.glow.reset();
		this.glowL.reset();
		this.cape?.reset();
	}

	/** Place the body between the last two ticks (alpha 0 = previous tick, 1 = latest): both of them, before either is posed. */
	place(state: Readonly<FighterState>, alpha: number): void {
		const p = state.prevPos;
		const c = state.pos;
		const root = this.rig.root;
		root.position.set(p.x + (c.x - p.x) * alpha, p.y + (c.y - p.y) * alpha - SKIN, p.z + (c.z - p.z) * alpha);
		root.rotation.y = state.prevFacing + angleDelta(state.prevFacing, state.facing) * alpha + this.animator.yawed;
		// Standing (or lying) on the ground as it now is: down in a crater, up on its lip, lower on a road.
		const { x, y, z } = root.position;
		const { stand } = this;
		this.terrain?.stand(x, y + SKIN, z, state.def.radius, stand);
		root.position.y += stand.down;
		// (Where clearance had moved them to is about where it'll move them to again.)
		const d = this.drawn;
		d.state = state;
		d.limp = this.ragdoll ? this.joints : null;
		const at = d.limp ? this.limpAt : root.position;
		const shift = d.limp ? NOT : this.shift;
		d.x = at.x + shift.x;
		d.y = at.y + shift.y;
		d.z = at.z + shift.z;
		d.yaw = root.rotation.y;
		d.scale = root.scale.x;
		d.levels = stand.levels;
		d.level = stand.level;
		d.down = stand.down;
		d.held = this.terrain ? heldUp(state, alpha, this.terrain, stand.down) : 0;
	}
	private readonly stand = newStand();

	/**
	 * Pose the body, once both have been placed. `foe` is the other of them as drawn, so blows land where they
	 * are. `still`: the picture's held still for a blow to be seen (see impact.ts), so it doesn't shudder.
	 */
	update(
		state: Readonly<FighterState>,
		alpha: number,
		dt: number,
		foe: Readonly<Drawn> | null = null,
		still = false,
	): void {
		const root = this.rig.root;
		// Shudder along the blow while frozen in hit-stop.
		const hit = state.lastHit;
		if (state.hitStop > 0 && hit && !still) {
			this.shakeFrame++;
			const s = (this.shakeFrame % 2 === 0 ? 1 : -1) * 0.05 * hit.strength;
			root.position.x += hit.dirX * s;
			root.position.z += hit.dirZ * s;
		}

		this.frameDt = dt;
		// (Not till what did it lets go of them: held on the blow, they're only rocked by it, like anyone.)
		if (!this.ragdoll && this.pose && this.animator.limp(state)) this.goLimp(state);
		else if (!state.koed && this.ragdoll) {
			// (Up again, as a movie can have him: see `Sim.revive`.)
			this.ragdoll = null;
			this.tow = null;
			this.joints.settled = false;
		}
		if (this.ragdoll) {
			// The limp body is worked out in keepClear(); the simulation only tows it while it's still on the move.
			const moving = state.action.kind === "launched" || Math.hypot(state.vel.x, state.vel.z) > 0.6;
			this.tow = moving ? { x: root.position.x, y: root.position.y, z: root.position.z } : null;
			this.stars.update(false, 0, dt);
			this.glow.update(0, this.glowAt, dt);
			this.glowL.update(0, this.glowLAt, dt);
			this.rig.flash(state.hitStop > 0 ? hitFlash() : 0, look().overlays.bodyFlashColor);
			this.face.update(state, dt, true);
			this.rig.face(this.face.now);
			return;
		}
		const able = state.action.kind === "free" && state.grounded && state.jumpCharge <= 0;
		const speed = Math.hypot(state.vel.x, state.vel.z);
		const pose = this.ease.apply(this.animator.update(state, alpha, dt, this.drawn, foe), able, speed, dt);
		this.pose = pose;
		this.drawn.pose = pose;
		this.rig.apply(pose);
		if (this.animator.marks.includes("roar")) this.face.roar();
		this.face.update(state, dt, false, this.animator.performing ? "easy" : null);
		this.rig.face(this.face.now);
		this.stars.update(state.action.kind === "stunned" && look().overlays.stunStars, pose.hip[1] + 0.78, dt);
		this.updateGlow(state, dt);

		root.position.add(this.attach);

		// White flash on the victim for the freeze after a clean hit.
		const kind = state.action.kind;
		const flashing = state.hitStop > 0 && (kind === "hitstun" || kind === "launched" || kind === "knockdown");
		// (Comic: a white-out. Gritty: a warm sting across the body, under the sparks.)
		this.rig.flash(flashing ? hitFlash() : 0, look().overlays.bodyFlashColor);
	}

	/** Light on what strikes (a fist, foot, elbow, knee, the head or a shoulder) while charging, and through the swing of a charged strike. */
	private updateGlow(state: Readonly<FighterState>, dt: number): void {
		const a = state.action;
		// (What was gathered has all gone into the blow that has just landed, or the ground, or been knocked out of
		// them. Left to fade there, and that as slowly as the blow slows time, it would hide what landed; and left where
		// his hands met in the air, it would hang there as he's thrown back from it.)
		const gone = a.kind === "attack" || a.kind === "fault" || a.aloft !== undefined;
		if (state.hitStop > 0 || (gone && a.connected)) {
			this.glow.reset();
			this.glowL.reset();
			return;
		}
		let level = 0;
		if (state.jumpCharge > 0) {
			// Power gathering at the feet for a big jump.
			level = Math.min(1, state.jumpCharge / fullJumpTicks(state.def));
			this.rig.localPosition("footL", this.glowAt).add(this.rig.localPosition("footR", this.va)).multiplyScalar(0.5);
		} else if (a.kind === "stomp" && !a.plunging) {
			level = Math.min(1, (a.stompHold ?? 0) / STOMP.holdMax);
			this.rig.localPosition("fistL", this.glowAt).add(this.rig.localPosition("fistR", this.va)).multiplyScalar(0.5);
		} else if (a.kind === "attack" && a.move) {
			if (a.charging) level = Math.min(1, (a.charge ?? 0) / CHARGE.max);
			else if (a.power !== undefined) level = Math.max(0.35, a.power);
			// (Fading out, it stays where the limb last was.)
			if (level > 0) this.rig.localPosition(strikingLimb(a.move as MoveId), this.glowAt);
		}
		// A hero's own power gathers in both hands (a little even from a tap), and shows until it has gone. A scarf, in
		// the one that has it. (What's left of it goes on with the hands: an arm flung out after a scarf leaves it behind.)
		let both = 0;
		if (isOwnPower(a.kind)) {
			this.rig.localPosition("fistR", this.glowAt);
			this.rig.localPosition("fistL", this.glowLAt);
			if (!a.connected) level = 0.25 + 0.75 * (a.power ?? Math.min(1, (a.charge ?? 0) / GATHER.max));
			if (a.kind !== "lash") both = level;
		}
		this.glowL.update(both, this.glowLAt, dt);
		this.glow.update(level, this.glowAt, dt);
	}

	/** Knocked out: go limp from the pose as last drawn, moving as the simulation has them, spun by the blow. */
	private goLimp(state: Readonly<FighterState>): void {
		const root = this.rig.root;
		// (Where the body was drawn last frame: this frame's root hasn't had clearance yet.)
		const at = {
			x: root.position.x,
			y: root.position.y,
			z: root.position.z,
			yaw: root.rotation.y,
			scale: root.scale.x,
		};
		const hit = state.lastHit;
		const power = hit ? 2 + 5 * hit.strength : 2;
		const spin = hit ? { x: hit.dirX * power, y: 1.5, z: hit.dirZ * power } : { x: 0, y: 0, z: 0 };
		this.ragdoll = new Ragdoll(this.joints, at, this.bulk, state.vel, spin, state.def.gravity);
		this.attach.set(0, 0, 0);
	}

	/** The limp body: move it on, keep it clear of everything, and draw the rig round it. */
	private drawLimp(ragdoll: Ragdoll, clearance: Clearance): void {
		const root = this.rig.root;
		const place = this.limpAt;
		place.yaw = root.rotation.y;
		place.scale = root.scale.x;
		// (The same last word as for a living body: nothing drawn inside anything.)
		limpFrame(ragdoll, this.frameDt, this.tow, clearance, this.bulk, place, this.joints, this.shift);
		root.position.set(place.x, place.y, place.z);
		this.rig.applyJoints(this.joints);
		this.rig.keepOut(place, clearance);
		this.drawCape(clearance, place);
	}

	/** The cape follows the body as finally drawn, and is kept out of everything solid too. */
	private drawCape(clearance: Clearance, at: Readonly<CapePlace>): void {
		this.cape?.update(this.frameDt, this.joints, at, clearance, this.drawn.state);
		this.capeView?.update();
	}

	/**
	 * And the end of it that's out of their hand, once both of them are as they'll be drawn (`foe`: the other, whom it
	 * may be round; `alpha`: how far between the last two ticks). It's kept out of everything solid too.
	 */
	drawScarf(state: Readonly<FighterState>, alpha: number, foe: FighterView | null, clearance: Clearance): void {
		if (!this.scarfView || !this.cape) return;
		const out = this.cape.lash(this.frameDt, alpha, state, foe?.asCaught() ?? null, clearance);
		this.scarfView.mesh.visible = out;
		if (out) this.scarfView.update();
	}

	/** Their body as a scarf goes round it. */
	private asCaught(): Readonly<Caught> {
		const { position, rotation, scale } = this.rig.root;
		const at = { x: position.x, y: position.y, z: position.z, yaw: rotation.y, scale: scale.x };
		return caughtIn(this.joints, at, this.bulk, this.caught);
	}

	/**
	 * Keep every part of the drawn body out of the floor, walls and blocks
	 * (see Clearance). Call last for the frame, after attachTo().
	 */
	keepClear(clearance: Clearance): void {
		if (this.ragdoll) {
			this.drawLimp(this.ragdoll, clearance);
			return;
		}
		if (!this.pose) return;
		const root = this.rig.root;
		const at = {
			x: root.position.x,
			y: root.position.y,
			z: root.position.z,
			yaw: root.rotation.y,
			scale: root.scale.x,
		};
		// (How long since these joints were last solved: a limb is only let move so far in that time.)
		this.joints.step = Math.min(0.05, Math.max(1 / 120, this.frameDt));
		clearance.fit(this.pose, this.bulk, at, this.joints, this.shift);
		root.position.x += this.shift.x;
		root.position.y += this.shift.y;
		root.position.z += this.shift.z;
		this.rig.applyJoints(this.joints);
		at.x = root.position.x;
		at.y = root.position.y;
		at.z = root.position.z;
		this.rig.keepOut(at, clearance);
		this.drawCape(clearance, at);
	}

	/** World point in the right hand where a bystander's neck is, when it has one by that. */
	byTheNeck(out: THREE.Vector3): THREE.Vector3 {
		this.rig.inHand("R", NECK.ahead, out).y -= NECK.foot;
		return out;
	}

	/** World point between the hands, where a grab holds on. */
	gripPoint(out: THREE.Vector3): THREE.Vector3 {
		this.rig.inHand("L", 0, out);
		return out.add(this.rig.inHand("R", 0, this.vc)).multiplyScalar(0.5);
	}

	/**
	 * Draw this fighter held in the grabber's hands: the front of their upper
	 * chest (or, swung by the leg, their ankle) goes where the fists are.
	 * Purely visual, so lifts, slams and swings follow the grabber's arms
	 * exactly; the simulation only keeps them close. With no grabber, ease
	 * back to where the simulation has them.
	 * Call after both fighters' update() for the frame.
	 */
	attachTo(grabber: FighterView | null, dt: number, by: "chest" | "ankle" = "chest"): void {
		if (this.ragdoll) return;
		const root = this.rig.root;
		root.position.sub(this.attach);
		if (grabber) {
			root.updateMatrixWorld(true);
			grabber.rig.root.updateMatrixWorld(true);
			const grip = grabber.gripPoint(this.va);
			let held: THREE.Vector3;
			if (by === "ankle") {
				held = this.rig.worldPosition("footL", this.vb);
			} else {
				held = this.rig.worldPosition("shoulderL", this.vb);
				held.add(this.rig.worldPosition("shoulderR", this.vc)).multiplyScalar(0.5);
				held.addScaledVector(this.rig.chestForward(this.vc), CHEST_DEPTH * root.scale.x);
			}
			const want = grip.sub(held);
			if (by === "ankle") {
				// A fast swing: stay right in the hands (only never sink far into the floor).
				want.y = Math.max(-0.1, want.y);
				this.attach.copy(want);
			} else {
				// Never push them into the floor: a low grip just takes hold lower down.
				want.y = Math.max(0, want.y);
				this.attach.lerp(want, 1 - Math.exp(-ATTACH_IN * dt));
			}
		} else {
			this.attach.multiplyScalar(Math.exp(-ATTACH_OUT * dt));
		}
		root.position.add(this.attach);
	}
}
