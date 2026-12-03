// Turn length: the physics clock, the session, bots that still race at every
// length offered in the menu, and the fastest-line search that rates courses.
const assert = require('node:assert/strict');
(async () => {
  const { initializePhysics } = await import('../src/rapier.mjs');
  await initializePhysics();
  const P = require('../src/physics.js'),
    R = require('../src/race.js');
  require('../src/planning.js');
  const Session = require('../src/session.js'),
    F = require('../tools/fastest-line.cjs'),
    T = P.TUNING;

  // Whole numbers of physics steps only; the standard turn stays the default.
  assert.equal(P.TURN, T.TURN);
  for (const bad of [0, -1.2, 1.21, NaN, Infinity, '1.6'])
    assert.throws(() => P.setTurn(bad), /Invalid turn length/, String(bad));
  assert.equal(P.TURN, T.TURN, 'A rejected length changes nothing');
  P.setCourse('forest');
  for (const [turn, steps] of [
    [1.6, 96],
    [2, 120],
    [T.TURN, 72],
  ]) {
    P.setTurn(turn);
    assert.equal(P.TURN, turn);
    const sim = P.simulate(P.start(), 2, 0);
    assert.equal(sim.samples.length, steps + 1, `${turn} s = ${steps} steps`);
    assert.ok(Math.abs(sim.state.elapsed - turn) < 1e-9);
  }

  // The session owns the length: reset applies it, the animation and the exact
  // result use it, and a bad length leaves the session as it was.
  const session = new Session({ seed: 5, turn: 2 });
  assert.equal(session.turn, 2);
  assert.equal(P.TURN, 2);
  assert.ok(session.commit(() => 0));
  assert.equal(session.animation.duration, 2000);
  assert.equal(session.animation.result.paths[0].samples.length, 121);
  assert.ok(session.advance(2000));
  assert.throws(() => session.reset({ turn: 0.5005 }), /Invalid turn length/);
  assert.equal(session.turn, 2);
  assert.equal(session.turns, 1);
  assert.ok(session.reset({ turn: T.TURN }));
  assert.equal(P.TURN, T.TURN);
  assert.equal(session.turns, 0);
  const plain = new Session({ seed: 5 });
  assert.equal(plain.turn, T.TURN, 'Default length');

  // Longer turns: fewer of them, every bot still finishes and hard bots beat easy ones.
  const results = [];
  for (const turn of [1.6, 2])
    for (const course of ['forest', 'birch']) {
      P.setCourse(course);
      P.setTurn(turn);
      const means = {};
      for (const difficulty of R.DIFFICULTIES) {
        let racers = R.grid({ seed: 3, difficulty }),
          turns = 0;
        const done = {};
        for (; turns < 120 && !racers.every(r => r.state.finished); turns++) {
          racers = R.simulate(racers, R.choose({ ...racers[0], pace: 103, lane: 0 }, racers)).racers;
          for (const r of racers) if (r.state.finished && !done[r.id]) done[r.id] = r.state.finishTime;
        }
        assert.ok(
          racers.every(r => r.state.finished),
          `${course} at ${turn} s, ${difficulty}: everybody finishes; gates ${racers.map(r => r.state.nextGate)}`
        );
        const bots = racers.filter(r => r.id !== 'player').map(r => done[r.id]);
        means[difficulty] = bots.reduce((a, b) => a + b, 0) / bots.length;
      }
      assert.ok(
        means.hard < means.easy,
        `${course} at ${turn} s: hard bots are faster than easy ones (${means.hard} vs ${means.easy} s)`
      );
      results.push(
        `${course}@${turn}s ${means.easy.toFixed(1)}/${means.normal.toFixed(1)}/${means.hard.toFixed(1)} s`
      );
    }

  // The fastest line: a finish found by the search replays exactly, is faster than
  // any bot alone, and needs fewer turns when the turn is longer.
  P.setCourse('birch');
  const lines = {};
  for (const turn of [T.TURN, 2]) {
    P.setTurn(turn);
    const best = F.solve({ beam: 60 });
    assert.ok(best.finished, `birch at ${turn} s: the search finishes`);
    let state = R.grid()[0].state;
    for (const [throttle, steer] of best.actions) state = P.simulate(state, throttle, steer).state;
    assert.ok(state.finished && Math.abs(state.elapsed - best.time) < 1e-3, 'The line replays');
    assert.equal(best.actions.length, best.turns);
    for (const difficulty of R.DIFFICULTIES) {
      const bot = F.botRun({ difficulty });
      assert.ok(bot.finished && bot.time > best.time, `${difficulty} bot alone is slower than the best line`);
    }
    assert.ok(best.safeMean > 5 && best.safeMean <= 25);
    lines[turn] = best;
  }
  assert.ok(lines[2].turns < lines[T.TURN].turns, 'Longer turns, fewer of them');
  assert.ok(lines[2].safeMean < lines[T.TURN].safeMean, 'Longer turns leave fewer safe commands');
  P.setTurn(T.TURN);
  P.setCourse('forest');
  console.log(
    `PASS: turn length — whole steps only, session clock, bots at 1.6 and 2 s (easy/normal/hard ${results.join(', ')}); ` +
      `fastest line on birch: ${lines[T.TURN].turns} turns at ${T.TURN} s, ${lines[2].turns} at 2 s`
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
