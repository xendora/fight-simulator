import { afterEach, describe, expect, it } from "vitest";
import { AI_LEVELS } from "../src/content/ai";
import { cityArena } from "../src/content/city";
import { units } from "../src/content/damage";
import { type FighterDef, heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { CHARGE } from "../src/content/power";
import { COVERS, PROP_SPECS, type PropDef, type PropKind } from "../src/content/props";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { KNOCKDOWN } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { shielded } from "../src/sim/guard";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";

/**
 * Three things in the street that are each something new to do: a motorbike to sling along the ground, a manhole cover to
 * hold up or to throw flat, and a junction box that goes off through whoever's by it.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
const [KESTREL, BASALT, VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];
const press = (button: number) => makeInput(0, 0, button);
type Plays = (t: number, sim: Sim) => InputFrame;

/** One of these in the road beside the first of them, and the other so far off, on bare ground. */
async function street(kind: PropKind, far: number, me = KESTREL, them = BASALT) {
	const arena = plainArena();
	const { half } = PROP_SPECS[kind];
	const side = kind === "bike";
	arena.props = [{ kind, at: { x: 0, z: -(0.75 + (side ? half.x : half.z)) }, yaw: side ? Math.PI / 2 : 0 }];
	arena.spawns = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: far },
	];
	const sim = await Sim.create({ arena, fighters: [me, them] });
	sims.push(sim);
	const events: SimEvent[] = [];
	const step = (a: InputFrame, b: InputFrame = NEUTRAL) => {
		sim.step([a, b]);
		events.push(...sim.drainEvents());
	};
	return { sim, props: sim.props as Props, events, step, me: sim.fighters[0], them: sim.fighters[1] };
}

/** The same, with it in their hands (picked up with the other a good way off, who's then as near as that). */
async function holding(kind: PropKind, far: number, me = KESTREL, them = BASALT) {
	const on = await street(kind, 9, me, them);
	on.step(press(Button.Grab));
	for (let t = 0; t < 60 && on.me.action.kind !== "carry"; t++) on.step(NEUTRAL);
	expect(on.me.action.kind, `${kind} lifted`).toBe("carry");
	on.them.pos.x = on.me.pos.x;
	on.them.pos.z = on.me.pos.z + far;
	for (let t = 0; t < 4; t++) on.step(NEUTRAL);
	on.events.length = 0;
	return on;
}

/** Let go of at the other one, who does this about it (by the tick since it left their hands). */
async function letFly(kind: PropKind, far: number, button: number, does: Plays = () => NEUTRAL, them = BASALT) {
	const on = await holding(kind, far, KESTREL, them);
	on.step(press(button));
	const met = () => on.events.find((e) => ["hit", "block", "parry", "catch"].includes(e.type));
	let gone = -1;
	// (How far off level it got, on its way.)
	let tips = 0;
	for (let t = 0; t < 130; t++) {
		on.step(NEUTRAL, gone < 0 ? NEUTRAL : does(on.sim.tick - gone, on.sim));
		if (gone < 0 && of(on.events, "propThrow").length > 0) gone = on.sim.tick;
		const { x, z } = on.props.lay(0);
		if (gone >= 0 && on.sim.tick - gone < 12 && !met()) tips = Math.max(tips, 2 * (x * x + z * z));
	}
	expect(gone).toBeGreaterThan(0);
	const how = met();
	return { ...on, gone, met: how, tips, lands: how ? how.tick - gone : -1 };
}

/** Kicked open by one of them (from `KICKS` off it), with the other so far off it on the far side. */
const KICKS = 1.15;
async function broken(far: number, by: 0 | 1 = 0) {
	const arena = plainArena();
	arena.props = [{ kind: "junction", at: { x: 0, z: 0 }, yaw: 0 }];
	arena.spawns = [
		{ x: by === 0 ? -KICKS : -far, y: 0, z: 0 },
		{ x: by === 1 ? KICKS : far, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena, fighters: [KESTREL, BASALT] });
	sims.push(sim);
	const props = sim.props as Props;
	const events: SimEvent[] = [];
	const step = (a: InputFrame = NEUTRAL, b: InputFrame = NEUTRAL) => {
		sim.step([a, b]);
		events.push(...sim.drainEvents());
	};
	for (let t = 0; t < 60 && of(events, "crackle").length === 0; t++) {
		const kick = t === 5 ? press(Button.Kick) : NEUTRAL;
		step(by === 0 ? kick : NEUTRAL, by === 1 ? kick : NEUTRAL);
	}
	const [open] = of(events, "crackle");
	expect(open, "one kick opens it").toBeDefined();
	return { sim, props, events, step, opened: open?.tick ?? 0, one: sim.fighters[0], two: sim.fighters[1] };
}
const shocks = (events: readonly SimEvent[]) => of(events, "hit").filter((e) => e.move === "shock");

