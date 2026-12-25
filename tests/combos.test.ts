import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { DAMAGE } from "../src/content/damage";
import { heroes } from "../src/content/fighters";
import {
	type ComboPath,
	comboPaths,
	followsOf,
	MOVES,
	MOVESETS,
	type MoveId,
	STARTERS,
	startersOf,
} from "../src/content/moves";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, runUp, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { cases, play, stage, tokensOf } from "./support/strings";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Player 1 (Kestrel, unless Basalt is asked for) and the other hero, `gap` metres apart. */
async function duel(gap = 1.2, first: "Kestrel" | "Basalt" | "Vesper" = "Kestrel"): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	// (Kestrel strikes Basalt; anyone else strikes Kestrel.)
	const all = heroes();
	const me = all.find((h) => h.name === first) ?? all[0];
	const sim = await Sim.create({ arena, fighters: [me, me === all[0] ? all[1] : all[0]] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

/** Can fighter f's current move be followed up now? */
function ready(f: FighterState): boolean {
	const a = f.action;
	if (a.kind === "free") return true;
	if (a.kind !== "attack") return false;
	const m = MOVES[a.move as MoveId];
	return (a.connected && a.hits >= (m.hits ?? 1)) || a.frame >= m.startup + m.active;
}

/**
 * Player 1 enters a string from the move list, pressing each button as soon
 * as it can count. A running one, they sprint at the opponent first (the
 * stick toward them, Dodge held) and press its first button, Dodge still
 * held, once the run counts and they're within 2.5 m.
 */
function perform(sim: Sim, path: ComboPath, p2: () => InputFrame = () => NEUTRAL): SimEvent[] {
	const events: SimEvent[] = [];
	const tokens = tokensOf(path);
	const [me, them] = sim.fighters;
	let i = 0;
	let rest = 0;
	// Don't press again until the last press has started its move (one buffered press at a time).
	let waitingOn: FighterState["action"] | null = null;
	let waited = 0;
	for (let t = 0; t < 400; t++) {
		const running = path.context === "run" && i === 0;
		let input = running ? makeInput(1, 0, Button.Dodge) : NEUTRAL;
		if (waitingOn && (me.action !== waitingOn || ++waited > 30)) waitingOn = null;
		if (rest > 0) rest--;
		else if (
			!waitingOn &&
			i < tokens.length &&
			ready(me) &&
			(!running || (runUp(me) > 0 && them.pos.x - me.pos.x < 2.5))
		) {
			waitingOn = me.action;
			waited = 0;
			const tok = tokens[i++] as string;
			const button = tok.endsWith("P") ? Button.Punch : Button.Kick;
			// Fighter 1 stands at −x, so toward is +x.
			const x = running || tok.startsWith("→") ? 1 : tok.startsWith("←") ? -1 : 0;
			input = makeInput(x, 0, button | (running ? Button.Dodge : 0));
			rest = 1;
		}
		sim.step([input, p2()]);
		events.push(...sim.drainEvents());
		if (i >= tokens.length && me.action.kind !== "attack" && t > 5) break;
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

const HEROES = ["Kestrel", "Basalt", "Vesper"] as const;
/** Each hero's strings, started standing, in the air or running: [hero, inputs, path]. */
const strings = (context: ComboPath["context"]) =>
	HEROES.flatMap((hero) =>
		comboPaths(heroes().find((h) => h.name === hero)?.moveset)
			.filter((p) => p.context === context)
			.map((p) => [hero, p.inputs, p] as const),
	);
const ground = strings("ground");
const air = strings("air");
const run = strings("run");
/** Strings started gliding, on a wall, over someone lying down, beside them or on top of them. */
const elsewhere = [
	...strings("glide"),
	...strings("wall"),
	...strings("downed"),
	...strings("floor"),
	...strings("mount"),
];

/** Every hero's standing starters. */
const standing = MOVESETS.flatMap((set) => {
	const { Punch, Kick } = startersOf(set).ground;
	return [...Object.values(Punch), ...Object.values(Kick)];
});

describe("move list", () => {
	it("every move can be reached from a starter", () => {
		const reachable = new Set(comboPaths().flatMap((p) => p.moves));
		expect([...reachable].sort()).toEqual((Object.keys(MOVES) as MoveId[]).sort());
	});

	it("every move is in the list of one hero or another, and a hero's own only in theirs", () => {
		for (const hero of heroes()) {
			const has = new Set(comboPaths(hero.moveset).flatMap((p) => p.moves));
			for (const id of Object.keys(MOVES) as MoveId[]) {
				const only = MOVES[id].only;
				// (Vesper's front kick is one of her own.)
				const theirs = only === undefined ? id !== "frontKick" || hero.moveset !== "vesper" : only === hero.moveset;
				expect(has.has(id), `${id} for ${hero.name}`).toBe(theirs);
			}
		}
		// (And no string mixes the two.)
		for (const p of comboPaths()) {
			const own = new Set(p.moves.flatMap((m) => (MOVES[m].only ? [MOVES[m].only] : [])));
			expect(own.size, p.inputs).toBeLessThanOrEqual(1);
			expect(p.only).toBe([...own][0]);
		}
	});

	it("every string says where it's started, in its inputs as well", () => {
		for (const p of comboPaths()) {
			const word = p.inputs.split(" ")[0] as string;
			const said = ["air", "run", "glide", "wall", "downed", "floor", "mount"].includes(word) ? word : "ground";
			expect(said, p.inputs).toBe(p.context);
			// (Only the first button of a string says which way the stick points.)
			for (const tok of tokensOf(p).slice(1)) expect(tok, p.inputs).toMatch(/^[PK]$/);
		}
		for (const context of ["run", "glide", "wall", "downed", "floor", "mount"] as const) {
			expect(strings(context).length, context).toBeGreaterThan(0);
		}
	});

	it("has directional starters for both buttons, and running ones apart from them, whoever's they are", () => {
		for (const set of MOVESETS) {
			const { Punch, Kick } = startersOf(set).ground;
			expect(new Set(Object.values(Punch)).size, set).toBe(3);
			expect(new Set(Object.values(Kick)).size, set).toBe(3);
			const standing = new Set([...Object.values(Punch), ...Object.values(Kick)]);
			const running = Object.values(STARTERS.run);
			expect(new Set(running).size).toBe(2);
			for (const id of running) {
				expect(standing.has(id), `${set} ${id}`).toBe(false);
				expect(Object.values(STARTERS.air)).not.toContain(id);
				expect(MOVES[id].air).toBeFalsy();
			}
		}
	});

	it("has three of six standing starters of their own for each hero: toward them with either button, back with Kick", () => {
		const ways = MOVESETS.map((set) => startersOf(set).ground);
		for (const [i, set] of MOVESETS.entries()) {
			const mine = ways[i] as (typeof ways)[number];
			for (const id of [mine.Punch.toward, mine.Kick.toward, mine.Kick.back]) expect(MOVES[id].only, id).toBe(set);
		}
		// (And whoever they are, Punch is a jab: the quickest there is.)
		for (const w of ways) expect(w.Punch.neutral).toBe("jab");
	});

	it("leads each strike on to one other for each button at most, and never to another hero's", () => {
		for (const set of MOVESETS) {
			for (const id of Object.keys(MOVES) as MoveId[]) {
				const then = followsOf(set, id);
				expect(new Set(then.map((c) => c.button)).size, `${set} ${id}`).toBe(then.length);
				for (const c of then) expect([undefined, set], `${set} ${id}`).toContain(MOVES[c.to].only);
			}
		}
	});

	it("starts each of the moves off the ground with its own: no starter is another's", () => {
		const off = [
			...Object.values(STARTERS.air),
			...Object.values(STARTERS.airBack),
			...Object.values(STARTERS.glide),
			...Object.values(STARTERS.wall),
			...Object.values(STARTERS.downed),
		];
		// The air ones, all of them, and none the same as another.
		for (const id of off) expect(MOVES[id].air, id).toBe(true);
		expect(new Set(off).size).toBe(off.length);
		for (const id of [...standing, ...Object.values(STARTERS.run)]) expect(off).not.toContain(id);
		// Each new starter is a move of its own, for one button.
		expect(STARTERS.airBack).toEqual({ Punch: "skywardElbow" });
		expect(STARTERS.glide).toEqual({ Punch: "stoop" });
		expect(STARTERS.wall).toEqual({ Kick: "ricochet" });
		expect(STARTERS.downed).toEqual({ Kick: "millstone" });
		// And only Millstone is for someone lying down, of the air ones.
		expect(
			Object.values(MOVES)
				.filter((m) => m.downed && m.air)
				.map((m) => m.id),
		).toEqual(["millstone"]);
	});

	it("starts the strikes for someone lying down from the ground with their own: Gavel, Pestle and Hailfall", () => {
		expect(STARTERS.floor).toEqual({ Punch: "gavel", Kick: "pestle" });
		expect(STARTERS.mount).toEqual({ Punch: "hailfall" });
		const floor = [...Object.values(STARTERS.floor), ...Object.values(STARTERS.mount)];
		// Ground strikes, each a move of its own, none another starter.
		for (const id of floor) expect(MOVES[id].air, id).toBeFalsy();
		expect(new Set(floor).size).toBe(floor.length);
		const others = [
			...standing,
			...Object.values(STARTERS.run),
			...Object.values(STARTERS.air),
			...Object.values(STARTERS.airBack),
			...Object.values(STARTERS.glide),
			...Object.values(STARTERS.wall),
			...Object.values(STARTERS.downed),
		];
		for (const id of floor) expect(others, id).not.toContain(id);
		// The strikes for someone lying down: these and the Millstone, and no others.
		expect(
			Object.values(MOVES)
				.filter((m) => m.downed)
				.map((m) => m.id)
				.sort(),
		).toEqual(["gavel", "hailfall", "millstone", "pestle"]);
		// Each a single blow but Hailfall, three elbows 8 frames apart.
		expect([MOVES.gavel.hits ?? 1, MOVES.pestle.hits ?? 1]).toEqual([1, 1]);
		expect([MOVES.hailfall.hits, MOVES.hailfall.hitEvery]).toEqual([3, 8]);
	});

	it("names at least eight kung fu techniques", () => {
		expect(Object.values(MOVES).filter((m) => m.technique).length).toBeGreaterThanOrEqual(8);
	});

	it.each(ground)("%s: %s comes out as listed", async (hero, _name, path) => {
		const sim = await duel(1.2, hero);
		const events = perform(sim, path);
		expect(of(events, "attack").map((e) => e.move)).toEqual(path.moves);
	});

	it.each(run)("%s: %s comes out as listed off a sprint", async (hero, _name, path) => {
		const sim = await duel(10, hero);
		const events = perform(sim, path);
		expect(of(events, "attack").map((e) => e.move)).toEqual(path.moves);
	});

	it.each([...air.filter(([, inputs]) => inputs.startsWith("air ←")), ...elsewhere])(
		"%s: %s comes out as listed where it's started",
		async (hero, _name, path) => {
			// (Set up as connect.test.ts plays them: from a hop, gliding at them, off a wall, over them lying down.)
			const way = cases(path)[0];
			if (!way) throw new Error(`no way to play ${path.inputs}`);
			const started: MoveId[] = [];
			play(await stage(path.context, way.gap, hero), path, way.late, way.pressAt, (events) => {
				for (const e of of([...events], "attack")) if (e.who === 0) started.push(e.move as MoveId);
			});
			expect(started).toEqual(path.moves);
		},
	);

	it.each(air)("%s: %s comes out as listed in the air", async (hero, _name, path) => {
		const sim = await duel(3, hero);
		// Charge a jump for a moment, let go, and wait to leave the ground.
		for (let t = 0; t < 40; t++) sim.step([makeInput(0, 0, Button.Jump), NEUTRAL]);
		for (let t = 0; t < 3; t++) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		const events = perform(sim, path);
		expect(of(events, "attack").map((e) => e.move)).toEqual(path.moves);
	});
});

describe("strings in detail", () => {
	// (Every string landing every hit is covered by connect.test.ts.)
	it("the Mantis Flurry lands five times", async () => {
		const sim = await duel();
		const events = perform(sim, { inputs: "→P P", moves: ["talon", "mantisFlurry"], context: "ground" });
		expect(of(events, "hit").filter((e) => e.move === "mantisFlurry")).toHaveLength(5);
	});

	it("uppercut, jump after them, air punch, Meteor Fist: spikes them into a knockdown", async () => {
		const sim = await duel();
		const [a, b] = sim.fighters;
		const events: SimEvent[] = [];
		let step = 0;
		let rest = 0;
		let jumpHeld = 0;
		let waitingOn: FighterState["action"] | null = null;
		for (let t = 0; t < 160; t++) {
			let buttons = 0;
			if (waitingOn && a.action !== waitingOn) waitingOn = null;
			const free = !waitingOn && rest === 0 && ready(a);
			if (rest > 0) rest--;
			if (step < 4 && free) {
				buttons = Button.Punch; // jab, cross, hook, uppercut
			} else if (step === 4 && a.action.move === "uppercut" && a.action.connected && a.action.frame >= 13) {
				jumpHeld = 14; // jump cancel, held for a full jump
			} else if (step === 5 && free && !a.grounded && a.pos.y + 0.2 >= b.pos.y) {
				buttons = Button.Punch; // air punch once level with them
			} else if (step === 6 && free) {
				buttons = Button.Punch; // meteor fist
			} else {
				step--;
			}
			step++;
			if (buttons) {
				waitingOn = a.action;
				rest = 1;
			}
			if (jumpHeld > 0) {
				jumpHeld--;
				buttons |= Button.Jump;
			}
			sim.step([makeInput(step >= 5 ? 1 : 0, 0, buttons), NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "hit").map((h) => h.move)).toEqual([
			"jab",
			"cross",
			"hook",
			"uppercut",
			"airPunch",
			"meteorFist",
		]);
		expect(of(events, "knockdown")).toHaveLength(1);
		// Six hits worth 8.5 X, plus half again, is more than a combo may take: it stops at the cap.
		expect(b.def.maxHp - b.hp).toBe(Math.round(DAMAGE.comboCap * b.def.maxHp));
		expect(of(events, "comboEnd")[0]?.hits).toBe(6);
	});
});

describe("keeping someone in the air", () => {
	/** A jab at someone falling past it: how fast they're going up or down once it's landed. */
	async function jabbed(already: readonly MoveId[]): Promise<number> {
		const sim = await duel(1);
		const [, them] = sim.fighters;
		them.pos.y = 0.9;
		them.grounded = false;
		setAction(them, "launched");
		them.comboHits = already.length;
		them.comboBy = [...already];
		for (let t = 0; t < 20; t++) {
			sim.step([t === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL, NEUTRAL]);
			if (of(sim.drainEvents(), "hit").some((h) => h.move === "jab")) return them.vel.y;
		}
		throw new Error("the jab missed");
	}

	it("takes different strikes: one that has already hit them in this combo doesn't hold them up again", async () => {
		expect(await jabbed([])).toBeGreaterThan(3);
		expect(await jabbed(["uppercut"])).toBeGreaterThan(3);
		expect(await jabbed(["jab", "uppercut"])).toBeLessThanOrEqual(0);
	});

	it("and the one button can't do it: Punch, over and over, is a string and a blow or two more", async () => {
		const sim = await duel();
		const [me, them] = sim.fighters;
		let most = 0;
		for (let t = 0; t < 600; t++) {
			const x = them.pos.x - me.pos.x;
			const z = them.pos.z - me.pos.z;
			const d = Math.hypot(x, z) || 1;
			const near = d < 1.6;
			sim.step([makeInput(near ? 0 : x / d, near ? 0 : z / d, t % 9 < 3 ? Button.Punch : 0), NEUTRAL]);
			for (const e of of(sim.drainEvents(), "comboEnd")) most = Math.max(most, e.hits);
			them.hp = them.def.maxHp;
		}
		// (Jab, cross, hook, uppercut; or rushing in, a talon, a flurry of five and the uppercut. It was nine and more.)
		expect(most).toBeGreaterThan(3);
		expect(most).toBeLessThanOrEqual(8);
	});
});

describe("after a parry", () => {
	async function parried(): Promise<{ sim: Sim; events: SimEvent[] }> {
		const sim = await duel();
		const events: SimEvent[] = [];
		for (let t = 0; t < 12; t++) {
			sim.step([makeInput(0, 0, t === 0 ? Button.Punch : 0), makeInput(0, 0, t >= 2 ? Button.Block : 0)]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "parry")).toHaveLength(1);
		return { sim, events };
	}

	it("the one who threw it is knocked open, and can't act", async () => {
		const { sim, events } = await parried();
		const [a] = sim.fighters;
		expect(a.action.kind).toBe("deflected");
		// Mashing does nothing until it's over.
		const open = a.action.duration;
		for (let t = 0; t < open - 5; t++) {
			sim.step([makeInput(0, 0, t % 2 === 0 ? Button.Punch | Button.Kick : 0), NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(a.action.kind).toBe("deflected");
		expect(of(events, "attack")).toHaveLength(1);
	});

	it("wears off on its own, soon", async () => {
		const { sim } = await parried();
		const [a] = sim.fighters;
		const open = a.action.duration + a.hitStop;
		expect(open).toBeLessThanOrEqual(45);
		for (let t = 0; t < open + 2; t++) sim.step([NEUTRAL, NEUTRAL]);
		expect(a.action.kind).toBe("free");
	});

	it("lasts long enough to catch with a full string, pressed at once", async () => {
		const { sim } = await parried();
		// Let go of block, then fighter 2 punches back with jab, cross, hook, uppercut.
		const events: SimEvent[] = [];
		const [a, b] = sim.fighters;
		let rest = 0;
		let presses = 0;
		let waitingOn: FighterState["action"] | null = null;
		for (let t = 0; t < 200; t++) {
			let input = NEUTRAL;
			if (waitingOn && b.action !== waitingOn) waitingOn = null;
			if (rest > 0) rest--;
			else if (!waitingOn && presses < 4 && ready(b)) {
				waitingOn = b.action;
				input = makeInput(0, 0, Button.Punch);
				presses++;
				rest = 1;
			}
			sim.step([NEUTRAL, input]);
			events.push(...sim.drainEvents());
		}
		const hits = of(events, "hit").filter((e) => e.attacker === 1);
		expect(hits.map((h) => h.move)).toEqual(["jab", "cross", "hook", "uppercut"]);
		// The first blow on someone knocked open is a counter hit, and that's the end of it.
		expect(hits[0]?.counter).toBe(true);
		expect(a.action.kind).not.toBe("deflected");
	});
});

describe("training dummy", () => {
	it("attack mode throws a variety of strings from the move list", async () => {
		const { TrainingDummy } = await import("../src/sim/ai/trainingDummy");
		const sim = await duel(3);
		const dummy = new TrainingDummy(7);
		dummy.mode = "attack";
		const events: SimEvent[] = [];
		const [me, them] = sim.fighters;
		for (let t = 0; t < 60 * 40; t++) {
			sim.step([NEUTRAL, dummy.think(them, me)]);
			events.push(...sim.drainEvents());
			// Keep the player alive so the dummy keeps going.
			me.hp = me.def.maxHp;
		}
		const moves = new Set(of(events, "attack").map((e) => e.move));
		const techniques = new Set(of(events, "attack").flatMap((e) => (e.technique ? [e.technique] : [])));
		expect(moves.size).toBeGreaterThanOrEqual(10);
		expect(techniques.size).toBeGreaterThanOrEqual(4);
	});
});
