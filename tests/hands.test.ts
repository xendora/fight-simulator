import { describe, expect, it } from "vitest";
import { boneAt, HAND_SHAPES } from "../src/anim/bones";
import { shapeOf } from "../src/anim/hands";
import { libraryOf } from "../src/anim/library";
import type { PoseName } from "../src/anim/poses";
import { bodyScale, heroes } from "../src/content/fighters";
import { Seen } from "./support/seen";
import { bodyFor, posed } from "./support/skins";

/** The hands on the new bodies: a fist, a hand round something, or an open one, on a wrist that turns (see hands.ts). */

const HEROES = heroes().map((h) => [h.name, h] as const);
const SIDES = ["L", "R"] as const;
type P = readonly [number, number, number];

/** Where a pose has a hand flat on the ground. */
const PLANTED: readonly (readonly [PoseName, "L" | "R"])[] = [
	["skid", "R"],
	["pounceSprawl", "L"],
	["pounceSprawl", "R"],
	["getupSit", "L"],
	["getupSit", "R"],
	["getupRoll", "L"],
	["getupRoll", "R"],
	["getupCurl", "L"],
	["getupCurl", "R"],
	["springLoad", "L"],
	["springLoad", "R"],
];

describe.each(HEROES)("%s's hands", (_, def) => {
	const body = () => {
		const { dressed } = bodyFor(def);
		const { points, into, joints, index, names, stuff } = posed(def);
		const lib = libraryOf(def.look).poses;
		/** Every point of one hand as it's shown: only the shape it's in. */
		const hand = (pose: PoseName, side: "L" | "R"): P[] => {
			const p = lib[pose];
			const bone = boneAt(`${shapeOf(side === "L" ? p.openL : p.openR)}${side}`);
			const out: P[] = [];
			for (let i = 0; i < points.length / 3; i++)
				if (dressed.bone[i * 4] === bone)
					out.push([points[i * 3] as number, points[i * 3 + 1] as number, points[i * 3 + 2] as number]);
			return out;
		};
		return { dressed, points, into, joints, index, names, stuff, lib, hand };
	};

	it("are one shape at a time, and the others are nowhere", () => {
		const { dressed, points, into, lib, names } = body();
		const seen = new Set<string>();
		for (const name of names) {
			into(name);
			const p = lib[name as PoseName];
			for (const side of SIDES) {
				const now = shapeOf(side === "L" ? p.openL : p.openR);
				seen.add(now);
				for (const shape of HAND_SHAPES) {
					const bone = boneAt(`${shape}${side}`);
					const lo = [9, 9, 9];
					const hi = [-9, -9, -9];
					for (let i = 0; i < points.length / 3; i++) {
						if (dressed.bone[i * 4] !== bone) continue;
						for (const k of [0, 1, 2]) {
							lo[k] = Math.min(lo[k] as number, points[i * 3 + k] as number);
							hi[k] = Math.max(hi[k] as number, points[i * 3 + k] as number);
						}
					}
					const across = Math.max(...hi.map((h, k) => h - (lo[k] as number)));
					if (shape === now) expect(across, `${name}: ${shape}`).toBeGreaterThan(0.08);
					else expect(across, `${name}: a ${shape} beside its ${now}`).toBeLessThan(0.001);
				}
			}
		}
		expect([...seen].sort()).toEqual(["fist", "grip", "open"]);
	});

	it("lie flat on the ground where they're planted, neither in it nor over it", () => {
		const { into, hand } = body();
		const scale = bodyScale(def);
		const off: string[] = [];
		for (const [pose, side] of PLANTED) {
			into(pose);
			const at = hand(pose, side).map(([, y]) => y * scale);
			at.sort((a, b) => a - b);
			const [lowest] = at as [number];
			// (Flat: a third of all there is of it is within a couple of centimetres of the ground.)
			const third = at[Math.floor(at.length / 3)] as number;
			if (lowest < -0.005 || lowest > 0.008 || third > 0.035)
				off.push(`${pose} ${side}: ${(lowest * 100).toFixed(1)} cm, a third of it under ${(third * 100).toFixed(1)}`);
		}
		expect(off).toEqual([]);
	});

	it("meet palm to palm in a clap", () => {
		const { into, hand } = body();
		for (const pose of ["clapMeet", "clapAirLevel", "clapAirDown"] as const) {
			into(pose);
			const [l, r] = [hand(pose, "L"), hand(pose, "R")];
			// (The left one's innermost and the right one's: the middle of each palm, not the odd point that's furthest in.)
			const inmost = (points: P[], way: 1 | -1) => {
				const x = points.map((p) => p[0] * way).sort((a, b) => a - b);
				return (x[Math.floor(x.length * 0.05)] as number) * way;
			};
			expect(Math.abs(inmost(l, 1) - inmost(r, -1)), pose).toBeLessThan(0.02);
		}
	});

	it("have no gap at the wrist, whichever way they're turned", () => {
		const { dressed, into, points, index, joints, lib, names } = body();
		const seen = new Seen(0.002, 0.34);
		// (Only of the arm's end and the hand: from below, there's the underside of a yoke past them.)
		const end = new Set(["fore", "foreMid", "hand", ...HAND_SHAPES].flatMap((b) => [boneAt(`${b}L`), boneAt(`${b}R`)]));
		const arms = index.map((i) => end.has(dressed.bone[i * 4] as number));
		const wrong: string[] = [];
		let looked = 0;
		const opened = names.filter((n) => lib[n as PoseName].openL + lib[n as PoseName].openR > 0);
		for (const [k, name] of opened.entries()) {
			const p = lib[name as PoseName];
			if (k % 4) continue;
			into(name);
			for (const side of SIDES) {
				if ((side === "L" ? p.openL : p.openR) === 0) continue;
				const at = side === "L" ? joints.foreL : joints.foreR;
				looked++;
				for (const [yaw, up] of [
					[0, 0],
					[90, 0],
					[180, 0],
					[270, 0],
					[45, 60],
					[225, -60],
				] as const) {
					seen.look({ points, index }, [at.x, at.y, at.z], yaw, up);
					const n = seen.inside().filter((t) => arms[t * 3]).length;
					// (A pixel is 2 mm: one by itself is two fingers side by side.)
					if (n > 2) wrong.push(`${name} ${side} from ${yaw}, ${up}: ${n}`);
				}
			}
		}
		expect(looked).toBeGreaterThan(40);
		expect(wrong).toEqual([]);
	}, 120_000);
});
