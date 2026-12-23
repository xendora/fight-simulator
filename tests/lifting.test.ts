import { afterEach, describe, expect, it } from "vitest";
import { palmOn } from "../src/anim/grip";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { canLift, HOLD, PROP_SPECS, type PropKind } from "../src/content/props";
import { isPost } from "../src/content/swings";
import { type FighterState, setAction } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { type Body, DrawnPair } from "./support/drawn";

/**
 * Something lifted is in their hands, not over them: on the palms by its own underside, brought up over the near side
 * of it, and never through the body on the way.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const KINDS = (Object.keys(PROP_SPECS) as PropKind[]).filter((k) => PROP_SPECS[k].palms);

/** Where they come at it from: which way round it, how far off, and how far along that side of it (0: its middle). */
const FROM = [
	{ round: 0, off: 0.1, along: 0 },
	{ round: 0.45, off: 0.5, along: 0 },
	{ round: Math.PI / 2, off: 0.1, along: 0.6 },
	{ round: 2.4, off: 0.8, along: 0 },
	{ round: Math.PI, off: 0.4, along: 0.6 },
	{ round: 4.7, off: 0.8, along: 0.6 },
] as const;

async function beside(who: FighterDef, kind: PropKind, from: (typeof FROM)[number]) {
	const { half } = PROP_SPECS[kind];
	const post = isPost(kind);
	const arena = plainArena();
	arena.props = [{ kind, at: { x: 0, z: 0 }, yaw: 0 }];
	arena.spawns = [
		{ x: 5, y: 0, z: 5 },
		{ x: 14, y: 0, z: 12 },
	];
	const sim = await Sim.create({ arena, fighters: [who, heroes()[0]], seed: 1 });
	sims.push(sim);
	const props = sim.props as Props;
	const [me] = sim.fighters;
	// (A post, snapped off at the foot and lying there.)
	if (post) props.hit(0, { x: 0, y: 2.2, z: 0 }, { x: 60, y: 0, z: 200 }, 9999);
	for (let i = 0; i < (post ? 150 : 8); i++) sim.step([NEUTRAL, NEUTRAL]);
	const at = props.position(0);
	const lay = props.lay(0);
	// The way its length lies along the ground (a post's own y, anything else's z), and across that.
	let lx = 0;
	let lz = 1;
	if (post) {
		lx = 2 * (lay.x * lay.y - lay.w * lay.z);
		lz = 2 * (lay.y * lay.z + lay.w * lay.x);
		const l = Math.hypot(lx, lz) || 1;
		lx /= l;
		lz /= l;
	}
	const long = post ? half.y : half.z;
	const c = Math.cos(from.round);
	const s = Math.sin(from.round);
	const wide = half.x;
	// Out from its middle to the edge of it that way, and so far off that.
	const edge = Math.min(wide / Math.max(1e-6, Math.abs(c)), long / Math.max(1e-6, Math.abs(s)));
	const far = edge + who.radius + from.off;
	const bySide = Math.abs(c) / wide > Math.abs(s) / long;
	const across = c * far + (bySide ? 0 : from.along * wide);
	const along = s * far + (bySide ? from.along * long : 0);
	me.pos.x = at.x + lz * across + lx * along;
	me.pos.z = at.z - lx * across + lz * along;
	me.facing = me.prevFacing = Math.atan2(at.x - me.pos.x, at.z - me.pos.z);
	const drawn = new DrawnPair(sim, arena);
	for (let i = 0; i < 4; i++) drawn.pose();
	return { sim, props, me, drawn };
}

/** How far a spot is from the outside of what they hold, as it's drawn (below zero: in it). */
function fromHeld(f: Readonly<FighterState>, kind: PropKind, p: Readonly<Vec3>): number {
	const held = f.heldAt as unknown as number[];
	const on = { x: 0, y: 0, z: 0 };
	// (`palmOn` stops the thickness of a fist short of the nearest of it: at no size, right on it.)
	palmOn(kind, held, p, 0, on);
	const out = Math.hypot(p.x - on.x, p.y - on.y, p.z - on.z);
	if (out > 1e-6) return out;
	// In it: as far as the nearest way out, looked for a centimetre at a time.
	for (let d = 0.01; d < 0.5; d += 0.01) {
		for (const [x, y, z] of WAYS) {
			const q = { x: p.x + x * d, y: p.y + y * d, z: p.z + z * d };
			palmOn(kind, held, q, 0, on);
			if (Math.hypot(q.x - on.x, q.y - on.y, q.z - on.z) > 1e-6) return -d;
		}
	}
	return -0.5;
}
const WAYS = [-1, 0, 1].flatMap((x) =>
	[-1, 0, 1].flatMap((y) =>
		[-1, 0, 1].flatMap((z) => {
			const l = Math.hypot(x, y, z);
			return l > 0 ? [[x / l, y / l, z / l] as const] : [];
		}),
	),
);

