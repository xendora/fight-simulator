import { answerFor } from "../answer";
import { DIFFICULTIES, type Difficulty } from "../content/ai";
import type { Step } from "../content/answer";
import { STARTS } from "../content/city";
import { type FighterDef, heroes } from "../content/fighters";
import { opponentById, opponentDef, ROSTER } from "../content/ladder";
import { CITY_LIGHTS, type CityLight } from "../content/lights";
import { suitById, suitsFor, wearing } from "../content/suits";
import type { Ending, RoundStart } from "../round";
import type { ShadeRule } from "../sim/shades";
import type { InputPair, Rules } from "../sim/sim";
import type { Wreck } from "../sim/wreck";
import { BitReader, BitWriter, COUNT } from "./bits";
import { readInputs, writeInputs } from "./inputs";
import { wreckage } from "./wreckage";

/**
 * A fight written down, small enough to go in a link: how each round of it was built (`RoundStart`) and what both
 * fighters pressed, tick by tick. That's all a fight is: played again from it, it comes out as it did, to the last bit
 * (in every browser: see `src/maths.ts`), and can be watched from anywhere. A round is some 400 to 1,000 bytes.
 *
 * It goes by the rules it was fought by. Change what a blow does and the same presses may be another fight, so a tape
 * says which those were (`RULES`: worked out from the simulation's own code as the game's built). One from before is
 * played through first, unseen, to find whether it still comes out as it did (`holds` in play.ts).
 */

/** What a fight was for (see `FightKind`). */
export const TAPED_KINDS = ["match", "daily", "ladder", "survival", "versus"] as const;
export type TapedKind = (typeof TAPED_KINDS)[number];

/** How a round came out: a knockout or on time, who won it, and the fight just after that (`Sim.hash`). */
export interface TapedEnd extends Ending {
	hash: string;
}

export interface TapedRound {
	start: RoundStart;
	end: TapedEnd;
	/** What both pressed, every tick up to its end. (From there on both stand still, as they do once a round's decided.) */
	log: readonly InputPair[];
}

export interface Tape {
	kind: TapedKind;
	/** The rung of the ladder or the wave of survival it was (from 1; 0 in any other fight). */
	n: number;
	/** The day it was fought ("2026-12-24"). */
	day: string;
	/** The level of whoever the player fought (nothing to a fight between two people). */
	level: Difficulty;
	/** The light it was fought in (null: the look's own). */
	light: CityLight | null;
	/** Rounds needed to win it, and those each had won before the first one here. */
	toWin: number;
	before: readonly [number, number];
	rounds: readonly TapedRound[];
}

/** Why a tape can't be read: it's from a game that writes them another way, or it isn't all there. */
export type Unreadable = "old" | "broken";

declare const __RULES__: string | undefined;
/** The rules this game fights by: four letters from all the code a round goes by (`rulesOf` in vite.config.ts). */
export const RULES: string = typeof __RULES__ === "string" ? __RULES__ : "here";

/**
 * The way it's all written: the first letter of every tape. Change anything of what's below, and it's the next one. (One
 * written the last way is read as well: there was nothing said in it of the city's answer, since there was none.)
 */
const FORM = "4";
/** (And the way before that said nothing of bullet time.) */
const UNSLOWED = "3";
const UNANSWERED = "2";

/** No round is longer than this (ticks), no fight has more rounds, and no day is later (from the first of 2026). */
const LONGEST = 5 * 60 * 60;
const MOST_ROUNDS = 11;
const LAST_DAY = 36_500;

/** Names for the models (see bits.ts), each with room to itself. The presses have theirs from nought up. */
const NAMES = 2 ** 20;
const name = (i: number) => NAMES + i * COUNT;
const [YES, CHOICE, SMALL, DAY_NUMBER, TIME, SEED, WORD, FIGURE, HASH, WRECKED] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(
	name,
) as [number, number, number, number, number, number, number, number, number, number];

/** (With room to spare among the yeses and noes: what comes after the last of these is the wreckage's.) */
const ANSWERED = YES + 8;

const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789-";
const FIGURES = "0123456789.-+e";

