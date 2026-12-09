import * as THREE from "three/webgpu";
import { Clearance } from "../anim/clearance";
import { isCity } from "../content/city";
import { activeHitbox } from "../sim/combat";
import type { SimEvent } from "../sim/events";
import { centreOffset } from "../sim/fighter";
import type { Sim } from "../sim/sim";
import { buildArena, disposeTree } from "./arenaView";
import { CityView } from "./cityView";
import { Effects } from "./effects";
import { FightCamera } from "./fightCamera";
import { FighterView } from "./fighterView";
import { PhysicsDebugView } from "./physicsDebugView";
import { PropView } from "./propView";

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
	readonly effects = new Effects();
	/** Wireframe spheres showing strikes' active hitboxes. */
	private readonly hitboxes: THREE.Mesh[] = [];
	private arena: THREE.Group | null = null;
	/** One view per fighter, in sim order. */
	fighters: FighterView[] = [];
	private clearance: Clearance | null = null;
	private city: CityView | null = null;
	private props: PropView | null = null;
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
		this.scene.add(this.effects.group);
		const hbMat = new THREE.MeshBasicMaterial({
			color: 0xff2040,
			wireframe: true,
			depthTest: false,
			transparent: true,
		});
		for (let i = 0; i < 2; i++) {
			const m = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), hbMat);
			m.renderOrder = 11;
			m.visible = false;
			this.hitboxes.push(m);
			this.scene.add(m);
		}
	}

	static async create(container: HTMLElement, options: GameViewOptions = {}): Promise<GameView> {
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

	/**
	 * Draw every kind of effect once, off the clock, so the first punch of
	 * the fight doesn't stall while shaders compile.
	 */
	async warmUp(): Promise<void> {
		this.effects.warmUp(this.fightCamera.target);
		for (const m of this.hitboxes) m.visible = true;
		await this.renderer.compileAsync(this.scene, this.camera);
		this.renderer.render(this.scene, this.camera);
		this.effects.clear();
		for (const m of this.hitboxes) m.visible = false;
	}

	/** Which graphics API ended up in use. */
	get backendName(): "WebGPU" | "WebGL2" {
		return (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? "WebGPU" : "WebGL2";
	}

	/** World reactions to simulation events: dents in cars. */
	handleWorld(events: readonly SimEvent[]): void {
		for (const e of events) if (e.type === "propHit") this.props?.dent(e.prop, e.point, e.strength);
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
		this.city = isCity(sim.arena) && sim.destruction ? new CityView(sim.arena, sim.destruction) : null;
		this.arena = this.city ? this.city.group : buildArena(sim.arena);
		this.props = sim.props ? new PropView(sim.props) : null;
		if (this.props) this.arena.add(this.props.group);
		this.scene.add(this.arena);
		this.fighters = sim.fighters.map((state) => new FighterView(state));
		this.clearance = new Clearance(sim.arena, sim.destruction ?? undefined, sim.props ?? undefined);
		for (const f of this.fighters) this.scene.add(f.root);
		this.fightCamera.snap();
		this.effects.clear();
	}

	resize(width: number, height: number): void {
		this.renderer.setSize(width, height, false);
		this.camera.aspect = width / Math.max(height, 1);
		this.camera.updateProjectionMatrix();
	}

	/**
	 * @param dt game seconds this frame (0 while paused): drives animation and effects
	 * @param realDt wall-clock seconds: drives the camera, so it still settles while paused
	 */
	render(sim: Sim, alpha: number, dt: number, realDt: number, showPhysics: boolean, showHitboxes = false): void {
		for (const [i, state] of sim.fighters.entries()) this.fighters[i]?.update(state, alpha, dt);
		// A held fighter is drawn in the grabber's hands.
		for (const [i, state] of sim.fighters.entries()) {
			// (Not in a throw: its path already puts them over the grabber's hip.)
			const finish = state.action.finish;
			const held = state.action.kind === "held" && finish !== "throw";
			const grabber = held ? (this.fighters[1 - i] ?? null) : null;
			this.fighters[i]?.attachTo(grabber, dt, finish === "legSmash" ? "ankle" : "chest");
		}
		// Last: no part of anyone is ever drawn inside the floor, a wall or a block.
		if (this.clearance) for (const f of this.fighters) f.keepClear(this.clearance);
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
			this.fightCamera.update(this.camera, a.root.position, b.root.position, points, realDt);
		}
		// Each fighter's chest: a building in the way of either fades out.
		const chests = this.fighters.map((f) => ({
			x: f.root.position.x,
			y: f.root.position.y + 1.2,
			z: f.root.position.z,
		}));
		this.city?.update(alpha, this.camera, chests, realDt);
		this.props?.update(alpha, dt);
		this.effects.update(dt, this.camera);
		for (const [i, f] of sim.fighters.entries()) {
			const mesh = this.hitboxes[i] as THREE.Mesh;
			const hb = showHitboxes ? activeHitbox(f) : null;
			mesh.visible = hb !== null;
			if (hb) {
				mesh.position.set(hb.center.x, hb.center.y, hb.center.z);
				mesh.scale.setScalar(hb.radius);
			}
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
