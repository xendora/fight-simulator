import * as THREE from "three/webgpu";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cityArena, type StructureDef } from "../src/content/city";
import { Alike, type Ask } from "../src/render/alike";
import { type Facade, facade, wallsOf } from "../src/render/facade";
import { useLook } from "../src/render/look";
import { Rest } from "../src/render/rest";
import { standInCanvas } from "./support/canvas";
import { type Written, written } from "./support/written";

/**
 * All the buildings' walls are drawn by one shader, told what's each one's own (see `Alike`). Here every building's is
 * written out by itself, as it would be if it had one, and compared.
 */

const { structures } = cityArena();
const LOOKS = ["gritty", "comic"] as const;
const PARTS = ["solid", "windows"] as const;

/** Something drawn in this, as a building's blocks are. */
const block = (material: THREE.Material) => {
	const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, 2);
	new Rest(mesh);
	return mesh;
};

/** A building's walls by themselves; and every value that was asked for as its own. */
function byItself(structure: StructureDef) {
	const own = new Set<unknown>();
	const alone = new Alike<StructureDef, Facade>((s, ask) =>
		wallsOf(s, {
			value: ((v: number) => {
				const node = ask.value(v);
				own.add(node);
				return node;
			}) as Ask["value"],
			picture: (p) => {
				const node = ask.picture(p);
				own.add(node);
				return node;
			},
		}),
	);
	return { walls: alone.of(structure), own };
}

/** What a shader's given that wasn't asked for as the building's own: this must be the same for them all. */
const shared = (w: Written, own: ReadonlySet<unknown>) =>
	w.given
		.filter(({ node }) => !own.has(node) && !own.has((node as { referenceNode?: unknown }).referenceNode))
		.map(({ name, node: { value } }) => `${name} ${(value as THREE.Texture)?.uuid ?? JSON.stringify(value)}`);

describe("the buildings' walls", () => {
	afterEach(() => {
		useLook("gritty");
		vi.unstubAllGlobals();
	});

	for (const name of LOOKS) {
		it(`are the one shader for every building, but for what's asked for as its own (${name})`, () => {
			standInCanvas();
			useLook(name);
			const [first, ...others] = structures.map((s) => {
				const { walls, own } = byItself(s);
				return { name: s.name, parts: PARTS.map((p) => written(block(walls[p]))), own };
			});
			if (!first) throw new Error("no buildings");
			expect(others.length).toBeGreaterThan(8);
			for (const [i, part] of PARTS.entries()) {
				const one = first.parts[i] as Written;
				expect(one.fragment.length).toBeGreaterThan(10_000);
				const same = shared(one, first.own);
				expect(one.given.length - same.length, `${part}: nothing of its own`).toBeGreaterThan(20);
				for (const other of others) {
					const its = other.parts[i] as Written;
					expect(its.fragment === one.fragment && its.vertex === one.vertex, `${other.name}'s ${part}`).toBe(true);
					expect(shared(its, other.own), `${other.name}'s ${part}`).toEqual(same);
				}
			}
		});
	}

	it("have the same nodes, so that shader's written once", () => {
		standInCanvas();
		const [a, b] = [facade(structures[0] as StructureDef), facade(structures[2] as StructureDef)];
		for (const part of PARTS) {
			expect(a[part]).not.toBe(b[part]);
			for (const node of ["colorNode", "normalNode", "roughnessNode", "metalnessNode", "emissiveNode"] as const) {
				expect(a[part][node], `${part}'s ${node}`).not.toBeNull();
				expect(a[part][node], `${part}'s ${node}`).toBe(b[part][node]);
			}
		}
	});

	it("are told whose they are as each is drawn", () => {
		standInCanvas();
		// (Three.js asks whether a picture's one of these.)
		vi.stubGlobal("ImageBitmap", class {});
		const camera = new THREE.PerspectiveCamera();
		const all = structures.map((s) => ({ s, walls: facade(s) }));
		/** A mesh is about to be drawn: what its shader is given by then. */
		const drawn = (material: THREE.Material) => {
			const mesh = block(material);
			const { given } = written(mesh);
			const told = (mesh.material as THREE.MeshStandardNodeMaterial).userData.own as unknown[];
			return { mesh, given, told };
		};
		for (const { s, walls } of [...all, all[0] as (typeof all)[0]]) {
			for (const part of PARTS) {
				const { mesh, given, told } = drawn(walls[part]);
				for (const { node } of given) {
					(node as { update?: (frame: unknown) => void }).update?.({ object: mesh, material: mesh.material, camera });
				}
				const now = new Set(given.map(({ node }) => node.value));
				// (Its colours and its place are things of its own, and nobody else's. Not every one is in both its materials.)
				const things = told.filter((v) => typeof v === "object" && !(v as THREE.Texture).isTexture);
				const there = things.filter((v) => now.has(v)).length;
				expect(there, `${s.name}'s ${part}`).toBeGreaterThan(things.length / 2);
				// (And its sheets: whatever pictures the shader has are its, or everybody's.)
				const pictures = [...now].filter((v): v is THREE.Texture => !!(v as THREE.Texture | null)?.isTexture);
				const everybodys = new Set(all.flatMap(({ walls: w }) => w[part].userData.own as unknown[]));
				for (const p of pictures) expect(told.includes(p) || !everybodys.has(p), `${s.name}'s ${part}`).toBe(true);
			}
		}
	});
});
