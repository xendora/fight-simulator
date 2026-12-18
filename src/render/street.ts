import {
	attribute,
	cameraViewMatrix,
	clamp,
	color,
	float,
	fract,
	fwidth,
	materialColor,
	max,
	min,
	mix,
	normalWorld,
	positionWorld,
	smoothstep,
	step,
	texture,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { CityDef } from "../content/city";
import { muted } from "./look";
import { PLAZA, SLAB, SLAB_ORIGIN, streetColours, streetMask } from "./streetPaint";
import { surface, surfaceNodes } from "./surfaces";
import { LAMP, lampPools, WEATHER } from "./weather";

/**
 * The materials of the street in the gritty look (physically based): the
 * ground, the boundary walls, and the wet asphalt beyond the block.
 *
 * The ground is one material, one shader program, for the whole block: the
 * painted layout (`streetPaint.ts`) says what colour each place is and what
 * it is made of, and tiling surfaces laid in world space give it its grain,
 * relief and gloss, so it is sharp close up. Where the mask says it's wet,
 * puddles lie flat and glossy and darker, and reflect the sky. Broken ground
 * (a crater) is bare earth and broken concrete.
 */

/** Width of a joint between paving slabs, either side of its line (metres). */
const JOINT = 0.008;
/** Bare earth and broken concrete, where the ground has been broken. */
const EARTH = new THREE.Color(0x3b332a);
const CRUSHED = new THREE.Color(0x6a665f);

/**
 * The street's material. With `dirt` (the colour a terrain's vertex colours
 * are pulled toward where it's broken), it reads how broken the ground is
 * from them; without, it's a flat street that never breaks.
 */
export function streetMaterial(city: CityDef, dirt: THREE.Color | null): THREE.MeshStandardNodeMaterial {
	const colours = streetColours(city);
	const mask = streetMask(city);
	const half = city.halfSize;
	const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
	m.name = "street";
	const p = positionWorld;
	// (The canvases' rows run from −z to +z, and their textures are flipped: v is 1 at −z.)
	const at = vec2(
		p.x.add(half).div(2 * half),
		float(half)
			.sub(p.z)
			.div(2 * half),
	);
	const paint = texture(colours, at).rgb;
	const zone = texture(mask, at);
	const paved = zone.x;
	const indoor = zone.z;
	const outdoor = float(1).sub(indoor);

	const asphalt = surfaceNodes("asphalt", {
		mapping: "world",
		tile: 2,
		macro: true,
		roughness: [0.62, 0.95],
		variation: 0.3,
		cavity: 0.45,
		relief: 0.5,
	});
	const concrete = surfaceNodes("concrete", {
		mapping: "world",
		tile: 1.5,
		roughness: [0.6, 0.95],
		variation: 0.3,
		cavity: 0.5,
		relief: 0.8,
	});

	// The joints between paving slabs: big slabs on the plaza, smaller ones on the pavements.
	const inPlaza = step(p.x.abs(), float(PLAZA)).mul(step(p.z.abs(), float(PLAZA)));
	const pitch = mix(float(SLAB / 2), float(SLAB), inPlaza);
	const q = fract(p.xz.sub(SLAB_ORIGIN).div(pitch)).sub(0.5).abs();
	const fromJoint = min(float(0.5).sub(q.x), float(0.5).sub(q.y)).mul(pitch);
	const aa = fwidth(fromJoint).max(0.0001);
	// (Fading out where a pixel is much wider than a joint, so far off it doesn't shimmer.)
	const joint = float(1)
		.sub(smoothstep(aa.negate().add(JOINT), aa.add(JOINT), fromJoint))
		.mul(clamp(float(JOINT * 4).div(aa), 0, 1))
		.mul(paved)
		.mul(outdoor);

	const flat = cameraViewMatrix.mul(vec4(normalWorld, 0)).xyz.normalize();
	const outside = mix(paint.mul(asphalt.color), paint.mul(concrete.color), paved).mul(float(1).sub(joint.mul(0.65)));
	// (Indoors: the floor as painted, with only a little of the concrete's unevenness.)
	const inside = paint.mul(concrete.color.mul(0.2).add(0.8));
	let colour = mix(outside, inside, indoor);
	let rough = mix(mix(asphalt.roughness, concrete.roughness, paved).add(joint.mul(0.05)), float(0.55), indoor);
	let normal = mix(mix(asphalt.normal, concrete.normal, paved), flat, indoor);

	// Water stands in the low places: the mask's wet patches and gutters, its edge following the grain, and in joints.
	const height = mix(asphalt.detail.w, concrete.detail.w, paved);
	const level = zone.y.add(height.sub(0.5).mul(0.4)).add(joint.mul(0.08));
	// (Rained on, the water stands in far more of the low places, and the rest of it is dark with the wet.)
	const sink = WEATHER.wet.mul(0.16);
	let puddle = smoothstep(float(0.5).sub(sink), float(0.57).sub(sink), level).mul(outdoor);
	let damp = max(smoothstep(0.12, 0.5, level), WEATHER.wet.mul(0.9)).mul(outdoor);

	if (dirt) {
		// Broken ground: bare earth with lumps of broken concrete through it, dry and rough.
		const pulled = float(1).sub(attribute<"vec3">("color", "vec3").x);
		const broken = clamp(pulled.div(1 - dirt.r), 0, 1);
		const lumps = smoothstep(0.52, 0.6, concrete.detail.w.add(asphalt.detail.z.sub(0.5).mul(0.6)));
		const earth = mix(color(EARTH), color(CRUSHED).mul(concrete.color), lumps);
		colour = mix(colour, earth, broken);
		rough = mix(rough, float(0.97), broken);
		normal = mix(normal, concrete.normal, broken);
		puddle = puddle.mul(float(1).sub(broken));
		damp = damp.mul(float(1).sub(broken));
	}

	colour = colour
		.mul(mix(float(1), mix(float(0.82), float(0.66), WEATHER.wet), damp))
		.mul(mix(float(1), float(0.6), puddle));
	// (Rained on, all of it is glossy with the water on it, and shows the sky.)
	rough = mix(rough, rough.mul(mix(float(0.8), float(0.3), WEATHER.wet)), damp);
	rough = mix(rough, float(0.06), puddle);
	normal = mix(normal, flat, puddle).normalize();
	m.colorNode = vec4(colour, 1);
	m.roughnessNode = rough;
	m.normalNode = normal;
	// Lit, a street lamp's light lies in a pool on the ground under it (out of doors: none in through the walls).
	m.emissiveNode = colour.mul(color(LAMP.color)).mul(lampPools().mul(outdoor).mul(LAMP.strength));
	return m;
}

let wall: THREE.MeshStandardNodeMaterial | null = null;

/**
 * Worn concrete for the boundary walls (their faces, which dent, and the
 * blocks behind them): one material for all of them, so one program. Its
 * meshes must have vertex colours (white, or darker where broken).
 * Grime and splash at the foot, rain streaks run down from the top.
 */
export function wallMaterial(): THREE.MeshStandardNodeMaterial {
	if (wall) return wall;
	const m = new THREE.MeshStandardNodeMaterial({
		color: muted(0xb8b4ab, 1.2),
		roughness: 0.85,
		metalness: 0,
		vertexColors: true,
	});
	m.name = "boundary wall";
	const c = surfaceNodes("concrete", {
		mapping: "world",
		tile: 2.5,
		macro: true,
		roughness: [0.72, 0.96],
		variation: 0.35,
		// (Smooth-cast: from the chase camera's height a stronger relief reads as rough render.)
		cavity: 0.3,
		relief: 0.22,
	});
	const y = positionWorld.y;
	const along = positionWorld.x.add(positionWorld.z);
	// Streaks: the concrete's own variation, stretched far down the wall (a hand's width across).
	const run = texture(surface("concrete").detail, vec2(along.mul(1.4), y.mul(0.02))).z;
	const streak = smoothstep(0.46, 0.62, run);
	const foot = float(1).sub(smoothstep(0, 1.1, y));
	const top = smoothstep(1.2, 3, y);
	const grime = clamp(foot.mul(0.75).add(streak.mul(foot.mul(0.6).add(top.mul(0.7)).add(0.15))), 0, 1);
	const splash = float(1).sub(smoothstep(0, 0.35, y));
	const stained = mix(vec3(1, 1, 1), vec3(0.4, 0.37, 0.32), grime);
	m.colorNode = vec4(
		materialColor.rgb
			.mul(c.color)
			.mul(stained)
			.mul(mix(float(1), float(0.8), splash)),
		1,
	);
	m.roughnessNode = mix(c.roughness, float(0.45), splash.mul(0.8));
	m.normalNode = c.normal;
	wall = m;
	return m;
}

/** Dark wet asphalt, for the streets beyond the block. */
export function beyondMaterial(): THREE.MeshStandardNodeMaterial {
	const m = new THREE.MeshStandardNodeMaterial({ color: 0x24231f, roughness: 0.4, metalness: 0 });
	m.name = "beyond";
	const a = surfaceNodes("asphalt", {
		mapping: "world",
		tile: 2,
		macro: true,
		roughness: [0.14, 0.55],
		variation: 0.35,
		cavity: 0.5,
	});
	m.colorNode = vec4(materialColor.rgb.mul(a.color), 1);
	m.roughnessNode = a.roughness;
	m.normalNode = a.normal;
	return m;
}

/** Broken paving lying round a crater: lumps of concrete, lit. */
export function rubbleMaterial(tint: number = muted(0x75716b)): THREE.MeshStandardNodeMaterial {
	const m = new THREE.MeshStandardNodeMaterial({ color: tint, roughness: 0.9, metalness: 0 });
	m.name = "crater rubble";
	const c = surfaceNodes("concrete", {
		mapping: "world",
		tile: 0.6,
		roughness: [0.75, 0.98],
		variation: 0.45,
		cavity: 0.7,
	});
	m.colorNode = vec4(materialColor.rgb.mul(c.color), 1);
	m.roughnessNode = c.roughness;
	m.normalNode = c.normal;
	return m;
}

/**
 * The cracks in broken ground (the gritty look): what concrete and tarmac do
 * under a blow. Fine, jagged cracks running out from the hole, each thinner
 * and fainter as it goes and some forking, broken rings of cracks round it
 * where the surface has split into pieces, the edges of the cracks chipped
 * pale, and the middle crushed dark. Painted once (512 px across a patch).
 */
export function groundCracks(): THREE.CanvasTexture {
	const size = 512;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const c = size / 2;
	let seed = 19;
	const rand = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	// Crushed and dirty in the middle, fading out well inside the patch.
	const shade = g.createRadialGradient(c, c, 0, c, c, c * 0.8);
	shade.addColorStop(0, "rgba(22,20,17,0.7)");
	shade.addColorStop(0.45, "rgba(38,34,30,0.38)");
	shade.addColorStop(0.75, "rgba(55,50,44,0.12)");
	shade.addColorStop(1, "rgba(55,50,44,0)");
	g.fillStyle = shade;
	g.fillRect(0, 0, size, size);
	g.lineCap = "round";
	g.lineJoin = "round";
	/** A crack from (x, y) going `a`, for `steps` jagged steps of about `len`, thinning from `w`; it may fork. */
	const crack = (
		x: number,
		y: number,
		a: number,
		steps: number,
		len: number,
		w: number,
		alpha: number,
		forks: number,
	) => {
		for (let k = 0; k < steps; k++) {
			a += (rand() - 0.5) * 0.9;
			const step = len * (0.6 + rand() * 0.8);
			const nx = x + Math.cos(a) * step;
			const ny = y + Math.sin(a) * step;
			const fade = 1 - k / steps;
			// The chipped edge, pale, beside the crack; then the crack, dark.
			g.strokeStyle = `rgba(205,196,182,${0.16 * fade})`;
			g.lineWidth = w * fade + 1.6;
			g.beginPath();
			g.moveTo(x + 1, y + 1);
			g.lineTo(nx + 1, ny + 1);
			g.stroke();
			g.strokeStyle = `rgba(12,11,9,${alpha * (0.35 + 0.65 * fade)})`;
			g.lineWidth = Math.max(0.6, w * fade);
			g.beginPath();
			g.moveTo(x, y);
			g.lineTo(nx, ny);
			g.stroke();
			if (forks > 0 && k > 0 && rand() < 0.3) {
				crack(
					nx,
					ny,
					a + (rand() > 0.5 ? 1 : -1) * (0.5 + rand() * 0.6),
					steps - k - 1,
					len * 0.8,
					w * fade * 0.6,
					alpha * 0.8,
					forks - 1,
				);
			}
			x = nx;
			y = ny;
		}
	};
	// Running out from the hole: a few long ones, more short ones.
	const n = 13;
	for (let i = 0; i < n; i++) {
		const a = (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.5;
		const r = c * (0.12 + rand() * 0.1);
		const long = rand() < 0.45;
		crack(c + Math.cos(a) * r, c + Math.sin(a) * r, a, long ? 9 : 4 + Math.floor(rand() * 3), c * 0.085, 2.6, 0.85, 2);
	}
	// Broken rings round the hole: arcs of crack, here and there, where the surface split into pieces.
	for (const [ring, pieces] of [
		[0.3, 5],
		[0.48, 4],
	] as const) {
		for (let k = 0; k < pieces; k++) {
			const from = rand() * Math.PI * 2;
			const span = 0.4 + rand() * 0.7;
			const r0 = c * ring * (0.9 + rand() * 0.2);
			g.strokeStyle = `rgba(14,12,10,${0.55 + rand() * 0.25})`;
			g.lineWidth = 1.2 + rand() * 0.9;
			g.beginPath();
			for (let t = 0; t <= 8; t++) {
				const a = from + (span * t) / 8;
				const r = r0 * (1 + (rand() - 0.5) * 0.08);
				const x = c + Math.cos(a) * r;
				const y = c + Math.sin(a) * r;
				if (t === 0) g.moveTo(x, y);
				else g.lineTo(x, y);
			}
			g.stroke();
		}
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}

/** The cracked patch laid over a crater or a dent, lit (its meshes need normals). */
export function crackMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
	return new THREE.MeshStandardMaterial({
		map,
		color: 0xd8d2c8,
		roughness: 0.95,
		metalness: 0,
		transparent: true,
		depthWrite: false,
		side: THREE.DoubleSide,
		polygonOffset: true,
		polygonOffsetFactor: -2,
	});
}
