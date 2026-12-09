// Runs ONE scenario on ONE engine in this process and prints a JSON result.
// Usage: node bench.mjs <engine> <scenario> [kind speed offset fixed|loose] [--ccd | --ccd-all] [--max-speed N]
//   engine:   rapier | rapier-simd | havok
//   scenario: design | worst | tunnel
import { scenarioDesign, scenarioWorst, scenarioTunnel } from "./scenarios.mjs";

export async function createAdapter(engine, opts = {}) {
  if (engine === "rapier" || engine === "rapier-simd") {
    const { createRapierAdapter } = await import("./adapters/rapier.mjs");
    return createRapierAdapter({ simd: engine === "rapier-simd", ccd: opts.ccd ?? "off" });
  }
  if (engine === "havok") {
    const { createHavokAdapter } = await import("./adapters/havok.mjs");
    return createHavokAdapter({ maxSpeed: opts.maxSpeed ?? null });
  }
  throw new Error(`unknown engine: ${engine}`);
}

export async function runOne(engine, scenario, opts = {}) {
  const adapter = await createAdapter(engine, opts);
  let result;
  if (scenario === "design") result = scenarioDesign(adapter);
  else if (scenario === "worst") result = scenarioWorst(adapter);
  else if (scenario === "tunnel") result = scenarioTunnel(adapter, opts);
  else throw new Error(`unknown scenario: ${scenario}`);
  result.engine = adapter.name;
  result.info = adapter.info;
  adapter.dispose();
  return result;
}

const isMain = typeof process !== "undefined" && process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  const [engine, scenario, ...rest] = process.argv.slice(2);
  const opts = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--ccd") opts.ccd = "fast";
    else if (rest[i] === "--ccd-all") opts.ccd = "all";
    else if (rest[i] === "--max-speed") opts.maxSpeed = Number(rest[++i]);
    else positional.push(rest[i]);
  }
  if (scenario === "tunnel") {
    opts.kind = positional[0];
    opts.speed = Number(positional[1]);
    opts.offset = Number(positional[2] ?? 0);
    opts.wall = positional[3] ?? "fixed";
  }
  const result = await runOne(engine, scenario, opts);
  console.log(JSON.stringify(result));
  process.exit(0);
}
