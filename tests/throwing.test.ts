import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { CARRY, ON_FIGHTER, THROW } from "../src/content/props";
import { LOOSE } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { centreOffset } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { angleDelta } from "../src/sim/vec";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** A city fight; `swap` puts Basalt (the strong one) first. */
async function city(a: [number, number], b: [number, number], swap = false): Promise<Sim> {
	const arena = cityArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const { heroes } = await import("../src/content/fighters");
	const [k, bas] = heroes();
	const sim = await Sim.create({ arena, fighters: swap ? [bas, k] : [k, bas] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

type Script = (t: number) => InputFrame;
function run(sim: Sim, ticks: number, p1: Script = () => NEUTRAL, p2: Script = () => NEUTRAL): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), p2(t)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

const press =
	(button: number, at = 0): Script =>
	(t) =>
		t === at ? makeInput(0, 0, button) : NEUTRAL;

// The first crate is at (8.5, -8.5).
const CRATE: [number, number] = [8.5, -8.5];

describe("picking up and throwing", () => {
	it("grab next to a crate, with the opponent away, lifts it overhead", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [me] = sim.fighters;
		const events = run(sim, THROW.lift + 10, press(Button.Grab));
		expect(of(events, "propLift")).toHaveLength(1);
		expect(me.action.kind).toBe("carry");
		expect(me.holding).toBeGreaterThanOrEqual(0);
		const props = sim.props;
		expect(props?.position(me.holding).y).toBeGreaterThan(2);
	});

	it("throwing it hits the opponent: damage and a stagger", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [, them] = sim.fighters;
		const events = run(sim, 120, (t) =>
			t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Punch) : NEUTRAL,
		);
		expect(of(events, "propThrow")).toHaveLength(1);
		const hits = of(events, "hit").filter((h) => h.move === "thrownProp");
		expect(hits).toHaveLength(1);
		expect(them.hp).toBeLessThan(them.def.maxHp);
	});

	it("close to the opponent, grab is a grab, not a pick-up", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 2.1, CRATE[1]]);
		const events = run(sim, 30, press(Button.Grab));
		expect(of(events, "propLift")).toHaveLength(0);
		expect(of(events, "grabbed")).toHaveLength(1);
	});

	it("a thrown crate can be blocked", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [, them] = sim.fighters;
		const events = run(
			sim,
			120,
			(t) => (t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL),
			() => makeInput(0, 0, Button.Block),
		);
		expect(of(events, "block").some((b) => b.move === "thrownProp")).toBe(true);
		expect(of(events, "hit").filter((h) => h.move === "thrownProp")).toHaveLength(0);
		expect(them.hp).toBeGreaterThan(them.def.maxHp - 10);
	});

	it("a thrown crate can be dodged", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [, them] = sim.fighters;
		let throwAt = -1;
		const events: SimEvent[] = [];
		for (let t = 0; t < 120; t++) {
			const p1 =
				t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
			// Dodge (sideways) a few frames after it leaves the hands.
			const p2 = throwAt >= 0 && t === throwAt + 4 ? makeInput(0, 1, Button.Dodge) : NEUTRAL;
			sim.step([p1, p2]);
			const evs = sim.drainEvents();
			events.push(...evs);
			if (throwAt < 0 && evs.some((e) => e.type === "propThrow")) throwAt = t;
		}
		expect(of(events, "hit").filter((h) => h.move === "thrownProp")).toHaveLength(0);
		expect(them.hp).toBe(them.def.maxHp);
	});

	it("getting hit while carrying knocks the prop out of your hands", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 3.4, CRATE[1]]);
		const [me, them] = sim.fighters;
		run(sim, THROW.lift + 4, press(Button.Grab));
		expect(me.action.kind).toBe("carry");
		const prop = me.holding;
		// They rush in and hit.
		them.pos.x = me.pos.x - 1.1;
		run(sim, 30, () => NEUTRAL, press(Button.Punch));
		expect(me.holding).toBe(-1);
		expect(sim.props?.heldBy(prop)).toBe(-1);
	});

	it("grab again sets it down", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [me] = sim.fighters;
		run(sim, THROW.lift + 4, press(Button.Grab));
		const prop = me.holding;
		run(sim, 60, press(Button.Grab, 2));
		expect(me.holding).toBe(-1);
		expect(me.action.kind).toBe("free");
		expect(sim.props?.position(prop).y ?? 9).toBeLessThan(1);
	});

	it("either hero can lift a car; only the strong can lift a van", async () => {
		// The first car is at (12.5, -5.5), 1.9 m wide.
		for (const basalt of [false, true]) {
			const sim = await city([10.6, -5.5], [3, -5.5], basalt);
			const events = run(sim, THROW.lift + 4, press(Button.Grab));
			expect(of(events, "propLift")).toHaveLength(1);
			expect(sim.props?.kind(sim.fighters[0].holding)).toBe("car");
		}
		// The van is at (12.6, 7.6), 2.1 m wide.
		const weak = await city([10.6, 7.6], [3, 7.6]);
		expect(of(run(weak, 30, press(Button.Grab)), "propLift")).toHaveLength(0);
		const strong = await city([10.6, 7.6], [3, 7.6], true);
		expect(of(run(strong, THROW.lift + 4, press(Button.Grab)), "propLift")).toHaveLength(1);
		expect(strong.props?.kind(strong.fighters[0].holding)).toBe("van");
	});

	it("a car thrown at someone knocks them flying", async () => {
		const sim = await city([10.6, -5.5], [3, -5.5], true);
		const [, them] = sim.fighters;
		let flew = false;
		run(sim, 150, (t) => {
			if (them.action.kind === "launched") flew = true;
			return t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
		});
		expect(flew).toBe(true);
		expect(them.hp).toBeLessThan(them.def.maxHp - 100);
	});

	it("a prop thrown into a building smashes through the wall", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [me, them] = sim.fighters;
		run(sim, THROW.lift + 4, press(Button.Grab));
		// Carry it round to face the kiosk (front wall at z = -18.5), with them on the far side of it.
		me.pos.x = 0;
		me.pos.z = -12.5;
		them.pos.x = 0;
		them.pos.z = -27;
		run(sim, 20);
		const events = run(sim, 90, press(Button.Punch));
		let loose = 0;
		const d = sim.destruction;
		if (d) for (let i = 0; i < d.count; i++) if (d.state(i) === LOOSE) loose++;
		expect(of(events, "smash").some((e) => e.chunks > 0)).toBe(true);
		expect(loose).toBeGreaterThan(0);
	});

	it("replays exactly", async () => {
		const play = async () => {
			const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
			run(sim, 200, (t) =>
				t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Punch) : NEUTRAL,
			);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});

