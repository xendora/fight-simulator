import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import * as full from "../src/render/crowdBodies";
import { HAIRS, LONG, type Long, WEARS } from "../src/render/crowdBodies";
import * as far from "../src/render/crowdFar";
import { addFabricAttributes } from "../src/render/crowdMaterial";
import { barrel } from "../src/render/crowdShadow";
import { CrowdView } from "../src/render/crowdView";
import { InPicture } from "../src/render/inPicture";
import { useLook } from "../src/render/look";
import { Crowd, type Person } from "../src/sim/crowd";
import { standInCanvas } from "./support/canvas";
import { allRound, apart, type Drawn, outline } from "./support/outline";

/** The crowd's shapes as they are for whoever's small in the picture, against the same ones in full. */

standInCanvas();
useLook("gritty");
const own = new THREE.Matrix4();
const faces = (g: THREE.BufferGeometry) => (g.index as THREE.BufferAttribute).count / 3;
const pairs: [name: string, full: THREE.BufferGeometry, simple: THREE.BufferGeometry][] = [
	...WEARS.map((w) => [`a ${w}`, full.torso(w), far.torso(w)] as [string, THREE.BufferGeometry, THREE.BufferGeometry]),
	...LONG.map((w) => [`a ${w}'s skirt`, full.skirt(w), far.skirt(w)] as (typeof pairs)[number]),
	["a head", full.head(), far.head()],
	...HAIRS.map((h) => [`${h} hair`, full.hair(h), far.hair(h)] as (typeof pairs)[number]),
	["an upper arm", full.upperArm(), far.upperArm()],
	["a forearm", full.forearm(), far.forearm()],
	["a thigh", full.thigh(), far.thigh()],
	["a shin", full.shin(), far.shin()],
];
const middle = (g: THREE.BufferGeometry) => {
	g.computeBoundingBox();
	const box = g.boundingBox as THREE.Box3;
	return { at: box.getCenter(new THREE.Vector3()), reach: box.getSize(new THREE.Vector3()).length() / 2 + 0.03 };
};

