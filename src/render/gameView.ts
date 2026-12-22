import * as THREE from "three/webgpu";
import { Blood } from "../anim/blood";
import { Clearance } from "../anim/clearance";
import { groundKeeps, indoorGround } from "../anim/floorDamage";
import { TERRAIN, Terrain } from "../anim/terrain";
import { WallDents } from "../anim/wallDents";
import { type CityDef, isCity } from "../content/city";
import { strengthOf } from "../content/damage";
import { type FighterDef, fighterHeight, KNOCKOUT_SMEAR, type Smear } from "../content/fighters";
import { PLUMMET } from "../content/grabs";
import { BLOW_LIGHT, HEAT } from "../content/heat";
import { MOVES, type MoveId } from "../content/moves";
import { PROP_SPECS } from "../content/props";
import type { Show } from "../content/scenes";
import { heatOver } from "../heat";
import { activeHitbox, dashing } from "../sim/combat";
import type { Crowd } from "../sim/crowd";
import type { SimEvent } from "../sim/events";
import { centreOffset, forwardOf } from "../sim/fighter";
import type { PropBox } from "../sim/props";
import type { Sim } from "../sim/sim";
import type { Vec3 } from "../sim/vec";
import { HIT_SLOWMO } from "../slowmo";
import { buildArena, disposeTree } from "./arenaView";
import { Blades } from "./blades";
import { BloodView } from "./bloodView";
import { BlowLight } from "./blowLight";
import { glassTextures } from "./carModel";
import { CityView } from "./cityView";
import { type CrowdFrame, CrowdView } from "./crowdView";
import { Debris } from "./debris";
import { type Blocker, blockedAlong, Director } from "./director";
import { Effects, showWeight } from "./effects";
import { EJECTA, Ejecta } from "./ejecta";
import { CHASE, FightCamera, type Obstacle } from "./fightCamera";
import { FighterView } from "./fighterView";
import { FloorImpacts } from "./floorImpacts";
import { Grade } from "./grade";
import { setRim } from "./heroRig";
import { type Blow, driven, heft, IMPACTS, Impact, NOT_BLOWS } from "./impact";
import { type LightName, lightNamed, look, muted } from "./look";
import { INKS } from "./outline";
import { PhysicsDebugView } from "./physicsDebugView";
import { PropView } from "./propView";
import { QUALITIES, type Quality } from "./quality";
import { Shockwaves } from "./shockwave";
import { fogNode, Sky } from "./sky";
import { Trails } from "./trails";
import { spall } from "./wallView";
import { Rain, StreetLamps, WEATHER, weatherOf } from "./weather";

export interface GameViewOptions {
	/** Use the WebGL2 backend even where WebGPU is available. */
	forceWebGL?: boolean;
	quality?: Quality;
}

/** No fighters: what the city is told to keep in view when it's to cut nothing open. */
const NOBODY: readonly Vec3[] = [];

/** Someone dashing leaves air and dust behind them this often (metres). */
const RUSH_EVERY = 0.5;

/**
 * Everything drawn on screen. It only ever reads the simulation; nothing in
 * here changes game state.
 */
export class GameView {
	readonly renderer: THREE.WebGPURenderer;
	readonly scene = new THREE.Scene();
	readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
	readonly fightCamera = new FightCamera();
	/** A movie's camera (see director.ts), in place of the fight's while `directing`. */
	readonly director = new Director();
	directing = false;
	/** What in the street the director keeps in front of or looks over (cars, crates, bystanders), this frame. */
	private readonly blockers: Blocker[] = [];
	private readonly heads = [new THREE.Vector3(), new THREE.Vector3()];
	private readonly fists = [new THREE.Vector3(), new THREE.Vector3()];
	private readonly gazes = [new THREE.Vector3(), new THREE.Vector3()];
	private blockerCount = 0;
	/** Which fighter the camera behind the player stays with (the player's: the first, except in cinematic mode). */
	follow: 0 | 1 = 0;
	readonly physicsDebug = new PhysicsDebugView();
	readonly effects = new Effects();
	/** The smear of a hard-thrown fist or foot. */
	private readonly trails = new Trails(2);
	/** The blades a movie puts in their hands, and what else it has seen on them (see `Show`). */
	readonly blades = new Blades();
	private shown: Required<Show> | null = null;
	/** No wounds drawn on them (see `Scene.unmarked`). */
	unmarked = false;
	/** Stones jump round an aura: seconds till they next do. */
	private hopIn = 0;
	/** Thunderclaps' shockwaves (pooled, like the rest). */
	private readonly shockwaves = new Shockwaves();
	/** Wireframe spheres showing strikes' active hitboxes. */
	private readonly hitboxes: THREE.Mesh[] = [];
	private arena: THREE.Group | null = null;
	/** One view per fighter, in sim order. */
	fighters: FighterView[] = [];
	private clearance: Clearance | null = null;
	/** Scratch lists for the camera: where the solid props are, and which of them could hide a fighter. */
	private readonly propBoxes: PropBox[] = [];
	private readonly cameraObstacles: Obstacle[] = [];
	private city: CityView | null = null;
	private props: PropView | null = null;
	/** Every city (or plain) drawn so far, by name: going back to one only puts it back as it was. */
	private readonly places = new Map<string, Place>();
	/** The light it's all seen in (null: the look's own), and what there is to change it by. */
	private lit: LightName | null = null;
	private readonly fill: THREE.HemisphereLight;
	private fog: ReturnType<typeof fogNode> = null;
	/** Blood spilled this fight: drops in the air, stains on the ground. */
	private readonly blood = new Blood();
	private readonly bloodView = new BloodView(this.blood);
	/** The bits that fly off whatever breaks. */
	private readonly debris = new Debris();
	/** How a heavy blow is shown: the colour knocked out of the picture, and the body let go of and away (see impact.ts). */
	readonly impact = new Impact();
	/** Heavy blows may do that (the player can turn it off: see `DevSettings.flashes`). */
	flashes = true;
	/** How hot the fight is (0..1): what a blow does to the street under it grows with it (see HEAT, and `stir`). */
	heat = 0;
	/** The light a blow throws on the ground late in a fight (in a look that has it). */
	private readonly blowLight = look().blowLight ? new BlowLight() : null;
	/** Falling rain, shown when the light has it. */
	private readonly rain = new Rain();
	/** The light the street lamps nearest the fight throw on it (in a look with a blow's light: by night). */
	private readonly streetLamps = look().blowLight ? new StreetLamps() : null;
	/** The light's lamps, wet and rain (see `setLight`). */
	private weather = weatherOf(look());
	private readonly debrisColor = new THREE.Color();
	/** The height of what each fighter last stood on (blood from a blow in mid-air falls to it). */
	private readonly stoodOn = [0, 0];
	/** The city's ground, which impacts dig craters into (flat again each fight). */
	private terrain: Terrain | null = null;
	/** The boundary walls' dents (a city's walls only). */
	private walls: WallDents | null = null;
	/** Where each fighter last scraped the ground while sliding across it (null: not sliding), and last sprayed grit off it. */
	private readonly scraped: ({ x: number; z: number } | null)[] = [null, null];
	private readonly sprayed: ({ x: number; z: number } | null)[] = [null, null];
	/** Where each fighter dashing in last left dust and air behind them (null: not dashing). */
	private readonly rushed: ({ x: number; z: number } | null)[] = [null, null];
	/** What broken ground throws out (grit, stones, pieces of paving, earth), into `debris`. */
	private readonly ejecta = new Ejecta(
		this.debris,
		(x, z, out) => this.city?.ground?.colorAt(x, z, out) ?? out.setHex(muted(0x8a8580)),
		(x, z) => this.terrain?.heightAt(x, z) ?? 0,
	);
	/** What the fight does to the floors indoors, on the ground storey and upstairs (see floorImpacts.ts). */
	private readonly floors = new FloorImpacts(this.debris);
	/** The people in the street (in the city), and their drawing. */
	private crowd: Crowd | null = null;
	private readonly crowdView = new CrowdView();
	/** Shown over the opponent's head while a building hides them (see `mark`). */
	private readonly marker = new THREE.Mesh(
		new THREE.OctahedronGeometry(0.2).scale(1, 1.5, 1),
		new THREE.MeshBasicMaterial({
			color: 0xffffff,
			depthTest: false,
			depthWrite: false,
			transparent: true,
			opacity: 0.9,
		}),
	);
	private markerShown = 0;
	private markerTime = 0;
	/** Every hero drawn so far, by name. */
	private readonly heroes = new Map<string, FighterView>();
	private readonly scratch = new THREE.Vector3();
	/** Where the last frame's drawing time went, in milliseconds (for the benchmark). */
	readonly times = { pose: 0, clear: 0, world: 0, draw: 0 };
	quality: Quality = QUALITIES.high;
	private readonly sun: THREE.DirectionalLight;
	/** The sky dome and its light (in a look that has one), and the grade the picture goes through (likewise). */
	private sky: Sky | null = null;
	private grade: Grade | null = null;
	private width = 0;
	private height = 0;

