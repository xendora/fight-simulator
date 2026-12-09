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
			/** The strike, or the grab finish that did the damage. */
			move: MoveId | GrabFinish;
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
	| { type: "block"; tick: number; attacker: 0 | 1; victim: 0 | 1; move: MoveId; point: Vec3; strength: number }
	| { type: "parry"; tick: number; attacker: 0 | 1; victim: 0 | 1; move: MoveId; point: Vec3 }
	| { type: "parryWhiff"; tick: number; who: 0 | 1 }
	| { type: "dodge"; tick: number; who: 0 | 1 }
	| { type: "knockdown"; tick: number; who: 0 | 1 }
	| { type: "ko"; tick: number; victim: 0 | 1; winner: 0 | 1 }
	/** Reached out to grab. */
	| { type: "grab"; tick: number; who: 0 | 1 }
	/** The grab caught someone. */
	| { type: "grabbed"; tick: number; attacker: 0 | 1; victim: 0 | 1; point: Vec3 }
	/** The grabber chose what to do with them. */
	| { type: "finish"; tick: number; who: 0 | 1; finish: GrabFinish }
	/** The one held broke free. */
	| { type: "grabBreak"; tick: number; who: 0 | 1; point: Vec3 };
