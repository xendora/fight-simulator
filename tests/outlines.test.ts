import { describe, expect, it } from "vitest";
import { heroes } from "../src/content/fighters";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { OUTLINES } from "../src/content/outlines";
import { SIGHTS, seenAs } from "../src/content/sight";
import { SUITS, wearing, wornApart } from "../src/content/suits";

/**
 * The line round each of the two of them is there to tell them apart by, however somebody sees colour. How far apart
 * two colours are is worked out as they're seen (CIEDE2000), after what each kind of colour blindness makes of them
 * at its strongest (see src/content/sight.ts).
 */

type Three = readonly [number, number, number];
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

describe("a line round each fighter, always the same two colours", () => {
	it("measures colours as they're published to", () => {
		// (Three of the pairs Sharma, Wu and Dalal give to check it by.)
		expect(apart([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 3);
		expect(apart([50, 2.49, -0.001], [50, -2.49, 0.0009])).toBeCloseTo(7.1792, 3);
		expect(apart([60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387])).toBeCloseTo(1.2644, 3);
	});

	it.each(Object.entries(SIGHTS))("are far apart to somebody who sees %s", (_name, sight) => {
		const [one, two] = OUTLINES.colours;
		expect(apart(seenAs(sight, one), seenAs(sight, two))).toBeGreaterThan(40);
	});

	it("as they have to be: a good many suits are too near an opponent's to be told by", () => {
		// (Every hero in each of their suits against every other hero and everyone on the ladder.)
		const colour = (look: { primary: number; gritty?: { primary: number } }) => look.gritty?.primary ?? look.primary;
		const foes = [...heroes(), ...ROSTER.map((o) => opponentDef(o))];
		const near = Object.values(SIGHTS).map((sight) => {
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

	it("and two people who have both chosen the same hero aren't in the same suit, whatever the first has on", () => {
		// (By what most of the body is, bright and as they're drawn. To somebody who can't tell all colours apart, some heroes haven't
		// two suits that differ enough: then it's as good as the best of them.)
		for (const hero of heroes())
			for (const suit of SUITS.filter((s) => s.hero === hero.name)) {
				const first = wearing(hero, suit);
				const second = wornApart(first, hero);
				expect({ ...second, look: undefined }).toEqual({ ...hero, look: undefined });
				const colours = ({ look }: typeof first) => [look.primary, look.gritty?.primary ?? look.primary];
				const between = (other: typeof first, sights: (typeof SIGHTS)[string][]) =>
					Math.min(
						...sights.flatMap((sight) =>
							colours(first).map((c, i) => apart(seenAs(sight, c), seenAs(sight, colours(other)[i] ?? c))),
						),
					);
				const all = Object.values(SIGHTS);
				const best = Math.max(...SUITS.filter((s) => s.hero === hero.name).map((s) => between(wearing(hero, s), all)));
				expect(between(second, all), `${hero.name}, ${suit.id}`).toBeGreaterThan(best * 0.75);
				expect(between(second, [SIGHTS["every colour"] as (typeof SIGHTS)[string]]), suit.id).toBeGreaterThan(12);
			}
	});

	it("are light enough to be seen on a dark street, and neither is much the lighter", () => {
		const every = SIGHTS["every colour"] as (typeof SIGHTS)[string];
		const light = OUTLINES.colours.map((c) => seenAs(every, c)[0]) as [number, number];
		expect(Math.min(...light)).toBeGreaterThan(60);
		expect(Math.abs(light[0] - light[1])).toBeLessThan(15);
	});
});