	private constructor(renderer: THREE.WebGPURenderer) {
		this.renderer = renderer;
		const lk = look();
		this.scene.background = new THREE.Color(lk.sky.horizon);
		this.scene.fog = new THREE.Fog(lk.sky.horizon, lk.fog.near, lk.fog.far);

		this.fill = new THREE.HemisphereLight(lk.fill.sky, lk.fill.ground, lk.fill.intensity);
		this.scene.add(this.fill);
		const sun = new THREE.DirectionalLight(lk.sun.color, lk.sun.intensity);
		sun.position.set(...lk.sun.from);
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
		this.sun = sun;
		setRim(lk.rim.strength);
		if (this.blowLight) this.scene.add(this.blowLight.light);
		if (this.streetLamps) this.scene.add(...this.streetLamps.lights);
		this.scene.add(this.rain.mesh);
		this.scene.add(this.physicsDebug.lines);
		this.scene.add(this.effects.group, this.shockwaves.group, this.trails.group, this.blades.group);
		this.scene.add(this.crowdView.group);
		this.marker.name = "opponent marker";
		this.marker.renderOrder = 999;
		this.marker.visible = false;
		this.scene.add(this.marker);
		this.scene.add(this.bloodView.group);
		this.scene.add(this.debris.mesh);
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
		renderer.shadowMap.enabled = true;
		const lk = look();
		renderer.toneMapping =
			lk.toneMapping === "aces"
				? THREE.ACESFilmicToneMapping
				: lk.toneMapping === "agx"
					? THREE.AgXToneMapping
					: THREE.NoToneMapping;
		renderer.toneMappingExposure = lk.exposure;
		await renderer.init();
		container.appendChild(renderer.domElement);
		const view = new GameView(renderer);
		if (lk.environment > 0) {
			// The sky, and everything physically based lit by it (built once, here).
			const sky = new Sky(lk);
			view.sky = sky;
			view.scene.add(sky.mesh);
			view.scene.environment = sky.environment(renderer);
			view.scene.environmentIntensity = lk.environment;
		}
		const haze = fogNode(lk);
		view.fog = haze;
		if (haze) view.scene.fogNode = haze.node;
		if (lk.grade) view.grade = new Grade(renderer, view.scene, view.camera, lk.grade);
		view.setQuality(options.quality ?? QUALITIES.high);
		view.resize(container.clientWidth, container.clientHeight);
		return view;
	}

	/**
	 * Draw everything a fight can show once, off the clock, so its shaders
	 * are compiled before the fight and not at the first punch (or the first
	 * time the camera turns to a car). Normally whatever is out of the
	 * camera's sight is skipped, so for this one frame nothing is.
	 */
	async warmUp(sim: Sim): Promise<void> {
		this.render(sim, 1, 0, 0, false);
		this.effects.warmUp(this.fightCamera.target);
		this.effects.update(0, this.camera);
		this.shockwaves.showExtras(true);
		this.blades.showExtras(true);
		this.trails.showExtras(
			true,
			new THREE.Vector3(this.fightCamera.target.x, this.fightCamera.target.y, this.fightCamera.target.z),
		);
		for (const f of this.fighters) f.showExtras(true);
		this.props?.showExtras(true);
		this.city?.ground?.showExtras(true);
		this.city?.wallView?.showExtras(true);
		this.crowdView.showExtras(true);
		this.rain.warm(true);
		for (const m of this.hitboxes) m.visible = true;
		this.marker.visible = true;
		const culled: THREE.Object3D[] = [];
		this.scene.traverse((o) => {
			if (!o.frustumCulled) return;
			o.frustumCulled = false;
			culled.push(o);
		});
		await this.renderer.compileAsync(this.scene, this.camera);
		// (Cracked and shattered car glass: on the card now, not at the first car hit.)
		for (const t of glassTextures()) this.renderer.initTexture(t);
		// (Through the grade too, both ways: the scene drawn into its own target needs its own pipelines.)
		this.renderer.render(this.scene, this.camera);
		this.grade?.warm();
		// The graphics card works through all of that in its own time: shaders are compiled and linked as
		// it gets to them. Wait until it has, so the fight's first frame doesn't (several seconds on a slow
		// renderer). Reading a pixel back comes after everything sent before it.
		const done = new THREE.RenderTarget(1, 1);
		this.renderer.setRenderTarget(done);
		this.renderer.clear();
		this.renderer.setRenderTarget(null);
		await this.renderer.readRenderTargetPixelsAsync(done, 0, 0, 1, 1);
		done.dispose();
		for (const o of culled) o.frustumCulled = true;
		this.effects.clear();
		this.trails.clear();
		this.shockwaves.showExtras(false);
		this.blades.showExtras(false);
		this.trails.showExtras(false);
		for (const f of this.fighters) f.showExtras(false);
		this.props?.showExtras(false);
		this.city?.ground?.showExtras(false);
		this.city?.wallView?.showExtras(false);
		this.crowdView.showExtras(false);
		this.rain.warm(false);
		for (const m of this.hitboxes) m.visible = false;
		this.marker.visible = false;
	}

	/**
	 * How many shader programs have been built. It shouldn't grow once a fight
	 * is on: each new one is a stall (the browser tests check).
	 */
	get shaderPrograms(): number {
		return (this.renderer.info.memory as { programs?: number }).programs ?? 0;
	}

	/** What the people in the street are doing: how many are walking, running, flying and lying down (for tests). */
	get crowdMoods(): Record<string, number> {
		const moods: Record<string, number> = { walk: 0, flee: 0, fly: 0, down: 0, held: 0, dead: 0 };
		for (const p of this.crowd?.people ?? []) moods[p.mood] = (moods[p.mood] ?? 0) + 1;
		return moods;
	}

	/** How much blood is about, how deep the ground has been dug, and how often a blow has lit it up (for tests). */
	get mess(): {
		drops: number;
		stains: number;
		craters: number;
		deepest: number;
		wallDents: number;
		debris: number;
		banners: number;
		flares: number;
		wounds: number[];
	} {
		let deepest = 0;
		for (const h of this.terrain?.heights ?? []) if (h < deepest) deepest = h;
		return {
			drops: this.blood.dropCount,
			stains: this.blood.stainCount,
			craters: this.terrain?.craters.length ?? 0,
			deepest,
			wallDents: this.walls?.made ?? 0,
			debris: this.debris.count,
			banners: this.crowdView.bannersUp,
			flares: this.blowLight?.flare.count ?? 0,
			wounds: this.fighters.map((f) => f.rig.woundCount),
		};
	}

	/** How many building chunks aren't drawn whole and in place (for tests). */
	get displacedChunks(): number {
		return this.city?.displaced() ?? 0;
	}