describe("something that comes down on a fighter", () => {
	/**
	 * Basalt lifts the van (at (12.6, 7.6)), carries it to `goal`, and is punched there until it's
	 * knocked out of their hands: it comes down on both of them. Returns the van, and the lowest either
	 * fighter's feet got from then on (while `after` plays).
	 */
	async function vanOnHeads(goal: [number, number], after: number) {
		const sim = await city([10.6, 7.6], [4, 9], true);
		const [me, them] = sim.fighters;
		let van = -1;
		let there = false;
		let lowest = 0;
		let since = -1;
		for (let t = 0; t < 700 && (since < 0 || t - since < after); t++) {
			const gx = goal[0] - me.pos.x;
			const gz = goal[1] - me.pos.z;
			const g = Math.hypot(gx, gz);
			if (t > 30 && (g < 0.3 || t > 200)) there = true;
			const dx = me.pos.x - them.pos.x;
			const dz = me.pos.z - them.pos.z;
			const d = Math.hypot(dx, dz);
			const carrying = since < 0;
			sim.step([
				t === 0 ? makeInput(0, 0, Button.Grab) : !there && t > 24 ? makeInput(gx / g, gz / g, 0) : NEUTRAL,
				!there || !carrying
					? NEUTRAL
					: d > 1.3
						? makeInput(dx / d, dz / d, 0)
						: makeInput(0, 0, t % 12 === 0 ? Button.Punch : 0),
			]);
			if (me.holding >= 0) van = me.holding;
			else if (van >= 0 && since < 0) since = t;
			if (since >= 0) lowest = Math.min(lowest, me.pos.y, them.pos.y);
		}
		expect(sim.props?.kind(van)).toBe("van");
		expect(since).toBeGreaterThan(0);
		return { sim, van, lowest };
	}

	/** How far a prop is from the top of a fighter's head. */
	const overhead = (sim: Sim, prop: number, who: 0 | 1): number => {
		const f = sim.fighters[who];
		return sim.props?.distanceTo(prop, { x: f.pos.x, y: f.pos.y + 2 * centreOffset(f.def), z: f.pos.z }) ?? 0;
	};

	it("a van knocked out of its carrier's hands goes off to the side, and is in the way again there", async () => {
		const { sim, van, lowest } = await vanOnHeads([10.6, 12.5], 180);
		const props = sim.props as NonNullable<typeof sim.props>;
		// (It used to stay up on their two heads.)
		expect(overhead(sim, van, 0)).toBeGreaterThan(0.5);
		expect(overhead(sim, van, 1)).toBeGreaterThan(0.5);
		expect(props.position(van).y).toBeLessThan(2);
		expect(props.parted(van)).toBe(false);
		expect(props.inTheWay(van)).toBe(true);
		expect(lowest).toBeGreaterThan(-0.05);
	});

	it("dropped inside a wall, it puts nobody through the street", async () => {
		// (Carried up to the warehouse's wall, the van is in the wall when it's let go, and lodges there.)
		const { sim, van, lowest } = await vanOnHeads([13.4, 14.2], 240);
		const props = sim.props as NonNullable<typeof sim.props>;
		// (They were pushed 14 cm under the street, and back, for as long as it sat on them.)
		expect(lowest).toBeGreaterThan(-0.05);
		// Wherever it lodged, it isn't bearing on a head and solid to it.
		if (!props.parted(van)) {
			expect(overhead(sim, van, 0)).toBeGreaterThan(0.3);
			expect(overhead(sim, van, 1)).toBeGreaterThan(0.3);
		}
		const [me, them] = sim.fighters;
		run(
			sim,
			150,
			() => makeInput(-0.6, -0.8, 0),
			() => makeInput(-0.6, -0.8, 0),
		);
		expect(Math.min(me.pos.y, them.pos.y)).toBeGreaterThan(-0.05);
		expect(props.parted(van)).toBe(false);
	});

	it("a car with a fighter inside it moves off them, and is solid again once it has", async () => {
		// The first car is at (12.5, -5.5), 1.9 m wide.
		const sim = await city([10.9, -5.5], [3, -5.5]);
		const props = sim.props as NonNullable<typeof sim.props>;
		const [me] = sim.fighters;
		const car = props.position(0);
		// (Nothing in the game puts a fighter here; it stands for anything that leaves a prop inside one.)
		me.pos.x = car.x + 0.2;
		let lowest = 0;
		let gaveWay = false;
		for (let t = 0; t < 120; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			lowest = Math.min(lowest, me.pos.y);
			if (props.parted(0)) gaveWay = true;
		}
		expect(gaveWay).toBe(true);
		// The fighter stays put, on the street; it's the car that goes (to the side they were further from).
		expect(lowest).toBeGreaterThan(-0.05);
		expect(Math.hypot(me.pos.x - car.x - 0.2, me.pos.z - car.z)).toBeLessThan(0.1);
		expect(props.position(0).x).toBeLessThan(car.x - 1);
		expect(props.parted(0)).toBe(false);
		expect(props.inTheWay(0)).toBe(true);
	});

	/** The stick, for the first fighter to walk to a point: let go of once they're there. */
	const walkTo = (sim: Sim, x: number, z: number): InputFrame => {
		const [me] = sim.fighters;
		const dx = x - me.pos.x;
		const dz = z - me.pos.z;
		const d = Math.hypot(dx, dz);
		return d > 0.2 ? makeInput(dx / d, dz / d, 0) : NEUTRAL;
	};

	/** The first fighter sets down what they're holding, and walks along with it as it goes off, under the middle of it. */
	const setDownAndFollow =
		(sim: Sim, prop: number): Script =>
		(t) => {
			const at = sim.props?.position(prop) ?? { x: 0, z: 0 };
			return t === 0 ? makeInput(0, 0, Button.Grab) : walkTo(sim, at.x, at.z);
		};

	/** It's off them: in the way again like anything else, with all of both fighters outside it, and them on the street. */
	function expectOff(sim: Sim, prop: number) {
		const props = sim.props as NonNullable<typeof sim.props>;
		expect(props.parted(prop)).toBe(false);
		expect(props.inTheWay(prop)).toBe(true);
		for (const f of sim.fighters) {
			const r = f.def.radius;
			for (const up of [r, centreOffset(f.def), 2 * centreOffset(f.def)]) {
				expect(props.distanceTo(prop, { x: f.pos.x, y: f.pos.y + up, z: f.pos.z })).toBeGreaterThan(r);
			}
			expect(f.pos.y).toBeGreaterThan(-0.05);
		}
	}

	it("a car set down beside a parked one goes where there's room, not down over whoever had it", async () => {
		// They lift the first car (at (12.5, -5.5)) and walk with it to between the one parked at (12.4, 1.2) and
		// the bus shelter at (8.5, 4).
		const play = async () => {
			const sim = await city([10.8, -5.5], [2, -5.5]);
			const [me] = sim.fighters;
			run(sim, 20);
			run(sim, 200, (t) =>
				t === 0 ? makeInput(0, 0, Button.Grab) : t >= 41 && t <= 119 ? makeInput(0, 1, 0) : NEUTRAL,
			);
			expect(me.holding).toBe(0);
			const { x, z } = me.pos;
			// (It was sent at the shelter, which stopped it, and came to rest over them with the parked car on its other
			// side. They stood inside it, and it was solid to nothing of theirs, for as long as they stayed there.)
			run(sim, ON_FIGHTER.again, press(Button.Grab));
			expectOff(sim, 0);
			run(sim, 120);
			expectOff(sim, 0);
			// It's the car that goes: they stay where they were.
			expect(Math.hypot(me.pos.x - x, me.pos.z - z)).toBeLessThan(0.1);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});

	it("a van set down facing a wall goes off them too", async () => {
		// The warehouse's front wall faces the street at z = 14.5. (The opponent is inside, so that's the way they face.)
		const sim = await city([10.6, 7.6], [16, 20], true);
		const [me] = sim.fighters;
		run(sim, 25, press(Button.Grab));
		run(sim, 120, () => walkTo(sim, 16, 11));
		run(sim, 60, () => walkTo(sim, 16, 13.4));
		run(sim, 20);
		const van = me.holding;
		expect(sim.props?.kind(van)).toBe("van");
		run(sim, 120, press(Button.Grab));
		expectOff(sim, van);
	});

	it("it isn't sent off one fighter onto the other", async () => {
		// The first car is at (12.5, -5.5), 1.9 m wide. The opponent stands against the side of it that it would go to.
		const sim = await city([14.1, -5.5], [10.95, -5.5]);
		const [me] = sim.fighters;
		me.pos.x = (sim.props?.position(0).x ?? 0) + 0.2;
		run(sim, 120);
		expectOff(sim, 0);
	});

	it("stopped right beside someone, it's in their way again", async () => {
		const sim = await city([10.9, -5.5], [3, -5.5]);
		const props = sim.props as NonNullable<typeof sim.props>;
		const [me] = sim.fighters;
		me.pos.x = props.position(0).x + 0.2;
		// As it goes off them they're kept up against its side, 5 cm from it. (Nearer than counts as clear of it: it
		// never was, there, and so they could walk into it.)
		run(sim, 60, () => {
			if (props.parted(0)) me.pos.x = props.position(0).x + props.half(0).x + me.def.radius + 0.05;
			return NEUTRAL;
		});
		expectOff(sim, 0);
	});

	it("on them still when it should have been clear, it's sent off again", async () => {
		const sim = await city([10.8, -5.5], [2, -5.5]);
		run(sim, 60, press(Button.Grab));
		run(sim, 60, setDownAndFollow(sim, 0));
		expect(sim.props?.parted(0)).toBe(true);
		run(sim, 60);
		expectOff(sim, 0);
	});

	it("lifted again before it's clear of them, it's like any other once it's set down", async () => {
		const sim = await city([10.8, -5.5], [2, -5.5]);
		const [me] = sim.fighters;
		run(sim, 90, (t) => (t === 0 ? makeInput(0, 0, Button.Grab) : t > 40 && t <= 70 ? makeInput(0, 1, 0) : NEUTRAL));
		run(sim, 66, setDownAndFollow(sim, 0));
		expect(sim.props?.parted(0)).toBe(true);
		run(sim, 40, press(Button.Grab));
		expect(me.holding).toBe(0);
		expect(sim.props?.parted(0)).toBe(false);
		run(sim, 60, press(Button.Grab));
		expectOff(sim, 0);
	});

	it("let go with a post in it, it snaps the post: it doesn't hang there over their head", async () => {
		// A lamp post and a traffic light stand either side of them here, at (11.2, -11.2) and (13.4, -11.6).
		const sim = await city([10.8, -5.5], [12.5, 2]);
		const [me] = sim.fighters;
		run(sim, 25, press(Button.Grab));
		run(sim, 60, () => walkTo(sim, 12.4, -9.5));
		run(sim, 60, () => walkTo(sim, 12.4, -11.3));
		run(sim, 20);
		expect(me.holding).toBe(0);
		const events = run(sim, 120, press(Button.Grab));
		const snapped = of(events, "propHit").filter((e) => e.broke);
		expect(snapped.map((e) => sim.props?.kind(e.prop))).toContain("light");
		// (And it goes over: it's 4.4 m tall, so standing its middle is 2.2 m up.)
		for (const e of snapped) expect(sim.props?.position(e.prop).y).toBeLessThan(1.5);
		expectOff(sim, 0);
	});

	it("pushing against a car, or standing on its roof, doesn't move it", async () => {
		// The first car is at (12.5, -5.5), 1.9 m wide.
		const sim = await city([10.9, -5.5], [3, -5.5]);
		const props = sim.props as NonNullable<typeof sim.props>;
		const [, onTop] = sim.fighters;
		const at = props.position(0);
		// (The second is dropped onto its roof.)
		onTop.pos.x = 12.5;
		onTop.pos.y = 2.2;
		run(sim, 120, () => makeInput(1, 0, 0));
		expect(Math.hypot(onTop.pos.x - 12.5, onTop.pos.z + 5.5)).toBeLessThan(0.3);
		expect(onTop.pos.y).toBeGreaterThan(1);
		expect(props.parted(0)).toBe(false);
		const now = props.position(0);
		expect(Math.hypot(now.x - at.x, now.z - at.z)).toBeLessThan(0.05);
	});
});

describe("what a fighter carries is solid to walls", () => {
	/** How far a prop reaches from its middle along x and along z, as it's turned now. */
	const reach = (sim: Sim, prop: number): { x: number; z: number } => {
		const props = sim.props as NonNullable<typeof sim.props>;
		const half = props.half(prop);
		const c = Math.abs(Math.cos(props.yaw(prop)));
		const s = Math.abs(Math.sin(props.yaw(prop)));
		return { x: c * half.x + s * half.z, z: c * half.z + s * half.x };
	};

	/**
	 * Basalt lifts the van (at (12.6, 7.6)) and walks from point to point. `each` is called every tick
	 * the van is in their hands.
	 */
	async function carryVan(route: [number, number][], each: (sim: Sim, van: number) => void) {
		const sim = await city([10.6, 7.6], [4, 9], true);
		const [me] = sim.fighters;
		let leg = 0;
		let stood = 0;
		for (let t = 0; t < 900 && leg < route.length && stood < 90; t++) {
			const goal = route[leg] as [number, number];
			const gx = goal[0] - me.pos.x;
			const gz = goal[1] - me.pos.z;
			const d = Math.hypot(gx, gz);
			if (d < 0.25) {
				leg++;
				continue;
			}
			const from = { x: me.pos.x, z: me.pos.z };
			sim.step([t === 0 ? makeInput(0, 0, Button.Grab) : t > 24 ? makeInput(gx / d, gz / d, 0) : NEUTRAL, NEUTRAL]);
			stood = t > 24 && Math.hypot(me.pos.x - from.x, me.pos.z - from.z) < 0.005 ? stood + 1 : 0;
			if (me.holding >= 0) each(sim, me.holding);
		}
		return { sim, me, legs: leg };
	}

	it("carried at a building, a van stops at its wall, and its carrier where their hands would leave it", async () => {
		// The warehouse's front wall faces the street at z = 14.5.
		let furthest = 0;
		const { sim, me } = await carryVan(
			[
				[16, 10],
				[16, 14.4],
			],
			(s, van) => {
				furthest = Math.max(furthest, (s.props?.position(van).z ?? 0) + reach(s, van).z);
			},
		);
		// (It used to go two metres into the building.)
		expect(furthest).toBeGreaterThan(14.3);
		expect(furthest).toBeLessThan(14.5);
		// Still in their hands, over their head or nearly: they were stopped short of the wall with it.
		expect(me.action.kind).toBe("carry");
		const van = sim.props?.position(me.holding) ?? { x: 0, z: 0 };
		expect(Math.hypot(van.x - me.pos.x, van.z - me.pos.z)).toBeLessThan(1);
		expect(me.pos.z).toBeGreaterThan(13);
		expect(me.pos.z).toBeLessThan(14);
		expect(sim.destruction?.looseCount).toBe(0);
	});

	it("it stops at the boundary wall too", async () => {
		// (Its inner face is at x = 30.)
		let furthest = 0;
		const { me } = await carryVan([[29.6, 7.6]], (s, van) => {
			furthest = Math.max(furthest, (s.props?.position(van).x ?? 0) + reach(s, van).x);
		});
		expect(furthest).toBeGreaterThan(29.8);
		expect(furthest).toBeLessThan(30);
		expect(me.action.kind).toBe("carry");
	});

	it("beside a wall it isn't swung into it: it keeps the way it points until there's room, then comes round", async () => {
		const sim = await city([10.6, 7.6], [4, 9], true);
		const props = sim.props as NonNullable<typeof sim.props>;
		const [me] = sim.fighters;
		let furthest = 0;
		let swing = 0;
		let last = Number.NaN;
		let van = -1;
		/** Walk a fighter to a point (the other stands), watching the van each tick. */
		const walk = (who: 0 | 1, goal: [number, number]) => {
			const f = sim.fighters[who];
			for (let t = 0; t < 400; t++) {
				const gx = goal[0] - f.pos.x;
				const gz = goal[1] - f.pos.z;
				const d = Math.hypot(gx, gz);
				if (d < 0.25) break;
				const go = makeInput(gx / d, gz / d, 0);
				sim.step(who === 0 ? [go, NEUTRAL] : [NEUTRAL, go]);
				watch();
			}
		};
		const watch = () => {
			if (me.holding < 0) return;
			van = me.holding;
			furthest = Math.max(furthest, props.position(van).z + reach(sim, van).z);
			const yaw = props.yaw(van);
			if (!Number.isNaN(last)) swing = Math.max(swing, Math.abs(angleDelta(last, yaw)));
			last = yaw;
		};
		for (let t = 0; t < 26; t++) {
			sim.step([t === 0 ? makeInput(0, 0, Button.Grab) : NEUTRAL, NEUTRAL]);
			watch();
		}
		// Up to the warehouse's wall with it, lengthways along the wall (the opponent is off down the street).
		walk(0, [16, 12.6]);
		walk(0, [16, 13.4]);
		const along = reach(sim, van).z;
		expect(along).toBeLessThan(1.8);
		// The opponent comes round to the street side of them: facing them would swing the van's end into the wall.
		walk(1, [16, 7]);
		expect(me.action.kind).toBe("carry");
		expect(Math.abs(angleDelta(props.yaw(van), me.facing))).toBeGreaterThan(0.5);
		expect(reach(sim, van).z).toBeLessThan(along + 0.2);
		// Away from the wall, it comes round to the way they face.
		walk(0, [16, 9.5]);
		run(sim, 30);
		watch();
		expect(me.holding).toBe(van);
		expect(Math.abs(angleDelta(props.yaw(van), me.facing))).toBeLessThan(1e-3);
		expect(furthest).toBeLessThan(14.5);
		// And never snapped round, from the ground up.
		expect(swing).toBeLessThan(CARRY.turn + 1e-3);
	});

	it("nothing is lifted through a wall: it stays on its own side, out of their hands", async () => {
		// Two crates stand against the warehouse's front wall, outside; the fighter is inside it, by the wall.
		const sim = await city([14.4, 15.5], [3, 0]);
		const props = sim.props as NonNullable<typeof sim.props>;
		const [me] = sim.fighters;
		let crate = -1;
		let furthest = 0;
		const events = run(sim, THROW.lift + 20, (t) => {
			if (me.holding >= 0) crate = me.holding;
			if (crate >= 0) furthest = Math.max(furthest, props.position(crate).z + reach(sim, crate).z);
			return t === 0 ? makeInput(0, 0, Button.Grab) : NEUTRAL;
		});
		expect(of(events, "propLift")).toHaveLength(1);
		expect(props.kind(crate)).toBe("crate");
		expect(furthest).toBeLessThan(14.5);
		expect(me.holding).toBe(-1);
		expect(me.action.kind).toBe("free");
		expect(props.heldBy(crate)).toBe(-1);
		expect(props.position(crate).z).toBeLessThan(14.5);
	});
});

describe("training dummy and props", () => {
	it("attack mode picks things up and throws them at you", async () => {
		const { TrainingDummy } = await import("../src/sim/ai/trainingDummy");
		const sim = await city([0, 0], [6, -6]);
		// (A dummy that goes for something early: with some seeds it ends up in a corner of the back streets, out of
		// reach of anything it could lift, and whether it gets there is down to how the whole fight has gone.)
		const dummy = new TrainingDummy(2);
		dummy.mode = "attack";
		const [me, them] = sim.fighters;
		const events: SimEvent[] = [];
		for (let t = 0; t < 60 * 90; t++) {
			// Keep backing off now and then, so it has room to fetch something.
			const dx = them.pos.x - me.pos.x;
			const dz = them.pos.z - me.pos.z;
			const d = Math.hypot(dx, dz) || 1;
			const p1 = Math.floor(t / 200) % 2 === 0 && d < 9 ? makeInput(-dx / d, -dz / d, 0) : NEUTRAL;
			sim.step([p1, dummy.think(them, me, sim.props ?? undefined)]);
			events.push(...sim.drainEvents());
			me.hp = me.def.maxHp;
			them.hp = them.def.maxHp;
		}
		expect(of(events, "propLift").filter((e) => e.who === 1).length).toBeGreaterThan(0);
		expect(of(events, "propThrow").filter((e) => e.who === 1).length).toBeGreaterThan(0);
	}, 60_000);
});
