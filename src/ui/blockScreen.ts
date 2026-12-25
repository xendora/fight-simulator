import type { App } from "../app";
import { ALSO, HELD, nightAt, PLACES, type Place, THERE } from "../content/block";
import { CHALLENGES, MEDALS } from "../content/challenges";
import type { FighterDef } from "../content/fighters";
import { opponentDef } from "../content/ladder";
import { LEVEL_NOTE, levelNumber } from "../content/levels";
import { lightWords } from "../content/lights";
import { wearing } from "../content/suits";
import {
	backOn,
	fightOn,
	isHeld,
	type NextUp,
	nextUp,
	placeRecord,
	todaysPlace,
	toOpen,
	wonOn,
} from "../progress/block";
import type { Keeper } from "../progress/keeper";
import { blockDrawing, onMap } from "./blockMap";
import { points } from "./progressHud";
import { type Btn, hex, panel } from "./progressScreens";

/**
 * The map (see `BLOCK`): the block from above with a flag at each of its
 * places, in the colours of whoever has it; the one thing that's next; and
 * what there is to know and to do at the place that's picked. Pressing a
 * place only picks it: whatever starts something there is at the foot, first
 * in the row, so nobody starts a fight by looking round.
 */

/** Whom the player is here (by their place in the list of heroes), and the place that's picked. */
export interface OnMap {
	hero: number;
	place: Readonly<Place>;
}

type Look = FighterDef["look"];

/** A flag in somebody's colours. */
const flagOf = (look: Readonly<Look>) =>
	`<svg class="flag" style="--c:${hex(look.primary)};--a:${hex(look.accent)}" viewBox="0 0 30 34" aria-hidden="true" focusable="false"><path class="pole" d="M3 1.5V33"/><path class="cloth" d="M4 3C11 0 17 7 28 3L24 10.5L28 18C17 22 11 15 4 18Z"/><path class="band" d="M4 8C11 5 17 12 25.2 8.3L24 10.5L25.2 12.8C17 16.5 11 9.5 4 12.5Z"/></svg>`;

/** The colours that fly at a place: whoever has it, or the player as they'll be dressed. */
function coloursAt(app: App, keeper: Keeper, { hero }: OnMap, place: Readonly<Place>): Look {
	if (place.owner && !isHeld(keeper.profile, place)) return opponentDef(place.owner).look;
	const def = app.heroDef(hero);
	return wearing(def, keeper.suitOf(def.name)).look;
}

/** The place on the map: its flag, its name and whose it is, with what's next, or today's, marked. */
function spot(app: App, keeper: Keeper, on: OnMap, place: Readonly<Place>, next: Readonly<Place>): string {
	const p = keeper.profile;
	const mine = isHeld(p, place);
	const shut = toOpen(p, place) > 0;
	const picked = place === on.place;
	const who = mine ? "Yours" : shut ? "Shut" : (place.owner?.name ?? "");
	const tags = [...(place === next ? ["Next"] : []), ...(todaysPlace(p, keeper.daily) === place ? ["Today"] : [])];
	const said = [
		`${place.by}: ${mine ? "yours" : `${place.owner?.name}'s${shut ? ", shut" : ""}`}`,
		...(tags.includes("Next") ? ["next"] : []),
		...(tags.includes("Today") ? ["today's fight"] : []),
	].join(", ");
	const { left, top } = onMap(...place.flag);
	const kind = [picked ? "on" : "", mine ? "mine" : "", shut ? "shut" : "", tags[0] === "Next" ? "next" : ""];
	return `<button class="${["spot", ...kind].filter(Boolean).join(" ")}" data-do="spot" data-arg="${place.by}" data-row="map${place.row}" data-col="${place.col}" aria-pressed="${picked}" aria-label="${said}" style="left:${left.toFixed(2)}%;top:${top.toFixed(2)}%">${flagOf(coloursAt(app, keeper, on, place))}<span class="spot-name">${place.by}</span><span class="spot-who">${who}</span>${
		tags.length > 0 ? `<span class="spot-tags">${tags.map((t) => `<i>${t}</i>`).join("")}</span>` : ""
	}</button>`;
}

/** "2, 3 and 5". */
const listed = (all: readonly number[]) =>
	all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : `${all[0] ?? ""}`;

