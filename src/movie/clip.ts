import { Answer } from "../answer";
import type { App } from "../app";
import type { FilmSound } from "../audio/movieSound";
import { CLIP } from "../content/clip";
import { Heat } from "../heat";
import { CUTTING } from "../render/director";
import { nextFrame } from "../render/nextFrame";
import { buildRound, knockoutIn, Replay } from "../round";
import type { SimEvent } from "../sim/events";
import { FixedStepLoop } from "../sim/loop";
import type { Sim } from "../sim/sim";
import { SlowMotion } from "../slowmo";
import { drawClipCard } from "../ui/movieFrame";
import { type FilmRecording, frameCanvas, holdView, Pictures } from "./film";

/** The tick a clip of a knockout on this tick starts at: `CLIP.before` seconds of the fight before it, if there were so many. */
export function clipFrom(koTick: number): number {
	return Math.max(0, koTick - Math.round(CLIP.before * 60));
}

/** Where a frame is in a clip: before it starts, in it, or after it's over. */
export type ClipPart = "before" | "in" | "after";

/**
 * A clip's own clock, frame by frame. Each frame runs so many ticks of the
 * fight (fewer in slow motion, which comes as it does in a match: see
 * `App.frame`), and is in the clip from the frame that reaches its first
 * tick (`from`) until `after` seconds of it past the knockout's. A plain
 * state machine: it neither runs the fight nor draws it.
 */
export class ClipClock {
	readonly loop = new FixedStepLoop();
	readonly slow = new SlowMotion();
	/** How hot the fight is, which what its blows do to the street (and how they sound) goes by (see heat.ts). */
	readonly heat = new Heat();
	/** And how far the city has got to answering it (see answer.ts). */
	readonly answer = new Answer();
	/** Frames of the clip so far (this one too, once it's in), and the clip's seconds at the one being made. */
	frames = 0;
	at = 0;
	/** The clip's seconds at the knockout (null: not yet). */
	koAt: number | null = null;

	constructor(
		/** The first tick in it. */
		readonly from: number,
		readonly fps: number = CLIP.fps,
		readonly after: number = CLIP.after,
	) {}

	/** A frame begins: how many ticks to run for it, how far between the last two to draw, and the seconds it covers (the clip's, and the fight's). */
	advance(): { ticks: number; alpha: number; dt: number; gameDt: number } {
		const dt = 1 / this.fps;
		const gameDt = dt * this.slow.scale;
		const { ticks, alpha } = this.loop.advance(gameDt);
		this.slow.advance(dt);
		return { ticks, alpha, dt, gameDt };
	}

	/**
	 * The frame's ticks have run (`tick`: how many there have been), and these were their events: time slows for
	 * whatever slows it in a match (the knockout that ends one most of all). Is the frame in the clip?
	 */
	watch(events: readonly SimEvent[], tick: number): ClipPart {
		this.slow.watch(events);
		const ko = knockoutIn(events) !== null;
		if (ko) this.slow.knockout(true);
		if (tick < this.from) return "before";
		if (this.koAt !== null && this.frames / this.fps > this.koAt + this.after) return "after";
		this.at = this.frames / this.fps;
		this.frames++;
		if (ko && this.koAt === null) this.koAt = this.at;
		return "in";
	}
}

/**
 * What the sound is told each frame of a clip, besides the fight's events (for what carries on: footsteps, the crowd).
 */
export interface ClipMoment {
	/** The fight's seconds this frame (fewer in slow motion). */
	gameDt: number;
	/** How hot the fight is (see `Heat`), and how far the city has got to answering it. */
	heat: number;
	answer: Readonly<Answer>;
}

export interface ClipOptions {
	/** The picture's size in pixels (even numbers), frames a second, and the bits a second the encoder aims for. */
	width?: number;
	height?: number;
	fps?: number;
	bitrate?: number;
	/** Told how far along it is, 0 to 1. */
	onProgress?: (done: number) => void;
	/** Stops it (the promise is rejected). */
	signal?: AbortSignal;
	/** What the fight's events do to the picture and the sound: what the app's own listeners do with them, the HUD's aside. */
	hear: (events: readonly SimEvent[], sim: Sim) => void;
	/** Its sound, written down for the frames it's made of (as a film's is), and told of every frame. */
	sound?: FilmRecording & { frame?(sim: Sim, at: ClipMoment): void };
}