	/** Which graphics API ended up in use. */
	get backendName(): "WebGPU" | "WebGL2" {
		return (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? "WebGPU" : "WebGL2";
	}

	/** World reactions to simulation events: dents in cars, and the camera pushing in on big hits. */
	handleWorld(events: readonly SimEvent[], sim: Sim): void {
		if (this.directing) this.director.handle(events);
		this.dig(events, sim);
		this.stir(events, sim);
		this.scatter(events, sim);
		this.shockwaves.handle(events);
		const steel = this.blades.crossed;
		for (const e of events) {
			// (Blades out, what meets is steel.)
			if (steel && (e.type === "clash" || e.type === "parry" || e.type === "block"))
				this.effects.steel(e.point, e.strength);
			// Every blow that hurts draws blood, by how much it hurt, and leaves its mark on them.
			if (e.type === "hit" && e.damage > 0) {
				const victim = sim.fighters[e.victim];
				const hit = victim.lastHit;
				this.blood.spill(e.point, hit?.dirX ?? 0, hit?.dirZ ?? 0, e.damage, this.stoodOn[e.victim] ?? 0);
				this.fighters[e.victim]?.injure(victim, e.damage, !this.unmarked);
			}
			// A bystander killed: blood thrown up as they land, and the pool they lie in.
			if (e.type === "bystanderDown") {
				this.blood.spill({ x: e.point.x, y: e.point.y + 0.3, z: e.point.z }, 0, 0, 60, e.point.y);
				this.blood.pool(e.point.x, e.point.z, e.point.y);
			}
			if (e.type === "propHit") this.props?.dent(e.prop, e.point, e.strength);
			else if (e.type === "hit" && (e.damage > 0 || e.move === "superHurl")) {
				// In at them by how heavy it was (an ordinary blow not at all), and held there with them until it
				// lets them go (see `letGo`).
				const weight = showWeight(e.move, e.strength);
				// (The last blow of a string is one of the big ones, if there's any weight in it: see `HIT_SLOWMO`.)
				const last = e.ender === true && e.combo >= HIT_SLOWMO.finisherFrom && weight >= 0.7;
				const { vel, lastHit } = sim.fighters[e.victim];
				this.impact.landed({
					victim: e.victim,
					weight: last ? Math.max(weight, IMPACTS.fight.from) : weight,
					move: e.move,
					by: e.attacker,
					at: e.point,
					...driven(e.move, vel, { x: lastHit?.dirX ?? 0, z: lastHit?.dirZ ?? 0 }),
					last,
					counter: e.counter,
				});
				const heavy = heft(weight);
				if (heavy <= 0) continue;
				this.fightCamera.punch(heavy);
				if (weight >= 0.7) this.grade?.blowLanded(weight);
				// (The lens jolts with it: harder for a counter.)
				this.grade?.jolted(heavy * (e.counter ? 0.9 : 0.7));
			} else if (e.type === "ko") {
				this.impact.landed({ victim: e.victim, weight: 1, move: "ko", ko: true });
			} else if (e.type === "guardBreak") {
				this.fightCamera.punch(0.5);
				this.grade?.jolted(0.5);
			} else if (e.type === "parry") {
				// (A light one turned aside is part of the exchange. A heavy one stops it.)
				const turned = 0.5 * heft(e.strength);
				this.fightCamera.punch(0.1 + turned);
				this.grade?.jolted(0.1 + turned);
			} else if (e.type === "clash") {
				// Two heavy ones meeting are held, and let go of, as a heavy blow landing is.
				const [a, b] = sim.fighters;
				const apart = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) || 1;
				const way = { x: (b.pos.x - a.pos.x) / apart, y: 0, z: (b.pos.z - a.pos.z) / apart };
				this.impact.landed({ victim: 0, weight: e.strength, move: "clash", by: 0, at: e.point, way });
				const heavy = heft(e.strength);
				if (heavy <= 0) continue;
				this.fightCamera.punch(heavy);
				this.grade?.jolted(heavy * 0.7);
			} else if (e.type === "smash" && e.chunks > 0) {
				this.fightCamera.punch(0.15 + 0.25 * e.strength);
				this.grade?.jolted(0.25 + Math.min(0.5, e.chunks * 0.05));
			} else if (e.type === "collapse" && e.landed && e.strength >= 0.3) {
				this.fightCamera.punch(0.3 * e.strength);
				this.grade?.jolted(0.5 * e.strength);
			} else if (e.type === "stompImpact") {
				this.fightCamera.punch(0.5 + 0.5 * e.power);
				this.grade?.jolted(0.3 + 0.5 * e.power);
			} else if (e.type === "clap") {
				this.fightCamera.punch(0.4 + 0.6 * e.power);
				this.grade?.jolted(0.4 + 0.6 * e.power);
			} else if (e.type === "explosion") this.grade?.jolted(0.9);
		}
	}

	private readonly way: Vec3 = { x: 0, y: 0, z: 0 };

	/** A heavy blow's freeze over: the camera is knocked along the way they go. */
	private letGo(sim: Sim, realDt: number): void {
		const impact = this.impact;
		impact.flashes = this.flashes;
		impact.style = this.directing ? this.director.cutting.impacts : IMPACTS.fight;
		const before = impact.moments;
		const blow = impact.update(realDt, (who) => sim.fighters[who].hitStop > 0);
		// (The smear of the limb that threw it has had its moment: held there in the freeze, it would cover what landed.)
		if (impact.moments > before) this.trails.clear();
		if (!blow) return;
		const { vel, lastHit } = sim.fighters[blow.victim];
		const way = this.way;
		// (As they're sent: flat out for one flung at 12 m/s. Not sent anywhere, a little the way it struck.)
		const k = 1 / Math.max(12, Math.hypot(vel.x, vel.y, vel.z));
		way.x = vel.x * k || (lastHit?.dirX ?? 0) * 0.35;
		way.y = vel.y * k;
		way.z = vel.z * k || (lastHit?.dirZ ?? 0) * 0.35;
		this.fightCamera.knock(heft(blow.weight), way);
	}

	/** The comic look, which has no grade, in a movie's duel: the picture inverted for a moment (`drawMovieCard` does it). */
	get inverted(): boolean {
		return !this.grade && this.impact.negative;
	}

	/**
	 * The colours that smear off a blow: those of whoever landed it, but for a knockout's own. Two that met: each
	 * one's on the side they drove the other to.
	 */
	private smearOf(blow: Readonly<Blow>, sim: Sim): Smear {
		if (blow.ko || blow.by === undefined) return KNOCKOUT_SMEAR;
		const theirs = sim.fighters[blow.by].def.look.smear;
		return blow.move === "clash"
			? { ...theirs, back: sim.fighters[1 - blow.by]?.def.look.smear.on ?? theirs.back }
			: theirs;
	}

	/** What a heavy blow is doing to the picture. Call it with the camera where it's going to be: it's all round where it landed. */
	private struck(sim: Sim): void {
		const grade = this.grade;
		if (!grade) return;
		const { drained, whole, negative, blow } = this.impact;
		if (drained <= 0 || !blow) {
			grade.struck(null);
			return;
		}
		// (A negative is a flash: the light blows throw on the ground waits a while for its next.)
		if (negative) this.blowLight?.flare.darkened();
		const at = blow.at ?? this.between();
		const camera = this.camera;
		camera.updateMatrixWorld();
		const far = Math.max(0.5, this.scratch.set(at.x, at.y, at.z).distanceTo(camera.position));
		const metre = 1 / (2 * far * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
		const { x, y } = this.toScreen(at);
		// (The way it went, as it's seen: straight at the camera or away from it, across will do.)
		const way = blow.way;
		const on = way
			? this.scratch.set(at.x + way.x * 0.5, at.y + way.y * 0.5, at.z + way.z * 0.5).project(camera)
			: null;
		const wayX = on ? ((on.x + 1) / 2 - x) * camera.aspect : 1;
		const wayY = on ? (1 - on.y) / 2 - y : 0;
		const long = Math.hypot(wayX, wayY);
		const across = long > 0.004;
		grade.struck({
			x,
			y,
			metre,
			wayX: across ? wayX / long : 1,
			wayY: across ? wayY / long : 0,
			reach: blow.reach ?? 1,
			colours: this.smearOf(blow, sim),
			drained,
			whole,
			negative,
		});
	}

	/** Between the two of them, at chest height: where a blow that doesn't say where it landed is taken to have. */
	private between(): Vec3 {
		const [a, b] = this.fighters;
		const p = a?.root.position ?? this.fightCamera.target;
		const q = b?.root.position ?? p;
		return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 + 1.2, z: (p.z + q.z) / 2 };
	}

