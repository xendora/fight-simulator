import type { App } from "../app";
import { type FilmSound, renderFilmSound } from "../audio/movieSound";
import { MOVIE, type Scene } from "../content/scenes";
import { nextFrame } from "../dev/bench";
import { QUALITIES } from "../render/quality";
import { drawMovieCard, movieCard } from "../ui/movieFrame";
import { type Mp4Audio, type Mp4Sample, muxMp4 } from "./mp4";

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
	/**
	 * Its sound: told to start writing it down (with the film's clock), and
	 * asked for what it wrote once the picture's done. Without it, no sound.
	 */
	sound?: { begin(clock: () => number): void; end(seconds: number): FilmSound | null };
}

/** The film's sound track: AAC, at this rate. */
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
	if (!canFilm()) throw new Error("This browser can't encode video (it has no WebCodecs).");
	const width = options.width ?? 1920;
	const height = options.height ?? 800;
	const fps = options.fps ?? 30;
	const config: VideoEncoderConfig = {
		codec: "",
		width,
		height,
		bitrate: options.bitrate ?? 16_000_000,
		framerate: fps,
		avc: { format: "avc" },
	};
	let codec: string | null = null;
	for (const c of CODECS) {
		const ok = await VideoEncoder.isConfigSupported({ ...config, codec: c }).catch(() => null);
		if (ok?.supported) {
			codec = c;
			break;
		}
	}
	if (!codec) throw new Error("This browser has no H.264 encoder for a film this size.");

	const view = app.view;
	const renderer = view.renderer;
	const quality = view.quality;
	const pixelRatio = renderer.getPixelRatio();
	const page = { w: view.renderer.domElement.clientWidth, h: view.renderer.domElement.clientHeight };
	renderer.setAnimationLoop(null);

	const samples: Mp4Sample[] = [];
	let avcC: Uint8Array | null = null;
	let failed: Error | null = null;
	// (Timestamps are in microseconds; the file counts in 90 kHz ticks, as video often does.)
	const timescale = 90_000;
	const encoder = new VideoEncoder({
		output: (chunk, meta) => {
			const desc = meta?.decoderConfig?.description;
			if (desc && !avcC) avcC = copyBytes(desc);
			const data = new Uint8Array(chunk.byteLength);
			chunk.copyTo(data);
			samples.push({ data, duration: Math.round(timescale / fps), key: chunk.type === "key" });
		},
		error: (e) => {
			failed = e instanceof Error ? e : new Error(String(e));
		},
	});
	encoder.configure({ ...config, codec });

	// Each frame is the game's picture with the titles drawn over it.
	const frame = document.createElement("canvas");
	frame.width = width;
	frame.height = height;
	const ctx = frame.getContext("2d", { alpha: false });
	if (!ctx) throw new Error("no 2D canvas");

	try {
		view.setQuality(QUALITIES.high);
		renderer.setPixelRatio(1);
		view.heldSize = true;
		view.resize(width, height, true);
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
			if (failed) throw failed;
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
			const picture = new VideoFrame(frame, {
				timestamp: Math.round((i * 1e6) / fps),
				duration: Math.round(1e6 / fps),
			});
			encoder.encode(picture, { keyFrame: i % (KEY_EVERY * fps) === 0 });
			picture.close();
			// (Don't run ahead of the encoder; and let the page breathe.)
			while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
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
		await encoder.flush();
		if (failed) throw failed;
		if (!avcC) throw new Error("the encoder gave no decoder configuration");
		// The sound: every sound of the film played again offline at its time, and encoded.
		const seconds = samples.length / fps;
		const written = options.sound?.end(seconds) ?? null;
		const audio = written ? await encodeSound(await renderFilmSound(written, AUDIO.sampleRate)) : null;
		options.onProgress?.(1);
		const bytes = muxMp4({ width, height, timescale, avcC, samples }, audio ?? undefined);
		return new Blob([bytes.buffer as ArrayBuffer], { type: "video/mp4" });
	} finally {
		options.sound?.end(0);
		if (encoder.state !== "closed") encoder.close();
		view.heldSize = false;
		renderer.setPixelRatio(pixelRatio);
		view.setQuality(quality);
		view.resize(page.w, page.h, true);
		await app.toTitle();
		app.start();
	}
}
