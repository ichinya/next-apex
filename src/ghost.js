/* Best-run ghost: the player's line recorded turn by turn, a compact text form for
   localStorage and the ghost's position at any moment of a turn. Shared by the
   session, the interface and node tests. */
(function (root) {
  'use strict';
  const VERSION = 1,
    PER_TURN = 12, // points kept per turn, evenly spaced over its samples (73 at the standard 1.2 s turn); the start is the previous end
    XY = 10, // x and y in tenths of a track unit
    HEADING = 1000, // heading in milliradians, unwrapped as in the physics state
    COMPLETION = 10000; // race completion 0…1 in hundredths of a percent
  const point = s => ({ x: s.x, y: s.y, heading: s.heading }),
    clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  // A track (recording or loaded ghost):
  //   { version, course, laps, turns, exactTurns, points: [{ x, y, heading }], completion: [] }
  // points[k * PER_TURN] is the car when turn k (0-based) starts, points.at(-1) its last
  // position; completion[k] is Race.completion at the start of turn k, so a finished
  // run has turns + 1 completion values ending with 1.
  function start(state, { course = null, laps = 1, completion = 0 } = {}) {
    return {
      version: VERSION,
      course,
      laps,
      turns: 0,
      exactTurns: null,
      points: [point(state)],
      completion: [completion],
    };
  }
  // samples: the executed path of one turn (its first sample is the previous end).
  function addTurn(track, samples, completion) {
    const last = samples.length - 1;
    for (let k = 1; k <= PER_TURN; k++) track.points.push(point(samples[Math.round((k * last) / PER_TURN)]));
    track.completion.push(completion);
    track.turns++;
    return track;
  }
  function finish(track, exactTurns) {
    track.exactTurns = exactTurns;
    return track;
  }

  // Integers become zigzag varints in a URL-safe alphabet: 5 bits per character, the
  // sixth bit means "more follows". Positions and headings store the error of a
  // constant-velocity guess (second differences), completion its first difference,
  // so a turn takes about 50 characters whatever its length.
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
    DIGITS = new Map([...ALPHABET].map((c, i) => [c, i]));
  function writeInt(out, n) {
    let z = n < 0 ? -2 * n - 1 : 2 * n;
    do {
      const low = z % 32;
      z = Math.floor(z / 32);
      out.push(ALPHABET[low + (z > 0 ? 32 : 0)]);
    } while (z > 0);
  }
  function readInts(text) {
    const values = [];
    let value = 0,
      scale = 1;
    for (const c of text) {
      const d = DIGITS.get(c);
      if (d === undefined) throw new Error('Invalid ghost character');
      value += (d % 32) * scale;
      if (d >= 32) scale *= 32;
      else {
        values.push(value % 2 ? -(value + 1) / 2 : value / 2);
        value = 0;
        scale = 1;
      }
    }
    if (scale !== 1) throw new Error('Truncated ghost data');
    return values;
  }
  const residual = (q, i) => (i === 0 ? q[0] : i === 1 ? q[1] - q[0] : q[i] - 2 * q[i - 1] + q[i - 2]),
    restore = (q, i, r) => (i === 0 ? r : i === 1 ? q[0] + r : r + 2 * q[i - 1] - q[i - 2]);
  const fields = [
    ['x', XY],
    ['y', XY],
    ['heading', HEADING],
  ];

  // "1:<course>:<laps>:<turns>:<exactTurns>:<data>"
  function serialize(track) {
    const out = [],
      quantized = fields.map(([field, scale]) => track.points.map(p => Math.round(p[field] * scale)));
    for (let i = 0; i < track.points.length; i++) for (const q of quantized) writeInt(out, residual(q, i));
    const c = track.completion.map(v => Math.round(v * COMPLETION));
    c.forEach((v, i) => writeInt(out, i ? v - c[i - 1] : v));
    return [VERSION, track.course ?? '', track.laps, track.turns, track.exactTurns ?? '', out.join('')].join(
      ':'
    );
  }
  // Returns a track, or null for anything that is not a complete version-1 ghost.
  function deserialize(text) {
    try {
      const parts = String(text).split(':');
      if (parts.length !== 6 || parts[0] !== String(VERSION)) return null;
      const [, course, lapsText, turnsText, exactText, data] = parts,
        laps = Number(lapsText),
        turns = Number(turnsText),
        exactTurns = exactText === '' ? null : Number(exactText),
        count = 1 + turns * PER_TURN,
        values = readInts(data);
      if (!Number.isInteger(laps) || laps < 1 || !Number.isInteger(turns) || turns < 1) return null;
      // The finish falls inside the last turn (rounded to a tenth).
      if (exactTurns !== null && !(exactTurns > 0 && Math.abs(turns - 0.5 - exactTurns) <= 0.55)) return null;
      if (values.length !== count * 3 + turns + 1) return null;
      const quantized = fields.map(() => []);
      for (let i = 0; i < count; i++) quantized.forEach((q, f) => q.push(restore(q, i, values[i * 3 + f])));
      const points = [];
      for (let i = 0; i < count; i++)
        points.push({ x: quantized[0][i] / XY, y: quantized[1][i] / XY, heading: quantized[2][i] / HEADING });
      const completion = [];
      let c = 0;
      for (const delta of values.slice(count * 3)) completion.push((c += delta) / COMPLETION);
      return { version: VERSION, course: course || null, laps, turns, exactTurns, points, completion };
    } catch {
      return null;
    }
  }

  // Where the ghost is during turn turnIndex (0-based) at animation progress u (0…1).
  // While planning (u = 0) it waits where that turn starts. After its last turn it
  // stays at its final position; `after` counts the turns since then (for fading).
  function ghostAt(track, turnIndex, u = 0) {
    if (!track || !(track.turns > 0)) return null;
    const time = Math.max(0, turnIndex + clamp(u, 0, 1)),
      f = Math.min(time, track.turns) * PER_TURN,
      i = Math.min(track.points.length - 2, Math.floor(f)),
      w = f - i,
      p = track.points[i],
      q = track.points[i + 1];
    return {
      x: p.x + (q.x - p.x) * w,
      y: p.y + (q.y - p.y) * w,
      heading: p.heading + (q.heading - p.heading) * w,
      done: time >= track.turns,
      after: Math.max(0, time - track.turns),
    };
  }
  // Turns the player is behind the ghost (negative: ahead) after `turns` turns with
  // race completion `completion`: the ghost's time to that completion is
  // interpolated between turns; it reaches 1 at its exact finish.
  function gapAt(track, turns, completion) {
    const c = track?.completion;
    if (!c || c.length < 2) return null;
    const last = c.length - 1,
      time = i => (i === last && track.exactTurns ? track.exactTurns : i);
    if (completion <= c[0]) return turns;
    for (let i = 1; i <= last; i++)
      if (c[i] >= completion) {
        const span = c[i] - c[i - 1],
          w = span > 0 ? (completion - c[i - 1]) / span : 1;
        return turns - (time(i - 1) + (time(i) - time(i - 1)) * w);
      }
    return turns - time(last);
  }
  const api = {
    VERSION,
    PER_TURN,
    XY,
    HEADING,
    COMPLETION,
    start,
    addTurn,
    finish,
    serialize,
    deserialize,
    ghostAt,
    gapAt,
  };
  root.RaceGhost = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
