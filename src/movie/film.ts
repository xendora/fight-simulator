import type { App } from "../app";
import { type FilmSound, renderFilmSound } from "../audio/movieSound";
import { MOVIE, type Scene } from "../content/scenes";
import type { GameView } from "../render/gameView";
import { nextFrame } from "../render/nextFrame";
import { NOTHING_SAVED } from "../render/optimiser";
import { QUALITIES } from "../render/quality";
import { drawMovieCard, movieCard } from "../ui/movieFrame";
import { type Mp4Audio, type Mp4Sample, muxMp4 } from "./mp4";

/** A film's sound: told to start writing it down (with the film's clock), and asked for what it wrote once the picture's done. */
export interface FilmRecording {
	begin(clock: () => number): void;
	end(seconds: number): FilmSound | null;
}

export interface FilmOptions {
	/** The picture's size in pixels (even numbers). Default 1920 by 800: the movie's own shape, no bars needed. */
	width?: number;
	height?: number;
	/** Frames a second. */
	fps?: number;
	/** Bits a second the encoder aims for. */
	bitrate?: number;
	/** Told how far along it is, 0 to 1 (a guess, until the knockout comes). */
	onProgress?: (done: number) => void;
	/** Stops it (the promise is rejected). */
	signal?: AbortSignal;
	/** Its sound, written down as it's made (without it, no sound). */
	sound?: FilmRecording;
}

/** A film's sound track: AAC, at this rate. */
const AUDIO = { codec: "mp4a.40.2", sampleRate: 48_000, channels: 2, bitrate: 192_000, frame: 1024 } as const;

/** Encode a rendered sound to AAC, as MP4 samples (null: this browser can't). */
async function encodeSound(buffer: AudioBuffer): Promise<Mp4Audio | null> {
	if (typeof AudioEncoder === "undefined") return null;
	const config: AudioEncoderConfig = {
		codec: AUDIO.codec,
		sampleRate: AUDIO.sampleRate,
		numberOfChannels: AUDIO.channels,
		bitrate: AUDIO.bitrate,
	};
	const ok = await AudioEncoder.isConfigSupported(config).catch(() => null);
	if (!ok?.supported) return null;
	const samples: Mp4Sample[] = [];
	let asc: Uint8Array | null = null;
	let failed: Error | null = null;
	const encoder = new AudioEncoder({
		output: (chunk, meta) => {
			const desc = meta?.decoderConfig?.description;
			if (desc && !asc) asc = copyBytes(desc);
			const data = new Uint8Array(chunk.byteLength);
			chunk.copyTo(data);
			samples.push({ data, duration: AUDIO.frame, key: true });
		},
		error: (e) => {
			failed = e instanceof Error ? e : new Error(String(e));
		},
	});
	encoder.configure(config);
	const step = AUDIO.sampleRate;
	const left = buffer.getChannelData(0);
	const right = buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1));
	for (let at = 0; at < buffer.length; at += step) {
		const n = Math.min(step, buffer.length - at);
		const planar = new Float32Array(n * 2);
		planar.set(left.subarray(at, at + n), 0);
		planar.set(right.subarray(at, at + n), n);
		const data = new AudioData({
			format: "f32-planar",
			sampleRate: AUDIO.sampleRate,
			numberOfFrames: n,
			numberOfChannels: 2,
			timestamp: Math.round((at / AUDIO.sampleRate) * 1e6),
			data: planar,
		});
		encoder.encode(data);
		data.close();
		while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 1));
	}
	await encoder.flush();
	encoder.close();
	if (failed) throw failed;
	if (!asc) return null;
	return { sampleRate: AUDIO.sampleRate, channels: AUDIO.channels, config: asc, samples };
}

/** H.264 profiles to try, best first: High, Main, Baseline (level 5.1, then 4.0). */
const CODECS = ["avc1.640033", "avc1.640028", "avc1.4d0033", "avc1.4d0028", "avc1.42e033", "avc1.42e028"];