	/**
	 * Things that break throw bits of themselves about: masonry out of a
	 * smashed wall (in the building's own colour), splinters off a crate,
	 * shards off a car, chips off the street under a stomp or a blast.
	 */
	private scatter(events: readonly SimEvent[], sim: Sim): void {
		const c = this.debrisColor;
		const up = { x: 0, y: 0.4, z: 0 };
		for (const e of events) {
			if (e.type === "smash" && e.chunks > 0) {
				const color = this.city ? this.city.colorAt(e.point, c) : c.setHex(muted(0x9a968f));
				this.debris.burst(e.point, up, Math.min(46, 8 + e.chunks * 2), 3 + 6 * e.strength, 0.17, color);
				// (And finer stuff: grit and mortar.)
				this.debris.burst(
					e.point,
					up,
					Math.min(30, 6 + e.chunks),
					2 + 5 * e.strength,
					0.07,
					color.multiplyScalar(1.15),
				);
			} else if (e.type === "collapse") {
				// Part of a building coming away drops grit; where it lands, it throws masonry about.
				const color = this.city ? this.city.colorAt(e.point, c) : c.setHex(muted(0x9a968f));
				if (!e.landed) this.debris.burst(e.point, up, Math.min(14, 3 + e.chunks), 1.5, 0.07, color);
				else if (e.strength > 0.05) {
					this.debris.burst(e.point, up, Math.min(40, 6 + e.chunks * 3), 2 + 6 * e.strength, 0.16, color);
					this.debris.burst(
						e.point,
						up,
						Math.min(24, 4 + e.chunks * 2),
						2 + 4 * e.strength,
						0.07,
						color.multiplyScalar(1.15),
					);
				}
			} else if (e.type === "wallCrack") {
				// Off a boundary wall: its face spalls, flakes and lumps of it dropping away; off a building's, masonry.
				const face = this.walls?.faces[this.walls.nearest(e.point, 1, 0.5)];
				if (face) spall(this.debris, e.point, { x: face.nx, z: face.nz }, e.strength);
				else
					this.debris.burst(
						e.point,
						e.normal,
						Math.round(5 + 22 * e.strength),
						2 + 6 * e.strength,
						0.13,
						c.setHex(muted(0xa39f97)),
					);
			} else if (e.type === "propHit" && (e.broke || e.strength >= 0.5)) {
				const kind = sim.props?.kind(e.prop);
				if (!kind) continue;
				const made = PROP_SPECS[kind].material;
				if (made === "soft") continue;
				const n = Math.round((e.broke ? 14 : 4) + 8 * e.strength);
				if (made === "wood")
					this.debris.burst(e.point, up, n + 6, 3 + 4 * e.strength, 0.11, c.setHex(muted(0x9a6a3a)), 1);
				else if (made === "concrete")
					this.debris.burst(e.point, up, n, 3 + 4 * e.strength, 0.13, c.setHex(muted(0xa39f97)));
				else {
					// Metal: bits of trim and, off a car or van, glass.
					this.debris.burst(e.point, up, Math.round(n * 0.6), 4 + 4 * e.strength, 0.09, c.setHex(muted(0x4a4f57)), 1);
					if (kind === "car" || kind === "van") {
						// (Glass: pale blue in the comic look, a dull grey-green sliver in the gritty one.)
						const glass = look().shading === "pbr" ? 0x7c8f92 : 0x9fd0e0;
						this.debris.burst(e.point, up, n, 4 + 5 * e.strength, 0.05, c.setHex(glass), 1);
					}
				}
			} else if (e.type === "explosion") {
				// (More of it from a bigger blast: a petrol pump's throws half as much again as a car's.)
				const more = Math.min(1.6, e.radius / 5.5);
				this.debris.burst(e.point, up, Math.round(40 * more), 6 + 5 * e.power, 0.12, c.setHex(muted(0x2a2826)));
				this.debris.burst(e.point, up, Math.round(24 * more), 8 + 5 * e.power, 0.07, c.setHex(muted(0x5a5550)), 1);
			}
		}
	}

	/**
	 * What a blow does to the ground under it, the more the hotter the fight
	 * (see HEAT): dust driven out from round their feet, the ground lit in the
	 * colour of whoever struck it, stones jumping, and under a heavy one the
	 * paving cracked. A blow on a guard does less of it, and one in the air the
	 * less the higher up it is.
	 */
	private stir(events: readonly SimEvent[], sim: Sim): void {
		const h = this.heat;
		if (h <= 0) return;
		for (const e of events) {
			if (e.type === "dash" && e.point.y < 0.4 && this.terrain) {
				// Pushing off into a dash: the ground gives under the foot.
				const give = heatOver(h, HEAT.from.cracks);
				if (give <= 0) continue;
				this.breakGround(
					e.point.x,
					e.point.z,
					0.4 + 0.2 * give,
					0.015 + 0.03 * give,
					0.25,
					-5 * e.dirX,
					-5 * e.dirZ,
					0.25 * give,
				);
			}
			if (e.type !== "hit" && e.type !== "block" && e.type !== "clash") continue;
			if (e.type === "hit" && (NOT_BLOWS.has(e.move) || e.damage <= 0)) continue;
			const who = e.type === "clash" ? null : e.victim;
			const [a, b] = sim.fighters;
			const at = who === null ? { x: (a.pos.x + b.pos.x) / 2, z: (a.pos.z + b.pos.z) / 2 } : sim.fighters[who].pos;
			// The ground there: what they last stood on (the street's dug surface, or a floor upstairs).
			const stood = this.stoodOn[who ?? 0] as number;
			const ground = stood < 0.4 && this.terrain ? this.terrain.heightAt(at.x, at.z) : stood;
			const up = who === null ? 0 : sim.fighters[who].pos.y - stood;
			const near = 1 - Math.max(0, up) / HEAT.above;
			if (near <= 0) continue;
			const weight = e.type === "hit" ? showWeight(e.move, e.strength) : e.strength;
			const power = (HEAT.least + (1 - HEAT.least) * weight) * (e.type === "block" ? HEAT.blocked : 1) * near;
			const from = HEAT.from;
			// The light first (between the two of them, or over where one lies): the dust catches it.
			const light = this.flashes && this.blowLight ? heatOver(h, from.light) * power : 0;
			let flared = false;
			if (light > 0 && this.blowLight) {
				const color = e.type === "clash" ? 0xffffff : sim.fighters[e.attacker].def.look.accent;
				const mid = who === null ? at : { x: (a.pos.x + b.pos.x) / 2, z: (a.pos.z + b.pos.z) / 2 };
				const roof =
					this.city?.clearTo({ x: at.x, y: ground + 1, z: at.z }, { x: at.x, y: ground + 4.5, z: at.z }) ?? 1;
				const much = roof < 1 ? BLOW_LIGHT.indoors : 1;
				flared = this.blowLight.strike(mid.x, ground, mid.z, this.camera.position, color, light * much);
			}
			const glow = this.blowLight?.flare.level ?? 0;
			const tint = this.blowLight?.light.color ?? null;
			this.effects.stir({ x: at.x, y: ground, z: at.z }, heatOver(h, from.dust) * power, glow, tint, flared);
			const stones = heatOver(h, from.stones) * power;
			if (stones > 0 && stood < 0.4) this.ejecta.hop(at.x, at.z, 1.6, stones);
			const cracks = heatOver(h, from.cracks) * power;
			if (cracks > 0 && e.type !== "block" && weight >= HEAT.heavy && stood < 0.4 && this.terrain) {
				this.breakGround(at.x, at.z, 0.5 + 0.6 * cracks, 0.02 + 0.06 * cracks, 0.3, 0, 0, 0.3 * cracks);
			}
		}
	}

	/**
	 * The ground breaks under an impact at (x, z): a hole `radius` across and
	 * `depth` deep dug (`scorch`: how broken and blackened), the stones of a
	 * paved street it reaches cracked, tipped, heaved up or knocked out (see
	 * `PavingDamage.hit`), and what it throws out, by something going (vx, vz)
	 * as hard as `power` (0 to 1).
	 */
	private breakGround(
		x: number,
		z: number,
		radius: number,
		depth: number,
		scorch: number,
		vx: number,
		vz: number,
		power: number,
	): void {
		const t = this.terrain;
		if (!t) return;
		t.crater(x, z, radius, depth, scorch);
		// (Indoors, the floor breaks instead of the street: see floorImpacts.ts.)
		if (this.floors.hit(x, 0, z, radius, power, vx, vz)) return;
		// (The hole first: a slab heaved up out of its bed lies on the ground as it's now dug.)
		const ground = this.city?.ground;
		const broke = ground ? ground.hit(x, z, radius, power, vx, vz) : [];
		this.ejecta.crater(x, z, radius, depth, vx, vz, power, ground?.kindAt(x, z) ?? null);
		this.ejecta.stones(broke, x, z, power);
	}