const held =
	(button: number, from: number, to = 999): Plays =>
	(t) =>
		t >= from && t < to ? press(button) : NEUTRAL;

describe("a motorbike", () => {
	it("is lifted by anyone, sooner than a car, and Kick slings it: along the ground, broadside on, on its side", async () => {
		const lifted = async (kind: PropKind, who: FighterDef) => {
			const on = await street(kind, 9, who);
			on.step(press(Button.Grab));
			for (let t = 1; t < 90; t++) {
				if (on.me.action.kind === "carry") return t;
				on.step(NEUTRAL);
			}
			throw new Error(`${kind} never lifted by ${who.name}`);
		};
		for (const who of [KESTREL, BASALT, VESPER])
			expect(await lifted("bike", who)).toBeLessThan(await lifted("car", who));

		const on = await holding("bike", 9);
		on.them.pos.x = 25;
		on.step(press(Button.Kick));
		for (let t = 0; t < 60; t++) on.step(NEUTRAL);
		expect(of(on.events, "propThrow")).toHaveLength(1);
		const { x, y, z, w } = on.props.lay(0);
		// (Its own way up is level with the street, and so is the length of it, across the way it's going.)
		expect(Math.abs(1 - 2 * (x * x + z * z))).toBeLessThan(0.2);
		expect(Math.abs(2 * (y * z - w * x)), "its nose").toBeLessThan(0.2);
		expect(on.props.position(0).y).toBeLessThan(PROP_SPECS.bike.half.x + 0.1);
		const v = on.props.velocity(0);
		expect(Math.hypot(v.x, v.z), "and still going").toBeGreaterThan(3);
	});

	it("has the legs of whoever stands there, or ducks", async () => {
		for (const far of [4, 6, 9]) {
			const stands = await letFly("bike", far, Button.Kick);
			const ducks = await letFly("bike", far, Button.Kick, (t, sim) =>
				sim.fighters[1].action.kind === "duck" ? NEUTRAL : t >= stands.lands - 8 ? press(Button.Dodge) : NEUTRAL,
			);
			for (const { met, them } of [stands, ducks]) {
				expect(met?.type, `from ${far} m`).toBe("hit");
				expect(met?.type === "hit" && met.launch).toBe(true);
				expect(them.hp).toBeLessThan(them.def.maxHp);
			}
		}
	});

	it("but a jump clears it, a dodge is out of its way, a guard takes a share and one just in time turns it aside", async () => {
		const { lands } = await letFly("bike", 11, Button.Kick);
		expect(lands).toBeGreaterThan(26);
		const over = await letFly("bike", 11, Button.Kick, held(Button.Jump, lands - 26, lands - 11));
		expect(over.met, "jumped").toBeUndefined();
		const aside = await letFly("bike", 11, Button.Kick, (t) =>
			t === lands - 6 ? makeInput(1, 0, Button.Dodge) : NEUTRAL,
		);
		expect(aside.met, "dodged").toBeUndefined();
		const guard = await letFly("bike", 11, Button.Kick, held(Button.Block, 1));
		expect(guard.met?.type).toBe("block");
		const lost = guard.them.def.maxHp - guard.them.hp;
		expect(lost).toBeGreaterThan(0);
		expect(lost).toBeLessThan(30);
		const turned = await letFly("bike", 11, Button.Kick, held(Button.Block, lands - 3, lands + 6));
		expect(turned.met?.type).toBe("parry");
		expect(turned.them.hp).toBe(turned.them.def.maxHp);
	});

	it("Punch brings it down on them, and hit once too often it goes up, but not till they've had time to get away", async () => {
		const on = await holding("bike", 2);
		on.step(press(Button.Punch));
		for (let t = 0; t < 40; t++) on.step(NEUTRAL);
		expect(of(on.events, "swing")).toHaveLength(1);
		expect(of(on.events, "hit").map((e) => e.move)).toEqual(["swing"]);
		const { fuse, radius } = PROP_SPECS.bike.explodes as { fuse: number; radius: number };
		const seconds = fuse / 60;
		expect(seconds * KESTREL.runSpeed, "run out of it").toBeGreaterThan(radius);
		expect(radius).toBeLessThan((PROP_SPECS.car.explodes as { radius: number }).radius);
	});
});

