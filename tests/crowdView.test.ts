import * as THREE from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import { BannerHeights, OVER } from "../src/anim/crowdBanners";
import { CrowdFeet, newStance, SOLE } from "../src/anim/crowdFeet";
import { BLINK, bothHands, films, lidsOf, mouthOf, NECK, watched } from "../src/anim/crowdHeads";
import { cityArena, STARTS } from "../src/content/city";
import { CROWD } from "../src/content/crowd";
import { heroes } from "../src/content/fighters";
import { PROP_SPECS } from "../src/content/props";
import { CarModel } from "../src/render/carModel";
import {
	forearm,
	HAIRS,
	type Hair,
	hair,
	hand,
	head,
	LONG,
	type Long,
	shin,
	shoe,
	skirt,
	thigh,
	torso,
	upperArm,
	WEARS,
	type Wear,
} from "../src/render/crowdBodies";
import { type CrowdFrame, CrowdView } from "../src/render/crowdView";
import { openWindow, windowPieces } from "../src/render/crowdWindows";
import { useLook } from "../src/render/look";
import { SET_BACK } from "../src/render/ragged";
import { BEACONS_AT } from "../src/render/weather";
import { Crowd, type Person } from "../src/sim/crowd";
import { Sim } from "../src/sim/sim";
import { ChaseShot } from "./support/camera";
import { standInCanvas } from "./support/canvas";

/** The street's people as they're drawn: how they stand, hold things and look. */

const DT = 1 / 60;
const v = new THREE.Vector3();
standInCanvas();
useLook("gritty");
const view = new CrowdView();
const sides = heroes()
	.slice(0, 2)
	.map((d) => ({ name: d.name, primary: d.look.primary, accent: d.look.accent }));

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

type Part = ReturnType<CrowdView["drawn"]>[number];
const of = (parts: readonly Part[], name: string) => parts.filter((p) => p.part === name);
/** Every point of a part, in the world. */
function points(p: Part): THREE.Vector3[] {
	const pos = p.shape.getAttribute("position");
	return Array.from({ length: pos.count }, (_, k) =>
		new THREE.Vector3().fromBufferAttribute(pos, k).applyMatrix4(p.at),
	);
}
const shown = (p: Part) => p.at.determinant() > 1e-9;
const lowest = (p: Part) => Math.min(...points(p).map((q) => q.y));

/** One person by themselves in the open, drawn frame by frame. */
function alone(as: Partial<Person>, frames: number, how: (p: Person, n: number) => void, frame: CrowdFrame = {}) {
	const crowd = new Crowd(200, [], 1, 5, [], []);
	const p = crowd.people[0] as Person;
	Object.assign(p, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, scale: 1, look: 2, fan: -1, banner: 0 }, as);
	view.bind(crowd, []);
	const seen: Part[][] = [];
	for (let n = 0; n < frames; n++) {
		how(p, n);
		view.update(null, DT, frame);
		seen.push(view.drawn(0));
	}
	return { p, seen };
}
const goes = (vx: number, vz: number) => (p: Person) => {
	p.vx = vx;
	p.vz = vz;
	p.x += vx * DT;
	p.z += vz * DT;
	p.stride += Math.hypot(vx, vz) * DT * 3.2;
};

/** How fast whichever of their feet is lower goes over the ground (m/s), and how far its sole is from it (metres). */
function soles(seen: readonly Part[][]) {
	let slid = 0;
	let off = 0;
	const from = 60;
	const feet = seen.map((parts) =>
		of(parts, "shoe").map((s) => ({ low: lowest(s), at: v.set(0, -0.04, 0.045).applyMatrix4(s.at).clone() })),
	);
	for (let n = from; n < feet.length; n++) {
		const [l, r] = feet[n] as [{ low: number; at: THREE.Vector3 }, { low: number; at: THREE.Vector3 }];
		const k = l.low <= r.low ? 0 : 1;
		const [now, was] = [k === 0 ? l : r, feet[n - 1]?.[k] as { at: THREE.Vector3 }];
		slid += Math.hypot(now.at.x - was.at.x, now.at.z - was.at.z) / DT;
		off = Math.max(off, Math.abs(now.low));
	}
	return { slides: slid / (feet.length - from), off };
}

