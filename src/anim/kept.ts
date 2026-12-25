/**
 * Putting things back as they were: a fight built again from where it began (a knockout's clip) is seen on the ground it
 * began on, which the rounds before it may have broken. Whatever keeps marks of a fight has an `asItIs`, which gives a way
 * of putting it back as it is now, as often as that is asked for.
 */
export type PutBack = () => void;

/** These, as they are now. */
export function keptArrays(arrays: readonly (Float32Array | Uint8Array)[]): PutBack {
	const were = arrays.map((a) => a.slice());
	return () => {
		for (const [k, a] of arrays.entries()) a.set(were[k] as Float32Array);
	};
}
