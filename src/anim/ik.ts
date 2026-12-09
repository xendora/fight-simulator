export interface V {
	x: number;
	y: number;
	z: number;
}

/**
 * Two-bone IK (shoulder–elbow–hand, hip–knee–ankle). Places the middle joint
 * so both bones keep their length and the joint bends toward `pole`. An
 * unreachable target leaves the limb fully stretched toward it.
 */
export function solveTwoBone(root: V, target: V, upper: number, lower: number, pole: V, outMid: V, outEnd: V): void {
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
