import * as THREE from "three/webgpu";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capeOf } from "../src/anim/capeSheet";
import { Clearance } from "../src/anim/clearance";
import { libraryOf } from "../src/anim/library";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { type FighterDef, heroes } from "../src/content/fighters";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { type Pattern, SUITS, suitsFor, wearing } from "../src/content/suits";
import {
	FOOT,
	LAID,
	NOTHING_DRAWN,
	onSheetAt,
	PARTS,
	type PartName,
	paintPattern,
	ROUND_LIMB,
	ROUND_TRUNK,
	SHEET,
	TONES,
} from "../src/paint/patterns";
import { Alike, type Ask } from "../src/render/alike";
import { type Flat, flatNodes, flatSuit } from "../src/render/flatSuit";
import { bodyOf, stuffsOf } from "../src/render/heroBody";
import { type Drawn, drawnOn, suitMaterial, suitNodes, wearer } from "../src/render/heroSuit";
import { useLook } from "../src/render/look";
import { standInCanvas } from "./support/canvas";
import { Seen } from "./support/seen";
import { DrawnSkin } from "./support/skins";
import { type Written, written } from "./support/written";

/** The suits a player earns: what's drawn on each, and what it's made of (see `SuitMake`). */

const EARNED = SUITS.flatMap((s) => (s.make ? [{ ...s, make: s.make }] : []));
/** Every hero in every suit there is for them, and every named opponent. */
const DRESSED: readonly (readonly [string, FighterDef])[] = [
	...heroes().flatMap((h) => suitsFor(h.name).map((s) => [s.id, wearing(h, s)] as const)),
	...ROSTER.map((o) => [o.name, opponentDef(o)] as const),
];

/** Sheets once they're painted: it's most of a second for some. */
const painted = new Map<Pattern, Uint8Array>();
function sheetOf(pattern: Pattern): Uint8Array {
	const there = painted.get(pattern) ?? (paintPattern(pattern)[0]?.texels as Uint8Array);
	painted.set(pattern, there);
	return there;
}
/** One of a sheet's four numbers at a texel (0 to 1). */
const at = (sheet: Uint8Array, x: number, y: number, which: number): number =>
	(sheet[
		(Math.min(SHEET.height - 1, Math.max(0, Math.floor(y))) * SHEET.width +
			Math.min(SHEET.width - 1, Math.max(0, Math.floor(x)))) *
			4 +
			which
	] as number) / 255;

