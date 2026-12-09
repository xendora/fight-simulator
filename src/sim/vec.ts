export interface Vec3 {
	x: number;
	y: number;
	z: number;
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export function copyVec(out: Vec3, v: Readonly<Vec3>): Vec3 {
	out.x = v.x;
	out.y = v.y;
	out.z = v.z;
	return out;
}

/** Shortest signed angle from a to b, in (-π, π]. */
export function angleDelta(a: number, b: number): number {
	let d = (b - a) % (2 * Math.PI);
	if (d > Math.PI) d -= 2 * Math.PI;
	if (d <= -Math.PI) d += 2 * Math.PI;
	return d;
}
