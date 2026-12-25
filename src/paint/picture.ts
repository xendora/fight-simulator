/**
 * A picture painted in code: its size, and its texels, four bytes each, the bottom row first, as a data texture has them.
 * One painted on a canvas has that in their place, the right way up, till it has to be carried anywhere (`carried`).
 */
export interface Picture {
	width: number;
	height: number;
	texels: Uint8Array | HTMLCanvasElement | OffscreenCanvas;
}

/** A picture that can be carried from one thread to another, and kept. */
export interface Carried extends Picture {
	texels: Uint8Array<ArrayBuffer>;
}

/**
 * A canvas of its own to paint on: the page's, or, away from the page, a worker's. The two are painted on alike. `read`:
 * its texels are asked for as it's painted (a worker's always are, in the end).
 */
export function brushOn(width: number, height: number, read = false): CanvasRenderingContext2D {
	const page = typeof document !== "undefined";
	const canvas = page ? document.createElement("canvas") : new OffscreenCanvas(width, height);
	canvas.width = width;
	canvas.height = height;
	return canvas.getContext("2d", { willReadFrequently: read || !page }) as CanvasRenderingContext2D;
}

/** What's been painted on a canvas. */
export function onCanvas(g: CanvasRenderingContext2D): Picture {
	return { width: g.canvas.width, height: g.canvas.height, texels: g.canvas };
}

/** The rows of a picture the other way up. */
export function flipped(texels: Uint8Array | Uint8ClampedArray, width: number): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(texels.length);
	const row = width * 4;
	for (let from = 0; from < out.length; from += row) {
		out.set(texels.subarray(from, from + row), out.length - row - from);
	}
	return out;
}

/** The same picture as bytes, whatever it was painted on. */
export function carried(p: Picture): Carried {
	if (p.texels instanceof Uint8Array) return p as Carried;
	const g = p.texels.getContext("2d") as CanvasRenderingContext2D;
	return { width: p.width, height: p.height, texels: flipped(g.getImageData(0, 0, p.width, p.height).data, p.width) };
}

/**
 * Can a canvas be painted on here, and does it say truly what's on it? (A worker's canvas is newer than workers are. And a
 * browser guarding against being told apart by its canvases may answer with noise: on the page a canvas goes straight to
 * the graphics card, unread, so there it doesn't matter.)
 */
export function canvasesTold(): boolean {
	try {
		const g = brushOn(4, 4, true);
		const colours = [0x8c3a17, 0x102f6b, 0xf3e9d2, 0x3f7d4e];
		for (const [i, c] of colours.entries()) {
			g.fillStyle = `#${c.toString(16).padStart(6, "0")}`;
			g.fillRect(i, 0, 1, 4);
		}
		const { data } = g.getImageData(0, 0, 4, 4);
		return Array.from({ length: 16 }).every((_, k) => {
			const c = colours[k % 4] as number;
			return data[k * 4] === c >> 16 && data[k * 4 + 1] === ((c >> 8) & 255) && data[k * 4 + 2] === (c & 255);
		});
	} catch {
		return false;
	}
}
