import { type StructureDef, tallest } from "../content/city";
import type { Moveset } from "../content/fighters";
import { type ComboPath, comboPaths, KICKING_PARTS, MOVES, MOVESETS, type MoveId, pathKey } from "../content/moves";
import { noToll, type Toll } from "../content/paper";
import { rankOf, SCORE, STYLE } from "../content/score";
import type { RoundEnd } from "../match";
import type { SimEvent } from "../sim/events";

/**
 * What one side did in a round, counted from the simulation's events, and
 * the score and style rank that come of it (see `src/content/score.ts`).
 *
 * A plain state machine like `SlowMotion`: fed each frame's events, never
 * touching the simulation, so the same fight always tallies the same.
 *
 * It counts only what the side did: what broke, blew up or died, and what the
 * place did to the opponent, say whose doing they were (`by`: see events.ts).
 */

type Side = 0 | 1;
interface Point {
	x: number;
	y: number;
	z: number;
}

/**
 * One hero's full strings: the strings of their move list (see `comboPaths`)
 * with two moves or more, a path another path extends being part of that one.
 */
export function fullStrings(set: Moveset): ComboPath[] {
	const paths = comboPaths(set);
	return paths.filter((p) => p.moves.length >= 2 && !paths.some((q) => q !== p && q.inputs.startsWith(`${p.inputs} `)));
}

/**
 * Every string that is full for some hero, each once, a hero's at a time. (Two heroes' can be on the same presses and
 * be different strings: a hook goes on into Kestrel's Crane Kick and Basalt's Headstone on the same button. All of
 * them are in it.)
 */
export const FULL_STRINGS: readonly ComboPath[] = (() => {
	const full = new Set(MOVESETS.flatMap((set) => fullStrings(set).map(pathKey)));
	return comboPaths().filter((p) => full.has(pathKey(p)));
})();

const FULL_FOR = new Map<Moveset, readonly ComboPath[]>();

/** One hero's full strings in the order of their move list (the very same paths as in `FULL_STRINGS`); given no set of moves, all of them. */
export function fullStringsFor(set?: Moveset): readonly ComboPath[] {
	if (set === undefined) return FULL_STRINGS;
	let out = FULL_FOR.get(set);
	if (!out) {
		const known = new Map(FULL_STRINGS.map((p) => [pathKey(p), p]));
		out = fullStrings(set).flatMap((p) => known.get(pathKey(p)) ?? []);
		FULL_FOR.set(set, out);
	}
	return out;
}

/** The presses that are one string for one hero and another for the next. */
const SPLIT = new Set(
	FULL_STRINGS.filter((p) => FULL_STRINGS.some((q) => q !== p && q.inputs === p.inputs)).map((p) => p.inputs),
);

/**
 * What a string is kept as once it's been landed whole (or passed as a trial): its presses, and whose it is where
 * two heroes have one of their own on the same ones ("P P P P", "P P P K (basalt)").
 */
export const stringId = (p: Readonly<ComboPath>): string =>
	SPLIT.has(p.inputs) && p.only ? `${p.inputs} (${p.only})` : p.inputs;

/** The string kept as this, if there still is one. */
export const stringById = (id: string): ComboPath | undefined => BY_ID.get(id);
const BY_ID = new Map(FULL_STRINGS.map((p) => [stringId(p), p]));

/**
 * Is it among those kept? (Kept from before each hero had their own on them, presses are only presses: they count for
 * whoever has a string of their own there now.)
 */
export const isKept = (kept: readonly string[], p: Readonly<ComboPath>): boolean =>
	kept.includes(stringId(p)) || (!BY_ID.has(p.inputs) && kept.includes(p.inputs));

/** What kind of blow a hit was. (`thrown`: with something off the street, thrown or swung.) */
export type BlowKind = "punch" | "kick" | "grab" | "stomp" | "pounce" | "thrown" | "tear" | "place";

export function blowKind(move: string): BlowKind {
	// (By what lands: a knee is a kick, an elbow, the head or a shoulder a punch.)
	if (move in MOVES) return KICKING_PARTS.has(MOVES[move as MoveId].part) ? "kick" : "punch";
	switch (move) {
		case "stomp":
			return "stomp";
		case "pounce":
			return "pounce";
		case "thrownProp":
		case "swing":
			return "thrown";
		case "tear":
			return "tear";
		case "explosion":
		case "shock":
		case "debris":
		case "shade":
			return "place";
		default:
			// Grab finishes, the leg smash, the wall slam, the super hurl.
			return "grab";
	}
}

