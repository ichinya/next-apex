import './i18n.js';
import './courses.js';
import './estimates.js';
import './physics.js';
import './race.js';
import './planning.js';
import './ghost.js';
import './session.js';
import { gsap } from 'gsap';
import { initializePhysics, physicsStats } from './rapier.mjs';
import { RaceRenderer } from './renderer.mjs';
import { RaceSound } from './sound.mjs';

const P = globalThis.RacePhysics,
  R = globalThis.Race,
  T = globalThis.RacePlanning,
  G = globalThis.RaceGhost,
  I18n = globalThis.RaceI18n,
  E = globalThis.RaceEstimates,
  { t } = I18n,
  $ = id => document.getElementById(id);
const languageKey = 'apex-language';
{
  let saved = null;
  try {
    saved = localStorage.getItem(languageKey);
  } catch {}
  I18n.setLanguage(I18n.detectLanguage(saved, navigator.language));
}
const controlGroups = [
  ['throttle', 'throttle'],
  ['steering', 'steer'],
];
// Values -2…2 map to the five translated names of each control.
const controlName = (type, value) => t(`${type}.${value + 2}`),
  upper = text => text.toLocaleUpperCase(I18n.locale);
const kmh = v => Math.round(v * P.TUNING.KMH),
  reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Race settings chosen in the menu; all are saved and passed to every new race.
// Turn lengths are seconds; a longer turn means fewer turns per lap but coarser control.
const lapOptions = [1, 3],
  turnOptions = P.TUNING.TURN_OPTIONS,
  settings = { difficulty: 'normal', laps: 1, turn: P.TUNING.TURN },
  settingKeys = { difficulty: 'apex-difficulty', laps: 'apex-laps', turn: 'apex-turn' };
try {
  const difficulty = localStorage.getItem(settingKeys.difficulty),
    laps = Number(localStorage.getItem(settingKeys.laps)),
    turn = Number(localStorage.getItem(settingKeys.turn));
  if (R.DIFFICULTIES.includes(difficulty)) settings.difficulty = difficulty;
  if (lapOptions.includes(laps)) settings.laps = laps;
  if (turnOptions.includes(turn)) settings.turn = turn;
} catch {}
// Records are exact turns (one decimal) per course, lap count and turn length; the
// standard turn keeps the keys it had before turn lengths could be chosen. Version 1
// kept whole turns of one-lap races; it is still read as the one-lap record.
const turnSuffix = turn => (turn === P.TUNING.TURN ? '' : `-t${turn}`),
  bestKey = (id, laps, turn = settings.turn) => `apex-best-v2-${id}-${laps}${turnSuffix(turn)}`,
  legacyBestKey = id => (id === 'forest' ? 'apex-forest-best-v1' : `apex-${id}-best-v1`);
// Turns one lap takes from a standing start at a turn length, from simulations
// (tools/estimates.cjs): median of simulated players and the fastest line, or null.
const estimate = (id, turn = settings.turn) => E?.courses[id]?.[String(turn)] ?? null;
function readBest(id, laps = settings.laps, turn = settings.turn) {
  const read = key => {
    const raw = localStorage.getItem(key),
      value = Number(raw);
    return raw !== null && Number.isFinite(value) && value > 0 ? value : null;
  };
  try {
    return (
      read(bestKey(id, laps, turn)) ?? (laps === 1 && turn === P.TUNING.TURN ? read(legacyBestKey(id)) : null)
    );
  } catch {
    return null;
  }
}
function saveBest(id, laps, turn, value) {
  try {
    localStorage.setItem(bestKey(id, laps, turn), String(value));
  } catch {}
}
// The best run's line, saved with every new record as RaceGhost text (about 40 characters
// per turn). It is shown only while it matches the stored record; older records have none.
const ghostKey = (id, laps, turn = settings.turn) => `apex-ghost-v1-${id}-${laps}${turnSuffix(turn)}`,
  ghostEnabledKey = 'apex-ghost-enabled';
function readGhost(id = P.course.id, laps = settings.laps, turn = settings.turn) {
  try {
    const track = G.deserialize(localStorage.getItem(ghostKey(id, laps, turn))),
      best = readBest(id, laps, turn);
    return track?.course === id &&
      track.laps === laps &&
      best !== null &&
      Math.abs(track.exactTurns - best) < 1e-6
      ? track
      : null;
  } catch {
    return null;
  }
}
function saveGhost(track, turn) {
  const key = ghostKey(track.course, track.laps, turn);
  try {
    localStorage.setItem(key, G.serialize(track));
  } catch {
    // Without room for the new line an older ghost would no longer match the record.
    try {
      localStorage.removeItem(key);
    } catch {}
  }
}
try {
  const id = localStorage.getItem('apex-selected-course');
  if (P.courses.some(c => c.id === id)) P.setCourse(id);
} catch {}
const session = new globalThis.RaceSession({
    best: readBest(P.course.id),
    difficulty: settings.difficulty,
    laps: settings.laps,
    turn: settings.turn,
  }),
  sound = new RaceSound($('race-music'));
try {
  sound.enabled = localStorage.getItem('apex-sound-enabled') !== 'false';
  sound.musicEnabled = localStorage.getItem('apex-music-enabled') !== 'false';
} catch {}
// The ghost of the record for the current course and laps (null without one) and the menu switch.
let ghost = null,
  ghostEnabled = true;
