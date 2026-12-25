import type { App } from "../app";
import { atLevel } from "../content/levels";
import { lightWords } from "../content/lights";
import { PACES, REPLAYS, WATCHED_FROM, type WatchedFrom } from "../content/replays";
import type { Shelf } from "../replay/shelf";
import { glanceAt, type Tape, type Unreadable } from "../replay/tape";
import { type Btn, panel } from "./progressScreens";
import { PLAYERS } from "./seats";

/**
 * The screens for fights that have been: the list of them, one somebody has sent, and what's paused and over in watching
 * one. Plain HTML, as the rest of the menu is; `Menu` shows them and handles their buttons.
 */

/** Who fought it. */
export function whoFought(tape: Tape): [string, string] {
	const [one, two] = (tape.rounds[0] as Tape["rounds"][0]).start.fighters;
	return one.name === two.name ? [...PLAYERS] : [one.name, two.name];
}

/** What it was: a rung, a wave, the day's fight, or a fight at some level. */
function whatItWas(tape: Tape): string {
	switch (tape.kind) {
		case "daily":
			return "The day's fight";
		case "ladder":
			return `Ladder, rung ${tape.n}`;
		case "survival":
			return `Survival, wave ${tape.n}`;
		case "versus":
			return "Two players";
		default:
			return atLevel(tape.level);
	}
}

const MONTHS = "January February March April May June July August September October November December".split(" ");
const dayWords = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ""}`;

/** Rounds each won, and who has it (null: nobody). */
function standing(tape: Tape): { wins: [number, number]; winner: 0 | 1 | null } {
	const wins: [number, number] = [...tape.before];
	for (const { end } of tape.rounds) if (end.winner !== null) wins[end.winner]++;
	return { wins, winner: wins[0] === wins[1] ? null : wins[0] > wins[1] ? 0 : 1 };
}

/** How it came out: as the player's own ("won 2–1"), or by name. */
function cameTo(tape: Tape, own: boolean): string {
	const { wins, winner } = standing(tape);
	const score = winner === 1 ? `${wins[1]}–${wins[0]}` : `${wins[0]}–${wins[1]}`;
	if (winner === null) return `drawn ${score}`;
	if (own && tape.kind !== "versus") return winner === 0 ? `won ${score}` : `lost ${wins[0]}–${wins[1]}`;
	return `${whoFought(tape)[winner]} won ${score}`;
}

/** A line on it: what it was, the day, and how it came out. */
const lineOn = (tape: Tape, own: boolean): string =>
	[whatItWas(tape), dayWords(tape.day), cameTo(tape, own)].join(" · ");

/** The list of them, each to watch, to send and to keep. */
export function fightsScreen(shelf: Shelf, btn: Btn, noted: string): string {
	const rows = shelf.fights.map((s, i) => {
		const tape = glanceAt(s.text);
		const row = `fight${i}`;
		const arg = String(i);
		const off = btn(s.kept ? "Kept" : "Keep", "keepFight", { arg, row, on: s.kept });
		// (Written by a game that wrote them another way: it's only there to be let go of.)
		if (typeof tape === "string")
			return `<tr><td class="fight-line">From another version of the game: it can't be watched any more.</td><td class="does">${btn("Let it go", "dropFight", { arg, row })}</td></tr>`;
		const [one, two] = whoFought(tape);
		return `<tr><td class="fight-line"><b>${one} v ${two}</b><br><small>${s.sent ? "Sent to you · " : ""}${lineOn(tape, !s.sent)}</small></td><td class="does">${btn("Watch", "watchFight", { arg, row, first: i === 0 })}${btn("Copy a link", "sendFight", { arg, row })}${off}</td></tr>`;
	});
	const none = `<p class="menu-note">There are none yet. Every match you fight is put here by itself, to watch again.</p>`;
	return panel(
		`<h2>Your fights</h2>
		${rows.length ? `<table class="fights">${rows.join("")}</table>` : none}
		<p class="menu-note">Your last ${REPLAYS.last} fights, and up to ${REPLAYS.kept} more that you've said to keep. Each is played again just as it went, and you can watch it from behind either fighter, from the side, or shot as a film is. A link has the fight in it: whoever opens it sees it in their own browser, and there's nothing to sign up for.</p>`,
		`${noted}<nav class="row">${btn("Back", "fightsBack", { row: "go", first: rows.length === 0 })}</nav>`,
	);
}

/** Why one can't be watched. */
export const CANT: Record<Unreadable | "changed", string> = {
	broken: "That link isn't all there. Something it went through may have cut it short: ask for it again.",
	old: "That fight is from another version of the game, and can't be watched in this one.",
	changed:
		"The game has changed since that fight, and played again it wouldn't come out as it did. So it can't be watched any more.",
};

