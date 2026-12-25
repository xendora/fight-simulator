import {
	abs,
	attribute,
	color,
	dFdx,
	dFdy,
	Fn,
	faceDirection,
	float,
	frontFacing,
	fwidth,
	If,
	materialClearcoat,
	materialClearcoatRoughness,
	materialColor,
	materialEmissive,
	materialMetalness,
	materialRoughness,
	max,
	mix,
	normalLocal,
	normalView,
	positionGeometry,
	positionView,
	positionWorld,
	smoothstep,
	step,
	texture,
	uniform,
	vec2,
	vec3,
	vec4,
	vertexColor,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { keptArrays, type PutBack } from "../anim/kept";
import type { Vec3 } from "../sim/vec";
import type { CarBits } from "./carBits";
import { ON_DOORS, plateCell, plateSheet, WORD_LONG } from "./carPlates";
import { bodyFor, type CarBody, carAttributes, carShapes, FINISH, type Seams } from "./carShapes";
import { OVER_FIGHTERS } from "./heroRig";
import { look, muted } from "./look";
import { INKS, inked, outline } from "./outline";
import { onlyShadow, plainShape, UNSEEN } from "./shadows";
import { surfaceNodes } from "./surfaces";
import { BEACON, beamed } from "./weather";

/**
 * A car (or a van) that shows its damage: one of six kinds (see
 * `carShapes`), a body and a cabin with its glass set in it, and wheels.
 *
 * Damage builds up two ways. Each hit leaves a dent where it landed (the
 * nearest bodywork pushed in, more the harder the hit). And the car's
 * overall state follows its health: panels buckle, the roof sags, the
 * glass cracks then shatters, the paint scuffs, the lights die. Wrecked, it
 * is charred, crushed, sits on flat tyres and smokes. Heavy hits knock bits
 * of bodywork flying.
 *
 * Purely visual: the simulation only knows the car's health.
 */

interface Panel {
	mesh: THREE.Mesh;
	/** Resting vertex positions, and each vertex's accumulated dent. */
	base: Float32Array;
	dent: Float32Array;
	half: THREE.Vector3;
	/** Sags as the car is crushed (the cabin and roof). */
	sags: boolean;
}

/** The cut of something that's whole: a plane so far under it that it cuts nothing. */
const WHOLE = new THREE.Vector4(0, 1, 0, 1e6);

const NOWHERE = new THREE.Vector3();

/**
 * Where a point of a car or a prop is in the frame of the whole thing,
 * measured up from the ground it stands on: the point in its own mesh, plus
 * where that mesh sits in the thing (`userData.offset`, set as it's built).
 * So a shader can lay grime by height on any part, wherever it sits, and
 * the panels' dents move it. One node, shared by every material that asks.
 * (The point as the shape was made, not as three.js has placed it: street
 * props are many to a mesh, and each is moved to its place before the
 * material sees `positionLocal`.)
 */
const offset = uniform(new THREE.Vector3()).onObjectUpdate(
	({ object }) => (object?.userData.offset as THREE.Vector3 | undefined) ?? NOWHERE,
);
export const inThing = positionGeometry.add(offset);

/** Smooth noise, tiling, for the torn edge of a cut (made once, for every car). */
let tearTex: THREE.DataTexture | null = null;
function tearTexture(): THREE.DataTexture {
	if (tearTex) return tearTex;
	const n = 32;
	const bytes = new Uint8Array(n * n * 4);
	let seed = 1234567;
	for (let i = 0; i < n * n; i++) {
		seed = (seed * 16807) % 2147483647;
		bytes.fill(Math.floor((seed / 2147483647) * 255), i * 4, i * 4 + 4);
	}
	const t = new THREE.DataTexture(bytes, n, n, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearFilter;
	t.colorSpace = THREE.NoColorSpace;
	t.needsUpdate = true;
	tearTex = t;
	return t;
}

/**
 * Whether a point of a car is still there. A car cut in two by a
 * tear-through dash is drawn as just the part on one side of the cut: each
 * of its meshes carries the cut (a plane in the world, in `userData.cut`),
 * and every car material throws away what's beyond it. It's one shader for
 * every car, whole or not, so a cut builds nothing; and shadows follow it.
 * The edge is torn, not sliced clean: the plane is moved by a few
 * centimetres of noise laid on the car (each part keeps a ragged strip past
 * it, so the two halves overlap a little where they're pulled apart).
 */
const cut = uniform(new THREE.Vector4().copy(WHOLE)).onObjectUpdate(
	({ object }) => (object?.userData.cut as THREE.Vector4 | undefined) ?? WHOLE,
);
const tear = texture(tearTexture(), vec2(inThing.x.add(inThing.z), inThing.y).mul(0.5))
	.r.mul(0.045)
	.add(texture(tearTexture(), vec2(inThing.z.sub(inThing.x), inThing.y.mul(1.3)).mul(1.7)).r.mul(0.01));
const pastCut = positionWorld.dot(cut.xyz).add(cut.w).add(tear);
const stillThere = pastCut.greaterThanEqual(0);
/** 1 along the cut's edge (the sheet metal's bare edge, a couple of centimetres), 0 elsewhere. */
const atCut = float(1).sub(smoothstep(0.01, 0.024, pastCut));

/** A material for part of a car: drawn only on its own side of the car's cut. */
export function cutaway<T extends THREE.NodeMaterial>(material: T): T {
	material.maskNode = stillThere;
	return material;
}

/**
 * A value kept in the drawn mesh's material (`material.userData[key]`), as
 * a uniform: so many materials can share one set of nodes (and so one
 * shader) and still differ. (Read from the mesh's own material, not the
 * one it's being drawn with: a shadow is drawn with another, and still
 * reads the colour's alpha.)
 */
export function fromMaterial(key: string, fallback: THREE.Vector4): THREE.Node<"vec4"> {
	return uniform(fallback.clone()).onObjectUpdate(({ object }) => {
		const own = (object as THREE.Mesh | undefined)?.material as THREE.Material | THREE.Material[] | undefined;
		// (A mesh drawn in several materials, a car's body in its paint, glass and lights: the one that keeps it.)
		if (Array.isArray(own)) {
			for (const m of own) {
				const v = m.userData[key] as THREE.Vector4 | undefined;
				if (v) return v;
			}
			return fallback;
		}
		return (own?.userData[key] as THREE.Vector4 | undefined) ?? fallback;
	}) as unknown as THREE.Node<"vec4">;
}

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;

/**
 * The shut lines (door gaps, the bonnet's and the boot's edges, the rear
 * doors' split), painted on rather than built: 1 in a gap, 0 elsewhere. Where
 * they are is each car's (see `Seams`), in its paint's `userData`. Faded out
 * as they get thinner than a pixel, so they don't shimmer.
 */
function seamNodes(): F {
	const side = fromMaterial("seamSide", new THREE.Vector4(99, 99, 99, 99));
	const door = fromMaterial("seamDoor", new THREE.Vector4(0, 0, 0, 0));
	const top = fromMaterial("seamTop", new THREE.Vector4(99, 99, 0, -99));
	const back = fromMaterial("seamBack", new THREE.Vector4(-1, 0, 0, 0));
	const p = inThing;
	const n = normalLocal;
	const w = 0.0035;
	const fw = fwidth(p.x).add(fwidth(p.y)).add(fwidth(p.z)).max(1e-5);
	const thin = float(2 * w)
		.div(fw)
		.min(1);
	const gap = (v: F, at: F | number): F =>
		float(1)
			.sub(smoothstep(float(w), fw.add(w), abs(v.sub(at))))
			.mul(thin);
	const between = (v: F, lo: F, hi: F): F => step(lo, v).mul(step(v, hi));
	const ax = abs(p.x);
	const onSide = smoothstep(0.5, 0.7, abs(n.x));
	const onTop = smoothstep(0.5, 0.7, n.y);
	const onBack = smoothstep(0.5, 0.7, n.z.negate());
	const doors = max(max(gap(p.z, side.x), gap(p.z, side.y)), max(gap(p.z, side.z), gap(p.z, side.w)))
		.mul(between(p.y, door.x, door.y))
		.add(gap(p.y, door.x).mul(between(p.z, door.z, door.w)));
	const bonnet = gap(p.z, top.x)
		.mul(step(ax, top.z))
		.add(gap(ax, top.z).mul(between(p.z, top.x, top.y)))
		.add(gap(p.z, top.y).mul(step(ax, top.z)));
	const boot = gap(p.z, top.w)
		.mul(step(ax, back.w))
		.add(gap(ax, back.w).mul(step(p.z, top.w)));
	const rear = gap(p.y, back.x)
		.mul(step(ax, back.y))
		.add(gap(ax, back.y).mul(step(back.x, p.y)))
		.add(back.z.mul(gap(p.x, 0)).mul(step(back.x, p.y)));
	return doors.mul(onSide).add(bonnet.add(boot).mul(onTop)).add(rear.mul(onBack)).min(1);
}

/** The colours of a number plate: white in front, yellow behind, its letters near black. */
const PLATES = { front: 0xe4e0d2, back: 0xe3c33a, letters: 0x141416 } as const;

/**
 * The colour each point carries; and on a number plate, whose points carry where on it they are instead (see
 * `FINISH.plate`), the plate's: the car's own number, off the sheet of them all (`userData.plate`: which part of it).
 */
function ownColour(): V3 {
	const cell = fromMaterial("plate", plateCell(0));
	return Fn(() => {
		const c = vertexColor().rgb.toVar();
		const at = cell.xy.add(cell.zw.mul(c.xy)).toVar();
		// (How the letters lie on the screen, worked out for every point: it can't be in a branch.)
		const gx = dFdx(at).toVar();
		const gy = dFdy(at).toVar();
		If(finish.z.lessThan(-0.5), () => {
			const ground = mix(color(PLATES.front), color(PLATES.back), c.z);
			c.assign(mix(color(PLATES.letters), ground, texture(plateSheet(), at).grad(gx, gy).r));
		});
		return c;
	})() as unknown as V3;
}

/** How the police's are painted: the doors and the roof white, and the word on the doors that high up and that tall (metres; see `Seams`). */
const LIVERY = { white: 0xeceae2, word: { from: 0.42, tall: 0.3 } } as const;

/**
 * The paint on a car: all one colour; but on one of the police's (`userData.livery`: 1) its doors and its roof are
 * white, with the word on them, read from front to back on its left and from back to front on its right.
 */
function bodyPaint(wear: F): V3 {
	const theirs = fromMaterial("livery", new THREE.Vector4(0, 0, 0, 0));
	const door = fromMaterial("seamDoor", new THREE.Vector4(0, 0, 0, 0));
	const { from, tall } = LIVERY.word;
	const paint = look().shading === "pbr" ? weatheredPaint(LIVERY.white) : new THREE.Color(LIVERY.white);
	return Fn(() => {
		const c = materialColor.rgb.toVar();
		const p = inThing;
		const middle = door.z.add(door.w).mul(0.5);
		const across = p.x
			.sign()
			.mul(middle.sub(p.z))
			.div(tall * WORD_LONG)
			.add(0.5);
		const up = p.y.sub(from).div(tall);
		const at = ON_DOORS_NODE.xy.add(ON_DOORS_NODE.zw.mul(vec2(across, up))).toVar();
		const gx = dFdx(at).toVar();
		const gy = dFdy(at).toVar();
		const n = normalLocal;
		If(theirs.x.greaterThan(0.5), () => {
			const onDoor = step(door.z, p.z)
				.mul(step(p.z, door.w))
				.mul(step(door.x, p.y))
				.mul(step(0.5, abs(n.x)));
			const onRoof = step(1.2, p.y).mul(step(0.5, n.y));
			const within = step(0, across).mul(step(across, 1)).mul(step(0, up)).mul(step(up, 1));
			const letters = float(1).sub(texture(plateSheet(), at).grad(gx, gy).r).mul(within).mul(onDoor);
			const white = onDoor.max(onRoof).mul(float(1).sub(letters));
			// (Burnt out, it's all the one colour again.)
			c.assign(mix(c, vec3(paint.r, paint.g, paint.b), white.mul(float(1).sub(wear.mul(wear)))));
		});
		return c;
	})() as unknown as V3;
}
const ON_DOORS_NODE = vec4(ON_DOORS.x, ON_DOORS.y, ON_DOORS.z, ON_DOORS.w);

/** The nodes of a car's paint, built once a look and shared by every car (one shader for them all). */
interface PaintNodes {
	color: THREE.Node<"vec4">;
	roughness: F;
	metalness: F;
	clearcoat?: F;
	clearcoatRoughness?: F;
	normal?: V3;
}
let paintNodes: PaintNodes | null = null;

/**
 * What a point of a car is: painted or not, its own roughness and metalness (below 0, it's on a number plate: see
 * `ownColour`), and whether it's outside.
 */
const finish = attribute("finish", "vec4");
const ownMetal = finish.z.max(0);

/**
 * A car's lights: what they're made of, and what they give off (each point has its lamp's own colour). Every car's are
 * these two. The lamps on the roof of one of the police's are lit by a beam going round behind their glass, and by
 * themselves, whatever the rest are (`CarModel.beacon`).
 */
const lampColour = materialColor.mul(vertexColor());
const beam = fromMaterial("beacon", new THREE.Vector4(1, 0, 0, 0));
const facesBeam = abs(normalLocal.xz.normalize().dot(beam.xy)).mul(beam.w);
const beaconLit = beamed(facesBeam, beam.w).mul(beam.z).mul(BEACON.glass);
const lampGlow = mix(
	materialEmissive.mul(vertexColor().rgb),
	mix(vertexColor().rgb, vec3(1), beaconLit.mul(BEACON.white)).mul(beaconLit),
	step(finish.z, -1.5),
);
/** Bare steel, where the cut has torn the sheet. */
const STEEL = vec3(0.28, 0.28, 0.29);

/**
 * Car paint, and everything else on a car that isn't glass, a light or a
 * tyre, which is in its own colour and finish (`FINISH`): one material. In
 * the gritty look it's clear-coated paint, worn: chips and deep scratches
 * go down to primer (more of them the more it's knocked about), road grime
 * and dust rise from the sills, thickest round the wheels, and on the
 * outside of anything else too. What differs between cars and with damage
 * is all in the material's own values (colour, roughness, metalness, clear
 * coat) and in `userData.grime`: x where the wheels are along it (m from the
 * middle), y wear (0 as found, 1 burnt out), z how high the grime reaches
 * (m), w how dirty this car is (0..1).
 *
 * Its back faces are what's inside: the inside of the shell in the colour
 * its points carry (door cards, headlining, the engine bay), anything else
 * darker (a seat or an engine cut through). And at a cut, the sheet's torn
 * edge is bare steel. In the comic look, the same without the wear.
 */
function carPaint(): PaintNodes {
	if (paintNodes) return paintNodes;
	const painted = finish.x;
	const outside = finish.w;
	const own = ownColour();
	const front = float(frontFacing);
	const car = fromMaterial("grime", new THREE.Vector4(2, 0, 0.7, 0.5));
	const wear = car.y;
	const charred = float(1).sub(wear.mul(wear).mul(0.7));
	const seam = seamNodes().mul(painted).mul(front);
	const paint = bodyPaint(wear);
	const inside = own.mul(mix(float(0.45), float(1), painted)).mul(charred);
	const sheet = atCut.mul(max(painted, float(1).sub(front)));
	if (look().shading !== "pbr") {
		const outer = mix(own, paint, painted).mul(float(1).sub(seam.mul(0.8)));
		paintNodes = {
			color: vec4(mix(mix(inside, outer, front), STEEL, sheet), 1),
			roughness: mix(float(0.85), mix(finish.y, materialRoughness, painted), front),
			metalness: mix(float(0), mix(ownMetal, materialMetalness, painted), front).mul(float(1).sub(sheet)),
		};
		return paintNodes;
	}
	const s = surfaceNodes("paint", {
		mapping: "local",
		tile: 1.4,
		// (Lacquer is smooth, or it doesn't shine: it's the beating it takes that roughens it.)
		relief: mix(float(0.12), float(0.45), wear),
		roughness: [0, 1],
		variation: 0.16,
		cavity: 0.3,
	});
	// The same tile laid far larger: where the dirt lies thicker.
	const broad = surfaceNodes("paint", { mapping: "local", tile: 4.7, roughness: [0, 1] }).detail;
	const p = inThing;
	const arch = float(1).sub(smoothstep(0.3, 0.8, abs(abs(p.z).sub(car.x))));
	const reach = car.z.mul(arch.mul(0.7).add(1));
	const low = float(1).sub(smoothstep(reach.mul(0.25), reach, p.y));
	const grime = low
		.mul(broad.z.mul(1.4).add(0.2).min(1))
		.mul(car.w.add(wear.mul(0.4)).min(1))
		.add(broad.y.sub(0.6).max(0).mul(car.w).mul(0.35))
		.min(1)
		.mul(outside);
	const chip = smoothstep(float(0.86).sub(wear.mul(0.3)), float(0.96).sub(wear.mul(0.3)), s.detail.y).mul(painted);
	// Grey primer under the paint; rusted brown once it has burnt.
	const primer = mix(vec3(0.19, 0.19, 0.18), vec3(0.14, 0.06, 0.03), wear);
	const dust = vec3(0.13, 0.115, 0.09);
	const outer = mix(own.mul(charred), mix(paint, primer, chip), painted).mul(s.color);
	const exterior = mix(outer, dust.mul(s.color), grime.mul(0.85)).mul(float(1).sub(seam.mul(0.85)));
	const bare = chip.max(grime);
	const paintRough = mix(materialRoughness.mul(s.detail.y.mul(0.5).add(0.75)), float(0.9), bare);
	const ownRough = mix(finish.y.mul(s.detail.y.mul(0.4).add(0.8)), float(0.9), grime);
	const rough = mix(float(0.85), mix(ownRough, paintRough, painted), front).max(seam.mul(0.9));
	const metal = mix(
		float(0),
		mix(ownMetal.mul(float(1).sub(grime)), materialMetalness.mul(float(1).sub(bare)), painted),
		front,
	);
	const nodes: PaintNodes = {
		color: vec4(mix(mix(inside.mul(s.color), exterior, front), STEEL.mul(s.color), sheet), 1),
		roughness: mix(rough, float(0.42), sheet).min(1),
		metalness: mix(metal, float(0.8), sheet),
		clearcoat: materialClearcoat
			.mul(float(1).sub(chip))
			.mul(float(1).sub(grime.mul(0.85)))
			.mul(painted.mul(front).mul(float(1).sub(sheet)).mul(float(1).sub(seam))),
		clearcoatRoughness: materialClearcoatRoughness.add(grime.mul(0.45)).min(1),
		// (Its own normal is used as it is: turned over for a back face, as three.js does for one it works out.)
		normal: s.normal.mul(faceDirection),
	};
	paintNodes = nodes;
	return nodes;
}

/** Glass: clearer seen straight on, a mirror at a glancing angle; holes where it's shattered (the map's alpha). */
let glassFade: F | null = null;
function glassOpacity(): F {
	if (glassFade) return glassFade;
	const facing = abs(normalView.dot(positionView.normalize()));
	const glancing = float(1).sub(facing).pow(3);
	glassFade =
		look().shading === "pbr" ? mix(float(0.4), float(0.96), glancing) : mix(float(0.55), float(0.92), glancing);
	return glassFade;
}

const tone = new THREE.Color();
/**
 * A car's colour in the gritty look: muted, and none as bright as new paint
 * (the lightest, a white van, comes out a grubby grey-white; a yellow cab a
 * dull mustard), keeping its hue so cars still tell apart.
 */
function weatheredPaint(hex: number): THREE.Color {
	tone.setHex(muted(hex, 1.1));
	const l = 0.2126 * tone.r + 0.7152 * tone.g + 0.0722 * tone.b;
	return tone.multiplyScalar(l > 0 ? (0.025 + 0.42 * l) / l : 1).clone();
}

/** The look's car paint, worn as it's found: `setDamage` takes it on from there. */
const PAINT = { roughness: 0.42, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06 };
const GRITTY_SCUFFED = new THREE.Color(0x4a4640);
const GRITTY_WRECKED = new THREE.Color(0x191613);

/** The cars' ink outline (as `INK`, but cut with the car). */
const CAR_INK = cutaway(new THREE.MeshBasicNodeMaterial({ color: 0x0a0a0f, side: THREE.BackSide }));
INKS.push(CAR_INK);
/** The deepest any spot can be pushed in, however often it's hit (m). */
const MAX_DENT = 0.3;
const WRECKED_PAINT = new THREE.Color(0x231f1c);
const SCUFFED = new THREE.Color(0x5b534c);

/** A repeatable pseudo-random value in [-1, 1] for a position, so duplicate vertices move together. */
function hash(x: number, y: number, z: number, k: number): number {
	const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + k * 19.19) * 43758.5453;
	return (s - Math.floor(s)) * 2 - 1;
}

/** How many ripples a metre a wrecked panel buckles in. */
const BUCKLE = 4.5;

/** Smooth noise in [-1, 1] (by a point, so the same point always moves the same way): a panel's buckling. */
function ripple(x: number, y: number, z: number, k: number): number {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const iz = Math.floor(z);
	const ease = (t: number) => t * t * (3 - 2 * t);
	const fx = ease(x - ix);
	const fy = ease(y - iy);
	const fz = ease(z - iz);
	const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
	const at = (i: number, j: number, l: number) => hash(ix + i, iy + j, iz + l, k);
	return lerp(
		lerp(lerp(at(0, 0, 0), at(1, 0, 0), fx), lerp(at(0, 1, 0), at(1, 1, 0), fx), fy),
		lerp(lerp(at(0, 0, 1), at(1, 0, 1), fx), lerp(at(0, 1, 1), at(1, 1, 1), fx), fy),
		fz,
	);
}

function canvasTexture(size: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	paint(canvas.getContext("2d") as CanvasRenderingContext2D);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

/** Cracks spreading from a few impact points; more and denser when shattered. */
function crackTexture(shattered: boolean): THREE.CanvasTexture {
	return canvasTexture(256, (g) => {
		g.fillStyle = "#24303c";
		g.fillRect(0, 0, 256, 256);
		let seed = shattered ? 17 : 5;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		g.strokeStyle = shattered ? "rgba(225,235,245,0.85)" : "rgba(210,225,240,0.7)";
		const centres = shattered ? 6 : 2;
		for (let c = 0; c < centres; c++) {
			const cx = 30 + rand() * 196;
			const cy = 30 + rand() * 196;
			const rays = shattered ? 14 : 9;
			for (let r = 0; r < rays; r++) {
				let a = (r / rays) * Math.PI * 2 + rand() * 0.3;
				let x = cx;
				let y = cy;
				g.lineWidth = 1.5;
				g.beginPath();
				g.moveTo(x, y);
				for (let s = 0; s < 6; s++) {
					a += (rand() - 0.5) * 0.6;
					x += Math.cos(a) * (8 + rand() * 14);
					y += Math.sin(a) * (8 + rand() * 14);
					g.lineTo(x, y);
				}
				g.stroke();
			}
			// Rings round the impact.
			for (const radius of shattered ? [10, 22, 36] : [12]) {
				g.beginPath();
				g.arc(cx, cy, radius, 0, Math.PI * 2);
				g.stroke();
			}
		}
		if (shattered) {
			// Holes where the glass fell out (see-through: the glass's alpha).
			g.globalCompositeOperation = "destination-out";
			g.fillStyle = "rgba(0,0,0,0.92)";
			for (let i = 0; i < 5; i++) {
				g.beginPath();
				g.arc(rand() * 256, rand() * 256, 10 + rand() * 18, 0, Math.PI * 2);
				g.fill();
			}
		}
	});
}

let smokeTex: THREE.CanvasTexture | null = null;
export function smokeTexture(): THREE.CanvasTexture {
	smokeTex ??= canvasTexture(64, (g) => {
		const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
		grad.addColorStop(0, "rgba(58,55,52,0.9)");
		grad.addColorStop(0.6, "rgba(58,55,52,0.45)");
		grad.addColorStop(1, "rgba(70,66,62,0)");
		g.fillStyle = grad;
		g.fillRect(0, 0, 64, 64);
	});
	return smokeTex;
}

let plain: THREE.CanvasTexture | null = null;
let cracked: THREE.CanvasTexture | null = null;
let shattered: THREE.CanvasTexture | null = null;
/**
 * Unbroken glass: one flat colour. (Glass always has a texture, so that
 * cracking it only swaps one for another and never needs a new shader.)
 */
function plainGlass(): THREE.CanvasTexture {
	plain ??= canvasTexture(4, (g) => {
		g.fillStyle = "#24303c";
		g.fillRect(0, 0, 4, 4);
	});
	return plain;
}
function crackedGlass(): THREE.CanvasTexture {
	if (!cracked) cracked = crackTexture(false);
	return cracked;
}
function shatteredGlass(): THREE.CanvasTexture {
	if (!shattered) shattered = crackTexture(true);
	return shattered;
}

/** Every look the glass can have: made, so the warm-up can send them to the graphics card before any car is hit. */
export function glassTextures(): THREE.Texture[] {
	return [plainGlass(), crackedGlass(), shatteredGlass()];
}

/** A car's paint, and everything else solid on it (see `carPaint`). */
export function paintMaterial(color: THREE.Color): THREE.MeshStandardNodeMaterial {
	const nodes = carPaint();
	const paint =
		look().shading === "pbr"
			? new THREE.MeshPhysicalNodeMaterial({ color, ...PAINT })
			: new THREE.MeshStandardNodeMaterial({ color, roughness: 0.35, metalness: 0.4 });
	paint.colorNode = nodes.color;
	paint.roughnessNode = nodes.roughness;
	paint.metalnessNode = nodes.metalness;
	if (paint instanceof THREE.MeshPhysicalNodeMaterial) {
		paint.clearcoatNode = nodes.clearcoat ?? null;
		paint.clearcoatRoughnessNode = nodes.clearcoatRoughness ?? null;
	}
	if (nodes.normal) paint.normalNode = nodes.normal;
	paint.side = THREE.DoubleSide;
	paint.shadowSide = THREE.BackSide;
	return cutaway(paint);
}

/** A car's glass: tinted, showing the sky, and what's inside through it. */
export function glassMaterial(): THREE.MeshStandardNodeMaterial {
	const glass = new THREE.MeshStandardNodeMaterial(
		look().shading === "pbr"
			? { map: plainGlass(), color: 0x9aa3aa, roughness: 0.05, metalness: 0.15 }
			: { map: plainGlass(), roughness: 0.15, metalness: 0.3 },
	);
	Object.assign(glass, OVER_FIGHTERS);
	glass.transparent = true;
	glass.depthWrite = false;
	glass.side = THREE.DoubleSide;
	glass.shadowSide = THREE.BackSide;
	// (Both faces in one draw: drawn as two, a car's glass would be two more draws.)
	glass.forceSinglePass = true;
	glass.opacityNode = glassOpacity();
	return cutaway(glass);
}

/** How bright a car's lamps are (over their own colours): its side lights, parked at night, and with its engine running. */
export const CAR_LAMPS = { side: 1.2, running: 7 };

export class CarModel {
	readonly root = new THREE.Group();
	private readonly body = new THREE.Group();
	/**
	 * A car cut in two by a tear-through dash is drawn as just the part
	 * that's left of it (`setCut`): the cut can be anywhere, at any angle. The
	 * other part is another model, with the same cut the other way round.
	 * This is the cut as it now lies in the world (see `cutaway`): every mesh
	 * of the car carries it.
	 */
	readonly clip = new THREE.Vector4().copy(WHOLE);
	private readonly plane = new THREE.Plane();
	/** The cut, in the car's own frame (null: it's whole). */
	private cut: { x: number; y: number; z: number; d: number } | null = null;
	private readonly panels: Panel[] = [];
	private readonly paint: THREE.MeshStandardNodeMaterial;
	private readonly baseColor: THREE.Color;
	/** Physically based (the gritty look): clear-coated, worn paint. */
	private readonly pbr: boolean;
	/** The paint's grime and wear (see `carPaint`). */
	private readonly grime: THREE.Vector4;
	private readonly glass: THREE.MeshStandardNodeMaterial;
	private readonly lights: THREE.MeshStandardNodeMaterial;
	/** The four wheels, as one mesh: their shape as made, each vertex's wheel, and each wheel's middle. */
	private readonly wheels: THREE.Mesh;
	private readonly wheelBase: Float32Array;
	private readonly wheelNormal: Float32Array;
	private readonly wheelOf: Uint8Array;
	private readonly wheelAt: THREE.Vector3[];
	private readonly tyreSize: number;
	/** How far out from the middle of the car their outer sides are (metres). */
	private readonly wheelsOut: number;
	private flat = false;
	/** How far round they've gone, and which way the front ones are turned (radians: to its left, more than 0). */
	private rolled = 0;
	private steered = 0;
	/** Where whoever drives it sits, and the steering wheel (see `CarShapes.driver`). */
	readonly driver: { readonly seat: Readonly<Vec3>; readonly wheel: Readonly<Vec3> };
	/** Which kind of car it is. */
	readonly kind: CarBody;
	/** Where what comes off it goes (see `CarBits`). */
	private bits: CarBits | null = null;
	/** What throws its shadow on Low. */
	private readonly blocks: THREE.Mesh;
	private level = -1;
	private smokeClock = 0;
	/** Heights in the car's frame: the top of the body, and the top of the roof. */
	private readonly belt: number;
	private readonly roofTop: number;
	private readonly v = new THREE.Vector3();
	private readonly local = new THREE.Vector3();

	/** On fire (wrecked, and about to blow up): flames pour off it. */
	burning = false;
	/** How bright its lamps are (0: not lit; see `CAR_LAMPS`). Knocked about badly enough, they're broken. */
	lamps = 0;
	/**
	 * The lamps on the roof of one of the police's: which way the beam behind their glass points, in the car's own frame
	 * (x, y: across it and along it), how lit they are, and whether it's going round (1) or they're only lit (0).
	 */
	readonly beacon = new THREE.Vector4(1, 0, 0, 1);

	/**
	 * @param long a van
	 * @param body which kind of car (left out: by whether it's a van and its colour, as `bodyFor` has it)
	 * @param number which of the numbers there are is on its plates (`PLATE_NUMBERS`)
	 */
	constructor(
		color: number,
		private readonly h: Vec3,
		tyre: THREE.Material,
		long = false,
		body: CarBody = bodyFor(long, color),
		readonly number = 0,
	) {
		this.kind = body;
		const shapes = carShapes(body, h);
		this.belt = shapes.belt;
		this.roofTop = shapes.roofTop;
		this.driver = shapes.driver;
		this.pbr = look().shading === "pbr";
		this.baseColor = this.pbr ? weatheredPaint(color) : new THREE.Color(color);
		// The paint, and everything else solid on the car in its own colour and finish (see `carPaint`): every car
		// shares its nodes, and so its shader. Both sides of it are drawn: the back is what's inside.
		const paint = paintMaterial(this.baseColor);
		// Some cars are dirtier than others (by their colour, so always the same one).
		const dirt = 0.45 + 0.55 * ((Math.abs(Math.sin(color * 0.000731)) * 7.3) % 1);
		this.grime = new THREE.Vector4(h.z * 0.62, 0, h.y * 0.6, dirt);
		paint.userData.grime = this.grime;
		const seams: Seams = shapes.seams;
		paint.userData.seamSide = seams.side;
		paint.userData.seamDoor = seams.door;
		paint.userData.seamTop = seams.top;
		paint.userData.seamBack = seams.back;
		paint.userData.plate = plateCell(number);
		if (body === "police") paint.userData.livery = new THREE.Vector4(1, 0, 0, 0);
		this.paint = paint;
		this.glass = glassMaterial();
		// The lights: a headlight warm white, a tail light red (by their vertices' colours: one shader for both).
		const lights = new THREE.MeshStandardNodeMaterial({ color: 0xfff4c2, emissive: 0xffe9a0, emissiveIntensity: 1.2 });
		lights.colorNode = lampColour;
		lights.emissiveNode = lampGlow;
		lights.side = THREE.DoubleSide;
		lights.shadowSide = THREE.BackSide;
		lights.userData.beacon = this.beacon;
		this.lights = cutaway(lights);
		this.root.add(this.body);
		// On Low, two plain blocks throw the whole car's shadow (in its paint, so that a car cut in two throws half; and
		// made of its shapes as they are now, before each is set about its own middle to be dented).
		// (And on the other settings, while the frames are slow to come: see `plainly`.)
		const blocks = onlyShadow(
			new THREE.Mesh(carAttributes(plainShape([shapes.lower, shapes.cabin], 4), 0, FINISH.paint), this.paint),
		);
		blocks.userData.cut = this.clip;
		this.blocks = blocks;
		// The body and the cabin, each dented as one piece (the glass and the lights with them).
		this.panel(shapes.lower, [this.paint, this.lights], false);
		this.panel(shapes.cabin, [this.paint, this.glass, this.lights], true);
		// The wheels, all four as one. (They cast no shadow: under the body's, theirs hardly shows, and it was two
		// more draws a car, sixteen cars, every frame.)
		this.wheels = this.add(new THREE.Mesh(shapes.wheels, [tyre, this.paint]));
		this.wheels.castShadow = false;
		this.wheelBase = Float32Array.from((shapes.wheels.getAttribute("position") as THREE.BufferAttribute).array);
		this.wheelNormal = Float32Array.from((shapes.wheels.getAttribute("normal") as THREE.BufferAttribute).array);
		this.wheelOf = shapes.wheelOf;
		this.wheelAt = shapes.wheelAt;
		this.tyreSize = shapes.tyre;
		this.wheelsOut = this.wheelBase.reduce((most, x, i) => (i % 3 === 0 ? Math.max(most, Math.abs(x)) : most), 0);
		const line = outline(this.wheels, 0.02);
		if (line) {
			line.material = CAR_INK;
			line.userData.cut = this.clip;
		}
		this.body.add(blocks);
		// Where each piece sits in the car, from the ground under it (for the grime: see `inThing`).
		for (const m of this.body.children) m.userData.offset = new THREE.Vector3(0, h.y, 0).add(m.position);
	}

	/** Have the plain blocks throw its shadow on every setting, in one draw, or the car itself, in four or five. */
	plainly(on: boolean): void {
		if (on) this.blocks.layers.enable(UNSEEN);
		else this.blocks.layers.disable(UNSEEN);
		for (const p of this.panels) p.mesh.castShadow = !on;
	}

	/**
	 * Draw only what a cut leaves of the car: the part where
	 * `x·px + y·py + z·pz + d >= 0`, in the car's own frame. Null: all of it.
	 */
	setCut(cut: { x: number; y: number; z: number; d: number } | null): void {
		this.cut = cut;
	}

	/** Is it drawn cut in two? */
	get isCut(): boolean {
		return this.cut !== null;
	}

	/**
	 * Work out where the cut now lies in the world. Call once the car has
	 * been placed for the frame.
	 */
	place(): void {
		const cut = this.cut;
		if (!cut) {
			this.clip.copy(WHOLE);
			return;
		}
		this.root.updateMatrixWorld(true);
		this.plane.normal.set(cut.x, cut.y, cut.z);
		this.plane.constant = cut.d;
		this.plane.applyMatrix4(this.root.matrixWorld);
		this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
	}

	/** Take on another car's dents and damage: the other part of a car just cut in two looks like the one it came off. */
	copyDamage(from: CarModel): void {
		for (const [k, p] of this.panels.entries()) {
			const theirs = from.panels[k];
			if (theirs && theirs.dent.length === p.dent.length) p.dent.set(theirs.dent);
		}
		this.level = -1;
		this.setDamage(from.damage);
	}

	/** Are its lamps broken? */
	get dark(): boolean {
		return this.level >= 0.55;
	}

	/** How damaged it looks, 0 (as new) to 1 (wrecked). */
	get damage(): number {
		return Math.max(0, this.level);
	}

	/** Overall damage, 0 (as new) to 1 (wrecked), from the car's health. */
	setDamage(level: number): void {
		const d = Math.min(1, Math.max(0, level));
		this.lights.emissiveIntensity = d >= 0.55 ? 0 : this.lamps;
		if (Math.abs(d - this.level) < 1e-4) return;
		this.level = d;
		const wrecked = d >= 1;
		// Paint: scuffed with damage, charred when wrecked.
		if (this.pbr) {
			// (Rougher, duller, the clear coat worn through and chipped to primer; a wreck charred matt.
			// Only values change: the clear coat never quite reaches 0, which would rebuild the shader.)
			const paint = this.paint as THREE.MeshPhysicalNodeMaterial;
			paint.color.copy(this.baseColor).lerp(GRITTY_SCUFFED, d * 0.35);
			if (wrecked) paint.color.copy(GRITTY_WRECKED);
			paint.roughness = wrecked ? 0.92 : PAINT.roughness + 0.4 * d;
			paint.metalness = wrecked ? 0.05 : PAINT.metalness * (1 - d);
			paint.clearcoat = wrecked ? 0.02 : Math.max(0.05, PAINT.clearcoat - 0.85 * d);
			paint.clearcoatRoughness = PAINT.clearcoatRoughness + 0.4 * d;
		} else {
			this.paint.color.copy(this.baseColor).lerp(SCUFFED, d * 0.45);
			if (wrecked) this.paint.color.copy(WRECKED_PAINT);
			this.paint.roughness = 0.35 + 0.5 * d;
			this.paint.metalness = 0.4 * (1 - d);
		}
		this.grime.y = d;
		// Glass: cracked, then shattered.
		this.glass.map = d >= 0.7 ? shatteredGlass() : d >= 0.3 ? crackedGlass() : plainGlass();
		if (this.pbr) this.glass.roughness = d >= 0.3 ? 0.2 : 0.07;
		// Lights die.
		this.lights.color.set(d >= 0.55 ? 0x3a3a3a : 0xfff4c2);
		// Flat tyres on a wreck.
		this.turnWheels(this.rolled, this.steered, wrecked);
		this.reshape();
	}

	/** A hit at a world point: the nearest bodywork is pushed in round it. Heavy hits knock bits off. */
	dent(at: Vec3, strength: number): void {
		this.root.updateMatrixWorld(true);
		const reach = 0.95;
		const depth = 0.1 + 0.26 * strength;
		for (const p of this.panels) {
			this.local.set(at.x, at.y, at.z);
			p.mesh.worldToLocal(this.local);
			// The point on this panel's surface nearest the hit.
			const s = this.local.clone().clamp(p.half.clone().negate(), p.half);
			const gap = s.distanceTo(this.local);
			if (gap > reach) continue;
			// Which face it's on: push in along that face's normal.
			const ax = p.half.x - Math.abs(s.x);
			const ay = p.half.y - Math.abs(s.y);
			const az = p.half.z - Math.abs(s.z);
			const n = new THREE.Vector3();
			if (ax <= ay && ax <= az) n.x = Math.sign(s.x || 1);
			else if (ay <= az) n.y = Math.sign(s.y || 1);
			else n.z = Math.sign(s.z || 1);
			const falloffAt = Math.max(0, 1 - gap / reach);
			for (let v = 0; v < p.base.length; v += 3) {
				this.v.set(p.base[v] as number, p.base[v + 1] as number, p.base[v + 2] as number);
				const d = this.v.distanceTo(s);
				if (d > reach) continue;
				const k = (1 - d / reach) ** 2 * depth * falloffAt;
				let dx = (p.dent[v] as number) - n.x * k;
				let dy = (p.dent[v + 1] as number) - n.y * k - k * 0.15;
				let dz = (p.dent[v + 2] as number) - n.z * k;
				// Repeated hits deepen a dent, but only so far: bodywork crumples, it doesn't fold in half.
				const len = Math.hypot(dx, dy, dz);
				if (len > MAX_DENT) {
					dx *= MAX_DENT / len;
					dy *= MAX_DENT / len;
					dz *= MAX_DENT / len;
				}
				p.dent[v] = dx;
				p.dent[v + 1] = dy;
				p.dent[v + 2] = dz;
			}
		}
		this.reshape();
		if (strength > 0.45) this.bits?.knockOff(this.paint, this.glass, at, strength);
	}

	/** Smoke from the engine: a wisp when badly damaged, a column when wrecked, and flames in it while it burns. */
	update(dt: number): void {
		if ((this.level < 0.6 && !this.burning) || dt <= 0) return;
		this.smokeClock -= dt;
		if (this.smokeClock > 0) return;
		this.smokeClock = this.burning ? 0.035 : this.level >= 1 ? 0.09 : 0.35;
		// From under the bonnet.
		this.v.set((Math.random() - 0.5) * this.h.x, this.h.y * 0.4, this.h.z * 0.6);
		this.bits?.puff(this.root.localToWorld(this.v), this.burning && Math.random() < 0.75);
	}

	/** As new again, for the next fight. (What came off it is the street's: see `CarBits.reset`.) */
	reset(): void {
		for (const p of this.panels) p.dent.fill(0);
		this.smokeClock = 0;
		this.burning = false;
		this.lamps = 0;
		this.turnWheels(0, 0);
		this.cut = null;
		this.place();
		this.level = -1;
		this.setDamage(0);
	}

	/** Its dents as they are now, and how it's cut, to be put back so. */
	asItIs(): PutBack {
		const dents = keptArrays(this.panels.map((p) => p.dent));
		const { cut } = this;
		return () => {
			dents();
			this.cut = cut;
			// (Shaped again as soon as it's told how damaged it is.)
			this.level = -1;
		};
	}

	/** Shards and smoke live in the world, not on the car (they mustn't move with it). */
	attachLoose(bits: CarBits): void {
		this.bits = bits;
	}

	/** Every panel's shape: resting shape, plus its dents, plus the overall crumple for the damage level. */
	private reshape(): void {
		const d = Math.max(0, this.level);
		const wrecked = d >= 1;
		for (const p of this.panels) {
			const pos = p.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
			for (let v = 0, i = 0; v < p.base.length; v += 3, i++) {
				const bx = p.base[v] as number;
				const by = p.base[v + 1] as number;
				const bz = p.base[v + 2] as number;
				// Buckling: the panels rippled, growing with the damage (never more than a thin panel can take). By where
				// the point is in the car, so the body and the cabin buckle together where they meet.
				const wrinkle = 0.08 * d;
				const cx = (bx + p.mesh.position.x) * BUCKLE;
				const cy = (by + p.mesh.position.y) * BUCKLE;
				const cz = (bz + p.mesh.position.z) * BUCKLE;
				let x = bx + ripple(cx, cy, cz, 0) * wrinkle;
				let y = by + ripple(cx, cy, cz, 3) * wrinkle;
				let z = bz + ripple(cx, cy, cz, 7) * wrinkle;
				// The roof and the top of the cabin are pushed down, most in the middle; crushed when wrecked.
				if (p.sags) {
					const height = p.mesh.position.y + by;
					const up = Math.min(1, Math.max(0, (height - this.belt) / (this.roofTop - this.belt)));
					const middle = 1 - Math.min(1, Math.abs(bx) / p.half.x) * 0.5;
					y -= (d * d * 0.18 + (wrecked ? 0.2 : 0)) * middle * up;
				}
				// Crumpled ends.
				if (Math.abs(bz) > p.half.z * 0.75) z -= Math.sign(bz) * d * 0.12;
				x += p.dent[v] as number;
				y += p.dent[v + 1] as number;
				z += p.dent[v + 2] as number;
				pos.setXYZ(i, x, y, z);
			}
			pos.needsUpdate = true;
			// (Its pieces' own points: smooth over the body's skin, sharp at a box's edges.)
			p.mesh.geometry.computeVertexNormals();
		}
	}

	/**
	 * A piece of the bodywork that dents: its shape (in the car's frame), the materials of its groups, and whether
	 * it sags as the car is crushed. Placed at its own middle, so its dents can be worked out from its box.
	 */
	private panel(geo: THREE.BufferGeometry, materials: THREE.Material[], sags: boolean): void {
		geo.computeBoundingBox();
		const box = geo.boundingBox as THREE.Box3;
		const mid = box.getCenter(new THREE.Vector3());
		const size = box.getSize(new THREE.Vector3());
		geo.translate(-mid.x, -mid.y, -mid.z);
		const mesh = this.add(new THREE.Mesh(geo, materials));
		mesh.position.copy(mid);
		// Its ink outline shares the panel's own shape (so it dents with it), drawn a touch bigger.
		if (inked()) {
			const line = new THREE.Mesh(geo, CAR_INK);
			line.scale.set(1 + 0.05 / size.x, 1 + 0.05 / size.y, 1 + 0.05 / size.z);
			line.userData.cut = this.clip;
			// (Torn along the cut where the panel is: see `cutaway`.)
			line.userData.offset = new THREE.Vector3(0, this.h.y, 0).add(mid);
			mesh.add(line);
		}
		const base = Float32Array.from((geo.getAttribute("position") as THREE.BufferAttribute).array);
		this.panels.push({ mesh, base, dent: new Float32Array(base.length), half: size.multiplyScalar(0.5), sags });
	}

	/** How big round its wheels are (metres, from the middle). */
	get tyre(): number {
		return this.tyreSize;
	}

	/**
	 * The wheels as they are: gone so far round, and the front two turned so much (radians: see `rolled`, `steered`). The
	 * tyres are flat on a wreck, lower and wider where they meet the road, and it isn't going anywhere.
	 */
	turnWheels(rolled: number, steered: number, flat = this.flat): void {
		if (flat === this.flat && rolled === this.rolled && steered === this.steered) return;
		this.flat = flat;
		this.rolled = rolled;
		this.steered = steered;
		const pos = this.wheels.geometry.getAttribute("position") as THREE.BufferAttribute;
		const normal = this.wheels.geometry.getAttribute("normal") as THREE.BufferAttribute;
		const sink = flat ? this.tyreSize * 0.25 : 0;
		const [low, wide] = flat ? [0.75, 1.15] : [1, 1];
		const [s, c] = [Math.sin(rolled), Math.cos(rolled)];
		const [sin, cos] = [Math.sin(steered), Math.cos(steered)];
		// (Turned, a wheel would stand out past the side of the car: it goes in under it as far as it takes not to.)
		const tuck = Math.max(0, this.wheelsOut + this.tyreSize * Math.abs(sin) - this.h.x);
		for (let i = 0; i < pos.count; i++) {
			const at = this.wheelAt[this.wheelOf[i] as number] as THREE.Vector3;
			const front = at.z > 0;
			const [ss, cs] = front ? [sin, cos] : [0, 1];
			// (Rolling on, their top goes the way the car does.)
			const lay = (x: number, y: number, z: number) => {
				const [ry, rz] = [y * c - z * s, y * s + z * c];
				return this.v.set(x * cs + rz * ss, ry, rz * cs - x * ss);
			};
			const b = this.wheelBase;
			const p = lay((b[i * 3] as number) - at.x, (b[i * 3 + 1] as number) - at.y, (b[i * 3 + 2] as number) - at.z);
			pos.setXYZ(i, at.x + p.x - (front ? Math.sign(at.x) * tuck : 0), at.y - sink + p.y * low, at.z + p.z * wide);
			const n = this.wheelNormal;
			const q = lay(n[i * 3] as number, n[i * 3 + 1] as number, n[i * 3 + 2] as number);
			normal.setXYZ(i, q.x, q.y, q.z);
		}
		pos.needsUpdate = normal.needsUpdate = true;
		this.wheels.geometry.computeBoundingSphere();
	}

	private add(m: THREE.Mesh): THREE.Mesh {
		m.castShadow = true;
		m.receiveShadow = true;
		m.userData.cut = this.clip;
		this.body.add(m);
		return m;
	}
}
