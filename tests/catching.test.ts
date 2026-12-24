import { afterEach, describe, expect, it } from "vitest";
import type { ArenaDef } from "../src/content/arena";
import { type FighterDef, heroes } from "../src/content/fighters";
import { DUCK } from "../src/content/flow";
import { plainArena } from "../src/content/plain";
import { CATCH, PROP_SPECS, type PropKind } from "../src/content/props";
import { PARRY_WINDOW } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { type PropBox, type Props, unrotate } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { DrawnPair } from "./support/drawn";

/** Something thrown at them has the answers a strike has (see CATCH): caught, turned aside, smashed, or ducked. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
const [KESTREL, BASALT, VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];
const LIGHT: readonly PropKind[] = ["crate", "bin", "bench", "barrel"];
const HEAVY: readonly PropKind[] = ["barrier", "car", "van"];

/** One of these thrown across bare ground at someone this far off (by Basalt, who can lift any of them), and the tick it would hit. */
async function thrown(
	kind: PropKind,
	far = 8,
	at = KESTREL,
	them: (t: number, sim: Sim) => InputFrame = () => NEUTRAL,
	/** Called after every tick once it has left their hands. */
	then: (sim: Sim, arena: ArenaDef) => void = () => {},
	/** Which side of whoever throws it it's picked up from (radians round from in front of them): behind them, unless said. */
	side = Math.PI,
) {
	const arena = plainArena();
	const { half } = PROP_SPECS[kind];
	const off = 0.8 + half.z + Math.abs(Math.sin(side)) * (half.x - half.z);
	arena.props = [{ kind, at: { x: Math.sin(side) * off, z: Math.cos(side) * off }, yaw: 0 }];
	arena.spawns = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: far },
	];
	const sim = await Sim.create({ arena, fighters: [BASALT, at] });
	sims.push(sim);
	const events: SimEvent[] = [];
	let gone = -1;
	for (let t = 0; t < 200; t++) {
		const { kind: doing } = sim.fighters[0].action;
		const lift = t === 2 ? Button.Grab : doing === "carry" && gone < 0 ? Button.Kick : 0;
		sim.step([makeInput(0, 0, lift), gone < 0 ? NEUTRAL : them(sim.tick - gone, sim)]);
		const now = sim.drainEvents();
		if (gone < 0 && now.some((e) => e.type === "propThrow")) gone = sim.tick;
		events.push(...now);
		if (gone >= 0) then(sim, arena);
	}
	expect(gone, `${kind} thrown`).toBeGreaterThan(0);
	const lands = of(events, "hit").find((e) => e.move === "thrownProp")?.tick;
	return { sim, events, gone, lands: lands === undefined ? -1 : lands - gone, prop: sim.fighters[1].holding };
}

/** How far inside the thing thrown a point is, from the nearest of its sides (less than 0: how far outside it, or less). */
function inside(props: Props, p: Readonly<Vec3>): number {
	const boxes: PropBox[] = [];
	props.box(0, boxes, 0);
	const { center, half, q } = boxes[0] as PropBox;
	const l = unrotate(q, { x: p.x - center.x, y: p.y - center.y, z: p.z - center.z });
	return Math.min(half.x - Math.abs(l.x), half.y - Math.abs(l.y), half.z - Math.abs(l.z));
}

const press =
	(button: number, at: number, hold = 14) =>
	(t: number) =>
		t >= at && t < at + hold ? makeInput(0, 0, button) : NEUTRAL;