describe("their feet", () => {
	const walk = CROWD.walkSpeed;
	it("stay where they're put, on the ground, at a walk", () => {
		const { seen } = alone({ mood: "walk" }, 420, goes(0, walk));
		const { slides, off } = soles(seen);
		expect(slides).toBeLessThan(0.4);
		expect(off).toBeLessThan(0.0151);
	});

	it("stay there backing off, going sideways and round a corner", () => {
		for (const [name, as, how] of [
			["backing off", { mood: "watch" }, goes(0, -1.6)],
			["sideways", { mood: "watch" }, goes(1.6, 0)],
			[
				"round a corner",
				{ mood: "walk" },
				(p: Person, n: number) => {
					p.heading = n * DT * (Math.PI / 2);
					goes(Math.sin(p.heading) * walk, Math.cos(p.heading) * walk)(p);
				},
			],
		] as const) {
			const { slides, off } = soles(alone(as, 300, how).seen);
			expect(slides, name).toBeLessThan(0.4);
			expect(off, name).toBeLessThan(0.02);
		}
	});

	it("never go into the ground, even flat out", () => {
		for (const [mood, speed] of [
			["watch", 2.7],
			["flee", CROWD.runSpeed],
		] as const) {
			const { seen } = alone({ mood, why: null }, 300, goes(0, speed));
			const low = Math.min(...seen.slice(60).flatMap((parts) => of(parts, "shoe").map(lowest)));
			expect(low, mood).toBeGreaterThan(-0.004);
		}
	});

	it("are flat on the ground, and still, stood watching", () => {
		const { seen } = alone({ mood: "watch", settled: true }, 200, () => {});
		const { slides, off } = soles(seen);
		expect(slides).toBeLessThan(0.01);
		expect(off).toBeLessThan(0.003);
	});

	it("favour the good leg when they're hurt: hardly on the bad one, and down onto it", () => {
		const feet = new CrowdFeet(1);
		const out = newStance();
		const going = { x: 0, z: 0, heading: 0, vx: 0, vz: 0.9, scale: 1, bad: 0, look: 2 };
		const down = [0, 0];
		const hips = [9, 0] as [number, number];
		for (let n = 0; n < 600; n++) {
			going.z += going.vz * DT;
			feet.step(0, going, DT, out);
			if (n < 60) continue;
			for (const k of [0, 1] as const) down[k] = (down[k] as number) + (out.down[k] ? 1 / 540 : 0);
			hips[0] = Math.min(hips[0], out.hips);
			hips[1] = Math.max(hips[1], out.hips);
		}
		expect(down[0]).toBeLessThan(0.45);
		expect(down[1]).toBeGreaterThan(0.65);
		// (A lurch that can be seen from across the street.)
		expect(hips[1] - hips[0]).toBeGreaterThan(0.045);
	});
});

