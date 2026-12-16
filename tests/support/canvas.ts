/** Some textures are painted on a page's canvas. This gives Node a do-nothing one, for tests that build what wears them. */
export function standInCanvas(): void {
	const g = new Proxy({}, { get: () => () => ({ addColorStop: () => {} }), set: () => true });
	(globalThis as { document?: unknown }).document = {
		createElement: () => ({ width: 0, height: 0, getContext: () => g }),
	};
}
