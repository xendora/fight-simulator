import { beforeAll, describe, expect, it } from "vitest";
import { BONES, BodyBones, carriedPoint, SPARE_BONES } from "../src/anim/bones";
import { capeOf } from "../src/anim/capeSheet";
import { Clearance } from "../src/anim/clearance";
import { Gives } from "../src/anim/gives";
import { libraryOf } from "../src/anim/library";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { GEAR, GEAR_NAMES } from "../src/content/gear";
import { opponentById, opponentDef, ROSTER } from "../src/content/ladder";
import { paintGear } from "../src/paint/body/make";
import { packed, unpacked } from "../src/paint/body/pack";
import type { Picture } from "../src/paint/picture";
import { bodyOf, gearOf, wornOf } from "../src/render/heroBody";
import { HeroRig } from "../src/render/heroRig";
import { useLook } from "../src/render/look";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { DrawnPair } from "./support/drawn";
import { everyone } from "./support/everyone";
import { Seen } from "./support/seen";
import { between, DrawnSkin } from "./support/skins";
import { duel } from "./support/strings";

/** What the ladder's opponents wear over a hero's body (see `GEAR`), and that it gives way to whatever's there (`Gives`). */

const OPPONENTS = ROSTER.map((o) => [o.name, opponentDef(o)] as const);
type V = { x: number; y: number; z: number };
const STILL = { x: 0, y: 0, z: 0, yaw: 0, scale: 1 };

/** Every triangle of somebody as they're drawn, stood in this pose of theirs (or of another's), with their cape if `caped`. */
function standing(def: Readonly<FighterDef>, pose: string, as = def, caped = false) {
	const lib = libraryOf(as.look).poses;
	const joints = newJoints();
	for (let k = 0; k < 20; k++) solveSkeleton(lib[pose as keyof typeof lib], def.look.bulk, joints);
	const { skin } = bodyOf(def.look.emblem, def.look.gear);
	const points: number[] = [];
	new DrawnSkin(def, true).each(joints, STILL, ({ x, y, z }) => points.push(x, y, z));
	const index = [...skin.index];
	const stuff = skin.runs.flatMap((r) => Array.from({ length: r.count / 3 }, () => r.stuff));
	const cape = caped ? capeOf(def) : null;
	if (cape) {
		const clearance = new Clearance(testArena());
		for (let t = 0; t < 120; t++) cape.update(1 / 60, joints, STILL, clearance);
		const { rows, cols } = cape.sheet;
		const from = points.length / 3;
		points.push(...cape.sheet.points);
		for (let r = 0; r < rows - 1; r++)
			for (let c = 0; c < cols - 1; c++) {
				const a = from + r * cols + c;
				index.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
			}
	}
	return { joints, points, index, stuff };
}

/** How much two outlines share, of all that either covers, one laid over the other wherever along it they're most alike. */
function alike(a: Uint8Array, b: Uint8Array, size: number): number {
	let best = 0;
	for (let along = -12; along <= 12; along++) {
		let both = 0;
		let any = 0;
		for (let y = 0; y < size; y++)
			for (let x = Math.max(0, -along); x < Math.min(size, size - along); x++) {
				const p = a[y * size + x] as number;
				const q = b[y * size + x + along] as number;
				both += p & q;
				any += p | q;
			}
		best = Math.max(best, both / any);
	}
	return best;
}

