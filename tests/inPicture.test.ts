import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { ROLL } from "../src/render/effects";
import { DEEPEST, InPicture, SHAKEN } from "../src/render/inPicture";
import { LIGHTS } from "../src/render/look";
import { SHAKE } from "../src/render/shake";

/** What can be in a frame's picture (src/render/inPicture.ts): never less than what is, and not much more. */

/** So many chances, the same every time. */
function chances(seed: number) {
	let s = seed;
	return (from: number, to: number) => {
		s = (s * 16807) % 2147483647;
		return from + (s / 2147483647) * (to - from);
	};
}

/** Cameras such as a fight, a film, a narrow window and one with a screen beside the picture have, anywhere in the block, looking about level or down. */
function cameras(rnd: (from: number, to: number) => number, count: number): THREE.PerspectiveCamera[] {
	return Array.from({ length: count }, (_, k) => {
		const c = new THREE.PerspectiveCamera([50, 50, 75, 14][k % 4], k % 5 === 4 ? 0.6 : 16 / 9, 0.1, 500);
		c.position.set(rnd(-28, 28), rnd(0.4, 7), rnd(-28, 28));
		c.lookAt(c.position.x + rnd(-1, 1), c.position.y + rnd(-0.9, 0.25), c.position.z + rnd(-1, 1));
		// (Made for the part of the window beside a screen, or over it, and drawn in all of it: see `GameView.room`.)
		if (k % 6 === 4) c.setViewOffset(704, 720, -576, 0, 1280, 720);
		if (k % 6 === 5) c.setViewOffset(390, 354, 0, 0, 390, 844);
		c.updateMatrixWorld();
		return c;
	});
}

/** The picture as it's taken, with a blow turning the camera as far as one does, every way. */
function* shaken(camera: THREE.PerspectiveCamera): Generator<THREE.Frustum> {
	const was = camera.quaternion.clone();
	const all = new THREE.Matrix4();
	for (const [roll, pitch, yaw] of [
		[0, 0, 0],
		...[-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].map((c) => [a, b, c] as [number, number, number]))),
	] as [number, number, number][]) {
		camera.quaternion.copy(was);
		camera.rotateZ(ROLL.most * roll);
		camera.rotateX(SHAKE.most * pitch);
		camera.rotateY(SHAKE.most * yaw);
		camera.updateMatrixWorld();
		all.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
		yield new THREE.Frustum().setFromProjectionMatrix(all);
	}
	camera.quaternion.copy(was);
	camera.updateMatrixWorld();
}

const suns = Object.values(LIGHTS).map(({ sun }) => new THREE.Vector3(...sun.from));