describe("what they hold", () => {
	/** How far a point is from the line of a pole (a metre long as made, along its y). */
	const offPole = (at: THREE.Vector3, pole: THREE.Matrix4) => {
		const q = at.clone().applyMatrix4(pole.clone().invert());
		const s = new THREE.Vector3().setFromMatrixScale(pole);
		expect(Math.abs(q.y)).toBeLessThan(0.5);
		return Math.hypot(q.x * s.x, q.z * s.z);
	};

	it("a banner's poles go through the fists that hold them to the corners of its cloth, behind it", () => {
		const crowd = new Crowd(200, [], 1, 5, [], []);
		const p = crowd.people[0] as Person;
		Object.assign(p, { x: 0, y: 0, z: 0, heading: 0.4, scale: 1.04, look: 2, mood: "watch", settled: true, fan: 0 });
		view.bind(crowd, sides);
		for (let n = 0; n < 240; n++) {
			p.banner = Math.min(1, n / 60);
			p.cheer = n > 120 ? 1 : 0;
			if (n > 180) goes(0.9, 0)(p);
			view.update(null, DT);
			if (p.banner < 0.2) continue;
			const parts = view.drawn(0);
			const poles = of(parts, "pole");
			const cloth = of(parts, "cloth")[0] as Part;
			const fists = of(parts, "hand");
			expect(poles).toHaveLength(2);
			const intoCloth = cloth.at.clone().invert();
			for (const [k, pole] of poles.entries()) {
				// (The middle of a closed hand.)
				const fist = v
					.set(0, -0.05 / 0.62, 0)
					.applyMatrix4((fists[k] as Part).at)
					.clone();
				expect(offPole(fist, pole.at)).toBeLessThan(0.012);
				const top = new THREE.Vector3(0, 0.5, 0).applyMatrix4(pole.at).applyMatrix4(intoCloth);
				expect(Math.abs(top.x)).toBeGreaterThan(0.6);
				// Nowhere over the cloth is it in front of it.
				for (let y = -0.5; y <= 0.5; y += 0.05) {
					const at = new THREE.Vector3(0, y, 0).applyMatrix4(pole.at).applyMatrix4(intoCloth);
					if (at.y > 0) expect(at.z).toBeLessThan(-0.012);
				}
			}
		}
	});

	it("a banner comes down with the camera right in front of it, and goes up again once that's gone", () => {
		const crowd = new Crowd(200, [], 1, 5, [], []);
		const p = crowd.people[0] as Person;
		Object.assign(p, {
			x: 0,
			y: 0,
			z: 0,
			heading: 0,
			scale: 1,
			look: 2,
			mood: "watch",
			settled: true,
			fan: 0,
			banner: 1,
		});
		view.bind(crowd, sides);
		/** How tall the cloth is drawn, with the camera this far off for so long (0: it's put away). */
		const tall = (away: number, seconds: number) => {
			for (let n = 0; n < seconds * 60; n++) view.update(null, DT, { eye: { x: 0, y: 2.3, z: away } });
			const [cloth] = of(view.drawn(0), "cloth");
			if (!cloth) return 0;
			const ys = points(cloth).map((q) => q.y);
			return Math.max(...ys) - Math.min(...ys);
		};
		expect(tall(9, 1)).toBeGreaterThan(0.7);
		expect(tall(2.5, 1)).toBe(0);
		// (Not up and down again for a step the camera takes.)
		expect(tall(4.5, 1)).toBe(0);
		expect(tall(6, 1)).toBeGreaterThan(0.7);
		expect(tall(4.5, 1)).toBeGreaterThan(0.7);
	});

	it("nor is one in a film's shot right behind it, from the first frame of that to the last", () => {
		const crowd = new Crowd(200, [], 1, 5, [], []);
		const p = crowd.people[0] as Person;
		Object.assign(p, {
			x: 0,
			y: 0,
			z: 0,
			heading: 0,
			scale: 1,
			look: 2,
			mood: "watch",
			settled: true,
			fan: 0,
			banner: 1,
		});
		view.bind(crowd, sides);
		/** Is it up, on the frame that's cut to a camera this far off, and for a second of the shot after it? */
		const up = (away: number) => {
			const seen: boolean[] = [];
			for (let n = 0; n < 60; n++) {
				view.update(null, DT, { lens: { x: 0, y: 2.3, z: away }, cut: n === 0 });
				seen.push(of(view.drawn(0), "cloth").length > 0);
			}
			return new Set(seen);
		};
		expect(up(9)).toEqual(new Set([true]));
		expect(up(2.5)).toEqual(new Set([false]));
		expect(up(4.5)).toEqual(new Set([true]));
	});

	it("a banner's held clear of whichever's across it, and stays there", () => {
		// A row of seven, nearer each other than their cloths are wide, and two behind them.
		const row = [...Array(7).keys()].map((n) => ({ x: (n - 3) * 1.1, z: 10 }));
		row.push({ x: 0.55, z: 11.5 }, { x: -2.2, z: 12 });
		const heights = new BannerHeights(row.length);
		const cloth = { foot: 1.92, half: 0.75, tall: 0.75 };
		const shuffles = (n: number, k: number) => 0.12 * Math.sin(n * 0.02 + k * 1.7);
		let was: number[] = [];
		for (let n = 0; n < 60 * 20; n++) {
			heights.from(0, 3, -7);
			for (const [k, p] of row.entries()) heights.add(k, p.x + shuffles(n, k), cloth.foot, p.z, cloth.half, cloth.tall);
			heights.settle(DT);
			// (Settled as they went up, nobody has to move theirs again for a corner of a cloth.)
			if (n > 0) expect([...heights.over]).toEqual(was);
			was = [...heights.over];
		}
		expect(new Set(was).size).toBeGreaterThan(1);
		for (const [i, a] of row.entries())
			for (const [j, b] of row.entries()) {
				if (i === j) continue;
				// How much of it's across the other, as they're seen from there: side to side, and up and down.
				const seen = (p: { x: number; z: number }, over: number) => {
					const off = Math.hypot(p.x, p.z + 7);
					const foot = (cloth.foot + over - 3) / off;
					return { way: Math.atan2(p.x, p.z + 7), half: cloth.half / off, foot, top: foot + cloth.tall / off };
				};
				const [u, w] = [seen(a, was[i] as number), seen(b, was[j] as number)];
				const wide = Math.min(u.way + u.half, w.way + w.half) - Math.max(u.way - u.half, w.way - w.half);
				const high = Math.min(u.top, w.top) - Math.max(u.foot, w.foot);
				const share = (Math.max(0, wide) * Math.max(0, high)) / (2 * u.half * (u.top - u.foot));
				expect(share, `${i} and ${j}`).toBeLessThan(0.35);
			}
	});

	it("one's held clear of the lamps on a police car, too, if that's behind it", () => {
		const crowd = new Crowd(200, [], 1, 5, [], []);
		const p = crowd.people[0] as Person;
		const as = {
			x: 0,
			y: 0,
			z: 0,
			heading: 0,
			scale: 1,
			look: 2,
			mood: "watch",
			settled: true,
			fan: 0,
			banner: 1,
		} as const;
		Object.assign(p, as);
		const lamps = (BEACONS_AT[0] as (typeof BEACONS_AT)[number]).value;
		/** How far its foot and its top are over the lamps, along the line from the camera to those (over nought, they're seen under it). */
		const over = (x: number, z: number, lit: number, up = 4) => {
			const eye = { x: 0, y: up, z: 14 };
			lamps.set(x, z, lit, 0);
			view.bind(crowd, sides);
			view.update(null, DT, { eye });
			const [cloth] = of(view.drawn(0), "cloth");
			const line = eye.y + ((1.5 - eye.y) * eye.z) / (eye.z - z);
			const ys = points(cloth as Part).map((q) => q.y - line);
			return [Math.min(...ys), Math.max(...ys)] as const;
		};
		// (As it is with none there, that's right behind the cloth: there's something to be done.)
		const [foot, top] = over(0, -11, 0);
		expect(foot).toBeLessThan(0);
		expect(top).toBeGreaterThan(0);
		expect(over(0, -11, 1)[0]).toBeGreaterThan(0);
		// Not for one that's off to the side of it, nor one in front of it (which only a low camera sees across it).
		expect(over(9, -11, 1)[0]).toBeCloseTo(foot, 1);
		const [near] = over(0, 9, 0, 1);
		expect(over(0, 9, 1, 1)[0]).toBeCloseTo(near, 1);
		lamps.set(0, 0, 0, 0);
	});

	it("no banner goes up and down like a flag being waved, however the camera swings", () => {
		const row = [...Array(9).keys()].map((n) => ({ x: Math.sin(n * 0.12) * 11, z: Math.cos(n * 0.12) * 11 }));
		const heights = new BannerHeights(row.length);
		const moved = row.map(() => -OVER.rest);
		let was: number[] = [];
		for (let n = 0; n < 60 * 30; n++) {
			// (Right round them and back, a turn every few seconds.)
			const way = Math.sin(n * 0.02) * 2.5;
			heights.from(-Math.sin(way) * 9, 3, -Math.cos(way) * 9);
			for (const [k, p] of row.entries()) heights.add(k, p.x, 1.92, p.z, 0.75, 0.75);
			heights.settle(DT);
			for (const [k, at] of heights.over.entries()) {
				const by = Math.abs(at - (was[k] ?? at));
				expect(by).toBeLessThan(OVER.speed * DT + 1e-5);
				// (Off again: it had come to rest, or has turned round on its way.)
				if (by > 0 && OVER.at.some((h) => Math.abs(h - (was[k] as number)) < 1e-5)) {
					expect(n * DT - (moved[k] as number)).toBeGreaterThan(OVER.rest - DT * 2);
					moved[k] = n * DT;
				}
			}
			was = [...heights.over];
		}
		// (And one that's come down and gone up again somewhere else starts afresh.)
		heights.from(0, 3, -7);
		heights.settle(DT);
		heights.from(0, 3, -7);
		heights.add(0, 0, 1.92, 9, 0.75, 0.75);
		heights.settle(DT);
		expect(heights.over[0]).toBe(0);
	});

	it("as a round starts, they can be read from behind the player: hardly one's across another", async () => {
		let covered = 0;
		let seen = 0;
		for (let start = 0; start < STARTS.length; start++) {
			const arena = cityArena({ start });
			const sim = await Sim.create({ arena, seed: 4 + start, rules: { seenFrom: 0 } });
			sims.push(sim);
			const crowd = sim.crowd as Crowd;
			view.bind(crowd, sides);
			const fight = sim.fighters.map((f) => ({ x: f.pos.x, y: f.pos.y + 1.2, z: f.pos.z }));
			// (They're up before the camera's there: it's on the two of them coming in.)
			view.update(null, DT, { fight, behind: 0 });
			const shot = new ChaseShot(sim, arena);
			for (let n = 0; n < 60; n++) shot.frame();
			const { camera } = shot;
			camera.updateMatrixWorld();
			const eye = v.setFromMatrixPosition(camera.matrixWorld).clone();
			const cloths = crowd.people.flatMap((_, i) => of(view.drawn(i), "cloth"));
			for (const cloth of cloths) {
				const at = new THREE.Vector3(0, 0.375, 0).applyMatrix4(cloth.at).project(camera);
				// (Those that are in the picture.)
				if (at.z > 1 || Math.abs(at.x) > 1 || Math.abs(at.y) > 1) continue;
				seen++;
				for (let n = 0; n < 32; n++) {
					// Its writing, point by point: is another cloth between it and the camera?
					const to = v.set(((n % 8) - 3.5) * 0.17, 0.15 + Math.floor(n / 8) * 0.15, 0).applyMatrix4(cloth.at);
					const hidden = cloths.some((other) => {
						if (other === cloth) return false;
						const into = other.at.clone().invert();
						const [from, at] = [eye.clone().applyMatrix4(into), to.clone().applyMatrix4(into)];
						const s = from.z / (from.z - at.z);
						const [x, y] = [from.x + (at.x - from.x) * s, from.y + (at.y - from.y) * s];
						return s > 0 && s < 0.999 && Math.abs(x) < 0.75 && y > 0 && y < 0.75;
					});
					if (hidden) covered += 1 / 32;
				}
			}
		}
		expect(seen).toBeGreaterThan(20);
		expect(covered / seen).toBeLessThan(0.05);
	});

	it("a phone's in the hand of whoever's filming, its screen to them, and nobody else has one", () => {
		const frame = { fight: [{ x: 1, y: 1.2, z: 9 }] };
		for (const look of [0, 3, 6, 9]) {
			const { p, seen } = alone({ mood: "watch", settled: true, look }, 90, () => {}, frame);
			expect(films(p)).toBe(true);
			const parts = seen[seen.length - 1] as Part[];
			const phone = of(parts, "phone")[0] as Part;
			const at = new THREE.Vector3().setFromMatrixPosition(phone.at);
			const near = of(parts, "hand").filter((h) => v.set(0, -0.06, 0).applyMatrix4(h.at).distanceTo(at) < 0.12);
			expect(near).toHaveLength(bothHands(p) ? 2 : 1);
			// (Its screen is on its -z side: toward their eyes.)
			const face = v
				.set(0, 0.15, 0)
				.applyMatrix4((of(parts, "head")[0] as Part).at)
				.sub(at);
			expect(face.length()).toBeLessThan(0.45);
			const back = new THREE.Vector3(0, 0, -1).transformDirection(phone.at);
			expect(back.dot(face.normalize())).toBeGreaterThan(0.95);
		}
		for (const as of [{ look: 1 }, { look: 3, cheer: 1 }, { look: 3, mood: "walk" }] as Partial<Person>[]) {
			const { seen } = alone({ mood: "watch", settled: true, ...as }, 60, (p) => {
				if (as.cheer) p.cheer = 1;
			});
			const phone = of(seen[seen.length - 1] as Part[], "phone")[0] as Part;
			expect(phone.at.getMaxScaleOnAxis()).toBe(0);
		}
	});
});

