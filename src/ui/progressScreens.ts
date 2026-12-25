import type { App, OwnKind } from "../app";
import { DIFFICULTIES } from "../content/ai";
import { HOME, PLACES, placeBy, placeOfTheirs, TOLD } from "../content/block";
import { CHALLENGES, goalText, MEDALS } from "../content/challenges";
import { adviceOn, CAUSES, mostly } from "../content/coach";
import { type FighterDef, heroes } from "../content/fighters";
import { GOALS } from "../content/goals";
import { opponentById, RIVAL, ROSTER } from "../content/ladder";
import { levelNumber } from "../content/levels";
import { lightWords } from "../content/lights";
import { FEATS, featTier, masteryLevel, masteryPoints, masteryTitle, TIER_NAMES } from "../content/mastery";
import { type ComboPath, MOVES, type MoveId } from "../content/moves";
import { rankName } from "../content/score";
import { SITUATIONS } from "../content/situations";
import { suitsFor, wearing } from "../content/suits";
import { waveOf } from "../content/survival";
import { withKeys } from "../input/keyboard";
import { isHeld, nextUp, placeRecord } from "../progress/block";
import { beatenBy } from "../progress/coach";
import { recentDays } from "../progress/daily";
import { GOAL_KINDS, goalWords } from "../progress/goals";
import type { Keeper } from "../progress/keeper";
import { earnedSuits, type FightNews, meets, nextSuit, progressToward, streak } from "../progress/profile";
import { isKept, stringById } from "../progress/tally";
import { TRIALS, trialsFor } from "../progress/trial";
import { look } from "../render/look";
import type { HabitsSnapshot } from "../sim/ai/fighterAI";
import { keysOf, points } from "./progressHud";

/**
 * The menu screens for the player's progress: today's fight, the ladder,
 * challenges and combo trials, records, choosing a suit, and the parts of
 * the result screen that tell what a match earned. Plain HTML, as the rest
 * of the menu is; `Menu` shows them and handles their buttons.
 */

export type Btn = (
	label: string,
	action: string,
	opts?: { arg?: string; first?: boolean; on?: boolean; row?: string; disabled?: boolean },
) => string;

/**
 * A screen's panel: what it says, which scrolls if there's too much of it for the window, and (`foot`) the buttons that
 * leave it or get on with it, with any word on what one of them just did, in a bar at the bottom that's always in view.
 */
export const panel = (body: string, foot = "", kind = ""): string =>
	`<div class="menu-panel${kind ? ` ${kind}` : ""}"><div class="menu-body">${body}</div>${foot ? `<div class="menu-foot">${foot}</div>` : ""}</div>`;

export const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const esc = (s: string) =>
	s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

/** What to say when the last save didn't work. */
function unkept(keeper: Keeper): string {
	return keeper.keeping
		? "Your last fight couldn't be kept: this browser's storage may be full."
		: "This browser won't keep your progress between visits.";
}

/**
 * A word on what a button did (copied, loaded, or not), and, where the browser wouldn't copy something, the thing
 * itself, to be copied by hand.
 */
export function said(note: string, byHand = ""): string {
	const text = byHand
		? `<textarea class="by-hand" readonly rows="3" aria-label="To copy by hand">${esc(byHand)}</textarea>`
		: "";
	return note ? `<p class="menu-note" data-said><b>${esc(note)}</b></p>${text}` : "";
}

