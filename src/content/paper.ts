/**
 * The morning paper: what a fight did to the street's people, on its front page beside the result. It's never held
 * against anybody (no round is lost for it, and nothing is said of it in the fight); it's there to be read after.
 */

/** What became of the street's people in a round, or a match: each of them counted once. */
export interface Toll {
	/** Saved from the other fighter: by the first fighter, and by the second. */
	saved: [number, number];
	/** Hurt, and no worse than that: by the first fighter's doing, by the second's, and by nobody's. */
	hurt: [number, number, number];
	/** Killed: by the same three. */
	lost: [number, number, number];
}

export const noToll = (): Toll => ({ saved: [0, 0], hurt: [0, 0, 0], lost: [0, 0, 0] });

/** Several rounds' tolls as one. */
export function tollOf(rounds: readonly Readonly<Toll>[]): Toll {
	const all = noToll();
	for (const { saved, hurt, lost } of rounds) {
		for (const k of [0, 1] as const) all.saved[k] += saved[k];
		for (const k of [0, 1, 2] as const) {
			all.hurt[k] += hurt[k];
			all.lost[k] += lost[k];
		}
	}
	return all;
}

export const PAPER = {
	name: "The Morning Block",
	edition: "Late fight final",
	/** So many dead, and it's a black day. */
	black: 10,
	/** From so many dead, with this share of them by one hand, it's that fighter's name on it. */
	theirs: { from: 3, share: 0.75 },
} as const;

/** What a story is written from: how many in all; and whoever did the most of it, how much of it, and the other one. */
interface Facts {
	saved: number;
	hurt: number;
	lost: number;
	one: string;
	most: number;
	other: string;
}

/** A front page's headline, and the line under it. */
export interface Story {
	head: string;
	line: string;
}

const NUMBERS = "no one two three four five six seven eight nine ten eleven twelve".split(" ");
/** A number as a paper writes it: in words up to twelve. */
const say = (n: number) => NUMBERS[n] ?? String(n);
const Say = (n: number) => say(n).charAt(0).toUpperCase() + say(n).slice(1);

/**
 * What there is to say, by how it went: only what's so of any fight of its sort. More than one of most, so that two
 * fights that went the same way needn't make the same page.
 */
const STORIES: Record<
	"saved" | "quiet" | "pulled" | "hurt" | "more" | "black" | "theirs" | "one" | "some",
	readonly ((f: Facts) => Story)[]
> = {
	/** Nobody hurt or killed, and somebody saved. */
	saved: [
		({ most, one, other }) => ({
			head: "Everyone goes home",
			line: `${Say(most)} pulled from ${other}'s hands by ${one}.`,
		}),
		({ most, one }) => ({ head: `${one} saves ${say(most)}`, line: "The whole crowd walks away from it." }),
	],
	/** Nobody hurt or killed, and nobody in need of saving. */
	quiet: [
		() => ({ head: "No lives lost", line: "Everyone who stopped to watch went home." }),
		() => ({ head: "Everyone walks away", line: "A street fight, and nobody died of it." }),
	],
	/** Nobody killed, though there were some hurt; and somebody saved. */
	pulled: [
		({ saved, hurt }) => ({ head: `${Say(saved)} saved, ${say(hurt)} hurt`, line: "All of them live to tell of it." }),
	],
	/** Some hurt, and nobody killed. */
	hurt: [
		({ hurt }) => ({ head: `${Say(hurt)} hurt in street fight`, line: "Nobody died of it. The crowd was lucky." }),
		({ hurt }) => ({ head: "Crowd caught in fight", line: `${Say(hurt)} of them limped home. Nobody died.` }),
	],
	/** More saved than killed. */
	more: [
		({ saved, lost }) => ({
			head: `${Say(saved)} saved, ${say(lost)} lost`,
			line: "It could have been a great deal worse.",
		}),
	],
	/** A great many. */
	black: [
		({ lost }) => ({ head: "Black day on the block", line: `${Say(lost)} dead. They had only stopped to watch.` }),
		({ lost }) => ({ head: `${Say(lost)} dead in street fight`, line: "The block won't forget this one." }),
	],
	/** Nearly all of them by one hand. */
	theirs: [
		({ most, one }) => ({ head: `${one} leaves ${say(most)} dead`, line: "They had only stopped to watch." }),
		({ most, one }) => ({ head: `${Say(most)} dead at ${one}'s hands`, line: "They had only stopped to watch." }),
	],
	one: [
		() => ({ head: "One dead in street fight", line: "They had only stopped to watch." }),
		() => ({ head: "Bystander killed in fight", line: "One of the crowd won't be going home." }),
	],
	some: [
		({ lost }) => ({ head: `${Say(lost)} dead in street fight`, line: "They had only stopped to watch." }),
		({ lost }) => ({ head: "Crowd caught in fight", line: `${Say(lost)} of them won't be going home.` }),
	],
};

/** Which sort of story it is (`most`: how many of the dead were by one hand). */
function sortOf(saved: number, hurt: number, lost: number, most: number): keyof typeof STORIES {
	if (lost === 0 && hurt > 0) return saved > 0 ? "pulled" : "hurt";
	if (lost === 0) return saved > 0 ? "saved" : "quiet";
	if (saved > lost) return "more";
	if (lost >= PAPER.black) return "black";
	if (lost >= PAPER.theirs.from && most >= PAPER.theirs.share * lost) return "theirs";
	return lost === 1 ? "one" : "some";
}

/** The front page for a fight's toll, between these two. `pick`: which of the ways there are of saying it. */
export function storyOf(toll: Readonly<Toll>, names: readonly [string, string], pick = 0): Story {
	const saved = toll.saved[0] + toll.saved[1];
	const hurt = toll.hurt[0] + toll.hurt[1] + toll.hurt[2];
	const lost = toll.lost[0] + toll.lost[1] + toll.lost[2];
	const [a, b] = lost > 0 ? toll.lost : toll.saved;
	const most = Math.max(a, b);
	const [one, other] = b > a ? [names[1], names[0]] : names;
	const ways = STORIES[sortOf(saved, hurt, lost, most)];
	const way = ways[Math.abs(Math.trunc(pick)) % ways.length] as (f: Facts) => Story;
	return way({ saved, hurt, lost, one, most, other });
}