/** Done by the place (a wall they were flung into, a blast, masonry), not a blow of the side's own. */
const byThePlace = (move: string) => move === "wallSlam" || move === "collapse" || blowKind(move) === "place";

/** One round, as one side played it. */
export interface RoundStats {
	score: number;
	/** The highest style rank reached (0: none). */
	bestRank: number;
	hits: number;
	damage: number;
	taken: number;
	bestCombo: number;
	bestComboDamage: number;
	/** The heaviest single blow's damage. */
	hardest: number;
	counters: number;
	parries: number;
	guardBreaks: number;
	dodges: number;
	knockdowns: number;
	/** Hits landed by kind of blow. */
	blows: Record<BlowKind, number>;
	/** Strikes landed in the air. */
	airHits: number;
	/** Every different move landed, and the named techniques among them. */
	moves: string[];
	techniques: string[];
	/** Full strings landed to their end (see `stringId`). */
	strings: string[];
	/** Grab finishes used. */
	finishes: string[];
	superHurls: number;
	tears: number;
	sliced: number;
	stomps: number;
	bigStomps: number;
	thrown: number;
	/** Buildings the opponent was put through, by name (each once a moment). */
	buildings: string[];
	/** Its toll on the place (its own doing: what the other side broke is theirs). */
	chunks: number;
	props: number;
	explosions: number;
	/** The street's people: killed by its own doing, only hurt by it (those still in the air as the round ends, too), and saved. */
	bystanders: number;
	injured: number;
	saved: number;
	/**
	 * What became of the street's people, by whose hand: both sides', for the morning paper. (It goes on being counted
	 * till the next round: whoever the last blow sent flying comes down after it.)
	 */
	toll: Toll;
	/** The best run-up a blow had behind it, 0 to 1. */
	runUp: number;
	/** How the round ended for this side. */
	won: boolean;
	ko: boolean;
	perfect: boolean;
	/** Seconds the round's fight lasted. */
	seconds: number;
	/** What the knockout blow was ("" if the round wasn't won by one). */
	finisher: string;
}

/** Something the HUD should say as it happens. */
export type TallyNews = { kind: "building"; name: string } | { kind: "rank"; rank: number };

/** Ticks within which another smash of the same building is the same trip through it. */
const SAME_TRIP = 45;

export class FightTally {
	score = 0;
	style = 0;
	/**
	 * The set of moves of the side counted, if known: then a string counts as
	 * landed whole only if it is whole for that hero (see `fullStringsFor`).
	 * Otherwise any hero's whole string counts.
	 */
	moveset: Moveset | undefined = undefined;
	private best = 0;
	private s: RoundStats = blank();
	/** The blows it last landed, latest last (a flurry is one). */
	private readonly lastMoves: string[] = [];
	private lastMove = "";
	/** The fresh blows of the combo under way (not landed lately when they landed). */
	private readonly comboBlows = new Set<string>();
	/** How many hits of the combo on the opponent were its own doing. */
	private comboHits = 0;
	/** The tick the last shade was put down on. */
	private shadeAt = -1;
	/** The tick a death last cost style on, and whoever has been saved so far (their place in the crowd), by whom. */
	private lostAt = Number.NEGATIVE_INFINITY;
	private readonly savedBy = new Map<number, Side>();
	/** Whose doing it was that each of those hurt was (2: nobody's). */
	private readonly hurtBy = new Map<number, 0 | 1 | 2>();
	private lastGain = 0;
	/** The tick style has drained up to. */
	private drainedTo = 0;
	private comboMoves: string[] = [];
	private readonly lastTrip = new Map<string, number>();
	private finisher = "";
	private readonly news: TallyNews[] = [];
	/** The tick the round's fight starts on (after its announcement), once it has. */
	private start = 0;
	private begun = false;

	constructor(
		/** Whose round it counts. */
		readonly me: Side = 0,
		/** The city's buildings, to name the ones broken through. */
		private readonly structures: readonly StructureDef[] = [],
	) {}

	/**
	 * The round's fight has started (its announcement is over): its time is
	 * counted from here. Only the first call after a reset counts.
	 */
	begin(tick: number): void {
		if (this.begun) return;
		this.begun = true;
		this.start = tick;
		this.lastGain = Math.max(this.lastGain, tick);
		this.drainedTo = Math.max(this.drainedTo, tick);
	}

