import { test, expect, waitForReady } from './fixtures.mjs';

test('boots into the main menu and unlocks Start once ready', async ({ page }) => {
  // Records the Start button before the game modules finish loading.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      window.__startDisabledAtLoad = document.getElementById('menu-start').disabled;
    });
  });
  await page.goto('/');
  await expect(page.locator('#main-menu')).toBeVisible();
  expect(await page.evaluate(() => window.__startDisabledAtLoad)).toBe(true);

  await waitForReady(page);
  const start = page.locator('#menu-start');
  await expect(start).toBeEnabled();
  await expect(start).toBeFocused();
  await expect(page.locator('#menu-start-label')).toHaveText('Start race');
  await expect(page.locator('#menu-status')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#boot')).toBeHidden();
  // The game chrome stays inert behind the modal menu.
  await expect(page.locator('#game-content')).toHaveJSProperty('inert', true);

  // Three tracks, the first one selected by default.
  const courses = page.locator('#course-selector button');
  await expect(courses).toHaveCount(3);
  await expect(courses.first()).toHaveAttribute('aria-pressed', 'true');

  const diagnostics = await page.evaluate(() => window.Apex.getDiagnostics());
  expect(diagnostics).toMatchObject({
    ready: true,
    renderer: { engine: 'Three.js', cars: 4 },
    physics: { engine: 'Rapier 2D' },
  });
  expect(diagnostics.renderer.frames).toBeGreaterThan(0);

  const text = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
  expect(text).toMatchObject({ phase: 'menu', turn: 1, language: 'en', laps: 1, difficulty: 'normal' });
});
