// Best-run ghost: recording through the session, compact storage and the position lookup.
const assert = require('node:assert/strict'),
  fs = require('node:fs');
(async () => {
  const { initializePhysics } = await import('../src/rapier.mjs');
  await initializePhysics();
  const P = require('../src/physics.js'),
    R = require('../src/race.js');
  require('../src/planning.js');
  const G = require('../src/ghost.js'),
    RaceSession = require('../src/session.js');
  const XY_ERROR = 0.5 / G.XY + 1e-9,
    HEADING_ERROR = 0.5 / G.HEADING + 1e-9,
    near = (a, b, message) => {
      assert.ok(Math.abs(a.x - b.x) <= XY_ERROR && Math.abs(a.y - b.y) <= XY_ERROR, `${message}: position`);
      assert.ok(Math.abs(a.heading - b.heading) <= HEADING_ERROR, `${message}: heading`);
    };
  // The bot logic plays the player; every executed turn is kept for comparison.
  function drive(session) {
    const starts = [],
      paths = [];
    let clock = 1000;
    for (let turn = 0; turn < 200 && !session.state.finished; turn++) {
      const { throttle, steer } = R.choose({ ...session.racers[0], pace: 103, lane: 0 }, session.racers);
      session.select('throttle', throttle);
      session.select('steer', steer);
      starts.push({ ...session.state });
      assert.ok(session.commit(() => clock));
      paths.push(session.animation.result.paths[0].samples);
      clock += P.TURN * 1000;
      assert.ok(session.advance(clock));
    }
    assert.ok(session.state.finished, 'The recorded race reaches the finish');
    return { starts, paths };
  }

  // Recording: 12 points per turn from the executed samples, completion per turn.
  P.setCourse('forest');
  const session = new RaceSession({ seed: 11 });
  assert.deepEqual(session.recording.points, [
    { x: session.state.x, y: session.state.y, heading: session.state.heading },
  ]);
  assert.deepEqual(
    [session.recording.course, session.recording.laps, session.recording.turns],
    ['forest', 1, 0]
  );
  const { starts, paths } = drive(session),
    recording = session.recording,
    turns = session.turns;
  assert.equal(recording.turns, turns);
  assert.equal(recording.points.length, 1 + turns * G.PER_TURN);
  assert.equal(recording.completion.length, turns + 1);
  assert.equal(recording.completion.at(-1), 1, 'A finished run ends at completion 1');
  assert.equal(recording.exactTurns, session.result.exactTurns);
  assert.equal(paths[0].length, 73, 'A turn has 73 samples');
  for (let k = 0; k < turns; k++) {
    for (let j = 0; j <= G.PER_TURN; j++) {
      const s = paths[k][j * 6],
        expected = { x: s.x, y: s.y, heading: s.heading };
      assert.deepEqual(
        recording.points[k * G.PER_TURN + j],
        expected,
        `turn ${k} point ${j} is sample ${j * 6}`
      );
      const at = G.ghostAt(recording, k, j / G.PER_TURN);
      assert.ok(
        Math.abs(at.x - s.x) < 1e-9 && Math.abs(at.y - s.y) < 1e-9 && Math.abs(at.heading - s.heading) < 1e-9
      );
    }
    assert.equal(recording.completion[k], R.completion(starts[k]));
  }

  // Storage round trip within quantization error; encoding is stable.
  const text = G.serialize(recording),
    ghost = G.deserialize(text);
  assert.ok(ghost, 'The stored ghost loads');
  assert.match(text, /^1:forest:1:\d+:[\d.]+:[A-Za-z0-9_-]+$/);
  assert.deepEqual(
    [ghost.course, ghost.laps, ghost.turns, ghost.exactTurns],
    ['forest', 1, turns, session.result.exactTurns]
  );
  assert.equal(ghost.points.length, recording.points.length);
  recording.points.forEach((p, i) => near(ghost.points[i], p, `point ${i}`));
  recording.completion.forEach((c, i) =>
    assert.ok(Math.abs(ghost.completion[i] - c) <= 0.5 / G.COMPLETION + 1e-9, `completion ${i}`)
  );
  assert.equal(G.serialize(ghost), text, 'Encoding a loaded ghost gives the same text');

  // ghostAt at turn boundaries equals the recorded samples; during planning the ghost
  // waits where the turn starts (= where the previous one ended).
  for (let k = 0; k < turns; k++) {
    near(G.ghostAt(ghost, k, 0), starts[k], `start of turn ${k + 1}`);
    near(G.ghostAt(ghost, k, 1), paths[k].at(-1), `end of turn ${k + 1}`);
    near(G.ghostAt(ghost, k, 0.5), paths[k][36], `middle of turn ${k + 1}`);
    if (k) assert.deepEqual(G.ghostAt(ghost, k - 1, 1).x, G.ghostAt(ghost, k, 0).x);
    assert.equal(G.ghostAt(ghost, k, 0.3).done, false);
  }
  const middle = G.ghostAt(ghost, 3, 1 / 24),
    a = ghost.points[3 * 12],
    b = ghost.points[3 * 12 + 1];
  assert.ok(Math.abs(middle.x - (a.x + b.x) / 2) < 1e-9, 'Between points the ghost is interpolated');
  const after = G.ghostAt(ghost, turns + 2, 0.5);
  assert.deepEqual(
    [after.x, after.y, after.heading],
    [ghost.points.at(-1).x, ghost.points.at(-1).y, ghost.points.at(-1).heading]
  );
  assert.deepEqual(
    [after.done, after.after],
    [true, 2.5],
    'After its last turn the ghost stays and reports the time since'
  );
  assert.deepEqual(G.ghostAt(ghost, 0, -1), G.ghostAt(ghost, 0, 0), 'Progress is clamped');
  assert.equal(G.ghostAt(null, 0, 0), null);

  // Gap in turns: zero on the ghost's own pace, +1 a turn behind, -1 a turn ahead.
  const c = ghost.completion;
  let gapChecks = 0;
  for (let k = 2; k < turns - 1; k++) {
    if (!(c[k - 2] < c[k - 1] && c[k - 1] < c[k] && c[k] < c[k + 1])) continue;
    gapChecks++;
    assert.ok(Math.abs(G.gapAt(ghost, k, ghost.completion[k])) < 1e-9, `level at turn ${k}`);
    assert.ok(Math.abs(G.gapAt(ghost, k, ghost.completion[k - 1]) - 1) < 1e-9, `behind at turn ${k}`);
    assert.ok(Math.abs(G.gapAt(ghost, k, ghost.completion[k + 1]) + 1) < 1e-9, `ahead at turn ${k}`);
  }
  assert.ok(gapChecks > turns / 2, 'Most turns are compared');
  assert.ok(Math.abs(G.gapAt(ghost, ghost.exactTurns, 1)) < 1e-9, 'The ghost reaches 1 at its exact finish');
  assert.equal(G.gapAt({ completion: [0] }, 3, 0.2), null);

  // Anything incomplete or foreign is rejected instead of drawing a broken ghost.
  for (const bad of [
    '',
    'nonsense',
    text.replace(/^1:/, '2:'),
    text.slice(0, -2),
    `${text}A`,
    text.replace(/:[A-Za-z0-9_-]+$/, ':!!'),
    text.replace(/^1:forest:1:\d+:/, '1:forest:1:0:'),
    text.replace(/^(1:forest:1:\d+):[\d.]+:/, '$1:3.5:'),
    null,
  ])
    assert.equal(G.deserialize(bad), null, `Rejected: ${String(bad).slice(0, 24)}`);

  // A new race starts a new recording for the current course and lap count.
  session.reset({ laps: 3 });
  assert.deepEqual(
    [
      session.recording.turns,
      session.recording.points.length,
      session.recording.laps,
      session.recording.exactTurns,
    ],
    [0, 1, 3, null]
  );

  // Three laps of the longest course stay small enough for localStorage.
  P.setCourse('serpentine');
  const long = new RaceSession({ seed: 5, laps: 3 });
  drive(long);
  const longText = G.serialize(long.recording),
    longGhost = G.deserialize(longText);
  assert.equal(longGhost.turns, long.turns);
  assert.equal(longGhost.laps, 3);
  long.recording.points.forEach((p, i) => near(longGhost.points[i], p, `3-lap point ${i}`));
  assert.ok(longText.length < 12000, `A 3-lap ghost is compact (${longText.length} characters)`);
  P.setCourse('forest');

  const report = {
    passed: true,
    forest1: { turns, points: ghost.points.length, characters: text.length },
    serpentine3: {
      turns: long.turns,
      points: longGhost.points.length,
      characters: longText.length,
      perTurn: Math.round((longText.length / long.turns) * 10) / 10,
    },
  };
  fs.mkdirSync('output', { recursive: true });
  fs.writeFileSync('output/ghost-test-report.json', JSON.stringify(report, null, 2));
  console.log(
    `PASS: ghost — recording per turn, storage round trip, ghostAt at turn boundaries, gap, rejection; forest×1 ${turns} turns = ${text.length} chars, serpentine×3 ${long.turns} turns = ${longText.length} chars`
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
