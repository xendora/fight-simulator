/**
 * How big everything written is, on the menus and over the fight, and the bars with it (Options, then Accessibility):
 * up to half as big again. It's the page's own zoom, on what's in front of the picture and nothing else, so a menu at
 * that size is laid out as it is in a smaller window, which it has to fit in any case.
 *
 * So in `style.css`, whatever goes by the window goes by what's left of it at this size: `--vw` and `--vh`, not `vw`
 * and `vh`, and the page's own `short-…`, `thin-…`, `wide-…`, `large` and `tall` (it's higher than it's wide) classes,
 * not `@media` (`tests/size.test.ts`).
 */
export const SIZE = {
	/** With the slider all the way up, as many times as big as ever. */
	most: 1.5,
	/** The smallest window that everything fits (px): made bigger, nothing's ever left with less room than this. */
	room: [640, 360],
	/** What `style.css` asks of the window: no higher than so many pixels, no wider, and at least so wide. */
	short: [680, 590, 560, 500, 400],
	thin: [480, 720, 900],
	wide: [800, 1160],
	/** Bigger than so many times what it was, everything on the screen in a fight is short of room, however big the window. */
	large: 1.25,
} as const;

/** What the slider says it is, from its place (0 to 1). */
export const sizeAt = (setting: number): number => 1 + setting * (SIZE.most - 1);

/** What it comes to in a window this size: as big as was asked for, or as there's room for. */
export function sizeIn(setting: number, width: number, height: number): number {
	const room = Math.min(width / SIZE.room[0], height / SIZE.room[1]);
	return Math.max(1, Math.min(sizeAt(setting), room));
}

let now = 1;
let fitted = "";

/** How big everything written is just now (1: as ever). */
export const pageSize = (): number => now;

/** Set it, for a window this size (every frame: nothing's done unless one of them has changed). */
export function fitPage(setting: number, width = window.innerWidth, height = window.innerHeight): void {
	const key = `${setting}:${width}:${height}`;
	if (key === fitted || width <= 0 || height <= 0) return;
	fitted = key;
	now = sizeIn(setting, width, height);
	const [w, h] = [width / now, height / now];
	const page = document.documentElement;
	page.style.setProperty("--size", String(now));
	page.style.setProperty("--vw", `${w / 100}px`);
	page.style.setProperty("--vh", `${h / 100}px`);
	for (const n of SIZE.short) page.classList.toggle(`short-${n}`, h <= n);
	for (const n of SIZE.thin) page.classList.toggle(`thin-${n}`, w <= n);
	for (const n of SIZE.wide) page.classList.toggle(`wide-${n}`, w >= n);
	page.classList.toggle("large", now > SIZE.large);
	page.classList.toggle("tall", h > w);
}
