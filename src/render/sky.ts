import {
	atan,
	cameraPosition,
	dot,
	exponentialHeightFogFactor,
	Fn,
	float,
	floor,
	fog,
	fract,
	fwidth,
	If,
	max,
	mix,
	normalize,
	positionLocal,
	positionWorld,
	pow,
	rangeFogFactor,
	smoothstep,
	step,
	uniform,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { Light, Look } from "./look";
import { hashNode } from "./street";
import { WEATHER } from "./weather";

/**
 * Whether a city stands round the fight (1) or not (0): the far city drawn in the sky past the skyline. Set by the
 * city's view as it's put in the scene and taken out (`CityView`), so the plain has an empty horizon.
 */
export const FAR_CITY = uniform(0);

/**
 * The far city in the sky, past the last of the skyline's buildings: rows of blocks one behind another, each row
 * paler and lower than the one in front of it, so they go back into the haze. Heights are the sine of how far over
 * the horizon a row's tops stand; `cells` is how many blocks round the whole horizon; `shade` how far toward the
 * dark of the horizon it is (the rest is the sky's own colour). Lit windows are in the nearest row, by night.
 */
const FAR_ROWS = [
	{ cells: 260, low: 0.006, high: 0.03, shade: 0.12, salt: 0.17 },
	{ cells: 180, low: 0.01, high: 0.05, shade: 0.2, salt: 0.43 },
	{ cells: 120, low: 0.004, high: 0.075, shade: 0.3, salt: 0.71 },
] as const;
/** How far toward the zenith's colour the haze goes, looking straight up (0: the horizon's, whichever way). */
const FOG_UP = 0.85;
/** Where the dome comes among what's drawn: first, under everything, or after everything solid. */
const SKY_FIRST = -10;
const SKY_LAST = 1000;
/** The highest any far block stands (the sine of how far over the horizon), with a little to spare. */
const FAR_TOP = 0.14;
const FAR_LIGHTS = { color: 0xffc58a, strength: 0.55, share: 0.22 };
/**
 * The dome's shape, for its shader and for `skyOver`: from the horizon's colour to the zenith's, and to the ground's
 * below it (by the sine of how far up or down); the haze along the horizon, how deep and how thick; and the glow round
 * the sun, a wide lobe and a tight one (its power, and how bright).
 */
const DOME = {
	up: [0.02, 0.6],
	down: [0, 0.18],
	band: 0.14,
	haze: 0.55,
	glow: [
		{ power: 8, bright: 0.22 },
		{ power: 96, bright: 0.9 },
	],
} as const;

/**
 * The sky of a look that has one: a dome round the camera, darker overhead
 * and hazy at the horizon, with a soft glow where the sun is behind the
 * cloud. Drawn as a shader on a sphere (nothing painted), and the same
 * shader, rendered once into a cube and blurred, lights everything physically
 * based from the sky's own colours (`environment`).
 */
export class Sky {
	readonly mesh: THREE.Mesh;
	private readonly material: THREE.MeshBasicNodeMaterial;
	private readonly colours: ReturnType<typeof skyColours>;
	/** Where its light is kept: rendered into again in another light, so nothing lit by it has to be built again. */
	private target: THREE.RenderTarget | null = null;

	constructor(lk: Light) {
		this.colours = skyColours(lk);
		this.material = skyMaterial(this.colours);
		this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), this.material);
		this.mesh.name = "sky";
		// (Inside the far plane, behind everything, and always round the camera.)
		this.mesh.scale.setScalar(420);
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = SKY_FIRST;
	}

	/**
	 * Keep the dome centred on the camera. Round a city it's drawn after what's solid, so it's worked out only where
	 * it's seen (drawn first, it was worked out over the whole picture, and the buildings drawn over it): all of a
	 * city is well inside the dome. The plain's ground runs on past it to the horizon, so there it's drawn first,
	 * and the ground over it.
	 */
	follow(camera: THREE.Camera): void {
		this.mesh.position.copy(camera.position);
		this.mesh.renderOrder = FAR_CITY.value > 0 ? SKY_LAST : SKY_FIRST;
	}

	/** Another light (only uniforms change; `environment` has to be rendered again after it). */
	relight(lk: Light): void {
		const c = this.colours;
		c.zenith.value.setHex(lk.sky.zenith);
		c.horizon.value.setHex(lk.sky.horizon);
		c.ground.value.setHex(lk.sky.ground);
		c.haze.value.setHex(lk.sky.haze);
		c.sunColor.value.setHex(lk.sun.color).multiplyScalar(lk.glow ?? 1);
		c.sunDir.value.set(...lk.sun.from).normalize();
	}

	/**
	 * Light from the sky, for physically based materials: the dome rendered
	 * into a cube and blurred to every roughness. Built once a light (it takes
	 * tens of milliseconds), before anything is drawn.
	 */
	environment(renderer: THREE.WebGPURenderer): THREE.Texture {
		const scene = new THREE.Scene();
		const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), this.material);
		dome.scale.setScalar(50);
		scene.add(dome);
		const generator = new THREE.PMREMGenerator(renderer);
		const into = this.target as unknown as THREE.CubeRenderTarget | null;
		// (Without the far city: the light is the sky's, whichever place it's in.)
		const far = FAR_CITY.value;
		FAR_CITY.value = 0;
		const target = generator.fromScene(scene, 0.04, 0.1, 100, into ? { renderTarget: into } : {});
		this.target ??= target as THREE.RenderTarget;
		FAR_CITY.value = far;
		generator.dispose();
		dome.geometry.dispose();
		return target.texture;
	}
}

