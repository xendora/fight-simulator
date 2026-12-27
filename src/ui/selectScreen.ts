import type { App } from "../app";
import type { Standing } from "../choosing";
import { DIFFICULTIES, type Difficulty } from "../content/ai";
import { bulletNote } from "../content/bulletTime";
import { PICKED } from "../content/choosing";
import type { FighterDef } from "../content/fighters";
import { type Opponent, opponentById } from "../content/ladder";
import { LEVEL_NOTE, levelNumber } from "../content/levels";
import { comboPaths, MOVES } from "../content/moves";
import { type Suit, suitById, suitsFor, wearing } from "../content/suits";
import type { Terms } from "../content/terms";
import { keysOf } from "../input/keyboard";
import type { Keeper } from "../progress/keeper";
import { meets, nextSuit, progressToward } from "../progress/profile";
import { type Btn, goalsBox, panel } from "./progressScreens";
import { namedRow, termsBox } from "./termsScreen";

/**
 * Choosing a fighter, a suit, whom they meet and how good that one is. It's down one side of the window, and in what's
 * left of it whoever it is stands in the street (see src/choosing.ts). What's there is whoever's chosen; and before
 * anything's picked, whoever's been come to with the keys, or pointed at, for as long as they are (`Looked`): so a suit
 * that isn't earned yet can be seen on them, too.
 */

/** What to tell a player choosing between the heroes: one line, and four bars out of 5 (which go by the numbers there are: tests/choosing.test.ts). */
export const CARDS: Readonly<
	Record<string, { line: string; speed: number; power: number; health: number; reach: number }>
> = {
	Kestrel: { line: "Fast and light: in first, out again, and jumps twice.", speed: 5, power: 3, health: 3, reach: 3 },
	Basalt: { line: "Hits harder, and nothing light stops it. Can lift a van.", speed: 3, power: 4, health: 4, reach: 3 },
	Vesper: { line: "The tallest. Hits from half a metre further off.", speed: 4, power: 3, health: 3, reach: 5 },
};

/** Who's chosen, whom to meet (another hero, by place; a named opponent, by id; null: the hero after them in the list), how good, and on what terms. */
export interface Chosen {
	readonly hero: number;
	readonly against: number | string | null;
	readonly level: Difficulty;
	readonly terms: Readonly<Terms>;
}

/** Something to be chosen that's to be seen first: a hero, a suit or somebody to meet, as its button has it. */
export interface Looked {
	readonly what: "hero" | "suit" | "against";
	readonly arg: string;
}

/** What this button is of, if it's one of those. */
export function lookedAt(b: Element | null): Looked | null {
	const { do: what, arg } = b instanceof HTMLElement ? b.dataset : {};
	return arg !== undefined && (what === "hero" || what === "suit" || what === "against") ? { what, arg } : null;
}

/** Who's to be seen in the street: whoever's chosen, but for what's being looked at. */
export function whoStands(app: App, keeper: Keeper | null, chosen: Chosen, looked: Looked | null): Standing {
	const hero = looked?.what === "hero" ? Number(looked.arg) : chosen.hero;
	const suit = (looked?.what === "suit" ? suitById(looked.arg) : keeper?.suitOf(app.heroDef(hero).name)) ?? null;
	const other = looked?.what === "against" ? (opponentById(looked.arg)?.id ?? Number(looked.arg)) : chosen.against;
	const named = typeof other === "string" ? (opponentById(other) ?? null) : null;
	return { hero, suit, against: other === hero ? null : other, light: app.lightOn(chosen.terms, named) };
}

/** A button for each of the AI's levels: its number, and its name under that. */
export const levelButtons = (btn: Btn, what: string, row: string, on: (level: Difficulty) => boolean): string =>
	DIFFICULTIES.map((d) => {
		const label = `<span class="level-n">${levelNumber(d)}</span> <span class="level-name">${d}</span>`;
		return btn(label, what, { arg: d, on: on(d), row });
	}).join("");

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** What there is to say of a hero, in the colours they'd wear: how they fight, how they compare, and the hardest blow they have (which is what they throw as they're picked). */
export function heroCard(def: FighterDef): string {
	const { line, ...bars } = CARDS[def.name] ?? { line: "", speed: 3, power: 3, health: 3, reach: 3 };
	const stats = Object.entries(bars).map(
		([name, n]) =>
			`<div class="stat"><span>${name}</span><i role="img" aria-label="${n} out of 5">${"<b></b>".repeat(n)}${"<s></s>".repeat(5 - n)}</i></div>`,
	);
	const { move } = PICKED[def.moveset];
	const [string] = comboPaths(def.moveset)
		.filter((p) => p.context === "ground" && p.moves.at(-1) === move)
		.sort((a, b) => a.moves.length - b.moves.length);
	return `<p class="menu-note">${line}</p><div class="bars" style="--c:${hex(def.look.primary)}">${stats.join("")}</div>
		<p class="menu-note hardest">Hardest blow: <b>${MOVES[move].technique ?? MOVES[move].name}</b> <span class="keys">${keysOf(string?.inputs ?? "")}</span></p>`;
}

