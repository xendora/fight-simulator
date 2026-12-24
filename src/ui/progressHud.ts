import type { App } from "../app";
import { adviceOn } from "../content/coach";
import { wordsOf } from "../content/lessons";
import { MOVES, type MoveId } from "../content/moves";
import { rankName } from "../content/score";
import { inHand } from "../input/inHand";
import { type Action, keyFor, keysOf, keysVersion, oneKeyFor, withKeys } from "../input/keyboard";
import type { Match } from "../match";
import { doesGoal, GOAL_KINDS, goalWords } from "../progress/goals";
import type { Keeper } from "../progress/keeper";
import { isKept } from "../progress/tally";
import { trialAfter, trialsFor } from "../progress/trial";
import { look } from "../render/look";
import type { SimEvent } from "../sim/events";
import type { Hud } from "./hud";

/** Seconds a toast ("THROUGH THE BANK") stays up. */
const TOAST = 1.6;
/** Seconds after a round ends before its card comes up (the knockout banner has its moment first). */
const CARD_AFTER = 1.7;
/** What the card says to press for the next round (anything would do: see `MATCH.skip`). */
const NEXT_ROUND: Action = "Punch";

/** A number as the HUD shows it: 12,340. */
export const points = (n: number) => Math.round(n).toLocaleString("en");

/** A string's presses as the keys that make them (the keys in use: see `KEYS`). */
export { keysOf };

/**
 * The HUD's share of the player's progress: the score and style rank while
 * they fight, a call-out when a body goes through a building, a card with the
 * round's numbers between rounds, and the panel of a combo trial. (Two people
 * playing each other have no score: nothing of it is kept for either.)
 */
export class ProgressHud {
	private readonly score: HTMLElement;
	private readonly scoreN: HTMLElement;
	private readonly rank: HTMLElement;
	private readonly rankName: HTMLElement;
	private readonly rankBar: HTMLElement;
	private readonly toast: HTMLElement;
	private readonly card: HTMLElement;
	private readonly trial: HTMLElement;
	/** The guided first fight's panel: the lesson, what to press, and how much of it is done. */
	private readonly lesson: HTMLElement;
	private lessonKey = "";
	private shown = 0;
	private shownRank = -1;
	private toastTimer = 0;
	private cardKey = "";
	private trialKey = "";
	/** The trial's string was being shown, as of the last frame. */
	private showing = false;
	private readonly plain = look().hud === "plain";

	constructor(
		root: HTMLElement,
		private readonly app: App,
		private readonly keeper: Keeper,
		private readonly hud: Hud,
	) {
		const add = (html: string) => {
			const t = document.createElement("template");
			t.innerHTML = html.trim();
			const el = t.content.firstElementChild as HTMLElement;
			root.append(el);
			return el;
		};
		this.score = add(
			`<div class="hud-score" hidden><b class="hud-score-n">0</b><span class="hud-rank"><i></i><span class="hud-rank-bar"><span></span></span></span></div>`,
		);
		this.scoreN = this.score.querySelector(".hud-score-n") as HTMLElement;
		this.rank = this.score.querySelector(".hud-rank") as HTMLElement;
		this.rankName = this.rank.querySelector("i") as HTMLElement;
		this.rankBar = this.rank.querySelector(".hud-rank-bar > span") as HTMLElement;
		this.toast = add(`<div class="hud-toast"></div>`);
		this.card = add(`<div class="hud-card" hidden></div>`);
		this.trial = add(`<div class="hud-trial" hidden></div>`);
		this.lesson = add(`<div class="hud-lesson" hidden></div>`);
		app.restartListeners.push(() => this.reset());
		app.eventListeners.push((events) => this.handle(events));
	}

	private reset(): void {
		this.shown = 0;
		this.shownRank = -1;
		this.toastTimer = 0;
		this.toast.classList.remove("show");
		this.trialKey = "";
		this.lessonKey = "";
	}

	private handle(events: readonly SimEvent[]): void {
		const app = this.app;
		// (Nothing's called over a knockout, or after it: the round's card has it all.)
		const over = app.sim.fighters.some((f) => f.koed);
		if (over) {
			this.toastTimer = 0;
			this.toast.classList.remove("show");
		}
		for (const n of app.tally.takeNews()) {
			if (n.kind === "building" && app.mode === "match" && !over && !app.forTwo) {
				this.say(this.plain ? `Through the ${n.name.toLowerCase()}` : `THROUGH THE ${n.name.toUpperCase()}!`);
			}
		}
		const trial = app.trial;
		if (trial && app.mode === "trial" && trial.watch(events) === "done" && !trial.shown) {
			const first = this.keeper.passTrial(trial.path);
			this.say(first ? "TRIAL PASSED!" : "PASSED AGAIN");
		}
		const situation = app.situation;
		if (situation && (app.lesson?.doneFor ?? -1) >= 0) this.keeper.passSituation(situation.id);
	}

