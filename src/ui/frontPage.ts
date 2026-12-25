import { PAPER, storyOf, type Toll } from "../content/paper";

/**
 * The morning paper, beside a fight's result: a headline, and what became of the street's people by whose hand
 * (`names`: the two fighters'). `pick`: which of the ways there are of putting it.
 */
export function frontPage(toll: Readonly<Toll>, names: readonly [string, string], pick = 0): string {
	const { saved, hurt, lost } = toll;
	const { head, line } = storyOf(toll, names, pick);
	const row = (who: string, s: number | string, h: number, l: number) =>
		`<tr><th scope="row">${who}</th><td>${s}</td><td>${h}</td><td>${l}</td></tr>`;
	const all = (n: Readonly<[number, number, number]>) => n[0] + n[1] + n[2];
	return `<section class="paper" aria-label="${PAPER.name}">
		<p class="masthead">${PAPER.name}</p>
		<p class="edition">${PAPER.edition}</p>
		<p class="headline">${head}</p>
		<p class="line">${line}</p>
		<table>
			<thead><tr><td>The crowd</td><th scope="col">Saved</th><th scope="col">Hurt</th><th scope="col">Lost</th></tr></thead>
			<tbody>
				${row(`by ${names[0]}`, saved[0], hurt[0], lost[0])}${row(`by ${names[1]}`, saved[1], hurt[1], lost[1])}
				${hurt[2] + lost[2] > 0 ? row("by nobody's hand", "", hurt[2], lost[2]) : ""}
			</tbody>
			<tfoot>${row("in all", saved[0] + saved[1], all(hurt), all(lost))}</tfoot>
		</table>
	</section>`;
}
