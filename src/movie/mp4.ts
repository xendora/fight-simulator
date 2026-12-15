/**
 * The smallest MP4 file that holds an H.264 video track and an AAC sound
 * track: what the browser's own encoders (WebCodecs) give, put in the boxes
 * a player looks for. Each track's samples go in one chunk in `mdat`, with
 * the index (`moov`) after it. Plays in browsers, QuickTime and the rest.
 */

/** One encoded frame: its bytes (length-prefixed NAL units, as the encoder gives them with `avc.format: "avc"`). */
export interface Mp4Sample {
	data: Uint8Array;
	/** How long it shows, in the file's `timescale`. */
	duration: number;
	/** A key frame (a place a player can start from). */
	key: boolean;
}

export interface Mp4Video {
	width: number;
	height: number;
	/** Ticks a second that `Mp4Sample.duration` is counted in. */
	timescale: number;
	/** The decoder's configuration (`avcC`): the encoder's `decoderConfig.description`. */
	avcC: Uint8Array;
	samples: readonly Mp4Sample[];
}

class Writer {
	private bytes = new Uint8Array(1 << 16);
	length = 0;

	private room(n: number): void {
		if (this.length + n <= this.bytes.length) return;
		let size = this.bytes.length;
		while (size < this.length + n) size *= 2;
		const grown = new Uint8Array(size);
		grown.set(this.bytes.subarray(0, this.length));
		this.bytes = grown;
	}

	u8(v: number): void {
		this.room(1);
		this.bytes[this.length++] = v & 0xff;
	}

	u16(v: number): void {
		this.u8(v >>> 8);
		this.u8(v);
	}

	u32(v: number): void {
		this.u16(v >>> 16);
		this.u16(v);
	}

	text(s: string): void {
		for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i));
	}

	zeros(n: number): void {
		for (let i = 0; i < n; i++) this.u8(0);
	}

	data(b: Uint8Array): void {
		this.room(b.length);
		this.bytes.set(b, this.length);
		this.length += b.length;
	}

	/** A box: its size and type, then whatever `body` writes. */
	box(type: string, body: () => void): void {
		const at = this.length;
		this.u32(0);
		this.text(type);
		body();
		const size = this.length - at;
		this.bytes[at] = size >>> 24;
		this.bytes[at + 1] = (size >>> 16) & 0xff;
		this.bytes[at + 2] = (size >>> 8) & 0xff;
		this.bytes[at + 3] = size & 0xff;
	}

	/** A "full box": a box with a version and flags. */
	full(type: string, version: number, flags: number, body: () => void): void {
		this.box(type, () => {
			this.u32(((version & 0xff) << 24) | (flags & 0xffffff));
			body();
		});
	}

	done(): Uint8Array {
		return this.bytes.slice(0, this.length);
	}
}

/** The identity matrix, as MP4 headers write it. */
function matrix(w: Writer): void {
	for (const v of [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000]) w.u32(v);
}

/** An AAC sound track to go with the picture. */
export interface Mp4Audio {
	sampleRate: number;
	channels: number;
	/** The decoder's configuration (the AudioSpecificConfig): the encoder's `decoderConfig.description`. */
	config: Uint8Array;
	/** Encoded frames; `duration` in samples (1024 a frame, for AAC). */
	samples: readonly Mp4Sample[];
}

/** One track's part of the file: its kind, its clock, and where its frames start in `mdat`. */
interface Track {
	id: number;
	kind: "vide" | "soun";
	timescale: number;
	samples: readonly Mp4Sample[];
	chunk: number;
	/** In the movie's own timescale. */
	duration: number;
	entry: () => void;
}

/**
 * Put an H.264 track (and an AAC one, if given) in an MP4 file. The frames
 * of each track go in one chunk in `mdat`, with the index (`moov`) after it.
 */
