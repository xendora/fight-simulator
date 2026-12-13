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
});
