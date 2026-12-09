// Babylon.js + Havok adapter, running Babylon's NullEngine (no graphics).
import HavokPhysics from "@babylonjs/havok";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine.js";
import { Scene } from "@babylonjs/core/scene.js";
import { Vector3, Quaternion } from "@babylonjs/core/Maths/math.vector.js";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode.js";
import { HavokPlugin } from "@babylonjs/core/Physics/v2/Plugins/havokPlugin.js";
import { PhysicsBody } from "@babylonjs/core/Physics/v2/physicsBody.js";
import { PhysicsShapeBox, PhysicsShapeSphere } from "@babylonjs/core/Physics/v2/physicsShape.js";
import { PhysicsMotionType } from "@babylonjs/core/Physics/v2/IPhysicsEnginePlugin.js";
import "@babylonjs/core/Physics/joinedPhysicsEngineComponent.js";
import { DT } from "../scene.mjs";

// Havok's module can only be instantiated once per page, so load it once and reuse it.
let havokPromise = null;
function loadHavok() {
  havokPromise ??= instantiateHavok();
  return havokPromise;
}

async function instantiateHavok() {
  if (typeof window === "undefined") {
    // Node cannot fetch() the .wasm from a file: URL, so hand over the bytes.
    const nodeFs = "node:fs";
    const nodeModule = "node:module";
    const { readFileSync } = await import(/* @vite-ignore */ nodeFs);
    const { createRequire } = await import(/* @vite-ignore */ nodeModule);
    const require = createRequire(import.meta.url);
    const wasmBinary = readFileSync(require.resolve("@babylonjs/havok/lib/esm/HavokPhysics.wasm"));
    return HavokPhysics({ wasmBinary });
  }
  return HavokPhysics(globalThis.__havokOptions ?? {});
}

export async function createHavokAdapter({ maxSpeed = null } = {}) {
  const hk = await loadHavok();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const plugin = new HavokPlugin(false, hk); // false = fixed timestep, not frame delta
  scene.enablePhysics(new Vector3(0, -9.81, 0), plugin);
  plugin.setTimeStep(DT);
  const defaultMaxSpeed = plugin.getMaxLinearVelocity();
  if (maxSpeed) plugin.setVelocityLimits(maxSpeed, plugin.getMaxAngularVelocity());
  const physicsEngine = scene.getPhysicsEngine();

  // Time the engine's own step separately from Babylon's per-body bookkeeping.
  let physMs = 0;
  const originalStep = hk.HP_World_Step;
  hk.HP_World_Step = (worldId, dt) => {
    const t = performance.now();
    const result = originalStep(worldId, dt);
    physMs += performance.now() - t;
    return result;
  };

  const shapeCache = new Map();
  let nodeCount = 0;
  let eventCount = 0;
  let maxImpact = 0;
  const tmp = new Vector3();

  function addBody({ pos, dynamic, mass, friction, restitution, events, shapeKey, makeShape }) {
    const key = `${shapeKey}|${friction}|${restitution}`;
    let shape = shapeCache.get(key);
    if (!shape) {
      shape = makeShape();
      shape.material = { friction: friction ?? 0.6, restitution: restitution ?? 0.1 };
      shapeCache.set(key, shape);
    }
    const node = new TransformNode(`n${nodeCount++}`, scene);
    node.position.set(pos[0], pos[1], pos[2]);
    node.rotationQuaternion = Quaternion.Identity();
    const body = new PhysicsBody(node, dynamic ? PhysicsMotionType.DYNAMIC : PhysicsMotionType.STATIC, false, scene);
    body.shape = shape;
    if (mass) body.setMassProperties({ mass });
    if (events) {
      body.setCollisionCallbackEnabled(true);
      body.getCollisionObservable().add((e) => {
        eventCount++;
        maxImpact = Math.max(maxImpact, e.impulse);
      });
    }
    return body;
  }

  return {
    name: "havok",
    info: {
      babylon: engine.constructor.Version ?? "unknown",
      defaultMaxSpeed,
      maxSpeed: plugin.getMaxLinearVelocity(),
    },
    addBox(o) {
      return addBody({
        ...o,
        shapeKey: `box:${o.half.join(",")}`,
        makeShape: () =>
          new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(o.half[0] * 2, o.half[1] * 2, o.half[2] * 2), scene),
      });
    },
    addSphere(o) {
      return addBody({
        ...o,
        shapeKey: `sphere:${o.radius}`,
        makeShape: () => new PhysicsShapeSphere(Vector3.Zero(), o.radius, scene),
      });
    },
    setDynamic(body) {
      body.setMotionType(PhysicsMotionType.DYNAMIC);
    },
    setVelocity(body, v) {
      body.setLinearVelocity(new Vector3(v[0], v[1], v[2]));
    },
    getPos(body) {
      const p = body.transformNode.position;
      return [p.x, p.y, p.z];
    },
    getSpeed(body) {
      body.getLinearVelocityToRef(tmp);
      return tmp.length();
    },
    // physMs = Havok's own step. totalMs = Babylon's whole physics tick, which
    // also copies transforms onto scene nodes and dispatches collision events.
    step() {
      physMs = 0;
      const t0 = performance.now();
      physicsEngine._step(DT);
      const totalMs = performance.now() - t0;
      return { physMs, totalMs };
    },
    eventStats() {
      return { eventCount, maxImpact };
    },
    dispose() {
      hk.HP_World_Step = originalStep;
      scene.dispose();
      engine.dispose();
    },
  };
}
