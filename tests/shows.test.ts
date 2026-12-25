import { describe, expect, it } from "vitest";
import { Showing } from "../src/choosing";
import { type FighterDef, heroes } from "../src/content/fighters";
import { type ComboPath, comboPaths } from "../src/content/moves";
import { beatsFor, SHOWN_AT, SHOWS, type ShowId } from "../src/content/shows";
import { stageFor } from "../src/content/stage";
import { TrialRun } from "../src/progress/trial";
import type { SimEvent } from "../src/sim/events";
import type { ActionKind } from "../src/sim/fighter";
import { Sim } from "../src/sim/sim";
import { moveListHtml } from "../src/ui/hud";
import { WHOLE_ROUNDS } from "./support/limits";

/** "Show me", off the move list: whatever can be pressed there is done, by whoever's list it is, where it's shown. */

/** The strings of the move list: every one that no other goes on from. */
function listed(hero: FighterDef): ComboPath[] {
	const all = comboPaths(hero.moveset);
	return all.filter((p) => !all.some((q) => q !== p && q.inputs.startsWith(`${p.inputs} `)));
}

/** This is shown by this hero, on the next of them in the list, as the app has it. */
async function shown(hero: number, what: string) {
	const all = heroes();
	const me = all[hero] as FighterDef;
	const beats = beatsFor(what, me.moveset);
	if (!beats) throw new Error(`nothing shows ${what}`);
	const sim = await Sim.create({
		arena: stageFor(SHOWN_AT),
		fighters: [me, all[(hero + 1) % all.length] as FighterDef],
		seed: 8,
		rules: { freeSuper: true, noKoBefore: Number.MAX_SAFE_INTEGER, harmlessFire: true, damageScale: 0.6 },
	});
	const show = new Showing(sim, beats);
	const did = new Set<ActionKind>();
	const events: SimEvent[] = [];
	const path = comboPaths(me.moveset).find((p) => p.inputs === what);
	const run = path ? new TrialRun(path, 0, true) : null;
	let ticks = 0;
	// (And a second after, for what's still in the air.)
	for (let after = 0; after < 60 && ticks < 60 * 20; ticks++) {
		show.step();
		const news = sim.drainEvents();
		run?.watch(news);
		events.push(...news);
		did.add(sim.fighters[0].action.kind);
		if (show.over) after++;
	}
	const out = { over: show.over, ticks, did, events, whole: run?.done ?? null, ko: sim.fighters.some((f) => f.koed) };
	sim.dispose();
	return out;
}

/** What's to be seen of each that isn't a string: whoever's showing it in the middle of this, or this happening. */
const SEEN: Record<ShowId, { did?: ActionKind; event?: SimEvent["type"] }> = {
	throw: { did: "throw" },
	takedown: { did: "takedown" },
	hurl: { did: "throw" },
	headbutt: { did: "headbutt" },
	ownFinish: { event: "finish" },
	drive: { did: "drive" },
	superHurl: { event: "superHurl" },
	plummet: { did: "plummet" },
	pounce: { did: "pounceMount" },
	legSmash: { did: "legSmash" },
	throwIt: { event: "propThrow" },
	parry: { event: "parry" },
	duck: { event: "slip" },
	clash: { event: "clash" },
	charge: { event: "chargeRelease" },
	tear: { did: "tear" },
	power: { event: "clapStart" },
	dash: { did: "dash" },
	sprint: { did: "attack" },
	glide: { did: "attack" },
	wallRun: { did: "attack" },
	springboard: { event: "springboard" },
	stomp: { event: "stompImpact" },
};

describe("Show me, off the move list", () => {
	for (const [i, hero] of heroes().entries()) {
		it(`has every string of ${hero.name}'s landed whole`, { timeout: WHOLE_ROUNDS }, async () => {
			for (const { inputs } of listed(hero)) {
				const { over, ticks, whole, ko } = await shown(i, inputs);
				expect([over, whole, ko], inputs).toEqual([true, true, false]);
				// (With nobody kept waiting for it: seconds, the one after it included.)
				expect(ticks, inputs).toBeLessThan(60 * 8);
			}
		});

		it(`has the rest of ${hero.name}'s done: grabs, powers and getting about`, { timeout: WHOLE_ROUNDS }, async () => {
			for (const [what, { did, event }] of Object.entries(SEEN)) {
				const out = await shown(i, what);
				expect([out.over, out.ko], what).toEqual([true, false]);
				if (did) expect(out.did, what).toContain(did);
				if (event) expect(new Set(out.events.map((e) => e.type)), what).toContain(event);
				expect(out.ticks, what).toBeLessThan(60 * 8);
			}
		});
	}

	it("is a button for all there is to show, and for nothing else, and none of it is there in a fight", () => {
		for (const hero of heroes()) {
			const list = moveListHtml(hero, true);
			const offered = [...list.matchAll(/data-do="showMove" data-arg="([^"]*)"/g)].map((m) => m[1] as string);
			const due = [...listed(hero).map((p) => p.inputs), ...Object.keys(SHOWS)];
			expect(offered.sort(), hero.name).toEqual(due.sort());
			for (const what of offered) expect(beatsFor(what, hero.moveset), `${hero.name}: ${what}`).not.toBeNull();
			expect(moveListHtml(hero)).not.toContain("<button");
		}
		expect(beatsFor("P P P P P P", heroes()[0].moveset)).toBeNull();
	});
});