describe("what can be in the picture", () => {
	it("has all of what is, however a blow turns it", () => {
		const rnd = chances(3);
		const picture = new InPicture();
		const [p, middle] = [new THREE.Vector3(), new THREE.Vector3()];
		const squares = [new Uint8Array(15 * 15), new Uint8Array(30 * 30)] as const;
		const found = { ball: 0, shadow: 0, ground: 0 };
		for (const [k, camera] of cameras(rnd, 60).entries()) {
			const sun = suns[k % suns.length] as THREE.Vector3;
			picture.by(camera, sun);
			picture.ground(squares[0], 15, 4, -30, 1);
			picture.ground(squares[1], 30, 2, -30, 1);
			const taken = [...shaken(camera)];
			const seen = () => taken.some((f) => f.containsPoint(p));
			for (let n = 0; n < 400; n++) {
				// Somewhere in a ball: something small, somebody, a patch of cracks.
				const r = [0.1, 1.5, 4][n % 3] as number;
				middle.set(rnd(-30, 30), rnd(-1, n % 2 ? 2 : 14), rnd(-30, 30));
				p.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(r).add(middle);
				const { x, y, z } = middle;
				if (seen()) {
					found.ball++;
					expect(picture.sees(x, y, z, r), `${x}, ${y}, ${z}`).toBe(true);
				}
				// Its shadow, on anything from there down to the bottom of a hole in the road (or all the way to that).
				p.addScaledVector(sun, -(Math.min(1, rnd(0, 1.5)) * Math.max(0, p.y + DEEPEST)) / sun.y);
				if (seen()) {
					found.shadow++;
					expect(picture.sees(x, y, z, r, true), `the shadow of ${x}, ${y}, ${z}`).toBe(true);
				}
				// And somewhere on the ground, in squares of either size.
				p.set(x, rnd(-1, 1), z);
				if (!seen()) continue;
				found.ground++;
				for (const [out, across] of [
					[squares[0], 15],
					[squares[1], 30],
				] as const) {
					const at = (v: number) => Math.floor(((v + 30) / 60) * across);
					expect(out[at(z) * across + at(x)], `the ground at ${x}, ${z}`).toBe(1);
				}
			}
		}
		for (const [what, times] of Object.entries(found)) expect(times, what).toBeGreaterThan(2000);
	});

	it("has all of a box, and of its shadow, that is, and few that are well out of it", () => {
		const rnd = chances(11);
		const picture = new InPicture();
		const [p, ball] = [new THREE.Vector3(), new THREE.Sphere()];
		const found = { box: 0, shadow: 0, out: 0, kept: 0 };
		for (const [k, camera] of cameras(rnd, 60).entries()) {
			const sun = suns[k % suns.length] as THREE.Vector3;
			picture.by(camera, sun);
			const taken = [...shaken(camera)];
			const seen = () => taken.some((f) => f.containsPoint(p));
			for (let n = 0; n < 300; n++) {
				// As big as a building is, a long low one or a tower, or as small as a crate.
				const most = n % 3 ? 7 : 0.5;
				const half = new THREE.Vector3(rnd(0.2, most), rnd(0.2, most), rnd(0.2, most));
				const middle = new THREE.Vector3(rnd(-30, 30), half.y + rnd(-0.6, 1), rnd(-30, 30));
				const box = new THREE.Box3(middle.clone().sub(half), middle.clone().add(half));
				p.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiply(half).add(middle);
				if (seen()) {
					found.box++;
					expect(picture.seesBox(box), `${middle.toArray()}`).toBe(true);
				}
				p.addScaledVector(sun, -(rnd(0, 1) * Math.max(0, p.y + DEEPEST)) / sun.y);
				if (seen()) {
					found.shadow++;
					expect(picture.seesBox(box, true), `the shadow of ${middle.toArray()}`).toBe(true);
				}
				// (A box is a closer fit than the ball round it.)
				box.getBoundingSphere(ball);
				const { x, y, z } = ball.center;
				if (!picture.sees(x, y, z, ball.radius)) expect(picture.seesBox(box)).toBe(false);
				ball.radius *= 1.1;
				if (taken.some((f) => f.intersectsSphere(ball))) continue;
				found.out++;
				if (picture.seesBox(box)) found.kept++;
			}
		}
		expect(found.box).toBeGreaterThan(1000);
		expect(found.shadow).toBeGreaterThan(1000);
		expect(found.out).toBeGreaterThan(1000);
		expect(found.kept / found.out).toBeLessThan(0.05);
	});

	it("has the end of a low sun's shadow, though what throws it is metres away, and the end's down in a hole", () => {
		const rnd = chances(5);
		const picture = new InPicture();
		const sun = suns.reduce((low, s) => (s.y / s.length() < low.y / low.length() ? s : low)) as THREE.Vector3;
		const [p, all] = [new THREE.Vector3(), new THREE.Matrix4()];
		const frustum = new THREE.Frustum();
		let far = 0;
		for (const camera of cameras(rnd, 60)) {
			picture.by(camera, sun);
			all.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
			frustum.setFromProjectionMatrix(all);
			for (let n = 0; n < 800; n++) {
				const [x, y, z] = [rnd(-30, 30), rnd(-0.1, 0.2), rnd(-30, 30)] as const;
				p.set(x, y, z).addScaledVector(sun, -(y + DEEPEST) / sun.y);
				if (!frustum.containsPoint(p)) continue;
				if (!picture.sees(x, y, z, 0.05)) far++;
				expect(picture.sees(x, y, z, 0.05, true), `${x}, ${y}, ${z}`).toBe(true);
			}
		}
		expect(far).toBeGreaterThan(300);
	});

	it("has hardly anything that's well out of it", () => {
		const rnd = chances(8);
		const picture = new InPicture();
		const ball = new THREE.Sphere(new THREE.Vector3(), 0.1);
		const all = new THREE.Matrix4();
		let [out, kept] = [0, 0];
		for (const camera of cameras(rnd, 60)) {
			picture.by(camera, suns[0]);
			// (A little wider than it is.)
			const wide = camera.clone();
			wide.fov += (SHAKEN * 3.2 * 180) / Math.PI;
			wide.updateProjectionMatrix();
			all.multiplyMatrices(wide.projectionMatrix, wide.matrixWorldInverse);
			const frustum = new THREE.Frustum().setFromProjectionMatrix(all);
			for (let n = 0; n < 400; n++) {
				ball.center.set(rnd(-30, 30), rnd(0, 3), rnd(-30, 30));
				if (frustum.intersectsSphere(ball)) continue;
				out++;
				if (picture.sees(ball.center.x, ball.center.y, ball.center.z, ball.radius)) kept++;
			}
		}
		expect(out).toBeGreaterThan(10_000);
		expect(kept / out).toBeLessThan(0.02);
	});

	it("is everything, as big as can be, with no picture being taken", () => {
		const picture = new InPicture();
		const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
		expect(picture.sees(0, 0, 9000, 0.1)).toBe(true);
		const out = new Uint8Array(9);
		expect(picture.ground(out, 3, 2, -3, 1)).toBe(true);
		expect(picture.ground(out, 3, 2, -3, 1)).toBe(false);
		expect([...out]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
		expect(picture.size(0, 0, 9000)).toBe(Number.POSITIVE_INFINITY);
		// (It looks along -z.)
		picture.by(camera);
		expect(picture.sees(0, 0, 9000, 0.1)).toBe(false);
		expect(picture.sees(0, 0, -9000, 0.1)).toBe(true);
		expect(picture.ground(out, 3, 2, -3, 0)).toBe(true);
		expect([...out]).toEqual([1, 1, 1, 1, 1, 1, 0, 0, 0]);
		const behind = new THREE.Box3(new THREE.Vector3(-1, 0, 9000), new THREE.Vector3(1, 2, 9002));
		expect(picture.seesBox(behind)).toBe(false);
		picture.by(null);
		expect(picture.sees(0, 0, 9000, 0.1)).toBe(true);
		expect(picture.seesBox(behind)).toBe(true);
	});

	it("says how much of its height a metre takes, by how far off that is and how wide it's taken", () => {
		const picture = new InPicture();
		for (const fov of [14, 50, 75]) {
			const camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.1, 500);
			picture.by(camera);
			for (const away of [2, 15, 40]) {
				const height = 2 * away * Math.tan((fov * Math.PI) / 360);
				// (To one side of it as in the middle.)
				for (const x of [0, 1]) expect(picture.size(x, 0.5, -away)).toBeCloseTo(1 / height, 6);
			}
		}
	});
});
