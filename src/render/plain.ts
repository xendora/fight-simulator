import { attribute, clamp, color, float, materialColor, mix, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import type { CityDef } from "../content/city";
import { canvasTexture } from "./facade";
import { look } from "./look";
import { surfaceNodes } from "./surfaces";

/**
 * The plain (see content/plain.ts), drawn: dry brown earth running out to
 * the horizon, and along it the ragged outline of a city, far off.
 */

/** The earth, as light as it is where the dust lies, and turned over where it's been broken (sRGB). */
const EARTH = 0x86705f;
const TURNED = new THREE.Color(0x463a33);
/** How far the ground runs, and how far off the city is (metres). */
const FAR = 320;
const CITY = {
	ring: 205,
	deep: 30,
	blocks: 420,
	low: 2.5,
	high: 15,
	gritty: 0x2d272b,
	hazeGritty: 0x4c4244,
	comic: 0x383136,
	hazeComic: 0x4c4448,
};

/** Steady numbers (the same plain every visit). */
function dice(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
}

const css = (hex: number) => `#${hex.toString(16).padStart(6, "0")}`;

const painted = new WeakMap<CityDef, THREE.CanvasTexture>();

/** The earth where it can be dug, painted: hardly anything on it, only where it is paler and darker. (Kept a place.) */
export function plainSheet(city: CityDef): THREE.CanvasTexture {
	const kept = painted.get(city);
	if (kept) return kept;
	const size = 1024;
	const made = canvasTexture(size, size, (g) => {
		const rand = dice(41);
		g.fillStyle = css(EARTH);
		g.fillRect(0, 0, size, size);
		for (let i = 0; i < 150; i++) {
			const x = rand() * size;
			const y = rand() * size;
			const r = (0.02 + rand() * 0.07) * size;
			// (Kept off the edges, so it meets the ground beyond it without a line.)
			if (Math.min(x, y, size - x, size - y) < r) continue;
			const patch = g.createRadialGradient(x, y, 0, x, y, r);
			const pale = rand() > 0.5;
			patch.addColorStop(0, pale ? "rgba(190,160,140,0.10)" : "rgba(40,24,18,0.12)");
			patch.addColorStop(1, "rgba(0,0,0,0)");
			g.fillStyle = patch;
			g.fillRect(x - r, y - r, r * 2, r * 2);
		}
	});
	painted.set(city, made);
	return made;
}

/**
 * Dry earth. With `map`, it's the ground that can be dug: its vertex colours
 * say how broken it is (pulled toward `dirt`), as the street's do.
 */
export function plainMaterial(map: THREE.Texture | null, dirt: THREE.Color | null = null): THREE.Material {
	if (look().shading !== "pbr")
		return new THREE.MeshStandardMaterial(
			map ? { map, roughness: 1, vertexColors: true } : { color: EARTH, roughness: 1 },
		);
	const m = new THREE.MeshStandardNodeMaterial({
		color: map ? 0xffffff : EARTH,
		map,
		roughness: 0.95,
		metalness: 0,
	});
	m.name = "plain";
	const grit = surfaceNodes("asphalt", {
		mapping: "world",
		tile: 2.6,
		macro: true,
		roughness: [0.86, 1],
		variation: 0.28,
		cavity: 0.3,
		relief: 0.4,
	});
	const earth = materialColor.rgb.mul(grit.color);
	let colour = earth;
	if (map && dirt) {
		const pulled = float(1).sub(attribute<"vec3">("color", "vec3").x);
		const broken = clamp(pulled.div(1 - dirt.r), 0, 1);
		colour = mix(earth, color(TURNED).mul(grit.color), broken.mul(0.8));
	}
	m.colorNode = vec4(colour, 1);
	m.roughnessNode = grit.roughness;
	m.normalNode = grit.normal;
	return m;
}

/** The ground past where it can be dug, out to the horizon (none under that part: a crater would show it). */
export function plainBeyond(dug: number): THREE.Mesh[] {
	const ground = plainMaterial(null);
	return (
		[
			[0, -(dug + FAR) / 2, FAR * 2, FAR - dug],
			[0, (dug + FAR) / 2, FAR * 2, FAR - dug],
			[-(dug + FAR) / 2, 0, FAR - dug, dug * 2],
			[(dug + FAR) / 2, 0, FAR - dug, dug * 2],
		] as const
	).map(([x, z, w, d]) => {
		const strip = new THREE.Mesh(new THREE.PlaneGeometry(w, d), ground);
		strip.rotation.x = -Math.PI / 2;
		strip.position.set(x, 0.002, z);
		strip.receiveShadow = true;
		return strip;
	});
}

/** The city along the horizon, all round: no more than its outline, in two depths of haze. */
export function plainSkyline(): THREE.InstancedMesh {
	const flat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
	const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), flat, CITY.blocks);
	mesh.name = "far city";
	mesh.frustumCulled = false;
	const rand = dice(97);
	const near = new THREE.Color(look().shading === "pbr" ? CITY.gritty : CITY.comic);
	const haze = new THREE.Color(look().shading === "pbr" ? CITY.hazeGritty : CITY.hazeComic);
	const at = new THREE.Matrix4();
	const place = new THREE.Vector3();
	const turn = new THREE.Quaternion();
	const size = new THREE.Vector3();
	const up = new THREE.Vector3(0, 1, 0);
	const tone = new THREE.Color();
	for (let i = 0; i < CITY.blocks; i++) {
		const angle = (i / CITY.blocks) * Math.PI * 2 + rand() * 0.05;
		const back = i % 2;
		const r = CITY.ring + back * CITY.deep + rand() * 12;
		// (Mostly low, a tower here and there, and the further ones a little taller so they show over the rest.)
		const tall = CITY.low + back * 2.5 + rand() ** 4 * (CITY.high - CITY.low);
		at.compose(
			place.set(Math.cos(angle) * r, tall / 2 - 0.5, Math.sin(angle) * r),
			turn.setFromAxisAngle(up, -angle),
			size.set(5, tall, 2.5 + rand() * rand() * 12),
		);
		mesh.setMatrixAt(i, at);
		mesh.setColorAt(i, tone.copy(near).lerp(haze, back * 0.45 + rand() * 0.12));
	}
	return mesh;
}
