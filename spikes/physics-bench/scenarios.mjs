// The scenarios, written once against the adapter interface so both engines
// run identical logic.
import {
  DT, CAR, CHUNK_HALF, CHUNK_MASS, FRICTION, RESTITUTION, WALL_X, BLAST_SPEED, NY,
  chunkGrid, freedChunkIndices, stats,
} from "./scene.mjs";

const MOVING_SPEED = 0.05; // m/s; above this a body counts as "moving"
const STEPS_AFTER_LAUNCH = 600; // 10 seconds of game time
// The car covers 0.67 m per step, so chunks must break loose just before it
// arrives; otherwise it would bounce off a still-solid wall first.
const TRIGGER_MARGIN = 0.75;

function buildScene(adapter, { chunksDynamic }) {
  adapter.addBox({ pos: [0, -0.5, 0], half: [200, 0.5, 200], dynamic: false, friction: FRICTION, restitution: RESTITUTION });
  const chunks = chunkGrid();
  const half = [CHUNK_HALF, CHUNK_HALF, CHUNK_HALF];
  const bodies = chunks.map((c) =>
    adapter.addBox({ pos: c.pos, half, dynamic: chunksDynamic, mass: CHUNK_MASS, friction: FRICTION, restitution: RESTITUTION }),
  );
  return { chunks, bodies };
}

function launchCar(adapter) {
  const car = adapter.addBox({ pos: CAR.start, half: CAR.half, dynamic: true, mass: CAR.mass, friction: FRICTION, restitution: RESTITUTION, events: true });
  adapter.setVelocity(car, CAR.velocity);
  return car;
}

function summarise(samples) {
  const phys = samples.map((s) => s.physMs);
  const total = samples.map((s) => s.totalMs);
  return { phys: stats(phys), total: stats(total), peakMoving: Math.max(0, ...samples.map((s) => s.moving)) };
}

function countMoving(adapter, bodies) {
  let n = 0;
  for (const b of bodies) if (adapter.getSpeed(b) > MOVING_SPEED) n++;
  return n;
}

function sanity(adapter, chunks, bodies, car) {
  let displaced = 0;
  let minY = Infinity;
  let bad = 0;
  bodies.forEach((b, i) => {
    const p = adapter.getPos(b);
    if (!p.every(Number.isFinite)) bad++;
    minY = Math.min(minY, p[1]);
    const o = chunks[i].pos;
    if (Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2]) > 0.5) displaced++;
  });
  return { chunksDisplaced: displaced, lowestChunkY: +minY.toFixed(2), nonFinite: bad, carEnd: adapter.getPos(car).map((v) => +v.toFixed(2)) };
}

// A. Design case: the building is static, as planned for the game. When the
// car arrives, the chunks near the impact (and those resting on them) break loose.
export function scenarioDesign(adapter) {
  const { chunks, bodies } = buildScene(adapter, { chunksDynamic: false });
  for (let i = 0; i < 30; i++) adapter.step();
  const car = launchCar(adapter);
  const samples = [];
  let freed = null;
  for (let i = 0; i < STEPS_AFTER_LAUNCH; i++) {
    if (!freed) {
      const p = adapter.getPos(car);
      if (p[0] + CAR.half[0] >= WALL_X - TRIGGER_MARGIN) {
        freed = freedChunkIndices(chunks, [WALL_X, p[1], p[2]]);
        for (const idx of freed) adapter.setDynamic(bodies[idx]);
      }
    }
    const t = adapter.step();
    samples.push({ ...t, moving: countMoving(adapter, bodies) });
  }
  return {
    scenario: "design",
    freedChunks: freed ? freed.length : 0,
    all: summarise(samples),
    firstThreeSeconds: summarise(samples.slice(0, 180)),
    series: samples.map((s) => [+s.physMs.toFixed(3), s.moving]),
    events: adapter.eventStats(),
    sanity: sanity(adapter, chunks, bodies, car),
  };
}

// B. Worst case: every one of the 2,000 chunks is a loose body from the start.
// The car hits, and at the same moment a blast throws every chunk outward.
export function scenarioWorst(adapter) {
  const { chunks, bodies } = buildScene(adapter, { chunksDynamic: true });
  const settle = [];
  for (let i = 0; i < 240; i++) {
    const t = adapter.step();
    settle.push({ ...t, moving: i % 10 === 0 ? countMoving(adapter, bodies) : 0 });
  }
  const car = launchCar(adapter);
  const samples = [];
  let blasted = false;
  const centre = [0, NY / 4, 0];
  for (let i = 0; i < STEPS_AFTER_LAUNCH; i++) {
    if (!blasted) {
      const p = adapter.getPos(car);
      if (p[0] + CAR.half[0] >= WALL_X - TRIGGER_MARGIN) {
        blasted = true;
        chunks.forEach((c, idx) => {
          const d = [c.pos[0] - centre[0], c.pos[1] - centre[1], c.pos[2] - centre[2]];
          const len = Math.hypot(d[0], d[1], d[2]) || 1;
          adapter.setVelocity(bodies[idx], d.map((v) => (v / len) * BLAST_SPEED));
        });
      }
    }
    const t = adapter.step();
    samples.push({ ...t, moving: countMoving(adapter, bodies) });
  }
  return {
    scenario: "worst",
    settle: summarise(settle),
    all: summarise(samples),
    firstThreeSeconds: summarise(samples.slice(0, 180)),
    series: samples.map((s) => [+s.physMs.toFixed(3), s.moving]),
    events: adapter.eventStats(),
    sanity: sanity(adapter, chunks, bodies, car),
  };
}

// C. Pass-through check: throw a fighter-sized ball and a car at a thin wall
// at rising speeds and see whether they end up on the far side. `offset`
// (0..1) shifts the start by a fraction of one step's travel, so that across
// several offsets the wall falls at every point between two steps.
// `wall` is "fixed" (part of an intact building) or "loose" (a heavy movable
// body, standing in for a car or a slab that has already broken off).
export function scenarioTunnel(adapter, { kind, speed, offset = 0, wall = "fixed" }) {
  adapter.addBox({ pos: [0, -0.5, 0], half: [200, 0.5, 200], dynamic: false });
  adapter.addBox({ pos: [0, 5, 0], half: [0.15, 5, 5], dynamic: wall === "loose", mass: 50000 }); // 30 cm wall
  const start = [-20 - offset * speed * DT, 5, 0];
  const body =
    kind === "fighter"
      ? adapter.addSphere({ pos: start, radius: 0.4, dynamic: true, mass: 100, fast: true })
      : adapter.addBox({ pos: start, half: CAR.half, dynamic: true, mass: CAR.mass, fast: true });
  adapter.setVelocity(body, [speed, 0, 0]);
  let peakSpeed = 0;
  let maxX = -Infinity;
  for (let i = 0; i < 90; i++) {
    adapter.step();
    if (i < 2) peakSpeed = Math.max(peakSpeed, adapter.getSpeed(body));
    maxX = Math.max(maxX, adapter.getPos(body)[0]);
  }
  return { scenario: "tunnel", kind, wall, requestedSpeed: speed, offset, actualSpeed: +peakSpeed.toFixed(1), maxX: +maxX.toFixed(2), passedThrough: maxX > 0.5 };
}
