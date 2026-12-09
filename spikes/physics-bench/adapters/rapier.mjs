// Rapier adapter. `simd: true` uses the SIMD build of the same version.
// `ccd` controls continuous collision detection (extra checks for fast bodies):
//   "off" | "fast" (only bodies created with fast: true) | "all" (every loose body)
import { DT } from "../scene.mjs";

export async function createRapierAdapter({ simd = false, ccd = "off" } = {}) {
  // Two literal imports (not one computed name) so bundlers can resolve them.
  const RAPIER = (simd ? await import("@dimforge/rapier3d-simd-compat") : await import("@dimforge/rapier3d-compat")).default;
  await RAPIER.init();

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const eventQueue = new RAPIER.EventQueue(true);

  const dynamicBodies = new Set(); // bodies whose transforms the renderer would need
  const syncBuffer = new Float32Array(7);
  let eventCount = 0;
  let maxImpact = 0;

  function addBody({ pos, dynamic, mass, friction, restitution, events, fast, colliderDesc }) {
    const bodyDesc = (dynamic ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed())
      .setTranslation(pos[0], pos[1], pos[2])
      .setCcdEnabled(!!dynamic && (ccd === "all" || (ccd === "fast" && !!fast)));
    const body = world.createRigidBody(bodyDesc);
    colliderDesc.setFriction(friction ?? 0.6).setRestitution(restitution ?? 0.1);
    if (mass) colliderDesc.setMass(mass);
    if (events) {
      colliderDesc.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(1000);
    }
    world.createCollider(colliderDesc, body);
    if (dynamic) dynamicBodies.add(body);
    return body;
  }

  return {
    name: simd ? "rapier-simd" : "rapier",
    info: {
      version: RAPIER.version(),
      solverIterations: world.numSolverIterations,
      ccd,
    },
    addBox(o) {
      return addBody({ ...o, colliderDesc: RAPIER.ColliderDesc.cuboid(o.half[0], o.half[1], o.half[2]) });
    },
    addSphere(o) {
      return addBody({ ...o, colliderDesc: RAPIER.ColliderDesc.ball(o.radius) });
    },
    setDynamic(body) {
      body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      dynamicBodies.add(body);
    },
    setVelocity(body, v) {
      body.setLinvel({ x: v[0], y: v[1], z: v[2] }, true);
    },
    getPos(body) {
      const t = body.translation();
      return [t.x, t.y, t.z];
    },
    getSpeed(body) {
      const v = body.linvel();
      return Math.hypot(v.x, v.y, v.z);
    },
    // One simulation tick. physMs = the engine's own step. totalMs adds what a
    // game needs every frame on top: reading back the transform of every awake
    // body for rendering, and draining impact events.
    step() {
      const t0 = performance.now();
      world.step(eventQueue);
      const t1 = performance.now();
      for (const body of dynamicBodies) {
        if (body.isSleeping()) continue;
        const t = body.translation();
        const r = body.rotation();
        syncBuffer[0] = t.x; syncBuffer[1] = t.y; syncBuffer[2] = t.z;
        syncBuffer[3] = r.x; syncBuffer[4] = r.y; syncBuffer[5] = r.z; syncBuffer[6] = r.w;
      }
      eventQueue.drainContactForceEvents((e) => {
        eventCount++;
        // force (N) * dt = impulse (N·s), so both engines report the same unit
        maxImpact = Math.max(maxImpact, e.maxForceMagnitude() * DT);
      });
      const t2 = performance.now();
      return { physMs: t1 - t0, totalMs: t2 - t0 };
    },
    eventStats() {
      return { eventCount, maxImpact };
    },
    dispose() {
      eventQueue.free();
      world.free();
    },
  };
}
