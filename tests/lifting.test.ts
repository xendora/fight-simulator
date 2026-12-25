import { afterEach, describe, expect, it } from "vitest";
import { boneAt } from "../src/anim/bones";
import { palmOn } from "../src/anim/grip";
import { groundOf } from "../src/anim/groundOf";
import { FIST } from "../src/anim/hands";
import { standOn } from "../src/anim/pair";
import { Lying, type Terrain } from "../src/anim/terrain";
import { cityArena } from "../src/content/city";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { canLift, PROP_SPECS, type PropKind } from "../src/content/props";
import { isPost } from "../src/content/swings";
import { type FighterState, setAction } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { type Body, DrawnPair } from "./support/drawn";
import { DrawnSkin } from "./support/skins";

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
interface From {
	round: number;
	off: number;
	along: number;
}
const FROM: readonly From[] = [
	{ round: 0, off: 0.1, along: 0 },
	{ round: 0.45, off: 0.5, along: 0 },
	{ round: Math.PI / 2, off: 0.1, along: 0.6 },
	{ round: 2.4, off: 0.8, along: 0 },
	{ round: Math.PI, off: 0.4, along: 0.6 },
	{ round: 4.7, off: 0.8, along: 0.6 },
];

/** Somebody beside one of those, `middle` being where that is; and the ground they're drawn on, if it isn't flat. */
async function beside(
	who: FighterDef,
	kind: PropKind,
	from: Readonly<From>,
	middle = { x: 0, z: 0 },
	ground: Terrain | null = null,
) {
	const { half } = PROP_SPECS[kind];
	const post = isPost(kind);
	const arena = plainArena();
	arena.props = [{ kind, at: middle, yaw: 0 }];
	arena.spawns = [
		{ x: middle.x + 5, y: 0, z: middle.z + 5 },
		{ x: middle.x + 14, y: 0, z: middle.z + 12 },
	];
	const sim = await Sim.create({ arena, fighters: [who, heroes()[0]], seed: 1 });
	sims.push(sim);
	const props = sim.props as Props;
	const [me] = sim.fighters;
	// (A post, snapped off at the foot and lying there.)
	if (post) props.hit(0, { ...middle, y: 2.2 }, { x: 60, y: 0, z: 200 }, 9999);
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
	const drawn = new DrawnPair(sim, arena, ground);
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

/** How far each hand is off it: from where a fist on its outside would be, which is where the palm of an open one is on it (m). */
const offIt = (f: Readonly<FighterState>, kind: PropKind, body: Body): number[] =>
	[body.fistL, body.fistR].map((p) => Math.abs(fromHeld(f, kind, p) - FIST * f.def.look.bulk * bodyScale(f.def)));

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

/** Something held overhead, or round a post, for a while: how near each hand's skin is to it, and how much of that lies along it. */
describe.each(heroes().map((h) => [h.name, h] as const))("%s's hands on it", (_, who) => {
	it.each(KINDS.filter((k) => canLift(k, who)))("are open under a %s, the palms of them on it", async (kind) => {
		const { sim, me, drawn } = await beside(who, kind, FROM[0] as From);
		const skin = new DrawnSkin(who, true);
		sim.step([makeInput(0, 0, Button.Grab), NEUTRAL]);
		for (let i = 0; i < 70; i++) {
			drawn.pose();
			sim.step([NEUTRAL, NEUTRAL]);
		}
		drawn.pose();
		expect(me.action.kind).toBe("carry");
		const shape = isPost(kind) ? "grip" : "open";
		const at: Record<"L" | "R", number[]> = { L: [], R: [] };
		skin.each(drawn.joints[0], drawn.at[0], (p, i) => {
			for (const side of ["L", "R"] as const)
				if (skin.boneOf(i) === boneAt(`${shape}${side}`)) at[side].push(fromHeld(me, kind, p));
		});
		for (const side of ["L", "R"] as const) {
			const off = at[side].sort((a, b) => a - b);
			expect(off.length, `the ${side} hand is ${shape}`).toBeGreaterThan(300);
			const said = `the ${side} hand's nearest is ${cm(off[0] as number)} off it`;
			expect(Math.abs(off[0] as number), said).toBeLessThan(0.015);
			// (Flat on it: a third of it's within a few centimetres. Round a post, most of it is.)
			expect(off[Math.floor(off.length / 3)] as number, `a third of the ${side} hand`).toBeLessThan(0.04);
		}
	});
});

describe("what's in their hands", () => {
	// (A road's a kerb lower than what's beside it, and a crater's as low as it's been dug: drawn, they're down there.)
	const ROAD = { x: 8.7, z: -14 };
	const KERBSIDE = { x: 6, z: -11.4 };
	it.each([
		["out on the road", ROAD, 0],
		["on the road, and them on the pavement", KERBSIDE, 0],
		["in a crater", { x: 0, z: 0 }, 0.45],
		["in a crater in the road", ROAD, 0.3],
	] as const)("is on their palms wherever they stand: %s", async (_, middle, dug) => {
		const ground = groundOf(cityArena());
		if (dug > 0) ground.crater(middle.x, middle.z, 1.6, dug);
		for (const who of heroes()) {
			for (const kind of ["crate", "bench", "car"] as const) {
				if (!canLift(kind, who)) continue;
				const lying = new Lying();
				const { half } = PROP_SPECS[kind];
				const { sim, props, me, drawn } = await beside(
					who,
					kind,
					{ round: Math.PI, off: 0.1, along: 0 },
					middle,
					ground,
				);
				const said = `${who.name}'s ${kind}`;
				/** How much higher or lower it's drawn than it is, as `PropView` has it. */
				const drawnUp = () => {
					const [x, y, z, qx, qy, qz, qw] = [...props.now.subarray(0, 7)] as [
						number,
						number,
						number,
						number,
						number,
						number,
						number,
					];
					const held = props.heldBy(0) === 0 ? standOn(ground, me).down : undefined;
					return lying.of(0, ground, { x, y, z }, half, { x: qx, y: qy, z: qz, w: qw }, held).up;
				};
				drawnUp();
				sim.step([makeInput(0, 0, Button.Grab), NEUTRAL]);
				let off = 0;
				let looked = 0;
				for (let i = 0; i < 90; i++) {
					drawn.pose();
					const up = drawnUp();
					if (me.action.kind === "carry") {
						const { fistL, fistR } = drawn.bodies[0];
						for (const p of [fistL, fistR]) {
							const thick = FIST * who.look.bulk * bodyScale(who);
							looked++;
							if (Math.abs(fromHeld(me, kind, { ...p, y: p.y - up }) - thick) > 0.03) off++;
						}
					}
					// (Round with it a little, and stood still.)
					const a = i * 0.09;
					sim.step([i > 40 && i < 60 ? makeInput(Math.sin(a), Math.cos(a), 0) : NEUTRAL, NEUTRAL]);
				}
				expect(looked, said).toBeGreaterThan(80);
				expect(off / looked, `${said}: a hand off it`).toBeLessThan(0.06);
				// Thrown, it's by itself again before it's far off, with no jump on the way.
				let was = drawnUp();
				sim.step([makeInput(0, 0, Button.Kick), NEUTRAL]);
				for (let i = 0; i < 40; i++) {
					const now = drawnUp();
					expect(Math.abs(now - was), `${said}, ${i} after the press: jumped`).toBeLessThan(0.12);
					was = now;
					sim.step([NEUTRAL, NEUTRAL]);
				}
				expect(props.heldBy(0), said).toBe(-1);
			}
		}
	});

	// (It's held on the contact for a moment, still over the head of whoever threw it, as they come out of the throw. For a
	// finger's end up against the underside of it, all of them was once drawn over a metre to one side.)
	it("thrown at someone right in front, leaves whoever threw it where they are", async () => {
		const off: string[] = [];
		let hit = 0;
		for (const who of heroes()) {
			for (const kind of KINDS) {
				// (A motorbike's slung along the ground, and there's no room for one between the two of them.)
				if (!canLift(kind, who) || PROP_SPECS[kind].slung) continue;
				for (const gap of [0.85, 1.4, 2.2]) {
					const { sim, me, drawn } = await beside(who, kind, { round: 0, off: 0.1, along: 0 });
					const them = sim.fighters[1];
					sim.step([makeInput(0, 0, Button.Grab), NEUTRAL]);
					const go = (ticks: number) => {
						for (let i = 0; i < ticks; i++) {
							sim.step([NEUTRAL, NEUTRAL]);
							drawn.pose();
						}
					};
					for (let i = 0; i < 60 && me.action.kind !== "carry"; i++) go(1);
					go(20);
					them.pos.x = them.prevPos.x = me.pos.x + Math.sin(me.facing) * gap;
					them.pos.z = them.prevPos.z = me.pos.z + Math.cos(me.facing) * gap;
					them.facing = them.prevFacing = me.facing + Math.PI;
					go(3);
					sim.step([makeInput(0, 0, Button.Kick), NEUTRAL]);
					let most = 0;
					for (let i = 0; i < 30; i++) {
						drawn.pose();
						const { x, y, z } = drawn.shifts[0];
						most = Math.max(most, Math.hypot(x, y, z));
						if (them.action.kind === "launched" || them.action.kind === "stunned") hit++;
						sim.step([NEUTRAL, NEUTRAL]);
					}
					if (most > 0.13) off.push(`${who.name}'s ${kind} from ${gap} m: ${(most * 100).toFixed(0)} cm`);
				}
			}
		}
		expect(off).toEqual([]);
		expect(hit).toBeGreaterThan(500);
	});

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
