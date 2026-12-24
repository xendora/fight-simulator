import * as THREE from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import { FIGURE } from "../src/anim/limp";
import { heroes } from "../src/content/fighters";
import { ROSTER } from "../src/content/ladder";
import { SUITS } from "../src/content/suits";
import { atlasBytes, FABRICS } from "../src/paint/fabrics";
import * as full from "../src/render/crowdBodies";
import { HAIRS, WEARS } from "../src/render/crowdBodies";
import * as far from "../src/render/crowdFar";
import { CUT, PATTERN } from "../src/render/crowdMaterial";
import { apart, outfit, type TeamDress, TOLD_APART, toldApart } from "../src/render/crowdWardrobe";
import { useLook } from "../src/render/look";

describe("the crowd's hair and hats", () => {
	const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
	// (In full; and as they are when they're small in the picture.)
	for (const [as, { head, hair }] of [["", full] as const, [", simply drawn", far] as const])
		for (const kind of HAIRS) {
			const skull = new THREE.Mesh(head(), material);
			it(`${kind}${as}: no skin shows through it, from any side`, () => {
				const on = new THREE.Mesh(hair(kind), material);
				const ray = new THREE.Raycaster();
				const middle = new THREE.Vector3(0, FIGURE.neck, 0);
				const way = new THREE.Vector3();
				let covered = 0;
				const bare: string[] = [];
				for (let up = 86; up >= 0; up -= 4) {
					for (let round = -180; round < 180; round += 4) {
						const [e, a] = [(up * Math.PI) / 180, (round * Math.PI) / 180];
						way.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
						ray.set(middle.clone().addScaledVector(way, 0.5), way.clone().negate());
						// (The near side of the head: past the middle of it is the inside of the back of the hair.)
						const h = ray.intersectObject(on)[0]?.distance ?? 1;
						if (h > 0.5) continue;
						covered++;
						const skin = ray.intersectObject(skull)[0]?.distance ?? 1;
						if (skin < h) bare.push(`${up}° up, ${round}° round: ${((h - skin) * 1000).toFixed(1)} mm`);
					}
				}
				expect(covered).toBeGreaterThan(900);
				expect(bare).toEqual([]);
			});
		}
});

describe("the crowd's clothes", () => {
	it("lays every fabric in its cell with a border of itself, so it tiles there", () => {
		const cell = 16;
		const pad = 4;
		const { detail, normal, width } = atlasBytes(cell, pad);
		const pitch = cell + 2 * pad;
		for (const [k] of FABRICS.entries()) {
			const ox = (k % 4) * pitch;
			const oy = Math.floor(k / 4) * pitch;
			for (let y = 0; y < pitch; y++) {
				for (let x = 0; x < pitch; x++) {
					// The texel `cell` along (or back) inside the cell is the same one.
					const ix = x < pad ? x + cell : x >= pad + cell ? x - cell : x;
					const iy = y < pad ? y + cell : y >= pad + cell ? y - cell : y;
					const a = ((oy + y) * width + ox + x) * 4;
					const b = ((oy + iy) * width + ox + ix) * 4;
					for (let c = 0; c < 4; c++) {
						expect(detail[a + c]).toBe(detail[b + c]);
						expect(normal[a + c]).toBe(normal[b + c]);
					}
				}
			}
		}
	});

	it("dresses everyone the same each time, in what there is, with plenty of variety", () => {
		const fabrics = new Set<string>();
		const patterns = new Set<number>();
		for (let look = 0; look < 1000; look++) {
			const wear = WEARS[look % WEARS.length] as (typeof WEARS)[number];
			const hair = HAIRS[look % HAIRS.length] as (typeof HAIRS)[number];
			const o = outfit(look, wear, hair, look % 5 === 0 ? { primary: 0xcc2222, accent: 0xeeeeee } : undefined);
			expect(outfit(look, wear, hair, look % 5 === 0 ? { primary: 0xcc2222, accent: 0xeeeeee } : undefined)).toEqual(o);
			for (const part of [o.top, o.sleeve, o.fore, o.hand, o.face, o.legs, o.shoe, o.hair]) {
				if (!part) continue;
				expect(FABRICS).toContain(part.fabric);
				expect(part.scale).toBeGreaterThan(0);
				for (const c of [part.color, part.trim]) for (const v of [c.r, c.g, c.b]) expect(v).toBeGreaterThanOrEqual(0);
				fabrics.add(part.fabric);
				patterns.add(part.pattern);
			}
			expect(o.face.cut).toBe(CUT.face);
			expect(o.shoe.cut).toBe(CUT.shoe);
		}
		expect(fabrics.size).toBe(FABRICS.length);
		for (const p of Object.values(PATTERN)) expect(patterns).toContain(p);
	});
});

describe("whose side they're on", () => {
	afterEach(() => useLook("gritty"));

	interface Colours {
		name: string;
		hero: string;
		primary: number;
		accent: number;
	}
	const own: Colours[] = heroes().map(({ name, look }) => ({ name, hero: name, ...look }));
	const suits: Colours[] = SUITS.flatMap((s) => (s.colors ? [{ name: s.id, hero: s.hero, ...s.colors }] : []));
	const named: Colours[] = ROSTER.map((o) => ({ name: o.name, hero: o.name, ...o.colors }));
	/** Everyone a player can be, against everyone they can meet. */
	const pairs = [...own, ...suits].flatMap((a) =>
		[...own, ...suits, ...named].filter((b) => b.hero !== a.hero).map((b) => [a, b] as const),
	);

	for (const style of ["gritty", "comic"] as const)
		it(`shows, whoever's fighting: the two sides are never in colours that look alike (${style})`, () => {
			useLook(style);
			for (const [a, b] of pairs) {
				const [x, y] = toldApart<Colours>([a, b]) as [TeamDress<Colours>, TeamDress<Colours>];
				const who = `${a.name} against ${b.name}`;
				expect(apart(x.primary, y.primary), who).toBeGreaterThan(TOLD_APART);
				// A banner the other way about is still plainly one side's.
				for (const [mine, theirs] of [[x, y] as const, [y, x] as const])
					if (mine.turned) {
						expect(apart(mine.accent, theirs.primary), who).toBeGreaterThanOrEqual(TOLD_APART);
						expect(apart(mine.accent, theirs.accent), who).toBeGreaterThanOrEqual(TOLD_APART);
					}
				// Their own two colours, whichever way about.
				expect([x.primary, x.accent].sort()).toEqual([a.primary, a.accent].sort());
				expect([y.primary, y.accent].sort()).toEqual([b.primary, b.accent].sort());
			}
		});

	it("leaves a side in its hero's own first colour when the two are easily told apart", () => {
		const [kestrel, basalt, vesper] = own as [Colours, Colours, Colours];
		for (const pair of [
			[kestrel, basalt],
			[basalt, vesper],
		])
			expect(toldApart(pair).map((s) => s.primary)).toEqual(pair.map((s) => s.primary));
		// Teal and petrol aren't: one side wears its hero's other colour.
		const dressed = toldApart([kestrel, vesper]);
		expect(dressed.map((s) => s.primary)).not.toEqual([kestrel.primary, vesper.primary]);
		const hue = (hex: number) =>
			new THREE.Color().setHex(hex).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace).h * 360;
		const [x, y] = dressed.map((s) => hue(s.primary)) as [number, number];
		const round = Math.abs(x - y);
		expect(Math.min(round, 360 - round)).toBeGreaterThan(40);
	});
});
