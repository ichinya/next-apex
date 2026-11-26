# Next Apex

[Play on itch.io](https://ichi-nya.itch.io/next-apex)

Next Apex is a turn-based racing game with momentum, played in the browser. Each turn you
pick throttle or brake and a steering angle, and the track shows the exact forecast of where
your car will end up. When you end the turn, all four cars move simultaneously for 1.2 seconds
of simulated time, and the speed you carry decides what the next turn allows.

- Three tracks: Forest Ring, Golden Arc and Stone Serpentine.
- Three bot opponents on Easy, Normal or Hard; races of 1 or 3 laps.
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
```

Before the first `npm run test:e2e`, install the browser with `npx playwright install chromium`.
The browser tests build the game into `output/e2e-dist`, serve it on `127.0.0.1:4319`
(override with `E2E_PORT`) and render WebGL in software, so no GPU is needed.

## Project structure

- `index.html`: page markup for the menu, race view, dashboard and dialogs.
- `src/main.mjs`: entry point; wires the interface, keyboard, menu, settings and frame loop,
  and exposes `window.Apex` for tests.
- `src/session.js`: one race against three bots: turns, animation timing, results and records.
- `src/physics.js`: the deterministic car simulation and track geometry used by both forecasts
  and executed turns.
- `src/race.js`: bot drivers, the simultaneous turn simulation and standings.
- `src/planning.js`: forecast and turn-recap calculations for the dashboard.
- `src/rapier.mjs`: the Rapier 2D world that resolves contacts between cars.
- `src/courses.js`: track layouts, colour themes and their texts.
- `src/ghost.js`: recording and storing the best-run ghost.
- `src/i18n.js`: Russian and English texts, plurals and number formats.
- `src/renderer.mjs`: the Three.js scene, camera, forecast lines and post-processing.
- `src/scenery.mjs`: road, guardrails, forest and the car models.
- `src/kerbs.mjs`: kerb geometry along the bends.
- `src/effects.mjs`: dust and spark particles (three.quarks).
- `src/sound.mjs`: sound cues (ZzFX).
- `src/style.css`, `src/menu.css`: race and menu styles.
- `tests/*.cjs`: node unit tests; `tests/e2e/`: Playwright browser tests.
- `public/assets/`: the rally car model and renders; `assets/src/forest-rally.py` is the
  Blender script that generates the model.

## На русском

Next Apex — пошаговая гонка с инерцией. Каждый ход вы выбираете газ или тормоз и поворот руля,
видите точный прогноз траектории, а затем все четыре машины одновременно едут 1,2 секунды.
В игре три трассы, боты трёх уровней сложности, заезды на 1 или 3 круга, рекорды в точных
ходах и призрак лучшего заезда; интерфейс доступен на русском и английском.

## Licenses

- The original source code, tests, build scripts, and Blender model-generation
  script are licensed under the [MIT License](LICENSE).
- The original rally car model and its two renders are licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  See [LICENSE-ASSETS.md](LICENSE-ASSETS.md) for the exact files and suggested credit.
- Development references are not part of this repository: `references/` was removed from
  git and is ignored. Third-party components and materials retain their respective terms.
