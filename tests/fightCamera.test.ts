import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { CHASE, FightCamera, type Obstacle, type Sight } from "../src/render/fightCamera";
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

		it("waits a beat before swinging round when the opponent is suddenly behind", () => {
			const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
			const cam = chaseCamera();
			const dt = 1 / 60;
			const b = { x: 0, y: 0, z: 0 };
			let a = { x: -3, y: 0, z: 0 };
			for (let t = 0; t < 120; t++) cam.update(camera, a, b, bodyPoints(a, b), dt);
			const before = cam.yaw;
			a = { x: 3, y: 0, z: 0 };
			// For the length of the delay it holds where it was...
			const held = Math.floor(CHASE.delay / dt) - 1;
			for (let t = 0; t < held; t++) cam.update(camera, a, b, bodyPoints(a, b), dt);
			expect(cam.yaw).toBe(before);
			// ...and then it goes.
			for (let t = 0; t < 12; t++) cam.update(camera, a, b, bodyPoints(a, b), dt);
			expect(cam.yaw).not.toBe(before);
			// (A turn of the fight that isn't a flip, it follows at once.)
			const other = chaseCamera();
			let c = { x: -3, y: 0, z: 0 };
			for (let t = 0; t < 120; t++) other.update(camera, c, b, bodyPoints(c, b), dt);
			const was = other.yaw;
			c = { x: -2, y: 0, z: 2.2 };
			other.update(camera, c, b, bodyPoints(c, b), dt);
			expect(other.yaw).not.toBe(was);
		});

		describe("with walls about", () => {
			type Box = { min: Vec3; max: Vec3 };
			/** Sight for a few boxes: how far along the line the first of them is (1: none in the way). */
			const sightOf =
				(boxes: Box[]): Sight =>
				(from, to) => {
					let clear = 1;
					for (const box of boxes) {
						let t0 = Number.NEGATIVE_INFINITY;
						let t1 = Number.POSITIVE_INFINITY;
						let miss = false;
						for (const k of ["x", "y", "z"] as const) {
							const d = to[k] - from[k];
							if (Math.abs(d) < 1e-9) {
								if (from[k] < box.min[k] || from[k] > box.max[k]) miss = true;
								continue;
							}
							const u = (box.min[k] - from[k]) / d;
							const v = (box.max[k] - from[k]) / d;
							t0 = Math.max(t0, Math.min(u, v));
							t1 = Math.min(t1, Math.max(u, v));
						}
						if (miss || t1 < t0 || t1 <= 0 || t0 >= 1 || t0 <= 0) continue;
						clear = Math.min(clear, t0);
					}
					return clear;
				};
			const settle = (a: Vec3, b: Vec3, boxes: Box[]) => {
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				cam.sight = sightOf(boxes);
				let farthestIn = 0;
				for (let t = 0; t < 360; t++) {
					cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
					// How deep inside any of the boxes the camera is (it never should be).
					for (const box of boxes) {
						const p = camera.position;
						const inside = Math.min(
							p.x - box.min.x,
							box.max.x - p.x,
							p.y - box.min.y,
							box.max.y - p.y,
							p.z - box.min.z,
							box.max.z - p.z,
						);
						farthestIn = Math.max(farthestIn, inside);
					}
				}
				return { cam, camera, farthestIn };
			};
			// The player at the origin, the opponent 5 m off along −z: straight behind the player is +z.
			const a = { x: 0, y: 0, z: 0 };
			const b = { x: 0, y: 0, z: -5 };
			/** A tall building whose near face is `gap` metres behind the player. */
			const behind = (gap: number): Box => ({ min: { x: -20, y: 0, z: gap }, max: { x: 20, y: 30, z: gap + 10 } });

			it("is where it always was when nothing is in the way", () => {
				const open = settle(a, b, []);
				const far = settle(a, b, [behind(40)]);
				expect(far.camera.position.x).toBeCloseTo(open.camera.position.x, 6);
				expect(far.camera.position.z).toBeCloseTo(open.camera.position.z, 6);
				expect(far.cam.yaw).toBeCloseTo(open.cam.yaw, 6);
			});

			it("goes round to the side when a building is close behind the player, and never into it", () => {
				const open = settle(a, b, []);
				const walled = settle(a, b, [behind(1)]);
				expect(walled.farthestIn).toBeLessThanOrEqual(0);
				// On the player's side of the wall, with room to spare...
				expect(walled.camera.position.z).toBeLessThan(1 - CHASE.margin + 1e-6);
				// ...and still about as far from them as it likes to be, not on top of them.
				const away = Math.hypot(walled.camera.position.x, walled.camera.position.z);
				expect(away).toBeGreaterThan(Math.hypot(open.camera.position.x, open.camera.position.z) * 0.7);
				// It has turned well away from straight behind: the controls turn with it (they follow `yaw`).
				expect(Math.abs(Math.atan2(Math.sin(walled.cam.yaw), Math.cos(walled.cam.yaw)))).toBeGreaterThan(0.7);
				// Both fighters are in the picture.
				expect(onScreen(walled.camera, bodyPoints(a, b))).toBeLessThan(1);
			});

			it("takes the side it can see the opponent from", () => {
				// Walls behind the player; and a tower that hides the opponent from one side.
				for (const side of [-1, 1]) {
					const tower: Box = { min: { x: side * 3 - 1.2, y: 0, z: -6 }, max: { x: side * 3 + 1.2, y: 30, z: -2 } };
					const walled = settle(a, b, [behind(1), tower]);
					expect(walled.farthestIn).toBeLessThanOrEqual(0);
					// (The tower is on one side: the camera goes to the other.)
					expect(Math.sign(walled.camera.position.x)).toBe(-side);
				}
			});

			it("in a corner with no room anywhere, comes in close and looks down, still outside every wall", () => {
				const open = settle(a, b, []);
				const corner: Box[] = [
					behind(1),
					{ min: { x: 1.2, y: 0, z: -20 }, max: { x: 11, y: 30, z: 20 } },
					{ min: { x: -11, y: 0, z: -20 }, max: { x: -1.2, y: 30, z: 20 } },
				];
				const boxed = settle(a, b, corner);
				expect(boxed.farthestIn).toBeLessThanOrEqual(0);
				const away = Math.hypot(boxed.camera.position.x, boxed.camera.position.z);
				expect(away).toBeLessThan(Math.hypot(open.camera.position.x, open.camera.position.z) * 0.5);
				expect(boxed.cam.pitch).toBeGreaterThan(open.cam.pitch + 0.2);
				expect(boxed.cam.pitch).toBeLessThanOrEqual(CHASE.overheadPitch + 1e-9);
				// The player is still in the picture.
				expect(onScreen(boxed.camera, bodyPoints(a, a).slice(0, 2))).toBeLessThan(1);
			});

			it("in a room with a ceiling, stays low over the shoulder instead of looking down from overhead", () => {
				const open = settle(a, b, []);
				// A small room: walls a couple of metres off all round, and the floor above at 2.7 m.
				const room: Box[] = [
					behind(2),
					{ min: { x: -20, y: 0, z: -18 }, max: { x: 20, y: 30, z: -7 } },
					{ min: { x: 3, y: 0, z: -20 }, max: { x: 13, y: 30, z: 20 } },
					{ min: { x: -13, y: 0, z: -20 }, max: { x: -3, y: 30, z: 20 } },
					{ min: { x: -20, y: 2.7, z: -20 }, max: { x: 20, y: 3, z: 20 } },
				];
				const inside = settle(a, b, room);
				expect(inside.farthestIn).toBeLessThanOrEqual(0);
				// Under the ceiling, and not looking down any more steeply than out in the street.
				expect(inside.camera.position.y).toBeLessThan(2.7);
				expect(inside.cam.pitch).toBeLessThanOrEqual(Math.max(open.cam.pitch, CHASE.indoorPitch) + 1e-6);
				expect(inside.cam.pitch).toBeLessThan(CHASE.crampedPitch);
				// The opponent is in the picture, and the player from the hips up: over the shoulder, up close
				// (to see their feet too it would have to look down from over their head).
				const hipsUp = [
					{ x: a.x, y: 1, z: a.z },
					{ x: a.x, y: 1.8, z: a.z },
				];
				expect(onScreen(inside.camera, [...hipsUp, ...bodyPoints(b, b).slice(0, 2)])).toBeLessThan(1);
			});

			it("draws back out once there is room again", () => {
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				let boxes: Box[] = [behind(1)];
				cam.sight = (from, to) => sightOf(boxes)(from, to);
				for (let t = 0; t < 240; t++) cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
				boxes = [];
				for (let t = 0; t < 600; t++) cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
				const open = settle(a, b, []);
				expect(camera.position.x).toBeCloseTo(open.camera.position.x, 1);
				expect(camera.position.z).toBeCloseTo(open.camera.position.z, 1);
			});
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