	/** Say something for the player: among their call-outs in the plain look, across the middle in the comic one. */
	private say(text: string): void {
		if (this.plain) {
			this.hud.tell(text.replace(/!$/, ""));
			return;
		}
		this.toast.textContent = text;
		this.toast.classList.remove("pop");
		void this.toast.offsetWidth;
		this.toast.classList.add("pop", "show");
		this.toastTimer = TOAST;
	}

	/** Called every frame. */
	update(dt: number): void {
		const app = this.app;
		const m = app.match;
		const fighting = app.mode === "match" && m !== null && !app.forTwo;
		if (this.score.hidden === fighting) this.score.hidden = !fighting;
		if (fighting) {
			// The score counts up to what it is, quickly.
			const target = app.tally.score;
			this.shown = target < this.shown ? target : this.shown + (target - this.shown) * Math.min(1, dt * 10 + 0.05);
			const text = points(this.shown);
			if (this.scoreN.textContent !== text) this.scoreN.textContent = text;
			const r = app.tally.rank;
			if (r !== this.shownRank) {
				const up = r > this.shownRank && this.shownRank >= 0;
				this.shownRank = r;
				this.rankName.textContent = r > 0 ? rankName(r) : "Style";
				this.rank.dataset.rank = String(r);
				if (up) {
					this.rank.classList.remove("pop");
					void this.rank.offsetWidth;
					this.rank.classList.add("pop");
				}
			}
			this.rankBar.style.width = `${Math.round(app.tally.rankFill * 100)}%`;
		}
		if (this.toastTimer > 0) {
			this.toastTimer -= dt;
			if (this.toastTimer <= 0) this.toast.classList.remove("show");
		}
		this.roundCard();
		this.trialPanel();
		this.lessonPanel();
	}

	/** Between rounds: what the round came to, and if it was lost, what cost them the most in it and what to do about that. */
	private roundCard(): void {
		const m = this.app.match;
		const r = m?.last;
		const show =
			this.app.mode === "match" && m !== null && m.phase === "roundOver" && m.clock >= CARD_AFTER && r?.stats;
		const key = show && m ? `${m.round}:${keysVersion}` : "";
		if (key === this.cardKey) return;
		this.cardKey = key;
		const { pair } = this.app;
		// (For two there's only what to press for the next one, on what each of them has.)
		if (pair && show && m) {
			this.card.hidden = m.decided;
			const keys = ([0, 1] as const).map((side) => `<kbd>${oneKeyFor(NEXT_ROUND, pair.device(side))}</kbd>`);
			this.card.innerHTML = `<p class="hint">${keys.join(" or ")} Next round</p>`;
			return;
		}
		this.card.hidden = !show;
		const s = r?.stats;
		if (!show || !s || !m) return;
		const line = (label: string, value: string) => `<tr><td>${label}</td><td>${value}</td></tr>`;
		const rows = [
			line("Best combo", s.bestCombo > 1 ? `${s.bestCombo} hits` : "–"),
			line("Moves landed", `${s.moves.length} different`),
			s.buildings.length > 0 ? line("Through buildings", String(s.buildings.length)) : "",
			s.ko ? line("Knockout in", `${s.seconds.toFixed(1)} s`) : "",
		].join("");
		const worst = r?.beaten?.[0];
		const advice = worst ? adviceOn(worst) : null;
		// (On a touch screen, anywhere on it.)
		const on = inHand() === "touch" ? "Tap for the next round" : `<kbd>${keyFor(NEXT_ROUND)}</kbd> Next round`;
		this.card.innerHTML = `<h3>Round ${m.round}</h3><b>${points(s.score)}</b><em>${
			s.bestRank > 0 ? rankName(s.bestRank) : "no style rank"
		}</em><table>${rows}</table>${advice ? `<p class="coach">${advice.what} ${withKeys(advice.answer)}</p>` : ""}${m.decided ? "" : this.goals(m.results)}${this.app.skips && !m.decided ? `<p class="hint">${on}</p>` : ""}`;
	}

