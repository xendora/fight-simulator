import type { CityDef } from "../content/city";
import { groundKeeps, indoorGround } from "./floorDamage";
import { Levels, raisedGround } from "./kerbs";
import { TERRAIN, Terrain } from "./terrain";

/**
 * A city's ground as it was laid, with nothing done to it yet: where it can be
 * dug and where it can't, and how low its roads lie (out on the plain there are
 * none). Everybody's drawn on it; and whatever asks where they'd be without
 * drawing them (sparring, the tests) has it from here too.
 */
export function groundOf(city: CityDef): Terrain {
	const { open } = city;
	return new Terrain(
		open?.dug ?? city.halfSize,
		groundKeeps(city.structures),
		open?.cell ?? TERRAIN.cell,
		indoorGround(city.structures),
		open ? null : new Levels(city.halfSize, raisedGround(city)),
	);
}
