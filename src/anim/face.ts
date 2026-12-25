import { MOVES, type MoveId } from "../content/moves";
import { PROP_SPECS } from "../content/props";
import type { FighterState } from "../sim/fighter";

/**
 * What a fighter's face does (gritty look): the lids over the lenses of their mask, their jaw, and their lips drawn back off
 * the teeth. It goes by what they're doing and what's being done to them, so it can be read from where the camera is: their
 * eyes narrow as they strike, shut as a blow lands on them, go wide as they're caught out, and with little health left stay
 * half shut, one of them more than the other. Nothing in the fight goes by it.
 *
 * It's all shapes. How bright an eye is never changes, but for the one that's going, and that's over seconds: so there's
 * nothing here that can flash.
 */
export interface Expression {
	/** How far open each eye is (their left, their right): 0 shut, 1 easy, `WIDE` as far as they go. */
	readonly eyes: [number, number];
	/** How far down the inner ends of their upper lids are (0 to 1). */
	frown: number;
	/** How far the jaw has dropped, and how far the lips are off the teeth (0 to 1). */
	jaw: number;
	teeth: number;
	/** How much of its light each eye still has. */
	readonly light: [number, number];
}
export const newExpression = (): Expression => ({ eyes: [1, 1], frown: 0, jaw: 0, teeth: 0, light: [1, 1] });

/** As far as an eye goes. */
export const WIDE = 1.24;

type Look = readonly [eyes: number, frown: number, jaw: number, teeth: number];
export const FACES = {
	easy: [1, 0.1, 0, 0],
	/** On their guard, or just over something. */
	wary: [0.8, 0.6, 0, 0.3],
	strike: [0.52, 1, 0, 0.9],
	/** Something big on its way out of them (their voice goes with it: see SHOUTS). */
	shout: [0.58, 1, 0.9, 0.8],
	strain: [0.46, 1, 0.04, 1],
	braced: [0.36, 0.6, 0, 1],
	struck: [0, 0.2, 0.4, 0.8],
	hurt: [0.64, 0, 0.3, 0.6],
	dazed: [0.5, 0, 0.4, 0],
	startled: [WIDE, 0, 0.6, 0.2],
	down: [0.4, 0, 0.12, 0.2],
	out: [0, 0, 0.32, 0],
} as const satisfies Record<string, Look>;
export type FaceName = keyof typeof FACES;

/** A strike that does this much (units of X) is one they shout with, from so many frames before it can land. */
const BIG = { damage: 2, before: 7, kg: 500 } as const;
/** How long their eyes are shut for a blow, once it has let go of them (s). */
const SHUT = 10 / 60;
/** How soon a face is most of the way to another (s): lids coming down, and going up again; and the mouth. */
const SOON = { down: 0.01, up: 0.07, mouth: 0.03 } as const;
/** They blink about this often, standing there (s, from and to), for this long. */
const BLINKS = { from: 2.4, to: 5.6, lasts: 0.11 } as const;
/** How long a roar lasts (s). */
const ROARS = 1.1;
/**
 * From this share of their health down their eyes begin to close, to so much less open with none left; their mouth hangs
 * open as they breathe. From `eye` down one of the two goes: so much further shut, and with only so much of its light.
 */
const TIRED = { from: 0.5, eyes: 0.32, jaw: 0.2, eye: 0.25, over: 0.1, shut: 0.45, light: 0.4 } as const;

/** What they're at, as it shows in their face. */
export function faceOf(f: Readonly<FighterState>): FaceName {
	const a = f.action;
	switch (a.kind) {
		case "free":
			return f.jumpCharge > 0 ? "strain" : "easy";
		case "carry":
			return heavy(f) ? "strain" : "easy";
		case "attack": {
			const m = MOVES[a.move as MoveId];
			if (a.charging) return "strain";
			const left = m.startup - a.frame;
			if (left < -m.active - 2) return "wary";
			return (m.damage >= BIG.damage || a.power !== undefined) && left <= BIG.before ? "shout" : "strike";
		}
		case "clap":
		case "fault":
		case "lash":
			return a.power === undefined ? "strain" : a.connected || a.frame > 60 ? "wary" : "shout";
		case "stomp":
			return a.plunging ? "shout" : "strain";
		case "throwProp":
			return heavy(f) ? "shout" : "strike";
		case "lift":
		case "hold":
		case "throw":
		case "takedown":
		case "vice":
		case "drive":
		case "legSmash":
		case "getup":
			return "strain";
		case "pounce":
		case "burst":
		case "superHurl":
			return "shout";
		case "tear":
		case "grab":
		case "airGrab":
		case "plummet":
		case "headbutt":
		case "knees":
		case "farewell":
		case "swing":
		case "dash":
		case "pounceMount":
			return "strike";
		case "blockstun":
			return "braced";
		case "held":
			return a.rocket || a.finish === "throw" ? "startled" : "strain";
		case "launched":
			return a.rocket || a.landKind === "plummet" || a.landKind === "throw" ? "startled" : "hurt";
		case "hitstun":
			return a.thrownOff ? "startled" : "hurt";
		case "deflected":
			return "startled";
		case "stunned":
			return "dazed";
		case "pounceMiss":
			return "hurt";
		case "knockdown":
			return "down";
		case "ko":
			return "out";
		default:
			return "wary";
	}
}

