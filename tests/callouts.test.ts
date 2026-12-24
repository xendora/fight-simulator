import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { DAMAGE } from "../src/content/damage";
import { MOVES, type MoveId } from "../src/content/moves";
import { type PropKind, PUNT, SHIELD, SLING } from "../src/content/props";
import type { SimEvent } from "../src/sim/events";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";
import { CALLS, type Call, Callouts, callsOf, staleCall } from "../src/ui/callouts";
import { PLAYERS } from "../src/ui/seats";

/** What the HUD calls out: long enough to be read, on the side of whoever did it, and said to whoever's playing. */

const call = (text: string, rank = 1, side: 0 | 1 | null = 0, sub?: string): Call => ({
	side,
	text,
	rank,
	color: 0,
	sub,
});
const TICK = 1 / 60;

describe("which call-outs are up", () => {
	/** A side's, by their places. */
	const up = (c: Callouts, side: 0 | 1 = 0) => c.up[side].map((r) => r?.call.text ?? "");
	const run = (c: Callouts, seconds: number) => {
		for (let i = 0; i < Math.round(seconds * 60); i++) c.update(TICK);
	};

	it("each is up long enough to be read, however many there are, and never more than there's room for", () => {
		const c = new Callouts();
		const rng = new Rng(5);
		const since = new Map<number, number>();
		const upFor: number[] = [];
		let said = 0;
		for (let tick = 0; tick < 60 * 120; tick++) {
			if (rng.next() < 0.12) c.say(call(`${said++}`, 1 + Math.floor(rng.next() * 3), rng.next() < 0.5 ? 0 : 1));
			c.update(TICK);
			const now = c.up.flatMap((side) => {
				expect(side.length).toBe(CALLS.rows);
				return side.flatMap((r) => (r ? [r.id] : []));
			});
			for (const id of now) if (!since.has(id)) since.set(id, tick);
			for (const [id, from] of since) {
				if (now.includes(id)) continue;
				upFor.push((tick - from) * TICK);
				since.delete(id);
			}
		}
		expect(upFor.length).toBeGreaterThan(100);
		expect(Math.min(...upFor)).toBeGreaterThanOrEqual(CALLS.least - 2 * TICK);
	});

	it("with no room, what matters least makes way for what matters more, and the other stays where it is", () => {
		const c = new Callouts();
		c.say(call("Ducked", 1));
		c.say(call("Parry", 2));
		c.say(call("Counter", 3));
		// (They've only just come up: it waits till one has had its time.)
		expect(up(c)).toEqual(["Ducked", "Parry"]);
		run(c, CALLS.least - 0.1);
		c.say(call("Guard break", 3));
		run(c, 0.2);
		expect(up(c)).toEqual(["Guard break", "Parry"]);
	});

	it("with buttons on the screen there's room for one on that side: one after another, and as many as ever on the other", () => {
		const c = new Callouts();
		c.room = [2, 1];
		for (const side of [0, 1] as const) for (const text of ["Ducked", "Dodged"]) c.say(call(text, 1, side));
		expect([up(c, 0), up(c, 1)]).toEqual([
			["Ducked", "Dodged"],
			["Ducked", ""],
		]);
		// (What matters more takes the one place there is, once that's been up long enough to be read.)
		run(c, CALLS.least - 0.1);
		c.say(call("Counter", 3, 1));
		expect(up(c, 1)).toEqual(["Ducked", ""]);
		run(c, 0.2);
		expect(up(c, 1)).toEqual(["Counter", ""]);
		c.room = [2, 2];
		c.say(call("Parry", 2, 1));
		expect(up(c, 1)).toEqual(["Counter", "Parry"]);
	});

	it("one there's no room for waits a moment for some, and is then let go", () => {
		const c = new Callouts();
		c.say(call("Counter", 3));
		c.say(call("Broke free", 3));
		run(c, CALLS.stays - CALLS.waits / 2);
		c.say(call("Springboard", 1));
		expect(up(c)).toEqual(["Counter", "Broke free"]);
		run(c, CALLS.waits / 2 + 0.05);
		expect(up(c)).toEqual(["Springboard", ""]);
		const late = new Callouts();
		late.say(call("Counter", 3));
		late.say(call("Broke free", 3));
		late.say(call("Springboard", 1));
		run(late, CALLS.stays + 0.1);
		expect(up(late)).toEqual(["", ""]);
	});

	it("the same again is up for longer, not twice; and one with a line to read under it is up longer than one without", () => {
		const c = new Callouts();
		c.say(call("Parry", 2));
		run(c, 1);
		c.say(call("Parry", 2));
		expect(up(c)).toEqual(["Parry", ""]);
		run(c, 1);
		expect(up(c)).toEqual(["Parry", ""]);
		run(c, 0.5);
		expect(up(c)).toEqual(["", ""]);
		c.say(call("Parry", 3, 0, "Basalt is wide open"));
		run(c, CALLS.stays + 0.1);
		expect(up(c)).toEqual(["Parry", ""]);
		run(c, CALLS.read - CALLS.stays);
		expect(up(c)).toEqual(["", ""]);
	});

	it("what both of them did is said on both sides, and a knockout clears the lot", () => {
		const c = new Callouts();
		c.say(call("Clash", 2, null));
		expect([up(c, 0), up(c, 1)]).toEqual([
			["Clash", ""],
			["Clash", ""],
		]);
		c.say(call("Counter", 3, 1));
		for (let i = 0; i < 4; i++) c.say(call(`waiting ${i}`, 3, 1));
		c.clear();
		run(c, 1);
		expect([up(c, 0), up(c, 1)]).toEqual([
			["", ""],
			["", ""],
		]);
	});
});

