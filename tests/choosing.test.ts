import { beforeAll, describe, expect, it } from "vitest";
import type { App } from "../src/app";
import { Choosing, sameStanding } from "../src/choosing";
import { testArena } from "../src/content/arena";
import { marks, PICKED, theStage } from "../src/content/choosing";
import { DAMAGE } from "../src/content/damage";
import { type FighterDef, heroes } from "../src/content/fighters";
import { comboPaths, MOVES } from "../src/content/moves";
import { stageFor } from "../src/content/stage";
import { suitsFor } from "../src/content/suits";
import { PLAIN_TERMS } from "../src/content/terms";
import type { Keeper } from "../src/progress/keeper";
import { blankProfile, nextSuit } from "../src/progress/profile";
import { stageEye, stageShot } from "../src/render/stageCamera";
import { centreOffset } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { CARDS, type Chosen, heroCard, whoStands } from "../src/ui/selectScreen";
import { citySight } from "./support/camera";
import { WHOLE_ROUNDS } from "./support/limits";

/** Choosing a fighter: who stands in the street beside the select screen, what they do as they're picked, and what their cards say. */

/** The stage, with this hero on it and the next of them behind. */
async function stage(hero: number) {
	const all = heroes();
	const arena = stageFor(theStage());
	const fighters: [FighterDef, FighterDef] = [all[hero] as FighterDef, all[(hero + 1) % all.length] as FighterDef];
	const sim = await Sim.create({ arena, fighters, rules: { harmlessFire: true } });
	return { arena, sim, on: new Choosing(sim) };
}

/** Where a point is in the picture taken from there: across and up, from its middle to its edges. */
function inPicture(p: Vec3, shot: ReturnType<typeof stageShot>, shape: number) {
	const { eye, look, fov } = shot;
	const [s, c, st, ct] = [Math.sin(look.turn), Math.cos(look.turn), Math.sin(look.tilt), Math.cos(look.tilt)];
	const [dx, dy, dz] = [p.x - eye.x, p.y - eye.y, p.z - eye.z];
	const along = dx * s * ct + dy * st + dz * c * ct;
	const tall = Math.tan((fov * Math.PI) / 360);
	return {
		x: (-dx * c + dz * s) / along / (tall * shape),
		y: (-dx * s * st + dy * ct - dz * c * st) / along / tall,
	};
}

/** Their feet and the top of their head. */
function ends(sim: Sim): [Vec3, Vec3] {
	const [{ pos, def }] = sim.fighters;
	return [
		{ x: pos.x, y: pos.y, z: pos.z },
		{ x: pos.x, y: pos.y + 2 * centreOffset(def) + 0.1, z: pos.z },
	];
}

describe("whoever's being chosen", () => {
	for (const [i, { name, moveset }] of heroes().entries()) {
		it(`${name} stands there, and picked, throws the hardest blow there is and is back on the mark`, async () => {
			const { sim, on } = await stage(i);
			const [mark, theirs] = marks();
			const [me, them] = sim.fighters;
			for (let t = 0; t < 90; t++) on.step();
			expect(on.thrown).toBe(false);
			expect(me.action.kind).toBe("free");
			on.pick();
			const threw = new Set<string>();
			let ticks = 0;
			for (; ticks < 300 && !on.thrown; ticks++) {
				on.step();
				if (me.action.kind === "attack" && me.action.move) threw.add(me.action.move);
				// (They're looked at from the front all the while, whatever it is that they're doing.)
				expect(me.facing).toBe(mark.facing);
				expect(them.facing).toBe(theirs.facing);
			}
			expect([...threw]).toEqual([PICKED[moveset].move]);
			// (In a second or so, and no further from it than half a foot's length.)
			expect(ticks).toBeLessThan(90);
			for (let t = 0; t < 30; t++) on.step();
			expect(Math.hypot(me.pos.x - mark.x, me.pos.z - mark.z)).toBeLessThan(0.12);
			// It lands on nobody, and whoever they'd meet hasn't stirred.
			expect(Math.hypot(them.pos.x - theirs.x, them.pos.z - theirs.z)).toBeLessThan(0.02);
			expect([me.hp, them.hp]).toEqual([me.def.maxHp, them.def.maxHp]);
			sim.dispose();
		});

		it(`${name} is over half the picture's height, and all in it, whatever the shape of what's left of the window`, async () => {
			const { arena, sim, on } = await stage(i);
			const sight = citySight(arena, sim);
			// (Beside the screen in a wide window and in a phone's; over it, with the window on its end.)
			for (const shape of [704 / 720, 1280 / 1080, 470 / 390, 390 / 354]) {
				for (let t = 0; t < 10; t++) on.step();
				const still = ends(sim);
				const shot = stageShot(...still, shape);
				const [feet, top] = still.map((p) => inPicture(p, shot, shape).y) as [number, number];
				expect((top - feet) / 2, `at ${shape}`).toBeGreaterThan(0.5);
				// Nothing of the street's in front of either of them.
				for (const { x, z } of marks())
					for (const y of [0.3, 1, 1.7]) expect(sight(stageEye(shape), { x, y, z })).toBe(1);
				on.pick();
				on.thrown = false;
				while (!on.thrown) {
					on.step();
					const now = ends(sim);
					const shot = stageShot(...now, shape);
					for (const p of now) {
						const at = inPicture(p, shot, shape);
						expect(Math.max(Math.abs(at.x), Math.abs(at.y)), `at ${shape}`).toBeLessThan(1);
					}
				}
			}
			sim.dispose();
		});
	}
});

