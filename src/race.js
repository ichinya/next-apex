/* Local opponents share the player's physics and the same 72-step turn clock. */
(function (root) {
  'use strict';
  const P = root.RacePhysics || (typeof require === 'function' ? require('./physics.js') : null);
  // Bot driver weights. A bot tries all 25 commands with the real physics and
  // picks the cheapest one; distances are world units, speeds units/s.
  const BOT_TUNING = Object.freeze({
    PACE: 100, // units/s, default top cornering speed a bot aims for
    AWARENESS: 330, // units, rivals closer than this are avoided
    CRAWL_SPEED: 12, // units/s, below this a bot never chooses throttle <= 0
    // Look-ahead to the next bend: max(LOOKAHEAD, v * LOOKAHEAD_TIME) units ahead
    LOOKAHEAD: 80,
    LOOKAHEAD_TIME: 0.8, // s
    // Safe speed = sqrt(CORNER_GRIP * max(CORNER_REACH, v * LOOKAHEAD_TIME) / bend),
    // clamped to MIN_SAFE..pace. A higher CORNER_GRIP brakes later.
    CORNER_GRIP: 80,
    CORNER_REACH: 70,
    MIN_BEND: 0.1, // rad, avoids dividing by a straight
    MIN_SAFE: 60, // units/s
    // Tight bends hidden in or beyond the look-ahead: short windows of BEND_WINDOW
    // units every BEND_STEP units up to PREVIEW look-aheads ahead. Each allows
    // sqrt(BEND_GRIP * BEND_WINDOW / bend) plus what BRAKING (units/s²) can shed
    // over the distance to it.
    BEND_WINDOW: 40,
    BEND_STEP: 20,
    BEND_GRIP: 100,
    PREVIEW: 2,
    BRAKING: 50,
    // Cost weights
    CENTRE: 1.6, // per unit from the centreline at the end of the turn
    LANE: 0.4, // per unit away from the preferred lane
    HEADING: 100, // per radian between motion and the road direction
    OVERSPEED: 1.1, // per unit/s above the safe speed
    ADVANCE: 0.7, // reward per unit of progress along the road
    SAMPLE_EVERY: 6, // steps between sampled points of a candidate path
    SHOULDER: 38, // units from the centreline before the off-road penalty starts
    OFFROAD: 0.5, // per unit beyond SHOULDER at each sampled point
    CLEARANCE: 48, // units, desired gap to every rival's coasting path
    TRAFFIC: 0.8, // per unit of missing clearance at each sampled point
    GATE: 100, // reward per gate passed during the turn
    // A car that is already slow must not stop again to dodge a bad angle (it
    // would only crawl on): below STALL_SPEED, ending the turn slower than that
    // costs STALL per unit/s. Faster cars may still brake as hard as they need.
    STALL_SPEED: 40,
    STALL: 1.5,
    WALL: 60, // per turn that touches a guardrail at all
    WALL_LOSS: 2, // per unit/s of speed lost to guardrails
    // Turns longer than the standard one cover too much road for a single
    // command to brake and turn in, so bots also try the next turn: the
    // PLAN_AHEAD cheapest commands are followed by each FOLLOW_UP command and
    // ranked by their cost plus the cheapest follow-up.
    PLAN_AHEAD: 8,
    FOLLOW_UP: Object.freeze(
      [-2, 0, 2].flatMap(throttle => [-2, 0, 2].map(steer => Object.freeze({ throttle, steer })))
    ),
  });
  // Starting grid: two rows of two behind the start line (arc length 0).
  const GRID = Object.freeze({
    FRONT: -30, // units, arc length of the front row
    ROW_GAP: 60, // units between rows (a car is 41.6 long)
    LANE: 27, // units either side of the centreline (a car is 20.4 wide)
    STAGGER: 8, // units the right column starts behind the left, so grid order is the running order
    // [row, side]; side -1 is the driver's left, 1 the right
    SLOTS: Object.freeze({
      mint: Object.freeze([0, -1]),
      ember: Object.freeze([0, 1]),
      player: Object.freeze([1, -1]),
      violet: Object.freeze([1, 1]),
    }),
    // Per-race variation of every bot from the seed: pace * (1 ± PACE_SPREAD),
    // preferred lane ± LANE_SPREAD units.
    PACE_SPREAD: 0.04,
    LANE_SPREAD: 6,
  });
  // Bot skill. pace scales the top cornering speed a bot aims for, grip its
  // estimate of the cornering limit (higher brakes later, lower leaves margin).
  const DIFFICULTY = Object.freeze({
    easy: Object.freeze({ pace: 0.86, grip: 0.85 }),
    normal: Object.freeze({ pace: 1, grip: 1 }),
    hard: Object.freeze({ pace: 1.15, grip: 1.12 }),
  });
  const DEFAULT_SEED = 1;
  // Small deterministic generator (mulberry32) for per-race bot variation.
  function generator(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const profiles = [
    {
      id: 'ember',
      name: 'Искра',
      color: '#f59a67',
      paint: ['#a74329', '#ffbc84', '#e67a47', '#813220'],
      lane: -14,
      pace: 108,
    },
    {
      id: 'mint',
      name: 'Вектор',
      color: '#84d9bc',
      paint: ['#216652', '#acedd6', '#50b293', '#194d40'],
      lane: 14,
      pace: 100,
    },
    {
      id: 'violet',
      name: 'Тень',
      color: '#c4a2f4',
      paint: ['#654391', '#dac2ff', '#a07bce', '#493068'],
      lane: 0,
      pace: 94,
    },
  ];
  // grid({ seed, difficulty, laps }) builds the four racers; the player is always
  // racers[0]. Same options give an identical grid, so the same inputs replay
  // the same race.
  function grid(options) {
    const { seed = DEFAULT_SEED, difficulty = 'normal', laps = 1 } = options || {};
    const level = DIFFICULTY[difficulty];
    if (!level) throw new Error(`Unknown difficulty: ${difficulty}`);
    if (!Number.isInteger(laps) || laps < 1) throw new Error(`Invalid lap count: ${laps}`);
    if (!Number.isFinite(seed)) throw new Error(`Invalid seed: ${seed}`);
    const random = generator(seed),
      spread = () => random() * 2 - 1,
      slot = id => {
        const [row, side] = GRID.SLOTS[id];
        return P.start(
          GRID.FRONT - row * GRID.ROW_GAP - (side > 0 ? GRID.STAGGER : 0),
          side * GRID.LANE,
          laps
        );
      };
    const racers = [
      {
        id: 'player',
        name: 'Ты',
        color: '#7bc4f7',
        state: slot('player'),
        action: { throttle: 1, steer: 0 },
      },
    ];
    for (const profile of profiles)
      racers.push({
        ...profile,
        pace: profile.pace * level.pace * (1 + spread() * GRID.PACE_SPREAD),
        lane: profile.lane + spread() * GRID.LANE_SPREAD,
        grip: level.grip,
        state: slot(profile.id),
        action: { throttle: 0, steer: 0 },
      });
    return racers;
  }
  // Distance driven along the course in this race, from about 0 at the start
  // line to laps * length at the finish. Gates bound it, so it never jumps a lap.
  function progress(s) {
    const L = P.length,
      n = P.gates.length,
      laps = s.laps || 1;
    if (s.finished) return laps * L;
    const lap = Math.floor(s.nextGate / n),
      last = ((s.nextGate % n) * L) / n;
    let position = P.nearest(s.x, s.y).s;
    // Unwrap around the last gate passed: behind the line at the start, or
    // across the line before the finish gate registers.
    position += L * Math.round((last - position) / L);
    return lap * L + Math.max(last - L / n, Math.min(last + L / n, position));
  }
  // Race completion 0..1 (1 once finished).
  function completion(s) {
    return Math.max(0, Math.min(1, progress(s) / ((s.laps || 1) * P.length)));
  }
  function standings(racers) {
    return [...racers].sort((a, b) => {
      if (a.state.finished !== b.state.finished) return a.state.finished ? -1 : 1;
      if (a.state.finished) {
        const dt = (a.state.finishTime ?? a.state.elapsed) - (b.state.finishTime ?? b.state.elapsed);
        if (dt !== 0) return dt;
        return (a.state.finishRatio ?? 1) - (b.state.finishRatio ?? 1);
      }
      return progress(b.state) - progress(a.state);
    });
  }
  // Cost of one candidate turn (lower is better): sim is P.simulate() from state,
  // others the coasting paths of nearby rivals.
  function evaluate(racer, state, sim, others = [], B = BOT_TUNING) {
    // Normalize turn-length-proportional rewards and path samples to the
    // standard turn so longer turns keep the same speed/safety balance and
    // do not drop cleanly below STALL_SPEED to game the 2-ply lookahead.
    const scale = P.TURN > P.TUNING.TURN + 1e-9 ? P.TURN / P.TUNING.TURN : 1,
      stalling = state.v < B.STALL_SPEED || (scale > 1 && !sim.wallHits),
      start = P.nearest(state.x, state.y),
      end = P.nearest(sim.state.x, sim.state.y);
    let advance = end.s - start.s;
    if (advance < -P.length / 2) advance += P.length;
    if (advance > P.length / 2) advance -= P.length;
    const look = Math.max(B.LOOKAHEAD, sim.state.v * B.LOOKAHEAD_TIME),
      future = P.at(end.s + look),
      bend = Math.abs(P.angleDiff(future.angle, end.angle)),
      grip = racer.grip || 1;
    let safe = Math.min(
      racer.pace || B.PACE,
      Math.sqrt(
        (B.CORNER_GRIP * grip * Math.max(B.CORNER_REACH, sim.state.v * B.LOOKAHEAD_TIME)) /
          Math.max(B.MIN_BEND, bend)
      )
    );
    for (let gap = 0; gap + B.BEND_WINDOW <= look * B.PREVIEW; gap += B.BEND_STEP) {
      const turn = Math.abs(P.angleDiff(P.at(end.s + gap + B.BEND_WINDOW).angle, P.at(end.s + gap).angle)),
        corner = (B.BEND_GRIP * grip * B.BEND_WINDOW) / Math.max(B.MIN_BEND, turn);
      safe = Math.min(safe, Math.sqrt(corner + 2 * B.BRAKING * grip * gap));
    }
    safe = Math.max(B.MIN_SAFE, safe);
    const lateral =
      (sim.state.x - end.x) * -Math.sin(end.angle) + (sim.state.y - end.y) * Math.cos(end.angle);
    let cost =
      end.distance * B.CENTRE +
      Math.abs(lateral - (racer.lane || 0)) * B.LANE +
      Math.abs(P.angleDiff(sim.state.motion, end.angle)) * B.HEADING +
      Math.max(0, sim.state.v - safe) * B.OVERSPEED +
      (stalling ? Math.max(0, B.STALL_SPEED - sim.state.v) * B.STALL : 0) -
      (advance / scale) * B.ADVANCE;
    let pathPenalty = 0;
    for (let i = B.SAMPLE_EVERY; i < sim.samples.length; i += B.SAMPLE_EVERY) {
      const s = sim.samples[i];
      pathPenalty += Math.max(0, P.nearest(s.x, s.y).distance - B.SHOULDER) * B.OFFROAD;
      for (const path of others) {
        const q = path[i];
        pathPenalty += Math.max(0, B.CLEARANCE - Math.hypot(s.x - q.x, s.y - q.y)) * B.TRAFFIC;
      }
    }
    cost += pathPenalty / scale;
    cost -= (Math.max(0, sim.state.nextGate - state.nextGate) / scale) * B.GATE;
    if (sim.wallHits) cost += B.WALL + sim.wallLoss * B.WALL_LOSS;
    return cost;
  }
  function choose(racer, racers = [], B = BOT_TUNING) {
    const state = racer.state;
    if (state.finished) return { throttle: 0, steer: 0 };
    const others = racers
      .filter(
        r =>
          r.id !== racer.id &&
          !r.state.finished &&
          Math.hypot(r.state.x - state.x, r.state.y - state.y) < B.AWARENESS
      )
      .map(r => P.simulate(r.state, 0, 0).samples);
    const candidates = [];
    for (let throttle = -2; throttle <= 2; throttle++)
      for (let steer = -2; steer <= 2; steer++) {
        // At walking pace a stationary choice cannot turn the wheels into a route
        // back to the road. Crawl forward so recovery remains an ordinary manoeuvre.
        if (state.v < B.CRAWL_SPEED && throttle <= 0) continue;
        const sim = P.simulate(state, throttle, steer);
        candidates.push({ throttle, steer, sim, cost: evaluate(racer, state, sim, others, B) });
      }
    let best = candidates.reduce((a, b) => (b.cost < a.cost ? b : a));
    // The earliest finish wins outright; on longer turns otherwise look one turn further.
    const finishing = candidates.filter(c => c.sim.state.finished);
    if (finishing.length)
      best = finishing.reduce((a, b) => (b.sim.state.elapsed < a.sim.state.elapsed ? b : a));
    else if (P.TURN > P.TUNING.TURN + 1e-9) {
      best = null;
      for (const c of [...candidates].sort((a, b) => a.cost - b.cost).slice(0, B.PLAN_AHEAD)) {
        let next = Infinity;
        for (const f of B.FOLLOW_UP)
          next = Math.min(
            next,
            evaluate(racer, c.sim.state, P.simulate(c.sim.state, f.throttle, f.steer), [], B)
          );
        if (!best || c.cost + next < best.total) best = { ...c, total: c.cost + next };
      }
    }
    return { throttle: best.throttle, steer: best.steer };
  }
  let contactFactory = null;
  function setContactEngine(factory) {
    contactFactory = factory;
  }
  // One turn for everybody: the player's command, bots choose their own.
  // paths[i] holds samples (with offroad, wall and contact flags), contacts and
  // contactLoss (Rapier), wallHits (steps touching a rail) and wallLoss (units/s).
  function simulate(racers, playerAction) {
    const actions = racers.map(r => (r.id === 'player' ? { ...playerAction } : choose(r, racers)));
    let states = racers.map(r => ({ ...r.state }));
    const offroad = s => P.nearest(s.x, s.y).distance > P.WIDTH / 2;
    const paths = states.map(s => ({
      samples: [{ ...s, offroad: offroad(s) }],
      contacts: 0,
      contactLoss: 0,
      wallHits: 0,
      wallLoss: 0,
      distance: 0,
    }));
    if (!contactFactory) throw new Error('Rapier must be initialized before racing');
    const contactEngine = contactFactory(states);
    try {
      for (let tick = 0; tick < Math.round(P.TURN / P.DT); tick++) {
        const previous = states,
          infos = states.map(() => ({}));
        states = states.map((s, i) => P.step(s, actions[i].throttle, actions[i].steer, P.DT, infos[i]));
        const speedsBeforeContact = states.map(s => s.v),
          touched = contactEngine.resolve(previous, states);
        states.forEach((s, i) => {
          if (s.finished && s.finishTime === undefined) s.finishTime = s.elapsed;
          paths[i].distance += Math.hypot(s.x - previous[i].x, s.y - previous[i].y);
          if (s.wall && infos[i].wallLoss !== undefined) {
            paths[i].wallHits++;
            paths[i].wallLoss += infos[i].wallLoss;
          }
          if (touched.has(i)) {
            paths[i].contacts++;
            paths[i].contactLoss += Math.max(0, speedsBeforeContact[i] - s.v);
          }
          // Contacts move the car after the step, so only then measure again.
          const away = touched.has(i) || infos[i].offroad === undefined ? offroad(s) : infos[i].offroad;
          paths[i].samples.push({ ...s, offroad: away, contact: touched.has(i) });
        });
      }
    } finally {
      contactEngine.dispose();
    }
    paths.forEach((p, i) => {
      p.state = states[i];
      p.offroad = p.samples.some(s => s.offroad);
      p.wall = p.wallHits > 0;
    });
    return { racers: racers.map((r, i) => ({ ...r, state: states[i], action: actions[i] })), paths };
  }
  const api = {
    BOT_TUNING,
    GRID,
    DIFFICULTY,
    DIFFICULTIES: Object.keys(DIFFICULTY),
    DEFAULT_SEED,
    grid,
    choose,
    evaluate,
    simulate,
    standings,
    progress,
    completion,
    setContactEngine,
  };
  root.Race = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
