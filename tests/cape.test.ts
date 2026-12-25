import type { BufferAttribute, BufferGeometry } from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import { boneAt } from "../src/anim/bones";
import { CAPE_COLS, CAPE_ROWS, type CapePlace, capeInputs, newCapeInputs } from "../src/anim/cape";
import { type CapeSheet, capeOf, type WornCape } from "../src/anim/capeSheet";
import { Clearance } from "../src/anim/clearance";
import type { Flesh } from "../src/anim/flesh";
import type { V } from "../src/anim/ik";
import { SKIN } from "../src/anim/pair";
import { POSES } from "../src/anim/poses";
import { type Joints, newJoints, type Q, rotateBy, solveSkeleton } from "../src/anim/skeleton";
import { type ArenaDef, testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { chestDrum } from "../src/render/heroShapes";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { NEUTRAL } from "../src/sim/input";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";
import { DT } from "../src/sim/time";
import { DrawnPair } from "./support/drawn";
import { DrawnSkin } from "./support/skins";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const each = heroes().map((h, i) => [h.name, h, heroes()[(i + 1) % heroes().length] as FighterDef] as const);
/** And everybody else who has one, each cut their own way. */
const everyone = [
	...each,
	...ROSTER.map(opponentDef)
		.filter((o) => o.look.cape)
		.map((o) => [o.name, o, heroes()[0]] as const),
];

/** One hero in their cape, against another: posed, kept clear and their cape laid as the game draws them. */
async function wearing(who: FighterDef, foe: FighterDef, seed: number, flesh: Flesh = "skin") {
	const arena = testArena();
	const sim = await Sim.create({ seed, arena, fighters: [who, foe] });
	sims.push(sim);
	const drawn = new DrawnPair(sim, arena);
	const clearance = new Clearance(arena);
	const cape = capeOf(who, flesh) as WornCape;
	const place: CapePlace = { x: 0, y: 0, z: 0, yaw: 0, scale: bodyScale(who) };
	const on = newCapeInputs(flesh);
	const draw = () => {
		drawn.pose();
		const { pos, facing } = sim.fighters[0];
		const shift = drawn.shifts[0];
		place.x = pos.x + shift.x;
		place.y = pos.y - SKIN + shift.y;
		place.z = pos.z + shift.z;
		place.yaw = facing;
		cape.update(DT, drawn.joints[0], place, clearance);
		capeInputs(drawn.joints[0], place, who.look.bulk, on);
	};
	return { sim, cape, on, place, draw, joints: drawn.joints[0] };
}

const point = (points: Float32Array, n: number): V => ({
	x: points[n * 3] as number,
	y: points[n * 3 + 1] as number,
	z: points[n * 3 + 2] as number,
});
const apart = (a: Readonly<V>, b: Readonly<V>) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * How far a sheet turns at each of its points, down it and across it, from the stretch before to the one after
 * (degrees): 180 is folded flat back on itself.
 */
function turns(points: Float32Array, rows: number, cols: number): number[] {
	const out: number[] = [];
	const turn = (a: V, b: V, c: V) => {
		const both = apart(a, b) * apart(b, c);
		// (Two of its points in the same place, where there's no room for both, turn nowhere.)
		if (both < 1e-8) return;
		const cos = ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) + (b.z - a.z) * (c.z - b.z)) / both;
		out.push((Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI);
	};
	for (let r = 1; r < rows - 1; r++) {
		for (let c = 1; c < cols - 1; c++) {
			const n = r * cols + c;
			turn(point(points, n - cols), point(points, n), point(points, n + cols));
			turn(point(points, n - 1), point(points, n), point(points, n + 1));
		}
	}
	return out;
}

/**
 * The same of a cape whose hem isn't level, where a row of its points goes up and down even with the cloth lying flat: how
 * far it's folded along each line between two of its pieces (degrees), by which way those face.
 */