describe("a guard just in time", () => {
	it("catches anything light, at any point in the parry's window, and it's theirs", async () => {
		for (const kind of LIGHT) {
			const { lands } = await thrown(kind);
			expect(lands, kind).toBeGreaterThan(5);
			let caught = 0;
			for (let before = 0; before <= PARRY_WINDOW + 3; before++) {
				const { sim, events } = await thrown(kind, 8, KESTREL, press(Button.Block, lands - before, 10));
				const [c] = of(events, "catch");
				if (!c) continue;
				caught++;
				expect(before).toBeLessThanOrEqual(PARRY_WINDOW);
				expect(c.who).toBe(1);
				const [, me] = sim.fighters;
				expect(me.hp, "no harm done").toBe(me.def.maxHp);
				expect(me.action.kind).toBe("carry");
				expect(me.holdingKind).toBe(kind);
				expect(of(events, "explosion")).toHaveLength(0);
			}
			expect(caught, kind).toBeGreaterThanOrEqual(PARRY_WINDOW - 2);
		}
	});

	it("and it can be thrown straight back", async () => {
		const { lands } = await thrown("crate");
		const back = (t: number, sim: Sim) =>
			sim.fighters[1].action.kind === "carry" ? makeInput(0, 0, Button.Kick) : press(Button.Block, lands - 3, 6)(t);
		const { sim, events } = await thrown("crate", 8, KESTREL, back);
		expect(of(events, "propThrow").map((e) => e.who)).toEqual([0, 1]);
		expect(of(events, "hit").map((e) => [e.attacker, e.move])).toEqual([[1, "thrownProp"]]);
		expect(sim.fighters[0].hp).toBeLessThan(BASALT.maxHp);
	});

	it("turns what's too heavy for that aside: it goes past, and touches nobody", async () => {
		for (const kind of HEAVY) {
			for (const at of [KESTREL, VESPER]) {
				const { lands } = await thrown(kind, 8, at);
				const { sim, events } = await thrown(kind, 8, at, press(Button.Block, lands - 4, 8));
				const [p] = of(events, "parry");
				expect(p?.move, kind).toBe("thrownProp");
				expect(p?.victim).toBe(1);
				expect(of(events, "hit"), kind).toHaveLength(0);
				expect(sim.fighters[1].hp).toBe(at.maxHp);
				// Off to one side, and not on through where they stood.
				const car = sim.props?.position(0);
				expect(Math.abs(car?.x ?? 0), kind).toBeGreaterThan(2);
			}
		}
	});

	it("nobody's drawn inside what they turn aside, as it goes past them or after", async () => {
		for (const kind of HEAVY) {
			for (const at of [KESTREL, BASALT, VESPER]) {
				const { lands } = await thrown(kind, 8, at);
				let pair: DrawnPair | null = null;
				const worst = { deep: -1, where: "" };
				await thrown(kind, 8, at, press(Button.Block, lands - 4, 8), (sim, arena) => {
					pair ??= new DrawnPair(sim, arena);
					pair.pose();
					const { kind: doing, frame } = sim.fighters[1].action;
					for (const [joint, p] of Object.entries(pair.bodies[1])) {
						// (These two only say which way their head's turned: see `turnOf`.)
						if (joint === "crown" || joint === "brow") continue;
						const deep = inside(sim.props as Props, p);
						if (deep > worst.deep) Object.assign(worst, { deep, where: `${joint} at frame ${frame} of ${doing}` });
					}
				});
				// (A joint is the middle of what's drawn round it.)
				expect(worst.deep, `${at.name}'s ${worst.where} (${kind})`).toBeLessThan(-0.03);
			}
		}
	});

	it("and it gives way to whoever goes in under it after that, who's drawn where they are", async () => {
		// (Two of them fought on under a van that had been turned aside, and were pushed along by it as it came down: they
		// were drawn as much as 2.9 m from where they were.)
		for (const kind of HEAVY) {
			for (const at of [KESTREL, VESPER]) {
				const { lands } = await thrown(kind, 8, at);
				let pair: DrawnPair | null = null;
				let under = -1;
				let most = 0;
				await thrown(kind, 8, at, press(Button.Block, lands - 4, 8), (sim, arena) => {
					const props = sim.props as Props;
					const [other, me] = sim.fighters;
					// (It has left whoever turned it aside behind, and is still up in the air: they're both where it's about to
					// come down.)
					if (under < 0 && props.goingPast(0) && props.passing(0) < 0) {
						under = sim.tick;
						const [car, going] = [props.position(0), props.velocity(0)];
						for (const [k, f] of [other, me].entries()) {
							f.pos.x = car.x + going.x * 0.25;
							f.pos.z = car.z + going.z * 0.25 + (k - 0.5) * 1.2;
						}
					}
					pair ??= new DrawnPair(sim, arena);
					pair.pose();
					if (under >= 0) most = Math.max(most, ...pair.shifts.map((s) => Math.hypot(s.x, s.y, s.z)));
				});
				expect(under, `${kind} goes over them`).toBeGreaterThan(0);
				expect(most, `${kind} and ${at.name}: drawn off from where they are`).toBeLessThan(0.6);
			}
		}
	});

	it("held on since before, it's only a guard, and some gets through; pressed too late, it hits", async () => {
		for (const kind of ["crate", "car"] as const) {
			const { lands } = await thrown(kind);
			const held = await thrown(kind, 8, KESTREL, press(Button.Block, 0, 60));
			expect(of(held.events, "block").map((e) => e.move)).toEqual(["thrownProp"]);
			expect(held.sim.fighters[1].hp).toBeLessThan(KESTREL.maxHp);
			const late = await thrown(kind, 8, KESTREL, press(Button.Block, lands + 1, 10));
			expect(of(late.events, "hit").map((e) => e.move)).toEqual(["thrownProp"]);
		}
	});
});

