import type { BufferAttribute, InterleavedBuffer } from "three/webgpu";

/** The most stretches of a buffer kept waiting to be sent: any more, and they go as one with what's between them. */
const MOST = 8;

/**
 * Some of a buffer has changed (`count` of its points, from `from`): send that much of it, and no more, when it's next
 * drawn. For anything big that's changed now and then. (Marking it `DynamicDrawUsage` instead is no way to say so:
 * three.js sends a buffer marked like that whole, every time it's drawn, changed or not. The walls, their bars and the
 * ground were, and it came to 16 MB a frame. That mark is for what does move every frame.)
 */
export function changed(a: BufferAttribute | InterleavedBuffer, from: number, count: number): void {
	const each = "stride" in a ? a.stride : a.itemSize;
	let start = from * each;
	let end = start + count * each;
	const apart = a.updateRanges.filter((r) => {
		if (r.start > end || r.start + r.count < start) return true;
		start = Math.min(start, r.start);
		end = Math.max(end, r.start + r.count);
		return false;
	});
	if (apart.length >= MOST) {
		for (const r of apart.splice(0)) {
			start = Math.min(start, r.start);
			end = Math.max(end, r.start + r.count);
		}
	}
	a.clearUpdateRanges();
	for (const r of apart) a.addUpdateRange(r.start, r.count);
	a.addUpdateRange(start, end - start);
	a.needsUpdate = true;
}
