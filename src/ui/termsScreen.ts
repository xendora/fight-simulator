import { STARTS } from "../content/city";
import { type Opponent, ROSTER } from "../content/ladder";
import { LIGHT_CHOICES } from "../content/lights";
import { isBent, LENGTHS, lightName, type Terms, termsSaid } from "../content/terms";
import { TWISTS, twistById } from "../content/twists";
import type { Keeper } from "../progress/keeper";
import { type Btn, panel } from "./progressScreens";

/**
 * What else there is to choose for a match, besides the hero and the level:
 * a named opponent they've beaten, met again, and its terms (see `Terms`),
 * which have a screen of their own, a press from the select screen.
 */

/**
 * The named opponents, to meet again once beaten (`chosen`: the one it is, by id): greyed out till then, and till any
 * has been, how to come by them instead.
 */
export function namedRow(keeper: Keeper, chosen: number | string | null, btn: Btn): string {
	const beaten = (o: Opponent) => keeper.profile.beaten.includes(o.id);
	if (!ROSTER.some(beaten))
		return `<p class="menu-note named">Beat any of the ladder's opponents, for their place on the block or anywhere else, and you can meet them here.</p>`;
	const all = ROSTER.map((o) =>
		btn(o.name, "against", { arg: o.id, on: o.id === chosen, row: "named", disabled: !beaten(o) }),
	);
	return `<div class="levels named">${all.join("")}</div>`;
}

/** The match's terms in a line, and the way to change them (`named`: it's against one of the named opponents). */
export function termsBox(terms: Readonly<Terms>, named: boolean, btn: Btn): string {
	return `<section class="terms"><h2>The match</h2><p class="menu-note">${termsSaid(terms, named)}</p>
		${btn("Where and how", "terms", { row: "terms" })}</section>`;
}

/** The screen they're changed on. */
export function termsScreen(terms: Readonly<Terms>, btn: Btn): string {
	const choices = (which: keyof Terms, all: readonly { value: string | number; name: string }[]) =>
		`<div class="levels">${all
			.map(({ value, name }) => {
				const on = terms[which] === value;
				return btn(name, "term", { arg: `${which}:${value}`, on, first: on, row: `term-${which}` });
			})
			.join("")}</div>`;
	const places = [{ value: "", name: "Anywhere" }, ...STARTS.map(({ by }) => ({ value: by, name: by }))];
	const bent = isBent(terms)
		? " It counts towards mastery and feats as any match does, but sets no records, and wins no medals or goals."
		: "";
	return panel(
		`<h2>Where</h2>${choices("place", places)}
		<h2>Light</h2>${choices(
			"light",
			LIGHT_CHOICES.map((l) => ({ value: l, name: lightName(l) })),
		)}
		<h2>Rules</h2>${choices(
			"twist",
			TWISTS.map((t) => ({ value: t.id, name: t.name })),
		)}
		<p class="menu-note">${twistById(terms.twist).line}${bent}</p>
		<h2>Rounds</h2>${choices(
			"wins",
			LENGTHS.map((l) => ({ value: l.wins, name: l.name })),
		)}`,
		`<nav class="row">${btn("Fight!", "fight", { row: "go" })}${btn("Back", "select", { row: "go" })}</nav>`,
		"terms",
	);
}