/** One that somebody has sent: what it is, and whether to watch it. */
export function sentScreen(tape: Tape | Unreadable, kept: boolean, btn: Btn, noted: string): string {
	if (typeof tape === "string")
		return panel(
			`<h2>A fight for you</h2><p class="menu-note" data-said>${CANT[tape]}</p>`,
			`<nav>${btn("Title", "title", { first: true })}</nav>`,
			"narrow",
		);
	const [one, two] = whoFought(tape);
	const { round } = (tape.rounds[0] as Tape["rounds"][0]).start;
	const part = tape.before[0] + tape.before[1] > 0 ? ` The last round of it, round ${round}.` : "";
	return panel(
		`<h2>A fight for you</h2>
		<h1>${one}<br><small>v</small> ${two}</h1>
		<p class="menu-note">${whatItWas(tape)} · ${dayWords(tape.day)}, ${lightWords(tape.light)}.${part}</p>
		<p class="menu-note">It was really fought, by whoever has sent you this, and plays here just as it went.</p>`,
		`${noted}<nav>${btn("Watch it", "watchFight", { arg: "sent", first: true })}${kept ? "" : btn("Keep it for later", "keepFight", { arg: "sent" })}${btn("Title", "title")}</nav>`,
		"narrow result won",
	);
}

/** One from another version of the game being played through first, unseen. */
export const checkingScreen = (btn: Btn): string =>
	panel(
		`<h2>Finding out if it still plays</h2>
		<p class="menu-note">The game has changed since that fight. It's being played through first, to see that it comes out as it did. <span class="menu-progress-n">0%</span></p>
		<div class="menu-progress"><i style="width:0%"></i></div>`,
		`<nav>${btn("Stop", "stopFilm", { first: true })}</nav>`,
		"narrow",
	);

/** Where it's watched from, in words. */
export function fromWhere(from: WatchedFrom, tape: Tape): string {
	const [one, two] = whoFought(tape);
	return { one: `Behind ${one}`, two: `Behind ${two}`, side: "From the side", film: "As a film" }[from];
}

/** Paused in watching one: where from, how fast, and the rest. */
export function watchPause(app: App, btn: Btn, noted: string): string {
	const run = app.watching;
	if (!run) return "";
	const [one, two] = whoFought(run.tape);
	const views = WATCHED_FROM.map((from) =>
		btn(fromWhere(from, run.tape), "watchFrom", { arg: from, on: from === run.from, row: "from" }),
	).join("");
	const paces = PACES.map(({ pace, name }) =>
		btn(name, "pace", { arg: String(pace), on: pace === app.settings.timeScale, row: "pace" }),
	).join("");
	return panel(
		`<h2>Paused</h2>
		<p class="menu-note">${one} v ${two} · ${whatItWas(run.tape)} · ${dayWords(run.tape.day)}</p>
		<h2>Watch it</h2>
		<div class="levels watched-from">${views}</div>
		<div class="levels">${paces}</div>`,
		`${noted}<nav class="row">${btn("Resume", "resume", { first: true, row: "go" })}${btn("From the start", "rematch", { row: "go" })}${btn("Copy a link", "sendFight", { arg: "watched", row: "go" })}${btn("Your fights", "leaveFight", { row: "go" })}${btn("Options", "options", { row: "go" })}${btn("Quit to title", "title", { row: "go" })}</nav>`,
		"practice",
	);
}

/** All of it seen. */
export function watchedScreen(app: App, kept: boolean, btn: Btn, noted: string): string {
	const run = app.watching;
	const m = app.match;
	if (!run || !m) return "";
	const names = whoFought(run.tape);
	const { wins, winner } = standing(run.tape);
	const rounds = run.tape.rounds
		.map(({ start, end }) => {
			const who = end.winner === null ? "Draw" : names[end.winner];
			const how = { ko: "knockout", time: "on time", draw: "time ran out" }[end.how];
			return `<tr><td class="keys">Round ${start.round}</td><td>${who} · ${how}</td></tr>`;
		})
		.join("");
	const off = run.same ? "" : `<p class="menu-note warn">${NOT_SAME}</p>`;
	return panel(
		`<h1>${winner === null ? "DRAW" : `${names[winner].toUpperCase()} WINS`}</h1>
		<p class="menu-note">${names[0]} ${wins[0]} – ${wins[1]} ${names[1]} · ${whatItWas(run.tape)} · ${dayWords(run.tape.day)}</p>
		${off}<table>${rounds}</table>`,
		`${noted}<nav>${btn("Watch again", "rematch", { first: true })}${btn("Copy a link", "sendFight", { arg: "watched" })}${kept ? "" : btn("Keep this fight", "keepFight", { arg: "watched" })}${btn("Your fights", "leaveFight")}${btn("Title", "title")}</nav>`,
		"narrow result won",
	);
}

/** What's said of one that didn't come out as it had been. (It should never be: every browser does the same sums.) */
const NOT_SAME = "This browser didn't play it quite as it was fought: the result is the one it really had.";
