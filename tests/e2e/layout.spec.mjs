import { test, expect, openGame, startRace, waitForTurnEnd } from './fixtures.mjs';

const viewports = [
  { width: 1280, height: 800, mobile: false },
  { width: 1440, height: 900, mobile: false },
  { width: 390, height: 844, mobile: true },
];

// Bounding boxes of the selectors, in CSS pixels relative to the viewport.
const boxes = (page, selectors) =>
  page.evaluate(
    list =>
      Object.fromEntries(
        list.map(selector => {
          const { left, top, right, bottom } = document.querySelector(selector).getBoundingClientRect();
          return [selector, { left, top, right, bottom }];
        })
      ),
    selectors
  );
const pageSize = page =>
  page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    width: innerWidth,
    height: innerHeight,
  }));
const inside = (inner, outer) =>
  inner.left >= outer.left - 1 &&
  inner.top >= outer.top - 1 &&
  inner.right <= outer.right + 1 &&
  inner.bottom <= outer.bottom + 1;
// Overlays drawn on top of the 3D view; each must stay inside it.
const overlays = ['.track-hud', '.race-order', '.view-tools', '.surface-pill', '.map-box', '.legend'];

for (const { width, height, mobile } of viewports)
  test.describe(`${width}×${height}`, () => {
    test.use({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });

    test('menu and race panels fit the screen', async ({ page }) => {
      await openGame(page);
      let size = await pageSize(page);
      expect(size.scrollWidth, 'no horizontal page scroll in the menu').toBeLessThanOrEqual(width);
      for (const selector of [
        '#menu-start',
        '#course-selector',
        '#difficulty-selector',
        '#laps-selector',
        '#menu-language',
      ])
        await expect(page.locator(selector), `${selector} is visible without scrolling`).toBeInViewport({
          ratio: 1,
        });
      const shell = (await boxes(page, ['.menu-shell']))['.menu-shell'];
      expect(shell.left).toBeGreaterThanOrEqual(0);
      expect(shell.right).toBeLessThanOrEqual(width);
      if (!mobile) {
        expect(shell.bottom, 'the desktop menu needs no scrolling').toBeLessThanOrEqual(height);
        await expect(page.locator('.menu-track')).toBeInViewport({ ratio: 1 });
      }

      await startRace(page);
      size = await pageSize(page);
      expect(size.scrollWidth, 'no horizontal page scroll in the race').toBeLessThanOrEqual(width);
      const box = await boxes(page, ['.topbar', '.race-view', '.dashboard', '#phase', ...overlays]);
      for (const selector of overlays)
        expect(inside(box[selector], box['.race-view']), `${selector} stays inside the race view`).toBe(true);
      expect(box['.race-view'].top).toBeGreaterThanOrEqual(box['.topbar'].bottom - 1);
      expect(box['#phase'].top).toBeGreaterThanOrEqual(box['.topbar'].bottom);

      if (!mobile) {
        // Desktop: the dashboard is a column right of the race view and everything fits.
        expect(size.scrollHeight, 'no vertical page scroll on desktop').toBeLessThanOrEqual(height);
        expect(box['.dashboard'].left, 'dashboard does not overlap the race view').toBeGreaterThanOrEqual(
          box['.race-view'].right - 1
        );
        expect(box['.race-view'].right - box['.race-view'].left).toBeGreaterThan(width / 2);
        for (const selector of ['.race-view', '.dashboard', '#commit', '#restart'])
          await expect(page.locator(selector), `${selector} fits without scrolling`).toBeInViewport({
            ratio: 1,
          });
      } else {
        // Phone: the race view spans the width and the dashboard follows below it.
        expect(box['.race-view'].left).toBeLessThanOrEqual(0);
        expect(box['.race-view'].right).toBeGreaterThanOrEqual(width);
        expect(box['.dashboard'].top, 'dashboard sits below the race view').toBeGreaterThanOrEqual(
          box['.race-view'].bottom - 1
        );
        await expect(page.locator('.race-view')).toBeInViewport({ ratio: 1 });
        // The commit button is reachable by scrolling and works with touch.
        await page.locator('#commit').scrollIntoViewIfNeeded();
        await expect(page.locator('#commit')).toBeInViewport({ ratio: 1 });
        await page.locator('#commit').tap();
        await waitForTurnEnd(page);
        await expect(page.locator('#turn')).toHaveText('2');
        const review = (await boxes(page, ['#turn-review']))['#turn-review'];
        expect(review.left).toBeGreaterThanOrEqual(0);
        expect(review.right).toBeLessThanOrEqual(width);
      }
      await test.info().attach(`race ${width}×${height}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