/** What the title screen says to someone coming back: today's fight, what's next on the block, the run of days, the next suit. */
export function titleGreeting(keeper: Keeper): string {
	const p = keeper.profile;
	const d = keeper.daily;
	const hero = (heroes()[d.hero] ?? heroes()[0]).name;
	const today = p.days[d.day];
	const s = streak(p.played, keeper.today);
	const lines = [
		`<p class="today"><b>Today's fight</b> ${hero} against ${d.opponent.name} · ${d.twist.name}${
			today ? ` · your best today ${points(today.best)}` : ""
		}</p>`,
		`<p class="block"><b>The block</b> ${nextUp(p, null).brief}</p>`,
	];
	if (s.days > 1) lines.push(`<p>${s.days} days of fights in a row${s.today ? "" : ": keep it going today"}</p>`);
	const next = nextSuit(p);
	if (next) lines.push(`<p>Next suit: ${next.name} for ${next.hero} · ${progressToward(p, next.unlock)}</p>`);
	if (!keeper.keeping) lines.push(`<p class="warn">This browser won't keep your progress between visits.</p>`);
	else if (!keeper.saved) lines.push(`<p class="warn">${unkept(keeper)} See Records.</p>`);
	else if (keeper.unread)
		lines.push(
			`<p class="warn">What this browser had kept of your progress couldn't be read, so it starts again here. A copy is in Records.</p>`,
		);
	return `<div class="menu-greet">${lines.join("")}</div>`;
}

/** Today's fight: who, which twist, how today has gone, and the calendar. */
export function dailyScreen(keeper: Keeper, btn: Btn): string {
	const p = keeper.profile;
	const d = keeper.daily;
	const hero = (heroes()[d.hero] ?? heroes()[0]).name;
	const today = p.days[d.day];
	const s = streak(p.played, keeper.today);
	const cells = recentDays(keeper.today, 14)
		.map((day) => {
			const r = p.days[day];
			const played = p.played.includes(day);
			const cls = [r?.won ? "won" : r ? "lost" : played ? "played" : "", day === keeper.today ? "now" : ""]
				.filter(Boolean)
				.join(" ");
			return `<i class="${cls}" title="${day}${r ? ` · best ${points(r.best)}` : ""}">${Number(day.slice(8))}</i>`;
		})
		.join("");
	return panel(
		`<h2>Today's fight · day ${d.number}</h2>
		<p class="menu-note">You play <b>${hero}</b> against <b>${d.opponent.name}</b>. ${esc(d.opponent.line)}</p>
		<p class="menu-note"><b>${d.twist.name}.</b> ${d.twist.line} One round, the same fight for everyone today. Play it as often as you like: your first try is kept, and your best.</p>
		<p class="menu-note">${
			today
				? `Today: first try ${points(today.first)} · best ${points(today.best)} · ${today.tries} ${today.tries === 1 ? "try" : "tries"}`
				: "Not played yet today."
		}</p>
		<div class="calendar">${cells}</div>
		<p class="menu-note">${s.days > 0 ? `${s.days} ${s.days === 1 ? "day" : "days"} in a row (one day missed is forgiven).` : "Play on a few days running for a suit."}</p>`,
		`<nav class="row">${btn("Fight it", "playDaily", { first: true, row: "go" })}${btn("Back", "title", { row: "go" })}</nav>`,
	);
}

/** What the rival's file says about the player, from their habits as she last saw them. */
export function rivalFile(h: HabitsSnapshot | null): string[] {
	if (!h) return [];
	const out: string[] = [];
	if (h.guard > 0.3) out.push("You hide behind your guard: she'll grab you out of it.");
	if (h.strike > 0.62) out.push("You go for strikes first: she'll guard and make you pay.");
	if (h.grab > 0.16) out.push("You reach for grabs: she'll strike as you do.");
	if (h.dodge > 0.16) out.push("You dodge out of trouble.");
	if (h.jump > 0.09) out.push("You like to jump in.");
	if (h.pounce > 0.08) out.push("You pounce from range: she'll be ready for it.");
	if (h.heavy > 0.2) out.push(`You charge one strike in ${Math.max(2, Math.round(1 / h.heavy))}: she'll parry it.`);
	if (out.length === 0) out.push("Nothing to go on: you're hard to read.");
	return out;
}

