/**
 * A table of what does what, as the keyboard's is (`KEYS`) and the gamepad's (`PAD`): for each action, the keys or the
 * buttons that do it. Both are changed, kept and read back by the same rules, which are here: no key does two things,
 * and nothing is left without one.
 */
export interface Bindings<A extends string, K> {
	actions: readonly A[];
	/** What does this, to be changed in place. */
	of(action: A): K[];
	/** An action that a table kept from before may know nothing of, and what else could do it, should its usual one be taken. */
	readonly newer?: { readonly action: A; readonly spare: readonly K[] };
}

/** Give something this key. Whatever had it before, if that leaves it with none, is given this one's old ones in its place. */
export function give<A extends string, K>(table: Bindings<A, K>, action: A, key: K): void {
	const mine = table.of(action);
	const old = mine.filter((k) => k !== key);
	for (const a of table.actions) {
		if (a === action) continue;
		const theirs = table.of(a);
		const at = theirs.indexOf(key);
		if (at < 0) continue;
		theirs.splice(at, 1);
		if (theirs.length === 0) theirs.push(...old);
	}
	mine.splice(0, mine.length, key);
}

/** Make one table the same as another. */
export function copyTo<A extends string, K>(table: Bindings<A, K>, from: Bindings<A, K>): void {
	for (const a of table.actions) {
		const mine = table.of(a);
		mine.splice(0, mine.length, ...from.of(a));
	}
}

/** A table as it's kept between visits (JSON). */
export function written<A extends string, K>(table: Bindings<A, K>): string {
	return JSON.stringify(Object.fromEntries(table.actions.map((a) => [a, table.of(a)])));
}

/**
 * One kept from a visit before, read leniently: anything missing or odd (`fits` says of each key whether it could be
 * one) is as it usually is, and if that leaves a key doing two things, all of it is. False if there was none to read.
 */
export function readInto<A extends string, K>(
	table: Bindings<A, K>,
	saved: string | null,
	usual: Bindings<A, K>,
	fits: (key: unknown) => key is K,
): boolean {
	if (!saved) return false;
	let read: unknown;
	try {
		read = JSON.parse(saved);
	} catch {
		return false;
	}
	if (!read || typeof read !== "object") return false;
	const { newer } = table;
	const unheard = newer && !(newer.action in read) ? newer : null;
	const seen = new Set<K>();
	let clash = false;
	for (const a of table.actions) {
		if (a === unheard?.action) continue;
		const got = (read as Record<string, unknown>)[a];
		const keys = Array.isArray(got) && got.length > 0 && got.every(fits) ? (got as K[]) : usual.of(a);
		for (const k of keys) {
			if (seen.has(k)) clash = true;
			seen.add(k);
		}
		const mine = table.of(a);
		mine.splice(0, mine.length, ...keys);
	}
	if (clash) copyTo(table, usual);
	else if (unheard) settle(table, unheard, usual.of(unheard.action), seen);
	return true;
}

/**
 * Something new to do, for a table from before there was: on its usual key if nobody's using that, or one that whatever
 * has it can spare (it has another), or on any that's free. What they'd chosen themselves stays as it was.
 */
function settle<A extends string, K>(
	table: Bindings<A, K>,
	{ action, spare }: NonNullable<Bindings<A, K>["newer"]>,
	usual: readonly K[],
	seen: ReadonlySet<K>,
): void {
	const mine = table.of(action);
	const others = table.actions.filter((a) => a !== action).map((a) => table.of(a));
	const extra = (k: K) => others.some((o) => o.length > 1 && o.includes(k));
	const key =
		usual.find((k) => !seen.has(k)) ??
		usual.find(extra) ??
		spare.find((k) => !seen.has(k)) ??
		others.find((o) => o.length > 1)?.at(-1);
	if (key === undefined) return;
	for (const o of others) if (o.includes(key)) o.splice(o.indexOf(key), 1);
	mine.splice(0, mine.length, key);
}
