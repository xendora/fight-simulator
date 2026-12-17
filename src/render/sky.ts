import {
	dot,
	exponentialHeightFogFactor,
	float,
	fog,
	max,
	mix,
	normalize,
	positionLocal,
	pow,
	rangeFogFactor,
	smoothstep,
	uniform,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { Light, Look } from "./look";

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
		// (Inside the far plane, drawn behind everything, and always round the camera.)
		this.mesh.scale.setScalar(420);
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = -10;
	}

	/** Keep the dome centred on the camera. */
	follow(camera: THREE.Camera): void {
		this.mesh.position.copy(camera.position);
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
		const target = generator.fromScene(scene, 0.04, 0.1, 100, into ? { renderTarget: into } : {});
		this.target ??= target as THREE.RenderTarget;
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
	const above = mix(horizon, zenith, smoothstep(0.02, 0.6, y));
	const below = mix(horizon, ground, smoothstep(0.0, 0.18, y.negate()));
	const base = mix(below, above, smoothstep(-0.01, 0.01, y));
	// A band of haze along the horizon.
	const band = float(1).sub(smoothstep(0.0, 0.14, y.abs()));
	const hazed = mix(base, haze, band.mul(0.55));
	// Where the sun is behind the cloud: a wide glow and a brighter middle (no hard disc on an overcast day).
	const toSun = max(dot(dir, sunDir), 0);
	const glow = pow(toSun, float(8))
		.mul(0.22)
		.add(pow(toSun, float(96)).mul(0.9));
	const color = hazed.add(sunColor.mul(glow).mul(smoothstep(-0.05, 0.05, y)));

	const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
	m.colorNode = color;
	m.fog = false;
	return m;
}

/**
 * The look's fog as a node: distance fog in the horizon's colour, thickened
 * near the ground by haze lying in the streets. (Null in a look with no
 * ground haze: the scene's plain distance fog does.) `relight` puts it in
 * another light.
 */
export function fogNode(lk: Look): { node: THREE.Node; relight: (l: Light) => void } | null {
	if (lk.heightFog.density <= 0) return null;
	const color = uniform(new THREE.Color(lk.sky.horizon));
	const near = uniform(lk.fog.near);
	const far = uniform(lk.fog.far);
	const range = rangeFogFactor(near, far);
	const low = exponentialHeightFogFactor(float(lk.heightFog.density), float(lk.heightFog.height));
	return {
		node: fog(color, max(range, (low as typeof range).mul(0.6))),
		relight: (l) => {
			color.value.setHex(l.sky.horizon);
			near.value = l.fog.near;
			far.value = l.fog.far;
		},
	};
}
