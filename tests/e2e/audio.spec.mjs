import {
  test,
  expect,
  openGame,
  openSettings,
  startRace,
  waitForReady,
  waitForTurnEnd,
} from './fixtures.mjs';

test('race music follows pause and mute, and can be turned off while keeping effects', async ({ page }) => {
  await openGame(page);
  const music = page.locator('#race-music');
  const position = () => music.evaluate(el => el.currentTime);
  await expect(music).toHaveJSProperty('paused', true);
  await startRace(page);
  await expect.poll(position).toBeGreaterThan(0.1);
  await expect(music).toHaveJSProperty('loop', true);

  await page.locator('#help').click();
  await expect(music).toHaveJSProperty('paused', true);
  const atHelp = await position();
  await page.locator('#close-help').click();
  await expect.poll(position).toBeGreaterThan(atHelp);
  await page.locator('#sound').click();
  await expect(music).toHaveJSProperty('paused', true);
  await page.locator('#sound').click();
  await expect(music).toHaveJSProperty('paused', false);

  await page.locator('#menu-toggle').click();
  await expect(music).toHaveJSProperty('paused', true);
  await openSettings(page);
  await page.locator('#menu-music').click();
  await page.reload();
  await waitForReady(page);
  await openSettings(page);
  await expect(page.locator('#menu-music')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#menu-sound')).toHaveAttribute('aria-pressed', 'true');
  await startRace(page);
  await expect(music).toHaveJSProperty('paused', true);
  const cues = () => page.evaluate(() => window.Apex.getDiagnostics().audio.cuesPlayed);
  const before = await cues();
  await page.locator('#commit').click();
  await waitForTurnEnd(page);
  expect(await cues()).toBeGreaterThanOrEqual(before + 2);
});
