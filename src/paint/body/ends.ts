import type { Bind } from "../../anim/bones";
import { type HandShape, WRIST } from "../../anim/hands";
import type { Frame, P } from "../../anim/points";
import { block, Clay, cord, egg, furrow, out, rod, type Shape, WORLD } from "./clay";

/**
 * Hands and feet. A hand is made in the forearm's own frame: y on along the forearm to the knuckles, z to the thumb, x out
 * through the back of the hand; its middle where a fist's is (`Bind.fist`).
 */

/** Of each finger, the first to the last: its knuckle, how thick it is, and how long a fold of it is. */
type Finger = [z: number, y: number, x: number, r: number, l: number];
const FOLDED: readonly Finger[] = [
	[0.0305, 0.043, 0.012, 0.0112, 0.041],
	[0.0105, 0.0475, 0.015, 0.0116, 0.0445],
	[-0.0098, 0.0445, 0.014, 0.0112, 0.042],
	[-0.0285, 0.037, 0.01, 0.0102, 0.036],
];
/** And open: how far apart they lean. */
type Straight = [z: number, y: number, r: number, l: number, lean: number];
const STRAIGHT: readonly Straight[] = [
	[0.031, 0.04, 0.0102, 0.07, 0.1],
	[0.0105, 0.045, 0.0106, 0.078, 0.02],
	[-0.0098, 0.042, 0.0102, 0.072, -0.06],
	[-0.029, 0.034, 0.0092, 0.058, -0.16],
];
/**
 * Round something 13 cm through (an arm, a neck, a post): the middle of that, from the hand's, how far off it the middle of a
 * finger is, and how far round it the fingers go, and the other way the thumb (degrees, from the back of the hand).
 */
const HELD = { x: -0.079, y: 0.004, far: 0.075, round: [12, 81], thumb: [-31, -84] } as const;

/** A hand's own frame, and a place in it in metres of a hand of ordinary size (`big` times that). */
function handFrame(bind: Bind, big: number): { f: Frame; at: (x: number, y: number, z: number) => P } {
	const f: Frame = { ...bind.fore, o: bind.fist };
	return { f, at: (x, y, z) => out(f, [x * big, y * big, z * big]) };
}

/** What's closed of a hand, from the wrist on. */
function closed(bind: Bind, k: number): Clay {
	const { f, at } = handFrame(bind, k);
	const c = new Clay();
	// The back of the hand and its palm, the heel of the thumb and of the hand.
	c.add(0, block(f, [0.004 * k, -0.004 * k, -0.001 * k], [0.022 * k, 0.045 * k, 0.041 * k], 0.02 * k, [0, 0, -4]));
	c.add(0.014, egg(f, [-0.012 * k, -0.018 * k, 0.026 * k], [0.02 * k, 0.034 * k, 0.018 * k], [-14, 0, 0]));
	c.add(0.014, egg(f, [-0.013 * k, -0.016 * k, -0.024 * k], [0.017 * k, 0.032 * k, 0.016 * k], [6, 0, 0]));
	// Four fingers, each folded twice.
	for (const [z, y, x, r, l] of FOLDED) {
		const one = new Clay();
		const knuckle = at(x, y, z);
		const joint = at(x - l, y + 0.0015, z * 0.96);
		const second = at(x - l - 0.004, y - 0.029, z * 0.92);
		one.add(0, rod(knuckle, joint, r * k, r * 0.93 * k));
		one.add(0.004, rod(joint, second, r * 0.95 * k, r * 0.9 * k));
		one.add(0.006, egg(f, [x * k, (y + 0.002) * k, z * k], [r * 1.08 * k, r * 1.02 * k, r * 0.92 * k]));
		c.add(0.0055, one);
	}
	// (What's behind the fingers, so there's no hole through the fist.)
	c.add(0.008, block(f, [-0.02 * k, 0.018 * k, 0.001 * k], [0.018 * k, 0.024 * k, 0.034 * k], 0.012 * k));
	// The thumb: along the side, over the first two fingers.
	const thumb = new Clay();
	thumb.add(0, rod(at(-0.012, -0.026, 0.033), at(-0.024, 0.002, 0.041), 0.0135 * k, 0.0122 * k));
	thumb.add(0.006, rod(at(-0.024, 0.002, 0.041), at(-0.041, 0.017, 0.029), 0.0118 * k, 0.0108 * k));
	thumb.add(0.005, rod(at(-0.041, 0.017, 0.029), at(-0.0465, 0.0165, 0.005), 0.0104 * k, 0.0092 * k));
	return c.add(0.005, thumb);
}

/** Where the middle of a finger is, this far round what's held (degrees), or of a thumb, which is `thicker`. */
function held(round: number, thicker = 0): [x: number, y: number] {
	const a = (round * Math.PI) / 180;
	const far = HELD.far + thicker;
	return [HELD.x + Math.cos(a) * far, HELD.y + Math.sin(a) * far];
}