try {
  ghostEnabled = localStorage.getItem(ghostEnabledKey) !== 'false';
} catch {}
const menu = $('main-menu'),
  gameChrome = [$('game-header'), $('game-content')];
let view,
  ready = false,
  loadFailed = false,
  menuError = null,
  surfaceOffroad = false,
  lastRendered = 0,
  contactPlayed = false,
  wallPlayed = false,
  grassPlayed = false,
  tweenCount = 0,
  menuOpen = true,
  raceStarted = false,
  menuPausedAt = performance.now(),
  helpPausedAt = 0;
function tween(target, from, to) {
  tweenCount++;
  gsap.fromTo(target, from, { ...to, duration: reducedMotion ? 0 : (to.duration ?? 0.25), overwrite: true });
}
function select(type, value, button) {
  if (!ready || menuOpen || !session.select(type, value)) return;
  sound.unlock();
  sound.play('select');
  update();
  if (button) tween(button, { scale: 0.92 }, { scale: 1, duration: 0.18, ease: 'power2.out' });
}
function buildControls(id, icons, type) {
  icons.forEach((icon, i) => {
    const button = document.createElement('button');
    button.textContent = icon;
    button.dataset.value = i - 2;
    if (type === 'throttle' && i < 2) button.classList.add('brake');
    button.addEventListener('click', event => {
      select(type, i - 2, button);
      if (event.detail > 0) button.blur();
    });
    $(id).appendChild(button);
  });
}
function labelControls() {
  for (const [id, type] of controlGroups)
    for (const button of $(id).children) {
      const name = controlName(type, Number(button.dataset.value));
      button.setAttribute('aria-label', name);
      button.title = name;
    }
}
buildControls('throttle', ['↓↓', '↓', '−', '↑', '↑↑'], 'throttle');
buildControls('steering', ['↶', '↖', '↑', '↗', '↷'], 'steer');
function secondWhere(second) {
  if (second.wall) return t('second.wall');
  if (second.offroad) return t('second.grass');
  if (second.state.finished) return t('second.finish');
  return t(second.distance < 0.5 ? 'second.stop' : 'second.asphalt');
}
function update() {
  const locked = !ready || menuOpen || !!session.animation || session.state.finished;
  for (const [id, type] of controlGroups)
    document.querySelectorAll(`#${id} button`).forEach(b => {
      b.disabled = locked;
      b.setAttribute('aria-pressed', Number(b.dataset.value) === session[type]);
    });
  $('throttle-label').textContent = controlName('throttle', session.throttle);
  $('steering-label').textContent = controlName('steer', session.steer);
  $('turn').textContent = session.state.finished ? session.turns : session.turns + 1;
  $('lap').textContent = t('dash.lap', { lap: session.state.lap, laps: session.state.laps });
  $('completed').textContent = t('completed', { n: session.turns });
  $('best').textContent = session.best ? t('turnCount', { n: session.best }) : t('record.none');
  const gap = ghostGap();
  $('ghost-gap').hidden = gap === null;
  if (gap !== null) {
    $('ghost-gap').textContent =
      Math.abs(gap) < 0.05
        ? t('ghost.even')
        : t(gap > 0 ? 'ghost.behind' : 'ghost.ahead', { n: Math.abs(gap) });
    $('ghost-gap').dataset.trend = Math.abs(gap) < 0.05 ? 'even' : gap > 0 ? 'behind' : 'ahead';
    $('ghost-gap').title = t('ghost.gapTitle');
  }
  const f = session.forecast,
    second = session.second;
  $('distance').textContent = Math.round(f.distance * 0.3);
  $('next-speed').textContent = kmh(f.state.v);
  $('second-forecast').textContent = second
    ? t('second.result', { speed: kmh(second.state.v), where: secondWhere(second) })
    : t('second.none');
  $('second-forecast').classList.toggle('second-warning', !!(second?.offroad || second?.wall));
  const spinning = Math.abs(session.steer) > 0 && session.state.v > 150;
  $('risk').textContent = t(
    f.wall ? 'risk.wall' : f.offroad ? 'risk.offroad' : spinning ? 'risk.wide' : 'risk.clean'
  );
  document.querySelector('.forecast').classList.toggle('warning', f.wall || f.offroad || spinning);
  $('phase').textContent = t(
    !ready
      ? 'phase.boot'
      : session.state.finished
        ? 'phase.finished'
        : session.animation
          ? 'phase.moving'
          : 'phase.planning'
  );
  $('commit').disabled = locked;
  $('commit-label').textContent = t(
    !ready
      ? 'commit.boot'
      : session.animation
        ? 'commit.moving'
        : session.state.finished
          ? 'commit.finished'
          : 'commit.end'
  );
  $('commit-key').textContent = t('commit.key');
  $('commit-key').hidden = !ready || !!session.animation || session.state.finished;
  $('restart').disabled = !ready || !!session.animation;
  $('hint').textContent = t(
    f.wall
      ? 'hint.wall'
      : f.offroad
        ? 'hint.grass'
        : second?.wall
          ? 'hint.secondWall'
          : second?.offroad
            ? 'hint.secondGrass'
            : 'hint.default'
  );
  const order = R.standings(session.racers);
  $('position').textContent = `${order.findIndex(r => r.id === 'player') + 1} / 4`;
  $('standings').innerHTML = order
    .map(
      r =>
        `<li class="${r.id === 'player' ? 'is-player' : ''}"><span class="racer-swatch" style="background:${r.color}"></span><span>${I18n.racerName(r.id)}</span><small>${r.state.finished ? t('order.finished') : `${Math.max(0, Math.min(99, Math.floor(R.completion(r.state) * 100)))}%`}</small></li>`
    )
    .join('');
  $('race-status').textContent = t(
    session.animation ? 'status.moving' : session.state.finished ? 'status.done' : 'status.planning'
  );
  $('turn-review').hidden = !session.review || !!session.animation;
  if (session.review) {
    $('review-title').textContent = t('review.title', { n: session.review.turn });
    $('review-speed').textContent = T.speedText(session.review);
    $('review-events').innerHTML = session.review.events
      .map(e => `<li class="event-${e.kind}">${T.eventText(e)}</li>`)
      .join('');
  }
  if (view) view.setForecast(session.forecast, session.second, T.rivalCoasts(session.racers));
  if (menuOpen) updateMenu();
}
function commit() {
  if (!ready || menuOpen || session.animation || session.state.finished) return;
  sound.unlock();
  if (!session.commit(() => performance.now())) return;
  contactPlayed = wallPlayed = grassPlayed = false;
  sound.play('turn', session.state.v, session.throttle);
  update();
}
// Place, the exact finish in turns (e.g. 38,7) and whether it is a new record.
function renderFinish() {
  const result = session.result;
  if (!session.state.finished || !result) return;
  const place = result.place;
  $('finish-course').textContent = t('finish.course', {
    course: `${upper(I18n.localize(P.course, 'name'))} · ${upper(raceLength(session.laps, session.turn))}`,
  });
  $('finish-title').textContent =
    place === 1 ? t('finish.win') : t('finish.place', { place: I18n.ordinal(place) });
  $('result-turns').textContent = I18n.formatNumber(result.exactTurns);
  $('result-turns-word').textContent = I18n.plural(result.exactTurns, 'turnWord');
  $('result-record').hidden = !result.newBest;
  const rows = T.finishSummary(session.racers);
  $('finish-standings').hidden = !rows.length;
  $('finish-standings').innerHTML = rows
    .map(
      r =>
        `<li class="${r.id === 'player' ? 'is-player' : ''}"><span class="racer-swatch" style="background:${r.color}"></span><span>${I18n.racerName(r.id)}</span><strong>${r.finished ? t('turnCount', { n: r.exactTurns }) : t('finish.unfinished', { pct: r.completion })}</strong></li>`
    )
    .join('');
  const avg = estimate(P.course.id, session.turn);
  $('result-note').textContent = [
    t(place === 1 ? 'finish.first' : 'finish.gates'),
    t('finish.played', { n: result.turns }),
    ...(result.newBest ? [] : [t('finish.best', { n: session.best })]),
    ...(avg ? [t('finish.benchmark', { n: t('turnCount', { n: avg.median }) })] : []),
  ].join(' ');
}
function finishTurn() {
  if (!session.state.finished) sound.play('done');
  lastRendered = 0;
  update();
  tween($('turn-review'), { opacity: 0, y: 8 }, { opacity: 1, y: 0, ease: 'power2.out' });
  if (session.review.position !== session.review.previousPosition)
    tween($('position'), { scale: 1.2 }, { scale: 1, duration: 0.35, ease: 'back.out(2)' });
  if (session.state.finished && session.result) {
    if (session.result.newBest) {
      saveBest(P.course.id, session.laps, session.turn, session.result.exactTurns);
      saveGhost(session.recording, session.turn);
    }
    renderFinish();
    $('finish').hidden = false;
    syncRaceMusic();
    sound.play('finish');
    tween(
      $('finish'),
      { opacity: 0, scale: 0.94 },
      { opacity: 1, scale: 1, duration: 0.4, ease: 'back.out(1.5)' }
    );
    if (!menuOpen && !$('help-dialog').open) $('again').focus({ preventScroll: true });
  }
}
function updateCamera() {
  $('camera-icon').textContent = session.overview ? '⊙' : '⊞';
  $('camera-label').textContent = t(session.overview ? 'camera.follow' : 'camera.overview');
  $('camera').setAttribute('aria-pressed', session.overview);
}
// Turns behind the best run (negative: ahead), to a tenth, once a turn has been played.
function ghostGap() {
  if (!ghost || !ghostEnabled || session.turns === 0) return null;
  const gap =
    session.state.finished && session.result
      ? G.gapAt(ghost, session.result.exactTurns, 1)
      : G.gapAt(ghost, session.turns, R.completion(session.state));
  return gap === null ? null : Math.round(gap * 10) / 10;
}
// A new race, course or lap count shows the ghost of the record for that course and laps.
function loadGhost() {
  ghost = readGhost();
  view?.setGhost(ghost, ghostEnabled, session);
}
function reset(options = {}) {
  if (!ready || !session.reset(options)) return;
  loadGhost();
  sound.stop();
  syncRaceMusic();
  gsap.killTweensOf($('finish'));
  $('finish').hidden = true;
  $('finish-standings').hidden = true;
  updateCamera();
  view.reset();
  lastRendered = 0;
  update();
  $('speed').textContent = kmh(session.state.v);
  $('speed-bar').style.width = (session.state.v / P.MAX_SPEED) * 100 + '%';
  updateSurface(P.nearest(session.state.x, session.state.y).distance > P.WIDTH / 2);
  drawMini();
}
function camera() {
  if (!ready || menuOpen) return;
  session.overview = !session.overview;
  view.invalidate();
  updateCamera();
}
function updateMenu() {
  const finished = session.state.finished;
  $('menu-start').disabled = !ready;
  $('menu-start-label').textContent = t(
    loadFailed
      ? 'menu.loadFailed'
      : !ready
        ? 'menu.preparing'
        : finished
          ? 'menu.startNew'
          : raceStarted
            ? 'menu.continue'
            : 'menu.start'
  );
  $('menu-new').hidden = !raceStarted || finished;
  $('course-change-note').hidden = !raceStarted || finished;
  for (const button of $('course-selector').querySelectorAll('button')) {
    button.disabled = !ready;
    button.setAttribute('aria-pressed', button.dataset.course === P.course.id);
  }
  $('menu-best').textContent = session.best
    ? t('menu.best', { n: session.best, laps: raceLength(settings.laps, settings.turn) })
    : t('menu.bestNone');
  updateSettings();
  $('menu-status').dataset.state = menuError ? 'error' : ready ? 'ready' : 'loading';
  $('menu-status').textContent = menuError
    ? t(menuError)
    : !ready
      ? t('status.loading')
      : finished
        ? t('status.finished')
        : raceStarted
          ? t('status.paused', { n: session.turns + 1 })
          : t('status.ready');
}
function updateCourse(markerState = session.state) {
  const course = P.course,
    b = P.bounds,
    name = I18n.localize(course, 'name');
  $('track-name').textContent = name;
  $('map-name').textContent = upper(name);
  $('boot-course').textContent = upper(name);
  $('race').setAttribute('aria-label', t('race.canvas', { course: name }));
  $('menu-course-name').textContent = name;
  $('menu-course-description').textContent = I18n.localize(course, 'description');
  $('menu-course-tip').textContent = I18n.localize(course, 'tip');
  $('menu-course-label').textContent = t('course.label', {
    number: course.number,
    kind: upper(I18n.localize(course, 'kind')),
  });
  $('menu-course-number').textContent = course.number;
  $('menu-course-distance').textContent = I18n.formatNumber((P.length * 0.3) / 1000, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  $('menu-track').setAttribute('aria-label', name);
  $('menu-map').setAttribute('aria-label', t('course.map', { name }));
  $('menu-map').setAttribute(
    'viewBox',
    `${b.minX - 40} ${b.minY - 40} ${b.maxX - b.minX + 80} ${b.maxY - b.minY + 80}`
  );
  $('menu-course').setAttribute('d', `M${P.track.map(point => `${point.x},${point.y}`).join(' L')} Z`);
  const start = P.at(0),
    normal = { x: (-Math.sin(start.angle) * P.WIDTH) / 2, y: (Math.cos(start.angle) * P.WIDTH) / 2 };
  menu
    .querySelector('.menu-start-line')
    .setAttribute(
      'd',
      `M${start.x - normal.x} ${start.y - normal.y} L${start.x + normal.x} ${start.y + normal.y}`
    );
  for (const marker of menu.querySelectorAll('.menu-grid-marker,.menu-grid-center')) {
    marker.setAttribute('cx', markerState.x);
    marker.setAttribute('cy', markerState.y);
  }
  menu.style.setProperty('--course-accent', course.theme.accent);
}
async function chooseCourse(id) {
  if (!ready || !menuOpen || id === P.course.id) return;
  const previous = P.course.id,
    previousBest = session.best;
  ready = false;
  menuError = null;
  sound.stop();
  P.setCourse(id);
  const previewGrid = R.grid({ difficulty: settings.difficulty, laps: settings.laps });
  session.best = readBest(id);
  updateCourse(previewGrid[0].state);
  update();
  try {
    await view.setCourse(P, previewGrid);
    session.animation = null;
    session.best = readBest(id);
    raceStarted = false;
    ready = true;
    reset();
    updateCourse();
    view.draw(session, 0.016);
    drawMini();
    try {
      localStorage.setItem('apex-selected-course', id);
    } catch {}
    update();
    sound.unlock();
    sound.play('select');
    if (menuOpen && !$('help-dialog').open && [document.body, menu].includes(document.activeElement))
      $('course-selector').querySelector(`[data-course="${id}"]`).focus({ preventScroll: true });
    updateEstimate();
  } catch (error) {
    console.error('Course loading failed', error);
    P.setCourse(previous);
    session.best = previousBest;
    ready = true;
    menuError = 'status.courseFailed';
    updateCourse();
    update();
  }
}
// Three rows: short courses on top, long ones at the bottom.
const courseSizes = ['short', 'medium', 'long'];
for (const size of courseSizes) {
  const label = document.createElement('span');
  label.className = 'course-row-label';
  label.dataset.size = size;
  label.setAttribute('aria-hidden', 'true');
  $('course-selector').appendChild(label);
  for (const course of P.courses.filter(c => c.size === size)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.course = course.id;
    button.style.setProperty('--course-accent', course.theme.accent);
    button.innerHTML = `<span class="course-number">${course.number}<span class="course-arrow"> ↗</span></span><strong></strong><div class="course-meta"><small></small><span class="course-best" hidden></span></div>`;
    button.onclick = () => chooseCourse(course.id);
    $('course-selector').appendChild(button);
  }
}
// Arrow keys move between the cards: left and right along a row, up to the shorter
// courses and down to the longer ones. Enter or Space chooses.
$('course-selector').addEventListener('keydown', event => {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[event.key];
  if (!step) return;
  const buttons = [...$('course-selector').querySelectorAll('button')],
    index = buttons.indexOf(document.activeElement),
    target = buttons[index + step];
  event.preventDefault();
  if (index >= 0 && target) target.focus();
});
// "Tested by a bot: about 31 turns per lap." and, once the player has a record on
// these settings, the record too.
function estimateNote(id, average) {
  const note = t('course.tested', { average: t('turnCount', { n: average.median }) }),
    best = readBest(id);
  if (!best) return note;
  const result = t(settings.laps === 1 ? 'course.result' : 'course.resultLaps', {
    n: t('turnCount', { n: best }),
    laps: t('lapCount', { n: settings.laps }),
  });
  return `${note} ${result}`;
}
// Names, the average turns per lap at the chosen turn length and the row labels.
function labelCourses() {
  for (const label of $('course-selector').querySelectorAll('.course-row-label'))
    label.textContent = t(`size.${label.dataset.size}`);
  for (const button of $('course-selector').querySelectorAll('button')) {
    const course = P.courses.find(c => c.id === button.dataset.course),
      name = I18n.localize(course, 'name'),
      average = estimate(course.id);
    button.querySelector('strong').textContent = name;
    button.querySelector('small').textContent = average ? t('course.average', { n: average.median }) : '';
    const best = readBest(course.id),
      badge = button.querySelector('.course-best');
    badge.hidden = !best;
    badge.textContent = best ? `★ ${I18n.formatNumber(best)}` : '';
    button.title = average ? estimateNote(course.id, average) : '';
    button.setAttribute(
      'aria-label',
      t(average ? 'course.buttonAverage' : 'course.button', {
        number: course.number,
        name,
        kind: I18n.localize(course, 'kind').toLocaleLowerCase(I18n.locale),
        average: average && t('turnCount', { n: average.median }),
      })
    );
  }
}
// The average for the chosen course and turn length beside the map; the button on the
// number opens a note on where it comes from.
function updateEstimate() {
  const average = estimate(P.course.id);
  $('menu-estimate').hidden = !average;
  if (!average) {
    $('menu-estimate-note').hidden = true;
    return;
  }
  $('menu-estimate-count').textContent = `≈${average.median}`;
  $('menu-estimate-word').textContent = `${I18n.plural(average.median, 'turnWord')} ${t('perLap')}`;
  $('menu-estimate-note').textContent = estimateNote(P.course.id, average);
}
// Difficulty, laps, turn length, ghost, sound and language stay folded under Settings:
// a player picks a track and starts.
$('menu-more').onclick = () => {
  const open = $('menu-settings').hidden;
  $('menu-settings').hidden = !open;
  $('menu-more').setAttribute('aria-expanded', String(open));
  if (open) $('menu-settings').scrollIntoView({ block: 'nearest' });
};
$('menu-estimate').onclick = () => {
  const open = $('menu-estimate-note').hidden;
  $('menu-estimate-note').hidden = !open;
  $('menu-estimate').setAttribute('aria-expanded', String(open));
};
const lapsInWords = n =>
    `laps.words.${n}` in I18n.messages[I18n.language] ? t(`laps.words.${n}`) : t('lapCount', { n }),
  capitalize = text => text.charAt(0).toLocaleUpperCase(I18n.locale) + text.slice(1),
  // "1 lap", or "1 lap, 1.6 s turns" when the turn is not the standard one.
  raceLength = (laps, turn) =>
    turn === P.TUNING.TURN
      ? t('lapCount', { n: laps })
      : t('raceLength', { laps: t('lapCount', { n: laps }), turn: t('turnLength', { n: turn }) });
// Texts that depend on the lap count, difficulty and turn length, and the menu selectors' state.
function updateSettings() {
  const { laps, difficulty, turn } = settings,
    level = t(`difficulty.${difficulty}`).toLocaleLowerCase(I18n.locale);
  $('topbar-field').textContent = t('topbar.field', {
    laps: raceLength(laps, turn),
    difficulty: t('difficulty.summary', { level }),
  });
  $('forecast-duration').textContent = t('forecast.duration', { n: P.TURN });
  for (const element of document.querySelectorAll('[data-i18n-turn]'))
    element.innerHTML = t(element.dataset.i18nTurn, { seconds: P.TURN });
  $('boot-text').textContent = t('boot.text', { laps: capitalize(lapsInWords(laps)) });
  $('menu-eyebrow').textContent = t('menu.eyebrow', { laps: upper(lapsInWords(laps)) });
  $('menu-more-summary').textContent = [
    t(`difficulty.${difficulty}`),
    t('lapCount', { n: laps }),
    t('seconds', { n: turn }),
  ].join(' · ');
  $('menu-laps-count').textContent = laps;
  $('menu-laps-word').textContent = I18n.plural(laps, 'lapWord');
  for (const button of $('difficulty-selector').children) {
    button.disabled = !ready;
    button.setAttribute('aria-pressed', button.dataset.difficulty === difficulty);
  }
  for (const button of $('laps-selector').children) {
    button.disabled = !ready;
    button.setAttribute('aria-pressed', Number(button.dataset.laps) === laps);
    button.setAttribute('aria-label', t('lapCount', { n: Number(button.dataset.laps) }));
  }
  // Each length with the average turns per lap it gives on the chosen course.
  for (const button of $('turn-selector').children) {
    const value = Number(button.dataset.turn),
      average = estimate(P.course.id, value),
      seconds = document.createElement('span');
    button.disabled = !ready;
    button.setAttribute('aria-pressed', value === turn);
    seconds.textContent = t('seconds', { n: value });
    button.replaceChildren(seconds);
    if (average) {
      const turns = document.createElement('small');
      turns.textContent = `≈${average.median}`;
      button.append(turns);
    }
    button.setAttribute(
      'aria-label',
      average
        ? t('turnOption', {
            seconds: t('seconds', { n: value }),
            average: t('turnCount', { n: average.median }),
          })
        : t('turnLength', { n: value })
    );
  }
  labelCourses();
  updateEstimate();
}
// Like a course change, a new difficulty, lap count or turn length discards the current race.
function chooseSetting(name, value) {
  if (!ready || !menuOpen || settings[name] === value) return;
  settings[name] = value;
  try {
    localStorage.setItem(settingKeys[name], String(value));
  } catch {}
  menuError = null;
  session.animation = null;
  raceStarted = false;
  reset({
    difficulty: settings.difficulty,
    laps: settings.laps,
    turn: settings.turn,
    best: readBest(P.course.id),
  });
  drawMini();
  update();
  updateMenu();
  sound.unlock();
  sound.play('select');
}
for (const button of $('difficulty-selector').children)
  button.onclick = () => chooseSetting('difficulty', button.dataset.difficulty);
for (const button of $('laps-selector').children)
  button.onclick = () => chooseSetting('laps', Number(button.dataset.laps));
for (const button of $('turn-selector').children)
  button.onclick = () => chooseSetting('turn', Number(button.dataset.turn));
function openMenu() {
  if (menuOpen) return;
  menuPausedAt = performance.now();
  menuOpen = true;
  sound.stop();
  gameChrome.forEach(element => {
    element.inert = true;
  });
  document.body.classList.add('menu-active');
  update();
  menu.showModal();
}
function startFromMenu(restart = false) {
  if (!ready) return;
  menuError = null;
  // A new race discards the paused turn; continuing keeps its remaining time.
  if (restart || session.state.finished) {
    session.animation = null;
    reset();
  }
  const now = performance.now();
  if (session.animation) session.animation.start += now - menuPausedAt;
  menuOpen = false;
  raceStarted = true;
  menu.close();
  document.body.classList.remove('menu-active');
  gameChrome.forEach(element => {
    element.inert = false;
  });
  lastRendered = now;
  view.invalidate();
  update();
  sound.unlock();
  syncRaceMusic();
  sound.play('select');
  (session.animation ? $('menu-toggle') : $('commit')).focus({ preventScroll: true });
}
function syncRaceMusic() {
  sound.setMusicPlaying(
    raceStarted && !menuOpen && !session.state.finished && !$('help-dialog').open && !document.hidden
  );
}
function updateSound() {
  const action = t(sound.enabled ? 'sound.turnOff' : 'sound.turnOn');
  $('sound').setAttribute('aria-pressed', sound.enabled);
  $('sound').title = action;
  $('sound').setAttribute('aria-label', action);
  $('menu-sound').setAttribute('aria-pressed', sound.enabled);
  $('menu-sound-state').textContent = t(sound.enabled ? 'menu.soundOn' : 'menu.soundOff');
  $('menu-music').disabled = !sound.enabled;
  const musicOn = sound.enabled && sound.musicEnabled;
  $('menu-music').setAttribute('aria-pressed', musicOn);
  $('menu-music-state').textContent = t(musicOn ? 'menu.soundOn' : 'menu.soundOff');
}
function updateGhost() {
  $('menu-ghost').setAttribute('aria-pressed', ghostEnabled);
  $('menu-ghost-state').textContent = t(ghostEnabled ? 'menu.soundOn' : 'menu.soundOff');
}
function toggleGhost() {
  ghostEnabled = !ghostEnabled;
  try {
    localStorage.setItem(ghostEnabledKey, String(ghostEnabled));
  } catch {}
  updateGhost();
  if (view) {
    view.setGhost(ghost, ghostEnabled, session);
    drawMini();
  }
  update();
  sound.unlock();
  sound.play('select');
}
function toggleSound() {
  sound.toggle();
  try {
    localStorage.setItem('apex-sound-enabled', String(sound.enabled));
  } catch {}
  updateSound();
  syncRaceMusic();
  if (sound.enabled) sound.play('select');
}
function updateSurface(offroad = surfaceOffroad) {
  surfaceOffroad = offroad;
  $('surface').textContent = t(offroad ? 'surface.offroad' : 'surface.asphalt');
  $('surface-dot').style.background = offroad ? '#efb36a' : '#c5f46b';
}
function renderBootError() {
  $('boot').innerHTML =
    `<span class="eyebrow">${t('boot.failed')}</span><p>${t('boot.failedText')}</p><button class="primary" id="retry">${t('boot.retry')}</button>`;
  $('retry').onclick = () => location.reload();
}
/** Re-render every visible string in the current language; safe to call at any time. */
function applyLanguage() {
  document.documentElement.lang = I18n.language;
  document.title = t('title');
  for (const element of document.querySelectorAll('[data-i18n]'))
    element.textContent = t(
      element.dataset.i18n,
      element.dataset.i18nN === undefined ? {} : { n: Number(element.dataset.i18nN) }
    );
  for (const element of document.querySelectorAll('[data-i18n-html]'))
    element.innerHTML = t(element.dataset.i18nHtml);
  for (const element of document.querySelectorAll('[data-i18n-attr]'))
    for (const pair of element.dataset.i18nAttr.split(';')) {
      const [attribute, key] = pair.split(':').map(part => part.trim());
      element.setAttribute(attribute, t(key));
    }
  for (const button of $('menu-language').querySelectorAll('button'))
    button.setAttribute('aria-pressed', button.dataset.language === I18n.language);
  labelControls();
  labelCourses();
  updateCourse();
  updateSound();
  updateGhost();
  updateCamera();
  updateSurface();
  updateSettings();
  renderFinish();
  if (loadFailed) renderBootError();
  view?.updateLabels();
  update();
  updateMenu();
}
function chooseLanguage(language) {
  if (language === I18n.language || !I18n.setLanguage(language)) return;
  try {
    localStorage.setItem(languageKey, language);
  } catch {}
  applyLanguage();
  sound.unlock();
  sound.play('select');
}
for (const button of $('menu-language').querySelectorAll('button'))
  button.onclick = () => chooseLanguage(button.dataset.language);
$('commit').onclick = commit;
$('restart').onclick = $('again').onclick = () => reset();
$('camera').onclick = event => {
  camera();
  if (event.detail > 0) event.currentTarget.blur();
};
$('sound').onclick = event => {
  toggleSound();
  if (event.detail > 0) event.currentTarget.blur();
};
$('menu-sound').onclick = toggleSound;
$('menu-music').onclick = () => {
  sound.musicEnabled = !sound.musicEnabled;
  try {
    localStorage.setItem('apex-music-enabled', String(sound.musicEnabled));
  } catch {}
  updateSound();
  syncRaceMusic();
};
$('menu-ghost').onclick = toggleGhost;
$('menu-toggle').onclick = openMenu;
$('menu-start').onclick = () => startFromMenu();
$('menu-new').onclick = () => startFromMenu(true);
$('menu-retry').onclick = () => location.reload();
$('finish-menu').onclick = openMenu;
menu.addEventListener('cancel', event => {
  event.preventDefault();
  if (raceStarted) startFromMenu();
});
menu.addEventListener('keydown', event => {
  if (event.key !== 'Tab') return;
  // Buttons in the folded settings are not reachable.
  const buttons = [...menu.querySelectorAll('button:not([disabled])')].filter(
      button => button.getClientRects().length
    ),
    first = buttons[0],
    last = buttons.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
$('help').onclick = $('menu-help').onclick = () => {
  helpPausedAt = performance.now();
  $('help-dialog').showModal();
  sound.stop();
};
$('close-help').onclick = () => $('help-dialog').close();
$('help-dialog').addEventListener('close', () => {
  if (!menuOpen) {
    const now = performance.now();
    if (session.animation) session.animation.start += now - helpPausedAt;
    lastRendered = now;
  }
  syncRaceMusic();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sound.stop();
  else syncRaceMusic();
});
$('lets-race').onclick = () => {
  $('help-dialog').close();
  if (menuOpen) startFromMenu();
};
document.addEventListener('keydown', e => {
  if (
    menuOpen ||
    $('help-dialog').open ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.target?.matches?.('input,textarea,select,[contenteditable=true]')
  )
    return;
  if (e.key === 'Escape') {
    e.preventDefault();
    openMenu();
    return;
  }
  const focusedButton = e.target?.closest?.('button');
  if (e.key === ' ' && focusedButton && !e.target.closest('#throttle, #steering')) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  if (e.repeat) return;
  const key = e.key.toLowerCase(),
    latin = /^[a-z]$/.test(key);
  if (key === 'arrowup' || key === 'w' || (!latin && e.code === 'KeyW'))
    select('throttle', Math.min(2, session.throttle + 1));
  else if (key === 'arrowdown' || key === 's' || (!latin && e.code === 'KeyS'))
    select('throttle', Math.max(-2, session.throttle - 1));
  else if (key === 'arrowleft' || key === 'a' || (!latin && e.code === 'KeyA'))
    select('steer', Math.max(-2, session.steer - 1));
  else if (key === 'arrowright' || key === 'd' || (!latin && e.code === 'KeyD'))
    select('steer', Math.min(2, session.steer + 1));
  else if (key === ' ') commit();
  else if (key === 'r' || (!latin && e.code === 'KeyR')) reset();
  else if (key === 'm' || (!latin && e.code === 'KeyM')) camera();
});
// The HTML menu is visible before modules load; modal mode adds focus trapping.
menu.close();
menu.showModal();

const mini = $('minimap'),
  mc = mini.getContext('2d');
function drawMini() {
  const b = P.bounds,
    scale = Math.min(162 / (b.maxX - b.minX), 132 / (b.maxY - b.minY));
  mc.clearRect(0, 0, 180, 150);
  mc.save();
  mc.translate((180 - (b.maxX - b.minX) * scale) / 2, (150 - (b.maxY - b.minY) * scale) / 2);
  mc.scale(scale, scale);
  mc.translate(-b.minX, -b.minY);
  mc.lineJoin = 'round';
  mc.beginPath();
  P.track.forEach((p, i) => (i ? mc.lineTo(p.x, p.y) : mc.moveTo(p.x, p.y)));
  mc.closePath();
  mc.lineWidth = 37;
  mc.strokeStyle = P.course.theme.accent;
  mc.stroke();
  mc.lineWidth = 20;
  mc.strokeStyle = '#293a35';
  mc.stroke();
  // Next checkpoint gate on the minimap.
  const gate = P.gateAhead(session.state);
  if (gate) {
    const nx = -Math.sin(gate.angle) * 28,
      ny = Math.cos(gate.angle) * 28;
    mc.lineWidth = 10;
    mc.strokeStyle = '#c5f46b';
    mc.beginPath();
    mc.moveTo(gate.x - nx, gate.y - ny);
    mc.lineTo(gate.x + nx, gate.y + ny);
    mc.stroke();
  }
  // The best-run ghost: a hollow ring under the cars, fainter once it has stopped.
  const g = view?.ghostAt(session);
  if (g) {
    mc.globalAlpha = g.done ? 0.45 : 0.95;
    mc.lineWidth = 13;
    mc.strokeStyle = '#a8ecff';
    mc.beginPath();
    mc.arc(g.x, g.y, 36, 0, Math.PI * 2);
    mc.stroke();
    mc.globalAlpha = 1;
  }
  session.racers.forEach((r, i) => {
    const s = session.visuals[i];
    mc.fillStyle = r.color;
    mc.beginPath();
    mc.arc(s.x, s.y, i ? 19 : 25, 0, Math.PI * 2);
    mc.fill();
    if (!i) {
      mc.lineWidth = 6;
      mc.strokeStyle = '#e4f3ef';
      mc.stroke();
    }
  });
  mc.restore();
  $('progress').textContent =
    (session.state.finished
      ? 100
      : Math.max(0, Math.min(99, Math.floor(R.completion(session.state) * 100)))) + '%';
}
function frame(now) {
  requestAnimationFrame(frame);
  if (menuOpen || $('help-dialog').open) {
    lastRendered = now;
    return;
  }
  const delta = Math.min(0.06, (now - lastRendered) / 1000 || 0.016),
    anim = session.animation,
    turned = session.advance(now),
    events = anim?.events?.[0];
  if (events) {
    if (events.contact && !contactPlayed) {
      sound.play('contact');
      contactPlayed = true;
    }
    if (events.wall && !wallPlayed) {
      sound.play('wall');
      wallPlayed = true;
    }
    if (events.offroad && !grassPlayed) {
      sound.play('grass');
      grassPlayed = true;
    }
  }
  if (turned) finishTurn();
  const moving = !!session.animation,
    s = session.visuals[0];
  if (!view.needsDraw(session) || (!moving && now - lastRendered < 32)) return;
  lastRendered = now;
  const result = view.draw(session, delta);
  $('turn-review').dataset.side = result.playerScreenX < view.width * 0.55 ? 'right' : 'left';
  $('speed').textContent = kmh(s.v);
  $('speed-bar').style.width = (s.v / P.MAX_SPEED) * 100 + '%';
  updateSurface(P.nearest(s.x, s.y).distance > P.WIDTH / 2);
  drawMini();
}
applyLanguage();
try {
  [view] = await Promise.all([RaceRenderer.create($('race'), P, session.racers), initializePhysics()]);
  loadGhost();
  view.draw(session, 0.016);
  drawMini();
  ready = true;
  update();
  $('boot').hidden = true;
  if (menuOpen && !$('help-dialog').open) $('menu-start').focus({ preventScroll: true });
  requestAnimationFrame(frame);
  window.Apex = {
    getState: () => ({
      ...session.state,
      course: P.course.id,
      turns: session.turns,
      throttle: session.throttle,
      steer: session.steer,
      animating: !!session.animation,
      overview: session.overview,
      best: session.best,
      difficulty: session.difficulty,
      result: session.result,
      menuOpen,
      language: I18n.language,
    }),
    getCourses: () => P.courses.map(c => ({ id: c.id, name: c.name, best: readBest(c.id) })),
    getForecast: () => structuredClone(session.forecast),
    getSecondForecast: () => structuredClone(session.second),
    getReview: () => structuredClone(session.review),
    getRacers: () => structuredClone(session.racers),
    getVisuals: () => structuredClone(session.visuals),
    getStandings: () => R.standings(session.racers).map(r => r.id),
    // The best-run ghost: switch, loaded track size, whether the car is drawn, where, and the gap.
    getGhost: () => {
      const at = view.ghostAt(session);
      return {
        enabled: ghostEnabled,
        loaded: !!ghost,
        turns: ghost?.turns ?? 0,
        exactTurns: ghost?.exactTurns ?? null,
        points: ghost?.points.length ?? 0,
        visible: view.ghostVisible,
        position: at && { x: at.x, y: at.y, heading: at.heading, done: at.done },
        gap: ghostGap(),
      };
    },
    getDiagnostics: () => ({
      ready,
      renderer: view.stats,
      physics: { ...physicsStats },
      audio: sound.stats,
      ui: { library: 'GSAP', version: gsap.version, tweens: tweenCount },
    }),
  };
  window.render_game_to_text = () =>
    JSON.stringify({
      course: P.course.name,
      language: I18n.language,
      difficulty: session.difficulty,
      lap: session.state.lap,
      laps: session.state.laps,
      turnLength: P.TURN,
      phase: menuOpen
        ? 'menu'
        : session.animation
          ? 'moving'
          : session.state.finished
            ? 'finished'
            : 'planning',
      turn: session.turns + 1,
      speed: kmh(session.state.v),
      throttle: session.throttle,
      steer: session.steer,
      place: R.standings(session.racers).findIndex(r => r.id === 'player') + 1,
      review: session.review,
      integrations: window.Apex.getDiagnostics(),
    });
} catch (error) {
  console.error('Race initialization failed', error);
  loadFailed = true;
  menuError = 'status.loadFailed';
  $('menu-retry').hidden = false;
  updateMenu();
  renderBootError();
}
