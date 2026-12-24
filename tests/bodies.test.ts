import { describe, expect, it } from "vitest";
import { airBetween } from "../spar/touch";
import { BONES, BodyBones, carriedPoint } from "../src/anim/bones";
import { Clearance } from "../src/anim/clearance";
import { libraryOf } from "../src/anim/library";
import { strikingLimb } from "../src/anim/moveAnims";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { comboPaths, MOVES, type MoveId, type StrikePart } from "../src/content/moves";
import { packed, type Stuff, skinOf, unpacked } from "../src/paint/body/pack";
import type { Picture } from "../src/paint/picture";
import { DrawnPair } from "./support/drawn";
import { Seen } from "./support/seen";
import { bodyFor, DrawnSkin } from "./support/skins";
import { type Attacker, duel, play } from "./support/strings";

const HEROES = heroes().map((h) => [h.name, h] as const);
type V = { x: number; y: number; z: number };

/** A body's points where a pose puts them (its own frame), and its triangles, with what each of those is. */
function posed(def: Readonly<FighterDef>) {
	const { dressed: d } = bodyFor(def);
	const index: number[] = [];
	const stuff: Stuff[] = [];
	for (const [what, list] of d.groups) {
		for (const i of list) index.push(i);
		for (let t = 0; t < list.length; t += 3) stuff.push(what as Stuff);
	}
	const bones = new BodyBones(def.look.bulk);
	const joints = newJoints();
	const points = new Float32Array(d.position.length);
	const p = { x: 0, y: 0, z: 0 };
	const lib = libraryOf(def.look).poses;
	const into = (name: string) => {
		for (let k = 0; k < 3; k++) solveSkeleton(lib[name as keyof typeof lib], def.look.bulk, joints);
		bones.pose(joints);
		for (let i = 0; i < points.length / 3; i++) {
			carriedPoint(d, i, bones.matrices, p);
			points.set([p.x, p.y, p.z], i * 3);
		}
	};
	return { index, stuff, joints, points, into, names: Object.keys(lib) };
}

