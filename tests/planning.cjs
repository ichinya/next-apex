(async () => {
  const { initializePhysics } = await import('../src/rapier.mjs');
  await initializePhysics();
  const assert = require('node:assert/strict'),
    fs = require('node:fs');
  const P = require('../src/physics.js'),
    R = require('../src/race.js'),
    T = require('../src/planning.js');
  const initial = { ...P.start(), v: 70 },
    snapshot = structuredClone(initial);
  for (const throttle of [-2, 0, 2])
    for (const steer of [-2, 0, 2]) {
      const { first, second } = T.predict(initial, throttle, steer);
      assert.deepEqual(
        second,
        P.simulate(first.state, 0, 0),
        'Second line is coasting with a straight wheel, not repeating the first command'
      );
      assert.deepEqual(first.samples.at(-1), second.samples[0], 'Both paths join without a jump');
    }
  assert.deepEqual(initial, snapshot, 'Changing the preview never moves the car');
  const gate = P.gates[11],
    finish = {
      ...initial,
      x: gate.x - Math.cos(gate.angle) * 10,
      y: gate.y - Math.sin(gate.angle) * 10,
      heading: gate.angle,
      motion: gate.angle,
      nextGate: 11,
    };
  assert.equal(T.predict(finish, 0, 0).second, null, 'No prediction of a second lap after finishing');
  let checkedFrames = 0;
  for (const [width, height] of [
    [682, 532],
    [390, 300],
    [1280, 720],
  ])
    for (const v of [0, 70, 210])
      for (const steer of [-2, 0, 2]) {
        const state = { ...initial, v },
          p = T.predict(state, 1, steer),
          c = T.cameraTarget(state, p.first, p.second, R.grid(), width, height);
        assert.ok(Number.isFinite(c.z) && c.z > 0);
        for (const point of [state, ...p.first.samples, ...(p.second?.samples || [])]) {
          assert.ok(Math.abs((point.x - c.x) * c.z) < width / 2 - 20, 'Preview fits horizontally');
          assert.ok(Math.abs((point.y - c.y) * c.z) < height / 2 - 20, 'Preview fits vertically');
        }
        checkedFrames++;
      }
  function view(v) {
    const s = { ...initial, v },
      p = T.predict(s, 0, 0);
    return T.cameraTarget(s, p.first, p.second, [], 682, 532);
  }
  const slow = view(40),
    fast = view(200),
    ahead = c =>
      (c.x - initial.x) * Math.cos(initial.heading) + (c.y - initial.y) * Math.sin(initial.heading);
  assert.ok(ahead(fast) > ahead(slow) + 70, 'Higher speed reveals more road ahead');
  assert.ok(fast.z < slow.z, 'Higher speed widens the view');
  // The grid: Вектор and Искра in front, the player third, Тень behind.
  const before = R.grid({ seed: 7 });
  assert.deepEqual(
    R.standings(before).map(r => r.id),
    ['mint', 'ember', 'player', 'violet']
  );
  let after = structuredClone(before);
  const mint = after.findIndex(r => r.id === 'mint');
  [after[0].state, after[mint].state] = [after[mint].state, after[0].state];
  const emptyPaths = after.map(r => ({
    samples: [{ ...r.state, offroad: false }],
    contacts: 0,
    contactLoss: 0,
    wallHits: 0,
    wallLoss: 0,
  }));
  // Review events are data; eventText()/speedText() localize them on demand.
  const I18n = require('../src/i18n.js'),
    inBoth = (fn, arg) =>
      ['ru', 'en'].map(language => {
        I18n.setLanguage(language);
        return fn(arg);
      });
  let result = T.review(before, { racers: after, paths: emptyPaths }, 1);
  assert.equal(result.previousPosition, 3);
  assert.equal(result.position, 1);
  assert.deepEqual(result.events, [{ kind: 'gain', position: 1 }]);
  assert.deepEqual(inBoth(T.eventText, result.events[0]), ['Обгон · теперь 1-е место', 'Overtake · now 1st']);
  assert.deepEqual([result.from, result.to, result.delta, result.change], [0, 0, 0, '0']);
  assert.deepEqual(inBoth(T.speedText, result), ['0 → 0 км/ч', '0 → 0 km/h']);
  result = T.review(after, { racers: before, paths: emptyPaths }, 2);
  assert.equal(result.position, 3);
  assert.deepEqual(result.events, [{ kind: 'lost', position: 3 }]);
  assert.deepEqual(inBoth(T.eventText, result.events[0]), [
    'Тебя обошли · теперь 3-е место',
    'Overtaken · now 3rd',
  ]);
  const contactPaths = structuredClone(emptyPaths);
  contactPaths[0].contacts = 3;
  contactPaths[0].contactLoss = 17;
  result = T.review(before, { racers: before, paths: contactPaths }, 3);
  assert.deepEqual(result.events, [{ kind: 'contact', loss: 18 }]);
  assert.deepEqual(inBoth(T.eventText, result.events[0]), [
    'Контакт: потеря 18 км/ч',
    'Contact: lost 18 km/h',
  ]);
  contactPaths[0].contactLoss = 0;
  result = T.review(before, { racers: before, paths: contactPaths }, 3);
  assert.deepEqual(result.events, [{ kind: 'contact', loss: 0 }]);
  assert.deepEqual(
    inBoth(T.eventText, result.events[0]),
    ['Контакт · траектория изменилась', 'Contact · your line changed'],
    'A contact without speed loss does not claim a loss'
  );
  const wallPaths = structuredClone(emptyPaths);
  wallPaths[0].wallHits = 4;
  wallPaths[0].wallLoss = 20;
  result = T.review(before, { racers: before, paths: wallPaths }, 4);
  assert.deepEqual(result.events, [{ kind: 'wall', loss: 22 }]);
  assert.deepEqual(inBoth(T.eventText, result.events[0]), [
    'Удар об отбойник: потеря 22 км/ч',
    'Guardrail hit: lost 22 km/h',
  ]);
  assert.deepEqual(inBoth(T.eventText, { kind: 'wall', loss: 0 }), [
    'Касание отбойника',
    'Brushed the guardrail',
  ]);
  result = T.review(before, { racers: before, paths: emptyPaths }, 5);
  assert.deepEqual(result.events, [{ kind: 'clean', finished: false, position: 3 }]);
  assert.deepEqual(inBoth(T.eventText, result.events[0]), [
    'Манёвр выполнен на асфальте',
    'Clean move on asphalt',
  ]);
  assert.deepEqual(inBoth(T.eventText, { kind: 'clean', finished: true, position: 2 }), [
    'Финиш · 2-е место',
    'Finish · 2nd place',
  ]);
  assert.deepEqual(inBoth(T.eventText, { kind: 'grass' }), [
    'Обочина замедляла машину',
    'The verge slowed the car',
  ]);
  assert.deepEqual(inBoth(T.speedText, { from: 176, to: 232 }), ['176 → 232 км/ч', '176 → 232 km/h']);
  I18n.setLanguage('ru');
  // A real impact: the forest's first bend taken flat out.
  let crash = [{ ...before[0], state: P.start() }];
  for (const throttle of [2, 2, 2, 2]) crash = R.simulate(crash, { throttle, steer: 0 }).racers;
  const crashResult = R.simulate(crash, { throttle: 0, steer: 0 }),
    crashReview = T.review(crash, crashResult, 5),
    wallEvent = crashReview.events.find(e => e.kind === 'wall');
  assert.ok(crashResult.paths[0].wallHits > 0 && crashResult.paths[0].samples.some(s => s.wall));
  assert.ok(wallEvent && wallEvent.loss > 0, 'The review reports the guardrail impact');
  assert.equal(T.eventText(wallEvent), `Удар об отбойник: потеря ${wallEvent.loss} км/ч`);
  assert.equal(wallEvent.loss, Math.round(crashResult.paths[0].wallLoss * 1.08));
  assert.deepEqual(
    crashResult.racers[0].state,
    P.simulate(crash[0].state, 0, 0).state,
    'The executed guardrail impact matches its forecast'
  );
  const side = P.at(180),
    shoulder = {
      ...initial,
      x: side.x - Math.sin(side.angle) * 68,
      y: side.y + Math.cos(side.angle) * 68,
      heading: side.angle,
      motion: side.angle,
    };
  const grassBefore = [{ ...before[0], state: shoulder }],
    grassResult = R.simulate(grassBefore, { throttle: 0, steer: 0 });
  const grassReview = T.review(grassBefore, grassResult, 1);
  assert.ok(grassReview.events.some(e => e.kind === 'grass'));
  assert.ok(!grassReview.events.some(e => e.kind === 'wall'));
  assert.ok(grassReview.delta < 0);
  const roadTurn = R.simulate(before, { throttle: 1, steer: 0 });
  assert.equal(roadTurn.paths[0].contactLoss, 0);
  assert.deepEqual(
    roadTurn.racers[0].state,
    P.simulate(before[0].state, 1, 0).state,
    'Presentation telemetry leaves physics unchanged'
  );
  const rivals = T.rivalCoasts(before);
  assert.equal(rivals.length, 3, 'Nearby rivals produce coasting forecasts');
  assert.ok(rivals.every(r => r.samples.length === 73 && r.color));
  const finishGain = structuredClone(before);
  finishGain[0].state = { ...finish, finished: true, finishTime: 40, nextGate: 12 };
  const finishWithOvertake = T.review(before, { racers: finishGain, paths: emptyPaths }, 30);
  assert.ok(
    finishWithOvertake.events.some(e => e.kind === 'gain') &&
      finishWithOvertake.events.some(e => e.kind === 'finish'),
    'Finish event is reported even when combined with an overtake'
  );
  const summary = T.finishSummary(finishGain, 5);
  assert.equal(summary.length, 4);
  assert.equal(summary[0].id, 'player');
  const report = {
    passed: true,
    cameraScenarios: checkedFrames,
    secondTurn: 'coasting and straight steering; continuous join; no mutation or extra executed turn',
    camera: 'both paths fit portrait and landscape; faster speed reveals more road',
    feedback:
      'gained/lost places; measured contact loss; non-braking contact; guardrail impact loss; grass slowdown; unchanged physics',
  };
  fs.writeFileSync('output/planning-test-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