describe("a manhole cover", () => {
	it("is level with the road, solid to nobody, till it's pulled up onto their arm", async () => {
		const on = await street("cover", 6);
		on.me.pos.z = on.props.position(0).z - 1;
		// (Straight over it.)
		for (let t = 0; t < 20; t++) on.step(makeInput(0, 1, 0));
		expect(on.props.isSet(0)).toBe(true);
		expect(on.props.present(0)).toBe(false);
		expect(on.me.pos.z).toBeGreaterThan(on.props.position(0).z + 0.8);
		expect(on.me.pos.y).toBeLessThan(0.05);
		on.step(press(Button.Grab));
		for (let t = 0; t < 40; t++) on.step(NEUTRAL);
		expect(on.me.holdingKind).toBe("cover");
		expect(on.props.isSet(0)).toBe(false);
	});

	it("held up, lets nothing through: no health, no wear on the guard, and it's the cover that's worn", async () => {
		// (Basalt at him with a whole string.)
		const on = await holding("cover", 1.5);
		const whole = on.props.health(0);
		for (let t = 0; t < 10; t++) on.step(press(Button.Block));
		expect(on.me.shield).toBe(1);
		expect(shielded(on.me)).toBe(true);
		for (let t = 0; t < 90; t++) {
			const hits = [0, 16, 32].includes(t) ? press(Button.Punch) : t === 50 ? press(Button.Kick) : NEUTRAL;
			on.step(press(Button.Block), hits);
		}
		const stopped = of(on.events, "block");
		expect(stopped.length).toBeGreaterThanOrEqual(2);
		expect(stopped.every((e) => e.shield === true)).toBe(true);
		expect(of(on.events, "hit")).toHaveLength(0);
		expect(on.me.hp).toBe(on.me.def.maxHp);
		expect(on.me.guardWorn).toBe(0);
		expect(on.props.health(0)).toBeLessThan(whole);
		// And down again when they let go of the button, still theirs.
		for (let t = 0; t < 40; t++) on.step(NEUTRAL);
		expect(on.me.action.kind).toBe("carry");
		expect(on.me.shield).toBe(0);
	});

	it("but a grab goes round it, and a blow charged all the way has it off their arm (and no more than that)", async () => {
		const behind = held(Button.Block, 0);
		const grab = await holding("cover", 1.2);
		for (let t = 0; t < 30; t++) grab.step(behind(t, grab.sim), t === 10 ? press(Button.Grab) : NEUTRAL);
		expect(of(grab.events, "grabbed").map((e) => e.victim)).toEqual([0]);
		expect(grab.me.holding).toBe(-1);

		const heavy = await holding("cover", 1.5);
		for (let t = 0; t < 40 + CHARGE.max + 40 && heavy.me.holding >= 0; t++) {
			// (Held till it goes off by itself.)
			heavy.step(behind(t, heavy.sim), t >= 10 && t < 30 + CHARGE.max ? press(Button.Kick) : NEUTRAL);
		}
		const [stopped] = of(heavy.events, "block");
		expect(stopped?.shield).toBe(true);
		expect(heavy.me.holding).toBe(-1);
		expect(heavy.me.hp).toBe(heavy.me.def.maxHp);
	});

	it("thrown, it goes flat at a head: into whoever stands there, over whoever ducks", async () => {
		for (const button of [Button.Punch, Button.Kick]) {
			const stands = await letFly("cover", 7, button);
			expect(stands.met?.type).toBe("hit");
			expect(stands.tips, "flat all the way").toBeLessThan(0.1);
			expect(stands.them.hp).toBeLessThan(stands.them.def.maxHp - 60);
			const ducks = await letFly("cover", 7, button, (t) =>
				t === Math.max(1, stands.lands - 6) ? press(Button.Dodge) : NEUTRAL,
			);
			expect(ducks.met, "over them").toBeUndefined();
		}
	});

	it("is caught onto the arm by a guard just in time, and they can hold it up or throw it back", async () => {
		const { lands } = await letFly("cover", 9, Button.Kick);
		const on = await letFly("cover", 9, Button.Kick, held(Button.Block, lands - 3, lands + 4));
		expect(on.met?.type).toBe("catch");
		expect(on.them.holdingKind).toBe("cover");
		expect(on.them.hp).toBe(on.them.def.maxHp);
		for (let t = 0; t < 30; t++) on.step(NEUTRAL, press(Button.Block));
		expect(shielded(on.them)).toBe(true);
	});

	it("goes up when a heavy stomp lands beside it, by whoever stomped", async () => {
		const on = await street("cover", 12);
		expect(on.props.isSet(0)).toBe(true);
		// (From well up, and held: as strong as they come.)
		on.me.pos.y = 9;
		on.me.prevPos.y = 9;
		on.me.grounded = false;
		on.me.pos.z = on.props.position(0).z + 1.6;
		for (let t = 0; t < 120; t++) on.step(t < 62 ? press(Button.Dodge) : NEUTRAL);
		expect(of(on.events, "stomp")).toHaveLength(1);
		expect(on.props.isSet(0)).toBe(false);
		expect(on.props.present(0)).toBe(true);
	});

	it("is put down like anything else, and is nobody's shield then", async () => {
		const on = await holding("cover", 6);
		on.step(press(Button.Grab));
		for (let t = 0; t < 10; t++) on.step(press(Button.Block));
		expect(on.me.holding).toBe(-1);
		expect(on.me.action.kind).toBe("guard");
		expect(shielded(on.me)).toBe(false);
	});
});

