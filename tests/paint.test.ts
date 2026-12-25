import * as THREE from "three/webgpu";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GEAR_NAMES, gearPainting } from "../src/content/gear";
import { LOOK_NAMES } from "../src/content/looks";
import { CATALOGUE } from "../src/paint/catalogue";
import type { Done, Order } from "../src/paint/easel";
import { carried, flipped, type Picture } from "../src/paint/picture";
import { colourOf, lightOf } from "../src/paint/walls";
import { textureOf } from "../src/render/pictures";

/** A picture of one texel, which says which it is. */
const dot = (n: number): Picture[] => [{ width: 1, height: 1, texels: new Uint8Array([n, n, n, 255]) }];

/** Workers that do as the test says. */
class StandIn {
	static all: StandIn[] = [];
	onmessage: ((e: { data: Done }) => void) | null = null;
	onerror: (() => void) | null = null;
	onmessageerror: (() => void) | null = null;
	asked: readonly string[] = [];
	tidies = false;
	constructor() {
		StandIn.all.push(this);
	}
	postMessage(order: Order): void {
		this.asked = order.names;
		this.tidies = order.tidy;
	}
	/** Hand back one of what it was asked for. */
	send(name: string, pictures: Picture[] | null, kept = false): void {
		this.onmessage?.({ data: { name, pictures, kept } });
	}
}