	/** A new round: everything back to nothing. */
	reset(startTick = 0): void {
		this.begun = false;
		this.score = 0;
		this.style = 0;
		this.best = 0;
		this.s = blank();
		this.lastMoves.length = 0;
		this.lastMove = "";
		this.comboBlows.clear();
		this.comboHits = 0;
		this.shadeAt = -1;
		this.lostAt = Number.NEGATIVE_INFINITY;
		this.savedBy.clear();
		this.hurtBy.clear();
		this.lastGain = startTick;
		this.drainedTo = startTick;
		this.comboMoves = [];
		this.lastTrip.clear();
		this.finisher = "";
		this.news.length = 0;
		this.start = startTick;
	}

	/** The style rank now (0: none). */
	get rank(): number {
		return rankOf(this.style);
	}

	/** How far into the rank style is, 0 to 1. */
	get rankFill(): number {
		const r = this.rank;
		if (r >= 5) return 1;
		return (this.style - r * STYLE.perRank) / STYLE.perRank;
	}

	/** What has happened that's worth saying, since this was last asked. */
	takeNews(): TallyNews[] {
		return this.news.splice(0);
	}

	/** The round so far. */
	get stats(): Readonly<RoundStats> {
		return this.s;
	}

	/** A frame's events. `tick` is the simulation's tick now. */
	watch(events: readonly SimEvent[], tick: number): void {
		const me = this.me;
		// (What was done to the opponent, or knocked them down: this side's doing unless it says it was somebody else's.)
		const mine = (e: { by?: Side | null }) => e.by === undefined || e.by === me;
		const s = this.s;
		for (const e of events) {
			switch (e.type) {
				case "hit":
					if (e.attacker === me) {
						// (Run down by a car that's nobody's doing, nobody threw it at them.)
						this.finisher = e.move === "thrownProp" && e.by === null ? "" : e.move;
						if (e.combo <= 1) this.comboHits = 0;
						if (mine(e)) this.landed(e);
					} else if (e.damage > 0) {
						s.taken += e.damage;
						this.gain(e.strength >= 0.8 ? STYLE.hurtHeavy : STYLE.hurt, e.tick, false);
					}
					break;
				case "burn":
					// (It's damage, but no blow: there's no style in it, for either of them.)
					if (e.victim === me) s.taken += e.damage;
					else if (e.by === me) {
						s.damage += e.damage;
						this.points(SCORE.damage * e.damage);
					}
					break;
				case "comboEnd":
					if (e.attacker !== me) break;
					if (Math.min(e.hits, this.comboHits) >= 3) this.points(SCORE.comboHit * e.hits + 2 * e.bonus);
					this.comboHits = 0;
					if (this.comboBlows.size >= 3) this.gain(STYLE.comboBlow * this.comboBlows.size, e.tick);
					this.comboBlows.clear();
					break;
				case "parry":
					if (e.victim !== me) break;
					s.parries++;
					this.points(SCORE.parry);
					this.gain(STYLE.parry, e.tick);
					break;
				case "catch":
					// (A parry with something to show for it.)
					if (e.who !== me) break;
					s.parries++;
					this.points(SCORE.parry);
					this.gain(STYLE.parry, e.tick);
					break;
				case "shade":
					if (e.how !== "hit" || e.by !== me) break;
					// (Two at a blow is worth more than one after the other.)
					this.points(SCORE.shade * (e.tick === this.shadeAt ? 2 : 1));
					this.gain(STYLE.shade, e.tick);
					this.shadeAt = e.tick;
					break;
				case "clash":
					this.points(SCORE.clash);
					this.gain(STYLE.clash, e.tick);
					break;
				case "slip":
					if (e.who !== me) break;
					this.points(SCORE.slip);
					this.gain(STYLE.slip, e.tick);
					break;
				case "guardBreak":
					if (e.attacker !== me) break;
					s.guardBreaks++;
					this.points(SCORE.guardBreak);
					this.gain(STYLE.guardBreak, e.tick);
					break;
				case "dodge":
					if (e.who === me) s.dodges++;
					break;
				case "knockdown":
					if (e.who === me || !mine(e)) break;
					s.knockdowns++;
					this.points(SCORE.knockdown);
					break;
				case "finish":
					if (e.who === me && !s.finishes.includes(e.finish)) s.finishes.push(e.finish);
					break;
				case "superHurl":
					if (e.who !== me) break;
					s.superHurls++;
					this.points(SCORE.superHurl);
					this.gain(STYLE.superHurl, e.tick);
					break;
				case "tear":
					if (e.who === me) s.tears++;
					break;
				case "propSliced":
					if (e.by !== me) break;
					s.sliced++;
					this.points(SCORE.slice);
					this.gain(STYLE.slice, e.tick);
					break;
				case "propThrow":
					if (e.who === me) s.thrown++;
					break;
				case "stompImpact":
					if (e.who !== me || e.power < 0.2) break;
					s.stomps++;
					if (e.power >= 0.8) s.bigStomps++;
					break;
				case "smash":
					if (e.by !== me) break;
					s.chunks += e.chunks;
					if (e.chunks > 0 && e.through !== undefined && e.through !== me) this.sentThrough(e.point, e.tick);
					break;
				case "propHit":
					if (e.broke && e.by === me) s.props++;
					break;
				case "explosion":
					if (e.by === me) s.explosions++;
					break;
				case "bystanderHurt":
					this.notSaved(e.who);
					this.hurtBy.set(e.who, e.by ?? 2);
					s.toll.hurt[e.by ?? 2]++;
					if (e.by === me) s.injured++;
					break;
				case "bystanderDown": {
					s.toll.lost[e.by ?? 2]++;
					// (Saved or only hurt, and killed all the same: each of them is counted once, by the worst of it.)
					this.notSaved(e.who);
					const hurt = this.hurtBy.get(e.who);
					if (hurt !== undefined) s.toll.hurt[hurt]--;
					if (hurt === me) s.injured--;
					this.hurtBy.delete(e.who);
					if (e.by !== me) break;
					s.bystanders++;
					if (e.tick - this.lostAt < STYLE.lostRest) break;
					this.lostAt = e.tick;
					this.gain(STYLE.lost, e.tick, false);
					break;
				}
				case "bystanderSaved":
					// (Each of them the once, or they could be thrown back and forth for it.)
					if (this.savedBy.has(e.who)) break;
					this.savedBy.set(e.who, e.by);
					s.toll.saved[e.by]++;
					if (e.by !== me) break;
					s.saved++;
					this.points(SCORE.saved);
					this.gain(STYLE.saved, e.tick);
					break;
			}
		}
		// Standing about: style drains once nothing has gone in for a while.
		const from = Math.max(this.lastGain + STYLE.idle, this.drainedTo);
		if (tick > from) {
			const before = this.rank;
			this.style = Math.max(0, this.style - STYLE.drain * (tick - from));
			if (this.rank !== before) this.news.push({ kind: "rank", rank: this.rank });
		}
		this.drainedTo = Math.max(this.drainedTo, tick);
	}

