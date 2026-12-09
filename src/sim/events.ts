import type { GrabFinish } from "../content/grabs";
import type { MoveId } from "../content/moves";
import type { Vec3 } from "./vec";

/**
 * Things that happened in a tick. Graphics, audio and the HUD react to these;
 * the simulation never reads them back.
 */
export type SimEvent =
	| { type: "attack"; tick: number; who: 0 | 1; move: MoveId; technique?: string }
	| {
			type: "hit";
			tick: number;
			attacker: 0 | 1;
			victim: 0 | 1;
			/** The strike, grab finish, stomp or pounce that did the damage. */
			move: MoveId | GrabFinish | "stomp" | "pounce" | "legSmash" | "wallSlam" | "thrownProp";
			damage: number;
			counter: boolean;
			launch: boolean;
			/** Hits in the combo so far, including this one. */
			combo: number;
			comboDamage: number;
			point: Vec3;
			/** 0..1, how heavy the blow was. */
			strength: number;
	  }
	| {
			type: "block";
			tick: number;
			attacker: 0 | 1;
			victim: 0 | 1;
			move: MoveId | "stomp" | "thrownProp";
			point: Vec3;
			strength: number;
	  }
	| { type: "parry"; tick: number; attacker: 0 | 1; victim: 0 | 1; move: MoveId; point: Vec3 }
	| { type: "parryWhiff"; tick: number; who: 0 | 1 }
	| { type: "dodge"; tick: number; who: 0 | 1 }
	| { type: "knockdown"; tick: number; who: 0 | 1 }
	| { type: "ko"; tick: number; victim: 0 | 1; winner: 0 | 1 }
	/** The round's time ran out: the winner is whoever has more of their health left (null: a draw). */
	| { type: "timeUp"; tick: number; winner: 0 | 1 | null }
	/** Reached out to grab. */
	| { type: "grab"; tick: number; who: 0 | 1 }
	/** The grab caught someone. */
	| { type: "grabbed"; tick: number; attacker: 0 | 1; victim: 0 | 1; point: Vec3 }
	/** The grabber chose what to do with them. */
	| { type: "finish"; tick: number; who: 0 | 1; finish: GrabFinish | "legSmash" }
	/** Leapt at the opponent. */
	| { type: "pounce"; tick: number; who: 0 | 1 }
	/** Came down hard from a jump or fall: strength 0..1. */
	| { type: "land"; tick: number; who: 0 | 1; point: Vec3; strength: number }
	/** Something smashed through a building (chunks broke loose) or slammed into a wall. */
	| { type: "smash"; tick: number; point: Vec3; strength: number; chunks: number }
	/** A street prop was hit (by a body, a strike or a blast); broke: it snapped, smashed or was wrecked. */
	| { type: "propHit"; tick: number; prop: number; point: Vec3; strength: number; damage: number; broke: boolean }
	/** Picked a prop up, or threw it. */
	| { type: "propLift"; tick: number; who: 0 | 1; prop: number }
	| { type: "propThrow"; tick: number; who: 0 | 1; prop: number }
	/** A body smashed into the floor. */
	| { type: "slam"; tick: number; point: Vec3; strength: number }
	/** The one held broke free. */
	| { type: "grabBreak"; tick: number; who: 0 | 1; point: Vec3 }
	/** Held a strike long enough to charge it. */
	| { type: "chargeStart"; tick: number; who: 0 | 1; move: MoveId }
	/** Let a charged strike go; power 0..1. */
	| { type: "chargeRelease"; tick: number; who: 0 | 1; move: MoveId; power: number }
	/** A strike or stomp went through a guard. */
	| { type: "guardBreak"; tick: number; attacker: 0 | 1; victim: 0 | 1; point: Vec3 }
	/** A combo of two or more hits ended; the bonus is extra damage it dealt for being a combo. */
	| {
			type: "comboEnd";
			tick: number;
			attacker: 0 | 1;
			victim: 0 | 1;
			hits: number;
			damage: number;
			bonus: number;
	  }
	/** Started a stomp in the air. */
	| { type: "stomp"; tick: number; who: 0 | 1 }
	/** A stomp hit the ground: power 0..1, shockwave radius in metres. */
	| { type: "stompImpact"; tick: number; who: 0 | 1; point: Vec3; power: number; radius: number };
