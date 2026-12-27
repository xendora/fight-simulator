import type { Made } from "../content/city";
import type { GrabFinish } from "../content/grabs";
import type { MoveId } from "../content/moves";
import type { OwnPower } from "../content/power";
import type { ShadeKind } from "../content/shades";
import type { SwingId } from "../content/swings";
import type { Spent } from "./openings";
import type { ShadeDeed } from "./shades";
import type { Vec3 } from "./vec";

/** What there is to say of a car that's fleeing. */
export type GetawayNews = "starts" | "goes" | "waits" | "there" | "stops" | "out";

/**
 * Things that happened in a tick. Graphics, audio and the HUD react to these;
 * the simulation never reads them back.
 *
 * What broke, blew up or died says whose doing it was (`by`; null: nobody's):
 * whoever struck it, tore through it, threw what hit it, set off what blew
 * up, or sent flying the body that went into it. The score goes by that.
 */
export type SimEvent =
	| { type: "attack"; tick: number; who: 0 | 1; move: MoveId; technique?: string }
	| {
			type: "hit";
			tick: number;
			attacker: 0 | 1;
			victim: 0 | 1;
			/** The strike, grab finish, stomp or pounce that did the damage. */
			move:
				| MoveId
				| GrabFinish
				| "stomp"
				| "pounce"
				| "legSmash"
				| "plummet"
				| "drive"
				| "wallSlam"
				| "thrownProp"
				| "swing"
				| "explosion"
				| "superHurl"
				| "tear"
				| OwnPower
				| "debris"
				| "collapse"
				| "shock"
				| "shade";
			damage: number;
			counter: boolean;
			launch: boolean;
			/** Hits in the combo so far, including this one. */
			combo: number;
			comboDamage: number;
			/** Struck off a sprint: how much of the longest run it had behind it, 0 to 1 (see SPRINT). */
			runUp?: number;
			/** A strike landed too often lately: the share of its damage it did (left out: all of it; see DAMAGE.stale). */
			force?: number;
			/** A strike that ends its string: nothing follows it that its fighter has (see MoveDef.only). */
			ender?: boolean;
			/** It left them dazed on their feet (a clinch headbutt: see CLINCH). */
			dazed?: boolean;
			/** It found them still getting over a blow of their own that was blocked, parried or missed (see `Openings`). */
			punish?: Spent;
			/** The place did it (a blast, masonry, a wall they were flung into): whose doing that was. Left out: the attacker's. */
			by?: 0 | 1 | null;
			/** Something off the outside of a building came down on them: what that's made of. (Masonry, if it's not said.) */
			made?: Made;
			/** A shade's blow: which kind of shade's. */
			shade?: ShadeKind;
			point: Vec3;
			/** 0..1, how heavy the blow was. */
			strength: number;
	  }
	| {
			type: "block";
			tick: number;
			attacker: 0 | 1;
			victim: 0 | 1;
			move:
				| MoveId
				| "stomp"
				| "thrownProp"
				| "swing"
				| "explosion"
				| "tear"
				| OwnPower
				| "debris"
				| "collapse"
				| "shade";
			/** A shade's blow: which kind of shade's. */
			shade?: ShadeKind;
			point: Vec3;
			strength: number;
			/** How much of the guard has gone with it: 0, whole, to 1, the next blow is through it (see GUARD). */
			gone: number;
			/** It was a shield that stopped it (see SHIELD): iron, and nothing of the guard behind it has gone. */
			shield?: true;
	  }
	/**
	 * A strike (or something swung, something thrown, a lash of a scarf, or a shade's blow) turned aside: how heavy it was
	 * (0..1), and whether the one who turned it was in the middle of being hit (`reeling`: see PARRY).
	 */
	| {
			type: "parry";
			tick: number;
			attacker: 0 | 1;
			victim: 0 | 1;
			move: MoveId | "swing" | "lash" | "thrownProp" | "shade";
			shade?: ShadeKind;
			point: Vec3;
			strength: number;
			reeling: boolean;
	  }
	| { type: "parryWhiff"; tick: number; who: 0 | 1 }
	/** Dodged away, or (`duck`) dropped down where they stood. */
	| { type: "dodge"; tick: number; who: 0 | 1; duck?: boolean }
	/** Burst in at an opponent out of reach (see DASH): from where, which way, and how far off they were. */
	| { type: "dash"; tick: number; who: 0 | 1; point: Vec3; dirX: number; dirZ: number; far: number }
	/** A strike went over the head of someone ducking it (or something thrown did, a shade's fire included). */
	| {
			type: "slip";
			tick: number;
			attacker: 0 | 1;
			who: 0 | 1;
			move: MoveId | "swing" | "lash" | "thrownProp" | "shade";
			point: Vec3;
	  }
	/** Two strikes met, and neither landed (see CLASH): each fighter's, and how heavy they were (0..1). */
	| { type: "clash"; tick: number; moves: readonly [MoveId, MoveId]; point: Vec3; strength: number }
	/** Knocked flying, and back into it: turned over in the air, or rolled up off the ground (see RECOVER). */
	| { type: "recover"; tick: number; who: 0 | 1; how: "flip" | "roll"; point: Vec3 }
	/**
	 * Broke out of being hit, for a part of the super meter (see BURST): from where (the middle of them), whether off
	 * the ground, and whether the other was near enough to be thrown back by it.
	 */
	| { type: "burst"; tick: number; who: 0 | 1; point: Vec3; air: boolean; shoved: boolean }
	/** Put on their back: `by` as for a hit (left out: the other fighter's doing). */
	| { type: "knockdown"; tick: number; who: 0 | 1; by?: 0 | 1 | null }
	| { type: "ko"; tick: number; victim: 0 | 1; winner: 0 | 1 }
	/** Somebody new, out of the sky, in the place of the one knocked out, who stays where they lie: where they'll come down. */
	| { type: "enter"; tick: number; who: 0 | 1; point: Vec3 }
	/** The round's time ran out: the winner is whoever has more of their health left (null: a draw). */
	| { type: "timeUp"; tick: number; winner: 0 | 1 | null }
	/** Reached out to grab. */
	| { type: "grab"; tick: number; who: 0 | 1 }
	/** The grab caught someone. */
	| { type: "grabbed"; tick: number; attacker: 0 | 1; victim: 0 | 1; point: Vec3 }
	/** The grabber chose what to do with them. */
	| { type: "finish"; tick: number; who: 0 | 1; finish: GrabFinish | "legSmash" | "superHurl" | "plummet" | "drive" }
	/** Hopped up off the one an air strike just hit (see SPRINGBOARD). */
	| { type: "springboard"; tick: number; who: 0 | 1; point: Vec3 }
	/** Jumped again, off the ground (see AIR_JUMP): from where. */
	| { type: "airJump"; tick: number; who: 0 | 1; point: Vec3 }
	/** Went through a light blow with a heavy one of their own (see ARMOUR): whose, on whom, where. It has its `hit` too. */
	| { type: "armour"; tick: number; who: 0 | 1; attacker: 0 | 1; move: MoveId; point: Vec3 }
	/** A super hurl let go: who threw, who flies, from where and which way. */
	| { type: "superHurl"; tick: number; who: 0 | 1; victim: 0 | 1; point: Vec3; dirX: number; dirZ: number }
	/**
	 * A wall that doesn't break took a blow (a body flung into it, a heavy
	 * strike): where, the wall's face direction there, and how hard (0..1).
	 */
	| { type: "wallCrack"; tick: number; point: Vec3; normal: Vec3; strength: number }
	/** Someone was left dazed by a wall (they stand stunned once back on their feet). */
	| { type: "dazed"; tick: number; who: 0 | 1; frames: number }
	/** Someone is coming back off a wall that held, to whoever sent them (see WALL_BACK): from where, once `after` ticks have gone. */
	| { type: "offWall"; tick: number; who: 0 | 1; point: Vec3; after: number }
	/** Leapt at the opponent. */
	| { type: "pounce"; tick: number; who: 0 | 1 }
	/** A tear-through dash setting off: from where, which way, whether from the air, and whether it was still resting (`bought`). */
	| { type: "tear"; tick: number; who: 0 | 1; point: Vec3; dirX: number; dirZ: number; air: boolean; bought?: true }
	/** Someone's own power started (`what`: see OWN_POWER), and whether it was still resting (`bought`: see SUPER.costs). */
	| { type: "clapStart"; tick: number; who: 0 | 1; what: OwnPower; bought?: true }
	/** One being held long enough to count for something (see GATHER.held). */
	| { type: "clapCharge"; tick: number; who: 0 | 1; what: OwnPower }
	/**
	 * A thunderclap's hands met: a shockwave leaves `point` along (dirX, dirZ). Power 0..1;
	 * its front travels at `speed` (m/s) out to `reach` (metres), and stands
	 * `height` above where it began. Off the ground, `down`: how far down from level it's aimed (radians).
	 */
	| {
			type: "clap";
			tick: number;
			who: 0 | 1;
			point: Vec3;
			dirX: number;
			dirZ: number;
			power: number;
			reach: number;
			speed: number;
			height: number;
			down?: number;
	  }
	/** And one aimed down has come to the ground (or a floor, or a roof) there: how strong it still was (0..1). */
	| { type: "clapLands"; tick: number; who: 0 | 1; point: Vec3; dirX: number; dirZ: number; strength: number }
	/**
	 * A fault line's fists went into the ground at `point`, and the break sets off along (dirX, dirZ): power 0..1, how
	 * far it will get (metres) if nothing stops it, and how fast (m/s). And as it runs: where it has broken the ground
	 * next, how strong it still is (0..1), and whether that's as far as it goes.
	 */
	| {
			type: "fault";
			tick: number;
			who: 0 | 1;
			point: Vec3;
			dirX: number;
			dirZ: number;
			power: number;
			reach: number;
			speed: number;
	  }
	| {
			type: "faultRun";
			tick: number;
			who: 0 | 1;
			point: Vec3;
			dirX: number;
			dirZ: number;
			strength: number;
			last: boolean;
	  }
	/**
	 * Her scarf left her hand at `point` along (dirX, dirY, dirZ): power 0..1, and how far it will get (metres) with
	 * nothing in its way. And as far as it got: whether it has them (`them`), a guard of theirs, something solid or
	 * nothing at all (`air`), where, and how far out that was. And whoever it had, let go of: in front of her, or (`short`)
	 * before they got there.
	 */
	| {
			type: "lash";
			tick: number;
			who: 0 | 1;
			point: Vec3;
			dirX: number;
			dirY: number;
			dirZ: number;
			power: number;
			reach: number;
	  }
	| { type: "lashEnd"; tick: number; who: 0 | 1; how: "them" | "guard" | "solid" | "air"; point: Vec3; far: number }
	| { type: "lashHauled"; tick: number; who: 0 | 1; victim: 0 | 1; point: Vec3; short: boolean }
	/** A car or van cut in two by one: which, whose, and the way the cut ran. */
	| { type: "propSliced"; tick: number; prop: number; by: 0 | 1; point: Vec3; dirX: number; dirZ: number }
	/** Came down hard from a jump or fall: strength 0..1. */
	| { type: "land"; tick: number; who: 0 | 1; point: Vec3; strength: number }
	/**
	 * Something smashed through a building (chunks broke loose), slammed into a wall, or sent furniture flying
	 * (no chunks). `made` is what most of it was made of, and `glass` whether any glass went with it. Where a body
	 * did it, `through` is whose: thrown or torn through, leapt or dropped. `cracked`: it left a post cracked, that
	 * the next one breaks (see SMASH.postHolds).
	 */
	| {
			type: "smash";
			tick: number;
			point: Vec3;
			strength: number;
			chunks: number;
			made: Made;
			glass: boolean;
			by: 0 | 1 | null;
			through?: 0 | 1;
			cracked?: boolean;
	  }
	/**
	 * Part of a building with nothing left to hold it up: it came away (so many chunks, about there),
	 * or, `landed`, a section of it came down there (strength 0..1 by how much and how fast).
	 */
	| { type: "collapse"; tick: number; point: Vec3; chunks: number; landed: boolean; strength: number }
	/**
	 * Something off the outside of a building (an awning, a drainpipe: see content/outside.ts) came down there, that hard
	 * (0..1): what it's made of, and whose doing it was. (That it was knocked off is a `smash` with no chunks.)
	 */
	| { type: "fittingLand"; tick: number; point: Vec3; made: Made; strength: number; by: 0 | 1 | null }
	/** A street prop was hit (by a body, a strike or a blast); broke: it snapped, smashed or was wrecked. */
	| {
			type: "propHit";
			tick: number;
			prop: number;
			point: Vec3;
			strength: number;
			damage: number;
			broke: boolean;
			by: 0 | 1 | null;
			/** With all of a thrown car's weight behind it: it's what the car went into, or the car as it bowled somebody over (see PLOUGH). */
			ram?: true;
	  }
	/** Picked a prop up, or threw it (`kicked`: where it lay, see PUNT). */
	| { type: "propLift"; tick: number; who: 0 | 1; prop: number }
	| { type: "propThrow"; tick: number; who: 0 | 1; prop: number; kicked?: true }
	/** Caught one thrown at them, there (see CATCH), that heavy (0..1). */
	| { type: "catch"; tick: number; who: 0 | 1; prop: number; point: Vec3; strength: number }
	/** Swinging the one they're holding (see SWINGS). */
	| { type: "swing"; tick: number; who: 0 | 1; prop: number; how: SwingId }
	/** A prop came down on the ground, there, that hard (0..1), and whose doing it was. */
	| { type: "propLand"; tick: number; prop: number; point: Vec3; strength: number; by: 0 | 1 | null }
	/** Something blew up (a wrecked car, a fuel drum): where, how far the blast reached, and whose doing (whoever broke it). */
	| { type: "explosion"; tick: number; prop: number; point: Vec3; radius: number; power: number; by: 0 | 1 | null }
	/** A broken prop caught fire: it blows up when its fuse runs out. */
	| { type: "ignite"; tick: number; prop: number; fuse: number }
	/** A junction box has been broken open, there: it crackles, and goes off when its fuse runs out (ticks; see SHOCK). */
	| { type: "crackle"; tick: number; prop: number; point: Vec3; fuse: number }
	/** And it has gone off, through whoever stood within `radius` of it: whose doing that was (whoever broke it). */
	| { type: "shock"; tick: number; prop: number; point: Vec3; radius: number; by: 0 | 1 | null }
	/**
	 * The parked car there's somebody in (see GETAWAY): it's started up, pulls out, is held up by somebody in the road (and
	 * they lean on the horn), has got to where it was going, has been stopped short of that, or they've got out of it.
	 */
	| { type: "getaway"; tick: number; prop: number; how: GetawayNews; point: Vec3 }
	/** Someone standing (or lying) in a fire was burnt by it, there, by so much, and whose doing the fire is (see FIRE). */
	| { type: "burn"; tick: number; victim: 0 | 1; point: Vec3; damage: number; by: 0 | 1 | null }
	/** The water of a broken main has got under someone, there (see JET). */
	| { type: "jet"; tick: number; who: 0 | 1; point: Vec3 }
	/** And it has got to something that was burning: a prop (-1: fuel on the ground), there. */
	| { type: "doused"; tick: number; prop: number; point: Vec3 }
	/** A body smashed into the floor. */
	| { type: "slam"; tick: number; point: Vec3; strength: number }
	/** The one held broke free. */
	| { type: "grabBreak"; tick: number; who: 0 | 1; point: Vec3 }
	/** Held a strike long enough to charge it. */
	| { type: "chargeStart"; tick: number; who: 0 | 1; move: MoveId }
	/** Let a charged strike go; power 0..1. */
	| { type: "chargeRelease"; tick: number; who: 0 | 1; move: MoveId; power: number }
	/** A blow went through a guard: worn through, by all it had stopped before (`worn`: see GUARD), or too much for any. */
	| { type: "guardBreak"; tick: number; attacker: 0 | 1; victim: 0 | 1; point: Vec3; worn: boolean }
	/** A bystander killed by the fight: who (their place in the crowd), where they lie (the middle of them), and whose doing. */
	| { type: "bystanderDown"; tick: number; who: number; point: Vec3; by: 0 | 1 | null }
	/** One only hurt by it, as they come down: they'll get up, and limp away. */
	| { type: "bystanderHurt"; tick: number; who: number; point: Vec3; by: 0 | 1 | null }
	/** One saved from the other fighter: knocked out of their hands (`freed`), or caught when they'd been thrown. */
	| { type: "bystanderSaved"; tick: number; who: number; point: Vec3; by: 0 | 1; how: "freed" | "caught" }
	/**
	 * What a shade did, or what became of it (see `ShadeDeed`; and `out`: its fire has gone out against something):
	 * which of them (their place in the crowd), of what kind, and where. With a blow on its way, how long till it gets
	 * there (ticks); struck down, by whose doing.
	 */
	| {
			type: "shade";
			tick: number;
			who: number;
			kind: ShadeKind;
			how: ShadeDeed | "out";
			lands?: number;
			by?: 0 | 1 | null;
			point: Vec3;
	  }
	/** A combo of two or more hits ended; the bonus is extra damage it dealt for being a combo (`bold`: more, for the risk its first blow was). */
	| {
			type: "comboEnd";
			tick: number;
			attacker: 0 | 1;
			victim: 0 | 1;
			hits: number;
			damage: number;
			bonus: number;
			bold?: boolean;
	  }
	/**
	 * Asked for and not to be had, once a press: a tear, their own power (`clap`: the button), a super hurl or a way out
	 * of being hit (`burst`) still resting (for `left` more ticks) or without the meter for it, their own power with no
	 * ground under them (or, for one that can be done off it, a second time in a jump: `once`), breaking out of what can't
	 * be (`caught`: see BURST), or something they haven't the strength to lift (`prop`: which).
	 */
	| {
			type: "refused";
			tick: number;
			who: 0 | 1;
			what: "tear" | "clap" | "hurl" | "lift" | "burst" | "slow";
			why: "resting" | "meter" | "air" | "once" | "heavy" | "caught";
			left: number;
			prop?: number;
	  }
	/** Bullet time, begun or over (see BULLET_TIME): the clock goes by this (`SlowMotion`). */
	| { type: "bulletTime"; tick: number; who: 0 | 1; on: boolean }
	/** Started a stomp in the air. */
	| { type: "stomp"; tick: number; who: 0 | 1 }
	/** A stomp hit the ground: power 0..1, shockwave radius in metres. */
	| { type: "stompImpact"; tick: number; who: 0 | 1; point: Vec3; power: number; radius: number };
