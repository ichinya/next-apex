import { test, expect, openGame, startRace, gameState, waitForTurnEnd } from './fixtures.mjs';

test('a keyboard turn: throttle up, Space commits, cars move, recap shows', async ({ page }) => {
  await openGame(page);
  await startRace(page);
  await expect(page.locator('#turn')).toHaveText('1');
  await expect(page.locator('#phase')).toHaveText('PLANNING');
  await expect(page.locator('#commit')).toBeEnabled();
  await expect(page.locator('#turn-review')).toBeHidden();
  await expect(page.locator('#standings li')).toHaveCount(4);
  const before = await gameState(page);
  expect(before).toMatchObject({ throttle: 1, steer: 0, turns: 0, animating: false });
  const forecastBefore = await page.evaluate(() => window.Apex.getForecast().state.v);

  // Keyboard shortcuts work from anywhere on the page, not only on a focused button.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('ArrowUp');
  expect(await gameState(page)).toMatchObject({ throttle: 2 });
  await expect(page.locator('#throttle button[data-value="2"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#throttle button[data-value="1"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#throttle-label')).toHaveText('Accelerate hard');
  const forecast = await page.evaluate(() => window.Apex.getForecast().state);
  expect(forecast.v).toBeGreaterThan(forecastBefore);

  // Watch the turn from inside the page so a slow software-rendered frame cannot hide it.
  await page.evaluate(() => {
    const seen = (window.__turn = { phases: [], lockedWhileMoving: null });
    new MutationObserver(() => {
      const phase = document.getElementById('phase').textContent;
      seen.phases.push(phase);
      if (phase === 'TURN IN PROGRESS' && seen.lockedWhileMoving === null)
        seen.lockedWhileMoving =
          document.getElementById('commit').disabled &&
          [...document.querySelectorAll('#throttle button, #steering button')].every(b => b.disabled);
    }).observe(document.getElementById('phase'), { childList: true, characterData: true, subtree: true });
  });
  const framesBefore = await page.evaluate(() => window.Apex.getDiagnostics().renderer.frames);
  await page.keyboard.press(' ');
  await waitForTurnEnd(page);

  const seen = await page.evaluate(() => window.__turn);
  expect(seen.phases).toContain('TURN IN PROGRESS');
  expect(seen.phases.at(-1)).toBe('PLANNING');
  expect(seen.lockedWhileMoving, 'controls are locked while the cars move').toBe(true);
  const framesAfter = await page.evaluate(() => window.Apex.getDiagnostics().renderer.frames);
  expect(framesAfter - framesBefore, 'the move is animated over several frames').toBeGreaterThanOrEqual(2);

  const after = await gameState(page);
  expect(after).toMatchObject({ turns: 1, animating: false, finished: false });
  expect(after.elapsed).toBeCloseTo(1.2, 6);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(1);
  const review = await page.evaluate(() => window.Apex.getReview());
  // The forecast is exact unless another car touched ours during the turn.
  if (!review.events.some(event => event.kind === 'contact'))
    expect({ x: after.x, y: after.y, v: after.v }).toEqual({ x: forecast.x, y: forecast.y, v: forecast.v });

  await expect(page.locator('#turn')).toHaveText('2');
  await expect(page.locator('#completed')).toHaveText('1 turn taken');
  await expect(page.locator('#turn-review')).toBeVisible();
  await expect(page.locator('#review-title')).toHaveText('TURN 1 RECAP');
  await expect(page.locator('#review-speed')).toHaveText(/^\d+ → \d+ km\/h$/);
  await expect(page.locator('#review-events li')).toHaveCount(review.events.length);
  expect(review.events.length).toBeGreaterThan(0);
  await expect(page.locator('#commit')).toBeEnabled();
  await expect(page.locator('#position')).toHaveText(/^[1-4] \/ 4$/);

  // Clicking a control button leaves Space working to end the turn, and WASD + Cyrillic layout hotkeys work.
  await page.locator('#steering button[data-value="1"]').click();
  await page.keyboard.press('d');
  expect(await gameState(page)).toMatchObject({ steer: 2 });
  await page.locator('#throttle button[data-value="1"]').click();
  await page.keyboard.press(' ');
  await waitForTurnEnd(page);
  expect(await gameState(page)).toMatchObject({ turns: 2, animating: false });

  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ь', code: 'KeyM', bubbles: true }));
  });
  expect(await gameState(page)).toMatchObject({ overview: true });
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'к', code: 'KeyR', bubbles: true }));
  });
  expect(await gameState(page)).toMatchObject({ turns: 0, overview: false });
});