/** What's open of one, flat or round something, from the wrist on: nothing of a flat one stands out from its palm. */
function opened(bind: Bind, k: number, round: boolean): Clay {
	const { f, at } = handFrame(bind, k);
	const c = new Clay();
	c.add(0, block(f, [0, -0.004 * k, -0.001 * k], [0.016 * k, 0.045 * k, 0.042 * k], 0.015 * k));
	c.add(0.012, egg(f, [-0.007 * k, -0.016 * k, 0.026 * k], [0.0145 * k, 0.034 * k, 0.018 * k], [-18, 0, 0]));
	c.add(0.012, egg(f, [-0.007 * k, -0.018 * k, -0.026 * k], [0.013 * k, 0.03 * k, 0.015 * k], [8, 0, 0]));
	for (const [z, y, r, l, lean] of STRAIGHT) {
		const line: P[] = [at(0.002, y - 0.012, z)];
		if (round) {
			const [from, to] = HELD.round;
			for (const t of [0, 0.36, 0.7, 1]) {
				const [px, py] = held(from + (to - from) * t * (0.72 + l * 3.6));
				line.push(at(px, py + (y - 0.041) * (1 - t), z * (1 - 0.12 * t)));
			}
		} else line.push(at(0, y + l * 0.45, z + lean * l * 0.45), at(-0.01, y + l, z + lean * l));
		const thin = line.length - 1;
		c.add(
			0.006,
			cord(
				line,
				line.map((_, i) => r * (1.05 - 0.25 * (i / thin)) * k),
			),
		);
	}
	const thumb: P[] = round
		? [0.03, 0.039, 0.037, 0.03].map((z, i) => {
				const [from, to] = HELD.thumb;
				return at(...held(from + ((to - from) * i) / 3, 0.004 * i), z);
			})
		: [at(-0.006, -0.03, 0.03), at(-0.009, 0.0, 0.052), at(-0.008, 0.032, 0.068)];
	return c.add(
		0.007,
		cord(thumb, round ? [0.0138 * k, 0.0128 * k, 0.0112 * k, 0.0095 * k] : [0.0135 * k, 0.0115 * k, 0.0095 * k]),
	);
}

/** A fist on the end of its arm, for the body as it's sculpted. */
export function fistOf(bind: Bind, big: number): Clay {
	const { f, at } = handFrame(bind, big);
	return new Clay()
		.add(0, rod(at(0.002, -0.085, 0), at(0.002, -0.04, 0), 0.024 * big, 0.026 * big, f.z, 1.2))
		.add(0.016, closed(bind, big));
}

/** A hand of one shape, all of it: what it turns on in the end of its sleeve is a ball, alike however far it's bent back. */
export function handOf(bind: Bind, big: number, shape: HandShape): Clay {
	const { f } = handFrame(bind, big);
	const wrist = egg(f, [0, -WRIST * bind.b, 0], [0.0255 * big, 0.0255 * big, 0.0295 * big]);
	return new Clay()
		.add(0, wrist)
		.add(0.018, shape === "fist" ? closed(bind, big) : opened(bind, big, shape === "grip"));
}

/**
 * A foot in its boot, flat on the ground, the toes ahead: from the heel to
 * the toe, the arch, and the ankle it's joined at.
 */
export function footOf(bind: Bind, big: number, sole: number): Clay {
	const [ax, , az] = bind.ankle;
	const f: Frame = { ...WORLD, o: [ax, 0, az] };
	const k = big;
	const c = new Clay();
	const e = (x: number, y: number, z: number, rx: number, ry: number, rz: number, t: P = [0, 0, 0]): Shape =>
		egg(f, [x * k, y, z], [rx * k, ry, rz], t);
	// The heel, the ankle, the instep down to the ball of the foot, and the toes.
	c.add(0, e(0, 0.034, -0.04, 0.034, 0.042, 0.043));
	c.add(0.02, rod(out(f, [0, 0.14, 0.012]), out(f, [0, 0.07, -0.008]), 0.031 * k, 0.037 * k));
	c.add(0.026, rod(out(f, [0, 0.076, 0.008]), out(f, [0.002, 0.044, 0.092]), 0.036 * k, 0.029 * k, [0, 1, 0], 0.95));
	c.add(0.02, e(0.004 * k, 0.026, 0.092, 0.0465, 0.031, 0.06));
	c.add(0.018, e(-0.004, 0.025, 0.13, 0.04, 0.028, 0.042));
	c.add(0.02, e(0.006, 0.022, 0.03, 0.035, 0.03, 0.06));
	// The ankle's two bones.
	c.add(0.012, e(-0.031, 0.088, 0.002, 0.012, 0.015, 0.015), e(0.032, 0.078, -0.004, 0.012, 0.015, 0.015));
	c.mark(furrow([out(f, [-0.034 * k, 0.01, 0.03]), out(f, [-0.036 * k, 0.03, 0.045])], 0.03, 0.003));
	// Flat underneath.
	c.keep(0.008, { f: (_x, y) => sole - y, c: [0, 0, 0], r: 1 });
	return c;
}