function folds(points: Float32Array, rows: number, cols: number): number[] {
	const faces: (V | null)[] = [];
	for (let r = 0; r < rows - 1; r++)
		for (let c = 0; c < cols - 1; c++) {
			const [a, b, d, e] = [0, 1, cols, cols + 1].map((k) => point(points, r * cols + c + k)) as [V, V, V, V];
			const [p, q] = [
				{ x: e.x - a.x, y: e.y - a.y, z: e.z - a.z },
				{ x: d.x - b.x, y: d.y - b.y, z: d.z - b.z },
			];
			const n = { x: p.y * q.z - p.z * q.y, y: p.z * q.x - p.x * q.z, z: p.x * q.y - p.y * q.x };
			const long = Math.hypot(n.x, n.y, n.z);
			// (A sliver, where the hem's cut steeply, says little of which way the cloth faces.)
			const sliver = long < 0.15 * Math.hypot(p.x, p.y, p.z) * Math.hypot(q.x, q.y, q.z);
			faces.push(long < 1e-8 || sliver ? null : { x: n.x / long, y: n.y / long, z: n.z / long });
		}
	const out: number[] = [];
	const between = (a: V | null | undefined, b: V | null | undefined) => {
		if (!a || !b) return;
		out.push((Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z))) * 180) / Math.PI);
	};
	for (let r = 0; r < rows - 1; r++)
		for (let c = 0; c < cols - 1; c++) {
			const i = r * (cols - 1) + c;
			if (c > 0) between(faces[i - 1], faces[i]);
			if (r > 0) between(faces[i - cols + 1], faces[i]);
		}
	return out;
}

/** How far inside its wearer a point is (metres; 0 for outside them): their head, or a limb as thick as it's drawn at its thinnest. */
function within(p: V, on: Readonly<ReturnType<typeof newCapeInputs>>): number {
	let deep = 0;
	const head = on.balls[0];
	if (head) deep = head.r - apart(p, head);
	for (const { a, b, r, to } of on.rods) {
		const l = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
		const t = ((p.x - a.x) * l.x + (p.y - a.y) * l.y + (p.z - a.z) * l.z) / (l.x * l.x + l.y * l.y + l.z * l.z || 1);
		const k = Math.max(0, Math.min(1, t));
		const thick = r + (to - r) * k;
		deep = Math.max(deep, thick * 0.83 - apart(p, { x: a.x + l.x * k, y: a.y + l.y * k, z: a.z + l.z * k }));
	}
	return Math.max(0, deep);
}

/** The back of a chest drawn as a drum, as `through` wants it: its corners and the middles of its edges. (It's drawn a little over its own joint.) */
function backOf(chest: BufferGeometry): V[] {
	const p = chest.getAttribute("position");
	const index = chest.getIndex() as BufferAttribute;
	const out: V[] = [];
	for (let i = 0; i < index.count; i += 3) {
		const corners = [0, 1, 2].map((k) => index.getX(i + k)) as [number, number, number];
		for (const [a, b] of [0, 1, 2].flatMap((k) => [
			[corners[k], corners[k]],
			[corners[k], corners[(k + 1) % 3]],
		]) as [number, number][])
			out.push({
				x: (p.getX(a) + p.getX(b)) / 2,
				y: (p.getY(a) + p.getY(b)) / 2 + 0.04,
				z: (p.getZ(a) + p.getZ(b)) / 2,
			});
	}
	return out;
}

/** The bones of a trunk, whose back a cape lies on. */
const TRUNK = ["pelvis", "spine", "chest"].map(boneAt);

/** The back of a hero's own skin, now, in the frame of their chest: all of it that isn't under the yoke or the mantle the cape hangs from. */
function skinOfBack(skin: DrawnSkin, joints: Joints): V[] {
	const out: V[] = [];
	const { normal, stuff, covered } = skin.skin;
	const [x, y, z, w] = joints.qChest;
	skin.each(joints, { x: 0, y: 0, z: 0, yaw: 0, scale: 1 }, (p, i) => {
		if (stuff[i] === "cloak" || covered[i] || !TRUNK.includes(skin.boneOf(i)) || (normal[i * 3 + 2] as number) > -0.3)
			return;
		const mine = { x: 0, y: 0, z: 0 };
		rotateBy([-x, -y, -z, w], p.x - joints.chest.x, p.y - joints.chest.y, p.z - joints.chest.z, mine);
		out.push(mine);
	});
	return out;
}

