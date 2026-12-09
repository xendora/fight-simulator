export interface V {
	x: number;
	y: number;
	z: number;
}

/** How close to the pole's line (as the sine of the angle) the limb must swing before the steady direction takes over. */
const FLIP_ZONE = 0.35;

/**
 * Two-bone IK (shoulder–elbow–hand, hip–knee–ankle). Places the middle joint
 * so both bones keep their length and the joint bends toward `pole`. An
 * unreachable target leaves the limb fully stretched toward it. With
 * `steady`, the bend eases toward that direction when the limb lines up
 * with the pole, instead of flipping.
 */
export function solveTwoBone(
	root: V,
	target: V,
	upper: number,
	lower: number,
	pole: V,
	outMid: V,
	outEnd: V,
	steady?: V,
): void {
	let dx = target.x - root.x;
	let dy = target.y - root.y;
	let dz = target.z - root.z;
	const raw = Math.hypot(dx, dy, dz);
	const reach = upper + lower - 1e-4;
	const dist = Math.min(Math.max(raw, Math.abs(upper - lower) + 1e-4), reach);
	if (raw < 1e-6) {
		dx = 0;
		dy = -1;
		dz = 0;
	} else {
		dx /= raw;
		dy /= raw;
		dz /= raw;
	}
	// Bend direction: the pole with its component along the limb removed.
	const along = pole.x * dx + pole.y * dy + pole.z * dz;
	let bx = pole.x - dx * along;
	let by = pole.y - dy * along;
	let bz = pole.z - dz * along;
	let bl = Math.hypot(bx, by, bz);
	if (steady) {
		// As the limb swings across the pole's line, the bend would flip sides in a
		// single frame. Near that line, ease over to a steady second direction instead,
		// so the elbow or knee turns round the limb smoothly.
		const pl = Math.hypot(pole.x, pole.y, pole.z) || 1;
		const share = Math.min(1, Math.max(0, 1 - bl / pl / FLIP_ZONE));
		if (share > 0) {
			const sa2 = steady.x * dx + steady.y * dy + steady.z * dz;
			let sx = steady.x - dx * sa2;
			let sy = steady.y - dy * sa2;
			let sz = steady.z - dz * sa2;
			const sl = Math.hypot(sx, sy, sz) || 1;
			sx /= sl;
			sy /= sl;
			sz /= sl;
			const k = share * share * (3 - 2 * share);
			const own = bl > 1e-6 ? 1 / bl : 0;
			bx = bx * own * (1 - k) + sx * k;
			by = by * own * (1 - k) + sy * k;
			bz = bz * own * (1 - k) + sz * k;
			bl = Math.hypot(bx, by, bz);
		}
	}
	if (bl < 1e-6) {
		// Pole lines up with the limb: pick any perpendicular.
		bx = -dz;
		by = 0;
		bz = dx;
		bl = Math.hypot(bx, by, bz) || 1;
		if (bl < 1e-6) {
			bx = 1;
			bl = 1;
		}
	}
	bx /= bl;
	by /= bl;
	bz /= bl;
	const cosA = (upper * upper + dist * dist - lower * lower) / (2 * upper * dist);
	const ca = Math.min(1, Math.max(-1, cosA));
	const sa = Math.sqrt(1 - ca * ca);
	outMid.x = root.x + (dx * ca + bx * sa) * upper;
	outMid.y = root.y + (dy * ca + by * sa) * upper;
	outMid.z = root.z + (dz * ca + bz * sa) * upper;
	outEnd.x = root.x + dx * dist;
	outEnd.y = root.y + dy * dist;
	outEnd.z = root.z + dz * dist;
}