/** The sky's colours, and where the sun is in it, as uniforms. */
function skyColours(lk: Light) {
	return {
		zenith: uniform(new THREE.Color(lk.sky.zenith)),
		horizon: uniform(new THREE.Color(lk.sky.horizon)),
		ground: uniform(new THREE.Color(lk.sky.ground)),
		haze: uniform(new THREE.Color(lk.sky.haze)),
		sunColor: uniform(new THREE.Color(lk.sun.color)),
		sunDir: uniform(new THREE.Vector3(...lk.sun.from).normalize()),
	};
}

function skyMaterial(colours: ReturnType<typeof skyColours>): THREE.MeshBasicNodeMaterial {
	const { zenith, horizon, ground, haze, sunColor, sunDir } = colours;
	const dir = normalize(positionLocal);
	const y = dir.y;
	// Up from the horizon to the zenith; down from it to the ground's colour, quickly.
	const above = mix(horizon, zenith, smoothstep(...DOME.up, y));
	const below = mix(horizon, ground, smoothstep(...DOME.down, y.negate()));
	const base = mix(below, above, smoothstep(-0.01, 0.01, y));
	// A band of haze along the horizon.
	const band = float(1).sub(smoothstep(0.0, DOME.band, y.abs()));
	const hazed = mix(base, haze, band.mul(DOME.haze));
	// Where the sun is behind the cloud: a wide glow and a brighter middle (no hard disc on an overcast day).
	const toSun = max(dot(dir, sunDir), 0);
	const [wide, tight] = DOME.glow;
	const glow = pow(toSun, float(wide.power))
		.mul(wide.bright)
		.add(pow(toSun, float(tight.power)).mul(tight.bright));
	const sky = hazed.add(sunColor.mul(glow).mul(smoothstep(-0.05, 0.05, y)));
	const soft = fwidth(y).max(0.0004);
	// (Worked out only in the band at the horizon it stands in, and only round a city: the most of the sky, above it,
	// is a few colours mixed. A branch on where the pixel is, so whole stretches of the sky skip it together.)
	const result = Fn(() => {
		const out = vec3(sky).toVar();
		If(y.lessThan(FAR_TOP).and(y.greaterThan(-0.01)).and(FAR_CITY.greaterThan(0)), () => {
			out.assign(farCity(sky, dir, y, soft, horizon, zenith));
		});
		return out;
	})();
	const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
	m.colorNode = result;
	m.fog = false;
	return m;
}

/**
 * What the sky (or, `down`, the ground under it) lays on something flat facing it, as a white one would give it back:
 * what the environment map does for anything physically based, for what's lit without it (see `dust.ts`). The dome's
 * own colours, by how much of each is overhead, and the glow round the sun.
 */
export function skyOver(l: Light, down: boolean, out: THREE.Color): THREE.Color {
	const smooth = (a: number, b: number, v: number) => {
		const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
		return t * t * (3 - 2 * t);
	};
	const [far, horizon, haze] = [new THREE.Color(), new THREE.Color(l.sky.horizon), new THREE.Color(l.sky.haze)];
	const c = new THREE.Color();
	const [from, to] = down ? DOME.down : DOME.up;
	out.setRGB(0, 0, 0);
	const rings = 32;
	for (let k = 0; k < rings; k++) {
		// (As much of what it gets comes from each ring as from any other.)
		const y = Math.sqrt((k + 0.5) / rings);
		c.copy(horizon).lerp(far.setHex(down ? l.sky.ground : l.sky.zenith), smooth(from, to, y));
		c.lerp(haze, (1 - smooth(0, DOME.band, y)) * DOME.haze);
		out.add(c);
	}
	out.multiplyScalar(1 / rings);
	if (down) return out;
	const high = Math.max(0, new THREE.Vector3(...l.sun.from).normalize().y);
	let glow = 0;
	for (const { power, bright } of DOME.glow) glow += (bright * 2 * high) / (power + 1);
	return out.add(c.setHex(l.sun.color).multiplyScalar(glow * (l.glow ?? 1)));
}