describe("their faces", () => {
	it("turn to the fight, as far as a neck goes and no further", () => {
		for (const round of [-2.4, -1.5, -0.9, -0.3, 0, 0.6, 1, 2]) {
			const target = { x: Math.sin(round) * 9, y: 1.1, z: Math.cos(round) * 9 };
			const { seen } = alone({ mood: "watch", settled: true, look: 1 }, 90, () => {}, { fight: [target] });
			const parts = seen[seen.length - 1] as Part[];
			const way = new THREE.Vector3(0, 0, 1).transformDirection((of(parts, "head")[0] as Part).at);
			const turned = Math.atan2(way.x, way.z);
			expect(Math.abs(turned)).toBeLessThan(NECK.turn + 0.04);
			if (Math.abs(round) < NECK.turn) expect(turned).toBeCloseTo(round, 1);
			else expect(Math.sign(turned)).toBe(Math.sign(round));
		}
	});

	it("go to the fighter they're for when the two are well apart, and to the middle of it when they're not", () => {
		const out = { x: 0, y: 0, z: 0 };
		const [a, b] = [
			{ x: -5, y: 1, z: 0 },
			{ x: 5, y: 1, z: 0 },
		];
		watched({ x: 0, z: 8, fan: 1 }, [a, b], out);
		expect(out.x).toBeCloseTo(5);
		watched({ x: -3, z: 8, fan: -1 }, [a, b], out);
		expect(out.x).toBeCloseTo(-5);
		watched(
			{ x: 0, z: 8, fan: 1 },
			[
				{ ...a, x: -0.8 },
				{ ...b, x: 0.8 },
			],
			out,
		);
		expect(out.x).toBeCloseTo(0);
	});

	it("open their mouths to cheer and to scream, and are shut otherwise", () => {
		const mean = (as: Partial<Person>) => {
			const p = { mood: "watch", act: null, cheer: 0, hurt: false, doomed: false, ...as } as Person;
			let sum = 0;
			for (let n = 0; n < 200; n++) sum += mouthOf(p, n * DT) / 200;
			return sum;
		};
		expect(mean({ cheer: 1 })).toBeGreaterThan(0.6);
		expect(mean({ mood: "flee" })).toBeGreaterThan(0.6);
		expect(mean({ mood: "fly" })).toBeGreaterThan(0.8);
		expect(mean({ act: "flinch" })).toBeGreaterThan(0.5);
		expect(mean({})).toBe(0);
		expect(mean({ mood: "walk" })).toBe(0);
		// And that's what's drawn: the mouth, and the lids, are the head's own.
		const { seen } = alone({ mood: "watch", settled: true }, 60, (p) => {
			p.cheer = 1;
		});
		const face = (of(seen[59] as Part[], "head")[0] as Part).shape;
		expect(face.getAttribute("fabric").getZ(0)).toBeGreaterThan(0.45);
	});

	it("blink: for a tenth of a second or so, every few seconds, each in their own time", () => {
		const shut = new Map<number, number>();
		for (let look = 0; look < 40; look++) {
			const p = { mood: "watch", act: null, look } as Person;
			let blinks = 0;
			let frames = 0;
			let was = 0;
			for (let n = 0; n < 60 * 60; n++) {
				const lids = lidsOf(p, n * DT);
				if (lids > 0) frames++;
				if (lids > 0.5) shut.set(n, (shut.get(n) ?? 0) + 1);
				if (lids > 0 && was === 0) blinks++;
				was = lids;
			}
			expect(blinks).toBeGreaterThanOrEqual(60 / BLINK.most - 1);
			expect(blinks).toBeLessThanOrEqual(60 / BLINK.least + 1);
			expect(frames / 60 / blinks).toBeLessThan(0.18);
		}
		expect(Math.max(...shut.values())).toBeLessThan(14);
		expect(lidsOf({ mood: "dead", act: null, look: 1 }, 1)).toBe(1);
	});
});

