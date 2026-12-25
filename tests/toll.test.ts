import { afterEach, describe, expect, it } from "vitest";
import { CHALLENGES } from "../src/content/challenges";
import { cityArena } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { SUPER } from "../src/content/grabs";
import { noToll, storyOf, type Toll, tollOf } from "../src/content/paper";
import { plainArena } from "../src/content/plain";
import { CLAP, FAULT, LASH } from "../src/content/power";
import type { PropDef } from "../src/content/props";
import { SCORE, STYLE } from "../src/content/score";
import { FightTally } from "../src/progress/tally";
import type { WorldHooks } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, movedBy } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { putDown } from "../src/sim/rules/carrying";
import { shadeLands } from "../src/sim/shadeBlows";
import { Sim } from "../src/sim/sim";
import type { Works } from "../src/sim/works";
import { callsOf } from "../src/ui/callouts";
import { frontPage } from "../src/ui/frontPage";

/**
 * What a fight does to the street's people: the hardest blows kill and the rest only hurt, and whoever's doing it was is
 * who it's put down to, whichever way it came about; saving one from the other fighter counts for whoever does it; and
 * the morning paper has the lot.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

type Side = 0 | 1;
type Spot = readonly [number, number];
type Person = NonNullable<Sim["crowd"]>["people"][number];

/** Two alike in the city, one of them (`side`) here and the other there, and everyone else in a far corner. */
async function scene(
	side: Side,
	one: Spot,
	other: Spot,
	{ props = [], freeSuper = false, hero = 0 }: { props?: PropDef[]; freeSuper?: boolean; hero?: number } = {},
): Promise<{ sim: Sim; people: readonly Person[]; street: number }> {
	const arena = cityArena();
	arena.props = props;
	const at = ([x, z]: Spot) => ({ x, y: 0, z });
	arena.spawns = side === 0 ? [at(one), at(other)] : [at(other), at(one)];
	const def = heroes()[hero] ?? heroes()[0];
	const sim = await Sim.create({ arena, seed: 2, fighters: [def, def], rules: { freeSuper } });
	sims.push(sim);
	const { crowd } = sim;
	if (!crowd) throw new Error("no crowd");
	for (const p of crowd.people.slice(0, crowd.street)) {
		p.x = -27 + (p.look % 5) * 0.2;
		p.z = 27;
		p.nature = "busy";
	}
	return { sim, people: crowd.people, street: crowd.street };
}

/** One way of hitting a bystander: where whoever does it, the other fighter and the bystander are, and what's pressed. */
interface Way {
	/** What comes of it: it's as hard on them as that. */
	comes: "killed" | "hurt";
	doer: Spot;
	other: Spot;
	who: Spot;
	/** They're there from this tick on (from the start, if not said). */
	from?: number;
	/** What's in the street (nothing, if not said). */
	props?: PropDef[];
	freeSuper?: boolean;
	/** Which hero they both are (the first, if not said). */
	hero?: number;
	/** What whoever does it presses, by the tick and by how things stand with them. */
	press: (t: number, me: FighterState) => InputFrame;
	/** That it came about the way it's meant to. */
	was: (events: readonly SimEvent[]) => boolean;
	ticks?: number;
}

/** What it comes to with this side doing it: all that happened, and what of it happened to the bystander in the way of it. */
async function harm(way: Way, side: Side) {
	const { sim, people } = await scene(side, way.doer, way.other, way);
	const [x, z] = way.who;
	const p = people[0] as Person;
	const events: SimEvent[] = [];
	const me = sim.fighters[side];
	for (let t = 0; t < (way.ticks ?? 300); t++) {
		// (They'd run from any of it: held where they are till something reaches them.)
		if (t >= (way.from ?? 0) && !p.hurt && !["fly", "dead", "held"].includes(p.mood)) {
			p.x = x;
			p.z = z;
			p.y = 0;
			p.mood = "walk";
		}
		const input = way.press(t, me);
		sim.step(side === 0 ? [input, NEUTRAL] : [NEUTRAL, input]);
		events.push(...sim.drainEvents());
	}
	return { events, ...became(events, 0) };
}

/** Whose doing it was that this one was killed, and hurt, each time it's said. */
function became(events: readonly SimEvent[], who: number) {
	const by = (type: "bystanderDown" | "bystanderHurt") =>
		of(events, type)
			.filter((e) => e.who === who)
			.map((e) => e.by);
	return { killed: by("bystanderDown"), hurt: by("bystanderHurt") };
}