/** How light a colour is to the eye (0 to 100), by how much light there is of it. */
const eye = (y: number): number => (y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y);
const lit = (hex: number): number => {
	const { r, g, b } = new THREE.Color(hex);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** How much light cloth of a colour gives back at a texel of a sheet, with these inks. */
function inked(sheet: Uint8Array, x: number, y: number, cloth: number, inks: readonly [number, number]): number {
	const tone = 1 + (at(sheet, x, y, 2) - NOTHING_DRAWN[2] / 255) * TONES;
	let much = lit(cloth) * tone;
	for (const n of [0, 1] as const) much += (lit(inks[n]) * tone - much) * at(sheet, x, y, n);
	return much;
}

/** Which part of a pattern's sheet a point of a body is on, and where on that. */
function onSheet(where: number, u: number, v: number, left: boolean): { part: PartName; u: number; v: number } {
	if (where < (PARTS.trunk + PARTS.arm) / 2) return { part: "trunk", u, v };
	const own = left ? u : -u;
	if (where < (PARTS.arm + PARTS.leg) / 2) return { part: "arm", u: own, v };
	return { part: "leg", u: own, v: where > PARTS.foot - 0.01 ? -(FOOT.from + (where - PARTS.foot) * FOOT.by) : v };
}

/**
 * Somebody stood on guard in the gritty look, from in front and from behind, as light and dark as they'd be in a black and
 * white picture with an even light on them (0 to 100 a pixel; less than 0 where there's nothing of them).
 */
function inGrey(def: FighterDef): Float32Array[] {
	const { look } = def;
	const joints = newJoints();
	for (let k = 0; k < 20; k++) solveSkeleton(libraryOf(look).poses.guard, look.bulk, joints);
	const { skin } = bodyOf(look.emblem);
	const still = { x: 0, y: 0, z: 0, yaw: 0, scale: 1 };
	const points: number[] = [];
	new DrawnSkin(def, true).each(joints, still, ({ x, y, z }) => points.push(x, y, z));
	const own = points.length / 3;
	const index = [...skin.index];
	const uv = [...skin.uv];
	const stuffs = new Map<number, (typeof skin.runs)[number]["stuff"]>();
	for (const r of skin.runs) for (const i of skin.index.subarray(r.start, r.start + r.count)) stuffs.set(i, r.stuff);
	const cape = capeOf(def);
	if (!cape) throw new Error("no cape");
	const clearance = new Clearance(testArena());
	for (let t = 0; t < 120; t++) cape.update(1 / 60, joints, still, clearance);
	const { rows, cols, points: cloth } = cape.sheet;
	for (const p of cloth) points.push(p);
	for (let r = 0; r < rows; r++)
		for (let c = 0; c < cols; c++) {
			uv.push(c / (cols - 1), 1 - r / (rows - 1));
			if (r === rows - 1 || c === cols - 1) continue;
			const a = own + r * cols + c;
			index.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
		}
	const made = stuffsOf(look);
	const back = { color: look.gritty?.cape?.color ?? 0, pattern: drawnOn(look, "cape") };
	return [20, 200].map((yaw) => {
		// (As big as they are in a fight at 1280 by 720, about.)
		const seen = new Seen(0.0077, 2.2);
		seen.look({ points, index }, [0, 1, 0], yaw);
		const out = new Float32Array(seen.size * seen.size).fill(-1);
		seen.each(index, (k, [a, b, c], much) => {
			const mean = (o: number) =>
				(uv[a * 2 + o] as number) * much[0] + (uv[b * 2 + o] as number) * much[1] + (uv[c * 2 + o] as number) * much[2];
			const stuff = stuffs.get(a);
			if (stuff === "lens") {
				out[k] = 95;
				return;
			}
			const { color, pattern } = a >= own ? back : made[stuff ?? "body"].spec;
			let y = lit(color);
			const where = a >= own ? 0 : (skin.worn[a * 8 + 1] as number) / 32767;
			if (pattern && (a >= own || where > PARTS.trunk / 2)) {
				const on =
					a >= own ? { part: "cape" as const, u: mean(0), v: mean(1) } : onSheet(where, mean(0), mean(1), a % 2 === 0);
				const { scale, off } = onSheetAt(on.part);
				y = inked(
					sheetOf(pattern.name),
					(on.u * scale[0] + off[0]) * SHEET.width,
					(on.v * scale[1] + off[1]) * SHEET.height,
					color,
					pattern.inks,
				);
			}
			out[k] = eye(Math.max(0, y) * 1.6);
		});
		return out;
	});
}

describe("the suits a player earns", () => {
	it("have each something of its own drawn on it, on the body and on the cape, in both looks", () => {
		expect(EARNED).toHaveLength(SUITS.length - heroes().length);
		expect(new Set(EARNED.map((s) => s.make.pattern)).size).toBe(EARNED.length);
		for (const { name, colors, make } of EARNED) {
			const sheet = sheetOf(make.pattern);
			for (const [look, inks] of Object.entries(make.inks)) {
				const on = look === "gritty" ? colors?.gritty : colors;
				for (const [what, parts, cloth, its] of [
					["body", ["trunk", "arm", "leg"], on?.primary, inks.body],
					["cape", ["cape"], on?.cape.color, inks.cape],
				] as const) {
					if (cloth === undefined) throw new Error(`${name}'s ${what} has no colour`);
					// How much lighter or darker the cloth is for it, on average, wherever it's anything at all.
					let [much, n] = [0, 0];
					for (const part of parts) {
						const [x0, y0, wide, high] = LAID[part].at;
						for (let y = y0; y < y0 + high; y += 4)
							for (let x = x0; x < x0 + wide; x += 4) {
								const by = Math.abs(eye(inked(sheet, x, y, cloth, its)) - eye(lit(cloth)));
								if (by < 0.5) continue;
								much += by;
								n++;
							}
					}
					expect(n, `${name}'s ${what}, ${look}`).toBeGreaterThan(1000);
					expect(much / n, `${name}'s ${what}, ${look}`).toBeGreaterThan(5);
				}
			}
		}
	});

	it("change nothing of anybody's shape, nor of how they move", () => {
		for (const hero of heroes())
			for (const suit of suitsFor(hero.name)) {
				const { look, ...rest } = wearing(hero, suit);
				const { look: own, ...whose } = hero;
				expect(rest).toEqual(whose);
				for (const [name, a, b] of [
					["bulk", look.bulk, own.bulk],
					["motion", look.motion, own.motion],
					["hood", look.hood, own.hood],
					["gear", look.gear, own.gear],
					["cape", { ...look.cape, color: 0, lining: 0 }, { ...own.cape, color: 0, lining: 0 }],
				] as const)
					expect(a, `${suit.name}'s ${name}`).toEqual(b);
			}
	});

	it("are told apart, every one a hero has from every other, with no colour at all", () => {
		const alike: string[] = [];
		for (const hero of heroes()) {
			const all = suitsFor(hero.name).map((s) => [s.name, inGrey(wearing(hero, s))] as const);
			for (const [i, [name, one]] of all.entries())
				for (const [other, two] of all.slice(i + 1))
					for (const [side, a] of one.entries()) {
						const b = two[side] as Float32Array;
						let [n, sum] = [0, 0];
						for (let k = 0; k < a.length; k++) {
							if ((a[k] as number) < 0 || (b[k] as number) < 0) continue;
							n++;
							sum += Math.abs((a[k] as number) - (b[k] as number));
						}
						expect(n).toBeGreaterThan(4000);
						// (On average, all over them. In colours alone, as they once were, it was less than 3 for some.)
						if (sum / n < 7) alike.push(`${hero.name}'s ${name} and ${other}: ${(sum / n).toFixed(1)}`);
					}
		}
		expect(alike).toEqual([]);
	});
});

describe("what's drawn on them", () => {
	it("has every point of what it's on somewhere on its sheet, with room to spare", () => {
		for (const { look } of heroes()) {
			const { skin } = bodyOf(look.emblem);
			const parts = new Map<string, number>();
			const past = new Map<string, number>();
			const made = stuffsOf({ ...look, suit: EARNED[0]?.make });
			for (const { stuff, start, count } of skin.runs) {
				if (stuff === "lens" || !made[stuff].spec.pattern) continue;
				for (const i of new Set(skin.index.subarray(start, start + count))) {
					const where = (skin.worn[i * 8 + 1] as number) / 32767;
					if (where < PARTS.trunk / 2) continue;
					const on = onSheet(where, skin.uv[i * 2] as number, skin.uv[i * 2 + 1] as number, i % 2 === 0);
					const { u, v } = LAID[on.part];
					const name = `${look.emblem}'s ${on.part}`;
					parts.set(on.part, (parts.get(on.part) ?? 0) + 1);
					if (Math.abs(on.u) > u[1]) past.set(on.part, (past.get(on.part) ?? 0) + 1);
					expect(on.v, `${name}, along it`).toBeGreaterThan(v[0]);
					expect(on.v, `${name}, along it`).toBeLessThan(v[1]);
				}
			}
			for (const part of ["trunk", "arm", "leg"])
				expect(parts.get(part), `${look.emblem}'s ${part}`).toBeGreaterThan(1000);
			// (A few of the fingers' are further round an arm than that: they're held at its edge.)
			expect([...past.keys()], `${look.emblem}'s, too far round`).toEqual(["arm"]);
			expect(past.get("arm"), `${look.emblem}'s, too far round`).toBeLessThan(30);
		}
	});

	it("meets itself at the back of whatever it goes round", () => {
		for (const { name, make } of EARNED) {
			const sheet = sheetOf(make.pattern);
			for (const [part, round] of [
				["trunk", ROUND_TRUNK],
				["arm", ROUND_LIMB],
				["leg", ROUND_LIMB],
			] as const) {
				const [x0, y0, wide, high] = LAID[part].at;
				const [from, to] = LAID[part].u;
				const across = (u: number) => x0 + ((u - from) / (to - from)) * wide;
				let [off, n] = [0, 0];
				for (let y = y0 + 2; y < y0 + high - 2; y += 2)
					for (let k = 0; k < 6; k++) {
						const a = -Math.PI - 0.06 + k * 0.024;
						for (const which of [0, 1, 2, 3]) {
							off += Math.abs(
								at(sheet, across(a * round), y, which) - at(sheet, across((a + Math.PI * 2) * round), y, which),
							);
							n++;
						}
					}
				// (On average: a texel to one side or the other of an edge is all there is to be seen of it.)
				expect(off / n, `${name}'s ${part}`).toBeLessThan(0.035);
			}
		}
	});
});

/** Something drawn in this, with all that the points of a body (or a cape) say of themselves. */
function drawnIn(material: THREE.Material): THREE.Mesh {
	const geo = new THREE.BoxGeometry(1, 1, 1);
	const n = geo.getAttribute("position").count;
	for (const name of ["suit", "tint", "hurt"]) geo.setAttribute(name, new THREE.Float32BufferAttribute(n * 4, 4));
	return new THREE.Mesh(geo, material);
}

/** One of these drawn by a shader of its own; and every value that was asked for as its own. */
function byItself<T>(make: (its: T, ask: Ask) => THREE.NodeMaterial, its: T) {
	const own = new Set<unknown>();
	const note = <N>(node: N): N => {
		own.add(node);
		return node;
	};
	const alone = new Alike<T, { suit: THREE.NodeMaterial }>((thing, ask) => ({
		suit: make(thing, {
			value: ((v: number) => note(ask.value(v))) as Ask["value"],
			picture: (p) => note(ask.picture(p)),
		}),
	}));
	return { suit: alone.of(its).suit, own };
}

/** What a shader's given that wasn't asked for as somebody's own: this must be the same for them all. */
const shared = (w: Written, own: ReadonlySet<unknown>) =>
	w.given
		.filter(({ node }) => !own.has(node) && !own.has((node as { referenceNode?: unknown }).referenceNode))
		.map(({ name, node: { value } }) => `${name} ${(value as THREE.Texture)?.uuid ?? JSON.stringify(value)}`);

describe("everything anybody wears", () => {
	afterEach(() => {
		useLook("gritty");
		vi.unstubAllGlobals();
	});

	/** All of these come out as the one shader, but for what's asked for as their own. */
	function oneShader<T>(make: (its: T, ask: Ask) => THREE.NodeMaterial, all: readonly (readonly [string, T])[]) {
		let first: { shader: Written; same: string[] } | null = null;
		for (const [name, its] of all) {
			const { suit, own } = byItself(make, its);
			const shader = written(drawnIn(suit));
			const same = shared(shader, own);
			first ??= { shader, same };
			expect(shader.vertex === first.shader.vertex && shader.fragment === first.shader.fragment, name).toBe(true);
			expect(same, name).toEqual(first.same);
		}
		return first?.shader.fragment.length ?? 0;
	}

	it("is one shader, whoever's body it's on, whatever it's made of and whatever's drawn on it (gritty)", () => {
		standInCanvas();
		const bodies = DRESSED.flatMap(([name, { look }], i) =>
			Object.entries(stuffsOf(look))
				// (All there is of the first of them, and what's a suit's own of the rest.)
				.filter(([stuff]) => i === 0 || ["body", "trunks", "leather", "iron"].includes(stuff))
				.map(([stuff, { spec, ...body }]) => [`${name}'s ${stuff}`, { spec, who: wearer(), body }] as const),
		);
		expect(oneShader((d: Drawn, ask) => suitNodes(d, ask, THREE.FrontSide), bodies)).toBeGreaterThan(8000);
		const capes = DRESSED.map(([name, { look }]) => {
			const { spec } = stuffsOf(look).cloak;
			return [
				`${name}'s cape`,
				{ spec: { ...spec, pattern: drawnOn(look, "cape") }, who: wearer(), cape: { width: 0.5, length: 1 } },
			] as const;
		});
		expect(oneShader((d: Drawn, ask) => suitNodes(d, ask, THREE.FrontSide), capes)).toBeGreaterThan(5000);
	});

	it("is one shader in the comic look, too", () => {
		standInCanvas();
		useLook("comic");
		const flats = DRESSED.flatMap(([name, { look }]) =>
			(["body", "cape"] as const).map((on): [string, Flat] => [
				`${name}'s ${on}`,
				{
					color: look.primary,
					drawn: look.suit ? { pattern: look.suit.pattern, inks: look.suit.inks.comic[on] } : null,
				},
			]),
		);
		expect(oneShader(flatNodes, flats)).toBeGreaterThan(500);
	});

	it("has the same nodes, so that shader's written once", () => {
		standInCanvas();
		const [plain, earned] = [DRESSED[0], DRESSED[1]].map((d) => {
			const { spec, ...body } = stuffsOf((d as (typeof DRESSED)[number])[1].look).body;
			return suitMaterial({ spec, who: wearer(), body });
		}) as unknown as readonly [THREE.MeshStandardNodeMaterial, THREE.MeshStandardNodeMaterial];
		expect(plain).not.toBe(earned);
		for (const node of [
			"colorNode",
			"normalNode",
			"roughnessNode",
			"metalnessNode",
			"emissiveNode",
			"outputNode",
		] as const) {
			expect(plain[node], node).not.toBeNull();
			expect(plain[node], node).toBe(earned[node]);
		}
		const [a, b] = [
			flatSuit({ color: 1, drawn: null }),
			flatSuit({ color: 2, drawn: { pattern: "rays", inks: [3, 4] } }),
		];
		expect(a.colorNode).not.toBeNull();
		expect(a.colorNode).toBe(b.colorNode);
	});
});
