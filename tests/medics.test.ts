import * as THREE from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import type { Step } from "../src/content/answer";
import { type CityDef, cityArena, keptOut, STARTS } from "../src/content/city";
import { CROWD, FEAR, HARM, MEDIC } from "../src/content/crowd";
import { type CrowdFrame, CrowdView } from "../src/render/crowdView";
import { useLook } from "../src/render/look";
import { Crowd, type Person, type Threat } from "../src/sim/crowd";
import { NEUTRAL } from "../src/sim/input";
import type { PropBox, Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import { offLine } from "../src/sim/wreck";
import { ChaseShot, citySight, hides, SideShot } from "./support/camera";
import { standInCanvas } from "./support/canvas";

/** Somebody hurt before a round began, sat on the ground with a medic by them, once the city has answered all it will (5.30). */

const DT = 1 / 60;
standInCanvas();
useLook("gritty");
const view = new CrowdView();
const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function round(answer: Step, start: number, seed = 5, side = false) {
	const arena = cityArena({ start, side }) as CityDef;
	if (answer) arena.answer = answer;
	const sim = await Sim.create({ seed, arena, rules: { seenFrom: side ? "side" : 0 } });
	sims.push(sim);
	return { arena, sim, props: sim.props as Props, crowd: sim.crowd as Crowd, people: people(sim.crowd as Crowd) };
}
const people = (crowd: Crowd) => crowd.people as Person[];
type Spot = Readonly<{ x: number; z: number }>;
const far = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);
const isSat = (p: Readonly<Person>) => p.act === "sit";
const isMedic = (p: Readonly<Person>) => p.job === "medic";
const theTwo = (all: readonly Person[]) => {
	const [hurt, medic] = [all.find(isSat), all.find(isMedic)];
	if (!hurt || !medic) throw new Error("nobody there");
	return { hurt, medic };
};
const places = STARTS.map((s, i) => [s.by, i] as const);

/** A street with nothing in it but the two of them fighting in the middle, and whoever's come. */
const FIGHT = [
	{ x: 0, y: 0, z: -3 },
	{ x: 0, y: 0, z: 3 },
];
const threats = (dx = 0, dz = 0): Threat[] => FIGHT.map((f) => ({ x: f.x + dx, y: 0, z: f.z + dz, speed: 0 }));
function street(seed = 3) {
	const crowd = new Crowd(60, [], CROWD.count, seed, FIGHT);
	const all = () => true;
	crowd.answer({ medics: { room: all, seen: all } }, FIGHT, all, all);
	const on = (
		seconds: number,
		at: readonly Threat[] = threats(),
		fires: readonly { x: number; y: number; z: number }[] = [],
	) => {
		for (let t = 0; t < seconds * 60; t++) crowd.step(DT, at, undefined, undefined, undefined, fires);
	};
	return { crowd, on, ...theTwo(people(crowd)) };
}

describe("somebody hurt, and a medic", () => {
	it("aren't there till the city has answered as much as that", async () => {
		const { people: before } = await round(2, 1);
		expect(before.filter((p) => isSat(p) || isMedic(p) || p.hurt)).toHaveLength(0);
		const { people: all } = await round(3, 1);
		expect([all.filter(isSat).length, all.filter(isMedic).length]).toEqual([1, 1]);
		// (Two who were only passing: nobody's banner comes down for it, and there's nobody there who wasn't.)
		expect(all).toHaveLength(before.length);
		expect(all.filter((p) => p.mood === "watch")).toHaveLength(before.filter((p) => p.mood === "watch").length);
	});

	it("aren't put anywhere so near the fight that they'd be up and off at the first of it", () => {
		expect(MEDIC.least).toBeGreaterThan(MEDIC.near + 0.5);
		expect(MEDIC.clear).toBeGreaterThan(MEDIC.least);
	});

	it.each(places)(
		"by the %s: on the ground a little way back, with room, and out of everybody's road",
		async (_, start) => {
			for (const side of [false, true])
				for (const seed of [5, 6]) {
					const { arena, props, people: all } = await round(3, start, seed, side);
					const { hurt, medic } = theTwo(all);
					expect(far(hurt, medic)).toBeCloseTo(MEDIC.beside, 5);
					expect(far(medic, { x: medic.fromX, z: medic.fromZ })).toBeCloseTo(far(hurt, medic), 5);
					expect([hurt.mood, hurt.hurt, medic.mood, medic.act]).toEqual(["hobble", true, "mourn", "kneel"]);
					for (const p of [hurt, medic]) {
						for (const f of arena.spawns) expect(far(f, p)).toBeGreaterThan(MEDIC.least);
						expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeLessThan(arena.halfSize - 0.9);
						for (const b of keptOut(arena.structures))
							expect(Math.max(Math.abs(p.x - b.x) - b.hx, Math.abs(p.z - b.z) - b.hz)).toBeGreaterThan(0.5);
						expect(props.roomAt({ x: p.x, y: 0.5, z: p.z }, 0.5)).toBe(true);
						for (const o of all)
							if (o !== hurt && o !== medic && o.perch < 0 && o.mood !== "drive")
								expect(far(o, p), `${o.mood} ${o.job}`).toBeGreaterThan(1);
						// The car that may drive off goes by with room to spare.
						const { car = -1, way = [] } = arena.getaway ?? {};
						let from: Spot = arena.props[car]?.at ?? p;
						for (const [x, z] of way) {
							expect(offLine(p.x, p.z, from, { x, z })).toBeGreaterThan(MEDIC.road - 0.01);
							from = { x, z };
						}
					}
				}
		},
	);
});

