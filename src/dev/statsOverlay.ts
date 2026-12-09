import type { App, FrameTimes } from "../app";

/** Frame-rate and timing readout, refreshed four times a second. */
export class StatsOverlay {
	private frames = 0;
	private ticks = 0;
	private simMs = 0;
	private simMax = 0;
	private renderMs = 0;
	private frameMax = 0;
	private since = performance.now();

	constructor(
		private readonly el: HTMLElement,
		private readonly app: App,
	) {
		app.onFrame = (t) => this.record(t);
	}

	private record(t: FrameTimes): void {
		this.frames++;
		this.ticks += t.ticks;
		this.simMs += t.simMs;
		if (t.ticks > 0) this.simMax = Math.max(this.simMax, t.simMs / t.ticks);
		this.renderMs += t.renderMs;
		this.frameMax = Math.max(this.frameMax, t.frameMs);
		const now = performance.now();
		if (now - this.since < 250) return;

		const secs = (now - this.since) / 1000;
		const { sim, view, settings } = this.app;
		const [p1] = sim.fighters;
		const lines = [
			`${view.backendName}  ${(this.frames / secs).toFixed(0)} fps  (slowest ${this.frameMax.toFixed(1)} ms)`,
			`sim  ${(this.simMs / Math.max(this.ticks, 1)).toFixed(2)} ms/tick  max ${this.simMax.toFixed(2)}  ${(this.ticks / secs).toFixed(0)} ticks/s`,
			`draw ${(this.renderMs / this.frames).toFixed(2)} ms/frame (CPU)`,
			`tick ${sim.tick}${settings.paused ? "  PAUSED" : ""}${settings.timeScale !== 1 ? `  ×${settings.timeScale}` : ""}`,
			`P1 ${p1.pos.x.toFixed(1)}, ${p1.pos.y.toFixed(1)}, ${p1.pos.z.toFixed(1)}  ${p1.grounded ? "ground" : "air"}`,
			`in view: ${view.fightersOnScreen(sim) ? "both" : "NO"}`,
		];
		if (this.app.replayState !== "none")
			lines.push(`replay: ${this.app.replayState}`);
		this.el.textContent = lines.join("\n");
		this.el.hidden = !settings.showStats;

		this.frames = 0;
		this.ticks = 0;
		this.simMs = 0;
		this.simMax = 0;
		this.renderMs = 0;
		this.frameMax = 0;
		this.since = now;
	}
}
