import { keptArrays, type PutBack } from "./kept";

/**
 * Blood: every hit throws drops of it from where the blow landed, more for
 * a harder one; they arc away with the blow, fall, and leave stains on the
 * ground that stay for the rest of the fight. Purely visual and headless.
 */

export const BLOOD = {
	/** A drop for every this much damage (health points)... */
	perDrop: 13,
	/** ...but never fewer than this for a hit that hurt, nor more than this for one blow. */
	least: 2,
	most: 30,
	/** Drops in the air at once, and stains kept on the ground (the oldest go first). */
	maxDrops: 180,
	maxStains: 1500,
	gravity: 20,
	/** They start this far along their way (metres), clear of where the blow landed: that's the thing to see. */
	clear: 0.18,
	/** A blow worth this much damage or more also leaves a pool where they stood. */
	poolFrom: 90,
	/** Someone killed lies in a pool about this far across (metres), made of this many stains run together. */
	deathPool: 1.5,
	deathStains: 7,
} as const;

/** Numbers stored per drop: where, how fast, how big, and the height of the surface under it. */
const DROP = 8;
/** Numbers stored per stain: where (x, z), the surface's height there, its size, its turn, and how stretched it is. */
export const STAIN = 6;

export class Blood {
	/** Drops in the air: x, y, z, vx, vy, vz, size, floor. The first `dropCount` are live. */
	readonly drops = new Float32Array(BLOOD.maxDrops * DROP);
	dropCount = 0;
	/** Stains on the ground: x, z, floor, size, turn, stretch. The first `stainCount` are laid. */
	readonly stains = new Float32Array(BLOOD.maxStains * STAIN);
	stainCount = 0;
	private nextStain = 0;
	/** Counts every new stain, for whoever draws them. */
	version = 0;

	/** How many drops a blow of this much damage throws. */
	static dropsFor(damage: number): number {
		if (damage <= 0) return 0;
		return Math.max(BLOOD.least, Math.min(BLOOD.most, Math.round(damage / BLOOD.perDrop)));
	}

	/**
	 * A blow landed: spill blood from that point, flung the way the blow
	 * pushed (dirX, dirZ), by how much it hurt.
	 * @param floor the height of whatever the victim is standing on (the street, a roof)
	 * @param random 0..1 (the tests pass their own)
	 */
	spill(
		point: Readonly<{ x: number; y: number; z: number }>,
		dirX: number,
		dirZ: number,
		damage: number,
		floor: number,
		random: () => number = Math.random,
	): number {
		const count = Blood.dropsFor(damage);
		const hard = Math.min(1, damage / 150);
		for (let n = 0; n < count; n++) {
			if (this.dropCount >= BLOOD.maxDrops) break;
			const o = this.dropCount++ * DROP;
			const along = 1.5 + random() * (3 + 5 * hard);
			const across = (random() - 0.5) * 4;
			const vx = dirX * along - dirZ * across;
			const vy = 1 + random() * (2.5 + 2.5 * hard);
			const vz = dirZ * along + dirX * across;
			const out = BLOOD.clear / Math.hypot(vx, vy, vz);
			this.drops[o] = point.x + (random() - 0.5) * 0.1 + vx * out;
			this.drops[o + 1] = Math.max(floor + 0.05, point.y + (random() - 0.5) * 0.15 + vy * out);
			this.drops[o + 2] = point.z + (random() - 0.5) * 0.1 + vz * out;
			this.drops[o + 3] = vx;
			this.drops[o + 4] = vy;
			this.drops[o + 5] = vz;
			this.drops[o + 6] = 0.022 + random() * (0.03 + 0.03 * hard);
			this.drops[o + 7] = floor;
		}
		// A heavy blow: a pool where they stood, as well.
		if (damage >= BLOOD.poolFrom) {
			this.stain(point.x + dirX * 0.2, point.z + dirZ * 0.2, floor, 0.16 + 0.22 * hard, random() * 6.3, 1);
		}
		return count;
	}

	/**
	 * Move the drops on by `dt` seconds; each that reaches the surface under
	 * it leaves a stain there. `dip` is how far the ground at a spot is from
	 * flat (craters), for drops falling to the street.
	 */
	step(dt: number, dip?: (x: number, z: number) => number, random: () => number = Math.random): void {
		const d = this.drops;
		for (let i = this.dropCount - 1; i >= 0; i--) {
			const o = i * DROP;
			d[o + 4] = (d[o + 4] as number) - BLOOD.gravity * dt;
			d[o] = (d[o] as number) + (d[o + 3] as number) * dt;
			d[o + 1] = (d[o + 1] as number) + (d[o + 4] as number) * dt;
			d[o + 2] = (d[o + 2] as number) + (d[o + 5] as number) * dt;
			const floor = d[o + 7] as number;
			const surface = floor + (dip && floor < 0.6 ? dip(d[o] as number, d[o + 2] as number) : 0);
			if ((d[o + 1] as number) > surface) continue;
			// Landed: a stain, drawn out along the way it was travelling.
			const speed = Math.hypot(d[o + 3] as number, d[o + 5] as number);
			this.stain(
				d[o] as number,
				d[o + 2] as number,
				floor,
				(d[o + 6] as number) * (2.4 + random() * 1.6),
				Math.atan2(d[o + 3] as number, d[o + 5] as number),
				1 + Math.min(1.6, speed * 0.22),
			);
			// (Fill the gap with the last live drop.)
			const last = --this.dropCount * DROP;
			if (last !== o) d.copyWithin(o, last, last + DROP);
		}
	}

	/**
	 * Someone has been killed and lies here: a pool of blood under them, spreading
	 * out from where they lie (it stays for the rest of the fight, as every stain does).
	 */
	pool(x: number, z: number, floor: number, random: () => number = Math.random): void {
		const across = BLOOD.deathPool;
		// (A stain's size is half its width. One big one under them, and smaller ones run into its edge.)
		this.stain(x, z, floor, across * 0.36, random() * 6.3, 1.15);
		for (let n = 1; n < BLOOD.deathStains; n++) {
			const turn = (n / (BLOOD.deathStains - 1)) * 6.3 + random();
			const out = across * (0.22 + 0.16 * random());
			this.stain(
				x + Math.sin(turn) * out,
				z + Math.cos(turn) * out,
				floor,
				across * (0.13 + 0.1 * random()),
				turn,
				1 + random() * 0.5,
			);
		}
	}

	private stain(x: number, z: number, floor: number, size: number, turn: number, stretch: number): void {
		const o = this.nextStain * STAIN;
		this.nextStain = (this.nextStain + 1) % BLOOD.maxStains;
		this.stainCount = Math.min(BLOOD.maxStains, this.stainCount + 1);
		this.stains[o] = x;
		this.stains[o + 1] = z;
		this.stains[o + 2] = floor;
		this.stains[o + 3] = size;
		this.stains[o + 4] = turn;
		this.stains[o + 5] = stretch;
		this.version++;
	}

	/** Nothing in the air (another round, on the same ground). */
	settle(): void {
		this.dropCount = 0;
	}

	/** The stains there are now, to be put back so. */
	asItIs(): PutBack {
		const stains = keptArrays([this.stains]);
		const { stainCount, nextStain } = this;
		return () => {
			stains();
			this.dropCount = 0;
			this.stainCount = stainCount;
			this.nextStain = nextStain;
			this.version++;
		};
	}

	/** Clean ground, nothing in the air (a new fight). */
	reset(): void {
		this.dropCount = 0;
		this.stainCount = 0;
		this.nextStain = 0;
		this.version++;
	}
}
