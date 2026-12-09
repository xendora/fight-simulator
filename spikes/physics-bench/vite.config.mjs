import { defineConfig } from "vite";

// Cross-origin isolation gives the page high-resolution timers (5 µs instead of 100 µs).
const isolation = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

export default defineConfig({
  server: { headers: isolation },
  preview: { headers: isolation },
  optimizeDeps: { exclude: ["@babylonjs/havok"] },
});