describe("what the ladder's opponents wear", () => {
	it("is each one's own, made for the body they have from a hero; and no hero wears any", () => {
		expect(ROSTER.map((o) => o.id).sort()).toEqual([...GEAR_NAMES].sort());
		for (const o of ROSTER) {
			const { look } = opponentDef(o);
			expect(look.gear).toBe(GEAR[o.id]);
			expect(look.gear?.body, o.name).toBe(look.emblem);
			// (And their cape is their own cut, in their own colours; or they've none.)
			expect(look.cape?.length, o.name).toBe(GEAR[o.id].cape?.length);
		}
		for (const h of heroes()) expect(h.look.gear, h.name).toBeUndefined();
	});

	it("tells everybody apart by their outline alone", () => {
		const all = everyone();
		const seen = new Seen(0.0125, 3);
		/** Every two of them, by how alike they are from there. */
		const pairs = (
			yaw: number,
			as: (def: FighterDef) => FighterDef,
			some = (_a: FighterDef, _b: FighterDef) => true,
		) => {
			const outlines = all.map((def) => {
				const { points, index, joints } = standing(def, "guard", as(def), true);
				const foot = (k: "x" | "z") => (joints.ankleL[k] + joints.ankleR[k]) / 2;
				seen.look({ points, index }, [foot("x"), 1, foot("z")], yaw);
				return seen.outline();
			});
			return all.flatMap((a, i) =>
				all.slice(0, i).flatMap((b, k) => {
					if (!some(a, b)) return [];
					const much = alike(outlines[i] as Uint8Array, outlines[k] as Uint8Array, seen.size);
					return [{ who: `${b.name} and ${a.name}`, much }];
				}),
			);
		};
		const heroOf = (def: FighterDef) => heroes().find((h) => h.look.emblem === def.look.emblem) as FighterDef;
		// Stood as they stand.
		for (const yaw of [90, 40, 0])
			expect(
				pairs(yaw, (def) => def).filter((p) => p.much > 0.8),
				`from ${yaw}`,
			).toEqual([]);
		// And if they all stood as their hero does, by what they wear, for those who've the same body.
		const same = pairs(90, heroOf, (a, b) => a.look.emblem === b.look.emblem);
		expect(same.length).toBeGreaterThan(15);
		expect(same.filter((p) => p.much > 0.93)).toEqual([]);
	}, 120_000);

	it("in the comic look goes over the simple shapes, but for a head; and what a hero has of it is nothing", () => {
		for (const [name, { look }] of OPPONENTS) {
			const { skin } = wornOf(look.gear);
			expect(
				skin.parts.some((p) => p.name === "head"),
				name,
			).toBe(false);
			expect(skin.index.length / 3, name).toBeGreaterThan(400);
			const n = skin.position.length / 3;
			expect(skin.index.every((i) => i < n)).toBe(true);
			expect(skin.soft.every((s) => s.points.every((i) => i < n))).toBe(true);
			expect(Boolean(look.gear?.head), name).toBe(
				gearOf(GEAR[name.toLowerCase() as "comet"]).parts.some((p) => p.name === "head"),
			);
		}
		expect(wornOf().skin.position.every((v) => v === 0)).toBe(true);
	});
});

