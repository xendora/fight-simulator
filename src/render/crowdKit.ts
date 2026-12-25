import * as THREE from "three/webgpu";
import type { KeepOut } from "../anim/limp";
import type { Lie, Terrain } from "../anim/terrain";
import type { Job } from "../content/crowd";
import { lid, merged, round, torsoRings, tube, type Wear } from "./crowdBodies";
import type { Ring } from "./heroShapes";

/**
 * What those who are at the fight for their work (`Person.job`) have on their backs and in their hands: the word on
 * their vests, front and back, and for the press a camera with a lamp on it and a microphone on a pole. Each is a part of
 * somebody like any other (see `Part`), in full and simply, in the crowd's own material; and there's none of it to be
 * drawn, with nobody at work.
 *
 * Shapes in metres, for the standard figure (`FIGURE`).
 */

type Shape = THREE.BufferGeometry;

/** What it says on somebody at work, and who has it. */
export type Word = "PRESS" | "POLICE" | "MEDIC";
export const WORD_OF: Readonly<Record<Job, Word>> = {
	camera: "PRESS",
	sound: "PRESS",
	police: "POLICE",
	medic: "MEDIC",
};
export const WORDS: readonly Word[] = ["PRESS", "POLICE", "MEDIC"];
/** What they wear it on (whatever they've got on under it: see AT_WORK in crowdWardrobe.ts). */
export const VEST: Wear = "jacket";

/** Its letters, five rows of them, as plain as can be: they're read from across a street. */
const LETTERS: Readonly<Record<string, readonly string[]>> = {
	C: ["###", "#..", "#..", "#..", "###"],
	D: ["##.", "#.#", "#.#", "#.#", "##."],
	E: ["###", "#..", "##.", "#..", "###"],
	I: ["#", "#", "#", "#", "#"],
	L: ["#..", "#..", "#..", "#..", "###"],
	M: ["#...#", "##.##", "#.#.#", "#...#", "#...#"],
	O: ["###", "#.#", "#.#", "#.#", "###"],
	P: ["###", "#.#", "###", "#..", "#.."],
	R: ["###", "#.#", "##.", "#.#", "#.#"],
	S: ["###", "#..", "###", "..#", "###"],
};
/**
 * Where it goes on a chest and on a back: from this high to that (from the pelvis up), and this far to each side of the
 * middle. Between two letters, this much of a square of theirs. How far off the cloth it is, and simply (its cloth is
 * another shape there).
 */
const PRINT = {
	front: { y: [0.35, 0.46], half: 0.135 },
	back: { y: [0.325, 0.475], half: 0.155 },
	gap: 0.8,
	off: 0.006,
	offSimply: 0.012,
	/** Simply, a letter's a plain block as wide as it is, and this share of its height: as much of it as there is of the letter. */
	block: 0.58,
	/** Cut at the edge of the cloth's faces, a scrap no bigger than this is left out, m2. */
	crumb: 4e-7,
} as const;
/** The sides a body has (see `torso`). */
const SIDES = 10;

interface Box {
	/** Left to right as it's read, and bottom to top (squares). */
	x: readonly [number, number];
	y: readonly [number, number];
}

/** A letter's squares put together into as few boxes as will do. */
function boxesOf(rows: readonly string[]): Box[] {
	const left = rows.map((r) => [...r].map((c) => c === "#"));
	const out: Box[] = [];
	const across = rows[0]?.length ?? 0;
	for (let y = 0; y < rows.length; y++)
		for (let x = 0; x < across; x++) {
			if (!left[y]?.[x]) continue;
			let [w, h] = [1, 1];
			while (left[y]?.[x + w]) w++;
			while (left[y + h]?.[x]) h++;
			// (Whichever way it goes on further.)
			if (h >= w) w = 1;
			else h = 1;
			for (let k = 0; k < Math.max(w, h); k++) (left[h > 1 ? y + k : y] as boolean[])[h > 1 ? x : x + k] = false;
			out.push({ x: [x, x + w], y: [rows.length - y - h, rows.length - y] });
		}
	return out;
}