const at = (t: number, when: number, x: number, z: number, button: number) =>
	t === when ? makeInput(x, z, button) : NEUTRAL;
/** Picks up what's beside them, and once it has been in their hands for a moment, presses this. */
const lifted = (button: number) => {
	let had = 0;
	return (t: number, me: FighterState) => {
		if (me.action.kind === "carry") had++;
		return t === 2 ? makeInput(0, 0, Button.Grab) : had === 8 && had++ ? makeInput(0, 0, button) : NEUTRAL;
	};
};
/** Takes hold of the other one, and after a moment presses this. */
const held = (button: number) => {
	let had = 0;
	return (t: number, me: FighterState) => {
		if (me.action.kind === "hold") had++;
		return t === 0 ? makeInput(0, 0, Button.Grab) : had === 6 && had++ ? makeInput(1, 0, button) : NEUTRAL;
	};
};
const thing = (kind: PropDef["kind"], x: number, z: number): PropDef => ({ kind, at: { x, z }, yaw: 0 });

const WAYS: Record<string, () => Way> = {
	"a strike of theirs": () => ({
		comes: "hurt",
		doer: [0, 6],
		other: [6, 6],
		who: [0.9, 6],
		press: (t) => at(t, 2, 0, 0, Button.Kick),
		was: (e) => of(e, "attack").length > 0,
	}),
	"something they swing": () => ({
		comes: "hurt",
		doer: [0, 6],
		// (In front of the other one, who it's swung at: any nearer and it's the bystander they'd pick up.)
		other: [3.4, 6],
		who: [2.7, 6.4],
		props: [thing("bench", -1.5, 6)],
		press: lifted(Button.Punch),
		was: (e) => of(e, "swing").length === 1,
	}),
	"something light they throw": () => ({
		comes: "hurt",
		doer: [0, 6],
		other: [9, 6],
		who: [7.6, 6],
		props: [thing("crate", -1, 6)],
		press: lifted(Button.Kick),
		was: (e) => of(e, "propThrow").length === 1,
	}),
	"a car they throw": () => ({
		comes: "killed",
		doer: [0, 6],
		other: [9, 6],
		who: [6, 6],
		props: [thing("car", -2.2, 6)],
		press: lifted(Button.Kick),
		was: (e) => of(e, "propThrow").length === 1,
	}),
	"a motorbike they sling": () => ({
		comes: "killed",
		doer: [0, 6],
		other: [9, 6],
		who: [5, 6],
		props: [thing("bike", -1.1, 6)],
		press: lifted(Button.Kick),
		was: (e) => of(e, "propThrow").length === 1,
	}),
	// (Well short of the bus shelter, whose glass it goes on into.)
	"a manhole cover they throw": () => ({
		comes: "killed",
		doer: [0, 6],
		other: [9, 6],
		who: [4, 6],
		props: [thing("cover", -1.1, 6)],
		press: lifted(Button.Punch),
		was: (e) => of(e, "propThrow").length === 1,
	}),
	// (Off to one side of the kick that opens it.)
	"a junction box they've broken open": () => ({
		comes: "hurt",
		doer: [0, 6],
		other: [8, 6],
		who: [1.2, 7.5],
		props: [thing("junction", 1.15, 6)],
		press: (t) => at(t, 5, 0, 0, Button.Kick),
		was: (e) => of(e, "shock").length === 1,
	}),
	"something they kick": () => ({
		comes: "hurt",
		doer: [0, 6],
		other: [8, 6],
		who: [5, 6],
		props: [thing("crate", 1.1, 6)],
		press: (t) => at(t, 8, 0, 0, Button.Kick),
		was: (e) => of(e, "propThrow").some((x) => x.kicked),
	}),
	"a drum of fuel they throw going off": () => ({
		comes: "killed",
		doer: [0, 6],
		other: [9, 6],
		// (By where it goes off, a metre short of the other one, and far enough from the way it comes that it isn't the drum
		// itself that hits them.)
		who: [8.15, 7],
		props: [thing("barrel", -1, 6)],
		press: lifted(Button.Kick),
		was: (e) => of(e, "explosion").length === 1,
	}),
	"a tear of theirs": () => ({
		comes: "killed",
		doer: [-8, 1],
		other: [0, -14],
		who: [-5, 1],
		press: (t) => at(t, 2, 1, 0, Button.Tear),
		was: (e) => of(e, "tear").length === 1,
	}),
	"the blast of their stomp": () => ({
		comes: "killed",
		doer: [0, 6],
		other: [12, 6],
		who: [1.6, 6],
		// A full jump, and a stomp from the top of it, held to full power.
		press: (t) =>
			t < 120 ? makeInput(0, 0, Button.Jump) : t >= 150 && t < 215 ? makeInput(0, 0, Button.Dodge) : NEUTRAL,
		was: (e) => of(e, "stompImpact").length === 1,
		ticks: 420,
	}),
	"the edge of it": () => ({
		...(WAYS["the blast of their stomp"] as () => Way)(),
		comes: "hurt",
		who: [3, 6],
	}),
	"their thunderclap": () => ({
		comes: "killed",
		doer: [-8, 1],
		other: [10, 1],
		who: [-4, 1.5],
		press: (t) => (t < CLAP.startup + CLAP.max + 10 ? makeInput(0, 0, Button.Clap) : NEUTRAL),
		was: (e) => of(e, "clap").length === 1,
	}),
	// (Down at the other one, with the bystander between the two of them.)
	"their thunderclap from the air": () => ({
		comes: "hurt",
		doer: [-8, 1],
		other: [-3, 1],
		who: [-5.5, 1.3],
		press: (t, me) => {
			if (t < 30) return makeInput(0, 0, Button.Jump);
			return makeInput(0, 0, !me.grounded && me.vel.y < 1.5 ? Button.Clap : 0);
		},
		was: (e) => of(e, "clap").length === 1 && (of(e, "clap")[0]?.down ?? 0) > 0,
	}),
	"their fault line": () => ({
		comes: "hurt",
		hero: 1,
		doer: [-8, 1],
		other: [10, 1],
		who: [-3, 1.3],
		press: (t) => (t < FAULT.startup + FAULT.max + 10 ? makeInput(0, 0, Button.Clap) : NEUTRAL),
		was: (e) => of(e, "fault").length === 1,
	}),
	"right in front of it": () => ({
		...(WAYS["their fault line"] as () => Way)(),
		comes: "killed",
		who: [-6.6, 1.2],
	}),
	"their scarf": () => ({
		comes: "hurt",
		hero: 2,
		doer: [-8, 1],
		other: [10, 1],
		who: [-3, 1.2],
		press: (t) => (t < LASH.startup + LASH.max + 10 ? makeInput(0, 0, Button.Clap) : NEUTRAL),
		was: (e) => of(e, "lash").length === 1,
	}),
	// (Out of the way of the scarf itself.)
	"the other one, hauled in on the end of it": () => ({
		comes: "killed",
		hero: 2,
		doer: [-8, 1],
		other: [-2.6, 1],
		who: [-5, 1.72],
		press: (t) => at(t, 2, 0, 0, Button.Clap),
		was: (e) => of(e, "lashHauled").length === 1,
	}),
	"sprinting into them": () => ({
		comes: "hurt",
		doer: [-10, 1],
		other: [0, -14],
		who: [0, 1],
		press: (_, me) => (me.pos.x < 4 ? makeInput(1, 0, Button.Dodge) : NEUTRAL),
		was: () => true,
	}),
	"the other one, hurled into them": () => ({
		comes: "killed",
		doer: [-10, 1],
		other: [-8.8, 1],
		who: [-13, 1],
		press: held(Button.Grab),
		was: (e) => of(e, "finish").some((f) => f.finish === "throw"),
	}),
	"the other one, in the flight of a super hurl": () => ({
		comes: "killed",
		doer: [-10.6, 0],
		other: [-9.4, 0],
		who: [-2, 0],
		freeSuper: true,
		press: held(Button.Jump),
		was: (e) => of(e, "superHurl").length === 1,
		ticks: 420,
	}),
	// (Behind the wall of the corner shop, well off the line of the dash that comes through it.)
	"masonry they've sent flying": () => ({
		comes: "hurt",
		doer: [-11.5, -18],
		other: [20, 20],
		who: [-16.2, -20.7],
		press: (t) => at(t, 2, -1, 0, Button.Tear),
		// (The wall, that is: what was hanging on it comes down wherever it was.)
		was: (e) => of(e, "smash").every((s) => s.chunks === 0 || Math.hypot(s.point.x + 16.2, s.point.z + 20.7) > 2.5),
	}),
	// (Along a row of the posts under the petrol station's roof. It takes a second to come down, and by then they're under it.)
	"a roof they've brought down": () => ({
		comes: "killed",
		doer: [-6, 17],
		other: [0, -14],
		who: [-3.2, 17.4],
		from: 60,
		press: (t) => at(t, 2, 1, 0, Button.Tear),
		was: (e) => of(e, "collapse").some((c) => c.landed && c.strength > 0.2),
	}),
	// (Off the apartments' front, a floor up: jumped into, it comes down out in front of the wall.)
	"an air conditioner they've knocked off a wall": () => ({
		comes: "hurt",
		doer: [15.2, -13.3],
		other: [0, 14],
		who: [16.2, -9.6],
		press: (t) => (t > 4 && t < 60 ? makeInput(0, 0, Button.Jump) : NEUTRAL),
		was: (e) => of(e, "fittingLand").length === 1,
	}),
};