/** A key frame every so many seconds (somewhere to start from, for a player skipping about). */
const KEY_EVERY = 2;

/** The file counts time in 90 kHz ticks, as video often does. */
const TIMESCALE = 90_000;

/** A copy of the bytes of a buffer, or of a view of one. */
function copyBytes(b: AllowSharedBufferSource): Uint8Array {
	if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength).slice();
	return new Uint8Array(b).slice();
}

/** Can this browser make a film (it has an H.264 encoder)? */
export function canFilm(): boolean {
	return typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";
}

/**
 * A film's picture, encoded as it's drawn: H.264 at its size, a frame at a
 * time, and then, with its sound, the MP4 file (`file`).
 */
export class Pictures {
	private readonly samples: Mp4Sample[] = [];
	private avcC: Uint8Array | null = null;
	private failed: Error | null = null;
	private readonly encoder: VideoEncoder;
	/** Frames sent so far. */
	count = 0;

	private constructor(
		readonly width: number,
		readonly height: number,
		readonly fps: number,
		config: VideoEncoderConfig,
	) {
		this.encoder = new VideoEncoder({
			output: (chunk, meta) => {
				const desc = meta?.decoderConfig?.description;
				if (desc && !this.avcC) this.avcC = copyBytes(desc);
				const data = new Uint8Array(chunk.byteLength);
				chunk.copyTo(data);
				this.samples.push({ data, duration: Math.round(TIMESCALE / fps), key: chunk.type === "key" });
			},
			error: (e) => {
				this.failed = e instanceof Error ? e : new Error(String(e));
			},
		});
		this.encoder.configure(config);
	}

	/** An encoder for a film this size, with the best H.264 profile this browser has for it. */
	static async open(width: number, height: number, fps: number, bitrate: number): Promise<Pictures> {
		if (!canFilm()) throw new Error("This browser can't encode video (it has no WebCodecs).");
		const config: VideoEncoderConfig = { codec: "", width, height, bitrate, framerate: fps, avc: { format: "avc" } };
		for (const codec of CODECS) {
			const ok = await VideoEncoder.isConfigSupported({ ...config, codec }).catch(() => null);
			if (ok?.supported) return new Pictures(width, height, fps, { ...config, codec });
		}
		throw new Error("This browser has no H.264 encoder for a film this size.");
	}

