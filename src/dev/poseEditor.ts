import type GUI from "lil-gui";
import { forgetLibraries } from "../anim/library";
import { MOVE_ANIMS, sampleKeys } from "../anim/moveAnims";
import { clonePose, lerpPose, POSE_NUM_KEYS, POSE_VEC_KEYS, type Pose, poseToCode } from "../anim/pose";
import { POSE_NAMES, POSES, type PoseName } from "../anim/poses";
import type { App } from "../app";
import { MOVES, type MoveId, totalFrames } from "../content/moves";

const NUM_RANGE: Record<string, [number, number]> = {
	lift: [-1.2, 0.6],
};

/**
 * Dev tool for writing poses in code without guessing: pick a pose, drag the
 * sliders and watch player 1 take it, then copy the result as TypeScript and
 * paste it into src/anim/poses.ts. Sliders edit the pose library live, so
 * moves that use the pose change straight away. (It's shown as it's written,
 * for everybody; in a fight each hero has it as they carry themselves: see
 * src/anim/library.ts.)
 */
export function addPoseEditor(gui: GUI, app: App): void {
	const folder = gui.addFolder("Pose editor");
	folder.close();
	const state = {
		show: false,
		pose: "guard" as PoseName,
		move: "jab" as MoveId,
		frame: 0,
		previewMove: false,
		copy: () => {
			const code = `${state.pose}: ${poseToCode(POSES[state.pose])},`;
			console.log(code);
			void navigator.clipboard?.writeText(code).catch(() => {});
		},
	};
	const preview = clonePose(POSES.guard);
	const edited = () => {
		forgetLibraries();
		apply();
	};

	const apply = () => {
		const animator = app.view.fighters[0]?.animator;
		if (!animator) return;
		if (!state.show) {
			animator.override = null;
		} else if (state.previewMove) {
			const s = sampleKeys(MOVE_ANIMS[state.move], state.frame);
			lerpPose(preview, POSES[s.a], POSES[s.b], s.t);
			animator.override = preview;
		} else {
			animator.override = POSES[state.pose];
		}
	};

	folder
		.add(state, "show")
		.name("Show on player 1")
		.onChange(() => {
			if (state.show) app.settings.paused = true;
			apply();
		});
	folder
		.add(state, "pose", POSE_NAMES)
		.name("Pose")
		.onChange(() => {
			state.previewMove = false;
			rebuild();
			apply();
		});
	folder.add(state, "copy").name("Copy pose as code");
	const moveFolder = folder.addFolder("Preview a move");
	moveFolder.add(state, "previewMove").name("Preview").onChange(apply);
	moveFolder
		.add(state, "move", Object.keys(MOVES))
		.name("Move")
		.onChange(() => {
			frameCtl.max(totalFrames(MOVES[state.move]));
			apply();
		});
	const frameCtl = moveFolder.add(state, "frame", 0, totalFrames(MOVES.jab), 1).name("Frame").onChange(apply);

	const fields = folder.addFolder("Fields");
	const rebuild = () => {
		for (const c of [...fields.controllersRecursive()]) c.destroy();
		for (const f of [...fields.foldersRecursive()]) f.destroy();
		const p: Pose = POSES[state.pose];
		for (const k of POSE_NUM_KEYS) {
			const [min, max] = NUM_RANGE[k] ?? [-360, 360];
			fields.add(p, k, min, max, k === "lift" ? 0.01 : 1).onChange(edited);
		}
		for (const k of POSE_VEC_KEYS) {
			const sub = fields.addFolder(k);
			sub.close();
			const v = p[k];
			const proxy = { x: v[0], y: v[1], z: v[2] };
			for (const [i, axis] of (["x", "y", "z"] as const).entries()) {
				sub.add(proxy, axis, -1.5, 2.8, 0.01).onChange((n: number) => {
					v[i] = n;
					edited();
				});
			}
		}
	};
	rebuild();
}
