// Cars move on a flat track with locked rotation, so the 2D build is enough
// and its inlined WASM is much smaller than the 3D one.
import RAPIER from '@dimforge/rapier2d-compat';
import './physics.js';
import './race.js';

const P = globalThis.RacePhysics,
  S = 0.1;
export const physicsStats = { engine: 'Rapier 2D', version: null, steps: 0, worlds: 0, contacts: 0 };
let ready;
export function initializePhysics() {
  return (ready ??= (async () => {
    await RAPIER.init();
    physicsStats.version = RAPIER.version();
    globalThis.Race.setContactEngine(states => new ContactWorld(states));
    return physicsStats;
  })());
}
class ContactWorld {
  constructor(states) {
    this.world = new RAPIER.World({ x: 0, y: 0 });
    this.world.timestep = P.DT;
    this.world.numSolverIterations = 8;
    this.events = new RAPIER.EventQueue(true);
    this.lookup = new Map();
    this.bodies = states.map((s, i) => {
      const desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(s.x * S, s.y * S)
        .lockRotations()
        .setCanSleep(false)
        .setCcdEnabled(true);
      const body = this.world.createRigidBody(desc);
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(P.TUNING.CAR_HALF_LENGTH * S, P.TUNING.CAR_HALF_WIDTH * S)
          .setFriction(0.15)
          .setRestitution(0.02)
          .setDensity(1)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        body
      );
      this.lookup.set(collider.handle, i);
      return { body, collider };
    });
    physicsStats.worlds++;
  }
  resolve(previous, proposed) {
    this.bodies.forEach(({ body, collider }, i) => {
      const before = previous[i],
        next = proposed[i];
      collider.setEnabled(!before.finished);
      body.setTranslation({ x: before.x * S, y: before.y * S }, true);
      // Track (x, y) maps directly onto the 2D plane, so heading is the body angle.
      body.setRotation(next.heading, true);
      body.setLinvel({ x: ((next.x - before.x) * S) / P.DT, y: ((next.y - before.y) * S) / P.DT }, true);
    });
    this.world.step(this.events);
    physicsStats.steps++;
    const touched = new Set();
    this.events.drainCollisionEvents((a, b, started) => {
      if (started) {
        touched.add(this.lookup.get(a));
        touched.add(this.lookup.get(b));
      }
    });
    this.bodies.forEach(({ collider }, i) =>
      this.world.contactPairsWith(collider, other => {
        touched.add(i);
        touched.add(this.lookup.get(other.handle));
      })
    );
    touched.delete(undefined);
    for (const i of touched) {
      const { body } = this.bodies[i],
        s = proposed[i];
      if (previous[i].finished) continue;
      const point = body.translation(),
        velocity = body.linvel();
      s.x = point.x / S;
      s.y = point.y / S;
      s.v = Math.min(P.MAX_SPEED, Math.hypot(velocity.x, velocity.y) / S);
      if (s.v > 0.1) s.motion = Math.atan2(velocity.y, velocity.x);
      P.advanceGates(previous[i], s);
    }
    physicsStats.contacts += touched.size;
    return touched;
  }
  dispose() {
    this.events.free();
    this.world.free();
    physicsStats.worlds--;
  }
}