/** The ladder: everyone on it, whom the player has beaten and how far up they've been, and the rival's file. */
export function ladderScreen(app: App, keeper: Keeper, hero: number, btn: Btn): string {
	const p = keeper.profile;
	const rows = ROSTER.map((o, i) => {
		const beaten = p.beaten.includes(o.id);
		return `<tr class="${beaten ? "beaten" : ""}"><td class="keys">${i + 1}</td><td><b>${o.name}</b> <small>level ${levelNumber(o.rating)}${
			o.rounds > 1 ? " · best of three" : ""
		} · ${lightWords(o.light)}</small><br><span>${esc(o.line)}</span></td></tr>`;
	}).join("");
	const file = rivalFile(p.rival.habits);
	const met = p.rival.met;
	const rival =
		met > 0
			? `<h2>${RIVAL.name}'s file on you</h2><p class="menu-note">Met ${met} ${met === 1 ? "time" : "times"}, beaten ${p.rival.beaten}.</p><ul class="file">${file.map((l) => `<li>${l}</li>`).join("")}</ul>`
			: "";
	const card = (def: FighterDef, i: number) =>
		btn(def.name, "ladderHero", { arg: String(i), on: hero === i, row: "hero" });
	return panel(
		`<h2>The ladder</h2>
		<p class="menu-note">One opponent after another, each with a way of fighting all their own. One round each, and the last is best of three. Lose one and the run is over; the score runs on from fight to fight.</p>
		<table class="ladder">${rows}</table>
		${rival}
		<p class="menu-note">${p.ladder.runs > 0 ? `Best: ${p.ladder.best} of ${ROSTER.length} beaten · best run ${points(p.ladder.bestScore)} · ${p.ladder.cleared} cleared` : "Not climbed yet."}</p>`,
		`<div class="levels">${app.fighterDefs.map(card).join("")}</div>
		<nav class="row">${btn("Start the climb", "startLadder", { first: true, row: "go" })}${btn("Back", "block", { row: "go" })}</nav>`,
	);
}

/** Where a night of survival is spent (`night`, by name): any of the player's own places on the block, home first. */
function nightRow(keeper: Keeper, night: string, btn: Btn): string {
	const p = keeper.profile;
	const own = [HOME, ...PLACES.filter((x) => x !== HOME && isHeld(p, x))];
	if (own.length === 1)
		return `<section class="nights"><p class="menu-note">It's spent at the ${HOME.by}, which is home. Any other place you take on the block will do as well.</p></section>`;
	const { waves } = placeRecord(p, placeBy(night) ?? HOME);
	const best = waves > 0 ? `Your best at the ${night}: ${waves} ${waves === 1 ? "wave" : "waves"}.` : "";
	// (With nothing tried anywhere, the foot of the screen says so.)
	const none = p.survival.runs > 0 ? `Not tried yet at the ${night}.` : "";
	return `<section class="nights"><h2>Where</h2><div class="levels">${own
		.map(({ by }) => btn(by, "night", { arg: by, on: by === night, row: "night" }))
		.join("")}</div><p class="menu-note">${best || none}</p></section>`;
}

/** Survival: what it is, where it's spent, the best the player has lasted, and the first few waves. */
export function survivalScreen(app: App, keeper: Keeper, hero: number, night: string, btn: Btn): string {
	const s = keeper.profile.survival;
	const rows = ROSTER.map((_, i) => {
		const w = waveOf(i + 1);
		return `<tr class="${w.n <= s.best ? "beaten" : ""}"><td class="keys">${w.n}</td><td><b>${w.opponent.name}</b> <small>${w.shades} shades at a time · ${lightWords(w.opponent.light)}</small></td></tr>`;
	}).join("");
	const card = (def: FighterDef, i: number) =>
		btn(def.name, "survivalHero", { arg: String(i), on: hero === i, row: "hero" });
	return panel(
		`<h2>Survival</h2>
		<p class="menu-note">One fight after another, for as long as you last. Each wave is one of the ladder's opponents, and they bring their shades: shadows that rise behind them and run at you, and land blows of their own. Your health carries over, with half a bar given back after each wave. After the last of them they come round again, harder.</p>
		${nightRow(keeper, night, btn)}
		<table class="ladder">${rows}</table>
		<p class="menu-note">${s.runs > 0 ? `Best: ${s.best} ${s.best === 1 ? "wave" : "waves"} · best run ${points(s.bestScore)} · ${s.felled.toLocaleString("en")} shades put down` : "Not tried yet."}</p>`,
		`<div class="levels">${app.fighterDefs.map(card).join("")}</div>
		<nav class="row">${btn("Start", "startSurvival", { first: true, row: "go" })}${btn("Back", "block", { row: "go" })}</nav>`,
	);
}

