import { test, expect, openGame, waitForReady, startRace, gameState } from './fixtures.mjs';

async function expectPressed(page, group, attribute, selected) {
  for (const button of await page.locator(`#${group} button`).all())
    await expect(button).toHaveAttribute(
      'aria-pressed',
      String((await button.getAttribute(attribute)) === selected)
    );
}

test('difficulty and lap buttons toggle, persist, and configure the race', async ({ page }) => {
  await openGame(page);
  await expectPressed(page, 'difficulty-selector', 'data-difficulty', 'normal');
  await expectPressed(page, 'laps-selector', 'data-laps', '1');
  await expect(page.locator('#topbar-field')).toHaveText('You vs 3 rivals · 1 lap · normal difficulty');

  await page.locator('[data-difficulty="hard"]').click();
  await expectPressed(page, 'difficulty-selector', 'data-difficulty', 'hard');
  await page.locator('[data-difficulty="easy"]').click();
  await expectPressed(page, 'difficulty-selector', 'data-difficulty', 'easy');
  await page.locator('#laps-selector [data-laps="3"]').click();
  await expectPressed(page, 'laps-selector', 'data-laps', '3');
  await expect(page.locator('#menu-laps-count')).toHaveText('3');
  await expect(page.locator('#menu-laps-word')).toHaveText('laps');
  await expect(page.locator('#menu-eyebrow')).toContainText('THREE LAPS');
  await expect(page.locator('#topbar-field')).toHaveText('You vs 3 rivals · 3 laps · easy difficulty');
  expect(await page.evaluate(() => [localStorage['apex-difficulty'], localStorage['apex-laps']])).toEqual([
    'easy',
    '3',
  ]);

  await page.reload();
  await waitForReady(page);
  await expectPressed(page, 'difficulty-selector', 'data-difficulty', 'easy');
  await expectPressed(page, 'laps-selector', 'data-laps', '3');

  await startRace(page);
  expect(await gameState(page)).toMatchObject({ difficulty: 'easy', laps: 3, lap: 1, turns: 0 });
  await expect(page.locator('#lap')).toHaveText('LAP 1 / 3');
  await expect(page.locator('#lap')).toBeVisible();
});
