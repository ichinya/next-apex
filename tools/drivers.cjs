#!/usr/bin/env node
/* Spread of drivers on a course at a given turn length, one car alone, the
 * game's own physics:
 *   fastest  the best line the beam search finds (tools/fastest-line.cjs);
 *   cautious never touches a rail, keeps a low speed (CAUTIOUS_KMH) and always
 *            keeps a safe command for the following turn;
 *   random   many runs of a driver who picks, every turn, a random command among
 *            the ones that make progress, stay off the rails for the whole turn
 *            and leave a safe command for the next one. When none is left it
 *            tries to get away from the rail (least rail loss, most progress).
 *            A run that needs more than twice the cautious driver's turns is
 *            counted as not finished, at that limit.
 * The random runs stand in for players: the median is a rough typical player,
 * the fastest and cautious drivers bound the range.
 *
 *   node tools/drivers.cjs [--courses forest,birch] [--turns 1,1.2,1.6,2]
 *     [--runs 200] [--tops 25,3] [--beam 300] [--cautious-kmh 60] [--json output/drivers.json]
 *
 * --tops lists the random drivers to run: each picks among that many of the safe
 * commands that get farthest (25: any safe command).
 */
'use strict';
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const P = require('../src/physics.js'),
  R = require('../src/race.js'),
  F = require('./fastest-line.cjs');
const { ACTIONS, drive } = F;
// Skill of the weighted player model (see weightedDriver), calibrated so that its
// median on Forest Ring at the standard turn matches a real player's 33 turns.
const WEIGHT_SPREAD = 20;
// Follow-up commands tried first when checking that a turn leaves a safe next
// one: braking and coasting usually are, so the check mostly ends early.
const FOLLOW_UPS = [...ACTIONS].sort(
  (a, b) => Math.abs(a.steer) - Math.abs(b.steer) || a.throttle - b.throttle
);

// mulberry32, as in race.js: the same seed gives the same run.
function generator(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function safeNext(state, steps) {
  if (state.finished) return true;
  return FOLLOW_UPS.some(a => !drive(state, a.throttle, a.steer, steps).wallHits);
}
// All 25 commands from state with what they lead to.
function options(state, steps) {
  const from = R.progress(state);
  return ACTIONS.map(action => {
    const result = drive(state, action.throttle, action.steer, steps);
    return { action, result, gain: R.progress(result.state) - from };
  });
}
// A way off the rail when no clean command is left: move on along the road with
// the least speed lost to the rail (scraping slowly is fine), or, when nothing
// moves forward, whatever gets farthest.
function recovery(list) {
  const forward = list.filter(o => o.gain > 0);
  if (!forward.length) return list.reduce((a, b) => (b.gain > a.gain ? b : a));
  return forward.reduce((best, o) =>
    o.result.wallLoss < best.result.wallLoss - 1e-9 ||
    (Math.abs(o.result.wallLoss - best.result.wallLoss) <= 1e-9 && o.gain > best.gain)
      ? o
      : best
  );
}
function run(choose, limit) {
  const steps = Math.round(P.TURN / P.DT);
  let state = R.grid()[0].state,
    turns = 0,
    wallSteps = 0,
    grassSteps = 0,
    recoveries = 0;
  for (; turns < limit && !state.finished; turns++) {
    const pick = choose(state, steps);
    if (pick.recovery) recoveries++;
    wallSteps += pick.result.wallHits;
    grassSteps += pick.result.grass;
    state = pick.result.state;
  }
  return {
    finished: state.finished,
    turns,
    time: state.finished ? +state.elapsed.toFixed(3) : null,
    completion: R.completion(state),
    wallSteps,
    grassSteps,
    recoveries,
  };
}
function cautious(speed) {
  return (state, steps) => {
    const list = options(state, steps),
      clean = list.filter(o => !o.result.wallHits && o.gain > 0),
      safe = clean.filter(o => safeNext(o.result.state, steps)),
      slow = safe.filter(o => o.result.state.v <= speed),
      // Off the grass if it can, then as far along the road as the speed allows.
      pool = [slow, safe, clean].find(p => p.length);
    if (!pool) return { ...recovery(list), recovery: true };
    const asphalt = pool.filter(o => !o.result.grass),
      from = asphalt.length ? asphalt : pool;
    return from.reduce((a, b) => (b.gain > a.gain ? b : a));
  };
}
// top limits the choice to the commands that get farthest along the road: 25 is any
// safe command, 1 always the farthest one.
function randomDriver(seed, top = ACTIONS.length) {
  const random = generator(seed);
  return (state, steps) => {
    const list = options(state, steps),
      pool = list
        .filter(o => !o.result.wallHits && o.gain > 0 && safeNext(o.result.state, steps))
        .sort((a, b) => b.gain - a.gain)
        .slice(0, top);
    if (!pool.length) return { ...recovery(list), recovery: true };
    return pool[Math.floor(random() * pool.length)];
  };
}
// The second turn of a weighted player: of the commands with throttle and steering
// at -2, 0 or 2, the farthest one that stays off the rails, or null when none does.
const SECOND = ACTIONS.filter(a => a.throttle % 2 === 0 && a.steer % 2 === 0);
function bestSecond(state, steps) {
  if (state.finished) return 0;
  const from = R.progress(state);
  let best = null;
  for (const a of SECOND) {
    const result = drive(state, a.throttle, a.steer, steps);
    if (result.wallHits) continue;
    const gain = R.progress(result.state) - from;
    if (best === null || gain > best) best = gain;
  }
  return best;
}
// A player model: every command that makes progress, stays off the rails and leaves
// a safe second turn is a candidate, weighted by exp((score - best) / spread), where
// score is its progress plus the best second turn's. spread (units of progress per
// second of turn) is the skill: small values nearly always pick the best two-turn
// plan, large ones pick almost at random.
function weightedDriver(seed, spread = WEIGHT_SPREAD) {
  const random = generator(seed);
  return (state, steps) => {
    const list = options(state, steps),
      pool = [];
    for (const o of list) {
      if (o.result.wallHits || o.gain <= 0) continue;
      const second = bestSecond(o.result.state, steps);
      if (second !== null) pool.push({ ...o, score: o.gain + second });
    }
    if (!pool.length) return { ...recovery(list), recovery: true };
    const best = Math.max(...pool.map(o => o.score)),
      weights = pool.map(o => Math.exp((o.score - best) / (spread * P.TURN)));
    let pick = random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) if ((pick -= weights[i]) <= 0) return pool[i];
    return pool[pool.length - 1];
  };
}
const percentile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
function spread(results, limit, turn) {
  // Unfinished runs count at the limit, so the percentiles stay defined.
  const turns = results.map(r => (r.finished ? r.turns : limit)).sort((a, b) => a - b),
    completion = results.map(r => r.completion).sort((a, b) => a - b),
    mean = key => +(results.reduce((a, r) => a + r[key], 0) / results.length).toFixed(1);
  return {
    runs: results.length,
    finished: results.filter(r => r.finished).length,
    p10: percentile(turns, 0.1),
    p25: percentile(turns, 0.25),
    median: percentile(turns, 0.5),
    p75: percentile(turns, 0.75),
    p90: percentile(turns, 0.9),
    medianSeconds: +(percentile(turns, 0.5) * turn).toFixed(1),
    completionMedian: +percentile(completion, 0.5).toFixed(3),
    wallSteps: mean('wallSteps'),
    recoveries: mean('recoveries'),
  };
}
function job({ course, turn, runs, beam, cautiousKmh, tops }) {
  P.setCourse(course);
  P.setTurn(turn);
  const started = Date.now(),
    fastest = F.solve({ beam }),
    slow = run(cautious(cautiousKmh / P.TUNING.KMH), 2000),
    limit = 2 * slow.turns,
    random = {};
  for (const top of tops) {
    const results = [];
    for (let i = 0; i < runs; i++) results.push(run(randomDriver(1000 + i, top), limit));
    random[top] = spread(results, limit, turn);
  }
  return {
    course,
    turn,
    length: Math.round(P.length),
    fastest: {
      turns: fastest.turns,
      time: fastest.time,
      wallSteps: fastest.wallSteps,
      safeMean: fastest.safeMean,
    },
    cautious: slow,
    limit,
    random,
    bots: Object.fromEntries(R.DIFFICULTIES.map(level => [level, F.botRun({ difficulty: level }).turns])),
    seconds: Math.round((Date.now() - started) / 1000),
  };
}

