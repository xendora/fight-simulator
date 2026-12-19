import type { App } from "../app";
import { CLIP } from "../content/clip";
import { MOVIE } from "../content/scenes";

/** What's on screen over a movie's picture at a moment. */
export interface MovieCard {
	title: string;
	tagline: string;
	/** Seconds since it started. */
	seconds: number;
	caption: { text: string; at: number } | null;
	/** When the knockout came (null: not yet), and the winner's name. */
	koAt: number | null;
	winner: string | null;
	/** A big blow, in a look that can't draw its own flash (see `GameView.inverted`): the picture inverted. */
	flash: boolean;
	/** Cut to black (a beat of the script: see `Beat.black`). */
	black: boolean;
	/** How long after the knockout the end card comes (seconds; null: not yet known). */
	endAfter: number | null;
}

/** What's over the picture now, for a movie the app is playing. */
export function movieCard(app: App): MovieCard | null {
	const m = app.movie;
	if (!m) return null;
	return {
		title: m.scene.title,
		tagline: m.scene.tagline,
		seconds: m.seconds,
		caption: m.caption,
		koAt: m.koAt,
		winner: m.winner === null ? null : (app.sim.fighters[m.winner]?.def.name ?? null),
		flash: app.view.inverted,
		black: m.seconds < m.blackTill,
		endAfter: m.endAfter,
	};
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const TITLE_FONT =
	'"Avenir Next Condensed", "Barlow Condensed", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif';

/** The picture inside the bars: where it sits in a w by h frame (with `bars`, as wide as `MOVIE.aspect` allows). */
export function pictureBox(w: number, h: number, bars: boolean): { top: number; height: number } {
	if (!bars) return { top: 0, height: h };
	const height = Math.min(h, Math.round(w / MOVIE.aspect));
	return { top: Math.round((h - height) / 2), height };
}

/**
 * What titles are written with, over a picture `height` high from `top`
 * in a frame `w` wide: the picture taken toward black, and a line of text
 * across the middle, `y` down a picture 800 high (and `size` for one so
 * high: a lower picture has it all smaller).
 */
function titling(ctx: CanvasRenderingContext2D, w: number, top: number, height: number) {
	const scale = height / 800;
	return {
		black(alpha: number): void {
			if (alpha <= 0) return;
			ctx.globalAlpha = Math.min(1, alpha);
			ctx.fillStyle = "#000";
			ctx.fillRect(0, top, w, height);
			ctx.globalAlpha = 1;
		},
		text(s: string, y: number, size: number, alpha: number, weight = 600, spacing = 0.18): void {
			if (alpha <= 0 || !s) return;
			ctx.globalAlpha = Math.min(1, alpha);
			ctx.font = `${weight} ${Math.round(size * scale)}px ${TITLE_FONT}`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillStyle = "#fff";
			ctx.shadowColor = "rgba(0,0,0,0.75)";
			ctx.shadowBlur = 18 * scale;
			// (Letters spaced out, as titles are.)
			(ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing =
				`${Math.round(size * scale * spacing)}px`;
			ctx.fillText(s, w / 2, top + y * scale);
			(ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "0px";
			ctx.shadowBlur = 0;
			ctx.globalAlpha = 1;
		},
	};
}

/**
 * Draw what goes over a movie's picture: the bars (with `bars`: the screen
 * is narrower than the picture), a fade in from black, the opening title,
 * a beat's caption, and after the knockout a fade to black and the end
 * card. Drawn the same way on the screen (over the game) and into the
 * frames of a film being made, so the file is what was watched.
 */
export function drawMovieCard(
	ctx: CanvasRenderingContext2D,
	w: number,
	h: number,
	card: MovieCard,
	bars: boolean,
): void {
	const { top, height } = pictureBox(w, h, bars);
	const t = card.seconds;
	if (bars && top > 0) {
		ctx.fillStyle = "#000";
		ctx.fillRect(0, 0, w, top);
		ctx.fillRect(0, top + height, w, h - top - height);
	}
	const { black, text } = titling(ctx, w, top, height);
	// A blow landing: the picture turned negative for a frame or two (white over it, in difference).
	if (card.flash) {
		ctx.globalCompositeOperation = "difference";
		ctx.fillStyle = "#fff";
		ctx.fillRect(0, top, w, height);
		ctx.globalCompositeOperation = "source-over";
	}
	if (card.black) black(1);
	// In from black.
	black(1 - t / 1.2);
	// The title, over the opening.
	const titleAlpha = t < MOVIE.titleFor ? clamp01((t - 0.4) / 0.8) : 1 - (t - MOVIE.titleFor) / MOVIE.titleFade;
	text(card.title.toUpperCase(), 360, 92, titleAlpha, 700, 0.22);
	text(card.tagline.toUpperCase(), 450, 30, titleAlpha * 0.9, 500, 0.4);
	// A beat's caption, low down, for a few seconds.
	if (card.caption) {
		const age = t - card.caption.at;
		const alpha = Math.min(clamp01(age / 0.4), clamp01((3.4 - age) / 0.6));
		text(card.caption.text, 720, 30, alpha, 500, 0.12);
	}
	// After the knockout: a moment of it, then to black and the end card.
	if (card.koAt !== null && card.endAfter !== null) {
		const after = t - card.koAt - card.endAfter;
		black(after / 1.2);
		const alpha = Math.min(clamp01((after - 0.9) / 0.8), clamp01((MOVIE.endFor - after) / 0.6 + 0.4));
		if (card.winner) text(`${card.winner.toUpperCase()} WINS`, 340, 64, alpha, 700, 0.2);
		text(card.title.toUpperCase(), card.winner ? 440 : 380, 28, alpha * 0.85, 500, 0.4);
		text("THE END", 520, 22, alpha * 0.7, 500, 0.5);
	}
}

/** What's over a knockout's clip at a moment (see movie/clip.ts). */
export interface ClipCard {
	/** The two of them ("Kestrel v Basalt"), and the round (or what the fight was: "Survival, wave 4"). */
	title: string;
	tagline: string;
	/** Who won it. */
	winner: string;
	/** Seconds since it started, when the knockout came (null: not yet), and how long it is. */
	seconds: number;
	koAt: number | null;
	length: number;
}

/**
 * Draw what goes over a knockout's clip (16:9, no bars), in the titles a
 * movie has: in from black under the two names and the round, and once the
 * knockout has had its moment, "Knockout" and who won, the picture going to
 * black under them at the very end.
 */
export function drawClipCard(ctx: CanvasRenderingContext2D, w: number, h: number, card: ClipCard): void {
	const { black, text } = titling(ctx, w, 0, h);
	const t = card.seconds;
	black(1 - t / CLIP.fadeIn);
	const named = t < CLIP.titleFor ? clamp01((t - 0.15) / 0.4) : 1 - (t - CLIP.titleFor) / CLIP.titleFade;
	text(card.title.toUpperCase(), 360, 84, named, 700, 0.2);
	text(card.tagline.toUpperCase(), 450, 30, named * 0.9, 500, 0.4);
	if (card.koAt === null) return;
	black((t - card.length + CLIP.outFor) / CLIP.outFor);
	const up = clamp01((t - card.koAt - CLIP.koAfter) / CLIP.koFade);
	text("KNOCKOUT", 380, 100, up, 700, 0.24);
	text(`${card.winner.toUpperCase()} WINS`, 470, 30, up * 0.9, 500, 0.4);
}

/** The bars, titles and captions over the game while a movie plays (a canvas of its own over the picture). */
export class MovieFrame {
	private readonly canvas = document.createElement("canvas");
	private readonly ctx: CanvasRenderingContext2D;

	constructor(parent: HTMLElement) {
		this.canvas.className = "movie-frame";
		this.canvas.hidden = true;
		parent.appendChild(this.canvas);
		const ctx = this.canvas.getContext("2d");
		if (!ctx) throw new Error("no 2D canvas");
		this.ctx = ctx;
	}

	/** Each frame: what's on screen now (null: no movie, and nothing). */
	update(card: MovieCard | null): void {
		this.canvas.hidden = card === null;
		if (!card) return;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		const w = Math.round(this.canvas.clientWidth * dpr);
		const h = Math.round(this.canvas.clientHeight * dpr);
		if (this.canvas.width !== w || this.canvas.height !== h) {
			this.canvas.width = w;
			this.canvas.height = h;
		}
		this.ctx.clearRect(0, 0, w, h);
		// (Over the game, a flash inverts what's under the canvas: the canvas blends with it.)
		this.canvas.style.mixBlendMode = card.flash ? "difference" : "normal";
		drawMovieCard(this.ctx, w, h, card, true);
	}
}
