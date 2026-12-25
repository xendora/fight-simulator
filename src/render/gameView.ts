import * as THREE from "three/webgpu";
import { alarmed } from "../alarms";
import { Blood } from "../anim/blood";
import { Clearance } from "../anim/clearance";
import type { Flourished } from "../anim/flourish";
import type { Step } from "../anim/gait";
import { groundOf } from "../anim/groundOf";
import type { PutBack } from "../anim/kept";
import { poseOrder } from "../anim/pair";
import type { Terrain } from "../anim/terrain";
import { Traces } from "../anim/traces";
import { WallDents } from "../anim/wallDents";
import type { Air } from "../audio/around";
import type { Underfoot } from "../audio/steps";
import type { Voice } from "../audio/synth";
import { BLAST_LOOK } from "../content/blast";
import { type CityDef, isCity } from "../content/city";
import { CLOUD_KINDS } from "../content/dust";
import { type FighterDef, fighterHeight, KNOCKOUT_SMEAR, type Smear } from "../content/fighters";
import { gearPainting } from "../content/gear";
import { BLOW_LIGHT, HEAT } from "../content/heat";
import { OUTLINES } from "../content/outlines";
import { PROP_SPECS, SHOCK } from "../content/props";
import type { Show } from "../content/scenes";
import { heatOver } from "../heat";
import type { Below } from "../helicopter";
import { paintedSoon } from "../paint/easel";
import { patternPainting } from "../paint/patterns";
import { activeHitbox, dashing } from "../sim/combat";
import { type Crowd, onFoot } from "../sim/crowd";
import { INTACT } from "../sim/destruction";
import type { SimEvent } from "../sim/events";
import { type ActionKind, centreOffset, createFighter, type FighterState, forwardOf } from "../sim/fighter";
import type { Getaway } from "../sim/getaway";
import type { PropBox, Props } from "../sim/props";
import type { Sim } from "../sim/sim";
import { TICK_RATE } from "../sim/time";
import type { Vec3 } from "../sim/vec";
import { buildArena, disposeTree } from "./arenaView";
import { Blades } from "./blades";
import { BloodView } from "./bloodView";
import { BlowLight } from "./blowLight";
import { glassTextures } from "./carModel";
import { CityView } from "./cityView";
import { type CrowdFrame, CrowdView } from "./crowdView";
import { openWindow } from "./crowdWindows";
import { Debris } from "./debris";
import { type Blocker, blockedAlong, DIRECTING, Director } from "./director";
import { type Air as LitAir, NEAR_WHOM, relightAir } from "./dust";
import { EAR, heardAt } from "./ear";
import { Effects, type Lighting } from "./effects";
import { EJECTA, Ejecta } from "./ejecta";
import { FightCamera, heldOver, hurlOf, type Obstacle, streetObstacles } from "./fightCamera";
import { lightFighters } from "./fighterLight";
import { FighterView } from "./fighterView";
import { FireView } from "./fireView";
import { FloorImpacts } from "./floorImpacts";
import { Grade } from "./grade";
import { blowUnder, type Dig, GROUND_MARKS, type GroundImpact, groundImpacts } from "./groundImpacts";
import { GroundMarks } from "./groundMarks";
import { HelicopterView } from "./helicopterView";
import { type Blow, driven, heft, IMPACTS, Impact, showWeight, weighHit } from "./impact";
import { InPicture } from "./inPicture";
import { JetView } from "./jetView";
import { type LightName, lightNamed, look, muted } from "./look";
import { nextFrame } from "./nextFrame";
import { carsIn } from "./oneTake";
import { NOTHING_SAVED, type Saving } from "./optimiser";
import { INKS } from "./outline";
import { PhysicsDebugView } from "./physicsDebugView";
import { PropView } from "./propView";
import { pixelRatioFor, QUALITIES, type Quality } from "./quality";
import { Rain } from "./rain";
import { layRoads } from "./roads";
import { relightRooms } from "./roomLight";
import { shortShadows } from "./shadowNodes";
import { seenBySun } from "./shadows";
import { Jolt, joltOf } from "./shake";
import { Shockwaves } from "./shockwave";
import { fogNode, Sky } from "./sky";
import { Splashes } from "./splashes";
import { setUp, stageEye, stageShot } from "./stageCamera";
import { flightUnder } from "./stairView";
import { rouse, standsOn, standsReset } from "./stands";
import { Trails } from "./trails";
import { Underfeet } from "./underfoot";
import { spall } from "./wallView";
import { type Alight, runSignals, StreetLamps, WEATHER, weatherOf } from "./weather";

export interface GameViewOptions {
	/** Use the WebGL2 backend even where WebGPU is available. */
	forceWebGL?: boolean;
	quality?: Quality;
	/** Waited for once the graphics are up and before anything is built: what's being painted for it. */
	painted?: () => Promise<void>;
}

/** No fighters: what the city is told to keep in view when it's to cut nothing open. */
const NOBODY: readonly Vec3[] = [];

/** The opponent isn't in sight till they've been hidden, or out of the picture, for so long (s): they're only passing. */
const UNSEEN = 0.2;

/** Someone dashing leaves air and dust behind them this often (metres). */
const RUSH_EVERY = 0.5;
/**
 * The dust off a car's back wheels as it's driven off, for so many ticks (or off them as it's stopped short, till it's
 * no faster than this, m/s): so many puffs a second, thrown back at so many metres a second.
 */
const WHEEL_DUST = { ticks: 45, down: 2, puffs: 26, back: 3 };

/**
 * What a thrown car does to the street it's going along, faster than `from` (m/s) and no higher over it than `near`
 * (metres): every so far, under the wheels of one side of it and then the other (a share of the way out to its side).
 */
const PLOUGHED = { from: 3, near: 0.25, every: 0.45, wheels: 0.75, crack: 0.45 };

/** What someone's doing when they aren't on their feet, though they may be on the ground: they leave no prints. */
const OFF_THEIR_FEET: ReadonlySet<ActionKind> = new Set(["launched", "knockdown", "held", "roll", "recover", "ko"]);
const FEET = ["footL", "footR"] as const;

/** A part of the window, as shares of it: how far across it and down it begins, and how wide and high it is. */
export interface Room {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}
const ROOM = ["x", "y", "w", "h"] as const;

/** From the middle of a head to the crown of it, with whatever's on it (m). */
const CROWN = 0.2;

/**
 * As a match is called the camera's on the one it follows for this much of that, then on the other, and behind the first
 * of them again for "Fight!". Whoever has won stands there for so long before they do anything about it (s); and coming
 * down out of the air, coming in, is as hard a landing as this (0..1).
 */
const FLOURISHED = { first: 0.63, after: 0.15, landing: 0.22 } as const;

/**
 * What a fight begins on: the street as it was built (`new`); as the round before it left it (`next`); or on whatever the
 * one in view began on, which is played again (`again`: a knockout's clip, see movie/clip.ts), with the camera behind
 * the player left as it was, to carry on from there once it's back.
 */