describe("their bodies", () => {
	it("aren't drawn with the camera all but inside them, and are again once it has gone by, or up over them", () => {
		const crowd = new Crowd(200, [], 1, 5, [], []);
		const p = crowd.people[0] as Person;
		Object.assign(p, { x: 0, y: 0, z: 0, heading: 0, scale: 1, look: 2, mood: "watch", settled: true, fan: -1 });
		view.bind(crowd, []);
		const seen = (eye: { x: number; y: number; z: number }) => {
			view.update(null, DT, { eye });
			return view.drawn(0).some((q) => new THREE.Vector3().setFromMatrixColumn(q.at, 0).length() > 0.1);
		};
		expect(seen({ x: 0, y: 1.8, z: 3 })).toBe(true);
		expect(seen({ x: 0.4, y: 1.8, z: 0.4 })).toBe(false);
		expect(seen({ x: 0.4, y: 3.5, z: 0.4 })).toBe(true);
		expect(seen({ x: 0, y: 1.8, z: -2 })).toBe(true);
	});

	it("cost no more to draw than they did before they had thumbs", () => {
		// (Triangles a person, by what they wear, with short hair, a long cut, a cap and a beanie.)
		const most: Record<Wear, number> = { shirt: 1102, jacket: 1150, coat: 1150, dress: 1122, hoodie: 1182 };
		const extra: Record<Hair, number> = { short: 0, long: 70, cap: 24, beanie: 0 };
		const count = (g: THREE.BufferGeometry) => (g.index as THREE.BufferAttribute).count / 3;
		const limbs = [upperArm, forearm, hand, thigh, shin, shoe].reduce((sum, f) => sum + 2 * count(f()), count(head()));
		for (const w of WEARS) {
			const below = LONG.includes(w as Long) ? count(skirt(w as Long)) : 0;
			for (const h of HAIRS)
				expect(limbs + count(torso(w)) + below + count(hair(h))).toBeLessThanOrEqual(most[w] + extra[h]);
		}
	});

	it("nobody's anybody's double", () => {
		for (let seed = 1; seed <= 6; seed++) {
			const crowd = new Crowd(40, [], CROWD.count, seed, [], []);
			view.bind(crowd, sides);
			// (Nobody's put anywhere till there's a picture of them.)
			view.update(null, DT);
			const as = crowd.people.map((_, i) => {
				const parts = view.drawn(i);
				const top = of(parts, "torso")[0] as Part;
				const hairs = of(parts, "hair")[0];
				const k = top.place;
				expect(k).toBeGreaterThanOrEqual(0);
				const a = (name: string) => top.shape.getAttribute(name);
				const c = ["getX", "getY", "getZ"] as const;
				return {
					wears: top.shape.id,
					hair: hairs?.shape.id ?? -1,
					made: `${a("fabric").getX(k)}:${a("fabric").getY(k)}`,
					color: c.map((g) => a("tint")[g](k)),
				};
			});
			for (const [i, a] of as.entries())
				for (const b of as.slice(i + 1)) {
					const off = Math.hypot(...a.color.map((x, n) => x - (b.color[n] as number)));
					expect(a.wears === b.wears && a.hair === b.hair && a.made === b.made && off < 0.03).toBe(false);
				}
		}
	});
});