/**
 * The combo trials the player is offered: those of the hero they've chosen
 * (`App.playerHero`), whose own strings among them (`trialsFor`). A trial is
 * played as that hero (see `App.lineup`).
 */
export function offeredTrials(app: App): ComboPath[] {
	return trialsFor(app.heroDef(app.playerHero).moveset);
}

/** Challenges, with their medals and what the next one takes, the combo trials and the situations. */
export function challengesScreen(app: App, keeper: Keeper, btn: Btn): string {
	const p = keeper.profile;
	const rows = CHALLENGES.map((c) => {
		const m = p.medals[c.id]?.medal ?? 0;
		const goal = m >= 3 ? "All three medals." : `${m > 0 ? "Next: " : ""}${goalText(c, m + 1)}.`;
		return `<tr><td class="medal m${m}">${m > 0 ? MEDALS[m] : "–"}</td><td><b>${c.name}</b><br><span>${goal}</span></td></tr>`;
	}).join("");
	const medals = Object.values(p.medals).filter((m) => m.medal > 0).length;
	const offered = offeredTrials(app);
	// (Each button names its trial by where it is in TRIALS, whichever hero's list it's in.)
	const trials = offered
		.map((t, i) =>
			btn(`${isKept(p.trials, t) ? "✓ " : ""}${keysOf(t.inputs)}`, "trial", {
				arg: String(TRIALS.indexOf(t)),
				row: `trials${Math.floor(i / 4)}`,
			}),
		)
		.join("");
	const passed = offered.filter((t) => isKept(p.trials, t)).length;
	const moments = SITUATIONS.map((s, i) =>
		btn(`${p.situations.includes(s.id) ? "✓ " : ""}${s.title}`, "situation", {
			arg: String(i),
			row: `situations${Math.floor(i / 2)}`,
		}),
	).join("");
	const done = SITUATIONS.filter((s) => p.situations.includes(s.id)).length;
	return panel(
		`<h2>Challenges <small>${medals} of ${CHALLENGES.length} with a medal</small></h2>
		<p class="menu-note">Done in any round against the AI: a match, today's fight or the ladder. Some need a harder opponent for the better medals.</p>
		<table class="challenges">${rows}</table>
		<h2>Combo trials <small>${passed} of ${offered.length}</small></h2>
		<p class="menu-note">Land each string of ${esc(app.heroDef(app.playerHero).name)}'s move list on the practice dummy, whole, in one combo. Stuck on one? Show me, in the pause menu, has your own fighter play it once.</p>
		<div class="levels">${app.fighterDefs
			.map((def, i) => btn(def.name, "trialHero", { arg: String(i), on: app.playerHero === i, row: "hero" }))
			.join("")}</div>
		<div class="trials">${trials}</div>
		<h2>Situations <small>${done} of ${SITUATIONS.length}</small></h2>
		<p class="menu-note">Not what to press but when: moments that come up in every fight, over and over till you have them.</p>
		<div class="trials situations">${moments}</div>`,
		`<nav class="row">${btn("Back", "title", { first: true, row: "go" })}</nav>`,
	);
}

