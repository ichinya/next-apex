import { test, expect, openGame, startRace, gameState, waitForTurnEnd } from './fixtures.mjs';

// A smoke test, not a benchmark: WebGL is software-rendered here, so there are no
// frame-rate thresholds. It only catches a render loop that stops or freezes the page.
const TURNS = 3,
  STALL_MS = 5_000;

const rendererStats = page => page.evaluate(() => window.Apex.getDiagnostics().renderer);

test('turns render animation frames without multi-second stalls', async ({ page }) => {
  await openGame(page);
  const boot = await rendererStats(page);
  expect(boot.frames, 'the scene is drawn once loaded').toBeGreaterThan(0);
  expect(boot.drawCalls).toBeGreaterThan(0);
  expect(boot.triangles).toBeGreaterThan(0);
  await startRace(page);

  // Gaps between animation frames and long main-thread tasks, recorded in the page.
  await page.evaluate(() => {
    const monitor = (window.__monitor = { gaps: [], longTasks: [], last: 0, running: true });
    const tick = now => {
      if (monitor.last) monitor.gaps.push(now - monitor.last);
      monitor.last = now;
      if (monitor.running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) monitor.longTasks.push(entry.duration);
    }).observe({ type: 'longtask' });
  });

  const turns = [];
  for (let turn = 1; turn <= TURNS; turn++) {
    const framesBefore = (await rendererStats(page)).frames,
      started = Date.now();
    await page.locator('#commit').click();
    await waitForTurnEnd(page);
    const frames = (await rendererStats(page)).frames - framesBefore;
    turns.push({ turn, frames, wallMs: Date.now() - started });
    expect(frames, `turn ${turn} is animated over several frames`).toBeGreaterThanOrEqual(2);
    await expect(page.locator('#turn')).toHaveText(String(turn + 1));
  }

  const monitor = await page.evaluate(() => {
    window.__monitor.running = false;
    return window.__monitor;
  });
  const after = await rendererStats(page),
    report = {
      turns,
      maxFrameGapMs: Math.round(Math.max(...monitor.gaps)),
      maxLongTaskMs: Math.round(Math.max(0, ...monitor.longTasks)),
      frames: monitor.gaps.length,
      renderer: { pixelRatio: after.pixelRatio, drawCalls: after.drawCalls, memory: after.memory },
    };
  await test.info().attach('performance', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });

  expect(await gameState(page)).toMatchObject({ turns: TURNS, animating: false });
  expect(monitor.gaps.length, 'the page keeps producing animation frames').toBeGreaterThan(TURNS * 2);
  expect(report.maxFrameGapMs, 'no frame takes multiple seconds').toBeLessThan(STALL_MS);
  expect(report.maxLongTaskMs, 'no main-thread task blocks for multiple seconds').toBeLessThan(STALL_MS);
  // Adaptive resolution may lower the pixel ratio, but never below its floor.
  expect(after.pixelRatio).toBeGreaterThanOrEqual(0.65);
});
