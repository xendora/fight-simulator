/**
 * A show (see `FighterAI.showcase`): all there is to be seen, and what of it has been.
 */

import { SIGNATURE } from "../../../content/ai";
import { isOwnFinish, SUPER_HURL } from "../../../content/grabs";
import { MOVES } from "../../../content/moves";
import { isOwnPower, POUNCE } from "../../../content/power";
import { PROP_SPECS, type PropSpec } from "../../../content/props";
import { swingOf } from "../../../content/swings";
import type { FighterState } from "../../fighter";
import { shielded } from "../../guard";
import type { Mind } from "../mind";
import type { Option } from "./choosing";

/** With a way of finishing a grab still to be shown: how much keener it is to dash in, and how often that's to grab. */
export const SHOW_DASH = 4;
export const SHOW_GRAB = 0.75;

/**
 * Down to so few things still to be shown, whatever gets to them comes before anything else, and each of those as likely
 * as the next: this many times the likeliest of them. (`ease`: with no more than this left, it lets the other get on.
 * `things`: with no more than this, it goes a long way for what only one sort of thing out of the street will do.)
 */
export const SHOW_FEW = { from: 10, push: 3, ease: 2, things: 14 };

/** What's done with things out of the street; and with them off their feet this far away (metres), it's time for that. */
export const WITH_THINGS = ["fetch", "swing", "punt", "sling", "cover"] as const;
/**
 * And of those, what only the one sort of thing does, which it goes a long way for (metres), as there are few of them
 * about; with none left in the street, there's nothing to show of it.
 */
export const ONLY_WITH: Readonly<Record<"sling" | "cover", (spec: Readonly<PropSpec>) => boolean>> = {
	sling: (spec) => spec.slung === true,
	cover: (spec) => spec.shield === true,
};
export const ONLY = Object.keys(ONLY_WITH) as (keyof typeof ONLY_WITH)[];
export const ONLY_WITHIN = 24;
export const SHOW_ARM = 3.2;

/** How often it makes room for something that needs it, when that's all there is left but a very little. */
export const SHOW_HOP = 0.6;

/** Further off than this (metres), there's room for anything. */
export const SHOW_ROOM_FROM = 6;

/** What a fighter showing off makes sure to get round to (see `showcase`). */
export const SHOW_PIECES = [
	"charge",
	"stomp",
	"pounce",
	"fetch",
	"swing",
	"punt",
	"sling",
	"cover",
	"jumpIn",
	"tear",
	"clap",
	"aerial",
	"runUp",
	"dash",
	"weave",
] as const;
/** The same for whoever has a second jump (see AIR_JUMP), and a power that can be done up there (see CLAP.air). */
export const SHOW_PIECES_HOPS = [...SHOW_PIECES, "airJump", "clap:air"] as const;
/** And the ways of finishing a grab, each of which it gets round to (the super hurl whenever the meter's full). */
export const SHOW_FINISHES = [
	"finish:throw",
	"finish:takedown",
	"finish:hurl",
	"finish:headbutt",
	"finish:own",
	"finish:drive",
] as const;
/** What's seen of one of its routines in the air. */
const IN_THE_AIR = /^(glide |wall |wallRun$|tear:air$|airJump$)/;
/**
 * How far off something still to be shown has to be done from (metres; 0: from anywhere). A running string needs its
 * run, a swoop or a kick off a wall the air to come out of.
 */
export function roomToShow(what: string): number {
	const { room } = SIGNATURE;
	if (what.startsWith("run ")) return room.runUp ?? 0;
	if (IN_THE_AIR.test(what)) return room.aerial ?? 0;
	if (what.startsWith("mount ")) return POUNCE.minRange + 0.6;
	return room[what as Option] ?? 0;
}
/** What it goes for to get to something still to be shown (null: that comes of the fight, or of nothing it chooses). */
export function wayToShow(what: string): Option | null {
	if (what.startsWith("air ")) return "jumpIn";
	if (what.startsWith("run ")) return "runUp";
	if (what.startsWith("mount ")) return "pounce";
	if (IN_THE_AIR.test(what)) return "aerial";
	// (A takedown puts them where a floor strike can be thrown at them: see `finishFor`.)
	if (what.startsWith("finish:") || what.startsWith("floor ")) return "grab";
	if ((WITH_THINGS as readonly string[]).includes(what)) return "fetch";
	if (what === "clap:air") return "clap";
	if (/^←?[PK]/.test(what)) return "string";
	if (what.startsWith("→")) return "rush";
	return (SHOW_PIECES as readonly string[]).includes(what) ? (what as Option) : null;
}