export function muxMp4(video: Mp4Video, audio?: Mp4Audio): Uint8Array {
	const { width, height } = video;
	const timescale = video.timescale;
	const sum = (samples: readonly Mp4Sample[], f: (s: Mp4Sample) => number) => samples.reduce((n, s) => n + f(s), 0);
	const media = sum(video.samples, (s) => s.data.length) + (audio ? sum(audio.samples, (s) => s.data.length) : 0);
	const w = new Writer();
	w.box("ftyp", () => {
		w.text("isom");
		w.u32(0x200);
		for (const brand of ["isom", "iso2", "avc1", "mp41"]) w.text(brand);
	});
	// The frames, one track after the other (a chunk each): their starts are what the index points at.
	if (media + 8 > 0xffffffff) throw new Error("mp4: too big for one mdat");
	w.u32(media + 8);
	w.text("mdat");
	const tracks: Track[] = [];
	const videoChunk = w.length;
	for (const s of video.samples) w.data(s.data);
	const videoLength = sum(video.samples, (s) => s.duration);
	tracks.push({
		id: 1,
		kind: "vide",
		timescale,
		samples: video.samples,
		chunk: videoChunk,
		duration: videoLength,
		entry: () =>
			w.box("avc1", () => {
				w.zeros(6);
				w.u16(1);
				w.zeros(16);
				w.u16(width);
				w.u16(height);
				w.u32(0x00480000);
				w.u32(0x00480000);
				w.u32(0);
				w.u16(1);
				w.zeros(32);
				w.u16(0x0018);
				w.u16(0xffff);
				w.box("avcC", () => w.data(video.avcC));
			}),
	});
	if (audio) {
		const audioChunk = w.length;
		for (const s of audio.samples) w.data(s.data);
		const length = sum(audio.samples, (s) => s.duration);
		tracks.push({
			id: 2,
			kind: "soun",
			timescale: audio.sampleRate,
			samples: audio.samples,
			chunk: audioChunk,
			duration: Math.round((length / audio.sampleRate) * timescale),
			entry: () =>
				w.box("mp4a", () => {
					w.zeros(6);
					w.u16(1);
					w.zeros(8);
					w.u16(audio.channels);
					w.u16(16);
					w.u16(0);
					w.u16(0);
					w.u32(audio.sampleRate << 16);
					w.full("esds", 0, 0, () => esds(w, audio.config));
				}),
		});
	}
	const longest = Math.max(...tracks.map((t) => t.duration));
	w.box("moov", () => {
		w.full("mvhd", 0, 0, () => {
			w.u32(0);
			w.u32(0);
			w.u32(timescale);
			w.u32(longest);
			w.u32(0x00010000);
			w.u16(0x0100);
			w.zeros(10);
			matrix(w);
			w.zeros(24);
			w.u32(tracks.length + 1);
		});
		for (const t of tracks) trak(w, t, t.kind === "vide" ? { width, height } : null);
	});
	return w.done();
}

/** The elementary stream descriptor for AAC: what kind of stream, and the decoder's configuration. */
function esds(w: Writer, config: Uint8Array): void {
	const desc = (tag: number, length: number) => {
		w.u8(tag);
		// (The length in four bytes of seven bits each, as players expect.)
		w.u8(0x80 | ((length >> 21) & 0x7f));
		w.u8(0x80 | ((length >> 14) & 0x7f));
		w.u8(0x80 | ((length >> 7) & 0x7f));
		w.u8(length & 0x7f);
	};
	const decoderSpecific = 5 + config.length;
	const decoderConfig = 13 + decoderSpecific;
	const sl = 5 + 1;
	desc(0x03, 3 + 5 + decoderConfig + sl);
	w.u16(2);
	w.u8(0);
	desc(0x04, decoderConfig);
	// (MPEG-4 audio, an audio stream.)
	w.u8(0x40);
	w.u8(0x15);
	w.u8(0);
	w.u16(0);
	w.u32(0);
	w.u32(0);
	desc(0x05, config.length);
	w.data(config);
	desc(0x06, 1);
	w.u8(0x02);
}

