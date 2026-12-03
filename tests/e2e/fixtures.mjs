import { test as base, expect } from '@playwright/test';

/**
 * `test` with an automatic check: a test fails if the page throws, logs a console
 * error, or a request fails. WebGL driver warnings from software rendering are
 * console warnings and are ignored.
 */
export const test = base.extend({
  pageProblems: [
    async ({ page }, use) => {
      const problems = [];
      page.on('pageerror', error => problems.push(`page error: ${error.message}`));
      page.on('console', message => {
        if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
      });
      page.on('response', response => {
        if (response.status() >= 400) problems.push(`HTTP ${response.status()}: ${response.url()}`);
      });
      page.on('requestfailed', request => {
        const reason = request.failure()?.errorText ?? '';
        // Reloads abort requests that are still in flight; that is not an error.
        if (!reason.includes('ERR_ABORTED')) problems.push(`request failed: ${request.url()} ${reason}`);
      });
      await use(problems);
      expect(problems, 'page errors, console errors and failed requests').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const CYRILLIC = /[\u0400-\u04FF]/;

/** Waits until the renderer, physics and assets are loaded (the menu Start button unlocks). */
export async function waitForReady(page) {
  await page.waitForFunction(() => window.Apex?.getDiagnostics().ready === true, null, {
    timeout: 60_000,
  });
}

export async function openGame(page) {
  await page.goto('/');
  await waitForReady(page);
}

/** Unfolds the menu's settings (difficulty, laps, turn length, ghost, sound, language). */
export async function openSettings(page) {
  const toggle = page.locator('#menu-more');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(page.locator('#menu-settings')).toBeVisible();
}

/** Starts (or continues) the race from the main menu. */
export async function startRace(page) {
  await page.locator('#menu-start').click();
  await expect(page.locator('#main-menu')).toBeHidden();
  expect(await gameState(page)).toMatchObject({ menuOpen: false });
}

export const gameState = page => page.evaluate(() => window.Apex.getState());

export async function waitForTurnEnd(page, timeout = 30_000) {
  await page.waitForFunction(() => !window.Apex.getState().animating, null, { timeout });
}

/**
 * Plays one turn with the bots' own driving logic (Race.choose) for the player's
 * car: selects the chosen throttle and steering buttons and ends the turn.
 * Returns the chosen action.
 */
export function commitBotMove(page) {
  return page.evaluate(() => {
    const racers = window.Apex.getRacers(),
      action = window.Race.choose(racers[0], racers);
    document.querySelector(`#throttle button[data-value="${action.throttle}"]`).click();
    document.querySelector(`#steering button[data-value="${action.steer}"]`).click();
    document.getElementById('commit').click();
    return action;
  });
}