/**
 * Showing off: tick off whatever it's seen to be doing right now. (Things
 * count when they happen, not when they're decided on: a string once its
 * last move is on its way, a throw once they're being thrown.)
 */
export function noteShown(ai: Mind, self: Readonly<FighterState>): void {
	const a = self.action;
	// (Into both: what's been seen this time round, and what's been seen at all.)
	const shown = {
		add: (k: string) => {
			ai.shown.add(k);
			ai.everShown.add(k);
		},
	};
	const showing = ai.showingString;
	if (showing && a.kind === "attack" && a.move === showing.moves[showing.moves.length - 1]) {
		shown.add(showing.inputs);
		ai.showingString = null;
	}
	if (a.kind === "attack") {
		if (a.power !== undefined) shown.add("charge");
		if (a.move && MOVES[a.move].air) shown.add("jumpIn");
	}
	if (a.kind === "throw") shown.add(a.hurl ? "finish:hurl" : "finish:throw");
	else if (a.kind === "takedown") shown.add("finish:takedown");
	else if (a.kind === "headbutt") shown.add("finish:headbutt");
	else if (isOwnFinish(a.kind)) shown.add("finish:own");
	else if (a.kind === "drive") shown.add("finish:drive");
	// (Once it has let go of them: the swing can be stopped, or be the end of the round.)
	else if (a.kind === "superHurl") {
		if (a.frame > SUPER_HURL.release) shown.add("finish:superHurl");
	} else if (a.kind === "legSmash") shown.add("legSmash");
	// (Once it has come down: it can be knocked out of the air on the way.)
	else if (a.kind === "stompLand") shown.add("stomp");
	else if (a.kind === "pounce") shown.add("pounce");
	// (Slung along the ground, that's what it was; and a cover is one thing held up, and another thrown.)
	else if (a.kind === "throwProp") {
		if (self.holdingKind) shown.add(PROP_SPECS[self.holdingKind].slung ? "sling" : "fetch");
	}
	// (Each once it's landing, or has gone: it can be hit out of it on the way.)
	else if (a.kind === "swing" && a.swung && a.frame > (swingOf(a.swung)?.startup ?? 0)) shown.add("swing");
	else if (a.kind === "punt" && a.connected) shown.add("punt");
	else if (a.kind === "tear" && a !== ai.tearSeen) {
		// (On or off the ground as it's started: a dash along the street can run off a ledge.)
		ai.tearSeen = a;
		shown.add(self.grounded ? "tear" : "tear:air");
	} else if (isOwnPower(a.kind) && a.connected) shown.add(a.aloft !== undefined ? "clap:air" : "clap");
	else if (a.kind === "plummet") shown.add("plummet");
	else if (a.kind === "duck") shown.add("weave");
	else if (a.kind === "dash") shown.add("dash");
	else if (a.kind === "recover") shown.add("flip");
	else if (a.kind === "burst") shown.add("burst");
	else if (a.kind === "roll") shown.add("roll");
	else if (a.kind === "guard" && a.connected) shown.add("parry");
	if (shielded(self) && self.shield >= 1) shown.add("cover");
	if (self.springs > 0) shown.add("springboard");
	if (self.airJumps > 0) shown.add("airJump");
	if (self.gliding) shown.add("aerial");
	if (self.wallRun && self.wallTicks > 8) shown.add("wallRun");
	// (A strike off a run, once one lands: it can be stepped out of, and often is.)
	if (a.runUp !== undefined && a.landed) shown.add("runUp");
	// (Seen them all: round again. The same for the ways of finishing a grab.)
	if (ai.pieces.every((x) => ai.shown.has(x))) for (const x of ai.pieces) ai.shown.delete(x);
	if (SHOW_FINISHES.every((x) => ai.shown.has(x))) {
		for (const x of SHOW_FINISHES) ai.shown.delete(x);
		ai.shown.delete("finish:superHurl");
	}
}
