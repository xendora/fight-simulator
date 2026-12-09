import GUI from "lil-gui";
import type { App } from "../app";
import type { FighterDef } from "../content/fighters";

type Tunable =
	| "runSpeed"
	| "groundAccel"
	| "airAccel"
	| "jumpHeight"
	| "gravity"
	| "jumpCut"
	| "turnRate";

/** Tuning sliders and match controls. Toggle with the backquote key. */
export function createDevPanel(app: App): GUI {
	const gui = new GUI({ title: "Dev panel ( ` )" });
	const s = app.settings;

	const match = gui.addFolder("Match");
	match.add(s, "paused").name("Pause (P)").listen();
	match.add({ step: () => app.stepOnce() }, "step").name("Step one tick (N)");
	match.add(s, "timeScale", 0.05, 2, 0.05).name("Game speed").listen();
	match.add(s, "opponent", ["bot", "idle"]).name("Opponent").listen();
	match.add({ restart: () => void app.restart() }, "restart").name("Restart");
	match
		.add({ replay: () => void app.replayFromStart() }, "replay")
		.name("Replay from start");

	const debug = gui.addFolder("Debug");
	debug.add(s, "showPhysics").name("Physics shapes").listen();
	debug.add(s, "showStats").name("Stats").listen();

	// Both fighters share the placeholder stats for now, so one set of sliders drives both.
	const tune = gui.addFolder("Fighter tuning (both)");
	const proxy: Pick<FighterDef, Tunable> = { ...app.fighterDefs[0] };
	const ranges: Record<Tunable, [number, number, number]> = {
		runSpeed: [1, 25, 0.5],
		groundAccel: [5, 200, 5],
		airAccel: [0, 100, 1],
		jumpHeight: [0.5, 12, 0.25],
		gravity: [5, 80, 1],
		jumpCut: [0, 1, 0.05],
		turnRate: [1, 40, 1],
	};
	for (const key of Object.keys(ranges) as Tunable[]) {
		const [min, max, step] = ranges[key];
		tune.add(proxy, key, min, max, step).onChange((v: number) => {
			for (const def of app.fighterDefs) def[key] = v;
		});
	}
	tune.close();
	return gui;
}
