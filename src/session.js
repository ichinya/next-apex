(function (root) {
  'use strict';
  const P = root.RacePhysics,
    R = root.Race,
    T = root.RacePlanning;
  const G = root.RaceGhost || (typeof require === 'function' ? require('./ghost.js') : null);
  const freshSeed = () => Math.floor(Math.random() * 0x100000000);
  // One race of the player against three bots.
  //   new RaceSession(best)  best: record in exact turns (number) or null
  //   new RaceSession({ best, difficulty, laps, turn, seed })
  // turn is the length of a planning turn in seconds (P.TUNING.TURN by default);
  // the session applies it to the physics with P.setTurn on every reset.
  // A seed given here is used for every reset (replays, tests); without one each
  // reset draws a fresh seed. reset({ difficulty, laps, turn, seed }) changes the
  // settings for the next race; a seed passed to reset applies to that race only.
  // When the player finishes, result = { turns, exactTurns, place, finishTime,
  // newBest } and best keeps the lowest exactTurns (one decimal).
  // recording is the player's line of this race for the best-run ghost (RaceGhost
  // track: 12 points per executed turn), finished with exactTurns at the finish.
  // During a turn animation.progress (0…1, set by advance) is how far it has played:
  // the ghost is shown at turn index `turns` (0-based) and that progress.
  class RaceSession {
    constructor(options = null) {
      const o = options !== null && typeof options === 'object' ? options : { best: options };
      this.best = o.best ?? null;
      this.difficulty = o.difficulty ?? 'normal';
      this.laps = o.laps ?? 1;
      this.turn = o.turn ?? P.TUNING.TURN;
      this.fixedSeed = o.seed ?? null;
      this.seed = null;
      this.animation = null;
      this.reset();
    }
    get state() {
      return this.racers[0].state;
    }
    predict() {
      const p = T.predict(this.state, this.throttle, this.steer);
      this.forecast = p.first;
      this.second = p.second;
    }
    select(type, value) {
      if (
        this.animation ||
        this.state.finished ||
        !['throttle', 'steer'].includes(type) ||
        !Number.isInteger(value) ||
        Math.abs(value) > 2
      )
        return false;
      this[type] = value;
      this.predict();
      return true;
    }
    commit(clock = () => 0) {
      if (this.animation || this.state.finished) return false;
      const result = R.simulate(this.racers, { throttle: this.throttle, steer: this.steer });
      this.animation = {
        result,
        start: clock(),
        duration: P.TURN * 1000,
        continuation: result.paths[0].state.finished ? null : P.simulate(result.paths[0].state, 0, 0),
        sampleIndex: 0,
        events: null,
      };
      return true;
    }
    advance(now) {
      if (!this.animation) return false;
      const a = this.animation,
        t = Math.min(1, Math.max(0, (now - a.start) / a.duration));
      a.progress = t;
      const prevIndex = a.sampleIndex ?? 0;
      let maxIndex = prevIndex;
      a.events = a.result.paths.map(path => {
        const f = t * (path.samples.length - 1),
          end = t >= 1 ? path.samples.length - 1 : Math.min(path.samples.length - 1, Math.floor(f));
        maxIndex = Math.max(maxIndex, end);
        let contact = false,
          wall = false,
          offroad = false;
        for (let k = Math.min(prevIndex + 1, end); k <= end; k++) {
          const sample = path.samples[k];
          if (sample.contact) contact = true;
          if (sample.wall) wall = true;
          if (sample.offroad) offroad = true;
        }
        return { contact, wall, offroad };
      });
      a.sampleIndex = maxIndex;
      this.visuals = a.result.paths.map((path, index) => {
        const f = t * (path.samples.length - 1),
          i = Math.min(path.samples.length - 2, Math.floor(f)),
          u = f - i,
          p = path.samples[i],
          q = path.samples[i + 1],
          ev = a.events[index];
        return {
          ...p,
          x: p.x + (q.x - p.x) * u,
          y: p.y + (q.y - p.y) * u,
          v: p.v + (q.v - p.v) * u,
          heading: p.heading + P.angleDiff(q.heading, p.heading) * u,
          contact: p.contact || ev.contact,
          wall: p.wall || ev.wall,
          offroad: p.offroad || ev.offroad,
        };
      });
      if (t < 1) return false;
      this.review = T.review(this.racers, a.result, ++this.turns);
      this.racers = a.result.racers;
      G.addTurn(this.recording, a.result.paths[0].samples, R.completion(this.state));
      this.visuals = this.racers.map(r => ({ ...r.state }));
      this.animation = null;
      if (this.state.finished && !this.result) this.finish();
      this.predict();
      return true;
    }
    finish() {
      const finishTime = this.state.finishTime ?? this.state.elapsed,
        exactTurns = Math.round((finishTime / P.TURN) * 10) / 10,
        newBest = this.best === null || exactTurns < this.best;
      this.result = {
        turns: this.turns,
        exactTurns,
        place: R.standings(this.racers).findIndex(r => r.id === 'player') + 1,
        finishTime,
        newBest,
      };
      if (newBest) this.best = exactTurns;
      G.finish(this.recording, exactTurns);
    }
    reset(options = {}) {
      if (this.animation) return false;
      const difficulty = options.difficulty ?? this.difficulty,
        laps = options.laps ?? this.laps,
        turn = options.turn ?? this.turn,
        seed = options.seed ?? this.fixedSeed ?? freshSeed();
      // Builds first so invalid options throw without touching the session.
      const racers = R.grid({ seed, difficulty, laps });
      P.setTurn(turn);
      this.racers = racers;
      this.turn = turn;
      this.difficulty = difficulty;
      this.laps = laps;
      this.seed = seed;
      if ('best' in options) this.best = options.best ?? null;
      this.visuals = this.racers.map(r => ({ ...r.state }));
      this.throttle = 1;
      this.steer = 0;
      this.turns = 0;
      this.review = null;
      this.result = null;
      this.overview = false;
      this.recording = G.start(this.state, {
        course: P.course.id,
        laps,
        completion: R.completion(this.state),
      });
      this.predict();
      return true;
    }
  }
  root.RaceSession = RaceSession;
  if (typeof module !== 'undefined') module.exports = RaceSession;
})(typeof window !== 'undefined' ? window : globalThis);