/** A name, as it goes in a file's. */
const slug = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

/** The file a clip of these two goes in. */
export function clipFile(one: string, other: string): string {
	return `knockout-${slug(one)}-v-${slug(other)}.mp4`;
}

/** What's written under the two names at a clip's start: the round, or what the fight was (today's, a rung of the ladder, a wave). */
export function clipTagline(app: Pick<App, "kind" | "ladder" | "survival" | "match">, round: number): string {
	const what =
		app.kind === "daily"
			? "Today's fight"
			: app.kind === "ladder" && app.ladder
				? `Ladder, rung ${app.ladder.rung + 1}`
				: app.kind === "survival" && app.survival
					? `Survival, wave ${app.survival.wave.n}`
					: null;
	// (A fight of one round needn't say which.)
	const many = (app.match?.roundsToWin ?? 1) > 1;
	return [what, many || !what ? `Round ${round}` : null].filter((s) => s !== null).join(" · ");
}

/** How much more a frame drawn and encoded costs than one only moved on (for the progress bar), and the sound. */
const COST = { drawn: 8, sound: 120 };

/**
 * Make a clip of the knockout that ended the match just played: the round
 * built again on the side from where it started (see `App.roundStart`) and
 * played from its log, through the view, as `App.frame` plays a fight (with
 * its own fixed step, slow motion and heat), so whatever the fight broke,
 * dug or spilled is there when the clip starts. From `CLIP.before` seconds
 * before the knockout until `CLIP.after` after it, each frame is drawn by a
 * movie's director at the clip's size, the two names and the round over
 * the opening, "Knockout" at the end, and encoded with the fight's sound
 * (see `film`). The replay's knockout has to come on the same tick as the
 * one played, the same fight to the last bit, or it stops there
 * (`UNREPLAYED`).
 *
 * Then it plays on to where the fight had got to (stopped part way, it does
 * that too, undrawn), and the app carries on with that (`App.adopt`): the
 * picture behind the result is as it was, the knocked-out body where it
 * lay, and nothing of the match, the run or the player's record is touched.
 */
