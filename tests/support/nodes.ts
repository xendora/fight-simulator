/**
 * What one of the shaders' sums comes to, worked out here: enough of three.js's nodes for a sum with no textures, loops
 * or branches in it, so that it can be tested with no graphics card. (Numbers and vectors alike come as lists.)
 */

/** As much of any node as is read. */
interface Any {
	constructor: { name: string };
	op?: string;
	method?: string;
	value?: unknown;
	node?: Any;
	nodes?: Any[];
	components?: string;
	convertTo?: string;
	aNode?: Any;
	bNode?: Any;
	cNode?: Any;
	indexNode?: Any;
	array?: unknown[];
}

const OPS: Record<string, (a: number, b: number) => number> = {
	"+": (a, b) => a + b,
	"-": (a, b) => a - b,
	"*": (a, b) => a * b,
	"/": (a, b) => a / b,
};
const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));
const SUMS: Record<string, (a: number, b: number, c: number) => number> = {
	abs: Math.abs,
	floor: Math.floor,
	fract: (x) => x - Math.floor(x),
	sin: Math.sin,
	exp: Math.exp,
	negate: (x) => -x,
	oneMinus: (x) => 1 - x,
	inversesqrt: (x) => 1 / Math.sqrt(x),
	min: (a, b) => Math.min(a, b),
	max: (a, b) => Math.max(a, b),
	step: (edge, x) => (x < edge ? 0 : 1),
	clamp,
	mix: (a, b, t) => a + (b - a) * t,
	smoothstep: (low, high, x) => {
		const t = clamp((x - low) / (high - low), 0, 1);
		return t * t * (3 - 2 * t);
	},
};

const parts = (value: unknown): number[] => {
	if (typeof value === "number") return [value];
	if (value && typeof value === "object" && "toArray" in value) return (value.toArray as () => number[])();
	throw new Error(`no telling what ${String(value)} is`);
};

export function worth(sum: unknown, known = new Map<Any, number[]>()): number[] {
	const node = sum as Any;
	const had = known.get(node);
	if (had) return had;
	const of = (n: Any | undefined) => (n ? worth(n, known) : [0]);
	/** A sum done for each part of a vector, the ones that are only a number being the same for all. */
	const each = (f: (a: number, b: number, c: number) => number, ...all: number[][]) =>
		Array.from({ length: Math.max(...all.map((v) => v.length)) }, (_, k) => {
			const [a = 0, b = 0, c = 0] = all.map((v) => (v.length === 1 ? v[0] : v[k]) as number);
			return f(a, b, c);
		});
	const kind = node.constructor.name;
	let out: number[];
	if (kind === "ConstNode" || kind === "UniformNode") out = parts(node.value);
	else if (kind === "VarNode") out = of(node.node);
	else if (kind === "ConvertNode") {
		out = of(node.node);
		if (node.convertTo === "int") out = out.map(Math.trunc);
	} else if (kind === "SplitNode") {
		const from = of(node.node);
		out = [...(node.components as string)].map((c) => from["xyzw".indexOf(c)] as number);
	} else if (kind === "JoinNode") out = (node.nodes as Any[]).flatMap(of);
	else if (kind === "UniformArrayElementNode") out = parts(node.node?.array?.[of(node.indexNode)[0] as number]);
	else if (kind === "OperatorNode" && OPS[node.op as string]) {
		out = each(OPS[node.op as string] as (a: number, b: number) => number, of(node.aNode), of(node.bNode));
	} else if (kind === "MathNode" && node.method === "dot") {
		const b = of(node.bNode);
		out = [of(node.aNode).reduce((n, a, k) => n + a * (b[k] as number), 0)];
	} else if (kind === "MathNode" && SUMS[node.method as string]) {
		const with3 = SUMS[node.method as string] as (a: number, b: number, c: number) => number;
		out = each(with3, of(node.aNode), of(node.bNode), of(node.cNode));
	} else throw new Error(`no telling what a ${kind} (${node.op ?? node.method ?? ""}) comes to`);
	known.set(node, out);
	return out;
}