	/** What's drawn on this canvas, as the next frame. (Waits, if the encoder's behind, for it to catch up.) */
	async add(canvas: HTMLCanvasElement): Promise<void> {
		if (this.failed) throw this.failed;
		const i = this.count++;
		const picture = new VideoFrame(canvas, {
			timestamp: Math.round((i * 1e6) / this.fps),
			duration: Math.round(1e6 / this.fps),
		});
		this.encoder.encode(picture, { keyFrame: i % (KEY_EVERY * this.fps) === 0 });
		picture.close();
		while (this.encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
	}

	/** How long the film is so far (seconds). */
	get seconds(): number {
		return this.count / this.fps;
	}

	/**
	 * Every frame in: the film. Its sound, written down as it was made (see
	 * `FilmRecording`), is rendered offline and encoded with it.
	 */
	async file(written: FilmSound | null): Promise<Blob> {
		await this.encoder.flush();
		if (this.failed) throw this.failed;
		if (!this.avcC) throw new Error("the encoder gave no decoder configuration");
		const audio = written ? await encodeSound(await renderFilmSound(written, AUDIO.sampleRate)) : null;
		const video = {
			width: this.width,
			height: this.height,
			timescale: TIMESCALE,
			avcC: this.avcC,
			samples: this.samples,
		};
		const bytes = muxMp4(video, audio ?? undefined);
		return new Blob([bytes.buffer as ArrayBuffer], { type: "video/mp4" });
	}

	close(): void {
		if (this.encoder.state !== "closed") this.encoder.close();
	}
}

/**
 * Hold the view at a film's size: drawn at high quality, a pixel a pixel,
 * whatever the page's size, with the game's own loop stopped. Returns what
 * puts it back as it was (all but the loop, which the caller starts again).
 */
export function holdView(view: GameView, width: number, height: number): () => void {
	const renderer = view.renderer;
	const { quality, saving } = view;
	const page = { w: renderer.domElement.clientWidth, h: renderer.domElement.clientHeight };
	renderer.setAnimationLoop(null);
	view.setQuality(QUALITIES.high);
	view.saving = NOTHING_SAVED;
	renderer.setPixelRatio(1);
	view.heldSize = true;
	view.resize(width, height, true);
	return () => {
		view.heldSize = false;
		view.setQuality(quality);
		view.saving = saving;
		view.resize(page.w, page.h, true);
	};
}

/** A film's frame: a canvas at its size, for the game's picture with what's written over it. */
export function frameCanvas(width: number, height: number): CanvasRenderingContext2D {
	const frame = document.createElement("canvas");
	frame.width = width;
	frame.height = height;
	const ctx = frame.getContext("2d", { alpha: false });
	if (!ctx) throw new Error("no 2D canvas");
	return ctx;
}

/**
 * Make a film of a scene: play it from the start on a clock of its own (one
 * frame every 1/fps seconds, however long each takes to draw), draw each
 * frame at the film's size with its titles over it, and encode them with
 * the browser's H.264 encoder into an MP4 file. Being made on its own clock,
 * it plays smoothly whatever the machine; the fight is the same one that's
 * watched, frame for frame. Its sound is written down as it's made and
 * rendered offline afterwards (see `FilmOptions.sound`), so every blow is
 * heard on the frame it lands.
 *
 * It takes over the game while it runs, and goes back to the title after.
 */
export async function film(app: App, scene: Scene, options: FilmOptions = {}): Promise<Blob> {
	const width = options.width ?? 1920;
	const height = options.height ?? 800;
	const fps = options.fps ?? 30;
	const pictures = await Pictures.open(width, height, fps, options.bitrate ?? 16_000_000);
	// Each frame is the game's picture with the titles drawn over it.
	const ctx = frameCanvas(width, height);
	const view = app.view;
	const renderer = view.renderer;
	const putBack = holdView(view, width, height);
	try {
		await app.startMovie(scene);
		let frameAt = 0;
		options.sound?.begin(() => frameAt);
		const movie = app.movie;
		if (!movie) throw new Error("the movie didn't start");
		// (The length is only known once the knockout comes: until then, a guess at it.)
		const guess = scene.beats.length * 3.2 + 8;
		let now = 1000;
		for (let i = 0; ; i++) {
			if (options.signal?.aborted) throw new DOMException("Stopped", "AbortError");
			if (app.busy) {
				await new Promise((r) => setTimeout(r, 0));
				i--;
				continue;
			}
			now += 1000 / fps;
			frameAt = i / fps;
			nextFrame(renderer);
			app.frame(now);
			ctx.drawImage(renderer.domElement, 0, 0, width, height);
			const card = movieCard(app);
			if (card) drawMovieCard(ctx, width, height, card, false);
			// (Don't run ahead of the encoder; and let the page breathe.)
			await pictures.add(ctx.canvas);
			if (i % 10 === 0) {
				const end =
					movie.koAt !== null && movie.endAfter !== null
						? movie.koAt + movie.endAfter + MOVIE.endFor + 0.1
						: Math.max(guess, movie.seconds + 10);
				options.onProgress?.(Math.min(0.99, movie.seconds / end));
				await new Promise((r) => setTimeout(r, 0));
			}
			if (movie.over) break;
		}
		// The sound: every sound of the film played again offline at its time, and encoded.
		const made = await pictures.file(options.sound?.end(pictures.seconds) ?? null);
		options.onProgress?.(1);
		return made;
	} finally {
		options.sound?.end(0);
		pictures.close();
		putBack();
		await app.toTitle();
		app.start();
	}
}
