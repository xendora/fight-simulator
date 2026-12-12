import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { CHASE, FightCamera, type Obstacle } from "../src/render/fightCamera";
import type { Vec3 } from "../src/sim/vec";

function bodyPoints(a: Vec3, b: Vec3): Vec3[] {
	return [a, b].flatMap((p) => [p, { x: p.x, y: p.y + 1.8, z: p.z }]);
}

function onScreen(camera: PerspectiveCamera, points: Vec3[]): number {
	camera.updateMatrixWorld();
	let worst = 0;
	for (const p of points) {
		const v = new Vector3(p.x, p.y, p.z).project(camera);
		if (v.z >= 1) return Number.POSITIVE_INFINITY;
		worst = Math.max(worst, Math.abs(v.x), Math.abs(v.y));
	}
	return worst;
}

describe("fight camera", () => {
	it("keeps both fighters in frame while they circle, separate and leap", () => {
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
		const cam = new FightCamera();
		const dt = 1 / 60;
		let worst = 0;
		for (let t = 0; t < 60 * 30; t++) {
			const time = t * dt;
			// Fast circling at a changing radius, with occasional big jumps.
			const angle = time * 1.5;
			const radius = 3 + 10 * Math.abs(Math.sin(time * 0.3));
			const jump = Math.max(0, Math.sin(time * 2)) * 8;
			const a = {
				x: Math.cos(angle) * radius,
				y: 0,
				z: Math.sin(angle) * radius,
			};
			const b = { x: -a.x * 0.5, y: jump, z: -a.z * 0.5 };
			const points = bodyPoints(a, b);
			cam.update(camera, a, b, points, dt);
			worst = Math.max(worst, onScreen(camera, points));
		}
		expect(worst).toBeLessThanOrEqual(0.9);
	});

	it("frames the start of a fight with room to spare", () => {
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
		const a = { x: -4, y: 0, z: 0 };
		const b = { x: 4, y: 0, z: 0 };
		const points = bodyPoints(a, b);
		new FightCamera().update(camera, a, b, points, 1 / 60);
		expect(onScreen(camera, points)).toBeLessThan(0.7);
	});

	describe("from behind the player", () => {
		const chaseCamera = () => {
			const cam = new FightCamera();
			cam.chase = true;
			return cam;
		};

		it("never loses the player, however they are thrown about", () => {
			const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
			const cam = chaseCamera();
			const dt = 1 / 60;
			let worst = 0;
			for (let t = 0; t < 60 * 40; t++) {
				const time = t * dt;
				// The player is flung across the street and into the air, past an opponent who circles and climbs.
				const a = {
					x: 14 * Math.sin(time * 1.9),
					y: Math.max(0, Math.sin(time * 2.7)) * 9,
					z: 9 * Math.sin(time * 1.3),
				};
				const b = {
					x: 6 * Math.cos(time * 0.7),
					y: Math.max(0, Math.sin(time * 0.9)) * 14,
					z: 6 * Math.sin(time * 0.7),
				};
				const points = bodyPoints(a, b);
				cam.update(camera, a, b, points, dt);
				worst = Math.max(worst, onScreen(camera, points.slice(0, 2)));
			}
			expect(worst).toBeLessThanOrEqual(0.9);
		});

		it("shows both fighters in an ordinary exchange", () => {
			const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
			const cam = chaseCamera();
			let worst = 0;
			for (let t = 0; t < 60 * 20; t++) {
				const time = t / 60;
				const angle = time * 0.8;
				const radius = 1.5 + 5 * Math.abs(Math.sin(time * 0.4));
				const a = { x: Math.cos(angle) * radius, y: 0, z: Math.sin(angle) * radius };
				const b = { x: 0, y: Math.max(0, Math.sin(time * 1.5)) * 3, z: 0 };
				const points = bodyPoints(a, b);
				cam.update(camera, a, b, points, 1 / 60);
				worst = Math.max(worst, onScreen(camera, points));
			}
			expect(worst).toBeLessThanOrEqual(0.9);
		});

		it("makes forward the way to the opponent", () => {
			const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
			const cam = chaseCamera();
			const a = { x: 2, y: 0, z: -3 };
			const b = { x: -5, y: 0, z: 4 };
			for (let t = 0; t < 240; t++) cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
			// Forward on the stick is away from the camera (see `screenToWorld`).
			const forward = { x: -Math.sin(cam.yaw), z: -Math.cos(cam.yaw) };
			const sep = Math.hypot(b.x - a.x, b.z - a.z);
			expect(forward.x * ((b.x - a.x) / sep) + forward.z * ((b.z - a.z) / sep)).toBeGreaterThan(0.999);
			// And the camera is on the player's side of the fight.
			const toA = Math.hypot(camera.position.x - a.x, camera.position.z - a.z);
			const toB = Math.hypot(camera.position.x - b.x, camera.position.z - b.z);
			expect(toA).toBeLessThan(toB);
		});

		it("swings round steadily when the opponent ends up behind the player", () => {
			const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
			const cam = chaseCamera();
			const dt = 1 / 60;
			const b = { x: 0, y: 0, z: 0 };
			let a = { x: -3, y: 0, z: 0 };
			for (let t = 0; t < 120; t++) cam.update(camera, a, b, bodyPoints(a, b), dt);
			// Thrown clean over the opponent's hip: the fight now faces the other way.
			a = { x: 3, y: 0, z: 0 };
			let fastest = 0;
			let before = cam.yaw;
			for (let t = 0; t < 240; t++) {
				cam.update(camera, a, b, bodyPoints(a, b), dt);
				fastest = Math.max(fastest, Math.abs(Math.atan2(Math.sin(cam.yaw - before), Math.cos(cam.yaw - before))));
				before = cam.yaw;
			}
			expect(fastest).toBeLessThanOrEqual(CHASE.maxTurn * dt + 1e-9);
			// It gets there all the same.
			expect(Math.abs(Math.atan2(Math.sin(cam.yaw - Math.PI / 2), Math.cos(cam.yaw - Math.PI / 2)))).toBeLessThan(0.05);
		});

		it("looks down over a car that would hide the player", () => {
			const a = { x: 0, y: 0, z: 0 };
			const b = { x: 0, y: 0, z: -6 };
			const settle = (obstacles: Obstacle[]) => {
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				for (let t = 0; t < 240; t++) cam.update(camera, a, b, bodyPoints(a, b), 1 / 60, obstacles);
				return { cam, camera };
			};
			const open = settle([]);
			// A car parked across the line from the camera to the player, a couple of metres behind them.
			const at = open.camera.position;
			const along = Math.hypot(at.x, at.z);
			const car: Obstacle = {
				x: (at.x / along) * 2.2,
				z: (at.z / along) * 2.2,
				yaw: 0.3,
				halfX: 1,
				halfZ: 1,
				top: 1.5,
			};
			const blocked = settle([car]);
			expect(blocked.cam.pitch).toBeGreaterThan(open.cam.pitch + 0.1);
			expect(blocked.cam.pitch).toBeLessThanOrEqual(CHASE.maxPitch + 1e-9);
			// A car off to one side changes nothing.
			const aside = settle([{ ...car, x: car.x + 6 * (at.z / along), z: car.z - 6 * (at.x / along) }]);
			expect(aside.cam.pitch).toBeCloseTo(open.cam.pitch, 6);
			// Nor does one the player is standing on.
			const under = settle([{ x: 0, z: 0, yaw: 0, halfX: 2, halfZ: 1, top: 0 }]);
			expect(under.cam.pitch).toBeCloseTo(open.cam.pitch, 6);
		});
	});
});