	/**
	 * The round is over: add what its end is worth and give the whole of it.
	 * `winner` as the match has it; `endTick` the tick it ended on; `falling` how many bystanders this side has hurt or
	 * done for who haven't come down yet (its last blow's, most likely).
	 */
	finish(
		end: { winner: Side | null; how: RoundEnd; perfect: boolean },
		endTick: number,
		falling: Readonly<{ lost: number; hurt: number }> = { lost: 0, hurt: 0 },
	): RoundStats {
		const s = this.s;
		s.won = end.winner === this.me;
		s.ko = s.won && end.how === "ko";
		s.perfect = s.won && end.perfect;
		s.seconds = Math.max(0, (endTick - this.start) / 60);
		s.finisher = s.ko ? this.finisher : "";
		if (s.ko) this.points(SCORE.knockout);
		if (s.won && end.how === "time") this.points(SCORE.timeWin);
		if (s.perfect) this.points(SCORE.perfect);
		s.score = Math.round(this.score);
		s.bestRank = this.best;
		const { lost, hurt } = falling;
		return { ...s, blows: { ...s.blows }, bystanders: s.bystanders + lost, injured: s.injured + hurt };
	}

	/** Seconds-left bonus for a knockout (the app knows the clock). */
	timeBonus(secondsLeft: number): void {
		if (secondsLeft > 0) this.points(SCORE.perSecondLeft * secondsLeft);
	}

