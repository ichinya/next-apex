/* Presentation calculations use the same simulation as the executed turn. */
(function (root) {
  'use strict';
  const P = root.RacePhysics || (typeof require === 'function' ? require('./physics.js') : null);
  const R = root.Race || (typeof require === 'function' ? require('./race.js') : null);
  const I18n = root.RaceI18n || (typeof require === 'function' ? require('./i18n.js') : null);
  const kmh = v => Math.round(v * P.TUNING.KMH);
  function predict(state, throttle, steer) {
    const first = P.simulate(state, throttle, steer);
    // The continuation is an explicit assumption, never a second queued command.
    const second = first.state.finished ? null : P.simulate(first.state, 0, 0);
    return { first, second };
  }
  function rivalCoasts(racers, awareness = R.BOT_TUNING.AWARENESS) {
    const player = racers[0]?.state;
    if (!player || player.finished) return [];
    return racers
      .slice(1)
      .filter(r => !r.state.finished && Math.hypot(r.state.x - player.x, r.state.y - player.y) < awareness)
      .map(r => ({
        id: r.id,
        color: r.color,
        ...P.simulate(r.state, 0, 0),
      }));
  }
  function finishSummary(racers, maxExtraTurns = 45) {
    let sim = racers.map(r => ({ ...r, state: { ...r.state } }));
    for (let t = 0; t < maxExtraTurns && !sim.every(r => r.state.finished); t++)
      sim = R.simulate(sim, { throttle: 0, steer: 0 }).racers;
    return R.standings(sim).map((r, index) => ({
      id: r.id,
      color: r.color,
      place: index + 1,
      finished: r.state.finished,
      exactTurns: r.state.finished
        ? Math.round(((r.state.finishTime ?? r.state.elapsed) / P.TURN) * 10) / 10
        : null,
      completion: Math.max(0, Math.min(99, Math.floor(R.completion(r.state) * 100))),
    }));
  }
  function cameraTarget(state, first, second, racers, width, height, overview = false) {
    if (overview) {
      const b = P.bounds;
      return {
        x: (b.minX + b.maxX) / 2,
        y: (b.minY + b.maxY) / 2,
        z: Math.min(width / (b.maxX - b.minX + 100), height / (b.maxY - b.minY + 100)),
      };
    }
    const road = P.nearest(state.x, state.y),
      horizon = Math.max(150, state.v * P.TURN * 2.3);
    const points = [state];
    for (let i = 1; i <= 6; i++) points.push(P.at(road.s + (horizon * i) / 6));
    for (const path of [first, second]) if (path) points.push(...path.samples);
    for (const racer of racers) {
      const s = racer.state || racer;
      if (!s.finished && Math.hypot(s.x - state.x, s.y - state.y) < 150) points.push(s);
    }
    const xs = points.map(p => p.x),
      ys = points.map(p => p.y),
      left = Math.min(...xs) - 38,
      right = Math.max(...xs) + 38,
      top = Math.min(...ys) - 38,
      bottom = Math.max(...ys) + 38;
    const normalZoom = (Math.min(width / 650, height / 570) * 1.12) / (1 + (state.v / P.MAX_SPEED) * 0.28);
    // Leave room for the standings and the instructions above the track. On phones
    // the minimap fills the bottom-right corner of a short view, so keep the car above it.
    const insetLeft = width >= 500 ? 190 : Math.min(145, width * 0.37),
      insetRight = 35,
      insetTop = width >= 500 ? 110 : 65,
      insetBottom = width >= 500 ? 65 : Math.min(110, Math.max(50, height * 0.45));
    const z = Math.min(
      normalZoom,
      Math.max(40, width - insetLeft - insetRight) / (right - left),
      Math.max(40, height - insetTop - insetBottom) / (bottom - top)
    );
    const offsetX = (insetLeft - insetRight) / 2,
      offsetY = (insetTop - insetBottom) / 2;
    return { x: (left + right) / 2 - offsetX / z, y: (top + bottom) / 2 - offsetY / z, z };
  }
  // Turn recap as data: event kinds are stable identifiers, loss is in km/h and
  // position is the place after the turn. eventText() and speedText() turn them
  // into the current interface language, so a language switch re-renders them.
  function review(before, result, turn) {
    const after = result.racers,
      player = after.find(r => r.id === 'player'),
      old = before.find(r => r.id === 'player');
    const position = R.standings(after).findIndex(r => r.id === 'player') + 1,
      previousPosition = R.standings(before).findIndex(r => r.id === 'player') + 1;
    const path = result.paths[after.findIndex(r => r.id === 'player')],
      events = [];
    if (position < previousPosition) events.push({ kind: 'gain', position });
    else if (position > previousPosition) events.push({ kind: 'lost', position });
    if (path.contacts) events.push({ kind: 'contact', loss: kmh(path.contactLoss || 0) });
    if (path.wallHits) events.push({ kind: 'wall', loss: kmh(path.wallLoss || 0) });
    if (path.samples.some(s => s.offroad && !s.wall && s.v > 1)) events.push({ kind: 'grass' });
    if (!events.length) events.push({ kind: 'clean', finished: !!player.state.finished, position });
    else if (player.state.finished) events.push({ kind: 'finish', finished: true, position });
    const from = kmh(old.state.v),
      to = kmh(player.state.v),
      delta = to - from;
    return {
      turn,
      position,
      previousPosition,
      from,
      to,
      delta,
      events,
      change: delta > 0 ? `+${delta}` : String(delta),
    };
  }
  function eventText(event) {
    const { t } = I18n,
      place = event.position && I18n.ordinal(event.position);
    switch (event.kind) {
      case 'gain':
      case 'lost':
        return t(`review.${event.kind}`, { place });
      case 'contact':
      case 'wall':
        return event.loss > 0
          ? t(`review.${event.kind}`, { loss: event.loss })
          : t(`review.${event.kind}NoLoss`);
      case 'grass':
        return t('review.grass');
      default:
        return event.finished ? t('review.finish', { place }) : t('review.clean');
    }
  }
  function speedText(review) {
    return I18n.t('review.speed', { from: review.from, to: review.to });
  }
  const api = { predict, rivalCoasts, finishSummary, cameraTarget, review, eventText, speedText };
  root.RacePlanning = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