describe("a bystander killed, or hurt, is put down to whoever's doing it was, whichever of the two that is", () => {
	for (const [name, way] of Object.entries(WAYS))
		it(`${name}: ${way().comes}`, async () => {
			for (const side of [0, 1] as const) {
				const { events, killed, hurt } = await harm(way(), side);
				expect(way().was(events), "as it's meant to come about").toBe(true);
				const doing = way().comes === "killed" ? { killed: [side], hurt: [] } : { killed: [], hurt: [side] };
				expect({ killed, hurt }, `player ${side + 1}'s doing`).toEqual(doing);
			}
		});

	it("the window they've broken, from under someone leaning out of it: killed, from a floor up", async () => {
		for (const side of [0, 1] as const) {
			const { sim, people, street } = await scene(side, [0, 2], [0, -14]);
			const who = people.findIndex((p, k) => k >= street && p.y > 2 && p.y < 5);
			const p = people[who];
			if (!p) throw new Error("nobody at a window");
			// Off the ground in front of it, and through it.
			const out = { x: Math.sin(p.heading), z: Math.cos(p.heading) };
			const me = sim.fighters[side];
			const events: SimEvent[] = [];
			for (let t = 0; t < 400; t++) {
				if (t === 2) me.pos = { x: p.x + 2.4 * out.x, y: p.y, z: p.z + 2.4 * out.z };
				const input = at(t, 2, -out.x, -out.z, Button.Tear);
				sim.step(side === 0 ? [input, NEUTRAL] : [NEUTRAL, input]);
				events.push(...sim.drainEvents());
			}
			expect(p.perch).toBe(-1);
			expect(became(events, who).killed).toEqual([side]);
		}
	});

	it("themselves, thrown by one of them: killed by what they're thrown into, hurt with nothing there", async () => {
		for (const side of [0, 1] as const) {
			const into = await captive(side, { throws: true });
			expect(became(into.events, 0)).toEqual({ killed: [side], hurt: [] });
			const clear = await captive(side, { throws: true, far: 30 });
			expect(became(clear.events, 0)).toEqual({ killed: [], hurt: [side] });
		}
	});

	it("someone hurt by one of them and hit again by the other: killed, by the second of them", async () => {
		for (const side of [0, 1] as const) {
			const { sim, people } = await scene(side, [0, 6], [1.8, 6]);
			const p = people[0] as Person;
			const me = sim.fighters[side];
			const them = sim.fighters[1 - side] as FighterState;
			const events: SimEvent[] = [];
			const go = (ticks: number, mine: InputFrame, theirs: InputFrame = NEUTRAL, each = () => {}) => {
				for (let t = 0; t < ticks; t++) {
					each();
					const [a, b] = t === 0 ? [mine, theirs] : [NEUTRAL, NEUTRAL];
					sim.step(side === 0 ? [a, b] : [b, a]);
					events.push(...sim.drainEvents());
				}
			};
			// (The other one well out of the way of the kick that does the first of it.)
			them.pos.z = 14;
			go(40, makeInput(0, 0, Button.Kick), NEUTRAL, () => {
				if (!p.hurt)
					Object.assign(p, {
						x: me.pos.x + 0.9 * Math.sin(me.facing),
						z: me.pos.z + 0.9 * Math.cos(me.facing),
						y: 0,
						mood: "walk",
					});
			});
			go(120, NEUTRAL);
			expect(became(events, 0)).toEqual({ killed: [], hurt: [side] });
			// And there they are again, up and in the way of the other one's.
			expect(["down", "hobble"]).toContain(p.mood);
			go(120, NEUTRAL, makeInput(0, 0, Button.Kick), () => {
				if (p.mood === "down" || p.mood === "hobble")
					Object.assign(p, {
						x: them.pos.x + 0.9 * Math.sin(them.facing),
						z: them.pos.z + 0.9 * Math.cos(them.facing),
						mood: "hobble",
					});
			});
			expect(became(events, 0)).toEqual({ killed: [1 - side], hurt: [side] });
		}
	});

	it("someone thrown is their thrower's doing, whatever it was that last hurt them", async () => {
		const [kestrel] = heroes();
		const arena = plainArena();
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: 1.1 },
		];
		const sim = await Sim.create({ arena, fighters: [kestrel, kestrel] });
		sims.push(sim);
		const [me, them] = sim.fighters;
		for (let i = 0; i < 5; i++) sim.step([NEUTRAL, NEUTRAL]);
		// A car of their own doing went up beside them, a while ago.
		const blast = { tick: 0, dirX: 1, dirZ: 0, strength: 1, height: 1, blocked: false, by: 1 } as const;
		let held = 0;
		const whose = new Set<Side | null>();
		for (let t = 0; t < 130; t++) {
			if (them.action.kind === "held") them.lastHit = { ...blast };
			if (me.action.kind === "hold") held++;
			sim.step([t === 0 || held === 6 ? makeInput(0, 0, held ? Button.Punch : Button.Grab) : NEUTRAL, NEUTRAL]);
			if (them.action.landKind === "throw") whose.add(movedBy(them));
		}
		expect([...whose]).toEqual([0]);
	});
});

