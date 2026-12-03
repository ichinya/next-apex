#!/usr/bin/env node
/* Fastest line: a beam search over the 25 commands of every turn, with the real
 * physics, for one car alone on a course (no rivals, no Rapier). It answers how
 * many turns a course takes at a given turn length, how close the bots get, and
 * how forgiving the fastest line is to drive.
 *
 *   node tools/fastest-line.cjs [--courses forest,golden] [--turns 0.8,1.2,1.6]
 *     [--laps 1] [--beam 400] [--clean] [--bots] [--json output/fastest.json]
 *
 * --clean forbids every guardrail contact, so comparing it with the plain run
 * shows whether riding the rails is faster than driving. Each course and turn
 * length runs in its own worker thread. */
'use strict';
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const P = require('../src/physics.js'),
  R = require('../src/race.js');

const ACTIONS = [];
for (let throttle = -2; throttle <= 2; throttle++)
  for (let steer = -2; steer <= 2; steer++) ACTIONS.push({ throttle, steer });
// Search settings: a state's value is progress + LOOK * speed (units), and states
// in the same cell of (progress, lateral offset, speed, heading error) are merged.
const SEARCH = Object.freeze({
  BEAM: 400,
  LOOK: 0.35, // s
  BIN_S: 12, // units along the road
  BIN_LATERAL: 10, // units across it
  BIN_SPEED: 6, // units/s
  BIN_ANGLE: 0.07, // rad between the motion and the road direction
  MAX_TURNS: 400,
});

// One turn of one command, telemetry only (no samples): steps touching a rail,
// the speed they cost and steps on the grass.
function drive(state, throttle, steer, steps) {
  let s = state,
    wallHits = 0,
    wallLoss = 0,
    grass = 0;
  const info = {};
  for (let i = 0; i < steps && !s.finished; i++) {
    s = P.step(s, throttle, steer, P.DT, info);
    if (s.wall) {
      wallHits++;
      wallLoss += info.wallLoss;
    } else if (info.offroad) grass++;
  }
  return { state: s, wallHits, wallLoss, grass };
}
function frame(s) {
  const road = P.nearest(s.x, s.y);
  return {
    lateral: (s.x - road.x) * -Math.sin(road.angle) + (s.y - road.y) * Math.cos(road.angle),
    error: P.angleDiff(s.motion, road.angle),
  };
}

