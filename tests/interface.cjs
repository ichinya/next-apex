// Real controller and Rapier integration; browser checks exercise the DOM separately.
const assert = require('node:assert/strict'),
  fs = require('node:fs');
(async () => {
  const { initializePhysics } = await import('../src/rapier.mjs');
  await initializePhysics();
  require('../src/planning.js');
  const RaceSession = require('../src/session.js');
  const P = globalThis.RacePhysics,
    R = globalThis.Race;

  // Constructor: a record (number or null) or an options object.
  const legacy = new RaceSession(31);
  assert.equal(legacy.best, 31);
  assert.equal(legacy.difficulty, 'normal');
  assert.equal(legacy.laps, 1);
  assert.ok(Number.isInteger(legacy.seed) && legacy.seed >= 0, 'A fresh seed is drawn');
  assert.equal(new RaceSession(null).best, null);
  assert.equal(new RaceSession().best, null);
  const configured = new RaceSession({ best: 28.4, difficulty: 'hard', laps: 3, seed: 77 });
  assert.equal(configured.best, 28.4);
  assert.equal(configured.difficulty, 'hard');
  assert.equal(configured.laps, 3);
  assert.equal(configured.seed, 77);
  assert.deepEqual(configured.racers, R.grid({ seed: 77, difficulty: 'hard', laps: 3 }));
  assert.ok(configured.racers.every(r => r.state.laps === 3 && r.state.lap === 1));
  configured.reset();
  assert.equal(configured.seed, 77, 'A seed given to the constructor is kept for every reset');
  assert.ok(configured.reset({ difficulty: 'easy', laps: 1, seed: 5 }));
  assert.deepEqual([configured.difficulty, configured.laps, configured.seed], ['easy', 1, 5]);
  configured.reset();
  assert.deepEqual([configured.difficulty, configured.laps, configured.seed], ['easy', 1, 77]);
  assert.throws(() => configured.reset({ difficulty: 'impossible' }), /Unknown difficulty/);
  assert.equal(configured.difficulty, 'easy', 'Invalid options leave the session unchanged');
  const seeds = new Set();
  for (let i = 0; i < 5; i++) {
    legacy.reset();
    seeds.add(legacy.seed);
  }
  assert.ok(seeds.size > 1, 'Without a fixed seed every reset draws a new one');

  const s = new RaceSession({ seed: 3 }),
    grid = structuredClone(s.racers);
  assert.equal(s.racers.length, 4);
  assert.equal(s.result, null);
  assert.equal(s.select('throttle', 2), true);
  assert.deepEqual(s.second, P.simulate(s.forecast.state, 0, 0));
  const prediction = structuredClone(s.forecast),
    now = 100;
  assert.ok(s.commit(() => now));
  assert.equal(
    s.commit(() => now),
    false,
    'Double-commit is locked'
  );
  assert.equal(s.select('steer', 1), false);
  assert.equal(s.reset(), false);
  assert.equal(s.advance(now + 600), false);
  assert.deepEqual(s.racers, grid, 'No logical movement before the common animation finishes');
  s.visuals.forEach((r, i) =>
    assert.ok(
      Math.hypot(r.x - grid[i].state.x, r.y - grid[i].state.y) > 1,
      'All cars animate at the same time'
    )
  );
  assert.ok(s.advance(now + 1200));
  assert.equal(s.turns, 1);
  assert.deepEqual(s.state, prediction.state, 'Free-road execution matches the preview exactly');
  assert.equal(s.review.turn, 1);
  const review = structuredClone(s.review);
  s.select('steer', 1);
  assert.deepEqual(s.review, review);
  s.advance(now + 4000);
  assert.equal(s.turns, 1, 'Planning does not run another turn');
  assert.ok(s.reset());
  assert.equal(s.turns, 0);
  assert.equal(s.review, null);
  assert.deepEqual(s.racers, grid);

  // Drive a complete race through the controller; the bot logic plays the player.
  let clock = 5000;
  for (let turn = 0; turn < 150 && !s.state.finished; turn++) {
    const { throttle, steer } = R.choose({ ...s.racers[0], pace: 103, lane: 0 }, s.racers);
    s.select('throttle', throttle);
    s.select('steer', steer);
    assert.ok(s.commit(() => clock));
    clock += 1200;
    assert.ok(s.advance(clock));
    if (!s.state.finished) assert.equal(s.result, null, 'No result before the finish');
  }
  assert.ok(s.state.finished, 'The complete lap reaches the finish');
  const place = R.standings(s.racers).findIndex(r => r.id === 'player') + 1;
  assert.equal(s.review.position, place);
  assert.equal(s.result.turns, s.turns);
  assert.equal(s.result.place, place);
  assert.equal(s.result.finishTime, s.state.finishTime);
  assert.equal(s.result.exactTurns, Math.round((s.state.finishTime / P.TURN) * 10) / 10);
  assert.ok(
    s.result.exactTurns > s.turns - 1 && s.result.exactTurns <= s.turns,
    'Finish within the last turn'
  );
  assert.equal(s.result.newBest, true);
  assert.equal(s.best, s.result.exactTurns, 'The record is kept in exact turns');
  assert.equal(
    s.commit(() => clock),
    false,
    'Finished races cannot add another turn'
  );
  const best = s.best;
  s.reset();
  assert.equal(s.best, best);
  assert.equal(s.result, null);
  assert.equal(s.state.finished, false);
  s.best = best - 5;
  s.reset();
  for (let turn = 0; turn < 150 && !s.state.finished; turn++) {
    const { throttle, steer } = R.choose({ ...s.racers[0], pace: 103, lane: 0 }, s.racers);
    s.select('throttle', throttle);
    s.select('steer', steer);
    s.commit(() => clock);
    clock += 1200;
    s.advance(clock);
  }
  assert.equal(s.result.exactTurns, best, 'Same seed and inputs give the same exact result');
  assert.equal(s.result.newBest, false);
  assert.equal(s.best, best - 5, 'A slower finish keeps the record');
  s.reset({ best: null });
  assert.equal(s.best, null, 'reset({ best }) switches records, e.g. for another course or lap count');
  const report =
    'PASS: real Rapier controller; constructor and reset options; seeds; 4 simultaneous cars; planning freeze; input and reset locks; no double turn; exact preview; neutral second continuation; turn review; full race; finish order; exact result; best result; restart';
  fs.mkdirSync('output', { recursive: true });
  fs.writeFileSync('output/interface-test-report.txt', report);
  console.log(report);
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
