import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PORT ?? 3000);
// Lets this repo reuse a pre-installed Chromium (e.g. in a cloud sandbox) without `playwright install`.
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: './tests',
  timeout: 15_000,
  // Playwright's own scratch output. test-results/ is reserved for committed QA artifacts per story.
  outputDir: '.pw-output/artifacts',
  expect: { timeout: 3_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['junit', { outputFile: '.pw-output/junit.xml' }],
    ['json', { outputFile: '.pw-output/results.json' }],
  ],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } } }],
  webServer: {
    command: 'node app/server.mjs',
    url: `http://localhost:${PORT}/api/config`,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(PORT), BUG: process.env.BUG ?? '' },
  },
});