describe("the game's textures, painted before they're wanted", () => {
	/** The easel as a page first has it. */
	const easel = async () => {
		vi.resetModules();
		return import("../src/paint/easel");
	};

	beforeEach(() => {
		StandIn.all = [];
		vi.stubGlobal("Worker", StandIn);
		vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it("knows how to paint everything each look has painted ahead, and has each of them once", async () => {
		const { WANTED } = await easel();
		for (const look of LOOK_NAMES) {
			expect(new Set(WANTED[look]).size, look).toBe(WANTED[look].length);
			for (const name of WANTED[look]) expect(CATALOGUE.has(name), name).toBe(true);
		}
		// (And whatever's only wanted for some fights.)
		for (const name of GEAR_NAMES) expect(CATALOGUE.has(gearPainting(name)), name).toBe(true);
	});

	it("deals the painting out, and hands each picture over once", async () => {
		const { paintAhead, paintingsReady, painted, paintedBy } = await easel();
		paintAhead("gritty", ["a", "b", "c", "d"]);
		expect(StandIn.all.map((w) => w.asked)).toEqual([["a", "d"], ["b"], ["c"]]);
		// (One of them clears out what other builds left.)
		expect(StandIn.all.filter((w) => w.tidies)).toHaveLength(1);
		const [first, second, third] = StandIn.all as [StandIn, StandIn, StandIn];
		const shares: number[] = [];
		let ready = false;
		const all = paintingsReady((s) => shares.push(s)).then(() => {
			ready = true;
		});
		first.send("a", dot(1));
		second.send("b", dot(2), true);
		third.send("c", dot(3));
		await Promise.resolve();
		expect(ready).toBe(false);
		first.send("d", dot(4));
		await all;
		expect(shares).toEqual([0, 0.25, 0.5, 0.75, 1]);
		const here = vi.fn(() => dot(9));
		expect(painted("b", here)).toEqual(dot(2));
		expect(painted("d", here)).toEqual(dot(4));
		expect(here).not.toHaveBeenCalled();
		// Asked for again, it's painted: whoever had it keeps it.
		expect(painted("b", here)).toEqual(dot(9));
		expect(paintedBy).toEqual({ ahead: ["a", "c", "d"], kept: ["b"], here: ["b"], soon: [] });
	});

	it("paints for itself what a worker can't, or never sends, and waits for none that has gone", async () => {
		const { paintAhead, paintingsReady, painted } = await easel();
		paintAhead("gritty", ["a", "b", "c", "d"]);
		const [first, second, third] = StandIn.all as [StandIn, StandIn, StandIn];
		const all = paintingsReady();
		// One dies with its work half done, one can't do what it was asked, one does.
		first.send("a", dot(1));
		first.onerror?.();
		second.send("b", null);
		third.send("c", dot(3));
		await all;
		expect(["a", "b", "c", "d"].map((name) => painted(name, () => dot(9))[0]?.texels)).toEqual(
			[1, 9, 3, 9].map((n) => dot(n)[0]?.texels),
		);
	});

	it("gives up on one that says nothing, and has no use for what comes after that", async () => {
		vi.useFakeTimers();
		const { paintAhead, paintingsReady, painted, paintedBy } = await easel();
		paintAhead("gritty", ["a", "b"]);
		const [first, second] = StandIn.all as [StandIn, StandIn];
		let ready = false;
		paintingsReady().then(() => {
			ready = true;
		});
		await vi.advanceTimersByTimeAsync(15_000);
		first.send("a", dot(1));
		// (Something came: it's given as long again.)
		await vi.advanceTimersByTimeAsync(15_000);
		expect(ready).toBe(false);
		await vi.advanceTimersByTimeAsync(6_000);
		expect(ready).toBe(true);
		second.send("b", dot(2));
		expect(painted("b", () => dot(9))).toEqual(dot(9));
		expect(paintedBy.ahead).toEqual(["a"]);
	});

	it("has what's only wanted later on painted meanwhile, each of them once, and waits for it where it's wanted", async () => {
		const { paintSoon, paintedSoon, painted, paintedBy } = await easel();
		paintSoon(["x", "y"]);
		paintSoon(["y", "z"]);
		paintSoon(["x"]);
		// (Each lot goes to a worker of its own, in the order it was asked for; and none of them throws out what's kept.)
		expect(StandIn.all.map((w) => w.asked)).toEqual([["x", "y"], ["z"]]);
		expect(StandIn.all.some((w) => w.tidies)).toBe(false);
		const [first, second] = StandIn.all as [StandIn, StandIn];
		let ready = false;
		const both = paintedSoon(["x", "z"]).then(() => {
			ready = true;
		});
		first.send("x", dot(1));
		await new Promise((so) => setTimeout(so));
		expect(ready).toBe(false);
		second.send("z", dot(3), true);
		await both;
		const here = vi.fn(() => dot(9));
		expect([painted("x", here), painted("z", here)]).toEqual([dot(1), dot(3)]);
		expect(here).not.toHaveBeenCalled();
		// One that's wanted before it's there is painted then, and what comes after that is no use to anybody.
		expect(painted("y", here)).toEqual(dot(9));
		first.send("y", dot(2));
		expect(painted("y", here)).toEqual(dot(9));
		// Nobody has said it's wanted: it's asked for there and then, and waited for.
		const late = paintedSoon(["w"]);
		(StandIn.all[2] as StandIn).send("w", dot(4));
		await late;
		expect(painted("w", here)).toEqual(dot(4));
		expect(paintedBy).toEqual({ ahead: [], kept: [], here: ["y", "y"], soon: ["x", "z", "w"] });
	});

	it("doesn't wait for what won't come: a worker that dies, one that can't, or one that says nothing for too long", async () => {
		vi.useFakeTimers();
		const { paintedSoon, painted } = await easel();
		const dies = paintedSoon(["a", "b"]);
		const [first] = StandIn.all as [StandIn];
		first.send("a", null);
		first.onerror?.();
		await dies;
		let ready = false;
		const quiet = paintedSoon(["c"]).then(() => {
			ready = true;
		});
		await vi.advanceTimersByTimeAsync(19_000);
		expect(ready).toBe(false);
		await vi.advanceTimersByTimeAsync(2_000);
		await quiet;
		// (It's no use any more, if it comes at all.)
		(StandIn.all[1] as StandIn).send("c", dot(3));
		for (const name of ["a", "b", "c"]) expect(painted(name, () => dot(9))).toEqual(dot(9));
		// And with none of it to be had, it's painted as it's wanted.
		vi.stubGlobal("Worker", undefined);
		await paintedSoon(["d"]);
		expect(painted("d", () => dot(8))).toEqual(dot(8));
	});

	it("does without any workers, where there are none", async () => {
		vi.stubGlobal("Worker", undefined);
		const { paintAhead, paintingsReady, painted } = await easel();
		paintAhead("comic");
		await paintingsReady();
		expect(painted("walls brick", () => dot(9))).toEqual(dot(9));
	});

	it("carries a canvas as a texture has it, the bottom row first", () => {
		const rows = new Uint8ClampedArray([
			1, 1, 1, 255, 2, 2, 2, 255, 3, 3, 3, 255, 4, 4, 4, 255, 5, 5, 5, 255, 6, 6, 6, 255,
		]);
		expect([...flipped(rows, 2)].filter((_, i) => i % 4 === 0)).toEqual([5, 6, 3, 4, 1, 2]);
		const canvas = { getContext: () => ({ getImageData: () => ({ data: rows }) }) };
		const p = carried({ width: 2, height: 3, texels: canvas as unknown as OffscreenCanvas });
		expect(p.texels).toEqual(flipped(rows, 2));
		// What's bytes already is as it was.
		expect(carried(p)).toBe(p);
		const t = textureOf(p, { colours: true, repeats: true, anisotropy: 8 });
		expect([t.colorSpace, t.wrapS, t.wrapT, t.anisotropy, t.flipY]).toEqual([
			THREE.SRGBColorSpace,
			THREE.RepeatWrapping,
			THREE.RepeatWrapping,
			8,
			false,
		]);
	});

	it("mixes colours as light just as three.js does, which the painters do without", () => {
		for (let i = 0; i < 4000; i++) {
			const hex = (i * 2654435761) % 0x1000000;
			const k = (i % 23) / 16;
			const mine = colourOf(lightOf(hex).map((v) => v * k) as [number, number, number]);
			expect(mine).toBe(new THREE.Color(hex).multiplyScalar(k).getHex());
		}
	});
});