describe.each(OPPONENTS)("%s's gear", (_, def) => {
	const { look } = def;

	it("is no more than there's time to draw, on bones there are, and the same once it's been handed over", () => {
		const { skin } = bodyOf(look.emblem, look.gear);
		const n = skin.position.length / 3;
		expect(n).toBeLessThan(40_000);
		expect(skin.index.length / 3).toBeLessThan(62_000);
		expect(skin.shadow.index.length / 3).toBeLessThan(8_500);
		for (const { index, bone, position, weight } of [skin, skin.shadow]) {
			const points = position.length / 3;
			expect(index.every((i) => i < points)).toBe(true);
			expect(bone.every((b) => b < BONES.length + SPARE_BONES)).toBe(true);
			let off = 0;
			for (let i = 0; i < points * 4; i += 4)
				if ([0, 1, 2, 3].reduce((s, k) => s + (weight[i + k] as number), 0) !== 65535) off++;
			expect(off, "points whose shares don't come to one").toBe(0);
		}
		// Each stuff in one run, as for a body: each is a draw.
		expect(new Set(skin.runs.map((r) => r.stuff)).size).toBe(skin.runs.length);
		expect(skin.runs.reduce((at, r) => (r.start === at ? at + r.count : -1), 0)).toBe(skin.index.length);
		// (As a browser's database gives them back: every picture's bytes a buffer of their own.)
		const gear = gearOf(GEAR[look.gear?.name as "comet"]);
		const kept = packed(gear).map((p) => ({ ...p, texels: Uint8Array.from(p.texels) })) as Picture[];
		expect(unpacked(kept)).toEqual(gear);
	});

	it("leaves nowhere the inside of them is seen, with what it takes the place of gone", () => {
		const seen = new Seen(0.005, 2.9);
		const where: string[] = [];
		let all = 0;
		let rims = 0;
		for (const [k, pose] of Object.keys(libraryOf(look).poses).entries()) {
			if (k % 24) continue;
			const { points, index, stuff, joints } = standing(def, pose);
			for (const [yaw, up] of [
				[0, 0],
				[90, 0],
				[180, 0],
				[270, 0],
				[45, 40],
				[225, 40],
				[135, -30],
				[315, -30],
			] as const) {
				seen.look({ points, index }, [joints.pelvis.x, joints.pelvis.y, joints.pelvis.z], yaw, up);
				const found = seen.inside().map((t) => stuff[t]);
				all += seen.covered;
				// (As for a hero: looking up under the rim of a yoke, or of a mantle; and into Heron's cap, which is over hers.)
				const rim = found.filter((s) => s === "cloak" || (s === "cowl" && look.gear?.head === "cowl")).length;
				rims += rim;
				if (found.length > rim) where.push(`${pose} from ${yaw}, ${up}: ${found.length - rim}`);
			}
		}
		expect(all).toBeGreaterThan(4e5);
		expect(where).toEqual([]);
		expect((rims / all) * 1e6, "in a million").toBeLessThan(25);
	}, 120_000);

	it("gives way to the ground, and to a wall, and is where it was made with nothing near", () => {
		const arena = testArena();
		const clearance = new Clearance(arena);
		const skin = new DrawnSkin(def, true);
		const { parts } = bodyOf(look.emblem, look.gear).skin;
		const from = (parts.find((p) => p.name === "plate") as { start: number }).start;
		const lib = libraryOf(look).poses;
		const scale = bodyScale(def);
		const joints = newJoints();
		joints.opens = [true, true];
		const low: string[] = [];
		const deep: string[] = [];
		let gave = 0;
		for (const [k, pose] of Object.keys(lib).entries()) {
			for (const [where, x] of [
				["on the ground", 3],
				["by a wall", arena.halfSize - 0.35],
			] as const) {
				const shift = { x: 0, y: 0, z: 0 };
				const at = { x, y: 0, z: 6, yaw: (k * 2.4) % (Math.PI * 2), scale };
				for (let n = 0; n < 12; n++) clearance.fit(lib[pose as keyof typeof lib], look.bulk, at, joints, shift);
				const placed = { ...at, x: at.x + shift.x, y: at.y + shift.y, z: at.z + shift.z };
				if (where === "by a wall") {
					const inIt = skin.inside(joints, placed, clearance);
					if (inIt > 0.02) deep.push(`${pose}: ${skin.part} ${(inIt * 100).toFixed(1)} cm`);
					continue;
				}
				/** The lowest of what they wear, with what's in its way out of it or not. */
				const lowest = (clear?: Clearance) => {
					let y = 9;
					skin.each(
						joints,
						placed,
						(p, i) => {
							if (i >= from) y = Math.min(y, p.y);
						},
						clear,
					);
					return y;
				};
				const now = lowest(clearance);
				if (now < -0.01) low.push(`${pose} ${(now * 100).toFixed(1)} cm`);
				if (lowest() < -0.01) gave++;
			}
		}
		expect(low).toEqual([]);
		expect(deep).toEqual([]);
		// (Rampart's walls and Magpie's feathers are off the ground, whatever he does: but the others' have had to give.)
		if (!["Rampart", "Magpie", "Tinder"].includes(def.name)) expect(gave).toBeGreaterThan(0);

		// Well up in the air there's nothing to give way to.
		solveSkeleton(lib.guard, look.bulk, joints);
		const up = { x: 3, y: 6, z: 6, yaw: 1, scale };
		const points = (clear?: Clearance) => {
			const list: number[] = [];
			skin.each(joints, up, ({ x, y, z }) => list.push(x, y, z), clear);
			return list;
		};
		// (Asked again and again, as a limb's twist eases to where it's going.)
		for (let k = 0; k < 60; k++) points();
		const [made, there] = [points(), points(clearance)];
		expect(Math.max(...made.map((v, i) => Math.abs(v - (there[i] as number))))).toBeLessThan(1e-4);
	}, 120_000);
});

