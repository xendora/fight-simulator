/**
 * Yes-and-noes written down as small as they'll go: a range coder, whose models learn as they go along (as LZMA's do).
 * Each asks a model how likely a "no" is, and costs as little as it was to be expected: a button still held is a
 * hundredth of a bit, one let go of a few. Whoever reads them asks the same models in the same order, and so learns
 * the same from the same bits. All of it is whole numbers.
 */

/** How likely a "no" is, out of so many. A new model says evens. */
const EVEN = 2048;
/** A model learns fast at first, and slower as it has seen more: by a share of what's between it and what came. */
const LEARNS = [2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24];

/** Models by the name of what they're asked. */
class Models {
	private readonly chance = new Map<number, number>();
	private readonly seen = new Map<number, number>();

	of(id: number): number {
		return this.chance.get(id) ?? EVEN;
	}

	learn(id: number, yes: boolean): void {
		const was = this.of(id);
		const n = this.seen.get(id) ?? 0;
		const share = LEARNS[n] as number;
		// (Never sure of anything: whatever it thinks, the other can still be written.)
		const now = yes ? was - Math.floor(was / share) : was + Math.floor((2 * EVEN - was) / share);
		this.chance.set(id, Math.min(2 * EVEN - 16, Math.max(16, now)));
		if (n < LEARNS.length - 1) this.seen.set(id, n + 1);
	}
}

/** What the writer and the reader both do with bits: numbers of so many, and numbers either side of nought. */
abstract class Bits {
	/** One yes or no, by the model of this name. Writing, it's `yes` that's put down; reading, `yes` is nothing to it. */
	abstract bit(model: number, yes?: boolean): boolean;

	/** A number of `bits` bits, high ones first, each by those before it (so it learns which numbers come up). */
	number(model: number, bits: number, value = 0): number {
		let at = 1;
		for (let i = bits - 1; i >= 0; i--) at = at * 2 + (this.bit(model + at, ((value >> i) & 1) === 1) ? 1 : 0);
		return at - (1 << bits);
	}

	/** A number that's mostly small, of nothing less than nought: how many bits it has, and then them. */
	count(model: number, value = 0): number {
		const size = this.number(model, 5, 32 - Math.clz32(value));
		if (size < 2) return size;
		// (The first of them's a one. The next two are worth learning, and the rest are as likely either way.)
		let n = 1;
		for (let i = size - 2; i >= 0; i--) {
			const known = size - 2 - i < 2;
			n = n * 2 + (this.bit(model + (known ? 32 + size * 8 + n : 31), ((value >>> i) & 1) === 1) ? 1 : 0);
		}
		return n;
	}

	/** The same, of a number either side of nought. */
	signed(model: number, value = 0): number {
		const n = this.count(model + 1, Math.abs(value));
		return n === 0 ? 0 : this.bit(model, value < 0) ? -n : n;
	}
}

/** So many names a model of a `count` or a `signed` takes up, and a `number` of so many bits. */
export const COUNT = 512;

const TOP = 2 ** 24;
const WHOLE = 2 ** 32;

export class BitWriter extends Bits {
	private readonly models = new Models();
	private readonly out: number[] = [];
	private low = 0;
	private range = WHOLE - 1;
	/** Bytes that a carry could still go into. */
	private held = 0;
	private last = -1;

	bit(model: number, yes = false): boolean {
		const no = Math.floor(this.range / (2 * EVEN)) * this.models.of(model);
		if (yes) {
			this.low += no;
			this.range -= no;
		} else this.range = no;
		this.models.learn(model, yes);
		while (this.range < TOP) {
			this.range *= 256;
			this.shift();
		}
		return yes;
	}

	private shift(): void {
		if (this.low < 0xff000000 || this.low >= WHOLE) {
			const carry = this.low >= WHOLE ? 1 : 0;
			// (The very first is a nought always, and not worth writing.)
			if (this.last >= 0) this.out.push((this.last + carry) & 0xff);
			for (; this.held > 0; this.held--) this.out.push((0xff + carry) & 0xff);
			this.last = Math.floor(this.low / TOP) & 0xff;
		} else this.held++;
		this.low = (this.low % TOP) * 256;
	}

	/** All of it. (Noughts at the end go without saying: whoever reads past it has nought after nought.) */
	bytes(): Uint8Array {
		for (let i = 0; i < 5; i++) this.shift();
		let n = this.out.length;
		while (n > 0 && this.out[n - 1] === 0) n--;
		return Uint8Array.from(this.out.slice(0, n));
	}
}

export class BitReader extends Bits {
	private readonly models = new Models();
	private code = 0;
	private range = WHOLE - 1;
	private at = 0;

	constructor(private readonly from: Uint8Array) {
		super();
		for (let i = 0; i < 4; i++) this.code = this.code * 256 + this.next();
	}

	private next(): number {
		return this.from[this.at++] ?? 0;
	}

	/** It has read a good way past the end: what it was given isn't all there, or isn't what it's taken for. */
	get past(): boolean {
		return this.at > this.from.length + 8;
	}

	bit(model: number): boolean {
		const no = Math.floor(this.range / (2 * EVEN)) * this.models.of(model);
		const yes = this.code >= no;
		if (yes) {
			this.code -= no;
			this.range -= no;
		} else this.range = no;
		this.models.learn(model, yes);
		while (this.range < TOP) {
			this.range *= 256;
			this.code = this.code * 256 + this.next();
		}
		return yes;
	}
}