/** What's been done at a place, if anything has: its best round, the medals won there, the levels, the longest night. */
function doneAt(keeper: Keeper, place: Readonly<Place>): string {
	const p = keeper.profile;
	const { best, medals, waves } = placeRecord(p, place);
	const won = wonOn(p, place).map(levelNumber);
	const all = CHALLENGES.map((c) => medals[c.id] ?? 0);
	const each = [3, 2, 1]
		.map((m) => ({ m, n: all.filter((x) => x === m).length }))
		.filter(({ n }) => n > 0)
		.map(({ m, n }) => `<b class="medal m${m}">${n} ${MEDALS[m]?.toLowerCase()}</b>`);
	const rows = [
		["Best round", best > 0 ? points(best) : ""],
		["Medals", each.join(" ")],
		["Won on", won.length > 0 ? `level${won.length > 1 ? "s" : ""} ${listed(won)}` : ""],
		["Survival", waves > 0 ? `${waves} ${waves === 1 ? "wave" : "waves"}` : ""],
	].filter(([, v]) => v);
	return rows.length > 0 ? `<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` : "";
}

/** What there is to know of the place that's picked. */
function card(app: App, keeper: Keeper, on: OnMap, btn: Btn): string {
	const p = keeper.profile;
	const { place, hero } = on;
	const { owner } = place;
	const mine = isHeld(p, place);
	const back = backOn(p, place);
	const shut = toOpen(p, place);
	const whose = !owner
		? HELD.home
		: mine
			? back
				? HELD.again(owner, back)
				: HELD.settled(owner)
			: shut > 0
				? HELD.shut(owner, shut)
				: HELD.theirs(owner);
	const level = fightOn(p, place) ?? owner?.rating ?? "easy";
	const how = owner
		? `<p class="block-line">${owner.line}</p><p>Level ${levelNumber(level)}, best of three, ${lightWords(owner.light)}. ${LEVEL_NOTE[level]}</p>`
		: "";
	const d = keeper.daily;
	const today =
		todaysPlace(p, d) === place ? `<p class="block-today">${THERE.today(app.heroDef(d.hero).name, d.twist)}</p>` : "";
	const night = mine ? `<p>${nightAt(place) === place.start ? THERE.night : THERE.yard}</p>` : "";
	const heroes = app.fighterDefs.map((def, i) =>
		btn(def.name, "blockHero", { arg: String(i), on: hero === i, row: "as" }),
	);
	return `<section class="block-card">
		<h3>${flagOf(coloursAt(app, keeper, on, place))}The ${place.by}</h3>
		<p data-said>${whose}</p>${today}${how}${doneAt(keeper, place)}${night}
		<div class="block-as"><span>Fight as</span><div class="levels">${heroes.join("")}</div></div>
	</section>`;
}

/** What can be started at the place that's picked, and what else the map leads to: what's `next` first, if it's there. */
function foot(keeper: Keeper, { place }: OnMap, next: Readonly<NextUp>, btn: Btn): string {
	const p = keeper.profile;
	const shut = toOpen(p, place) > 0;
	const { owner } = place;
	const row = "go";
	const all = [
		...(owner ? [btn(`Fight ${owner.name}`, "takePlace", { arg: place.by, first: !shut, row, disabled: shut })] : []),
		btn("Survival", "survival", { first: !owner || shut, row }),
	];
	// (Which is today's fight only when that's what the sentence at the top has said.)
	if (next.what === "today" && next.place === place)
		all.unshift(btn("Today's fight", "playDaily", { first: true, row }));
	else if (todaysPlace(p, keeper.daily) === place)
		all.splice(owner ? 1 : 0, 0, btn("Today's fight", "playDaily", { row }));
	return `<nav class="row">${all.join("")}${btn("Ladder", "ladder", { row })}${btn("Back", "title", { row })}</nav>`;
}

/** The map, with a place picked. */
export function blockScreen(app: App, keeper: Keeper, on: OnMap, btn: Btn): string {
	const next = nextUp(keeper.profile, keeper.daily);
	// (Read out as the map opens; from then on, only what's said of the place that's been picked.)
	const say = next.place === on.place ? " data-said" : "";
	return panel(
		`<div class="the-block">
			<h2>The block</h2>
			<p class="block-next"${say}>${next.said}</p>
			<div class="block-where">${blockDrawing()}${PLACES.map((place) => spot(app, keeper, on, place, next.place)).join("")}</div>
			${card(app, keeper, on, btn)}
			<p class="menu-note block-also">${ALSO}</p>
		</div>`,
		foot(keeper, on, next, btn),
		"wide block",
	);
}
