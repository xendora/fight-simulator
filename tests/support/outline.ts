import * as THREE from "three/webgpu";

/** Something drawn: its shape, and where it is. */
export interface Drawn {
	shape: THREE.BufferGeometry;
	at: THREE.Matrix4;
}

/** An outline, as a picture: whether there's anything there, `across` pixels each way, `metres` to one. */
export interface Outline {
	there: Uint8Array;
	across: number;
	metres: number;
}

/** What the faces turned to us cover, all of these together, looking along `way` at whatever's round this spot. */
export function outline(
	of: readonly Drawn[],
	way: Readonly<THREE.Vector3>,
	round: Readonly<THREE.Vector3>,
	reach: number,
	metres = 0.005,
): Outline {
	const across = Math.ceil((2 * reach) / metres);
	const there = new Uint8Array(across * across);
	const right = new THREE.Vector3(0, 1, 0);
	if (Math.abs(way.y) > 0.9) right.set(1, 0, 0);
	right.cross(way).normalize();
	const up = new THREE.Vector3().crossVectors(way, right).normalize();
	const p = new THREE.Vector3();
	for (const { shape, at } of of) {
		const pos = shape.getAttribute("position");
		const flat = Array.from({ length: pos.count }, (_, k) => {
			p.fromBufferAttribute(pos, k).applyMatrix4(at).sub(round);
			return [p.dot(right) / metres + across / 2, p.dot(up) / metres + across / 2] as const;
		});
		const { array } = shape.index as THREE.BufferAttribute;
		for (let k = 0; k < array.length; k += 3) {
			const [a, b, c] = [0, 1, 2].map((n) => flat[array[k + n] as number]) as [P2, P2, P2];
			if (side(a, b, c) <= 0) continue;
			const [xs, ys] = [0, 1].map((n) => [a, b, c].map((q) => q[n as 0 | 1])) as [number[], number[]];
			for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(across, Math.max(...ys)); y++)
				for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(across, Math.max(...xs)); x++) {
					const q = [x + 0.5, y + 0.5] as const;
					if (side(a, b, q) >= 0 && side(b, c, q) >= 0 && side(c, a, q) >= 0) there[y * across + x] = 1;
				}
		}
	}
	return { there, across, metres };
}
type P2 = readonly [number, number];
const side = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/**
 * How far the one outline is out from the other, on average, all the way along its edge (metres); and how much bigger
 * it is (a share).
 */
export function apart(a: Outline, b: Outline): { out: number; bigger: number } {
	let [wrong, edge, own, other] = [0, 0, 0, 0];
	for (const [k, x] of a.there.entries()) {
		const y = b.there[k] as number;
		own += x;
		other += y;
		if (x !== y) wrong++;
		if (x && [k - 1, k + 1, k - a.across, k + a.across].some((n) => !a.there[n])) edge++;
	}
	return { out: (wrong / edge) * a.metres, bigger: other / own - 1 };
}

/** So many ways to look, all round. */
export function allRound(count: number): THREE.Vector3[] {
	return Array.from({ length: count }, (_, i) => {
		const y = 1 - (2 * (i + 0.5)) / count;
		const [turn, r] = [i * Math.PI * (3 - Math.sqrt(5)), Math.sqrt(1 - y * y)];
		return new THREE.Vector3(Math.cos(turn) * r, y, Math.sin(turn) * r);
	});
}
