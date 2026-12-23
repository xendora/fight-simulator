import { PAPER, storyOf, type Toll } from "../content/paper";

/**
 * The morning paper, beside a fight's result: a headline, and what became of the street's people by whose hand
 * (`names`: the two fighters'). `pick`: which of the ways there are of putting it.
 */
export function frontPage(toll: Readonly<Toll>, names: readonly [string, string], pick = 0): string {
	const { saved, lost } = toll;
	const { head, line } = storyOf(toll, names, pick);
	const row = (who: string, s: number | string, l: number) =>
		`<tr><th scope="row">${who}</th><td>${s}</td><td>${l}</td></tr>`;
	return `<section class="paper" aria-label="${PAPER.name}">
		<p class="masthead">${PAPER.name}</p>
		<p class="edition">${PAPER.edition}</p>
		<p class="headline">${head}</p>
		<p class="line">${line}</p>
		<table>
			<thead><tr><td>The crowd</td><th scope="col">Saved</th><th scope="col">Lost</th></tr></thead>
			<tbody>
				${row(`by ${names[0]}`, saved[0], lost[0])}${row(`by ${names[1]}`, saved[1], lost[1])}
				${lost[2] > 0 ? row("by nobody's hand", "", lost[2]) : ""}
			</tbody>
			<tfoot>${row("in all", saved[0] + saved[1], lost[0] + lost[1] + lost[2])}</tfoot>
		</table>
	</section>`;
}