function options_(argv) {
  const get = (name, fallback) => {
    const i = argv.indexOf(`--${name}`);
    return i < 0 ? fallback : argv[i + 1];
  };
  return {
    courses: get('courses', P.courses.map(c => c.id).join(',')).split(','),
    turns: get('turns', '1,1.2,1.6,2').split(',').map(Number),
    runs: Number(get('runs', 200)),
    beam: Number(get('beam', 300)),
    cautiousKmh: Number(get('cautious-kmh', 60)),
    tops: get('tops', '25,3').split(',').map(Number),
    json: get('json', null),
    threads: Number(get('threads', Math.max(1, require('node:os').cpus().length - 2))),
  };
}
async function main() {
  const o = options_(process.argv.slice(2)),
    jobs = o.courses.flatMap(course =>
      o.turns.map(turn => ({
        course,
        turn,
        runs: o.runs,
        beam: o.beam,
        cautiousKmh: o.cautiousKmh,
        tops: o.tops,
      }))
    ),
    results = [];
  let next = 0;
  const runner = async () => {
    while (next < jobs.length) {
      const data = jobs[next++];
      const r = await new Promise((resolve, reject) => {
        const worker = new Worker(__filename, { workerData: data });
        worker.once('message', resolve);
        worker.once('error', reject);
      });
      results.push(r);
      const random = Object.entries(r.random)
        .map(
          ([top, q]) =>
            `random/${top} median ${q.median} (p10 ${q.p10}, p90 ${q.p90}, finished ${q.finished}/${q.runs}, ` +
            `${Math.round(q.completionMedian * 100)}% done)`
        )
        .join(', ');
      console.log(
        `${r.course.padEnd(10)} ${r.turn.toFixed(1)}s: fastest ${r.fastest.turns}, ${random}, ` +
          `cautious ${r.cautious.turns} (limit ${r.limit}), bots ${Object.values(r.bots).join('/')}  [${r.seconds}s]`
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(o.threads, jobs.length) }, runner));
  if (o.json) {
    require('node:fs').writeFileSync(o.json, JSON.stringify(results, null, 2));
    console.log(`Wrote ${o.json}`);
  }
}

// The entry script runs a job in a worker thread or the command line in the main one;
// required as a module it does neither.
if (require.main === module) {
  if (isMainThread) main();
  else parentPort.postMessage(job(workerData));
}
module.exports = { cautious, randomDriver, weightedDriver, run, job, WEIGHT_SPREAD };
