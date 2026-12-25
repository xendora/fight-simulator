import { DODGE } from "../sim/combat";
import type { Library } from "./library";
import { copyPose, leanTo, lerpPose, type P3, type Pose, turnHips } from "./pose";

/**
 * A dodge, as they carry it: shoved off low on the far leg, over the ground with the knees up, and down onto the near
 * leg, which gives under them as they stop, the shoulders going on a little past it before they're back over their feet.
 * (Where their feet are in it is `Gait`'s: a leap. It was one crouch, held, sliding over the ground.)
 */

/** By the frame, what the trunk does: how low the hips, how far it leans the way they go (degrees), how far out the arms are. */
const KEYS = [
	{ at: 0, low: 0.2, leans: 6, out: 0 },
	{ at: 3, low: 0.23, leans: 24, out: 0.35 },
	{ at: 7, low: 0.1, leans: 20, out: 1 },
	{ at: 10, low: 0.16, leans: 4, out: 0.8 },
	{ at: 14, low: 0.27, leans: -12, out: 0.35 },
	{ at: DODGE, low: 0.05, leans: 0, out: 0 },
] as const;
/** The hips are this far ahead of the middle of their feet as they push off, and behind it as they land (m). */
const AHEAD = 0.05;
/** Whoever turns to go shoulder first is round by the first of these, and back by the second. */
const ROUND = [4, 15] as const;

/**
 * @param own whose dodge it is: how low they go, how far over they lean, and whether it's shoulder first (`Motion.dodge`)
 * @param frame since the dodge began, and which way it goes (a unit long: ahead of them, and to their left)
 * @param upright how much of the leaning is left out: come up against the other one (0 to 1)
 */
export function dodgePose(
	t: Pose,
	{ poses, motion }: Readonly<Library>,
	frame: number,
	fwd: number,
	left: number,
	upright: number,
): void {
	let i = 1;
	while (i < KEYS.length - 1 && frame > (KEYS[i] as (typeof KEYS)[number]).at) i++;
	const a = KEYS[i - 1] as (typeof KEYS)[number];
	const b = KEYS[i] as (typeof KEYS)[number];
	const k = ease(Math.max(0, Math.min(1, (frame - a.at) / (b.at - a.at))));
	const low = a.low + (b.low - a.low) * k;
	const leans = (a.leans + (b.leans - a.leans) * k) * (1 - upright) * motion.dodge.leans;
	const out = a.out + (b.out - a.out) * k;

	const { stance } = motion;
	copyPose(t, poses.guard);
	lerpPose(t, t, poses.dodge, ease(Math.min(1, low / 0.2)));
	t.hip[1] = stance.hip - low * motion.dodge.low;
	t.lean = 0;
	t.side = 0;
	leanTo(t, stance.lean * 0.6 + leans * fwd, -leans * 0.9 * left);
	// (Going forward it's the left one that leads, going back the right; to a side, the near one's there already.)
	const round = motion.dodge.shoulder * fwd * ease(Math.min(1, frame / ROUND[0])) * (1 - upright);
	const back = 1 - ease(Math.max(0, Math.min(1, (frame - ROUND[0]) / (ROUND[1] - ROUND[0]))));
	turnHips(t, -0.5 * round * back);
	t.twist -= 0.5 * round * back;
	t.headYaw += round * back;
	t.hip[2] += AHEAD * fwd * (leans / 24);
	t.hip[0] += AHEAD * left * (leans / 24);
	// (Looking where they were looking, whatever the rest of them does.)
	t.headPitch = -0.6 * leans * fwd;
	// The hand on the side they're leaving is thrown out behind them for balance, the other kept up by the chin.
	const swing = (hand: P3, side: 1 | -1) => {
		const away = Math.max(0, -left * side) + 0.55 * Math.abs(fwd);
		hand[0] += side * 0.3 * out * away;
		hand[1] -= 0.22 * out * away;
		hand[2] -= 0.34 * out * fwd * (side === 1 ? 0.6 : 1);
	};
	swing(t.handL, 1);
	swing(t.handR, -1);
}

const ease = (t: number) => t * t * (3 - 2 * t);