/**
 * One of them (`side`) with the bystander by the neck, and the other one across from them, so far off, who presses
 * `theirs`. The one holding them throws them, or stands there.
 */
async function captive(
	side: Side,
	{
		throws = false,
		far = 7,
		theirs = () => NEUTRAL,
		ticks = 260,
	}: { throws?: boolean; far?: number; theirs?: (t: number) => InputFrame; ticks?: number } = {},
) {
	const { sim, people } = await scene(side, [0, 2], [7, 2]);
	const p = people[0] as Person;
	const me = sim.fighters[side];
	const them = sim.fighters[1 - side] as FighterState;
	p.x = -0.7;
	p.z = 2;
	p.mood = "down";
	p.left = 60;
	const events: SimEvent[] = [];
	const step = (a: InputFrame, b: InputFrame) => {
		sim.step(side === 0 ? [a, b] : [b, a]);
		events.push(...sim.drainEvents());
	};
	for (let t = 0; t < 40; t++) step(t === 0 ? makeInput(0, 0, Button.Grab) : NEUTRAL, NEUTRAL);
	expect(me.holdingPerson).toBe(true);
	them.pos.x = far;
	const before = [me.super, them.super];
	for (let t = 0; t < ticks; t++) step(throws && t === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL, theirs(t));
	return { sim, p, me, them, events, before, step };
}

