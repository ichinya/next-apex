// Interface text: plural forms, number formats and complete translations in every language.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  I18n = require('../src/i18n.js'),
  courses = require('../src/courses.js');
const { t, plural, ordinal, formatNumber, messages, languages } = I18n;
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
const texts = value => (typeof value === 'object' ? Object.values(value) : [value]);

assert.deepEqual(languages, ['ru', 'en']);
assert.equal(I18n.setLanguage('de'), false, 'Unknown languages are rejected');

// Russian: 1 ход, 2 хода, 5 ходов; fractions take «хода».
I18n.setLanguage('ru');
assert.equal(I18n.language, 'ru');
const russian = {
  1: 'ход',
  2: 'хода',
  5: 'ходов',
  11: 'ходов',
  21: 'ход',
  22: 'хода',
  44: 'хода',
  43.6: 'хода',
};
for (const [n, form] of Object.entries(russian)) assert.equal(plural(Number(n), 'turnWord'), form, `ru ${n}`);
assert.equal(plural(0, 'turnWord'), 'ходов');
assert.equal(plural(12, { one: 'a', few: 'b', many: 'c', other: 'd' }), 'c', 'Inline forms work too');
assert.equal(t('turnCount', { n: 44 }), '44 хода', 'The «44 ходов» bug stays fixed');
assert.equal(t('turnCount', { n: 43.6 }), '43,6 хода');
assert.equal(t('turnCount', { n: 1 }), '1 ход');
assert.equal(t('menu.best', { n: 25, laps: t('lapCount', { n: 3 }) }), 'Рекорд на 3 круга — 25 ходов.');
assert.equal(t('menu.best', { n: 38.7, laps: t('lapCount', { n: 1 }) }), 'Рекорд на 1 круг — 38,7 хода.');
assert.deepEqual(
  [1, 2, 3, 5, 21].map(n => t('lapCount', { n })),
  ['1 круг', '2 круга', '3 круга', '5 кругов', '21 круг']
);
assert.equal(t('dash.lap', { lap: 2, laps: 3 }), 'КРУГ 2 / 3');
assert.equal(
  t('topbar.field', {
    laps: t('lapCount', { n: 3 }),
    difficulty: t('difficulty.summary', { level: 'средняя' }),
  }),
  'Ты и 3 соперника · 3 круга · сложность: средняя'
);
assert.equal(t('finish.played', { n: 39 }), 'Сыграно 39 ходов.');
assert.equal(`${formatNumber(38.7)} ${plural(38.7, 'turnWord')}`, '38,7 хода', 'Exact finish in turns');
assert.equal(t('completed', { n: 1 }), 'Сделан 1 ход');
assert.equal(t('completed', { n: 3 }), 'Сделано 3 хода');
assert.equal(t('completed', { n: 0 }), 'Сделано 0 ходов');
assert.equal(formatNumber(43.6), '43,6', 'Russian uses a decimal comma');
assert.equal(formatNumber(1.3, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), '1,3');
assert.equal(ordinal(3), '3-е');
// Gap to the best-run ghost: behind (+) or ahead (−), one decimal.
assert.equal(t('ghost.behind', { n: 1.2 }), '+1,2 хода');
assert.equal(t('ghost.ahead', { n: 0.8 }), '−0,8 хода');
assert.equal(t('ghost.behind', { n: 5 }), '+5 ходов');
assert.equal(t('ghost.ahead', { n: 1 }), '−1 ход');
assert.equal(t('finish.place', { place: ordinal(2) }), '2-е место из 4');
assert.equal(I18n.racerName('player'), 'Ты');
assert.equal(I18n.racerName('ember'), 'Искра');
assert.equal(I18n.racerName('mint'), 'Вектор');
assert.equal(I18n.racerName('violet'), 'Тень');

// English: one turn, everything else turns.
assert.equal(I18n.setLanguage('en'), true);
assert.equal(I18n.language, 'en');
for (const [n, form] of [
  [1, 'turn'],
  [0, 'turns'],
  [2, 'turns'],
  [21, 'turns'],
  [1.5, 'turns'],
])
  assert.equal(plural(n, 'turnWord'), form, `en ${n}`);
assert.equal(t('turnCount', { n: 44 }), '44 turns');
assert.equal(t('turnCount', { n: 1 }), '1 turn');
assert.equal(t('turnCount', { n: 43.6 }), '43.6 turns');
assert.equal(formatNumber(43.6), '43.6');
assert.deepEqual(
  [1, 3].map(n => t('lapCount', { n })),
  ['1 lap', '3 laps']
);
assert.equal(t('dash.lap', { lap: 2, laps: 3 }), 'LAP 2 / 3');
assert.equal(t('menu.best', { n: 38.7, laps: t('lapCount', { n: 3 }) }), 'Record for 3 laps: 38.7 turns.');
assert.equal(t('finish.played', { n: 1 }), '1 turn played.');
assert.equal(t('ghost.behind', { n: 1.2 }), '+1.2 turns');
assert.equal(t('ghost.ahead', { n: 1 }), '−1 turn');
assert.equal(t('ghost.label'), 'Best');
assert.deepEqual(
  ['easy', 'normal', 'hard'].map(level => t(`difficulty.${level}`)),
  ['Easy', 'Normal', 'Hard']
);
assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal), [
  '1st',
  '2nd',
  '3rd',
  '4th',
  '11th',
  '12th',
  '13th',
  '21st',
  '22nd',
  '23rd',
  '101st',
  '111th',
]);
assert.equal(t('finish.place', { place: ordinal(3) }), '3rd place out of 4');
assert.deepEqual(['player', 'ember', 'mint', 'violet'].map(I18n.racerName), [
  'You',
  'Spark',
  'Vector',
  'Shade',
]);

