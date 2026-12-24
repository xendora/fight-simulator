import * as maths from "../maths";

/**
 * The front of a shockwave as it stood for one tick: the band it crossed
 * (`from` to `to` metres out from where it began), spreading as it goes.
 * Whatever needs to know what it reached asks `inFront`: the buildings, the
 * street's props, the crowd, the fighters. Each thing is asked by where its
 * middle is, so as the bands follow one another it is reached exactly once.
 */
export interface Front {
	/** Where it began (the hands that clapped), and the way it's going along the ground (a unit vector). */
	x: number;
	y: number;
	z: number;
	dirX: number;
	dirZ: number;
	/**
	 * How far down it's aimed: the height its line loses for every metre along it (0: it goes along the ground; under 0,
	 * down). Aimed down, it's as far out as it is straight there, and spreads all round its line.
	 */
	dirY: number;
	/** The band it crossed this tick, metres out. */
	from: number;
	to: number;
	/** Half its width where it began, and how much wider it gets each side for every metre on. */
	mouth: number;
	spread: number;
	/** How far above and below where it began it reaches. */
	up: number;
	down: number;
}

/**
 * Did the front cross a point this tick? `pad` is how big the thing there
 * is (so something wide is caught by its edge). Returns how far out it is
 * (metres from where the wave began: see `outTo`), or -1 if not.
 */
export function inFront(w: Readonly<Front>, x: number, y: number, z: number, pad = 0): number {
	if (y > w.y + w.up + pad || y < w.y - w.down - pad) return -1;
	const rx = x - w.x;
	const rz = z - w.z;
	const d = outTo(w, x, y, z);
	if (d < w.from || d >= w.to) return -1;
	const flat = rx * w.dirX + rz * w.dirZ;
	const along = w.dirY < 0 ? flat * levelOf(w) + (y - w.y) * w.dirY : flat;
	if (along < -pad) return -1;
	const off = w.dirY < 0 ? Math.sqrt(Math.max(0, d * d - along * along)) : Math.abs(rx * w.dirZ - rz * w.dirX);
	return off > w.mouth + pad + Math.max(0, along) * w.spread ? -1 : d;
}

/** How far out a point is from where a wave began: along the ground, or straight there for one that's aimed down. */
export function outTo(w: Readonly<Pick<Front, "x" | "y" | "z" | "dirY">>, x: number, y: number, z: number): number {
	return w.dirY < 0 ? maths.hypot(x - w.x, y - w.y, z - w.z) : maths.hypot(x - w.x, z - w.z);
}

/** How much of the way a wave goes is along the ground: 1 for a level one, less the further down it's aimed. */
export function levelOf(w: Readonly<Pick<Front, "dirY">>): number {
	return Math.sqrt(1 - w.dirY * w.dirY);
}

/** How much of a wave's strength is left `d` metres out, of the `reach` it has: 1 where it began, `edge` where it gives out. */
export function waveLeft(d: number, reach: number, edge: number): number {
	return 1 - (1 - edge) * Math.min(1, Math.max(0, d / reach));
}