export type Begins = "new" | "next" | "again";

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
	/**
	 * A screen stands beside the picture, which is made for what that leaves of the window (`room`): somebody's being
	 * chosen (see src/choosing.ts), and the camera's on them as they stand there (`onStage`; `directing`'s so as well), or
	 * something's being shown off the move list.
	 */
	private besideScreen = false;
	private onStage = false;
	private beside: Readonly<Room> | null = null;
	/** It's a movie, or a fight being watched as one: the director has it from start to end (see `watchedFrom`). */
	filmed = false;
	/**
	 * Do they come in as a round's called, and does whoever wins it make something of that (see flourish.ts)? In any fight
	 * but a movie's, which has its own way with them. And what there was to hear of it as they were last drawn.
	 */
	flourishes = false;
	readonly flourished: Flourished[] = [];
	/** Coming in, with the camera on one of them and then the other: how long that has been so, and for how long it is (s). */
	private coming: { at: number; until: number } | null = null;
	/** Whoever has won the match, once they have: the camera goes to them as they make something of it (`crowned`: it has). */
	victor: 0 | 1 | null = null;
	crowned = false;
	/** What the director keeps in front of or looks over (cars, crates, bystanders, rubble, furniture), this frame. */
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
	/** Whoever's to come in later (a movie's), out of sight till then, and whoever's lying dead, as they were when they fell. */
	private waiting: FighterView[] = [];
	private fallen: { view: FighterView; state: Readonly<FighterState> }[] = [];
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
	/** What this fight began on, where that wasn't new: ways of putting it all back so (see `setSim`; null: it was). */
	private began: PutBack[] | null = null;
	private readonly bloodView = new BloodView(this.blood);
	/** The bits that fly off whatever breaks. */
	private readonly debris = new Debris();
	/** How a heavy blow is shown: the colour knocked out of the picture, and the body let go of and away (see impact.ts). */
	readonly impact = new Impact();
	/** Heavy blows may do that (the player can turn it off: see `DevSettings.flashes`). */
	flashes = true;
	/** A line round each of the two of them in their side's colour (see `OUTLINES`; the player's choice). None in a movie. */
	outlines = false;
	/** How hot the fight is (0..1): what a blow does to the street under it grows with it (see HEAT, and `stir`). */
	heat = 0;
	/** How long there has been a helicopter over the fight (s; null: there's none): see `Answer.air`. */
	overhead: number | null = null;
	readonly helicopter = new HelicopterView();
	/** The lens jolted by the biggest moments (see shake.ts). */
	readonly jolt = new Jolt();
	/** The light a blow throws on the ground late in a fight (in a look that has it). */
	private readonly blowLight = look().blowLight ? new BlowLight() : null;
	/** Falling rain, shown when the light has it. */
	private readonly rain = new Rain();
	private readonly splashes = new Splashes();
	private readonly fire = new FireView();
	/** What the light it is puts in the air (see `relightAir`). */
	private airLit: LitAir | null = null;
	/** What else lights dust and water in the air: what's near them; and whether the sun gets there. */
	private readonly lighting: Lighting = {
		near: (x, y, z, out) => {
			this.streetLamps?.near(x, y, z, out);
			this.blowLight?.near(x, y, z, out);
		},
		sunned: (x, y, z) =>
			!this.city || this.city.sunned(x, y, z, this.toSun.copy(this.sun.position).normalize()) ? 1 : 0,
	};
	/** The light the street lamps nearest the fight throw on it (in a look with a blow's light: by night). */
	private readonly streetLamps = look().blowLight ? new StreetLamps() : null;
	/** What's asking to have one of them lent to it. */
	private readonly asking: Alight[] = [];
	/** The light's lamps, wet and rain (see `setLight`). */
	private weather = weatherOf(look());
	private readonly debrisColor = new THREE.Color();
	/** The height of what each fighter last stood on (blood from a blow in mid-air falls to it). */
	private readonly stoodOn = [0, 0];
	/** The city's ground, which impacts dig craters into (flat again each fight). */
	private terrain: Terrain | null = null;
	/** What the fight leaves about the street (null: the ground keeps nothing), and the marks among it. */
	private traces: Traces | null = null;
	private tracedAt = 0;
	private readonly marks = new GroundMarks();
	/** The boundary walls' dents (a city's walls only). */
	private walls: WallDents | null = null;
	/** Where each fighter last scraped the ground while sliding across it (null: not sliding), and last sprayed grit off it. */
	private readonly scraped: ({ x: number; z: number } | null)[] = [null, null];
	private readonly sprayed: ({ x: number; z: number } | null)[] = [null, null];
	/** Where each fighter dashing in last left dust and air behind them (null: not dashing). */
	private readonly rushed: ({ x: number; z: number } | null)[] = [null, null];
	/** A frame's impacts on the ground (kept, so none is made for it). */
	private readonly impacts: GroundImpact[] = [];
	/** What broken ground throws out (grit, stones, pieces of paving, earth), into `debris`. */
	private readonly ejecta = new Ejecta(
		this.debris,
		(x, z, out) => this.city?.ground?.colorAt(x, z, out) ?? out.setHex(muted(0x8a8580)),
		(x, z) => this.terrain?.heightAt(x, z) ?? 0,
	);
	/** What the fight does to the floors indoors, on the ground storey and upstairs (see floorImpacts.ts). */
	private readonly floors = new FloorImpacts(this.debris);
	/** What's under anyone's feet, for the ear (see `underfoot`). */
	private readonly underfeet = new Underfeet();
	private readonly stepped: Step[] = [];
	/** The people in the street (in the city), and their drawing. */
	private crowd: Crowd | null = null;
	private readonly crowdView = new CrowdView();
	/** What can be in this frame's picture: whatever there's a great deal of is drawn by it. */
	private readonly picture = new InPicture();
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
	/** Side-on: which of the two a wall or something in the street is hiding, head and all; and for how long (s) what's in the street has. */
	readonly lost: [boolean, boolean] = [false, false];
	private readonly hiddenFor: [number, number] = [0, 0];
	/** How long (s) the opponent has been out of sight, however it is: behind something, or out of the picture. */
	private lostFor = 0;
	/**
	 * Which way the opponent is, when they're out of the picture: from its middle, right and down (as long as you like:
	 * only the way counts). The HUD puts an arrow at the picture's edge for it.
	 */
	readonly pointer = { shown: false, x: 0, y: 0 };
	/** Every hero drawn so far, by name. */
	private readonly heroes = new Map<string, FighterView>();
	private readonly scratch = new THREE.Vector3();
	private readonly touch = { x: 0, y: 0, z: 0 };
	/** Of a puff of dust off a car's wheels: how much of the next is due. */
	private wheelDust = 0;
	/** How far a thrown car has gone along the street since the last mark it left (metres), and which side of it that was. */
	private ploughs = 0;
	private ploughSide = 1;
	private readonly toSun = new THREE.Vector3();
	/** What there is to go by from up in the helicopter (see `Flight`). */
	private readonly below: Below = {
		who: [new THREE.Vector3(), new THREE.Vector3()],
		eye: new THREE.Vector3(),
		ahead: 0,
		lamps: 0,
		sun: this.toSun,
		open: (from, way) => this.city?.sunned(from.x, from.y, from.z, way) ?? true,
	};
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
		lightFighters(lk);
		this.airLit = relightAir(lk);
		relightRooms(lk, this.airLit);
		this.effects.light = this.lighting;
		if (this.blowLight) this.scene.add(this.blowLight.light);
		if (this.streetLamps) this.scene.add(...this.streetLamps.lights);
		this.scene.add(this.rain.mesh, this.splashes.mesh, this.fire.mesh);
		this.scene.add(this.physicsDebug.lines);
		this.scene.add(this.effects.group, this.shockwaves.group, this.trails.group, this.blades.group);
		this.scene.add(this.crowdView.group, this.helicopter.group);
		this.marker.name = "opponent marker";
		this.marker.renderOrder = 999;
		this.marker.visible = false;
		this.scene.add(this.marker);
		this.scene.add(this.bloodView.group, this.marks.mesh);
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
		const lk = look();
		const renderer = new THREE.WebGPURenderer({
			// (With a grade, it's the grade's own drawing of the scene that has its edges smoothed (`SMOOTHED`), and what
			// goes to the screen after it is one flat picture. Asked for here as well, the graphics card kept another whole
			// set of the buffers it takes, for nothing: 44 MB at 1280 by 720, and some 400 MB at four times that across.)
			antialias: !lk.grade,
			forceWebGL: options.forceWebGL ?? false,
		});
		shortShadows(renderer);
		renderer.shadowMap.enabled = true;
		renderer.toneMapping =
			lk.toneMapping === "aces"
				? THREE.ACESFilmicToneMapping
				: lk.toneMapping === "agx"
					? THREE.AgXToneMapping
					: THREE.NoToneMapping;
		renderer.toneMappingExposure = lk.exposure;
		await renderer.init();
		container.appendChild(renderer.domElement);
		await options.painted?.();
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
		if (lk.grade) view.grade = new Grade(renderer, view.scene, view.camera, view.sun, lk.grade);
		view.setQuality(options.quality ?? QUALITIES.high);
		view.resize(container.clientWidth, container.clientHeight);
		return view;
	}

	/**
	 * Draw everything a fight can show once, off the clock, so its shaders
	 * are compiled before the fight and not at the first punch (or the first
	 * time the camera turns to a car). Normally whatever is out of the
	 * camera's sight is skipped, so for this one frame nothing is. Nor is
	 * what this graphics setting leaves out: it can change in a fight.
	 */
	async warmUp(sim: Sim): Promise<void> {
		this.render(sim, 1, 0, 0, false);
		this.effects.warmUp(this.fightCamera.target);
		this.effects.update(0, 0, this.camera);
		this.shockwaves.showExtras(true);
		this.blades.showExtras(true);
		this.trails.showExtras(
			true,
			new THREE.Vector3(this.fightCamera.target.x, this.fightCamera.target.y, this.fightCamera.target.z),
		);
		// (Whoever's to come in later too.)
		for (const f of this.waiting) f.root.visible = true;
		for (const f of this.waiting) for (const o of f.loose) o.visible = true;
		for (const f of [...this.fighters, ...this.waiting]) f.showExtras(true);
		this.props?.showExtras(true);
		this.city?.showExtras(true);
		this.crowdView.showExtras(true);
		this.debris.showExtras(true);
		this.rain.warm(true);
		this.splashes.warm(true);
		this.fire.showExtras(true);
		this.helicopter.showExtras(true);
		this.marks.showExtras(true);
		for (const m of this.hitboxes) m.visible = true;
		this.marker.visible = true;
		for (const ink of INKS) ink.visible = true;
		this.sun.shadow.camera.layers.enableAll();
		const culled: THREE.Object3D[] = [];
		this.scene.traverse((o) => {
			if (!o.frustumCulled) return;
			o.frustumCulled = false;
			culled.push(o);
		});
		// (As it's drawn in play, and no other way: through the grade, both ways, where there is one. Drawn straight to
		// the screen as well, the scene had smoothing buffers of its own made for that one frame, and kept for good.)
		if (this.grade) await this.grade.compile();
		else await this.renderer.compileAsync(this.scene, this.camera);
		// (Cracked and shattered car glass: on the card now, not at the first car hit.)
		for (const t of glassTextures()) this.renderer.initTexture(t);
		// (As a frame of its own: the sun's shadows are drawn once a frame, and for the one this is in they may have been
		// already, before any of this was there to cast one.)
		nextFrame(this.renderer);
		if (this.grade) this.grade.warm();
		else this.renderer.render(this.scene, this.camera);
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
		for (const f of [...this.fighters, ...this.waiting]) f.showExtras(false);
		for (const f of this.waiting) hide(f);
		this.props?.showExtras(false);
		this.city?.showExtras(false);
		this.crowdView.showExtras(false);
		this.debris.showExtras(false);
		this.rain.warm(false);
		this.splashes.warm(false);
		this.fire.showExtras(false);
		this.helicopter.showExtras(false);
		this.marks.showExtras(false);
		for (const m of this.hitboxes) m.visible = false;
		this.marker.visible = false;
		this.showDetail(this.quality);
	}

	/**
	 * How many shader programs have been built. It shouldn't grow once a fight
	 * is on: each new one is a stall (the browser tests check).
	 */
	get shaderPrograms(): number {
		return (this.renderer.info.memory as { programs?: number }).programs ?? 0;
	}

	/**
	 * How many shaders three.js has written, and how many of those came out the same as one it had (for tests: that's
	 * the page's own time, before the first fight; see `shortShadows`).
	 */
	get shadersWritten(): { all: number; again: number } {
		const { _nodes } = this.renderer as unknown as {
			_nodes: { nodeBuilderCache: Map<string, { vertexShader: string; fragmentShader: string }> };
		};
		const written = [..._nodes.nodeBuilderCache.values()].map((s) => s.vertexShader + s.fragmentShader);
		return { all: written.length, again: written.length - new Set(written).size };
	}

	/** What the people in the street are doing: how many are walking, running, flying and lying down (for tests). */
	get crowdMoods(): Record<string, number> {
		const moods: Record<string, number> = { walk: 0, fright: 0, flee: 0, fly: 0, down: 0, hobble: 0, held: 0, dead: 0 };
		for (const p of this.crowd?.people ?? []) moods[p.mood] = (moods[p.mood] ?? 0) + 1;
		return moods;
	}

	/**
	 * How much blood is about, how deep the ground has been dug, how often a blow has lit it up, and how many damage
	 * numbers are up (for tests).
	 */
	get mess(): {
		numbers: number;
		drops: number;
		stains: number;
		craters: number;
		marks: number;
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
			numbers: this.effects.numbersUp,
			drops: this.blood.dropCount,
			stains: this.blood.stainCount,
			craters: this.terrain?.craters.length ?? 0,
			marks: this.marks.count,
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

	/** Somebody new in the place of the one knocked out, who's left lying where they are, and still drawn. */
	private enters(who: 0 | 1, sim: Sim): void {
		const out = this.fighters[who];
		const lying = sim.laid.at(-1);
		const come = this.waiting.shift();
		if (!out || !lying || !come) return;
		out.showExtras(false);
		this.fallen.push({ view: out, state: lying });
		come.reset(sim.fighters[who]);
		come.root.visible = true;
		// (A cape has its own say in when it's seen, from the first time it's drawn: a scarf let out is only for a lash.)
		for (const o of come.loose) o.visible = o.name !== "scarf";
		this.fighters[who] = come;
		this.stoodOn[who] = 0;
		this.scraped[who] = null;
		this.sprayed[who] = null;
		this.rushed[who] = null;
	}

	/** The people round a pit, on their feet for what's worth it. */
	private stirStands(events: readonly SimEvent[]): void {
		for (const e of events) {
			if (e.type === "ko") rouse(1);
			else if (e.type === "enter") rouse(0.85);
			else if (e.type === "hit" && e.strength >= 0.6) rouse(0.25 + 0.4 * e.strength);
		}
	}

	/** World reactions to simulation events: dents in cars, and the camera pushing in on big hits. */
	handleWorld(events: readonly SimEvent[], sim: Sim): void {
		for (const e of events) if (e.type === "enter") this.enters(e.who, sim);
		this.stirStands(events);
		if (this.directing) this.director.handle(events);
		this.dig(events, sim);
		this.blasts(events);
		this.stir(events, sim);
		this.scatter(events, sim);
		this.traces?.handle(events, sim.props);
		this.shockwaves.handle(events, sim.fighters);
		this.joltLens(events);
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
				this.fighters[e.victim]?.injure(victim, e.damage, showWeight(e.move, e.strength), !this.unmarked);
			}
			// A bystander killed: blood thrown up as they land, and the pool they lie in. (Only hurt, a few drops.)
			if (e.type === "bystanderDown" || e.type === "bystanderHurt") {
				const dead = e.type === "bystanderDown";
				this.blood.spill({ x: e.point.x, y: e.point.y + 0.3, z: e.point.z }, 0, 0, dead ? 60 : 15, e.point.y);
				if (dead) this.blood.pool(e.point.x, e.point.z, e.point.y);
			}
			if (e.type === "propHit") {
				this.props?.dent(e.prop, e.point, e.strength);
				if (alarmed(e, sim)) this.props?.alarm(e.prop);
			} else if (e.type === "hit" && (e.damage > 0 || e.move === "superHurl")) {
				// In at them by how heavy it was (an ordinary blow not at all), and held there with them until it
				// lets them go (see `letGo`).
				const { weight, last } = weighHit(e);
				const { vel, lastHit } = sim.fighters[e.victim];
				this.impact.landed({
					victim: e.victim,
					weight,
					move: e.move,
					by: e.attacker,
					at: e.point,
					...driven(e.move, vel, { x: lastHit?.dirX ?? 0, z: lastHit?.dirZ ?? 0 }),
					last,
					counter: e.counter,
				});
				const shown = showWeight(e.move, e.strength);
				if (heft(shown) <= 0) continue;
				this.push(heft(shown));
				if (shown >= 0.7 && this.flashes) this.grade?.blowLanded(shown);
			} else if (e.type === "ko") {
				this.impact.landed({ victim: e.victim, weight: 1, move: "ko", ko: true });
				this.won(e.winner, sim);
			} else if (e.type === "timeUp") {
				this.won(e.winner, sim);
			} else if (e.type === "guardBreak" || e.type === "burst") {
				this.push(0.5);
			} else if (e.type === "parry") {
				// (A light one turned aside is part of the exchange. A heavy one stops it.)
				this.push(0.1 + 0.5 * heft(e.strength));
			} else if (e.type === "catch") {
				this.push(0.12 + 0.25 * e.strength);
			} else if (e.type === "clash") {
				// Two heavy ones meeting are held, and let go of, as a heavy blow landing is.
				const [a, b] = sim.fighters;
				const apart = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) || 1;
				const way = { x: (b.pos.x - a.pos.x) / apart, y: 0, z: (b.pos.z - a.pos.z) / apart };
				this.impact.landed({ victim: 0, weight: e.strength, move: "clash", by: 0, at: e.point, way });
				if (heft(e.strength) > 0) this.push(heft(e.strength));
			} else if (e.type === "smash" && e.chunks > 0) {
				this.push(0.15 + 0.25 * e.strength);
			} else if (e.type === "collapse" && e.landed && e.strength >= 0.3) {
				this.push(0.3 * e.strength);
			} else if (e.type === "burn") {
				this.fire.burnt(e.victim);
			} else if (e.type === "stompImpact") {
				this.push(0.5 + 0.5 * e.power);
			} else if (e.type === "clap" || e.type === "fault") {
				this.push(0.4 + 0.6 * e.power);
			}
		}
	}

	/**
	 * They come in, as a match's round is called: at the start of its first with the camera on one of them and then the
	 * other, `until` so long into it (s), and in a later one (`again`) seen from where it always is.
	 */
	enter(again: boolean, until: number): void {
		for (const [i, f] of this.fighters.entries()) f.animator.enter(i === this.follow ? 0 : 1, again);
		this.coming = again ? null : { at: 0, until };
		if (again) return;
		this.directing = true;
		this.director.reset();
		this.director.cue({ kind: "entrance", hold: until }, this.follow);
	}

	/**
	 * Whoever's being chosen stands there to be looked at, and looks back: found so; or (`through`) once they've done with
	 * what they're at, by way of what they do for a win.
	 */
	present(through: boolean): void {
		const hero = this.fighters[0]?.animator;
		if (!hero) return;
		hero.eyes = stageEye(this.camera.aspect);
		hero.present(through);
	}

	/** That's enough of that: somebody's ready to get on with it. */
	leaveOff(): void {
		for (const f of this.fighters) f.animator.leaveOff();
		if (this.coming) this.coming.at = this.coming.until;
	}

	/** The camera, as they come in. */
	private comeIn(dt: number): void {
		const { coming } = this;
		if (!coming) return;
		const was = coming.at;
		coming.at += dt;
		const turn = coming.until * FLOURISHED.first;
		if (was < turn && coming.at >= turn)
			this.director.cue({ kind: "entrance", hold: coming.until }, (1 - this.follow) as 0 | 1);
		if (coming.at < coming.until) return;
		this.coming = null;
		this.directing = this.filmed;
		if (this.filmed) this.director.reset();
	}

	/**
	 * From now on it's seen from behind this one of them, or (`filmed`) shot as a film is: straight over to that, but where
	 * the camera's with somebody coming in, or with whoever has won.
	 */
	watchedFrom(who: 0 | 1, filmed: boolean): void {
		this.follow = who;
		this.filmed = filmed;
		this.effects.showNumbers = !filmed;
		if (this.coming || this.crowned) return;
		this.directing = filmed;
		this.director.reset();
		this.fightCamera.snap();
	}

	/** Somebody has won the round (null: nobody has): one or the other of what they do for it, by turns, once they're free to. */
	private won(who: 0 | 1 | null, sim: Sim): void {
		if (who === null || !this.flourishes) return;
		this.fighters[who]?.animator.win((sim.seed % 2) as 0 | 1, FLOURISHED.after);
	}

	/** What they did to be heard, and what comes down hard raises dust and marks the ground under it, as in a fight. */
	private flourishing(sim: Sim): void {
		this.flourished.length = 0;
		for (const f of sim.fighters) {
			const view = this.fighters[f.index];
			for (const mark of view?.animator.marks ?? []) {
				this.flourished.push({ who: f.index, mark });
				if (mark !== "land") continue;
				const landed: SimEvent[] = [
					{ type: "land", tick: sim.tick, who: f.index, point: { ...f.pos }, strength: FLOURISHED.landing },
				];
				this.effects.handle(landed, sim);
				this.dig(landed, sim);
			}
		}
		const { victor } = this;
		if (victor === null || this.crowned || !this.fighters[victor]?.animator.performing) return;
		this.coming = null;
		this.crowned = true;
		this.directing = true;
		this.director.reset();
		this.director.cue({ kind: "victor", hold: Number.POSITIVE_INFINITY }, victor);
	}

	/** The camera pushed in for a moment by something this big (0..1), as much as the player wants shaken. */
	private push(strength: number): void {
		this.fightCamera.punch(strength * this.shake);
	}

	/**
	 * How much blows shake the camera, 0 (they leave it alone) to 1 (the player's: see `DevSettings.shake`): the shake
	 * itself, the push in at a heavy one and the knock along with it, a movie's shake.
	 */
	set shake(amount: number) {
		this.effects.shake.amount = amount;
		this.director.shake = amount;
	}
	get shake(): number {
		return this.effects.shake.amount;
	}

	/** A film shot in one steady take: nothing shakes it, nor its lens. */
	private get steady(): boolean {
		return this.directing && this.director.cutting.oneTake === true;
	}

	/** The lens jolted by the biggest moments, if they're in the picture and near enough (see shake.ts). */
	private joltLens(events: readonly SimEvent[]): void {
		if (this.steady) return;
		for (const e of events) {
			const big = joltOf(e);
			if (!big) continue;
			const camera = this.camera;
			const at = this.scratch.set(big.at.x, big.at.y, big.at.z);
			const far = at.distanceTo(camera.position);
			at.project(camera);
			// (A blast is seen a little past the edge of it. Not one behind a building, or behind the camera.)
			const seen =
				Math.abs(at.x) < 1.15 &&
				Math.abs(at.y) < 1.15 &&
				at.z < 1 &&
				(this.city?.clearTo(camera.position, big.at) ?? 1) > 0.9;
			const flare = this.blowLight?.flare;
			if (this.jolt.strike(big.strength, far, seen, flare?.free ?? true) && this.jolt.lift > 0) flare?.flashed();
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
		this.fightCamera.knock(heft(blow.weight) * this.shake, way);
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
			if (e.type === "smash" && (e.chunks > 0 || e.cracked)) {
				// (A post is concrete, whatever the walls round it are.)
				const at = e.cracked && e.chunks === 0 ? null : this.city;
				const color = at ? at.colorAt(e.point, c) : c.setHex(muted(0x9a968f));
				const stuff = at?.stuffAt(e.point) ?? "concrete";
				this.debris.burst(e.point, up, Math.min(46, 8 + e.chunks * 2), 3 + 6 * e.strength, 0.17, color, 0, stuff);
				// (And finer stuff: grit and mortar.)
				this.debris.burst(
					e.point,
					up,
					Math.min(30, 6 + e.chunks),
					2 + 5 * e.strength,
					0.07,
					color.multiplyScalar(1.15),
					0,
					stuff,
				);
			} else if (e.type === "collapse") {
				// Part of a building coming away drops grit; where it lands, it throws masonry about.
				const color = this.city ? this.city.colorAt(e.point, c) : c.setHex(muted(0x9a968f));
				const stuff = this.city?.stuffAt(e.point) ?? "concrete";
				if (!e.landed) this.debris.burst(e.point, up, Math.min(14, 3 + e.chunks), 1.5, 0.07, color, 0, stuff);
				else if (e.strength > 0.05) {
					this.debris.burst(e.point, up, Math.min(40, 6 + e.chunks * 3), 2 + 6 * e.strength, 0.16, color, 0, stuff);
					this.debris.burst(
						e.point,
						up,
						Math.min(24, 4 + e.chunks * 2),
						2 + 4 * e.strength,
						0.07,
						color.multiplyScalar(1.15),
						0,
						stuff,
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
						this.city ? this.city.colorAt(e.point, c) : c.setHex(muted(0xa39f97)),
						0,
						this.city?.stuffAt(e.point) ?? "concrete",
					);
			} else if (e.type === "propHit" && (e.broke || e.strength >= 0.5)) {
				const kind = sim.props?.kind(e.prop);
				if (!kind) continue;
				const made = PROP_SPECS[kind].material;
				// (Nothing comes off an iron cover, short of it going right through.)
				if (made === "soft" || (PROP_SPECS[kind].shield && !e.broke)) continue;
				const n = Math.round((e.broke ? 14 : 4) + 8 * e.strength);
				if (made === "wood")
					this.debris.burst(e.point, up, n + 6, 3 + 4 * e.strength, 0.11, c.setHex(muted(0x9a6a3a)), 1, "wood");
				else if (made === "concrete")
					this.debris.burst(e.point, up, n, 3 + 4 * e.strength, 0.13, c.setHex(muted(0xa39f97)));
				else {
					// Metal: bits of trim and, off a car or van, glass.
					this.debris.burst(
						e.point,
						up,
						Math.round(n * 0.6),
						4 + 4 * e.strength,
						0.09,
						c.setHex(muted(0x4a4f57)),
						1,
						"metal",
					);
					if (kind === "car" || kind === "van") {
						// (Glass: pale blue in the comic look, a dull grey-green sliver in the gritty one.)
						const glass = look().shading === "pbr" ? 0x7c8f92 : 0x9fd0e0;
						this.debris.burst(e.point, up, n, 4 + 5 * e.strength, 0.05, c.setHex(glass), 1, "glass");
					}
				}
			} else if (e.type === "explosion") {
				// (More of it from a bigger blast: a petrol pump's throws half as much again as a car's.)
				const more = Math.min(1.6, e.radius / 5.5);
				this.debris.burst(e.point, up, Math.round(40 * more), 6 + 5 * e.power, 0.12, c.setHex(muted(0x2a2826)));
				this.debris.burst(
					e.point,
					up,
					Math.round(24 * more),
					8 + 5 * e.power,
					0.07,
					c.setHex(muted(0x5a5550)),
					1,
					"metal",
				);
			}
		}
	}

	/** Things blowing up (see BLAST_LOOK): the street lit by each, its fireball and its smoke, and the camera pushed in. */
	private blasts(events: readonly SimEvent[]): void {
		const { light, push } = BLAST_LOOK;
		const eye = this.camera.position;
		for (const e of events) {
			// (Live cable going off: a cold flare, held to the same rules as a blow's.)
			if (e.type === "shock" && this.flashes) this.blowLight?.strike(e.point.x, 0, e.point.z, eye, 0x8fc0ff, 0.8);
			if (e.type !== "explosion") continue;
			const over = { x: e.point.x, y: e.point.y + light.up, z: e.point.z };
			const roof = this.city?.clearTo(over, { ...over, y: over.y + 4 }, true) ?? 1;
			const seen = this.city?.clearTo(eye, over) ?? 1;
			const much = (roof < 1 ? light.indoors : 1) * (seen < 0.9 ? light.hidden : 1);
			const flared = this.flashes && (this.blowLight?.blast(e.point, e.radius, eye, much) ?? false);
			this.effects.blast(e.point, e.radius, flared);
			const far = Math.hypot(e.point.x - eye.x, e.point.y - eye.y, e.point.z - eye.z);
			const [off, near] = push.from;
			const by = Math.min(1, Math.max(0, (off - far) / (off - near)));
			if (by > 0) this.push(push.by[0] + (push.by[1] - push.by[0]) * by);
		}
	}

	/**
	 * What a blow does to the ground under it, the more the hotter the fight
	 * (see HEAT): dust driven out from round their feet, the ground lit in the
	 * colour of whoever struck it, and stones jumping. (What it breaks is
	 * `dig`'s: see `groundImpacts`.) A blow on a guard does less of it, and one
	 * in the air the less the higher up it is.
	 */
	private stir(events: readonly SimEvent[], sim: Sim): void {
		const h = this.heat;
		if (h <= 0) return;
		for (const e of events) {
			if (e.type !== "hit" && e.type !== "block" && e.type !== "clash") continue;
			const under = blowUnder(e, sim.fighters, this.stoodOn);
			if (!under) continue;
			const { who, stood, power } = under;
			const at = { x: under.x, z: under.z };
			const [a, b] = sim.fighters;
			// The ground there: what they last stood on (the street, as it's dug, or a floor upstairs).
			const ground = stood < 0.4 && this.terrain ? this.terrain.dugAt(at.x, at.z) : stood;
			const from = HEAT.from;
			// The light first (between the two of them, or over where one lies): the dust catches it.
			const light = this.flashes && this.blowLight ? heatOver(h, from.light) * power : 0;
			let flared = false;
			if (light > 0 && this.blowLight) {
				const color = e.type === "clash" ? 0xffffff : sim.fighters[e.attacker].def.look.accent;
				const mid = who === null ? at : { x: (a.pos.x + b.pos.x) / 2, z: (a.pos.z + b.pos.z) / 2 };
				const roof =
					this.city?.clearTo({ x: at.x, y: ground + 1, z: at.z }, { x: at.x, y: ground + 4.5, z: at.z }, true) ?? 1;
				const much = roof < 1 ? BLOW_LIGHT.indoors : 1;
				flared = this.blowLight.strike(mid.x, ground, mid.z, this.camera.position, color, light * much);
			}
			const glow = this.blowLight?.flare.level ?? 0;
			const tint = this.blowLight?.light.color ?? null;
			this.effects.stir({ x: at.x, y: ground, z: at.z }, heatOver(h, from.dust) * power, glow, tint, flared);
			const stones = heatOver(h, from.stones) * power;
			if (stones > 0 && stood < 0.4) this.ejecta.hop(at.x, at.z, 1.6, stones);
		}
	}

	/**
	 * The ground breaks under an impact (see `Dig`): a hole dug (and burnt, by
	 * a blast), the stones of a paved street it reaches cracked, tipped, heaved
	 * up or knocked out (see `PavingDamage.hit`), and what it throws out.
	 */
	private breakGround({ x, z, radius, depth, scorch, vx, vz, power, burn }: Dig): void {
		const t = this.terrain;
		if (!t) return;
		t.crater(x, z, radius, depth, scorch);
		this.city?.ground?.stains?.sweep(x, z, radius);
		// (Indoors, the floor breaks instead of the street: see floorImpacts.ts.)
		if (!this.floors.hit(x, 0, z, radius, power, vx, vz)) {
			// (The hole first: a slab heaved up out of its bed lies on the ground as it's now dug. And the stone it's
			// dug into is cracked at least as much as by a small impact as hard.)
			const ground = this.city?.ground;
			const broke = ground ? ground.hit(x, z, radius, power, vx, vz, power) : [];
			this.ejecta.crater(x, z, radius, depth, vx, vz, power, ground?.kindAt(x, z) ?? null);
			this.ejecta.stones(broke, x, z, power);
		}
		// (The burn last: what the blast itself throws out comes from under it.)
		if (burn > 0) t.burn(x, z, burn);
	}

	/**
	 * A small impact on the street at (x, z), `size` 0..1, by something going
	 * (vx, vz): the stone it lands on cracked (a sett knocked loose), and chips
	 * off it; no hole dug (see `PavingDamage.mark`). Nothing where the street
	 * isn't laid stone by stone.
	 */
	private crack(x: number, z: number, size: number, vx: number, vz: number): void {
		// (Indoors, the floor's cell instead: see floorImpacts.ts.)
		if (this.floors.mark(x, 0, z, size, vx, vz)) return;
		const ground = this.city?.ground;
		if (!ground?.paving) return;
		const broke = ground.mark(x, z, size, vx, vz);
		this.ejecta.chips(x, z, size, vx, vz, ground.kindAt(x, z));
		this.ejecta.stones(broke, x, z, 0.3 * size);
	}

	/**
	 * The ground takes the fight's impacts (see `groundImpacts`): wherever one
	 * raises dust off the street, a crater under every stomp, slam, hard
	 * landing, knockdown and blast, deeper and wider for a harder one, and
	 * under the smaller ones (a blow, a foot pushing off, a roll, a light
	 * landing) the stone it lands on cracked. (Only at street level: what
	 * lands on a roof breaks the roof.)
	 */
	private dig(events: readonly SimEvent[], sim: Sim): void {
		this.dent(events);
		this.floors.upstairs(events, sim.fighters, this.stoodOn, this.heat);
		if (!this.terrain) return;
		const impacts = groundImpacts(events, sim.fighters, this.stoodOn, this.heat, this.impacts);
		for (const g of impacts) {
			if (g.kind === "dig") this.breakGround(g);
			else this.crack(g.x, g.z, g.size, g.vx, g.vz);
		}
		impacts.length = 0;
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
				this.city?.ground?.stains?.sweep(f.pos.x, f.pos.z, 0.6);
				// (A line of stones chipped, cracked and knocked loose along the way.)
				this.crack(f.pos.x, f.pos.z, GROUND_MARKS.slide, f.vel.x, f.vel.z);
				this.scraped[f.index] = { x: f.pos.x, z: f.pos.z };
				this.effects.scuff({ x: f.pos.x, y: t.dugAt(f.pos.x, f.pos.z), z: f.pos.z }, f.vel.x, f.vel.z);
			}
			const sprayed = this.sprayed[f.index];
			if (!sprayed || Math.hypot(f.pos.x - sprayed.x, f.pos.z - sprayed.z) > EJECTA.slide.every) {
				this.ejecta.slide(f.pos.x, f.pos.z, f.vel.x, f.vel.z);
				this.sprayed[f.index] = { x: f.pos.x, z: f.pos.z };
			}
		}
	}

	/**
	 * What the fight leaves about the street goes on (see `Traces`): the dust of what came down this frame, what's
	 * leaking and sliding, and each foot, where it's drawn. (By the simulation's own time: a frame with no tick in it
	 * has nothing move.)
	 */
	private leaves(sim: Sim): void {
		const { traces } = this;
		if (!traces || !this.city) return;
		traces.fallen("landed", this.city.broken.landed);
		traces.fallen("broke", this.city.broken.broke);
		traces.update((sim.tick - this.tracedAt) / TICK_RATE, sim.props);
		this.tracedAt = sim.tick;
		const raining = this.weather.wet > 0.5;
		for (const f of sim.fighters) {
			const rig = this.fighters[f.index]?.rig;
			if (!rig) continue;
			const { x, z } = forwardOf(f);
			const standing = f.grounded && f.pos.y < 0.4 && !OFF_THEIR_FEET.has(f.action.kind);
			for (const foot of FEET)
				traces.step(
					f.index,
					foot === "footL",
					rig.worldPosition(foot, this.scratch),
					Math.atan2(x, z),
					standing,
					raining,
				);
		}
	}

	/** Nothing left about the street yet, by a new fight on it. */
	private trace(sim: Sim): void {
		this.marks.reset();
		this.tracedAt = sim.tick;
		const { terrain, marks } = this;
		const ground = this.city?.ground;
		this.traces =
			ground?.stains && terrain
				? new Traces(
						ground.stains,
						{ heightAt: (x, z) => terrain.heightAt(x, z), puddleAt: (x, z) => ground.puddleAt(x, z) },
						{
							lay: (mark) => marks.lay(mark, ground.darkAt(mark.x, mark.z), terrain),
							cover: (x, z, reach, much) => marks.cover(x, z, reach, much),
						},
					)
				: null;
		// (In a street that rounds before this one have been at, but which hasn't been seen: what ran out of its wrecks.)
		this.traces?.goOn(this.began ? null : sim.props);
	}

	/** All that the fight has left on the ground and the cars, and a way of putting each of them back as it is now. */
	private asItIs(): PutBack[] {
		const all = [this.terrain, this.walls, this.city?.ground, this.floors.damage, this.marks, this.blood, this.props];
		return all.flatMap((it) => it?.asItIs() ?? []);
	}

	/**
	 * Someone dashing in (see DASH) leaves streaks of air and a line of dust
	 * behind them, every so far, and throws dust up ahead as they stop.
	 */
	private rushes(sim: Sim): void {
		for (const f of sim.fighters) {
			const last = this.rushed[f.index];
			const at = { x: f.pos.x, y: f.pos.y, z: f.pos.z };
			if (at.y < 0.4 && this.terrain) at.y = this.terrain.dugAt(at.x, at.z);
			if (f.grounded && dashing(f)) {
				if (last && Math.hypot(at.x - last.x, at.z - last.z) < RUSH_EVERY) continue;
				this.effects.rush(at, f.vel.x, f.vel.z, fighterHeight(f.def));
				this.rushed[f.index] = { x: at.x, z: at.z };
			} else if (last) {
				// Stopped: what they had been coming at goes into the ground under them, and the stone they stop on.
				const fwd = forwardOf(f);
				if (f.grounded) {
					this.effects.scuff(at, fwd.x * 9, fwd.z * 9);
					if (f.pos.y < 0.4) this.crack(at.x, at.z, GROUND_MARKS.stop, fwd.x * 9, fwd.z * 9);
				}
				this.rushed[f.index] = null;
			}
		}
	}

	/**
	 * Draw a (new) fight. The city, its props and the heroes are built once
	 * and kept: a new fight in the same place only puts them back as they
	 * were, which is far quicker than making them again. One that goes on
	 * from the last (`next`: a match's later rounds) has what that left on
	 * the ground still there.
	 */
	setSim(sim: Sim, begins: Begins = "new"): void {
		const sameFight = begins === "again";
		this.coming = null;
		this.crowned = false;
		if (!sameFight) this.victor = null;
		const city = isCity(sim.arena) && sim.destruction ? sim.arena : null;
		if (city) this.goTo(city);
		const here = city !== null && sim.destruction !== null && this.city?.fits(city) === true;
		// (The street the round before left, or that this one began in: as it is, and not as it was built.)
		const goesOn = here && begins === "next";
		if (!here || begins === "new") this.began = null;
		if (!goesOn) this.debris.reset();
		if (here && sim.destruction) {
			this.city?.rebind(sim.destruction);
			if (!goesOn) {
				this.terrain?.reset();
				this.walls?.reset();
			}
			if (sim.props && this.props?.fits(sim.props)) this.props.rebind(sim.props, goesOn);
			else this.setProps(sim);
		} else {
			// (Another city of the same name, so not one to go back to: this one is in its place.)
			if (this.arena) {
				this.scene.remove(this.arena);
				disposeTree(this.arena);
			}
			this.props = null;
			const open = city?.open;
			this.terrain = city ? groundOf(city) : null;
			// (Out on the plain, what holds the fight in isn't there to be seen, or dented.)
			this.walls =
				city && (!open || open.stands)
					? new WallDents(
							city.blocks.filter((b) => b.kind === "wall"),
							city.halfSize,
						)
					: null;
			this.city =
				city && sim.destruction ? new CityView(city, sim.destruction, this.terrain, this.walls, this.picture) : null;
			if (this.city) {
				// What breaks in the city throws its own bits, each in what it's made of: a chunk gone to dust, a
				// window's glass, furniture knocked loose.
				this.city.debris = this.debris;
			}
			this.arena = this.city ? this.city.group : buildArena(sim.arena);
			this.setProps(sim);
			this.scene.add(this.arena);
			if (city) this.places.set(city.name, this.place(city.name));
		}

		// (Every stone of the street back in its place: a new fight, or the city's first.)
		if (!goesOn) this.city?.ground?.reset();
		this.floors.bind(city, this.city?.ground?.paving ?? null, sim.destruction ?? null, this.terrain, goesOn);
		if (goesOn && this.traces) {
			this.traces.goOn();
			this.tracedAt = sim.tick;
		} else this.trace(sim);
		this.underfeet.bind(city);

		// Heroes are kept by name and colours (a suit, a named opponent), so a rematch (or the other side of the
		// same pairing) reuses them.
		const taken = new Set<FighterView>();
		const viewOf = (state: Readonly<FighterState>) => {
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
		};
		const next = sim.fighters.map(viewOf);
		// (And whoever's to come in, made now and put away: nothing's made in a fight.)
		const waiting = sim.bench.map((def) => viewOf(createFighter(0, def, { x: 0, y: 0, z: 0 }, 0)));
		const keptViews = new Set(this.heroes.values());
		for (const f of [...this.fighters, ...this.waiting, ...this.fallen.map((l) => l.view)]) {
			this.scene.remove(f.root);
			for (const o of f.loose) this.scene.remove(o);
			// (One that isn't kept is finished with.)
			if (!keptViews.has(f) && !taken.has(f)) {
				disposeTree(f.root);
				for (const o of f.loose) disposeTree(o);
			}
		}
		this.fighters = next;
		this.waiting = waiting;
		this.fallen = [];
		standsReset();
		this.clearance = new Clearance(sim.arena, sim.destruction ?? undefined, sim.props ?? undefined);
		// The floor is the ground as dug: nobody is drawn inside it, and everybody stands on it.
		const terrain = this.terrain;
		this.clearance.ground = terrain;
		this.effects.realCraters = terrain !== null;
		this.scraped.fill(null);
		this.rushed.fill(null);
		const ground = this.city?.ground;
		this.effects.ground = ground ? (x, z, out) => ground.colorAt(x, z, out) : null;
		this.effects.height = terrain ? (x, z) => terrain.dugAt(x, z) : null;
		const levels = terrain?.levels ?? null;
		this.effects.levels = levels;
		this.shockwaves.levels = levels;
		layRoads(levels);
		this.blowLight?.reset();
		this.sprayed.fill(null);
		for (const f of [...this.fighters, ...this.waiting]) {
			f.terrain = terrain;
			f.root.visible = true;
			this.scene.add(f.root);
			for (const o of f.loose) this.scene.add(o);
		}
		for (const f of this.waiting) hide(f);
		// The street's people are the simulation's: this only draws them.
		this.crowd = sim.crowd;
		// (Shades are called up by the second of the two: they take after them.)
		const dark = sim.fighters[1].def.look;
		this.crowdView.shadeOf = look().shading === "pbr" ? (dark.gritty?.primary ?? dark.primary) : dark.primary;
		this.crowdView.bind(
			this.crowd,
			sim.fighters.map((f) => ({ name: f.def.name, primary: f.def.look.primary, accent: f.def.look.accent })),
			(chunk) => (isCity(sim.arena) ? openWindow(sim.arena.structures, chunk) : null),
		);
		if (goesOn) this.blood.settle();
		else this.blood.reset();
		if (goesOn) this.began = this.asItIs();
		else for (const back of this.began ?? []) back();
		this.fire.reset();
		this.helicopter.reset();
		this.stoodOn.fill(0);
		// Walls are solid to the camera behind the player: it keeps to the near side of them.
		const walls = this.city;
		this.fightCamera.sight = walls ? (from, to, built) => walls.clearTo(from, to, built) : null;
		this.fightCamera.edge = walls ? sim.arena.halfSize : Number.POSITIVE_INFINITY;
		this.director.sight = this.fightCamera.sight;
		this.director.blocked = (from, to) => blockedAlong(from, to, this.blockers, this.blockerCount);
		if (!sameFight) this.fightCamera.snap();
		this.marker.visible = false;
		this.effects.clear();
		this.trails.clear();
		this.shockwaves.clear();
		this.shown = null;
		this.blades.clear();
		this.impact.reset();
		this.jolt.reset();
		this.grade?.struck(null);
	}

	/** The helicopter over a fight that has gone on, for as long as there is one: `p` is whoever the picture is behind. */
	private flyOver(dt: number, p: FighterView, q: FighterView): void {
		const { below, camera, sun, terrain, weather } = this;
		if (this.overhead !== null) {
			const ahead = camera.getWorldDirection(this.scratch);
			below.ahead = Math.atan2(ahead.x, ahead.z);
			below.who = [p.root.position, q.root.position];
			below.eye = camera.position;
			below.lamps = weather.lamps;
			below.sun = this.toSun.copy(sun.position).normalize();
		}
		const ground = (x: number, z: number) => terrain?.heightAt(x, z) ?? 0;
		this.helicopter.update(dt, this.overhead, below, { camera, sun: sun.position, rain: weather.rain, ground });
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

	/** Whatever these wear that's only painted once it's wanted (see `paintSoon`): there, or as good as. To wait for before `setSim`. */
	async dress(fighters: readonly Readonly<FighterDef>[]): Promise<void> {
		const wanted = fighters.flatMap(({ look: { gear, suit } }) => [
			...(gear ? [gearPainting(gear.name)] : []),
			...(suit ? [patternPainting(suit.pattern)] : []),
		]);
		if (wanted.length > 0) await paintedSoon(wanted);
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
		this.grade?.relight(l);
		this.fill.color.setHex(l.fill.sky);
		this.fill.groundColor.setHex(l.fill.ground);
		this.fill.intensity = l.fill.intensity;
		this.sun.color.setHex(l.sun.color);
		this.sun.intensity = l.sun.intensity;
		this.sun.position.set(...l.sun.from);
		lightFighters(l);
		this.airLit = relightAir(l);
		relightRooms(l, this.airLit);
		if (this.props) this.props.air = this.airLit;
		this.renderer.toneMappingExposure = look().exposure * (l.exposure ?? 1);
		// The lamps lit, the street wet, rain: uniforms every material that shows them shares.
		this.weather = weatherOf(l);
		WEATHER.lamps.value = this.weather.lamps;
		WEATHER.wet.value = this.weather.wet;
		WEATHER.farWindows.value = l.farWindows ?? 1;
		WEATHER.setts.value = l.setts ?? 0;
		this.rain.set(this.weather.rain);
		this.splashes.set(this.weather.rain);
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
	 * Where the opponent is (`foe`; none: nobody needs telling), whenever they can't be seen: a marker over their head,
	 * drawn over everything, with a building between them and the camera, or something in the street that hides them
	 * head and all (`cameraObstacles`, the first `obstacles` of them); and with them out of the picture altogether,
	 * which way they are (`pointer`).
	 */
	private mark(foe: FighterView | undefined, dt: number, obstacles: number): void {
		const eye = this.camera.position;
		const at = foe?.root.position;
		const chest = at && { x: at.x, y: at.y + 1.2, z: at.z };
		const walled = chest !== undefined && this.city !== null && this.city.clearTo(eye, chest) < 1;
		const cover = foe !== undefined && !walled && this.covered(foe, obstacles);
		const out = foe !== undefined && this.outside(foe);
		// (One wait for whichever way they're lost: from behind a car and on out of the picture is lost once, not twice.)
		this.lostFor = walled || cover || out ? this.lostFor + dt : 0;
		const lost = this.lostFor > UNSEEN;
		this.pointer.shown = out && lost;
		const hidden = walled || (cover && lost);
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

	/** Is something in the street between the camera and all there is of them, head and body? */
	private covered(foe: FighterView, obstacles: number): boolean {
		const eye = this.camera.position;
		const body = foe.rig.worldPosition("chest", this.scratch);
		// (Only what's near the line between them.)
		const x = body.x - eye.x;
		const z = body.z - eye.z;
		const l = x * x + z * z || 1;
		let n = 0;
		for (let i = 0; i < obstacles; i++) {
			const o = this.cameraObstacles[i] as Obstacle;
			const k = Math.max(0, Math.min(1, ((o.x - eye.x) * x + (o.z - eye.z) * z) / l));
			if (Math.hypot(eye.x + x * k - o.x, eye.z + z * k - o.z) < Math.hypot(o.halfX, o.halfZ)) this.block(n++, o);
		}
		if (n === 0 || blockedAlong(body, eye, this.blockers, n) === 1) return false;
		return blockedAlong(foe.rig.headAt(this.scratch), eye, this.blockers, n) < 1;
	}

	/** Are they out of the picture? If so, `pointer` is told which way. */
	private outside(foe: FighterView): boolean {
		this.camera.updateMatrixWorld();
		const at = foe.rig.worldPosition("chest", this.scratch).applyMatrix4(this.camera.matrixWorldInverse);
		if (at.z > -this.camera.near) {
			// (Behind the camera: down, and to whichever side they are.)
			this.pointer.x = at.x;
			this.pointer.y = Math.max(0.01, at.z);
			return true;
		}
		at.applyMatrix4(this.camera.projectionMatrix);
		if (Math.abs(at.x) <= 1 && Math.abs(at.y) <= 1) return false;
		this.pointer.x = at.x * this.camera.aspect;
		this.pointer.y = -at.y;
		return true;
	}

	/** Something in the street, as the `i`th box in the way of the camera's sight (see `blockedAlong`). */
	private block(i: number, o: Readonly<Obstacle>): void {
		let b = this.blockers[i];
		if (!b) {
			b = { x: 0, z: 0, yaw: 0, halfX: 0, halfZ: 0, bottom: -1, top: 0 };
			this.blockers[i] = b;
		}
		b.x = o.x;
		b.z = o.z;
		b.yaw = o.yaw;
		b.halfX = o.halfX;
		b.halfZ = o.halfZ;
		b.bottom = -1;
		b.top = o.top;
	}

	private setProps(sim: Sim): void {
		if (this.props) {
			this.arena?.remove(this.props.group);
			disposeTree(this.props.group);
		}
		this.props = sim.props ? new PropView(sim.props) : null;
		this.props?.lamps(this.weather.lamps);
		if (this.props) {
			this.props.smoking = this.effects.wisps;
			this.props.air = this.airLit;
			this.props.lighting = this.lighting;
			this.arena?.add(this.props.group);
		}
	}

	/** How much drawing work to spend: resolution, shadows and outlines. Changes nothing about the fight. */
	setQuality(q: Quality): void {
		this.quality = q;
		this.sharpen();
		if (this.width > 0) this.renderer.setSize(this.width, this.height, false);
		const shadow = this.sun.shadow;
		if (shadow.mapSize.x !== q.shadowMap) {
			shadow.mapSize.set(q.shadowMap, q.shadowMap);
			shadow.map?.setSize(q.shadowMap, q.shadowMap);
		}
		this.showDetail(q);
		this.rain.setShare(q.rain);
		this.splashes.setShare(q.rain);
		JetView.setShare(q.rain);
		this.effects.share = q.dust;
		const grading = look().grade;
		if (grading) this.grade?.setQuality(q.name !== "low", grading.grain);
	}

	/**
	 * What a graphics setting has drawn at all. Whatever it is, the warm-up has drawn everything once, so that a change
	 * of setting in a fight builds nothing. (And so the sun always casts a shadow: whether it does is written into the
	 * shader of everything lit, and turned off, three.js built them all again, in the middle of the very fight that had
	 * just been found too slow.)
	 */
	private showDetail(q: Quality): void {
		for (const ink of INKS) ink.visible = q.outlines;
		seenBySun(this.sun.shadow.camera.layers, q.shadows === "all");
	}

	/** The lines round the two of them, each frame as they're wanted: the grade's, or in ink where there's none. */
	private lineThem(): void {
		const on = this.outlines && !this.directing;
		this.grade?.outlined(on);
		for (const [i, f] of this.fighters.entries())
			f.rig.lineIn(i, on ? (OUTLINES.colours[i] ?? null) : null, this.quality.outlines);
		// (And the marker over the other one's head, when they're out of sight.)
		const other = 1 - this.follow;
		const foe = this.fighters[other];
		const over = (on ? OUTLINES.colours[other] : null) ?? foe?.look.accent;
		if (over !== undefined) (this.marker.material as THREE.MeshBasicMaterial).color.setHex(over);
	}

	/** As many pixels to the page's own as the graphics setting draws in a window this size (a film's: one). */
	private sharpen(): void {
		if (this.heldSize || this.width <= 0) return;
		const screen = window.devicePixelRatio || 1;
		this.renderer.setPixelRatio(pixelRatioFor(this.quality, this.width, this.height, screen, this.shared));
	}

	/** What's given up for the sake of the frames (see `Optimiser`), from the next one drawn on. */
	saving: Saving = NOTHING_SAVED;
	/** The share of its pixels it's drawn at now. */
	private shared = 1;

	/**
	 * Go by `saving`, before anything of a frame is drawn: another size empties the canvas, and done after, that frame
	 * would have been a black one. Nothing's built for any of it.
	 */
	private save(): void {
		const { share, spare } = this.saving;
		// (Only by day and in the dry, when there's next to nothing in a puddle but the sky. That, it has anyway.)
		this.grade?.mirrorRests(spare && this.weather.wet === 0 && this.weather.lamps === 0);
		if (share === this.shared) return;
		this.shared = share;
		this.sharpen();
	}

	/** Held at a size of its own (a film being made): the page's size is ignored until let go. */
	heldSize = false;

	resize(width: number, height: number, force = false): void {
		// (A hidden page reports no size: keep the last real one, or the camera's sums go wrong.)
		if (width <= 0 || height <= 0 || (this.heldSize && !force)) return;
		this.width = width;
		this.height = height;
		this.sharpen();
		this.renderer.setSize(width, height, false);
		this.reframe();
	}

	/** There's a screen beside the picture from here on, or it's away again; and whether the camera's on whoever's being chosen. */
	setBeside(on: boolean, onStage: boolean): void {
		this.besideScreen = on;
		this.onStage = onStage;
		this.fightCamera.showing = on && !onStage;
		this.reframe();
	}

	/**
	 * What that screen leaves of the window (null: hardly any): it's what the picture of whoever's being chosen is made for,
	 * its middle and its shape. (The rest of it's drawn as well, for the screen to be seen through.)
	 */
	set room(room: Readonly<Room> | null) {
		const was = this.beside;
		if (room === was || (room && was && ROOM.every((k) => Math.abs(room[k] - was[k]) < 1e-4))) return;
		this.beside = room;
		this.reframe();
	}

	/** The picture's shape, by the window's and what there is of it. */
	private reframe(): void {
		const { width, height, camera } = this;
		if (width <= 0 || height <= 0) return;
		const room = this.besideScreen ? this.beside : null;
		camera.clearViewOffset();
		camera.aspect = width / height;
		if (room) camera.setViewOffset(width * room.w, height * room.h, -width * room.x, -height * room.y, width, height);
		else camera.updateProjectionMatrix();
	}

	private readonly fist = new THREE.Vector3();
	private readonly crowdNeeds: CrowdFrame = {};
	/** How many cuts the director had made as the crowd was last drawn. */
	private cutsSeen = 0;
	/** Where the two of them are, about chest high: what the crowd's looking at. */
	private readonly watched: [Vec3, Vec3] = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: 0 },
	];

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
				return this.fighters[i]?.byTheNeck(this.fist) ?? null;
			}
			return null;
		};
		for (const [i, f] of sim.fighters.entries()) {
			const at = this.watched[i] as Vec3;
			at.x = f.pos.x;
			at.y = f.pos.y + centreOffset(f.def) * 1.3;
			at.z = f.pos.z;
		}
		this.crowdNeeds.fight = this.watched;
		this.crowdNeeds.wheel = this.props?.atTheWheel ?? null;
		// (Not while it's still on its way in, or on somebody coming in; and a movie's cuts from place to place.)
		this.crowdNeeds.eye = this.directing || sim.tick < 60 ? null : this.camera.position;
		this.crowdNeeds.behind = this.fightCamera.chase ? this.follow : "side";
		this.crowdNeeds.lens = this.directing ? this.camera.position : null;
		this.crowdNeeds.cut = this.directing && this.director.cuts !== this.cutsSeen;
		this.crowdNeeds.picture = this.picture;
		this.cutsSeen = this.director.cuts;
		const { destruction } = sim;
		this.crowdNeeds.stands = destruction
			? (c) => destruction.state(c) === INTACT && !destruction.masonry?.paneBroken(c)
			: undefined;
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
		this.save();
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
		for (const [i, state] of sim.fighters.entries()) this.fighters[i]?.place(state, alpha);
		for (const i of poseOrder(sim.fighters)) {
			this.fighters[i]?.update(sim.fighters[i], alpha, dt, this.fighters[1 - i]?.drawn ?? null, still);
		}
		// (Whoever's lying dead: no more happens to them, but they're drawn as everybody is.)
		for (const { view, state } of this.fallen) {
			view.place(state, 1);
			view.update(state, 1, dt, null, still);
		}
		if (dt > 0) standsOn(dt);
		// A held fighter is drawn in the grabber's hands.
		for (const [i, state] of sim.fighters.entries()) {
			// (Not in a throw: its path already puts them over the grabber's hip. Nor in Basalt's hug, with his hands
			// behind them: there they're chest to chest.)
			const finish = state.action.finish;
			const held = state.action.kind === "held" && finish !== "throw";
			const hugged = sim.fighters[1 - i]?.action.kind === "vice";
			const grabber = held && !hugged ? (this.fighters[1 - i] ?? null) : null;
			this.fighters[i]?.attachTo(grabber, dt, finish === "legSmash" ? "ankle" : "chest");
		}
		// Last: no part of anyone is ever drawn inside the floor, a wall or a block.
		const t1 = performance.now();
		if (this.clearance) {
			for (const f of this.fighters) f.keepClear(this.clearance);
			for (const [i, state] of sim.fighters.entries())
				this.fighters[i]?.drawScarf(state, alpha, this.fighters[1 - i] ?? null, this.clearance);
			for (const { view, state } of this.fallen) {
				view.keepClear(this.clearance);
				view.drawScarf(state, 1, null, this.clearance);
			}
		}
		const t2 = performance.now();
		this.flourishing(sim);
		this.comeIn(dt);
		// (The one the camera stays with comes first.)
		const order = this.follow === 1 ? [1, 0] : [0, 1];
		const a = this.fighters[order[0] as number];
		const b = this.fighters[order[1] as number];
		let inTheWay = 0;
		if (this.onStage && a) {
			const { x, y, z } = a.root.position;
			const top = a.rig.headAt(this.heads[0] as THREE.Vector3);
			const shot = stageShot({ x, y, z }, { x: top.x, y: top.y + CROWN, z: top.z }, this.camera.aspect);
			setUp(this.camera, shot);
			a.animator.eyes = shot.eye;
		} else if (this.directing && this.fighters.length >= 2) this.direct(sim, realDt, still);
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
			inTheWay = this.obstacles(sim);
			this.fightCamera.held = heldOver(sim.fighters[this.follow], sim.props);
			this.fightCamera.hurl = hurlOf(sim.fighters, this.follow);
			this.fightCamera.climbing = flightUnder(sim.fighters[this.follow], sim.destruction, this.fightCamera.onStairs);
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
		// (What there's most of is drawn only where it can be in the picture, so it's all after the camera.)
		this.picture.by(this.camera, this.sun.position);
		this.debris.look(this.picture);
		// (The crowd after the camera, as they make way for it.)
		// The camera keeps out of buildings: behind the player, side-on and in a movie alike. Behind the player, an
		// opponent a building hides is marked over their head. Side-on, with nowhere they're both seen from, the building
		// is cut open for whoever it has hidden for a moment.
		const chase = this.fightCamera.chase || this.directing;
		const walled = (i: number) => !chase && this.fightCamera.hides(order.indexOf(i) as 0 | 1);
		const chests = chase
			? NOBODY
			: this.fighters.flatMap((f, i) => {
					const { x, y, z } = f.root.position;
					return walled(i) ? [{ x, y: y + 1.2, z }] : [];
				});
		this.city?.update(alpha, this.camera, chests, realDt);
		this.mark(chase && !this.directing ? b : undefined, realDt, inTheWay);
		for (const i of [0, 1] as const) {
			const f = this.fighters[i];
			this.hiddenFor[i] = !chase && f && this.covered(f, inTheWay) ? this.hiddenFor[i] + realDt : 0;
			this.lost[i] = this.hiddenFor[i] > UNSEEN || walled(i);
		}
		runSignals((sim.tick + alpha) / TICK_RATE);
		if (this.props) {
			const sparing = this.saving.spare;
			Object.assign(this.props, { getaway: sim.getaway, flashes: this.flashes, sparing });
		}
		this.props?.update(alpha, dt, this.terrain, this.fighters);
		// (After the things in the street: one of them's sitting in one.)
		this.crowdView.update(this.terrain, dt, this.crowdFrame(sim));
		// (And where a manhole cover has been pulled out of the road, or blown out of it, the road has it no longer.)
		if (sim.props) this.city?.ground?.covers(sim.props);
		this.fire.update(
			sim.fires,
			sim.props,
			alpha,
			dt,
			this.camera,
			this.fighters.map((f) => f.root.position),
			this.terrain,
		);
		this.effects.burning(this.fire.alight, dt);
		this.sparks(sim, dt);
		if (a && b) this.flyOver(dt, a, b);
		// The street lamps' light, where they stand now, on the fight (by night), and a fire's near it, or a searchlight's.
		if (this.streetLamps && this.fighters.length >= 2) {
			const { heads } = this.streetLamps;
			const { lamps, lit: up } = this.props?.lampsAt(heads) ?? { lamps: 0, lit: 0 };
			const lit = this.city?.lampsAt(heads, lamps, up) ?? up;
			const [p, q] = this.fighters.map((f) => f.root.position) as [THREE.Vector3, THREE.Vector3];
			this.asking.length = 0;
			this.asking.push(...this.fire.alight);
			if (this.helicopter.light.level > 0) this.asking.push(this.helicopter.light);
			this.streetLamps.update(lit, (p.x + q.x) / 2, (p.z + q.z) / 2, this.asking, dt);
		}
		// (A movie's shot can be of somewhere else than where they are; a match's of one of them isn't.)
		const shown = this.flourishes ? this.roofed : 0;
		this.rain.update(dt, this.directing ? shown : this.fightCamera.under);
		if (this.city) for (const kind of CLOUD_KINDS) this.effects.raise(kind, this.city.broken[kind]);
		if (dt > 0) this.leaves(sim);
		this.marks.update(dt, terrain);
		// (Neither of them is lost in it.)
		for (const [i, near] of NEAR_WHOM.entries()) {
			const f = this.fighters[i];
			if (f) f.rig.worldPosition("chest", this.scratch);
			near.value.set(this.scratch.x, this.scratch.y, this.scratch.z, f ? 1 : 0);
		}
		if (this.steady) this.effects.shake.amount = 0;
		this.effects.update(dt, realDt, this.camera);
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
		this.splashes.update(this.camera.position, this.camera.getWorldDirection(this.scratch));
		this.grade?.step(realDt, dt);
		this.grade?.jolted(this.jolt.fringe, this.jolt.lift);
		this.jolt.flashes = this.flashes;
		this.jolt.update(realDt);
		this.lineThem();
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
			const view = this.fighters[who];
			if (view) view.armed = held;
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

	/**
	 * What sparks: metal dragging over the street, a box of live cable broken open, and whoever that has gone through. And
	 * the dust off the back wheels of a car as it's driven off.
	 */
	private sparks(sim: Sim, dt: number): void {
		const { props, getaway } = sim;
		if (!props || dt <= 0) return;
		if (getaway && this.slips(getaway, props, sim.tick)) {
			const { car } = getaway;
			const h = props.half(car);
			const at = props.position(car);
			const yaw = props.yaw(car);
			const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
			// (Thrown out behind it, the way the wheels turn; or on ahead, where they've stopped turning.)
			const back = getaway.phase === "going" ? -WHEEL_DUST.back : WHEEL_DUST.back;
			for (this.wheelDust += dt * WHEEL_DUST.puffs; this.wheelDust >= 1; this.wheelDust--) {
				const [x, z] = [(Math.random() < 0.5 ? -1 : 1) * h.x * 0.84, -h.z * 0.72];
				this.effects.scuff({ x: at.x + c * x + s * z, y: 0, z: at.z - s * x + c * z }, s * back, c * back);
			}
		}
		for (let i = 0; i < props.count; i++) {
			if (props.ploughing(i) >= 0) this.ploughed(props, i, dt);
			const fuse = props.crackling(i);
			const { shocks } = PROP_SPECS[props.kind(i)];
			if (fuse >= 0 && shocks) this.effects.spits(props.position(i), props.yaw(i), 1 - fuse / shocks.fuse, dt);
			if (props.dragging(i) === 0) continue;
			// (From whichever of its corners is down.)
			const at = props.corner(i, Math.floor(Math.random() * 8), this.touch);
			const v = props.velocity(i);
			if (at.y < 0.12) this.effects.drags(at, v.x, v.z, dt);
		}
		for (const [i, f] of sim.fighters.entries()) {
			const root = this.fighters[i]?.root.position;
			if (root && f.action.shocked && f.action.frame < SHOCK.crawls) this.effects.jolts(root, fighterHeight(f.def), dt);
		}
	}

	/**
	 * A car that has been thrown, still going along the ground: the street gives under it. Stone chipped and knocked loose
	 * all along the way, grit off the front of it, and dust from under its wheels.
	 */
	private ploughed(props: Props, i: number, dt: number): void {
		const v = props.velocity(i);
		const speed = Math.hypot(v.x, v.z);
		const at = props.position(i);
		const h = props.half(i);
		if (speed < PLOUGHED.from || 2 * at.y - props.top(i) > PLOUGHED.near) return;
		const [x, z] = [v.x / speed, v.z / speed];
		// (As far ahead of its middle, and to either side, as it reaches: it may be going broadside.)
		const yaw = props.yaw(i);
		const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
		const nose = Math.abs(x * c - z * s) * h.x + Math.abs(x * s + z * c) * h.z;
		const wide = Math.abs(x * c - z * s) * h.z + Math.abs(x * s + z * c) * h.x;
		this.ploughs += dt * speed;
		for (; this.ploughs >= PLOUGHED.every; this.ploughs -= PLOUGHED.every) {
			this.ploughSide = -this.ploughSide;
			const side = this.ploughSide * wide * PLOUGHED.wheels;
			const from = { x: at.x - z * side, y: 0, z: at.z + x * side };
			this.effects.scuff({ x: from.x - x * nose * 0.6, y: 0, z: from.z - z * nose * 0.6 }, v.x * 0.5, v.z * 0.5);
			this.crack(from.x, from.z, PLOUGHED.crack, v.x, v.z);
			this.city?.ground?.stains?.sweep(from.x, from.z, 0.6);
			this.ejecta.slide(from.x + x * nose, from.z + z * nose, v.x, v.z);
		}
	}

	/** Are its wheels slipping: pulling away, or stopped short and still on them? */
	private slips(g: Readonly<Getaway>, props: Props, tick: number): boolean {
		if (g.phase === "going") return tick - g.left < WHEEL_DUST.ticks;
		if (g.phase !== "stopped" || !props.present(g.car) || props.heldBy(g.car) >= 0) return false;
		const v = props.velocity(g.car);
		return Math.hypot(v.x, v.z) > WHEEL_DUST.down && props.position(g.car).y < props.half(g.car).y + 0.2;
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
		let n = this.obstacles(sim);
		for (let i = 0; i < n; i++) this.block(i, this.cameraObstacles[i] as Obstacle);
		const next = () => {
			let b = this.blockers[n];
			if (!b) {
				b = { x: 0, z: 0, yaw: 0, halfX: 0, halfZ: 0, bottom: 0, top: 0 };
				this.blockers[n] = b;
			}
			n++;
			return b;
		};
		for (const p of sim.crowd?.people ?? []) {
			// (Shades aren't got out of the way of: the camera's in among them.)
			if (!onFoot(p.mood)) continue;
			Object.assign(next(), { x: p.x, z: p.z, yaw: 0, halfX: 0.35, halfZ: 0.35, bottom: p.y - 0.2, top: p.y + 1.85 });
		}
		// And what's lying about of a building or stands in its rooms, with some room over and beside it: right by the
		// camera, the line to somebody can go just over a lump of rubble that fills most of the picture.
		const r = DIRECTING.beside;
		this.city?.clutter((c, h) =>
			Object.assign(next(), {
				x: c.x,
				z: c.z,
				yaw: 0,
				halfX: h.x + r,
				halfZ: h.z + r,
				bottom: c.y - h.y,
				top: c.y + h.y + r,
			}),
		);
		this.blockerCount = n;
		if (this.steady) this.director.rig.cars = carsIn(sim.props, this.propBoxes);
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
				facing: [forwardOf(sim.fighters[0]), forwardOf(sim.fighters[1])],
				flying: [flying(0), flying(1)],
				dead: sim.laid.map((l) => l.pos),
			},
			dt,
			still,
		);
	}

	/** What might stand between the camera and its fighter (see `streetObstacles`). Fills `cameraObstacles`; returns how many. */
	private obstacles(sim: Sim): number {
		return streetObstacles(sim.props, sim.fighters[this.follow].pos, this.propBoxes, this.cameraObstacles);
	}

	/** Where a point in the world is on screen: 0..1 from the top left (clamped to the screen). */
	toScreen(p: Readonly<{ x: number; y: number; z: number }>): { x: number; y: number } {
		const v = this.scratch.set(p.x, p.y, p.z).project(this.camera);
		if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return { x: 0.5, y: 0.5 };
		return { x: Math.max(0, Math.min(1, (v.x + 1) / 2)), y: Math.max(0, Math.min(1, (1 - v.y) / 2)) };
	}

	/** The same, or null for one that's out of it (or behind the camera). */
	inPicture(p: Readonly<{ x: number; y: number; z: number }>): { x: number; y: number } | null {
		const v = this.scratch.set(p.x, p.y, p.z).project(this.camera);
		if (!(Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1)) return null;
		return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
	}

	/**
	 * The air round the camera, for the ear: rain and a roof over it as they're drawn (see the call to `rain.update`).
	 */
	get air(): Air {
		const { rain, wet } = this.weather;
		return { rain, wet, under: this.directing ? this.roofed : this.fightCamera.under, rotor: this.helicopter.at };
	}

	/** (A movie's camera is now here, now there: for the ear it's under a roof as far as the two of them are.) */
	private get roofed(): number {
		const under = (p: THREE.Vector3) => (this.city?.clearTo(p, { x: p.x, y: p.y + 4, z: p.z }, true) ?? 1) < 1;
		return this.heads.filter(under).length / 2;
	}

	/** Where a point in the world sits for the ear (see `heardAt`); at a `glance`, never mind the walls between. */
	locate(p: Readonly<{ x: number; y: number; z: number }>, glance = false): Voice {
		if (this.directing) return heardAt(p, this.camera, false, EAR.film);
		return heardAt(p, this.camera, !glance && this.city?.walled(this.camera.position, p));
	}

	/** The feet that came down as the fighters were last drawn, for the ear (see `Feet`). */
	steps(sim: Sim): readonly Step[] {
		this.stepped.length = 0;
		for (const f of sim.fighters) this.fighters[f.index]?.steps(f, this.stepped);
		return this.stepped;
	}

	/** What a foot comes down on at a point in the world, for the ear (see `Underfeet`). */
	underfoot(p: Readonly<{ x: number; y: number; z: number }>): Underfoot {
		return this.underfeet.at(p, {
			prop: this.props?.madeUnder(p) ?? null,
			rubble: this.city?.rubbleAt(p) ?? false,
			height: this.terrain?.heightAt(p.x, p.z) ?? 0,
			stones: this.city?.ground?.paving ?? null,
			floors: this.floors.damage,
			wet: this.weather.wet,
		});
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

/** What a hero's view is kept under: their name, their colours and what's drawn on them (the same hero in another suit is another view). */
/** Put a fighter out of sight, cape and all. */
function hide(f: FighterView): void {
	f.root.visible = false;
	for (const o of f.loose) o.visible = false;
}

function heroKey(def: Readonly<FighterDef>): string {
	const l = def.look;
	return `${def.name}:${l.suit?.pattern ?? ""}:${l.primary}:${l.secondary}:${l.accent}:${l.cape?.color ?? ""}:${l.cape?.lining ?? ""}:${l.eyes ?? ""}`;
}