// Interpolation.
assert.equal(t('review.title', { n: 7 }), 'TURN 7 RECAP');
assert.equal(t('course.label', { number: '02', kind: 'FAST' }), 'TRACK 02 · FAST');
assert.equal(t('second.result', { speed: 120, where: 'on grass' }), '120 km/h · on grass');
assert.equal(t('status.paused'), 'Race paused · turn {n}.', 'Missing parameters stay visible');
assert.equal(t('no.such.key'), 'no.such.key', 'Unknown keys fall back to the key');

// Language detection: saved choice, then a Russian browser, otherwise English.
assert.equal(I18n.detectLanguage(null, 'ru-RU'), 'ru');
assert.equal(I18n.detectLanguage(null, 'RU'), 'ru');
assert.equal(I18n.detectLanguage(null, 'en-GB'), 'en');
assert.equal(I18n.detectLanguage(null, 'de-DE'), 'en');
assert.equal(I18n.detectLanguage(null, undefined), 'en');
assert.equal(I18n.detectLanguage('en', 'ru-RU'), 'en');
assert.equal(I18n.detectLanguage('ru', 'en-US'), 'ru');
assert.equal(I18n.detectLanguage('xx', 'ru'), 'ru');

// Every key exists in every language with the same shape and the same parameters.
const keys = Object.keys(messages.ru);
for (const language of languages) {
  const locale = { ru: 'ru-RU', en: 'en-US' }[language];
  assert.deepEqual(Object.keys(messages[language]).sort(), [...keys].sort(), `${language}: same keys as ru`);
  for (const key of keys) {
    const value = messages[language][key],
      base = messages.ru[key];
    assert.equal(typeof value, typeof base, `${language}.${key}: same type`);
    for (const text of texts(value)) assert.ok(text.trim().length, `${language}.${key}: not empty`);
    assert.deepEqual(
      [...new Set(texts(value).flatMap(placeholders))].sort(),
      [...new Set(texts(base).flatMap(placeholders))].sort(),
      `${language}.${key}: same parameters`
    );
    if (typeof value === 'object') {
      const type = key === 'ordinal' ? 'ordinal' : 'cardinal',
        categories = new Intl.PluralRules(locale, { type }).resolvedOptions().pluralCategories;
      for (const category of categories)
        assert.ok(value[category] !== undefined, `${language}.${key}: has the "${category}" form`);
    }
  }
}

// Every key referenced by the page and the UI code exists.
const html = fs.readFileSync('index.html', 'utf8'),
  main = fs.readFileSync('src/main.mjs', 'utf8') + fs.readFileSync('src/planning.js', 'utf8'),
  namespaces = new Set(keys.filter(k => k.includes('.')).map(k => k.split('.')[0]));
const used = new Set([
  ...[...html.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)].map(m => m[1]),
  ...[...html.matchAll(/data-i18n-attr="([^"]+)"/g)].flatMap(m =>
    m[1].split(';').map(pair => pair.split(':')[1].trim())
  ),
  ...[...main.matchAll(/'([a-z]+\.[A-Za-z0-9]+)'/g)]
    .map(m => m[1])
    .filter(k => namespaces.has(k.split('.')[0])),
  ...[...main.matchAll(/\b(?:t|plural)\((?:[^()']*,\s*)?'([^']+)'/g)].map(m => m[1]),
]);
for (const key of used) assert.ok(key in messages.ru, `Used key exists: ${key}`);
for (let i = 0; i < 5; i++)
  for (const type of ['throttle', 'steer']) assert.ok(`${type}.${i}` in messages.ru);
for (const id of [...fs.readFileSync('src/race.js', 'utf8').matchAll(/id: '(\w+)'/g)].map(m => m[1]))
  assert.ok(`racer.${id}` in messages.ru, `Racer ${id} has a display name`);
// Keys built from data: difficulties from the race module and review event kinds.
for (const level of ['easy', 'normal', 'hard']) assert.ok(`difficulty.${level}` in messages.ru);
for (const kind of ['gain', 'lost', 'contact', 'wall', 'grass', 'clean', 'finish'])
  assert.ok(`review.${kind}` in messages.ru, `Review event ${kind} has a text`);
for (const kind of ['contact', 'wall']) assert.ok(`review.${kind}NoLoss` in messages.ru);

// Courses keep Russian at the top level and carry an English variant of every visible field.
for (const course of courses) {
  for (const field of ['name', 'kind', 'description', 'tip']) {
    assert.ok(course.en?.[field], `${course.id}: English ${field}`);
    I18n.setLanguage('en');
    assert.equal(I18n.localize(course, field), course.en[field]);
    I18n.setLanguage('ru');
    assert.equal(I18n.localize(course, field), course[field]);
  }
}
assert.deepEqual(
  courses.map(c => c.en.name),
  [
    'Birch Sprint',
    'Sand Quarry',
    'Red Canyon',
    'Forest Ring',
    'Golden Arc',
    'Stone Serpentine',
    'Alpine Pass',
    'Steppe Highway',
    'Twilight Marathon',
  ]
);
// Turn lengths use the decimal separator of the language.
assert.equal(t('turnLength', { n: 1.6 }), 'ход 1,6 с');
assert.equal(
  t('raceLength', { laps: t('lapCount', { n: 3 }), turn: t('turnLength', { n: 2 }) }),
  '3 круга, ход 2 с'
);
console.log(
  `PASS: i18n — ${keys.length} keys in ${languages.join('/')}, ${used.size} used keys, plural and number formats`
);