describe("where they are", () => {
	/** Something upright that's there from so high up to so high, and this far each way across. */
	const upright = ({ x, z }: Spot, from: number, to: number, across: number): PropBox => ({
		center: { x, y: (from + to) / 2, z },
		half: { x: across, y: (to - from) / 2, z: across },
		q: { x: 0, y: 0, z: 0, w: 1 },
		cut: null,
	});
	/** Of the two of them, how many are in the picture as the round's called, with nothing and nobody in front of them. */
	async function inView(start: number, side: boolean) {
		const { arena, sim, props, people: all } = await round(3, start, 11 + start, side);
		const { hurt, medic } = theTwo(all);
		const sight = citySight(arena, sim);
		// (It comes in from the one side or the other, and is in the same place by the time anybody can move.)
		const shots = [-1, 1].map((sweep) => {
			const shot = side ? new SideShot(sim, arena) : new ChaseShot(sim, arena, 0);
			shot.cam.sweepIn(sweep);
			return shot;
		});
		for (let t = 0; t < 90; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			for (const shot of shots) shot.frame();
		}
		const boxes: PropBox[] = [];
		boxes.length = props.solidBoxes(boxes);
		boxes.push(upright(sim.fighters[1].pos, 0, 1.9, 0.3));
		for (const p of all) {
			if (p === hurt || p === medic || p.perch >= 0 || p.mood === "away") continue;
			boxes.push(upright(p, 0, 1.75, 0.2));
			if (p.banner) boxes.push(upright(p, 1.9, 2.8, 0.5));
		}
		const ats = [
			{ x: hurt.x, y: 0.6, z: hurt.z },
			{ x: medic.x, y: 0.9, z: medic.z },
		];
		const seen = shots.map((shot) => {
			const eye = { ...shot.camera.position };
			return ats.filter((at) => shot.where(at) && sight(at, eye) >= 1 && !boxes.some((b) => hides(b, at, eye))).length;
		});
		return Math.min(...seen);
	}
	// (Up on a roof, there's only the far side of the street to be seen past the edge of it.)
	const streets = STARTS.map((_, i) => i).filter((i) => !STARTS[i]?.roof);

	it("is where they're seen as a round's called, from behind whoever the camera's behind", async () => {
		for (const start of streets) expect(await inView(start, false), STARTS[start]?.by).toBe(2);
	});

	it("is where they're mostly seen from the side, too", async () => {
		let seen = 0;
		for (const start of streets) seen += await inView(start, true);
		expect(seen / streets.length).toBeGreaterThan(1.4);
	});
});