describe("what they wear, with no room for it", () => {
	// (Among loose bricks a shield's pushed out of one into the next, and between two of them it fits nowhere.)
	it("is drawn in as far as has it out of both things it's wedged between", () => {
		const { look } = opponentDef(opponentById("bulwark") as (typeof ROSTER)[number]);
		const joints = newJoints();
		for (let k = 0; k < 20; k++) solveSkeleton(libraryOf(look).poses.guard, look.bulk, joints);
		const { skin } = bodyOf(look.emblem, look.gear);
		const shield = skin.soft.find((s) =>
			(BONES[s.on[0] as number] ?? "").startsWith("fore"),
		) as (typeof skin.soft)[number];
		const bones = new BodyBones(look.bulk);
		const gives = new Gives(skin, [shield]);
		bones.pose(joints);
		gives.hang(bones);
		const weight = Float32Array.from(skin.weight, (w) => w / 65535);
		const points = () =>
			shield.points.map((i) => carriedPoint({ ...skin, weight }, i, bones.matrices, { x: 0, y: 0, z: 0 }));
		const rooted: V[] = [];
		const slot = (half: number): Pick<Clearance, "around"> => ({
			// Two walls either side of where it's worn, so far off to the left and to the right of that.
			around: (root) => {
				rooted.push({ ...root });
				return (p, r, out) => {
					const x = p.x - root.x;
					const over = Math.abs(x) - (half - r);
					Object.assign(out, { x: over > 0 ? -Math.sign(x) * over : 0, y: 0, z: 0 });
					return over > 0;
				};
			},
		});
		const wide = (list: V[], x: number) => Math.max(...list.map((p) => Math.abs(p.x - x)));
		gives.keepOut(bones, STILL, slot(9));
		const x = (rooted[0] as V).x;
		const made = wide(points(), x);
		expect(made).toBeGreaterThan(0.08);
		for (const half of [0.07, 0.04]) {
			bones.pose(joints);
			gives.hang(bones);
			gives.keepOut(bones, STILL, slot(half));
			expect(wide(points(), x), `${half * 200} cm wide`).toBeLessThanOrEqual(half + 1e-6);
			expect(wide(points(), x)).toBeGreaterThan(half * 0.5);
		}
	});
});

describe("a guard with something on its arms", () => {
	it.each(["bulwark", "clamp"] as const)("takes a blow on that, not through it: %s's", async (id) => {
		const def = opponentDef(opponentById(id) as (typeof ROSTER)[number]);
		const sim = await duel(1.15, "Kestrel", def);
		const [me, them] = sim.fighters;
		const drawn = new DrawnPair(sim, testArena());
		const skins = [new DrawnSkin(me.def, true), new DrawnSkin(def, true)] as const;
		const { parts } = bodyOf(def.look.emblem, def.look.gear).skin;
		const from = (parts.find((p) => p.name === "plate") as { start: number }).start;
		const block = makeInput(0, 0, Button.Block);
		for (let t = 0; t < 40; t++) {
			sim.step([NEUTRAL, block]);
			drawn.pose();
		}
		// A jab: how far his knuckles are from what's on the arms, and from the arms under it, while it's held there.
		let held = 0;
		let nearest = { worn: 9, own: 9 };
		for (let t = 0; t < 40; t++) {
			sim.step([t === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL, block]);
			for (const e of sim.drainEvents()) if (e.type === "block") held = them.hitStop + 1;
			drawn.pose();
			if (held-- <= 0) continue;
			const fist: V[] = [];
			skins[0].each(drawn.joints[0], drawn.at[0], (p, i) => {
				if (/^(hand|fist)/.test(BONES[skins[0].boneOf(i)] ?? "")) fist.push({ ...p });
			});
			const [worn, own]: [V[], V[]] = [[], []];
			skins[1].each(drawn.joints[1], drawn.at[1], (p, i) => {
				if (i >= from) worn.push({ ...p });
				else if (/^(elbow|fore)/.test(BONES[skins[1].boneOf(i)] ?? "")) own.push({ ...p });
			});
			const now = { worn: between(fist, worn), own: between(fist, own) };
			if (now.worn < nearest.worn) nearest = now;
		}
		expect(nearest.worn).toBeLessThan(0.01);
		expect(nearest.own).toBeGreaterThan(0.02);
	});
});

describe("their rigs", () => {
	beforeAll(() => useLook("gritty"));

	it("have a body and what's worn over it in one mesh, on as many bones as anybody's", () => {
		const bones = (def: FighterDef) => {
			const rig = new HeroRig(def.look);
			const meshes: { name: string; skeleton?: { bones: unknown[] } }[] = [];
			rig.root.traverse((o) => meshes.push(o as unknown as (typeof meshes)[number]));
			const skinned = meshes.filter((m) => m.skeleton);
			expect(skinned.length, def.name).toBe(2);
			return skinned.map((m) => m.skeleton?.bones.length);
		};
		const own = bones(heroes()[0]);
		for (const [name, def] of OPPONENTS) expect(bones(def), name).toEqual(own);
		expect(paintGear("comet").length).toBeGreaterThan(5);
	}, 60_000);
});