/** (Cloth further in front of a back than this has gone round the side of them, and covers nothing of it.) */
const ROUND = 0.06;

/** How far somebody's back is out through a cape's sheet (metres; less than 0: covered, with so much room to spare). */
function through(back: readonly V[], sheet: CapeSheet, joints: Readonly<Joints>, place: Readonly<CapePlace>): number {
	// The sheet as the chest has it.
	const { rows, cols, points } = sheet;
	const [x, y, z, w] = joints.qChest;
	const turned: Q = [-x, -y, -z, w];
	const [sin, cos] = [Math.sin(place.yaw), Math.cos(place.yaw)];
	const at = Array.from({ length: rows * cols }, (_, n) => {
		const p = point(points, n);
		const [dx, dz] = [p.x - place.x, p.z - place.z];
		const mine = { x: 0, y: 0, z: 0 };
		rotateBy(
			turned,
			(dx * cos - dz * sin) / place.scale - joints.chest.x,
			(p.y - place.y) / place.scale - joints.chest.y,
			(dx * sin + dz * cos) / place.scale - joints.chest.z,
			mine,
		);
		return mine;
	});
	const faces: [V, V, V][] = [];
	for (let r = 0; r < rows - 1; r++)
		for (let c = 0; c < cols - 1; c++) {
			const [a, b, d, e] = [0, 1, cols, cols + 1].map((k) => at[r * cols + c + k]) as [V, V, V, V];
			faces.push([a, d, b], [b, d, e]);
		}
	let out = Number.NEGATIVE_INFINITY;
	for (const { x: px, y: py, z: pz } of back) {
		if (pz > -0.02) continue;
		for (const [f, g, h] of faces) {
			const all = (g.y - h.y) * (f.x - h.x) + (h.x - g.x) * (f.y - h.y);
			if (Math.abs(all) < 1e-10) continue;
			const u = ((g.y - h.y) * (px - h.x) + (h.x - g.x) * (py - h.y)) / all;
			const v = ((h.y - f.y) * (px - h.x) + (f.x - h.x) * (py - h.y)) / all;
			if (u < 0 || v < 0 || u + v > 1) continue;
			const past = u * f.z + v * g.z + (1 - u - v) * h.z - pz;
			if (past < ROUND) out = Math.max(out, past);
		}
	}
	return out;
}

