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
 * (metres along the ground from where the wave began), or -1 if not.
 */
export function inFront(w: Readonly<Front>, x: number, y: number, z: number, pad = 0): number {
	if (y > w.y + w.up + pad || y < w.y - w.down - pad) return -1;
	const rx = x - w.x;
	const rz = z - w.z;
	const d = Math.hypot(rx, rz);
	if (d < w.from || d >= w.to) return -1;
	const along = rx * w.dirX + rz * w.dirZ;
	if (along < -pad) return -1;
	const off = Math.abs(rx * w.dirZ - rz * w.dirX);
	return off > w.mouth + pad + Math.max(0, along) * w.spread ? -1 : d;
}

/** How much of a wave's strength is left `d` metres out, of the `reach` it has: 1 where it began, `edge` where it gives out. */
export function waveLeft(d: number, reach: number, edge: number): number {
	return 1 - (1 - edge) * Math.min(1, Math.max(0, d / reach));
}