/** Records, totals, suits and the save code. (`noted` is a word on what a button did: see `said`.) */
export function recordsScreen(app: App, keeper: Keeper, btn: Btn, noted = ""): string {
	const p = keeper.profile;
	const r = p.records;
	const row = (k: string, v: string) => `<tr><td class="keys">${k}</td><td>${v}</td></tr>`;
	const records = [
		row("Best round", points(r.bestRound)),
		row("Best fight", points(r.bestFight)),
		row("Longest combo", r.bestCombo > 0 ? `${r.bestCombo} hits` : "–"),
		row("Hardest blow", r.hardest > 0 ? String(Math.round(r.hardest)) : "–"),
		row("Fastest knockout", r.fastestKo > 0 ? `${r.fastestKo.toFixed(1)} s` : "–"),
		row("Most buildings in a round", String(r.mostBuildings)),
		row("Highest style rank", r.bestRank > 0 ? rankName(r.bestRank) : "–"),
		row("Perfect rounds", String(r.perfects)),
		row("Techniques landed", `${r.techniques.length} of ${Object.values(MOVES).filter((m) => m.technique).length}`),
		row("Strings landed whole", `${r.strings.length}`),
	].join("");
	const cells = (first: string, of: (l: (typeof DIFFICULTIES)[number]) => string) =>
		`<tr><td class="keys">${first}</td>${DIFFICULTIES.map((l) => `<td>${of(l)}</td>`).join("")}</tr>`;
	const wins = [
		cells("Level", (l) => `<small title="${l}">${levelNumber(l)}</small>`),
		...app.fighterDefs.map((def) =>
			cells(def.name, (l) => {
				const h = p.byHero[`${def.name}:${l}`];
				return h ? `${h.won}/${h.played}` : "–";
			}),
		),
	].join("");
	const t = p.totals;
	const totals = [
		row("Fights", `${p.fights} (${p.wins} won)`),
		row("Rounds", String(t.rounds)),
		row("Knockouts", String(t.knockouts)),
		row("Buildings gone through", String(t.buildings)),
		row("Bystanders", `${t.saved} saved · ${t.bystanders} lost by your hand`),
		row("Your own goals", `${p.goals.done} done`),
		row("Named opponents", `${p.beaten.length} of ${ROSTER.length} beaten`),
		row("Days played", String(p.played.length)),
	].join("");
	const earned = earnedSuits(p);
	const suits = app.fighterDefs
		.map((def) =>
			row(
				def.name,
				suitsFor(def.name)
					.map((s) => (earned.includes(s) ? s.name : `<s title="${progressToward(p, s.unlock)}">${s.name}</s>`))
					.join(" · "),
			),
		)
		.join("");
	const mastery = app.fighterDefs
		.map((def) => {
			const pts = p.mastery[def.name] ?? 0;
			const level = masteryLevel(pts);
			const next = masteryPoints(level + 1);
			return row(
				def.name,
				`${level > 0 ? `<b>${masteryTitle(level)}</b> · mastery ${level}` : "Not yet"} · ${points(pts)} of ${points(next)} for the next`,
			);
		})
		.join("");
	const feats = FEATS.map((f) => {
		const n = f.count(p);
		const tier = featTier(f, n);
		const goal = tier < f.tiers.length ? f.goal.replace("{n}", String(f.tiers[tier])) : "all four done";
		return `<tr class="${tier > 0 ? "beaten" : ""}"><td class="keys">${tier > 0 ? TIER_NAMES[tier] : "–"}</td><td><b>${f.name}</b> <small>${n.toLocaleString("en")} so far</small><br><span>${goal}</span></td></tr>`;
	}).join("");
	return panel(
		`<h2>Records</h2><table>${records}</table>
		<h2>Mastery</h2><table>${mastery}</table>
		<h2>Feats</h2><table class="ladder">${feats}</table>
		<h2>Matches won</h2><table class="by-level">${wins}</table>
		<h2>All told</h2><table>${totals}</table>
		<h2>Suits</h2><table>${suits}</table>
		${
			keeper.saved && keeper.keeping
				? `<p class="menu-note">Kept in this browser. To carry it to another, copy the save code and load it there.</p>`
				: `<p class="menu-note warn">${unkept(keeper)} Copy the save code, and it can be loaded here or in another browser later.</p>`
		}
		${
			keeper.unreadText
				? `<p class="menu-note">What this browser had kept before couldn't be read. It's been put by as it was, in case it can be mended.</p><nav class="row">${btn("Copy what was there", "copyUnread", { row: "unread" })}</nav>`
				: ""
		}`,
		`${noted}<nav class="row">${btn("Back", "title", { first: true, row: "go" })}${btn("Your fights", "fights", { row: "go" })}${btn("Copy save code", "copyCode", { row: "go" })}${btn("Load save code", "loadCode", { row: "go" })}</nav>`,
	);
}

