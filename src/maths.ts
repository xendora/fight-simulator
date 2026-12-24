/**
 * Sines, angles, lengths and powers, worked out with nothing but + − × ÷ and square roots.
 *
 * Those five every browser rounds the same way, to the last bit: it's how they're defined. How a sine, an angle or a
 * power is worked out is left to each, and Chrome's and Safari's differ in the last digit. In a fight that's enough: a
 * hair in the first second is another fight by the tenth. So whatever the simulation goes by uses these in place of
 * `Math`'s (`tests/architecture.test.ts` sees to it), and a fight comes out the same wherever it's played: kept, sent to
 * somebody, or fought over a line. The views, which nothing goes by, use `Math` as they like.
 *
 * (The sums are the ones in Sun's fdlibm, which `Math`'s own are mostly made from: right to a digit or two in the
 * sixteenth place.)
 */

/** How many quarter turns there are in a radian, and a quarter turn in three pieces, so that taking n of them away loses nothing. */
const QUARTERS = 0.6366197723675814;
const QUARTER = [1.5707963267341256, 6.077100506303966e-11, 2.0222662487959506e-21] as const;

/** The sine and the cosine of no more than an eighth of a turn either way. */
function sinNear(x: number): number {
	const z = x * x;
	const p =
		0.00833333333332249 +
		z *
			(-0.0001984126982985795 + z * (2.7557313707070068e-6 + z * (-2.5050760253406863e-8 + z * 1.58969099521155e-10)));
	return x + x * z * (-0.16666666666666632 + z * p);
}
function cosNear(x: number): number {
	const z = x * x;
	const p =
		0.0416666666666666 +
		z *
			(-0.001388888888887411 +
				z *
					(2.480158728947673e-5 +
						z * (-2.7557314351390663e-7 + z * (2.087572321298175e-9 + z * -1.1359647557788195e-11))));
	return 1 - (0.5 * z - z * z * p);
}

/** The sine of so many quarter turns more than `x`. */
function turned(x: number, quarters: number): number {
	const n = Math.floor(x * QUARTERS + 0.5);
	const r = x - n * QUARTER[0] - n * QUARTER[1] - n * QUARTER[2];
	switch ((((n + quarters) % 4) + 4) % 4) {
		case 0:
			return sinNear(r);
		case 1:
			return cosNear(r);
		case 2:
			return -sinNear(r);
		default:
			return -cosNear(r);
	}
}

export const sin = (x: number): number => turned(x, 0);
export const cos = (x: number): number => turned(x, 1);
export const tan = (x: number): number => sin(x) / cos(x);

/** The angle whose tangent is `x`, of nothing below nought. */
function atanOf(x: number): number {
	// (Taken from the nearest of the angles whose tangents are 1/2, 1, 3/2 and no end, where it isn't small already.)
	let from = 0;
	let t = x;
	if (x >= 2.4375) {
		from = 1.5707963267948966;
		t = -1 / x;
	} else if (x >= 1.1875) {
		from = 0.982793723247329;
		t = (x - 1.5) / (1 + 1.5 * x);
	} else if (x >= 0.6875) {
		from = 0.7853981633974483;
		t = (x - 1) / (x + 1);
	} else if (x >= 0.4375) {
		from = 0.4636476090008061;
		t = (2 * x - 1) / (2 + x);
	}
	const z = t * t;
	const far =
		0.06661073137387531 +
		z * (-0.058335701337905735 + z * (0.049768779946159324 + z * (-0.036531572744216916 + z * 0.016285820115365782)));
	const near =
		0.14285714272503466 + z * (-0.11111110405462356 + z * (0.09090887133436507 + z * (-0.0769187620504483 + z * far)));
	return from - (t * z * (0.3333333333333293 + z * (-0.19999999999876483 + z * near)) - t);
}

export const atan = (x: number): number => (x < 0 ? -atanOf(-x) : atanOf(x));

/** The angle of a direction, from −π to π, as `Math.atan2` has it (the sign of a nought and all). */
export function atan2(y: number, x: number): number {
	if (Number.isNaN(x) || Number.isNaN(y)) return Number.NaN;
	if (y === 0) {
		if (x > 0 || Object.is(x, 0)) return y;
		return Object.is(y, -0) ? -Math.PI : Math.PI;
	}
	if (x === 0) return y > 0 ? Math.PI / 2 : -Math.PI / 2;
	const a = atanOf(Math.abs(y / x));
	const angle = x > 0 ? a : Math.PI - a;
	return y < 0 ? -angle : angle;
}
/** (Not `1 - x * x`, which has little left in it for an `x` near one.) */
const across = (x: number): number => Math.sqrt((1 - x) * (1 + x));
export const asin = (x: number): number => atan2(x, across(x));
export const acos = (x: number): number => atan2(across(x), x);

/** How long something so far each way is. (No care is taken of what's too big or too small to square: nothing here is.) */
export const hypot = (x: number, y: number, z = 0, w = 0): number => Math.sqrt(x * x + y * y + z * z + w * w);

export function exp(x: number): number {
	if (x === Number.NEGATIVE_INFINITY) return 0;
	if (!Number.isFinite(x)) return x;
	const k = Math.floor(x / Math.LN2 + 0.5);
	const r = x - k * Math.LN2;
	let sum = 1;
	for (let i = 20; i >= 1; i--) sum = 1 + (r * sum) / i;
	return k >= 0 ? sum * whole(2, k) : sum / whole(2, -k);
}

export function log(x: number): number {
	if (x === 0) return Number.NEGATIVE_INFINITY;
	if (!(x > 0) || x === Number.POSITIVE_INFINITY) return x > 0 ? x : Number.NaN;
	let k = 0;
	let m = x;
	for (; m > Math.SQRT2; k++) m /= 2;
	for (; m < Math.SQRT1_2; k--) m *= 2;
	const s = (m - 1) / (m + 1);
	const z = s * s;
	let sum = 0;
	for (let i = 25; i >= 1; i -= 2) sum = 1 / i + z * sum;
	return 2 * s * sum + k * Math.LN2;
}

/** `x` times itself, `n` of it. */
function whole(x: number, n: number): number {
	let r = 1;
	for (let i = 0; i < n; i++) r *= x;
	return r;
}

/** `x` to the power `y` (never `**`, which is as much each browser's own as `Math.pow`). */
export function pow(x: number, y: number): number {
	if (Number.isInteger(y) && Math.abs(y) < 64) return y < 0 ? 1 / whole(x, -y) : whole(x, y);
	if (x === 0) return y > 0 ? 0 : Number.POSITIVE_INFINITY;
	return exp(y * log(x));
}
export const cbrt = (x: number): number => (x < 0 ? -pow(-x, 1 / 3) : x === 0 ? 0 : pow(x, 1 / 3));