export async function clip(app: App, options: ClipOptions): Promise<Blob> {
	const plan = app.finalKnockout;
	if (!plan) throw new Error("There's no knockout to keep.");
	const { start, ko } = plan;
	const width = options.width ?? CLIP.width;
	const height = options.height ?? CLIP.height;
	const fps = options.fps ?? CLIP.fps;
	const view = app.view;
	const was = { directing: view.directing, cutting: view.director.cutting, numbers: view.effects.showNumbers };
	const putBack = holdView(view, width, height);
	// (The fight as it's been played, held where it is while this is made.)
	const log = app.sim.inputLog.slice();
	const until = app.sim.tick;
	const [one, other] = start.fighters.map((f) => f.name) as [string, string];
	const winner = start.fighters[app.match?.last?.winner ?? 0]?.name ?? "";
	const tagline = clipTagline(app, start.round);
	let pictures: Pictures | null = null;
	let twin: Sim | null = null;
	let bound = false;
	let adopted = false;
	try {
		pictures = await Pictures.open(width, height, fps, options.bitrate ?? CLIP.bitrate);
		twin = await buildRound(start);
		const replay = new Replay(twin, log, ko);
		const clock = new ClipClock(clipFrom(ko.tick), fps);
		clock.heat.reset(start.round);
		clock.answer.reset(start.answer, start.seed);
		// Seen as a movie is: by the director, and with no numbers over the blows. (The camera behind the player is
		// left where it was, for after.)
		view.setSim(twin, "again");
		// (It's shot as it is, whoever wins.)
		view.crowned = true;
		bound = true;
		view.directing = true;
		view.director.reset();
		view.director.cutting = CUTTING.action;
		view.effects.showNumbers = false;
		const ctx = frameCanvas(width, height);
		// (For the progress bar: what there is to do, roughly, each frame drawn costing far more than one that isn't.)
		const span = (ko.tick - clock.from) / 60 + clock.after;
		const work = clock.from + COST.drawn * span * fps + COST.sound + Math.max(0, until - ko.tick);
		let done = 0;
		const tell = (frame: number) => {
			if (frame % 10 !== 0) return false;
			options.onProgress?.(Math.min(0.99, done / work));
			return true;
		};
		// Frame by frame, from the round's first tick: moved on and not drawn until the clip starts, drawn and encoded
		// through it, and after it moved on again to where the fight had got to (so the view has seen all of it, and
		// the picture behind the result is as it was). Stopped part way, it's the same but for the drawing: that last
		// part is quick, and the picture keeps what the fight left.
		let recording = false;
		let over = false;
		let stopped = false;
		let written: FilmSound | null = null;
		for (let frame = 0; !(over || stopped) || twin.tick < until; frame++) {
			if (!stopped && options.signal?.aborted) {
				stopped = true;
				options.sound?.end(0);
			}
			const step = clock.advance();
			const ticks = over || stopped ? Math.min(step.ticks, until - twin.tick) : step.ticks;
			for (let i = 0; i < ticks; i++) replay.step();
			const events = twin.drainEvents();
			const [a, b] = twin.fighters;
			clock.heat.update(step.gameDt, [a.hp / a.def.maxHp, b.hp / b.def.maxHp]);
			clock.answer.update(step.gameDt, clock.heat.level, twin.winner !== null || twin.timeUp);
			const part = clock.watch(events, twin.tick);
			const drawn = part === "in" && !stopped;
			if (drawn && !recording) {
				// The clip starts: on a cut of its own, and its sound written down from here.
				recording = true;
				view.director.reset();
				options.sound?.begin(() => clock.at);
			}
			if (part === "after" && !over) {
				// (And ends with its last frame: what this one hears isn't in it.)
				over = true;
				if (!stopped) written = options.sound?.end(pictures.seconds) ?? null;
			}
			options.hear(events, twin);
			view.heat = clock.heat.level;
			view.slowed = clock.slow.slowed;
			view.overhead = clock.answer.air;
			if (drawn) nextFrame(view.renderer);
			view.render(twin, step.alpha, step.gameDt, step.dt, false, false, drawn);
			options.sound?.frame?.(twin, { gameDt: step.gameDt, heat: clock.heat.level, answer: clock.answer });
			done += drawn ? COST.drawn : ticks;
			if (drawn) {
				ctx.drawImage(view.renderer.domElement, 0, 0, width, height);
				drawClipCard(ctx, width, height, {
					title: `${one} v ${other}`,
					tagline,
					winner,
					seconds: clock.at,
					koAt: clock.koAt,
					length: clock.koAt === null ? Number.POSITIVE_INFINITY : clock.koAt + clock.after,
				});
				await pictures.add(ctx.canvas);
			}
			// (Let the page breathe now and then: the progress bar, the Stop button.)
			if (tell(frame)) await new Promise((r) => setTimeout(r, 0));
		}
		if (stopped) {
			adopted = app.adopt(twin);
			throw new DOMException("Stopped", "AbortError");
		}
		// The sound, rendered and put in with the picture.
		const made = await pictures.file(written);
		adopted = app.adopt(twin);
		options.onProgress?.(1);
		return made;
	} finally {
		options.sound?.end(0);
		pictures?.close();
		putBack();
		view.directing = was.directing;
		// (If the camera had gone to whoever won, it goes back to them.)
		view.crowned = false;
		view.director.cutting = was.cutting;
		view.effects.showNumbers = was.numbers;
		// (Not the same fight, or gone wrong: back to the fight itself, as it is, but for the marks it left, which the
		// picture loses.)
		if (bound && !adopted) view.setSim(app.sim, "again");
		if (!adopted) twin?.dispose();
		app.start();
	}
}
