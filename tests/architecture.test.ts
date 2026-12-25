import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "src");

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
	});
}

function imports(path: string): string[] {
	const src = readFileSync(path, "utf8");
	return [...src.matchAll(/(?:import|export)[^'"]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)].map(
		(m) => (m[1] ?? m[2]) as string,
	);
}

function stripComments(src: string): string {
	return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

/** Folders the game logic may never reach into, and packages it may never load. */
const FORBIDDEN_DIRS = ["render", "input", "dev", "audio", "ui", "anim"];
const FORBIDDEN_PACKAGES = [/^three/, /^lil-gui/];

describe("architecture", () => {
	for (const layer of ["sim", "content"]) {
		it(`${layer}/ does not depend on graphics, input devices or dev tools`, () => {
			const problems: string[] = [];
			for (const file of files(join(root, layer))) {
				for (const spec of imports(file)) {
					const bad =
						FORBIDDEN_PACKAGES.some((re) => re.test(spec)) ||
						(spec.startsWith(".") &&
							FORBIDDEN_DIRS.some((d) => relative(root, join(file, "..", spec)).split("/")[0] === d));
					if (bad) problems.push(`${relative(root, file)} imports ${spec}`);
				}
				if (/\b(window|document)\s*[.[]|\brequestAnimationFrame\s*\(/.test(stripComments(readFileSync(file, "utf8")))) {
					problems.push(`${relative(root, file)} touches the browser`);
				}
			}
			expect(problems).toEqual([]);
		});
	}

	it("the simulation works out its own sines and powers, never the browser's, which differ in the last digit", () => {
		const own =
			/\bMath\.(a?sinh?|a?cosh?|a?tanh?|atan2|exp|expm1|pow|log|log2|log10|log1p|hypot|cbrt)\b|\*\*|\bMath\.random\b/g;
		const problems: string[] = [];
		for (const file of [...files(join(root, "sim")), ...files(join(root, "content")), join(root, "maths.ts")]) {
			for (const m of stripComments(readFileSync(file, "utf8")).matchAll(own)) {
				problems.push(`${relative(root, file)} uses ${m[0]}: use src/maths.ts's`);
			}
		}
		expect(problems).toEqual([]);
	});

	it("the whole of the simulation, and of the AI's mind, is for the files their own rules are in, and nobody else", () => {
		const own = {
			"sim/works": /^sim\/(sim\.ts|rules\/)/,
			"sim/ai/mind": /^sim\/ai\/(fighterAI\.ts|mind\/)/,
		};
		const problems: string[] = [];
		for (const file of files(root)) {
			const path = relative(root, file);
			for (const spec of imports(file)) {
				if (!spec.startsWith(".")) continue;
				const whose = own[relative(root, join(file, "..", spec)) as keyof typeof own];
				if (whose && !whose.test(path)) problems.push(`${path} imports ${spec}: it has Sim, or FighterAI, for that`);
			}
		}
		expect(problems).toEqual([]);
	});

	/** All that a file needs to run: what it imports, and what those import (not what it fetches later). */
	const needs = (path: string, seen = new Set<string>()): Set<string> => {
		if (seen.has(path)) return seen;
		seen.add(path);
		const src = stripComments(readFileSync(path, "utf8")).replace(/import type [^;]*;/g, "");
		for (const m of src.matchAll(/(?:import|export)\s[^'"()]*?from\s*["']([^"']+)["']/g)) {
			const spec = m[1] as string;
			if (spec.startsWith(".")) needs(`${join(path, "..", spec)}.ts`, seen);
			else seen.add(spec);
		}
		return seen;
	};

	it("every browser test takes its `test` from e2e/support.ts, which hears any error there is in its pages", () => {
		const e2e = join(root, "..", "e2e");
		const deaf = files(e2e).filter((file) => {
			const src = readFileSync(file, "utf8");
			return (
				file.endsWith(".spec.ts") && (/import \{[^}]*\} from "@playwright/.test(src) || !/from "\.\/support"/.test(src))
			);
		});
		expect(files(e2e).length).toBeGreaterThan(10);
		expect(deaf.map((file) => relative(e2e, file))).toEqual([]);
	});

	it("paint/ runs away from the page: no three.js, nothing of the views, and none of the page's own canvases", () => {
		for (const file of files(join(root, "paint"))) {
			const all = [...needs(file)];
			expect(
				all.filter((f) => /^three/.test(f) || /^(render|ui|audio|input|dev)\//.test(relative(root, f))),
				file,
			).toEqual([]);
			// (`brushOn` gives them something to paint on, wherever they are.)
			if (!file.endsWith("picture.ts")) {
				expect(stripComments(readFileSync(file, "utf8")), file).not.toMatch(/\b(window|document)\s*[.[]/);
			}
		}
	});

	it("the page's first script stays small: nothing in it but what it needs to start the rest", () => {
		const all = [...needs(join(root, "main.ts"))].filter((f) => f.startsWith(root)).map((f) => relative(root, f));
		expect(all.sort()).toEqual([
			"content/looks.ts",
			"lookChoice.ts",
			"main.ts",
			"paint/easel.ts",
			"progress/settings.ts",
			"ui/fatal.ts",
		]);
	});
});