/** The body, hands and forearms left out: at a joint, so big round (standard body, m). */
const ROUND = [
	["head", 0.12],
	["neck", 0.08],
	["chest", 0.13],
	["abs", 0.12],
	["pelvis", 0.12],
	["kneeL", 0.08],
	["kneeR", 0.08],
	["ankleL", 0.06],
	["ankleR", 0.06],
] as const satisfies readonly (readonly [keyof Body, number])[];

/** The least air between them and what they hold (below zero: it's in them). */
function clearOf(f: Readonly<FighterState>, kind: PropKind, body: Body): { air: number; part: string } {
	let air = Number.POSITIVE_INFINITY;
	let part = "";
	for (const [name, round] of ROUND) {
		const r = round * bodyScale(f.def) * (name === "head" ? 1 : f.def.look.bulk);
		const d = fromHeld(f, kind, body[name]) - r;
		if (d < air) {
			air = d;
			part = name;
		}
	}
	return { air, part };
}

/** How far each hand is off it: from where a fist on its outside would be (m). */
const offIt = (f: Readonly<FighterState>, kind: PropKind, body: Body): number[] =>
	[body.fistL, body.fistR].map((p) => Math.abs(fromHeld(f, kind, p) - HOLD.fist * bodyScale(f.def)));

const cm = (m: number) => `${(m * 100).toFixed(1)} cm`;

describe.each(heroes().map((h) => [h.name, h] as const))("%s lifting something", (_, who) => {
	it.each(KINDS.filter((k) => canLift(k, who)))(
		"a %s comes up onto the palms, and never through the body, from any side of it",
		async (kind) => {
			const wrong: string[] = [];
			let looked = 0;
			let off = 0;
			for (const from of FROM) {
				const { sim, me, drawn } = await beside(who, kind, from);
				const said = `from ${from.round.toFixed(1)} round it, ${from.off} m off, ${from.along} along`;
				sim.step([makeInput(0, 0, Button.Grab), NEUTRAL]);
				let carried = 0;
				for (let i = 0; i < 90 && carried < 50; i++) {
					drawn.pose();
					const body = drawn.bodies[0];
					const { kind: doing, frame, duration } = me.action;
					if (me.holding < 0) {
						wrong.push(`${said}: never got hold of it (${doing} at ${i})`);
						break;
					}
					const { air, part } = clearOf(me, kind, body);
					// (Right up against it as they reach for it, a shin or the chest may be pressed to it.)
					const least = doing === "carry" && carried > 3 ? 0.03 : -0.04;
					if (air < least) wrong.push(`${said}, ${doing} at ${frame}: ${cm(air)} of air at the ${part}`);
					if (doing === "carry" || frame >= duration / 2) {
						for (const d of offIt(me, kind, body)) {
							looked++;
							if (d > 0.03) off++;
							if ((kind === "car" || kind === "van") && d > 0.08) {
								wrong.push(`${said}, ${doing} at ${frame}: a hand ${cm(d)} off it`);
							}
						}
					}
					if (doing === "carry") carried++;
					// (And round in a circle with it.)
					const a = carried * 0.09;
					sim.step([carried > 6 ? makeInput(Math.sin(a), Math.cos(a), 0) : NEUTRAL, NEUTRAL]);
				}
			}
			expect(looked).toBeGreaterThan(FROM.length * 60);
			expect(wrong).toEqual([]);
			// (On it, give or take a finger's breadth. A post swings about as they turn with it.)
			expect(off / looked, "a hand off it").toBeLessThan(isPost(kind) ? 0.2 : 0.06);
		},
	);
});

describe("what's in their hands", () => {
	it("knocked out of them at any moment of a lift, comes down beside them, not on them", async () => {
		const [kestrel, basalt] = heroes();
		for (const kind of ["car", "van"] as const) {
			for (let at = 2; at <= 26; at += 3) {
				const { sim, props, me, drawn } = await beside(basalt, kind, { round: 0, off: 0.1, along: 0 });
				sim.step([makeInput(0, 0, Button.Grab), NEUTRAL]);
				for (let i = 1; i < at; i++) {
					sim.step([NEUTRAL, NEUTRAL]);
					drawn.pose();
				}
				expect(me.holding, `${kind} at ${at}`).toBe(0);
				setAction(me, "hitstun", 24);
				for (let i = 0; i < 90; i++) {
					sim.step([NEUTRAL, NEUTRAL]);
					drawn.pose();
					const shift = drawn.shifts[0];
					const middle = { x: me.pos.x, y: me.pos.y + 1, z: me.pos.z };
					expect(props.distanceTo(0, middle), `${kind} knocked away at ${at}, ${i} on`).toBeGreaterThan(0.2);
					expect(Math.hypot(shift.x, shift.y, shift.z), `${kind} at ${at}, ${i} on: drawn off`).toBeLessThan(0.1);
				}
			}
		}
		expect(kestrel).toBeDefined();
	});
});
