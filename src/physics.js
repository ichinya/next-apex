/* The preview and the executed turn use this same deterministic simulation.
 * Units: 1 world unit = 0.3 m. Speeds are world units per second (km/h = v * 1.08),
 * accelerations are units/s², angles are radians and times are seconds. */
(function (root) {
  'use strict';
  // Every number that shapes the car model lives here. Forecasts and executed
  // turns both run step(), so a change here affects both identically.
  const TUNING = Object.freeze({
    // Clock
    DT: 1 / 60, // s, fixed physics step
    TURN: 1.2, // s per planning turn by default (72 steps); see setTurn()
    TURN_OPTIONS: Object.freeze([1.2, 1.6, 2]), // s, the turn lengths offered in the menu
    KMH: 1.08, // km/h per unit/s (0.3 m * 3.6)
    // Longitudinal
    MAX_SPEED: 215, // units/s, hard cap (232 km/h)
    // Acceleration for throttle -2..2. Braking (< 0) and neutral (0 keeps the
    // speed on asphalt) are constant. Engine values (> 0) are the acceleration
    // at standstill and fall off with speed:
    //   a = ACCEL * max(0, 1 - (v / ENGINE_TOP) ^ ENGINE_CURVE)
    ACCEL: Object.freeze([-95, -42, 0, 30, 44]),
    // units/s where the engine stops pulling, per throttle; only > 0 is used.
    // Gentle throttle tops out near 160 km/h, full throttle reaches MAX_SPEED.
    ENGINE_TOP: Object.freeze([0, 0, 0, 150, 220]),
    ENGINE_CURVE: 2,
    // Steering: bicycle model, yaw rate = v / WHEELBASE * tan(steer * STEER_ANGLE)
    WHEELBASE: 58, // units
    STEER_ANGLE: 0.255, // rad of wheel lock per steering notch (two notches each way)
    // The yaw rate is capped at YAW_LIMIT / max(v, YAW_MIN_SPEED), which is a
    // lateral-acceleration limit in units/s².
    YAW_LIMIT_ROAD: 115,
    YAW_LIMIT_OFFROAD: 43,
    YAW_MIN_SPEED: 16, // units/s
    // Grip: rate (1/s) at which the direction of travel follows the heading
    GRIP_ROAD: 9,
    GRIP_OFFROAD: 3,
    // Shoulder: anything farther than WIDTH / 2 from the centreline
    OFFROAD_THROTTLE: 0.55, // fraction of engine acceleration on grass (braking is unaffected)
    OFFROAD_DRAG: 0.55, // 1/s, speed-proportional drag on grass
    OFFROAD_DRAG_CONST: 4, // units/s², constant rolling drag on grass
    // Course geometry
    SPLINE_SAMPLES: 28, // centreline points per Catmull-Rom anchor segment
    GATES_PER_LAP: 12, // ordered checkpoints per lap; the last is the start/finish line
    GATE_REACH: 0.72, // a crossing counts within WIDTH * GATE_REACH of the gate centre
    START_S: 28, // units past the start line for P.start()
    // Guardrails stand at RAIL_OFFSET = WIDTH / 2 + RAIL_GAP from the centreline
    // of the nearest part of the road, so the barrier is the outline of the union
    // of all road corridors. The car centre stays within RAIL_OFFSET - CAR_HALF_WIDTH.
    RAIL_GAP: 29, // units from the asphalt edge to the rail
    CAR_HALF_LENGTH: 20.8, // units, car collider half extents (Rapier and rails)
    CAR_HALF_WIDTH: 10.2,
    // An impact (more than WALL_TOUCH units/s into the rail) keeps WALL_KEEP of
    // the along-rail speed; slower touches only scrape. Every contact also loses
    // WALL_FRICTION times the velocity the rail removes, so scraping round a bend
    // fast costs much more than at low speed.
    WALL_TOUCH: 10, // units/s
    WALL_KEEP: 0.85,
    WALL_FRICTION: 0.25,
  });
  const { DT, MAX_SPEED } = TUNING;
  const courses = root.RaceCourses || (typeof require === 'function' ? require('./courses.js') : null),
    cache = new Map();
  let course, track, length, spatial, gates, bounds, WIDTH;
  // Planning turn length of the current race, a whole number of physics steps.
  let turn = TUNING.TURN;
  function setTurn(seconds) {
    const steps = Math.round(seconds / DT);
    if (!Number.isFinite(seconds) || steps < 1 || Math.abs(steps * DT - seconds) > 1e-9)
      throw new Error(`Invalid turn length: ${seconds}`);
    turn = steps * DT;
  }
  function setCourse(id) {
    const selected = courses.find(c => c.id === id);
    if (!selected) throw new Error(`Unknown course: ${id}`);
    if (course === selected) return;
    course = selected;
    WIDTH = course.width;
    if (cache.has(id)) {
      ({ track, length, spatial, gates, bounds } = cache.get(id));
      return;
    }
    const anchors = course.anchors;
    track = [];
    for (let i = 0; i < anchors.length; i++)
      for (let j = 0; j < TUNING.SPLINE_SAMPLES; j++) {
        const t = j / TUNING.SPLINE_SAMPLES,
          t2 = t * t,
          t3 = t2 * t,
          p0 = anchors[(i - 1 + anchors.length) % anchors.length],
          p1 = anchors[i],
          p2 = anchors[(i + 1) % anchors.length],
          p3 = anchors[(i + 2) % anchors.length];
        const axis = k =>
          0.5 *
          (2 * p1[k] +
            (-p0[k] + p2[k]) * t +
            (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
            (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
        track.push({ x: axis(0), y: axis(1), s: 0 });
      }
    length = 0;
    track.forEach((p, i) => {
      p.s = length;
      const q = track[(i + 1) % track.length];
      p.dx = q.x - p.x;
      p.dy = q.y - p.y;
      p.len = Math.hypot(p.dx, p.dy);
      length += p.len;
      p.angle = Math.atan2(p.dy, p.dx);
    });
    // Static segment BVH: exact projections, but only nearby segments are visited.
    // Keep original segment indices to preserve the tie at shared endpoints.
    function node(indices) {
      const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const i of indices) {
        const p = track[i],
          q = track[(i + 1) % track.length];
        b.minX = Math.min(b.minX, p.x, q.x);
        b.minY = Math.min(b.minY, p.y, q.y);
        b.maxX = Math.max(b.maxX, p.x, q.x);
        b.maxY = Math.max(b.maxY, p.y, q.y);
      }
      if (indices.length <= 8) b.indices = indices;
      else {
        const axis = b.maxX - b.minX > b.maxY - b.minY ? 'x' : 'y';
        indices.sort((i, j) => track[i][axis] - track[j][axis]);
        const middle = indices.length >> 1;
        b.left = node(indices.slice(0, middle));
        b.right = node(indices.slice(middle));
      }
      return b;
    }
    spatial = node(track.map((_, i) => i));
    gates = Array.from({ length: TUNING.GATES_PER_LAP }, (_, i) =>
      at((length * (i + 1)) / TUNING.GATES_PER_LAP)
    );
    bounds = {
      minX: Math.min(...track.map(p => p.x)) - WIDTH,
      maxX: Math.max(...track.map(p => p.x)) + WIDTH,
      minY: Math.min(...track.map(p => p.y)) - WIDTH,
      maxY: Math.max(...track.map(p => p.y)) + WIDTH,
    };
    cache.set(id, { track, length, spatial, gates, bounds });
  }
  function nearest(x, y) {
    let distance = Infinity,
      index = Infinity,
      bx = 0,
      by = 0,
      bu = 0;
    const bound = b => {
      const dx = Math.max(b.minX - x, 0, x - b.maxX),
        dy = Math.max(b.minY - y, 0, y - b.maxY);
      return dx * dx + dy * dy;
    };
    function visit(b) {
      if (bound(b) > distance * distance + 1e-9) return;
      if (b.indices) {
        for (const i of b.indices) {
          const p = track[i],
            u = Math.max(0, Math.min(1, ((x - p.x) * p.dx + (y - p.y) * p.dy) / (p.len * p.len))),
            px = p.x + u * p.dx,
            py = p.y + u * p.dy,
            d = Math.hypot(x - px, y - py);
          if (d < distance || (d === distance && i < index)) {
            distance = d;
            index = i;
            bx = px;
            by = py;
            bu = u;
          }
        }
      } else if (bound(b.left) < bound(b.right)) {
        visit(b.left);
        visit(b.right);
      } else {
        visit(b.right);
        visit(b.left);
      }
    }
    visit(spatial);
    const p = track[index];
    return { distance, x: bx, y: by, s: p.s + p.len * bu, angle: p.angle, index };
  }
  function at(s) {
    s = ((s % length) + length) % length;
    let low = 0,
      high = track.length;
    while (low + 1 < high) {
      const mid = (low + high) >> 1;
      if (track[mid].s <= s) low = mid;
      else high = mid;
    }
    const p = track[low],
      u = (s - p.s) / p.len;
    return { x: p.x + p.dx * u, y: p.y + p.dy * u, angle: p.angle };
  }
  // A stationary car at arc length s (units from the start line), lane units to
  // the driver's right of the centreline, racing the given number of laps.
  function start(s = TUNING.START_S, lane = 0, laps = 1) {
    const p = at(s);
    return {
      x: p.x - Math.sin(p.angle) * lane,
      y: p.y + Math.cos(p.angle) * lane,
      heading: p.angle,
      motion: p.angle,
      v: 0,
      nextGate: 0,
      finished: false,
      elapsed: 0,
      lap: 1,
      laps,
      wall: false,
    };
  }
  // The gate a car must cross next (wrapping every lap), or null after the finish.
  function gateAhead(state) {
    return state.finished ? null : gates[state.nextGate % gates.length];
  }
  function angleDiff(a, b) {
    return Math.atan2(Math.sin(a - b), Math.cos(a - b));
  }
  // nextGate counts every gate passed in the race (GATES_PER_LAP per lap).
  function advanceGates(prev, s) {
    const laps = prev.laps || 1,
      total = gates.length * laps;
    s.nextGate = prev.nextGate;
    s.finished = prev.finished;
    const gate = s.finished || s.nextGate >= total ? null : gates[s.nextGate % gates.length];
    if (gate) {
      const tx = Math.cos(gate.angle),
        ty = Math.sin(gate.angle),
        before = (prev.x - gate.x) * tx + (prev.y - gate.y) * ty,
        after = (s.x - gate.x) * tx + (s.y - gate.y) * ty,
        cross = Math.abs((s.x - gate.x) * -ty + (s.y - gate.y) * tx);
      const gateReach = Math.max(WIDTH * TUNING.GATE_REACH, WIDTH / 2 + TUNING.RAIL_GAP);
      if (before <= 0 && after > 0 && cross < gateReach) {
        s.nextGate++;
        if (s.nextGate >= total) {
          s.finished = true;
          s.finishRatio = after > before ? Math.max(0, Math.min(1, -before / (after - before))) : 1;
        }
      }
    }
    s.lap = Math.min(laps, Math.floor(s.nextGate / gates.length) + 1);
    return s;
  }
  // Longitudinal speed update for one step. Braking and neutral do not depend
  // on speed; the engine pulls less the faster the car goes.
  function accelerate(v, throttle, road, dt = DT) {
    const T = TUNING;
    let accel = T.ACCEL[throttle + 2];
    if (throttle > 0)
      accel *=
        Math.max(0, 1 - Math.pow(v / T.ENGINE_TOP[throttle + 2], T.ENGINE_CURVE)) *
        (road ? 1 : T.OFFROAD_THROTTLE);
    if (!road) accel -= v * T.OFFROAD_DRAG + T.OFFROAD_DRAG_CONST;
    return Math.max(0, Math.min(MAX_SPEED, v + accel * dt));
  }
  // Keeps the car inside the guardrails: pushes it back to the limit along the
  // normal, removes the velocity into the rail so it slides along it, applies the
  // impact and scraping losses and turns the nose parallel to the rail.
  // Returns the speed lost to the rail in this step (units/s).
  function guardrail(s, near) {
    const T = TUNING,
      limit = WIDTH / 2 + T.RAIL_GAP - T.CAR_HALF_WIDTH;
    s.wall = near.distance > limit;
    if (!s.wall) return 0;
    const nx = (s.x - near.x) / near.distance,
      ny = (s.y - near.y) / near.distance;
    s.x = near.x + nx * limit;
    s.y = near.y + ny * limit;
    let vx = Math.cos(s.motion) * s.v,
      vy = Math.sin(s.motion) * s.v;
    const into = Math.max(0, vx * nx + vy * ny);
    vx -= into * nx;
    vy -= into * ny;
    const along = Math.hypot(vx, vy),
      speed = Math.max(0, along - into * T.WALL_FRICTION) * (into > T.WALL_TOUCH ? T.WALL_KEEP : 1),
      loss = s.v - speed;
    if (along > 1e-9) s.motion += angleDiff(Math.atan2(vy, vx), s.motion);
    const hx = Math.cos(s.heading),
      hy = Math.sin(s.heading),
      nose = hx * nx + hy * ny;
    if (nose > 0) {
      const tx = hx - nose * nx,
        ty = hy - nose * ny,
        dot = Math.cos(near.angle) * -ny + Math.sin(near.angle) * nx,
        tangent = Math.atan2(dot >= 0 ? nx : -nx, dot >= 0 ? -ny : ny);
      s.heading += angleDiff(
        Math.hypot(tx, ty) > 1e-9 ? Math.atan2(ty, tx) : along > 1e-9 ? s.motion : tangent,
        s.heading
      );
    }
    s.v = speed;
    return Math.max(0, loss);
  }
  // One fixed physics step. The optional info object receives telemetry of
  // this step: wallLoss (units/s lost to the rail) and offroad at its end.
  function step(prev, throttle, steer, dt = DT, info = null) {
    const s = { ...prev };
    if (s.finished) {
      s.wall = false;
      return s;
    }
    const T = TUNING,
      road = nearest(s.x, s.y).distance <= WIDTH / 2;
    s.v = accelerate(s.v, throttle, road, dt);
    const desired = (s.v / T.WHEELBASE) * Math.tan(steer * T.STEER_ANGLE),
      limit = (road ? T.YAW_LIMIT_ROAD : T.YAW_LIMIT_OFFROAD) / Math.max(s.v, T.YAW_MIN_SPEED);
    const yaw = Math.max(-limit, Math.min(limit, desired));
    s.heading += yaw * dt;
    s.motion += angleDiff(s.heading, s.motion) * Math.min(1, dt * (road ? T.GRIP_ROAD : T.GRIP_OFFROAD));
    s.x += Math.cos(s.motion) * s.v * dt;
    s.y += Math.sin(s.motion) * s.v * dt;
    const near = nearest(s.x, s.y),
      wallLoss = guardrail(s, near);
    if (info) {
      info.wallLoss = wallLoss;
      // After a push back the car sits exactly at the limit, beyond the asphalt.
      info.offroad = s.wall || near.distance > WIDTH / 2;
    }
    advanceGates(prev, s);
    s.elapsed += dt;
    return s;
  }
  // One planning turn of the car alone: the forecast and, without rivals, the
  // executed turn. Samples carry offroad and wall flags for every step.
  function simulate(state, throttle, steer) {
    let s = { ...state };
    const samples = [{ ...s, offroad: nearest(s.x, s.y).distance > WIDTH / 2 }],
      count = Math.round(turn / DT);
    let distance = 0,
      wallHits = 0,
      wallLoss = 0;
    for (let i = 0; i < count; i++) {
      const info = {},
        next = step(s, throttle, steer, DT, info);
      distance += Math.hypot(next.x - s.x, next.y - s.y);
      s = next;
      if (info.wallLoss !== undefined && s.wall) {
        wallHits++;
        wallLoss += info.wallLoss;
      }
      samples.push({ ...s, offroad: info.offroad ?? nearest(s.x, s.y).distance > WIDTH / 2 });
    }
    return {
      state: s,
      samples,
      distance,
      offroad: samples.some(p => p.offroad),
      wall: wallHits > 0,
      wallHits,
      wallLoss,
    };
  }
  setCourse('forest');
  const api = {
    TUNING,
    DT,
    get TURN() {
      return turn;
    },
    setTurn,
    MAX_SPEED,
    courses,
    setCourse,
    get course() {
      return course;
    },
    get WIDTH() {
      return WIDTH;
    },
    get track() {
      return track;
    },
    get length() {
      return length;
    },
    get gates() {
      return gates;
    },
    get bounds() {
      return bounds;
    },
    // Distance from the centreline to the guardrail, and the farthest the car
    // centre can get from it, on the current course.
    get RAIL_OFFSET() {
      return WIDTH / 2 + TUNING.RAIL_GAP;
    },
    get WALL_LIMIT() {
      return WIDTH / 2 + TUNING.RAIL_GAP - TUNING.CAR_HALF_WIDTH;
    },
    nearest,
    at,
    start,
    gateAhead,
    accelerate,
    step,
    simulate,
    angleDiff,
    advanceGates,
  };
  root.RacePhysics = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
