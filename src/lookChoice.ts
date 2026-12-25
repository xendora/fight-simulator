import { type LookName, lookNamed } from "./content/looks";
import { browserStore, readSetting } from "./progress/settings";

/** The look this page has: ?look=comic or gritty, otherwise the player's choice, otherwise gritty. Fixed for the page. */
export function chosenLook(): LookName {
	const asked = new URLSearchParams(location.search).get("look");
	return lookNamed(asked) ?? lookNamed(readSetting(browserStore(), "fight.look")) ?? "gritty";
}