/** The suits of the hero being chosen: earned ones to pick from, the rest with what earns them. */
export function suitPicker(keeper: Keeper, def: FighterDef, btn: Btn): string {
	const p = keeper.profile;
	const worn = keeper.suitOf(def.name);
	const suits = suitsFor(def.name);
	const buttons = suits
		.map((s) => {
			const have = meets(p, s.unlock);
			const look = wearing(def, s).look;
			return btn(
				`<i class="swatch" style="--c:${hex(look.primary)};--a:${hex(look.accent)}"></i>${have ? s.name : `${s.name} <small>locked</small>`}`,
				"suit",
				{ arg: s.id, on: worn?.id === s.id, row: "suit", disabled: !have },
			);
		})
		.join("");
	const locked = suits.filter((s) => !meets(p, s.unlock));
	const how = locked.map((s) => `${s.name}: ${progressToward(p, s.unlock)}`).join(" · ");
	return `<h2>Suit</h2><div class="levels suits">${buttons}</div>${how ? `<p class="menu-note">${how}</p>` : ""}`;
}

/** The three goals they have up, to go for in the next fight (see `GOALS`), and with `told`, what doing one brings. */
export function goalsBox(keeper: Keeper, told: boolean): string {
	const up = keeper.goals;
	const why = `Each is worth ${points(GOALS.pays)} points of mastery to whoever does it, and then there's another.`;
	return `<section class="goals"><h2>Your goals</h2>
		<ul>${GOAL_KINDS.map((k) => `<li>${goalWords(up[k], keysOf)}</li>`).join("")}</ul>
		${told ? `<p class="menu-note">${why}</p>` : ""}</section>`;
}

/** How a fight that counts, or a run, is being left: today's fight from the start again, given up, or for the title. */
export type Leaving = "again" | "giveUp" | "title";

/** Leaving a fight that counts, or a run: what it comes to if they do, and whether they're sure. */
export function sureScreen(app: App, keeper: Keeper | null, how: Leaving, btn: Btn): string {
	const at = app.atStake;
	const m = app.match;
	if (!at || !m) return "";
	const so = points(app.scoreSoFar);
	const run = app.ladder;
	const lasting = app.survival;
	const kept = "Its score is kept.";
	let ask = "Restart this fight?";
	let what = "";
	if (at === "daily") {
		const first = !keeper?.profile.days[keeper.daily.day];
		what = `${first ? "This is your first try today, the one that's kept. It" : "This try"} counts as a loss, with the ${so} points you have.`;
	} else if (at === "ladder" && run) {
		ask = "Give up this climb?";
		const beaten = `${run.results.filter((r) => r.won).length} of ${ROSTER.length} beaten, ${so} points. ${kept}`;
		what = m.decided ? `It ends here: ${beaten}` : `This fight counts as a loss, and a loss ends the climb: ${beaten}`;
	} else if (at === "survival" && lasting) {
		ask = "Give up this run?";
		const n = lasting.wave.n;
		what = `It ends ${m.decided ? `after ${n} ${n === 1 ? "wave" : "waves"}` : `in wave ${n}`}, with ${so} points. ${kept}`;
	}
	const yes = { again: "Restart it", giveUp: "Give up", title: "Quit to title" }[how];
	return panel(
		`<h2>${how === "title" ? "Quit to the title?" : ask}</h2>
		<p class="menu-note">${what}</p>`,
		`<nav class="row">${btn("Back", "notSure", { first: true, row: "go" })}${btn(yes, "sure", { row: "go" })}</nav>`,
		"narrow",
	);
}

