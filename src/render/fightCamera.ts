import type { PerspectiveCamera } from "three/webgpu";
import { bodyScale } from "../content/fighters";
import { SUPER_HURL } from "../content/grabs";
import type { Flight } from "../content/stairs";
import { heldHigh } from "../content/swings";
import { centreOffset, type FighterState } from "../sim/fighter";
import type { PropBox, Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";
import { angleDelta } from "../sim/vec";
import {
	clamp,
	distanceToFit,
	ease,
	type Look,
	lerp,
	type Obstacle,
	pitchOver,
	type Sight,
	smooth,
	takeIn,
} from "./framing";
import { type Drama, SIDE, SideView } from "./sideView";
import { STAIR_VIEW, StairView } from "./stairView";

export type { Obstacle, Sight } from "./framing";

/**
 * How much of the way from the middle of the picture to its edges the two of them take up from behind the player; how
 * much whoever has to be in it ever may; and how far it goes back to show a knockout.
 */
const FRAME = { comfort: 0.65, hard: 0.88, farthest: 70 };

/** The view from behind the player's shoulder. */
export const CHASE = {
	pitch: (19 * Math.PI) / 180,
	/** The camera tilts to keep an opponent above or below in shot, within these. */
	minPitch: (5 * Math.PI) / 180,
	maxPitch: (48 * Math.PI) / 180,
	/** How much of the angle up (or down) to the opponent the camera tilts by. */
	tilt: 0.7,
	minDistance: 7.5,
	/**
	 * It pulls back this far to keep the opponent in shot, and no further (an arrow at the edge of the picture says where
	 * they are, then); the player it keeps in shot at any distance. At 22 it did little more for the opponent, and the
	 * player was a speck: 9% of the picture's height.
	 */
	maxDistance: 13,
	/** The camera looks at a point this share of the way to the opponent, up to so many metres. */
	lead: 0.4,
	maxLead: 2.5,
	/** It sits this far round to one side (radians), so the player's back doesn't hide the fight; less when they're far apart. */
	shoulder: 0.42,
	/**
	 * Within striking range it comes in: nearer, further round to the side, and lower. The two of them
	 * fill more of the picture, and a blow is seen going across it, not end on past the player's back. It
	 * does all of that once they are `near` apart (metres, feet to feet), and none of it from `far` on;
	 * it comes in at `into` (1/s) and draws back out at `outOf`. (Only the picture is taken from further
	 * round: `yaw`, which the controls follow, stays straight behind the player.)
	 */
	close: {
		near: 2.4,
		far: 5.5,
		/**
		 * At this it stays about as far from the player themself as they close in (5.2 to 5.7 m), and only
		 * goes round them; each of the two is about 29% of the picture's height. The project owner found 4.8
		 * too near: it came 1.3 m nearer to the player, and they were 36%.
		 */
		minDistance: 6.2,
		/**
		 * A narrow window shows less to either side, so there it comes in less: never so near that what it
		 * takes in is under this from side to side (metres), or the two of them would fill it edge to edge.
		 */
		across: 5,
		shoulder: 0.8,
		/**
		 * And with the player's own back between it and the opponent all the same (they've gone round each other
		 * faster than it follows, or are toe to toe), it goes round by up to this much more (radians), the way that
		 * shows the opponent soonest, at `round` (1/s): all of it with the opponent's middle within `hidden` of being
		 * straight behind the player's (metres, side to side in the picture), none of it from `clear`.
		 */
		past: 0.25,
		hidden: 0.35,
		clear: 1.1,
		round: 6,
		/** With more than this still to swing round them (radians), it goes the way it's swinging. */
		swinging: 0.3,
		pitch: (12 * Math.PI) / 180,
		/** It looks this share of the way to the opponent (`lead` further off): midway, so both are in the middle. */
		lead: 0.5,
		into: 2.5,
		outOf: 2,
	},
	/** How fast it swings round behind the player (1/s), slower when the fighters are close. */
	turn: 3.5,
	/**
	 * And no faster than `easyTurn` (radians a second) with the opponent in the picture and about where they should be; up
	 * to `maxTurn`, and never faster, when a throw puts them behind the player.
	 */
	easyTurn: 1.5,
	maxTurn: 2.8,
	/** (It's in no hurry for an opponent this far off: all of it within the first of these, in metres, none past the second.) */
	hurry: [8, 14] as const,
	/** Closer together than this (metres) and it holds its side instead of chasing the line between them. */
	holdWithin: 1,
	/**
	 * It lifts to see its fighter over whatever stands in the way: from this far up their body (metres), so long as it
	 * needn't look down by more than `lookOver` for it; and any more steeply than that, up to `maxPitch`, only to see them
	 * from the waist up (`waist`).
	 */
	see: 0.5,
	waist: 0.95,
	lookOver: (32 * Math.PI) / 180,
	/** Room the body needs either side of the line of sight (metres). */
	width: 0.35,
	/**
	 * Walls are solid to it. It feels out how far off it could sit at each bearing round the player (`bearings` of them,
	 * `probes` a frame), and has the picture taken from the best of those. That's over one of their shoulders, or as near
	 * to there as there's `enough` room (metres; `indoors`, under a ceiling). What's wrong with each is counted in radians,
	 * as how much further round it would go for one with nothing wrong with it. It comes in closer before it goes round:
	 * for all of enough missing it's `worth`, for half of that a quarter as much; for less than all it would like, up to
	 * `more`. Not to see the opponent from there is `sight`; to have to look down over a car, `car`; to be further round
	 * than `most` from straight behind, `beyond` for each radian more; and over the left shoulder, unless they're in close,
	 * `left`. And how far it is from where the camera is now counts for a share (`go`).
	 */
	walls: {
		bearings: 32,
		probes: 8,
		enough: 4,
		indoors: 2.2,
		worth: 4,
		more: 0.15,
		sight: 0.5,
		car: 1.2,
		most: 1.6,
		beyond: 1.2,
		left: 0.3,
		go: 0.35,
		/**
		 * Where it is, it stays. It goes along with the best place as that moves (up to `near` round from it, for at least
		 * `move` better for each radian); over to the other shoulder, once that's `change` better; but off to anywhere else
		 * only when that has been `better` for `sure` seconds, and `hold` after the last time at the soonest.
		 */
		near: 0.45,
		move: 0.3,
		change: 0.1,
		better: 0.3,
		sure: 0.2,
		hold: 0.8,
		/** Gone further round than their shoulder by this much (radians), forward on the stick is into the picture; nearer, it's toward the opponent. */
		forward: 0.5,
		/** Indoors, where it can't go up over their head instead, there's no use in a place with less room than `some` (metres): up to `none` more is wrong with it. */
		none: 2.5,
		some: 1.3,
		/** ...and up to this much with one that's out through a doorway: it would rather be in the room they're in. */
		door: 0.8,
	},
	/**
	 * Indoors, shut in with less room than this (metres) and `least` or more to be had somewhere, it looks all round for
	 * the best place there is and is there by a cut. It once swung round to it, for a second or more through the player's
	 * own body. One cut may turn out no good a moment later (as they come in at a door), so it has `spare` of them in hand,
	 * and another every `hold` seconds.
	 */
	shut: { room: 1, least: 1.4, hold: 1.2, spare: 2 },
	/**
	 * With no room anywhere (a corner) it comes in closer, keeping this far clear of the wall
	 * (metres), and looks down a little more: `crampedPitch` by the time it is as near its fighter as
	 * `nearest`. Nearer than `overhead`, it goes on up as it goes on in, to `overheadPitch` at
	 * `closest`: over their head is the one place a corner always leaves.
	 */
	margin: 0.5,
	nearest: 2.4,
	closest: 0.9,
	/** (But never past a wall that's nearer than that: it stays this far off it, in metres, inside their own body if need be.) */
	skin: 0.15,
	crampedPitch: (33 * Math.PI) / 180,
	overhead: 1.7,
	overheadPitch: (76 * Math.PI) / 180,
	/** In close, it takes in more: its field of view opens out to this (degrees, top to bottom) at `nearest`. */
	wideFov: 82,
	/** Wherever it has been put, its fighter's head and feet are within this share of the way to the picture's edges (see `takeIn`). */
	keep: 0.95,
	/**
	 * Right up against them (all of this at `closest`, none of it by `overhead`), the two can't both be: it leans no further
	 * for them than leaves what it looks at within this share of the way to the edges, and no faster than this (radians a
	 * second). (Under a metre from someone rolling over, it once whipped round from their head to their feet and back.)
	 */
	squeezed: { within: 0.85, turn: 2 },
	/** Once there's room again it draws back out at this rate (1/s). It comes in at once. */
	backOut: 3,
	/**
	 * Indoors (a floor or roof over the player's head), looking down from above is no way out: the
	 * ceiling is there. So under a ceiling it stays low, over the shoulder, and comes in as close as the
	 * room makes it: it looks for a ceiling this far over their chest (metres), keeps `ceilingGap` under
	 * it, sits `indoorRise` over their chest if the ceiling leaves room (over their head, not in it),
	 * and looks down by no more than `indoorPitch` (and no less than `indoorMinPitch`).
	 */
	roofProbe: 4,
	ceilingGap: 0.35,
	indoorRise: 0.75,
	indoorPitch: (30 * Math.PI) / 180,
	indoorMinPitch: (-4 * Math.PI) / 180,
	/**
	 * Indoors a way with something this much nearer either side of it (metres) counts for less than what's
	 * open straight down it (`broad`): so it stays in the player's room, not off through a doorway into the next.
	 */
	indoorWidth: 0.3,
	/** And however close it is, it looks at least this share of the way from the player to where it would look in the open. */
	indoorLook: 0.7,
	/** How fast it takes to being under a ceiling, and out from under one (1/s). */
	indoorIn: 8,
	indoorOut: 2.5,
	/**
	 * The opponent suddenly behind the player (thrown over them, dodged past: further round than `flip`
	 * radians): it waits `delay` seconds before swinging round to the player's back again.
	 */
	flip: 1.9,
	delay: 0.3,
	/**
	 * A car or a van held overhead (anything whose narrower half is this wide, `from`, in metres) hides whoever is
	 * under it from above, so it's a lid on the camera: as they bend to lift it, it comes down to where it sees all of
	 * them under the edge of it, and it goes back up once they've let go (at `on` and `off`, 1/s). Where a wall keeps
	 * it nearer than that edge, it stays this far (`gap`, metres) below the thing itself.
	 */
	lid: { from: 0.7, on: 10, off: 4, gap: 0.3 },
	/** One that's been let go of is in the way before it's solid again: this near (metres), once it's no faster than this (m/s). */
	letGo: { near: 9, speed: 5 },
	/**
	 * A super hurl is shown from the throw to the wall. As the swing starts it goes round to look along the way they'll
	 * go, from behind (`shoulder` radians to one side, looking down by `pitch`, at a point `lead` metres on and `lift` up),
	 * and it stays so till `after` seconds past the wall. Thrown themself, the player is followed from `thrown` metres
	 * behind as fast as they fly (what it looks at keeping up at `keep` for each m/s, on top of the usual); when it's the
	 * player who throws, it stays by them, `thrower` metres off, and narrows its view to `fov` (degrees) as the other
	 * goes from the first of `zoom` metres off to the second: down the hole they've bored. Both stay in the picture, so
	 * from where it can't look along the flight (a wall or a car in the way) it turns, and narrows its view less. It gets
	 * there at `in` (1/s, turning at `turn`) and goes back to the usual at `out`.
	 */
	hurl: {
		shoulder: 0.2,
		pitch: (6 * Math.PI) / 180,
		lead: 2,
		lift: 1.15,
		thrown: 8,
		thrower: 6.5,
		keep: 2,
		fov: 28,
		zoom: [4, 32],
		turn: 6,
		in: 6,
		out: 2.5,
		after: 0.4,
	},
};

/**
 * A heavy blow throws the picture at it. As it lands, `in` toward the fight
 * by this share of the way (past as near as the camera otherwise comes,
 * though never so near that anyone leaves the frame); and as it lets go of
 * whoever it hit, `along` the way they go, by so many metres. Each gets there
 * at `rise` (1/s) and is gone at `fall`.
 */
export const PUSH = { in: 0.16, along: 0.3, rise: 45, fall: 5 };

/**
 * The sweep in as a round starts: from this far round (radians) and this
 * much further out (a share of its distance), settling at `settle` (1/s).
 * With a wall there, a car it would have to look down over, or a corner that
 * hides the opponent, it comes from the other side, or takes less of a sweep:
 * the first of `shares` there's room for (or none). Squeezed by a wall it
 * looks down from above, and six of the eight places a round can start opened
 * on the tops of their heads.
 */
export const SWEEP = { turn: 0.75, out: 0.55, settle: 2.4, shares: [1, 0.75, 0.5, 0.25] } as const;

/**
 * The solid props big enough to hide a fighter (cars, vans, crates, not
 * posts), for the camera to look over. Fills `out` from the first `count` of
 * `boxes` (see `Props.solidBoxes`); returns how many there are.
 */
export function obstaclesIn(boxes: readonly PropBox[], count: number, out: Obstacle[]): number {
	let n = 0;
	for (let i = 0; i < count; i++) {
		const box = boxes[i];
		if (!box || Math.min(box.half.x, box.half.z) < 0.25) continue;
		let o = out[n];
		if (!o) {
			o = { x: 0, z: 0, yaw: 0, halfX: 0, halfZ: 0, top: 0 };
			out[n] = o;
		}
		const q = box.q;
		o.x = box.center.x;
		o.z = box.center.z;
		o.yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
		o.halfX = box.half.x;
		o.halfZ = box.half.z;
		o.top = box.center.y + box.half.y;
		const cut = box.cut;
		o.cut = cut && {
			x:
				cut.x * (1 - 2 * (q.y * q.y + q.z * q.z)) +
				cut.y * 2 * (q.x * q.y - q.w * q.z) +
				cut.z * 2 * (q.x * q.z + q.w * q.y),
			z:
				cut.x * 2 * (q.x * q.z - q.w * q.y) +
				cut.y * 2 * (q.y * q.z + q.w * q.x) +
				cut.z * (1 - 2 * (q.x * q.x + q.y * q.y)),
			d: cut.d,
		};
		n++;
	}
	return n;
}

/**
 * The same, from the street as it stands: what's solid in it, and any car or van let go of close to `at` that isn't
 * solid again yet (still on its way down, or with one of the fighters in it). `boxes` is scratch.
 */
export function streetObstacles(
	props: Readonly<Props> | null,
	at: Readonly<Vec3>,
	boxes: PropBox[],
	out: Obstacle[],
): number {
	if (!props) return 0;
	let n = props.solidBoxes(boxes);
	for (let i = 0; i < props.count; i++) {
		const half = props.half(i);
		if (Math.min(half.x, half.z) < CHASE.lid.from || !props.present(i) || props.heldBy(i) >= 0) continue;
		if (props.solid(i)) continue;
		const p = props.position(i);
		const v = props.velocity(i);
		if (Math.hypot(p.x - at.x, p.z - at.z) > CHASE.letGo.near) continue;
		if (Math.hypot(v.x, v.y, v.z) < CHASE.letGo.speed) props.box(i, boxes, n++);
	}
	return obstaclesIn(boxes, n, out);
}

/** Something held overhead: how high its underside is over its carrier's feet, and how far it reaches out from them (metres). */
export interface Overhead {
	under: number;
	reach: number;
}

/** What a fighter is holding up, or bending to lift, if it's big enough to hide them from above (see `CHASE.lid`). */
export function heldOver(f: Readonly<FighterState>, props: Readonly<Props> | null): Overhead | null {
	if (!props || f.holding < 0 || f.holdingPerson) return null;
	const half = props.half(f.holding);
	if (Math.min(half.x, half.z) < CHASE.lid.from) return null;
	// (As low as it comes: a car's wheels hang lower than the floor of it, which is what's on their hands.)
	const low = heldHigh(props.kind(f.holding), bodyScale(f.def)) - half.y;
	return { under: Math.min(2 * centreOffset(f.def), low), reach: Math.max(half.x, half.z) };
}

/** A super hurl, as the picture has it: the way they go (along the ground), whether it's the one followed who's thrown, and whether they've been let go of yet. */
export interface Hurl {
	x: number;
	z: number;
	thrown: boolean;
	flying: boolean;
}

/** The super hurl under way, from the start of the swing to the wall, if there is one (see `CHASE.hurl`). */
export function hurlOf(fighters: readonly Readonly<FighterState>[], follow: number): Hurl | null {
	for (const f of fighters) {
		const a = f.action;
		const flying = a.kind === "launched" && a.rocket === true;
		if (!flying && (a.kind !== "superHurl" || a.frame >= SUPER_HURL.release)) continue;
		return { x: a.dirX ?? 0, z: a.dirZ ?? 0, thrown: (f.index === follow) === flying, flying };
	}
	return null;
}

/**
 * The fight's camera, in one of two views.
 *
 * Side-on, it keeps both fighters in shot, for two people at one screen: see
 * `SideView`.
 *
 * In the chase view it stays with the first fighter: behind their back
 * (they face their opponent, so that is the far side of them from the
 * opponent), a little to one shoulder, looking past them, so pushing
 * forward is always toward the opponent. It never lets that fighter out of
 * the frame, and it never goes through a wall to do it: with a building
 * behind the player it comes in close and looks down over them instead
 * (see `sight`). Nothing is ever cut away or faded to make room for it.
 */
export class FightCamera {
	/** Follow the first fighter from behind, instead of the side-on view of both. */
	chase = false;
	/** That view, and whether it's the one there was a frame ago. */
	private readonly sideOn = new SideView();

	/** Something's being shown off the move list: the side-on view may come nearer for it. */
	set showing(on: boolean) {
		this.sideOn.comesTo = on ? SIDE.shown : SIDE.near;
	}
	private wasChase = false;
	/**
	 * Direction from the target to the camera, as a yaw angle (0 = camera on +z).
	 * The controls are worked out from this.
	 */
	yaw = 0;
	distance = 12;
	/** How far the camera looks down (radians). */
	pitch: number = CHASE.pitch;
	/** Where the picture is taken from, a turn as `yaw` is: over the chase view's shoulder, or wherever a wall leaves room. */
	private view = 0;
	/** Which shoulder that is (1 the right, −1 the left), and how far round to it (radians). */
	private side = 1;
	private over = 0;
	/** How far round to one side of `yaw` that is. */
	private get shoulder(): number {
		return angleDelta(this.yaw, this.view);
	}
	/** And further round, to see the opponent past the player's own back (radians, signed: see `CHASE.close.past`). */
	private past = 0;
	/** What it may not pass through (the city's standing walls), if anything. */
	sight: Sight | null = null;
	/** How far the walls round the block are from the middle of it (metres; for the view from the side). */
	edge = Number.POSITIVE_INFINITY;
	/** Room behind the player for the chase view (metres from their chest to the nearest wall behind, less a margin). */
	private arm = Number.POSITIVE_INFINITY;
	/** How cramped it is: 1 with all the room it wants, down to 0 at CHASE.nearest. */
	private roomy = 1;
	/** And past that: 0 at CHASE.overhead, up to 1 at CHASE.closest. */
	private tight = 0;
	/**
	 * The same two for how far down it looks. These go by the room there'd be at the tilt it would have with no wall there
	 * (`flat`), not by how far off it is now: it looked down for want of room low down, and then, for want of room up there
	 * (the next storey, a roof's edge), went on looking down with nothing in the way below.
	 */
	private level = 1;
	private steep = 0;
	private flat = 0;
	/** How much it is under a ceiling: 0 out in the open, 1 indoors (see CHASE.roofProbe). */
	private indoors = 0;
	/** What its fighter is holding up over their head, if it's big enough to be in the way (see `heldOver`): to be set before each `update`. */
	held: Overhead | null = null;
	/** How much it is under that (0 to 1), and the most it can look down and see them there (radians). */
	private lid = 0;
	private lidTilt = 0;
	/** The flight of stairs they're on, if they are (see `flightUnder`): to be set before each `update`. And the view they have there. */
	climbing: Flight | null = null;
	private readonly stairs = new StairView();
	get onStairs(): boolean {
		return this.stairs.on;
	}
	/** How much of the picture's width is that one's (0 to 1). */
	private stairing = 0;
	/** Where the picture was taken from a frame ago; and how far off where it should be it still is, coming to that place or away. */
	private readonly last: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly slip: Vec3 = { x: 0, y: 0, z: 0 };

	/** The super hurl under way, if there is one (see `hurlOf`): to be set before each `update`. */
	hurl: Hurl | null = null;
	/** The last of them; how much the picture is its own (0 to 1), how much of its narrow view that has, and seconds since it ended. */
	private readonly flight: Hurl = { x: 0, z: 1, thrown: false, flying: false };
	private hurling = 0;
	private zoom = 0;
	private since = 0;
	/** How wide a view the two of them take, from where it is (degrees, top to bottom). */
	private both = 0;
	/** Which way it looks, and how much of that is only to have its own fighter in the picture. */
	private readonly look: Look = { turn: 0, tilt: 0 };
	private readonly lean: Look = { turn: 0, tilt: 0 };
	/** Where its fighter was a frame ago. */
	private readonly was: Vec3 = { x: 0, y: 0, z: 0 };

	/** How much it is under a ceiling (0 out in the open, 1 indoors). */
	get under(): number {
		return this.chase ? this.indoors : this.sideOn.under;
	}
	/** Side-on: has this one (the first, or the second) been behind a wall for a moment, with nowhere they're both seen from? */
	hides(who: 0 | 1): boolean {
		return !this.chase && this.sideOn.hides(who);
	}
	/** How far over the player's chest the ceiling is (metres; the probe's length with none). */
	private headroom: number = CHASE.roofProbe;
	/** The turn that is straight behind the player (it holds the last one while the fighters are on top of each other). */
	private behind = 0;
	/** Where the picture is to be taken from (a turn, as `yaw` is), and is that somewhere else than it would like, for a wall's sake? */
	private bearing = 0;
	private walled = false;
	/** How far round that is from straight behind the player, for the controls (radians, signed: see CHASE.walls.forward). */
	private aside = 0;
	/** What `yaw` would be had it stayed behind the player (it swings as that does). */
	private straight = 0;
	/** How much of `yaw` is only the picture's having gone round for a wall's sake (radians, signed): the opponent is that far off straight ahead. */
	get round(): number {
		return this.chase ? angleDelta(this.straight, this.yaw) : angleDelta(this.sideOn.straight, this.sideOn.yaw);
	}
	/** Seconds since it last went over to somewhere else, and seconds there has been somewhere better by far. */
	private stayed = 0;
	private betterFor = 0;
	/** At each bearing: how far off it could sit (metres), how much of the opponent it has seen from there lately (0 to 1), and how far down it would have to look to see over a car (radians). The next to try. */
	private readonly rooms: number[] = new Array(CHASE.walls.bearings).fill(0);
	private readonly wide: number[] = new Array(CHASE.walls.bearings).fill(1);
	private readonly sees: number[] = new Array(CHASE.walls.bearings).fill(1);
	private readonly overs: number[] = new Array(CHASE.walls.bearings).fill(0);
	private probe = 0;
	/** Seconds the opponent has been behind the player (see CHASE.flip). */
	private flipped = 0;
	/** The camera's own field of view (degrees), as it was given: what it goes back to with room. */
	private fov = 0;
	private readonly chest: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly spot: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly beside: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly them: Vec3 = { x: 0, y: 0, z: 0 };
	readonly target: Vec3 = { x: 0, y: 1, z: 0 };
	private snapped = false;
	/** How near the chase view comes with all the room it wants (metres): less within striking range (see CHASE.close). */
	private least: number = CHASE.minDistance;
	/** How far it has come in for an exchange: 0 for the usual view, 1 for all of CHASE.close. */
	private closing = 0;
	/** A big hit: 0..1, pushes the camera in for a moment (see PUSH); and how much of that is in the picture yet. */
	private punchIn = 0;
	private pushed = 0;
	/** The same for knocking it along with whoever was hit: how hard and which way, and how far it has gone (metres). */
	private knocking = 0;
	private readonly way: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly knocked: Vec3 = { x: 0, y: 0, z: 0 };
	/** A knockout: 0..1 as the camera closes in and drifts round. */
	private ko = 0;
	private koOn = false;
	/** Extra turn and distance, on top of the framing (the sweep in at the start of a round, the drift round a knockout). */
	private turn = 0;
	private pullBack = 0;
	/** A sweep in just asked for, from this side (0: none): how much of it there's room for is still to be seen. */
	private sweep = 0;
	/** How many cuts it has in hand for getting out of being shut in (see CHASE.shut). */
	private cuts: number = CHASE.shut.spare;

	/** Jump straight to the ideal framing on the next update (after a restart, for instance). */
	snap(): void {
		this.snapped = false;
		this.sideOn.snap();
		this.punchIn = 0;
		this.pushed = 0;
		this.knocking = 0;
		Object.assign(this.knocked, { x: 0, y: 0, z: 0 });
		this.closing = 0;
		this.past = 0;
		this.ko = 0;
		this.koOn = false;
		this.turn = 0;
		this.pullBack = 0;
		this.sweep = 0;
		this.arm = Number.POSITIVE_INFINITY;
		this.roomy = 1;
		this.tight = 0;
		this.level = 1;
		this.steep = 0;
		this.indoors = 0;
		this.lid = 0;
		this.stairs.stop();
		Object.assign(this.slip, { x: 0, y: 0, z: 0 });
		this.headroom = CHASE.roofProbe;
		this.aside = 0;
		this.side = 1;
		this.walled = false;
		this.stayed = CHASE.walls.hold;
		this.betterFor = 0;
		this.flipped = 0;
		this.hurling = 0;
		this.zoom = 0;
	}

	/** A big hit just landed (strength 0..1): push in for a moment. Never so far that anyone leaves the frame. See PUSH. */
	punch(strength: number): void {
		this.punchIn = Math.min(1, Math.max(this.punchIn, strength));
	}

	/** And it has let go of whoever it hit: the camera is knocked along the way they went (a unit vector, or shorter). */
	knock(strength: number, way: Readonly<Vec3>): void {
		if (strength < this.knocking) return;
		this.knocking = Math.min(1, strength);
		Object.assign(this.way, way);
	}

	/** Someone's been knocked out (or is back up): close in and drift round them. */
	knockout(on: boolean): void {
		this.koOn = on;
	}

	/** The start of a round: come in from further out and to one side, settling as the round is announced (see SWEEP). */
	sweepIn(side = 1): void {
		this.sweep = side < 0 ? -1 : 1;
	}

	/**
	 * @param a The first fighter: the one the chase view stays with.
	 * @param points Feet and head of every fighter, the first fighter's first, already interpolated.
	 * @param obstacles What might stand between the chase view and its fighter (the first `count` of them).
	 */
	update(
		camera: PerspectiveCamera,
		a: Vec3,
		b: Vec3,
		points: readonly Vec3[],
		dt: number,
		obstacles: readonly Obstacle[] = [],
		count = obstacles.length,
	): void {
		if (this.fov === 0) this.fov = camera.fov;
		// (Changed over from the one view to the other: straight to where that should be, by a sweep in if there's to be one.)
		if (this.chase !== this.wasChase) {
			const { sweep } = this;
			this.snap();
			this.sweep = sweep;
			this.wasChase = this.chase;
		}
		if (!this.chase) {
			this.fromTheSide(camera, a, b, points, dt, obstacles, count);
			return;
		}
		this.opens(camera);
		const fresh = !this.snapped;
		// On a flight of stairs it has a view of its own, and goes on from there as they come off it.
		const { stairs, last } = this;
		Object.assign(last, { x: camera.position.x, y: camera.position.y, z: camera.position.z });
		const climbed = stairs.on;
		stairs.update(fresh || this.hurl ? null : this.climbing, a, b, last, this.sight, dt);
		if (climbed && !stairs.on) this.goOnFrom(last, a);
		this.stairing += ((stairs.on ? 1 : 0) - this.stairing) * (stairs.cut ? 1 : ease(STAIR_VIEW.goes, dt));
		const dx = b.x - a.x;
		const dz = b.z - a.z;
		const sep = Math.hypot(dx, dz);

		// Within striking range, in close and further round; drawing back out as they part.
		const close = CHASE.close;
		const inRange = smooth(clamp((close.far - Math.hypot(sep, b.y - a.y)) / (close.far - close.near), 0, 1));
		if (!this.snapped) this.closing = inRange;
		this.closing += (inRange - this.closing) * ease(inRange > this.closing ? close.into : close.outOf, dt);
		const closing = this.closing;
		const wide = 2 * Math.tan((this.fov * Math.PI) / 360) * camera.aspect;
		this.least = lerp(CHASE.minDistance, clamp(close.across / wide, close.minDistance, CHASE.minDistance), closing);
		const level = lerp(CHASE.pitch, close.pitch, closing);
		// Behind the player, on the far side of them from the opponent; or as near to that as there's room for.
		if (sep > CHASE.holdWithin) this.behind = Math.atan2(-dx, -dz);
		// (In a super hurl, behind whoever's thrown, along the way they go. Thrown themself, the controls keep to the usual.)
		const h = CHASE.hurl;
		const hurled = this.forHurl(sep, dt);
		const shot = this.hurling;
		const chasing = hurled && this.flight.thrown && this.flight.flying;
		const flight = Math.atan2(-this.flight.x, -this.flight.z);
		if (hurled && !this.flight.thrown) this.behind = flight;
		const back = hurled ? flight : this.behind;
		this.least = lerp(this.least, this.flight.thrown ? h.thrown : h.thrower, shot);
		const shoulder = hurled
			? h.shoulder
			: lerp(CHASE.shoulder * clamp(1 - (sep - 4) / 16, 0.4, 1), close.shoulder, closing);
		// (Under a ceiling or not: that changes what it asks of the room round the player.)
		this.underRoof(a, dt, chasing);
		// An opponent up on a roof, or down in the street: tilt toward them.
		const rise = Math.atan2(b.y - a.y, Math.max(sep, 4)) * (1 - shot);
		let wantPitch = clamp(lerp(level, h.pitch, shot) - rise * CHASE.tilt, CHASE.minPitch, CHASE.maxPitch);
		if (!this.snapped) this.over = shoulder;
		const wider = (shoulder - this.over) * ease(3, dt);
		this.over += wider;
		let wantView: number;
		if (chasing) {
			// (After someone flying, there's the hole they've made and nowhere else.)
			const off = angleDelta(back, this.view);
			if (Math.abs(off) > 0.05) this.side = Math.sign(off);
			wantView = back + this.side * this.over;
			this.bearing = wantView;
			this.walled = false;
		} else wantView = this.roundWalls(a, b, back, this.over, wantPitch, obstacles, count, dt);
		// (Coming in for an exchange, or drawing back out of one, it goes round to the side as it does.)
		if (!this.walled) this.view += this.side * wider;
		// (Well round to one side of them, forward goes with the picture; over a shoulder, it's to the opponent.)
		const round = angleDelta(back, wantView);
		this.aside = round * smooth(clamp((Math.abs(round) - this.over) / CHASE.walls.forward, 0, 1));
		const wantYaw = stairs.on ? stairs.round(a) : this.behind + (back === this.behind ? this.aside : 0);
		const turnRate = lerp(CHASE.turn * clamp(sep / 3, 0.3, 1), h.turn, shot);
		// (Seen past the player's own back, as the picture has them.)
		const swing = angleDelta(this.view, wantView);
		const wantPast =
			this.snapped && !hurled ? this.behindBack(camera.position, a, b, swing) * close.past * closing * this.roomy : 0;
		// A car in the way: look down over it.
		const reach = Math.cos(this.pitch) * this.distance + CHASE.maxLead;
		// (Whatever's in the way of someone flying is on its way out of it.)
		const over = chasing ? 0 : pitchOver(a, obstacles, count, this.view, reach, CHASE);
		wantPitch = Math.max(wantPitch, over);
		// A wall close behind: from above, the more steeply the less room there is. (Not under a
		// ceiling: there is no above, so it stays low and comes in over the shoulder.)
		// (With all the room it wants, this changes nothing: an opponent above is still looked up at.)
		// (Nor for a super hurl: it's to look along the flight.)
		this.underLid(a, points[1], dt);
		const low = Math.max(this.indoors, this.lid, shot);
		const open = 1 - low;
		this.flat = wantPitch;
		wantPitch = Math.max(
			wantPitch,
			wantPitch +
				((CHASE.crampedPitch - wantPitch) * (1 - this.level) +
					(CHASE.overheadPitch - CHASE.crampedPitch) * this.steep) *
					open,
		);
		const under = Math.max(this.indoors, shot);
		if (under > 0) {
			const indoor = this.lowUnder(wantPitch, Math.max(CHASE.closest, Math.min(this.distance, this.arm)));
			wantPitch += (indoor - wantPitch) * under;
		}
		// (With a car over their head it stays down where it can see them under it, whatever else is in the way.)
		wantPitch += (Math.min(wantPitch, this.lidTilt) - wantPitch) * this.lid;
		// Look a little past the player (less, up close); at a knockout, at the middle of it all.
		// (Right in on top of them, it looks at them and nothing else. Indoors, it still looks past them.)
		const roomy = this.roomy + (1 - this.roomy) * low * 0.6;
		const near =
			Math.min(sep * lerp(CHASE.lead, close.lead, closing), CHASE.maxLead) *
			(0.25 + 0.75 * roomy) *
			(1 - this.tight * (1 - low));
		const down = this.ko * (1 - shot);
		const lead = near + (sep / 2 - near) * down;
		const lift = 1.3 + clamp((b.y - a.y) * 0.2, -0.8, 2) * (1 - down) + ((b.y - a.y) / 2) * down;
		const ux = sep > 1e-3 ? dx / sep : 0;
		const uz = sep > 1e-3 ? dz / sep : 0;
		// (Brought in close, not so far on along a flight either: it would sit on top of them.)
		const on = CHASE.hurl.lead * (0.25 + 0.75 * this.roomy);
		const wantTarget = {
			x: a.x + lerp(ux * lead, this.flight.x * on, shot),
			y: a.y + lerp(lift, CHASE.hurl.lift, shot),
			z: a.z + lerp(uz * lead, this.flight.z * on, shot),
		};
		const speed = dt > 0 ? Math.hypot(a.x - this.was.x, a.y - this.was.y, a.z - this.was.z) / dt : 0;
		Object.assign(this.was, { x: a.x, y: a.y, z: a.z });

		if (!this.snapped) {
			this.yaw = wantYaw;
			this.straight = this.behind;
			this.view = wantView;
			this.pitch = wantPitch;
			Object.assign(this.target, wantTarget);
		} else {
			// The opponent suddenly behind the player: a beat before it swings round after them.
			this.flipped = Math.abs(angleDelta(this.yaw, this.behind)) > CHASE.flip ? this.flipped + dt : 0;
			const waiting = shot < 0.5 && this.flipped > 0 && this.flipped < CHASE.delay;
			// (It only hurries for something: the opponent near, and gone round behind the player or out of the picture; a wall
			// hard up against it; a super hurl. From one shoulder to the other, or along to where there's more room, it doesn't.)
			const round = Math.abs(angleDelta(this.behind, this.view));
			const off = smooth(clamp((Math.abs(round - this.over) - 0.5) / 0.7, 0, 1));
			const by = 1 - smooth(clamp((sep - CHASE.hurry[0]) / (CHASE.hurry[1] - CHASE.hurry[0]), 0, 1));
			const hurry = Math.max(Math.max(off, this.misses(camera, b) ? 1 : 0) * by, this.tight, shot, stairs.on ? 1 : 0);
			const most = lerp(CHASE.easyTurn, CHASE.maxTurn, hurry) * dt;
			const turned = (off: number) => (waiting ? 0 : clamp(off * ease(turnRate, dt), -most, most));
			this.yaw += stairs.cut ? angleDelta(this.yaw, wantYaw) : turned(angleDelta(this.yaw, wantYaw));
			this.straight += turned(angleDelta(this.straight, this.behind));
			const went = turned(angleDelta(this.view, wantView));
			this.view += went;
			// (Both together no faster than that, or a step round their back made a whip of an ordinary turn.)
			const past = clamp((wantPast - this.past) * ease(close.round, dt), -most, most);
			this.past += went * past > 0 ? Math.sign(past) * Math.min(Math.abs(past), most - Math.abs(went)) : past;
			// (Up smartly to keep the fighter in sight, back down gently; but down smartly under a ceiling.)
			const down = 2 + 6 * Math.max(this.indoors, this.lid);
			this.pitch += (wantPitch - this.pitch) * ease(wantPitch > this.pitch ? 6 : down, dt);
			const t = ease(8 + CHASE.hurl.keep * speed * shot, dt);
			this.target.x += (wantTarget.x - this.target.x) * t;
			this.target.y += (wantTarget.y - this.target.y) * t;
			this.target.z += (wantTarget.z - this.target.z) * t;
		}
		const pitch = this.pitch;
		// Where the picture is taken from (the controls keep to the plain `yaw`).
		const from = this.view + this.past;

		// Distance is worked out for where the camera actually points, not where
		// it is heading, so a lagging turn can never push a fighter out of shot.
		const vfov = (camera.fov * Math.PI) / 180;
		const tanV = Math.tan(vfov / 2);
		const tanH = tanV * camera.aspect;
		// (Not when it's down the hole of a super hurl: it would only lose sight of them.)
		this.dramatise(dt, this.flight.thrown ? 1 : 1 - shot);
		const ko = this.ko * (1 - shot);
		const fill = FRAME.comfort + (FRAME.hard - 0.04 - FRAME.comfort) * ko;
		// (A knockout is seen from as near as from the usual view, and no nearer for being in close already.)
		const nearest = lerp(this.least, CHASE.minDistance * 0.7, ko);
		// (It stays near its fighter, except to show a knockout.)
		const farthest = lerp(CHASE.maxDistance + (FRAME.farthest - CHASE.maxDistance) * ko, nearest, shot);
		const fits = (all: readonly Vec3[], fill: number) => distanceToFit(this.target, all, tanH, tanV, fill, pitch, from);
		const comfort = clamp(fits(points, fill), nearest, farthest);
		const everyone = fits(points, FRAME.hard);
		// Its own fighter it never loses, however far that takes it.
		const mine = fits(points.slice(0, 2), FRAME.hard);
		const hard = Math.max(clamp(everyone, nearest, farthest), clamp(mine, nearest, FRAME.farthest));
		if (!this.snapped) {
			this.distance = comfort;
			this.snapped = true;
		} else {
			// Pull out quickly, push in slowly, and never closer than keeps everyone in frame.
			const inRate = 1.5 + 2 * this.ko;
			this.distance += (comfort - this.distance) * ease(comfort > this.distance ? 6 : inRate, dt);
		}
		this.distance = Math.max(this.distance, hard);
		if (this.sweep !== 0) {
			const share = this.sweepRoom(a, b, this.sweep, from, pitch, obstacles, count);
			this.turn = SWEEP.turn * share;
			this.pullBack = SWEEP.out * Math.abs(share);
			this.sweep = 0;
		}

		// The extra turn and distance only move the picture: `yaw` (which the controls
		// are worked out from) stays the plain view.
		let far = this.distance * (1 + this.pullBack);
		// (Nearer still for a moment at a heavy blow, as far as keeps everyone in the frame that was.)
		if (this.pushed > 1e-3) far = Math.max(far * (1 - PUSH.in * this.pushed), Math.min(far, everyone));
		const view = from + this.turn;
		// The way from what it looks at back to where it sits.
		let bx = Math.sin(view) * Math.cos(pitch);
		let by = Math.sin(pitch);
		let bz = Math.cos(view) * Math.cos(pitch);
		// What it looks at: a point a little past the player; but brought in close by a wall, the player
		// (looking past them from right behind their head would lose them off the bottom of the picture).
		let lx = this.target.x;
		let ly = this.target.y;
		let lz = this.target.z;
		// How much of where it sits is by the room there is indoors: straight back from them (see `room`).
		let inside = 0;
		if (this.sight) {
			const wanted = far;
			far = this.within(a, far, view, bx, by, bz, dt);
			// Shut in, right up against its own fighter: from the start again, wherever that puts it.
			const c = CHASE.shut;
			this.cuts = Math.min(c.spare, this.cuts + dt / c.hold);
			if (
				!fresh &&
				this.indoors > 0.5 &&
				far < c.room &&
				this.cuts >= 1 &&
				this.rooms.some((r) => r >= c.least) &&
				!stairs.on &&
				!climbed &&
				shot < 0.5
			) {
				this.cuts--;
				this.snap();
				this.update(camera, a, b, points, 0, obstacles, count);
				return;
			}
			this.opens(camera);
			// Brought in by a wall all at once (swung round into one), it's up over its fighter and seeing wide in
			// the same frame: come in at the old, low tilt, it lost them off the top and bottom of the picture
			// until the tilt caught up. (Its tilt and width were worked out before it found the wall.)
			// (From no more than the tilt it would have with room: from the one it has, already up for want of it, it went
			// up again by as much every frame.)
			const up =
				fresh && this.indoors > 0.5
					? this.lowUnder(this.flat, Math.max(CHASE.closest, far))
					: this.cramped(Math.min(this.pitch, this.flat));
			if (up > this.pitch + 0.01) {
				this.pitch = up;
				bx = Math.sin(view) * Math.cos(up);
				by = Math.sin(up);
				bz = Math.cos(view) * Math.cos(up);
				far = this.within(a, wanted, view, bx, by, bz, 0);
				this.opens(camera);
			}
			// (Indoors it is low, behind their shoulder, not over their head: it can look on past them.)
			const share = Math.max(
				clamp((this.arm - CHASE.closest) / (this.least - CHASE.closest), 0, 1),
				CHASE.indoorLook * Math.max(this.indoors, this.lid) * (1 - shot),
			);
			lx = this.chest.x + (lx - this.chest.x) * share;
			ly = this.chest.y + (ly - this.chest.y) * share;
			lz = this.chest.z + (lz - this.chest.z) * share;
			inside = this.indoors * (1 - shot);
		} else {
			this.arm = Number.POSITIVE_INFINITY;
			this.roomy = 1;
			this.tight = 0;
			this.level = 1;
			this.steep = 0;
			this.indoors = 0;
			this.headroom = CHASE.roofProbe;
		}
		// Knocked along with a heavy blow: what it looks at and where it sits alike.
		lx += this.knocked.x;
		ly += this.knocked.y;
		lz += this.knocked.z;
		const eye = camera.position;
		const { chest, knocked } = this;
		eye.set(
			lerp(lx, chest.x + knocked.x, inside) + bx * far,
			lerp(ly, chest.y + knocked.y, inside) + by * far,
			lerp(lz, chest.z + knocked.z, inside) + bz * far,
		);
		if (stairs.on) {
			eye.set(stairs.eye.x + knocked.x, stairs.eye.y + knocked.y, stairs.eye.z + knocked.z);
			lx = stairs.look.x + knocked.x;
			ly = stairs.look.y + knocked.y;
			lz = stairs.look.z + knocked.z;
		} else if (climbed || this.slip.x !== 0 || this.slip.y !== 0 || this.slip.z !== 0) {
			// (Off them again, it comes over to where it should be from where it was.)
			const { slip } = this;
			if (climbed) Object.assign(slip, { x: last.x - eye.x, y: last.y - eye.y, z: last.z - eye.z });
			const left = Math.exp(-STAIR_VIEW.goes * dt);
			slip.x *= left;
			slip.y *= left;
			slip.z *= left;
			const at = { x: eye.x + slip.x, y: eye.y + slip.y, z: eye.z + slip.z };
			if (Math.hypot(slip.x, slip.y, slip.z) < 0.01 || (this.sight?.(this.chest, at) ?? 1) < 1)
				Object.assign(slip, { x: 0, y: 0, z: 0 });
			else eye.set(at.x, at.y, at.z);
		}
		// Now that it's where there's room for it: whatever it still takes for its own fighter to be in the picture, head
		// and feet, is done by turning it where it stands. (And for whoever they've hurled, as far as leaves them in it.)
		const look = this.look;
		look.turn = Math.atan2(lx - eye.x, lz - eye.z);
		look.tilt = Math.atan2(ly - eye.y, Math.hypot(lx - eye.x, lz - eye.z));
		const tall = Math.tan((camera.fov * Math.PI) / 360) * CHASE.keep;
		const across = tall * camera.aspect;
		const { turn, tilt } = look;
		if (this.hurling > 0 && !this.flight.thrown) {
			const need = takeIn(look, eye, points, across, tall);
			this.both = (Math.atan(Math.max(need.tall, need.across / camera.aspect) / CHASE.keep) * 360) / Math.PI;
			look.turn = turn + angleDelta(turn, look.turn) * this.hurling;
			look.tilt = lerp(tilt, look.tilt, this.hurling);
		}
		takeIn(look, eye, points.slice(0, 2), across, tall);
		const c = CHASE.squeezed;
		const lean = this.lean;
		const free = 1 / Math.max(this.tight, 1e-6);
		const most = fresh ? Number.POSITIVE_INFINITY : c.turn * dt * free;
		const leant = (want: number, was: number, edge: number) =>
			clamp(clamp(want, -edge * c.within * free, edge * c.within * free), was - most, was + most);
		lean.turn = leant(angleDelta(turn, look.turn), lean.turn, Math.atan(across));
		lean.tilt = leant(look.tilt - tilt, lean.tilt, Math.atan(tall));
		look.turn = turn + lean.turn;
		look.tilt = clamp(tilt + lean.tilt, -1.5, 1.5);
		const flat = Math.cos(look.tilt);
		camera.lookAt(eye.x + Math.sin(look.turn) * flat, eye.y + Math.sin(look.tilt), eye.z + Math.cos(look.turn) * flat);
	}

	/** Off a flight of stairs: over their shoulder, or wherever there's room, from where that view of them was. */
	private goOnFrom(eye: Readonly<Vec3>, a: Readonly<Vec3>): void {
		const [x, y, z] = [eye.x - a.x, eye.y - a.y - 1.3, eye.z - a.z];
		const off = Math.max(Math.hypot(x, y, z), 0.1);
		this.view = this.bearing = Math.atan2(x, z);
		this.pitch = clamp(Math.asin(y / off), CHASE.indoorMinPitch, CHASE.maxPitch);
		this.arm = off;
		this.past = 0;
		this.walled = true;
		this.stayed = 0;
		this.betterFor = 0;
	}

	/** What heavy blows, a knockout and the start of a round do to the picture, a frame further on: `turning` is how much of a knockout's drift round there's to be. */
	private dramatise(dt: number, turning: number): void {
		// A push at a heavy blow is gone in a fraction of a second; a knockout holds the camera closer.
		this.pushed += (this.punchIn - this.pushed) * ease(PUSH.rise, dt);
		this.punchIn *= Math.exp(-PUSH.fall * dt);
		const along = PUSH.along * this.knocking;
		const went = this.knocked;
		went.x += (this.way.x * along - went.x) * ease(PUSH.rise, dt);
		went.y += (this.way.y * along - went.y) * ease(PUSH.rise, dt);
		went.z += (this.way.z * along - went.z) * ease(PUSH.rise, dt);
		this.knocking *= Math.exp(-PUSH.fall * dt);
		this.ko += ((this.koOn ? 1 : 0) - this.ko) * ease(2.2, dt);
		if (this.koOn) this.turn += 0.16 * dt * turning;
		else this.turn *= Math.exp(-SWEEP.settle * dt);
		this.pullBack *= Math.exp(-SWEEP.settle * dt);
	}

	/** The side-on view (see `SideView`), with all that the fight adds to it for a moment. */
	private fromTheSide(
		camera: PerspectiveCamera,
		a: Vec3,
		b: Vec3,
		points: readonly Vec3[],
		dt: number,
		obstacles: readonly Obstacle[],
		count: number,
	): void {
		const view = this.sideOn;
		view.sight = this.sight;
		view.edge = this.edge;
		view.fov = this.fov;
		this.dramatise(dt, 1);
		const place = (dt: number) => {
			const drama: Drama = {
				push: PUSH.in * this.pushed,
				along: this.knocked,
				ko: this.ko,
				turn: this.turn,
				out: this.pullBack,
			};
			view.update(camera, a, b, points, dt, obstacles, count, drama);
		};
		place(dt);
		if (this.sweep !== 0) {
			// (It's where it's going to be: now, how far round and further out it can come in from.)
			const share = view.sweepRoom(a, b, this.sweep, SWEEP);
			this.turn = SWEEP.turn * share;
			this.pullBack = SWEEP.out * Math.abs(share);
			this.sweep = 0;
			place(0);
		}
		this.yaw = view.yaw;
		this.pitch = view.pitch;
		this.distance = view.distance;
		Object.assign(this.target, view.target);
	}

	/** How wide it sees: brought in close by walls, wider (so there's still a fight in the picture, not a shoulder); after someone it has hurled, narrower. */
	private opens(camera: PerspectiveCamera): void {
		const wide = this.fov + (CHASE.wideFov - this.fov) * (1 - this.roomy);
		const narrow = Math.min(wide, Math.max(CHASE.hurl.fov, this.both));
		const fov = lerp(lerp(wide, narrow, this.zoom), STAIR_VIEW.fov, this.stairing);
		if (Math.abs(fov - camera.fov) < 0.01) return;
		camera.fov = fov;
		camera.updateProjectionMatrix();
	}

	/** The super hurl's own picture (see `CHASE.hurl`): is it to be had, and how much of it is there? With the two of them `apart` metres. */
	private forHurl(apart: number, dt: number): boolean {
		const c = CHASE.hurl;
		if (this.hurl) {
			Object.assign(this.flight, this.hurl);
			this.since = 0;
		} else this.since += dt;
		// (Knocked out on the wall, they're seen lying there till the round's over.)
		const on = this.hurl !== null || (this.hurling > 0.5 && (this.koOn || this.since < c.after));
		this.hurling += ((on ? 1 : 0) - this.hurling) * ease(on ? c.in : c.out, dt);
		if (!on && this.hurling < 0.001) this.hurling = 0;
		const [from, to] = c.zoom as [number, number];
		const far = on && this.flight.flying && !this.flight.thrown ? smooth(clamp((apart - from) / (to - from), 0, 1)) : 0;
		this.zoom += (far - this.zoom) * ease(far > this.zoom ? c.in : c.out, dt);
		return on;
	}

	/**
	 * Where the picture should be taken from (a turn, as `yaw` is): over the player's shoulder, `shoulder` round from
	 * straight `behind` them, or with walls in the way of that, the best place there is (see CHASE.walls). `tilt` is how
	 * far down it would look with nothing in the way.
	 */
	private roundWalls(
		a: Vec3,
		b: Vec3,
		behind: number,
		shoulder: number,
		tilt: number,
		obstacles: readonly Obstacle[],
		count: number,
		dt: number,
	): number {
		const sight = this.sight;
		const c = CHASE.walls;
		if (sight) this.feelOut(sight, a, b, tilt, obstacles, count);
		// Over the left shoulder will do as well as over the right, in close; further off, rather the right.
		const left = c.left * (1 - this.closing);
		const enough = lerp(c.enough, c.indoors, this.indoors);
		/** What's wrong with a bearing, in radians: how much further round it would go for one with nothing wrong with it. */
		const wrong = (at: number): number => {
			const round = angleDelta(behind, at);
			const off = Math.min(Math.abs(round - shoulder), Math.abs(round + shoulder) + left);
			if (!sight) return off;
			// (Indoors they're as wide as it needs already.)
			const room = this.felt(this.rooms, at, this.indoors <= 0.5);
			const over = this.felt(this.overs, at, false);
			return (
				off +
				this.indoors * (c.none * clamp(1 - room / c.some, 0, 1) + c.door * (1 - this.felt(this.wide, at, false))) +
				c.beyond * Math.max(0, Math.abs(round) - c.most) +
				c.worth * clamp(1 - room / enough, 0, 1) ** 2 +
				c.more * clamp(1 - room / this.least, 0, 1) * (1 - this.indoors) +
				c.sight * (1 - this.felt(this.sees, at, false)) +
				c.car * clamp((over - CHASE.lookOver) / (CHASE.maxPitch - CHASE.lookOver), 0, 1)
			);
		};
		/** And with how far it is to go there. */
		const cost = (at: number) => wrong(at) + c.go * Math.abs(angleDelta(this.view, at));
		// Over a shoulder, it goes along with that wherever that goes; and it's the one that's nearer.
		if (!this.snapped || !this.walled) {
			const [on, other] = [behind + this.side * shoulder, behind - this.side * shoulder];
			if (this.snapped && cost(other) < cost(on) - c.change) this.side = -this.side;
			this.bearing = behind + this.side * shoulder;
		}
		// The best there is, and the best close to where it is.
		let here = this.bearing;
		let stay = cost(here);
		let best = here;
		let least = stay;
		const steps = sight ? 2 * c.bearings : 0;
		for (let i = -2; i < steps; i++) {
			const at = i < 0 ? behind + (i < -1 ? shoulder : -shoulder) : (i * 2 * Math.PI) / steps;
			const costs = cost(at);
			if (costs < least) {
				least = costs;
				best = at;
			}
			const away = Math.abs(angleDelta(this.bearing, at));
			if (away <= c.near && costs + c.move * away < stay) {
				stay = costs + c.move * away;
				here = at;
			}
		}
		this.stayed += dt;
		this.betterFor = least < stay - c.better ? this.betterFor + dt : 0;
		if (!this.snapped || (this.betterFor >= c.sure && this.stayed >= c.hold)) {
			here = best;
			this.stayed = 0;
			this.betterFor = 0;
		}
		this.bearing = here;
		const round = angleDelta(behind, here);
		this.walled = Math.abs(Math.abs(round) - shoulder) > 1e-6;
		if (Math.abs(round) > 1e-6) this.side = Math.sign(round);
		return here;
	}

	/** How much room there is round the player, and what's to be seen from there: some of the bearings each frame, all of them to begin with. */
	private feelOut(sight: Sight, a: Vec3, b: Vec3, tilt: number, obstacles: readonly Obstacle[], count: number): void {
		const { bearings, probes } = CHASE.walls;
		const chest = this.chest;
		chest.x = a.x;
		chest.y = a.y + 1.3;
		chest.z = a.z;
		const them = this.them;
		them.x = b.x;
		them.y = b.y + 1.3;
		them.z = b.z;
		const reach = CHASE.minDistance + CHASE.margin;
		const inside = this.indoors > 0.5;
		if (inside) tilt = this.lowUnder(tilt, CHASE.walls.indoors);
		for (let i = this.snapped ? (inside ? probes / 2 : probes) : bearings; i > 0; i--) {
			const k = this.probe;
			this.probe = (k + 1) % bearings;
			const at = (k * 2 * Math.PI) / bearings;
			const x = Math.sin(at) * Math.cos(tilt);
			const y = Math.sin(tilt);
			const z = Math.cos(at) * Math.cos(tilt);
			const spot = this.spot;
			let room: number;
			if (inside) {
				// (By the very measure it will go by there. By a line on its own there was room where there turned out to be
				// none, and it stood there for seconds on end, right up against their chest.)
				room = Math.min(this.room(a, reach, x, y, z), CHASE.minDistance);
				this.wide[k] = this.broad(room, x, y, z);
			} else {
				spot.x = chest.x + x * reach;
				spot.y = chest.y + y * reach;
				spot.z = chest.z + z * reach;
				room = Math.max(0.3, sight(chest, spot) * reach - CHASE.margin);
				this.wide[k] = 1;
			}
			this.rooms[k] = room;
			spot.x = chest.x + x * room;
			spot.y = chest.y + y * room;
			spot.z = chest.z + z * room;
			const seen = sight(spot, them) >= 1 ? 1 : 0;
			this.sees[k] = this.snapped ? lerp(this.sees[k] ?? seen, seen, 0.5) : seen;
			this.overs[k] = pitchOver(
				a,
				obstacles,
				count,
				at,
				Math.cos(tilt) * Math.min(room, this.least) + CHASE.maxLead,
				CHASE,
			);
		}
	}

	/** Something felt out at each bearing (see `feelOut`), at one of any: between the two it lies between; and `least`, no more than at the ones beside those. */
	private felt(all: readonly number[], at: number, least: boolean): number {
		const n = all.length;
		const turn = at / (2 * Math.PI);
		const u = (turn - Math.floor(turn)) * n;
		const i = Math.floor(u) % n;
		const j = (i + 1) % n;
		const [p, q] = [all[i] as number, all[j] as number];
		if (!least) return lerp(p, q, u - Math.floor(u));
		const [o, r] = [all[(i + n - 1) % n] as number, all[(j + 1) % n] as number];
		return lerp(Math.min(o, p, q), Math.min(p, q, r), u - Math.floor(u));
	}

	/** Is the opponent (at `b`) off the side of the picture, as the camera last was? */
	private misses(camera: PerspectiveCamera, b: Readonly<Vec3>): boolean {
		const eye = camera.position;
		const to = Math.atan2(b.x - eye.x, b.z - eye.z);
		return Math.abs(angleDelta(this.look.turn, to)) > Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
	}

	/**
	 * How much the player's own back covers the opponent, seen from `eye`: 0 not at all, up to 1, and signed for the
	 * way round that shows more of them soonest. With a `swing` round them still to go (radians), that's the way it's
	 * swinging: over their back and on, not back the way it came.
	 */
	private behindBack(eye: Readonly<Vec3>, a: Readonly<Vec3>, b: Readonly<Vec3>, swing: number): number {
		const c = CHASE.close;
		const sep = Math.hypot(b.x - a.x, b.z - a.z);
		const far = Math.hypot(eye.x - a.x, eye.z - a.z);
		if (sep < 0.2 || far < 0.2 || Math.abs(b.y - a.y) > 1.4) return 0;
		// How far round from straight behind them the picture is really taken from.
		const round = angleDelta(Math.atan2(a.x - b.x, a.z - b.z), Math.atan2(eye.x - a.x, eye.z - a.z));
		// (The opponent on this side of them: it's their back that's seen, and nothing's in front of it.)
		if (Math.cos(round) < 0) return 0;
		const off = (sep * Math.abs(Math.sin(round)) * far) / (far + sep * Math.cos(round));
		const covered = 1 - smooth(clamp((off - c.hidden) / (c.clear - c.hidden), 0, 1));
		if (Math.abs(swing) > c.swinging) return covered * Math.sign(swing);
		// (Going one way round already, it goes on that way: it doesn't dither about the middle.)
		const way = Math.abs(this.past) > 0.03 && Math.abs(round) < 0.2 ? Math.sign(this.past) : round < 0 ? -1 : 1;
		return covered * way;
	}

	/**
	 * Is there a ceiling over the player (a floor slab, a roof)? Eases `indoors`
	 * toward 1 if so, and keeps `headroom`, how far over their chest it is. (Not while they're `flying` through a building.)
	 */
	private underRoof(a: Vec3, dt: number, flying: boolean): void {
		const sight = this.sight;
		let want = 0;
		let headroom: number = CHASE.roofProbe;
		if (sight) {
			const chest = this.chest;
			chest.x = a.x;
			chest.y = a.y + 1.3;
			chest.z = a.z;
			const up = this.spot;
			up.x = a.x;
			up.y = chest.y + CHASE.roofProbe;
			up.z = a.z;
			const clear = flying ? 1 : sight(chest, up, true);
			if (clear < 1) {
				want = 1;
				headroom = clear * CHASE.roofProbe;
			}
		}
		this.headroom = headroom;
		if (!this.snapped) this.indoors = want;
		this.indoors += (want - this.indoors) * ease(want > this.indoors ? CHASE.indoorIn : CHASE.indoorOut, dt);
	}

	/**
	 * Something big held up over the player (at `a`, their head at `head`): eases `lid` toward 1 if so, and keeps
	 * `lidTilt`, how far down it can look from where it is and see the whole of them under the edge of it.
	 */
	private underLid(a: Readonly<Vec3>, head: Readonly<Vec3> | undefined, dt: number): void {
		const held = this.held;
		const c = CHASE.lid;
		if (held) {
			const top = head ? head.y - a.y : 1.8;
			const back = Math.min(this.distance, this.arm);
			// As high as sees the top of their head under the edge on the camera's side: or, nearer than that edge, under it all.
			const edge = top + ((held.under + 0.05 - top) * back) / held.reach;
			const high = back < held.reach + c.gap ? held.under - c.gap : edge;
			this.lidTilt = Math.asin(clamp((a.y + high - this.target.y) / Math.max(back, 0.5), -0.05, 0.5));
		}
		if (!this.snapped) this.lid = held ? 1 : 0;
		this.lid += ((held ? 1 : 0) - this.lid) * ease(held ? c.on : c.off, dt);
	}

	/**
	 * The least tilt for how cramped it is (out of doors: under a ceiling there's no above to look down from).
	 * The same as `update` asks of it, from `pitch` up.
	 */
	private cramped(pitch: number): number {
		const open = 1 - Math.max(this.indoors, this.lid, this.hurling);
		const up =
			((CHASE.crampedPitch - pitch) * (1 - this.level) + (CHASE.overheadPitch - CHASE.crampedPitch) * this.steep) *
			open;
		return Math.min(CHASE.maxPitch + (CHASE.overheadPitch - CHASE.maxPitch) * this.steep, pitch + Math.max(0, up));
	}

	/**
	 * How much of a sweep in there's room for (a share of it, signed for the
	 * side): the most of `SWEEP.shares`, from the side asked for if it will do
	 * and otherwise from the other, that keeps clear of walls the whole way in,
	 * has no car to look down over, and has the opponent (at `b`) in sight
	 * throughout; or out of sight for some of it, if there's no such sweep.
	 */
	private sweepRoom(
		a: Vec3,
		b: Vec3,
		side: number,
		from: number,
		pitch: number,
		obstacles: readonly Obstacle[],
		count: number,
	): number {
		const them = { x: b.x, y: b.y + 1.3, z: b.z };
		let unseen = 0;
		for (const share of SWEEP.shares) {
			for (const way of [side, -side]) {
				let clear = true;
				let seen = true;
				// (It comes in along a curve: tried at three places along it.)
				for (const left of [1, 0.6, 0.3]) {
					const view = from + SWEEP.turn * share * way * left;
					const far = this.distance * (1 + SWEEP.out * share * left);
					const cp = Math.cos(pitch);
					const bx = Math.sin(view) * cp;
					const by = Math.sin(pitch);
					const bz = Math.cos(view) * cp;
					const room = this.sight ? this.room(a, far, bx, by, bz) : Number.POSITIVE_INFINITY;
					const over = pitchOver(a, obstacles, count, view, cp * far + CHASE.maxLead, CHASE);
					if (room < Math.min(far, this.least) || over > pitch + 0.02) {
						clear = false;
						break;
					}
					const reach = Math.min(far, room);
					const t = this.target;
					const eye = { x: t.x + bx * reach, y: t.y + by * reach, z: t.z + bz * reach };
					if (this.sight && this.sight(eye, them) < 1) seen = false;
				}
				if (clear && seen) return share * way;
				if (clear && unseen === 0) unseen = share * way;
			}
		}
		return unseen;
	}

	/**
	 * Walls are solid to the chase view: how far back it may sit (no more
	 * than `far`) with nothing standing between it and its fighter. It comes
	 * in at once and draws back out gently; `roomy` follows how cramped it is,
	 * at once too when a wall has cut its room short all of a sudden (`sudden`).
	 */
	private within(a: Vec3, far: number, view: number, bx: number, by: number, bz: number, dt: number): number {
		const room = this.room(a, far, bx, by, bz);
		// (Less than two thirds of the room it had a moment ago: swung round into a wall, say.)
		const sudden = room < Math.min(this.arm, far) * 0.66;
		if (room < this.arm) this.arm = room;
		else if (room === Number.POSITIVE_INFINITY && this.arm >= far) this.arm = room;
		else this.arm += (Math.min(room, far) - this.arm) * ease(CHASE.backOut, dt);
		const reach = Math.min(far, this.arm);
		// (Cramped is with less than it wants: coming in for an exchange or a knockout isn't.)
		const want = clamp((reach - CHASE.nearest) / Math.max(0.1, Math.min(this.least, far) - CHASE.nearest), 0, 1);
		if (sudden && want < this.roomy) this.roomy = want;
		else this.roomy += (want - this.roomy) * ease(want < this.roomy ? 10 : 2.5, dt);
		const tight = clamp((CHASE.overhead - reach) / (CHASE.overhead - CHASE.closest), 0, 1);
		if (sudden && tight > this.tight) this.tight = tight;
		else this.tight += (tight - this.tight) * ease(tight > this.tight ? 10 : 2.5, dt);
		// (And low down, where it would sit with room for it.)
		const lower = this.pitch > this.flat + 0.02;
		const flat = Math.cos(this.flat);
		const low = lower
			? Math.min(far, this.room(a, far, Math.sin(view) * flat, Math.sin(this.flat), Math.cos(view) * flat))
			: reach;
		const level = clamp((low - CHASE.nearest) / Math.max(0.1, Math.min(this.least, far) - CHASE.nearest), 0, 1);
		const steep = clamp((CHASE.overhead - low) / (CHASE.overhead - CHASE.closest), 0, 1);
		if (sudden && level < this.level) this.level = level;
		else this.level += (level - this.level) * ease(level < this.level ? 10 : 2.5, dt);
		if (sudden && steep > this.steep) this.steep = steep;
		else this.steep += (steep - this.steep) * ease(steep > this.steep ? 10 : 2.5, dt);
		return reach;
	}

	/** The room there is behind a fighter, that way (a unit vector) and as far as `far`: metres to the nearest wall, less a margin (no wall: no end). */
	private room(a: Vec3, far: number, bx: number, by: number, bz: number): number {
		const sight = this.sight as Sight;
		const chest = this.chest;
		chest.x = a.x;
		chest.y = a.y + 1.3;
		chest.z = a.z;
		// It goes back from what it looks at, which is out past them; indoors from their own chest, along the very line that
		// has been felt out. (With two metres behind them in a room the other had it half a metre off their back.)
		const from = this.indoors > 0.5 ? chest : this.target;
		// The line from their chest to where it would sit, and one either side of it (it has some width).
		const sx = bz * CHASE.width;
		const sz = -bx * CHASE.width;
		let clear = 1;
		for (const side of [0, -1, 1]) {
			this.spot.x = from.x + bx * far + sx * side;
			this.spot.y = from.y + by * far;
			this.spot.z = from.z + bz * far + sz * side;
			clear = Math.min(clear, sight(chest, this.spot));
		}
		if (clear >= 1) return Number.POSITIVE_INFINITY;
		const whole = Math.hypot(from.x + bx * far - chest.x, from.y + by * far - chest.y, from.z + bz * far - chest.z);
		const wall = whole * clear;
		return Math.max(Math.min(CHASE.closest, Math.max(0, wall - CHASE.skin)), wall - CHASE.margin);
	}

	/**
	 * Indoors: how much of the `room` there is that way is wide enough to be in the same room as them (0 to 1). A doorway
	 * isn't. (Felt from beside them, or from this side of a wall that's nearer there.)
	 */
	private broad(room: number, bx: number, by: number, bz: number): number {
		const sight = this.sight as Sight;
		const { chest, beside, spot } = this;
		const wide = CHASE.width + CHASE.indoorWidth;
		const flat = Math.max(Math.hypot(bx, bz), 1e-6);
		let least = 1;
		for (const side of [-1, 1]) {
			const sx = (bz / flat) * side;
			const sz = (-bx / flat) * side;
			beside.x = chest.x + sx * (wide + CHASE.skin);
			beside.y = chest.y;
			beside.z = chest.z + sz * (wide + CHASE.skin);
			const out = Math.max(0, sight(chest, beside) * (wide + CHASE.skin) - CHASE.skin);
			beside.x = chest.x + sx * out;
			beside.z = chest.z + sz * out;
			spot.x = beside.x + bx * room;
			spot.y = beside.y + by * room;
			spot.z = beside.z + bz * room;
			least = Math.min(least, sight(beside, spot));
		}
		return least;
	}

	/** The tilt it has indoors: over their head from as far as it is (`reach`), and never higher than the ceiling lets it be. */
	private lowUnder(pitch: number, reach: number): number {
		const slope = (rise: number) => Math.asin(clamp(rise / reach, -1, 1));
		const over = clamp(slope(CHASE.indoorRise), CHASE.indoorMinPitch, CHASE.indoorPitch);
		const ceiling = Math.max(CHASE.indoorMinPitch, slope(this.headroom - CHASE.ceilingGap));
		return Math.min(Math.max(pitch, over), ceiling);
	}
}

/**
 * How big to draw something that marks a blow rather than being part of it (a damage number, a spray of sparks),
 * at a point, for the camera at `eye`: full size from the usual view or further, and smaller in close, so
 * that it looks no bigger there and doesn't cover the fight.
 */
export function markSize(eye: Readonly<Vec3>, at: Readonly<Vec3>): number {
	return clamp(Math.hypot(eye.x - at.x, eye.y - at.y, eye.z - at.z) / CHASE.minDistance, 0.4, 1);
}