	/**
	 * The ground takes the fight's impacts: a crater under every stomp, slam,
	 * hard landing, knockdown and blast, deeper and wider for a harder one.
	 * (Only at street level: what lands on a roof breaks the roof.)
	 */
	private dig(events: readonly SimEvent[], sim: Sim): void {
		this.dent(events);
		this.floors.upstairs(events, sim, this.heat);
		const t = this.terrain;
		if (!t) return;
		const street = (p: Readonly<{ y: number }>) => p.y < 0.6;
		// A hole dug, and what it throws out: by something going (vx, vz), as hard as `power`.
		const dug = (
			x: number,
			z: number,
			radius: number,
			depth: number,
			scorch: number,
			vx: number,
			vz: number,
			power: number,
		) => this.breakGround(x, z, radius, depth, scorch, vx, vz, power);
		const going = (who: 0 | 1) => sim.fighters[who].vel;
		// A strike from the ground on someone lying there (an elbow, a heel: see MoveDef.downed) presses them into
		// the ground less than a body coming down on it does, and some land again and again in one place.
		const pressed = events.some((e) => e.type === "hit" && floorStrike(e.move));
		for (const e of events) {
			if (e.type === "stompImpact" && street(e.point)) {
				dug(e.point.x, e.point.z, e.radius * 0.5, 0.14 + 0.5 * e.power, 0.5 + 0.5 * e.power, 0, 0, 0.5 + 0.5 * e.power);
			} else if (e.type === "clap" && e.point.y < 2.4) {
				// The street in front of a thunderclap is scoured: shallow, and longer the harder it was; what's
				// scoured out goes with the wave.
				const v = 4 + 8 * e.power;
				for (let k = 1; k <= Math.round(1 + 3 * e.power); k++) {
					const out = 0.7 + k * 1.1;
					const x = e.point.x + e.dirX * out;
					const z = e.point.z + e.dirZ * out;
					dug(x, z, 0.7 + 0.25 * k, 0.03 + 0.06 * e.power, 0.3, e.dirX * v, e.dirZ * v, 0.3 + 0.3 * e.power);
				}
			} else if (e.type === "slam" && street(e.point)) {
				const less = pressed ? FLOOR_STRIKE_DIG : 1;
				dug(
					e.point.x,
					e.point.z,
					0.85 + 0.6 * e.strength,
					(0.1 + 0.22 * e.strength) * less,
					0.45,
					0,
					0,
					(0.35 + 0.65 * e.strength) * less,
				);
			} else if (e.type === "land" && e.strength >= 0.25 && street(e.point)) {
				const v = going(e.who);
				dug(e.point.x, e.point.z, 0.45 + 0.55 * e.strength, 0.04 + 0.14 * e.strength, 0.3, v.x, v.z, e.strength * 0.8);
			} else if (e.type === "hit" && (e.move === "throw" || e.move === "takedown")) {
				// A grab's finish puts them into the ground: a takedown hardest.
				const f = sim.fighters[e.victim];
				const p = f.pos;
				if (street(p)) {
					const deep = 0.1 + 0.18 * e.strength;
					dug(p.x, p.z, e.move === "takedown" ? 1.2 : 1, deep, 0.45, f.vel.x, f.vel.z, 0.4 + 0.6 * e.strength);
				}
			} else if (e.type === "hit" && e.move === "plummet") {
				// Driven down out of the air: a wider, deeper hole than a takedown's, more so the further they fell,
				// and what it throws goes on the way they were driven.
				const f = sim.fighters[e.victim];
				const p = f.pos;
				if (street(p)) {
					const hard = plummetHardness(e.strength);
					const fwd = forwardOf(sim.fighters[e.attacker]);
					const v = PLUMMET.along + 2 * hard;
					dug(p.x, p.z, 1.2 + 0.4 * hard, 0.18 + 0.16 * hard, 0.5, fwd.x * v, fwd.z * v, 0.7 + 0.3 * hard);
				}
			} else if (e.type === "knockdown") {
				const f = sim.fighters[e.who];
				const p = f.pos;
				// (Harder the faster they were going when they came down.)
				if (street(p))
					dug(p.x, p.z, 0.75, 0.07, 0.3, f.vel.x, f.vel.z, Math.min(0.7, 0.25 + Math.hypot(f.vel.x, f.vel.z) / 25));
			} else if (e.type === "explosion" && street(e.point)) {
				dug(e.point.x, e.point.z, e.radius * 0.42, 0.42, 1, 0, 0, 1);
			} else if (e.type === "collapse" && e.landed && e.strength >= 0.25 && street(e.point)) {
				// A section of wall or floor coming down on the street dents it.
				dug(e.point.x, e.point.z, 0.7 + 0.9 * e.strength, 0.03 + 0.1 * e.strength, 0.3, 0, 0, 0.3 * e.strength);
			}
		}
	}

	/**
	 * The boundary walls take damage too: a body flung into one, or a heavy
	 * strike, leaves a dent with cracks round it, and rubble at its foot; a
	 * blast near one pits it.
	 */
	private dent(events: readonly SimEvent[]): void {
		const w = this.walls;
		if (!w) return;
		for (const e of events) {
			if (e.type === "wallCrack") {
				const s = e.strength;
				// (A body or a blow leaves the concrete broken and dusty, hardly blackened: that's a blast's.)
				if (!w.dent(e.point, 0.55 + 1.15 * s, 0.07 + 0.3 * s, 0.1 * s)) continue;
				// What came off the wall lies at its foot.
				this.terrain?.crater(
					e.point.x + e.normal.x * 1.2,
					e.point.z + e.normal.z * 1.2,
					0.5 + 0.5 * s,
					0.03 + 0.05 * s,
					0.3,
				);
			} else if (e.type === "explosion") {
				w.dent(e.point, e.radius * 0.4, 0.3, 1, e.radius * 0.7);
			}
		}
	}

	/**
	 * A body sliding across the ground ploughs a furrow in it (a scrape every
	 * third of a metre), sprays grit off the front of it, forward and out to
	 * the sides, and leaves a trail of dust hanging low behind it.
	 */
	private furrows(sim: Sim): void {
		const t = this.terrain;
		if (!t) return;
		for (const f of sim.fighters) {
			const k = f.action.kind;
			const speed = Math.hypot(f.vel.x, f.vel.z);
			const along = k === "knockdown" || k === "ko" || k === "launched" || k === "roll";
			const sliding = f.grounded && f.pos.y < 0.4 && along && speed > 2.5;
			const last = this.scraped[f.index];
			if (!sliding) {
				this.scraped[f.index] = null;
				this.sprayed[f.index] = null;
				continue;
			}
			if (!last || Math.hypot(f.pos.x - last.x, f.pos.z - last.z) > 0.35) {
				t.crater(f.pos.x, f.pos.z, 0.5, 0.045, 0.35);
				// (A line of stones chipped, cracked and knocked loose along the way.)
				this.city?.ground?.hit(f.pos.x, f.pos.z, 0.3, 0.22, f.vel.x, f.vel.z);
				this.floors.hit(f.pos.x, 0, f.pos.z, 0.3, 0.22, f.vel.x, f.vel.z, true);
				this.scraped[f.index] = { x: f.pos.x, z: f.pos.z };
				this.effects.scuff({ x: f.pos.x, y: t.heightAt(f.pos.x, f.pos.z), z: f.pos.z }, f.vel.x, f.vel.z);
			}
			const sprayed = this.sprayed[f.index];
			if (!sprayed || Math.hypot(f.pos.x - sprayed.x, f.pos.z - sprayed.z) > EJECTA.slide.every) {
				this.ejecta.slide(f.pos.x, f.pos.z, f.vel.x, f.vel.z);
				this.sprayed[f.index] = { x: f.pos.x, z: f.pos.z };
			}
		}
	}

	/**
	 * Someone dashing in (see DASH) leaves streaks of air and a line of dust
	 * behind them, every so far, and throws dust up ahead as they stop.
	 */
	private rushes(sim: Sim): void {
		for (const f of sim.fighters) {
			const last = this.rushed[f.index];
			const at = { x: f.pos.x, y: f.pos.y, z: f.pos.z };
			if (at.y < 0.4 && this.terrain) at.y = this.terrain.heightAt(at.x, at.z);
			if (f.grounded && dashing(f)) {
				if (last && Math.hypot(at.x - last.x, at.z - last.z) < RUSH_EVERY) continue;
				this.effects.rush(at, f.vel.x, f.vel.z, fighterHeight(f.def));
				this.rushed[f.index] = { x: at.x, z: at.z };
			} else if (last) {
				// Stopped: what they had been coming at goes into the ground under them.
				const fwd = forwardOf(f);
				if (f.grounded) this.effects.scuff(at, fwd.x * 9, fwd.z * 9);
				this.rushed[f.index] = null;
			}
		}
	}