/** The other one, with a guard that's up just as whoever's thrown gets there. */
async function caught(side: Side) {
	const lands = of((await captive(side, { throws: true })).events, "hit").find((e) => e.move === "thrownProp")?.tick;
	if (lands === undefined) throw new Error("never got there");
	// (From when the throw's pressed: see `captive`.)
	const when = lands - 40;
	return captive(side, {
		throws: true,
		theirs: (t) => (t >= when - 4 && t < when + 4 ? makeInput(0, 0, Button.Block) : NEUTRAL),
		ticks: when + 40,
	});
}

describe("saving one of them from the other fighter", () => {
	it("a blow that makes them let go does it, and the one it saved lives; catching one who's been thrown does too", async () => {
		for (const side of [0, 1] as const) {
			const saver = (1 - side) as Side;
			const blow = await captive(side, { far: 1.5, theirs: (t) => at(t, 2, 0, 0, Button.Punch) });
			expect(of(blow.events, "bystanderSaved")).toMatchObject([{ who: 0, by: saver, how: "freed" }]);
			const hit = of(blow.events, "hit").find((e) => e.attacker === saver);
			expect(of(blow.events, "bystanderSaved")[0]?.tick).toBe(hit?.tick);
			expect(blow.me.holding).toBe(-1);
			expect(["down", "flee", "walk", "watch"]).toContain(blow.p.mood);
			expect(of(blow.events, "bystanderDown")).toEqual([]);

			const caughtOne = await caught(side);
			expect(of(caughtOne.events, "bystanderSaved")).toMatchObject([{ who: 0, by: saver, how: "caught" }]);
			expect(caughtOne.p.mood).toBe("held");
		}
	});

	it("pays whoever does it a tenth of the super meter, the same for either of them, and once for each of the crowd", async () => {
		const paid: number[] = [];
		for (const side of [0, 1] as const) {
			const { events, them, before, step, me } = await caught(side);
			const parried = them.super - (before[1] as number);
			expect(parried).toBeCloseTo(SUPER.saved, 5);
			paid.push(parried);
			// Now they have them: knocked out of their hands again, it's a rescue for the other one, but it isn't paid for.
			const was = me.super;
			me.pos.x = them.pos.x - 1.5;
			them.pos.z = me.pos.z;
			step(NEUTRAL, NEUTRAL);
			for (let t = 0; t < 60; t++) step(at(t, 0, 0, 0, Button.Punch), NEUTRAL);
			const saves = of(events, "bystanderSaved");
			expect(saves.map((e) => e.by)).toEqual([1 - side, side]);
			const dealt = of(events, "hit").filter((e) => e.attacker === side && e.move !== "thrownProp");
			const worth = dealt.reduce((sum, e) => sum + e.damage, 0) / them.def.maxHp;
			expect(me.super - was).toBeCloseTo(worth * SUPER.dealt, 2);
		}
		expect(paid[0]).toBeCloseTo(paid[1] as number, 9);
	});

	it("isn't one to put them down oneself, nor to lose hold of them by one's own doing", async () => {
		const down = await captive(0);
		for (let t = 0; t < 60; t++) down.step(at(t, 0, 0, 0, Button.Grab), NEUTRAL);
		expect(down.me.holding).toBe(-1);
		expect(of(down.events, "bystanderSaved")).toEqual([]);
		// (Blown up by something of their own.)
		const own = await captive(1, { ticks: 1 });
		const { sim } = own;
		sim.fighters[1].lastHit = { tick: sim.tick, dirX: 1, dirZ: 0, strength: 1, height: 1, blocked: false, by: 1 };
		sim.fighters[1].action.kind = "launched";
		own.step(NEUTRAL, NEUTRAL);
		expect(own.me.holding).toBe(-1);
		expect(of(own.events, "bystanderSaved")).toEqual([]);
		// (And one of the other fighter's shades, that puts them down: it did that, not the fighter whose shade it is.)
		const shaded = await captive(0, { ticks: 1 });
		const { me } = shaded;
		const events: SimEvent[] = [];
		const point = { x: me.pos.x, y: 1, z: me.pos.z };
		const rule = { caller: 1, count: 1, first: 0, every: 0, blow: 1, stun: 10 } as const;
		// (The simulation is what does it, as in a fight.)
		const world: Partial<WorldHooks> = { putDown: (f) => putDown(shaded.sim as Works, f) };
		const ctx = { tick: shaded.sim.tick, events, world: world as WorldHooks };
		expect(shadeLands(me, { kind: "brute", by: 1, dirX: -1, dirZ: 0, point }, rule, ctx)).toBe("landed");
		shaded.step(NEUTRAL, NEUTRAL);
		expect(me.holding).toBe(-1);
		expect(of([...events, ...shaded.events], "bystanderSaved")).toEqual([]);
	});

	it("is called on the side of whoever did it, and a death never is", async () => {
		const { sim, events } = await captive(1, { far: 1.5, theirs: (t) => at(t, 2, 0, 0, Button.Punch) });
		const [saved] = of(events, "bystanderSaved");
		if (!saved) throw new Error("nobody saved");
		const name = sim.fighters[1].def.name;
		expect(callsOf(saved, sim, true)).toMatchObject([{ side: 0, text: "Saved", sub: `Out of ${name}'s hands` }]);
		expect(callsOf({ ...saved, by: 1 }, sim, true)).toMatchObject([{ side: 1, text: "Saved one from you" }]);
		// Caught, it's that they're saved that's said, and not that something was caught as well.
		const got = await caught(1);
		const said = got.events.flatMap((e) => callsOf(e, got.sim, true).map((c) => c.text));
		expect(said.filter((t) => t === "Saved")).toHaveLength(1);
		expect(said.join()).not.toMatch(/Caught/);
		const dead: SimEvent = { type: "bystanderDown", tick: 0, who: 0, point: saved.point, by: 0 };
		for (const every of [true, false]) expect(callsOf(dead, sim, true, every)).toEqual([]);
	});
});