/** Writing or reading, it's gone through the same way: each thing is put down, or (whatever's said of it) found out. */
type Bits = BitWriter | BitReader;

/** A word, letter by letter. */
function word(bits: Bits, model: number, size: number, letters: string, value: string): string {
	let read = "";
	for (let i = 0; i < 40; i++) {
		const got = bits.number(model, size, letters.indexOf(value[i] ?? " ") + 1);
		if (got === 0) break;
		read += letters[got - 1] ?? "";
	}
	return read;
}
/** Any number at all, exactly: in figures, as it's written. */
const figure = (bits: Bits, value = 0): number => Number(word(bits, FIGURE, 4, FIGURES, String(value)));
/** One of a list, by its place in it. */
const oneOf = <V>(bits: Bits, which: number, list: readonly V[], value: V | undefined): V | undefined =>
	list[bits.number(CHOICE + which * 16, 4, value === undefined ? 0 : Math.max(0, list.indexOf(value)))];

/** Which hero in which suit, or which named opponent. */
interface Who {
	id: string;
	suit: string;
}
function whoIs(def: FighterDef): Who {
	const named = ROSTER.find((o) => o.name === def.name);
	if (named) return { id: named.id, suit: "" };
	// (Against the hero as they come: a suit of their own usual colours changes nothing of whoever's put in it.)
	const plain = heroes().find((h) => h.name === def.name) ?? def;
	const worn = suitsFor(def.name).find((s) => {
		const { look } = wearing(plain, s);
		return (["primary", "secondary", "accent"] as const).every((c) => look[c] === def.look[c]);
	});
	return { id: def.name.toLowerCase(), suit: worn?.id ?? "" };
}
/** And the other way about (null: nobody we know). */
function dressed(who: Who): FighterDef | null {
	const hero = heroes().find((h) => h.name.toLowerCase() === who.id);
	if (hero) return wearing(hero, suitById(who.suit));
	const named = opponentById(who.id);
	return named ? opponentDef(named) : null;
}

const FIRST_DAY = Date.UTC(2026, 0, 1);
const DAY = 24 * 60 * 60 * 1000;
const dayNumber = (day: string) =>
	Math.min(LAST_DAY, Math.max(0, Math.round((Date.parse(`${day}T00:00:00Z`) - FIRST_DAY) / DAY) || 0));
const dayOf = (n: number) => new Date(FIRST_DAY + n * DAY).toISOString().slice(0, 10);

const HOWS = ["ko", "time", "draw"] as const;
const SIDES = [0, 1, null] as const;
const SEEN_FROM = [0, 1, "side"] as const;
/** What survival's shades go by, in the order they're written. */
const SHADES = ["count", "slingers", "brutes", "first", "every", "blow", "stun"] as const;

/** The rules a match can have (the rest are a movie's, or training's). */
function rules(bits: Bits, r: Partial<Rules>, slowed: boolean): Partial<Rules> {
	const seenFrom = oneOf(bits, 0, SEEN_FROM, r.seenFrom ?? 0) ?? 0;
	const timeLimit = bits.count(TIME, r.timeLimit ?? 0);
	const damageScale = figure(bits, r.damageScale ?? 1);
	const freeSuper = bits.bit(YES, r.freeSuper === true);
	const slow = slowed && bits.bit(YES + 7, Boolean(r.bulletTime)) ? bits.count(TIME, r.bulletTime) : 0;
	const read = {
		timeLimit,
		seenFrom,
		freeSuper,
		damageScale,
		noKoBefore: 0,
		harmlessFire: false,
		...(slow ? { bulletTime: slow } : {}),
	};
	if (!bits.bit(YES + 1, r.shades !== undefined)) return read;
	const caller = bits.bit(YES + 2, r.shades?.caller === 1) ? 1 : 0;
	const how = Object.fromEntries(SHADES.map((k) => [k, figure(bits, r.shades?.[k] ?? 0)]));
	return { ...read, shades: { caller, ...how } as unknown as ShadeRule };
}

