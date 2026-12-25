import * as THREE from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import { LOOK_NAMES, lookNamed } from "../src/content/looks";
import { headShell } from "../src/render/heroShapes";
import { LOOKS, look, muted, useLook } from "../src/render/look";

describe("looks", () => {
	afterEach(() => useLook("gritty"));

	it("gives every look every setting", () => {
		const keys = (o: object): string[] =>
			Object.entries(o)
				.flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? keys(v).map((s) => `${k}.${s}`) : [k]))
				.sort();
		const want = keys(LOOKS.gritty).filter((k) => !k.startsWith("grade"));
		for (const name of LOOK_NAMES) {
			expect(LOOKS[name].name).toBe(name);
			expect(keys(LOOKS[name]).filter((k) => !k.startsWith("grade"))).toEqual(want);
		}
	});

	it("is gritty unless told otherwise, and takes only names it has", () => {
		expect(look().name).toBe("gritty");
		expect(lookNamed("comic")).toBe("comic");
		expect(lookNamed("gritty")).toBe("gritty");
		expect(lookNamed("noir")).toBeNull();
		expect(lookNamed(null)).toBeNull();
		useLook("comic");
		expect(look().name).toBe("comic");
	});

	it("leaves the comic look's colours as they were, and mutes them in the gritty one", () => {
		useLook("comic");
		for (const c of [0xff0000, 0x1f8f8c, 0xf2b632]) expect(muted(c)).toBe(c);
		useLook("gritty");
		const red = muted(0xff0000);
		const r = (red >> 16) & 255;
		const g = (red >> 8) & 255;
		// Duller (some of the other channels come in) and darker.
		expect(r).toBeLessThan(255);
		expect(g).toBeGreaterThan(0);
		// A grey stays a grey.
		const grey = muted(0x808080);
		expect((grey >> 16) & 255).toBe(grey & 255);
	});

	it("closes the comic look's cowls and hood at the back, where the camera is, with the jaw or the face bare in front", () => {
		// Whether there's cloth so far round from straight ahead and so far up (degrees), seen from outside.
		const over = (hood: boolean) => {
			const shell = new THREE.Mesh(headShell(1, hood), new THREE.MeshBasicMaterial());
			const ray = new THREE.Raycaster();
			return (round: number, up: number) => {
				const [a, b] = [(round * Math.PI) / 180, (up * Math.PI) / 180];
				const from = new THREE.Vector3(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b));
				ray.set(from.clone().multiplyScalar(3), from.clone().negate());
				ray.far = 2.5;
				return ray.intersectObject(shell).length > 0;
			};
		};
		const [cowl, hood] = [over(false), over(true)];
		for (let round = 82; round <= 278; round += 14)
			for (let up = -82; up <= 82; up += 12) {
				expect(cowl(round, up), `the cowl at ${round}, ${up}`).toBe(true);
				expect(hood(round, up), `the hood at ${round}, ${up}`).toBe(true);
			}
		for (const round of [-50, 3, 50]) {
			expect(cowl(round, -30)).toBe(false);
			expect(cowl(round, 12)).toBe(true);
		}
		expect(hood(3, -3)).toBe(false);
	});

	it("keeps the comic look's overlays and the gritty look's restraint", () => {
		expect(LOOKS.comic.overlays).toEqual({
			words: true,
			impactFrame: true,
			stunStars: true,
			numbers: "comic",
			bursts: "comic",
			bodyFlash: 0.9,
			bodyFlashColor: 0xffffff,
			hitDarken: 0,
		});
		expect(LOOKS.comic.grade).toBeNull();
		expect(LOOKS.gritty.overlays.words).toBe(false);
		expect(LOOKS.gritty.outlines).toBe(false);
		expect(LOOKS.gritty.grade).not.toBeNull();
	});
});
