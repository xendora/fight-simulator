import type { PerspectiveCamera } from "three/webgpu";
import { centreOffset, type FighterState } from "../sim/fighter";
import type { PropBox, Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";
import { angleDelta } from "../sim/vec";

export interface FightCameraOptions {
	pitch: number;
	minDistance: number;
	maxDistance: number;
	/** Fraction of the half-frame the fighters should normally fill. */
	comfortFill: number;
	/** Fraction they may never go beyond; the camera pulls out at once to hold it. */
	hardFill: number;
}

const DEFAULTS: FightCameraOptions = {
	pitch: (17 * Math.PI) / 180,
	minDistance: 9,
	maxDistance: 70,
	comfortFill: 0.65,
	hardFill: 0.88,
};

/** The view from behind the player's shoulder. */
export const CHASE = {
	pitch: (19 * Math.PI) / 180,
	/** The camera tilts to keep an opponent above or below in shot, within these. */
	minPitch: (5 * Math.PI) / 180,
	maxPitch: (48 * Math.PI) / 180,
	/** How much of the angle up (or down) to the opponent the camera tilts by. */
	tilt: 0.7,
	minDistance: 7.5,
	/** It pulls back this far to keep the opponent in shot; the player it keeps in shot at any distance. */
	maxDistance: 22,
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
	/** And never faster than this (radians a second), even when a throw puts the opponent behind the player. */
	maxTurn: 2.8,
	/** Closer together than this (metres) and it holds its side instead of chasing the line between them. */
	holdWithin: 1,
	/** It lifts to see its fighter from this far up their body (metres) over whatever stands in the way. */
	see: 0.5,
	/** Room the body needs either side of the line of sight (metres). */
	width: 0.35,
	/**
	 * Walls are solid to it. With one behind the player it swings round them to where there is room:
	 * it tries these turns away from straight behind (radians, either way), nearest first, and takes
	 * the first that leaves it `room` of the distance it wants. It only gives up a turn for a smaller
	 * one once that has `settle` times the room, so it doesn't dither between two.
	 */
	aside: [0, 0.4, 0.8, 1.2, 1.57] as const,
	room: 0.8,
	settle: 1.2,
	/** Having gone round to somewhere, it stays there this long (seconds) while that still has room. */
	hold: 1.5,
	/** Squeezed up against a wall, it swings round to where there's room faster: at this rate (1/s), and up to so many times `maxTurn`. */
	squeezedTurn: 7,
	squeezedMaxTurn: 2.2,
	/**
	 * With no room anywhere (a corner) it comes in closer, keeping this far clear of the wall
	 * (metres), and looks down from above: `crampedPitch` by the time it is as near its fighter as
	 * `nearest`. With less room even than that it goes on in, to no nearer than `closest`, and on
	 * up to `overheadPitch`: over their head is the one place a corner always leaves.
	 */
	margin: 0.5,
	nearest: 2.4,
	closest: 0.9,
	crampedPitch: (46 * Math.PI) / 180,
	overheadPitch: (76 * Math.PI) / 180,
	/** In close, it takes in more: its field of view opens out to this (degrees, top to bottom) at `nearest`. */
	wideFov: 82,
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
	 * Indoors it takes itself to be this much wider either side (metres), along lines that run parallel
	 * from beside the player: so it stays in the player's room, not off through a doorway into the next.
	 */
	indoorWidth: 0.3,
	/** And however close it is, it looks at least this share of the way from the player to where it would look in the open. */
	indoorLook: 0.7,
	/** Indoors, a way round the player with this much room (metres) will do. */
	indoorReach: 2.2,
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
 * How much of the straight line from one point to another is clear of
 * walls: 1 for all of it, less for the share of the way to the first wall.
 */
export type Sight = (from: Readonly<Vec3>, to: Readonly<Vec3>) => number;

/** Something that can hide a fighter from the camera: an upright box (a car, a crate). */
export interface Obstacle {
	x: number;
	z: number;
	/** Its turn about the vertical. */
	yaw: number;
	halfX: number;
	halfZ: number;
	/** The height of its top. */
	top: number;
}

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
	return { under: 2 * centreOffset(f.def), reach: Math.max(half.x, half.z) };
}

/** Exponential smoothing factor for a rate k over dt seconds. */
const ease = (k: number, dt: number) => 1 - Math.exp(-k * dt);

/**
 * The fight's camera, in one of two views.
 *
 * Side-on, it keeps both fighters in shot: it sits at right angles to the
 * line between them, stays on the side it is already on, and pulls back as
 * they separate or one leaps high.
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
	/**
	 * Direction from the target to the camera, as a yaw angle (0 = camera on +z).
	 * The controls are worked out from this.
	 */
	yaw = 0;
	distance = 12;
	/** How far the camera looks down (radians). */
	pitch: number;
	/** How far round to one side of `yaw` the picture is taken from (the chase view's shoulder). */
	private shoulder = 0;
	/** And further round, to see the opponent past the player's own back (radians, signed: see `CHASE.close.past`). */
	private past = 0;
	/** What the chase view may not pass through (the city's standing walls), if anything. */
	sight: Sight | null = null;
	/** Room behind the player for the chase view (metres from their chest to the nearest wall behind, less a margin). */
	private arm = Number.POSITIVE_INFINITY;
	/** How cramped it is: 1 with all the room it wants, down to 0 at CHASE.nearest. */
	private roomy = 1;
	/** And past that: 0 at CHASE.nearest, up to 1 at CHASE.closest. */
	private tight = 0;
	/** How much it is under a ceiling: 0 out in the open, 1 indoors (see CHASE.roofProbe). */
	private indoors = 0;
	/** What its fighter is holding up over their head, if it's big enough to be in the way (see `heldOver`): to be set before each `update`. */
	held: Overhead | null = null;
	/** How much it is under that (0 to 1), and the most it can look down and see them there (radians). */
	private lid = 0;
	private lidTilt = 0;

	/** How much it is under a ceiling (0 out in the open, 1 indoors). */
	get under(): number {
		return this.indoors;
	}
	/** How far over the player's chest the ceiling is (metres; the probe's length with none). */
	private headroom: number = CHASE.roofProbe;
	/** The turn that is straight behind the player (it holds the last one while the fighters are on top of each other). */
	private behind = 0;
	/** How far round from straight behind the player it has gone to find room (radians, signed: see CHASE.aside). */
	private aside = 0;
	/** Seconds since it last changed. */
	private asideFor = 0;
	/** Seconds the opponent has been behind the player (see CHASE.flip). */
	private flipped = 0;
	/** The camera's own field of view (degrees), as it was given: what it goes back to with room. */
	private fov = 0;
	private readonly chest: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly spot: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly beside: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly them: Vec3 = { x: 0, y: 0, z: 0 };
	readonly target: Vec3 = { x: 0, y: 1, z: 0 };
	readonly options: FightCameraOptions;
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

	constructor(options: Partial<FightCameraOptions> = {}) {
		this.options = { ...DEFAULTS, ...options };
		this.pitch = this.options.pitch;
	}

	/** Jump straight to the ideal framing on the next update (after a restart, for instance). */
	snap(): void {
		this.snapped = false;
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
		this.indoors = 0;
		this.lid = 0;
		this.headroom = CHASE.roofProbe;
		this.aside = 0;
		this.asideFor = CHASE.hold;
		this.flipped = 0;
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
		const { minDistance, maxDistance, comfortFill, hardFill } = this.options;
		// Brought in close by walls, it sees wider (so there's still a fight in the picture, not a shoulder).
		if (this.fov === 0) this.fov = camera.fov;
		const fov = this.fov + (CHASE.wideFov - this.fov) * (this.chase ? 1 - this.roomy : 0);
		if (Math.abs(fov - camera.fov) > 0.01) {
			camera.fov = fov;
			camera.updateProjectionMatrix();
		}
		const dx = b.x - a.x;
		const dz = b.z - a.z;
		const sep = Math.hypot(dx, dz);

		let wantYaw = this.yaw;
		let wantPitch = this.options.pitch;
		let wantShoulder = 0;
		let turnRate = 2.5;
		// Side-on, the camera looks at the point midway between them.
		let lead = sep / 2;
		let lift = (b.y - a.y) / 2 + 1.1;
		if (this.chase) {
			// Within striking range, in close and further round; drawing back out as they part.
			const c = CHASE.close;
			const inRange = smooth(clamp((c.far - Math.hypot(sep, b.y - a.y)) / (c.far - c.near), 0, 1));
			if (!this.snapped) this.closing = inRange;
			this.closing += (inRange - this.closing) * ease(inRange > this.closing ? c.into : c.outOf, dt);
			const closing = this.closing;
			const wide = 2 * Math.tan((this.fov * Math.PI) / 360) * camera.aspect;
			this.least = lerp(CHASE.minDistance, clamp(c.across / wide, c.minDistance, CHASE.minDistance), closing);
			const level = lerp(CHASE.pitch, c.pitch, closing);
			// Behind the player, on the far side of them from the opponent; or as near to that as there's room for.
			if (sep > CHASE.holdWithin) this.behind = Math.atan2(-dx, -dz);
			const shoulder = lerp(CHASE.shoulder * clamp(1 - (sep - 4) / 16, 0.4, 1), c.shoulder, closing);
			// (Under a ceiling or not: that changes what it asks of the room round the player.)
			this.underRoof(a, dt);
			wantYaw = this.behind + this.roundWalls(a, b, this.behind, shoulder, dt);
			// (Squeezed by a wall, it gets round to where there's room without hanging about.)
			turnRate = Math.max(CHASE.turn * clamp(sep / 3, 0.3, 1), CHASE.squeezedTurn * (1 - this.roomy));
			// (Round to one side of them already, it has no need to be over their shoulder as well.)
			wantShoulder = shoulder * shouldered(this.aside, closing);
			// (Seen past the player's own back, as the picture has them.)
			const swing = angleDelta(this.yaw + this.shoulder, wantYaw + wantShoulder);
			const past = this.snapped ? this.behindBack(camera.position, a, b, swing) * c.past * closing * this.roomy : 0;
			this.past += (past - this.past) * ease(c.round, dt);
			// An opponent up on a roof, or down in the street: tilt toward them.
			const rise = Math.atan2(b.y - a.y, Math.max(sep, 4));
			wantPitch = clamp(level - rise * CHASE.tilt, CHASE.minPitch, CHASE.maxPitch);
			// A car in the way: look down over it.
			const reach = Math.cos(this.pitch) * this.distance + CHASE.maxLead;
			const over = this.pitchOver(a, obstacles, count, this.yaw + this.shoulder, reach);
			wantPitch = Math.max(wantPitch, Math.min(over, CHASE.maxPitch));
			// A wall close behind: from above, the more steeply the less room there is. (Not under a
			// ceiling: there is no above, so it stays low and comes in over the shoulder.)
			// (With all the room it wants, this changes nothing: an opponent above is still looked up at.)
			this.underLid(a, points[1], dt);
			const low = Math.max(this.indoors, this.lid);
			const open = 1 - low;
			wantPitch = Math.max(
				wantPitch,
				wantPitch +
					((CHASE.crampedPitch - wantPitch) * (1 - this.roomy) +
						(CHASE.overheadPitch - CHASE.crampedPitch) * this.tight) *
						open,
			);
			if (this.indoors > 0) {
				// Over their head at the distance it has, and never higher than the ceiling lets it be.
				const reach = Math.max(CHASE.closest, Math.min(this.distance, this.arm));
				const slope = (rise: number) => Math.asin(clamp(rise / reach, -1, 1));
				const over = clamp(slope(CHASE.indoorRise), CHASE.indoorMinPitch, CHASE.indoorPitch);
				const ceiling = Math.max(CHASE.indoorMinPitch, slope(this.headroom - CHASE.ceilingGap));
				const indoor = Math.min(Math.max(wantPitch, over), ceiling);
				wantPitch += (indoor - wantPitch) * this.indoors;
			}
			// (With a car over their head it stays down where it can see them under it, whatever else is in the way.)
			wantPitch += (Math.min(wantPitch, this.lidTilt) - wantPitch) * this.lid;
			// Look a little past the player (less, up close); at a knockout, at the middle of it all.
			// (Right in on top of them, it looks at them and nothing else. Indoors, it still looks past them.)
			const roomy = this.roomy + (1 - this.roomy) * low * 0.6;
			const near =
				Math.min(sep * lerp(CHASE.lead, c.lead, closing), CHASE.maxLead) *
				(0.25 + 0.75 * roomy) *
				(1 - this.tight * (1 - low));
			lead = near + (sep / 2 - near) * this.ko;
			lift = 1.3 + clamp((b.y - a.y) * 0.2, -0.8, 2) * (1 - this.ko) + ((b.y - a.y) / 2) * this.ko;
		} else if (sep > 0.75) {
			// Two perpendiculars to the fighter line; take the one nearer the current side.
			const px = -dz / sep;
			const pz = dx / sep;
			const sameSide = px * Math.sin(this.yaw) + pz * Math.cos(this.yaw) >= 0;
			wantYaw = sameSide ? Math.atan2(px, pz) : Math.atan2(-px, -pz);
		}
		const ux = sep > 1e-3 ? dx / sep : 0;
		const uz = sep > 1e-3 ? dz / sep : 0;
		const wantTarget = { x: a.x + ux * lead, y: a.y + lift, z: a.z + uz * lead };

		if (!this.snapped) {
			this.yaw = wantYaw;
			this.pitch = wantPitch;
			this.shoulder = wantShoulder;
			Object.assign(this.target, wantTarget);
		} else {
			const off = angleDelta(this.yaw, wantYaw);
			// The opponent suddenly behind the player: a beat before it swings round after them.
			this.flipped = this.chase && Math.abs(off) > CHASE.flip ? this.flipped + dt : 0;
			const waiting = this.flipped > 0 && this.flipped < CHASE.delay;
			const swing = waiting ? 0 : off * ease(turnRate, dt);
			const most = this.chase ? CHASE.maxTurn * (1 + (CHASE.squeezedMaxTurn - 1) * (1 - this.roomy)) * dt : Math.PI;
			this.yaw += clamp(swing, -most, most);
			// (Up smartly to keep the fighter in sight, back down gently; but down smartly under a ceiling.)
			const down = 2 + 6 * Math.max(this.indoors, this.lid);
			this.pitch += (wantPitch - this.pitch) * ease(wantPitch > this.pitch ? 6 : down, dt);
			this.shoulder += (wantShoulder - this.shoulder) * ease(3, dt);
			const t = ease(8, dt);
			this.target.x += (wantTarget.x - this.target.x) * t;
			this.target.y += (wantTarget.y - this.target.y) * t;
			this.target.z += (wantTarget.z - this.target.z) * t;
		}
		const pitch = this.pitch;
		// Where the picture is taken from (the controls keep to the plain `yaw`).
		const from = this.yaw + this.shoulder + this.past;

		// Distance is worked out for where the camera actually points, not where
		// it is heading, so a lagging turn can never push a fighter out of shot.
		const vfov = (camera.fov * Math.PI) / 180;
		const tanV = Math.tan(vfov / 2);
		const tanH = tanV * camera.aspect;
		// Drama: a push at a heavy blow is gone in a fraction of a second; a knockout holds the camera closer.
		this.pushed += (this.punchIn - this.pushed) * ease(PUSH.rise, dt);
		this.punchIn *= Math.exp(-PUSH.fall * dt);
		const along = PUSH.along * this.knocking;
		const went = this.knocked;
		went.x += (this.way.x * along - went.x) * ease(PUSH.rise, dt);
		went.y += (this.way.y * along - went.y) * ease(PUSH.rise, dt);
		went.z += (this.way.z * along - went.z) * ease(PUSH.rise, dt);
		this.knocking *= Math.exp(-PUSH.fall * dt);
		this.ko += ((this.koOn ? 1 : 0) - this.ko) * ease(2.2, dt);
		if (this.koOn) this.turn += 0.16 * dt;
		else this.turn *= Math.exp(-SWEEP.settle * dt);
		this.pullBack *= Math.exp(-SWEEP.settle * dt);
		const fill = comfortFill + (hardFill - 0.04 - comfortFill) * this.ko;
		// (A knockout is seen from as near as from the usual view, and no nearer for being in close already.)
		const usual = this.chase ? CHASE.minDistance : minDistance;
		const nearest = lerp(this.chase ? this.least : usual, usual * 0.7, this.ko);
		// (The chase view stays near its fighter, except to show a knockout.)
		const farthest = this.chase ? CHASE.maxDistance + (maxDistance - CHASE.maxDistance) * this.ko : maxDistance;
		const comfort = clamp(this.distanceToFit(points, tanH, tanV, fill, pitch, from), nearest, farthest);
		const everyone = this.distanceToFit(points, tanH, tanV, hardFill, pitch, from);
		let hard = clamp(everyone, nearest, farthest);
		// Its own fighter it never loses, however far that takes it.
		if (this.chase) {
			const mine = this.distanceToFit(points.slice(0, 2), tanH, tanV, hardFill, pitch, from);
			hard = Math.max(hard, clamp(mine, nearest, maxDistance));
		}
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
			const share = this.chase ? this.sweepRoom(a, b, this.sweep, from, pitch, obstacles, count) : this.sweep;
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
		if (this.chase && this.sight) {
			const wanted = far;
			far = this.within(a, far, bx, by, bz, dt);
			// Brought in by a wall all at once (swung round into one), it's up over its fighter and seeing wide in
			// the same frame: come in at the old, low tilt, it lost them off the top and bottom of the picture
			// until the tilt caught up. (Its tilt and width were worked out before it found the wall.)
			const up = this.cramped(this.pitch);
			if (up > this.pitch + 0.01) {
				this.pitch = up;
				bx = Math.sin(view) * Math.cos(up);
				by = Math.sin(up);
				bz = Math.cos(view) * Math.cos(up);
				far = this.within(a, wanted, bx, by, bz, 0);
				const wide = this.fov + (CHASE.wideFov - this.fov) * (1 - this.roomy);
				if (Math.abs(wide - camera.fov) > 0.01) {
					camera.fov = wide;
					camera.updateProjectionMatrix();
				}
			}
			// (Indoors it is low, behind their shoulder, not over their head: it can look on past them.)
			const share = Math.max(
				clamp((this.arm - CHASE.closest) / (this.least - CHASE.closest), 0, 1),
				CHASE.indoorLook * Math.max(this.indoors, this.lid),
			);
			lx = this.chest.x + (lx - this.chest.x) * share;
			ly = this.chest.y + (ly - this.chest.y) * share;
			lz = this.chest.z + (lz - this.chest.z) * share;
		} else {
			this.arm = Number.POSITIVE_INFINITY;
			this.roomy = 1;
			this.tight = 0;
			this.indoors = 0;
			this.headroom = CHASE.roofProbe;
		}
		// Knocked along with a heavy blow: what it looks at and where it sits alike.
		lx += went.x;
		ly += went.y;
		lz += went.z;
		camera.position.set(lx + bx * far, ly + by * far, lz + bz * far);
		camera.lookAt(lx, ly, lz);
	}

	/**
	 * A wall behind the player: how far round them the chase view should go
	 * instead (radians from `behind`, the turn it would like), to somewhere
	 * with room for it, and from where it can see the opponent (at `b`) if
	 * there is such a place. Straight behind if that will do, or there are no walls.
	 */
	private roundWalls(a: Vec3, b: Vec3, behind: number, shoulder: number, dt: number): number {
		const sight = this.sight;
		if (!sight) {
			this.aside = 0;
			return 0;
		}
		this.asideFor += dt;
		const chest = this.chest;
		chest.x = a.x;
		chest.y = a.y + 1.3;
		chest.z = a.z;
		const them = this.them;
		them.x = b.x;
		them.y = b.y + 1.3;
		them.z = b.z;
		// (Indoors it asks for less: a room never has the room the street has, and going round the player
		// to the longest way across it would lose the opponent off the side of the picture.)
		const reach = Math.min(this.distance, this.indoors > 0.5 ? CHASE.indoorReach : this.least * 1.2);
		const horiz = Math.cos(this.pitch) * reach;
		const rise = Math.sin(this.pitch) * reach;
		/**
		 * How good a place this far round is: 2 with room for it and the opponent in sight, 1 with room
		 * (`spare` times what it needs), and under 1 with less: the share of the way out that's clear.
		 */
		const rate = (turn: number, spare = 1): number => {
			const from = behind + turn + shoulder * shouldered(turn, this.closing);
			this.spot.x = chest.x + Math.sin(from) * horiz;
			this.spot.y = chest.y + rise;
			this.spot.z = chest.z + Math.cos(from) * horiz;
			const clear = sight(chest, this.spot);
			if (clear < Math.min(1, CHASE.room * spare)) return clear * 0.99;
			return sight(this.spot, them) >= 1 ? 2 : 1;
		};
		const now = Math.abs(this.aside);
		const side = this.aside < 0 ? -1 : 1;
		const here = rate(this.aside);
		// (Where it is has room, and it hasn't been there long: it stays. A camera that keeps changing its mind is worse than a wall.)
		if (here >= 1 && this.asideFor < CHASE.hold) return this.aside;
		let best = this.aside;
		let bestRate = here;
		for (const turn of CHASE.aside) {
			for (const way of turn === 0 ? [1] : [side, -side]) {
				const at = turn * way;
				if (at === this.aside) continue;
				// (Nearer to straight behind than it is now, it has to have room to spare: or it would dither.)
				const r = rate(at, turn < now ? CHASE.settle : 1);
				// Better than the best so far; or as good as where it is, and nearer to straight behind.
				const nearer = best === this.aside && turn < now && r >= 1 && r === bestRate;
				if (r > bestRate + (r < 1 ? 0.15 : 0) || nearer) {
					best = at;
					bestRate = r;
				}
			}
		}
		if (best !== this.aside) this.asideFor = 0;
		this.aside = best;
		return best;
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
	 * toward 1 if so, and keeps `headroom`, how far over their chest it is.
	 */
	private underRoof(a: Vec3, dt: number): void {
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
			const clear = sight(chest, up);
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
		const open = 1 - Math.max(this.indoors, this.lid);
		const up =
			((CHASE.crampedPitch - pitch) * (1 - this.roomy) + (CHASE.overheadPitch - CHASE.crampedPitch) * this.tight) *
			open;
		return Math.min(CHASE.maxPitch + (CHASE.overheadPitch - CHASE.maxPitch) * this.tight, pitch + Math.max(0, up));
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
					const over = this.pitchOver(a, obstacles, count, view, cp * far + CHASE.maxLead);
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
	private within(a: Vec3, far: number, bx: number, by: number, bz: number, dt: number): number {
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
		const tight = clamp((CHASE.nearest - reach) / (CHASE.nearest - CHASE.closest), 0, 1);
		if (sudden && tight > this.tight) this.tight = tight;
		else this.tight += (tight - this.tight) * ease(tight > this.tight ? 10 : 2.5, dt);
		return reach;
	}

	/** The room there is behind a fighter, that way (a unit vector) and as far as `far`: metres to the nearest wall, less a margin (no wall: no end). */
	private room(a: Vec3, far: number, bx: number, by: number, bz: number): number {
		const sight = this.sight as Sight;
		const chest = this.chest;
		chest.x = a.x;
		chest.y = a.y + 1.3;
		chest.z = a.z;
		// The line from their chest to where it would sit, and one either side of it (it has some width).
		const sx = bz * CHASE.width;
		const sz = -bx * CHASE.width;
		let clear = 1;
		for (const side of [0, -1, 1]) {
			this.spot.x = this.target.x + bx * far + sx * side;
			this.spot.y = this.target.y + by * far;
			this.spot.z = this.target.z + bz * far + sz * side;
			clear = Math.min(clear, sight(chest, this.spot));
		}
		// Indoors, wider, and from beside the player: a doorway is not room enough for it.
		if (this.indoors > 0.5) {
			const wide = (CHASE.width + CHASE.indoorWidth) / CHASE.width;
			for (const side of [-1, 1]) {
				this.beside.x = chest.x + sx * side * wide;
				this.beside.y = chest.y;
				this.beside.z = chest.z + sz * side * wide;
				this.spot.x = this.target.x + bx * far + sx * side * wide;
				this.spot.y = this.target.y + by * far;
				this.spot.z = this.target.z + bz * far + sz * side * wide;
				clear = Math.min(clear, sight(this.beside, this.spot));
			}
		}
		const whole = Math.hypot(
			this.target.x + bx * far - chest.x,
			this.target.y + by * far - chest.y,
			this.target.z + bz * far - chest.z,
		);
		return clear >= 1 ? Number.POSITIVE_INFINITY : Math.max(CHASE.closest, whole * clear - CHASE.margin);
	}

	/**
	 * How far down the camera must look to see fighter `a` (from `CHASE.see` up
	 * their body) over the tops of whatever stands between it and them: from
	 * round this way (`from`), `reach` along the ground.
	 */
	private pitchOver(a: Vec3, obstacles: readonly Obstacle[], count: number, from: number, reach: number): number {
		// The line of sight along the ground, from the fighter back to the camera.
		const fx = Math.sin(from);
		const fz = Math.cos(from);
		let steepest = 0;
		for (let i = 0; i < count; i++) {
			const o = obstacles[i];
			if (!o) continue;
			const height = o.top - (a.y + CHASE.see);
			if (height < 0.3) continue;
			// In the box's own frame, where it is a plain rectangle.
			const c = Math.cos(o.yaw);
			const s = Math.sin(o.yaw);
			const px = (a.x - o.x) * c - (a.z - o.z) * s;
			const pz = (a.x - o.x) * s + (a.z - o.z) * c;
			const dx = fx * c - fz * s;
			const dz = fx * s + fz * c;
			const hx = o.halfX + CHASE.width;
			const hz = o.halfZ + CHASE.width;
			// Where the line enters and leaves it (metres from the fighter).
			let t0 = Number.NEGATIVE_INFINITY;
			let t1 = Number.POSITIVE_INFINITY;
			if (Math.abs(dx) > 1e-6) {
				const u = (-hx - px) / dx;
				const v = (hx - px) / dx;
				t0 = Math.max(t0, Math.min(u, v));
				t1 = Math.min(t1, Math.max(u, v));
			} else if (Math.abs(px) > hx) continue;
			if (Math.abs(dz) > 1e-6) {
				const u = (-hz - pz) / dz;
				const v = (hz - pz) / dz;
				t0 = Math.max(t0, Math.min(u, v));
				t1 = Math.min(t1, Math.max(u, v));
			} else if (Math.abs(pz) > hz) continue;
			if (t1 < t0 || t1 <= 0 || t0 >= reach) continue;
			steepest = Math.max(steepest, height / Math.max(t0, 0.35));
		}
		return Math.atan(steepest);
	}

	/**
	 * Smallest camera distance at which every point sits within `fill` of the
	 * frame (1 = touching the edge), seen from `yaw` round the current target.
	 */
	private distanceToFit(
		points: readonly Vec3[],
		tanH: number,
		tanV: number,
		fill: number,
		pitch: number,
		yaw: number,
	): number {
		const cp = Math.cos(pitch);
		const sp = Math.sin(pitch);
		const sy = Math.sin(yaw);
		const cy = Math.cos(yaw);
		// back: from target toward the camera; right and up: the screen axes.
		const back = { x: sy * cp, y: sp, z: cy * cp };
		const right = { x: cy, y: 0, z: -sy };
		const up = { x: -sy * sp, y: cp, z: -cy * sp };
		let need = 0;
		for (const p of points) {
			const ox = p.x - this.target.x;
			const oy = p.y - this.target.y;
			const oz = p.z - this.target.z;
			const x = ox * right.x + oz * right.z;
			const y = ox * up.x + oy * up.y + oz * up.z;
			const z = ox * back.x + oy * back.y + oz * back.z;
			need = Math.max(need, Math.abs(x) / (tanH * fill) + z, Math.abs(y) / (tanV * fill) + z);
		}
		return need;
	}
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * How big to draw something that marks a blow rather than being part of it (a damage number, a comic burst),
 * at a point, for the camera at `eye`: full size from the usual view or further, and smaller in close, so
 * that it looks no bigger there and doesn't cover the fight.
 */
export function markSize(eye: Readonly<Vec3>, at: Readonly<Vec3>): number {
	return clamp(Math.hypot(eye.x - at.x, eye.y - at.y, eye.z - at.z) / CHASE.minDistance, 0.4, 1);
}

/**
 * How much of the shoulder's offset the chase view keeps when it has gone this far round the player (radians). It is
 * to the right of them; but in close (`closing`: 1), gone round to the left for want of room, it is to the left. To
 * the right, it brought the camera back to right behind them, with their own back over the fight.
 */
const shouldered = (aside: number, closing: number) =>
	clamp(1 - Math.abs(aside) / 0.8, 0, 1) * (aside < 0 ? 1 - 2 * closing : 1);
