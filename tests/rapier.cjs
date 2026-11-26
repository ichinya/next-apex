const assert = require('node:assert/strict'),
  fs = require('node:fs');
(async () => {
  const { initializePhysics, physicsStats } = await import('../src/rapier.mjs');
  await initializePhysics();
  const P = globalThis.RacePhysics,
    R = globalThis.Race;
  const initial = R.grid(),
    free = R.simulate(initial, { throttle: 1, steer: 0 });
  assert.deepEqual(free.racers[0].state, P.simulate(initial[0].state, 1, 0).state);
  assert.equal(free.paths[0].samples.length, 73);
  assert.equal(physicsStats.worlds, 0);
  const p = P.at(150),
    q = P.at(230),
    headOn = [
      { ...initial[0], state: { ...P.start(), ...p, heading: p.angle, motion: p.angle, v: 160 } },
      {
        ...initial[1],
        state: { ...P.start(), ...q, heading: q.angle + Math.PI, motion: q.angle + Math.PI, v: 160 },
      },
    ];
  const hit = R.simulate(headOn, { throttle: 0, steer: 0 });
  assert.ok(hit.paths[0].contacts > 0, 'Rapier detects a contact in the middle of the turn');
  assert.ok(hit.paths[0].contactLoss > 0, 'Rapier impulse reduces speed');
  assert.ok(hit.racers[0].state.v < 160);
  assert.deepEqual(
    hit,
    R.simulate(headOn, { throttle: 0, steer: 0 }),
    'Same snapshots and commands produce the same collision result'
  );
  for (const r of hit.racers)
    assert.ok(Number.isFinite(r.state.x) && Number.isFinite(r.state.y) && r.state.v >= 0);
  const side = P.at(180),
    grass = [
      {
        ...initial[0],
        state: {
          ...P.start(),
          x: side.x - Math.sin(side.angle) * 68,
          y: side.y + Math.cos(side.angle) * 68,
          heading: side.angle,
          motion: side.angle,
          v: 70,
        },
      },
    ];
  assert.ok(R.simulate(grass, { throttle: 0, steer: 1 }).racers[0].state.v < 70);
  // Two cars pressed together against a guardrail stay behind it.
  const rail = P.at(600),
    normal = { x: -Math.sin(rail.angle), y: Math.cos(rail.angle) },
    railCar = (offset, along) => ({
      ...P.start(),
      x: rail.x + normal.x * offset + Math.cos(rail.angle) * along,
      y: rail.y + normal.y * offset + Math.sin(rail.angle) * along,
      heading: rail.angle + 0.5,
      motion: rail.angle + 0.5,
      v: 120,
    });
  const squeeze = R.simulate(
    [
      { ...initial[0], state: railCar(P.WALL_LIMIT - 30, 0) },
      { ...initial[1], state: railCar(P.WALL_LIMIT - 8, 8) },
    ],
    { throttle: 2, steer: 0 }
  );
  assert.ok(
    squeeze.paths.some(p => p.wallHits > 0 && p.wallLoss > 0),
    'The rail is hit and costs speed'
  );
  for (const path of squeeze.paths)
    for (const s of path.samples.filter(s => !s.contact))
      assert.ok(
        P.nearest(s.x, s.y).distance <= P.WALL_LIMIT + 1e-6,
        'Only a contact can push a car past the rail'
      );
  assert.deepEqual(
    squeeze,
    R.simulate(
      [
        { ...initial[0], state: railCar(P.WALL_LIMIT - 30, 0) },
        { ...initial[1], state: railCar(P.WALL_LIMIT - 8, 8) },
      ],
      { throttle: 2, steer: 0 }
    ),
    'Guardrail and contact results are deterministic'
  );
  assert.equal(physicsStats.worlds, 0, 'Every temporary physics world is released');
  assert.ok(physicsStats.steps >= 288);
  assert.ok(physicsStats.contacts > 0);
  const report = {
    passed: true,
    version: physicsStats.version,
    fixedStep: P.DT,
    turn: P.TURN,
    freeRoadPredictionExact: true,
    midTurnContact: true,
    impulseSpeedLoss: true,
    deterministic: true,
    grass: true,
    guardrail: true,
    unreleasedWorlds: physicsStats.worlds,
  };
  fs.writeFileSync('output/rapier-test-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
