import { describe, expect, it } from "vitest";
import { heroes, KNOCKOUT_SMEAR, type Smear } from "../src/content/fighters";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { SUITS, wearing } from "../src/content/suits";

/** What smears off a heavy blow says whose it was: everyone's three colours have to look good, and be their own. */

const channels = (hex: number) =>
	[(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => v / 255) as [number, number, number];
/** Its hue in degrees, and how strong that is (0: a grey, 1: as strong as there is). */
const hue = (hex: number) => {
	const [r, g, b] = channels(hex);
	const most = Math.max(r, g, b);
	const range = most - Math.min(r, g, b);
	if (range === 0) return { h: 0, s: 0 };
	const h = most === r ? ((g - b) / range + 6) % 6 : most === g ? (b - r) / range + 2 : (r - g) / range + 4;
	return { h: h * 60, s: range / most };
};
const turn = (a: number, b: number) => {
	const d = Math.abs(hue(a).h - hue(b).h) % 360;
	return Math.min(d, 360 - d);
};
const pale = (hex: number) => hue(hex).s < 0.35;
const apart = (a: number, b: number) => {
	const [p, q] = [channels(a), channels(b)];
	return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

const all = heroes();
const heroNamed = (name: string) => all.find((h) => h.name === name) ?? all[0];
const dressed = SUITS.filter((s) => s.colors).map((s) => ({
	name: `${s.hero}, ${s.name}`,
	hero: s.hero,
	smear: wearing(heroNamed(s.hero), s).look.smear,
}));
const foes = ROSTER.map((o) => ({ name: o.name, smear: opponentDef(o).look.smear }));
const everyone: { name: string; smear: Smear }[] = [
	...all.map((h) => ({ name: h.name, smear: h.look.smear })),
	...foes,
	...dressed,
	{ name: "a knockout", smear: KNOCKOUT_SMEAR },
];

describe("the colours that smear off a heavy blow", () => {
	it("the first melts into the third, never through mud: they're neighbours, or one's pale", () => {
		for (const { name, smear } of everyone)
			expect(turn(smear.on, smear.into) <= 65 || pale(smear.on) || pale(smear.into), name).toBe(true);
	});

	it("the one behind is told from the one ahead", () => {
		for (const { name, smear } of everyone) expect(apart(smear.on, smear.back), name).toBeGreaterThan(0.4);
	});

	it("show against a dark street", () => {
		for (const { name, smear } of everyone)
			for (const c of [smear.on, smear.back, smear.into]) expect(Math.max(...channels(c)), name).toBeGreaterThan(0.6);
	});

	it("are everyone's own: no two opponents' alike, nor like a hero's, and nobody has a knockout's", () => {
		const alike = (a: Smear, b: Smear) =>
			apart(a.on, b.on) < 0.3 && apart(a.back, b.back) < 0.3 && apart(a.into, b.into) < 0.3;
		for (const [i, a] of everyone.entries())
			for (const b of everyone.slice(i + 1)) expect(alike(a.smear, b.smear), `${a.name} and ${b.name}`).toBe(false);
	});

	it("a suit's are never taken for another hero's, who may be the one it's fighting", () => {
		for (const s of dressed)
			for (const other of all.filter((h) => h.name !== s.hero))
				expect(apart(s.smear.on, other.look.smear.on), `${s.name} and ${other.name}`).toBeGreaterThan(0.35);
	});

	it("nor is one hero's taken for another's", () => {
		for (const [i, a] of all.entries())
			for (const b of all.slice(i + 1))
				expect(apart(a.look.smear.on, b.look.smear.on), `${a.name} and ${b.name}`).toBeGreaterThan(0.35);
	});
});