	/** The goals up, with those a round of this match has done already. (They're paid for, and others set, once it's over.) */
	private goals(rounds: Match["results"]): string {
		const { app, keeper } = this;
		const hero = app.sim.fighters[0].def.name;
		const level = app.foe?.rating ?? app.settings.difficulty;
		const items = GOAL_KINDS.map((k) => {
			const goal = keeper.goals[k];
			const done = rounds.some((r) => r.stats && doesGoal(goal, r.stats, hero, level));
			return `<li${done ? ' class="done"' : ""}>${goalWords(goal, keysOf)}${done ? " · done" : ""}</li>`;
		});
		return `<h4>Your goals</h4><ul class="goals">${items.join("")}</ul>`;
	}

	/**
	 * The guided first fight, a drill or a situation: which lesson, what to do (its keys as they're set), how much of
	 * it is done, and a tick when it is.
	 */
	private lessonPanel(): void {
		const run = this.app.lesson;
		const lesson = run?.lesson ?? null;
		const on = this.app.mode === "lesson" && run !== null && lesson !== null;
		if (this.lesson.hidden === on) this.lesson.hidden = !on;
		if (!on || !run || !lesson) return;
		const done = run.doneFor >= 0;
		const key = `${run.step}:${run.count}:${done}:${keysVersion}`;
		if (key === this.lessonKey) return;
		this.lessonKey = key;
		const drill = this.app.drill !== null;
		const what = this.app.situations ? "Situation" : "Lesson";
		const { title, say } = wordsOf(lesson, this.app.sim.fighters[0].def.moveset, inHand() === "touch");
		const pips =
			lesson.check === "move"
				? `<p class="lesson-count">${run.count} of ${lesson.need} m</p>`
				: `<p class="lesson-count">${"<b>●</b>".repeat(run.count)}${"○".repeat(lesson.need - run.count)}</p>`;
		this.lesson.classList.toggle("done", done);
		this.lesson.innerHTML = `<h3>${drill ? "Practice" : `${what} ${run.step + 1} of ${run.lessons.length}`}</h3>
			<p class="lesson-title">${done ? "✓ " : ""}${title}</p>
			<p class="lesson-say">${withKeys(say)}</p>${pips}
			<p class="hint">${
				done
					? "Done."
					: `<kbd>${keyFor("pause")}</kbd> to pause, or to ${drill ? "get back to a fight" : "skip this one"}.`
			}</p>`;
		if (done) {
			this.lesson.classList.remove("pop");
			void this.lesson.offsetWidth;
			this.lesson.classList.add("pop");
		}
	}

	/** A combo trial: the string, the moves landed so far (by the player, or as it's shown to them), and how to go on. */
	private trialPanel(): void {
		const t = this.app.trial;
		const on = this.app.mode === "trial" && t !== null;
		if (this.trial.hidden === on) this.trial.hidden = !on;
		if (this.showing !== (on && t.shown)) {
			this.showing = on && t.shown;
			if (on && !this.showing) this.say("YOUR TURN!");
		}
		if (!on || !t) return;
		const key = `${t.path.inputs}:${t.landed}:${t.done}:${t.shown}:${keysVersion}`;
		if (key === this.trialKey) return;
		this.trialKey = key;
		// (Counted among the trials of the hero being played.)
		const { moveset } = this.app.heroDef(this.app.playerHero);
		const offered = trialsFor(moveset);
		const at = offered.indexOf(t.path) + 1;
		const passed = isKept(this.keeper.profile.trials, t.path);
		const moves = t.path.moves
			.map((id, i) => {
				const m = MOVES[id as MoveId];
				const state = i < t.landed ? "done" : i === t.landed && !t.done ? "next" : "";
				return `<li class="${state}">${m.technique ? `<b>${m.name}</b>` : m.name}</li>`;
			})
			.join("");
		this.trial.innerHTML = `<h3>Combo trial ${at} of ${offered.length}${passed ? " · passed" : ""}</h3>
			<p class="keys">${keysOf(t.path.inputs)}</p><ol>${moves}</ol>
			<p class="hint">${
				t.shown
					? "Watch: it's yours to do once it's been shown."
					: !t.done
						? `Land them all in one combo: the next button as each blow lands. <kbd>${keyFor("pause")}</kbd> for Show me.`
						: trialAfter(t.path, moveset)
							? "Done. On to the next."
							: `Done, and that's the last of them. <kbd>${keyFor("pause")}</kbd> to go.`
			}</p>`;
	}
}
