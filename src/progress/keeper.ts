import type { App } from "../app";
import { DIFFICULTIES, type Difficulty } from "../content/ai";
import { STARTS } from "../content/city";
import { opponentById } from "../content/ladder";
import { levelAfter } from "../content/levels";
import type { ComboPath } from "../content/moves";
import { rankName } from "../content/score";
import { type Suit, suitById, suitsFor } from "../content/suits";
import { isBent, readTerms } from "../content/terms";
import { recordNight } from "./block";
import { type Daily, dailyFor, shareLine } from "./daily";
import { type Goal, type GoalKind, goalsNow } from "./goals";
import {
	bothNews,
	canRead,
	dayKey,
	earnedSuits,
	type FightNews,
	type FightRecord,
	meets,
	newFeats,
	PROFILE_KEY,
	type Profile,
	readProfile,
	readSetting,
	recordDay,
	recordFight,
	type Store,
	saveProfile,
	UNREAD_KEY,
} from "./profile";
import { isKept, stringId } from "./tally";

/** What the last match came to, for the result screen. */
export interface LastFight {
	record: FightRecord;
	/** What it changed (and what one before it did, if its result was never seen: one given up, to start again or leave). */
	news: FightNews;
	/** Today's fight: whether this was the day's first try, and whether it beat the day's best. */
	day?: { first: boolean; best: boolean; share: string };
	/** The rival: how often they've met, and how often the player has won. */
	rival?: { met: number; beaten: number };
	/** A plain match against a hero: the level it was at, and the one the next is at (see `LeftOff`). */
	level?: { was: Difficulty; now: Difficulty };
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
	/** Has the last fight's news been shown? (See `told`.) */
	private heard = true;
	/** Did the last save work? (No: the browser's storage is full, or it won't have any.) */
	saved = true;
	/** What this browser had kept couldn't be read, so the player has had to start again (it's put by: `UNREAD_KEY`). */
	readonly unread: boolean;
	/** The profile as last read from the store or written to it: any other there now, and another tab has moved it on. */
	private text: string | null;
	/** What's been changed here since, if it couldn't be saved. */
	private unsaved: ((p: Profile) => unknown)[] = [];

