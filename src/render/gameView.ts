import * as THREE from "three/webgpu";
import { centreOffset } from "../sim/fighter";
import type { Sim } from "../sim/sim";
import { buildArena, disposeTree } from "./arenaView";
import { FightCamera } from "./fightCamera";
import { FighterView } from "./fighterView";
import { PhysicsDebugView } from "./physicsDebugView";

export interface GameViewOptions {
	/** Use the WebGL2 backend even where WebGPU is available. */
	forceWebGL?: boolean;
}

/**
 * Everything drawn on screen. It only ever reads the simulation; nothing in
 * here changes game state.
 */
export class GameView {
	readonly renderer: THREE.WebGPURenderer;
	readonly scene = new THREE.Scene();
	readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
	readonly fightCamera = new FightCamera();
	readonly physicsDebug = new PhysicsDebugView();
	private arena: THREE.Group | null = null;
	private fighters: FighterView[] = [];
	private readonly scratch = new THREE.Vector3();

	private constructor(renderer: THREE.WebGPURenderer) {
		this.renderer = renderer;
		this.scene.background = new THREE.Color(0xa9c6e8);
		this.scene.fog = new THREE.Fog(0xa9c6e8, 60, 160);

		this.scene.add(new THREE.HemisphereLight(0xdfeeff, 0x6b5a48, 1.4));
		const sun = new THREE.DirectionalLight(0xfff3e0, 2.4);
		sun.position.set(18, 30, 12);
		sun.castShadow = true;
		sun.shadow.mapSize.set(2048, 2048);
		const s = sun.shadow.camera;
		s.left = -36;
		s.right = 36;
		s.top = 36;
		s.bottom = -36;
		s.near = 1;
		s.far = 90;
		sun.shadow.bias = -0.0005;
		this.scene.add(sun);
		this.scene.add(this.physicsDebug.lines);
	}

	static async create(
		container: HTMLElement,
		options: GameViewOptions = {},
	): Promise<GameView> {
		const renderer = new THREE.WebGPURenderer({
			antialias: true,
			forceWebGL: options.forceWebGL ?? false,
		});
		renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
		renderer.shadowMap.enabled = true;
		await renderer.init();
		container.appendChild(renderer.domElement);
		const view = new GameView(renderer);
		view.resize(container.clientWidth, container.clientHeight);
		return view;
	}

	/** Which graphics API ended up in use. */
	get backendName(): "WebGPU" | "WebGL2" {
		return (this.renderer.backend as { isWebGPUBackend?: boolean })
			.isWebGPUBackend
			? "WebGPU"
			: "WebGL2";
	}

	/** Build meshes for a (new) match. */
	setSim(sim: Sim): void {
		if (this.arena) {
			this.scene.remove(this.arena);
			disposeTree(this.arena);
		}
		for (const f of this.fighters) {
			this.scene.remove(f.root);
			disposeTree(f.root);
		}
		this.arena = buildArena(sim.arena);
		this.scene.add(this.arena);
		this.fighters = sim.fighters.map((state) => new FighterView(state));
		for (const f of this.fighters) this.scene.add(f.root);
		this.fightCamera.snap();
	}

	resize(width: number, height: number): void {
		this.renderer.setSize(width, height, false);
		this.camera.aspect = width / Math.max(height, 1);
		this.camera.updateProjectionMatrix();
	}

	render(sim: Sim, alpha: number, dt: number, showPhysics: boolean): void {
		for (const [i, state] of sim.fighters.entries())
			this.fighters[i]?.update(state, alpha);
		const [a, b] = this.fighters;
		if (a && b) {
			// Feet and head of each fighter: the camera keeps all of them in frame.
			const points = this.fighters.flatMap((view, i) => {
				const p = view.root.position;
				const def = sim.fighters[i]?.def;
				const top = def ? 2 * centreOffset(def) : 1.8;
				return [
					{ x: p.x, y: p.y, z: p.z },
					{ x: p.x, y: p.y + top, z: p.z },
				];
			});
			this.fightCamera.update(
				this.camera,
				a.root.position,
				b.root.position,
				points,
				dt,
			);
		}
		this.physicsDebug.lines.visible = showPhysics;
		if (showPhysics) {
			const { vertices, colors } = sim.debugLines();
			this.physicsDebug.update(vertices, colors);
		}
		this.renderer.render(this.scene, this.camera);
	}

	/** Is every fighter's head and feet inside the frame? Used by tests and the debug readout. */
	fightersOnScreen(sim: Sim): boolean {
		this.camera.updateMatrixWorld();
		return this.fighters.every((view, i) => {
			const def = sim.fighters[i]?.def;
			if (!def) return false;
			return [0, 2 * centreOffset(def)].every((dy) => {
				const p = this.scratch
					.copy(view.root.position)
					.setY(view.root.position.y + dy)
					.project(this.camera);
				return Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && p.z < 1;
			});
		});
	}
}
