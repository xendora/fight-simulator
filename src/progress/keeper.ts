import type { App } from "../app";
import type { Difficulty } from "../content/ai";
import { rankName } from "../content/score";
import { type Suit, suitById, suitsFor } from "../content/suits";
import { type Daily, dailyFor, shareLine } from "./daily";
import {
	dayKey,
	earnedSuits,
	type FightNews,
	type FightRecord,
	loadProfile,
	meets,
	newFeats,
	type Profile,
	recordDay,
	recordFight,
	type Store,
	saveProfile,
} from "./profile";

/** What the last match came to, for the result screen. */
export interface LastFight {
	record: FightRecord;
	news: FightNews;
	/** Today's fight: whether this was the day's first try, and whether it beat the day's best. */
	day?: { first: boolean; best: boolean; share: string };
	/** The rival: how often they've met, and how often the player has won. */
	rival?: { met: number; beaten: number };
}

/**
 * Keeps the player's progress: hears each match end, folds it into the
 * profile and saves it, and hands the app what it needs from it (the suits
 * worn, the rival's file). The only part of the game that reads the clock
 * for the date, and only for today's fight and the days played.
 */
export class Keeper {
	profile: Profile;
	last: LastFight | null = null;
	/** Combo trials passed just now (for the HUD to say so once). */
	saved = true;

	constructor(
		private readonly app: App,
		private readonly store: Store | null,
		/** Today (a fixed one, for tests: `?day=2026-12-14`). */
		private readonly now: () => Date = () => new Date(),
	) {
		this.profile = loadProfile(store);
		this.applySuits();
		app.rivalFile = this.profile.rival.habits;
		app.matchOverListeners.push(() => this.matchOver());
	}

	/** Today's key ("2026-12-14", UTC). */
	get today(): string {
		return dayKey(this.now());
	}

	/** Today's fight. */
	get daily(): Daily {
		return dailyFor(this.today);
	}

	/** Can progress be kept on this browser? */
	get keeping(): boolean {
		return this.store !== null;
	}

	/** Wear a suit (if it's been earned). */
	wear(suitId: string): boolean {
		const suit = suitById(suitId);
		if (!suit || !meets(this.profile, suit.unlock)) return false;
		this.profile.suits[suit.hero] = suit.id;
		this.applySuits();
		this.save();
		return true;
	}

	/** The suit a hero wears. */
	suitOf(hero: string): Suit | undefined {
		const id = this.profile.suits[hero];
		const suit = suitById(id);
		return suit && meets(this.profile, suit.unlock) ? suit : suitsFor(hero)[0];
	}

	/** A combo trial passed. Returns true the first time. */
	passTrial(inputs: string): boolean {
		if (this.profile.trials.includes(inputs)) return false;
		this.profile.trials.push(inputs);
		this.save();
		return true;
	}

	/** Start over from a profile pasted in (or a blank one). */
	replace(p: Profile): void {
		this.profile = p;
		this.applySuits();
		this.app.rivalFile = p.rival.habits;
		this.save();
	}

	save(): void {
		this.saved = saveProfile(this.store, this.profile);
	}

	private applySuits(): void {
		this.app.suits.clear();
		for (const def of this.app.fighterDefs) {
			const suit = this.suitOf(def.name);
			if (suit) this.app.suits.set(def.name, suit);
		}
	}

	private matchOver(): void {
		const app = this.app;
		const m = app.match;
		if (!m || app.mode !== "match") return;
		const rounds = m.results.flatMap((r) => (r.stats ? [r.stats] : []));
		const score = rounds.reduce((sum, r) => sum + r.score, 0);
		const level: Difficulty = app.foe?.rating ?? app.settings.difficulty;
		const suited = earnedSuits(this.profile);
		const hero = app.sim.fighters[0].def.name;
		const won = m.winner === 0;
		const record: FightRecord = { kind: app.kind, hero, level, rounds, won, score };
		const p = this.profile;
		const news = recordFight(p, record, this.today);
		const last: LastFight = { record, news };
		const daily = app.daily;
		if (app.kind === "daily" && daily) {
			const d = recordDay(p, daily.day, score, won);
			const r = rounds[rounds.length - 1];
			const rank = rankName(Math.max(0, ...rounds.map((x) => x.bestRank)));
			last.day = { ...d, share: shareLine(daily, hero, { score, won, seconds: r?.seconds ?? 0, rank }) };
		}
		const run = app.ladder;
		if (app.kind === "ladder" && run) {
			if (run.rung === 0 && run.results.length === 1) p.ladder.runs++;
			const climbed = run.results.filter((x) => x.won).length;
			p.ladder.best = Math.max(p.ladder.best, climbed);
			if (run.over) {
				p.ladder.bestScore = Math.max(p.ladder.bestScore, run.score);
				if (climbed >= run.results.length && won) p.ladder.cleared++;
			}
		}
		const lasting = app.survival;
		if (app.kind === "survival" && lasting) {
			const s = p.survival;
			if (won) s.waves++;
			s.best = Math.max(s.best, lasting.cleared);
			if (lasting.over) {
				s.runs++;
				s.bestScore = Math.max(s.bestScore, lasting.score);
				s.felled += lasting.felled;
			}
		}
		// (Reaching a rung, lasting a wave, can earn a suit and a feat too.)
		for (const s of earnedSuits(p)) if (!suited.includes(s) && !news.suits.includes(s)) news.suits.push(s);
		news.feats.push(...newFeats(p));
		if (app.foe?.rival) {
			p.rival.habits = app.learnedHabits();
			p.rival.met++;
			if (won) p.rival.beaten++;
			app.rivalFile = p.rival.habits;
			last.rival = { met: p.rival.met, beaten: p.rival.beaten };
		}
		this.last = last;
		this.save();
	}
}
