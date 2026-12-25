import { afterEach, describe, expect, it } from "vitest";
import { bodyScale, heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { PROP_SPECS, type PropKind, PUNT, THROW } from "../src/content/props";
import { isPost, SWINGS, SWUNG, swingOf, swingReach } from "../src/content/swings";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** Whatever can be swung, and whatever can only be thrown. */
const SWUNG_KINDS = (Object.keys(PROP_SPECS) as PropKind[]).filter((k) => swingOf(k));

/** Basalt with one of these overhead, and Kestrel so far in front of him, looking at him. */
async function holding(kind: PropKind, far: number) {
	const [kestrel, basalt] = heroes();
	const arena = plainArena();
	const { half } = PROP_SPECS[kind];
	arena.props = [{ kind, at: { x: -1.2 - half.x, z: 0 }, yaw: 0 }];
	arena.spawns = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: 9 },
	];
	const sim = await Sim.create({ arena, fighters: [basalt, kestrel] });
	sims.push(sim);
	const [me, them] = sim.fighters;
	const props = sim.props as Props;
	const events: SimEvent[] = [];
	const step = (a: InputFrame, b: InputFrame = NEUTRAL) => {
		sim.step([a, b]);
		events.push(...sim.drainEvents());
	};
	for (let i = 0; i < 5; i++) step(NEUTRAL);
	if (isPost(kind)) {
		// (Snapped off at the foot, and lying in the road.)
		props.hit(0, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0 }, 1000);
		for (let i = 0; i < 120; i++) step(NEUTRAL);
	}
	const at = props.position(0);
	me.pos.x = at.x + half.x + me.def.radius + 0.1;
	me.pos.z = at.z;
	them.pos.x = me.pos.x;
	them.pos.z = me.pos.z + 9;
	step(makeInput(0, 0, Button.Grab));
	for (let i = 0; i < 60 && me.action.kind !== "carry"; i++) step(NEUTRAL);
	expect(me.action.kind, kind).toBe("carry");
	them.pos.x = me.pos.x;
	them.pos.z = me.pos.z + far;
	them.facing = Math.PI;
	me.facing = 0;
	for (let i = 0; i < 6; i++) step(NEUTRAL);
	events.length = 0;
	return { sim, me, them, props, events, step };
}

/** Within its reach, but not on top of each other. */
const within = (kind: PropKind) => {
	const [kestrel, basalt] = heroes();
	return Math.max(1.8, Math.min(swingReach(kind, bodyScale(basalt), kestrel.radius) - 0.3, 3));
};