describe("whoever's at the wheel of a car", () => {
	it.each(["car", "van"] as const)("sits in it, their hands on that, with their head under the roof (a %s)", (kind) => {
		const { half } = PROP_SPECS[kind];
		const car = new CarModel(0x33aa55, half, new THREE.MeshStandardMaterial());
		car.root.position.set(12, half.y, -7);
		car.root.rotation.y = 0.8;
		car.root.updateMatrixWorld();
		const wheel = { car: car.root.matrixWorld, ...car.driver };
		const back = car.root.matrixWorld.clone().invert();
		for (const look of [2, 7, 13, 26, 41]) {
			const [all] = alone({ mood: "drive", look, scale: 1.06 }, 1, () => {}, { wheel }).seen as [Part[]];
			// (What isn't there is drawn at no size: a phone, say.)
			const parts = all.filter(shown);
			const inIt = (p: Part) => points(p).map((q) => q.applyMatrix4(back));
			for (const p of parts)
				for (const q of inIt(p)) {
					expect(Math.abs(q.x), p.part).toBeLessThan(half.x * 0.9);
					expect(Math.abs(q.z), p.part).toBeLessThan(half.z);
					expect(q.y, p.part).toBeLessThan(half.y);
					expect(q.y, p.part).toBeGreaterThan(-half.y);
				}
			// (On its left, facing forward: a hand each side of the middle of the wheel.)
			const hands = of(parts, "hand").map((p) =>
				new THREE.Box3().setFromPoints(inIt(p)).getCenter(new THREE.Vector3()),
			);
			expect(hands.length).toBe(2);
			for (const h of hands) expect(h.distanceTo(v.copy(car.driver.wheel))).toBeLessThan(0.25);
			expect(Math.sign((hands[0] as THREE.Vector3).x - car.driver.wheel.x)).toBe(
				-Math.sign((hands[1] as THREE.Vector3).x - car.driver.wheel.x),
			);
			// (And they see over it: it lies well back, a van's most of all.)
			const [headAt] = of(parts, "head").map((p) =>
				new THREE.Box3().setFromPoints(inIt(p)).getCenter(new THREE.Vector3()),
			);
			expect(headAt?.x).toBeGreaterThan(0.2);
			expect(headAt?.y).toBeGreaterThan(car.driver.wheel.y + 0.1);
		}
	});

	it("isn't drawn where there's no car for them", () => {
		const [parts] = alone({ mood: "drive" }, 1, () => {}).seen as [Part[]];
		expect(parts.filter(shown)).toEqual([]);
	});
});

