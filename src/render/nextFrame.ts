import type { WebGPURenderer } from "three/webgpu";

/** The part of the renderer that counts frames (three.js keeps it to itself). */
interface Frames {
	_nodes?: { nodeFrame?: { frameId: number; update(): void } };
}

/**
 * Start a new frame as three.js's own animation loop does. Work it does once a
 * frame (the sun's shadow map, a post-processing pass) waits for the frame
 * count to move on; frames run by hand would otherwise skip it most of the
 * time and come out cheaper than they are.
 */
export function nextFrame(renderer: WebGPURenderer): void {
	const frame = (renderer as unknown as Frames)._nodes?.nodeFrame;
	if (!frame) throw new Error("three.js no longer has renderer._nodes.nodeFrame: see src/render/nextFrame.ts");
	frame.update();
	(renderer.info as { frame: number }).frame = frame.frameId;
	// (The counts are only cleared here: three.js's loop would clear them while the graphics card is waited for.)
	renderer.info.reset();
}
