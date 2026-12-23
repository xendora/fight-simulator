import { describe, expect, it } from "vitest";
import { heroes } from "../src/content/fighters";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { OUTLINES } from "../src/content/outlines";
import { SUITS, wearing } from "../src/content/suits";

/**
 * The line round each of the two of them is there to tell them apart by, however somebody sees colour. How far apart
 * two colours are is worked out as they're seen (CIEDE2000), after what each kind of colour blindness makes of them
 * (Machado, Oliveira and Fernandes, 2009, at its strongest).
 */

type Three = [number, number, number];
type Sight = readonly [Three, Three, Three];

const SIGHT: Record<string, Sight> = {
	"every colour": [
		[1, 0, 0],
		[0, 1, 0],
		[0, 0, 1],
	],
	"no red cones": [
		[0.152286, 1.052583, -0.204868],
		[0.114503, 0.786281, 0.099216],
		[-0.003882, -0.048116, 1.051998],
	],
	"no green cones": [
		[0.367322, 0.860646, -0.227968],
		[0.280085, 0.672501, 0.047413],
		[-0.01182, 0.04294, 0.968881],
	],
	"no blue cones": [
		[1.255528, -0.076749, -0.178779],
		[-0.078411, 0.930809, 0.147602],
		[0.004733, 0.691367, 0.3039],
	],
};

const times = (m: Sight, v: Three) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) as Three;
const linear = (hex: number) =>
	[16, 8, 0].map((by) => {
		const c = ((hex >> by) & 255) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	}) as Three;

/** A colour (linear RGB) as lightness, and how red and how yellow it is. */
function lab(rgb: Three): Three {
	const [x, y, z] = times(
		[
			[0.4124, 0.3576, 0.1805],
			[0.2126, 0.7152, 0.0722],
			[0.0193, 0.1192, 0.9505],
		],
		rgb.map((v) => Math.min(1, Math.max(0, v))) as Three,
	);
	const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
	const [fx, fy, fz] = [f(x / 0.95047), f(y), f(z / 1.08883)];
	return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** CIEDE2000: about 2 can just be seen side by side, and 12 is the least two fighters should be. */
function apart(p: Three, q: Three): number {
	const [l1, a1, b1] = p;
	const [l2, a2, b2] = q;
	const mean = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
	const g = 0.5 * (1 - Math.sqrt(mean ** 7 / (mean ** 7 + 25 ** 7)));
	const [r1, r2] = [a1 * (1 + g), a2 * (1 + g)];
	const [c1, c2] = [Math.hypot(r1, b1), Math.hypot(r2, b2)];
	const hue = (a: number, b: number) => (a === 0 && b === 0 ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360);
	const [h1, h2] = [hue(r1, b1), hue(r2, b2)];
	let turn = h2 - h1;
	if (c1 * c2 === 0) turn = 0;
	else if (turn > 180) turn -= 360;
	else if (turn < -180) turn += 360;
	const c = (c1 + c2) / 2;
	const h = c1 * c2 === 0 ? h1 + h2 : (h1 + turn / 2 + 360) % 360;
	const t =
		1 -
		0.17 * Math.cos(rad(h - 30)) +
		0.24 * Math.cos(rad(2 * h)) +
		0.32 * Math.cos(rad(3 * h + 6)) -
		0.2 * Math.cos(rad(4 * h - 63));
	const l = ((l1 + l2) / 2 - 50) ** 2;
	const dl = (l2 - l1) / (1 + (0.015 * l) / Math.sqrt(20 + l));
	const dc = (c2 - c1) / (1 + 0.045 * c);
	const dh = (2 * Math.sqrt(c1 * c2) * Math.sin(rad(turn / 2))) / (1 + 0.015 * c * t);
	const twist = -2 * Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7)) * Math.sin(rad(60 * Math.exp(-(((h - 275) / 25) ** 2))));
	return Math.sqrt(dl * dl + dc * dc + dh * dh + twist * dc * dh);
}

const seenAs = (sight: Sight, hex: number) => lab(times(sight, linear(hex)));

describe("a line round each fighter, always the same two colours", () => {
	it("measures colours as they're published to", () => {
		// (Three of the pairs Sharma, Wu and Dalal give to check it by.)
		expect(apart([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 3);
		expect(apart([50, 2.49, -0.001], [50, -2.49, 0.0009])).toBeCloseTo(7.1792, 3);
		expect(apart([60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387])).toBeCloseTo(1.2644, 3);
	});

	it.each(Object.entries(SIGHT))("are far apart to somebody who sees %s", (_name, sight) => {
		const [one, two] = OUTLINES.colours;
		expect(apart(seenAs(sight, one), seenAs(sight, two))).toBeGreaterThan(40);
	});

	it("as they have to be: a good many suits are too near an opponent's to be told by", () => {
		// (Every hero in each of their suits against every other hero and everyone on the ladder.)
		const colour = (look: { primary: number; gritty?: { primary: number } }) => look.gritty?.primary ?? look.primary;
		const foes = [...heroes(), ...ROSTER.map((o) => opponentDef(o))];
		const near = Object.values(SIGHT).map((sight) => {
			let n = 0;
			for (const hero of heroes())
				for (const suit of [undefined, ...SUITS.filter((s) => s.hero === hero.name)])
					for (const foe of foes) {
						if (foe.name === hero.name) continue;
						const [a, b] = [colour(wearing(hero, suit).look), colour(foe.look)];
						if (apart(seenAs(sight, a), seenAs(sight, b)) < 12) n++;
					}
			return n;
		});
		expect(Math.min(...near)).toBeGreaterThan(0);
	});

	it("are light enough to be seen on a dark street, and neither is much the lighter", () => {
		const light = OUTLINES.colours.map((c) => lab(linear(c))[0]) as [number, number];
		expect(Math.min(...light)).toBeGreaterThan(60);
		expect(Math.abs(light[0] - light[1])).toBeLessThan(15);
	});
});
