(async () => {
  const { initializePhysics } = await import('../src/rapier.mjs');
  await initializePhysics();
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const P = require('../src/physics.js'),
    R = require('../src/race.js');
  const T = P.TUNING;

  // Starting grid: 2x2 behind the line, Вектор and Искра in front, the player third.
  const initial = R.grid({ seed: 11 }),
    copy = structuredClone(initial);
  assert.equal(initial.length, 4);
  assert.equal(initial[0].id, 'player', 'The player is always racers[0]');
  assert.deepEqual(
    R.standings(initial).map(r => r.id),
    ['mint', 'ember', 'player', 'violet'],
    'Grid order is the running order'
  );
  const frame = r => {
    const road = P.nearest(r.state.x, r.state.y),
      s = road.s > P.length / 2 ? road.s - P.length : road.s;
    return {
      s,
      lateral: (r.state.x - road.x) * -Math.sin(road.angle) + (r.state.y - road.y) * Math.cos(road.angle),
    };
  };
  const slots = Object.fromEntries(initial.map(r => [r.id, frame(r)]));
  assert.ok(
    Object.values(slots).every(f => f.s < -T.CAR_HALF_LENGTH),
    'Every car starts behind the line'
  );
  assert.ok(slots.mint.lateral < 0 && slots.player.lateral < 0, 'Вектор and the player start on the left');
  assert.ok(slots.ember.lateral > 0 && slots.violet.lateral > 0, 'Искра and Тень start on the right');
  assert.ok(slots.mint.s > slots.player.s && slots.ember.s > slots.violet.s, 'Two rows');
  for (const r of initial) {
    assert.ok(P.nearest(r.state.x, r.state.y).distance < P.WIDTH / 2 - T.CAR_HALF_WIDTH, 'On asphalt');
    assert.equal(r.state.v, 0);
    assert.equal(r.state.nextGate, 0);
    assert.equal(P.gateAhead(r.state), P.gates[0], 'Everybody heads for the first gate');
  }
  for (let i = 0; i < 4; i++)
    for (let j = i + 1; j < 4; j++) {
      const a = slots[initial[i].id],
        b = slots[initial[j].id];
      assert.ok(
        Math.abs(a.s - b.s) > 2 * T.CAR_HALF_LENGTH || Math.abs(a.lateral - b.lateral) > 2 * T.CAR_HALF_WIDTH,
        'Cars on the grid do not overlap'
      );
      assert.ok(
        Math.hypot(initial[i].state.x - initial[j].state.x, initial[i].state.y - initial[j].state.y) > 48
      );
    }

  // Seeds vary the bots a little and deterministically; the default seed is fixed.
  assert.deepEqual(R.grid(), R.grid({ seed: R.DEFAULT_SEED }), 'grid() uses a fixed default seed');
  assert.deepEqual(R.grid({ seed: 11 }), initial, 'Same seed, same grid');
  const other = R.grid({ seed: 12 });
  assert.notDeepEqual(
    other.map(r => [r.pace, r.lane]),
    initial.map(r => [r.pace, r.lane])
  );
  assert.deepEqual(
    other.map(r => r.state),
    initial.map(r => r.state),
    'Seeds never move the grid slots'
  );
  const base = { ember: [108, -14], mint: [100, 14], violet: [94, 0] };
  for (const seed of [1, 2, 3, 99, 123456789, 2 ** 32 - 1])
    for (const difficulty of R.DIFFICULTIES)
      for (const bot of R.grid({ seed, difficulty }).slice(1)) {
        const [pace, lane] = base[bot.id],
          level = R.DIFFICULTY[difficulty];
        assert.ok(Math.abs(bot.pace / (pace * level.pace) - 1) <= R.GRID.PACE_SPREAD + 1e-12, 'Pace ±4%');
        assert.ok(Math.abs(bot.lane - lane) <= R.GRID.LANE_SPREAD + 1e-12, 'Lane ±6 units');
        assert.equal(bot.grip, level.grip);
      }
  assert.throws(() => R.grid({ difficulty: 'insane' }), /Unknown difficulty/);
  assert.throws(() => R.grid({ laps: 0 }), /Invalid lap count/);

  let racers = initial,
    actions = [],
    brakes = new Set(),
    offroad = new Set(),
    finishTurns = {},
    wallHits = 0;
  for (let turn = 0; turn < 100 && !racers.every(r => r.state.finished); turn++) {
    const action = R.choose({ ...racers[0], pace: 103, lane: 0 }, racers);
    actions.push([action.throttle, action.steer]);
    const result = R.simulate(racers, action);
    result.racers.forEach((r, i) => {
      assert.equal(result.paths[i].samples.length, 73, 'Every racer uses the same clock');
      assert.ok(Number.isFinite(r.state.x) && Number.isFinite(r.state.v));
      assert.ok(r.state.nextGate >= racers[i].state.nextGate);
      assert.equal(result.paths[i].wall, result.paths[i].wallHits > 0);
      if (r.id !== 'player') wallHits += result.paths[i].wallHits;
      if (r.action.throttle < 0) brakes.add(r.id);
      if (result.paths[i].offroad) offroad.add(r.id);
      if (r.state.finished && !finishTurns[r.id]) finishTurns[r.id] = turn + 1;
    });
    racers = result.racers;
  }
  assert.deepEqual(initial, copy, 'Planning and turn simulation do not change the input snapshot');
  assert.ok(
    racers.every(r => r.state.finished),
    `All racers must complete the ordered lap: ${JSON.stringify(racers.map(r => [r.name, r.state.nextGate]))}`
  );
  assert.ok(brakes.size >= 3, 'Drivers must brake, rather than follow a scripted path at constant speed');
  assert.ok(new Set(Object.values(finishTurns)).size > 1, 'Opponents have distinct lap performances');
  for (const r of racers) {
    assert.equal(r.state.nextGate, 12);
    assert.ok(r.state.finishTime > 0);
  }
  const order = R.standings(racers);
  for (let i = 1; i < order.length; i++)
    assert.ok(order[i - 1].state.finishTime <= order[i].state.finishTime);

  // Same seed and the same player inputs replay the identical race.
  let again = R.grid({ seed: 11 });
  for (const [throttle, steer] of actions) again = R.simulate(again, { throttle, steer }).racers;
  assert.deepEqual(again, racers, 'Same seed + same inputs → identical race');

  const shoulder = P.at(180);
  let recovering = {
    ...initial[1],
    state: {
      ...P.start(),
      x: shoulder.x - Math.sin(shoulder.angle) * 70,
      y: shoulder.y + Math.cos(shoulder.angle) * 70,
      heading: shoulder.angle,
      motion: shoulder.angle,
      v: 45,
    },
  };
  for (let i = 0; i < 12; i++) {
    const a = R.choose(recovering);
    recovering.state = P.simulate(recovering.state, a.throttle, a.steer).state;
  }
  assert.ok(
    P.nearest(recovering.state.x, recovering.state.y).distance < P.WIDTH / 2,
    'A bot can steer back from grass with ordinary controls'
  );

  // Heading for the rail, a bot picks a command that avoids it when one exists.
  const bend = P.at(1500),
    railBound = {
      ...initial[1],
      state: {
        ...P.start(),
        x: bend.x + Math.sin(bend.angle) * 45,
        y: bend.y - Math.cos(bend.angle) * 45,
        heading: bend.angle - 0.35,
        motion: bend.angle - 0.35,
        v: 120,
      },
    };
  assert.ok(P.simulate(railBound.state, 0, 0).wallHits > 0, 'Coasting on would hit the rail');
  const avoid = R.choose(railBound);
  assert.equal(
    P.simulate(railBound.state, avoid.throttle, avoid.steer).wallHits,
    0,
    'The bot avoids the rail'
  );

  const p = P.at(150),
    q = P.at(230);
  const headOn = R.simulate(
    [
      { ...initial[0], state: { ...P.start(), ...p, heading: p.angle, motion: p.angle, v: 160 } },
      {
        ...initial[1],
        state: { ...P.start(), ...q, heading: q.angle + Math.PI, motion: q.angle + Math.PI, v: 160 },
      },
    ],
    { throttle: 0, steer: 0 }
  );
  assert.ok(headOn.paths[0].contacts > 0, 'Mid-turn contact must be detected even when endpoints would pass');
  assert.ok(headOn.paths[0].contactLoss > 0, 'The turn report measures actual speed lost to contact');
  assert.ok(headOn.racers[0].state.v < 160, 'Contact costs speed');
  const finish = P.gates[11],
    crossing = {
      ...P.start(),
      x: finish.x - Math.cos(finish.angle) * 20,
      y: finish.y - Math.sin(finish.angle) * 20,
      heading: finish.angle,
      motion: finish.angle,
      v: 100,
      nextGate: 11,
    };
  const tied = [
    { id: 'player', state: { ...crossing } },
    {
      ...initial[1],
      state: {
        ...crossing,
        x: crossing.x - Math.sin(finish.angle) * 45,
        y: crossing.y + Math.cos(finish.angle) * 45,
      },
    },
  ];
  const simultaneous = R.simulate(tied, { throttle: 0, steer: 0 });
  assert.ok(
    simultaneous.racers.every(r => r.state.finished),
    'Finishes in the same turn are both processed'
  );
  const earlier = { id: 'first', state: { ...crossing, finished: true, finishTime: 40 } },
    later = { id: 'second', state: { ...crossing, finished: true, finishTime: 40.1 } };
  assert.equal(R.standings([later, earlier])[0].id, 'first', 'Sub-turn finish time decides order');
  const report = {
    passed: true,
    finishTurns,
    order: order.map(r => r.name),
    brakingDrivers: [...brakes],
    offroadDrivers: [...offroad],
    botWallSteps: wallHits,
    midTurnContact: true,
    sameTurnFinish: true,
    grassRecovery: true,
    railAvoidance: true,
    checks:
      '2x2 grid; seeded bot variation; same physics and clock; ordered gates; all four finish; input immutability; identical replay; braking; contacts; finish timing; grass recovery; rail avoidance',
  };
  fs.mkdirSync('output', { recursive: true });
  // Kept for tools that replay a full race; never written into tests/.
  fs.writeFileSync('output/race-replay.json', JSON.stringify(actions.slice(0, finishTurns.player)));
  fs.writeFileSync('output/bots-test-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
