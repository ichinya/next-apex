import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run against a production build served by `vite preview`.
// The build goes to output/e2e-dist so it never touches dist/.
// E2E_PORT overrides the preview port if 4319 is taken locally.
const port = Number(process.env.E2E_PORT) || 4319,
  baseURL = `http://127.0.0.1:${port}/`,
  ci = !!process.env.CI;

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  // Generous: software WebGL is slow, and slower still on shared CI runners.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  // Every page renders WebGL in software on all CPU cores: more than two workers
  // only slow each other down (and make timing-sensitive checks flaky).
  workers: 2,
  reporter: ci
    ? [['list'], ['github'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    viewport: { width: 1280, height: 800 },
    // English UI by default; the language test switches explicitly.
    locale: 'en-US',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      // WebGL without a GPU (CI runners, headless servers).
      args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
    },
  },
  projects: [{ name: 'chromium' }],
  webServer: {
    command: `npx vite build --outDir output/e2e-dist && npx vite preview --outDir output/e2e-dist --port ${port} --strictPort --host 127.0.0.1`,
    url: baseURL,
    // Always build the current sources; a server left running would serve a stale build.
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