/** Could these be a match's? (Whoever wrote them down: nothing the page would never come back from.) */
function fair(r: Partial<Rules>): boolean {
	const within = (v: number | undefined, least: number, most: number) => v !== undefined && v >= least && v <= most;
	if (!within(r.timeLimit, 1, LONGEST) || !within(r.damageScale, 0, 10)) return false;
	if (!within(r.bulletTime ?? 0, 0, 600)) return false;
	const s = r.shades;
	if (!s) return true;
	const many = [s.count, s.slingers, s.brutes].every((n) => within(n, 0, 24));
	return (
		many &&
		within(s.first, 0, LONGEST) &&
		within(s.every, 1, LONGEST) &&
		within(s.blow, 0, 10) &&
		within(s.stun, 0, 600)
	);
}

/**
 * All of a tape, written down, or read back (null: it can't be anything of ours). What it was comes first, and then what
 * was pressed: `whole` is whether to go on to that. (`form`: the way it's written, which
 * says whether it has how far the city had got, and what there was of bullet time: see UNANSWERED.)
 */
function go(bits: Bits, tape: Tape | null, whole: boolean, form: string = FORM): Tape | null {
	const answered = form !== UNANSWERED;
	const first = tape?.rounds[0]?.start;
	const kind = oneOf(bits, 1, TAPED_KINDS, tape?.kind);
	const n = bits.count(SMALL, tape?.n);
	const day = bits.count(DAY_NUMBER, tape ? dayNumber(tape.day) : 0);
	const level = oneOf(bits, 2, DIFFICULTIES, tape?.level);
	const light = oneOf<CityLight | null>(bits, 3, [null, ...CITY_LIGHTS], tape?.light);
	const toWin = bits.count(SMALL, tape?.toWin);
	const before = [bits.count(SMALL, tape?.before[0]), bits.count(SMALL, tape?.before[1])] as const;
	const brickwork = bits.bit(YES + 3, first?.brickwork);
	const [one, two] = [0, 1].map((i) => {
		const who = first ? whoIs(first.fighters[i] as FighterDef) : { id: "", suit: "" };
		return dressed({ id: word(bits, WORD, 6, LETTERS, who.id), suit: word(bits, WORD, 6, LETTERS, who.suit) });
	});
	const by = rules(bits, first?.rules ?? {}, form === FORM);
	const many = bits.count(SMALL, tape?.rounds.length);
	if (!kind || !level || light === undefined || !one || !two || !fair(by)) return null;
	if (day > LAST_DAY || toWin < 1 || toWin > MOST_ROUNDS || many < 1 || many > MOST_ROUNDS) return null;
	const rounds: TapedRound[] = [];
	let was = 0;
	let left: Wreck | null = null;
	for (let i = 0; i < many; i++) {
		const r = tape?.rounds[i];
		// (Each round's seed is mostly the next one after the last's.)
		const seed = bits.bit(YES + 4, i > 0 && r?.start.seed === was + 1) ? was + 1 : bits.count(SEED, r?.start.seed);
		was = seed;
		const start = oneOf(
			bits,
			4,
			STARTS.map((_, k) => k),
			r?.start.start,
		);
		const round = bits.count(SMALL, r?.start.round);
		const health = bits.bit(YES + 5, r !== undefined && r.start.health !== null)
			? figure(bits, r?.start.health ?? 1)
			: null;
		const how = oneOf(bits, 5, HOWS, r?.end.how);
		const winner = oneOf<0 | 1 | null>(bits, 6, SIDES, r?.end.winner);
		const hash = [0, 2, 4, 6].map((k) => {
			const byte = bits.number(HASH, 8, Number.parseInt(r?.end.hash.slice(k, k + 2) || "0", 16));
			return byte.toString(16).padStart(2, "0");
		});
		if (start === undefined || how === undefined || winner === undefined || round < 1 || round > MOST_ROUNDS)
			return null;
		const answer = answered ? answerOf(bits, answerFor(kind, n, round), r?.start.answer) : 0;
		if (health !== null && !(health > 0 && health <= 1)) return null;
		const wreck: Wreck | null | undefined = wreckage(bits, WRECKED, r?.start.wreck ?? null, left);
		if (wreck === undefined) return null;
		left = wreck;
		rounds.push({
			start: { seed, fighters: [one, two], rules: by, start, brickwork, scene: null, health, wreck, round, answer },
			end: { how, winner, hash: hash.join("") },
			log: r?.log ?? [],
		});
	}
	if (whole)
		for (const r of rounds) {
			if (bits instanceof BitWriter) writeInputs(bits, r.log, Boolean(by.bulletTime));
			else {
				const log = readInputs(bits, LONGEST, Boolean(by.bulletTime));
				if (!log) return null;
				r.log = log;
			}
		}
	return { kind, n, day: dayOf(day), level, light, toWin, before, rounds };
}