/**
 * A match lost, for its result: the two things that cost the player the most over the rounds they lost, what to do
 * about each, and the drill for the first of them. (Nothing for a match won or drawn, or one they gave up unhurt.)
 */
export function whatBeatThem(app: App, btn: Btn): { body: string; nav: string } {
	const m = app.match;
	const rounds = m?.winner === 1 ? m.results.map((r) => r.beaten ?? []) : [];
	const [worst, next] = beatenBy(rounds);
	if (!worst) return { body: "", nav: "" };
	const lines = [worst, ...(next ? [next] : [])].map((o) => {
		const { what, answer } = adviceOn(o);
		const by = mostly(o);
		return `<li><b>${what}</b> <small>${points(o.damage)} damage${by ? `, mostly off ${by}` : ""}</small><br>${withKeys(answer)}</li>`;
	});
	return {
		body: `<p class="menu-note">What beat you:</p><ul class="beaten">${lines.join("")}</ul>`,
		nav: btn("Practise it", "drill", { arg: worst.cause }),
	};
}

/** The way back from a drill: to the kind of fight that led to it. */
const BACK_TO: Readonly<Record<OwnKind, string>> = {
	match: "Back to the fight",
	daily: "Back to today's fight",
	ladder: "New run up the ladder",
	survival: "New run in survival",
};

/** Out of a drill, done or paused: the fight again, or the drill. */
export function outOfDrill(app: App, btn: Btn, first: boolean): string {
	const drill = app.drill;
	if (!drill) return "";
	return `${btn(BACK_TO[drill.kind], "rematch", { first })}${btn("Start the drill again", "drill", { arg: drill.cause })}`;
}

/** A drill done. */
export function drilledScreen(app: App, btn: Btn): string {
	const drill = app.drill;
	if (!drill) return "";
	return panel(
		`<h1>${look().hud === "plain" ? "Done" : "DONE!"}</h1>
		<p class="menu-note">${withKeys(CAUSES[drill.cause].answer)} Now do it in a fight.</p>`,
		`<nav>${outOfDrill(app, btn, true)}${btn("Title", "title")}</nav>`,
		"narrow result won",
	);
}

/** What the match changed on the block (whose place is whose, whatever kind of fight it was), a line each. */
function onTheBlock(news: Readonly<FightNews>): string[] {
	const lines: string[] = [];
	const say = (line: string) => lines.push(`<li class="new">${line}</li>`);
	for (const id of news.beaten) {
		const who = opponentById(id);
		const at = who && placeOfTheirs(who);
		if (at) say(TOLD.taken(at, who));
	}
	if (news.block.opened) say(TOLD.opens);
	if (news.block.whole) say(TOLD.whole);
	const { held } = news.block;
	const heldAt = held && placeBy(held.place);
	if (heldAt) say(TOLD.held(heldAt, held.level));
	return lines;
}

/** A fight for a place that wasn't won: whose it is, all the same. */
function notWon(app: App, keeper: Keeper): string {
	const at = app.kind === "match" ? placeBy(app.forPlace ?? "") : undefined;
	if (!at?.owner || app.match?.winner === 0) return "";
	const whose = isHeld(keeper.profile, at) ? TOLD.still(at) : TOLD.kept(at, at.owner);
	return `<p class="menu-note">${whose}.</p>`;
}

