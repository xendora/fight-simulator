import { FIRE } from "../content/props";
import * as maths from "../maths";
import type { Props } from "./props";
import type { Vec3 } from "./vec";

/** Something that goes on burning: fuel on the ground, or a wreck. */
export interface Fire {
	/** The middle of it: on the ground, or (a wreck) wherever the wreck has got to. */
	at: Vec3;
	/** The wreck it's on (-1: fuel on the ground). */
	prop: number;
	/** Whose doing it is: whoever's doing what blew up was (null: nobody's). */
	by: 0 | 1 | null;
	/** How long it has burned, and how long it will (ticks). */
	age: number;
	lasts: number;
	/** Water has got to it: it's going out. */
	doused?: boolean;
}

/**
 * What's burning in the street after something has blown up (see `FIRE`):
 * the fuel where it stood, and the wreck. There are never more than so many
 * at once: the one that has burned longest goes out for another. What a fire
 * does, to whoever stands in it and to whatever's beside it, is `burn`'s (rules/blasts.ts)
 * to say.
 */
export class Fires {
	/** All there are, the oldest first. */
	readonly list: Fire[] = [];
	/** The tick each fighter was last burnt (long ago: hasn't been). */
	readonly burnt: [number, number] = [-FIRE.burn.every, -FIRE.burn.every];

	constructor(private readonly props: Props | null) {}

	light(at: Readonly<Vec3>, prop: number, by: 0 | 1 | null): void {
		if (this.list.length >= FIRE.most) this.list.shift();
		const { lasts } = prop < 0 ? FIRE.fuel : FIRE.wreck;
		this.list.push({ at: { x: at.x, y: at.y, z: at.z }, prop, by, age: 0, lasts });
	}

	/** A tick on: what has burnt out goes out, and the rest are where the wrecks they're on are. */
	step(): void {
		for (let k = this.list.length - 1; k >= 0; k--) {
			const f = this.list[k] as Fire;
			f.age++;
			if (f.age >= f.lasts || (f.prop >= 0 && !this.props?.present(f.prop))) this.list.splice(k, 1);
			else if (f.prop >= 0) {
				const p = (this.props as Props).position(f.prop);
				f.at.x = p.x;
				f.at.y = p.y;
				f.at.z = p.z;
			}
		}
	}

	/** How far a point is from burning (metres; 0: it's in it), along the ground for fuel, and well over it counts as clear. */
	distance(f: Readonly<Fire>, p: Readonly<Vec3>): number {
		if (f.prop >= 0) return Math.max(0, (this.props as Props).distanceTo(f.prop, p) - FIRE.wreck.reach);
		const up = p.y - f.at.y;
		if (up > FIRE.fuel.up || up < -FIRE.fuel.up) return Number.POSITIVE_INFINITY;
		return Math.max(0, maths.hypot(p.x - f.at.x, p.z - f.at.z) - FIRE.fuel.radius);
	}

	/** How far someone standing at a point is from being burnt by it (metres; under 0: they are), by how wide they are. */
	short(f: Readonly<Fire>, feet: Readonly<Vec3>, radius: number): number {
		// (Off the ground a hair, as their feet are: fuel lies on it.)
		return this.distance(f, { x: feet.x, y: feet.y + 0.1, z: feet.z }) - (f.prop < 0 ? 0.2 : radius);
	}

	/** How far a prop is from it (metres, from the nearest side of what's burning to the nearest side of that). */
	from(f: Readonly<Fire>, prop: number): number {
		const props = this.props as Props;
		if (f.prop < 0) return this.distance(f, props.nearest(prop, f.at));
		return props.distanceTo(prop, props.nearest(f.prop, props.position(prop)));
	}
}