	/**
	 * Draw a (new) fight. The city, its props and the heroes are built once
	 * and kept: a new round in the same place only puts them back as they
	 * were, which is far quicker than making them again.
	 *
	 * @param sameFight the fight that was in view goes on, played again (a
	 * knockout's clip: see movie/clip.ts): the camera behind the player is
	 * left as it was, to carry on from there once it's back.
	 */
	setSim(sim: Sim, sameFight = false): void {
		this.debris.reset();
		const city = isCity(sim.arena) && sim.destruction ? sim.arena : null;
		if (city) this.goTo(city);
		if (city && sim.destruction && this.city?.fits(city)) {
			this.city.rebind(sim.destruction);
			this.terrain?.reset();
			this.walls?.reset();
			if (sim.props && this.props?.fits(sim.props)) this.props.rebind(sim.props);
			else this.setProps(sim);
		} else {
			// (Another city of the same name, so not one to go back to: this one is in its place.)
			if (this.arena) {
				this.scene.remove(this.arena);
				disposeTree(this.arena);
			}
			this.props = null;
			const open = city?.open;
			this.terrain = city
				? new Terrain(
						open?.dug ?? city.halfSize,
						groundKeeps(city.structures),
						open?.cell ?? TERRAIN.cell,
						indoorGround(city.structures),
					)
				: null;
			// (Out on the plain, what holds the fight in isn't there to be seen, or dented.)
			this.walls =
				city && !open
					? new WallDents(
							city.blocks.filter((b) => b.kind === "wall"),
							city.halfSize,
						)
					: null;
			this.city = city && sim.destruction ? new CityView(city, sim.destruction, this.terrain, this.walls) : null;
			if (this.city) {
				// A window in brickwork broken: its glass, out of the wall away from the building, falling to the street.
				const glass = new THREE.Color();
				this.city.onGlass = (at, alongX, building) => {
					const out = alongX ? Math.sign(at.z - building.z) || 1 : Math.sign(at.x - building.x) || 1;
					const dir = { x: alongX ? 0 : out * 0.7, y: 0.1, z: alongX ? out * 0.7 : 0 };
					glass.setHex(look().shading === "pbr" ? 0x7c8f92 : 0x9fd0e0);
					this.debris.burst(at, dir, 12, 3.5, 0.06, glass, 1);
				};
				// A chunk gone to dust (see SMASH.rubble): its grit and a few chips fall where it was, the colour of
				// its wall. (So a wall coming down leaves a spread of fine stuff about its rubble, as one does.)
				const dust = new THREE.Color();
				const still = { x: 0, y: 0, z: 0 };
				this.city.onDust = (at, half) => {
					// (By how much there was of it: a piece of wall, a metre square and half a metre thick, is half a cubic metre.)
					const much = Math.min(1.6, (8 * half.x * half.y * half.z) / 0.5);
					const color = this.city?.colorAt(at, dust) ?? dust.setHex(muted(0x9a968f));
					this.debris.burst(at, still, Math.round(2 + 7 * much), 1.4, 0.12, color);
					this.debris.burst(at, still, Math.round(2 + 6 * much), 1.1, 0.05, color.multiplyScalar(1.15));
				};
			}
			this.arena = this.city ? this.city.group : buildArena(sim.arena);
			this.setProps(sim);
			this.scene.add(this.arena);
			if (city) this.places.set(city.name, this.place(city.name));
		}

		// (Every stone of the street back in its place: a new fight, or the city's first.)
		this.city?.ground?.reset();
		this.floors.bind(city, this.city?.ground?.paving ?? null, sim.destruction ?? null, this.terrain);

		// Heroes are kept by name and colours (a suit, a named opponent), so a rematch (or the other side of the
		// same pairing) reuses them.
		const taken = new Set<FighterView>();
		const next = sim.fighters.map((state) => {
			const key = heroKey(state.def);
			const kept = this.heroes.get(key);
			if (kept && !taken.has(kept)) {
				taken.add(kept);
				kept.reset(state);
				return kept;
			}
			const made = new FighterView(state);
			if (!kept) this.heroes.set(key, made);
			taken.add(made);
			return made;
		});
		const keptViews = new Set(this.heroes.values());
		for (const f of this.fighters) {
			this.scene.remove(f.root);
			for (const o of f.loose) this.scene.remove(o);
			// (One that isn't kept is finished with.)
			if (!keptViews.has(f) && !taken.has(f)) {
				disposeTree(f.root);
				for (const o of f.loose) disposeTree(o);
			}
		}
		this.fighters = next;
		this.clearance = new Clearance(sim.arena, sim.destruction ?? undefined, sim.props ?? undefined);
		// The floor is the ground as dug: nobody is drawn inside it, and everybody stands on it.
		const terrain = this.terrain;
		this.clearance.ground = terrain ? (x, z) => terrain.heightAt(x, z) : null;
		this.effects.realCraters = terrain !== null;
		this.scraped.fill(null);
		this.rushed.fill(null);
		const ground = this.city?.ground;
		this.effects.ground = ground ? (x, z, out) => ground.colorAt(x, z, out) : null;
		this.blowLight?.reset();
		this.sprayed.fill(null);
		for (const f of this.fighters) {
			f.terrain = terrain;
			this.scene.add(f.root);
			for (const o of f.loose) this.scene.add(o);
		}
		// The street's people are the simulation's: this only draws them.
		this.crowd = sim.crowd;
		// (Shades are called up by the second of the two: they take after them.)
		const dark = sim.fighters[1].def.look;
		this.crowdView.shadeOf = look().shading === "pbr" ? (dark.gritty?.primary ?? dark.primary) : dark.primary;
		this.crowdView.bind(
			this.crowd,
			sim.fighters.map((f) => ({ name: f.def.name, primary: f.def.look.primary, accent: f.def.look.accent })),
		);
		this.blood.reset();
		this.stoodOn.fill(0);
		// Walls are solid to the camera behind the player: it keeps to the near side of them.
		const walls = this.city;
		this.fightCamera.sight = walls ? (from, to) => walls.clearTo(from, to) : null;
		this.director.sight = this.fightCamera.sight;
		this.director.blocked = (from, to) => blockedAlong(from, to, this.blockers, this.blockerCount);
		if (!sameFight) this.fightCamera.snap();
		const opponent = sim.fighters[1 - this.follow];
		if (opponent) (this.marker.material as THREE.MeshBasicMaterial).color.setHex(opponent.def.look.accent);
		this.marker.visible = false;
		this.effects.clear();
		this.trails.clear();
		this.shockwaves.clear();
		this.shown = null;
		this.blades.clear();
		this.impact.reset();
		this.grade?.struck(null);
	}

	/** What is drawn of the place the fight is in now. */
	private place(name: string): Place {
		const { arena, city, props, terrain, walls } = this;
		return { name, arena, city, props, terrain, walls };
	}

	/**
	 * Somewhere else than the last fight was: that is put away as it is, and
	 * the one wanted got out again, if it has been drawn before.
	 */
	private goTo(city: CityDef): void {
		const here = [...this.places.values()].find((p) => p.city !== null && p.city === this.city);
		if (here?.name === city.name) return;
		if (here) {
			// (The props are made again now and then: as they are.)
			here.props = this.props;
			if (this.arena) this.scene.remove(this.arena);
		}
		const there = this.places.get(city.name);
		if (!here && !there) return;
		this.arena = there?.arena ?? null;
		this.city = there?.city ?? null;
		this.props = there?.props ?? null;
		this.terrain = there?.terrain ?? null;
		this.walls = there?.walls ?? null;
		if (this.arena) this.scene.add(this.arena);
	}

	/** Has this place been drawn before (so there's nothing to warm up for it)? */
	knows(place: string): boolean {
		return this.places.has(place);
	}

	/**
	 * See it all in another light (null: the look's own). Only numbers change,
	 * and the sky's light is rendered again where it was, so nothing is built
	 * for it; but it takes tens of milliseconds, so never in a fight.
	 */
	setLight(name: LightName | null): void {
		if (name === this.lit) return;
		this.lit = name;
		const l = lightNamed(name);
		(this.scene.background as THREE.Color).setHex(l.sky.horizon);
		const fog = this.scene.fog as THREE.Fog;
		fog.color.setHex(l.sky.horizon);
		fog.near = l.fog.near;
		fog.far = l.fog.far;
		this.fog?.relight(l);
		this.fill.color.setHex(l.fill.sky);
		this.fill.groundColor.setHex(l.fill.ground);
		this.fill.intensity = l.fill.intensity;
		this.sun.color.setHex(l.sun.color);
		this.sun.intensity = l.sun.intensity;
		this.sun.position.set(...l.sun.from);
		setRim(l.edge ?? look().rim.strength);
		this.renderer.toneMappingExposure = look().exposure * (l.exposure ?? 1);
		// The lamps lit, the street wet, rain: uniforms every material that shows them shares.
		this.weather = weatherOf(l);
		WEATHER.lamps.value = this.weather.lamps;
		WEATHER.wet.value = this.weather.wet;
		// (Rain shows as light catches it: dimmer by night.)
		this.rain.set(this.weather.rain, Math.min(1, (l.fill.intensity + 0.3 * l.sun.intensity) / 1.8));
		this.streetLamps?.set(this.weather.lamps);
		for (const place of this.places.values()) place.props?.lamps(this.weather.lamps);
		this.props?.lamps(this.weather.lamps);
		if (this.sky) {
			this.sky.relight(l);
			this.scene.environment = this.sky.environment(this.renderer);
			this.scene.environmentIntensity = l.environment;
		}
	}

	/**
	 * The marker over the opponent's head, for when a building stands between
	 * them and the camera: drawn over everything, so the player always knows
	 * where they are. Hidden while they're in plain sight.
	 */
	private mark(chest: Readonly<Vec3> | undefined, dt: number): void {
		const hidden = chest !== undefined && this.city !== null && this.city.clearTo(this.camera.position, chest) < 1;
		// (A moment's grace either way, so it doesn't flicker as they pass a corner.)
		this.markerShown += ((hidden ? 1 : 0) - this.markerShown) * (1 - Math.exp(-10 * dt));
		this.marker.visible = this.markerShown > 0.05 && chest !== undefined;
		if (!this.marker.visible || !chest) return;
		this.markerTime += dt;
		const size = this.markerShown * (1 + 0.12 * Math.sin(this.markerTime * 6));
		this.marker.position.set(chest.x, chest.y + 1.25 + 0.08 * Math.sin(this.markerTime * 3), chest.z);
		this.marker.rotation.y = this.markerTime * 2.2;
		// (The same size on screen however far off they are, within reason.)
		const far = this.camera.position.distanceTo(this.marker.position);
		this.marker.scale.setScalar(size * Math.max(1, far / 12));
	}