describe("people as they're drawn when they're small in the picture", () => {
	it("are half the faces, from head to foot, whatever they wear", () => {
		for (const [name, a, b] of pairs) expect(faces(b) / faces(a), name).toBeLessThan(0.58);
		for (const w of WEARS)
			for (const h of HAIRS) {
				const all = (as: typeof full | typeof far) => {
					const below = LONG.includes(w as Long) ? faces(as.skirt(w as Long)) : 0;
					const limbs = [as.upperArm, as.forearm, as.thigh, as.shin, full.hand, full.shoe];
					return limbs.reduce(
						(sum, f) => sum + 2 * faces(f()),
						faces(as.torso(w)) + below + faces(as.head()) + faces(as.hair(h)),
					);
				};
				expect(all(far) / all(full), `${w}, ${h}`).toBeLessThan(0.53);
			}
	});

	it("have the outline they have in full, to a few millimetres, from all round", () => {
		// (As big in the picture as they ever are, a pixel of 720 is 20 mm of them.)
		const heads = [full.head(), far.head()] as const;
		const hip = new THREE.SphereGeometry(0.1, 12, 8);
		for (const [name, a, b] of pairs) {
			const { at, reach } = middle(a);
			// (Hair as it's worn: by itself it's a bowl, and seen into from below. And a thigh's end is under their clothes.)
			const on = (g: THREE.BufferGeometry, n: 0 | 1) => {
				const also = name.endsWith("hair") ? [heads[n]] : name === "a thigh" ? [hip] : [];
				return [g, ...also].map((shape) => ({ shape, at: own }));
			};
			let [out, bigger] = [0, 0];
			const ways = allRound(16);
			for (const way of ways) {
				const d = apart(outline(on(a, 0), way, at, reach, 0.004), outline(on(b, 1), way, at, reach, 0.004));
				out += d.out / ways.length;
				bigger += d.bigger / ways.length;
			}
			expect(out, name).toBeLessThan(0.006);
			expect(Math.abs(bigger), name).toBeLessThan(0.035);
		}
	});

	it("no more of a leg comes through their clothes at the hip than does in full", () => {
		const [a, b] = [full.thigh(), far.thigh()].map((shape) => ({ shape, at: own }));
		const hip = new THREE.Vector3(0, 0, 0);
		for (let k = 0; k < 8; k++) {
			const way = new THREE.Vector3(Math.sin(k), 0, Math.cos(k));
			const [whole, simple] = [a, b].map((of) => outline([of as Drawn], way, hip, 0.12, 0.002).there);
			// (From its joint up: what's in under them.)
			const over = simple?.filter((there, n) => there && !whole?.[n] && n >= simple.length / 2).length;
			expect(over).toBe(0);
		}
	});

	it("nor does one come out through the front of them where it doesn't in full, as they run", () => {
		const material = new THREE.MeshBasicMaterial();
		const [whole, simple] = [new CrowdView(), new CrowdView()];
		/** Somebody with this look, running: a frame on at each call. Returns where they've got to. */
		const runner = (look: number) => {
			const crowd = new Crowd(200, [], 1, 5, [], []);
			const p = crowd.people[0] as Person;
			Object.assign(p, { x: 0, y: 0, z: 0, vx: 0, vz: 4, heading: 0, scale: 1, look, fan: -1, mood: "flee" });
			for (const view of [whole, simple]) view.bind(crowd, []);
			return () => {
				p.z += p.vz / 60;
				p.stride += (p.vz / 60) * 3.2;
				// (Some 16 m off: about as near as they're ever drawn simply. And with no picture being taken, in full.)
				const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
				camera.position.set(0, 1, p.z + 16);
				camera.lookAt(0, 1, p.z);
				whole.update(null, 1 / 60, {});
				simple.update(null, 1 / 60, { picture: new InPicture().by(camera) });
				return p.z;
			};
		};
		// What's in front at each of so many spots over their hips and thighs, seen from ahead of them: "thigh", what
		// they wear, or nothing.
		const [ACROSS, UP] = [41, 31];
		const ray = new THREE.Raycaster();
		const inFront = (view: CrowdView, z: number) => {
			const parts = view.drawn(0).filter((d) => ["torso", "skirt", "thigh"].includes(d.part) && d.place >= 0);
			const meshes = parts.map((d) => {
				const m = new THREE.Mesh(d.shape, material);
				m.matrixWorld.copy(d.at);
				return m;
			});
			return Array.from({ length: ACROSS * UP }, (_, k) => {
				const [x, y] = [-0.2 + (k % ACROSS) * 0.01, 0.6 + Math.floor(k / ACROSS) * 0.015];
				ray.set(new THREE.Vector3(x, y, z + 3), new THREE.Vector3(0, 0, -1));
				const first = ray.intersectObjects(meshes, false)[0];
				return first && parts[meshes.indexOf(first.object as never)]?.part;
			});
		};
		const cloth = (part: string | undefined) => part === "torso" || part === "skirt";
		const worn = new Map<string, { n: number; out: number; seen: number }>();
		for (let look = 0; look < 60; look++) {
			const on = runner(look);
			on();
			const top = whole.drawn(0).find((d) => d.part === "torso")?.shape as THREE.BufferGeometry;
			const below = whole.drawn(0).some((d) => d.part === "skirt" && d.place >= 0);
			const wear = WEARS.find(
				(w) => faces(full.torso(w)) === faces(top) && LONG.includes(w as Long) === below,
			) as string;
			const c = worn.get(wear) ?? { n: 0, out: 0, seen: 0 };
			worn.set(wear, c);
			if (c.n++ >= 3) continue;
			for (let n = 0; n < 90; n++) {
				const z = on();
				if (n < 30 || n % 6 !== 0) continue;
				const [a, b] = [inFront(whole, z), inFront(simple, z)];
				for (const [k, part] of b.entries()) {
					// (In the middle of the cloth as it is in full, not along the edge of it.)
					const round = [k, k - 1, k + 1, k - ACROSS, k + ACROSS, k - 2, k + 2, k - 2 * ACROSS, k + 2 * ACROSS];
					if (!round.every((m) => cloth(a[m]))) continue;
					c.seen++;
					if (part === "thigh") c.out++;
				}
			}
		}
		expect([...worn.keys()].sort()).toEqual([...WEARS].sort());
		// (One spot in four hundred, at the most.)
		for (const [wear, { out, seen }] of worn) expect(out / seen, `in a ${wear}`).toBeLessThan(0.0025);
	});

	it("have the light on them they have in full, whichever way round they are to it", () => {
		const material = new THREE.MeshBasicMaterial();
		const suns = [
			[0.5, 0.7, 0.5],
			[-0.8, 0.4, 0.4],
			[0, 1, 0],
		].map((s) => new THREE.Vector3(...(s as [number, number, number])).normalize());
		const ray = new THREE.Raycaster();
		for (const [name, a, b] of pairs) {
			const meshes = [a, b].map((g) => new THREE.Mesh(g, material));
			const { at, reach } = middle(a);
			for (let k = 0; k < 6; k++) {
				const from = new THREE.Vector3(Math.cos(k * 1.047), 0.15, Math.sin(k * 1.047)).normalize();
				const x = new THREE.Vector3(0, 1, 0).cross(from).normalize();
				const y = new THREE.Vector3().crossVectors(from, x);
				let [off, seen] = [0, 0];
				for (let i = -9; i <= 9; i++)
					for (let j = -9; j <= 9; j++) {
						ray.ray.origin
							.copy(at)
							.addScaledVector(from, 1)
							.addScaledVector(x, (i / 9) * reach)
							.addScaledVector(y, (j / 9) * reach);
						ray.ray.direction.copy(from).negate();
						const [n, m] = meshes.map((o) => ray.intersectObject(o)[0]?.normal);
						if (!n || !m) continue;
						seen += suns.length;
						for (const s of suns) off += Math.max(0, n.dot(s)) - Math.max(0, m.dot(s));
					}
				expect(seen, name).toBeGreaterThan(30);
				expect(Math.abs(off) / seen, name).toBeLessThan(0.05);
			}
		}
	});

	it("are drawn by the same programs: the same attributes, and no more than there's room for", () => {
		for (const [name, a, b] of pairs) {
			for (const g of [a, b]) addFabricAttributes(g, 4);
			const names = Object.keys(a.attributes).sort();
			expect(Object.keys(b.attributes).sort(), name).toEqual(names);
			// (With where each of them is, eight: with one more, three.js writes a shader for each size of crowd.)
			expect(names.length, name).toBeLessThanOrEqual(7);
		}
	});
});

it("what throws their shadows faces out all over (the sun's map is drawn from the faces turned from it)", () => {
	const g = barrel();
	const p = g.getAttribute("position");
	const { array } = g.index as THREE.BufferAttribute;
	for (let k = 0; k < array.length; k += 3) {
		const [a, b, c] = [0, 1, 2].map((n) => new THREE.Vector3().fromBufferAttribute(p, array[k + n] as number)) as [
			THREE.Vector3,
			THREE.Vector3,
			THREE.Vector3,
		];
		const out = b.clone().sub(a).cross(c.clone().sub(a));
		expect(out.dot(a.clone().add(b).add(c))).toBeGreaterThan(0);
	}
});
