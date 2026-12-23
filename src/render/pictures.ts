import * as THREE from "three/webgpu";
import type { Picture } from "../paint/picture";

/** How a picture is laid: does it repeat, is it colours (or numbers for a shader), and how sharp it stays seen aslant. */
export interface Laid {
	repeats?: boolean;
	colours?: boolean;
	anisotropy?: number;
}

/** A painted picture as a texture, smoothed near and far. */
export function textureOf(
	p: Picture,
	{ repeats = false, colours = false, anisotropy = 1 }: Laid = {},
): THREE.DataTexture | THREE.CanvasTexture {
	const t =
		p.texels instanceof Uint8Array
			? new THREE.DataTexture(p.texels as Uint8Array<ArrayBuffer>, p.width, p.height, THREE.RGBAFormat)
			: new THREE.CanvasTexture(p.texels as HTMLCanvasElement);
	t.wrapS = repeats ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
	t.wrapT = t.wrapS;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = anisotropy;
	t.colorSpace = colours ? THREE.SRGBColorSpace : THREE.NoColorSpace;
	t.needsUpdate = true;
	return t;
}