describe("a cape", () => {
	it.each(everyone)("%s's lies on their back as it's drawn, and none of them comes through it", async (_, who, foe) => {
		// (In either look: on the skin, or on the comic look's drum of a chest.)
		for (const flesh of ["skin", "shapes"] as const) {
			const { sim, cape, place, draw, joints } = await wearing(who, foe, 3, flesh);
			const skin = new DrawnSkin(who);
			const drum = backOf(chestDrum(who.look.bulk));
			for (let t = 0; t < 4 / DT; t++) {
				sim.step([NEUTRAL, NEUTRAL]);
				sim.drainEvents();
				draw();
				if (t < 2 / DT || t % 40 !== 0) continue;
				const back = flesh === "skin" ? skinOfBack(skin, joints) : drum;
				expect(back.length).toBeGreaterThan(50);
				expect(through(back, cape.sheet, joints, place), flesh).toBeLessThan(0);
			}
		}
	});

	it.each(each)(
		"%s's hangs from their shoulders and down their back in folds, with no corner in it",
		async (_, who, foe) => {
			const { sim, cape, on, place, draw } = await wearing(who, foe, 3);
			const { cloth, sheet } = cape;
			let sharp = 0;
			for (let t = 0; t < 5 / DT; t++) {
				sim.step([NEUTRAL, NEUTRAL]);
				sim.drainEvents();
				draw();
				// (Once it hangs still, but for the wind.)
				if (t < 2 / DT || t % 6 !== 0) continue;
				const all = [...turns(cloth.points, CAPE_ROWS, CAPE_COLS), ...turns(sheet.points, sheet.rows, sheet.cols)];
				sharp = Math.max(sharp, ...all);
			}
			expect(sharp).toBeLessThan(90);

			const { bulk } = who.look;
			const { length, folds } = who.look.cape as NonNullable<FighterDef["look"]["cape"]>;
			const { rows, cols, points } = sheet;
			// Its top corners are up by the shoulders, behind them, where what's over them hides its edge.
			for (const [n, joint] of [
				[0, on.left],
				[cols - 1, on.right],
			] as const) {
				const off = apart(point(points, n), joint) / place.scale;
				expect(off).toBeGreaterThan(0.055);
				expect(off).toBeLessThan(0.13 * bulk);
			}
			// It's behind the line of them all the way down (but for an edge of it, which the wind can take a little way
			// round their side), and hangs as far as it's long.
			const middle = {
				x: (on.left.x + on.right.x) / 2,
				y: (on.left.y + on.right.y) / 2,
				z: (on.left.z + on.right.z) / 2,
			};
			const behind = (n: number) => {
				const p = point(points, n);
				return (p.x - middle.x) * on.back.x + (p.z - middle.z) * on.back.z;
			};
			for (let n = cols; n < rows * cols; n++) {
				const c = n % cols;
				const edge = Math.min(c, cols - 1 - c) < (cols - 1) / 8;
				expect(behind(n)).toBeGreaterThan(edge ? -0.06 : 0);
			}
			const hem = Array.from({ length: cols }, (_, c) => (rows - 1) * cols + c);
			for (const n of hem) {
				const down = (middle.y - point(points, n).y) / (length * place.scale);
				// (Bent over as Basalt stands, some of it lies along his back.)
				expect(down).toBeGreaterThan(0.7);
				expect(down).toBeLessThan(1.05);
			}
			// Along the hem it stands out from them and goes in again, a fold at a time (the last may be at its edge).
			const out = hem.map(behind);
			let ridges = 0;
			let one = false;
			for (let c = 2; c < cols - 2; c++) {
				const [before, here, after] = [out[c - 2], out[c], out[c + 2]] as [number, number, number];
				const stands = here - (before + after) / 2;
				if (stands > 0.0025 && !one) ridges++;
				one = stands > 0.0025 || (one && stands > 0);
			}
			expect(ridges).toBeGreaterThanOrEqual(folds - 1);
		},
	);

	it.each(everyone)(
		"%s's swings as cloth through a fight: hardly a corner in it, never over their head, and off their body",
		async (_, who, foe) => {
			const { sim, cape, on, place, draw, joints } = await wearing(who, foe, 5);
			const { cloth, sheet } = cape;
			const skin = new DrawnSkin(who);
			const ais = [new FighterAI(36, "normal", sim), new FighterAI(70, "normal", sim)] as const;
			const seen = {
				frames: 0,
				corners: 0,
				sharp: 0,
				fine: 0,
				fineSharp: 0,
				upright: 0,
				over: 0,
				inside: 0,
				links: 0,
				long: 0,
				backs: 0,
				bare: 0,
			};
			for (let t = 0; t < 25 / DT; t++) {
				const [me, them] = sim.fighters;
				sim.step([ais[0].think(me, them), ais[1].think(them, me)]);
				sim.drainEvents();
				// (Nobody's ever knocked out.)
				for (const f of sim.fighters) f.hp = f.def.maxHp;
				draw();
				if (t % 2 !== 0) continue;
				seen.frames++;
				const coarse = turns(cloth.points, CAPE_ROWS, CAPE_COLS);
				const fine = (cloth.spec.hem ? folds : turns)(sheet.points, sheet.rows, sheet.cols);
				seen.corners += coarse.length;
				seen.sharp += coarse.filter((a) => a > 90).length;
				seen.fine += fine.length;
				seen.fineSharp += fine.filter((a) => a > 90).length;
				for (let n = CAPE_COLS; n < CAPE_COLS * CAPE_ROWS; n++) {
					seen.links++;
					const far = apart(point(cloth.points, n - CAPE_COLS), point(cloth.points, n)) * (CAPE_ROWS - 1);
					// (By a fifth; and in a short cape, whose points are near together, by a centimetre and a half at the least.)
					const more = Math.max(0.2 * cloth.spec.length, 0.015 * (CAPE_ROWS - 1));
					if (far > (cloth.spec.length + more) * place.scale) seen.long++;
				}
				if (t % 10 === 0) {
					seen.backs++;
					if (through(skinOfBack(skin, joints), sheet, joints, place) > 0.006) seen.bare++;
				}
				const last = sheet.rows * sheet.cols;
				for (let n = sheet.cols; n < last; n++) {
					if (within(point(sheet.points, n), on) <= 0.005) continue;
					seen.inside++;
					break;
				}
				// Behind the head of someone on their feet, as whoever's playing sees them, none of it hides it.
				const [head, neck] = on.balls as unknown as [V, V];
				if (head.y - neck.y < 0.1 * place.scale) continue;
				seen.upright++;
				let cover = 0;
				for (let n = CAPE_COLS * 2; n < CAPE_COLS * CAPE_ROWS; n++) {
					const p = point(cloth.points, n);
					if (p.y > head.y - 0.06 * place.scale) cover++;
				}
				if (cover > 2) seen.over++;
			}
			expect(seen.sharp / seen.corners).toBeLessThan(0.01);
			expect(seen.fineSharp / seen.fine).toBeLessThan(0.01);
			expect(seen.long / seen.links).toBeLessThan(0.04);
			expect(seen.upright / seen.frames).toBeGreaterThan(0.5);
			expect(seen.over / seen.upright).toBeLessThan(0.01);
			expect(seen.inside / seen.frames).toBeLessThan(0.04);
			expect(seen.bare / seen.backs, "of the time, their back came through it").toBeLessThan(0.03);
		},
	);

	it("is kept out of what's near it as it would be out of everything there is", async () => {
		const arena: ArenaDef = cityArena({ start: 2 });
		const sim = await Sim.create({ seed: 4, arena, fighters: [heroes()[0], heroes()[1]] });
		sims.push(sim);
		const { destruction, props } = sim;
		if (!destruction || !props) throw new Error("no city");
		const clearance = new Clearance(arena, destruction, props);
		// (It reads where the cars and crates are as a body is fitted, which comes first each frame.)
		clearance.settle(
			solveSkeleton(POSES.guard, 1, newJoints()),
			1,
			{ x: 0, y: 0, z: 0, yaw: 0, scale: 1 },
			{ x: 0, y: 0, z: 0 },
		);
		const rng = new Rng(9);
		const one = { x: 0, y: 0, z: 0 };
		const all = { x: 0, y: 0, z: 0 };
		let met = 0;
		// By the cars and crates, along the walls, and in at the windows.
		for (let n = 0; n < 240; n++) {
			const by =
				n % 2 === 0
					? props.position(rng.int(0, props.count - 1))
					: destruction.def(rng.int(0, destruction.count - 1)).center;
			const at = {
				x: by.x + rng.range(-1, 1),
				y: Math.min(6, Math.max(0.3, by.y + rng.range(-1, 1))),
				z: by.z + rng.range(-1, 1),
			};
			const near = clearance.around(at, 1.2);
			for (let k = 0; k < 40; k++) {
				const p = {
					x: at.x + rng.range(-0.65, 0.65),
					y: at.y + rng.range(-0.65, 0.65),
					z: at.z + rng.range(-0.65, 0.65),
				};
				const radius = rng.pick([0, 0.007, 0.025]);
				const moved = near(p, radius, one, at);
				expect(clearance.pushOut(p, radius, all, at)).toBe(moved);
				expect(one).toEqual(all);
				if (moved) met++;
			}
		}
		expect(met).toBeGreaterThan(500);
	});
});