describe("the toll of a round", () => {
	const point = { x: 0, y: 0, z: 0 };
	const down = (tick: number, who: number, by: Side | null): SimEvent => ({
		type: "bystanderDown",
		tick,
		who,
		point,
		by,
	});
	const hurt = (tick: number, who: number, by: Side | null): SimEvent => ({
		type: "bystanderHurt",
		tick,
		who,
		point,
		by,
	});
	const saved = (tick: number, who: number, by: Side): SimEvent => ({
		type: "bystanderSaved",
		tick,
		who,
		point,
		by,
		how: "freed",
	});
	const tallied = (...events: SimEvent[]) => {
		const t = new FightTally(0);
		t.reset(0);
		// (Something in hand for style to come off.)
		t.style = 100;
		for (const e of events) t.watch([e], e.tick);
		return t;
	};
	const over = { winner: 0, how: "ko", perfect: false } as const;

	it("saving one scores; one lost by one's own hand costs a little style, however many go at once; and neither's a round lost", () => {
		const one = tallied(saved(1, 3, 0));
		expect(one.score).toBe(SCORE.saved);
		expect(one.style).toBe(100 + STYLE.saved);
		// The other side's, and nobody's, are no business of this one's score.
		const theirs = tallied(saved(1, 3, 1), down(2, 4, 1), down(3, 5, null));
		expect([theirs.score, theirs.style]).toEqual([0, 100]);
		const stomp = tallied(...[1, 2, 5, 9, 14].map((t) => down(t, t, 0)));
		expect([stomp.score, stomp.style]).toEqual([0, 100 + STYLE.lost]);
		// (A good deal later, it's another thing done.)
		expect(tallied(down(1, 1, 0), down(1 + STYLE.lostRest, 2, 0)).style).toBe(100 + 2 * STYLE.lost);
		// It costs about what being hit does: a blow landed is worth more.
		expect(-STYLE.lost).toBeLessThanOrEqual(-STYLE.hurt);
		const s = stomp.finish(over, 600);
		expect(s).toMatchObject({ won: true, ko: true, bystanders: 5, injured: 0, saved: 0 });
		// Hurting one costs nothing but a clean pair of hands.
		const only = tallied(hurt(1, 1, 0), hurt(2, 2, 1));
		expect([only.score, only.style]).toEqual([0, 100]);
		const counted = only.finish(over, 600);
		expect(counted).toMatchObject({ bystanders: 0, injured: 1 });
		const clean = CHALLENGES.find((c) => c.id === "cleanHands");
		expect(clean?.measure({ ...counted, chunks: 50 }, "normal")).toBe(0);
		expect(clean?.measure({ ...tallied(hurt(2, 2, 1)).finish(over, 600), chunks: 50 }, "normal")).toBeGreaterThan(0);
	});

	it("each of them counts once, by the worst of it: saved twice over is once; saved, or hurt, and then killed is lost", () => {
		const t = tallied(saved(1, 3, 0), saved(50, 3, 1), saved(60, 4, 0), down(90, 4, 1), down(95, 9, null));
		const s = t.finish(over, 600);
		expect(s.toll).toEqual({ saved: [1, 0], hurt: [0, 0, 0], lost: [0, 1, 1] });
		expect(s.saved).toBe(1);
		const worse = tallied(
			saved(1, 3, 0),
			hurt(9, 3, 1),
			hurt(10, 5, 0),
			hurt(11, 6, 0),
			hurt(12, 7, null),
			down(60, 5, 1),
		);
		const w = worse.finish(over, 600);
		expect(w.toll).toEqual({ saved: [0, 0], hurt: [1, 1, 1], lost: [0, 1, 0] });
		expect(w).toMatchObject({ saved: 0, injured: 1, bystanders: 0 });
		// (What saving them was worth isn't taken back: it was done, and well.)
		expect(t.score - SCORE.knockout).toBeGreaterThanOrEqual(2 * SCORE.saved);
	});

	it("whoever the last blow sent flying is in it too, though they come down after the round's over", async () => {
		// (A knockout's stomp: the round is over with them still in the air.)
		const { sim, people } = await scene(0, [0, 6], [12, 6]);
		const p = people[0] as Person;
		Object.assign(p, { x: 0.5, z: 6, y: 0, mood: "walk" });
		Object.assign(people[1] as Person, { x: 1.8, z: 6, y: 0, mood: "walk" });
		sim.crowd?.scare("blast", { x: 0, y: 0, z: 6 }, 8, 2, 0);
		expect(sim.crowd?.falling(0)).toEqual({ lost: 1, hurt: 1 });
		expect(sim.crowd?.falling(1)).toEqual({ lost: 0, hurt: 0 });
		const t = tallied();
		const s = t.finish(over, sim.tick, sim.crowd?.falling(0));
		expect(s).toMatchObject({ bystanders: 1, injured: 1 });
		expect(s.toll).toEqual(noToll());
		for (let k = 0; k < 200; k++) {
			sim.step([NEUTRAL, NEUTRAL]);
			t.watch(sim.drainEvents(), sim.tick);
		}
		expect(s.toll).toEqual({ saved: [0, 0], hurt: [1, 0, 0], lost: [1, 0, 0] });
		expect(s).toMatchObject({ bystanders: 1, injured: 1 });
		// And the next round has a toll of its own.
		t.reset(0);
		t.watch([down(1, 1, 0)], 1);
		expect(s.toll.lost).toEqual([1, 0, 0]);
	});
});

