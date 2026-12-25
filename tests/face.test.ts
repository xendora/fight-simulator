import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { boneAt } from "../src/anim/bones";
import { FACES, Face, WIDE } from "../src/anim/face";
import { newJoints } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { type FighterDef, heroes } from "../src/content/fighters";
import { HeroRig } from "../src/render/heroRig";
import { useLook } from "../src/render/look";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { Sim } from "../src/sim/sim";
import { DT } from "../src/sim/time";
import { standInCanvas } from "./support/canvas";
import { Seen } from "./support/seen";
import { bodyFor, posed } from "./support/skins";

const [KESTREL, BASALT, VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];
const MOUTHS = ["jaw", "lipUp", "lipLow"].map(boneAt);

/** How many points of a hero's body are carried by the jaw or the lips. */
const inMouth = (def: Readonly<FighterDef>): number => {
	const { bone, weight } = bodyFor(def).dressed;
	let n = 0;
	for (let i = 0; i < bone.length; i++) if ((weight[i] as number) > 0.02 && MOUTHS.includes(bone[i] as number)) n++;
	return n;
};

describe("a fighter's face", () => {
	it("says what they're at: narrowed as they strike, shut as they're hit, wide as they're caught out", () => {
		const open = (name: keyof typeof FACES) => FACES[name][0];
		// (From where the camera is an eye's hardly two pixels high: they're told apart by a good quarter of one, or by the mouth.)
		expect(open("easy")).toBe(1);
		for (const narrow of ["strike", "shout", "strain", "braced"] as const) expect(open(narrow)).toBeLessThan(0.6);
		expect(open("struck")).toBe(0);
		expect(open("startled")).toBe(WIDE);
		const mouths = (["easy", "strike", "shout"] as const).map((n) => FACES[n].slice(2));
		expect(mouths[0]).toEqual([0, 0]);
		// (Set, gritted, and open.)
		expect(mouths[1]?.[0]).toBe(0);
		expect(mouths[1]?.[1]).toBeGreaterThan(0.8);
		expect(mouths[2]?.[0]).toBeGreaterThan(0.8);
	});

	it("goes by the fight, blow by blow, and never flashes", async () => {
		const hits = { taken: 0, shut: 0, landed: 0, narrow: 0 };
		const calm = { ticks: 0, open: 0 };
		const opened: number[] = [];
		for (const seed of [5, 6, 7]) {
			const sim = await Sim.create({ arena: testArena(), seed, fighters: [KESTREL, BASALT] });
			const [a, b] = sim.fighters;
			const ais = [new FighterAI(seed, "normal", sim), new FighterAI(seed + 50, "normal", sim)] as const;
			const faces = [new Face(), new Face()] as const;
			// Since when each has been hit, and not had their eyes open again; how long each has had nothing to do; their eyes' light.
			const since = [-1, -1];
			const easy = [0, 0];
			const light = [1, 1];
			for (let t = 0; t < 60 * 60 && sim.winner === null; t++) {
				sim.step([ais[0].think(a, b, sim.props ?? undefined), ais[1].think(b, a, sim.props ?? undefined)]);
				for (const f of sim.fighters) faces[f.index]?.update(f, DT);
				for (const e of sim.drainEvents())
					if (e.type === "hit" && e.attacker !== null && e.move !== "shade") {
						hits.taken++;
						since[e.victim] = t;
						// (Not whoever was hit themselves a moment ago, whose eyes are shut for that.)
						if (t - (since[e.attacker] as number) < 40 || sim.fighters[e.attacker]?.action.kind !== "attack") continue;
						hits.landed++;
						if (Math.max(...(faces[e.attacker] as Face).now.eyes) < 0.7) hits.narrow++;
					}
				for (const f of sim.fighters) {
					const i = f.index;
					const { now } = faces[i] as Face;
					const hit = since[i] as number;
					if (hit >= 0 && t === hit + 2 && Math.max(...now.eyes) < 0.1) hits.shut++;
					// (Once they've had a moment with nothing to do: lids go up more slowly than they come down.)
					const free = f.action.kind === "free" && f.jumpCharge <= 0 && f.hp > f.def.maxHp * 0.5;
					easy[i] = free ? (easy[i] as number) + 1 : 0;
					if ((easy[i] as number) > 20) {
						calm.ticks++;
						if (Math.min(...now.eyes) > 0.9) calm.open++;
					}
					if (hit >= 0 && t > hit + 2 && Math.min(...now.eyes) > 0.3) {
						opened.push(t - hit);
						since[i] = -1;
					}
					// The one thing that has to do with how bright they are takes seconds, and only ever goes the one way.
					const lit = Math.min(...now.light);
					expect(lit).toBeLessThanOrEqual(light[i] as number);
					expect((light[i] as number) - lit).toBeLessThan(0.03);
					light[i] = lit;
				}
			}
			// Whoever lost was nearly done for a while, and it showed.
			expect(sim.winner).not.toBeNull();
			expect(light[sim.winner === 0 ? 1 : 0]).toBeLessThan(0.95);
			sim.dispose();
		}
		expect(hits.taken).toBeGreaterThan(50);
		expect(hits.shut / hits.taken).toBeGreaterThan(0.85);
		expect(hits.landed).toBeGreaterThan(20);
		expect(hits.narrow / hits.landed).toBeGreaterThan(0.9);
		expect(calm.ticks).toBeGreaterThan(100);
		expect(calm.open / calm.ticks).toBeGreaterThan(0.8);
		// And they open again: most of them within half a second or so of the blow.
		opened.sort((x, y) => x - y);
		expect(opened[Math.floor(opened.length / 2)]).toBeLessThan(40);
	}, 120_000);

	it("shows as they tire: heavy eyes from half their health down, and one of them going in the last quarter", async () => {
		const sim = await Sim.create({ arena: testArena(), seed: 1, fighters: [KESTREL, VESPER] });
		const [me] = sim.fighters;
		// (With nothing going on they blink, every few seconds and not for long, and otherwise they're as open as ever.)
		const easy = new Face();
		const shut: number[] = [];
		for (let t = 0; t < 60 * 60; t++) {
			easy.update(me, DT);
			if (easy.now.eyes[0] < 0.5) shut.push(t);
		}
		const blinks = shut.filter((t, i) => t - (shut[i - 1] ?? -9) > 1).length;
		expect(blinks).toBeGreaterThan(10);
		expect(blinks).toBeLessThan(25);
		expect(shut.length / blinks).toBeLessThan(15);
		const seen = (share: number) => {
			const face = new Face();
			me.hp = me.def.maxHp * share;
			for (let t = 0; t < 180; t++) face.update(me, DT);
			// (As they are but for a blink: the most each is open over a second of it, the wider one first.)
			const eyes: [number, number] = [0, 0];
			for (let t = 0; t < 60; t++) {
				face.update(me, DT);
				for (const i of [0, 1] as const) eyes[i] = Math.max(eyes[i], face.now.eyes[i]);
			}
			return { eyes: eyes.sort((x, y) => y - x), light: Math.min(...face.now.light) };
		};
		const [fresh, half, tired, spent] = [seen(1), seen(0.5), seen(0.3), seen(0.05)];
		expect(fresh.eyes[0]).toBeCloseTo(1, 1);
		expect(half.eyes[0]).toBeCloseTo(1, 1);
		expect(tired.eyes[0]).toBeLessThan(0.92);
		expect(tired.eyes[1]).toBeCloseTo(tired.eyes[0], 2);
		expect(tired.light).toBe(1);
		expect(spent.eyes[0]).toBeLessThan(0.75);
		expect(spent.eyes[1]).toBeLessThan(spent.eyes[0] * 0.65);
		expect(spent.light).toBeLessThan(0.5);
		sim.dispose();
	});

	it.each([
		["Kestrel", KESTREL],
		["Basalt", BASALT],
	] as const)(
		"opens %s's mouth without a gap in it, and with the chin still where the head's kept clear of things",
		(_, def) => {
			const { index, stuff, joints, bones, points, into } = posed(def);
			expect(inMouth(def)).toBeGreaterThan(200);
			const seen = new Seen(0.0008, 0.36);
			const gaps: string[] = [];
			const apart: Record<string, number> = {};
			const every = [...Object.entries(FACES), ["roar", [0.6, 1, 1, 0.8]], ["wide", [1, 0, 1, 1]]] as const;
			let looked = 0;
			let far = 0;
			for (const [name, [, , jaw, teeth]] of every) {
				into("guard", [jaw, teeth]);
				apart[name] = bones.apart;
				const { x, y, z } = joints.head;
				for (const yaw of [-75, -40, 0, 40, 75])
					for (const up of [-25, 0, 25]) {
						seen.look({ points, index }, [x, y, z], yaw, up);
						looked += seen.covered;
						const found = seen.inside();
						if (found.length > 0)
							gaps.push(`${name} from ${yaw}, ${up}: ${found.length} (${stuff[found[0] as number]})`);
					}
				for (let i = 0; i < points.length / 3; i++) {
					const { bone, weight } = bodyFor(def).dressed;
					if (
						![0, 1, 2, 3].some((k) => MOUTHS.includes(bone[i * 4 + k] as number) && (weight[i * 4 + k] as number) > 0.5)
					)
						continue;
					const [px, py, pz] = [0, 1, 2].map((k) => points[i * 3 + k] as number) as [number, number, number];
					far = Math.max(far, Math.hypot(px - x, py - y, pz - z));
				}
			}
			expect(looked).toBeGreaterThan(1e6);
			expect(gaps).toEqual([]);
			// (0.125 m is the ball that keeps a head out of things.)
			expect(far).toBeLessThan(0.128);
			// Shut, the lips meet; and they never go through each other. (Metres between the middles of the two.)
			for (const [name, gap] of Object.entries(apart)) expect(gap, name).toBeGreaterThan(0);
			expect(apart.easy).toBeLessThan(0.0012);
			expect(apart.strike).toBeGreaterThan(0.007);
			expect(apart.shout).toBeGreaterThan(0.02);
		},
		60_000,
	);

	it("is only her eyes for Vesper, who's masked", () => {
		expect(inMouth(VESPER)).toBe(0);
	});

	describe("as it's drawn", () => {
		beforeAll(standInCanvas);

		afterEach(() => useLook("gritty"));

		it("is one draw, eyes and mouth together, and none of it's in the comic look", () => {
			for (const which of ["gritty", "comic"] as const) {
				useLook(which);
				for (const def of [KESTREL, BASALT, VESPER]) {
					const rig = new HeroRig(def.look);
					let faces = 0;
					rig.root.traverse((o) => {
						const m = (o as { material?: { name?: string } | { name?: string }[] }).material;
						for (const one of [m].flat()) if (one?.name === "lens") faces++;
					});
					expect(faces, `${def.name}, ${which}`).toBe(which === "gritty" ? 1 : 0);
					// (Asked for all the same, it does nothing there.)
					rig.face({ eyes: [0, 0], frown: 1, jaw: 1, teeth: 1, light: [1, 1] });
					rig.applyJoints(newJoints());
				}
			}
		});
	});
});
