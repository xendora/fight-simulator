import type { App } from "../app";
import { isCity } from "../content/city";

export interface BenchOptions {
	/** Frames to run (one simulation tick each). */
	frames?: number;
	seed?: number;
	/**
	 * Wreck the buildings as the fight goes, far more than a fight would:
	 * the worst case for debris.
	 */
	stress?: boolean;
	/** Wait for the graphics card after every frame, to time it too (slower to run). */
	gpu?: boolean;
}

/** One measurement over the run: milliseconds, or a count. */
export interface Spread {
	mean: number;
	p95: number;
	max: number;
}

export interface BenchReport {
	backend: string;
	quality: string;
	frames: number;
	pixels: string;
	/** All the game's own work for a frame (everything below, plus the HUD and sound). */
	frame: Spread;
	sim: Spread;
	pose: Spread;
	clear: Spread;
	world: Spread;
	draw: Spread;
	/** The graphics card's time for a frame (only with `gpu`). */
	gpu: Spread | null;
	drawCalls: Spread;
	triangles: Spread;
	debris: Spread;
	/** The slowest frames: when, how long, and what was loose. */
	slowest: { tick: number; ms: number; sim: number; draw: number; debris: number }[];
}

function spread(values: number[]): Spread {
	if (values.length === 0) return { mean: 0, p95: 0, max: 0 };
	const sorted = values.slice().sort((a, b) => a - b);
	const round = (v: number) => Math.round(v * 100) / 100;
	return {
		mean: round(values.reduce((a, b) => a + b, 0) / values.length),
		p95: round(sorted[Math.floor(sorted.length * 0.95)] ?? 0),
		max: round(sorted[sorted.length - 1] ?? 0),
	};
}

/** The part of the renderer that counts frames (three.js keeps it to itself). */
interface Frames {
	_nodes?: { nodeFrame?: { frameId: number; update(): void } };
}

/**
 * Start a new frame as three.js's own animation loop does. Work it does once a
 * frame (the sun's shadow map, a post-processing pass) waits for the frame
 * count to move on; frames run by hand would otherwise skip it most of the
 * time and come out cheaper than they are.
 */
export function nextFrame(renderer: App["view"]["renderer"]): void {
	const frame = (renderer as unknown as Frames)._nodes?.nodeFrame;
	if (!frame)
		throw new Error("bench: three.js no longer has renderer._nodes.nodeFrame; see nextFrame in src/dev/bench.ts");
	frame.update();
	(renderer.info as { frame: number }).frame = frame.frameId;
	// (The counts are only cleared here: three.js's loop would clear them while the graphics card is waited for.)
	renderer.info.reset();
}

/**
 * Run a fight between two AIs on a clock of our own (a steady 60 frames a
 * second, however fast the machine gets through them) and report where the
 * time goes. The same seed gives the same fight, so runs can be compared.
 *
 * Takes over the game while it runs; it goes back to the title after.
 */