describe("what they do", () => {
	it("is stay there, till the fight comes near them; and then whoever's hurt is up and off, and never watches", () => {
		const { crowd, on, hurt, medic } = street();
		const were = [hurt, medic].map(({ x, z }) => ({ x, z }));
		const l = Math.hypot(hurt.x, hurt.z);
		// (Somebody who's watching would like to be stood just where they are.)
		const keen = people(crowd).find((p) => p.mood === "watch" && !p.job) as Person;
		const [x, z] = [hurt.x * 1.2, hurt.z * 1.2];
		Object.assign(keen, { x, z, way: Math.atan2(hurt.x, hurt.z), ring: l, looks: 99, settled: false });
		on(8);
		expect([hurt.act, medic.act]).toEqual(["sit", "kneel"]);
		for (const [k, p] of [hurt, medic].entries()) expect(far(p, were[k] as Spot)).toBeLessThan(0.05);
		// (Nobody stands on them for it.)
		expect(far(keen, { x, z })).toBeGreaterThan(0.2);
		for (const p of people(crowd))
			if (p.mood === "watch") expect(Math.min(far(p, hurt), far(p, medic))).toBeGreaterThan(0.6);
		// It comes at them, a step at a time.
		const to = (k: number) => threats((hurt.x / l) * k, (hurt.z / l) * k);
		let came = 0;
		for (; hurt.act === "sit" && came < l; came += 0.2) on(0.1, to(came));
		expect(Math.min(...to(came).map((t) => far(t, hurt)))).toBeGreaterThan(MEDIC.near - 0.7);
		const from = { x: hurt.x, z: hurt.z };
		on(0.3, to(came));
		// (They're a moment getting to their feet.)
		expect(far(hurt, from)).toBeLessThan(0.05);
		on(12, to(came));
		expect([hurt.mood, hurt.hurt, isSat(hurt)]).toEqual(["hobble", true, false]);
		expect(Math.min(...to(came).map((t) => far(t, hurt)))).toBeGreaterThan(MEDIC.near + 2);
		expect(medic.mood).not.toBe("mourn");
		expect(medic.job).toBe("medic");
	});

	it("is go back to them, once a fright's over", () => {
		const { crowd, on, hurt, medic } = street();
		const l = far(medic, hurt);
		const by = { x: medic.x + ((medic.x - hurt.x) / l) * 1.5, y: 0, z: medic.z + ((medic.z - hurt.z) / l) * 1.5 };
		crowd.scare("blast", by, 5);
		on(0.2);
		expect(["fright", "flee"]).toContain(medic.mood);
		on(2.5);
		expect(far(medic, hurt)).toBeGreaterThan(2);
		on(12);
		expect([isSat(hurt), medic.mood, medic.act]).toEqual([true, "mourn", "kneel"]);
		expect(far(medic, hurt)).toBeCloseTo(MEDIC.beside, 0);
	});

	it("is get up from beside a fire", () => {
		const { on, hurt } = street();
		on(0.5, threats(), [{ x: hurt.x + 2, y: 0, z: hurt.z }]);
		expect([hurt.act, hurt.mood]).toEqual([null, "hobble"]);
	});

	it("is go to somebody who's been killed, before anybody else does, and from further off", () => {
		const { crowd, on, hurt, medic } = street(7);
		// (Whoever it was has gone.)
		hurt.left = 0;
		on(0.2);
		expect([medic.mood, medic.job]).toEqual(["walk", "medic"]);
		// Somebody's killed a good way along the street from there, further off than anyone else would come from; and somebody
		// who'd have gone is nearer.
		const way = Math.atan2(medic.x, medic.z) + 1.9;
		const [x, z] = [Math.sin(way) * 12, Math.cos(way) * 12];
		for (const p of people(crowd)) if (p !== medic) p.nature = "nervous";
		const [lost, near] = people(crowd).filter((p) => p.mood === "watch" && !p.job) as [Person, Person];
		Object.assign(lost, { x, z });
		near.nature = "curious";
		crowd.strike({ x, y: 1, z }, 0.2, 1, 0, 0.5, undefined, 1, true, HARM.kills);
		on(1.5);
		expect(lost.mood).toBe("dead");
		expect(far(medic, lost)).toBeGreaterThan(FEAR.mourn.from);
		let first: Person | undefined;
		for (let t = 0; t < 60 * (FEAR.mourn.after[1] + 1) && !first; t++) {
			Object.assign(near, { x: x + Math.sin(way) * 9, z: z + Math.cos(way) * 9 });
			on(DT);
			first = people(crowd).find((p) => p.mood === "mourn");
		}
		expect(first?.job).toBe("medic");
		expect([medic.fromX, medic.fromZ]).toEqual([lost.x, lost.z]);
		on(9);
		expect(medic.act).toBe("kneel");
		expect(far(medic, lost)).toBeCloseTo(FEAR.mourn.beside, 0);
	});

	it("is no safer than anybody else: hit again, whoever's hurt is killed by it, and that's whose doing it was", () => {
		const { crowd, on, hurt } = street();
		const k = people(crowd).indexOf(hurt);
		// (Over the head of somebody sat on the ground: it misses them.)
		expect(crowd.strike({ x: hurt.x, y: 1.6, z: hurt.z }, 0.2, 1, 0, 6, 0)).toBe(0);
		expect(crowd.strike({ x: hurt.x, y: 0.7, z: hurt.z }, 0.2, 1, 0, 6, 0)).toBeGreaterThan(0);
		on(2);
		expect([hurt.mood, hurt.doomedBy]).toEqual(["dead", 0]);
		expect(crowd.takeFallen([])).toEqual([k]);
		// (They were hurt before this round: that was nobody's doing in it.)
		expect(crowd.takeHurt([])).toEqual([]);
	});

	it("is the same every time, and nothing in the fight goes by them", async () => {
		const three = [await round(3, 6, 8), await round(3, 6, 8), await round(2, 6, 8)];
		for (let t = 0; t < 200; t++) for (const { sim } of three) sim.step([NEUTRAL, NEUTRAL]);
		const [a, b, without] = three as [(typeof three)[number], (typeof three)[number], (typeof three)[number]];
		expect(a.people).toEqual(b.people);
		expect(a.sim.hash()).toBe(b.sim.hash());
		expect(a.sim.hash()).toBe(without.sim.hash());
	});
});