/** What the match earned, for the result screen (score, records, medals, suits, today's fight, the ladder). */
export function resultExtras(app: App, keeper: Keeper, btn: Btn): { body: string; nav: string } {
	const last = keeper.last;
	const m = app.match;
	if (!last || !m || app.mode !== "match") return { body: "", nav: "" };
	const rec = last.record;
	const best = Math.max(0, ...rec.rounds.map((r) => r.bestRank));
	const lines = onTheBlock(last.news);
	const goals = last.news.goals.map((g) => g.goal);
	const pays = `${points(GOALS.pays)} points of mastery`;
	for (const g of goals) lines.push(`<li class="new">Goal done · ${goalWords(g, keysOf)} · ${pays}</li>`);
	for (const r of last.news.records) lines.push(`<li class="new">New best · ${r}</li>`);
	for (const md of last.news.medals) {
		const c = CHALLENGES.find((x) => x.id === md.id);
		if (c) lines.push(`<li class="medal m${md.medal}">${MEDALS[md.medal]} · ${c.name}</li>`);
	}
	for (const s of last.news.suits) lines.push(`<li class="new">New suit · ${s.name} for ${s.hero}</li>`);
	const m2 = last.news.mastery;
	if (m2) lines.push(`<li class="new">${m2.hero} · mastery ${m2.level} · ${m2.title}</li>`);
	for (const f of last.news.feats) {
		const feat = FEATS.find((x) => x.id === f.id);
		if (feat) lines.push(`<li class="medal m${Math.min(3, f.tier)}">Feat · ${feat.name} ${TIER_NAMES[f.tier]}</li>`);
	}
	for (const f of last.news.firsts.slice(0, 3)) {
		const [kind, what] = f.split(":");
		// (A string they'd never landed, and had as a goal: that's been said.)
		if (goals.some((g) => g.what === what)) continue;
		if (kind === "technique") lines.push(`<li>First time · ${MOVES[what as MoveId]?.name ?? what}</li>`);
		else lines.push(`<li>First time · the whole of ${keysOf(stringById(what ?? "")?.inputs ?? "")}</li>`);
	}
	let extra = notWon(app, keeper);
	let nav = "";
	if (last.day) {
		extra += `<p class="menu-note">${last.day.first ? "Your first try today: it's the one that's kept." : last.day.best ? "Your best today." : ""}</p>
			<p class="share">${esc(last.day.share)}</p>`;
		nav += btn("Copy result", "share", { row: "go" });
	}
	const run = app.ladder;
	if (run) {
		const next = ROSTER[run.rung + 1];
		extra += `<p class="menu-note">Ladder: ${run.results.filter((r) => r.won).length} of ${ROSTER.length} beaten · run score ${points(run.score)}</p>`;
		if (!run.over && next) {
			extra += `<p class="menu-note">Next: <b>${next.name}</b>. ${esc(next.line)}</p>`;
			if (next.rival) {
				const file = rivalFile(keeper.profile.rival.habits);
				if (keeper.profile.rival.met > 0) extra += `<ul class="file">${file.map((l) => `<li>${l}</li>`).join("")}</ul>`;
			}
		} else if (run.over && m.winner === 0) extra += `<p class="menu-note"><b>The ladder is yours.</b></p>`;
	}
	const lasting = app.survival;
	if (lasting && app.kind === "survival") {
		extra += `<p class="menu-note">Survival: ${lasting.cleared} ${lasting.cleared === 1 ? "wave" : "waves"} · run score ${points(lasting.score)} · ${lasting.felled} shades put down</p>`;
		if (!lasting.over) {
			const next = waveOf(lasting.wave.n + 1);
			extra += `<p class="menu-note">Next: <b>${next.opponent.name}</b>, with ${next.shades} shades. You go in with ${Math.round(lasting.health * 100)}% of your health.</p>`;
		}
	}
	if (last.rival) {
		const { met } = last.rival;
		extra += `<p class="menu-note">${RIVAL.name} has met you ${met === 1 ? "once" : `${met} times`}. She remembers.</p>`;
	}
	if (!keeper.saved) {
		extra += `<p class="menu-note warn">${unkept(keeper)} The save code has all of it: copy it, and it can be loaded again from Records.</p>`;
		nav += btn("Copy save code", "copyCode", { row: "go" });
	}
	const body = `<p class="score">${points(rec.score)}<small>${best > 0 ? rankName(best) : ""}</small></p>${
		lines.length ? `<ul class="news">${lines.join("")}</ul>` : ""
	}${extra}`;
	return { body, nav };
}
