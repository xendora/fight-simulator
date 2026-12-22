import { describe } from "vitest";
import { FIRST_TWO, showEverything } from "./support/cinematic";

describe("cinematic mode: the first two heroes show what they can do", () => {
	// (Matches whose deciding round isn't cut short by the clock with more than a few things still to show: of the
	// first forty seeds, six are, and half run out of time with something or other left.)
	showEverything([
		[23, FIRST_TWO],
		[38, FIRST_TWO],
		[101, FIRST_TWO],
	]);
});
