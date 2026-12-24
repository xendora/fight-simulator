import * as THREE from "three/webgpu";
import { afterAll, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { defaultPair } from "../src/content/fighters";
import { DETAIL, Detail, IN_FULL, NOT, SIMPLY } from "../src/render/crowdDetail";
import { CrowdView } from "../src/render/crowdView";
import { InPicture } from "../src/render/inPicture";
import { LIGHTS, useLook } from "../src/render/look";
import { seenBySun } from "../src/render/shadows";
import { Crowd, type Person } from "../src/sim/crowd";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";
import { apart, type Drawn, outline } from "./support/outline";

/** Who in the street is drawn in full, who simply, and who not at all: and that nobody's lost by it. */

const DT = 1 / 60;
standInCanvas();
useLook("gritty");

const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

/** A camera here, looking there, as wide as a fight's (720 pixels up and down). */
function lens(from: readonly [number, number, number], at: readonly [number, number, number], fov = 50) {
	const c = new THREE.PerspectiveCamera(fov, 16 / 9, 0.1, 500);
	c.position.set(...from);
	c.lookAt(...at);
	return c;
}
const hips = (x: number, z: number) => ({ x, y: 0.93, z });

describe("who's drawn in full", () => {
	/** How somebody standing this far off is drawn, by a camera as wide as this. */
	const at = (detail: Detail, away: number, fov: number) =>
		detail.of(0, hips(0, 0), 1, new InPicture().by(lens([0, 0.93, away], [0, 0.93, 0], fov)));

	it("goes by how big they are in the picture, and not by how far off", () => {
		// (As a fight's camera mostly sees them, from some 15 m.)
		expect(at(new Detail(1), 15, 50)).toBe(IN_FULL);
		expect(at(new Detail(1), 16, 50)).toBe(SIMPLY);
		// (A film's long lens brings near whoever's across the street, and a wide one sends them off.)
		expect(at(new Detail(1), 60, 10)).toBe(IN_FULL);
		expect(at(new Detail(1), 12, 75)).toBe(SIMPLY);
		// (With no picture being taken of them: everybody.)
		expect(new Detail(1).of(0, hips(0, 900), 1, new InPicture())).toBe(IN_FULL);
	});

	it("doesn't go back and forth with somebody near the line", () => {
		const line = 1 / (2 * Math.tan((25 * Math.PI) / 180) * DETAIL.full);
		const detail = new Detail(1);
		let changes = 0;
		let was = at(detail, 30, 50);
		const go = (away: number) => {
			const now = at(detail, away, 50);
			if (now !== was) changes++;
			was = now;
		};
		// (Some way in and back again, as a camera goes with a fight, for ten seconds.)
		for (let n = 0; n < 600; n++) go(line + 4 + Math.sin(n / 9) * 6);
		expect(changes).toBe(1);
		expect(was).toBe(IN_FULL);
		for (let away = line; away < 30; away += 0.1) go(away);
		expect(changes).toBe(2);
		expect(was).toBe(SIMPLY);
	});

	it("nobody is who's out of the picture, and everybody is with so much as a hand in it", () => {
		const detail = new Detail(1);
		const picture = new InPicture().by(lens([0, 1.6, 0], [0, 1.6, -10]));
		const see = (x: number, z: number) => detail.of(0, hips(x, z), 1, picture);
		expect(see(0, -5)).toBe(IN_FULL);
		expect(see(0, 5)).toBe(NOT);
		expect(see(40, -5)).toBe(NOT);
		expect(see(-40, -5)).toBe(NOT);
		// (Its edge is 8.3 m off to the side there: they've their arm out, across it.)
		expect(see(9.5, -10)).toBe(IN_FULL);
		// Right beside the camera, all but out of it.
		expect(see(0.9, 0.2)).toBe(IN_FULL);
	});
});

describe("the street's people, with a camera going about among them", () => {
	/** Whatever somebody's drawn as, and only that. */
	const parts = (view: CrowdView, i: number) => view.drawn(i).filter((p) => p.at.getMaxScaleOnAxis() > 0);
	const faces = (p: { shape: THREE.BufferGeometry }) => (p.shape.index as THREE.BufferAttribute).count / 3;
	/** What the one in this place looks like: its colours, its stuff, its face. */
	const looks = (p: { shape: THREE.BufferGeometry; place: number }) => {
		const { data } = p.shape.getAttribute("fabric") as THREE.InterleavedBufferAttribute;
		return [...data.array.slice(p.place * data.stride, (p.place + 1) * data.stride)];
	};
	/** Whatever of the crowd the sun sees, on Low or on the other settings. */
	const thrown = (view: CrowdView, low: boolean): Drawn[] => {
		const sees = new THREE.Layers();
		seenBySun(sees, !low);
		const out: Drawn[] = [];
		view.group.traverseVisible((o) => {
			const m = o as THREE.InstancedMesh;
			if (!m.isInstancedMesh || !m.castShadow || !m.layers.test(sees)) return;
			for (let k = 0; k < m.count; k++) {
				const at = new THREE.Matrix4();
				m.getMatrixAt(k, at);
				out.push({ shape: m.geometry, at });
			}
		});
		return out;
	};
	const sides = defaultPair().map((d) => ({ name: d.name, primary: d.look.primary, accent: d.look.accent }));

	it("everybody in the picture is drawn once, just as they are in full, and nobody else is", async () => {
		const arena = cityArena({ start: 5 });
		arena.shades = 6;
		const shades = { caller: 1 as const, count: 4, first: 20, every: 100_000, blow: 0.4, stun: 10 };
		const sim = await Sim.create({ seed: 3, arena, rules: { seenFrom: 0, shades } });
		sims.push(sim);
		const crowd = sim.crowd as Crowd;
		const [seen, plain] = [new CrowdView(), new CrowdView()];
		for (const view of [seen, plain]) view.bind(crowd, sides);
		const did = { simply: 0, full: 0, not: 0, crossed: 0, phones: 0, banners: 0, peepers: 0, shades: 0, unlit: 0 };
		const picture = new InPicture();
		const suns = [LIGHTS.day, LIGHTS.evening].map(({ gritty }) => new THREE.Vector3(...gritty.sun.from));
		const how = new Map<number, boolean>();
		const wrong: string[] = [];
		const [p, round] = [new THREE.Vector3(), new THREE.Sphere()];
		for (let n = 0; n < 300; n++) {
			sim.step([NEUTRAL, NEUTRAL]);
			// (Down one street, across the plaza, and then through a long lens from the corner of the block.)
			const t = n / 200;
			const camera =
				n < 200
					? lens([-20 + 40 * t, 2.2, -18 + 26 * t], [6 - 30 * t, 1, 12 - 20 * t])
					: lens([30, 3, 30], [-8, 1, -8], 14);
			const frame = { fight: sim.fighters.map((f) => ({ ...f.pos })) };
			// (By a high sun and a low one, whose shadows are long: some are in the picture with nobody they're of.)
			const sun = suns[Math.floor(n / 50) % 2] as THREE.Vector3;
			seen.update(null, DT, { ...frame, picture: picture.by(camera, sun) });
			plain.update(null, DT, frame);
			if (n % 5) continue;
			const frustum = new THREE.Frustum().setFromProjectionMatrix(
				new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
			);
			let [laid, about] = [0, 0];
			for (const [i, person] of crowd.people.entries()) {
				const body = (q: { part: string }) => q.part !== "cloth" && q.part !== "pole";
				const [mine, all] = [parts(seen, i), parts(plain, i)];
				const [me, whole] = [mine.filter(body), all.filter(body)];
				const say = (what: string) => wrong.push(`${what}: ${i}, at tick ${n}`);
				laid += me.length;
				if (whole.length > 0) about++;
				// (A banner's up whoever's looking: three.js leaves its cloth out of the picture, when it's out of it.)
				if (mine.length - me.length !== all.length - whole.length) say("a banner's missing");
				if (mine.length > me.length) did.banners++;
				if (person.shade >= 0) {
					if (mine.length > 0) say("a shade's drawn as one of the people");
					if (person.mood !== "away") did.shades++;
				} else if (me.length === 0 && whole.length > 0) {
					did.not++;
					const { length } = whole.filter(({ shape, at }) => {
						if (!shape.boundingSphere) shape.computeBoundingSphere();
						if (!frustum.intersectsSphere(round.copy(shape.boundingSphere as THREE.Sphere).applyMatrix4(at)))
							return false;
						const pos = shape.getAttribute("position");
						for (let k = 0; k < pos.count; k++)
							if (frustum.containsPoint(p.fromBufferAttribute(pos, k).applyMatrix4(at))) return true;
						return false;
					});
					if (length > 0) say("they'd have been in the picture");
				} else if (me.length > 0) {
					// All of what they are in full, each where it is, looking as it does.
					if (me.map((q) => q.part).join() !== whole.map((q) => q.part).join())
						say("parts are missing, or there twice");
					else if (me.some((q, k) => !q.at.equals(whole[k]?.at as THREE.Matrix4))) say("a part's somewhere else");
					else if (me.some((q, k) => looks(q).join() !== looks(whole[k] as typeof q).join())) say("dressed as another");
					// (One or the other, from head to foot: but for what there's only one shape of.)
					const as = me.flatMap((q, k) =>
						["hand", "shoe", "phone"].includes(q.part) ? [] : [faces(q) < faces(whole[k] as typeof q)],
					);
					const simply = as.includes(true);
					if (simply && as.includes(false)) say("half one and half the other");
					if (how.has(i) && how.get(i) !== simply) did.crossed++;
					how.set(i, simply);
					did[simply ? "simply" : "full"]++;
					if (person.perch >= 0) did.peepers++;
					if (simply && me.some((q) => q.part === "phone")) did.phones++;
				}
			}
			// And there's nothing there that's nobody's.
			let there = 0;
			seen.group.traverseVisible((o) => {
				const m = o as THREE.InstancedMesh;
				if (m.isInstancedMesh && m.geometry.getAttribute("fabric")) there += m.count;
			});
			expect(there).toBe(laid);
			// Their shadows are the same whoever's looking, and however they're drawn; and there's one of everybody's there's
			// any of in the picture.
			for (const low of [true, false]) {
				const [a, b] = [thrown(seen, low), thrown(plain, low)];
				expect(about).toBeGreaterThan(30);
				expect(b.length).toBeGreaterThanOrEqual(about * 5);
				let k = 0;
				for (const { shape, at } of b) {
					if (a[k]?.at.equals(at)) {
						k++;
						continue;
					}
					did.unlit++;
					const pos = shape.getAttribute("position");
					for (let c = 0; c < pos.count; c++) {
						p.fromBufferAttribute(pos, c).applyMatrix4(at);
						const down = p.y / 4;
						for (let step = 0; step <= 4; step++) {
							if (frustum.containsPoint(p)) throw new Error(`a shadow's missing, at tick ${n}`);
							p.addScaledVector(sun, -down / sun.y);
						}
					}
				}
				expect(k).toBe(a.length);
			}
		}
		expect(wrong).toEqual([]);
		// (All of that has been seen.)
		for (const [what, times] of Object.entries(did)) expect(times, what).toBeGreaterThan(what === "crossed" ? 5 : 12);
	});

	it("each of them throws a shadow of their own shape, on every setting", () => {
		const view = new CrowdView();
		const crowd = new Crowd(200, [], 1, 5, [], []);
		const q = crowd.people[0] as Person;
		const suns = Object.values(LIGHTS).map(({ gritty }) => new THREE.Vector3(...gritty.sun.from).normalize());
		for (const [k, mood] of (["walk", "watch", "flee"] as const).entries())
			for (let look = 0; look < 12; look++) {
				Object.assign(q, { x: 0, y: 0, z: 0, heading: look, scale: 1, look: look * 7 + k, mood, fan: -1 });
				view.bind(crowd, sides);
				for (let n = 0; n < 20; n++) {
					q.stride += 0.2;
					view.update(null, DT);
				}
				const own = parts(view, 0);
				for (const sun of suns) {
					const [a, b] = [own, thrown(view, false)].map((of) =>
						outline(of, sun, new THREE.Vector3(0, 0.95, 0), 1.3, 0.01),
					);
					const { out, bigger } = apart(a as ReturnType<typeof outline>, b as ReturnType<typeof outline>);
					expect(out, `${mood} ${q.look}`).toBeLessThan(0.012);
					expect(Math.abs(bigger), `${mood} ${q.look}`).toBeLessThan(0.08);
				}
				// (On Low it's their body and their legs, which is what stands them on the ground.)
				const low = thrown(view, true).length;
				expect(low).toBeGreaterThanOrEqual(5);
				expect(low).toBeLessThan(thrown(view, false).length);
			}
	});

	it("what they look like is sent to the graphics card once, not every frame", () => {
		const view = new CrowdView();
		const crowd = new Crowd(40, [], 30, 5, [], []);
		view.bind(crowd, sides);
		const picture = new InPicture().by(lens([0, 30, 40], [0, 0, 0]));
		const sent = () => {
			const by = new Map<string, number>();
			for (const i of crowd.people.keys())
				for (const q of parts(view, i))
					if (q.part !== "head")
						by.set(q.shape.uuid, (q.shape.getAttribute("fabric") as THREE.InterleavedBufferAttribute).data.version);
			return [...by.values()].reduce((sum, n) => sum + n, 0);
		};
		view.update(null, DT, { picture });
		const once = sent();
		expect(once).toBeGreaterThan(5);
		for (let n = 0; n < 60; n++) {
			for (const p of crowd.people) p.x += 0.01;
			view.update(null, DT, { picture });
		}
		expect(sent()).toBe(once);
	});
});