describe("and the other answers", () => {
	it("a blow that meets something light breaks it before it gets there", async () => {
		for (const kind of ["crate", "bin", "bench"] as const) {
			const { lands } = await thrown(kind);
			const outcomes: boolean[] = [];
			for (let before = 4; before <= 16; before++) {
				const { sim, events } = await thrown(kind, 8, KESTREL, press(Button.Punch, lands - before, 2));
				const broke = of(events, "propHit").some((e) => e.broke && e.by === 1);
				const hurt = sim.fighters[1].hp < KESTREL.maxHp;
				outcomes.push(broke && !hurt);
			}
			// (Several frames of it: about as much time as there is for a parry.)
			expect(outcomes.filter(Boolean).length, `${kind} ${outcomes}`).toBeGreaterThanOrEqual(4);
		}
	});

	it("a car isn't stopped by one", async () => {
		const { lands } = await thrown("car");
		for (const before of [6, 9, 12]) {
			const { sim } = await thrown("car", 8, KESTREL, press(Button.Punch, lands - before, 2));
			expect(sim.fighters[1].hp).toBeLessThan(KESTREL.maxHp);
		}
	});

	it("a drum of fuel comes down at their feet: ducking's no way out of it, nor is a step back", async () => {
		for (const far of [6, 9]) {
			const { lands } = await thrown("barrel", far);
			expect(lands).toBeGreaterThan(0);
			// (A step back, that is: whoever has run clear of the blast by then is out of it.)
			const back = (t: number) => makeInput(0, t > lands - 12 ? 1 : 0, 0);
			for (const them of [press(Button.Dodge, lands - DUCK.low[0] - 2, 2), back]) {
				const { sim, events } = await thrown("barrel", far, KESTREL, them);
				expect(of(events, "explosion")).toHaveLength(1);
				expect(sim.fighters[1].hp, `from ${far} m`).toBeLessThan(KESTREL.maxHp);
			}
		}
	});

	it("a duck goes under anything else light thrown at them, from near or far, and not under a car", async () => {
		for (const kind of LIGHT.filter((k) => k !== "barrel")) {
			for (const far of [4, 7, 11]) {
				for (const at of [KESTREL, BASALT, VESPER]) {
					const { lands } = await thrown(kind, far, at);
					expect(lands, `${kind} at ${far} m reaches ${at.name}`).toBeGreaterThan(0);
					const { sim, events } = await thrown(kind, far, at, press(Button.Dodge, lands - DUCK.low[0] - 2, 2));
					expect(
						of(events, "slip").map((e) => [e.who, e.move]),
						`${kind} at ${far} m over ${at.name}`,
					).toEqual([[1, "thrownProp"]]);
					expect(of(events, "hit")).toHaveLength(0);
					expect(sim.fighters[1].hp, `${kind} at ${far} m`).toBe(at.maxHp);
				}
			}
		}
		const { lands } = await thrown("car");
		const { sim } = await thrown("car", 8, KESTREL, press(Button.Dodge, lands - 4, 2));
		expect(sim.fighters[1].hp).toBeLessThan(KESTREL.maxHp);
		expect(CATCH.mass).toBeLessThan(PROP_SPECS.barrier.mass);
	});

	it("and under a bench, whichever side of them it was picked up from", async () => {
		// (It's long: turned end over end on its way, an end of it came down on whoever had ducked.)
		for (const side of [0.6, 1.2, Math.PI / 2, 2.2, 2.7]) {
			for (const far of [6, 9]) {
				const said = `picked up ${side.toFixed(1)} round from them, thrown ${far} m`;
				const { lands } = await thrown("bench", far, KESTREL, undefined, undefined, side);
				expect(lands, said).toBeGreaterThan(0);
				const duck = press(Button.Dodge, lands - DUCK.low[0] - 3, 2);
				const { events } = await thrown("bench", far, KESTREL, duck, undefined, side);
				expect(of(events, "slip"), said).toHaveLength(1);
				expect(of(events, "hit"), said).toHaveLength(0);
			}
		}
	});

	it("replays", async () => {
		const once = async (kind: PropKind) => {
			const { sim } = await thrown(kind, 8, KESTREL, press(Button.Block, 18, 10));
			return sim.hash();
		};
		for (const kind of ["crate", "car"] as const) expect(await once(kind)).toBe(await once(kind));
	});
});
