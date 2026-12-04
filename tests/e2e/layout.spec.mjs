import { test, expect, openGame, openSettings, startRace, waitForTurnEnd } from './fixtures.mjs';

// 390×664 is the visible area of an iPhone in Safari; 844×390 is a phone held sideways.
const viewports = [
  { width: 1280, height: 800, mobile: false },
  { width: 1440, height: 900, mobile: false },
  { width: 390, height: 844, mobile: true },
  { width: 390, height: 664, mobile: true },
  { width: 844, height: 390, mobile: true },
];

// Bounding boxes of the selectors, in CSS pixels relative to the viewport. Elements
// that are not rendered (display: none) are reported as null.
const boxes = (page, selectors) =>
  page.evaluate(
    list =>
      Object.fromEntries(
        list.map(selector => {
          const element = document.querySelector(selector);
          if (!element.getClientRects().length) return [selector, null];
          const { left, top, right, bottom } = element.getBoundingClientRect();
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
// Overlays drawn on top of the 3D view; each one that is shown must stay inside it.
const overlays = ['.track-hud', '.race-order', '.view-tools', '.surface-pill', '.map-box', '.legend'];

for (const { width, height, mobile } of viewports)
  test.describe(`${width}×${height}`, () => {
    test.use({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
    const portraitPhone = width <= 650;

    test('menu and race panels fit the screen', async ({ page }) => {
      await openGame(page);
      let size = await pageSize(page);
      expect(size.scrollWidth, 'no horizontal page scroll in the menu').toBeLessThanOrEqual(width);
      await expect(page.locator('#menu-start'), 'Start is visible without scrolling').toBeInViewport({
        ratio: 1,
      });
      const shell = (await boxes(page, ['.menu-shell']))['.menu-shell'];
      expect(shell.left).toBeGreaterThanOrEqual(0);
      expect(shell.right).toBeLessThanOrEqual(width);
      if (!mobile) {
        for (const selector of ['#course-selector', '#menu-more', '#menu-help'])
          await expect(page.locator(selector), `${selector} is visible without scrolling`).toBeInViewport({
            ratio: 1,
          });
        expect(shell.bottom, 'the desktop menu needs no scrolling').toBeLessThanOrEqual(height);
        await expect(page.locator('.menu-track')).toBeInViewport({ ratio: 1 });
      }
      // Unfolded, the settings scroll into view whole.
      await openSettings(page);
      await expect(page.locator('#menu-settings')).toBeInViewport({ ratio: 1 });
      size = await pageSize(page);
      expect(size.scrollWidth, 'no horizontal page scroll with the settings open').toBeLessThanOrEqual(width);

      await startRace(page);
      // Inside the itch.io frame on iOS the page itself cannot scroll, so the race
      // screen has to fit the viewport exactly on every device.
      size = await pageSize(page);
      expect(size.scrollWidth, 'no horizontal page scroll in the race').toBeLessThanOrEqual(width);
      expect(size.scrollHeight, 'no vertical page scroll in the race').toBeLessThanOrEqual(height);
      const box = await boxes(page, ['.topbar', '.race-view', '.dashboard', ...overlays]);
      for (const selector of overlays)
        if (box[selector])
          expect(inside(box[selector], box['.race-view']), `${selector} stays inside the race view`).toBe(
            true
          );
      expect(box['.race-view'].top).toBeGreaterThanOrEqual(box['.topbar'].bottom - 1);
      expect(box['.dashboard'].top).toBeGreaterThanOrEqual(box['.topbar'].bottom - 1);
      for (const selector of ['.race-view', '#commit', '#throttle', '#steering'])
        await expect(page.locator(selector), `${selector} fits without scrolling`).toBeInViewport({
          ratio: 1,
        });

      if (portraitPhone) {
        // Phone: the race view spans the width and the dashboard follows below it.
        expect(box['.race-view'].left).toBeLessThanOrEqual(0);
        expect(box['.race-view'].right).toBeGreaterThanOrEqual(width);
        expect(box['.race-view'].bottom - box['.race-view'].top).toBeGreaterThanOrEqual(170);
        expect(box['.dashboard'].top, 'dashboard sits below the race view').toBeGreaterThanOrEqual(
          box['.race-view'].bottom - 1
        );
      } else {
        // Wider screens: the dashboard is a column right of the race view.
        expect(box['.dashboard'].left, 'dashboard does not overlap the race view').toBeGreaterThanOrEqual(
          box['.race-view'].right - 1
        );
        expect(box['.race-view'].right - box['.race-view'].left).toBeGreaterThan(width / 2);
        if (!mobile) await expect(page.locator('#restart')).toBeInViewport({ ratio: 1 });
      }

      // End turn works straight away, without scrolling first.
      const commit = page.locator('#commit');
      if (mobile) await commit.tap();
      else await commit.click();
      await waitForTurnEnd(page);
      await expect(page.locator('#turn')).toHaveText('2');
      const review = (await boxes(page, ['#turn-review']))['#turn-review'];
      expect(review.left).toBeGreaterThanOrEqual(0);
      expect(review.right).toBeLessThanOrEqual(width);
      const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      for (const selector of ['.race-order', '.surface-pill', '.map-box', '.view-tools'])
        if (box[selector])
          expect(overlap(review, box[selector]), `#turn-review does not overlap ${selector}`).toBe(false);

      // The finish panel, with its buttons, fits the screen too.
      await page.evaluate(() => {
        document.getElementById('finish').hidden = false;
      });
      for (const selector of ['#finish', '#again', '#finish-menu'])
        await expect(page.locator(selector), `${selector} fits the screen`).toBeInViewport({ ratio: 1 });
      await page.evaluate(() => {
        document.getElementById('finish').hidden = true;
      });

      await test.info().attach(`race ${width}×${height}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
