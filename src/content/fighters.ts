export interface FighterDef {
	name: string;
	/** Display colour (hex); the simulation ignores it. */
	color: number;
	/** Capsule radius and the half-length of its straight middle, in metres. */
	radius: number;
	halfHeight: number;
	/** Top ground speed, m/s. */
	runSpeed: number;
	/** How fast ground speed changes, m/s². */
	groundAccel: number;
	/** How fast speed changes in the air, m/s². */
	airAccel: number;
	/** Apex of a full jump, metres. */
	jumpHeight: number;
	/** Gravity for this fighter, m/s² (heavier than real for snappy jumps). */
	gravity: number;
	/** Vertical speed is multiplied by this when jump is released while rising. */
	jumpCut: number;
	/** How fast the fighter turns to face the opponent, rad/s. */
	turnRate: number;
}

const base = {
	radius: 0.4,
	halfHeight: 0.5,
	runSpeed: 8,
	groundAccel: 70,
	airAccel: 20,
	jumpHeight: 3,
	gravity: 32,
	jumpCut: 0.5,
	turnRate: 14,
} satisfies Omit<FighterDef, "name" | "color">;

/** Placeholder heroes until Phase 1 brings the generated bodies. */
export function placeholderFighters(): [FighterDef, FighterDef] {
	return [
		{ ...base, name: "Player", color: 0x2f7cf6 },
		{ ...base, name: "AI", color: 0xe5484d },
	];
}

export function fighterHeight(def: FighterDef): number {
	return 2 * (def.radius + def.halfHeight);
}