	private setProps(sim: Sim): void {
		if (this.props) {
			this.arena?.remove(this.props.group);
			disposeTree(this.props.group);
		}
		this.props = sim.props ? new PropView(sim.props) : null;
		this.props?.lamps(this.weather.lamps);
		if (this.props) this.arena?.add(this.props.group);
	}

	/** How much drawing work to spend: resolution, shadows and outlines. Changes nothing about the fight. */
	setQuality(q: Quality): void {
		this.quality = q;
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
		if (this.width > 0) this.renderer.setSize(this.width, this.height, false);
		const sun = this.sun;
		sun.castShadow = q.shadowMap > 0;
		if (q.shadowMap > 0 && sun.shadow.mapSize.x !== q.shadowMap) {
			sun.shadow.mapSize.set(q.shadowMap, q.shadowMap);
			sun.shadow.map?.setSize(q.shadowMap, q.shadowMap);
		}
		for (const ink of INKS) ink.visible = q.outlines;
		this.rain.setShare(q.rain);
		const grading = look().grade;
		if (grading) this.grade?.setQuality(q.name !== "low", grading.grain);
	}

	/** Held at a size of its own (a film being made): the page's size is ignored until let go. */
	heldSize = false;

	resize(width: number, height: number, force = false): void {
		// (A hidden page reports no size: keep the last real one, or the camera's sums go wrong.)
		if (width <= 0 || height <= 0 || (this.heldSize && !force)) return;
		this.width = width;
		this.height = height;
		this.renderer.setSize(width, height, false);
		this.camera.aspect = width / Math.max(height, 1);
		this.camera.updateProjectionMatrix();
	}

	private readonly fist = new THREE.Vector3();
	private readonly crowdNeeds: CrowdFrame = {};

	/**
	 * What the crowd's drawing needs from this frame: whose fist has whom by
	 * the neck (once the fighters are posed and clear, so the fist is where
	 * it's drawn), and what's solid, for whoever has gone limp.
	 */
	private crowdFrame(sim: Sim): CrowdFrame {
		const props = sim.props;
		const clearance = this.clearance;
		this.crowdNeeds.keepOut = clearance ? (p, r, out) => clearance.pushOut(p, r, out) : undefined;
		this.crowdNeeds.grip = (k) => {
			for (const [i, f] of sim.fighters.entries()) {
				if (f.holding < 0 || !props || props.personOf(f.holding) !== k || props.heldBy(f.holding) !== i) continue;
				// (Not until the hand has got there: it reaches for them first.)
				if (f.action.kind === "lift" && f.action.frame < f.action.duration * 0.4) return null;
				return this.fighters[i]?.fist(this.fist) ?? null;
			}
			return null;
		};
		return this.crowdNeeds;
	}

	/**
	 * @param dt game seconds this frame (0 while paused): drives animation and effects
	 * @param realDt wall-clock seconds: drives the camera, so it still settles while paused
	 * @param draw send the picture to the graphics card. Without it everything moves on as drawn, and nothing is
	 * drawn: a clip's frames before it starts (see movie/clip.ts).
	 */
	render(
		sim: Sim,
		alpha: number,
		dt: number,
		realDt: number,
		showPhysics: boolean,
		showHitboxes = false,
		draw = true,
	): void {
		const t0 = performance.now();
		this.letGo(sim, realDt);
		// (The biggest blows are held still to be seen: the shake waits. And no numbers over any of them till the colour's back.)
		const { still, drained } = this.impact;
		this.radiate(sim, dt);
		this.effects.clearView(drained >= 1, still);
		this.effects.heat = this.heat;
		this.blowLight?.update(realDt);
		if (dt > 0) {
			this.furrows(sim);
			this.rushes(sim);
			this.floors.update(sim);
		}
		for (const f of sim.fighters) if (f.grounded) this.stoodOn[f.index] = f.pos.y;
		const terrain = this.terrain;
		this.blood.step(dt, terrain ? (x, z) => terrain.heightAt(x, z) : undefined);
		this.bloodView.update(terrain);
		const floors = this.floors;
		this.debris.update(
			dt,
			terrain ? (x, z, y) => floors.floorUnder(x, y, z) ?? terrain.heightAt(x, z) : undefined,
			(terrain?.version ?? 0) + floors.version,
		);
		for (const [i, state] of sim.fighters.entries()) {
			this.fighters[i]?.update(state, alpha, dt, still);
		}
		// A held fighter is drawn in the grabber's hands.
		for (const [i, state] of sim.fighters.entries()) {
			// (Not in a throw: its path already puts them over the grabber's hip.)
			const finish = state.action.finish;
			const held = state.action.kind === "held" && finish !== "throw";
			const grabber = held ? (this.fighters[1 - i] ?? null) : null;
			this.fighters[i]?.attachTo(grabber, dt, finish === "legSmash" ? "ankle" : "chest");
		}
		// Last: no part of anyone is ever drawn inside the floor, a wall or a block.
		const t1 = performance.now();
		if (this.clearance) for (const f of this.fighters) f.keepClear(this.clearance);
		this.crowdView.update(this.terrain, dt, this.crowdFrame(sim));
		const t2 = performance.now();
		// (The one the camera stays with comes first.)
		const order = this.follow === 1 ? [1, 0] : [0, 1];
		const a = this.fighters[order[0] as number];
		const b = this.fighters[order[1] as number];
		if (this.directing && this.fighters.length >= 2) this.direct(sim, realDt, still);
		else if (a && b) {
			// Feet and head of each fighter: the camera keeps all of them in frame.
			const points = order.flatMap((i) => {
				const view = this.fighters[i] as FighterView;
				const p = view.root.position;
				const def = sim.fighters[i]?.def;
				const top = def ? 2 * centreOffset(def) : 1.8;
				return [
					{ x: p.x, y: p.y, z: p.z },
					{ x: p.x, y: p.y + top, z: p.z },
				];
			});
			this.fightCamera.knockout(sim.fighters.some((f) => f.koed));
			const inTheWay = this.fightCamera.chase ? this.obstacles(sim) : 0;
			this.fightCamera.update(
				this.camera,
				a.root.position,
				b.root.position,
				points,
				realDt,
				this.cameraObstacles,
				inTheWay,
			);
		}
		// Each fighter's chest. Side-on (the title screen's fight), a building in the way of either is cut
		// open. Behind the player nothing is: the camera keeps out of buildings instead, and an opponent a
		// building hides is marked over their head.
		const chests = this.fighters.map((f) => ({
			x: f.root.position.x,
			y: f.root.position.y + 1.2,
			z: f.root.position.z,
		}));
		// (A movie's camera keeps out of buildings too, and nobody needs marking for it.)
		const chase = this.fightCamera.chase || this.directing;
		this.city?.update(alpha, this.camera, chase ? NOBODY : chests, realDt);
		this.mark(chase && !this.directing ? chests[1 - this.follow] : undefined, realDt);
		this.props?.update(alpha, dt, this.terrain);
		// The street lamps' light, where they stand now, on the fight (by night).
		const lit = this.props && this.streetLamps ? this.props.lampsAt(this.streetLamps.heads) : 0;
		if (this.streetLamps && this.fighters.length >= 2) {
			const [p, q] = this.fighters.map((f) => f.root.position) as [THREE.Vector3, THREE.Vector3];
			this.streetLamps.update(lit, (p.x + q.x) / 2, (p.z + q.z) / 2);
		}
		this.rain.update(dt, this.directing ? 0 : this.fightCamera.under);
		// (A movie's camera is wherever the shot wants it, and shaken as it comes.)
		this.effects.near = this.directing ? 1 : Math.min(1, Math.max(0.5, this.fightCamera.distance / CHASE.minDistance));
		this.effects.update(dt, this.camera);
		this.struck(sim);
		this.shockwaves.update(dt);
		this.trails.update(
			dt,
			this.fighters.map((f) => f.rig),
			sim.fighters,
			this.camera,
			this.heat,
		);
		this.blades.update(
			dt,
			this.fighters.map((f) => f.rig),
			sim.fighters,
			this.clearance,
			terrain ? (x, z) => terrain.heightAt(x, z) : () => 0,
		);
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
		const t3 = performance.now();
		this.sky?.follow(this.camera);
		this.grade?.step(dt);
		if (draw && this.grade) this.grade.render();
		else if (draw) this.renderer.render(this.scene, this.camera);
		const t = this.times;
		t.pose = t1 - t0;
		t.clear = t2 - t1;
		t.world = t3 - t2;
		t.draw = performance.now() - t3;
	}

