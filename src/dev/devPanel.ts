import GUI from "lil-gui";
import type { App } from "../app";
import { OPPONENTS } from "../app";
import { DIFFICULTIES } from "../content/ai";
import { addPoseEditor } from "./poseEditor";

type Tunable =
	| "runSpeed"
	| "groundAccel"
	| "airAccel"
	| "jumpHeight"
	| "gravity"
	| "jumpCharge"
	| "turnRate"
	| "power"
	| "weight";

const RANGES: Record<Tunable, [number, number, number]> = {
	runSpeed: [1, 25, 0.5],
	groundAccel: [5, 200, 5],
	airAccel: [0, 100, 1],
	jumpHeight: [0.5, 12, 0.25],
	gravity: [5, 80, 1],
	jumpCharge: [0.1, 4, 0.05],
	turnRate: [1, 40, 1],
	power: [0.5, 2, 0.05],
	weight: [0.5, 2, 0.05],
};

/** Tuning sliders and match controls. Toggle with the backquote key. */
export function createDevPanel(app: App): GUI {
	const gui = new GUI({ title: "Dev panel ( ` )" });
	const s = app.settings;

	const match = gui.addFolder("Match");
	match.add(s, "opponent", OPPONENTS).name("Opponent (6 AI, 1–5 dummy)").listen();
	match.add(s, "difficulty", DIFFICULTIES).name("AI level (7–9)").listen();
	match.add(s, "watch").name("Watch AI vs AI (0)").listen();
	match.add(s, "refillHealth").name("Refill health").listen();
	match.add(s, "paused").name("Pause (P)").listen();
	match.add({ step: () => app.stepOnce() }, "step").name("Step one tick (N)");
	match.add(s, "timeScale", 0.05, 2, 0.05).name("Game speed").listen();
	match.add({ restart: () => void app.restart() }, "restart").name("Restart (R)");
	match.add({ replay: () => void app.replayFromStart() }, "replay").name("Replay from start");

	const debug = gui.addFolder("Debug");
	debug.add(s, "showHitboxes").name("Hitboxes (H)").listen();
	debug.add(s, "showPhysics").name("Physics shapes").listen();
	debug.add(s, "showStats").name("Stats").listen();

	for (const def of app.fighterDefs) {
		const tune = gui.addFolder(`Tuning: ${def.name}`);
		for (const key of Object.keys(RANGES) as Tunable[]) {
			const [min, max, step] = RANGES[key];
			tune.add(def, key, min, max, step);
		}
		tune.close();
	}
	addPoseEditor(gui, app);
	return gui;
}
