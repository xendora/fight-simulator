import * as THREE from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import type { Step } from "../src/content/answer";
import { cityArena, isCity, keptOut, STARTS } from "../src/content/city";
import { CROWD, PRESS } from "../src/content/crowd";
import { head, torso } from "../src/render/crowdBodies";
import { IN_FULL } from "../src/render/crowdDetail";
import * as kit from "../src/render/crowdKit";
import { CUT } from "../src/render/crowdMaterial";
import { type CrowdFrame, CrowdView } from "../src/render/crowdView";
import { cameraLook, printLook } from "../src/render/crowdWardrobe";
import { useLook } from "../src/render/look";
import { Crowd, type Person } from "../src/sim/crowd";
import { NEUTRAL } from "../src/sim/input";
import { type Rules, Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";

/** The press: two of the street's people who are at a fight for their work, once the city has answered it (5.30). */

const DT = 1 / 60;
standInCanvas();
useLook("gritty");
const view = new CrowdView();
const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** (`alone`: with none of the police, who have a test file of their own.) */
async function round(answer: Step, start: number, seed = 5, side = false, rules: Partial<Rules> = {}, alone = false) {
	const arena = cityArena({ start, side });
	if (alone) arena.cordon = undefined;
	if (answer && isCity(arena)) arena.answer = answer;
	const sim = await Sim.create({ seed, arena, rules: { seenFrom: side ? "side" : 0, ...rules } });
	sims.push(sim);
	return sim;
}
const people = (sim: Sim) => (sim.crowd as Crowd).people as Person[];
const isPress = (p: Readonly<Person>) => p.job === "camera" || p.job === "sound";
const atWork = (sim: Sim) => people(sim).filter(isPress);
/** Who somebody is, whatever they're doing. */
const who = (p: Readonly<Person>) => [p.look, p.scale, p.nature, p.fan, p.slogan, p.ring, p.side].join();
const apart = (a: Readonly<Person>, b: Readonly<Person>) => Math.hypot(a.x - b.x, a.z - b.z);

describe("the press, once they've come", () => {
	it("are nobody till the city has answered as much as that, and till then it's the crowd it always was", async () => {
		const [none, sirens] = [await round(0, 1), await round(1, 1)];
		for (let t = 0; t < 120; t++) for (const s of [none, sirens]) s.step([NEUTRAL, NEUTRAL]);
		expect(atWork(none)).toHaveLength(0);
		expect(people(sirens)).toEqual(people(none));
		expect(sirens.hash()).toBe(none.hash());
	});

	it("are two of those who are watching already, and everybody else is who they'd have been", async () => {
		const [none, some] = [await round(0, 4), await round(2, 4, 5, false, {}, true)];
		const crew = atWork(some);
		expect(crew.map((p) => p.job).sort()).toEqual(["camera", "sound"]);
		for (const p of crew) {
			expect(p.mood).toBe("watch");
			expect([p.fan, p.banner]).toEqual([-1, 0]);
		}
		expect(people(some)).toHaveLength(people(none).length);
		for (const [i, p] of people(some).entries()) if (!p.job) expect(who(p)).toBe(who(people(none)[i] as Person));
		// (And nobody's there who wasn't: at the most, two of them have changed places with them.)
		const moved = people(some).filter((p, i) => !p.job && apart(p, people(none)[i] as Person) > 0.01);
		expect(moved.length).toBeLessThanOrEqual(2);
	});

	it("are side by side wherever a round starts, clear of the two of them and of all there is in the street", async () => {
		let ahead = 0;
		let of = 0;
		for (const side of [false, true])
			for (let start = 0; start < STARTS.length; start++) {
				const sim = await round(2, start, 11 + start, side);
				const [camera, sound] = atWork(sim) as [Person, Person];
				const [a, b] = sim.arena.spawns;
				const at = `${start}${side ? ", from the side" : ""}`;
				expect(apart(camera, sound), at).toBeLessThan(PRESS.beside * 1.51);
				expect(apart(camera, sound), at).toBeGreaterThan(CROWD.elbowRoom * 0.9);
				if (!isCity(sim.arena)) throw new Error("no city");
				for (const p of [camera, sound]) {
					for (const f of [a, b]) expect(Math.hypot(f.x - p.x, f.z - p.z), at).toBeGreaterThan(CROWD.clearOfFight);
					for (const w of keptOut(sim.arena.structures))
						expect(Math.max(Math.abs(p.x - w.x) - w.hx, Math.abs(p.z - w.z) - w.hz), at).toBeGreaterThan(0.2);
					expect(sim.props?.roomAt({ x: p.x, y: 0.9, z: p.z }, CROWD.radius), at).toBe(true);
					// (Nor with a van in the way of it.)
					const eyes = { x: p.x, y: PRESS.eyes, z: p.z };
					expect(sim.props?.inSight(eyes, { x: (a.x + b.x) / 2, y: PRESS.eyes, z: (a.z + b.z) / 2 }), at).toBe(true);
				}
				const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
				const looks = side ? Math.atan2(b.z - a.z, a.x - b.x) : Math.atan2(b.x - a.x, b.z - a.z);
				const off = Math.atan2(camera.x - mid.x, camera.z - mid.z) - looks;
				if (Math.cos(off) > Math.cos(PRESS.round.seen + 0.06)) ahead++;
				of++;
			}
		// (Mostly where they'd be seen, and see best: past the other fighter, a little to one side.)
		expect(ahead / of).toBeGreaterThan(0.85);
	});

	it("stay at it, the one by the other, however long the fight goes on, and wherever it goes", () => {
		const crowd = new Crowd(60, [], CROWD.count, 3, [
			{ x: -2, z: 0 },
			{ x: 2, z: 0 },
		]);
		crowd.answer(
			{ press: true },
			[
				{ x: -2, z: 0 },
				{ x: 2, z: 0 },
			],
			() => true,
			() => true,
		);
		const [camera, sound] = crowd.people.filter(isPress) as [Person, Person];
		let near = 0;
		const long = 60 * 150;
		for (let t = 0; t < long; t++) {
			// (It goes round the street, no faster than they can go after it.)
			const x = Math.sin(t / 900) * 12;
			const z = Math.cos(t / 900) * 12 - 12;
			const at = (dx: number) => ({ x: x + dx, y: 0, z, speed: 0 });
			crowd.step(DT, [at(-2), at(2)]);
			expect([camera.mood, sound.mood]).toEqual(["watch", "watch"]);
			if (apart(camera, sound) < PRESS.beside + PRESS.slack + 0.6) near++;
		}
		expect(near / long).toBeGreaterThan(0.85);
	});

	it("neither cheer nor hold a banner up, nor go to anybody lying there: they've their hands full", () => {
		const crowd = new Crowd(60, [], CROWD.count, 3, [
			{ x: -2, z: 0 },
			{ x: 2, z: 0 },
		]);
		crowd.answer(
			{ press: true },
			[
				{ x: -2, z: 0 },
				{ x: 2, z: 0 },
			],
			() => true,
			() => true,
		);
		const crew = crowd.people.filter(isPress) as Person[];
		for (let t = 0; t < 60 * 6; t++) {
			if (t % 20 === 0) for (const side of [0, 1]) crowd.cheerFor(side);
			crowd.step(DT, [
				{ x: -2, y: 0, z: 0, speed: 0 },
				{ x: 2, y: 0, z: 0, speed: 0 },
			]);
			for (const p of crew) expect([p.cheer, p.banner]).toEqual([0, 0]);
		}
	});

	it("are in as much danger as anybody: they run, and are hurt, by somebody's doing", async () => {
		const sim = await round(2, 1);
		const crowd = sim.crowd as Crowd;
		const [camera, sound] = atWork(sim) as [Person, Person];
		crowd.scare("fighter", { x: camera.x + 1, y: 0, z: camera.z }, 3);
		sim.step([NEUTRAL, NEUTRAL]);
		expect(camera.mood).not.toBe("watch");
		crowd.scare("blast", { x: sound.x, y: 0, z: sound.z }, 6, 2, 0, 30);
		const lost: (0 | 1 | null)[] = [];
		for (let t = 0; t < 240; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			for (const e of sim.drainEvents())
				if (e.type === "bystanderDown" && people(sim)[e.who]?.job === "sound") lost.push(e.by);
		}
		expect(lost).toEqual([0]);
		expect(sound.mood).toBe("dead");
	});

	it("are the same two in the same places every time, and nothing in the fight goes by them", async () => {
		const two = [await round(2, 6, 8, false, {}, true), await round(2, 6, 8, false, {}, true), await round(0, 6, 8)];
		for (let t = 0; t < 200; t++) for (const s of two) s.step([NEUTRAL, NEUTRAL]);
		const [a, b, none] = two as [Sim, Sim, Sim];
		expect(people(a)).toEqual(people(b));
		expect(a.hash()).toBe(b.hash());
		expect(a.hash()).toBe(none.hash());
	});
});

describe("the press, as they're drawn", () => {
	type Part = ReturnType<CrowdView["drawn"]>[number];
	const v = new THREE.Vector3();
	const named = (parts: readonly Part[], name: string) => parts.filter((p) => p.part === name);
	const one = (parts: readonly Part[], name: string) => {
		const [p] = named(parts, name);
		if (!p) throw new Error(`no ${name}`);
		return p;
	};
	/** Two of them, side by side in the open, looking +z at a fight; drawn for so long. */
	const drawn = (seconds: number, frame: CrowdFrame = {}, as: Partial<Person> = {}) => {
		const crowd = new Crowd(200, [], 2, 5, []);
		for (const [i, p] of crowd.people.entries())
			Object.assign(p, { x: i * 1.2, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, scale: 1, look: i * 3 }, {
				mood: "watch",
				settled: true,
				fan: -1,
				banner: 0,
				job: i === 0 ? "camera" : "sound",
				...as,
			} as Partial<Person>);
		view.bind(crowd, []);
		const on = (s: number, how: (p: Person, i: number) => void = () => {}) => {
			for (let n = 0; n < s * 60; n++) {
				for (const [i, p] of crowd.people.entries()) how(p as Person, i);
				view.update(null, DT, { fight: [{ x: 0.6, y: 1.1, z: 8 }], ...frame });
			}
		};
		on(seconds);
		return { crowd, on, parts: (i: number) => view.drawn(i) };
	};
	/** The middle of a closed hand. */
	const fist = (h: Part) => new THREE.Vector3(0, -0.05 / 0.62, 0).applyMatrix4(h.at);

	it("say so on their vests, front and back, flat on the cloth", () => {
		const cloth = new THREE.Mesh(torso(kit.VEST), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
		const ray = new THREE.Raycaster();
		for (const [as, shape, most, letters] of kit.WORDS.flatMap(
			(w) =>
				[
					[`${w} in full`, kit.word(w), 0.009, w.length],
					[`${w} simply`, kit.wordSimply(w), 0.02, w.length],
				] as const,
		)) {
			const pos = shape.getAttribute("position") as THREE.BufferAttribute;
			const nor = shape.getAttribute("normal") as THREE.BufferAttribute;
			const index = shape.index as THREE.BufferAttribute;
			const sides = { front: 0, back: 0 };
			const [out, corner] = [new THREE.Vector3(), new THREE.Vector3()];
			// (All over it, and not only at its corners: a letter that went straight across an edge of the cloth was under it.)
			for (let n = 0; n < index.count; n += 3)
				for (const share of [
					[1, 0, 0],
					[0, 1, 0],
					[0, 0, 1],
					[0.5, 0.5, 0],
					[0, 0.5, 0.5],
					[0.5, 0, 0.5],
					[1 / 3, 1 / 3, 1 / 3],
				] as const) {
					v.set(0, 0, 0);
					out.set(0, 0, 0);
					share.forEach((s, k) => {
						v.addScaledVector(corner.fromBufferAttribute(pos, index.getX(n + k)), s);
						out.addScaledVector(corner.fromBufferAttribute(nor, index.getX(n + k)), s);
					});
					if (v.z > 0) sides.front++;
					else sides.back++;
					// (Straight in from it.)
					out.normalize();
					ray.set(v.clone().addScaledVector(out, 0.05), out.clone().negate());
					const hit = ray.intersectObject(cloth)[0];
					const where = `${as} at ${v.x.toFixed(2)}, ${v.y.toFixed(2)}`;
					expect(hit, where).toBeDefined();
					const off = (hit as THREE.Intersection).distance - 0.05;
					// (Out from it, and by hardly anything.)
					expect(off, where).toBeGreaterThan(0.001);
					expect(off, where).toBeLessThan(most);
				}
			expect(Math.min(sides.front, sides.back), as).toBeGreaterThan(letters * 2 * 7 - 1);
		}
		// Read from in front and from behind, it starts on the reader's left.
		const first = kit.word("PRESS").getAttribute("position");
		expect(first.getX(0)).toBeLessThan(0);
		expect(first.getX(first.count - 1)).toBeLessThan(0);
		const { parts } = drawn(0.2);
		for (const i of [0, 1]) {
			const [says, on] = [one(parts(i), "PRESS"), one(parts(i), "torso")];
			expect(says.at.equals(on.at)).toBe(true);
		}
	});

	it("have what they came with in their hands, and nothing else", () => {
		const { parts } = drawn(1.5);
		// The camera's on a shoulder, pointing the way they look, with an eye to it and both hands on it.
		const camera = one(parts(0), "camera");
		expect(v.set(0, 0, 1).transformDirection(camera.at).z).toBeGreaterThan(0.95);
		const box = new THREE.Box3().setFromBufferAttribute(camera.shape.getAttribute("position") as THREE.BufferAttribute);
		const into = camera.at.clone().invert();
		for (const h of named(parts(0), "hand")) expect(box.distanceToPoint(fist(h).applyMatrix4(into))).toBeLessThan(0.06);
		const face = v.setFromMatrixPosition(one(parts(0), "head").at).clone();
		expect(face.distanceTo(new THREE.Vector3().setFromMatrixPosition(camera.at))).toBeLessThan(0.3);
		// The microphone's up over the two of them, both fists on its pole.
		const boom = one(parts(1), "boom");
		for (const h of named(parts(1), "hand")) {
			const at = fist(h).applyMatrix4(boom.at.clone().invert());
			expect(Math.hypot(at.x, at.y)).toBeLessThan(0.035);
			expect(at.z).toBeGreaterThan(-0.15);
			expect(at.z).toBeLessThan(kit.MIC);
		}
		expect(v.set(0, 0, kit.MIC).applyMatrix4(boom.at).y).toBeGreaterThan(2.1);
		for (const i of [0, 1]) {
			expect(one(parts(i), "phone").at.getMaxScaleOnAxis()).toBe(0);
			expect(named(parts(i), "cloth")).toHaveLength(0);
		}
	});

	it("light it steadily: nothing about the lamp goes by the time", () => {
		expect(cameraLook().cut).toBe(CUT.camera);
		expect(printLook("PRESS").cut).toBe(0);
		const { on, parts } = drawn(3);
		const was = one(parts(0), "camera").at.clone();
		on(2);
		expect(one(parts(0), "camera").shape).toBe(one(parts(0), "camera").shape);
		// (Nor does it wave about.)
		const at = (m: THREE.Matrix4) => new THREE.Vector3(0, kit.LAMP, 0.13).applyMatrix4(m);
		expect(at(was).distanceTo(at(one(parts(0), "camera").at))).toBeLessThan(0.05);
	});

	it("have it down by their side with the game's own camera right there, and as they run", () => {
		const high = (i: number, parts: (i: number) => Part[]) =>
			v.set(0, 0, kit.MIC).applyMatrix4(one(parts(i), "boom").at).y;
		const near = drawn(1.5, { eye: { x: 1.2, y: 2.2, z: 2.5 } });
		expect(high(1, near.parts)).toBeLessThan(1.45);
		const away = drawn(1.5, { eye: { x: 1.2, y: 2.2, z: 12 } });
		expect(high(1, away.parts)).toBeGreaterThan(2.1);
		away.on(1.2, (p) => {
			p.mood = "flee";
			p.vz = CROWD.runSpeed;
			p.z += p.vz * DT;
			p.stride += p.vz * DT * 3.2;
		});
		expect(high(1, away.parts)).toBeLessThan(1.6);
		const boom = one(away.parts(1), "boom");
		const held = named(away.parts(1), "hand").map((h) => fist(h).applyMatrix4(boom.at.clone().invert()));
		expect(Math.min(...held.map((h) => Math.hypot(h.x, h.y)))).toBeLessThan(0.04);
	});

	it("drop it when they're knocked off their feet: it lies on the ground for the rest of the round, and they've no more of it", () => {
		const { crowd, on, parts } = drawn(1);
		for (const p of crowd.people as Person[]) Object.assign(p, { mood: "fly", vx: 2, vy: 3, vz: -1, doomed: true });
		on(0.6, (p) => {
			p.vy -= CROWD.gravity * DT;
			p.y = Math.max(0, p.y + p.vy * DT);
			p.tumble = Math.min(Math.PI / 2, p.tumble + 7 * DT);
		});
		for (const p of crowd.people as Person[]) Object.assign(p, { mood: "dead", y: 0, vx: 0, vy: 0, vz: 0 });
		on(1.5);
		const lies = [one(parts(0), "camera"), one(parts(1), "boom")].map((p) => p.at.clone());
		for (const [k, p] of [one(parts(0), "camera"), one(parts(1), "boom")].entries()) {
			const pos = p.shape.getAttribute("position");
			let low = 9;
			for (let n = 0; n < pos.count; n++) low = Math.min(low, v.fromBufferAttribute(pos, n).applyMatrix4(p.at).y);
			expect(low, `${k}`).toBeGreaterThan(-0.02);
			expect(low, `${k}`).toBeLessThan(0.03);
		}
		on(3);
		expect(one(parts(0), "camera").at.equals(lies[0] as THREE.Matrix4)).toBe(true);
		// Up again, they're without it.
		for (const p of crowd.people as Person[])
			Object.assign(p, { mood: "hobble", doomed: false, hurt: true, tumble: 0 });
		on(1);
		expect(named(parts(0), "camera")).toHaveLength(1);
		expect(one(parts(0), "camera").at.equals(lies[0] as THREE.Matrix4)).toBe(true);
		// And the next fight's crew has all of theirs.
		const next = drawn(0.5);
		expect(v.setFromMatrixPosition(one(next.parts(0), "camera").at).y).toBeGreaterThan(1.2);
	});

	it("cost little more to draw than anybody does", () => {
		const count = (g: THREE.BufferGeometry) => (g.index as THREE.BufferAttribute).count / 3;
		const { parts } = drawn(0.5);
		const all = (i: number) =>
			parts(i)
				.filter((p) => p.at.determinant() > 1e-9)
				.reduce((sum, p) => sum + count(p.shape), 0);
		expect(count(head())).toBeGreaterThan(0);
		for (const i of [0, 1]) expect(all(i)).toBeLessThan(1450);
		for (const [full, simply] of [
			[kit.word("PRESS"), kit.wordSimply("PRESS")],
			[kit.camera(), kit.cameraSimply()],
			[kit.boom(), kit.boomSimply()],
		] as const)
			expect(count(simply) / count(full)).toBeLessThan(0.6);
		expect(IN_FULL).toBeDefined();
	});
});