	/** What a movie has seen on the two of them from here on (null: nothing). */
	show(s: Readonly<Required<Show>> | null): void {
		const was = this.shown;
		this.shown = s ? { aura: [...s.aura], eyes: [...s.eyes], ease: [...s.ease], blade: [...s.blade] } : null;
		for (const who of [0, 1] as const) {
			const held = (s?.blade[who] ?? 0) > 0;
			if (held !== (was?.blade[who] ?? 0) > 0)
				this.blades.hold(who, held, this.fighters[1 - who]?.root.position ?? null);
			const ease = this.fighters[who]?.ease;
			// (Before the first blow they're found standing so.)
			if (ease && was === null) ease.set(s?.ease[who] ?? 0);
			else if (ease) ease.want = s?.ease[who] ?? 0;
			const l = this.fighters[who]?.look;
			if (l) this.fighters[who]?.rig.light(s?.eyes[who] ?? 0, l.eyes ?? l.accent);
		}
	}

	/** The light round them, given off this frame, and the stones it lifts. */
	private radiate(sim: Sim, dt: number): void {
		const aura = this.shown?.aura;
		if (!aura || dt <= 0) return;
		this.hopIn -= dt;
		for (const who of [0, 1] as const) {
			const f = sim.fighters[who];
			const root = this.fighters[who]?.root.position;
			// (Not while a blow's held: what lands is the thing to see.)
			if (!root || f.koed || f.hitStop > 0 || aura[who] <= 0) continue;
			this.effects.aura(who, root, fighterHeight(f.def), f.def.look.aura ?? f.def.look.accent, aura[who], dt);
			if (this.hopIn <= 0 && f.grounded && f.pos.y < 0.4) this.ejecta.hop(f.pos.x, f.pos.z, 1.1, 0.35 * aura[who]);
		}
		if (this.hopIn <= 0) this.hopIn = 0.22;
	}

	/** A movie's shot: the director frames the fighters as they're drawn, and anyone flying from a super hurl. */
	private direct(sim: Sim, dt: number, still: boolean): void {
		const [f0, f1] = this.fighters as [FighterView, FighterView];
		// Cars and crates big enough to hide someone, and the people standing about.
		const props = this.obstacles(sim);
		let n = 0;
		const next = () => {
			let b = this.blockers[n];
			if (!b) {
				b = { x: 0, z: 0, yaw: 0, halfX: 0, halfZ: 0, bottom: 0, top: 0 };
				this.blockers[n] = b;
			}
			n++;
			return b;
		};
		for (let i = 0; i < props; i++) {
			const o = this.cameraObstacles[i] as Obstacle;
			Object.assign(next(), { x: o.x, z: o.z, yaw: o.yaw, halfX: o.halfX, halfZ: o.halfZ, bottom: -1, top: o.top });
		}
		for (const p of sim.crowd?.people ?? []) {
			// (Shades aren't got out of the way of: the camera's in among them.)
			if (p.mood !== "walk" && p.mood !== "watch" && p.mood !== "flee") continue;
			Object.assign(next(), { x: p.x, z: p.z, yaw: 0, halfX: 0.35, halfZ: 0.35, bottom: p.y - 0.2, top: p.y + 1.85 });
		}
		this.blockerCount = n;
		const height = (i: number) => {
			const def = sim.fighters[i]?.def;
			return def ? 2 * centreOffset(def) : 1.8;
		};
		const flying = (i: number) => {
			const a = sim.fighters[i]?.action;
			return a && a.kind === "launched" && a.rocket ? { x: a.dirX ?? 0, z: a.dirZ ?? 0 } : null;
		};
		const heads = this.heads;
		f0.rig.headAt(heads[0] as THREE.Vector3);
		f1.rig.headAt(heads[1] as THREE.Vector3);
		f0.rig.worldPosition("fistR", this.fists[0] as THREE.Vector3);
		f1.rig.worldPosition("fistR", this.fists[1] as THREE.Vector3);
		const gaze = (i: 0 | 1) =>
			sim.fighters[i].koed ? (this.fighters[i] as FighterView).rig.gazeAt(this.gazes[i] as THREE.Vector3) : null;
		this.director.update(
			this.camera,
			{
				feet: [f0.root.position, f1.root.position],
				height: [height(0), height(1)],
				heads: [heads[0] as THREE.Vector3, heads[1] as THREE.Vector3],
				fists: [this.fists[0] as THREE.Vector3, this.fists[1] as THREE.Vector3],
				gaze: [gaze(0), gaze(1)],
				flying: [flying(0), flying(1)],
			},
			dt,
			still,
		);
	}

	/**
	 * The solid props big enough to hide a fighter (cars, vans, crates, not
	 * posts), for the camera to look over. Fills `cameraObstacles`; returns how many.
	 */
	private obstacles(sim: Sim): number {
		const count = sim.props?.solidBoxes(this.propBoxes) ?? 0;
		let n = 0;
		for (let i = 0; i < count; i++) {
			const box = this.propBoxes[i];
			if (!box || Math.min(box.half.x, box.half.z) < 0.25) continue;
			let o = this.cameraObstacles[n];
			if (!o) {
				o = { x: 0, z: 0, yaw: 0, halfX: 0, halfZ: 0, top: 0 };
				this.cameraObstacles[n] = o;
			}
			const q = box.q;
			o.x = box.center.x;
			o.z = box.center.z;
			o.yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
			o.halfX = box.half.x;
			o.halfZ = box.half.z;
			o.top = box.center.y + box.half.y;
			n++;
		}
		return n;
	}

	/** Where a point in the world is on screen: 0..1 from the top left (clamped to the screen). */
	toScreen(p: Readonly<{ x: number; y: number; z: number }>): { x: number; y: number } {
		const v = this.scratch.set(p.x, p.y, p.z).project(this.camera);
		if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return { x: 0.5, y: 0.5 };
		return { x: Math.max(0, Math.min(1, (v.x + 1) / 2)), y: Math.max(0, Math.min(1, (1 - v.y) / 2)) };
	}

	/**
	 * Where a point in the world sits for the ear: left to right as it is on
	 * screen, and quieter the further it is from the camera.
	 */
	locate(p: Readonly<{ x: number; y: number; z: number }>): { pan: number; level: number } {
		const v = this.scratch.set(p.x, p.y, p.z);
		const dist = v.distanceTo(this.camera.position);
		v.project(this.camera);
		// (A point on the camera's own plane has no place on screen: dead centre will do.)
		const x = Number.isFinite(v.x) ? v.x : 0;
		return {
			pan: Math.max(-0.85, Math.min(0.85, x * 0.8)),
			level: Number.isFinite(dist) ? Math.max(0.35, Math.min(1, 1.25 - dist / 55)) : 1,
		};
	}

	/** Is every fighter's head and feet inside the frame? Used by tests and the debug readout. */
	fightersOnScreen(sim: Sim): boolean {
		return this.fighters.every((_, i) => this.onScreen(sim, i));
	}

	/** Is this fighter in the picture, feet and head? */
	onScreen(sim: Sim, i: number): boolean {
		const view = this.fighters[i];
		const def = sim.fighters[i]?.def;
		if (!view || !def) return false;
		this.camera.updateMatrixWorld();
		return [0, 2 * centreOffset(def)].every((dy) => {
			const p = this.scratch
				.copy(view.root.position)
				.setY(view.root.position.y + dy)
				.project(this.camera);
			return Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && p.z < 1;
		});
	}
}

/** A place the fight has been in, as drawn. */
interface Place {
	name: string;
	arena: THREE.Group | null;
	city: CityView | null;
	props: PropView | null;
	terrain: Terrain | null;
	walls: WallDents | null;
}

/** What a hero's view is kept under: their name and their colours (the same hero in another suit is another view). */
function heroKey(def: Readonly<FighterDef>): string {
	const l = def.look;
	return `${def.name}:${l.primary}:${l.secondary}:${l.accent}:${l.cape?.color ?? ""}:${l.cape?.lining ?? ""}:${l.eyes ?? ""}`;
}

/** How much of a slam's crater a strike from the ground on someone lying there digs (see `floorStrike`). */
export const FLOOR_STRIKE_DIG = 0.5;

/** A strike on someone lying down from the ground beside or on top of them (not one dropped from the air). */
export function floorStrike(move: string): boolean {
	if (!(move in MOVES)) return false;
	const m = MOVES[move as MoveId];
	return m.downed === true && m.fall === undefined;
}

/** How hard a plummet hit the floor, 0 to 1, from its hit's strength (which grows with the fall: see `landThrow`). */
export function plummetHardness(strength: number): number {
	const least = strengthOf(PLUMMET.damage);
	const most = strengthOf(PLUMMET.damage + PLUMMET.most);
	return Math.min(1, Math.max(0, (strength - least) / Math.max(1e-6, most - least)));
}
