// A lone bot driving only through P.simulate (no Rapier, no rivals) proves that
// every corner, the guardrails and the ordered finish are reachable on every
// course, for one lap and for three.
const assert = require('node:assert/strict'),
  fs = require('node:fs');
const P = require('../src/physics.js'),
  R = require('../src/race.js');
const report = [];
for (const course of P.courses) {
  P.setCourse(course.id);
  for (const laps of [1, 3]) {
    const driver = { ...R.grid({ laps })[0], pace: 103, lane: 0 };
    let maxOffset = 0,
      wallSteps = 0,
      turns = 0,
      lapTurns = [];
    for (; turns < 150 * laps && !driver.state.finished; turns++) {
      const action = R.choose(driver),
        turn = P.simulate(driver.state, action.throttle, action.steer);
      for (const s of turn.samples) {
        const offset = P.nearest(s.x, s.y).distance;
        assert.ok(offset <= P.WALL_LIMIT + 1e-6, 'The guardrail holds every sampled position');
        maxOffset = Math.max(maxOffset, offset);
      }
      wallSteps += turn.wallHits;
      if (turn.state.lap > driver.state.lap) lapTurns.push(turns + 1);
      assert.ok(turn.state.nextGate >= driver.state.nextGate);
      driver.state = turn.state;
    }
    assert.ok(
      driver.state.finished && driver.state.nextGate === 12 * laps,
      `${course.id}: driver stalled at gate ${driver.state.nextGate}/${12 * laps}`
    );
    assert.equal(lapTurns.length, laps - 1, 'Lap counter advances once per lap');
    report.push({ course: course.id, laps, turns, lapTurns, maxOffset: Math.round(maxOffset), wallSteps });
  }
}
P.setCourse('forest');
fs.mkdirSync('output', { recursive: true });
fs.writeFileSync('output/lap-test-report.json', JSON.stringify(report, null, 2));
console.log(
  `PASS: lone driver completes ${report.map(r => `${r.course}×${r.laps} in ${r.turns}`).join(', ')} turns`
);
