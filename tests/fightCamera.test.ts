import { PerspectiveCamera, Vector3 } from "three";
import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { SUPER_HURL } from "../src/content/grabs";
import { THROW } from "../src/content/props";
import {
	CHASE,
	FightCamera,
	heldOver,
	hurlOf,
	type Obstacle,
	type Sight,
	SWEEP,
	streetObstacles,
} from "../src/render/fightCamera";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import type { PropBox, Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { ChaseShot, hides } from "./support/camera";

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

		/** The chase view settled on two fighters standing `gap` metres apart, the opponent `up` metres above. */
		const settled = (gap: number, { up = 0, aspect = 16 / 9, ko = false } = {}) => {
			const camera = new PerspectiveCamera(50, aspect, 0.1, 500);
			const cam = chaseCamera();
			cam.knockout(ko);
			const a = { x: 0, y: 0, z: 0 };
			const b = { x: 0, y: up, z: -gap };
			const points = bodyPoints(a, b);
			for (let t = 0; t < 300; t++) cam.update(camera, a, b, points, 1 / 60);
			camera.updateMatrixWorld();
			const tall = (k: number) => {
				const feet = new Vector3(points[k]?.x, points[k]?.y, points[k]?.z).project(camera);
				const head = new Vector3(points[k + 1]?.x, points[k + 1]?.y, points[k + 1]?.z).project(camera);
				return (head.y - feet.y) / 2;
			};
			// How much of a punch at the opponent goes across the picture (1: all of it, 0: straight away from the camera).
			const look = camera.getWorldDirection(new Vector3());
			return { camera, cam, a, b, points, tall, across: Math.sqrt(1 - look.z ** 2) };
		};

		it("comes in for an exchange: nearer, and further round, so a blow is seen going across the picture", () => {
			const near = settled(1.2);
			const far = settled(8);
			expect(near.cam.distance).toBeLessThan(CHASE.minDistance * 0.9);
			// Each of them a bit under a third of the picture's height: 23 to 26% is too small to see a blow land by.
			for (const k of [0, 2]) {
				expect(near.tall(k)).toBeGreaterThan(0.27);
				expect(near.tall(k)).toBeLessThan(0.33);
			}
			expect(near.across).toBeGreaterThan(0.65);
			expect(far.across).toBeLessThan(0.5);
			expect(onScreen(near.camera, near.points)).toBeLessThan(0.9);
			// Forward on the stick is still straight at them, and the player is still the nearer of the two.
			expect(Math.cos(near.cam.yaw)).toBeGreaterThan(0.999);
			const p = near.camera.position;
			expect(Math.hypot(p.x, p.z)).toBeLessThan(Math.hypot(p.x, p.z + 1.2));
		});

		it("goes round the player as the two of them close in, and doesn't come at them", () => {
			// (It used to come 1.3 m nearer to them, and the project owner found that too near.)
			const away = [1.2, 2, 3, 4, 5, 6, 8].map((gap) => {
				const { x, z } = settled(gap).camera.position;
				return Math.hypot(x, z);
			});
			expect(Math.min(...away)).toBeGreaterThan(5);
			expect(Math.max(...away) - Math.min(...away)).toBeLessThan(0.6);
		});

		it("stays further back in a narrow window, which the two of them would fill from edge to edge", () => {
			const wide = settled(1.2);
			const narrow = settled(1.2, { aspect: 0.73 });
			expect(narrow.cam.distance).toBeGreaterThan(wide.cam.distance + 0.8);
			// (A tall, narrow window: never further than the usual view for it.)
			expect(narrow.cam.distance).toBeLessThanOrEqual(CHASE.minDistance + 1e-6);
			// What it takes in from side to side, where they are.
			const across = 2 * narrow.cam.distance * Math.tan((25 * Math.PI) / 180) * 0.73;
			expect(across).toBeGreaterThanOrEqual(CHASE.close.across - 0.01);
			// A window of any ordinary shape gets the whole of the close view.
			expect(settled(1.2, { aspect: 4 / 3 }).cam.distance).toBeCloseTo(wide.cam.distance, 2);
		});

		it("shows a knockout from as near as it would from the usual view, and no nearer", () => {
			expect(settled(1.2, { ko: true }).cam.distance).toBeGreaterThanOrEqual(CHASE.minDistance * 0.7 - 1e-6);
		});

		describe("the player's own back in close", () => {
			/** How far the opponent stands to the side of the player in the picture (metres, right of them positive). */
			const beside = (camera: PerspectiveCamera, a: Vec3, b: Vec3) => {
				const x = a.x - camera.position.x;
				const z = a.z - camera.position.z;
				const far = Math.hypot(x, z);
				const across = ((b.x - a.x) * -z + (b.z - a.z) * x) / far;
				return across;
			};
			/** Settled toe to toe, and then the opponent goes round the player by `turn` in a quarter of a second. */
			const roundThem = (turn: number, gap: number) => {
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				const a = { x: 0, y: 0, z: 0 };
				const at = (angle: number) => ({ x: Math.sin(angle) * gap, y: 0, z: -Math.cos(angle) * gap });
				let covered = 0;
				let changes = 0;
				let was = 0;
				for (let t = 0; t < 480; t++) {
					const b = at(turn * Math.min(1, Math.max(0, (t - 240) / 15)));
					cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
					if (t < 240) continue;
					const off = beside(camera, a, b);
					if (Math.abs(off) < 0.3) covered++;
					if (Math.sign(off) !== was && was !== 0) changes++;
					was = Math.sign(off);
				}
				return { covered, changes };
			};

			it("doesn't stay over the opponent, whichever way they've gone round each other", () => {
				for (const gap of [1.1, 1.5])
					for (let turn = -3; turn <= 3; turn += 0.25) {
						const { covered, changes } = roundThem(turn, gap);
						// Half a second of the four that follow at most (it was well over that, toe to toe), and once over
						// their back and on: never back and forth across it.
						expect(covered, `${turn} round, ${gap} m apart`).toBeLessThanOrEqual(30);
						expect(changes, `${turn} round, ${gap} m apart`).toBeLessThanOrEqual(2);
					}
			});

			it("goes a little further round, and no more than that", () => {
				// The opponent straight past the player's shoulder: as it was, in front of the camera and behind their back.
				const seenAt = (turn: number) => {
					const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
					const cam = chaseCamera();
					const a = { x: 0, y: 0, z: 0 };
					const b = { x: Math.sin(turn) * 0.9, y: 0, z: -Math.cos(turn) * 0.9 };
					const from = { x: 0, y: 0, z: -0.95 };
					// (Within arm's length it holds its side, so an opponent stepping round there stays where they are to it.)
					for (let t = 0; t < 240; t++) cam.update(camera, a, from, bodyPoints(a, from), 1 / 60);
					const before = Math.atan2(camera.position.x, camera.position.z);
					for (let t = 0; t < 240; t++) cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
					return Math.atan2(camera.position.x, camera.position.z) - before;
				};
				for (const turn of [-1.1, -0.9, -0.6]) {
					expect(Math.abs(seenAt(turn))).toBeGreaterThan(0.05);
					expect(Math.abs(seenAt(turn))).toBeLessThanOrEqual(CHASE.close.past + 0.01);
				}
			});

			it("goes round to the left of them over their left shoulder, when that's where there's room", () => {
				// A wall along the right of the two of them, toe to toe: it goes round to the left.
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				cam.sight = (from, to) => {
					const wall = 0.9;
					return to.x <= wall || from.x > wall ? 1 : (wall - from.x) / (to.x - from.x);
				};
				const a = { x: 0, y: 0, z: 0 };
				const b = { x: 0, y: 0, z: -1.3 };
				for (let t = 0; t < 360; t++) cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
				expect(camera.position.x).toBeLessThan(0);
				// (Over the left shoulder, so the opponent is to the left of them in the picture, well clear.)
				expect(beside(camera, a, b)).toBeLessThan(-0.6);
			});
		});

		it("draws back out as they part, without a jolt", () => {
			const { cam, camera, a } = settled(1.2);
			let was = camera.position.clone();
			let fastest = 0;
			for (let t = 0; t < 180; t++) {
				// Knocked away at 10 m/s, to 9 m off.
				const b = { x: 0, y: 0, z: -Math.min(9, 1.2 + (t * 10) / 60) };
				cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
				fastest = Math.max(fastest, camera.position.distanceTo(was) * 60);
				was = camera.position.clone();
			}
			const far = settled(9);
			expect(camera.position.distanceTo(far.camera.position)).toBeLessThan(0.3);
			expect(fastest).toBeLessThan(12);
		});

		it("looks up at an opponent above, and down at one below", () => {
			const level = settled(6);
			expect(settled(6, { up: 6 }).cam.pitch).toBeLessThan(level.cam.pitch - 0.1);
			expect(settled(6, { up: -4 }).cam.pitch).toBeGreaterThan(level.cam.pitch + 0.1);
		});

		it("pushes in at a heavy blow, up close too, and nobody leaves the picture for it", () => {
			for (const gap of [1.2, 3, 7]) {
				const { cam, camera, a, b, points } = settled(gap);
				const before = camera.position.length();
				cam.punch(1);
				let nearest = before;
				let worst = 0;
				for (let t = 0; t < 60; t++) {
					// (And let go a few frames on, knocking the camera along with them.)
					if (t === 10) cam.knock(1, { x: 0, y: 0.3, z: -0.95 });
					cam.update(camera, a, b, points, 1 / 60);
					nearest = Math.min(nearest, camera.position.length());
					worst = Math.max(worst, onScreen(camera, points));
				}
				expect(nearest, `${gap} m apart`).toBeLessThan(before * 0.95);
				expect(worst, `${gap} m apart`).toBeLessThan(1);
				// It's back where it was soon after.
				for (let t = 0; t < 60; t++) cam.update(camera, a, b, points, 1 / 60);
				expect(camera.position.length()).toBeCloseTo(before, 1);
			}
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

			describe("sweeping in as a round starts", () => {
				/** Where it starts from, against the plain view of the same two: how far round (signed), and how far down it ever looks. */
				const sweep = (side: number, boxes: Box[], obstacles: Obstacle[] = []) => {
					const plain = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
					const still = chaseCamera();
					still.sight = sightOf(boxes);
					still.update(plain, a, b, bodyPoints(a, b), 1 / 60, obstacles);
					const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
					const cam = chaseCamera();
					cam.sight = sightOf(boxes);
					cam.sweepIn(side);
					const about = (c: PerspectiveCamera) => Math.atan2(c.position.x - cam.target.x, c.position.z - cam.target.z);
					let round = 0;
					let steepest = 0;
					for (let t = 0; t < 150; t++) {
						cam.update(camera, a, b, bodyPoints(a, b), 1 / 60, obstacles);
						if (t === 0) round = about(camera) - about(plain);
						steepest = Math.max(steepest, cam.pitch);
					}
					return { round, steepest, settled: Math.abs(about(camera) - about(plain)) };
				};

				it("comes from the side asked for, all the way, with room for it", () => {
					for (const side of [-1, 1]) {
						const open = sweep(side, []);
						expect(open.round * side).toBeCloseTo(SWEEP.turn, 2);
						expect(open.settled).toBeLessThan(0.01);
					}
				});

				it("comes from the other side when there's a wall on that one, and takes less of a sweep between two", () => {
					/** A long wall down one side of the street behind the player. */
					const beside = (side: number, gap: number): Box => ({
						min: { x: side > 0 ? gap : -gap - 10, y: 0, z: 0.5 },
						max: { x: side > 0 ? gap + 10 : -gap, y: 30, z: 30 },
					});
					const level = sweep(1, []).steepest;
					const [right, left] = [beside(1, 4), beside(-1, 1.2)];
					for (const [side, wall] of [[1, right] as const, [-1, left] as const]) {
						const other = sweep(side, [wall]);
						expect(other.round * -side).toBeGreaterThan(SWEEP.turn * 0.7);
						expect(other.steepest).toBeCloseTo(level, 6);
						const between = sweep(side, [left, right]);
						expect(Math.abs(between.round)).toBeGreaterThan(0.1);
						expect(Math.abs(between.round)).toBeLessThan(SWEEP.turn * 0.7);
						expect(between.steepest).toBeCloseTo(level, 6);
					}
				});

				it("keeps off a parked car it would have to look down over", () => {
					const car: Obstacle = { x: 3.4, z: 1.6, yaw: 0, halfX: 1, halfZ: 2.2, top: 1.5 };
					const round = sweep(1, [], [car]);
					expect(round.round).toBeLessThan(0);
					expect(round.steepest).toBeCloseTo(sweep(1, []).steepest, 6);
				});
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

			it("up against them in a cupboard of a room, doesn't whip round as they roll over, and keeps them in the picture", () => {
				/** A room 2.3 m square with a ceiling, and the player lying on the floor of it, turning right over. */
				const wall = (x: number, z: number): Box => ({
					min: { x: x * 5 - 3.85, y: 0, z: z * 5 - 3.85 },
					max: { x: x * 5 + 3.85, y: 30, z: z * 5 + 3.85 },
				});
				const ceiling: Box = { min: { x: -9, y: 2.9, z: -9 }, max: { x: 9, y: 3.2, z: 9 } };
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				cam.sight = sightOf([wall(1, 0), wall(-1, 0), wall(0, 1), wall(0, -1), ceiling]);
				const looks = new Vector3();
				const was = new Vector3();
				let fastest = 0;
				let lost = 0;
				for (let t = 0; t < 240; t++) {
					// (Over in a quarter of a second, and back, and over again, once it has settled.)
					const over = t < 120 ? 0 : (t - 120) * (Math.PI / 15);
					const lying = { x: Math.cos(over) * 0.85, z: Math.sin(over) * 0.85 };
					const body = [
						{ x: a.x + lying.x, y: 0.2, z: a.z + lying.z },
						{ x: a.x - lying.x, y: 0.3 + 0.5 * Math.abs(Math.sin(over)), z: a.z - lying.z },
						{ x: b.x, y: 0, z: b.z },
						{ x: b.x, y: 1.8, z: b.z },
					];
					cam.update(camera, a, b, body, 1 / 60);
					camera.getWorldDirection(looks);
					if (t > 121) fastest = Math.max(fastest, (was.angleTo(looks) * 180) / Math.PI);
					was.copy(looks);
					if (t > 60) lost += onScreen(camera, [{ x: a.x, y: 0.6, z: a.z }]) > 1.6 ? 1 : 0;
				}
				// (Degrees a frame. It was over nine here, and in a fight over a hundred, from their head to their feet and back.)
				expect(fastest).toBeLessThan(4);
				expect(lost).toBe(0);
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

			/** Walls this far off all round the player, and open above. */
			const pit = (gap: number): Box[] => [
				behind(gap),
				{ min: { x: -20, y: 0, z: -gap - 10 }, max: { x: 20, y: 30, z: -gap } },
				{ min: { x: gap, y: 0, z: -20 }, max: { x: gap + 10, y: 30, z: 20 } },
				{ min: { x: -gap - 10, y: 0, z: -20 }, max: { x: -gap, y: 30, z: 20 } },
			];
			/** A ceiling this high. */
			const ceiling = (y: number): Box => ({ min: { x: -20, y, z: -20 }, max: { x: 20, y: y + 0.3, z: 20 } });

			it("comes in closer before it goes round", () => {
				const open = settle(a, b, []);
				const walled = settle(a, b, [behind(4)]);
				// Over the same shoulder, and forward is where it was...
				expect(Math.sign(walled.camera.position.x)).toBe(Math.sign(open.camera.position.x));
				expect(Math.abs(Math.sin(walled.cam.yaw))).toBeLessThan(0.02);
				// ...only nearer.
				const away = (c: PerspectiveCamera) => Math.hypot(c.position.x, c.position.z);
				expect(away(walled.camera)).toBeLessThan(away(open.camera) * 0.75);
				expect(onScreen(walled.camera, bodyPoints(a, b))).toBeLessThan(1);
			});

			it("holds its side: the one with a little more room, now this one and now that, isn't worth going over for", () => {
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				const near = { x: 0, y: 0, z: -2.5 };
				// A wall at their back, and one off to either side.
				const sides = [-1, 1].map((k) => ({
					min: { x: k * 5.5 - 0.5, y: 0, z: -20 },
					max: { x: k * 5.5 + 0.5, y: 30, z: 20 },
				}));
				cam.sight = sightOf([behind(1), ...sides]);
				let side = 0;
				let changes = 0;
				for (let t = 0; t < 600; t++) {
					// The two of them go from side to side between the walls, a metre and more each way, over and over.
					const x = 1.2 * Math.sin(t / 15);
					const [p, q] = [
						{ ...a, x },
						{ ...near, x },
					];
					cam.update(camera, p, q, bodyPoints(p, q), 1 / 60);
					const now = Math.sign(camera.position.x - x);
					if (side !== 0 && now !== side) changes++;
					side = now;
				}
				expect(changes).toBeLessThanOrEqual(1);
			});

			it("goes round no faster than it needs to with the opponent in the picture, and never too fast", () => {
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				let boxes: Box[] = [];
				cam.sight = (from, to) => sightOf(boxes)(from, to);
				/** Which way it looks. */
				const about = () => {
					const look = camera.getWorldDirection(new Vector3());
					return Math.atan2(look.x, look.z);
				};
				const near = { x: 0, y: 0, z: -2.5 };
				for (let t = 0; t < 120; t++) cam.update(camera, a, near, bodyPoints(a, near), 1 / 60);
				let was = about();
				let fastest = 0;
				// Walls come and go behind them.
				for (let t = 0; t < 900; t++) {
					boxes = t % 300 < 150 ? [behind(1.8)] : [];
					cam.update(camera, a, near, bodyPoints(a, near), 1 / 60);
					const now = about();
					fastest = Math.max(fastest, Math.abs(Math.atan2(Math.sin(now - was), Math.cos(now - was))) * 60);
					was = now;
				}
				expect(fastest).toBeGreaterThan(0.5);
				expect(fastest).toBeLessThanOrEqual(CHASE.easyTurn * 1.02);
			});

			it("looks down steeply only from right on top of them", () => {
				for (const gap of [2.5, 3, 4, 5, 6]) {
					const { cam, camera } = settle(a, { x: 1.2, y: 0, z: -1.2 }, pit(gap));
					expect((cam.pitch * 180) / Math.PI, `walls ${gap} m off`).toBeLessThan(35);
					expect(onScreen(camera, bodyPoints(a, a).slice(0, 2))).toBeLessThan(1);
				}
				// (In a shaft there's only over their head.)
				expect(settle(a, { x: 0.6, y: 0, z: -0.6 }, pit(1.1)).cam.pitch).toBeGreaterThan(CHASE.crampedPitch);
			});

			it("keeps the player's head and feet in the picture, however cramped it is", () => {
				for (const gap of [1, 1.2, 1.5, 2, 2.5, 3, 4])
					for (const height of [30, 5, 3.2, 2.6]) {
						const boxes = [...pit(gap), ...(height < 30 ? [ceiling(height)] : [])];
						const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
						const cam = chaseCamera();
						cam.sight = sightOf(boxes);
						let worst = 0;
						for (let t = 0; t < 360; t++) {
							// (Turning on the spot, and round each other.)
							const angle = t / 40;
							const b = { x: 0.8 * Math.sin(angle), y: 0, z: 0.8 * Math.cos(angle) };
							cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
							worst = Math.max(worst, onScreen(camera, bodyPoints(a, a).slice(0, 2)));
						}
						expect(worst, `walls ${gap} m off, ${height} m high`).toBeLessThanOrEqual(1);
					}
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

		describe("a car right beside the player", () => {
			const a = { x: 0, y: 0, z: 0 };
			const b = { x: 0, y: 0, z: -1.6 };
			const beside = (obstacles: Obstacle[], sight: Sight | null = null) => {
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				cam.sight = sight;
				for (let t = 0; t < 240; t++) cam.update(camera, a, b, bodyPoints(a, b), 1 / 60, obstacles);
				return { cam, camera };
			};
			const open = beside([]);
			const side = Math.sign(open.camera.position.x);
			/** One parked along the street with its flank 40 cm from their middle, on this side of them. */
			const parked = (k: number): Obstacle => ({ x: k * 1.35, z: 0.5, yaw: 0, halfX: 0.95, halfZ: 2.2, top: 1.5 });

			it("isn't looked over, when it isn't what's in the way", () => {
				expect(beside([parked(-side)]).cam.pitch).toBeCloseTo(open.cam.pitch, 6);
			});

			it("on the camera's own side sends it over the other shoulder, no steeper", () => {
				const other = beside([parked(side)], () => 1);
				expect(Math.sign(other.camera.position.x)).toBe(-side);
				expect(other.cam.pitch).toBeCloseTo(open.cam.pitch, 6);
			});

			it("cut in two is only as much in the way as what's left of it", () => {
				// (With nothing to be seen past, there's only over it.)
				const whole = beside([parked(side)]);
				expect(whole.cam.pitch).toBeGreaterThan(open.cam.pitch + 0.1);
				// What's left is the half ahead of them: the camera looks through where the other was.
				const half = beside([{ ...parked(side), cut: { x: 0, z: -1, d: -0.8 } }]);
				expect(half.cam.pitch).toBeCloseTo(open.cam.pitch, 6);
			});
		});

		it("is in no hurry for an opponent a long way off", () => {
			const fastest = (far: number) => {
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				const a = { x: 0, y: 0, z: 0 };
				const at = (angle: number) => ({ x: far * Math.sin(angle), y: 0, z: far * Math.cos(angle) });
				for (let t = 0; t < 120; t++) cam.update(camera, a, at(0), bodyPoints(a, at(0)), 1 / 60);
				let was = cam.yaw;
				let most = 0;
				// Gone round to the other side of the player, all at once.
				for (let t = 0; t < 240; t++) {
					const b = at(2.4);
					cam.update(camera, a, b, bodyPoints(a, b), 1 / 60);
					most = Math.max(most, Math.abs(Math.atan2(Math.sin(cam.yaw - was), Math.cos(cam.yaw - was))) * 60);
					was = cam.yaw;
				}
				return most;
			};
			expect(fastest(CHASE.hurry[1] + 1)).toBeLessThanOrEqual(CHASE.easyTurn + 1e-6);
			expect(fastest(4)).toBeGreaterThan(CHASE.easyTurn * 1.2);
		});

		describe("a super hurl", () => {
			const { release, speed, height } = SUPER_HURL;
			/** To the wall, and how long that takes. */
			const far = 40;
			const flight = Math.ceil((far / speed) * 60);
			/**
			 * One along −z with nothing in the way, frame by frame: swung once round, let go of, and two seconds past the wall.
			 * `thrown`: it's the player who is.
			 */
			const watch = (thrown: boolean, ko = false) => {
				const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
				const cam = chaseCamera();
				const still = { x: 0, y: 0, z: 0 };
				const show = (other: Vec3) => {
					const [a, b] = thrown ? [other, still] : [still, other];
					const points = bodyPoints(a, b);
					cam.update(camera, a, b, points, 1 / 60);
					const look = camera.getWorldDirection(new Vector3());
					return {
						mine: onScreen(camera, points.slice(0, 2)),
						theirs: onScreen(camera, points.slice(2)),
						/** How far off the way they go it looks, and how far down (degrees). */
						off: (Math.abs(Math.atan2(look.x, -look.z)) * 180) / Math.PI,
						down: (Math.asin(-look.y) * 180) / Math.PI,
						away: Math.hypot(camera.position.x - a.x, camera.position.z - a.z),
						fov: camera.fov,
					};
				};
				// (They'll go off to one side of where it was looking.)
				for (let t = 0; t < 120; t++) show({ x: 1, y: 0, z: 0 });
				return Array.from({ length: release + flight + 120 }, (_, t) => {
					const flying = t >= release;
					const over = t >= release + flight;
					cam.hurl = over ? null : { x: 0, z: -1, thrown, flying };
					if (over) cam.knockout(ko);
					const round = (t / release) ** SUPER_HURL.whip * 2 * Math.PI;
					return show(
						flying
							? { x: 0, y: over ? 0 : height, z: -1 - Math.min(((t - release) * speed) / 60, far) }
							: { x: Math.cos(round), y: 0, z: -Math.sin(round) },
					);
				});
			};
			const from = release;
			const wall = release + flight;

			it("by the player: looks along the way they go before they've gone, and down it after them to the wall", () => {
				const shots = watch(false);
				expect(Math.max(...shots.map((s) => s.mine))).toBeLessThan(1);
				expect(shots[from - 1]?.off).toBeLessThan(20);
				expect(Math.max(...shots.slice(from - 1, wall).map((s) => s.down))).toBeLessThan(12);
				expect(Math.max(...shots.slice(from, wall + 20).map((s) => s.theirs))).toBeLessThan(1);
				// (It stays by the player, and narrows its view instead of going after them.)
				expect(Math.max(...shots.slice(from, wall).map((s) => s.away))).toBeLessThan(9);
				expect(shots[wall]?.fov).toBeLessThan(35);
				// A moment past the wall it's still there; and then it isn't.
				expect(shots[wall + 20]?.fov).toBeLessThan(35);
				expect(shots.at(-1)?.fov).toBeGreaterThan(48);
			});

			it("that knocks them out: it's still looking at them there when the round's called", () => {
				const shots = watch(false, true);
				expect(Math.max(...shots.slice(from, wall + 120).map((s) => s.theirs))).toBeLessThan(1);
				expect(shots[wall + 119]?.fov).toBeLessThan(35);
			});

			it("of the player: goes after them from close behind, all the way, head and feet in the picture", () => {
				const shots = watch(true);
				expect(Math.max(...shots.map((s) => s.mine))).toBeLessThan(1);
				const flying = shots.slice(from + 6, wall);
				expect(Math.max(...flying.map((s) => s.off))).toBeLessThan(35);
				expect(Math.max(...flying.map((s) => s.away))).toBeLessThan(10.5);
			});
		});
	});
});

describe("behind a fighter with a car over their head", () => {
	const sims: Sim[] = [];
	afterEach(() => {
		for (const sim of sims.splice(0)) sim.dispose();
	});

	/** Beside something to lift, facing it, with the opponent off down the street; and the camera settled behind them. */
	const beside = async (at: [number, number], foe: [number, number], strong = false) => {
		const arena = cityArena();
		arena.spawns = [
			{ x: at[0], y: 0, z: at[1] },
			{ x: foe[0], y: 0, z: foe[1] },
		];
		const [quick, heavy] = heroes();
		const sim = await Sim.create({ arena, fighters: strong ? [heavy, quick] : [quick, heavy] });
		sims.push(sim);
		const shot = new ChaseShot(sim, arena);
		for (let t = 0; t < 60; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			shot.frame();
		}
		return { sim, shot, props: sim.props as Props, me: sim.fighters[0] };
	};
	/** How much of player 1 the camera sees past prop `i`: the share of points up their middle that it doesn't hide. */
	const seen = (sim: Sim, shot: ChaseShot, i: number) => {
		const boxes: PropBox[] = [];
		(sim.props as Props).box(i, boxes, 0);
		const { x, y, z } = sim.fighters[0].pos;
		const points = [0.1, 0.4, 0.7, 1, 1.3, 1.55, 1.75].map((up) => ({ x, y: y + up, z }));
		return points.filter((p) => !hides(boxes[0] as PropBox, shot.camera.position, p)).length / points.length;
	};
	/** The first saloon in the street, and the way each side of it is. */
	const car: [number, number] = [12.5, -5.5];

	for (const [what, at, foe, strong] of [
		["a car", [car[0] - 1.7, car[1]], [2, car[1]], false],
		["a car, back to a wall", [27.2 - 1.7, -8], [18, -8], false],
		["a van", [12.6 - 1.8, 7.6], [2, 7.6], true],
	] as const) {
		it(`${what}: comes down to see them under it, all the while they hold it`, async () => {
			const { sim, shot, props, me } = await beside([...at], [...foe], strong);
			let hidden = 0;
			let steepest = 0;
			for (let t = 0; t < 180; t++) {
				// (Lifted, and then walked across the street and back.)
				const walk = t > 60 && t < 100 ? 1 : t >= 110 && t < 150 ? -1 : 0;
				sim.step([t === 0 ? makeInput(0, 0, Button.Grab) : makeInput(0, walk, 0), NEUTRAL]);
				shot.frame();
				expect(me.holding).toBeGreaterThanOrEqual(0);
				const share = seen(sim, shot, me.holding);
				// (As it's lifted it goes up past them: from behind, that hides them wherever the camera is.)
				if (t < THROW.lift[1] + 10) hidden += share < 1 / 3 ? 1 : 0;
				else expect(share, `after ${t} frames`).toBeGreaterThan(0.5);
				if (t > 60) steepest = Math.max(steepest, shot.tilt);
			}
			expect(hidden).toBeLessThanOrEqual(THROW.lift[1]);
			expect(steepest).toBeLessThan(12);
			// Thrown, there's nothing over them: it goes back up to where it was.
			sim.step([makeInput(0, 0, Button.Punch), NEUTRAL]);
			for (let t = 0; t < 180; t++) {
				sim.step([NEUTRAL, NEUTRAL]);
				shot.frame();
			}
			expect(heldOver(me, props)).toBeNull();
			expect(shot.tilt).toBeGreaterThan(steepest);
		});
	}

	it("a crate is no lid, nor is a bystander", async () => {
		const { sim, props, me } = await beside([8.5 - 0.95, -8.5], [1.5, -8.5]);
		sim.step([makeInput(0, 0, Button.Grab), NEUTRAL]);
		for (let t = 0; t < 40; t++) sim.step([NEUTRAL, NEUTRAL]);
		expect(me.holding).toBeGreaterThanOrEqual(0);
		expect(props.kind(me.holding)).toBe("crate");
		expect(heldOver(me, props)).toBeNull();
	});

	it("a car let go of is something to look over as soon as it's down, solid or not; one in the air isn't", async () => {
		const { sim, props, me } = await beside([car[0] - 1.7, car[1]], [2, car[1]]);
		const obstacles: Obstacle[] = [];
		const boxes: PropBox[] = [];
		const inTheWay = () => {
			const n = streetObstacles(props, me.pos, boxes, obstacles);
			const c = props.position(held);
			return obstacles.slice(0, n).some((o) => Math.hypot(o.x - c.x, o.z - c.z) < 0.01);
		};
		let held = -1;
		sim.step([makeInput(0, 0, Button.Grab), NEUTRAL]);
		for (let t = 0; t < 40; t++) sim.step([NEUTRAL, NEUTRAL]);
		held = me.holding;
		expect(held).toBeGreaterThanOrEqual(0);
		// In their hands it's overhead, not in the way; nor as it leaves them.
		expect(inTheWay()).toBe(false);
		sim.step([makeInput(0, 0, Button.Punch), NEUTRAL]);
		let landed = false;
		for (let t = 0; t < 240; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			const v = props.velocity(held);
			const speed = Math.hypot(v.x, v.y, v.z);
			const near = Math.hypot(props.position(held).x - me.pos.x, props.position(held).z - me.pos.z) <= CHASE.letGo.near;
			if (props.heldBy(held) >= 0) continue;
			if (speed > CHASE.letGo.speed && !props.solid(held)) expect(inTheWay()).toBe(false);
			else if (near || props.solid(held)) {
				expect(inTheWay()).toBe(true);
				landed = true;
			}
		}
		expect(landed).toBe(true);
	});
});

describe("behind a super hurl in the city", () => {
	const sims: Sim[] = [];
	afterEach(() => {
		for (const sim of sims.splice(0)) sim.dispose();
	});

	/** One from here along the street and through whatever's there, watched from behind each of the two. */
	const hurl = async (at: [number, number], foe: [number, number]) => {
		const arena = cityArena();
		arena.spawns = [
			{ x: at[0], y: 0, z: at[1] },
			{ x: foe[0], y: 0, z: foe[1] },
		];
		const sim = await Sim.create({ arena, rules: { freeSuper: true } });
		sims.push(sim);
		const shots = [new ChaseShot(sim, arena, 0), new ChaseShot(sim, arena, 1)] as const;
		let caught = -1;
		let hit = -1;
		const worst = [0, 0];
		const seen = [false, false];
		for (let t = 0; t < 420 && (hit < 0 || t < hit + 30); t++) {
			const press = t === 60 ? Button.Grab : caught >= 0 && t === caught + 14 ? Button.Jump : 0;
			sim.step([makeInput(0, 0, press), NEUTRAL]);
			for (const e of sim.drainEvents()) {
				if (e.type === "grabbed") caught = t;
				if (e.type === "wallCrack" && hit < 0) hit = t;
			}
			for (const [i, shot] of shots.entries()) {
				shot.frame();
				const f = sim.fighters[i as 0 | 1];
				const v = sim.fighters[1];
				if (caught >= 0) worst[i] = Math.max(worst[i] as number, onScreen(shot.camera, body(f.pos, 1.8)));
				// (The one who hits the wall: their middle in the picture as they do, with nothing standing between.)
				if (t !== hit) continue;
				const middle = { x: v.pos.x, y: v.pos.y + 1, z: v.pos.z };
				seen[i] = onScreen(shot.camera, [middle]) < 1 && (shot.cam.sight?.(shot.camera.position, middle) ?? 1) >= 1;
			}
		}
		return { hit, worst, seen };
	};
	const body = (p: Vec3, tall: number) => [{ ...p }, { x: p.x, y: p.y + tall, z: p.z }];

	for (const [what, at, foe] of [
		["through the diner", [-10.6, 0], [-9.4, 0]],
		["off the plaza", [-6, 20], [-6, 18.8]],
	] as const) {
		it(`${what}: the wall is seen to stop them, whichever of the two is the player, and the player's never out of the picture`, async () => {
			const { hit, worst, seen } = await hurl([...at], [...foe]);
			expect(hit).toBeGreaterThan(0);
			expect(seen).toEqual([true, true]);
			expect(Math.max(...worst)).toBeLessThanOrEqual(1);
		});
	}

	it("is over for the camera with the flight, and there's none in an ordinary throw", async () => {
		const arena = cityArena();
		arena.spawns = [
			{ x: -10.6, y: 0, z: 0 },
			{ x: -9.4, y: 0, z: 0 },
		];
		const sim = await Sim.create({ arena, rules: { freeSuper: true } });
		sims.push(sim);
		const had = { swung: 0, flying: 0, after: 0 };
		let caught = -1;
		let landed = false;
		for (let t = 0; t < 300; t++) {
			const press = t === 10 ? Button.Grab : caught >= 0 && t === caught + 14 ? Button.Jump : 0;
			sim.step([makeInput(0, 0, press), NEUTRAL]);
			for (const e of sim.drainEvents()) {
				if (e.type === "grabbed") caught = t;
				if (e.type === "wallCrack") landed = true;
			}
			const [mine, theirs] = [hurlOf(sim.fighters, 0), hurlOf(sim.fighters, 1)];
			expect(mine === null).toBe(theirs === null);
			if (!mine || !theirs) continue;
			expect([mine.thrown, theirs.thrown]).toEqual([false, true]);
			expect({ x: mine.x, z: mine.z }).toEqual({ x: 1, z: 0 });
			if (landed) had.after++;
			else if (mine.flying) had.flying++;
			else had.swung++;
		}
		expect(had.swung).toBeGreaterThan(SUPER_HURL.release - 3);
		expect(had.flying).toBeGreaterThan(20);
		// (The tick they hit it is the last.)
		expect(had.after).toBeLessThanOrEqual(1);
	});
});