describe("the morning paper", () => {
	const names = ["Kestrel", "Basalt"] as const;
	const toll = (saved: Toll["saved"], lost: Toll["lost"], hurt: Toll["hurt"] = [0, 0, 0]): Toll => ({
		saved,
		hurt,
		lost,
	});
	/** All the ways it might be put. */
	const heads = (t: Toll) => [0, 1, 2].map((pick) => storyOf(t, names, pick).head);

	it("has a headline that fits what happened, with nothing in it that isn't so", () => {
		expect(heads(toll([0, 0], [0, 0, 0])).join()).toMatch(/No lives lost|walks away/);
		for (const pick of [0, 1]) {
			const { head, line } = storyOf(toll([1, 3], [0, 0, 0]), names, pick);
			// (The one who saved the most of them, and how many they did.)
			expect(`${head} ${line}`).toMatch(/Basalt/);
			expect(`${head} ${line}`).toMatch(/three/i);
		}
		expect(heads(toll([3, 0], [1, 0, 0]))[0]).toBe("Three saved, one lost");
		expect(heads(toll([0, 0], [0, 1, 0])).join()).toMatch(/One dead|Bystander killed/);
		for (const h of heads(toll([0, 0], [1, 5, 0]))) expect(h).toMatch(/Basalt.*five|Five.*Basalt/i);
		// Shared about evenly between them, it's nobody's name.
		for (const h of heads(toll([0, 0], [3, 3, 0]))) expect(h).not.toMatch(/Kestrel|Basalt/);
		for (const pick of [0, 1]) {
			const { head, line } = storyOf(toll([0, 0], [8, 5, 0]), names, pick);
			expect(`${head} ${line}`).toMatch(/13/);
		}
		// Some hurt, and nobody dead: it says both.
		for (const saved of [
			[0, 0],
			[1, 1],
		] as const)
			for (const pick of [0, 1]) {
				const { head, line } = storyOf(toll([...saved], [0, 0, 0], [2, 3, 1]), names, pick);
				expect(`${head} ${line}`).toMatch(/six/i);
				expect(`${head} ${line}`).toMatch(/nobody died|live to tell/i);
				expect(`${head} ${line}`).not.toMatch(/walks away|went home|whole crowd/i);
			}
		// (With somebody dead, it's them it's about.)
		expect(heads(toll([0, 0], [0, 1, 0], [4, 4, 0])).join()).toMatch(/One dead|Bystander killed/);
		// Whichever it is, it's short: two lines of the page at most.
		for (const lost of [0, 1, 3, 6, 12, 40])
			for (const hurt of [0, 1, 12, 40])
				for (const h of heads(toll([0, 2], [lost, 0, 0], [hurt, 0, 0]))) expect(h.length, h).toBeLessThanOrEqual(30);
	});

	it("has the numbers: saved, hurt and lost, by whose hand, over all of a match's rounds", () => {
		const all = tollOf([toll([1, 0], [2, 1, 0], [3, 0, 0]), toll([0, 0], [0, 3, 1], [1, 2, 0]), noToll()]);
		expect(all).toEqual({ saved: [1, 0], hurt: [4, 2, 0], lost: [2, 4, 1] });
		const page = frontPage(all, names, 7);
		const cell = "<td>(.*?)<\\/td>";
		const rows = [...page.matchAll(new RegExp(`<tr><th scope="row">(.*?)<\\/th>${cell}${cell}${cell}<\\/tr>`, "g"))];
		expect(rows.map((r) => r.slice(1, 5))).toEqual([
			["by Kestrel", "1", "4", "2"],
			["by Basalt", "0", "2", "4"],
			["by nobody's hand", "", "0", "1"],
			["in all", "1", "6", "7"],
		]);
		expect(page).toContain(storyOf(all, names, 7).head);
		// (Nobody's is only there if there was one.)
		expect(frontPage(noToll(), names)).not.toMatch(/nobody's hand/);
		expect(frontPage(toll([0, 0], [0, 0, 0], [0, 0, 1]), names)).toMatch(/nobody's hand/);
	});
});
