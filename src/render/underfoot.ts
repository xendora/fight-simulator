import { FLOOR_LAYOUT, type FloorDamage } from "../anim/floorDamage";
import { Paving } from "../anim/paving";
import { type PavingDamage, STAGE, type Stage } from "../anim/pavingDamage";
import type { Ground, Underfoot } from "../audio/steps";
import type { CityDef } from "../content/city";
import type { PropMaterial } from "../content/props";
import type { Vec3 } from "../sim/vec";

/** What the picture has at a spot someone's foot comes down on (see `GameView.underfoot`). */
export interface Spot {
	/** What the prop they're up on is made of (null: they aren't on one). */
	prop: PropMaterial | null;
	/** Rubble lying there. */
	rubble: boolean;
	/** How the ground is there: below where it was laid once it's dug (m). */
	height: number;
	/** What the street's stones and the floors indoors have been through (null: not kept, in the comic look). */
	stones: Pick<PavingDamage, "stateAt"> | null;
	floors: Pick<FloorDamage, "stateAt"> | null;
	/** The street wet (0..1). */
	wet: number;
}

const OF_PROP: Record<PropMaterial, Ground> = { metal: "metal", wood: "boards", concrete: "slab", soft: "carpet" };
/**
 * How broken it is underfoot at each stage of a stone's breaking (or a floor's), and where it's only cracked, or dug.
 */
const BROKEN: Record<Stage, number> = {
	[STAGE.place]: 0,
	[STAGE.rocked]: 0.5,
	[STAGE.shattered]: 1,
	[STAGE.lifted]: 1,
	[STAGE.gone]: 0.6,
};
const CRACKED = 0.35;
const DUG = { from: 0.02, by: 0.7 };
/** Up to this far off a floor they're on it (m): a pile of rubble, a step up. */
const ON = 0.35;

/**
 * What's under anyone's feet, for the ear: worked out from how the street and the floors are laid, and what's become
 * of them.
 */
export class Underfeet {
	private city: CityDef | null = null;
	private paving: Paving | null = null;

	/** The place a fight's in (null: the plain test ground). */
	bind(city: CityDef | null): void {
		if (city === this.city) return;
		this.city = city;
		this.paving = city && !city.open ? new Paving(city) : null;
	}

	at(p: Readonly<Vec3>, there: Readonly<Spot>): Underfoot {
		if (there.prop) return { on: OF_PROP[there.prop], broken: 0, wet: there.wet };
		const { x, y, z } = p;
		const rubble = there.rubble ? 0.8 : 0;
		const home = this.city?.structures.find(({ open, inside }) => {
			const s = inside?.space;
			return s && !open && x > s.min.x && x < s.max.x && z > s.min.z && z < s.max.z;
		});
		if (home?.inside) {
			const { floors, ceilings } = home.inside;
			if (floors.some((top) => Math.abs(y - top) < ON))
				return under(FLOOR_LAYOUT[home.use].kind, there.floors?.stateAt(x, y, z), rubble, 0);
			// (Off its floors, but in it: a stump of wall, or the roof, which is out in the rain.)
			return { on: "slab", broken: rubble, wet: y > Math.max(...ceilings) ? there.wet : 0 };
		}
		if (y > ON) return { on: "slab", broken: rubble, wet: there.wet };
		if (!this.paving) return { on: this.city?.open ? "earth" : "flag", broken: rubble, wet: there.wet };
		const kind = this.paving.kindAt(x, z);
		const dug = there.height < -DUG.from ? DUG.by : 0;
		const on = kind === "sett" ? "sett" : kind === "none" ? "slab" : "flag";
		return under(on, there.stones?.stateAt(x, z), Math.max(rubble, dug), there.wet);
	}
}

/** A floor or a stone, with whatever has happened to it: gone, it's what it was laid on that's there. */
function under(
	on: Ground,
	state: Readonly<{ stage: Stage; crack: number }> | undefined,
	least: number,
	wet: number,
): Underfoot {
	const broken = state ? Math.max(least, BROKEN[state.stage], CRACKED * state.crack) : least;
	return { on: state?.stage === STAGE.gone ? "earth" : on, broken, wet };
}