/** What there is to say of a suit: what earns it, for one that's locked; of the one they have on, which they're nearest to earning next. */
export function suitSaid(keeper: Keeper, suit: Suit): string {
	const p = keeper.profile;
	if (!meets(p, suit.unlock)) return `${suit.name}, locked: ${progressToward(p, suit.unlock)}`;
	const next = nextSuit(p, suit.hero);
	const worn = keeper.suitOf(suit.hero)?.id === suit.id;
	if (!worn) return `${suit.name}, theirs to wear`;
	return next ? `Wearing ${suit.name}. Next: ${next.name}, ${progressToward(p, next.unlock)}` : `Wearing ${suit.name}`;
}

/** The suits of the hero being chosen: any of them to be seen on them, and the earned ones to pick from. */
function suitPicker(keeper: Keeper, def: FighterDef, btn: Btn): string {
	const p = keeper.profile;
	const worn = keeper.suitOf(def.name);
	const buttons = suitsFor(def.name).map((s) => {
		const { primary, accent } = wearing(def, s).look;
		const locked = !meets(p, s.unlock);
		const how = locked
			? `<i class="lock"></i><span class="unseen">, locked: ${progressToward(p, s.unlock)}</span>`
			: "";
		return btn(`<i class="swatch" style="--c:${hex(primary)};--a:${hex(accent)}"></i>${s.name}${how}`, "suit", {
			arg: s.id,
			on: worn?.id === s.id,
			row: "suit",
			locked,
		});
	});
	return `<h2>Suit</h2><div><div class="levels suits">${buttons.join("")}</div>${worn ? `<p class="menu-note suit-said">${suitSaid(keeper, worn)}</p>` : ""}</div>`;
}

/** Whom they meet: with more than two heroes, any of the others (the next in the list unless they choose), or one of the named opponents. */
function against(app: App, keeper: Keeper | null, { hero, against: chosen }: Chosen, btn: Btn): string {
	const n = app.fighterDefs.length;
	const foe = typeof chosen === "string" ? -1 : (chosen ?? (hero + 1) % n);
	const others = app.fighterDefs.map((def, i) =>
		i === hero ? "" : btn(def.name, "against", { arg: String(i), on: i === foe, row: "against" }),
	);
	const row = n > 2 ? `<div class="levels against">${others.join("")}</div>` : "";
	return `<h2>Against</h2><div>${row}${keeper ? namedRow(keeper, chosen, btn) : ""}</div>`;
}

/** How good that one is: a level to pick, or for a named opponent, their own. */
function level(keeper: Keeper | null, chosen: Chosen, named: Opponent | undefined, btn: Btn): string {
	const theirs = named && `${named.line} At a level of their own: ${levelNumber(named.rating)}.`;
	const follows = keeper
		? btn(`Follows you: ${keeper.follows ? "on" : "off"}`, "follow", { row: "level", on: keeper.follows })
		: "";
	const goes = keeper?.follows
		? "The next is a level up if you win, a level down if you lose."
		: "It stays at this level till you change it.";
	const bullet = bulletNote(chosen.level);
	return `<h2>Difficulty</h2><div>${
		theirs
			? `<p class="menu-note">${theirs}</p>`
			: `<div class="levels eight">${levelButtons(btn, "level", "level", (d) => d === chosen.level)}${follows}</div>
				<p class="menu-note">${LEVEL_NOTE[chosen.level]} ${goes}${bullet.ends ? "" : ` ${bullet.text}`}</p>${bullet.ends ? `<p class="bullet-said ends brief"><b>${bullet.text}</b></p>` : ""}`
	}</div>`;
}

export function selectScreen(app: App, keeper: Keeper | null, chosen: Chosen, btn: Btn): string {
	const named = typeof chosen.against === "string" ? opponentById(chosen.against) : undefined;
	const def = app.heroDef(chosen.hero);
	const tabs = app.fighterDefs.map((plain, i) => {
		// (In the colours they'll wear.)
		const { primary, accent } = wearing(plain, keeper?.suitOf(plain.name)).look;
		const on = i === chosen.hero;
		return `<button class="hero${on ? " on" : ""}" aria-pressed="${on}" data-do="hero" data-arg="${i}" data-row="hero" style="--c:${hex(primary)};--a:${hex(accent)}"${on ? " data-first" : ""}>${plain.name}</button>`;
	});
	return panel(
		`<h2>Choose your fighter</h2>
		<div class="heroes">${tabs.join("")}</div>
		<div class="card">${heroCard(wearing(def, keeper?.suitOf(def.name)))}</div>
		<div class="picks">${keeper ? suitPicker(keeper, def, btn) : ""}${against(app, keeper, chosen, btn)}${level(keeper, chosen, named, btn)}${termsBox(chosen.terms, named !== undefined, btn)}</div>
		${keeper ? goalsBox(keeper, true) : ""}`,
		`<nav class="row">${btn("Fight!", "fight", { row: "go" })}${btn("Move list", "moves", { row: "go" })}${btn("Back", "title", { row: "go" })}</nav>`,
		"choosing",
	);
}