describe.each(HEROES)("%s's body", (name, def) => {
	it("is no more than there's time to draw, and every point of it is some bones' to carry", () => {
		const { dressed, shadow } = bodyFor(def);
		const skin = skinOf(dressed, shadow);
		const points = skin.position.length / 3;
		expect(points).toBeLessThan(26_000);
		expect(skin.index.length / 3).toBeLessThan(40_000);
		for (const { position, bone, weight, index } of [skin, shadow]) {
			const n = position.length / 3;
			expect(Math.max(...index.subarray(0, 60_000)), "the last of its points").toBeLessThan(n);
			expect(Math.max(...bone.subarray(0, 60_000))).toBeLessThan(BONES.length);
			let off = 0;
			for (let i = 0; i < n * 4; i += 4)
				if ([0, 1, 2, 3].reduce((s, k) => s + (weight[i + k] as number), 0) !== 65535) off++;
			expect(off, "points whose shares don't come to one").toBe(0);
		}
		// Every triangle is in one run, and a stuff has no more than one of those (each is a draw).
		let next = 0;
		for (const r of skin.runs) {
			expect(r.start).toBe(next);
			next += r.count;
		}
		expect(next).toBe(skin.index.length);
		expect(new Set(skin.runs.map((r) => r.stuff)).size).toBe(skin.runs.length);
		// And it stands on the ground: neither in it nor over it.
		let lowest = 9;
		for (let i = 1; i < skin.position.length; i += 3) lowest = Math.min(lowest, skin.position[i] as number);
		expect(Math.abs(lowest)).toBeLessThan(0.001);
	});

	it("is the same once it's been handed over, or kept for the next visit", () => {
		const { dressed, shadow } = bodyFor(def);
		const skin = skinOf(dressed, shadow);
		// (As a browser's database gives them back: every picture's bytes a buffer of their own.)
		const kept = packed(skin).map((p) => ({ ...p, texels: Uint8Array.from(p.texels) })) as Picture[];
		expect(unpacked(kept)).toEqual(skin);
	});

	it("has no break at any joint: nowhere is the inside of it seen, from any side, in any pose", () => {
		const { index, stuff, joints, points, into, names } = posed(def);
		const seen = new Seen(0.005, 2.6);
		const look = (from: readonly [number, number]) => {
			seen.look({ points, index }, [joints.pelvis.x, joints.pelvis.y, joints.pelvis.z], ...from);
			return seen.inside().map((t) => stuff[t]);
		};
		const FROM = [
			[0, 0],
			[90, 0],
			[180, 0],
			[270, 0],
			[45, 40],
			[225, 40],
			[135, -30],
			[315, -30],
		] as const;
		let all = 0;
		let rims = 0;
		const where: string[] = [];
		for (const [k, pose] of names.entries()) {
			if (k % 10) continue;
			into(pose);
			for (const from of FROM) {
				const found = look(from);
				all += seen.covered;
				// (Looking up under the rim of a cape's yoke, there's the underside of it.)
				const rim = found.filter((s) => s === "cloak").length;
				rims += rim;
				if (found.length > rim) where.push(`${pose} from ${from}: ${found.length - rim}`);
			}
		}
		expect(all).toBeGreaterThan(1e6);
		expect(where).toEqual([]);
		expect((rims / all) * 1e6, "in a million").toBeLessThan(25);

		// And one would be seen: with a few triangles gone from the small of the back, there's the inside of the chest.
		into(names[0] as string);
		const { pelvis } = joints;
		const at = (i: number, a: number) => points[i * 3 + a] as number;
		const back = index
			.filter((_, k) => stuff[Math.floor(k / 3)] === "body")
			.filter((i) => Math.abs(at(i, 0) - pelvis.x) < 0.05 && Math.abs(at(i, 1) - pelvis.y - 0.15) < 0.03)
			.reduce((a, b) => (at(b, 2) < at(a, 2) ? b : a));
		const off = (i: number) => Math.hypot(at(i, 0) - at(back, 0), at(i, 1) - at(back, 1), at(i, 2) - at(back, 2));
		const holed: number[] = [];
		for (let t = 0; t < index.length; t += 3) {
			const three = index.slice(t, t + 3);
			if (three.every((i) => off(i) > 0.001)) holed.push(...three);
		}
		const close = new Seen(0.002, 0.6);
		const inIt = (index: number[]) => {
			close.look({ points, index }, [pelvis.x, pelvis.y + 0.15, pelvis.z], 180);
			return close.inside().length;
		};
		expect(holed.length).toBeGreaterThan(index.length - 40);
		expect(inIt(index)).toBe(0);
		expect(inIt(holed)).toBeGreaterThan(50);
	}, 120_000);

	it("is kept out of a wall by what stands for it, whichever way it's turned, in every pose", () => {
		const arena = testArena();
		const clearance = new Clearance(arena);
		const skin = new DrawnSkin(def);
		const joints = newJoints();
		const lib = libraryOf(def.look).poses;
		const scale = bodyScale(def);
		const deep: string[] = [];
		let held = 0;
		for (const [k, pose] of Object.keys(lib).entries()) {
			const shift = { x: 0, y: 0, z: 0 };
			const at = { x: arena.halfSize - 0.35, y: 0, z: 6, yaw: (k * 2.4) % (Math.PI * 2), scale };
			// (A few frames, as it's eased out of one.)
			for (let n = 0; n < 12; n++) clearance.fit(lib[pose as keyof typeof lib], def.look.bulk, at, joints, shift);
			const placed = { ...at, x: at.x + shift.x, y: at.y + shift.y, z: at.z + shift.z };
			const inIt = skin.inside(joints, placed, clearance);
			if (inIt > 0) held++;
			if (inIt > 0.02) deep.push(`${pose}: ${skin.part} ${(inIt * 100).toFixed(1)} cm`);
		}
		expect(deep).toEqual([]);
		// (They were up against it.)
		expect(held).toBeGreaterThan(20);
	});

	it("is what a blow of theirs lands with, and what it lands on: skin to skin", async () => {
		/** The bones that have what strikes. */
		const OF: Record<StrikePart, RegExp> = {
			fist: /^hand/,
			foot: /^(foot|ankle)/,
			elbow: /^(elbow|fore|upperLow)/,
			knee: /^(knee|thighLow|shin)/,
			head: /^head/,
			shoulder: /^(clav|upper)/,
		};
		const left = new Set<MoveId>();
		for (const p of comboPaths(def.moveset)) if (p.context === "ground") for (const m of p.moves) left.add(m);
		const every = left.size;
		const short: string[] = [];
		const gaps: number[] = [];
		for (const path of comboPaths(def.moveset)) {
			if (path.context !== "ground" || !path.moves.some((m) => left.has(m))) continue;
			const sim = await duel(1.3, name as Attacker);
			const [me, them] = sim.fighters;
			const drawn = new DrawnPair(sim, testArena());
			for (let i = 0; i < 20; i++) drawn.pose();
			const skins = [new DrawnSkin(me.def, true), new DrawnSkin(them.def, true)] as const;
			let held = 0;
			let move: MoveId | null = null;
			let nearest = 9;
			let as: unknown = null;
			/** How far what struck is from the nearest of their skin, as they were when they were nearest. */
			const done = () => {
				if (!move || !as) return;
				const { joints, at } = as as Pick<DrawnPair, "joints" | "at">;
				const limb = strikingLimb(move);
				const [mine, theirs]: [V[], V[]] = [[], []];
				skins[0].each(joints[0], at[0], (p, i) => {
					const bone = BONES[skins[0].boneOf(i)] as string;
					const sided = /[LR]$/.test(bone) && (MOVES[move as MoveId].hits ?? 1) === 1;
					if (OF[MOVES[move as MoveId].part].test(bone) && (!sided || bone.endsWith(limb.at(-1) as string)))
						mine.push({ ...p });
				});
				skins[1].each(joints[1], at[1], (p) => theirs.push({ ...p }));
				const gap = between(mine, theirs);
				gaps.push(gap);
				if (gap > 0.02) short.push(`${path.inputs}: ${move} ${(gap * 100).toFixed(1)} cm`);
				left.delete(move);
				move = null;
			};
			play(sim, path, 0, 0, (events) => {
				for (const e of events)
					if (e.type === "hit" && e.attacker === 0 && e.move in MOVES) {
						done();
						held = them.hitStop + 1;
						move = left.has(e.move as MoveId) ? (e.move as MoveId) : null;
						nearest = 9;
						as = null;
					}
				drawn.pose();
				if (held-- <= 0 || !move) return;
				const air = airBetween(move, drawn.bodies[0], me, drawn.bodies[1], them);
				if (air >= nearest) return;
				nearest = air;
				as = structuredClone({ joints: drawn.joints, at: drawn.at });
			});
			done();
			sim.dispose();
		}
		expect(gaps.length).toBeGreaterThan(every * 0.9);
		expect(short).toEqual([]);
		gaps.sort((a, b) => a - b);
		expect(gaps[Math.floor(gaps.length * 0.8)], "four in five of them").toBeLessThan(0.008);
	}, 120_000);
});

/** How far the nearest two points of these are from each other (metres; no further than 20 cm is looked). */
function between(mine: readonly V[], theirs: readonly V[]): number {
	const CELL = 0.02;
	const cell = (p: V, dx = 0, dy = 0, dz = 0) =>
		`${Math.floor(p.x / CELL) + dx},${Math.floor(p.y / CELL) + dy},${Math.floor(p.z / CELL) + dz}`;
	const cells = new Map<string, V[]>();
	for (const p of theirs) {
		const at = cell(p);
		const list = cells.get(at);
		if (list) list.push(p);
		else cells.set(at, [p]);
	}
	let near = 0.2;
	for (let ring = 0; ring <= 10 && near > (ring - 1) * CELL; ring++)
		for (const p of mine)
			for (let x = -ring; x <= ring; x++)
				for (let y = -ring; y <= ring; y++)
					for (let z = -ring; z <= ring; z++) {
						if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== ring) continue;
						for (const q of cells.get(cell(p, x, y, z)) ?? [])
							near = Math.min(near, Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
					}
	return near;
}
