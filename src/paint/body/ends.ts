import type { Bind } from "../../anim/bones";
import type { Frame, P } from "../../anim/points";
import { block, Clay, cord, egg, furrow, out, rod, type Shape, WORLD } from "./clay";

/**
 * Fists and feet. A fist is made in the forearm's own frame: y on along the
 * forearm to the knuckles, z to the thumb, x out through the back of the
 * hand.
 */
export function fistOf(bind: Bind, big: number): Clay {
	const f: Frame = { ...bind.fore, o: bind.fist };
	const k = big;
	const at = (x: number, y: number, z: number): P => out(f, [x * k, y * k, z * k]);
	const c = new Clay();
	// The wrist, and the back of the hand and its palm.
	c.add(0, rod(at(0.002, -0.085, 0), at(0.002, -0.04, 0), 0.024 * k, 0.026 * k, f.z, 1.2));
	c.add(0.016, block(f, [0.004 * k, -0.004 * k, -0.001 * k], [0.022 * k, 0.045 * k, 0.041 * k], 0.02 * k, [0, 0, -4]));
	// The heel of the thumb and of the hand.
	c.add(0.014, egg(f, [-0.012 * k, -0.018 * k, 0.026 * k], [0.02 * k, 0.034 * k, 0.018 * k], [-14, 0, 0]));
	c.add(0.014, egg(f, [-0.013 * k, -0.016 * k, -0.024 * k], [0.017 * k, 0.032 * k, 0.016 * k], [6, 0, 0]));
	// Four fingers, each folded twice.
	const fingers: [z: number, y: number, x: number, r: number, l: number][] = [
		[0.0305, 0.043, 0.012, 0.0112, 0.041],
		[0.0105, 0.0475, 0.015, 0.0116, 0.0445],
		[-0.0098, 0.0445, 0.014, 0.0112, 0.042],
		[-0.0285, 0.037, 0.01, 0.0102, 0.036],
	];
	for (const [z, y, x, r, l] of fingers) {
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
	c.add(0.005, thumb);
	return c;
}

/** Fingers open, as for a clap or a grab: the hand's own frame as a fist's. */
export function palmOf(bind: Bind, big: number): Clay {
	const f: Frame = { ...bind.fore, o: bind.fist };
	const k = big;
	const at = (x: number, y: number, z: number): P => out(f, [x * k, y * k, z * k]);
	const c = new Clay();
	c.add(0, rod(at(0.002, -0.085, 0), at(0.002, -0.04, 0), 0.024 * k, 0.026 * k, f.z, 1.2));
	c.add(0.016, block(f, [0, -0.004 * k, -0.001 * k], [0.016 * k, 0.045 * k, 0.042 * k], 0.015 * k));
	c.add(0.012, egg(f, [-0.012 * k, -0.016 * k, 0.026 * k], [0.016 * k, 0.034 * k, 0.017 * k], [-18, 0, 0]));
	const fingers: [z: number, y: number, r: number, l: number, lean: number][] = [
		[0.031, 0.04, 0.0098, 0.07, 0.1],
		[0.0105, 0.045, 0.0102, 0.078, 0.02],
		[-0.0098, 0.042, 0.0098, 0.072, -0.06],
		[-0.029, 0.034, 0.0088, 0.058, -0.16],
	];
	for (const [z, y, r, l, lean] of fingers)
		c.add(
			0.006,
			cord(
				[at(0.002, y - 0.01, z), at(0, y + l * 0.45, z + lean * l * 0.45), at(-0.012, y + l, z + lean * l)],
				[r * 1.05 * k, r * k, r * 0.8 * k],
			),
		);
	c.add(
		0.007,
		cord(
			[at(-0.012, -0.03, 0.03), at(-0.02, 0.0, 0.052), at(-0.026, 0.032, 0.066)],
			[0.0135 * k, 0.0115 * k, 0.0095 * k],
		),
	);
	return c;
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
