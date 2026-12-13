/**
 * An impact frame: for the biggest blows, speed lines burst from where the
 * blow landed out to the edges of the screen for a fraction of a second,
 * like a comic panel. Plain HTML and CSS over the game. (Lines only, at the
 * edges, and brief: no full-screen flashing.)
 */
export class ImpactFrame {
	private timer = 0;

	constructor(private readonly el: HTMLElement) {
		// Uneven wedges, so the lines look hand-drawn rather than ruled.
		const stops: string[] = [];
		let a = 0;
		while (a < 360) {
			const gap = 2 + Math.random() * 7;
			const line = 0.5 + Math.random() * 1.6;
			stops.push(`transparent ${a}deg ${a + gap}deg`, `var(--ink) ${a + gap}deg ${Math.min(360, a + gap + line)}deg`);
			a += gap + line;
		}
		el.style.setProperty("--lines", stops.join(", "));
	}

	/**
	 * @param x, y where on screen the blow landed (0..1 from the top left)
	 * @param strength 0..1: stronger blows draw the lines further in and hold them longer
	 */
	show(x: number, y: number, strength: number): void {
		const el = this.el;
		el.style.setProperty("--x", `${(x * 100).toFixed(1)}%`);
		el.style.setProperty("--y", `${(y * 100).toFixed(1)}%`);
		el.style.setProperty("--clear", `${(34 - 14 * strength).toFixed(0)}%`);
		el.style.setProperty("--hold", `${(0.16 + 0.14 * strength).toFixed(2)}s`);
		el.classList.remove("go");
		void el.offsetWidth;
		el.classList.add("go");
		this.timer++;
	}

	/** How many impact frames have been shown (for tests). */
	get count(): number {
		return this.timer;
	}
}
