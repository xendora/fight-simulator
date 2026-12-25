import * as THREE from "three/webgpu";
import { beforeAll, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { Blades } from "../src/render/blades";
import { ChargeGlow } from "../src/render/chargeGlow";
import { CONTACT } from "../src/render/contactShade";
import { FIGHTER } from "../src/render/fighterLight";
import { OVER_FIGHTERS } from "../src/render/heroRig";
import { Rain } from "../src/render/rain";
import { MOST_BUILDINGS } from "../src/render/roomLight";
import { Shockwaves } from "../src/render/shockwave";
import { SPLASH, Splashes } from "../src/render/splashes";
import { Trails } from "../src/render/trails";
import { asStreet, layMirror, MIRROR, STAND, TALL } from "../src/render/wetMirror";
import { standInCanvas } from "./support/canvas";

const city = cityArena();
beforeAll(standInCanvas);

describe("a wet street", () => {
	it("knows where the block's buildings are, for what isn't in the picture", () => {
		layMirror(city);
		const [stand, tall] = [STAND.array as THREE.Vector4[], TALL.array as number[]];
		expect(city.structures.length).toBeLessThanOrEqual(MOST_BUILDINGS);
		for (const [b, s] of city.structures.entries()) {
			const at = stand[b] as THREE.Vector4;
			expect([at.x, at.y, at.z, at.w], s.name).toEqual([s.center.x, s.center.z, s.size.x / 2, s.size.z / 2]);
			// (One that's open to the street is posts and a roof: there's no wall of it to be seen in the water.)
			expect(tall[b], s.name).toBe(s.open ? 0 : s.height);
		}
		// Places with no building in them have nothing standing there...
		for (let b = city.structures.length; b < MOST_BUILDINGS; b++) expect(tall[b]).toBe(0);
		// ...and the row beyond is outside the walls.
		expect(tall[MOST_BUILDINGS]).toBeGreaterThan(city.halfSize);
	});

	it("marks itself where the grade can't take it for a fighter, nor smoke for water, nor either for the other", () => {
		const m = asStreet(new THREE.MeshStandardNodeMaterial(), new THREE.Node("float") as never);
		expect(m.outputNode).toBeTruthy();
		// (Everything solid has an alpha of 1, but a fighter: a hundred, either way of nought. See `FIGHTER`.)
		expect(MIRROR.alpha).toBeGreaterThanOrEqual(0);
		expect(MIRROR.alpha).toBeLessThan(1);
		// What's see-through adds what it covers, 1 at the most: one thick puff of smoke, and there's no mirror behind it.
		expect(OVER_FIGHTERS.blendSrcAlpha).toBe(THREE.OneFactor);
		expect(OVER_FIGHTERS.blendDstAlpha).toBe(THREE.OneFactor);
		expect(MIRROR.alpha + 1).toBeGreaterThanOrEqual(1);
		// Over 1, it's what stands in front, and the dark of a corner isn't laid on that: up to any smoke there is, but short
		// of the very edge of a fighter, where one look in four finds them.
		expect(1 + 8).toBeLessThan(CONTACT.upTo);
		expect((FIGHTER + 3) / 4).toBeGreaterThan(CONTACT.upTo);
		expect(Math.exp(-CONTACT.hidden)).toBeLessThan(0.3);
	});

	it("is as wet behind a glow: light covers nothing, however big the card it's drawn on", () => {
		const shown = {
			"a charging fist": new ChargeGlow(0xff8040).group,
			"a clap's wave": new Shockwaves().group,
			"a blade's arc": new Blades().group,
			"a limb's smear": new Trails(2).group,
		};
		for (const [what, group] of Object.entries(shown)) {
			const through: THREE.Material[] = [];
			group.traverse((o) => {
				const m = (o as THREE.Mesh).material as THREE.Material | undefined;
				if (m?.transparent) through.push(m);
			});
			expect(through.length, what).toBeGreaterThan(0);
			for (const m of through) {
				expect(m.blending, what).toBe(THREE.CustomBlending);
				expect(m.blendDstAlpha, what).toBe(THREE.OneFactor);
				// (Only a smear of air covers anything: as much as it's seen.)
				const light = m.blendDst === THREE.OneFactor;
				expect(light, what).toBe(what !== "a limb's smear");
				expect(m.blendSrcAlpha, what).toBe(light ? THREE.ZeroFactor : THREE.OneFactor);
			}
		}
	});
});

describe("rain", () => {
	it("falls and lands only when the light has it, with fewer drops on a lower setting", () => {
		for (const wet of [new Rain(200), new Splashes(200)]) {
			expect(wet.mesh.visible).toBe(false);
			// The warm-up shows it once, whatever the weather.
			wet.warm(true);
			expect(wet.mesh.visible).toBe(true);
			wet.warm(false);
			expect(wet.mesh.visible).toBe(false);
			wet.set(1);
			expect(wet.mesh.visible).toBe(true);
			wet.setShare(0.35);
			expect(wet.mesh.geometry.drawRange.count).toBe(70 * 6);
			wet.setShare(1);
			expect(wet.mesh.geometry.drawRange.count).toBe(200 * 6);
			wet.set(0);
			expect(wet.mesh.visible).toBe(false);
		}
	});

	it("lands somewhere for no more than it's there: a splash is over before the next one starts", () => {
		expect(SPLASH.lasts).toBeLessThan(1);
		// Enough of them at any moment to be seen landing, all over the square they fall in.
		const eachSquareMetre = (SPLASH.count * SPLASH.lasts) / SPLASH.across ** 2;
		expect(eachSquareMetre).toBeGreaterThan(1.5);
		expect(eachSquareMetre).toBeLessThan(5);
	});
});