describe("a junction box", () => {
	const { fuse, radius, damage, stuns } = PROP_SPECS.junction.shocks as NonNullable<
		(typeof PROP_SPECS)["junction"]["shocks"]
	>;

	it("crackles for a moment once it's kicked open, and goes off through both of them alike", async () => {
		for (const by of [0, 1] as const) {
			const { props, events, step, opened, one, two } = await broken(1.6, by);
			expect(props.crackling(0)).toBeGreaterThan(0);
			expect(shocks(events)).toHaveLength(0);
			for (let t = 0; t < fuse + 5; t++) step();
			const [off] = of(events, "shock");
			expect((off?.tick ?? 0) - opened).toBeGreaterThanOrEqual(fuse - 2);
			expect(off?.by).toBe(by);
			const hits = shocks(events);
			expect(hits.map((e) => e.victim).sort()).toEqual([0, 1]);
			// (Whoever kicked it open is who's to blame for it, themselves included.)
			expect(hits.every((e) => e.by === by && e.dazed)).toBe(true);
			for (const f of [one, two]) {
				expect(Math.abs(f.def.maxHp - f.hp - units(damage))).toBeLessThan(1);
				expect(f.action.kind).toBe("stunned");
				expect(f.action.duration).toBe(stuns);
			}
			// Once, and it's done.
			for (let t = 0; t < 200; t++) step();
			expect(of(events, "shock")).toHaveLength(1);
			expect(props.crackling(0)).toBe(-1);
		}
	});

	it("only through who's by it with their feet on the ground: not in the air, nor out of its reach", async () => {
		const away = await broken(radius + 1.4);
		for (let t = 0; t < fuse + 5; t++) away.step();
		expect(shocks(away.events).map((e) => e.victim)).toEqual([0]);

		// (Up in the air as it goes off.)
		const up = await broken(1.6);
		for (let t = 0; t < fuse + 5; t++) up.step(NEUTRAL, t >= fuse - 24 && t < fuse - 8 ? press(Button.Jump) : NEUTRAL);
		expect(shocks(up.events).map((e) => e.victim)).toEqual([0]);

		// And there's no guarding it.
		const guard = await broken(1.6);
		for (let t = 0; t < fuse + 5; t++) guard.step(NEUTRAL, press(Button.Block));
		expect(shocks(guard.events)).toHaveLength(2);
	});

	it("somebody lying by it is hurt, and no more", async () => {
		const { events, step, two } = await broken(1.5);
		for (let t = 0; t < fuse - 12; t++) step();
		setAction(two, "knockdown", KNOCKDOWN);
		for (let t = 0; t < 20; t++) step();
		expect(shocks(events).map((e) => e.victim)).toContain(1);
		expect(two.action.kind).not.toBe("stunned");
		expect(two.hp).toBeLessThan(two.def.maxHp);
	});

	it("goes off there and then through whoever is flung into it", async () => {
		const arena = plainArena();
		arena.props = [{ kind: "junction", at: { x: 0, z: 4 }, yaw: 0 }];
		arena.spawns = [
			{ x: 0, y: 0, z: -1.5 },
			{ x: 0, y: 0, z: 0 },
		];
		const sim = await Sim.create({ arena, fighters: [KESTREL, BASALT] });
		sims.push(sim);
		const events: SimEvent[] = [];
		const [, them] = sim.fighters;
		for (let t = 0; t < 5; t++) sim.step([NEUTRAL, NEUTRAL]);
		setAction(them, "launched");
		them.vel = { x: 0, y: 4, z: 17 };
		them.grounded = false;
		for (let t = 0; t < 40; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		const [hit] = shocks(events);
		expect(hit?.victim).toBe(1);
		const [open] = of(events, "crackle");
		if (open) expect((hit?.tick ?? 0) - open.tick).toBeLessThan(fuse / 2);
		// (And not across the street with them: it's bolted down.)
		expect((sim.props as Props).position(0).z).toBeLessThan(4 + 6);
	});
});

describe("where they are in the street", () => {
	const props = cityArena().props as readonly PropDef[];
	const at = (kind: PropKind) => props.filter((p) => p.kind === kind);

	it("a few of each, and the covers just where the road has one", () => {
		expect(at("bike")).toHaveLength(3);
		expect(at("junction").length).toBeGreaterThanOrEqual(4);
		const covers = at("cover").map((p) => [p.at.x, p.at.z]);
		expect(covers).toEqual(COVERS.map((c) => [c.x, c.z]));
		expect(covers.length).toBeGreaterThanOrEqual(6);
	});

	it("with room to stand by each: none in another thing, nor in a wall, and a box with its back to one", async () => {
		const sim = await Sim.create({ arena: cityArena(), seed: 3 });
		sims.push(sim);
		for (let t = 0; t < 3; t++) sim.step([NEUTRAL, NEUTRAL]);
		const list = sim.props as Props;
		for (let i = 0; i < props.length; i++) {
			const p = props[i] as PropDef;
			if (p.kind !== "bike" && p.kind !== "junction" && p.kind !== "cover") continue;
			const { half } = PROP_SPECS[p.kind];
			const name = `${p.kind} at ${p.at.x}, ${p.at.z}`;
			const [s, c] = [Math.sin(p.yaw), Math.cos(p.yaw)];
			for (const [u, v] of [
				[0, 0],
				[1, 1],
				[1, -1],
				[-1, 1],
				[-1, -1],
				[0, 1],
				[0, -1],
			] as const) {
				const x = p.at.x + u * half.x * c + v * half.z * s;
				const z = p.at.z - u * half.x * s + v * half.z * c;
				for (let j = 0; j < props.length; j++) {
					if (j === i || !list.present(j)) continue;
					expect(list.distanceTo(j, { x, y: 0.4, z }), `${name}, and ${props[j]?.kind}`).toBeGreaterThan(0.02);
				}
				expect(sim.destruction?.touching({ x, y: 0.6, z }, 0.01), `${name}, and a wall`).toBe(false);
			}
			if (p.kind !== "junction") continue;
			// (A hand's breadth or so off a wall that's behind it.)
			const behind = sim.buildingAlong({ x: p.at.x, y: 0, z: p.at.z }, -s, -c, 2);
			expect(behind, name).toBeLessThan(half.z + 0.35);
		}
	});
});

describe("the AI and all this", () => {
	/** It's thrown at, or has something on its arm, and this is what it does about it, over so many tries. */
	async function tries(n: number, one: (seed: number) => Promise<boolean>): Promise<number> {
		let yes = 0;
		for (let seed = 1; seed <= n; seed++) if (await one(seed)) yes++;
		return yes / n;
	}
	const still = { aggression: 0, style: { clap: 0, stomp: 0, tear: 0, pounce: 0 } };

	it("gets off its feet over a bike slung from far enough off, often enough to be seen", async () => {
		const jumped = await tries(24, async (seed) => {
			const on = await holding("bike", 11, BASALT, KESTREL);
			const ai = new FighterAI(seed, { ...AI_LEVELS.hard, ...still, parry: 0, defend: 1 }, on.sim);
			on.step(press(Button.Kick));
			let up = false;
			for (let t = 0; t < 70; t++) {
				on.step(NEUTRAL, ai.think(on.them, on.me, on.props));
				if (on.them.pos.y > 0.6) up = true;
			}
			return up && of(on.events, "hit").length === 0;
		});
		expect(jumped).toBeGreaterThan(0.1);
	});

	it("with a cover pulled up and them on their way in, sometimes waits behind it and sometimes lets fly with it", async () => {
		const [held, threw] = [{ n: 0 }, { n: 0 }];
		const N = 40;
		for (let seed = 1; seed <= N; seed++) {
			const on = await holding("cover", 6, KESTREL, BASALT);
			const ai = new FighterAI(seed, { ...AI_LEVELS.normal, ...still }, on.sim);
			for (let t = 0; t < 70 && !shielded(on.me) && of(on.events, "propThrow").length === 0; t++) {
				const near = Math.hypot(on.me.pos.x - on.them.pos.x, on.me.pos.z - on.them.pos.z) < 1.6;
				on.step(ai.think(on.me, on.them, on.props), near ? NEUTRAL : makeInput(0, -1, 0));
			}
			if (shielded(on.me)) held.n++;
			else if (of(on.events, "propThrow").length > 0) threw.n++;
		}
		expect(held.n / N).toBeGreaterThan(0.15);
		expect(threw.n / N).toBeGreaterThan(0.25);
	});

	it("and puts it up against something thrown at it, as often as it guards at all", async () => {
		const covered = (defend: number) =>
			tries(24, async (seed) => {
				const arena = plainArena();
				arena.props = [
					{ kind: "crate", at: { x: 0, z: -1.2 }, yaw: 0 },
					{ kind: "cover", at: { x: 0, z: 9.1 }, yaw: 0 },
				];
				arena.spawns = [
					{ x: 0, y: 0, z: 0 },
					{ x: 0, y: 0, z: 8 },
				];
				const sim = await Sim.create({ arena, fighters: [KESTREL, BASALT] });
				sims.push(sim);
				const [me, them] = sim.fighters;
				const props = sim.props as Props;
				for (let t = 0; t < 40; t++) sim.step(t === 0 ? [press(Button.Grab), press(Button.Grab)] : [NEUTRAL, NEUTRAL]);
				expect([me.holdingKind, them.holdingKind]).toEqual(["crate", "cover"]);
				sim.drainEvents();
				// (Nothing of its own on its mind: only what's coming.)
				const ai = new FighterAI(seed, { ...AI_LEVELS.hard, ...still, defend }, sim);
				let let_go = -1;
				for (let t = 0; t < 60; t++) {
					const does = let_go < 0 ? NEUTRAL : ai.think(them, me, props);
					sim.step([t === 0 ? press(Button.Kick) : NEUTRAL, does]);
					const now = sim.drainEvents();
					if (now.some((e) => e.type === "propThrow" && e.who === 0)) let_go = t;
					const [stopped] = of(now, "block");
					if (stopped) return stopped.shield === true && them.hp === them.def.maxHp;
				}
				return false;
			});
		expect(await covered(1)).toBeGreaterThan(0.4);
		expect(await covered(0)).toBeLessThan(0.1);
	});

	it("is out of reach of a box by the time it goes off, once it's had time to see it open", async () => {
		const caught = await tries(16, async (seed) => {
			const { sim, step, events } = await broken(1.6);
			const [me, them] = sim.fighters;
			const ai = new FighterAI(seed, { ...AI_LEVELS.hard, ...still, defend: 1 }, sim);
			for (let t = 0; t < 60; t++) step(NEUTRAL, ai.think(them, me, sim.props ?? undefined));
			return shocks(events).some((e) => e.victim === 1);
		});
		expect(caught).toBeLessThan(0.25);
	});
});
