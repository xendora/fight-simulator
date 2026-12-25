import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { CARRY, canLift, carrySpeed, PROP_SPECS, type PropKind, THROW } from "../src/content/props";
import { LOOSE } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { centreOffset, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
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
		const events = run(sim, THROW.lift[1] + 10, press(Button.Grab));
		expect(of(events, "propLift")).toHaveLength(1);
		expect(me.action.kind).toBe("carry");
		expect(me.holding).toBeGreaterThanOrEqual(0);
		const props = sim.props;
		expect(props?.position(me.holding).y).toBeGreaterThan(2);
	});

	it("what's shown there to be picked up is what Grab picks up, and nothing's shown where it wouldn't", async () => {
		const arena = plainArena();
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: 9 },
		];
		const [kestrel, basalt] = heroes();
		for (const kind of Object.keys(PROP_SPECS) as PropKind[]) {
			if (kind === "person") continue;
			for (const who of [kestrel, basalt]) {
				for (const off of [0.3, THROW.reach - 0.1, THROW.reach + 0.3]) {
					arena.props = [{ kind, at: { x: 0, z: -(who.radius + PROP_SPECS[kind].half.z + off) }, yaw: 0 }];
					const sim = await Sim.create({ arena, fighters: [who, kestrel] });
					run(sim, 6);
					const [me] = sim.fighters;
					const shown = sim.liftable(me);
					const events = run(sim, 3, press(Button.Grab));
					expect(me.holding, `${who.name}, a ${kind} ${off.toFixed(1)} m off`).toBe(shown);
					expect(of(events, "propLift")).toHaveLength(shown >= 0 ? 1 : 0);
					// (What's planted in the street has to be snapped off first.)
					const there = canLift(kind, who) && !PROP_SPECS[kind].anchored;
					expect(shown >= 0, `${who.name}, a ${kind} ${off.toFixed(1)} m off`).toBe(off < THROW.reach && there);
					// (Nor with it already in hand; and from further off only if that's what's asked.)
					if (shown >= 0) expect(sim.liftable(me)).toBe(-1);
					sim.dispose();
				}
			}
		}
	});

	it("with the opponent right there Grab is for them, and nothing's shown", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 2.3, CRATE[1]]);
		expect(sim.liftable(sim.fighters[0])).toBe(-1);
		expect(sim.liftable(sim.fighters[0], 6)).toBeGreaterThanOrEqual(0);
	});

	it("something light is up and away in about half the time a car takes, and slows them down less", async () => {
		const away = async (kind: PropKind) => {
			const arena = plainArena();
			arena.props = [{ kind, at: { x: 0, z: -(0.8 + PROP_SPECS[kind].half.z) }, yaw: 0 }];
			arena.spawns = [
				{ x: 0, y: 0, z: 0 },
				{ x: 0, y: 0, z: 9 },
			];
			const sim = await Sim.create({ arena });
			sims.push(sim);
			// (As soon as it'll come.)
			const [me] = sim.fighters;
			for (let t = 0; t < 90; t++) {
				const events = run(sim, 1, () =>
					makeInput(0, 0, t === 0 ? Button.Grab : me.action.kind === "carry" ? Button.Kick : 0),
				);
				if (of(events, "propThrow").length > 0) return t;
			}
			return Number.NaN;
		};
		const took = { bin: await away("bin"), crate: await away("crate"), car: await away("car") };
		expect(took.bin).toBeLessThan(0.62 * took.car);
		expect(took.crate).toBeLessThan(0.7 * took.car);
		expect(took.car).toBeLessThanOrEqual(THROW.lift[1] + THROW.release[1] + 3);
		expect(carrySpeed("crate")).toBeGreaterThan(carrySpeed("car") + 0.1);
	});

	it("one that lands opens a combo: in after it on a dash, the next blow lands while they're still reeling", async () => {
		for (const far of [6, 9]) {
			const arena = plainArena();
			arena.props = [{ kind: "crate", at: { x: 0, z: -1.2 }, yaw: 0 }];
			arena.spawns = [
				{ x: 0, y: 0, z: 0 },
				{ x: 0, y: 0, z: far },
			];
			const sim = await Sim.create({ arena });
			sims.push(sim);
			const me = sim.fighters[0];
			let landed = -1;
			const events: SimEvent[] = [];
			for (let t = 0; t < 160; t++) {
				const since = landed < 0 ? -1 : t - landed;
				const lift = t === 0 ? Button.Grab : me.action.kind === "carry" ? Button.Kick : 0;
				// (They're seen to be hit; and then, Dodge tapped at them and Punch.)
				const dash = since >= 14 && since < 17 ? Button.Dodge : since === 20 ? Button.Punch : 0;
				const now = run(sim, 1, () => makeInput(0, since >= 14 ? 1 : 0, landed < 0 ? lift : dash));
				if (landed < 0 && of(now, "hit").some((h) => h.move === "thrownProp")) landed = t;
				events.push(...now);
			}
			const hits = of(events, "hit").filter((h) => h.victim === 1);
			expect(hits[0]?.move, `from ${far} m`).toBe("thrownProp");
			expect(hits[1]?.combo, `from ${far} m`).toBe(2);
			expect(hits[1]?.move).not.toBe("thrownProp");
		}
	});

	it("a car leaves them up in the air for a good while", async () => {
		const arena = plainArena();
		arena.props = [{ kind: "car", at: { x: 0, z: -3 }, yaw: 0 }];
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: 8 },
		];
		const [kestrel, basalt] = heroes();
		const sim = await Sim.create({ arena, fighters: [basalt, kestrel] });
		sims.push(sim);
		const them = sim.fighters[1];
		let up = 0;
		let top = 0;
		run(sim, 200, (t) => {
			if (!them.grounded) up++;
			top = Math.max(top, them.pos.y);
			return makeInput(0, 0, t === 0 ? Button.Grab : sim.fighters[0].action.kind === "carry" ? Button.Kick : 0);
		});
		expect(top).toBeGreaterThan(1);
		expect(up).toBeGreaterThan(30);
	});

	it("throwing it hits the opponent: damage and a stagger", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [, them] = sim.fighters;
		const events = run(sim, 120, (t) =>
			t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift[1] + 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL,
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

	it("with them lying right there it's a pick-up all the same, unless it has them by the ankle", async () => {
		/** Lying there with their feet this way: what a press of Grab does, and whether it was said it would. */
		const beside = async (feet: number, x = 0, z = 0.95) => {
			const [mx, mz] = [CRATE[0] - x, CRATE[1] - z];
			const sim = await city([mx, mz], [mx - 1.8, mz]);
			const [me, them] = sim.fighters;
			them.facing = feet;
			setAction(them, "knockdown", 90);
			const shown = sim.liftable(me);
			run(sim, 12, press(Button.Grab));
			return [shown >= 0, me.holding >= 0 ? "picked up" : me.action.kind];
		};
		// (Their feet are the way they face: away from there, and at them. And at them, with the crate in the way of the swing.)
		expect(await beside(-Math.PI / 2)).toEqual([true, "picked up"]);
		expect(await beside(Math.PI / 2)).toEqual([false, "legSmash"]);
		expect(await beside(Math.PI / 2, 0.95, 0)).toEqual([true, "picked up"]);
	});

	it("a thrown crate can be blocked", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [, them] = sim.fighters;
		const events = run(
			sim,
			120,
			(t) =>
				t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift[1] + 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL,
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
				t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift[1] + 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL;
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
		run(sim, THROW.lift[1] + 4, press(Button.Grab));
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
		run(sim, THROW.lift[1] + 4, press(Button.Grab));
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
			const events = run(sim, THROW.lift[1] + 4, press(Button.Grab));
			expect(of(events, "propLift")).toHaveLength(1);
			expect(sim.props?.kind(sim.fighters[0].holding)).toBe("car");
		}
		// The van is at (12.6, 7.6), 2.1 m wide.
		const weak = await city([10.6, 7.6], [3, 7.6]);
		expect(of(run(weak, 30, press(Button.Grab)), "propLift")).toHaveLength(0);
		const strong = await city([10.6, 7.6], [3, 7.6], true);
		expect(of(run(strong, THROW.lift[1] + 4, press(Button.Grab)), "propLift")).toHaveLength(1);
		expect(strong.props?.kind(strong.fighters[0].holding)).toBe("van");
	});

	it("a car thrown at someone knocks them flying", async () => {
		const sim = await city([10.6, -5.5], [3, -5.5], true);
		const [, them] = sim.fighters;
		let flew = false;
		run(sim, 150, (t) => {
			if (them.action.kind === "launched") flew = true;
			return t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift[1] + 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL;
		});
		expect(flew).toBe(true);
		expect(them.hp).toBeLessThan(them.def.maxHp - 100);
	});

	/** Basalt with one of these beside him, and someone standing this far off: thrown at them, in the open. */
	async function thrown(kind: PropKind, far: number) {
		const arena = cityArena();
		const { half } = PROP_SPECS[kind];
		arena.structures = [];
		arena.crowd = 0;
		arena.props = [{ kind, at: { x: half.x + 0.9, z: 0 }, yaw: 0 }];
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: -far, y: 0, z: 0 },
		];
		const [kestrel, basalt] = heroes();
		const sim = await Sim.create({ arena, fighters: [basalt, kestrel] });
		sims.push(sim);
		for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		const props = sim.props as Props;
		const them = sim.fighters[1];
		/** The air between it and their body (less than nothing: it's inside them). */
		const air = () => {
			const r = them.def.radius;
			let least = Number.POSITIVE_INFINITY;
			// (All the way up the line up the middle of them, to the top of it: it's often the head that's hit.)
			const top = 2 * centreOffset(them.def) - 2 * r;
			for (let k = 0; k <= 60; k++) {
				const y = them.pos.y + r + (top * k) / 60;
				least = Math.min(least, props.distanceTo(0, { x: them.pos.x, y, z: them.pos.z }) - r);
			}
			return least;
		};
		const script: Script = (t) =>
			t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift[1] + 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL;
		return { sim, props, them, air, script };
	}

	it("what's thrown hits them where it touches them, and is marked there", async () => {
		for (const kind of ["crate", "barrier", "bench", "car", "van"] as const) {
			for (const far of [4, 7, 11]) {
				const { sim, them, air, script } = await thrown(kind, far);
				let hit: Extract<SimEvent, { type: "hit" }> | undefined;
				for (let t = 0; t < 160 && !hit; t++)
					hit = of(
						run(sim, 1, () => script(t)),
						"hit",
					)[0];
				expect(hit?.move, `${kind} from ${far} m`).toBe("thrownProp");
				expect(Math.abs(air()), `${kind} from ${far} m: air`).toBeLessThan(0.05);
				const at = (hit as { point: { x: number; y: number; z: number } }).point;
				const off = Math.hypot(at.x - them.pos.x, at.z - them.pos.z);
				expect(off, `${kind} from ${far} m: marked`).toBeLessThan(them.def.radius + 0.25);
				expect(at.y).toBeGreaterThan(them.pos.y + 0.6);
			}
		}
	});

	it("a crate springs back off them, to one side; a car goes on, sends them ahead of it, and doesn't end up on top of them", async () => {
		const goesOn = async (kind: PropKind, far: number) => {
			const { sim, props, them, air, script } = await thrown(kind, far);
			let from: { x: number; z: number; them: number; tick: number } | null = null;
			let least = Number.POSITIVE_INFINITY;
			for (let t = 0; t < 330; t++) {
				const hit = of(
					run(sim, 1, () => script(t)),
					"hit",
				)[0];
				if (hit && !from) from = { x: props.position(0).x, z: props.position(0).z, them: them.pos.x, tick: t };
				if (!from) continue;
				// (Held on the contact while they are.)
				if (t < from.tick + 6) expect(props.position(0).x).toBeCloseTo(from.x, 5);
				if (t > from.tick + 8) least = Math.min(least, air());
			}
			if (!from) throw new Error("missed");
			// (It's thrown along -x.)
			const off = Math.abs(props.position(0).z - from.z);
			return { on: from.x - props.position(0).x, off, theirs: from.them - them.pos.x, least };
		};
		for (const far of [4, 7, 11]) {
			// (Back toward whoever threw it, but out of their way as they come in after it.)
			const crate = await goesOn("crate", far);
			expect(crate.on).toBeLessThan(-0.6);
			expect(crate.off).toBeGreaterThan(0.8);
			expect(Math.hypot(crate.on, crate.off)).toBeGreaterThan(1.2);
			const car = await goesOn("car", far);
			expect(car.on).toBeGreaterThan(1);
			expect(car.theirs).toBeGreaterThan(car.on);
			expect(car.least).toBeGreaterThan(-0.05);
		}
	});

	it("what goes by them goes by", async () => {
		const pass = async (off: number) => {
			const { sim, props, them } = await thrown("barrier", 6);
			// (Put in the air beside their path and let go of there, rather than aimed at them. It's end on.)
			props.lift(0, 0);
			props.carry(0, { x: them.pos.x + 3, y: 1.2, z: them.pos.z + off }, 0);
			run(sim, 1);
			props.release(0, { x: -14, y: 1.5, z: 0 }, 0, sim.tick, true);
			let least = Number.POSITIVE_INFINITY;
			let hits = 0;
			for (let t = 0; t < 30; t++) {
				hits += of(run(sim, 1), "hit").length;
				least = Math.min(least, Math.hypot(props.position(0).x - them.pos.x, props.position(0).z - them.pos.z));
			}
			return { hits, least };
		};
		expect((await pass(0)).hits).toBe(1);
		// (Its ends would reach them, if it were a ball.)
		const { half } = PROP_SPECS.barrier;
		for (const off of [1.25, -1.25]) {
			const by = await pass(off);
			expect(by.hits).toBe(0);
			expect(by.least).toBeLessThan(Math.hypot(half.x, half.y, half.z) + 0.3);
		}
	});

	it("a prop thrown into a building smashes through the wall", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [me, them] = sim.fighters;
		run(sim, THROW.lift[1] + 4, press(Button.Grab));
		// Carry it round to face the kiosk (front wall at z = -18.5), with them on the far side of it.
		me.pos.x = 0;
		me.pos.z = -12.5;
		them.pos.x = 0;
		them.pos.z = -27;
		run(sim, 20);
		const events = run(sim, 90, press(Button.Kick));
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
				t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift[1] + 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL,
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

	it("is sent off them the way it has room to go: not into a post, and along it with one on either side", async () => {
		const { half } = PROP_SPECS.car;
		/** A car over a fighter a little to one side of its middle, with a lamp post right beside it on these sides. */
		const beside = async (sides: readonly number[]) => {
			const arena = plainArena();
			arena.props = [
				{ kind: "car", at: { x: 0, z: 0 }, yaw: 0 },
				...sides.map((s) => ({ kind: "lamp" as const, at: { x: s * (half.x + 0.4), z: 0.2 }, yaw: 0 })),
			];
			arena.spawns = [
				{ x: 5, y: 0, z: 0 },
				{ x: 9, y: 0, z: 0 },
			];
			const [k, bas] = heroes();
			const sim = await Sim.create({ arena, fighters: [k, bas] });
			sims.push(sim);
			for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
			const props = sim.props as NonNullable<typeof sim.props>;
			const [me] = sim.fighters;
			me.pos.x = me.prevPos.x = 0.35;
			for (let t = 0; t < 150; t++) sim.step([NEUTRAL, NEUTRAL]);
			for (let s = 0; s < sides.length; s++) expect(props.standing(1 + s), `post ${s}`).toBe(true);
			expect(props.parted(0)).toBe(false);
			expect(overhead(sim, 0, 0)).toBeGreaterThan(0.3);
			return props.position(0);
		};
		// (Nothing there: across it, to the side they're further from.)
		expect((await beside([])).x).toBeLessThan(-1);
		expect((await beside([-1])).x).toBeGreaterThan(1);
		const along = await beside([-1, 1]);
		expect(Math.abs(along.x)).toBeLessThan(0.5);
		expect(Math.abs(along.z)).toBeGreaterThan(half.z);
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

	/** How far a prop is from someone lying down: from the line from their head to their feet. */
	const fromBody = (sim: Sim, prop: number, who: 0 | 1): number => {
		const f = sim.fighters[who];
		let least = Infinity;
		for (let along = -0.95; along <= 0.8; along += 0.05) {
			const at = { x: f.pos.x + Math.sin(f.facing) * along, y: 0.22, z: f.pos.z + Math.cos(f.facing) * along };
			least = Math.min(least, sim.props?.distanceTo(prop, at) ?? 0);
		}
		return least;
	};

	it("a car a blast sends down across the legs of someone lying there goes off them", async () => {
		const sim = await city([-20, -12], [0, -12]);
		const props = sim.props as NonNullable<typeof sim.props>;
		const them = sim.fighters[0];
		// Flat on their back at the foot of the boundary wall, their feet to the street, with the car coming in
		// broadside, over their shins. (It was only looked for over the middle of them: it landed on their legs.)
		Object.assign(them.pos, { x: 5.2, y: 0, z: 29.5 });
		them.facing = Math.PI;
		setAction(them, "knockdown", 40);
		const car = props.colliderOf(0)?.parent();
		car?.setTranslation({ x: 5.2, y: 1.7, z: 26.9 }, true);
		car?.setRotation({ x: 0.1, y: Math.SQRT1_2, z: 0.05, w: Math.SQRT1_2 }, true);
		car?.setLinvel({ x: -0.5, y: -1.5, z: 5 }, true);
		let nearest = Infinity;
		for (let t = 0; t < 40; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			nearest = Math.min(nearest, fromBody(sim, 0, 0));
		}
		expect(them.action.kind).toBe("knockdown");
		expect(nearest).toBeGreaterThan(0.1);
		run(sim, 60);
		expect(props.position(0).y).toBeLessThan(0.8);
		expect(Math.hypot(props.position(0).x - them.pos.x, props.position(0).z - them.pos.z)).toBeGreaterThan(2);
		expect(props.inTheWay(0)).toBe(true);
	});

	it("one that's parked stays where it is with someone lying up against it", async () => {
		// The first car is at (12.5, -5.5), 1.9 m wide.
		const sim = await city([10.9, -5.5], [3, -5.5]);
		const props = sim.props as NonNullable<typeof sim.props>;
		const [me] = sim.fighters;
		const at = props.position(0);
		me.facing = Math.PI / 2;
		setAction(me, "knockdown", 40);
		let gaveWay = false;
		for (let t = 0; t < 39; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			if (props.parted(0)) gaveWay = true;
		}
		// (By the simulation's reckoning their legs are under it. It's the drawing that finds them room beside it.)
		expect(me.action.kind).toBe("knockdown");
		expect(fromBody(sim, 0, 0)).toBeLessThan(0.05);
		expect(gaveWay).toBe(false);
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
		// (Its inner face is at x = 30. Round the motorbike that's parked on the way there.)
		let furthest = 0;
		const { me } = await carryVan(
			[
				[16, 10.4],
				[29.6, 10.4],
			],
			(s, van) => {
				furthest = Math.max(furthest, (s.props?.position(van).x ?? 0) + reach(s, van).x);
			},
		);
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
		const events = run(sim, THROW.lift[1] + 20, (t) => {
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
	});
});
