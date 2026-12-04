const assert = require('node:assert/strict');
const P = require('../src/physics.js');
const T = P.TUNING;
assert.ok(
  Object.isFrozen(T) && Object.isFrozen(T.ACCEL) && Object.isFrozen(T.ENGINE_TOP),
  'Tuning is frozen'
);
assert.equal(P.DT, T.DT);
assert.equal(P.TURN, T.TURN);
assert.equal(P.MAX_SPEED, T.MAX_SPEED);
assert.equal(Math.round(T.TURN / T.DT), 72);
const initial = P.start();
const moving = { ...initial, v: 70 };
const coast = P.simulate(moving, 0, 0),
  fast = P.simulate(moving, 2, 0),
  brake = P.simulate(moving, -2, 0);
assert.equal(coast.samples.length, 73, 'Every turn must have the same duration');
assert.ok(Math.abs(coast.state.v - moving.v) < 1e-9, 'Coasting preserves asphalt speed');
assert.ok(
  fast.distance > coast.distance && coast.distance > brake.distance,
  'Speed determines distance per turn'
);
assert.ok(brake.state.v >= 0, 'Braking must not reverse the car');
assert.deepEqual(initial, P.start(), 'Prediction must not mutate the starting state');
assert.deepEqual(P.simulate(initial, 2, 1), P.simulate(initial, 2, 1), 'Predictions are deterministic');
let replay = initial;
for (let i = 0; i < 72; i++) replay = P.step(replay, 2, 1);
assert.deepEqual(replay, P.simulate(initial, 2, 1).state, 'Preview and executed steps match');
const low = P.simulate({ ...initial, v: 55 }, 0, 2),
  high = P.simulate({ ...initial, v: 210 }, 0, 2);
const curvature = a => Math.abs(a.state.heading - initial.heading) / a.distance;
assert.ok(curvature(low) > curvature(high) * 2, 'Fast cars need a wider turning radius');

// Engine: acceleration falls off with speed, braking and neutral do not.
const turnSpeeds = throttle => {
  let v = 0;
  return Array.from({ length: 15 }, () => {
    for (let i = 0; i < 72; i++) v = P.accelerate(v, throttle, true);
    return v * T.KMH;
  });
};
const full = turnSpeeds(2),
  gentle = turnSpeeds(1);
for (let i = 1; i < full.length; i++) {
  assert.ok(full[i] >= full[i - 1] && gentle[i] >= gentle[i - 1], 'Throttle never slows the car');
  assert.ok(full[i] - full[i - 1] <= full[i - 1] - (full[i - 2] ?? 0) + 1e-9, 'Engine pull falls off');
}
assert.ok(full[3] < 200, `Full throttle needs more than 4 turns to 200 km/h: ${full.map(Math.round)}`);
assert.ok(full[6] >= 200, `Full throttle reaches 200 km/h within 7 turns: ${full.map(Math.round)}`);
assert.ok(Math.abs(full.at(-1) - P.MAX_SPEED * T.KMH) < 1e-9, 'Full throttle reaches the top speed');
assert.ok(gentle.at(-1) < 175 && gentle.at(-1) < full.at(-1) - 50, 'Gentle throttle tops out lower');
for (const v of [0, 40, 120, 200, P.MAX_SPEED])
  assert.equal(P.accelerate(v, 0, true), v, 'Neutral keeps any speed on asphalt');
assert.ok(Math.abs(P.accelerate(150, -2, true) - (150 - 95 * P.DT)) < 1e-9, 'Hard braking is unchanged');
assert.ok(Math.abs(P.accelerate(150, -1, true) - (150 - 42 * P.DT)) < 1e-9, 'Gentle braking is unchanged');

// Shoulder: between the asphalt edge and the guardrail.
const side = P.at(180),
  shoulder = {
    ...moving,
    x: side.x - Math.sin(side.angle) * 68,
    y: side.y + Math.cos(side.angle) * 68,
    heading: side.angle,
    motion: side.angle,
  };
assert.ok(P.nearest(shoulder.x, shoulder.y).distance > P.WIDTH / 2);
assert.ok(P.nearest(shoulder.x, shoulder.y).distance < P.WALL_LIMIT);
const grassMove = P.simulate(shoulder, 0, 1);
assert.ok(
  grassMove.state.v < shoulder.v && grassMove.distance > 0,
  'The shoulder slows movement without skipping a turn'
);
assert.ok(
  grassMove.offroad && grassMove.samples.every(s => s.offroad === P.nearest(s.x, s.y).distance > P.WIDTH / 2)
);
assert.ok(P.simulate({ ...shoulder, v: 0 }, 2, 1).distance > 0, 'A stopped car can accelerate on grass');