/** How far the city had got to answering it: as far as it has in any round like it (`usual`), or else how far. */
function answerOf(bits: Bits, usual: Step, answer: Step = usual): Step {
	return bits.bit(YES + 6, answer === usual) ? usual : (bits.number(ANSWERED, 2, answer) as Step);
}

/** Letters a link carries as they are, 64 of them: six bits each. */
const LINK = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function lettered(bytes: Uint8Array): string {
	let text = "";
	for (let i = 0; i < bytes.length; i += 3) {
		const three = [bytes[i] ?? 0, bytes[i + 1] ?? 0, bytes[i + 2] ?? 0] as const;
		const all = (three[0] << 16) | (three[1] << 8) | three[2];
		for (let k = 0; k <= Math.min(3, bytes.length - i); k++) text += LINK[(all >> (18 - 6 * k)) & 63];
	}
	return text;
}
function unlettered(text: string): Uint8Array {
	const out: number[] = [];
	for (let i = 0; i < text.length; i += 4) {
		const four = [...text.slice(i, i + 4)];
		const all = four.reduce((sum, c, k) => sum | (LINK.indexOf(c) << (18 - 6 * k)), 0);
		for (let k = 0; k < four.length - 1; k++) out.push((all >> (16 - 8 * k)) & 0xff);
	}
	return Uint8Array.from(out);
}

/** Four letters worked out from all the rest of it: a link that has lost something on the way has the wrong ones. */
export function checkOf(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
	return lettered(Uint8Array.of(h >>> 24, h >>> 16, h ^ (h >>> 8)));
}

/** A fight as text, in letters a link can carry. */
export function writeTape(tape: Tape): string {
	const bits = new BitWriter();
	go(bits, tape, true);
	const rest = RULES + lettered(bits.bytes());
	return FORM + checkOf(rest) + rest;
}

/** Was it fought by the very rules this game has? (If not, it may still come out as it did: see `holds`.) */
export const sameRules = (text: string): boolean => text.slice(5, 9) === RULES;

/** A fight read back from its text; or why it can't be. */
export function readTape(text: string): Tape | Unreadable {
	return read(text, true);
}

/** Only what it was: who fought, how it went, and nothing of what was pressed (for a list: it's far quicker). */
export function glanceAt(text: string): Tape | Unreadable {
	return read(text, false);
}

function read(text: string, whole: boolean): Tape | Unreadable {
	const found = /^(\w)([\w-]{4})([\w-]{4,})$/.exec(text.trim());
	if (!found) return "broken";
	const [, form, sum, rest] = found as unknown as [string, string, string, string];
	if (checkOf(rest) !== sum) return "broken";
	// (Somebody who's no longer in the game, say, from one with other rules.)
	const cant = sameRules(text) ? "broken" : "old";
	if (form !== FORM && form !== UNSLOWED && form !== UNANSWERED) return cant;
	const bits = new BitReader(unlettered(rest.slice(4)));
	const tape = go(bits, null, whole, form);
	return tape && !bits.past ? tape : cant;
}

/** The same fight, but only its last round, the one that decided it: for a link that'd be too long. */
export function lastRound(tape: Tape): Tape {
	const before: [number, number] = [...tape.before];
	for (const r of tape.rounds.slice(0, -1)) if (r.end.winner !== null) before[r.end.winner]++;
	return { ...tape, before, rounds: tape.rounds.slice(-1) };
}
