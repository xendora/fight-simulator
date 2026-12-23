import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { Paving, type Stone } from "../src/anim/paving";
import { DAMAGE_GRID, PavingDamage, STAGE } from "../src/anim/pavingDamage";
import { Terrain } from "../src/anim/terrain";
import { cityArena, footprints } from "../src/content/city";
import { useLook } from "../src/render/look";
import { PavingPieces } from "../src/render/pavingPieces";
import { INSET_PICTURES } from "../src/render/streetInsets";
import { stoneTint } from "../src/render/streetPaint";
import { PAST } from "../src/render/tileDamage";
import { standInCanvas } from "./support/canvas";

const city = cityArena();
const paving = new Paving(city);

describe("the edges of a hole", () => {
	it("asks the sheet about the stone beside a slab, never about the slab itself", () => {
		const G = DAMAGE_GRID;
		const texel = (v: number) => (Math.floor((v + G.half) / G.texel) + 0.5) * G.texel - G.half;
		let asked = 0;
		for (let k = 0; k < 6000; k++) {
			const x = -26 + ((k * 0.6180339887) % 1) * 52;
			const z = -26 + ((k * 0.7548776662) % 1) * 52;
			const s = paving.stoneAt(x, z);
			if (s.kind === "none" || s.kind === "sett") continue;
			// Over its nearer edge each way, as the street's shader does (`stageAt`).
			for (const [sx, sz] of [
				[Math.sign(x - s.cx) || 1, 0],
				[0, Math.sign(z - s.cz) || 1],
			] as const) {
				const past = (sx ? s.hx - Math.abs(x - s.cx) : s.hz - Math.abs(z - s.cz)) + PAST;
				const beside = paving.stoneAt(texel(x + sx * past), texel(z + sz * past));
				if (beside.kind === s.kind) expect(beside.id).not.toBe(s.id);
				asked++;
			}
		}
		expect(asked).toBeGreaterThan(3000);
	});
});

describe("paving out of its bed", () => {
	it("is drawn as the stone it was: each piece told which that is, in its own tone", () => {
		standInCanvas();
		useLook("gritty");
		const terrain = new Terrain(city.halfSize, footprints(city.structures));
		const damage = new PavingDamage(paving, terrain, undefined, footprints(city.structures));
		const pieces = new PavingPieces(damage, terrain, city);
		for (const [x, z] of [
			[3, 3],
			[14.6, -4.4],
			// The slabs with blisters at the end of a crossing, a gutter's grate and a hatch, and a manhole's cover.
			[0, -11.4],
			[7.6, 22.3],
			[-12.4, -3.4],
		] as const) {
			terrain.crater(x, z, 1.5, 0.4);
			damage.hit(x, z, 1.5, 1);
		}
		pieces.update();
		const kinds = { sett: 0, flag: 1, plaza: 2, kerb: 3, none: 4, cover: 5 };
		const tint = new THREE.Color();
		const seen = new Set<Stone["kind"]>();
		const pictures = new Set<Stone["inlay"]>();
		const [whole, broken] = pieces.group.children as THREE.InstancedMesh[];
		for (const [mesh, list] of [
			[whole, damage.pieces.filter((p) => p.whole)],
			[broken, damage.pieces.filter((p) => !p.whole)],
		] as const) {
			if (!mesh) throw new Error("no mesh");
			expect(mesh.count).toBe(Math.max(1, list.length));
			const stone = mesh.geometry.getAttribute("stone");
			const about = mesh.geometry.getAttribute("about");
			const drawn = mesh.geometry.getAttribute("tint");
			list.forEach((p, i) => {
				const s = p.state.stone;
				seen.add(s.kind);
				expect(stone.getX(i)).toBeCloseTo(s.cx, 4);
				expect(stone.getY(i)).toBeCloseTo(s.cz, 4);
				expect(stone.getZ(i)).toBeCloseTo(s.hx, 4);
				expect(stone.getW(i)).toBeCloseTo(s.hz, 4);
				expect(about.getX(i)).toBeCloseTo(s.id, 5);
				expect(about.getY(i)).toBe(kinds[s.kind]);
				// What was let into the street keeps its picture; what wasn't has none.
				const picture = drawn.getW(i);
				expect(picture > 0 ? INSET_PICTURES[picture - 1] : undefined).toBe(s.inlay);
				pictures.add(s.inlay);
				// One that's whole is as pale as it was in its bed: nothing's burnt here.
				if (!p.whole) return;
				stoneTint(s, tint);
				expect(drawn.getX(i)).toBeCloseTo(tint.r, 4);
				expect(drawn.getY(i)).toBeCloseTo(tint.g, 4);
				expect(drawn.getZ(i)).toBeCloseTo(tint.b, 4);
			});
		}
		expect(damage.pieces.some((p) => !p.whole)).toBe(true);
		expect([...damage.stones.values()].some((s) => s.stage === STAGE.gone)).toBe(true);
		expect(seen).toEqual(new Set(["plaza", "flag", "kerb", "cover"]));
		expect(pictures).toEqual(new Set([undefined, ...INSET_PICTURES]));
	});
});
