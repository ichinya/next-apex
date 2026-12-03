import {
  test,
  expect,
  openGame,
  openSettings,
  waitForReady,
  startRace,
  gameState,
  waitForTurnEnd,
} from './fixtures.mjs';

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

  // The settings are folded under one toggle that sums them up.
  await expect(page.locator('#menu-settings')).toBeHidden();
  await expect(page.locator('#menu-more')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#menu-more-summary')).toHaveText('Normal · 1 lap · 1.2 s');
  await openSettings(page);
  await expect(page.locator('#menu-more')).toHaveAttribute('aria-expanded', 'true');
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
  await expect(page.locator('#menu-more-summary')).toHaveText('Easy · 3 laps · 1.2 s');
  await page.locator('#menu-more').click();
  await expect(page.locator('#menu-settings')).toBeHidden();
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

test('turn length is a setting with its own records', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('apex-best-v2-forest-1', '30');
    }
  });
  await openGame(page);
  await openSettings(page);
  await expectPressed(page, 'turn-selector', 'data-turn', '1.2');
  // Each turn length shows the average turns per lap simulated for the course, and
  // the cards show the averages for the chosen length.
  const average = await page.evaluate(() => window.RaceEstimates.courses.forest);
  await expect(page.locator('#turn-selector button span')).toHaveText(['1.2 s', '1.6 s', '2 s']);
  await expect(page.locator('#turn-selector button small')).toHaveText(
    ['1.2', '1.6', '2'].map(turn => `≈${average[turn].median}`)
  );
  const forest = page.locator('#course-selector [data-course="forest"] small');
  await expect(forest).toHaveText(`≈${average['1.2'].median} turns`);
  await expect(page.locator('#menu-best')).toContainText('30 turns');
  // The short note on the average adds the player's record on these settings.
  await expect(page.locator('#course-selector [data-course="forest"]')).toHaveAttribute(
    'title',
    `Tested by a bot: about ${average['1.2'].median} turns per lap. Your result: 30 turns.`
  );
  await expect(page.locator('#course-selector [data-course="birch"]')).toHaveAttribute(
    'title',
    /^Tested by a bot: about \d+ turns per lap\.$/
  );

  await page.locator('#turn-selector [data-turn="2"]').click();
  await expectPressed(page, 'turn-selector', 'data-turn', '2');
  expect(await page.evaluate(() => localStorage['apex-turn'])).toBe('2');
  await expect(page.locator('#topbar-field')).toHaveText(
    'You vs 3 rivals · 1 lap, 2 s turns · normal difficulty'
  );
  await expect(forest).toHaveText(`≈${average['2'].median} turns`);
  await expect(page.locator('#menu-estimate-count')).toHaveText(`≈${average['2'].median}`);
  // The number beside the map opens a note on where it comes from.
  await expect(page.locator('#menu-estimate-note')).toBeHidden();
  await page.locator('#menu-estimate').click();
  await expect(page.locator('#menu-estimate')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#menu-estimate-note')).toBeVisible();
  // The 1.2 s record does not count for 2 s turns, so the note has the average only.
  await expect(page.locator('#menu-estimate-note')).toHaveText(
    `Tested by a bot: about ${average['2'].median} turns per lap.`
  );
  // Arrow keys move between the rows: up to the shorter courses, down to the longer.
  await page.locator('#course-selector [data-course="forest"]').focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#course-selector [data-course="birch"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#course-selector [data-course="steppe"]')).toBeFocused();
  // Records of the standard turn do not count for longer turns.
  await expect(page.locator('#menu-best')).toHaveText('Your first race starts here.');

  await page.reload();
  await waitForReady(page);
  await expectPressed(page, 'turn-selector', 'data-turn', '2');
  await startRace(page);
  await expect(page.locator('#forecast-duration')).toHaveText('2 s');
  await page.locator('#commit').click();
  await waitForTurnEnd(page);
  await expect(page.locator('#turn')).toHaveText('2');
  expect(await page.evaluate(() => JSON.parse(window.render_game_to_text()).turnLength)).toBe(2);
});