/** Somewhere on a chest or a back as whoever wears it has it: to their left (x), and up from the pelvis. */
type At = readonly [number, number];

/** What there is of a flat piece on one side of a line: where this is over nought. */
function cut(piece: readonly At[], side: (p: At) => number): At[] {
	const out: At[] = [];
	piece.forEach((p, n) => {
		const q = piece[(n + 1) % piece.length] as At;
		const [a, b] = [side(p), side(q)];
		if (a >= 0) out.push(p);
		if (a * b < 0) out.push([p[0] + ((q[0] - p[0]) * a) / (a - b), p[1] + ((q[1] - p[1]) * a) / (a - b)]);
	});
	return out;
}

/** How big it is, m2. */
const areaOf = (piece: readonly At[]): number =>
	piece.reduce((sum, p, n) => {
		const q = piece[(n + 1) % piece.length] as At;
		return sum + (p[0] * q[1] - q[0] * p[1]) / 2;
	}, 0);

/**
 * One of the flat faces there are to a body between two of its rings, this many round from its left: where its cloth is
 * there (how far forward or back), and which way it faces, taken as the round thing it stands for.
 */
function face(a: Readonly<Ring>, b: Readonly<Ring>, k: number, front: boolean) {
	const up = (y: number) => (y - a.y) / (b.y - a.y);
	const mix = (p: number, q: number, y: number) => p + (q - p) * up(y);
	const deep = (r: Readonly<Ring>) => (front ? r.f : r.k);
	const corner = (r: Readonly<Ring>, k: number): At => {
		const at = (k / SIDES) * Math.PI * 2;
		const [c, p] = [Math.cos(at), 2 / (r.n ?? 2)];
		return [r.w * Math.sign(c) * Math.abs(c) ** p, (r.cz ?? 0) + deep(r) * Math.abs(Math.sin(at)) ** p];
	};
	const [left, right] = [k, k + 1].map((n) => [corner(a, n), corner(b, n)] as const) as [
		readonly [At, At],
		readonly [At, At],
	];
	const edge = (side: readonly [At, At], y: number) =>
		[mix(side[0][0], side[1][0], y), mix(side[0][1], side[1][1], y)] as const;
	return {
		/** As much of a piece as is on it. */
		on: (piece: readonly At[]): At[] =>
			[
				(p: At) => p[1] - a.y,
				(p: At) => b.y - p[1],
				(p: At) => edge(left, p[1])[0] - p[0],
				(p: At) => p[0] - edge(right, p[1])[0],
			].reduce((left, side) => cut(left, side), [...piece]),
		cloth: ([x, y]: At): { z: number; nx: number; nz: number } => {
			const [p, q] = [edge(left, y), edge(right, y)];
			const z = p[1] + ((x - p[0]) / (q[0] - p[0])) * (q[1] - p[1]);
			const [w, d, n] = [mix(a.w, b.w, y), mix(deep(a), deep(b), y), mix(a.n ?? 2, b.n ?? 2, y)];
			const nx = (Math.sign(x) * (Math.abs(x) / w) ** (n - 1)) / w;
			const nz = Math.max(1e-3, Math.abs(z) / d) ** (n - 1) / d;
			const l = Math.hypot(nx, nz);
			return { z: front ? z : -z, nx: nx / l, nz: ((front ? 1 : -1) * nz) / l };
		},
	};
}