describe("what a fight's events are called", () => {
	let sim: Sim;
	beforeAll(async () => {
		sim = await Sim.create({ arena: testArena() });
	});
	afterAll(() => sim.dispose());

	const point = { x: 0, y: 1, z: 0 };
	const says = (e: SimEvent, mine = true, every?: boolean) =>
		callsOf(e, sim, mine, every).map((c) => `${c.side}: ${c.text}`);
	const hit = (attacker: 0 | 1, more: Partial<Extract<SimEvent, { type: "hit" }>> = {}): SimEvent => ({
		type: "hit",
		tick: 0,
		attacker,
		victim: attacker === 0 ? 1 : 0,
		move: "jab",
		damage: 20,
		counter: false,
		launch: false,
		combo: 1,
		comboDamage: 20,
		point,
		strength: 0.3,
		...more,
	});
	const technique = Object.keys(MOVES).find((m) => MOVES[m as MoveId].technique) as MoveId;
	const swing = (who: 0 | 1) => ({ type: "attack", tick: 0, who, move: technique }) as SimEvent;

	it("what's done to the player is said to them, on the side of whoever did it", () => {
		expect(says(hit(0, { counter: true }))).toEqual(["0: Counter"]);
		expect(says(hit(1, { counter: true }))).toEqual(["1: Countered you"]);
		// (On someone still getting over a blow of theirs that came to nothing: that, and not the counter it often is, too.)
		expect(says(hit(0, { counter: true, punish: "parried" }))).toEqual(["0: Punish"]);
		expect(says(hit(1, { punish: "missed" }))).toEqual(["1: Punished you"]);
		expect(says(hit(1, { punish: "blocked" }), false)).toEqual(["1: Punish"]);
		const parry = (victim: 0 | 1): SimEvent => ({
			type: "parry",
			tick: 0,
			attacker: victim === 0 ? 1 : 0,
			victim,
			move: "jab",
			point,
			strength: 0.3,
			reeling: false,
		});
		expect(says(parry(0))).toEqual(["0: Parry"]);
		expect(says(parry(1))).toEqual(["1: Parried you"]);
		expect(says({ type: "guardBreak", tick: 0, attacker: 1, victim: 0, point, worn: false })).toEqual([
			"1: Broke your guard",
		]);
		expect(says(hit(0))).toEqual([]);
	});

	it("only the player's own moves are named to them; to somebody watching (or in the comic look), everybody's are", () => {
		const name = MOVES[technique].technique;
		expect(says(swing(0))).toEqual([`0: ${name}`]);
		expect(says(swing(1))).toEqual([]);
		expect(says(swing(1), false)).toEqual([`1: ${name}`]);
		expect(says(swing(1), true, true)).toEqual([`1: ${name}`]);
	});

	it("live cable is put down to whoever broke the box: said of the other one, never of themselves", () => {
		const live = (victim: 0 | 1, by: 0 | 1 | null) =>
			hit(victim === 0 ? 1 : 0, { move: "shock", by } as Partial<Extract<SimEvent, { type: "hit" }>>);
		expect(says(live(1, 0))).toEqual(["0: Live wire"]);
		expect(says(live(0, 1))).toEqual(["1: Shocked you"]);
		expect(says(live(0, 1), false)).toEqual(["1: Live wire"]);
		// (It goes through whoever broke it, too, and through both of them if it was neither.)
		expect(says(live(0, 0))).toEqual([]);
		expect(says(live(1, null))).toEqual([]);
	});

	it("a bike slung and a cover thrown have names, as a kicked bin does", async () => {
		const street = await Sim.create({ arena: cityArena(), seed: 1 });
		const props = street.props as NonNullable<Sim["props"]>;
		const first = (kind: PropKind) => {
			for (let i = 0; i < props.count; i++) if (props.kind(i) === kind) return i;
			throw new Error(`no ${kind}`);
		};
		const goes = (kind: PropKind, who: 0 | 1, kicked = false) =>
			callsOf({ type: "propThrow", tick: 0, who, prop: first(kind), point, kicked } as SimEvent, street, true).map(
				(c) => `${c.side}: ${c.text}`,
			);
		expect(goes("bike", 0)).toEqual([`0: ${SLING.name}`]);
		expect(goes("cover", 0)).toEqual([`0: ${SHIELD.name}`]);
		expect(goes("bin", 0, true)).toEqual([`0: ${PUNT.name}`]);
		expect(goes("car", 0)).toEqual([]);
		expect(goes("bike", 1)).toEqual([]);
		street.dispose();
	});

	it("a press that came to nothing is answered with the reason, and only to whoever's playing", () => {
		const refused = (
			who: 0 | 1,
			what: "tear" | "clap" | "hurl" | "lift",
			why: "resting" | "meter" | "once" | "heavy",
		): SimEvent => ({ type: "refused", tick: 0, who, what, why, left: 30 });
		expect(says(refused(0, "tear", "resting"))).toEqual(["0: Tear is resting"]);
		expect(says(refused(0, "clap", "resting"))).toEqual(["0: Clap is resting"]);
		expect(says(refused(0, "hurl", "resting"))).toEqual(["0: Hurl is resting"]);
		expect(says(refused(0, "hurl", "meter"))).toEqual(["0: Super isn't full"]);
		expect(says(refused(0, "clap", "once"))).toEqual(["0: Clap: once a jump"]);
		expect(says(refused(0, "lift", "heavy"))).toEqual(["0: Too heavy for Kestrel"]);
		expect(says(refused(1, "tear", "resting"))).toEqual([]);
		expect(says(refused(0, "tear", "resting"), false)).toEqual([]);
	});

	it("with two people playing each other nobody's 'you': what was done is said by name, and each is told of their own presses", () => {
		const both = (e: SimEvent) => callsOf(e, sim, false, true, true).map((c) => [c.side, c.text, c.by ?? ""]);
		expect(both(hit(1, { counter: true }))).toEqual([[1, "Counter", ""]]);
		expect(both(hit(0, { punish: "missed" }))).toEqual([[0, "Punish", ""]]);
		for (const who of [0, 1] as const) {
			expect(both(swing(who)).map((c) => c.slice(0, 2))).toEqual([[who, MOVES[technique].technique]]);
			// (They may both be the same hero: it's which of the two of them that's written.)
			expect(both({ type: "grabBreak", tick: 0, who, point })).toEqual([[who, "Broke free", PLAYERS[who]]]);
			const refused: SimEvent = { type: "refused", tick: 0, who, what: "tear", why: "resting", left: 30 };
			expect(both(refused)).toEqual([[who, "Tear is resting", PLAYERS[who]]]);
			expect(staleCall(hit(who, { force: 0.5 }), true)).toMatchObject({ side: who, text: "Same again" });
		}
		const said = Object.keys(MOVES).flatMap((move) =>
			([0, 1] as const).flatMap((who) => [
				...both(hit(who, { move: move as MoveId, counter: true })),
				...both(hit(who, { move: move as MoveId, punish: "parried" })),
			]),
		);
		expect(said.filter(([, text]) => /\byou/i.test(text as string))).toEqual([]);
	});

	it("the same thing landed over and over says what it's costing them", () => {
		expect(staleCall(hit(0))).toBeNull();
		expect(staleCall(hit(0, { force: DAMAGE.stale.shown }))).toBeNull();
		expect(staleCall(hit(0, { force: 0.5 }))).toMatchObject({ side: 0, sub: "50% weaker: mix it up" });
		expect(staleCall(hit(1, { force: 0.5 }))).toBeNull();
	});
});