/** Has it something in their hands that takes all they've got? */
function heavy(f: Readonly<FighterState>): boolean {
	const kind = f.holdingKind;
	return kind !== undefined && kind !== null && PROP_SPECS[kind].mass >= BIG.kg;
}

/** One of the two's face, from frame to frame. */
export class Face {
	readonly now = newExpression();
	/** The last blow it has seen, and how much longer their eyes are shut for it (s). */
	private hitAt = -1000;
	private shut = 0;
	private hard = 0;
	private roaring = 0;
	private clock = 0;
	private blinkAt: number = BLINKS.from;
	private blinks = 0;
	/** Which eye goes first: the side the blow came from that got them there. */
	private bad: 0 | 1 = 0;
	private worst = 0;

	/** A new fight: as if nothing had ever happened to them. */
	reset(): void {
		Object.assign(this, { hitAt: -1000, shut: 0, hard: 0, roaring: 0, worst: 0 });
		const e = this.now;
		e.eyes[0] = e.eyes[1] = e.light[0] = e.light[1] = 1;
		e.frown = e.jaw = e.teeth = 0;
	}

	/** They roar (see `FlourishMark`). */
	roar(): void {
		this.roaring = ROARS;
	}

	/** On by this long. `limp`: knocked out, and let go of. `name`: how they look, if it isn't as what they're at has it. */
	update(f: Readonly<FighterState>, dt: number, limp = false, name: FaceName | null = null): void {
		this.clock += dt;
		const hit = f.lastHit;
		if (hit && hit.tick !== this.hitAt) {
			this.hitAt = hit.tick;
			if (!hit.blocked) {
				this.shut = SHUT;
				this.hard = Math.min(1, hit.strength);
				// (To their left: x in their own frame, back along the blow.)
				const from = -hit.dirX * Math.cos(f.facing) + hit.dirZ * Math.sin(f.facing);
				if (this.worst === 0) this.bad = from >= 0 ? 0 : 1;
			}
		}
		if (f.hitStop <= 0) this.shut = Math.max(0, this.shut - dt);
		this.roaring = Math.max(0, this.roaring - dt);

		const struck = this.shut > 0;
		const what = limp ? "out" : struck ? "struck" : this.roaring > 0 ? "shout" : (name ?? faceOf(f));
		let [open, frown, jaw, teeth]: Look = FACES[what];
		if (struck) jaw = 0.15 + 0.7 * this.hard;
		if (this.roaring > 0) jaw = 1;

		const left = f.hp / f.def.maxHp;
		const tired = Math.max(0, Math.min(1, 1 - left / TIRED.from));
		const bad = Math.max(0, Math.min(1, (TIRED.eye - left) / TIRED.over));
		this.worst += (bad - this.worst) * (1 - Math.exp(-dt / 0.5));
		if (Math.abs(this.worst) < 1e-3) this.worst = 0;
		const calm = what === "easy" || what === "wary";
		if (!limp) open *= 1 - TIRED.eyes * tired;
		if (calm && !limp) jaw = Math.max(jaw, TIRED.jaw * tired * (0.7 + 0.3 * Math.sin(this.clock * (4 + 6 * tired))));
		// (A blink, with nothing going on.)
		if (this.clock >= this.blinkAt) {
			if (calm) open = 0;
			if (this.clock >= this.blinkAt + BLINKS.lasts) {
				this.blinks++;
				const { from, to } = BLINKS;
				this.blinkAt = this.clock + from + (to - from) * ((this.blinks * 0.618034 + f.index * 0.37) % 1);
			}
		}

		const e = this.now;
		for (const i of [0, 1] as const) {
			const want = open * (i === this.bad ? 1 - TIRED.shut * this.worst : 1);
			const was = e.eyes[i];
			e.eyes[i] = was + (want - was) * (1 - Math.exp(-dt / (want < was ? SOON.down : SOON.up)));
			e.light[i] = i === this.bad ? 1 - (1 - TIRED.light) * this.worst : 1;
		}
		const share = 1 - Math.exp(-dt / SOON.mouth);
		e.frown += (frown - e.frown) * share;
		e.jaw += (jaw - e.jaw) * share;
		e.teeth += (teeth - e.teeth) * share;
	}
}
