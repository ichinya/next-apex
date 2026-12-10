import {
  test,
  expect,
  openGame,
  waitForReady,
  startRace,
  gameState,
  waitForTurnEnd,
  commitBotMove,
} from './fixtures.mjs';

const MAX_TURNS = 150;

// One software-rendered frame per turn is the main cost here, so a smaller desktop
// canvas keeps the race quick. Screen sizes are covered by layout.spec.mjs.
test.use({ viewport: { width: 960, height: 600 } });

test('a full race finishes with a place, exact turns and a saved record', async ({ page }) => {
  test.setTimeout(180_000);
  // A paused fake clock lets each 1.2 s turn complete in a single rendered frame
  // instead of animating in real time (software WebGL renders slowly).
  await page.clock.install({ time: new Date('2026-01-01T10:00:00Z') });
  await openGame(page);
  await page.clock.pauseAt(new Date('2026-01-01T12:00:00Z'));
  await startRace(page);

  let turns = 0;
  while (!(await gameState(page)).finished) {
    expect(turns, `the race finishes within ${MAX_TURNS} turns`).toBeLessThan(MAX_TURNS);
    await commitBotMove(page);
    await page.clock.fastForward(1300);
    await waitForTurnEnd(page);
    turns++;
  }

  const state = await gameState(page);
  expect(state.turns).toBe(turns);
  expect(state.result).toMatchObject({ turns, newBest: true });
  const { place, exactTurns } = state.result;
  expect(place).toBeGreaterThanOrEqual(1);
  expect(place).toBeLessThanOrEqual(4);
  // Exact turns: the moment the line was crossed, to one decimal. A crossing in the
  // first twentieth of the last turn rounds down to the turns before it.
  expect(exactTurns).toBeGreaterThanOrEqual(turns - 1);
  expect(exactTurns).toBeLessThanOrEqual(turns);
  expect(Math.round(exactTurns * 10)).toBeCloseTo(exactTurns * 10, 6);
  await test.info().attach('result', {
    body: JSON.stringify(state.result, null, 2),
    contentType: 'application/json',
  });

  // The clock is still paused, so the finished scene is not re-rendered between checks.
  await expect(page.locator('#finish')).toBeVisible();
  await expect(page.locator('#finish-course')).toHaveText('FINISH · FOREST RING · 1 LAP');
  await expect(page.locator('#finish-title')).toHaveText(
    place === 1 ? 'Victory!' : new RegExp(`^${place}(st|nd|rd|th) place out of 4$`)
  );
  await expect(page.locator('#result-turns')).toHaveText(String(exactTurns));
  await expect(page.locator('#result-turns-word')).toHaveText('turns');
  await expect(page.locator('#result-record')).toBeVisible();
  await expect(page.locator('#finish-standings')).toBeVisible();
  await expect(page.locator('#finish-standings li')).toHaveCount(4);
  await expect(page.locator('#result-note')).toContainText(`${turns} turns played.`);
  await expect(page.locator('#result-note')).toContainText('Bot average:');
  await expect(page.locator('#phase')).toHaveText('RACE FINISHED');
  await expect(page.locator('#race-music')).toHaveJSProperty('paused', true);
  await expect(page.locator('#commit')).toBeDisabled();
  await expect(page.locator('#best')).toHaveText(`${exactTurns} turns`);

  // The record is stored per course and lap count, and shown in the menu.
  expect(await page.evaluate(() => localStorage.getItem('apex-best-v2-forest-1'))).toBe(String(exactTurns));
  // Let time flow again before interacting, as a player would.
  await page.clock.resume();
  await page.locator('#finish-menu').click();
  await expect(page.locator('#main-menu')).toBeVisible();
  await expect(page.locator('#menu-start-label')).toHaveText('Start a new race');
  await expect(page.locator('#menu-best')).toHaveText(`Record for 1 lap: ${exactTurns} turns.`);

  await page.reload();
  await waitForReady(page);
  const forest = (await page.evaluate(() => window.Apex.getCourses())).find(course => course.id === 'forest');
  expect(forest.best).toBe(exactTurns);
  expect(await gameState(page)).toMatchObject({ best: exactTurns, turns: 0, finished: false });
});