// Guardrails: the reported repro used to stop dead against an invisible wall.
assert.equal(P.RAIL_OFFSET, P.WIDTH / 2 + T.RAIL_GAP);
assert.equal(P.WALL_LIMIT, P.RAIL_OFFSET - T.CAR_HALF_WIDTH);
let car = P.start(),
  hit = null;
for (const throttle of [2, 2, 2, 2, 0, 0]) {
  const turn = P.simulate(car, throttle, 0);
  for (const s of turn.samples)
    assert.ok(P.nearest(s.x, s.y).distance <= P.WALL_LIMIT + 1e-6, 'The car centre never passes the rail');
  if (turn.wallHits && !hit) hit = { before: car, turn, throttle };
  car = turn.state;
}
assert.ok(hit, 'Leaving the forest course at the first bend hits the guardrail');
assert.ok(hit.turn.wall && hit.turn.wallLoss > 0 && hit.turn.samples.some(s => s.wall));
assert.ok(hit.turn.state.v * T.KMH > 30, 'The guardrail costs speed but does not stop the car dead');
assert.ok(hit.turn.state.v < hit.before.v, 'The impact costs speed');
assert.ok(car.v > 0 && Number.isFinite(car.x) && Number.isFinite(car.y), 'The car keeps sliding');
const contact = hit.turn.samples.findIndex(s => s.wall),
  touching = hit.turn.samples[contact],
  rail = P.nearest(touching.x, touching.y),
  normal = { x: (touching.x - rail.x) / rail.distance, y: (touching.y - rail.y) / rail.distance };
assert.ok(
  Math.cos(touching.motion) * normal.x + Math.sin(touching.motion) * normal.y <= 1e-9,
  'After the impact the car slides along the rail, not into it'
);
let wallReplay = hit.before;
for (let i = 0; i < 72; i++) wallReplay = P.step(wallReplay, hit.throttle, 0);
assert.deepEqual(wallReplay, hit.turn.state, 'The forecast includes the guardrail exactly');
// No hidden rectangle: a car at the rail beyond the old clamp keeps its speed.
const top = P.at(1000),
  outside = {
    ...initial,
    x: top.x - Math.sin(top.angle) * (P.WALL_LIMIT - 0.5),
    y: top.y + Math.cos(top.angle) * (P.WALL_LIMIT - 0.5),
    heading: top.angle,
    motion: top.angle,
    v: 150,
  };
assert.ok(P.step(outside, 0, 0).v > 145, 'Only grass drag slows a car beside the rail');

// Gates: ordered, and counted across laps.
const finish = P.gates[11],
  tx = Math.cos(finish.angle),
  ty = Math.sin(finish.angle);
const crossing = (nextGate, laps = 1) => ({
  ...P.start(T.START_S, 0, laps),
  x: finish.x - tx,
  y: finish.y - ty,
  heading: finish.angle,
  motion: finish.angle,
  v: 150,
  nextGate,
});
assert.ok(P.step(crossing(11), 0, 0).finished, 'Crossing the finish after all gates finishes the lap');
assert.ok(!P.step(crossing(0), 0, 0).finished, 'Crossing the start alone cannot award a lap');
const lapDone = P.step(crossing(11, 3), 0, 0);
assert.ok(!lapDone.finished && lapDone.nextGate === 12 && lapDone.lap === 2, 'Three laps: on to lap 2');
assert.equal(P.gateAhead(lapDone), P.gates[0], 'The next gate wraps to the first one');
const last = P.step(crossing(35, 3), 0, 0);
assert.ok(last.finished && last.nextGate === 36 && last.lap === 3, 'The 36th gate finishes three laps');
assert.equal(P.gateAhead(last), null);
const lane = P.start(-50, 27),
  base = P.at(-50);
assert.ok(
  Math.abs((lane.x - base.x) * -Math.sin(base.angle) + (lane.y - base.y) * Math.cos(base.angle) - 27) < 1e-9,
  'A positive lane is to the right of the driving direction'
);
// Exact perpendicular guardrail crash aligns along the rail rather than wedging nose-first.
const wallSpot = P.at(500),
  wallNx = -Math.sin(wallSpot.angle),
  wallNy = Math.cos(wallSpot.angle),
  perpAngle = Math.atan2(wallNy, wallNx);
const perpCrash = P.simulate(
  {
    ...initial,
    x: wallSpot.x + wallNx * (P.WALL_LIMIT - 2),
    y: wallSpot.y + wallNy * (P.WALL_LIMIT - 2),
    heading: perpAngle,
    motion: perpAngle,
    v: 100,
  },
  0,
  0
);
assert.equal(perpCrash.state.v, 0);
assert.ok(P.simulate(perpCrash.state, 2, 0).distance > 5, 'Car can accelerate out after head-on wall crash');
console.log(
  'PASS: tuning; duration, inertia, engine fall-off, braking, prediction, turning, grass recovery; guardrail slide, loss and forecast; ordered finish over laps'
);