describe("whoever's at a window", () => {
	it("leans out of it open, on its sill, with nothing of them in front of the wall under that", async () => {
		const arena = cityArena();
		const sim = await Sim.create({ seed: 3, arena });
		sims.push(sim);
		const crowd = sim.crowd as Crowd;
		const at = [...crowd.people.entries()].filter(([, p]) => p.perch >= 0);
		expect(at.length).toBe(CROWD.peepers);
		view.bind(crowd, [], (chunk) => openWindow(arena.structures, chunk));
		for (const cheer of [0, 1])
			for (const round of [-1, 0, 1]) {
				for (const [, p] of at) {
					Object.assign(p, { lean: 1, cheer, duck: 0, heading: Math.atan2(p.goalX - p.x, p.goalZ - p.z) + round });
				}
				for (let n = 0; n < 60; n++) view.update(null, DT, { fight: [{ x: 0, y: 1, z: 0 }] });
				for (const [i, p] of at) {
					const w = openWindow(arena.structures, p.perch);
					if (!w) throw new Error("no window there");
					const [nx, nz] = [Math.sin(w.facing), Math.cos(w.facing)];
					const parts = view.drawn(i);
					let out = 0;
					for (const part of parts) {
						// (A phone in a pocket.)
						if (part.at.getMaxScaleOnAxis() === 0) continue;
						for (const q of points(part)) {
							const far = (q.x - w.x) * nx + (q.z - w.z) * nz;
							out = Math.max(out, far);
							if (far > 0.012) expect(q.y, `${part.part} of ${i}`).toBeGreaterThan(w.y - 0.02);
						}
					}
					// (And they are out of it: head and shoulders.)
					expect(out).toBeGreaterThan(0.25);
				}
			}
		// Ducked back in, there's nothing of them to see.
		for (const [, p] of at) p.lean = 0;
		view.update(null, DT);
		for (const [i] of at) for (const part of view.drawn(i)) expect(part.at.getMaxScaleOnAxis()).toBe(0);
	});

	it("has a window that's flat on its wall, the way in under its sash", () => {
		const { structures } = cityArena();
		let first = 0;
		let seen = 0;
		for (const b of structures) {
			for (const [k, c] of b.chunks.entries()) {
				if (c.kind !== "window" || !c.sill) continue;
				const w = openWindow(structures, first + k);
				if (!w) throw new Error("no window there");
				seen++;
				expect(w.width).toBeLessThan(2 * Math.max(c.half.x, c.half.z));
				expect(w.y).toBeGreaterThanOrEqual(c.center.y - c.half.y - 1e-6);
				const [open, ...sash] = windowPieces(w);
				// (Just in front of the glass, which in most walls is set back in its opening.)
				const glass = b.palette === "glass" ? 0 : -SET_BACK;
				for (const piece of [open, ...sash]) {
					expect(piece?.off).toBeLessThan(glass + 0.03);
					expect(piece?.off).toBeGreaterThan(glass);
				}
				for (const piece of sash) expect((piece?.y ?? 0) - (piece?.h ?? 0) / 2).toBeGreaterThan(w.height - 0.02);
				// (No higher than the window itself.)
				const top = c.center.y - c.half.y + b.grid.band * b.grid.rowHeight;
				expect(w.y + w.height * 2).toBeLessThan(top + 1e-6);
			}
			first += b.chunks.length;
		}
		expect(seen).toBeGreaterThan(40);
	});
});

it("a foot's as high over its sole as the shoe that's drawn on it", () => {
	const pos = shoe().getAttribute("position");
	let low = 9;
	for (let k = 0; k < pos.count; k++) low = Math.min(low, pos.getY(k));
	expect(-low).toBeCloseTo(SOLE, 4);
});
