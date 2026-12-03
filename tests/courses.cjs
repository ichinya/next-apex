// Every course must be a real, completable race under the ordinary car rules,
// at every difficulty and over three laps.
const assert = require('node:assert/strict'),
  fs = require('node:fs');
(async () => {
  const { initializePhysics } = await import('../src/rapier.mjs');
  await initializePhysics();
  const P = require('../src/physics.js'),
    R = require('../src/race.js');
  require('../src/planning.js');
  const Session = require('../src/session.js'),
    reports = [],
    difficulty = {},
    threeLaps = {};
  assert.equal(new Set(P.courses.map(c => c.id)).size, 9);
  assert.deepEqual(
    P.courses.map(c => c.size),
    ['short', 'short', 'short', 'medium', 'medium', 'medium', 'long', 'long', 'long'],
    'Three rows of three: short, medium, long'
  );
  assert.equal(new Set(P.courses.map(c => c.number)).size, 9);
  const forest = P.track;
  assert.throws(() => P.setCourse('missing'), /Unknown course/);
  assert.equal(P.track, forest);
  // The player's stand-in: the bot logic at a fixed pace on the centre line.
  const player = racers => R.choose({ ...racers[0], pace: 103, lane: 0 }, racers);
  function race(options, limit) {
    let racers = R.grid(options);
    const finishTurns = {},
      history = [racers];
    for (let turn = 0; turn < limit && !racers.every(r => r.state.finished); turn++) {
      racers = R.simulate(racers, player(racers)).racers;
      racers.forEach(r => {
        assert.ok(Number.isFinite(r.state.x) && Number.isFinite(r.state.v));
        if (r.state.finished && !finishTurns[r.id]) finishTurns[r.id] = turn + 1;
      });
      history.push(racers);
    }
    return { racers, finishTurns, history };
  }
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
  for (const course of P.courses) {
    P.setCourse(course.id);
    assert.equal(P.WIDTH, course.width);
    assert.equal(P.gates.length, 12);
    for (const p of P.track) {
      assert.ok(p.len > 0);
      // Rails and the drivable shoulder stay inside the forest the scenery plants.
      assert.ok(
        p.x - P.RAIL_OFFSET > -350 &&
          p.x + P.RAIL_OFFSET < 1950 &&
          p.y - P.RAIL_OFFSET > -350 &&
          p.y + P.RAIL_OFFSET < 1850,
        'Road fits inside the world'
      );
    }
    // Separate parts of the road (farther apart along it than a half turn of the
    // rail radius) keep their rails apart, so no shortcut opens between them.
    const track = P.track,
      rails = 2 * P.RAIL_OFFSET;
    for (let i = 0; i < track.length; i += 2)
      for (let j = i + 2; j < track.length; j += 2) {
        const along = Math.min(track[j].s - track[i].s, P.length - track[j].s + track[i].s);
        if (along > Math.PI * P.RAIL_OFFSET)
          assert.ok(
            Math.hypot(track[i].x - track[j].x, track[i].y - track[j].y) > rails + 20,
            `${course.id}: road at ${Math.round(track[i].s)} and ${Math.round(track[j].s)} stays apart`
          );
      }
    // The grid stands on a straight: the road turns less than 30° behind the line.
    for (let s = -130; s <= 40; s += 5)
      assert.ok(
        Math.abs(P.angleDiff(P.at(s).angle, P.at(0).angle)) < Math.PI / 6,
        `${course.id}: straight at the start (${s})`
      );
    const session = new Session({ seed: 21 }),
      initial = structuredClone(session.racers),
      finishTurns = {},
      actions = [];
    assert.ok(initial.every(r => r.state.v === 0 && P.nearest(r.state.x, r.state.y).distance < P.WIDTH / 2));
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < i; j++)
        assert.ok(
          Math.hypot(initial[i].state.x - initial[j].state.x, initial[i].state.y - initial[j].state.y) > 48
        );
    assert.equal(R.standings(initial).findIndex(r => r.id === 'player') + 1, 3, 'The player starts third');
    let clock = 0;
    for (let turn = 0; turn < 150 && !session.racers.every(r => r.state.finished); turn++) {
      const action = player(session.racers);
      if (!session.state.finished) {
        actions.push([action.throttle, action.steer]);
        session.select('throttle', action.throttle);
        session.select('steer', action.steer);
      }
      // Continue the other drivers after the player crosses the finish, too.
      if (session.state.finished) {
        const result = R.simulate(session.racers, action);
        session.racers = result.racers;
      } else {
        assert.ok(session.commit(() => clock));
        clock += 1200;
        assert.ok(session.advance(clock));
      }
      session.racers.forEach(r => {
        assert.ok(Number.isFinite(r.state.x) && Number.isFinite(r.state.v));
        if (r.state.finished && !finishTurns[r.id]) finishTurns[r.id] = turn + 1;
      });
    }
    assert.ok(
      session.racers.every(r => r.state.finished && r.state.nextGate === 12),
      `${course.id}: all four drivers finish; gates: ${session.racers.map(r => r.state.nextGate)}`
    );
    assert.ok(session.result && session.result.turns === finishTurns.player);
    const best = session.best;
    session.reset();
    assert.equal(session.best, best);
    assert.equal(session.turns, 0);
    assert.deepEqual(session.racers, initial);

    // Every difficulty: all bots finish; hard bots are faster than easy ones.
    difficulty[course.id] = {};
    for (const level of R.DIFFICULTIES) {
      const { racers, finishTurns: turns } = race({ seed: 1, difficulty: level }, 150);
      assert.ok(
        racers.every(r => r.state.finished),
        `${course.id}/${level}: every bot finishes; gates ${racers.map(r => r.state.nextGate)}`
      );
      const bots = racers.filter(r => r.id !== 'player').map(r => turns[r.id]);
      difficulty[course.id][level] = { mean: mean(bots), bots: Object.fromEntries(Object.entries(turns)) };
    }
    const levels = difficulty[course.id];
    assert.ok(
      levels.hard.mean < levels.easy.mean,
      `${course.id}: hard bots finish sooner than easy ones (${levels.hard.mean} vs ${levels.easy.mean})`
    );

    // Three laps: everybody finishes, progress and standings stay continuous.
    const laps = 3,
      long = race({ seed: 2, laps }, 150 * laps),
      L = P.length;
    assert.ok(
      long.racers.every(r => r.state.finished && r.state.nextGate === 36 && r.state.lap === 3),
      `${course.id}: three laps finished by all; gates ${long.racers.map(r => r.state.nextGate)}`
    );
    const lapTurns = {};
    for (let t = 1; t < long.history.length; t++) {
      const before = long.history[t - 1],
        after = long.history[t],
        order = R.standings(after);
      after.forEach((r, i) => {
        const a = R.progress(before[i].state),
          b = R.progress(r.state);
        assert.ok(b >= a - 15, `${course.id}: progress never jumps back (${r.id}: ${a} → ${b})`);
        assert.ok(b - a < 400, `${course.id}: progress never skips ahead (${r.id}: ${a} → ${b})`);
        assert.ok(b >= -L / 12 && b <= laps * L);
        const c = R.completion(r.state);
        assert.ok(c >= 0 && c <= 1 && Math.abs(c - Math.max(0, b) / (laps * L)) < 1e-9);
        if (!r.state.finished) {
          const gates = r.state.nextGate;
          assert.ok(b >= ((gates - 1) * L) / 12 - 1e-6 && b <= ((gates + 1) * L) / 12 + 1e-6);
          assert.equal(r.state.lap, Math.floor(gates / 12) + 1);
        }
        if (r.state.lap > before[i].state.lap) {
          (lapTurns[r.id] ??= []).push(t);
          // Just over the line: progress continues from the previous lap.
          assert.ok(
            Math.abs(b - (r.state.lap - 1) * L) < 300,
            `${course.id}: lap ${r.state.lap} starts at the line`
          );
          // Somebody who has just started a new lap ranks ahead of anybody still on an earlier one.
          for (const other of after)
            if (!other.state.finished && other.state.lap < r.state.lap)
              assert.ok(order.indexOf(r) < order.indexOf(other), `${course.id}: standings across laps`);
        }
      });
      for (let k = 1; k < order.length; k++) {
        const a = order[k - 1].state,
          b = order[k].state;
        if (a.finished && b.finished) assert.ok(a.finishTime <= b.finishTime);
        else if (!a.finished && !b.finished) assert.ok(R.progress(a) >= R.progress(b));
        else assert.ok(a.finished, 'Finished cars rank first');
      }
    }
    assert.ok(
      Object.values(lapTurns).every(t => t.length === 2),
      'Everybody crosses the line twice mid-race'
    );
    threeLaps[course.id] = long.finishTurns;

    const report = {
      id: course.id,
      length: Math.round(P.length),
      width: P.WIDTH,
      finishTurns,
      difficulty: difficulty[course.id],
      threeLaps: long.finishTurns,
      actions,
    };
    reports.push(report);
    console.log(
      `${course.name}: all 4 cars finished, player ${finishTurns.player} turns (${session.best} exact), ${Math.round(P.length)} units; ` +
        `bot mean turns easy ${levels.easy.mean.toFixed(1)}, normal ${levels.normal.mean.toFixed(1)}, hard ${levels.hard.mean.toFixed(1)}; ` +
        `3 laps ${JSON.stringify(long.finishTurns)}`
    );
  }
  P.setCourse('forest');
  assert.equal(P.track, forest, 'Returning restores the compiled geometry of the original course');
  fs.mkdirSync('output', { recursive: true });
  fs.writeFileSync(
    'output/courses-test-report.json',
    JSON.stringify({ passed: true, courses: reports }, null, 2)
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