export async function runBench(app: App, options: BenchOptions = {}): Promise<BenchReport> {
	const frames = options.frames ?? 1800;
	const view = app.view;
	const renderer = view.renderer;
	renderer.setAnimationLoop(null);
	const autoReset = renderer.info.autoReset;
	renderer.info.autoReset = false;
	await app.toTitle(options.seed ?? 1);

	const cols = {
		frame: [] as number[],
		sim: [] as number[],
		pose: [] as number[],
		clear: [] as number[],
		world: [] as number[],
		draw: [] as number[],
		gpu: [] as number[],
		drawCalls: [] as number[],
		triangles: [] as number[],
		debris: [] as number[],
	};
	const rows: BenchReport["slowest"] = [];
	let simMs = 0;
	const before = app.onFrame;
	app.onFrame = (t) => {
		simMs = t.simMs;
	};

	const device = (renderer.backend as { device?: GPUDevice }).device;
	let now = 1000;
	try {
		// A few frames first, so nothing is measured while it's still being built.
		for (let i = 0; i < 20; i++) {
			now += 1000 / 60;
			nextFrame(renderer);
			app.frame(now);
		}
		for (let i = 0; i < frames; i++) {
			if (app.busy) {
				// The next fight is being built: wait for it.
				await new Promise((r) => setTimeout(r, 0));
				i--;
				continue;
			}
			now += 1000 / 60;
			const sim = app.sim;
			if (options.stress && sim.destruction && isCity(sim.arena) && i % 45 === 0) {
				// Punch a hole in the next building's wall, low down, flinging the pieces into the street.
				const d = sim.destruction;
				const pick = d.def(Math.floor(sim.rng.next() * d.count));
				const out = { x: -pick.center.x, y: 2, z: -pick.center.z };
				d.smash({ ...pick.center, y: Math.min(pick.center.y, 3) }, out, 16, sim.rng);
			}
			nextFrame(renderer);
			const t0 = performance.now();
			app.frame(now);
			const ms = performance.now() - t0;
			if (options.gpu) {
				const g0 = performance.now();
				if (device) await device.queue.onSubmittedWorkDone();
				else (renderer.getContext() as unknown as WebGL2RenderingContext).finish();
				cols.gpu.push(performance.now() - g0);
			}
			const info = renderer.info.render;
			const debris = app.sim.destruction?.looseCount ?? 0;
			cols.frame.push(ms);
			cols.sim.push(simMs);
			cols.pose.push(view.times.pose);
			cols.clear.push(view.times.clear);
			cols.world.push(view.times.world);
			cols.draw.push(view.times.draw);
			cols.drawCalls.push(info.drawCalls);
			cols.triangles.push(info.triangles);
			cols.debris.push(debris);
			rows.push({ tick: app.sim.tick, ms, sim: simMs, draw: view.times.draw, debris });
			// Let the page breathe now and then, and a restart between fights finish.
			if (i % 120 === 119) await new Promise((r) => setTimeout(r, 0));
		}
	} finally {
		renderer.info.autoReset = autoReset;
		app.onFrame = before;
		await app.toTitle();
		app.start();
	}

	const canvas = renderer.domElement;
	const round = (v: number) => Math.round(v * 100) / 100;
	return {
		backend: view.backendName,
		quality: view.quality.name,
		frames,
		pixels: `${canvas.width}×${canvas.height}`,
		frame: spread(cols.frame),
		sim: spread(cols.sim),
		pose: spread(cols.pose),
		clear: spread(cols.clear),
		world: spread(cols.world),
		draw: spread(cols.draw),
		gpu: options.gpu ? spread(cols.gpu) : null,
		drawCalls: spread(cols.drawCalls),
		triangles: spread(cols.triangles),
		debris: spread(cols.debris),
		slowest: rows
			.sort((a, b) => b.ms - a.ms)
			.slice(0, 8)
			.map((r) => ({ ...r, ms: round(r.ms), sim: round(r.sim), draw: round(r.draw) })),
	};
}

/** The report as a few lines of text. */
export function benchText(r: BenchReport): string {
	const row = (name: string, s: Spread, unit = "ms") =>
		`${name.padEnd(10)} ${String(s.mean).padStart(8)} ${String(s.p95).padStart(8)} ${String(s.max).padStart(8)}  ${unit}`;
	const lines = [
		`${r.backend}, ${r.quality} quality, ${r.pixels}, ${r.frames} frames`,
		`${"".padEnd(10)} ${"mean".padStart(8)} ${"95%".padStart(8)} ${"worst".padStart(8)}`,
		row("frame", r.frame),
		row("  sim", r.sim),
		row("  pose", r.pose),
		row("  clear", r.clear),
		row("  world", r.world),
		row("  draw", r.draw),
	];
	if (r.gpu) lines.push(row("gpu", r.gpu));
	lines.push(row("draw calls", r.drawCalls, ""), row("triangles", r.triangles, ""), row("debris", r.debris, ""));
	lines.push("slowest frames:");
	for (const s of r.slowest) {
		lines.push(`  tick ${s.tick}: ${s.ms} ms (sim ${s.sim}, draw ${s.draw}), ${s.debris} loose`);
	}
	return lines.join("\n");
}