/** A word on the front and on the back of a vest, each letter of it so many boxes, and each of those cut at the cloth's edges. */
function printed(word: Word, off: number, boxes: (rows: readonly string[]) => readonly Box[]): Shape {
	const rings = torsoRings(VEST);
	const pos: number[] = [];
	const nor: number[] = [];
	const uv: number[] = [];
	const index: number[] = [];
	const letters = [...word].map((l) => LETTERS[l] as readonly string[]);
	const wide = letters.reduce((n, l) => n + (l[0]?.length ?? 0), 0) + PRINT.gap * (letters.length - 1);
	for (const front of [true, false]) {
		const { y, half } = front ? PRINT.front : PRINT.back;
		const [each, tall] = [(half * 2) / wide, (y[1] - y[0]) / 5];
		const faces = rings
			.slice(1)
			.flatMap((b, n) => Array.from({ length: SIDES / 2 }, (_, k) => face(rings[n] as Ring, b, k, front)));
		// (From behind it runs the other way over them.)
		const way = front ? 1 : -1;
		let from = 0;
		for (const rows of letters) {
			for (const box of boxes(rows)) {
				const x = box.x.map((at) => (at + from) * each - half) as [number, number];
				const h = box.y.map((at) => y[0] + at * tall) as [number, number];
				const whole: At[] = [
					[way * x[0], h[0]],
					[way * x[1], h[0]],
					[way * x[1], h[1]],
					[way * x[0], h[1]],
				];
				for (const { on, cloth } of faces) {
					const piece = on(whole);
					if (Math.abs(areaOf(piece)) < PRINT.crumb) continue;
					const first = pos.length / 3;
					for (const p of piece) {
						const { z, nx, nz } = cloth(p);
						pos.push(p[0] + nx * off, p[1], z + nz * off);
						nor.push(nx, 0, nz);
						uv.push(p[0], p[1]);
					}
					for (let n = 2; n < piece.length; n++) index.push(first, first + n - 1, first + n);
				}
			}
			from += (rows[0]?.length ?? 0) + PRINT.gap;
		}
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
	geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
	geo.setIndex(index);
	return geo;
}
export const word = (w: Word): Shape => printed(w, PRINT.off, boxesOf);
export const wordSimply = (w: Word): Shape =>
	printed(w, PRINT.offSimply, (rows) => {
		const up = (5 * (1 - PRINT.block)) / 2;
		return [{ x: [0, rows[0]?.length ?? 0], y: [up, 5 - up] }];
	});

/** The lamp on a camera by itself, for a look whose light isn't in the material (see `CUT.camera`): just in front of the one on it. */
export const lamp = (): Shape => box(0.084, 0.054, 0.01, 0, 0.245, 0.131);

const box = (w: number, h: number, d: number, x: number, y: number, z: number): Shape =>
	new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/**
 * A camera, where it rests on a shoulder at the origin, looking +z: its lens, a handle over it, a lamp on the front of that
 * (`LAMP`: from so high up on, its front's lit), and a viewfinder out to the left of it, for the eye of whoever has it on
 * their right shoulder. And where that hand goes, on the grip of the lens, and the left, under it: their wrists.
 */
export const LAMP = 0.215;
export const LENS = { from: 0.12, to: 0.31, y: 0.085 } as const;
export const ON_CAMERA = [
	{ x: 0.045, y: -0.015, z: 0.23 },
	{ x: -0.075, y: 0.035, z: 0.2 },
] as const;
function lens(sides: number): Shape[] {
	const { from, to, y } = LENS;
	const rings: Ring[] = [round(from, 0.036), round(from + 0.09, 0.04), round(from + 0.1, 0.05), round(to, 0.053)];
	const front = round(to, 0.053);
	return [tube(rings, sides), lid(front, sides, to - 0.012, true)].map((g) =>
		g.rotateX(Math.PI / 2).translate(0, y, 0),
	);
}
export function camera(): Shape {
	return merged([
		box(0.095, 0.15, 0.25, 0, 0.08, 0),
		box(0.08, 0.12, 0.055, 0, 0.085, -0.152),
		box(0.02, 0.05, 0.02, 0, 0.18, -0.07),
		box(0.02, 0.05, 0.02, 0, 0.18, 0.09),
		box(0.024, 0.02, 0.21, 0, 0.21, 0.01),
		box(0.08, 0.05, 0.035, 0, 0.245, 0.11),
		box(0.075, 0.02, 0.02, 0.075, 0.162, 0.15),
		box(0.036, 0.036, 0.034, 0.122, 0.162, 0.15),
		box(0.02, 0.02, 0.17, -0.058, 0.15, 0.09),
		...lens(6),
	]);
}
export function cameraSimply(): Shape {
	return merged([
		box(0.095, 0.15, 0.3, 0, 0.08, -0.027),
		box(0.09, 0.09, LENS.to - LENS.from, 0, LENS.y, (LENS.from + LENS.to) / 2),
		box(0.05, 0.045, 0.2, 0, 0.245, 0.03),
	]);
}

/**
 * A microphone in its windshield (from `MIC` along) on a pole, +z along it: the origin where it's held furthest back.
 */
export const MIC = 1.86;
const POLE = { from: -0.14, to: MIC + 0.04, thick: 0.011 } as const;
export function boom(sides = 6, rings = 4): Shape {
	const at = (u: number) => round(MIC + 0.32 * u, 0.056 * Math.sin(Math.PI * (0.12 + 0.76 * u)) ** 0.5);
	const wind = [round(MIC, 0), ...Array.from({ length: rings }, (_, n) => at(n / (rings - 1))), round(MIC + 0.33, 0)];
	const pole = tube([round(POLE.from, POLE.thick), round(POLE.to, POLE.thick)], 4);
	return merged([pole, tube(wind, sides)].map((g) => g.rotateX(Math.PI / 2)));
}
export const boomSimply = (): Shape => boom(4, 2);

/**
 * How the pole's held (for the standard figure, from the neck: to the side the camera's on, up, forward). Up: across the
 * front of them and over whoever has the camera, a hand at the foot of it and the other this far along. Down (they're
 * running, or it'd be in front of the player's own camera): level at their side in one hand, half way along it.
 */
export const HOLD = {
	up: { at: [-0.13, -0.36, 0.11], way: [0.42, 0.6, 0.68], back: 0 },
	down: { at: [-0.29, -0.6, 0.06], way: [0.05, 0.14, 0.99], back: 0.86 },
	apart: 0.36,
} as const;
/** Nothing of theirs is further than this from their hips. */
export const REACH = 2.5;
/** How a camera sits: where on their right shoulder (from the neck), and how far it turns with the head on it. */
export const SITS = { x: -0.168, y: -0.012, z: -0.02, turn: 0.3, tip: 0.22 } as const;

/** What's dropped falls so fast (m/s²), is over on its side in so long (seconds), and keeps so much of its speed along the ground (a second). */
const FALLS = { gravity: 15, takes: 0.35, slides: 0.02 } as const;
/**
 * How it lies: as a box so big (half of it, metres), its middle so far along from where it's held; and rolled over so far.
 */
const LAID = {
	camera: { half: { x: 0.09, y: 0.068, z: 0.17 }, along: 0, roll: Math.PI / 2 },
	sound: { half: { x: 0.056, y: 0.05, z: (MIC + 0.33 - POLE.from) / 2 }, along: (MIC + 0.33 + POLE.from) / 2, roll: 0 },
} as const;
/** Whose hands are full of what they came with, and which it is. */
export type Carried = keyof typeof LAID;
export const carriedBy = (job: Job | null): Carried | null => (job && job in LAID ? (job as Carried) : null);

interface Dropped {
	/** Whose it was, in the crowd. */
	who: number;
	job: Carried;
	readonly at: THREE.Vector3;
	readonly vel: THREE.Vector3;
	/** How it was turned as it left their hands, which way it ends up (a turn), and how much of the way over it is. */
	readonly from: THREE.Quaternion;
	readonly yaw: THREE.Quaternion;
	over: number;
	/** How it lies there, on the ground as that is. */
	readonly lies: THREE.Quaternion;
	readonly size: number;
	down: boolean;
}

/**
 * What they had in their hands when they were knocked off their feet: it falls where they were, and there it lies for the
 * rest of the round. (Only to look at: nothing in the fight knows of it.)
 */
export class LostKit {
	readonly dropped: Dropped[] = [];
	private readonly q = new THREE.Quaternion();
	private readonly roll = new THREE.Quaternion();
	private readonly s = new THREE.Vector3();
	private readonly m = new THREE.Matrix4();
	private readonly v = new THREE.Vector3();
	private readonly p = { x: 0, y: 0, z: 0 };
	private readonly out = { x: 0, y: 0, z: 0 };
	private readonly lie: Lie = { up: 0, q: { x: 0, y: 0, z: 0, w: 1 } };

	reset(): void {
		this.dropped.length = 0;
	}

	/** Has somebody lost theirs? */
	has(who: number): boolean {
		return this.dropped.some((d) => d.who === who);
	}

	/** Out of their hands, from there, going so fast. */
	drop(who: number, job: Carried, from: Readonly<THREE.Matrix4>, vx: number, vy: number, vz: number): void {
		const at = new THREE.Vector3();
		const turned = new THREE.Quaternion();
		const size = new THREE.Vector3();
		(from as THREE.Matrix4).decompose(at, turned, size);
		// (It ends up lying the way it was pointing.)
		const along = this.v.set(0, 0, 1).applyQuaternion(turned);
		const yaw = new THREE.Quaternion().setFromAxisAngle(this.s.set(0, 1, 0), Math.atan2(along.x, along.z));
		const vel = new THREE.Vector3(vx, Math.min(2, vy), vz).multiplyScalar(0.6);
		this.dropped.push({ who, job, at, vel, from: turned, yaw, over: 0, lies: yaw.clone(), size: size.x, down: false });
	}

	/** A frame on. */
	update(dt: number, terrain: Terrain | null, keepOut?: KeepOut): void {
		for (const d of this.dropped) {
			const { half, along } = LAID[d.job];
			d.over = Math.min(1, d.over + dt / FALLS.takes);
			// (On whatever ground there is under it, in and out of a crater and over a kerb: it goes down with that, dug from under it.)
			const { p, lie } = this;
			const middle = this.v
				.set(0, 0, along * d.size)
				.applyQuaternion(d.yaw)
				.add(d.at);
			p.x = middle.x;
			p.y = half.y;
			p.z = middle.z;
			if (terrain) terrain.lay(p, half, d.yaw, lie);
			else Object.assign(lie, { up: 0, q: d.yaw });
			d.lies.set(lie.q.x, lie.q.y, lie.q.z, lie.q.w);
			const low = lie.up + half.y - this.v.set(0, 0, along * d.size).applyQuaternion(d.lies).y;
			if (!d.down) d.vel.y -= FALLS.gravity * dt;
			d.at.addScaledVector(d.vel, dt);
			if (d.down) d.vel.multiplyScalar(d.vel.lengthSq() > 1e-4 ? FALLS.slides ** dt : 0);
			else if (d.at.y > low) continue;
			d.at.y = low;
			d.vel.y = 0;
			d.down = true;
			// (Neither end of it in anything.)
			for (const end of [-1, 1]) {
				const at = this.v
					.set(0, 0, (along + end * half.z) * d.size)
					.applyQuaternion(d.lies)
					.add(d.at);
				p.x = at.x;
				p.y = at.y + 0.1;
				p.z = at.z;
				if (!keepOut?.(p, 0.12, this.out)) continue;
				d.at.x += this.out.x;
				d.at.z += this.out.z;
			}
		}
	}

	/** Where one of them is. */
	placed(d: Readonly<Dropped>): THREE.Matrix4 {
		this.roll.setFromAxisAngle(this.s.set(0, 0, 1), LAID[d.job].roll).premultiply(d.lies);
		this.q.slerpQuaternions(d.from, this.roll, d.over * d.over * (3 - 2 * d.over));
		return this.m.compose(d.at, this.q, this.s.setScalar(d.size));
	}
}