	constructor(
		private readonly app: App,
		private readonly store: Store | null,
		/** Today (a fixed one, for tests: `?day=2026-12-14`). */
		private readonly now: () => Date = () => new Date(),
	) {
		this.text = readSetting(store, PROFILE_KEY);
		this.unread = this.text ? !canRead(this.text) : false;
		this.profile = readProfile(this.text);
		this.handOver();
		this.leftOff();
		app.beginListeners.push(() => this.begun());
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

	/** The profile that couldn't be read, as it was found: for somebody to mend, if they can (null: there's none). */
	get unreadText(): string | null {
		return readSetting(this.store, UNREAD_KEY) ?? (this.unread ? this.text : null);
	}

	/** Wear a suit (if it's been earned). */
	wear(suitId: string): boolean {
		const suit = suitById(suitId);
		if (!suit || !meets(this.profile, suit.unlock)) return false;
		this.change((p) => {
			p.suits[suit.hero] = suit.id;
		});
		return true;
	}

	/** The suit a hero wears. */
	suitOf(hero: string): Suit | undefined {
		const id = this.profile.suits[hero];
		const suit = suitById(id);
		return suit && meets(this.profile, suit.unlock) ? suit : suitsFor(hero)[0];
	}

	/** A combo trial passed. Returns true the first time. */
	passTrial(path: Readonly<ComboPath>): boolean {
		if (isKept(this.profile.trials, path)) return false;
		return this.change((p) => {
			if (isKept(p.trials, path)) return false;
			p.trials.push(stringId(path));
			return true;
		});
	}

	/** A situation done (see SITUATIONS): kept the first time. */
	passSituation(id: string): void {
		if (this.profile.situations.includes(id)) return;
		this.change((p) => {
			if (!p.situations.includes(id)) p.situations.push(id);
		});
	}

	/** One of the main keys used in a fight, or breaking out of a combo: told once, it isn't told again (see `KeyStrip`, `Hud.breakPrompt`). */
	used(key: string): void {
		if (this.profile.tried.includes(key)) return;
		this.change((p) => {
			if (!p.tried.includes(key)) p.tried.push(key);
		});
	}

	/** Start over from a profile pasted in (or a blank one), whatever was there, and from where that one left off. */
	replace(p: Profile): void {
		this.profile = p;
		this.unsaved = [];
		this.save();
		this.handOver();
		this.leftOff();
	}

	/**
	 * Every change to the profile goes through here, and is kept at once. The game may be open in another tab, which
	 * keeps the same profile: so whatever has been kept there since is read first, and the change made to that.
	 * Neither tab's fights are lost, and none is counted twice. (One that couldn't be saved is made again on top.)
	 */
	private change<T>(make: (p: Profile) => T): T {
		const text = readSetting(this.store, PROFILE_KEY);
		if (text && text !== this.text && canRead(text)) {
			this.profile = readProfile(text);
			this.text = text;
			for (const again of this.unsaved) again(this.profile);
		}
		const made = make(this.profile);
		if (!this.save() && this.store) this.unsaved.push(make);
		this.handOver();
		return made;
	}

	private save(): boolean {
		this.saved = saveProfile(this.store, this.profile);
		if (this.saved) {
			this.text = JSON.stringify(this.profile);
			this.unsaved = [];
		}
		return this.saved;
	}

	/** Give the app what it needs of the profile: the suits worn, and the rival's file. */
	private handOver(): void {
		this.app.suits.clear();
		for (const def of this.app.fighterDefs) {
			const suit = this.suitOf(def.name);
			if (suit) this.app.suits.set(def.name, suit);
		}
		this.app.rivalFile = this.profile.rival.habits;
	}

	/**
	 * The app, starting from where the profile left off: the turn of the lights, who the player was and met, and on what
	 * terms.
	 */
	private leftOff(): void {
		const { lights, hero, foe, named } = this.profile.last;
		this.app.lightTurn = lights;
		this.app.terms = readTerms(this.profile.last);
		this.app.foeNamed = (this.profile.beaten.includes(named) && opponentById(named)) || null;
		const place = (name: string) => this.app.fighterDefs.findIndex((d) => d.name === name);
		const me = Math.max(0, place(hero));
		const them = place(foe);
		this.app.playerHero = me;
		this.app.foeHero = them >= 0 && them !== me ? them : null;
	}

	/** The level the player's next match is at, unless they choose another: the last one's, or a step from it. */
	get level(): Difficulty {
		return DIFFICULTIES.find((d) => d === this.profile.last.level) ?? "normal";
	}

	/** The three goals they have up (see `GOALS`). */
	get goals(): Record<GoalKind, Goal> {
		return goalsNow(this.profile);
	}

	/** Does the level follow the player, from match to match? */
	get follows(): boolean {
		return this.profile.last.follows;
	}

	/** Have it follow them, or stay where they've put it. */
	follow(on: boolean): void {
		this.change((p) => {
			p.last.follows = on;
		});
	}

	/** A fight begun: counted, with the turn of the lights; and what was chosen for it, if it was the player's to choose. */
	private begun(): void {
		const app = this.app;
		const lights = app.lightTurn;
		const plain = app.mode === "match" && app.kind === "match";
		const hero = app.heroDef(app.playerHero).name;
		// (For a place on the block, only the hero was: whom they last chose to meet, and on what terms, stays as it was.)
		const chosen = !plain
			? {}
			: app.forPlace
				? { hero }
				: {
						hero,
						foe: app.foeHero === null ? "" : app.heroDef(app.foeHero).name,
						named: app.foe?.id ?? "",
						// (A named opponent has a level of their own: the player's waits for their next match against a hero.)
						...(app.foe ? {} : { level: app.settings.difficulty }),
						...app.terms,
					};
		this.change((p) => {
			p.last.begun++;
			// (The goals as they were read a moment ago: one is for whoever isn't being played, which is about to change.
			// With two people playing there are none.)
			if (app.kind !== "versus") p.goals.now = goalsNow(p);
			Object.assign(p.last, { lights, ...chosen });
		});
	}

	/** The last fight's result is up, with its news. */
	told(): void {
		this.heard = true;
	}

	private matchOver(): void {
		const app = this.app;
		const m = app.match;
		// (Two people playing each other: it's between the two of them.)
		if (!m || app.mode !== "match" || app.kind === "versus") return;
		const fought = m.results.filter((r) => r.stats);
		const rounds = fought.flatMap((r) => (r.stats ? [r.stats] : []));
		const score = rounds.reduce((sum, r) => sum + r.score, 0);
		const level: Difficulty = app.foe?.rating ?? app.settings.difficulty;
		const hero = app.sim.fighters[0].def.name;
		const won = m.winner === 0;
		const plain = app.kind === "match";
		const record: FightRecord = {
			kind: app.kind,
			hero,
			...(app.foe ? { foe: app.foe.id } : {}),
			level,
			...(plain && isBent(app.terms) ? { bent: true } : {}),
			rounds,
			places: fought.map((r) => STARTS[r.start ?? -1]?.by ?? ""),
			won,
			score,
		};
		const today = this.today;
		const daily = app.kind === "daily" ? app.daily : null;
		// (Copied out: the run goes on, and the change may have to be made again later. See `change`.)
		const run = app.kind === "ladder" && app.ladder ? { ...app.ladder, results: [...app.ladder.results] } : null;
		const lasting = app.kind === "survival" && app.survival ? { ...app.survival } : null;
		const habits = app.foe?.rival ? app.learnedHabits() : null;
		// (A named opponent's level is their own: no fight with one moves the player's.)
		const moves = plain && !app.foe;
		const now = this.follows ? levelAfter(level, m.winner === null ? null : won) : level;
		if (moves) app.nextLevel = now;
		const untold = this.heard ? null : (this.last?.news ?? null);
		this.heard = false;
		this.last = this.change((p) => {
			const suited = earnedSuits(p);
			const news = recordFight(p, record, today);
			const last: LastFight = { record, news };
			if (moves) {
				p.last.level = now;
				last.level = { was: level, now };
			}
			if (daily) {
				const d = recordDay(p, daily.day, score, won);
				const r = rounds[rounds.length - 1];
				const rank = rankName(Math.max(0, ...rounds.map((x) => x.bestRank)));
				last.day = { ...d, share: shareLine(daily, hero, { score, won, seconds: r?.seconds ?? 0, rank }) };
			}
			if (run) {
				if (run.rung === 0 && run.results.length === 1) p.ladder.runs++;
				const climbed = run.results.filter((x) => x.won).length;
				// (A run is kept as far as it's got at the end of every fight, so that leaving it, or closing the page,
				// loses nothing of it.)
				p.ladder.best = Math.max(p.ladder.best, climbed);
				p.ladder.bestScore = Math.max(p.ladder.bestScore, run.score);
				if (run.over && climbed >= run.results.length && won) p.ladder.cleared++;
			}
			if (lasting) {
				const s = p.survival;
				if (lasting.wave.n === 1) s.runs++;
				if (won) s.waves++;
				s.best = Math.max(s.best, lasting.cleared);
				s.bestScore = Math.max(s.bestScore, lasting.score);
				s.felled += lasting.felledNow;
				recordNight(p, lasting.place, lasting.cleared);
			}
			// (Reaching a rung, lasting a wave, can earn a suit and a feat too.)
			for (const s of earnedSuits(p)) if (!suited.includes(s) && !news.suits.includes(s)) news.suits.push(s);
			news.feats.push(...newFeats(p));
			if (habits) {
				p.rival.habits = habits;
				p.rival.met++;
				if (won) p.rival.beaten++;
				last.rival = { met: p.rival.met, beaten: p.rival.beaten };
			}
			if (untold) last.news = bothNews(untold, news);
			return last;
		});
	}
}
