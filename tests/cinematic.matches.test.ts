import { describe } from "vitest";
import { FIRST_TWO, showEverything } from "./support/cinematic";

describe("cinematic mode: the first two heroes show what they can do", () => {
	// (Matches whose deciding round isn't cut short by the clock with something still to show: of the first twelve
	// seeds nine are, and the other three have a thing or two left. Any change to the fight deals them out again, so
	// before looking for what's wrong with a seed that fails, see how many of a dozen do.)
	showEverything([
		[23, FIRST_TWO],
		[38, FIRST_TWO],
		[10, FIRST_TWO],
	]);
});