// Best finish for a car starting from the player's grid slot.
function solve({ laps = 1, beam = SEARCH.BEAM, clean = false } = {}) {
  const steps = Math.round(P.TURN / P.DT),
    root = {
      state: R.grid({ laps })[0].state,
      parent: null,
      action: null,
      wallHits: 0,
      wallLoss: 0,
      grass: 0,
    };
  let layer = [root],
    explored = 0;
  for (let depth = 1; depth <= SEARCH.MAX_TURNS; depth++) {
    const cells = new Map();
    let finish = null;
    for (const node of layer)
      for (const action of ACTIONS) {
        const result = drive(node.state, action.throttle, action.steer, steps);
        explored++;
        if (clean && result.wallHits) continue;
        const child = {
          state: result.state,
          parent: node,
          action,
          wallHits: node.wallHits + result.wallHits,
          wallLoss: node.wallLoss + result.wallLoss,
          grass: node.grass + result.grass,
        };
        if (child.state.finished) {
          if (!finish || child.state.elapsed < finish.state.elapsed) finish = child;
          continue;
        }
        const progress = R.progress(child.state),
          { lateral, error } = frame(child.state);
        child.value = progress + SEARCH.LOOK * child.state.v;
        const key = `${Math.floor(progress / SEARCH.BIN_S)},${Math.round(lateral / SEARCH.BIN_LATERAL)},${Math.round(
          child.state.v / SEARCH.BIN_SPEED
        )},${Math.round(error / SEARCH.BIN_ANGLE)}`;
        const other = cells.get(key);
        if (!other || child.value > other.value) cells.set(key, child);
      }
    // Every car still running finishes in a later turn, so the first finish is the best.
    if (finish) return report(finish, depth, steps, explored);
    layer = [...cells.values()].sort((a, b) => b.value - a.value).slice(0, beam);
    if (!layer.length) return { finished: false, turns: depth, explored };
  }
  return { finished: false, turns: SEARCH.MAX_TURNS, explored };
}
function report(end, turns, steps, explored) {
  const path = [];
  for (let node = end; node.parent; node = node.parent) path.unshift(node);
  // How forgiving the line is: at the start of each of its turns, how many of the
  // 25 commands stay off the rails for the whole turn.
  const safe = path.map(node => {
    const from = node.parent.state;
    return ACTIONS.filter(a => !drive(from, a.throttle, a.steer, steps).wallHits).length;
  });
  const speeds = path.map(node => node.state.v);
  return {
    finished: true,
    turns,
    time: +end.state.elapsed.toFixed(3),
    exactTurns: +(end.state.elapsed / P.TURN).toFixed(2),
    wallSteps: end.wallHits,
    wallLossKmh: Math.round(end.wallLoss * P.TUNING.KMH),
    grassSteps: end.grass,
    topKmh: Math.round(Math.max(...speeds) * P.TUNING.KMH),
    safeMean: +(safe.reduce((a, b) => a + b, 0) / safe.length).toFixed(1),
    safeMin: Math.min(...safe),
    tightTurns: safe.filter(n => n <= 5).length,
    actions: path.map(node => [node.action.throttle, node.action.steer]),
    explored,
  };
}
// A bot driving alone from the player's slot, for comparison with the best line.
function botRun({ laps = 1, difficulty = 'hard', id = 'ember' } = {}) {
  const grid = R.grid({ laps, difficulty }),
    bot = grid.find(r => r.id === id);
  let state = grid[0].state,
    wallHits = 0,
    turns = 0;
  for (; turns < SEARCH.MAX_TURNS && !state.finished; turns++) {
    const action = R.choose({ ...bot, state }, []),
      result = P.simulate(state, action.throttle, action.steer);
    wallHits += result.wallHits;
    state = result.state;
  }
  return {
    finished: state.finished,
    turns,
    time: +state.elapsed.toFixed(3),
    wallSteps: wallHits,
    gates: state.nextGate,
  };
}
function job({ course, turn, laps, beam, clean, bots }) {
  P.setCourse(course);
  P.setTurn(turn);
  const started = Date.now(),
    best = solve({ laps, beam, clean }),
    result = {
      course,
      turn,
      laps,
      beam,
      clean,
      length: Math.round(P.length),
      best,
      seconds: Math.round((Date.now() - started) / 100) / 10,
    };
  if (bots)
    result.bots = Object.fromEntries(
      R.DIFFICULTIES.map(level => [level, botRun({ laps, difficulty: level })])
    );
  return result;
}

function options(argv) {
  const get = (name, fallback) => {
    const i = argv.indexOf(`--${name}`);
    return i < 0 ? fallback : argv[i + 1];
  };
  return {
    courses: get('courses', P.courses.map(c => c.id).join(',')).split(','),
    turns: get('turns', '1.2').split(',').map(Number),
    laps: Number(get('laps', 1)),
    beam: Number(get('beam', SEARCH.BEAM)),
    clean: argv.includes('--clean'),
    bots: argv.includes('--bots'),
    json: get('json', null),
    threads: Number(get('threads', Math.max(1, require('node:os').cpus().length - 2))),
  };
}
async function main() {
  const o = options(process.argv.slice(2)),
    jobs = o.courses.flatMap(course =>
      o.turns.map(turn => ({ course, turn, laps: o.laps, beam: o.beam, clean: o.clean, bots: o.bots }))
    ),
    results = [];
  let next = 0;
  const runner = async () => {
    while (next < jobs.length) {
      const data = jobs[next++];
      const result = await new Promise((resolve, reject) => {
        const worker = new Worker(__filename, { workerData: data });
        worker.once('message', resolve);
        worker.once('error', reject);
      });
      results.push(result);
      const b = result.best,
        bots = result.bots
          ? ' | bots ' +
            Object.entries(result.bots)
              .map(([level, r]) => `${level} ${r.finished ? r.turns : 'DNF'}`)
              .join(' ')
          : '';
      console.log(
        `${result.course.padEnd(10)} turn ${result.turn.toFixed(2)}s laps ${result.laps}: ` +
          (b.finished
            ? `${b.turns} turns (${b.time}s, ${b.exactTurns}), rail ${b.wallSteps} steps/-${b.wallLossKmh} km/h, ` +
              `grass ${b.grassSteps}, top ${b.topKmh} km/h, safe ${b.safeMean} avg/${b.safeMin} min, tight ${b.tightTurns}`
            : `no finish within ${b.turns} turns`) +
          `${bots}  [${result.seconds}s]`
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
module.exports = { ACTIONS, SEARCH, drive, solve, botRun, job };
