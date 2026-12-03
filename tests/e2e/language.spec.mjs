import {
  test,
  expect,
  CYRILLIC,
  openGame,
  openSettings,
  waitForReady,
  startRace,
  gameState,
  waitForTurnEnd,
} from './fixtures.mjs';

const languageButton = (page, language) => page.locator(`#menu-language [data-language="${language}"]`);

test('switching RU ↔ EN re-renders the interface and persists across reloads', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#menu-start-label')).toHaveText('Start race');
  await expect(languageButton(page, 'en')).toHaveAttribute('aria-pressed', 'true');

  await openSettings(page);
  await languageButton(page, 'ru').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(languageButton(page, 'ru')).toHaveAttribute('aria-pressed', 'true');
  await expect(languageButton(page, 'en')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#menu-start-label')).toHaveText('Начать гонку');
  await expect(page.locator('[data-difficulty="hard"]')).toHaveText('Сложная');
  await expect(page).toHaveTitle('Next Apex — пошаговая гонка');

  await page.reload();
  await waitForReady(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.locator('#menu-start-label')).toHaveText('Начать гонку');
  expect(await gameState(page)).toMatchObject({ language: 'ru' });

  // Play one turn in Russian, then switch to English mid-race from the menu.
  await startRace(page);
  await expect(page.locator('#commit-label')).toHaveText('Конец хода');
  await page.locator('#commit').click();
  await waitForTurnEnd(page);
  await expect(page.locator('#review-title')).toHaveText('ИТОГ ХОДА 1');
  await page.keyboard.press('Escape');
  await expect(page.locator('#main-menu')).toBeVisible();
  await expect(page.locator('#menu-start-label')).toHaveText('Продолжить гонку');
  await openSettings(page);
  await languageButton(page, 'en').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#menu-start-label')).toHaveText('Continue race');
  await startRace(page);

  // The race HUD, including the recap of the turn played in Russian, is now English.
  const samples = {
    '#phase': 'PLANNING',
    '#commit-label': 'End turn',
    '#turn': '2',
    '#lap': 'LAP 1 / 1',
    '#review-title': 'TURN 1 RECAP',
    '#track-name': 'Forest Ring',
    '#race-status': '3 bots · shared turn',
  };
  for (const [selector, text] of Object.entries(samples))
    await expect(page.locator(selector)).toHaveText(text);
  for (const selector of [
    '#hint',
    '#risk',
    '#throttle-label',
    '#steering-label',
    '#surface',
    '#topbar-field',
  ])
    await expect(page.locator(selector)).not.toHaveText(CYRILLIC);
  await expect(page.locator('#review-speed')).toHaveText(/km\/h$/);
  await expect(page.locator('#standings')).toContainText('You');
  await expect(page.locator('#throttle button[data-value="2"]')).toHaveAttribute(
    'aria-label',
    'Accelerate hard'
  );

  const visibleText = await page.locator('#game-header, #game-content').allInnerTexts();
  expect(visibleText.join('\n')).not.toMatch(CYRILLIC);
  const labels = await page.evaluate(() =>
    [...document.querySelectorAll(':is(#game-header, #game-content) :is([aria-label], [title])')].map(
      element => `${element.getAttribute('aria-label') ?? ''} ${element.getAttribute('title') ?? ''}`
    )
  );
  expect(labels.join('\n')).not.toMatch(CYRILLIC);

  await page.reload();
  await waitForReady(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#menu-start-label')).toHaveText('Start race');
});
