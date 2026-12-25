import { type CityDef, cityArena } from "./city";
import type { FighterDef } from "./fighters";
import { plainArena } from "./plain";
import type { Scene } from "./scenes";

/** What a scene says of where it happens. */
export type Staging = Readonly<Pick<Scene, "place" | "crowd" | "shades" | "spawns">>;

/** Where a scene happens: the city or the plain, with its crowd or its shades, and its two where it wants them. */
export function stageFor(scene: Staging, options: { brickwork?: boolean } = {}): CityDef {
	const arena = scene.place === "plain" ? plainArena() : cityArena(options);
	if (scene.crowd !== undefined) arena.crowd = scene.crowd;
	if (scene.shades) arena.shades = scene.shades;
	const from = scene.spawns;
	if (from)
		arena.spawns = [
			{ x: from[0].x, y: 0, z: from[0].z },
			{ x: from[1].x, y: 0, z: from[1].z },
		];
	return arena;
}

/**
 * What a scene's fight goes by, before its script has a say (see `Choreography.setRules`): nobody is knocked out before
 * the finish, the super hurl is there whenever it's wanted, and a fire is only to look at.
 */
export const movieRules = (scene: Scene) => ({
	damageScale: scene.damage,
	noKoBefore: Number.MAX_SAFE_INTEGER,
	freeSuper: true,
	harmlessFire: true,
});

/** The two fighters as a scene dresses them (their own selves in every way a fight reads: only colours change). */
export function castFor(
	scene: Scene,
	defs: readonly [FighterDef, FighterDef, ...FighterDef[]],
): [FighterDef, FighterDef] {
	// (A scene is written for the first two heroes, in their places.)
	const pair: [FighterDef, FighterDef] = [defs[0], defs[1]];
	const worn = scene.dressed;
	if (!worn) return pair;
	return pair.map((def, i) => {
		const { gritty, ...colours } = worn[i as 0 | 1];
		return { ...def, look: { ...def.look, ...colours, gritty, cape: undefined } };
	}) as [FighterDef, FighterDef];
}
