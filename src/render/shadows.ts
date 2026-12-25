import * as THREE from "three/webgpu";

/**
 * Who has a shadow, by the graphics setting (`Quality.shadows`). There's
 * always one: without, everybody in the street floats over it. But drawing
 * everything into the sun's map again is a third of a frame's work for the
 * processor, and on a machine without a graphics card, where every triangle
 * counts, it's as much again as the picture. So on Low only what's big is
 * drawn into it: the buildings, for the shade in the streets, and enough of
 * anyone and anything that stands on the ground to be seen to stand on it,
 * and of the shapes with a lot to them, a plain one about as big instead.
 */

/** The layer the sun sees on Low (the picture is drawn from layer 0, and so are the shadows on the other settings). */
export const BIG = 1;

/** What's only there for the shadow it throws, on every setting but Low: the sun sees it, and the picture doesn't. */
export const UNSEEN = 2;

/** What the sun sees, on this graphics setting. */
export function seenBySun(layers: THREE.Layers, all: boolean): void {
	layers.set(all ? 0 : BIG);
	if (all) layers.enable(UNSEEN);
}

/** Something plain in these points, never seen, that throws a shadow for what's drawn there (see `UNSEEN`). */
export function unseen(geometry: THREE.BufferGeometry): THREE.Mesh {
	const m = onlyShadow(new THREE.Mesh(geometry, PLAIN));
	m.layers.set(UNSEEN);
	return m;
}

/**
 * So many of something plain, each where its matrix puts it, never seen, that throw shadows for what's drawn there: on
 * every setting (`onLow`), or on all but Low.
 */
export function unseenMany(geometry: THREE.BufferGeometry, count: number, onLow: boolean): THREE.InstancedMesh {
	const m = onlyShadow(new THREE.InstancedMesh(geometry, PLAIN, count));
	if (onLow) m.layers.enable(UNSEEN);
	else m.layers.set(UNSEEN);
	return m;
}

/** This has its own shadow on every setting. */
export function big<T extends THREE.Object3D>(o: T): T {
	o.layers.enable(BIG);
	return o;
}

/** What the plain shapes are drawn in (only ever into the sun's map). */
const PLAIN = new THREE.MeshBasicMaterial();

/**
 * Something plain about as big as this throws its shadow on Low (made here, never seen, and nothing on the other
 * settings). It goes wherever this does.
 * @param sides 4 for something boxy, more for something round
 */
export function plainShadow(of: THREE.Mesh, sides = 6): void {
	const shape = plainShape([of.geometry], sides);
	if (of instanceof THREE.InstancedMesh) {
		// (As many of them as there are of it, each where it is.)
		const mesh = new THREE.InstancedMesh(shape, PLAIN, of.instanceMatrix.count);
		mesh.instanceMatrix = of.instanceMatrix;
		Object.defineProperty(mesh, "count", { get: () => of.count });
		of.add(onlyShadow(mesh));
	} else of.add(onlyShadow(new THREE.Mesh(shape, PLAIN)));
}

/** This is only there for its shadow, and only on Low. */
export function onlyShadow<T extends THREE.Mesh>(m: T): T {
	m.layers.set(BIG);
	m.castShadow = true;
	m.frustumCulled = false;
	m.name = "shadow";
	return m;
}

/**
 * About the size and outline of these shapes, in a few faces each: how far across each is at its foot, its middle and
 * its top, with sides between.
 */
export function plainShape(shapes: readonly THREE.BufferGeometry[], sides: number): THREE.BufferGeometry {
	const at: number[] = [];
	const index: number[] = [];
	const out = 1 / Math.cos(Math.PI / sides);
	for (const shape of shapes) {
		const p = shape.getAttribute("position");
		shape.computeBoundingBox();
		const box = shape.boundingBox as THREE.Box3;
		const tall = box.max.y - box.min.y;
		const first = at.length / 3;
		for (let ring = 0; ring < 3; ring++) {
			const middle = box.min.y + (tall * ring) / 2;
			let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
			for (let i = 0; i < p.count; i++) {
				// (A fifth of its height round there: a shape needn't have a point just where it's looked for.)
				if (Math.abs(p.getY(i) - middle) > tall * 0.2) continue;
				x0 = Math.min(x0, p.getX(i));
				x1 = Math.max(x1, p.getX(i));
				z0 = Math.min(z0, p.getZ(i));
				z1 = Math.max(z1, p.getZ(i));
			}
			if (x0 > x1) [x0, x1, z0, z1] = [box.min.x, box.max.x, box.min.z, box.max.z];
			for (let k = 0; k < sides; k++) {
				const a = ((k + 0.5) / sides) * Math.PI * 2;
				at.push((x0 + x1) / 2 + ((x1 - x0) / 2) * out * Math.sin(a), middle);
				at.push((z0 + z1) / 2 + ((z1 - z0) / 2) * out * Math.cos(a));
			}
		}
		for (let ring = 0; ring < 2; ring++) {
			for (let k = 0; k < sides; k++) {
				const a = first + ring * sides + k;
				const b = first + ring * sides + ((k + 1) % sides);
				index.push(a, b, a + sides, b, b + sides, a + sides);
			}
		}
		for (let k = 1; k < sides - 1; k++) {
			index.push(first, first + k + 1, first + k);
			index.push(first + 2 * sides, first + 2 * sides + k, first + 2 * sides + k + 1);
		}
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(at), 3));
	geo.setIndex(index);
	geo.computeVertexNormals();
	return geo;
}
