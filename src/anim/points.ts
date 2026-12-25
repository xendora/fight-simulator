/** Sums on places and directions as three numbers: x (their left), y up, z ahead. */
export type P = [number, number, number];

export const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: P, k: number): P => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: P, b: P): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: P, b: P): P => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
];
export const len = (a: P): number => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const unit = (a: P): P => {
	const l = len(a) || 1;
	return [a[0] / l, a[1] / l, a[2] / l];
};

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerp = (a: P, b: P, t: number): P => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export const clamp = (v: number, a: number, b: number): number => (v < a ? a : Math.min(v, b));
/** 0 up to `a`, 1 from `b` on, and smoothly between. */
export const smooth = (a: number, b: number, v: number): number => {
	const t = clamp((v - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};

/** Somewhere on a body, and which way it lies: y along a limb, z its front, x across it. */
export interface Frame {
	o: P;
	x: P;
	y: P;
	z: P;
}