describe("Punch with something in your hands swings it", () => {
	it("lands with each kind there is, and stepping in from a little out of reach", async () => {
		const [kestrel, basalt] = heroes();
		for (const kind of SWUNG_KINDS) {
			for (const far of [within(kind), swingReach(kind, bodyScale(basalt), kestrel.radius) + 1]) {
				const { me, them, events, step } = await holding(kind, far);
				for (let i = 0; i < 110; i++) step(i === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL);
				const hits = of(events, "hit").filter((e) => e.move === "swing");
				expect(hits, `${kind} from ${far.toFixed(1)} m`).toHaveLength(1);
				expect(of(events, "swing")).toHaveLength(1);
				expect(them.hp, kind).toBeLessThan(them.def.maxHp);
				expect(hits[0]?.launch, kind).toBe(swingOf(kind)?.reels === null);
				expect(me.hp).toBe(me.def.maxHp);
			}
		}
	});

	it("hurts by what it is: a van more than a car, a car than a bench, a bench than a bin", async () => {
		const hurt = async (kind: PropKind) => {
			const { them, step } = await holding(kind, within(kind));
			for (let i = 0; i < 60; i++) step(i === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL);
			return them.def.maxHp - them.hp;
		};
		const [van, car, bench, crate, bin] = [
			await hurt("van"),
			await hurt("car"),
			await hurt("bench"),
			await hurt("crate"),
			await hurt("bin"),
		];
		expect(van).toBeGreaterThan(car);
		expect(car).toBeGreaterThan(1.5 * bench);
		expect(bench).toBeGreaterThan(crate);
		expect(crate).toBeGreaterThan(bin);
	});

	it("is guarded, ducked if it's swung level, and parried out of their hands", async () => {
		for (const kind of ["crate", "bench", "car"] as const) {
			const s = swingOf(kind);
			if (!s) throw new Error(kind);
			// Behind a guard it costs a little, and is held.
			const guard = await holding(kind, within(kind));
			for (let i = 0; i < 80; i++)
				guard.step(i === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL, makeInput(0, 0, Button.Block));
			expect(of(guard.events, "hit"), kind).toHaveLength(0);
			expect(
				of(guard.events, "block").some((e) => e.move === "swing"),
				kind,
			).toBe(true);
			expect(guard.them.def.maxHp - guard.them.hp).toBeLessThan(0.05 * guard.them.def.maxHp);
			// Ducked: only what's swung level goes over.
			const duck = await holding(kind, within(kind));
			for (let i = 0; i < 80; i++) {
				const now = duck.me.action.kind === "swing" && duck.me.action.frame === s.startup - 3;
				duck.step(i === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL, now ? makeInput(0, 0, Button.Dodge) : NEUTRAL);
			}
			expect(of(duck.events, "hit").length, kind).toBe(s.how === "round" ? 0 : 1);
			expect(of(duck.events, "slip").length, kind).toBe(s.how === "round" ? 1 : 0);
			// Parried, it goes out of their hands, and they're left open.
			const parry = await holding(kind, within(kind));
			let pressed = false;
			for (let i = 0; i < 80; i++) {
				const now = parry.me.action.kind === "swing" && parry.me.action.frame >= s.startup - 1;
				parry.step(i === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL, now ? makeInput(0, 0, Button.Block) : NEUTRAL);
				pressed ||= now;
			}
			expect(pressed).toBe(true);
			expect(of(parry.events, "parry"), kind).toHaveLength(1);
			expect(of(parry.events, "hit"), kind).toHaveLength(0);
			expect(parry.me.holding, kind).toBe(-1);
		}
	});

	it("breaks what breaks, keeps what doesn't, and leaves what's too heavy on the ground", async () => {
		const left = async (kind: PropKind) => {
			const { me, props, step } = await holding(kind, 14);
			for (let i = 0; i < 160; i++) step(i === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL);
			return { held: me.holding === 0, there: props.present(0), high: props.present(0) ? props.position(0).y : 0 };
		};
		// (Swung at nothing: the crate goes on the street.)
		expect((await left("crate")).there).toBe(false);
		expect((await left("bench")).held).toBe(true);
		for (const kind of ["barrier", "car", "van"] as const) {
			const { held, there, high } = await left(kind);
			expect(held, kind).toBe(false);
			expect(there, kind).toBe(true);
			expect(high, kind).toBeLessThan(PROP_SPECS[kind].half.y + 0.2);
		}
	});

	it("a post is done for the third time it lands: out of their hands, and left in the road", async () => {
		const { me, them, props, events, step } = await holding("lamp", within("lamp"));
		let landed = 0;
		for (let n = 0; n < 5 && me.holding === 0; n++) {
			them.pos.x = me.pos.x;
			them.pos.y = 0;
			them.pos.z = me.pos.z + within("lamp");
			them.facing = Math.PI;
			for (let i = 0; i < 200; i++) {
				const free = me.action.kind === "carry" && them.action.kind === "free" && i > 4;
				if (free) {
					// (Back in front of whoever has it.)
					them.pos.x = me.pos.x + Math.sin(me.facing) * within("lamp");
					them.pos.z = me.pos.z + Math.cos(me.facing) * within("lamp");
					break;
				}
				step(NEUTRAL);
			}
			for (let i = 0; i < 30; i++) step(i === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL);
			landed = of(events, "hit").filter((e) => e.move === "swing").length;
		}
		expect(landed).toBe(SWUNG.post);
		expect(me.holding).toBe(-1);
		for (let i = 0; i < 120; i++) step(NEUTRAL);
		expect(props.present(0)).toBe(true);
		expect(props.position(0).y).toBeLessThan(0.5);
	});

	it("goes through the wall of a building it's swept into, and is stopped short by the walls round the block", async () => {
		// (The names are for the call-outs.)
		expect(new Set(Object.values(SWINGS).map((s) => s.name)).size).toBe(3);
		const { sim, me, them, step, events } = await holding("bench", 12);
		const wall = sim.arena.halfSize ?? 30;
		me.pos.z = wall - me.def.radius - 0.4;
		them.pos.z = me.pos.z - 9;
		me.facing = Math.PI / 2;
		for (let i = 0; i < 60; i++) step(i === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL);
		expect(of(events, "swing")).toHaveLength(1);
		const box = sim.props?.position(0);
		expect(Math.abs(box?.z ?? 99)).toBeLessThan(wall);
	});

	it("what can't be swung is thrown by either button", async () => {
		for (const button of [Button.Punch, Button.Kick]) {
			const { events, step } = await holding("barrel", 7);
			for (let i = 0; i < 40; i++) step(i === 0 ? makeInput(0, 0, button) : NEUTRAL);
			expect(of(events, "propThrow")).toHaveLength(1);
			expect(of(events, "swing")).toHaveLength(0);
		}
	});

	it("replays exactly", async () => {
		const play = async () => {
			const { sim, step } = await holding("bench", 2.6);
			for (let i = 0; i < 200; i++) step(i % 70 === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});

describe("Kick by something loose sends it at them", () => {
	/** Kestrel with one of these lying by him (this way from him, sizes aside), and Basalt this far off in front. */
	async function lying(kind: PropKind, way: [number, number], far: number, theirs: (t: number) => InputFrame) {
		const [kestrel, basalt] = heroes();
		const arena = plainArena();
		const { half } = PROP_SPECS[kind];
		arena.props = [{ kind, at: { x: way[0] * (0.45 + half.x + 0.15), z: way[1] * (0.45 + half.z + 0.25) }, yaw: 0 }];
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: far },
		];
		const sim = await Sim.create({ arena, fighters: [kestrel, basalt] });
		sims.push(sim);
		for (let i = 0; i < 8; i++) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		const events: SimEvent[] = [];
		for (let t = 0; t < 100; t++) {
			sim.step([t === 0 ? makeInput(0, 0, Button.Kick) : NEUTRAL, theirs(t)]);
			events.push(...sim.drainEvents());
		}
		return { sim, events, kicked: of(events, "propThrow").filter((e) => e.kicked).length };
	}
	const still = () => NEUTRAL;

	it("whatever's light enough, lying between them or a little to the side", async () => {
		for (const kind of ["crate", "bin", "bench"] as const)
			for (const way of [
				[0, 1],
				[0.7, 0.5],
			] as [number, number][]) {
				const { sim, events, kicked } = await lying(kind, way, 6, still);
				expect(kicked, `${kind} ${way}`).toBe(1);
				expect(
					of(events, "hit").some((e) => e.move === "thrownProp" && e.attacker === 0),
					`${kind} ${way}`,
				).toBe(true);
				expect(sim.fighters[1].hp).toBeLessThan(sim.fighters[1].def.maxHp);
			}
	});

	it("does less than throwing it, and can be guarded or walked out of the way of", async () => {
		const spec = PROP_SPECS.crate;
		const { sim } = await lying("crate", [0, 1], 6, still);
		const did = sim.fighters[1].def.maxHp - sim.fighters[1].hp;
		expect(PUNT.force).toBeLessThan(1);
		expect(did).toBeGreaterThan(0);
		expect(spec.breaks).not.toBe("snap");
		const guarded = await lying("crate", [0, 1], 6, () => makeInput(0, 0, Button.Block));
		expect(of(guarded.events, "hit")).toHaveLength(0);
		expect(of(guarded.events, "block").some((e) => e.move === "thrownProp")).toBe(true);
		const walked = await lying("crate", [0, 1], 8, () => makeInput(1, 0, 0));
		expect(of(walked.events, "hit")).toHaveLength(0);
	});

	it("is an ordinary kick close to them, with it behind, or with something too heavy", async () => {
		expect((await lying("crate", [0, 1], PUNT.clearOf - 0.2, still)).kicked).toBe(0);
		expect((await lying("crate", [0, -1], 6, still)).kicked).toBe(0);
		const barrier = await lying("barrier", [0, 1], 6, still);
		expect(barrier.kicked).toBe(0);
		expect(of(barrier.events, "attack").length).toBeGreaterThan(0);
		expect(PROP_SPECS.barrier.mass).toBeGreaterThan(PUNT.mass);
	});
});

it("something light is up in half the time something heavy is", () => {
	expect(THROW.lift[0]).toBeLessThanOrEqual(THROW.lift[1] / 2);
});
