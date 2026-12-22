import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

/** Tells the page how big the game is to fetch (bytes, as they're sent), for the loading screen: see src/main.ts. */
function gameSize(): Plugin {
	return {
		name: "game-size",
		apply: "build",
		transformIndexHtml: {
			order: "post",
			handler(html, { bundle }) {
				const chunks = Object.values(bundle ?? {}).flatMap((f) => (f.type === "chunk" ? [f] : []));
				// The game and everything it can't start without.
				const needed = new Set<string>();
				const add = (name: string) => {
					if (needed.has(name)) return;
					needed.add(name);
					for (const other of chunks.find((c) => c.fileName === name)?.imports ?? []) add(other);
				};
				for (const c of chunks) if (c.facadeModuleId?.endsWith("/src/game.ts")) add(c.fileName);
				let bytes = 0;
				for (const c of chunks) if (needed.has(c.fileName)) bytes += gzipSync(c.code).length;
				if (bytes === 0) this.error("the game's own script wasn't found");
				return html.replace('name="game-size" content="0"', `name="game-size" content="${bytes}"`);
			},
		},
	};
}

export default defineConfig({
	plugins: [gameSize()],
	// Relative paths, so the built game works from any folder of any site.
	base: "./",
	server: { port: 5180, strictPort: true },
	preview: { port: 5181, strictPort: true },
	build: {
		target: "es2022",
		// (The physics engine carries its WebAssembly inside its script: 4.6 MB, 1.7 MB as sent.)
		chunkSizeWarningLimit: 5000,
		rolldownOptions: {
			output: {
				// The physics engine and the renderer are most of the download and change far less
				// often than the game does: in files of their own, a returning player's browser keeps them.
				codeSplitting: {
					groups: [
						{ name: "physics", test: /node_modules[\\/]@dimforge/ },
						{ name: "renderer", test: /node_modules[\\/]three/ },
					],
				},
			},
		},
	},
});