describe("the two of them, as they're drawn", () => {
	type Part = ReturnType<CrowdView["drawn"]>[number];
	const v = new THREE.Vector3();
	const named = (parts: readonly Part[], name: string) => parts.filter((p) => p.part === name);
	const low = (p: Part) => {
		const pos = p.shape.getAttribute("position");
		let y = 9;
		for (let n = 0; n < pos.count; n++) y = Math.min(y, v.fromBufferAttribute(pos, n).applyMatrix4(p.at).y);
		return y;
	};
	const there = (p: Part) => p.at.getMaxScaleOnAxis() > 0;
	const drawn = (seed: number) => {
		const it = street(seed);
		view.bind(it.crowd, []);
		const show = (seconds: number, at = threats(), frame: CrowdFrame = {}) => {
			for (let t = 0; t < seconds * 60; t++) {
				it.crowd.step(DT, at);
				view.update(null, DT, { fight: at.map((f) => ({ x: f.x, y: 1.1, z: f.z })), ...frame });
			}
		};
		const parts = (p: Person) => view.drawn(people(it.crowd).indexOf(p));
		return { ...it, show, parts };
	};

	it("one's sat on the ground, neither in it nor over it, with a hand to their head; and the other's hands are on them", () => {
		// (Whatever the one who's hurt is wearing, and whichever hand they do most with.)
		for (const seed of [3, 4, 5, 6, 7, 8]) {
			const { hurt, medic, show, parts } = drawn(seed);
			show(1);
			const [sat, kneels] = [parts(hurt).filter(there), parts(medic).filter(there)];
			const torso = named(sat, "torso")[0] as Part;
			expect(v.setFromMatrixPosition(torso.at).y).toBeLessThan(0.3);
			for (const p of sat) expect(low(p), `${p.part}`).toBeGreaterThan(-0.03);
			for (const p of named(sat, "shoe")) expect(low(p)).toBeLessThan(0.03);
			const head = v.setFromMatrixPosition((named(sat, "head")[0] as Part).at).clone();
			const hands = (all: Part[]) => named(all, "hand").map((p) => new THREE.Vector3().setFromMatrixPosition(p.at));
			expect(Math.min(...hands(sat).map((h) => h.distanceTo(head)))).toBeLessThan(0.3);
			// (Between the hurt one's knees and their shoulders, both hands within reach of them.)
			for (const h of hands(kneels)) {
				expect(Math.hypot(h.x - hurt.x, h.z - hurt.z)).toBeLessThan(0.4);
				expect(Math.abs(h.y - 0.55)).toBeLessThan(0.17);
			}
			for (const p of kneels) expect(low(p), `${p.part}`).toBeGreaterThan(-0.03);
		}
	});

	it("the medic says so, and nobody else does", () => {
		const { crowd, medic, show, parts } = drawn(3);
		show(0.2);
		for (const p of people(crowd))
			expect(named(parts(p), "MEDIC").filter(there), p.job ?? "").toHaveLength(p === medic ? 1 : 0);
	});

	it("up off the ground, it's by way of a knee, and nothing leaps", () => {
		const { hurt, show, parts } = drawn(3);
		show(1);
		hurt.left = 0;
		const hips = () => v.setFromMatrixPosition((named(parts(hurt), "torso")[0] as Part).at).y;
		let was = hips();
		let most = 0;
		for (let t = 0; t < 60 * 3; t++) {
			show(DT);
			const now = hips();
			most = Math.max(most, Math.abs(now - was));
			was = now;
		}
		expect(was).toBeGreaterThan(0.7);
		expect(most).toBeLessThan(0.045);
	});
});