	private landed(e: Extract<SimEvent, { type: "hit" }>): void {
		const s = this.s;
		const move = e.move as string;
		s.hits++;
		s.damage += e.damage;
		s.hardest = Math.max(s.hardest, e.damage);
		if (e.combo > s.bestCombo) s.bestCombo = e.combo;
		s.bestComboDamage = Math.max(s.bestComboDamage, e.comboDamage);
		s.blows[blowKind(move)]++;
		if (e.runUp !== undefined) s.runUp = Math.max(s.runUp, e.runUp);
		this.comboHits++;
		const def = move in MOVES ? MOVES[move as MoveId] : null;
		// (A plummet is done in the air too.)
		if (def?.air || e.move === "plummet") s.airHits++;
		if (!s.moves.includes(move)) s.moves.push(move);
		this.points(SCORE.damage * e.damage);
		if (e.counter) {
			s.counters++;
			this.points(SCORE.counter);
		}
		// Style: by how often it has landed this one lately (a flurry's later hits are the same blow: they count for
		// nothing more).
		const again = move === this.lastMove && e.combo > 1 && (def?.hits ?? 1) > 1;
		const own = !byThePlace(move);
		const lately = this.lastMoves.filter((m) => m === move).length;
		let style = again ? 0 : own ? (STYLE.blow[Math.min(lately, STYLE.blow.length - 1)] ?? 0) : STYLE.place;
		// (The same old blow earns nothing extra, however well it's timed.)
		const stale = own && lately >= 2;
		if (e.counter && !stale) style += STYLE.counter;
		if (blowKind(move) === "thrown") style += STYLE.thrown;
		if (move === "stomp") {
			style += STYLE.stomp;
			this.points(e.strength >= 0.8 ? SCORE.bigStomp : SCORE.stomp);
		}
		if (def?.technique && !again) {
			if (!s.techniques.includes(move)) s.techniques.push(move);
			this.points(SCORE.technique);
			if (lately === 0) style += STYLE.technique;
		}
		this.gain(style, e.tick);
		if (e.combo <= 1) this.comboBlows.clear();
		if (own && lately === 0) this.comboBlows.add(move);
		if (!again && own) {
			this.lastMoves.push(move);
			if (this.lastMoves.length > STYLE.window) this.lastMoves.shift();
		}
		this.lastMove = move;
		// Strings landed to their end: the combo's moves so far end with one of the move list's full strings.
		if (e.combo <= 1) this.comboMoves = [];
		if (this.comboMoves[this.comboMoves.length - 1] !== move) this.comboMoves.push(move);
		for (const p of fullStringsFor(this.moveset)) {
			if (s.strings.includes(stringId(p)) || p.moves.length > this.comboMoves.length) continue;
			const tail = this.comboMoves.slice(-p.moves.length);
			if (tail.every((m, i) => m === p.moves[i])) s.strings.push(stringId(p));
		}
	}

	/** The opponent was sent through a building: which, once a trip, and paid up to a point. */
	private sentThrough(at: Point, tick: number): void {
		const b = this.structures.find(
			(b) =>
				Math.abs(at.x - b.center.x) <= b.size.x / 2 + 1 &&
				Math.abs(at.z - b.center.z) <= b.size.z / 2 + 1 &&
				at.y <= tallest(b) + 1,
		);
		if (!b) return;
		// (A wing is the building it's a wing of.)
		const name = b.partOf ?? b.name;
		const last = this.lastTrip.get(name);
		this.lastTrip.set(name, tick);
		if (last !== undefined && tick - last < SAME_TRIP) return;
		this.s.buildings.push(name);
		if (this.s.buildings.length <= SCORE.buildingsPaid) this.points(SCORE.building);
		this.gain(STYLE.building, tick);
		this.news.push({ kind: "building", name });
	}

	/** Something has happened after all to one of the crowd who'd been saved: they aren't counted as that. */
	private notSaved(who: number): void {
		const saver = this.savedBy.get(who);
		if (saver === undefined) return;
		this.savedBy.delete(who);
		this.s.toll.saved[saver]--;
		if (saver === this.me) this.s.saved--;
	}

	private points(n: number): void {
		this.score += n * (SCORE.multiplier[this.rank] ?? 1);
	}

	private gain(n: number, tick: number, counts = true): void {
		const before = this.rank;
		this.style = Math.max(0, Math.min(STYLE.max, this.style + n));
		if (counts) this.lastGain = tick;
		const now = this.rank;
		if (now > this.best) this.best = now;
		if (now !== before) this.news.push({ kind: "rank", rank: now });
	}
}

function blank(): RoundStats {
	return {
		score: 0,
		bestRank: 0,
		hits: 0,
		damage: 0,
		taken: 0,
		bestCombo: 0,
		bestComboDamage: 0,
		hardest: 0,
		counters: 0,
		parries: 0,
		guardBreaks: 0,
		dodges: 0,
		knockdowns: 0,
		blows: { punch: 0, kick: 0, grab: 0, stomp: 0, pounce: 0, thrown: 0, tear: 0, place: 0 },
		airHits: 0,
		moves: [],
		techniques: [],
		strings: [],
		finishes: [],
		superHurls: 0,
		tears: 0,
		sliced: 0,
		stomps: 0,
		bigStomps: 0,
		thrown: 0,
		buildings: [],
		chunks: 0,
		props: 0,
		explosions: 0,
		bystanders: 0,
		injured: 0,
		saved: 0,
		toll: noToll(),
		runUp: 0,
		won: false,
		ko: false,
		perfect: false,
		seconds: 0,
		finisher: "",
	};
}
