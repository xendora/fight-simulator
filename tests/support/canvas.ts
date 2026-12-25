/** Some textures are painted on a page's canvas. This gives Node a do-nothing one, for tests that build what wears them. */
export function standInCanvas(): void {
	// (Read back, a stand-in canvas is blank: pixels of the size asked for, all zero.)
	const blank = (_x: number, _y: number, w: number, h: number) => ({
		data: new Uint8ClampedArray(Math.max(0, w * h * 4)),
		width: w,
		height: h,
	});
	// (New ones to paint on are the same.)
	const own: Record<string | symbol, unknown> = {
		getImageData: blank,
		createImageData: (w: number, h: number) => blank(0, 0, w, h),
	};
	(globalThis as { document?: unknown }).document = {
		createElement: () => {
			const canvas = { width: 0, height: 0, getContext: () => g };
			const g = new Proxy(
				{},
				{
					get: (_t, key) => (key === "canvas" ? canvas : (own[key] ?? (() => ({ addColorStop: () => {} })))),
					set: () => true,
				},
			);
			return canvas;
		},
	};
}