/** The far city drawn over the sky's colour `color`, in the band at the horizon. */
function farCity(
	sky: THREE.Node<"vec3">,
	dir: THREE.Node<"vec3">,
	y: THREE.Node<"float">,
	soft: THREE.Node<"float">,
	horizon: ReturnType<typeof skyColours>["horizon"],
	zenith: ReturnType<typeof skyColours>["zenith"],
): THREE.Node<"vec3"> {
	let color = sky;
	// The far city: each row of blocks drawn over the one behind, in the horizon's colour darkened by how near.
	const round = atan(dir.z, dir.x)
		.div(Math.PI * 2)
		.add(0.5);
	const dark = horizon.mul(0.5).add(zenith.mul(0.08));
	let front: THREE.Node<"float"> = float(0);
	let frontAt: THREE.Node<"float"> = float(0);
	for (const row of FAR_ROWS) {
		const at = round.mul(row.cells);
		const cell = floor(at);
		const x = fract(at);
		const r = hashNode(cell.add(row.salt * 1000));
		const r2 = hashNode(cell.mul(1.37).add(row.salt * 1000 + 0.5));
		// A block's top, and on some a narrower tower on it; a narrow gap between blocks now and then.
		const tower = step(0.62, r2).mul(step(0.3, x)).mul(step(x, 0.62));
		const gap = step(0.8, r).mul(step(0.86, x));
		const top = float(row.low)
			.add(r.mul(r).mul(row.high - row.low))
			.add(tower.mul(r2).mul(row.high * 0.7))
			.mul(float(1).sub(gap.mul(0.6)));
		const cover = smoothstep(top.add(soft), top.sub(soft), y).mul(FAR_CITY);
		color = mix(color, mix(color, dark, row.shade), cover);
		front = cover;
		frontAt = at;
	}
	// Its lit windows by night: specks in the nearest row, under its tops.
	const across = frontAt.mul(14);
	const up = y.div(0.0035);
	const speck = hashNode(floor(across).mul(7.31).add(floor(up).mul(113.1)));
	const lit = step(float(1).sub(FAR_LIGHTS.share), speck)
		.mul(smoothstep(0.15, 0.35, fract(across)).mul(smoothstep(0.85, 0.65, fract(across))))
		.mul(smoothstep(0.2, 0.4, fract(up)).mul(smoothstep(0.8, 0.6, fract(up))))
		.mul(step(0.001, y))
		.mul(front)
		.mul(WEATHER.lamps);
	color = color.add(
		vec3(...new THREE.Color(FAR_LIGHTS.color).toArray())
			.mul(lit)
			.mul(FAR_LIGHTS.strength),
	);

	return color;
}

/**
 * The look's fog as a node: distance fog in the horizon's colour, thickened
 * near the ground by haze lying in the streets. (Null in a look with no
 * ground haze: the scene's plain distance fog does.) Looking up, the haze is
 * the sky's colour that way, toward the zenith's, as the dome is: so a tall
 * tower far off fades into the sky behind it, not into a pale grey against
 * blue. `relight` puts it in another light.
 */
export function fogNode(lk: Look): { node: THREE.Node; relight: (l: Light) => void } | null {
	if (lk.heightFog.density <= 0) return null;
	const color = uniform(new THREE.Color(lk.sky.horizon));
	const zenith = uniform(new THREE.Color(lk.sky.zenith));
	const near = uniform(lk.fog.near);
	const far = uniform(lk.fog.far);
	const range = rangeFogFactor(near, far);
	const low = exponentialHeightFogFactor(float(lk.heightFog.density), float(lk.heightFog.height));
	const up = positionWorld.sub(cameraPosition).normalize().y;
	const toward = mix(color, zenith, smoothstep(0.05, 0.6, up).mul(FOG_UP));
	return {
		node: fog(toward, max(range, (low as typeof range).mul(0.6))),
		relight: (l) => {
			color.value.setHex(l.sky.horizon);
			zenith.value.setHex(l.sky.zenith);
			near.value = l.fog.near;
			far.value = l.fog.far;
		},
	};
}
