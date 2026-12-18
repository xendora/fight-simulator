/**
 * The lights the city can be seen in, besides the look's own (an afternoon
 * under broken cloud). Which a fight is fought in is data: each named
 * opponent has their own (`Opponent.light`), and plain matches go round them
 * all. What each looks like is the renderer's (`LIGHTS` in
 * src/render/look.ts, and src/render/weather.ts).
 */
export type CityLight = "day" | "evening" | "night" | "rain" | "nightRain";

export const CITY_LIGHTS: readonly CityLight[] = ["day", "evening", "night", "rain", "nightRain"];

/** A light as the player chooses it in Options: changing from match to match, the look's own, or one of these. */
export type LightChoice = "changes" | "afternoon" | CityLight;
export const LIGHT_CHOICES: readonly LightChoice[] = ["changes", "afternoon", ...CITY_LIGHTS];

/** What each is called after a fight's name ("Magpie, in the rain"; null: the look's own). */
export function lightWords(light: CityLight | null): string {
	switch (light) {
		case null:
			return "in the afternoon";
		case "day":
			return "by day";
		case "evening":
			return "at sundown";
		case "night":
			return "at night";
		case "rain":
			return "in the rain";
		case "nightRain":
			return "on a wet night";
	}
}

/** What each is called in Options. */
export const CHOICE_NAMES: Record<LightChoice, string> = {
	changes: "changes each match",
	afternoon: "afternoon",
	day: "day",
	evening: "evening",
	night: "night",
	rain: "rain",
	nightRain: "night rain",
};

/**
 * Plain matches and cinematic mode, with the light left to change: one a match, in this order (the look's own
 * first, so the first match anyone plays is in it), going round.
 */
export const MATCH_LIGHTS: readonly (CityLight | null)[] = [null, "evening", "night", "day", "rain", "nightRain"];

/** A choice from a stored setting, or null if it isn't one. */
export function lightChoice(s: string | null | undefined): LightChoice | null {
	return s && (LIGHT_CHOICES as readonly string[]).includes(s) ? (s as LightChoice) : null;
}
