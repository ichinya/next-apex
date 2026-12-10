# Next Apex

[Play on itch.io](https://ichi-nya.itch.io/next-apex)

Next Apex is a turn-based racing game with momentum, played in the browser. Each turn you
pick throttle or brake and a steering angle, and the track shows the exact forecast of where
your car will end up. When you end the turn, all four cars move simultaneously for 1.2 seconds
of simulated time (or 1.6 or 2 seconds, set in the menu), and the speed you carry decides what
the next turn allows.

- Nine tracks in three rows of the menu: short (Birch Sprint, Sand Quarry, Red Canyon), medium
  (Forest Ring, Golden Arc, Stone Serpentine) and long (Alpine Pass, Steppe Highway, Twilight
  Marathon). Arrow keys move between the cards, up to the shorter rows and down to the longer.
- Every track shows its average turns per lap for the chosen turn length, from bot
  simulations (see below); click the number beside the map for where it comes from.
- The menu is a track and Start: difficulty, laps, turn length, the ghost, sound and language
  fold out under Settings.
- Three bot opponents on Easy, Normal or Hard; races of 1 or 3 laps.
- Turns of 1.2, 1.6 or 2 seconds: longer turns mean fewer turns per lap but coarser control.
  Records and ghosts are kept separately for each turn length.
- Physical guardrails and car-to-car contacts; grass slows you down.
- Records in exact turns: the moment you cross the line, to a tenth of a turn.
- A best-run ghost replays your record line on the same track and lap count.
- Russian and English interface.

## Controls

| Key   | Action                    |
| ----- | ------------------------- |
| ↑ / ↓ | Throttle / brake          |
| ← / → | Steering                  |
| Space | End the turn              |
| M     | Toggle the track overview |
| R     | Restart the race          |
| Esc   | Open the menu             |

Every control is also a button on screen, so the game works with a mouse or touch.

## Development

Requires Node.js 24.

```sh
npm ci                 # install dependencies
npm run dev            # development server with hot reload
npm test               # unit tests (node)
npm run test:e2e       # browser tests (Playwright, Chromium)
npm run lint           # ESLint
npm run format         # Prettier (npm run format:check only checks)
npm run build          # production build in dist/
npm run fastest        # fastest line per course and turn length (see below)
npm run drivers        # spread of simulated drivers per course and turn length
npm run estimates      # regenerate the average turns per lap shown in the menu
```

To release a version, set it in `package.json` (`npm version 1.2.0 --no-git-tag-version`) and
push to `main`. Once CI passes, it tags the commit `v1.2.0` and publishes the HTML5 build to
itch.io with that version; a `v*` tag pushed by hand publishes too. Publishing needs the
`BUTLER_API_KEY` repository secret.

Before the first `npm run test:e2e`, install the browser with `npx playwright install chromium`.
The browser tests build the game into `output/e2e-dist`, serve it on `127.0.0.1:4319`
(override with `E2E_PORT`) and render WebGL in software, so no GPU is needed.

### Fastest line

`tools/fastest-line.cjs` searches for the fastest single-car line on a course: a beam search
over the 25 commands of every turn with the game's own physics. It reports the turns and exact
time of the best finish, guardrail and grass use, and how forgiving the line is: how many of
the 25 commands stay off the rails at each of its turns. With `--bots` it also drives the bots
alone from the same grid slot for comparison. Each course and turn length runs in its own
worker thread.

```sh
npm run fastest -- --courses forest,birch --turns 1.2,1.6,2 --beam 300 --bots --json output/fastest.json
```

`--clean` forbids any guardrail contact, which shows whether riding the rails is faster than
driving; `--laps 3` searches a three-lap race.

`tools/drivers.cjs` (`npm run drivers`) adds the other end of the range: a cautious driver
that holds 60 km/h, never touches a rail and always keeps a safe next turn, and many random
drivers that pick a safe command at random each turn (`--tops 25,3`: among all safe commands,
or among the three that get farthest), limited to twice the cautious driver's turns. It reports
the fastest, cautious and random turns (median and spread) with the bots for comparison.

```sh
npm run drivers -- --courses forest,birch --turns 1,1.2,1.6,2 --runs 100 --json output/drivers.json
```

The same file has a weighted player model, `weightedDriver`: each turn it considers every
command that makes progress, stays off the rails and leaves a safe second turn, and picks one at
random weighted by how far it gets together with the best second turn. Its skill (the spread of
the weights) is calibrated so that its median on Forest Ring matches a real player's 33 turns.

### Average turns per lap

`tools/estimates.cjs` (`npm run estimates`) writes `src/estimates.js`: for every course and
turn length, the median turns per lap of the weighted player (`--runs`, 150 by default) and
the fastest line found. The menu shows the median as the average on the cards,
the turn-length buttons and beside the map. Rerun it after changing a course, the physics or the
bots; it takes several minutes and uses a worker thread per course and turn length.

## Project structure

- `index.html`: page markup for the menu, race view, dashboard and dialogs.
- `src/main.mjs`: entry point; wires the interface, keyboard, menu, settings and frame loop,
  and exposes `window.Apex` for tests.
- `src/session.js`: one race against three bots: turns, animation timing, results and records.
- `src/physics.js`: the deterministic car simulation and track geometry used by both forecasts
  and executed turns.
- `src/race.js`: bot drivers, the simultaneous turn simulation and standings. On turns longer
  than the standard one the bots also try the following turn before they choose.
- `src/planning.js`: forecast and turn-recap calculations for the dashboard.
- `src/rapier.mjs`: the Rapier 2D world that resolves contacts between cars.
- `src/courses.js`: track layouts, colour themes and their texts, grouped by size.
- `src/estimates.js`: generated average turns per lap for the menu (`npm run estimates`).
- `src/ghost.js`: recording and storing the best-run ghost.
- `src/i18n.js`: Russian and English texts, plurals and number formats.
- `src/renderer.mjs`: the Three.js scene, camera, forecast lines and post-processing.
- `src/scenery.mjs`: road, guardrails, forest and the car models.
- `src/kerbs.mjs`: kerb geometry along the bends.
- `src/effects.mjs`: dust and spark particles (three.quarks).
- `src/sound.mjs`: engine, surface and interface sounds (ZzFX). Music plays during
  the race and can be switched off separately in Settings. The original loop,
  `assets/audio/coasting.mp3`, can be regenerated with `node tools/score.cjs` and ffmpeg.
- `src/style.css`, `src/menu.css`: race and menu styles.
- `tests/*.cjs`: node unit tests; `tests/e2e/`: Playwright browser tests.
- `tools/fastest-line.cjs`, `tools/drivers.cjs`, `tools/estimates.cjs`: the fastest-line
  search, the spread of drivers and the menu's averages, for rating courses and turn lengths.
- `public/assets/`: the rally car model and renders; `assets/src/forest-rally.py` is the
  Blender script that generates the model.

## На русском

Next Apex — пошаговая гонка с инерцией. Каждый ход вы выбираете газ или тормоз и поворот руля,
видите точный прогноз траектории, а затем все четыре машины одновременно едут 1,2 секунды
(или 1,6 и 2 секунды — длина хода выбирается в меню). В игре девять трасс в три ряда: короткие,
средние и длинные; у каждой указано среднее число ходов на круг по симуляциям ботов. Боты трёх
уровней сложности, заезды на 1 или 3 круга, рекорды в точных ходах и призрак лучшего заезда;
интерфейс доступен на русском и английском. `npm run fastest` ищет самую быструю траекторию на
трассе для заданной длины хода, `npm run estimates` пересчитывает средние числа ходов для меню.

## Licenses

- The original source code, tests, build scripts, and Blender model-generation
  script are licensed under the [MIT License](LICENSE).
- The original rally car model and its two renders are licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  See [LICENSE-ASSETS.md](LICENSE-ASSETS.md) for the exact files and suggested credit.
- Development references are not part of this repository: `references/` was removed from
  git and is ignored. Third-party components and materials retain their respective terms.
