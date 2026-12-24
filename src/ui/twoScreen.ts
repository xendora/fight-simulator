import type { Versus } from "../app";
import { type FighterDef, heroes } from "../content/fighters";
import { OUTLINES } from "../content/outlines";
import { connected, makeOf } from "../input/gamepad";
import type { Device, PlaysOn } from "../input/inHand";
import { type Action, keyFor, moveKeys, oneKeyFor } from "../input/keyboard";
import { PAD_BACK, PAD_PICK, padPicture, STICK } from "../input/padPictures";
import { type Btn, hex, panel } from "./progressScreens";
import { PLAYERS, type Seat, type Seats } from "./seats";

/**
 * The screens for two people playing each other: where they sit down, each with what they'll play on, and choose
 * their heroes (`Seats`), and what's said of a fight between them, paused and over. Plain HTML, as the rest of the
 * menu is; `Menu` shows them and handles what's pressed.
 */

/** What a side's main keys do, in as few words as they'll go in. */
const MAIN: readonly (readonly [Action, string])[] = [
	["Punch", "punch"],
	["Kick", "kick"],
	["Grab", "grab"],
	["Block", "block"],
	["Jump", "jump"],
	["Dodge", "dodge"],
];

/** (Two people never have the one touch screen between them.) */
const deviceOf = (on: PlaysOn): Exclude<Device, "touch"> =>
	on === "keyboard" ? on : makeOf(connected().find((p) => p.index === on)?.id);

/** What they've got: "keyboard", "gamepad", or with one each, "gamepad 2". */
function called(on: PlaysOn, other: PlaysOn | null): string {
	if (on === "keyboard") return "keyboard";
	return typeof other === "number" ? `gamepad ${on < other ? 1 : 2}` : "gamepad";
}

/** How it stands, and what's wanted next. */
function wanted(seats: Seats): string {
	const [one, two] = seats.seats;
	if (one.on === null && two.on === null)
		return "Each of you: press a button on what you're going to play with, a gamepad or the keyboard. A gamepad isn't seen till you do.";
	if (seats.free !== null) return `${PLAYERS[seats.free]}: press a button on what you're going to play with.`;
	if (!one.ready && !two.ready) return "Choose your heroes. The fight starts as soon as you're both ready.";
	return `Waiting for ${PLAYERS[one.ready ? 1 : 0]}.`;
}

/**
 * Somewhere to sit: a button, for whoever has the keyboard, or a mouse to go with it. (With the keyboard on the other
 * side it's only for the mouse, to change over: the keys are for choosing a hero there.)
 */
function empty(side: 0 | 1, seats: Seats, first: boolean): string {
	const keyed = seats.side("keyboard") !== null;
	const with_ = keyed ? "on a gamepad" : "on a gamepad, or Enter or J on the keyboard";
	return `<button class="seat" data-do="sit" data-arg="${side}" data-row="seat"${keyed ? ' tabindex="-1"' : ""}${first ? " data-first" : ""} style="--side:${hex(OUTLINES.colours[side])}">
		<span class="seat-who">${PLAYERS[side]}</span><strong>Press a button</strong><em>${with_}</em></button>`;
}

/** Somebody sat down: who they are, how to choose another, and what does what in the fight. */
function taken(side: 0 | 1, seat: Seat, on: PlaysOn, other: Seat, wears: (plain: FighterDef) => FighterDef): string {
	const device = deviceOf(on);
	const keyboard = device === "keyboard";
	const def = wears(heroes()[seat.hero] ?? heroes()[0]);
	const picture = (button: number) => (keyboard ? "" : padPicture(button, device));
	const [turn, pick, back] = keyboard
		? ["A D", "J", keyFor("pause", device)]
		: [STICK, picture(PAD_PICK), picture(PAD_BACK)];
	// (With the mouse, whoever has the keyboard can choose here too. The keys choose without them, so they aren't come to.)
	const names = heroes()
		.map((h, i) => {
			const chosen = i === seat.hero;
			return `<button tabindex="-1" data-do="seatHero" data-arg="${side}:${i}" aria-pressed="${chosen}"${chosen ? ' class="on"' : ""}${seat.ready ? " disabled" : ""}>${h.name}</button>`;
		})
		.join("");
	const keys = MAIN.map(([action, what]) => `<kbd>${oneKeyFor(action, device)}</kbd> ${what}`).join(" · ");
	const say = seat.ready
		? `Ready <small>${back} not yet</small>`
		: `Ready? <small>${turn} choose · ${pick} ready · ${back} leave</small>`;
	return `<section class="seat taken${seat.ready ? " ready" : ""}" aria-label="${PLAYERS[side]}" style="--side:${hex(OUTLINES.colours[side])};--c:${hex(def.look.primary)};--a:${hex(def.look.accent)}">
		<span class="seat-who">${PLAYERS[side]} <small>${called(on, other.on)}</small></span>
		<strong>${def.name}</strong>
		<div class="levels">${names}</div>
		<p class="seat-keys"><kbd>${moveKeys(device)}</kbd> move · ${keys}</p>
		<button class="seat-ready${seat.ready ? " on" : ""}" data-do="ready" data-arg="${side}" data-row="seat"${keyboard ? " data-first" : ""} aria-pressed="${seat.ready}">${say}</button>
	</section>`;
}

/** The two of them sitting down. `wears`: a hero in the suit they'll have on. */
export function twoScreen(seats: Seats, wears: (plain: FighterDef) => FighterDef, btn: Btn): string {
	const [one, two] = seats.seats;
	const keyed = seats.side("keyboard") !== null;
	const side = (i: 0 | 1, seat: Seat, other: Seat) =>
		seat.on === null ? empty(i, seats, !keyed && seats.free === i) : taken(i, seat, seat.on, other, wears);
	return panel(
		`<h2>Two players</h2>
		<p class="menu-note" data-said>${wanted(seats)}</p>
		<div class="seats">${side(0, one, two)}${side(1, two, one)}</div>`,
		`<nav class="row">${btn("Back", "title", { row: "go" })}</nav>`,
	);
}

/** Somebody's gamepad isn't there any more (`missing`): what to do about it, on the pause menu. */
export const padGone = (missing: 0 | 1 | null): string =>
	missing === null
		? ""
		: `<p class="menu-note" data-said><b>${PLAYERS[missing]}'s gamepad has gone.</b> Connect it again, or press a button on another.</p>`;

/** How a match between them ended, and with more than one played, how those stand. */
export function versusSaid(versus: Readonly<Versus>, winner: 0 | 1 | null): { head: string; tally: string } {
	const [one, two] = versus.won;
	return {
		head: winner === null ? "DRAW" : `${PLAYERS[winner].toUpperCase()} WINS`,
		tally: one + two > 1 ? ` · matches won: ${one} – ${two}` : "",
	};
}