/** One track's header and index. */
function trak(w: Writer, t: Track, size: { width: number; height: number } | null): void {
	const { samples } = t;
	const mediaLength = samples.reduce((n, s) => n + s.duration, 0);
	w.box("trak", () => {
		// (Enabled, in the movie, in the preview.)
		w.full("tkhd", 0, 3, () => {
			w.u32(0);
			w.u32(0);
			w.u32(t.id);
			w.u32(0);
			w.u32(t.duration);
			w.zeros(8);
			w.u16(0);
			w.u16(0);
			w.u16(size ? 0 : 0x0100);
			w.u16(0);
			matrix(w);
			w.u32((size?.width ?? 0) << 16);
			w.u32((size?.height ?? 0) << 16);
		});
		w.box("mdia", () => {
			w.full("mdhd", 0, 0, () => {
				w.u32(0);
				w.u32(0);
				w.u32(t.timescale);
				w.u32(mediaLength);
				// ("und": no language.)
				w.u16(0x55c4);
				w.u16(0);
			});
			w.full("hdlr", 0, 0, () => {
				w.u32(0);
				w.text(t.kind);
				w.zeros(12);
				w.text(t.kind === "vide" ? "VideoHandler" : "SoundHandler");
				w.u8(0);
			});
			w.box("minf", () => {
				if (t.kind === "vide") w.full("vmhd", 0, 1, () => w.zeros(8));
				else w.full("smhd", 0, 0, () => w.zeros(4));
				w.box("dinf", () => {
					w.full("dref", 0, 0, () => {
						w.u32(1);
						w.full("url ", 0, 1, () => undefined);
					});
				});
				w.box("stbl", () => {
					w.full("stsd", 0, 0, () => {
						w.u32(1);
						t.entry();
					});
					// How long each frame lasts, in runs of the same length.
					const runs: [number, number][] = [];
					for (const s of samples) {
						const last = runs[runs.length - 1];
						if (last && last[1] === s.duration) last[0]++;
						else runs.push([1, s.duration]);
					}
					w.full("stts", 0, 0, () => {
						w.u32(runs.length);
						for (const [count, delta] of runs) {
							w.u32(count);
							w.u32(delta);
						}
					});
					// (Every sound frame can be started from: only the picture lists its key frames.)
					if (t.kind === "vide") {
						const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
						w.full("stss", 0, 0, () => {
							w.u32(keys.length);
							for (const k of keys) w.u32(k);
						});
					}
					w.full("stsc", 0, 0, () => {
						w.u32(1);
						w.u32(1);
						w.u32(samples.length);
						w.u32(1);
					});
					w.full("stsz", 0, 0, () => {
						w.u32(0);
						w.u32(samples.length);
						for (const s of samples) w.u32(s.data.length);
					});
					w.full("stco", 0, 0, () => {
						w.u32(1);
						w.u32(t.chunk);
					});
				});
			});
		});
	});
}

/** The boxes in an MP4 file, as a tree of their types (for checking one). */
export interface Mp4Box {
	type: string;
	size: number;
	children?: Mp4Box[];
}

const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "dinf", "stbl"]);

/** Read the box tree of an MP4 file (the container boxes opened up). */
export function readBoxes(bytes: Uint8Array, from = 0, to = bytes.length): Mp4Box[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const out: Mp4Box[] = [];
	let at = from;
	while (at + 8 <= to) {
		const size = view.getUint32(at);
		const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
		if (size < 8 || at + size > to) throw new Error(`mp4: bad box ${type} at ${at}`);
		out.push(CONTAINERS.has(type) ? { type, size, children: readBoxes(bytes, at + 8, at + size) } : { type, size });
		at += size;
	}
	if (at !== to) throw new Error("mp4: boxes don't fill the file");
	return out;
}