describe("the select screen", () => {
	const app = { heroDef: (i: number) => heroes()[i] ?? heroes()[0], lightOn: () => "rain" } as unknown as App;
	const profile = blankProfile();
	const suitOf = (name: string) => suitsFor(name).find((s) => s.id === profile.suits[name]) ?? suitsFor(name)[0];
	const keeper = { profile, suitOf } as unknown as Keeper;
	const chosen: Chosen = { hero: 0, against: null, level: "normal", terms: PLAIN_TERMS };

	it("shows whoever's chosen, but for what they've come to, locked or not", () => {
		const plain = whoStands(app, keeper, chosen, null);
		expect(plain).toMatchObject({ hero: 0, against: null, light: "rain" });
		expect(plain.suit?.id).toBe(suitsFor("Kestrel")[0]?.id);
		// A suit that's nowhere near earned, on whoever it's for.
		const halo = whoStands(app, keeper, chosen, { what: "suit", arg: "kestrel-halo" });
		expect(halo).toMatchObject({ hero: 0, suit: { id: "kestrel-halo" } });
		expect(sameStanding(plain, halo)).toBe(false);
		// Another hero, in their own; and somebody to meet, a hero or by name.
		expect(whoStands(app, keeper, chosen, { what: "hero", arg: "2" })).toMatchObject({
			hero: 2,
			suit: { hero: "Vesper" },
		});
		expect(whoStands(app, keeper, chosen, { what: "against", arg: "2" })).toMatchObject({ hero: 0, against: 2 });
		expect(whoStands(app, keeper, chosen, { what: "against", arg: "heron" }).against).toBe("heron");
		// (Come to the very hero they were to meet, it's somebody else behind them.)
		expect(whoStands(app, keeper, { ...chosen, against: 1 }, { what: "hero", arg: "1" }).against).toBeNull();
	});

	it("says which suit they're nearest to, of this hero's as of anybody's", () => {
		for (const { name } of heroes()) expect(nextSuit(blankProfile(), name)?.hero).toBe(name);
		expect(nextSuit(blankProfile())).toBeDefined();
	});

	it("names the hardest blow each of them has, with what to press for it, and that's what they throw", () => {
		for (const def of heroes()) {
			const { move } = PICKED[def.moveset];
			expect([MOVES[move].only, MOVES[move].damage], def.name).toEqual([def.moveset, DAMAGE.heaviest]);
			const card = heroCard(def);
			expect(card).toContain(MOVES[move].technique ?? MOVES[move].name);
			expect(card).toMatch(/<span class="keys">[^<]*[JK]/);
			expect(comboPaths(def.moveset).some((p) => p.context === "ground" && p.moves.at(-1) === move)).toBe(true);
		}
	});

	describe("has bars that go by what they can do", () => {
		const all = heroes();
		let reach: number[] = [];
		beforeAll(async () => {
			reach = [];
			for (const def of all) reach.push(await reachOf(def));
		}, WHOLE_ROUNDS);

		/** How heavy a blow of theirs is, over all there is to press on the ground: it stops them both dead for this long (ticks). */
		const power = (def: FighterDef) => {
			const paths = comboPaths(def.moveset).filter((p) => p.context === "ground");
			const strikes = [...new Set(paths.flatMap((p) => p.moves))];
			return strikes.reduce((sum, id) => sum + MOVES[id].hitStop, 0) / strikes.length;
		};
		for (const [bar, of, much] of [
			["speed", (def: FighterDef) => def.runSpeed, 0.03],
			["power", power, 0.03],
			["health", (def: FighterDef) => def.maxHp, 0.01],
			["reach", (def: FighterDef) => reach[all.indexOf(def)] ?? 0, 0.05],
		] as const)
			it(`${bar}: whoever has more of it has the longer bar`, () => {
				for (const a of all)
					for (const b of all) {
						const [has, had] = [CARDS[a.name]?.[bar] ?? 0, CARDS[b.name]?.[bar] ?? 0];
						const more = of(a) / of(b) - 1;
						// (A little more isn't worth a word; and nobody's bar is the longer for less of it.)
						if (more > much) expect(has, `${a.name} against ${b.name}, ${more}`).toBeGreaterThanOrEqual(had);
						if (has > had) expect(more, `${a.name} against ${b.name}`).toBeGreaterThan(0);
					}
			});
	});
});

/** From how far off the six blows anybody has first land on somebody who only stands there (m, on average). */
async function reachOf(def: FighterDef): Promise<number> {
	const lands = async (gap: number, stick: number, button: number) => {
		const spawns = [
			{ x: -gap / 2, y: 0, z: 0 },
			{ x: gap / 2, y: 0, z: 0 },
		] as [Vec3, Vec3];
		const sim = await Sim.create({ arena: { ...testArena(), spawns }, fighters: [def, heroes()[0]] });
		let hit = false;
		for (let t = 0; t < 50 && !hit; t++) {
			sim.step([t === 5 || t === 6 ? makeInput(stick, 0, button) : NEUTRAL, NEUTRAL]);
			hit = sim.drainEvents().some((e) => e.type === "hit" && e.attacker === 0);
		}
		sim.dispose();
		return hit;
	};
	const furthest: number[] = [];
	for (const button of [Button.Punch, Button.Kick])
		for (const stick of [0, 1, -1]) {
			let [near, far] = [1.2, 5];
			while (far - near > 0.05) {
				const gap = (near + far) / 2;
				if (await lands(gap, stick, button)) near = gap;
				else far = gap;
			}
			furthest.push(near);
		}
	return furthest.reduce((a, b) => a + b) / furthest.length;
}
