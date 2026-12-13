import { defineConfig } from "vite";

export default defineConfig({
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
