import { OTHER } from "../../anim/bones";
import { type Emblem, heroes } from "../../content/fighters";
import { GEAR, type GearName } from "../../content/gear";
import type { Picture } from "../picture";
import { carriedBy } from "./carry";
import { Clay } from "./clay";
import { type Carry, carriers, type Dressed, dress, nothing } from "./dress";
import { BASALT, KESTREL, VESPER } from "./figures";
import { type Cut, type Figure, type Form, sculpt } from "./form";
import { GEAR_MADE } from "./gear";
import { brow, crest, type HeadDesign, headPiece, hemOf, hood } from "./heads";
import { kitOf } from "./kit";
import { type Hung, hungWith, packed, shares, skinOf } from "./pack";
import { type Laid, lay } from "./plates";
import { halfLines, joined, lines, nets, relax } from "./skin";
import { slack } from "./slack";
import { BASALT_WEARS, dressed, KESTREL_WEARS, VESPER_WEARS, type Wear } from "./worn";

/** Each hero's body (by its emblem, which goes with the body): their build, their head, and what they wear. */
const BODIES: Record<Emblem, { figure: Figure; head: () => HeadDesign; wears: Wear }> = {
	chevron: { figure: KESTREL, head: crest, wears: KESTREL_WEARS },
	diamond: { figure: BASALT, head: brow, wears: BASALT_WEARS },
	star: { figure: VESPER, head: hood, wears: VESPER_WEARS },
};

/** How the cape of whoever has this body is cut. */
const capeOf = (which: Emblem): Cut =>
	heroes().find((h) => h.look.emblem === which)?.look.cape ?? { length: 1, width: 0.9, flare: 1.5, folds: 5 };

/** How big the pieces of what throws a body's shadow are (metres). */
const COARSE = 0.042;

/** All of a body in one plain mesh, to throw its shadow. */
function plainly(form: Form, head: HeadDesign, carry: Carry): Hung {
	const clay = new Clay().add(0, form.whole).add(0.01, head.clay);
	const skin = nets(
		clay.f,
		{ x: halfLines(0.5, COARSE), y: lines(-0.05, 1.76, COARSE), z: lines(-0.25, 0.25, COARSE) },
		() => 0,
	);
	relax(clay.f, skin, 2);
	const { bone, weight } = carriers(skin.pos, joined(skin), carry, 1);
	const n = skin.pos.length / 3;
	const both = <T>(of: (i: number, s: 1 | -1) => T[]) =>
		([1, -1] as const).flatMap((s) => Array.from({ length: n }, (_, i) => of(i, s)).flat());
	const at = (i: number, k: number) => skin.pos[i * 3 + k] as number;
	const q = [0, 1, 2, 3];
	const mine = skin.tri;
	const index = [...mine];
	for (let t = 0; t < mine.length; t += 3)
		index.push(n + (mine[t] as number), n + (mine[t + 2] as number), n + (mine[t + 1] as number));
	return {
		position: Float32Array.from(both((i, s) => [at(i, 0) * s, at(i, 1), at(i, 2)])),
		bone: Uint16Array.from(
			both((i, s) => q.map((k) => bone[i * 4 + k] as number).map((b) => (s === 1 ? b : (OTHER[b] as number)))),
		),
		weight: shares(both((i) => q.map((k) => weight[i * 4 + k] as number))),
		index: Uint16Array.from(index),
	};
}

/** Make a body: sculpt it, and dress it a piece at a time. (`ms`: told how long each part of that took.) */
export function makeBody(which: Emblem, ms?: Record<string, number>): { dressed: Dressed; shadow: Hung } {
	const { figure, head, wears } = BODIES[which];
	const form = sculpt(figure, capeOf(which));
	const carry = carriedBy(form);
	const design = head();
	// (A hood's mantle goes with the chest where the suit under it goes with the shoulders: there's more of that under it, or
	// with an arm out in front there was a gap at the edge.)
	const under = design.cloth ? 0.034 : 0.016;
	const to = nothing();
	for (const piece of [...dressed(kitOf(form), wears, hemOf(design), under, carry), headPiece(form, design)])
		dress(piece, carry, form.whole.f, to, ms);
	const t = ms ? performance.now() : 0;
	const shadow = plainly(form, design, carry);
	if (ms) ms.shadow = performance.now() - t;
	return { dressed: to, shadow };
}

/** The plates that throw a shadow of their own, as they are. */
function shadowOf(d: Dressed, laid: readonly Laid[]): Hung {
	const to = new Map<number, number>();
	for (const { plate, first, each, much } of laid)
		if (!plate.close) for (let i = first; i < first + much.length * each; i++) to.set(i, to.size);
	const of = (list: readonly number[], each: number) =>
		[...to.keys()].flatMap((i) => list.slice(i * each, i * each + each));
	const index = [...d.groups.values()].flatMap((list) => list.filter((i) => to.has(i)).map((i) => to.get(i) as number));
	return {
		position: Float32Array.from(of(d.position, 3)),
		bone: Uint16Array.from(of(d.bone, 4)),
		weight: shares(of(d.weight, 4)),
		index: Uint16Array.from(index),
	};
}

/**
 * Make what an opponent wears over the body they have (see gear.ts): a skin of its own, on the same bones, to go with the
 * body's (`together`). With a head of their own, its shadow is all of them.
 */
export function makeGear(
	name: GearName,
	ms?: Record<string, number>,
): { dressed: Dressed; shadow: Hung; whole: boolean } {
	const { body, cape } = GEAR[name];
	const { figure } = BODIES[body];
	const form = sculpt(figure, cape ?? capeOf(body));
	const { head, plates } = GEAR_MADE[name];
	const to = nothing();
	const design = head?.();
	const carry = carriedBy(form);
	if (design) dress(headPiece(form, design), carry, form.whole.f, to, ms);
	const t = ms ? performance.now() : 0;
	const laid = plates(form).map((plate) => lay(plate, form.whole.f, to));
	to.soft = slack(to, laid, form.bind, design?.square ? to.parts[0] : undefined);
	if (ms) ms.plates = performance.now() - t;
	const shadow = shadowOf(to, laid);
	return { dressed: to, shadow: design ? hungWith(plainly(form, design, carry), shadow) : shadow, whole: !!design };
}

/** The same as they're kept, and handed to the page (see pack.ts). */
export function paintBody(which: Emblem): Picture[] {
	const { dressed: d, shadow } = makeBody(which);
	return packed(skinOf(d, shadow));
}
export function paintGear(name: GearName): Picture[] {
	const { dressed: d, shadow, whole } = makeGear(name);
	return packed(skinOf(d, shadow, whole));
}
